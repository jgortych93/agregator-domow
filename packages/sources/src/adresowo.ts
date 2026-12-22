import * as cheerio from "cheerio";
import { UnknownPlaceError } from "@agg/core";
import type { RawOffer, SearchPage, Source } from "@agg/core";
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

export const adresowo: Source = {
  id: "adresowo",
  label: "Adresowo",
  minDelayMs: 3000,
  pageHosts: /^(www\.)?adresowo\.pl$/,
  imageHosts: /(^|\.)adresowa\.pl$/,
  parsePlaceUrl,
  async search(_criteria, place, page, http) {
    // Filtrów w adresie nie używamy; kryteria sprawdza aplikacja.
    return parsePage(await http.get(page ?? ORIGIN + place));
  },
  async verifyPlace(place, http) {
    parsePage(await http.get(ORIGIN + place));
  },
};
