import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GoneError, relistScore } from "@agg/core";
import type { Criteria, RawOffer, Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

const DAY = 24 * 3600_000;

const ad = (n: number, over: Partial<RawOffer> = {}): RawOffer => ({
  sourceId: String(n), url: `https://otodom.test/dom-${n}`, externalUrl: null, title: `Dom ${n}`, price: 500_000,
  areaM2: 100, plotM2: 400, rooms: 4, market: null, isPrivate: true,
  location: "Grzędzice, Stargard, stargardzki, zachodniopomorskie", imageUrl: null, ...over,
});

/** Portal, na którym ogłoszenie można usunąć, a potem wystawić dom od nowa. */
async function start(t: { after(fn: () => void): void }) {
  const state = { listed: [ad(1)], gone: new Set<string>(), fetched: [] as string[], searches: 0, criteria: null as Criteria | null };
  const source: Source = {
    id: "otodom", label: "Otodom", minDelayMs: 0, pageHosts: /x/, imageHosts: /x/,
    parsePlaceUrl: () => "ref",
    listPlaces: async () => [{
      ref: "grz", name: "Grzędzice", level: "locality", voivodeship: "zachodniopomorskie", county: "stargardzki", commune: null,
    }],
    search: async (criteria) => {
      state.criteria = criteria;
      state.searches++;
      return { offers: state.listed, next: null, areaLabel: null, total: state.listed.length };
    },
    fetchOffer: async (url) => {
      state.fetched.push(url);
      if (state.gone.has(url)) throw new GoneError("Otodom: HTTP 410.");
      return { offer: state.listed.find((o) => o.url === url)!, region: null, description: "Ten sam, długi opis domu." };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const db = openDb(join(dir, "t.db"));
  const app = createApp({ db, sources: [source], dataDir: dir, delayMs: 0, checkAgeMs: 0 });
  const call = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
    (await app.app.inject({ method, url, payload, headers: { host: "localhost:8787" } })).json();
  const placeId = (await call("POST", "/api/places", { name: "Grzędzice", urls: ["x"] })).id;
  const searchId = (await call("POST", "/api/searches", { name: "T", refreshHours: 0, criteria: { placeIds: [placeId] } })).id;
  await app.runner.run(searchId);
  const [offer] = await call("GET", `/api/searches/${searchId}/offers`);
  const groupId = (await call("POST", "/api/groups", { name: "G" })).id;
  await call("POST", `/api/groups/${groupId}/items`, { offerId: offer.id });
  await call("PUT", `/api/offers/${offer.id}/status`, { status: "interested" });
  await app.updates.start();

  const card = async () => (await call("GET", `/api/groups/${groupId}/items`)).items[0];
  const changes = async () => (await call("GET", "/api/updates")).changes.map((c: any) => c.text).reverse() as string[];
  /** Usuwa ogłoszenie i wystawia ten dom od nowa, obok innego, niepodobnego. */
  const relist = () => {
    state.gone.add(ad(1).url);
    state.listed = [ad(2, { price: 480_000, title: "Dom od nowa" }), ad(3, { areaM2: 140 })];
  };
  const age = (days: number) => db.exec(
    `UPDATE listing_checks SET gone_since = gone_since - ${days * DAY}, ok_at = ok_at - ${days * DAY},
       checked_at = checked_at - ${days * DAY}, searched_at = searched_at - ${days * DAY}`,
  );
  return { state, call, app, card, changes, relist, age, offerId: offer.id as number };
}

test("ten sam dom: niższa cena tak, inny metraż albo dużo drożej nie", () => {
  const old = { price: 500_000, areaM2: 100, plotM2: 400, rooms: 4 };
  assert.ok(relistScore(old, { ...old, price: 450_000 }) != null);
  assert.ok(relistScore(old, { ...old, price: 200_000 }) != null);
  assert.equal(relistScore(old, { ...old, price: 600_000 }), null);
  assert.equal(relistScore(old, { ...old, areaM2: 140 }), null);
  assert.equal(relistScore(old, { ...old, plotM2: 900 }), null);
});

test("usunięty dom znaleziony pod nowym adresem: propozycja raz, po potwierdzeniu karta żyje dalej", async (t) => {
  const s = await start(t);
  s.relist();
  await s.app.updates.start();
  const [gone, found, ...rest] = await s.changes();
  assert.match(gone!, /zniknęło z Otodom/);
  assert.match(found!, /nowym adresem na Otodom \(taki sam opis\): „Dom od nowa”, 480\s000 zł/);
  assert.deepEqual(rest, []);
  // pytamy portal bez dolnej granicy ceny
  assert.equal(s.state.criteria!.priceMin, null);

  let card = await s.card();
  assert.deepEqual(card.gone, ["otodom"]);
  assert.ok(Math.abs(card.watchUntil - (Date.now() + 30 * DAY)) < 60_000);
  assert.deepEqual(card.relisted.map((r: any) => [r.url, r.sameText]), [[ad(2).url, true]]);

  await s.app.updates.start();
  assert.equal((await s.changes()).length, 2);

  const { offerId } = await s.call("POST", `/api/offers/${s.offerId}/relisted`, { url: ad(2).url, accept: true });
  card = await s.card();
  assert.equal(card.offerId, offerId);
  assert.equal(card.price, 480_000);
  assert.equal(card.title, "Dom od nowa");
  assert.equal(card.status, "interested");
  assert.deepEqual([card.gone, card.relisted, card.watchUntil], [[], [], null]);
  assert.deepEqual(card.links.map((l: any) => l.url), [ad(2).url]);
  assert.equal((await s.call("GET", `/api/offers/${offerId}`)).price, 480_000);
  await s.app.updates.start();
  assert.equal((await s.changes()).length, 2);
});

test("odrzuconej propozycji nie pokazujemy drugi raz", async (t) => {
  const s = await start(t);
  s.relist();
  await s.app.updates.start();
  await s.call("POST", `/api/offers/${s.offerId}/relisted`, { url: ad(2).url, accept: false });
  assert.deepEqual((await s.card()).relisted, []);
  await s.call("POST", `/api/offers/${s.offerId}/watch`);
  await s.app.updates.start();
  assert.deepEqual((await s.card()).relisted, []);
});

test("po 30 dniach przestajemy sprawdzać i szukać, a po przedłużeniu wracamy", async (t) => {
  const s = await start(t);
  s.state.gone.add(ad(1).url);
  s.state.listed = [];
  await s.app.updates.start();
  const counts = () => [s.state.fetched.length, s.state.searches];

  // aplikacji nie otwierano przez cały okres: jedna ostatnia próba po terminie
  s.age(31);
  let before = counts();
  await s.app.updates.start();
  assert.deepEqual(counts(), [before[0]! + 1, before[1]! + 1]);
  before = counts();
  await s.app.updates.start();
  assert.deepEqual(counts(), before);
  assert.ok((await s.card()).watchUntil < Date.now());

  await s.call("POST", `/api/offers/${s.offerId}/watch`);
  await s.app.updates.start();
  assert.ok((await s.card()).watchUntil > Date.now());
  assert.ok(counts()[0]! > before[0]! && counts()[1]! > before[1]!);
});
