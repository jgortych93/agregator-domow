import type { Criteria, OfferFields, RawOffer } from "./types.ts";

export interface Match {
  ok: boolean;
  /** Kryteria, których nie dało się sprawdzić, bo portal nie podał pola. */
  missing: string[];
}

/** Brak danych nigdy nie odrzuca oferty, tylko trafia do `missing`. */
export function matchOffer(o: OfferFields, c: Criteria): Match {
  const missing: string[] = [];
  let ok = true;

  const range = (label: string, value: number | null, min?: number | null, max?: number | null) => {
    if (min == null && max == null) return;
    if (value == null) missing.push(label);
    else if ((min != null && value < min) || (max != null && value > max)) ok = false;
  };
  range("cena", o.price, c.priceMin, c.priceMax);
  range("metraż", o.areaM2, c.areaMin, c.areaMax);
  range("działka", o.plotM2, c.plotMin, c.plotMax);
  range("pokoje", o.rooms, c.roomsMin);

  if (c.market) {
    if (o.market == null) missing.push("rynek");
    else if (o.market !== c.market) ok = false;
  }
  if (c.privateOnly) {
    if (o.isPrivate == null) missing.push("sprzedający");
    else if (!o.isPrivate) ok = false;
  }
  return { ok, missing };
}

export function otodomId(url: string | null): string | null {
  if (!url) return null;
  const m = url.match(/^https?:\/\/(?:www\.)?otodom\.pl\/.*-(ID[A-Za-z0-9]+)(?:\.html)?(?:[?#].*)?$/);
  return m ? m[1]! : null;
}

/**
 * Klucz „domu”. Łączymy tylko pewne duplikaty: ogłoszenie z linkiem do Otodom
 * dostaje ten sam klucz co oryginał w Otodom. Podobieństw nie zgadujemy.
 */
export function offerKey(sourceId: string, o: Pick<RawOffer, "sourceId" | "url" | "externalUrl">): string {
  const id = otodomId(o.externalUrl) ?? (sourceId === "otodom" ? otodomId(o.url) : null);
  return id ? `otodom:${id}` : `${sourceId}:${o.sourceId}`;
}

export const PRIORITY = ["otodom", "olx", "gratka", "adresowo"];

/** Scala pola z kilku ogłoszeń tego samego domu: pierwsza niepusta wartość wg priorytetu portali. */
export function mergeListings<T extends { source: string }>(listings: T[]): T {
  const rank = (s: string) => (PRIORITY.indexOf(s) + 1 || PRIORITY.length + 1);
  const sorted = [...listings].sort((a, b) => rank(a.source) - rank(b.source));
  const merged = { ...sorted[0]! } as Record<string, unknown>;
  for (const l of sorted.slice(1)) {
    for (const [k, v] of Object.entries(l)) if (merged[k] == null) merged[k] = v;
  }
  return merged as T;
}

type Comparable = Pick<OfferFields, "price" | "areaM2" | "plotM2" | "rooms">;

/**
 * Czy dwa ogłoszenia mogą dotyczyć tego samego domu; im mniejsza liczba, tym bliżej.
 * To tylko podpowiedź do potwierdzenia: bliźniaki w jednej inwestycji wyglądają tak samo.
 */
export function similarity(a: Comparable, b: Comparable): number | null {
  if (!a.price || !a.areaM2 || !b.price || !b.areaM2) return null;
  const price = Math.abs(a.price - b.price) / a.price;
  const area = Math.abs(a.areaM2 - b.areaM2) / a.areaM2;
  const plot = a.plotM2 && b.plotM2 ? Math.abs(a.plotM2 - b.plotM2) / a.plotM2 : null;
  const sameRooms = a.rooms != null && a.rooms === b.rooms;
  // portale podają raz metraż użytkowy, raz całkowity: przy tej samej cenie i działce albo pokojach dopuszczamy więcej
  const areaLimit = price <= 0.005 && (sameRooms || (plot != null && plot <= 0.02)) ? 0.2 : 0.05;
  if (price > 0.05 || area > areaLimit) return null;
  const rooms = a.rooms != null && b.rooms != null && !sameRooms ? 0.05 : 0;
  return price + area + Math.min(plot ?? 0, 0.2) + rooms;
}

/**
 * Czy nowe ogłoszenie może być usuniętym domem wystawionym ponownie; im mniejsza liczba, tym bliżej.
 * Cena mogła w międzyczasie spaść dowolnie, za to dom i działka się nie zmieniają. To też tylko podpowiedź.
 */
export function relistScore(old: Comparable, next: Comparable): number | null {
  if (!old.areaM2 || !next.areaM2) return null;
  const price = old.price && next.price ? (next.price - old.price) / old.price : 0;
  const area = Math.abs(old.areaM2 - next.areaM2) / old.areaM2;
  const plot = old.plotM2 && next.plotM2 ? Math.abs(old.plotM2 - next.plotM2) / old.plotM2 : 0;
  const sameRooms = old.rooms != null && old.rooms === next.rooms;
  // ta sama cena: portal mógł podać metraż całkowity zamiast użytkowego
  const areaLimit = old.price && Math.abs(price) <= 0.005 && sameRooms ? 0.2 : 0.05;
  if (price > 0.1 || area > areaLimit || plot > 0.05) return null;
  // duża obniżka nie może wypchnąć domu poza pierwsze propozycje, stąd górna granica
  return Math.min(Math.abs(price), 0.1) + area + plot + (old.rooms != null && next.rooms != null && !sameRooms ? 0.05 : 0);
}
