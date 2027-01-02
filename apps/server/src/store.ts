import { matchOffer, mergeListings, offerKey, slugify } from "@agg/core";
import type { Criteria, Geo, Market, OfferPage, OfferRegion, PlaceEntry, RawOffer } from "@agg/core";
import type { Db } from "./db.ts";
import { transaction } from "./db.ts";

export interface Listing {
  source: string;
  url: string;
  title: string;
  price: number | null;
  areaM2: number | null;
  plotM2: number | null;
  rooms: number | null;
  market: Market | null;
  isPrivate: boolean | null;
  location: string | null;
  imageUrl: string | null;
}

export interface Offer extends Omit<Listing, "source" | "url"> {
  id: number;
  listings: { source: string; url: string; price: number | null }[];
  missing: string[];
  isNew: boolean;
  foundAt: number;
  groupIds: number[];
  status: string | null;
  note: string | null;
}

const toListing = (r: any): Listing => ({
  source: r.source,
  url: r.url,
  title: r.title,
  price: r.price,
  areaM2: r.area_m2,
  plotM2: r.plot_m2,
  rooms: r.rooms,
  market: r.market,
  isPrivate: r.is_private == null ? null : r.is_private === 1,
  location: r.location,
  imageUrl: r.image_url,
});

/** To, co porównujemy między dwoma pobraniami strony ogłoszenia. */
export interface Snapshot {
  title: string;
  price: number | null;
  areaM2: number | null;
  plotM2: number | null;
  rooms: number | null;
  location: string | null;
  image: string | null;
  description: string | null;
}

export interface Check {
  checkedAt: number;
  okAt: number | null;
  snapshot: Snapshot | null;
  gone: boolean;
  /** Od kiedy trwa obserwacja usuniętego ogłoszenia. */
  goneSince: number | null;
  /** Kiedy ostatnio szukaliśmy domu pod nowym adresem. */
  searchedAt: number | null;
}

/** Jak długo obserwujemy usunięte ogłoszenie. */
export const WATCH_MS = 30 * 24 * 3600_000;

/** Ogłoszenie, które może być usuniętym domem wystawionym ponownie. */
export interface Relisted {
  source: string;
  url: string;
  title: string;
  price: number | null;
  areaM2: number | null;
  imageUrl: string | null;
  sameText: boolean;
}

/** Ogłoszenie domu zapisanego w którejś grupie. */
export interface SavedListing {
  offerId: number;
  source: string;
  url: string;
  price: number | null;
}

/** Położenie domu na mapie. */
export interface OfferGeo extends Geo {
  /** Ogłoszenie nie dało punktu: to środek innych ofert z tej samej miejscowości. */
  fromLocality: boolean;
}

export function createStore(db: Db) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as any[];
  const get = (sql: string, ...args: any[]) => db.prepare(sql).get(...args) as any;
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args);

  function listingsFor(offerId: number): Listing[] {
    return all("SELECT * FROM listings WHERE offer_id = ? ORDER BY source, source_id", offerId).map(toListing);
  }

  const statusOf = (offerId: number): string | null =>
    get("SELECT status FROM offer_status WHERE offer_id = ?", offerId)?.status ?? null;

  const noteOf = (offerId: number): string | null =>
    get("SELECT note FROM offer_notes WHERE offer_id = ?", offerId)?.note ?? null;

  const isGone = (url: string): boolean => get("SELECT 1 FROM listing_checks WHERE url = ? AND gone = 1", url) != null;

  /** Bez usuniętych ogłoszeń, które na swoim portalu mają już następcę. */
  function current<T extends { source: string; url: string }>(listings: T[]): T[] {
    const alive = new Set(listings.filter((l) => !isGone(l.url)).map((l) => l.source));
    return listings.filter((l) => !alive.has(l.source) || !isGone(l.url));
  }

  /** Portale, na których z ofertą nie ma już żadnego działającego ogłoszenia, bo zniknęły. */
  function goneSources(offerId: number): string[] {
    return [...new Set(current(listingsFor(offerId)).filter((l) => isGone(l.url)).map((l) => l.source))];
  }

  /** Do kiedy obserwujemy usunięte ogłoszenia oferty; `null`, gdy żadne nie zniknęło. */
  function watchUntil(offerId: number): number | null {
    if (!goneSources(offerId).length) return null;
    const since = get(
      "SELECT max(c.gone_since) AS at FROM listings l JOIN listing_checks c ON c.url = l.url WHERE l.offer_id = ? AND c.gone = 1",
      offerId,
    ).at as number | null;
    return since == null ? null : since + WATCH_MS;
  }

  function relisted(offerId: number): Relisted[] {
    if (!goneSources(offerId).length) return [];
    return all(
      `SELECT r.source, r.url, r.same_text, l.title, l.price, l.area_m2, l.image_url
       FROM relisted r JOIN listings l ON l.source = r.source AND l.url = r.url
       WHERE r.offer_id = ? AND r.rejected = 0 AND l.offer_id <> r.offer_id
       GROUP BY r.url ORDER BY r.same_text DESC, r.found_at DESC`, offerId,
    ).map((r) => ({
      source: r.source, url: r.url, title: r.title, price: r.price, areaM2: r.area_m2, imageUrl: r.image_url,
      sameText: r.same_text === 1,
    }));
  }

  /**
   * Najdokładniejszy punkt z ogłoszeń domu: najpierw z ulicą, potem o mniejszym promieniu.
   * Gdy żadne go nie ma (np. zniknęło), bierzemy punkt innych ofert z tej samej miejscowości.
   */
  function offerGeo(offerId: number): OfferGeo | null {
    const own = get(
      `SELECT g.lat, g.lon, g.street, g.radius FROM listings l JOIN listing_geo g ON g.url = l.url
       WHERE l.offer_id = ? AND g.lat IS NOT NULL
       ORDER BY g.street IS NULL, coalesce(g.radius, 0), l.source DESC LIMIT 1`, offerId,
    );
    if (own) return { lat: own.lat, lon: own.lon, street: own.street, radius: own.radius, fromLocality: false };
    const locality = listingsFor(offerId).map((l) => l.location?.split(",")[0]!.trim()).find(Boolean);
    if (!locality) return null;
    const near = get(
      `SELECT avg(g.lat) AS lat, avg(g.lon) AS lon FROM listings l JOIN listing_geo g ON g.url = l.url
       WHERE g.lat IS NOT NULL AND (l.location = ?1 OR l.location LIKE ?1 || ',%')`, locality,
    );
    return near.lat == null ? null : { lat: near.lat, lon: near.lon, street: null, radius: null, fromLocality: true };
  }

  /** Nowa pozycja w grupie trafia na początek. */
  const topPosition = (groupId: number): number =>
    get("SELECT coalesce(min(position), 0) - 1 AS p FROM group_items WHERE group_id = ?", groupId).p;

  /** Dodaje lub odświeża ogłoszenie i zwraca numer jego oferty. */
  function upsertListing(source: string, o: RawOffer, now: number): number {
    const known = get("SELECT offer_id, first_seen FROM listings WHERE source = ? AND source_id = ?", source, o.sourceId);
    let offerId: number | undefined = known?.offer_id;
    if (offerId == null) {
      // to samo ogłoszenie pod innym identyfikatorem (np. Adresowo: lista i strona ogłoszenia)
      const twin = get("SELECT offer_id, source_id FROM listings WHERE source = ? AND url = ?", source, o.url);
      if (twin) {
        offerId = twin.offer_id;
        run("DELETE FROM listings WHERE source = ? AND source_id = ?", source, twin.source_id);
      }
    }
    if (offerId == null) {
      const key = offerKey(source, o);
      run("INSERT OR IGNORE INTO offers (key) VALUES (?)", key);
      offerId = get("SELECT id FROM offers WHERE key = ?", key).id as number;
    }
    run(
      `INSERT INTO listings VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (source, source_id) DO UPDATE SET
         url = excluded.url, title = excluded.title, price = excluded.price,
         area_m2 = excluded.area_m2, plot_m2 = coalesce(excluded.plot_m2, plot_m2), rooms = coalesce(excluded.rooms, rooms),
         market = coalesce(excluded.market, market), is_private = excluded.is_private,
         location = excluded.location, image_url = coalesce(excluded.image_url, image_url), last_seen = excluded.last_seen`,
      source, o.sourceId, offerId, o.url, o.title, o.price, o.areaM2, o.plotM2, o.rooms, o.market,
      o.isPrivate == null ? null : Number(o.isPrivate), o.location, o.imageUrl, now, now,
    );
    return offerId!;
  }

  // Po zamknięciu aplikacji w trakcie pobierania nic już nie jest „w toku”.
  run("UPDATE search_runs SET status = 'error', error = 'Przerwane przez zamknięcie aplikacji.' WHERE status = 'running'");

  return {
    // --- miejsca ---
    places(): { id: number; name: string; refs: Record<string, string> }[] {
      return all("SELECT * FROM places ORDER BY name").map((p) => ({
        id: p.id,
        name: p.name,
        refs: Object.fromEntries(all("SELECT source, ref FROM place_refs WHERE place_id = ?", p.id).map((r) => [r.source, r.ref])),
      }));
    },
    addPlace(name: string, refs: Record<string, string>): number {
      return transaction(db, () => {
        const id = Number(run("INSERT INTO places (name) VALUES (?)", name).lastInsertRowid);
        for (const [source, ref] of Object.entries(refs)) {
          run("INSERT INTO place_refs VALUES (?, ?, ?)", id, source, ref);
        }
        return id;
      });
    },
    addPlaceRef(id: number, source: string, ref: string) {
      run("INSERT OR IGNORE INTO place_refs VALUES (?, ?, ?)", id, source, ref);
    },
    deletePlace(id: number) {
      run("DELETE FROM places WHERE id = ?", id);
    },

    // --- listy miejsc z portali ---
    placeIndexUpdatedAt(source: string): number | null {
      return get("SELECT updated_at FROM place_index_state WHERE source = ?", source)?.updated_at ?? null;
    },
    replacePlaceIndex(source: string, entries: PlaceEntry[]) {
      transaction(db, () => {
        // województwa i pisownię ustalone wcześniej zachowujemy
        const known = new Map(
          all("SELECT ref, name, voivodeship FROM place_index WHERE source = ? AND voivodeship IS NOT NULL", source)
            .map((r) => [r.ref, r]),
        );
        run("DELETE FROM place_index WHERE source = ?", source);
        const insert = db.prepare("INSERT OR IGNORE INTO place_index VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
        for (const e of entries) {
          const old = e.voivodeship == null ? known.get(e.ref) : undefined;
          insert.run(source, e.ref, slugify(e.name), old?.name ?? e.name, e.level, old?.voivodeship ?? e.voivodeship, e.county, e.commune);
        }
        run("INSERT OR REPLACE INTO place_index_state VALUES (?, ?)", source, Date.now());
      });
    },
    placeEntries(key: string, sources: string[]): (PlaceEntry & { source: string })[] {
      return all("SELECT * FROM place_index WHERE key = ? ORDER BY source, ref", key)
        .filter((r) => sources.includes(r.source))
        .map(({ key: _key, ...r }) => r);
    },
    addPlaceEntry(source: string, e: PlaceEntry) {
      run("INSERT OR REPLACE INTO place_index VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        source, e.ref, slugify(e.name), e.name, e.level, e.voivodeship, e.county, e.commune);
    },
    setPlaceRegion(source: string, ref: string, name: string, voivodeship: string) {
      run("UPDATE place_index SET name = ?, voivodeship = ? WHERE source = ? AND ref = ?", name, voivodeship, source, ref);
    },
    similarPlaces(key: string): string[] {
      return all("SELECT name FROM place_index WHERE key LIKE ? GROUP BY key ORDER BY length(key), key LIMIT 8", `${key}%`)
        .map((r) => r.name);
    },
    hasPlaceRef(source: string, ref: string): boolean {
      return get("SELECT 1 FROM place_index WHERE source = ? AND ref = ?", source, ref) != null;
    },

    // --- wyszukiwania ---
    searches() {
      return all("SELECT * FROM searches ORDER BY id DESC").map((s) => this.search(s.id)!);
    },
    search(id: number) {
      const s = get("SELECT * FROM searches WHERE id = ?", id);
      if (!s) return null;
      return {
        id: s.id as number,
        name: s.name as string,
        criteria: JSON.parse(s.criteria) as Criteria,
        refreshHours: s.refresh_hours as number,
        lastRunAt: s.last_run_at as number | null,
        runs: all("SELECT source, status, found, error, finished_at AS finishedAt FROM search_runs WHERE search_id = ?", id),
      };
    },
    addSearch(name: string, criteria: Criteria, refreshHours: number): number {
      return Number(
        run("INSERT INTO searches (name, criteria, refresh_hours) VALUES (?, ?, ?)", name, JSON.stringify(criteria), refreshHours)
          .lastInsertRowid,
      );
    },
    updateSearch(id: number, name: string, criteria: Criteria, refreshHours: number) {
      transaction(db, () => {
        const before = get("SELECT criteria FROM searches WHERE id = ?", id);
        run("UPDATE searches SET name = ?, criteria = ?, refresh_hours = ? WHERE id = ?", name, JSON.stringify(criteria), refreshHours, id);
        // Po zmianie kryteriów stare wyniki nie należą już do tego wyszukiwania.
        if (before && before.criteria !== JSON.stringify(criteria)) {
          run("DELETE FROM search_offers WHERE search_id = ?", id);
          run("DELETE FROM search_runs WHERE search_id = ?", id);
          run("UPDATE searches SET last_run_at = NULL WHERE id = ?", id);
        }
      });
    },
    deleteSearch(id: number) {
      run("DELETE FROM searches WHERE id = ?", id);
    },
    markSeen(id: number) {
      run("UPDATE search_offers SET seen = 1 WHERE search_id = ?", id);
    },
    setRun(searchId: number, source: string, status: string, found: number, error: string | null) {
      if (!get("SELECT 1 FROM searches WHERE id = ?", searchId)) return;
      run(
        "INSERT OR REPLACE INTO search_runs (search_id, source, finished_at, status, found, error) VALUES (?, ?, ?, ?, ?, ?)",
        searchId, source, status === "running" ? null : Date.now(), status, found, error,
      );
    },
    setLastRun(searchId: number) {
      run("UPDATE searches SET last_run_at = ? WHERE id = ?", Date.now(), searchId);
    },

    // --- ogłoszenia i oferty ---
    saveOffers(searchId: number, source: string, offers: RawOffer[], now = Date.now()) {
      // wyszukiwanie mogło zostać usunięte w trakcie pobierania
      if (!get("SELECT 1 FROM searches WHERE id = ?", searchId)) return;
      transaction(db, () => {
        for (const o of offers) {
          const offerId = upsertListing(source, o, now);
          run("INSERT OR IGNORE INTO search_offers (search_id, offer_id, found_at) VALUES (?, ?, ?)", searchId, offerId, now);
        }
      });
    },
    /** Zapisuje ogłoszenie spoza wyszukiwania i zwraca numer oferty, do której należy. */
    saveListing(source: string, o: RawOffer): number {
      return transaction(db, () => upsertListing(source, o, Date.now()));
    },
    offerIdByUrl(source: string, url: string): number | null {
      return get("SELECT offer_id FROM listings WHERE source = ? AND url = ?", source, url)?.offer_id ?? null;
    },

    /** Łączy dwie oferty w jedną. Zostaje ta z Otodom, bo po niej rozpoznajemy kolejne kopie. */
    mergeOffers(a: number, b: number): number {
      if (a === b) return a;
      const isOtodom = (id: number) => String(get("SELECT key FROM offers WHERE id = ?", id)?.key).startsWith("otodom:");
      const [keep, drop] = !isOtodom(a) && isOtodom(b) ? [b, a] : [a, b];
      transaction(db, () => {
        run("UPDATE listings SET offer_id = ? WHERE offer_id = ?", keep, drop);
        // wpis oferty z grupy (a) ma pierwszeństwo: jego miejsce, zdjęcie i nazwę zachowujemy
        run(`DELETE FROM group_items WHERE offer_id = ? AND group_id IN (SELECT group_id FROM group_items WHERE offer_id = ?)`, b, a);
        run("UPDATE group_items SET offer_id = ? WHERE offer_id = ?", keep, drop);
        const status = statusOf(a) ?? statusOf(b);
        run("DELETE FROM offer_status WHERE offer_id IN (?, ?)", a, b);
        if (status) run("INSERT INTO offer_status VALUES (?, ?, ?)", keep, status, Date.now());
        // żadnej notatki użytkownika nie gubimy
        const note = [...new Set([noteOf(a), noteOf(b)].filter(Boolean))].join("\n");
        run("DELETE FROM offer_notes WHERE offer_id IN (?, ?)", a, b);
        if (note) run("INSERT INTO offer_notes VALUES (?, ?)", keep, note);
        run("UPDATE offer_changes SET offer_id = ? WHERE offer_id = ?", keep, drop);
        run("UPDATE OR IGNORE relisted SET offer_id = ? WHERE offer_id = ?", keep, drop);
        run("DELETE FROM relisted WHERE offer_id = ?", drop);
        // ogłoszenie, które już należy do oferty, przestaje być propozycją
        run("DELETE FROM relisted WHERE offer_id = ? AND url IN (SELECT url FROM listings WHERE offer_id = ?)", keep, keep);
        run("UPDATE OR IGNORE search_offers SET offer_id = ? WHERE offer_id = ?", keep, drop);
        run("DELETE FROM search_offers WHERE offer_id = ?", drop);
      });
      this.refreshLinks(keep);
      return keep;
    },
    /** Karty w grupach pokazują linki do wszystkich znanych ogłoszeń tego domu. */
    refreshLinks(offerId: number) {
      const links = [...new Map(listingsFor(offerId).map((l) => [l.url, { source: l.source, url: l.url }])).values()];
      if (links.length) run("UPDATE group_items SET links = ? WHERE offer_id = ?", JSON.stringify(links), offerId);
    },
    isInGroup(groupId: number, offerId: number): boolean {
      return get("SELECT 1 FROM group_items WHERE group_id = ? AND offer_id = ?", groupId, offerId) != null;
    },

    offer(offerId: number): Offer | null {
      const listings = listingsFor(offerId);
      if (!listings.length) return null;
      const shown = current(listings);
      // dane bierzemy z działających ogłoszeń; usunięte liczą się dopiero, gdy innych nie ma
      const alive = shown.filter((l) => !isGone(l.url));
      const { source: _source, url: _url, ...fields } = mergeListings(alive.length ? alive : shown);
      return {
        ...fields,
        id: offerId,
        // portal potrafi podać to samo ogłoszenie pod dwoma identyfikatorami
        listings: [...new Map(shown.map((l) => [l.url, { source: l.source, url: l.url, price: l.price }])).values()],
        missing: [],
        isNew: false,
        foundAt: 0,
        groupIds: all("SELECT group_id FROM group_items WHERE offer_id = ?", offerId).map((r) => r.group_id),
        status: statusOf(offerId),
        note: noteOf(offerId),
      };
    },

    /** Oferty wyszukiwania, sprawdzone ponownie względem kryteriów. */
    searchOffers(searchId: number): Offer[] {
      const search = this.search(searchId);
      if (!search) return [];
      const result: Offer[] = [];
      for (const row of all("SELECT * FROM search_offers WHERE search_id = ? ORDER BY found_at DESC, offer_id", searchId)) {
        const offer = this.offer(row.offer_id);
        if (!offer) continue;
        const match = matchOffer(offer, search.criteria);
        if (!match.ok) continue;
        result.push({ ...offer, missing: match.missing, isNew: row.seen === 0, foundAt: row.found_at });
      }
      return result;
    },

    setStatus(offerId: number, status: string | null) {
      if (status == null) run("DELETE FROM offer_status WHERE offer_id = ?", offerId);
      else run("INSERT OR REPLACE INTO offer_status VALUES (?, ?, ?)", offerId, status, Date.now());
    },

    setNote(offerId: number, note: string) {
      if (!note) run("DELETE FROM offer_notes WHERE offer_id = ?", offerId);
      else run("INSERT OR REPLACE INTO offer_notes VALUES (?, ?)", offerId, note);
    },

    // --- opisy ---
    description(url: string): { text: string; fetchedAt: number } | null {
      return get("SELECT text, fetched_at AS fetchedAt FROM descriptions WHERE url = ?", url) ?? null;
    },
    saveDescription(url: string, text: string) {
      run("INSERT OR REPLACE INTO descriptions VALUES (?, ?, ?)", url, text, Date.now());
    },

    // --- położenie ---
    /** Czy strona tego ogłoszenia była już czytana pod kątem położenia. */
    hasGeo(url: string): boolean {
      return get("SELECT 1 FROM listing_geo WHERE url = ?", url) != null;
    },
    saveGeo(url: string, geo: Geo | null) {
      run("INSERT OR REPLACE INTO listing_geo VALUES (?, ?, ?, ?, ?)",
        url, geo?.lat ?? null, geo?.lon ?? null, geo?.street ?? null, geo?.radius ?? null);
    },
    offerGeo,

    // --- grupy ---
    /** Wszystkie grupy w kolejności drzewa: podgrupy zaraz po grupie, w której leżą. */
    groupTree() {
      const rows = all("SELECT id, name, parent_id FROM bookmark_groups") as { id: number; name: string; parent_id: number | null }[];
      const byId = new Map(rows.map((r) => [r.id, r]));
      const names = (r: (typeof rows)[number]): string[] => [...(r.parent_id === null ? [] : names(byId.get(r.parent_id)!)), r.name];
      return rows
        .map((r) => ({ id: r.id, name: r.name, parentId: r.parent_id, names: names(r) }))
        .sort((a, b) => {
          const at = a.names.findIndex((n, i) => n !== b.names[i]);
          if (at < 0) return a.names.length - b.names.length || a.id - b.id;
          return b.names[at] === undefined ? 1 : a.names[at]!.localeCompare(b.names[at]!, "pl");
        })
        .map(({ names, ...g }) => ({ ...g, path: names.join(" / ") }));
    },
    groups() {
      const tree = this.groupTree();
      const found = tree.map((g) => {
        const items = this.groupItems(g.id);
        return {
          ...g, count: items.length, subgroups: tree.filter((c) => c.parentId === g.id).length,
          cover: items[0]?.image ?? null,
        };
      });
      // folder bez własnych ofert bierze okładkę z podgrupy; od końca, bo dzieci stoją za rodzicami
      for (const g of [...found].reverse()) g.cover ??= found.find((c) => c.parentId === g.id && c.cover)?.cover ?? null;
      return found;
    },
    group(id: number): { id: number; name: string; parentId: number | null } | null {
      return get("SELECT id, name, parent_id AS parentId FROM bookmark_groups WHERE id = ?", id) ?? null;
    },
    addGroup(name: string, parentId: number | null = null): number {
      return Number(run("INSERT INTO bookmark_groups (name, parent_id) VALUES (?, ?)", name, parentId).lastInsertRowid);
    },
    renameGroup(id: number, name: string) {
      run("UPDATE bookmark_groups SET name = ? WHERE id = ?", name, id);
    },
    /** `false`, gdy grupa trafiłaby do siebie samej albo do własnej podgrupy. */
    moveGroup(id: number, parentId: number | null): boolean {
      for (let at = parentId; at !== null; at = this.group(at)?.parentId ?? null) if (at === id) return false;
      run("UPDATE bookmark_groups SET parent_id = ? WHERE id = ?", parentId, id);
      return true;
    },
    /** Podgrupy nie giną razem z grupą, tylko przechodzą poziom wyżej. */
    deleteGroup(id: number) {
      transaction(db, () => {
        run("UPDATE bookmark_groups SET parent_id = ? WHERE parent_id = ?", this.group(id)?.parentId ?? null, id);
        run("DELETE FROM bookmark_groups WHERE id = ?", id);
      });
    },
    groupItems(groupId: number) {
      return all("SELECT * FROM group_items WHERE group_id = ? ORDER BY position, added_at DESC, offer_id DESC", groupId).map((r) => ({
        offerId: r.offer_id as number,
        title: r.title as string,
        image: r.image_file ? `/api/images/${r.image_file}` : (r.image_url as string | null),
        price: r.price as number | null,
        // najdłuższy zapis ma zwykle gminę i powiat
        location: listingsFor(r.offer_id).map((l) => l.location ?? "").sort((a, b) => b.length - a.length)[0] || null,
        links: current(JSON.parse(r.links) as { source: string; url: string }[]),
        status: statusOf(r.offer_id),
        note: noteOf(r.offer_id),
        geo: offerGeo(r.offer_id),
        addedAt: r.added_at as number,
        /** Kiedy ostatnio udało się sprawdzić któreś z ogłoszeń. */
        checkedAt: get(
          "SELECT max(c.ok_at) AS at FROM listings l JOIN listing_checks c ON c.url = l.url WHERE l.offer_id = ?", r.offer_id,
        ).at as number | null,
        /** Portale, z których ogłoszenie zniknęło. */
        gone: goneSources(r.offer_id),
        watchUntil: watchUntil(r.offer_id),
        relisted: relisted(r.offer_id),
        /** Nieprzeczytane zmiany. */
        changes: all("SELECT text FROM offer_changes WHERE offer_id = ? AND seen = 0 ORDER BY id", r.offer_id)
          .map((x) => x.text as string),
      }));
    },

    /** Oferty ze wszystkich grup, każda raz, z listą grup, w których leży. */
    groupedOffers() {
      const found = new Map<number, ReturnType<typeof this.groupItems>[number] & { groups: { id: number; name: string }[] }>();
      for (const { id, path: name } of this.groupTree()) {
        for (const item of this.groupItems(id)) {
          const offer = found.get(item.offerId) ?? { ...item, groups: [] };
          offer.groups.push({ id, name });
          found.set(item.offerId, offer);
        }
      }
      return [...found.values()];
    },

    // --- odświeżanie zapisanych ofert ---
    savedListings(): SavedListing[] {
      return all(
        `SELECT DISTINCT offer_id AS offerId, source, url, price FROM listings
         WHERE offer_id IN (SELECT offer_id FROM group_items) ORDER BY offer_id, source`,
      );
    },
    cardPrice(offerId: number): number | null {
      return get("SELECT price FROM group_items WHERE offer_id = ? ORDER BY added_at DESC", offerId)?.price ?? null;
    },
    check(url: string): Check | null {
      const r = get("SELECT * FROM listing_checks WHERE url = ?", url);
      return r
        ? {
            checkedAt: r.checked_at, okAt: r.ok_at, snapshot: r.snapshot && JSON.parse(r.snapshot), gone: r.gone === 1,
            goneSince: r.gone_since, searchedAt: r.searched_at,
          }
        : null;
    },
    saveCheck(url: string, c: Omit<Check, "searchedAt">) {
      run(
        `INSERT INTO listing_checks (url, checked_at, ok_at, snapshot, gone, gone_since) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (url) DO UPDATE SET checked_at = excluded.checked_at, ok_at = excluded.ok_at,
           snapshot = excluded.snapshot, gone = excluded.gone, gone_since = excluded.gone_since,
           searched_at = CASE WHEN excluded.gone = 1 THEN searched_at END`,
        url, c.checkedAt, c.okAt, c.snapshot && JSON.stringify(c.snapshot), Number(c.gone), c.goneSince,
      );
    },
    goneSources,
    markSearched(url: string, at: number) {
      run("UPDATE listing_checks SET searched_at = ? WHERE url = ?", at, url);
    },
    /** „Obserwuj dalej”: okres liczy się od nowa. */
    restartWatch(offerId: number, now = Date.now()) {
      run(`UPDATE listing_checks SET gone_since = ?, searched_at = NULL
           WHERE gone = 1 AND url IN (SELECT url FROM listings WHERE offer_id = ?)`, now, offerId);
    },

    // --- dom pod nowym adresem ---
    relisted,
    /** Czy to ogłoszenie już proponowaliśmy (także odrzucone). */
    knowsRelisted(offerId: number, url: string): boolean {
      return get("SELECT 1 FROM relisted WHERE offer_id = ? AND url = ?", offerId, url) != null;
    },
    addRelisted(offerId: number, source: string, url: string, sameText: boolean) {
      run("INSERT OR IGNORE INTO relisted (offer_id, source, url, found_at, same_text) VALUES (?, ?, ?, ?, ?)",
        offerId, source, url, Date.now(), Number(sameText));
    },
    rejectRelisted(offerId: number, url: string) {
      run("UPDATE relisted SET rejected = 1 WHERE offer_id = ? AND url = ?", offerId, url);
    },
    /** Usuwa nierozstrzygnięte propozycje: wszystkie albo z jednego portalu. Odrzucone pamiętamy. */
    clearRelisted(offerId: number, source: string | null = null) {
      run("DELETE FROM relisted WHERE offer_id = ?1 AND rejected = 0 AND (?2 IS NULL OR source = ?2)", offerId, source);
    },
    /** Region z opisów miejsc na listach, gdy strony ogłoszenia nie da się już przeczytać. */
    region(offerId: number): OfferRegion | null {
      const listings = listingsFor(offerId);
      for (const l of listings) {
        const saved = get("SELECT locality, voivodeship, county FROM listing_regions WHERE url = ?", l.url);
        if (saved) return { ...saved };
      }
      // Otodom: „Wieś, Gmina, powiat, województwo” albo „Dzielnica, Miasto, województwo”
      const parse = (location: string): OfferRegion | null => {
        const parts = location.split(",").map((p) => p.trim());
        if (parts.length < 3) return null;
        const long = parts.length > 3;
        return {
          locality: long ? parts[0]! : parts.at(-2)!, voivodeship: slugify(parts.at(-1)!), county: long ? slugify(parts.at(-2)!) : null,
        };
      };
      const locations = listings.flatMap((l) => (l.location ? [l.location] : []));
      const full = locations.map(parse).find(Boolean);
      if (full) return full;
      const locality = locations[0]?.split(",")[0]!.trim();
      if (!locality) return null;
      // sama nazwa: region bierzemy od innych ogłoszeń z tej miejscowości
      const near = all("SELECT location FROM listings WHERE location LIKE ? || ',%'", locality)
        .map((r) => parse(r.location)).find(Boolean);
      return near ? { ...near, locality } : null;
    },
    /** Zapamiętuje to, czego nie będzie skąd wziąć, gdy strona zniknie. */
    savePage(url: string, page: OfferPage) {
      this.saveGeo(url, page.geo ?? null);
      if (page.region) {
        run("INSERT OR REPLACE INTO listing_regions VALUES (?, ?, ?, ?)",
          url, page.region.locality, page.region.voivodeship, page.region.county);
      }
    },
    /** Żeby wyniki wyszukiwań pokazywały to samo co karty. */
    updateListingPrice(url: string, price: number | null) {
      run("UPDATE listings SET price = ? WHERE url = ?", price, url);
    },
    fillListingImage(url: string, imageUrl: string) {
      run("UPDATE listings SET image_url = ? WHERE url = ? AND coalesce(image_url, '') = ''", imageUrl, url);
    },
    cardLacksImage(offerId: number): boolean {
      return get(
        "SELECT 1 FROM group_items WHERE offer_id = ? AND image_file IS NULL AND coalesce(image_url, '') = ''", offerId,
      ) != null;
    },
    updateCards(offerId: number, card: { price?: number | null; title?: string; imageUrl?: string; imageFile?: string | null }) {
      if (card.price !== undefined) run("UPDATE group_items SET price = ? WHERE offer_id = ?", card.price, offerId);
      if (card.title !== undefined) run("UPDATE group_items SET title = ? WHERE offer_id = ?", card.title, offerId);
      if (card.imageUrl !== undefined) {
        run("UPDATE group_items SET image_url = ?, image_file = ? WHERE offer_id = ?", card.imageUrl, card.imageFile ?? null, offerId);
      }
    },
    addChange(offerId: number, text: string) {
      run("INSERT INTO offer_changes (offer_id, at, text) VALUES (?, ?, ?)", offerId, Date.now(), text);
    },
    unseenChanges(): { id: number; offerId: number; groupId: number; title: string; text: string; at: number }[] {
      return all(
        `SELECT c.id, c.offer_id AS offerId, g.group_id AS groupId, g.title, c.text, c.at
         FROM offer_changes c JOIN group_items g ON g.offer_id = c.offer_id
         WHERE c.seen = 0 GROUP BY c.id ORDER BY c.id DESC`,
      );
    },
    markChangesSeen(upTo: number) {
      run("UPDATE offer_changes SET seen = 1 WHERE id <= ?", upTo);
    },
    addToGroup(groupId: number, offer: Offer, imageFile: string | null) {
      run(
        `INSERT OR IGNORE INTO group_items (group_id, offer_id, added_at, title, image_url, image_file, price, links, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        groupId, offer.id, Date.now(), offer.title, offer.imageUrl, imageFile, offer.price,
        JSON.stringify(offer.listings.map((l) => ({ source: l.source, url: l.url }))), topPosition(groupId),
      );
    },
    removeFromGroup(groupId: number, offerId: number) {
      run("DELETE FROM group_items WHERE group_id = ? AND offer_id = ?", groupId, offerId);
    },
    moveItem(fromId: number, toId: number, offerId: number) {
      if (fromId === toId) return;
      transaction(db, () => {
        run(
          `INSERT OR IGNORE INTO group_items (group_id, offer_id, added_at, title, image_url, image_file, price, links, position)
           SELECT ?, offer_id, added_at, title, image_url, image_file, price, links, ?
           FROM group_items WHERE group_id = ? AND offer_id = ?`,
          toId, topPosition(toId), fromId, offerId,
        );
        run("DELETE FROM group_items WHERE group_id = ? AND offer_id = ?", fromId, offerId);
      });
    },

    /** Zapisuje kolejność; `false`, gdy lista nie odpowiada zawartości grupy. */
    reorderGroup(groupId: number, offerIds: number[]): boolean {
      const current = new Set(all("SELECT offer_id FROM group_items WHERE group_id = ?", groupId).map((r) => r.offer_id));
      if (offerIds.length !== current.size || new Set(offerIds).size !== current.size || !offerIds.every((o) => current.has(o))) {
        return false;
      }
      transaction(db, () => {
        offerIds.forEach((offerId, i) => run("UPDATE group_items SET position = ? WHERE group_id = ? AND offer_id = ?", i, groupId, offerId));
      });
      return true;
    },

    // --- portale ---
    sourceSetting(source: string): { enabled: boolean; blockedAt: number | null } {
      const r = get("SELECT * FROM source_settings WHERE source = ?", source);
      return { enabled: r ? r.enabled === 1 : true, blockedAt: r?.blocked_at ?? null };
    },
    setSourceEnabled(source: string, enabled: boolean) {
      run(
        "INSERT INTO source_settings (source, enabled) VALUES (?, ?) ON CONFLICT (source) DO UPDATE SET enabled = excluded.enabled",
        source, Number(enabled),
      );
    },
    setSourceBlocked(source: string, at: number | null) {
      run(
        "INSERT INTO source_settings (source, blocked_at) VALUES (?, ?) ON CONFLICT (source) DO UPDATE SET blocked_at = excluded.blocked_at",
        source, at,
      );
    },
  };
}

export type Store = ReturnType<typeof createStore>;
