import * as cheerio from "cheerio";
import { UnknownPlaceError } from "@agg/core";
import type { Http, PlaceEntry, RawOffer, SearchPage, Source } from "@agg/core";
import { num, parseUrl, unreadable } from "./util.ts";

const ORIGIN = "https://adresowo.pl";

export function parsePlaceUrl(input: string): string | null {
  const u = parseUrl(input, "adresowo.pl");
  // np. /domy/krakow/  /domy/wieliczka-1/  /f/domy/wieliczka-1/g10  (numer strony _l2 pomijamy)
  const path = u?.pathname.replace(/_l\d+\/?$/, "");
  return path && /^\/(f\/)?domy\/[A-Za-z0-9\-_,/]+$/.test(path) ? path : null;
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim();

/** Nieznane miejsce: nagłówek bez nazwy, taki jak dla całej Polski, i żadnego błędu HTTP. */
function namesPlace(heading: string): boolean {
  return heading.replace(/Domy na sprzedaż|Najwięcej bez pośredników|strona \d+|[\s,]/g, "") !== "";
}

export function parsePage(html: string): SearchPage {
  const $ = cheerio.load(html);
  const list = $("#offer-list-results");
  if (!list.length) throw unreadable("Adresowo", html);
  const heading = clean($("h1").first().text());
  if (!namesPlace(heading)) {
    throw new UnknownPlaceError("Adresowo nie rozpoznaje tego miejsca. Skopiuj adres listy domów prosto z portalu.");
  }

  const offers: RawOffer[] = [];
  list.find("[data-offer-card][data-id]").each((_, el) => {
    const card = $(el);
    const href = card.find('a[data-track="offer-link"]').attr("href");
    if (!href) return;

    let price: number | null = null;
    let areaM2: number | null = null;
    let rooms: number | null = null;
    card.find("p.flex-auto").each((_, p) => {
      const text = clean($(p).text());
      const value = num($(p).find("span.font-bold").first().text());
      if (/zł\s*$/.test(text)) price = value;
      else if (/m²\s*$/.test(text)) areaM2 = value;
      else if (/pok/.test(text)) rooms = value;
    });

    const [place = "", street = ""] = card.find("h2 span.line-clamp-1").map((_, s) => clean($(s).text())).get();
    const seller = clean(card.find("h2 span.shrink-0").text());
    offers.push({
      sourceId: card.attr("data-id")!,
      url: new URL(href, ORIGIN).toString(),
      externalUrl: null,
      title: ["Dom", place, street].filter(Boolean).join(", "),
      price,
      areaM2,
      // Działka bywa tylko w opisie. Nie zgadujemy, bo błąd ukryłby ofertę.
      plotM2: null,
      rooms,
      market: null,
      isPrivate: /bez po/i.test(seller) ? true : /agent/i.test(seller) ? false : null,
      location: place || null,
      imageUrl: card.find("picture img").attr("src") ?? null,
    });
  });

  const next = $('link[rel="next"]').attr("href");
  return {
    offers,
    next: next ? new URL(next, ORIGIN).toString() : null,
    areaLabel: heading,
    total: num(clean($("header").text()).match(/(\d[\d ]*) ofert/)?.[1]),
  };
}

/** Adresowo nie ma mapy strony, więc zbieramy linki ze stron województw. */
const VOIVODESHIP_PAGES: Record<string, string> = {
  fds: "dolnoslaskie", fkp: "kujawsko-pomorskie", flu: "lubelskie", flb: "lubuskie", fld: "lodzkie",
  fma: "malopolskie", fmz: "mazowieckie", fop: "opolskie", fpk: "podkarpackie", fpd: "podlaskie",
  fpm: "pomorskie", fsl: "slaskie", fsk: "swietokrzyskie", fwn: "warminsko-mazurskie",
  fwp: "wielkopolskie", fzp: "zachodniopomorskie",
};

export function parsePlaces(html: string, voivodeship: string): PlaceEntry[] {
  const $ = cheerio.load(html);
  const found = new Map<string, PlaceEntry>();
  $('a[href*="/domy/"]').each((_, el) => {
    const link = $(el);
    const path = new URL(link.attr("href")!, ORIGIN).pathname;
    const slug = path.match(/^\/domy\/([A-Za-z0-9\-_]+)\/$/)?.[1];
    const name = clean(link.text()).replace(/^Domy\s+/, "").replace(/^powiat\s+/, "");
    if (!slug || !name) return;
    const isCounty = slug.startsWith("powiat-");
    // wsie są zagnieżdżone pod swoim powiatem, np. id="powiat-tatrzanski217547-22"
    const county = isCounty
      ? slug.slice("powiat-".length)
      : link.closest('div[id^="powiat-"]').attr("id")?.match(/^powiat-([a-z\-]+)/)?.[1] ?? null;
    if (found.get(path)?.county) return;
    found.set(path, { ref: path, name, level: isCounty ? "county" : "locality", voivodeship, county, commune: null });
  });
  return [...found.values()];
}

async function listPlaces(http: Http): Promise<PlaceEntry[]> {
  const places: PlaceEntry[] = [];
  for (const [code, voivodeship] of Object.entries(VOIVODESHIP_PAGES)) {
    places.push(...parsePlaces(await http.get(`${ORIGIN}/domy/${code}`), voivodeship));
  }
  if (!places.length) throw new Error("Adresowo: nie znaleziono listy miejscowości. Portal mógł zmienić układ.");
  return places;
}

export const adresowo: Source = {
  id: "adresowo",
  label: "Adresowo",
  minDelayMs: 3000,
  pageHosts: /^(www\.)?adresowo\.pl$/,
  imageHosts: /(^|\.)adresowa\.pl$/,
  parsePlaceUrl,
  listPlaces,
  async search(_criteria, place, page, http) {
    // Filtrów w adresie nie używamy; kryteria sprawdza aplikacja.
    return parsePage(await http.get(page ?? ORIGIN + place));
  },
  async verifyPlace(place, http) {
    parsePage(await http.get(ORIGIN + place));
  },
};
