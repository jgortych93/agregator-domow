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
  url: `https://www.olx.pl/d/oferta/x-${o.sourceId}`, externalUrl: null, title: "Dom", price: 900_000, areaM2: 120, plotM2: 400,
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
  old.exec(`DROP TABLE descriptions; DROP TABLE offer_notes; DROP TABLE listing_checks; DROP TABLE offer_changes; DROP TABLE listing_geo; DROP TABLE listing_regions; DROP TABLE relisted; ALTER TABLE group_items DROP COLUMN position; ALTER TABLE bookmark_groups DROP COLUMN parent_id; PRAGMA user_version = 3;
    INSERT INTO bookmark_groups (id, name) VALUES (1, 'g');
    INSERT INTO offers (id, key) VALUES (1, 'a'), (2, 'b'), (3, 'c');
    INSERT INTO group_items (group_id, offer_id, added_at, title, links) VALUES
      (1, 1, 200, 'x', '[]'), (1, 2, 300, 'y', '[]'), (1, 3, 100, 'z', '[]');`);
  old.close();
  const db = openDb(path);
  assert.deepEqual(db.prepare("SELECT offer_id FROM group_items ORDER BY position").all().map((r) => r.offer_id), [2, 1, 3]);
  db.close();
});

test("oferta z linku trafia do grupy, pewne kopie łączą się same, podobne po potwierdzeniu", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const otodomUrl = "https://www.otodom.pl/pl/oferta/dom-IDaaa";
  const region = { locality: "Grzędzice", voivodeship: "zachodniopomorskie", county: "stargardzki" };
  const listing = (sourceId: string, url: string, extra: Partial<RawOffer> = {}) =>
    offer({ sourceId, url, price: 700_000, areaM2: 100, ...extra });
  const portal = (id: string, pages: Record<string, RawOffer>, found: RawOffer[]): Source => ({
    ...fake(id, () => found),
    parseOfferUrl: (u) => (u in pages ? u : null),
    fetchOffer: async (u) => ({ offer: pages[u]!, region }),
    listPlaces: async () => [{
      ref: "grzedzice", name: "grzedzice", level: "locality",
      voivodeship: region.voivodeship, county: region.county, commune: null,
    }],
  });
  const db = openDb(join(dir, "t.db"));
  const { app, store } = createApp({
    db, dataDir: dir, delayMs: 0, fetchFn: image,
    sources: [
      portal("otodom", { [otodomUrl]: listing("1", otodomUrl) }, []),
      portal("olx", {}, [
        listing("2", "https://www.olx.pl/d/oferta/kopia", { externalUrl: otodomUrl }),
        listing("3", "https://www.olx.pl/d/oferta/inny", { externalUrl: null }),
      ]),
      portal("adresowo", {}, [
        listing("4", "https://adresowo.pl/o/podobny", { price: 710_000, areaM2: 99 }),
        listing("5", "https://adresowo.pl/o/drogi", { price: 1_500_000 }),
      ]),
    ],
  });
  const call = async (method: "GET" | "POST", url: string, payload?: object) => {
    const res = await app.inject({ method, url, payload, headers: { host: "localhost" } });
    return { status: res.statusCode, body: res.json() };
  };
  const groupId = (await call("POST", "/api/groups", { name: "g" })).body.id;
  const fromLink = (url: string) => call("POST", `/api/groups/${groupId}/items/from-link`, { url });
  const items = async () => (await call("GET", `/api/groups/${groupId}/items`)).body.items;

  assert.equal((await fromLink("https://example.com/x")).status, 400);
  const added = (await fromLink(otodomUrl)).body;
  assert.equal(added.alreadyThere, false);
  assert.equal((await fromLink(otodomUrl)).body.alreadyThere, true);

  const found = (await call("POST", `/api/offers/${added.offerId}/elsewhere`)).body;
  assert.deepEqual(found.merged, ["olx"]);
  assert.deepEqual(found.candidates.map((c: any) => c.links.map((l: any) => l.url)), [["https://adresowo.pl/o/podobny"]]);
  assert.deepEqual((await items())[0].links.map((l: any) => l.source), ["olx", "otodom"]);

  await call("POST", `/api/offers/${added.offerId}/merge`, { otherId: found.candidates[0].offerId });
  assert.deepEqual((await items())[0].links.map((l: any) => l.source), ["adresowo", "olx", "otodom"]);
  assert.equal((await items()).length, 1);
  assert.equal(store.offer(added.offerId)!.listings.length, 3);
  db.close();
});

test("łączenie ofert zachowuje grupy, status i wyniki wyszukiwania", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = start(dir);
  const searchId = s.store.addSearch("x", { placeIds: [] }, 0);
  const a = s.store.saveListing("olx", offer({ sourceId: "a" }));
  s.store.saveOffers(searchId, "otodom", [offer({ sourceId: "b", url: "https://www.otodom.pl/pl/oferta/dom-IDzz" })]);
  const b = s.store.searchOffers(searchId)[0]!.id;
  const g = s.store.addGroup("g");
  s.store.addToGroup(g, s.store.offer(a)!, null);
  s.store.addToGroup(g, s.store.offer(b)!, null);
  s.store.setStatus(a, "waiting");

  const kept = s.store.mergeOffers(a, b);
  assert.equal(kept, b, "zostaje oferta z Otodom");
  assert.equal(s.store.groupItems(g).length, 1);
  assert.equal(s.store.groupItems(g)[0]!.status, "waiting");
  assert.equal(s.store.groupItems(g)[0]!.links.length, 2);
  assert.equal(s.store.searchOffers(searchId).length, 1);
  assert.equal(s.store.offer(a), null);
  s.db.close();
});

test("Adresowo z listy i ze strony ogłoszenia to jedno ogłoszenie", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = start(dir);
  const url = "https://adresowo.pl/o/dom-x";
  const first = s.store.saveListing("adresowo", offer({ sourceId: "dom-x", url, plotM2: 800 }));
  const second = s.store.saveListing("adresowo", offer({ sourceId: "123", url, plotM2: null }));
  assert.equal(second, first);
  assert.equal(s.store.offer(first)!.listings.length, 1);
  s.db.close();
});

test("pomieszane ogłoszenia Otodom wracają do swoich ofert", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "t.db");
  const old = openDb(path);
  const a = "https://www.otodom.pl/pl/oferta/dom-a-IDaaa";
  const b = "https://www.otodom.pl/pl/oferta/dom-b-IDbbb";
  old.exec(`DROP TABLE descriptions; DROP TABLE offer_notes; DROP TABLE listing_checks; DROP TABLE offer_changes; DROP TABLE listing_geo; DROP TABLE listing_regions; DROP TABLE relisted; ALTER TABLE bookmark_groups DROP COLUMN parent_id; PRAGMA user_version = 4;
    INSERT INTO searches (id, name, criteria, refresh_hours) VALUES (1, 's', '{"placeIds":[]}', 0);
    INSERT INTO offers (id, key) VALUES (1, 'otodom:IDaaa'), (2, 'otodom:IDbbb');
    INSERT INTO listings (source, source_id, offer_id, url, title, first_seen, last_seen) VALUES
      ('otodom', '10', 1, '${a}', 'A', 1, 1), ('otodom', '9000001', 1, '${b}', 'B', 1, 5);
    INSERT INTO search_offers (search_id, offer_id, found_at) VALUES (1, 1, 1);
    INSERT INTO bookmark_groups (id, name) VALUES (1, 'g');
    INSERT INTO group_items (group_id, offer_id, added_at, title, links) VALUES
      (1, 1, 1, 'B', '[{"source":"otodom","url":"${b}"}]');`);
  old.close();

  const db = openDb(path);
  const rows = (sql: string) => db.prepare(sql).all().map((r) => Object.values(r).join(" "));
  assert.deepEqual(rows("SELECT offer_id, source_id, title FROM listings ORDER BY offer_id"), ["1 IDaaa A", "2 IDbbb B"]);
  assert.deepEqual(rows("SELECT offer_id FROM search_offers ORDER BY offer_id"), ["1", "2"]);
  assert.deepEqual(rows("SELECT offer_id, title FROM group_items"), ["2 B"]);
  db.close();
});

test("link do kopii w OLX pobiera od razu oryginał z Otodom", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const otodomUrl = "https://www.otodom.pl/pl/oferta/dom-IDccc";
  const olxUrl = "https://www.olx.pl/d/oferta/kopia";
  const portal = (id: string, page: RawOffer): Source => ({
    ...fake(id, () => []),
    parseOfferUrl: (u) => (u === page.url ? u : null),
    fetchOffer: async () => ({ offer: page, region: null }),
  });
  const db = openDb(join(dir, "t.db"));
  const { app, store } = createApp({
    db, dataDir: dir, delayMs: 0, fetchFn: image,
    sources: [
      portal("otodom", offer({ sourceId: "IDccc", url: otodomUrl })),
      portal("olx", offer({ sourceId: "7", url: olxUrl, externalUrl: otodomUrl })),
    ],
  });
  const post = async (url: string, payload: object) =>
    (await app.inject({ method: "POST", url, payload, headers: { host: "localhost" } })).json();
  const groupId = (await post("/api/groups", { name: "g" })).id;
  const added = await post(`/api/groups/${groupId}/items/from-link`, { url: olxUrl });
  assert.deepEqual(store.offer(added.offerId)!.listings.map((l) => l.source), ["olx", "otodom"]);
  db.close();
});

test("opis oferty pobierany raz, z pierwszego ogłoszenia, które się uda", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const otodomUrl = "https://www.otodom.pl/pl/oferta/dom-IDddd";
  const olxUrl = "https://www.olx.pl/d/oferta/opis";
  const asked: string[] = [];
  const portal = (id: string, fetchOffer: Source["fetchOffer"]): Source => ({ ...fake(id, () => []), fetchOffer });
  const db = openDb(join(dir, "t.db"));
  const { app, store } = createApp({
    db, dataDir: dir, delayMs: 0, fetchFn: image,
    sources: [
      portal("olx", async (url) => {
        asked.push("olx");
        return { offer: offer({ sourceId: "8", url }), region: null, description: "Cicha okolica" };
      }),
      portal("otodom", async () => {
        asked.push("otodom");
        throw new Error("otodom: HTTP 410.");
      }),
    ],
  });
  const offerId = store.saveListing("otodom", offer({ sourceId: "IDddd", url: otodomUrl }));
  store.saveListing("olx", offer({ sourceId: "8", url: olxUrl, externalUrl: otodomUrl }));
  const details = async () =>
    (await app.inject({ method: "POST", url: `/api/offers/${offerId}/details`, headers: { host: "localhost" } })).json();

  const first = await details();
  assert.deepEqual([first.description, first.url, first.notes], ["Cicha okolica", olxUrl, ["otodom: HTTP 410."]]);
  assert.equal((await details()).description, "Cicha okolica");
  assert.deepEqual(asked, ["otodom", "olx"], "drugie pytanie bierze opis z bazy");
  db.close();
});

test("notatka o ofercie: w wynikach i w grupie, pusta ją usuwa, łączenie jej nie gubi", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const s = start(dir);
  const a = s.store.saveListing("olx", offer({ sourceId: "a" }));
  const b = s.store.saveListing("olx", offer({ sourceId: "b" }));
  const groupId = (await s.call("POST", "/api/groups", { name: "g" })).body.id;
  await s.call("POST", `/api/groups/${groupId}/items`, { offerId: a });
  const inGroup = async () => (await s.call("GET", `/api/groups/${groupId}/items`)).body.items[0].note;
  const put = (id: number, note: string) => s.call("PUT", `/api/offers/${id}/note`, { note });

  assert.equal((await put(a, "  ok, ale za drogi  ")).status, 200);
  assert.equal(await inGroup(), "ok, ale za drogi");
  assert.equal(s.store.offer(a)!.note, "ok, ale za drogi");
  assert.equal((await put(a, "x".repeat(201))).status, 400);
  assert.equal((await put(999, "x")).status, 404);

  await put(b, "prąd do ogrzewania");
  s.store.mergeOffers(a, b);
  assert.equal(await inGroup(), "ok, ale za drogi\nprąd do ogrzewania");

  await put(a, "   ");
  assert.equal(await inGroup(), null);
  s.db.close();
});
