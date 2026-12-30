import { BlockedError, otodomId, relistScore, similarity } from "@agg/core";
import type { Criteria, Http, OfferRegion, RawOffer, Source } from "@agg/core";
import type { createDirectory } from "./directory.ts";
import { BLOCK_PAUSE_MS } from "./runner.ts";
import type { OfferGeo, Relisted, Store } from "./store.ts";

/** Ile stron wyników przejrzeć na portalu, szukając tego samego domu. */
const MAX_PAGES = 3;
/** Ile podobnych ogłoszeń z jednego portalu pokazać do potwierdzenia. */
const MAX_CANDIDATES = 3;
/** Po takim czasie pobieramy opis od nowa. */
const DESCRIPTION_AGE_MS = 7 * 24 * 3600_000;
/** Z którego portalu brać opis, gdy dom jest na kilku. */
const DESCRIPTION_ORDER = ["otodom", "olx", "adresowo"];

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

export interface Located {
  offerId: number;
  geo: OfferGeo | null;
  /** Miejscowość z ogłoszenia; karty w grupach jej nie niosą. */
  location: string | null;
  notes: string[];
}

export interface Details {
  offerId: number;
  /** Adres ogłoszenia, z którego pochodzi opis. */
  url: string | null;
  description: string | null;
  fetchedAt: number | null;
  notes: string[];
}

/** Dlaczego teraz nie pytamy portalu; `null`, gdy można. */
export function unavailable(store: Store, source: Source): string | null {
  const setting = store.sourceSetting(source.id);
  if (!setting.enabled) return `${source.label}: portal wyłączony w ustawieniach.`;
  if (setting.blockedAt && Date.now() - setting.blockedAt < BLOCK_PAUSE_MS) return `${source.label}: przerwa po odmowie dostępu.`;
  return null;
}

export function createElsewhere(
  store: Store, sources: Source[], https: Map<string, Http>, directory: ReturnType<typeof createDirectory>,
) {
  const usable = (source: Source) => unavailable(store, source);

  /** Zapamiętuje odmowę portalu tak jak przy zwykłym wyszukiwaniu. */
  async function guarded<T>(source: Source, job: () => Promise<T>): Promise<T> {
    try {
      return await job();
    } catch (e) {
      if (e instanceof BlockedError) store.setSourceBlocked(source.id, Date.now());
      throw e;
    }
  }

  /** Pobiera stronę ogłoszenia; przy okazji zapamiętuje opis, położenie i region. */
  async function page(source: Source, url: string) {
    const full = await guarded(source, () => source.fetchOffer!(url, https.get(source.id)!));
    if (full.description) store.saveDescription(url, full.description);
    store.savePage(url, full);
    return full;
  }

  /** Odnośniki portali do miejscowości: najpierw sama miejscowość, potem szersze obszary o tej nazwie. */
  async function places(region: OfferRegion) {
    const { suggestions } = await directory.search(region.locality);
    return suggestions
      .filter((s) => s.voivodeship === region.voivodeship && (!region.county || !s.county || s.county === region.county))
      .sort((a, b) => Number(b.level === "locality") - Number(a.level === "locality"));
  }

  /** Czy opis kandydata to ten sam tekst, który miało któreś z dotychczasowych ogłoszeń. */
  async function sameText(source: Source, url: string, offerId: number): Promise<boolean> {
    const start = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 300);
    const known = store.offer(offerId)!.listings.flatMap((l) => store.description(l.url)?.text ?? []).map(start);
    if (!known.length || !source.fetchOffer) return false;
    try {
      const { description } = await page(source, url);
      return description != null && known.includes(start(description));
    } catch {
      return false;
    }
  }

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

    /**
     * Szuka usuniętego domu pod nowym adresem na wskazanych portalach. Zapisuje propozycje do potwierdzenia
     * i zwraca te, których wcześniej nie było. `published` to portale, na których ten dom na pewno jest.
     */
    async relisted(offerId: number, targets: Source[]) {
      const result = { found: [] as (Relisted & { offerId: number })[], published: [] as string[], notes: [] as string[] };
      const offer = store.offer(offerId);
      if (!offer || !targets.length) return result;
      const region = store.region(offerId);
      if (!region) {
        result.notes.push(`${offer.title}: nie znam miejscowości, więc nie ma gdzie szukać nowego ogłoszenia.`);
        return result;
      }
      // działkę i pokoje zna czasem tylko strona ogłoszenia, którą czytaliśmy, zanim zniknęła
      const base = { price: offer.price, areaM2: offer.areaM2, plotM2: offer.plotM2, rooms: offer.rooms };
      for (const listing of offer.listings) {
        const snapshot = store.check(listing.url)?.snapshot;
        base.plotM2 ??= snapshot?.plotM2 ?? null;
        base.rooms ??= snapshot?.rooms ?? null;
      }
      if (!base.areaM2) return result;
      const fits = await places(region);
      const criteria: Criteria = {
        placeIds: [],
        priceMin: base.price == null ? null : Math.floor(base.price * 0.8),
        priceMax: base.price == null ? null : Math.ceil(base.price * 1.1),
        areaMin: Math.floor(base.areaM2 * 0.8), areaMax: Math.ceil(base.areaM2 * 1.2),
      };
      const known = new Set(offer.listings.map((l) => l.url));

      await Promise.all(targets.map(async (source) => {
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
              if (known.has(o.url) || store.check(o.url)?.gone || store.knowsRelisted(offerId, o.url)) continue;
              const score = relistScore(base, o);
              if (score != null) close.push({ score, offer: o });
            }
            token = current.next;
            if (!token) break;
          }
        } catch (e) {
          result.notes.push((e as Error).message);
        }
        const waiting = store.relisted(offerId).filter((r) => r.source === source.id).length;
        for (const { offer: o } of close.sort((a, b) => a.score - b.score).slice(0, Math.max(0, MAX_CANDIDATES - waiting))) {
          const id = store.saveListing(source.id, o);
          // link do tego samego oryginału w Otodom: to na pewno ten dom, nie ma o co pytać
          if (id === offerId) {
            result.published.push(source.label);
            continue;
          }
          const other = store.offer(id)!;
          // dom zapisany osobno w grupie ma już swoją kartę
          if (other.groupIds.length) continue;
          const same = await sameText(source, o.url, offerId);
          store.addRelisted(offerId, source.id, o.url, same);
          result.found.push({
            offerId: id, source: source.id, url: o.url, title: o.title, price: o.price, areaM2: o.areaM2,
            imageUrl: o.imageUrl, sameText: same,
          });
        }
      }));
      store.refreshLinks(offerId);
      return result;
    },

    /** Położenie domu na mapie; portal pytamy tylko wtedy, gdy jeszcze go nie znamy. */
    async locate(offerId: number): Promise<Located | null> {
      const offer = store.offer(offerId);
      if (!offer) return null;
      const notes: string[] = [];
      for (const listing of offer.listings) {
        const known = store.offerGeo(offerId);
        if (known && !known.fromLocality) break;
        const source = sources.find((s) => s.id === listing.source);
        if (!source?.fetchOffer || store.hasGeo(listing.url) || store.check(listing.url)?.gone) continue;
        const reason = usable(source);
        if (reason) {
          notes.push(reason);
          continue;
        }
        try {
          await page(source, listing.url);
        } catch (e) {
          notes.push((e as Error).message);
        }
      }
      return { offerId, geo: store.offerGeo(offerId), location: offer.location, notes };
    },

    /** Opis domu z jednego z jego ogłoszeń; zapamiętany nie wymaga zapytania do portalu. */
    async details(offerId: number): Promise<Details | null> {
      const offer = store.offer(offerId);
      if (!offer) return null;
      const rank = (source: string) => DESCRIPTION_ORDER.indexOf(source) >>> 0;
      const listings = [...offer.listings].sort((a, b) => rank(a.source) - rank(b.source));
      const saved = listings
        .flatMap((l) => {
          const d = store.description(l.url);
          return d ? [{ url: l.url, description: d.text, fetchedAt: d.fetchedAt }] : [];
        })
        .sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
      if (saved && Date.now() - saved.fetchedAt < DESCRIPTION_AGE_MS) return { offerId, ...saved, notes: [] };

      const notes: string[] = [];
      for (const listing of listings) {
        const source = sources.find((s) => s.id === listing.source);
        if (!source?.fetchOffer) continue;
        const reason = usable(source);
        if (reason) {
          notes.push(reason);
          continue;
        }
        try {
          const { description } = await page(source, listing.url);
          if (description) return { offerId, url: listing.url, description, fetchedAt: Date.now(), notes };
          notes.push(`${source.label}: ogłoszenie nie ma opisu.`);
        } catch (e) {
          notes.push((e as Error).message);
        }
      }
      // ogłoszenie mogło zniknąć: starszy opis jest lepszy niż żaden
      return saved ? { offerId, ...saved, notes } : { offerId, url: null, description: null, fetchedAt: null, notes };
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

      const fits = await places(region);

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
