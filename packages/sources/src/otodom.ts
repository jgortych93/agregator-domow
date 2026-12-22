import type { Criteria, RawOffer, SearchPage, Source } from "@agg/core";
import { num, parseUrl, setParam, unreadable } from "./util.ts";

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
      sourceId: String(i.id),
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

export const otodom: Source = {
  id: "otodom",
  label: "Otodom",
  minDelayMs: 3000,
  pageHosts: /^(www\.)?otodom\.pl$/,
  imageHosts: /(^|\.)olxcdn\.com$/,
  parsePlaceUrl,
  async search(criteria, place, page, http) {
    return parsePage(await http.get(buildUrl(criteria, place, Number(page ?? 1))), criteria);
  },
};
