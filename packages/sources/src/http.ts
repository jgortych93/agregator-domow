import { BlockedError, GoneError } from "@agg/core";
import type { Http, Source } from "@agg/core";

/** Uczciwy identyfikator klienta: nie udajemy przeglądarki. */
export const USER_AGENT = "agregator-domow/0.1 (prywatne uzycie)";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/**
 * Klient jednego portalu: jedno zapytanie naraz, przerwa `minDelayMs`,
 * wspólna kolejka dla wszystkich wyszukiwań.
 */
export function createHttp(source: Source, fetchFn: Fetch = fetch, delayMs = source.minDelayMs): Http {
  let queue: Promise<unknown> = Promise.resolve();
  let lastDone = 0;

  async function request(url: string): Promise<string> {
    if (!source.pageHosts.test(new URL(url).hostname)) throw new Error(`${source.label}: adres spoza portalu.`);
    const wait = lastDone + delayMs - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    try {
      const res = await fetchFn(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xml;q=0.9", "Accept-Language": "pl-PL,pl;q=0.9" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 403 || res.status === 429) {
        throw new BlockedError(`${source.label} odmówił dostępu (HTTP ${res.status}).`);
      }
      if (res.status === 404 || res.status === 410) throw new GoneError(`${source.label}: HTTP ${res.status}.`);
      if (!res.ok) throw new Error(`${source.label}: HTTP ${res.status}.`);
      if (res.url && !source.pageHosts.test(new URL(res.url).hostname)) {
        throw new Error(`${source.label}: przekierowanie poza portal.`);
      }
      return await res.text();
    } finally {
      lastDone = Date.now();
    }
  }

  return {
    get(url) {
      const result = queue.then(() => request(url));
      queue = result.catch(() => {});
      return result;
    },
  };
}
