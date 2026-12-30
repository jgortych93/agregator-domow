import { parsePlaceQuery, slugify, suggestPlaces } from "@agg/core";
import type { Http, PlaceSuggestion, Source } from "@agg/core";
import type { Store } from "./store.ts";

/** Listy miejsc zmieniają się rzadko. */
export const MAX_AGE_MS = 30 * 24 * 3600_000;
/** Ile razy dopytać portal o województwo przy jednym wyszukaniu. */
export const MAX_LOOKUPS = 12;
/** Ile brakujących miejscowości sprawdzić przy jednym wyszukaniu; reszta przy następnym. */
export const MAX_FINDS = 6;
/** Po takim czasie pytamy ponownie o miejscowość, której portal nie miał. */
const NOT_FOUND_AGE_MS = 24 * 3600_000;

export interface PlaceSearchResult {
  suggestions: PlaceSuggestion[];
  /** Nazwy zaczynające się tak samo, gdy nic nie pasuje dokładnie. */
  similar: string[];
  errors: { source: string; message: string }[];
}

export function createDirectory(store: Store, sources: Source[], https: Map<string, Http>) {
  const loading = new Map<string, Promise<void>>();
  const notFound = new Map<string, number>();

  function ensure(source: Source): Promise<void> {
    const updated = store.placeIndexUpdatedAt(source.id);
    if (updated && Date.now() - updated < MAX_AGE_MS) return Promise.resolve();
    let job = loading.get(source.id);
    if (!job) {
      job = source.listPlaces!(https.get(source.id)!)
        .then((entries) => store.replacePlaceIndex(source.id, entries))
        .finally(() => loading.delete(source.id));
      loading.set(source.id, job);
    }
    return job;
  }

  /** Dopisuje do list miejscowości, których portal na nich nie pokazuje. */
  async function complete(source: Source, text: string, entries: ReturnType<Store["placeEntries"]>) {
    const missing = suggestPlaces(text, entries).flatMap((s) => {
      const { name, voivodeship, county } = s;
      // miasta na prawach powiatu są na listach, więc ich nie szukamy
      if (s.level !== "locality" || source.id in s.refs || !voivodeship || !county || county === slugify(name)) return [];
      const id = [source.id, voivodeship, county, slugify(name)].join("|");
      return Date.now() - (notFound.get(id) ?? 0) < NOT_FOUND_AGE_MS ? [] : [{ id, name, voivodeship, county }];
    });
    for (const { id, ...target } of missing.slice(0, MAX_FINDS)) {
      const found = await source.findPlace!(target, https.get(source.id)!);
      if (!found) {
        notFound.set(id, Date.now());
        continue;
      }
      const entry = { ...found, level: "locality" as const, voivodeship: target.voivodeship, county: target.county, commune: null };
      store.addPlaceEntry(source.id, entry);
      entries.push({ ...entry, source: source.id });
    }
  }

  async function search(query: string): Promise<PlaceSearchResult> {
    const { key, text } = parsePlaceQuery(query);
    const errors: PlaceSearchResult["errors"] = [];
    if (!key) return { suggestions: [], similar: [], errors };
    const active = sources.filter((s) => s.listPlaces && store.sourceSetting(s.id).enabled);
    const fail = (s: Source, e: unknown) => errors.push({ source: s.id, message: (e as Error).message });
    // nieudane odświeżenie nie przeszkadza korzystać ze starej listy
    await Promise.all(active.map((s) => ensure(s).catch((e) => fail(s, e))));

    const entries = store.placeEntries(key, active.map((s) => s.id));
    for (const source of active) {
      if (!source.describePlace) continue;
      const unknown = entries.filter((e) => e.source === source.id && e.voivodeship == null).slice(0, MAX_LOOKUPS);
      try {
        for (const entry of unknown) {
          const info = await source.describePlace(entry.ref, https.get(source.id)!);
          if (!info) continue;
          store.setPlaceRegion(source.id, entry.ref, info.name, info.voivodeship);
          Object.assign(entry, info);
        }
      } catch (e) {
        fail(source, e);
      }
    }
    for (const source of active) {
      if (source.findPlace) await complete(source, text, entries).catch((e) => fail(source, e));
    }
    return { suggestions: suggestPlaces(query, entries), similar: entries.length ? [] : store.similarPlaces(key), errors };
  }

  /**
   * Dopisuje do zapisanego miejsca portal, który doszedł później, o ile lista miejsc wskazuje dokładnie
   * to samo miejsce (zgodne dotychczasowe linki). Zwraca `false`, gdy warto spróbować ponownie.
   */
  async function fill(place: { id: number; name: string; refs: Record<string, string> }, sourceId: string): Promise<boolean> {
    // „Grzędzice (zachodniopomorskie)” → „Grzędzice”
    const { suggestions, errors } = await search(place.name.replace(/\s*\([^)]*\)\s*$/, ""));
    const same = suggestions.filter((s) => {
      const shared = Object.entries(place.refs).filter(([source]) => s.refs[source] != null);
      return shared.length > 0 && shared.every(([source, ref]) => s.refs[source] === ref);
    });
    // „Police” to miasto, nie gmina o tej nazwie (tej szuka się z dopiskiem „gmina”)
    const towns = same.filter((s) => s.level === "locality");
    const refs = [...new Set((towns.length ? towns : same).flatMap((s) => s.refs[sourceId] ?? []))];
    if (refs.length === 1) store.addPlaceRef(place.id, sourceId, refs[0]!);
    return !errors.some((e) => e.source === sourceId);
  }

  return { search, fill };
}
