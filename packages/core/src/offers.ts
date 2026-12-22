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

const PRIORITY = ["otodom", "olx", "adresowo"];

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
