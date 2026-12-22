import { BlockedError } from "./types.ts";
import type { Criteria, Http, PlaceRef, RawOffer, Source } from "./types.ts";

export const MAX_PAGES = 10;

export interface CollectResult {
  status: "ok" | "truncated" | "error" | "blocked";
  found: number;
  error: string | null;
}

/**
 * Przechodzi strony wyników jednego portalu dla podanych miejsc. Oferty oddaje
 * stronami przez `onPage`, więc błąd w połowie nie traci tego, co już zebrano.
 */
export async function collect(
  source: Source,
  criteria: Criteria,
  places: PlaceRef[],
  http: Http,
  onPage: (offers: RawOffer[]) => void,
): Promise<CollectResult> {
  const seen = new Set<string>();
  let truncated = false;
  try {
    for (const place of places) {
      let page: string | null = null;
      for (let n = 0; ; n++) {
        if (n === MAX_PAGES) {
          truncated = true;
          break;
        }
        const res = await source.search(criteria, place, page, http);
        const fresh = res.offers.filter((o) => !seen.has(o.sourceId));
        fresh.forEach((o) => seen.add(o.sourceId));
        onPage(fresh);
        if (!res.next || res.next === page) break;
        page = res.next;
      }
    }
  } catch (e) {
    return {
      status: e instanceof BlockedError ? "blocked" : "error",
      found: seen.size,
      error: e instanceof Error ? e.message : String(e),
    };
  }
  return { status: truncated ? "truncated" : "ok", found: seen.size, error: null };
}
