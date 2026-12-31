import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PlaceEntry, Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

const entry = (ref: string, extra: Partial<PlaceEntry> = {}): PlaceEntry => ({
  ref, name: "zielonki", level: "locality", voivodeship: null, county: null, commune: null, ...extra,
});

const calls = { list: 0, describe: 0 };
const source = (id: string, extra: Partial<Source>) =>
  ({ id, label: id, minDelayMs: 0, pageHosts: /x/, imageHosts: /x/, parsePlaceUrl: () => null, ...extra }) as Source;

const sources = [
  source("otodom", {
    listPlaces: async () => (calls.list++, [entry("mal/kr/zielonki", { voivodeship: "malopolskie", county: "krakowski" })]),
  }),
  source("olx", {
    listPlaces: async () => [entry("zielonki_1"), entry("zakopane", { name: "zakopane" })],
    describePlace: async () => (calls.describe++, { name: "Zielonki", voivodeship: "malopolskie" }),
  }),
  source("adresowo", {
    listPlaces: async () => {
      throw new Error("adresowo nie działa");
    },
  }),
];

test("wyszukanie po nazwie, pamięć list i dodanie miejsca", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb(join(dir, "t.db"));
  const { app, store } = createApp({ db, sources, dataDir: dir, delayMs: 0 });
  const post = async (url: string, payload: object) => {
    const res = await app.inject({ method: "POST", url, payload, headers: { host: "localhost" } });
    return { status: res.statusCode, body: res.json() };
  };

  const first = (await post("/api/places/search", { q: "Zielonki" })).body;
  assert.deepEqual(first.suggestions.map((s: any) => [s.name, s.refs]), [
    ["Zielonki", { otodom: "mal/kr/zielonki", olx: "zielonki_1" }],
  ]);
  assert.deepEqual(first.errors, [{ source: "adresowo", message: "adresowo nie działa" }]);

  const partial = (await post("/api/places/search", { q: "zak" })).body;
  assert.deepEqual([partial.suggestions, partial.similar], [[], ["zakopane"]]);
  await post("/api/places/search", { q: "zielonki" });
  assert.deepEqual(calls, { list: 1, describe: 1 });

  const bad = await post("/api/places/from-suggestion", { name: "x", refs: { olx: "../../konto" } });
  assert.equal(bad.status, 400);
  const good = await post("/api/places/from-suggestion", { name: "Zielonki", refs: first.suggestions[0].refs });
  assert.equal(good.status, 200);
  assert.deepEqual(store.places()[0]!.refs, first.suggestions[0].refs);
  db.close();
});

test("baza z pierwszej wersji dostaje nowe tabele i zachowuje dane", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "t.db");
  const old = openDb(path);
  old.exec("DROP TABLE place_index; DROP TABLE place_index_state; DROP TABLE offer_status; DROP TABLE descriptions; DROP TABLE offer_notes; DROP TABLE listing_checks; DROP TABLE offer_changes; DROP TABLE listing_geo; DROP TABLE listing_regions; DROP TABLE relisted; ALTER TABLE group_items DROP COLUMN position; ALTER TABLE bookmark_groups DROP COLUMN parent_id; PRAGMA user_version = 1;");
  old.exec("INSERT INTO places (name) VALUES ('Kraków')");
  old.close();

  const db = openDb(path);
  assert.equal(db.prepare("SELECT name FROM places").get()!.name, "Kraków");
  assert.equal(db.prepare("SELECT count(*) AS n FROM place_index").get()!.n, 0);
  db.close();
});

test("miejscowość spoza listy portal dopowiada raz i da się ją dodać", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb(join(dir, "t.db"));
  const asked: string[] = [];
  const place = (name: string) => entry(`mal/kr/${name}`, { name, voivodeship: "malopolskie", county: "krakowski" });
  const { app } = createApp({
    db, dataDir: dir, delayMs: 0,
    sources: [
      source("otodom", { listPlaces: async () => [place("zielonki"), place("bibice")] }),
      source("adresowo", {
        listPlaces: async () => [],
        findPlace: async ({ name }) => (asked.push(name), name === "Zielonki" ? { ref: "/domy/zielonki-M/", name } : null),
      }),
    ],
  });
  const post = async (url: string, payload: object) =>
    (await app.inject({ method: "POST", url, payload, headers: { host: "localhost" } })).json();

  for (const q of ["Zielonki", "Zielonki", "Bibice", "Bibice"]) await post("/api/places/search", { q });
  assert.deepEqual(asked, ["Zielonki", "Bibice"]);
  const { suggestions } = await post("/api/places/search", { q: "Zielonki" });
  assert.equal(suggestions[0].refs.adresowo, "/domy/zielonki-M/");
  assert.ok((await post("/api/places/from-suggestion", { name: "Zielonki", refs: suggestions[0].refs })).id);
  db.close();
});
