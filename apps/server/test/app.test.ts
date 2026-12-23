import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BlockedError, UnknownPlaceError } from "@agg/core";
import type { RawOffer, Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

const offer = (o: Partial<RawOffer> & { sourceId: string }): RawOffer => ({
  url: "https://www.olx.pl/d/oferta/x", externalUrl: null, title: "Dom", price: 900_000, areaM2: 120, plotM2: 400,
  rooms: 4, market: null, isPrivate: true, location: "Kraków", imageUrl: "https://img.olxcdn.com/a.jpg", ...o,
});

const fake = (id: string, offers: () => RawOffer[]): Source => ({
  id, label: id, minDelayMs: 0, pageHosts: /x/, imageHosts: /olxcdn\.com$/,
  parsePlaceUrl: (u) => (u.includes(id) ? "ref" : null),
  search: async () => ({ offers: offers(), next: null, areaLabel: "Kraków", total: null }),
});

const sources = [
  fake("otodom", () => [offer({ sourceId: "1", url: "https://www.otodom.pl/pl/oferta/dom-IDaaa", title: "Dom z Otodom" })]),
  fake("olx", () => [
    offer({ sourceId: "2", externalUrl: "https://www.otodom.pl/pl/oferta/dom-IDaaa", title: "Dom z OLX" }),
    offer({ sourceId: "3", price: 2_000_000 }),
  ]),
  fake("adresowo", () => {
    throw new BlockedError("adresowo odmówił dostępu");
  }),
];

const image = async () => new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": "image/jpeg" } });

function start(dir: string) {
  const db = openDb(join(dir, "t.db"));
  const app = createApp({ db, sources, dataDir: dir, fetchFn: image, delayMs: 0 });
  const call = async (method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", url: string, payload?: object) => {
    const res = await app.app.inject({ method, url, payload, headers: { host: "localhost:8787" } });
    return { status: res.statusCode, body: res.headers["content-type"]?.toString().includes("json") ? res.json() : res.body };
  };
  return { ...app, db, call };
}

test("wyszukiwanie, duplikaty, błąd portalu i trwała grupa", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let s = start(dir);

  const place = await s.call("POST", "/api/places", { name: "Kraków", urls: ["x otodom", "x olx", "x adresowo"] });
  const created = await s.call("POST", "/api/searches", {
    name: "Test", refreshHours: 6, criteria: { placeIds: [place.body.id], priceMax: 1_000_000 },
  });
  const searchId = created.body.id;
  await s.runner.run(searchId);

  const offers = (await s.call("GET", `/api/searches/${searchId}/offers`)).body;
  assert.equal(offers.length, 1, "dom z OLX i Otodom widać raz, za drogi odpada");
  assert.equal(offers[0].title, "Dom z Otodom");
  assert.deepEqual(offers[0].listings.map((l: any) => l.source), ["olx", "otodom"]);
  assert.equal(offers[0].isNew, true);

  const runs = (await s.call("GET", `/api/searches/${searchId}`)).body.runs;
  assert.deepEqual(Object.fromEntries(runs.map((r: any) => [r.source, r.status])), { otodom: "ok", olx: "ok", adresowo: "blocked" });

  const groupId = (await s.call("POST", "/api/groups", { name: "Ulubione" })).body.id;
  const added = await s.call("POST", `/api/groups/${groupId}/items`, { offerId: offers[0].id });
  assert.equal(added.body.imageSaved, true);

  // ponowne uruchomienie aplikacji i usunięcie wyszukiwania nie rusza grupy
  await s.call("DELETE", `/api/searches/${searchId}`);
  s.db.close();
  s = start(dir);
  const group = (await s.call("GET", `/api/groups/${groupId}/items`)).body;
  assert.equal(group.items[0].title, "Dom z Otodom");
  assert.match(group.items[0].image, /^\/api\/images\/\d+\.jpg$/);
  assert.ok(existsSync(join(dir, "images", group.items[0].image.split("/").pop())));
  assert.equal((await s.call("GET", group.items[0].image)).status, 200);

  const other = (await s.call("POST", "/api/groups", { name: "Do obejrzenia" })).body.id;
  await s.call("POST", `/api/groups/${groupId}/items/${offers[0].id}/move`, { toGroupId: other });
  const counts = (await s.call("GET", "/api/groups")).body.map((g: any) => [g.name, g.count]);
  assert.deepEqual(counts, [["Do obejrzenia", 1], ["Ulubione", 0]]);
  s.db.close();
});

test("serwer odrzuca obce strony i błędne dane", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = start(dir);
  const foreign = await s.app.inject({ method: "GET", url: "/api/groups", headers: { host: "zly.example" } });
  assert.equal(foreign.statusCode, 403);
  const csrf = await s.app.inject({
    method: "POST", url: "/api/searches/1/run", headers: { host: "localhost:8787", origin: "https://zly.example" },
  });
  assert.equal(csrf.statusCode, 403);
  assert.equal((await s.call("POST", "/api/places", { name: "x", urls: ["https://example.com"] })).status, 400);
  assert.equal((await s.call("POST", "/api/groups", { name: "" })).status, 400);
  assert.equal((await s.call("GET", "/api/images/..%2Ft.db")).status, 404);
  s.db.close();
});

test("link, którego portal nie rozpoznaje, nie staje się miejscem", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const picky: Source = {
    ...fake("adresowo", () => []),
    verifyPlace: async () => {
      throw new UnknownPlaceError("nie znam");
    },
  };
  const db = openDb(join(dir, "t.db"));
  const { app, store } = createApp({ db, sources: [picky], dataDir: dir, delayMs: 0 });
  const res = await app.inject({
    method: "POST", url: "/api/places", headers: { host: "localhost" }, payload: { name: "x", urls: ["adresowo"] },
  });
  assert.equal(res.statusCode, 400);
  assert.equal(store.places().length, 0);
  db.close();
});

test("to samo ogłoszenie pod dwoma identyfikatorami ma jeden link", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = start(dir);
  const searchId = s.store.addSearch("x", { placeIds: [] }, 0);
  const url = "https://www.otodom.pl/pl/oferta/dom-IDbbb";
  s.store.saveOffers(searchId, "otodom", [offer({ sourceId: "1", url }), offer({ sourceId: "2", url })]);
  const [only, ...rest] = s.store.searchOffers(searchId);
  assert.equal(rest.length, 0);
  assert.equal(only!.listings.length, 1);
  s.db.close();
});

test("status oferty widać w wynikach i w grupie, a zdjęcie usuwa go z obu", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let s = start(dir);
  const searchId = s.store.addSearch("x", { placeIds: [] }, 0);
  s.store.saveOffers(searchId, "olx", [offer({ sourceId: "9" })]);
  const [only] = s.store.searchOffers(searchId);
  assert.equal(only!.status, null);
  const groupId = (await s.call("POST", "/api/groups", { name: "g" })).body.id;
  await s.call("POST", `/api/groups/${groupId}/items`, { offerId: only!.id });

  const url = `/api/offers/${only!.id}/status`;
  assert.equal((await s.call("PUT", url, { status: "waiting" })).status, 200);
  s.db.close();
  s = start(dir);
  const read = async () => [
    (await s.call("GET", `/api/searches/${searchId}/offers`)).body[0].status,
    (await s.call("GET", `/api/groups/${groupId}/items`)).body.items[0].status,
  ];
  assert.deepEqual(await read(), ["waiting", "waiting"]);

  assert.equal((await s.call("PUT", url, { status: "inny" })).status, 400);
  assert.equal((await s.call("PUT", "/api/offers/999/status", { status: "waiting" })).status, 404);
  await s.call("PUT", url, { status: null });
  assert.deepEqual(await read(), [null, null]);
  s.db.close();
});

test("kolejność w grupie: nowe na początku, własny układ zostaje", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let s = start(dir);
  const searchId = s.store.addSearch("x", { placeIds: [] }, 0);
  s.store.saveOffers(searchId, "olx", ["a", "b", "c"].map((sourceId) => offer({ sourceId })));
  const [a, b, c] = s.store.searchOffers(searchId).map((o) => o.id) as [number, number, number];
  const groupId = (await s.call("POST", "/api/groups", { name: "g" })).body.id;
  const add = (offerId: number) => s.call("POST", `/api/groups/${groupId}/items`, { offerId });
  const read = async (g = groupId) => (await s.call("GET", `/api/groups/${g}/items`)).body.items.map((i: any) => i.offerId);
  await add(a);
  await add(b);
  assert.deepEqual(await read(), [b, a]);

  const url = `/api/groups/${groupId}/order`;
  assert.equal((await s.call("PUT", url, { offerIds: [a, b] })).status, 200);
  assert.equal((await s.call("PUT", url, { offerIds: [a] })).status, 409);
  assert.equal((await s.call("PUT", url, { offerIds: [a, a] })).status, 409);
  await add(c);
  s.db.close();
  s = start(dir);
  assert.deepEqual(await read(), [c, a, b]);

  const other = (await s.call("POST", "/api/groups", { name: "h" })).body.id;
  await s.call("POST", `/api/groups/${other}/items`, { offerId: b });
  await s.call("POST", `/api/groups/${groupId}/items/${c}/move`, { toGroupId: other });
  assert.deepEqual([await read(), await read(other)], [[a, b], [c, b]]);
  s.db.close();
});

test("starsza baza dostaje kolejność jak dotąd, od najnowszej oferty", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "t.db");
  const old = openDb(path);
  old.exec(`ALTER TABLE group_items DROP COLUMN position; PRAGMA user_version = 3;
    INSERT INTO bookmark_groups VALUES (1, 'g');
    INSERT INTO offers (id, key) VALUES (1, 'a'), (2, 'b'), (3, 'c');
    INSERT INTO group_items (group_id, offer_id, added_at, title, links) VALUES
      (1, 1, 200, 'x', '[]'), (1, 2, 300, 'y', '[]'), (1, 3, 100, 'z', '[]');`);
  old.close();
  const db = openDb(path);
  assert.deepEqual(db.prepare("SELECT offer_id FROM group_items ORDER BY position").all().map((r) => r.offer_id), [2, 1, 3]);
  db.close();
});
