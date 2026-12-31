import { slugify } from "@agg/core";
import type { Criteria, OfferPage, PlaceEntry, RawOffer, SearchPage, Source } from "@agg/core";
import { geoOf, num, parseUrl, plainText, setParam, unreadable } from "./util.ts";

const BASE = "https://www.olx.pl/nieruchomosci/domy/sprzedaz/";

export function parsePlaceUrl(input: string): string | null {
  const u = parseUrl(input, "olx.pl");
  const m = u?.pathname.match(/^\/nieruchomosci\/domy\/sprzedaz\/(?:([a-z0-9\-_]+)\/?)?$/i);
  if (!m) return null;
  const dist = Number(u!.searchParams.get("search[dist]"));
  const loc = m[1] ?? "";
  return dist > 0 ? `${loc}?dist=${dist}` : loc;
}

export function buildUrl(c: Criteria, place: string, page: number): string {
  const [loc, query] = place.split("?");
  const u = new URL(loc ? `${BASE}${loc}/` : BASE);
  setParam(u, "search[dist]", c.radiusKm ?? new URLSearchParams(query).get("dist"));
  setParam(u, "search[filter_float_price:from]", c.priceMin);
  setParam(u, "search[filter_float_price:to]", c.priceMax);
  setParam(u, "search[filter_float_m:from]", c.areaMin);
  setParam(u, "search[filter_float_m:to]", c.areaMax);
  setParam(u, "search[filter_float_area:from]", c.plotMin);
  setParam(u, "search[filter_float_area:to]", c.plotMax);
  setParam(u, "search[filter_enum_market][0]", c.market);
  setParam(u, "search[private_business]", c.privateOnly ? "private" : null);
  u.searchParams.set("search[order]", "created_at:desc");
  u.searchParams.set("page", String(page));
  return u.toString();
}

/** Stan strony to JSON zapisany jako literał napisu JavaScript. */
function state(html: string): any {
  const m = html.match(/window\.__PRERENDERED_STATE__\s*=\s*("(?:\\.|[^"\\])*")/);
  return m ? JSON.parse(JSON.parse(m[1]!)) : null;
}

function toOffer(a: any): RawOffer {
  const param = (key: string) => a.params?.find((p: any) => p.key === key)?.normalizedValue;
  const price = a.price?.regularPrice;
  const market = param("market");
  return {
    sourceId: String(a.id),
    url: a.url,
    externalUrl: a.externalUrl || null,
    title: a.title,
    price: price?.currencyCode === "PLN" ? num(price.value) : null,
    areaM2: num(param("m")),
    plotM2: num(param("area")),
    rooms: null,
    market: market === "primary" || market === "secondary" ? market : null,
    isPrivate: typeof a.isBusiness === "boolean" ? !a.isBusiness : null,
    location: [a.location?.cityName, a.location?.districtName].filter(Boolean).join(", ") || null,
    imageUrl: a.photos?.[0] ?? null,
  };
}

export function parseOfferUrl(input: string): string | null {
  const m = parseUrl(input, "olx.pl")?.pathname.match(/^\/(?:d\/)?oferta\/([A-Za-z0-9\-_]+-ID[A-Za-z0-9]+\.html)$/);
  return m ? `https://www.olx.pl/d/oferta/${m[1]}` : null;
}

export function parseOffer(html: string, url: string): OfferPage {
  const ad = state(html)?.ad?.ad;
  if (!ad?.id) throw unreadable("OLX", html);
  const { cityName, regionName } = ad.location ?? {};
  return {
    offer: { ...toOffer(ad), url },
    region: cityName && regionName ? { locality: cityName, voivodeship: slugify(regionName), county: null } : null,
    // promień OLX jest w kilometrach; `show_detailed` to dokładny punkt
    geo: geoOf(ad.map?.lat, ad.map?.lon, null, ad.map?.show_detailed ? null : ad.map?.radius * 1000),
    description: plainText(ad.description),
  };
}

export function parsePage(html: string, page: number): SearchPage {
  const listing = state(html)?.listing?.listing;
  if (!Array.isArray(listing?.ads)) throw unreadable("OLX", html);

  const offers: RawOffer[] = listing.ads.map(toOffer);
  return {
    offers,
    next: page < listing.totalPages ? String(page + 1) : null,
    areaLabel: listing.metaData?.location?.geoDescription ?? null,
    total: listing.totalElements ?? null,
  };
}

/** Mapa strony ma tylko slugi; województwo dopytujemy dla wybranych nazw. */
export function parseSitemap(xml: string): PlaceEntry[] {
  return [...xml.matchAll(/<loc>\s*https:\/\/www\.olx\.pl\/([a-z0-9\-]+(?:_\d+)?)\/\s*<\/loc>/g)].map((m) => ({
    ref: m[1]!,
    name: m[1]!.replace(/_\d+$/, "").replace(/-+/g, " "),
    level: "locality",
    voivodeship: null,
    county: null,
    commune: null,
  }));
}

/** "Zielonki, Małopolskie" → nazwa z polskimi znakami i slug województwa. */
export function parseRegion(label: string | null): { name: string; voivodeship: string } | null {
  const parts = label?.split(",").map((p) => p.trim()) ?? [];
  return parts.length > 1 ? { name: parts[0]!, voivodeship: slugify(parts.at(-1)!) } : null;
}

export const olx: Source = {
  id: "olx",
  label: "OLX",
  // pusty ref to cała Polska
  supportsRadius: (place) => place.split("?")[0] !== "",
  minDelayMs: 3000,
  pageHosts: /^(www\.)?olx\.pl$/,
  imageHosts: /(^|\.)olxcdn\.com$/,
  parsePlaceUrl,
  parseOfferUrl,
  async fetchOffer(url, http) {
    return parseOffer(await http.get(url), url);
  },
  async listPlaces(http) {
    const places = parseSitemap(await http.get("https://www.olx.pl/sitemap-locations.xml"));
    if (!places.length) throw new Error("OLX: mapa strony nie zawiera miejscowości.");
    return places;
  },
  async describePlace(place, http) {
    return parseRegion(parsePage(await http.get(buildUrl({ placeIds: [] }, place, 1)), 1).areaLabel);
  },
  async search(criteria, place, page, http) {
    const n = Number(page ?? 1);
    return parsePage(await http.get(buildUrl(criteria, place, n)), n);
  },
};
