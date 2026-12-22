import { collect } from "@agg/core";
import type { Http, Source } from "@agg/core";
import type { Store } from "./store.ts";

/** Po odmowie dostępu automat nie pyta portalu przez dobę. Ręczne odświeżenie pyta. */
export const BLOCK_PAUSE_MS = 24 * 3600_000;

export function createRunner(store: Store, sources: Source[], https: Map<string, Http>) {
  const running = new Map<number, Promise<void>>();

  async function execute(searchId: number, auto: boolean) {
    const search = store.search(searchId);
    if (!search) return;
    const places = store.places().filter((p) => search.criteria.placeIds.includes(p.id));

    await Promise.all(
      sources.map(async (source) => {
        const setting = store.sourceSetting(source.id);
        const refs = places.flatMap((p) => (p.refs[source.id] != null ? [p.refs[source.id]!] : []));
        if (!setting.enabled) return store.setRun(searchId, source.id, "skipped", 0, "Portal wyłączony w ustawieniach.");
        if (!refs.length) return store.setRun(searchId, source.id, "skipped", 0, "Brak linku do tego portalu w wybranych miejscach.");
        if (auto && setting.blockedAt && Date.now() - setting.blockedAt < BLOCK_PAUSE_MS) {
          return store.setRun(searchId, source.id, "blocked", 0, "Portal niedawno odmówił dostępu. Automat odczeka dobę.");
        }

        store.setRun(searchId, source.id, "running", 0, null);
        let found = 0;
        const result = await collect(source, search.criteria, refs, https.get(source.id)!, (offers) => {
          store.saveOffers(searchId, source.id, offers);
          found += offers.length;
          store.setRun(searchId, source.id, "running", found, null);
        });
        store.setRun(searchId, source.id, result.status, result.found, result.error);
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
