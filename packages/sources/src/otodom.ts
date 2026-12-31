import { otodomId } from "@agg/core";
import type { Criteria, Http, OfferPage, PlaceEntry, PlaceLevel, RawOffer, SearchPage, Source } from "@agg/core";
import { geoOf, num, parseUrl, plainText, setParam, unreadable } from "./util.ts";

const ORIGIN = "https://www.otodom.pl";
const ROOMS: Record<string, number> = {
  ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5, SIX: 6, SEVEN: 7, EIGHT: 8, NINE: 9, TEN: 10, MORE: 11,
};

export function parsePlaceUrl(input: string): string | null {
  const u = parseUrl(input, "otodom.pl");
  // np. /pl/wyniki/sprzedaz/dom/malopolskie/wielicki  lub  .../sprzedaz/dom,rynek-wtorny/...
  const m = u?.pathname.match(/^\/(?:pl\/)?wyniki\/sprzedaz\/dom(?:,[a-z-]+)?\/([a-z0-9\-_/]+?)\/?$/i);
  if (!m) return null;
  const radius = Number(u!.searchParams.get("distanceRadius"));
  return radius > 0 ? `${m[1]}?distanceRadius=${radius}` : m[1]!;
}

export function buildUrl(c: Criteria, place: string, page: number): string {
  const [path, query] = place.split("?");
  const u = new URL(`${ORIGIN}/pl/wyniki/sprzedaz/dom/${path}`);
  new URLSearchParams(query).forEach((v, k) => u.searchParams.set(k, v));
  // promień z kryteriów zastępuje ten z wklejonego linku
  setParam(u, "distanceRadius", c.radiusKm);
  setParam(u, "priceMin", c.priceMin);
  setParam(u, "priceMax", c.priceMax);
  setParam(u, "areaMin", c.areaMin);
  setParam(u, "areaMax", c.areaMax);
  setParam(u, "terrainAreaMin", c.plotMin);
  setParam(u, "terrainAreaMax", c.plotMax);
  setParam(u, "market", c.market?.toUpperCase());
  setParam(u, "ownerTypeSingleSelect", c.privateOnly ? "PRIVATE" : null);
  u.searchParams.set("limit", "72");
  u.searchParams.set("by", "LATEST");
  u.searchParams.set("direction", "DESC");
  u.searchParams.set("page", String(page));
  return u.toString();
}

export function parsePage(html: string, c: Criteria): SearchPage {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  const props = m ? JSON.parse(m[1]!)?.props?.pageProps : null;
  const ads = props?.data?.searchAds;
  if (!ads?.items) throw unreadable("Otodom", html);

  const offers: RawOffer[] = ads.items.map((i: any): RawOffer => {
    const loc = i.location?.reverseGeocoding?.locations?.at(-1)?.fullName ?? null;
    const image = i.images?.[0];
    return {
      // numer promowanego ogłoszenia bywa tymczasowy (9000…), więc liczy się kod z adresu
      sourceId: otodomId(`${ORIGIN}/pl/oferta/${i.slug}`) ?? String(i.id),
      url: `${ORIGIN}/pl/oferta/${i.slug}`,
      externalUrl: null,
      title: i.title,
      price: !i.hidePrice && i.totalPrice?.currency === "PLN" ? num(i.totalPrice.value) : null,
      areaM2: num(i.areaInSquareMeters),
      plotM2: num(i.terrainAreaInSquareMeters) || null,
      rooms: ROOMS[i.roomsNumber] ?? null,
      // Otodom nie podaje rynku na liście, ale sam filtruje po nim wyniki.
      market: c.market ?? null,
      isPrivate: typeof i.isPrivateOwner === "boolean" ? i.isPrivateOwner : null,
      location: loc,
      imageUrl: image?.large ?? image?.medium ?? image?.url ?? null,
    };
  });
  const { currentPage, totalPages, totalItems } = ads.pagination ?? {};
  return {
    offers,
    next: currentPage < totalPages ? String(currentPage + 1) : null,
    areaLabel: props.locationName ?? props.pageHeading ?? null,
    total: totalItems ?? null,
  };
}

const LEVELS: PlaceLevel[] = ["voivodeship", "county", "commune", "locality", "district"];
const bare = (slug: string) => slug.replace(/^gmina-(miejska|wiejska)--/, "");

/** Lokalizacje z mapy strony, np. ".../sprzedaz/dom/malopolskie/wielicki/niepolomice". */
export function parseSitemap(xml: string): string[] {
  return [...xml.matchAll(/\/pl\/wyniki\/sprzedaz\/[^/<\s]+\/([a-z0-9\-_/]+?)\/?\s*</g)].map((m) => m[1]!);
}

/** Powiaty ziemskie to przymiotniki (wielicki); inne nazwy to miasta na prawach powiatu. */
function isCity(county: string): boolean {
  return county === "piotrkow-trybunalski" || !/(ski|cki|dzki)(-(wschodni|zachodni))?$/.test(county);
}

export function placesFromPaths(paths: string[]): PlaceEntry[] {
  const all = new Set(paths);
  for (const path of all) {
    const s = path.split("/");
    // Miasto na prawach powiatu i gmina miejska występują kilka razy jako ten sam obszar.
    const sameAsParent = s.length > 2 && s.slice(1).every((x) => bare(x) === s[1]);
    const urbanCommune = s.length === 4 && s[2] === `gmina-miejska--${s[3]}`;
    if (sameAsParent) for (let n = 2; n < s.length; n++) all.delete(s.slice(0, n).join("/"));
    if (urbanCommune) all.delete(s.slice(0, 3).join("/"));
  }
  return [...all].flatMap((ref): PlaceEntry[] => {
    const s = ref.split("/");
    if (s.length > LEVELS.length) return [];
    const cityCounty = s.length > 1 && isCity(s[1]!) && s.slice(1).every((x) => bare(x) === s[1]);
    return [{
      ref,
      name: bare(s.at(-1)!).replace(/-+/g, " "),
      level: cityCounty ? "locality" : LEVELS[s.length - 1]!,
      voivodeship: s[0]!,
      county: s[1] ?? null,
      commune: s[2] ? bare(s[2]) : null,
    }];
  });
}

async function listPlaces(http: Http): Promise<PlaceEntry[]> {
  const index = await http.get(`${ORIGIN}/sitemap.xml`);
  const files = index.match(/https:\/\/www\.otodom\.pl\/sitemap_locations_\d+\.xml/g) ?? [];
  const paths: string[] = [];
  for (const file of files) paths.push(...parseSitemap(await http.get(file)));
  if (!paths.length) throw new Error("Otodom: mapa strony nie zawiera miejscowości.");
  return placesFromPaths(paths);
}

export function parseOfferUrl(input: string): string | null {
  const m = parseUrl(input, "otodom.pl")?.pathname.match(/^\/(?:pl\/)?oferta\/([A-Za-z0-9\-_]+-ID[A-Za-z0-9]+)(?:\.html)?\/?$/);
  return m ? `${ORIGIN}/pl/oferta/${m[1]}` : null;
}

export function parseOffer(html: string, url: string): OfferPage {
  const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  const ad = m ? JSON.parse(m[1]!)?.props?.pageProps?.ad : null;
  if (!ad?.id) throw unreadable("Otodom", html);
  const value = (key: string) => ad.characteristics?.find((c: any) => c.key === key)?.value;
  const locations: any[] = ad.location?.reverseGeocoding?.locations ?? [];
  const at = (level: string) => locations.find((l) => l.locationLevel === level);
  const locality = at("city_or_village")?.name;
  const voivodeship = at("voivodeship")?.id;
  const market = value("market");
  const point = ad.location?.coordinates;
  const street = ad.location?.address?.street;
  return {
    offer: {
      sourceId: otodomId(url) ?? String(ad.id),
      url,
      externalUrl: null,
      title: ad.title,
      price: num(value("price")),
      areaM2: num(value("m")),
      plotM2: num(value("terrain_area")) || null,
      rooms: num(value("rooms_num")),
      market: market === "primary" || market === "secondary" ? market : null,
      isPrivate: ad.advertiserType ? ad.advertiserType === "private" : null,
      location: locations.at(-1)?.fullName ?? null,
      imageUrl: ad.images?.[0]?.large ?? ad.images?.[0]?.url ?? null,
    },
    region: locality && voivodeship
      ? { locality, voivodeship, county: at("county")?.id.split("/").at(-1) ?? null }
      : null,
    geo: geoOf(point?.latitude, point?.longitude, street?.name ?? street, ad.location?.mapDetails?.radius),
    description: plainText(ad.description),
  };
}

export const otodom: Source = {
  id: "otodom",
  label: "Otodom",
  supportsRadius: () => true,
  minDelayMs: 3000,
  pageHosts: /^(www\.)?otodom\.pl$/,
  imageHosts: /(^|\.)olxcdn\.com$/,
  parsePlaceUrl,
  listPlaces,
  parseOfferUrl,
  async fetchOffer(url, http) {
    return parseOffer(await http.get(url), url);
  },
  async search(criteria, place, page, http) {
    return parsePage(await http.get(buildUrl(criteria, place, Number(page ?? 1))), criteria);
  },
};
