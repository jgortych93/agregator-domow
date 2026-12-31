import { DatabaseSync } from "node:sqlite";
import { otodomId } from "@agg/core";

const SCHEMA = `
CREATE TABLE places (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE place_refs (
  place_id INTEGER NOT NULL REFERENCES places(id) ON DELETE CASCADE,
  source TEXT NOT NULL, ref TEXT NOT NULL,
  PRIMARY KEY (place_id, source)
);
CREATE TABLE searches (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, criteria TEXT NOT NULL,
  refresh_hours INTEGER NOT NULL, last_run_at INTEGER
);
CREATE TABLE search_runs (
  search_id INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  source TEXT NOT NULL, finished_at INTEGER, status TEXT NOT NULL,
  found INTEGER NOT NULL DEFAULT 0, error TEXT,
  PRIMARY KEY (search_id, source)
);
CREATE TABLE offers (id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE);
CREATE TABLE listings (
  source TEXT NOT NULL, source_id TEXT NOT NULL,
  offer_id INTEGER NOT NULL REFERENCES offers(id),
  url TEXT NOT NULL, title TEXT NOT NULL,
  price REAL, area_m2 REAL, plot_m2 REAL, rooms INTEGER, market TEXT, is_private INTEGER,
  location TEXT, image_url TEXT,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  PRIMARY KEY (source, source_id)
);
CREATE INDEX listings_offer ON listings(offer_id);
CREATE TABLE search_offers (
  search_id INTEGER NOT NULL REFERENCES searches(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id),
  found_at INTEGER NOT NULL, seen INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (search_id, offer_id)
);
CREATE TABLE bookmark_groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE group_items (
  group_id INTEGER NOT NULL REFERENCES bookmark_groups(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id),
  added_at INTEGER NOT NULL,
  -- kopia z chwili dodania: karta w grupie przetrwa usunięcie ogłoszenia
  title TEXT NOT NULL, image_url TEXT, image_file TEXT, price REAL, links TEXT NOT NULL,
  PRIMARY KEY (group_id, offer_id)
);
CREATE TABLE source_settings (source TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, blocked_at INTEGER);
`;

/** Listy miejsc z portali, do wyszukiwania po nazwie. */
const PLACE_INDEX = `
CREATE TABLE place_index (
  source TEXT NOT NULL, ref TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL,
  level TEXT NOT NULL, voivodeship TEXT, county TEXT, commune TEXT,
  PRIMARY KEY (source, ref)
);
CREATE INDEX place_index_key ON place_index(key);
CREATE TABLE place_index_state (source TEXT PRIMARY KEY, updated_at INTEGER NOT NULL);
`;

/** Status należy do oferty, więc widać go w wynikach i w grupach. */
const OFFER_STATUS = `
CREATE TABLE offer_status (
  offer_id INTEGER PRIMARY KEY REFERENCES offers(id),
  status TEXT NOT NULL, set_at INTEGER NOT NULL
);
`;

/** Własna kolejność ofert w grupie; na start taka jak dotąd, od najnowszej. */
const GROUP_ORDER = `
ALTER TABLE group_items ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
UPDATE group_items SET position = (
  SELECT count(*) FROM group_items g WHERE g.group_id = group_items.group_id
  AND (g.added_at > group_items.added_at OR (g.added_at = group_items.added_at AND g.offer_id > group_items.offer_id))
);
`;

/**
 * Otodom podawał promowane ogłoszenia pod numerami, które później dostawał inny dom, przez co
 * oferty się mieszały. Od tej wersji tożsamością ogłoszenia jest kod z jego adresu.
 */
function fixOtodomIds(db: DatabaseSync) {
  const all = (sql: string, ...args: any[]) => db.prepare(sql).all(...args) as any[];
  const run = (sql: string, ...args: any[]) => db.prepare(sql).run(...args);
  const seen = new Set<string>();
  // od najświeższego: z dwóch wpisów tego samego ogłoszenia zostaje nowszy
  for (const row of all("SELECT source_id, offer_id, url FROM listings WHERE source = 'otodom' ORDER BY last_seen DESC")) {
    const code = otodomId(row.url);
    if (!code) continue;
    if (seen.has(code)) {
      run("DELETE FROM listings WHERE source = 'otodom' AND source_id = ?", row.source_id);
      continue;
    }
    seen.add(code);
    run("INSERT OR IGNORE INTO offers (key) VALUES (?)", `otodom:${code}`);
    const offerId = all("SELECT id FROM offers WHERE key = ?", `otodom:${code}`)[0].id;
    run("UPDATE listings SET offer_id = ?, source_id = ? WHERE source = 'otodom' AND source_id = ?", offerId, code, row.source_id);
    run(`INSERT OR IGNORE INTO search_offers (search_id, offer_id, found_at, seen)
         SELECT search_id, ?, found_at, seen FROM search_offers WHERE offer_id = ?`, offerId, row.offer_id);
  }
  run("DELETE FROM search_offers WHERE offer_id NOT IN (SELECT offer_id FROM listings)");

  // karta w grupie ma wskazywać ofertę z tym domem, który na niej widać
  for (const item of all("SELECT group_id, offer_id, title, links FROM group_items")) {
    const found = (JSON.parse(item.links) as { url: string }[])
      .flatMap((l) => all("SELECT offer_id, title FROM listings WHERE url = ?", l.url));
    const right = found.find((l) => l.title === item.title) ?? found[0];
    if (!right) continue;
    if (right.offer_id !== item.offer_id) {
      run("UPDATE OR IGNORE group_items SET offer_id = ? WHERE group_id = ? AND offer_id = ?", right.offer_id, item.group_id, item.offer_id);
      run("DELETE FROM group_items WHERE group_id = ? AND offer_id = ?", item.group_id, item.offer_id);
    }
    const links = [...new Map(all("SELECT source, url FROM listings WHERE offer_id = ? ORDER BY source", right.offer_id)
      .map((l) => [l.url, { source: l.source, url: l.url }])).values()];
    run("UPDATE group_items SET links = ? WHERE group_id = ? AND offer_id = ?", JSON.stringify(links), item.group_id, right.offer_id);
  }
}

/** Opisy ze stron ogłoszeń. Po adresie, bo identyfikator ogłoszenia bywa różny na liście i na stronie. */
const DESCRIPTIONS = `
CREATE TABLE descriptions (url TEXT PRIMARY KEY, text TEXT NOT NULL, fetched_at INTEGER NOT NULL);
`;

/** Własna notatka użytkownika o ofercie; jak status, widoczna w wynikach i w grupach. */
const NOTES = `
CREATE TABLE offer_notes (
  offer_id INTEGER PRIMARY KEY REFERENCES offers(id),
  note TEXT NOT NULL
);
`;

/** Ostatni stan stron zapisanych ogłoszeń i zmiany, które z niego wynikły. */
const UPDATES = `
CREATE TABLE listing_checks (
  url TEXT PRIMARY KEY, checked_at INTEGER NOT NULL, ok_at INTEGER, snapshot TEXT, gone INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE offer_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, offer_id INTEGER NOT NULL REFERENCES offers(id),
  at INTEGER NOT NULL, text TEXT NOT NULL, seen INTEGER NOT NULL DEFAULT 0
);
`;

/** Położenie ze stron ogłoszeń, po adresie; puste współrzędne: strona ich nie podała. */
const GEO = `
CREATE TABLE listing_geo (url TEXT PRIMARY KEY, lat REAL, lon REAL, street TEXT, radius REAL);
`;

/** Okres obserwacji usuniętych ogłoszeń i propozycje, że dom wrócił pod nowym adresem. */
const RELISTING = `
ALTER TABLE listing_checks ADD COLUMN gone_since INTEGER;
ALTER TABLE listing_checks ADD COLUMN searched_at INTEGER;
UPDATE listing_checks SET gone_since = checked_at WHERE gone = 1;
CREATE TABLE listing_regions (url TEXT PRIMARY KEY, locality TEXT NOT NULL, voivodeship TEXT NOT NULL, county TEXT);
CREATE TABLE relisted (
  offer_id INTEGER NOT NULL REFERENCES offers(id), source TEXT NOT NULL, url TEXT NOT NULL,
  found_at INTEGER NOT NULL, same_text INTEGER NOT NULL DEFAULT 0, rejected INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (offer_id, url)
);
`;

/** Podgrupy, czyli foldery: grupa może leżeć w innej grupie. */
const SUBGROUPS = `
ALTER TABLE bookmark_groups ADD COLUMN parent_id INTEGER REFERENCES bookmark_groups(id);
`;

/** Kolejne wersje schematu dopisujemy na końcu tej listy. */
const MIGRATIONS = [SCHEMA, PLACE_INDEX, OFFER_STATUS, GROUP_ORDER, fixOtodomIds, DESCRIPTIONS, NOTES, UPDATES, GEO, RELISTING, SUBGROUPS];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
  for (let v = version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      const step = MIGRATIONS[v]!;
      if (typeof step === "string") db.exec(step);
      else step(db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return db;
}

export function transaction<T>(db: Db, fn: () => T): T {
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
