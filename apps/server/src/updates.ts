import { BlockedError, GoneError, PRIORITY } from "@agg/core";
import type { Http, OfferPage, Source } from "@agg/core";
import type { Fetch } from "@agg/sources";
import { unavailable } from "./elsewhere.ts";
import { saveImage } from "./images.ts";
import type { SavedListing, Snapshot, Store } from "./store.ts";

/** Częściej niż co tyle nie pytamy portalu o to samo ogłoszenie, choćby aplikację otwierano w kółko. */
export const CHECK_AGE_MS = 3600_000;

const number = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 2 });
const show = (v: number | null, unit: string) => (v == null ? "brak danych" : `${number.format(v)}${unit}`);
const rank = (source: string) => PRIORITY.indexOf(source) >>> 0;

/**
 * To samo zdjęcie bywa podawane pod różnymi adresami: w `olxcdn` nazwa pliku siedzi w tokenie,
 * a reszta adresu to rozmiar i podpis.
 */
export function imageKey(url: string | null): string | null {
  if (!url) return null;
  const token = url.match(/\/files\/[\w-]+\.([\w-]+)\.[\w-]+\//)?.[1];
  if (token) {
    try {
      const { fn } = JSON.parse(Buffer.from(token, "base64url").toString());
      if (fn) return String(fn);
    } catch {
      // nie ten rodzaj tokenu: porównamy adres
    }
  }
  return url.split(/[?;]/)[0]!;
}

const snapshotOf = ({ offer, description }: OfferPage): Snapshot => ({
  title: offer.title,
  price: offer.price,
  areaM2: offer.areaM2,
  plotM2: offer.plotM2,
  rooms: offer.rooms,
  location: offer.location,
  image: imageKey(offer.imageUrl),
  description: description ?? null,
});

/** Sprawdza strony ogłoszeń zapisanych w grupach i notuje, co się zmieniło. */
export function createUpdates(
  store: Store, sources: Source[], https: Map<string, Http>, imageDir: string, fetchFn: Fetch, checkAgeMs = CHECK_AGE_MS,
) {
  let job: Promise<void> | null = null;
  /** Czego nie udało się sprawdzić za ostatnim razem. */
  const problems = new Set<string>();

  /** Ogłoszenie, z którego karta bierze cenę, nazwę i zdjęcie: pierwsze istniejące wg kolejności portali. */
  const primary = (listings: SavedListing[]) =>
    [...listings].sort((a, b) => rank(a.source) - rank(b.source)).find((l) => !store.check(l.url)?.gone);

  async function compare(source: Source, listing: SavedListing, all: SavedListing[], page: OfferPage) {
    const { offerId, url } = listing;
    const before = store.check(url);
    const was = before?.snapshot;
    const now = snapshotOf(page);
    const main = primary(all)?.url === url || (before?.gone && rank(source.id) <= rank(primary(all)?.source ?? ""));
    const on = `na ${source.label}`;
    if (before?.gone) store.addChange(offerId, `Ogłoszenie wróciło ${on}.`);

    // cenę porównujemy od pierwszego razu: z kartą albo z ostatnią ceną z listy wyników
    const oldPrice = was ? was.price : main ? store.cardPrice(offerId) : listing.price;
    if (oldPrice !== now.price) store.addChange(offerId, `Cena ${on}: ${show(oldPrice, " zł")} → ${show(now.price, " zł")}`);

    // reszta różni się między listą a stroną ogłoszenia, więc porównujemy tylko dwa pobrania strony
    if (was) {
      const fields = [["areaM2", "Metraż domu", " m²"], ["plotM2", "Działka", " m²"], ["rooms", "Liczba pokoi", ""]] as const;
      for (const [key, label, unit] of fields) {
        if (was[key] != null && now[key] != null && was[key] !== now[key]) {
          store.addChange(offerId, `${label} ${on}: ${show(was[key], unit)} → ${show(now[key], unit)}`);
        }
      }
      if (was.title !== now.title) store.addChange(offerId, `Nowy tytuł ${on}: „${now.title}”`);
      if (was.location && now.location && was.location !== now.location) store.addChange(offerId, `Lokalizacja ${on}: ${now.location}`);
      if (was.description && now.description && was.description !== now.description) store.addChange(offerId, `Zmienił się opis ${on}.`);
      if (was.image && now.image && was.image !== now.image) {
        store.addChange(offerId, `Nowe zdjęcie główne ${on}.`);
        const imageUrl = page.offer.imageUrl!;
        if (main) {
          store.updateCards(offerId, { imageUrl, imageFile: await saveImage(sources, imageDir, offerId, imageUrl, fetchFn) });
        }
      }
      if (main && was.title !== now.title) store.updateCards(offerId, { title: now.title });
    }

    if (now.description) store.saveDescription(url, now.description);
    store.saveGeo(url, page.geo ?? null);
    store.updateListingPrice(url, now.price);
    store.saveCheck(url, { checkedAt: Date.now(), okAt: Date.now(), snapshot: now, gone: false });
  }

  async function checkSource(source: Source, listings: SavedListing[], all: SavedListing[]) {
    for (const listing of listings) {
      const before = store.check(listing.url);
      if (!source.fetchOffer || (before && Date.now() - before.checkedAt < checkAgeMs)) continue;
      const reason = unavailable(store, source);
      if (reason) return void problems.add(reason);
      const siblings = all.filter((l) => l.offerId === listing.offerId);
      const cardBefore = store.cardPrice(listing.offerId);
      let vanished = false;
      const attempt = { checkedAt: Date.now(), okAt: before?.okAt ?? null, snapshot: before?.snapshot ?? null };
      try {
        await compare(source, listing, siblings, await source.fetchOffer(listing.url, https.get(source.id)!));
      } catch (e) {
        if (e instanceof GoneError) {
          vanished = !before?.gone;
          if (vanished) store.addChange(listing.offerId, `Ogłoszenie zniknęło z ${source.label} (usunięte lub nieaktualne).`);
          store.saveCheck(listing.url, { ...attempt, okAt: Date.now(), gone: true });
        } else {
          problems.add((e as Error).message);
          if (e instanceof BlockedError) return void store.setSourceBlocked(source.id, Date.now());
          store.saveCheck(listing.url, { ...attempt, gone: before?.gone ?? false });
          continue;
        }
      }
      // karta pokazuje cenę z głównego ogłoszenia; dopóki go nie sprawdziliśmy, zostaje, jak była
      const price = primary(siblings);
      const snapshot = price && store.check(price.url)?.snapshot;
      if (snapshot) store.updateCards(listing.offerId, { price: snapshot.price });
      if (vanished && snapshot && snapshot.price !== cardBefore) {
        store.addChange(listing.offerId, `Cena na karcie: ${show(cardBefore, " zł")} → ${show(snapshot.price, " zł")}`);
      }
    }
  }

  async function execute() {
    problems.clear();
    const all = store.savedListings();
    // portale równolegle, w obrębie portalu po kolei, żeby po odmowie przestać pytać
    await Promise.all(sources.map((s) => checkSource(s, all.filter((l) => l.source === s.id), all)));
  }

  return {
    start(): Promise<void> {
      job ??= execute()
        .catch((e) => console.error("Sprawdzanie zapisanych ofert:", e))
        .finally(() => (job = null));
      return job;
    },
    state: () => ({ checking: job != null, changes: store.unseenChanges(), problems: [...problems] }),
  };
}
