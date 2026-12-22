import { parsePlaceQuery, suggestPlaces } from "@agg/core";
import type { Http, PlaceSuggestion, Source } from "@agg/core";
import type { Store } from "./store.ts";

/** Listy miejsc zmieniają się rzadko. */
export const MAX_AGE_MS = 30 * 24 * 3600_000;
/** Ile razy dopytać portal o województwo przy jednym wyszukaniu. */
export const MAX_LOOKUPS = 12;

export interface PlaceSearchResult {
  suggestions: PlaceSuggestion[];
  /** Nazwy zaczynające się tak samo, gdy nic nie pasuje dokładnie. */
  similar: string[];
  errors: { source: string; message: string }[];
}

export function createDirectory(store: Store, sources: Source[], https: Map<string, Http>) {
  const loading = new Map<string, Promise<void>>();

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

  return {
    async search(query: string): Promise<PlaceSearchResult> {
      const { key } = parsePlaceQuery(query);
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
      return { suggestions: suggestPlaces(query, entries), similar: entries.length ? [] : store.similarPlaces(key), errors };
    },
  };
}
