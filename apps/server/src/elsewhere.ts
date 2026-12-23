import { BlockedError, otodomId, similarity } from "@agg/core";
import type { Criteria, Http, OfferRegion, RawOffer, Source } from "@agg/core";
import type { createDirectory } from "./directory.ts";
import { BLOCK_PAUSE_MS } from "./runner.ts";
import type { Store } from "./store.ts";

/** Ile stron wyników przejrzeć na portalu, szukając tego samego domu. */
const MAX_PAGES = 3;
/** Ile podobnych ogłoszeń z jednego portalu pokazać do potwierdzenia. */
const MAX_CANDIDATES = 3;

export class LinkError extends Error {
  statusCode = 400;
}

/** Jedna znana oferta; może mieć już ogłoszenia z kilku portali. */
export interface Candidate {
  offerId: number;
  links: { source: string; url: string }[];
  title: string;
  price: number | null;
  areaM2: number | null;
  plotM2: number | null;
  rooms: number | null;
  imageUrl: string | null;
}

export interface ElsewhereResult {
  offerId: number;
  /** Portale dołączone od razu, bo ogłoszenie wskazuje ten sam dom. */
  merged: string[];
  candidates: Candidate[];
  notes: string[];
}

export function createElsewhere(
  store: Store, sources: Source[], https: Map<string, Http>, directory: ReturnType<typeof createDirectory>,
) {
  function usable(source: Source): string | null {
    const setting = store.sourceSetting(source.id);
    if (!setting.enabled) return `${source.label}: portal wyłączony w ustawieniach.`;
    if (setting.blockedAt && Date.now() - setting.blockedAt < BLOCK_PAUSE_MS) return `${source.label}: przerwa po odmowie dostępu.`;
    return null;
  }

  /** Zapamiętuje odmowę portalu tak jak przy zwykłym wyszukiwaniu. */
  async function guarded<T>(source: Source, job: () => Promise<T>): Promise<T> {
    try {
      return await job();
    } catch (e) {
      if (e instanceof BlockedError) store.setSourceBlocked(source.id, Date.now());
      throw e;
    }
  }

  const page = (source: Source, url: string) => guarded(source, () => source.fetchOffer!(url, https.get(source.id)!));

  function identify(link: string): { source: Source; url: string } | null {
    for (const source of sources) {
      const url = source.parseOfferUrl?.(link);
      if (url) return { source, url };
    }
    return null;
  }

  /** Ogłoszenie OLX bywa kopią z Otodom i podaje link do oryginału: to pewne dopasowanie. */
  async function followOriginal(offer: RawOffer) {
    const original = offer.externalUrl && otodomId(offer.externalUrl) ? identify(offer.externalUrl) : null;
    if (!original || usable(original.source) || store.offerIdByUrl(original.source.id, original.url) != null) return;
    try {
      store.saveListing(original.source.id, (await page(original.source, original.url)).offer);
    } catch {
      // oryginał bywa już usunięty; zostaje samo ogłoszenie z linku
    }
  }

  return {
    /** Numer oferty dla wklejonego linku; nieznane ogłoszenie pobiera z portalu. */
    async fromLink(link: string): Promise<number> {
      const found = identify(link);
      if (!found) throw new LinkError("To nie jest link do ogłoszenia z Otodom, OLX ani Adresowo.");
      const known = store.offerIdByUrl(found.source.id, found.url);
      if (known != null) return known;
      const reason = usable(found.source);
      if (reason) throw new LinkError(reason);
      let offer: RawOffer;
      try {
        offer = (await page(found.source, found.url)).offer;
      } catch (e) {
        throw new LinkError(`Nie udało się pobrać ogłoszenia. ${(e as Error).message}`);
      }
      await followOriginal(offer);
      return store.saveListing(found.source.id, offer);
    },

    /** Szuka tego samego domu na portalach, których oferta jeszcze nie ma. */
    async search(offerId: number): Promise<ElsewhereResult | null> {
      const offer = store.offer(offerId);
      if (!offer) return null;
      const present = new Set(offer.listings.map((l) => l.source));
      const missing = sources.filter((s) => !present.has(s.id));
      const result: ElsewhereResult = { offerId, merged: [], candidates: [], notes: [] };
      if (!missing.length) return result;

      let region: OfferRegion | null = null;
      // strona ogłoszenia zna więcej niż lista wyników (np. działkę w Adresowo)
      const base = { price: offer.price, areaM2: offer.areaM2, plotM2: offer.plotM2, rooms: offer.rooms };
      for (const listing of offer.listings) {
        const source = sources.find((s) => s.id === listing.source);
        if (!source?.fetchOffer || usable(source)) continue;
        try {
          const full = await page(source, listing.url);
          region = full.region;
          base.plotM2 ??= full.offer.plotM2;
          base.rooms ??= full.offer.rooms;
        } catch (e) {
          result.notes.push((e as Error).message);
        }
        if (region) break;
      }
      if (!region) {
        result.notes.push("Nie udało się ustalić miejscowości, więc nie ma gdzie szukać.");
        return result;
      }

      const { suggestions } = await directory.search(region.locality);
      const fits = suggestions
        .filter((s) => s.voivodeship === region.voivodeship && (!region.county || !s.county || s.county === region.county))
        // najpierw sama miejscowość, potem szersze obszary o tej nazwie
        .sort((a, b) => Number(b.level === "locality") - Number(a.level === "locality"));

      const near = (v: number | null, part: number) => (v == null ? [null, null] : [Math.floor(v * (1 - part)), Math.ceil(v * (1 + part))]);
      const [priceMin, priceMax] = near(offer.price, 0.05);
      // szerzej niż przy cenie: patrz `similarity`
      const [areaMin, areaMax] = near(base.areaM2, 0.2);
      const criteria: Criteria = { placeIds: [], priceMin, priceMax, areaMin, areaMax };

      await Promise.all(missing.map(async (source) => {
        const reason = usable(source);
        const ref = fits.find((s) => s.refs[source.id] !== undefined)?.refs[source.id];
        if (reason || ref === undefined) {
          result.notes.push(reason ?? `${source.label}: nie ma na liście miejscowości ${region.locality}.`);
          return;
        }
        const close: { score: number; offer: RawOffer }[] = [];
        try {
          let token: string | null = null;
          for (let n = 0; n < MAX_PAGES; n++) {
            const current = await guarded(source, () => source.search(criteria, ref, token, https.get(source.id)!));
            for (const o of current.offers) {
              // link do oryginału w Otodom: zapis sam przypisze ogłoszenie do tej samej oferty
              const sure = otodomId(o.externalUrl);
              const same = sure != null && offer.listings.some((l) => otodomId(l.url) === sure);
              if (same) {
                const id = store.saveListing(source.id, o);
                result.offerId = store.mergeOffers(result.offerId, id);
                result.merged.push(source.id);
                return;
              }
              const score = similarity(base, o);
              if (score != null) close.push({ score, offer: o });
            }
            token = current.next;
            if (!token) break;
          }
        } catch (e) {
          result.notes.push((e as Error).message);
        }
        for (const { offer: o } of close.sort((a, b) => a.score - b.score).slice(0, MAX_CANDIDATES)) {
          const id = store.saveListing(source.id, o);
          // portal potrafi podać to samo dwa razy, a dwa portale znaną już wspólną ofertę
          if (id === result.offerId || result.candidates.some((c) => c.offerId === id)) continue;
          const known = store.offer(id)!;
          result.candidates.push({
            offerId: id, links: [], title: known.title, price: known.price, areaM2: known.areaM2,
            plotM2: known.plotM2, rooms: known.rooms, imageUrl: known.imageUrl,
          });
        }
        if (!close.length) result.notes.push(`${source.label}: nie znalazłem podobnego ogłoszenia.`);
      }));
      // dopiero po zapisaniu wszystkiego oferta zna komplet swoich linków
      for (const c of result.candidates) {
        c.links = store.offer(c.offerId)!.listings.map((l) => ({ source: l.source, url: l.url }));
      }
      store.refreshLinks(result.offerId);
      return result;
    },
  };
}
