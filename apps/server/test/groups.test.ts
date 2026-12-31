import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { matchesText } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

test("szukanie nie zważa na polskie znaki i wymaga każdego słowa", () => {
  const fields = ["Dom w Grzędzicach", "Grzędzice, Stargard, stargardzki", "ul. Łąkowa"];
  for (const query of ["grzedzice", "  STARGARD dom ", "lakowa", "ł", ""]) assert.equal(matchesText(query, ...fields), true, query);
  assert.equal(matchesText("dom police", ...fields), false);
  assert.equal(matchesText("dom", null, undefined), false);
});

test("oferty z grup mają lokalizację, a ta z dwóch grup jest na liście raz", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb(join(dir, "g.db"));
  db.exec(`INSERT INTO offers (id, key) VALUES (1, 'a');
    INSERT INTO listings (source, source_id, offer_id, url, title, location, first_seen, last_seen)
      VALUES ('olx', '1', 1, 'u1', 'Dom', 'Grzędzice', 0, 0), ('otodom', '2', 1, 'u2', 'Dom', 'Grzędzice, Stargard', 0, 0);
    INSERT INTO bookmark_groups (id, name) VALUES (1, 'B'), (2, 'A');
    INSERT INTO group_items (group_id, offer_id, added_at, title, links) VALUES (1, 1, 0, 'Dom', '[]'), (2, 1, 0, 'Dom', '[]')`);
  const app = createApp({ db, sources: [], dataDir: dir, delayMs: 0 });
  const get = async (url: string) => (await app.app.inject({ url, headers: { host: "localhost:8787" } })).json();

  const all = await get("/api/groups/items");
  assert.equal(all.length, 1);
  assert.equal(all[0].location, "Grzędzice, Stargard");
  assert.deepEqual(all[0].groups.map((g: any) => g.name), ["A", "B"]);
  assert.equal((await get("/api/groups/1/items")).items[0].location, "Grzędzice, Stargard");
});

test("podgrupy: ścieżki, przenoszenie bez pętli, usunięcie zostawia zawartość", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = createApp({ db: openDb(join(dir, "g.db")), sources: [], dataDir: dir, delayMs: 0 });
  const call = async (method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) =>
    app.app.inject({ method, url, payload, headers: { host: "localhost:8787" } });
  const add = async (name: string, parentId?: number) => (await call("POST", "/api/groups", { name, parentId })).json().id as number;
  const paths = async () => (await call("GET", "/api/groups")).json().map((g: any) => g.path);

  const town = await add("Goleniów");
  await add("Goleniów 15 km");
  const cheap = await add("Do 700", town);
  const fix = await add("Remont", cheap);
  assert.deepEqual(await paths(), ["Goleniów", "Goleniów / Do 700", "Goleniów / Do 700 / Remont", "Goleniów 15 km"]);

  for (const parentId of [town, fix]) assert.equal((await call("PATCH", `/api/groups/${town}`, { parentId })).statusCode, 400);
  assert.equal((await call("PATCH", `/api/groups/${fix}`, { parentId: 999 })).statusCode, 404);
  assert.equal((await call("POST", "/api/groups", { name: "x", parentId: 999 })).statusCode, 404);
  // sama zmiana nazwy nie przenosi
  await call("PATCH", `/api/groups/${cheap}`, { name: "Tanie" });
  assert.equal((await paths())[1], "Goleniów / Tanie");

  await call("DELETE", `/api/groups/${cheap}`);
  assert.deepEqual(await paths(), ["Goleniów", "Goleniów / Remont", "Goleniów 15 km"]);
  await call("PATCH", `/api/groups/${fix}`, { parentId: null });
  assert.deepEqual(await paths(), ["Goleniów", "Goleniów 15 km", "Remont"]);
});
