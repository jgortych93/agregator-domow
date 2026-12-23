import { DatabaseSync } from "node:sqlite";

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

/** Kolejne wersje schematu dopisujemy na końcu tej listy. */
const MIGRATIONS = [SCHEMA, PLACE_INDEX, OFFER_STATUS, GROUP_ORDER];

export type Db = DatabaseSync;

export function openDb(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;");
  const version = Number(db.prepare("PRAGMA user_version").get()!.user_version);
  for (let v = version; v < MIGRATIONS.length; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]!);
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
