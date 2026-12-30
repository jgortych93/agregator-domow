import * as cheerio from "cheerio";
import { GoneError, slugify, UnknownPlaceError, VOIVODESHIPS } from "@agg/core";
import type { Http, Market, OfferPage, PlaceEntry, PlaceTarget, RawOffer, SearchPage, Source } from "@agg/core";
import { geoOf, num, parseUrl, plainText, unreadable } from "./util.ts";

const ORIGIN = "https://gratka.pl";
const PLACES = "/nieruchomosci/domy/";
/** robots.txt pozwala automatom tylko na tyle stron listy. */
const MAX_PAGE = 10;

/** Miasta na prawach powiatu: nie da się ich dopytać przez powiat, więc muszą być na liście od razu. */
const CITIES: Record<string, string[]> = {
  "dolnoslaskie": ["Wrocław", "Jelenia Góra", "Legnica", "Wałbrzych"],
  "kujawsko-pomorskie": ["Bydgoszcz", "Toruń", "Włocławek", "Grudziądz"],
  "lubelskie": ["Lublin", "Biała Podlaska", "Chełm", "Zamość"],
  "lubuskie": ["Gorzów Wielkopolski", "Zielona Góra"],
  "lodzkie": ["Łódź", "Piotrków Trybunalski", "Skierniewice"],
  "malopolskie": ["Kraków", "Nowy Sącz", "Tarnów"],
  "mazowieckie": ["Warszawa", "Ostrołęka", "Płock", "Radom", "Siedlce"],
  "opolskie": ["Opole"],
  "podkarpackie": ["Rzeszów", "Krosno", "Przemyśl", "Tarnobrzeg"],
  "podlaskie": ["Białystok", "Łomża", "Suwałki"],
  "pomorskie": ["Gdańsk", "Gdynia", "Słupsk", "Sopot"],
  "slaskie": [
    "Katowice", "Bielsko-Biała", "Bytom", "Chorzów", "Częstochowa", "Dąbrowa Górnicza", "Gliwice", "Jastrzębie-Zdrój",
    "Jaworzno", "Mysłowice", "Piekary Śląskie", "Ruda Śląska", "Rybnik", "Siemianowice Śląskie", "Sosnowiec",
    "Świętochłowice", "Tychy", "Zabrze", "Żory",
  ],
  "swietokrzyskie": ["Kielce"],
  "warminsko-mazurskie": ["Olsztyn", "Elbląg"],
  "wielkopolskie": ["Poznań", "Kalisz", "Konin", "Leszno"],
  "zachodniopomorskie": ["Szczecin", "Koszalin", "Świnoujście"],
};
const CITY_SLUGS = new Set(Object.values(CITIES).flat().map(slugify));

export function parsePlaceUrl(input: string): string | null {
  const u = parseUrl(input, "gratka.pl");
  // np. /nieruchomosci/domy/stargard, /nieruchomosci/domy/stargard/osiedle-pyrzyckie
  const path = u?.pathname.replace(/\/$/, "");
  // filtry z części „?…” portal zamyka dla automatów; kryteria i tak sprawdza aplikacja
  return path && /^\/nieruchomosci\/domy(\/[a-z0-9\-]+){1,3}$/.test(path) && !path.split("/").includes("wynajem") ? path : null;
}

/** Dane strony zapisane przez Nuxt: płaska tablica, w której obiekty trzymają numery pozycji zamiast wartości. */
function pageData($: cheerio.CheerioAPI, key: string): any {
  let table: any[];
  try {
    table = JSON.parse($("#__NUXT_DATA__").text());
  } catch {
    return null;
  }
  const decode = (i: unknown, depth: number): any => {
    if (typeof i !== "number" || i < 0 || depth > 8) return null;
    const v = table[i];
    if (Array.isArray(v)) {
      // ["Reactive", 5] i podobne to opakowania
      return typeof v[0] === "string" ? decode(v[1], depth) : v.map((x) => decode(x, depth + 1));
    }
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x, depth + 1)]));
    return v;
  };
  const holder = table.find((v) => v && typeof v === "object" && !Array.isArray(v) && key in v);
  return holder ? decode(holder[key], 0) : null;
}

/** Bloki ld+json strony. */
function graph($: cheerio.CheerioAPI): any[] {
  return $('script[type="application/ld+json"]').toArray().flatMap((script) => {
    try {
      return JSON.parse($(script).text())["@graph"] ?? [];
    } catch {
      return [];
    }
  });
}

interface Crumb {
  path: string;
  name: string;
}

/** Ścieżka nawigacyjna: domy, województwo, powiat, gmina, miejscowość. */
function breadcrumbs(nodes: any[]): Crumb[] {
  const list = nodes.find((n) => n["@type"] === "BreadcrumbList")?.itemListElement ?? [];
  return list.flatMap((e: any) => {
    const path = String(e.item?.["@id"] ?? "").replace(ORIGIN, "");
    return path.startsWith("/nieruchomosci/domy") ? [{ path, name: String(e.name) }] : [];
  });
}

/** Strona ma dane, ale nie te, których szukamy: to zmiana układu, a nie blokada. */
function broken($: cheerio.CheerioAPI, html: string): Error {
  return $("#__NUXT_DATA__").length
    ? new Error("Gratka: nie rozpoznano strony. Portal mógł zmienić układ.")
    : unreadable("Gratka", html);
}

function seller(contact: any): boolean | null {
  if (contact?.company || contact?.person?.type === "AGENT") return false;
  return contact?.person?.type === "OWNER" ? true : null;
}

/** Od województwa do miejscowości → od miejscowości do województwa, jak w pozostałych portalach. */
const place = (parts: unknown): string | null => (Array.isArray(parts) && parts.length ? [...parts].reverse().join(", ") : null);

function raw(node: any, imageUrl: string | null): RawOffer {
  return {
    sourceId: String(node.idOnFrontend),
    url: new URL(node.url, ORIGIN).toString(),
    externalUrl: null,
    title: String(node.advertisementText || node.title || "Dom").trim(),
    price: num(node.price?.amount),
    areaM2: num(node.area),
    // na liście wyników nie ma działki; rynek zna tylko lista jednego rynku
    plotM2: null,
    rooms: num(node.numberOfRooms),
    market: null,
    isPrivate: seller(node.contact),
    location: place(node.location?.location),
    imageUrl,
  };
}

/** Rynek ma w Gratce osobne listy pod adresem miejsca. */
const MARKETS = { primary: "pierwotny", secondary: "wtorny" } as const;

export function parsePage(html: string): SearchPage {
  const $ = cheerio.load(html);
  const nodes = graph($);
  // z adresu strony, nie z pytania: gdyby portal przekierował na pełną listę, rynek zostaje nieznany
  const shown = $('link[rel="canonical"]').attr("href")?.match(/\/(pierwotny|wtorny)(\?|$)/)?.[1];
  const market = shown ? (shown === MARKETS.primary ? "primary" : "secondary") : null;
  // nieznany adres portal przekierowuje na listę z całej Polski
  if (breadcrumbs(nodes).length === 1) {
    throw new UnknownPlaceError("Gratka nie rozpoznaje tego miejsca. Skopiuj adres listy domów prosto z portalu.");
  }
  const list = pageData($, "properties");
  if (!Array.isArray(list?.nodes)) throw broken($, html);

  const images = new Map<string, string>(nodes.flatMap((n) => (n.url && n.image?.url ? [[n.url, n.image.url]] : [])));
  const next = $('link[rel="next"]').attr("href");
  const nextPage = next ? Number(new URL(next, ORIGIN).searchParams.get("page")) : 0;
  const total = num(list.totalCount);
  return {
    // przy zerze wyników portal może pokazywać oferty z okolicy
    offers: total === 0 ? [] : list.nodes.filter((n: any) => n?.url && n.idOnFrontend)
      .map((n: any) => ({ ...raw(n, images.get(new URL(n.url, ORIGIN).toString()) ?? null), market })),
    next: next && nextPage <= MAX_PAGE ? new URL(next, ORIGIN).toString() : null,
    areaLabel: $("h1").first().text().replace(/\s+/g, " ").trim() || null,
    total,
  };
}

export function parseOfferUrl(input: string): string | null {
  const m = parseUrl(input, "gratka.pl")?.pathname.match(/^(\/nieruchomosci\/dom(?:-[a-z0-9\-]+)?\/o[bi]\/\d+)\/?$/);
  return m ? ORIGIN + m[1] : null;
}

export function parseOffer(html: string, url: string): OfferPage {
  const $ = cheerio.load(html);
  const data = pageData($, "propertyData");
  if (!data?.presentationType) throw broken($, html);
  // usunięte ogłoszenie nadal odpowiada HTTP 200, różni się tylko tym polem
  if (data.presentationType !== "ACTIVE") throw new GoneError("Gratka: ogłoszenie nieaktualne.");
  if (!data.idOnFrontend || !data.url) throw broken($, html);

  const detail = (label: string): string =>
    String([data.detailedInformation, data.buildingDetailedInformation].flat().find((d: any) => d?.label === label)?.value ?? "");
  const plot = detail("Pow. działki");
  const market: Market | null = /pierwotny/i.test(data.marketType) ? "primary" : /wtórny/i.test(data.marketType) ? "secondary" : null;
  const [voivodeship, county, ...rest]: string[] = data.location?.location ?? [];
  // w mieście na prawach powiatu dalsze człony to dzielnice, a miejscowością jest samo miasto
  const locality = county && CITY_SLUGS.has(slugify(county)) ? county : rest.at(-1) ?? county;

  return {
    offer: {
      ...raw(data, $('meta[property="og:image"]').attr("content") ?? null),
      plotM2: /m²\s*$/.test(plot) ? num(plot) : null,
      market,
    },
    region: voivodeship && locality
      ? { locality, voivodeship: slugify(voivodeship), county: county ? slugify(county) : null }
      : null,
    geo: geoOf(data.location?.map?.center?.latitude, data.location?.map?.center?.longitude, data.location?.street, null),
    description: plainText(data.description),
  };
}

/** Lista miejsc z mapy strony. Miejscowości nie mają w adresie regionu, więc dopytuje o nie `findPlace`. */
export function parsePlaces(xml: string): PlaceEntry[] {
  const slugs = new Set([...xml.matchAll(/<loc>https:\/\/gratka\.pl\/nieruchomosci\/domy\/([a-z0-9\-]+)<\/loc>/g)].map((m) => m[1]!));
  const entry = (slug: string, fields: Omit<PlaceEntry, "ref" | "commune">): PlaceEntry[] =>
    slugs.has(slug) ? [{ ref: PLACES + slug, commune: null, ...fields }] : [];

  return [
    ...Object.entries(VOIVODESHIPS).flatMap(([slug, name]) =>
      entry(slug, { name, level: "voivodeship", voivodeship: slug, county: null })),
    ...Object.entries(CITIES).flatMap(([voivodeship, cities]) => cities.flatMap((name) =>
      entry(slugify(name), { name, level: "locality", voivodeship, county: slugify(name) }))),
    // przyrostek liczbowy odróżnia jednostki o tej samej nazwie; województwo ustali `describePlace`
    ...[...slugs].flatMap((slug) => {
      const unit = slug.match(/^(powiat|gmina)-(.+?)(-\d+)?$/);
      if (!unit) return [];
      const [, kind, name] = unit as unknown as [string, string, string];
      return entry(slug, kind === "powiat"
        ? { name, level: "county", voivodeship: null, county: name }
        : { name, level: "commune", voivodeship: null, county: null });
    }),
  ];
}

const voivodeshipOf = (crumbs: Crumb[]) =>
  crumbs.map((c) => c.path.slice(PLACES.length)).find((slug) => Object.hasOwn(VOIVODESHIPS, slug));

function inRegion(crumbs: Crumb[], target: PlaceTarget): boolean {
  return voivodeshipOf(crumbs) === target.voivodeship &&
    crumbs.some((c) => c.path.startsWith(`${PLACES}powiat-`) && slugify(c.name) === target.county);
}

/** Czy to strona właśnie tej miejscowości. Ta sama nazwa bywa w wielu województwach. */
export function confirmPlace(html: string, target: PlaceTarget): { ref: string; name: string } | null {
  const crumbs = breadcrumbs(graph(cheerio.load(html)));
  const last = crumbs.at(-1);
  if (!last || !inRegion(crumbs, target) || /\/(powiat|gmina)-/.test(last.path)) return null;
  return slugify(last.name) === slugify(target.name) ? { ref: last.path, name: last.name } : null;
}

async function findPlace(target: PlaceTarget, http: Http) {
  const slug = slugify(target.name);
  const direct = confirmPlace(await http.get(ORIGIN + PLACES + slug), target);
  if (direct) return direct;
  // inna miejscowość o tej nazwie ma adres z numerem; właściwy bywa wśród odnośników na stronie powiatu
  const county = await http.get(`${ORIGIN}${PLACES}powiat-${target.county}`);
  if (!inRegion(breadcrumbs(graph(cheerio.load(county))), target)) return null;
  const numbered = new RegExp(`href="(${PLACES}${slug}-\\d+)"`).exec(county)?.[1];
  return numbered ? confirmPlace(await http.get(ORIGIN + numbered), target) : null;
}

export const gratka: Source = {
  id: "gratka",
  label: "Gratka",
  minDelayMs: 3000,
  fillPlaces: true,
  pageHosts: /^(www\.)?gratka\.pl$/,
  imageHosts: /(^|\.)staticmorizon\.com\.pl$/,
  parsePlaceUrl,
  async listPlaces(http) {
    const places = parsePlaces(await http.get(`${ORIGIN}/sitemap-categories-property-sale.xml`));
    if (!places.length) throw new Error("Gratka: mapa strony nie zawiera miejscowości.");
    return places;
  },
  findPlace,
  async describePlace(path, http) {
    const crumbs = breadcrumbs(graph(cheerio.load(await http.get(ORIGIN + path))));
    const voivodeship = voivodeshipOf(crumbs);
    return voivodeship ? { name: crumbs.at(-1)!.name, voivodeship } : null;
  },
  parseOfferUrl,
  async fetchOffer(url, http) {
    return parseOffer(await http.get(url), url);
  },
  async search(criteria, path, page, http) {
    // filtry w „?…” portal zamyka dla automatów, więc resztę kryteriów sprawdza aplikacja
    const whole = path.slice(PLACES.length).includes("/");
    const market = criteria.market && !whole ? `/${MARKETS[criteria.market]}` : "";
    return parsePage(await http.get(page ?? ORIGIN + path + market));
  },
  async verifyPlace(path, http) {
    parsePage(await http.get(ORIGIN + path));
  },
};
