import { collect } from "@agg/core";
import type { Http, Source } from "@agg/core";
import type { createDirectory } from "./directory.ts";
import type { Store } from "./store.ts";

/** Po odmowie dostępu automat nie pyta portalu przez dobę. Ręczne odświeżenie pyta. */
export const BLOCK_PAUSE_MS = 24 * 3600_000;

/** Uwaga przy wyniku portalu, który szukał bez promienia choć w części miejsc. */
function radiusNote(source: Source, refs: string[]): string | null {
  if (!source.supportsRadius) {
    return "Bez promienia: ten portal go nie obsługuje, więc to oferty tylko z samych wybranych miejsc. Odfiltruj go sam, jeśli przeszkadza.";
  }
  if (refs.every((ref) => source.supportsRadius!(ref))) return null;
  return "Promień nie działa tu dla części miejsc (np. powiatów i gmin): dla nich to oferty tylko z ich granic.";
}

export function createRunner(
  store: Store, sources: Source[], https: Map<string, Http>, directory: ReturnType<typeof createDirectory>,
) {
  const running = new Map<number, Promise<void>>();
  /** Miejsca, którym już szukaliśmy nowego portalu. */
  const filled = new Set<string>();

  const pausedFor = (source: Source, auto: boolean) => {
    const { blockedAt } = store.sourceSetting(source.id);
    return auto && blockedAt != null && Date.now() - blockedAt < BLOCK_PAUSE_MS;
  };

  /** Miejsca zapisane przed dodaniem portalu nie mają do niego linku. */
  async function fillPlaces(placeIds: number[], chosen: Source[], auto: boolean) {
    for (const source of chosen) {
      if (!source.fillPlaces || !store.sourceSetting(source.id).enabled || pausedFor(source, auto)) continue;
      for (const place of store.places()) {
        const key = `${place.id}|${source.id}`;
        if (!placeIds.includes(place.id) || place.refs[source.id] != null || filled.has(key)) continue;
        try {
          if (await directory.fill(place, source.id)) filled.add(key);
        } catch (e) {
          console.error(`${source.label}, miejsce „${place.name}”:`, e);
        }
      }
    }
  }

  async function execute(searchId: number, auto: boolean) {
    const search = store.search(searchId);
    if (!search) return;
    const only = search.criteria.sources;
    const chosen = only ? sources.filter((s) => only.includes(s.id)) : sources;
    await fillPlaces(search.criteria.placeIds, chosen, auto);
    const places = store.places().filter((p) => search.criteria.placeIds.includes(p.id));

    await Promise.all(
      chosen.map(async (source) => {
        const setting = store.sourceSetting(source.id);
        const refs = places.flatMap((p) => (p.refs[source.id] != null ? [p.refs[source.id]!] : []));
        if (!setting.enabled) return store.setRun(searchId, source.id, "skipped", 0, "Portal wyłączony w ustawieniach.");
        if (!refs.length) return store.setRun(searchId, source.id, "skipped", 0, "Brak linku do tego portalu w wybranych miejscach.");
        if (pausedFor(source, auto)) {
          return store.setRun(searchId, source.id, "blocked", 0, "Portal niedawno odmówił dostępu. Automat odczeka dobę.");
        }

        const note = search.criteria.radiusKm ? radiusNote(source, refs) : null;
        store.setRun(searchId, source.id, "running", 0, note);
        let found = 0;
        const result = await collect(source, search.criteria, refs, https.get(source.id)!, (offers) => {
          store.saveOffers(searchId, source.id, offers);
          found += offers.length;
          store.setRun(searchId, source.id, "running", found, note);
        });
        const message = [result.error, note].filter(Boolean).join(" ") || null;
        store.setRun(searchId, source.id, result.status, result.found, message);
        store.setSourceBlocked(source.id, result.status === "blocked" ? Date.now() : null);
      }),
    );
    store.setLastRun(searchId);
  }

  return {
    isRunning: (searchId: number) => running.has(searchId),
    run(searchId: number, auto = false): Promise<void> {
      let job = running.get(searchId);
      if (!job) {
        job = execute(searchId, auto)
          .catch((e) => console.error(`Wyszukiwanie ${searchId}:`, e))
          .finally(() => running.delete(searchId));
        running.set(searchId, job);
      }
      return job;
    },
    /** Uruchamia po kolei wyszukiwania, którym minął czas odświeżania. */
    async runDue(now = Date.now()) {
      for (const s of store.searches()) {
        if (s.refreshHours > 0 && now - (s.lastRunAt ?? 0) >= s.refreshHours * 3600_000) {
          await this.run(s.id, true);
        }
      }
    },
  };
}

export type Runner = ReturnType<typeof createRunner>;
