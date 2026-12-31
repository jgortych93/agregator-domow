import type { PlaceEntry, PlaceLevel } from "./types.ts";

export const VOIVODESHIPS: Record<string, string> = {
  "dolnoslaskie": "dolnośląskie", "kujawsko-pomorskie": "kujawsko-pomorskie", "lubelskie": "lubelskie",
  "lubuskie": "lubuskie", "lodzkie": "łódzkie", "malopolskie": "małopolskie", "mazowieckie": "mazowieckie",
  "opolskie": "opolskie", "podkarpackie": "podkarpackie", "podlaskie": "podlaskie", "pomorskie": "pomorskie",
  "slaskie": "śląskie", "swietokrzyskie": "świętokrzyskie", "warminsko-mazurskie": "warmińsko-mazurskie",
  "wielkopolskie": "wielkopolskie", "zachodniopomorskie": "zachodniopomorskie",
};

export function slugify(s: string): string {
  return s.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

/** Czy każde słowo zapytania występuje w którymś z tekstów; bez względu na wielkość liter i polskie znaki. */
export function matchesText(query: string, ...texts: (string | null | undefined)[]): boolean {
  const text = slugify(texts.filter(Boolean).join(" "));
  return slugify(query).split("-").every((word) => text.includes(word));
}

/** „powiat wielicki” i „gmina Zielonki” zawężają rodzaj jednostki. */
export function parsePlaceQuery(q: string): { text: string; key: string; level: PlaceLevel | null } {
  const m = q.trim().match(/^(powiat|gmina)\s+(.+)$/i);
  const text = m ? m[2]! : q.trim();
  const level = m ? (m[1]!.toLowerCase() === "powiat" ? "county" : "commune") : null;
  return { text, key: slugify(text), level };
}

export interface PlaceSuggestion {
  name: string;
  level: PlaceLevel;
  voivodeship: string | null;
  county: string | null;
  commune: string | null;
  refs: Record<string, string>;
}

type Entry = PlaceEntry & { source: string };

const ORDER: PlaceLevel[] = ["locality", "commune", "county", "district", "voivodeship"];

/** Czy wpis bez dokładnych danych może oznaczać to samo miejsce co podpowiedź. */
function compatible(e: Entry, s: PlaceSuggestion): boolean {
  if (e.voivodeship == null || e.voivodeship !== s.voivodeship) return false;
  if (e.county != null && s.county != null && e.county !== s.county) return false;
  return e.level === "locality" ? s.level === "locality" || s.level === "commune" : e.level === s.level;
}

/**
 * Składa wpisy o tej samej nazwie w podpowiedzi. Otodom daje pełną hierarchię, więc
 * jest szkieletem. Pozostałe dołączamy tylko wtedy, gdy nie ma wątpliwości, o które
 * miejsce chodzi. Inaczej trafiają na listę osobno.
 */
export function suggestPlaces(query: string, entries: Entry[]): PlaceSuggestion[] {
  const { text, level } = parsePlaceQuery(query);
  const own = (e: Entry): PlaceSuggestion => ({
    name: e.name, level: e.level, voivodeship: e.voivodeship, county: e.county, commune: e.commune,
    refs: { [e.source]: e.ref },
  });
  const result = entries.filter((e) => e.source === "otodom").map(own);

  const rest = [...new Set(entries.map((e) => e.source).filter((s) => s !== "otodom"))].sort();
  for (const source of rest) {
    const mine = entries.filter((e) => e.source === source);
    for (const e of mine) {
      // dwa wpisy portalu, których nie odróżnimy: żadnego nie przypisujemy na siłę
      const twins = mine.filter((x) => x.voivodeship === e.voivodeship && x.county === e.county && x.level === e.level);
      const all = result.filter((s) => !(source in s.refs) && compatible(e, s));
      // miasto na prawach powiatu ma pierwszeństwo przed wiejską gminą o tej samej nazwie
      const cities = all.filter((s) => s.level === "locality" && s.county === slugify(s.name));
      const targets = cities.length ? cities : all;
      const counties = new Set(targets.map((s) => s.county).filter(Boolean));
      if (twins.length === 1 && targets.length && counties.size <= 1) targets.forEach((s) => (s.refs[source] = e.ref));
      else result.push(own(e));
    }
  }

  // Nazwę z polskimi znakami bierzemy od portalu, który ją ma, albo z zapytania.
  const spelled = entries.find((e) => e.source !== "otodom" && /[^\x00-\x7f]/.test(e.name))?.name;
  for (const s of result) {
    if (spelled && slugify(spelled) === slugify(s.name)) s.name = spelled;
    else if (slugify(text) === slugify(s.name)) s.name = text.replace(/(^|[\s-])\p{L}/gu, (c) => c.toUpperCase());
  }

  return result
    .filter((s) => !level || s.level === level)
    .sort((a, b) =>
      ORDER.indexOf(a.level) - ORDER.indexOf(b.level) ||
      (a.voivodeship ?? "~").localeCompare(b.voivodeship ?? "~") ||
      (a.county ?? "").localeCompare(b.county ?? ""));
}
