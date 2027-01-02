import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BlockedError, GoneError } from "@agg/core";
import type { RawOffer, Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";
import { imageKey } from "../src/updates.ts";

/** Portal, którego strony ogłoszeń zmieniamy w trakcie testu. */
function portal(id: string, listImage: string | null = "https://img.olxcdn.com/lista.jpg") {
  const state = {
    price: 500_000, areaM2: 100, title: "Dom ze strony", description: "Opis", image: "https://img.olxcdn.com/strona.jpg",
    fail: null as Error | null, fetched: 0,
  };
  const listed: RawOffer = {
    sourceId: "1", url: `https://${id}.test/dom`, externalUrl: null, title: "Dom z listy", price: 500_000, areaM2: 100,
    plotM2: 400, rooms: 4, market: null, isPrivate: true, location: "Kraków", imageUrl: listImage,
  };
  const source: Source = {
    id, label: id, minDelayMs: 0, pageHosts: /x/, imageHosts: /olxcdn\.com$/,
    parsePlaceUrl: () => "ref",
    search: async () => ({ offers: [listed], next: null, areaLabel: null, total: 1 }),
    fetchOffer: async (url) => {
      state.fetched++;
      if (state.fail) throw state.fail;
      const { price, areaM2, title, image: imageUrl, description } = state;
      return { offer: { ...listed, url, price, areaM2, title, imageUrl }, region: null, description };
    },
  };
  return { state, source };
}

const image = async () => new Response(new Uint8Array([1]), { headers: { "content-type": "image/jpeg" } });

async function start(t: { after(fn: () => void): void }, sources: Source[], checkAgeMs = 0) {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = createApp({ db: openDb(join(dir, "t.db")), sources, dataDir: dir, fetchFn: image, delayMs: 0, checkAgeMs });
  const call = async (method: "GET" | "POST", url: string, payload?: object) =>
    (await app.app.inject({ method, url, payload, headers: { host: "localhost:8787" } })).json();
  const placeId = (await call("POST", "/api/places", { name: "Kraków", urls: ["x"] })).id;
  const searchId = (await call("POST", "/api/searches", { name: "T", refreshHours: 0, criteria: { placeIds: [placeId] } })).id;
  await app.runner.run(searchId);
  const groupId = (await call("POST", "/api/groups", { name: "G" })).id;
  const offers = await call("GET", `/api/searches/${searchId}/offers`);
  for (const offer of offers) await call("POST", `/api/groups/${groupId}/items`, { offerId: offer.id });

  const card = async () => (await call("GET", `/api/groups/${groupId}/items`)).items[0];
  const refresh = async () => {
    await app.updates.start();
    return (await call("GET", "/api/updates")).changes.map((c: any) => c.text).reverse() as string[];
  };
  const results = () => call("GET", `/api/searches/${searchId}/offers`);
  return { call, card, refresh, results };
}

test("pierwsze sprawdzenie nie zgłasza różnic między listą a stroną ogłoszenia", async (t) => {
  const a = portal("otodom");
  const s = await start(t, [a.source]);
  assert.deepEqual(await s.refresh(), []);
  assert.equal((await s.card()).price, 500_000);
  assert.equal((await s.card()).title, "Dom z listy");
  assert.ok((await s.card()).checkedAt);
});

test("zdjęcie, którego nie było na liście, karta dostaje ze strony ogłoszenia", async (t) => {
  const a = portal("otodom", null);
  const s = await start(t, [a.source]);
  assert.equal((await s.card()).image, null);
  assert.deepEqual(await s.refresh(), []);
  assert.match((await s.card()).image, /^\/api\/images\/\d+\.jpg$/);
  assert.equal((await s.results())[0].imageUrl, a.state.image);
});

test("ręczne łączenie: karta po usuniętym ogłoszeniu dostaje dane działającego", async (t) => {
  const a = portal("otodom");
  const other: RawOffer = {
    sourceId: "2", url: "https://otodom.test/drugi", externalUrl: null, title: "Ten sam dom drożej", price: 900_000, areaM2: 250,
    plotM2: 2000, rooms: 7, market: null, isPrivate: false, location: "Kraków", imageUrl: "https://img.olxcdn.com/drugi.jpg",
  };
  const search = a.source.search, fetchOffer = a.source.fetchOffer!;
  a.source.search = async (...args) => {
    const page = await search(...args);
    return { ...page, offers: [...page.offers, other], total: 2 };
  };
  a.source.fetchOffer = async (...args) =>
    args[0] === other.url ? { offer: other, region: null, description: "Opis" } : fetchOffer(...args);
  const s = await start(t, [a.source]);
  const [first, second] = (await s.results()).sort((x: any, y: any) => x.price - y.price);
  const groupId = (await s.call("POST", "/api/groups", { name: "Jedna" })).id;
  await s.call("POST", `/api/groups/${groupId}/items`, { offerId: first.id });
  a.state.fail = new GoneError("usunięte");
  await s.refresh();

  const { offerId } = await s.call("POST", `/api/offers/${first.id}/merge`, { otherId: second.id });
  const items = (await s.call("GET", `/api/groups/${groupId}/items`)).items;
  assert.equal(items.length, 1);
  assert.equal(items[0].offerId, offerId);
  assert.equal(items[0].price, 900_000);
  assert.equal(items[0].title, "Ten sam dom drożej");
  // usunięte ogłoszenie z tego samego portalu ma już następcę, więc karta pokazuje tylko jego
  assert.deepEqual(items[0].links, [{ source: "otodom", url: other.url }]);
});

test("zmiana ceny i danych trafia na kartę, do wyników i do zmian", async (t) => {
  const a = portal("otodom");
  const s = await start(t, [a.source]);
  a.state.price = 450_000;
  assert.deepEqual(await s.refresh(), ["Cena na otodom: 500 000 zł → 450 000 zł".replace(/(\d) (?=\d{3})/g, "$1\u00a0")]);
  assert.equal((await s.card()).price, 450_000);
  assert.equal((await s.results())[0].price, 450_000);

  Object.assign(a.state, { areaM2: 120, title: "Nowy", description: "Inny", image: "https://img.olxcdn.com/inne.jpg" });
  const changes = await s.refresh();
  assert.equal(changes.length, 5);
  for (const part of [/Metraż domu na otodom: 100 m² → 120 m²/, /Nowy tytuł/, /opis/, /zdjęcie/]) assert.match(changes.join("\n"), part);
  assert.equal((await s.card()).title, "Nowy");
  assert.equal((await s.card()).changes.length, 5);

  const last = (await s.call("GET", "/api/updates")).changes[0].id;
  await s.call("POST", "/api/updates/seen", { upTo: last });
  assert.deepEqual((await s.card()).changes, []);
  assert.deepEqual(await s.refresh(), []);
});

test("zniknięcie ogłoszenia zgłaszamy raz, powrót też", async (t) => {
  const a = portal("otodom");
  const s = await start(t, [a.source]);
  a.state.fail = new GoneError("otodom: HTTP 410.");
  assert.equal((await s.refresh()).length, 1);
  assert.equal((await s.refresh()).length, 1);
  assert.deepEqual((await s.card()).gone, ["otodom"]);
  assert.equal((await s.card()).price, 500_000);
  a.state.fail = null;
  assert.match((await s.refresh()).at(-1)!, /wróciło/);
  assert.deepEqual((await s.card()).gone, []);
});

test("świeżo sprawdzonego ogłoszenia nie pobieramy, a po odmowie portalu przestajemy", async (t) => {
  const a = portal("otodom");
  const fresh = await start(t, [a.source], 3600_000);
  await fresh.refresh();
  await fresh.refresh();
  assert.equal(a.state.fetched, 1);

  const b = portal("otodom");
  const s = await start(t, [b.source]);
  b.state.fail = new BlockedError("otodom odmówił dostępu");
  assert.deepEqual(await s.refresh(), []);
  await s.refresh();
  assert.equal(b.state.fetched, 1);
  assert.match((await s.call("GET", "/api/updates")).problems[0], /przerwa po odmowie/);
});

test("to samo zdjęcie pod innym podpisem i rozmiarem to nie zmiana", () => {
  const url = (sig: string, size: string) =>
    `https://ireland.apollo.olxcdn.com/v1/files/eyJh.${Buffer.from('{"fn":"abc"}').toString("base64url")}.${sig}/image;s=${size}`;
  assert.equal(imageKey(url("x", "1")), imageKey(url("y", "2")));
  assert.equal(imageKey("https://s2.adresowa.pl/a.jpg?v=1"), "https://s2.adresowa.pl/a.jpg");
});
