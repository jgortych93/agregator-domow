import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { GoneError } from "@agg/core";
import type { Geo, RawOffer, Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

/** Dwa domy w jednej wsi; drugi bywa już usunięty z portalu. */
const listed = (n: number): RawOffer => ({
  sourceId: String(n), url: `https://otodom.test/dom-${n}`, externalUrl: null, title: `Dom ${n}`, price: 500_000 + n * 100_000,
  areaM2: 100, plotM2: 400, rooms: 4, market: null, isPrivate: true, location: "Grzędzice, Stargard", imageUrl: null,
});

async function start(t: { after(fn: () => void): void }) {
  const state = { fetched: 0, gone: false };
  const geo: Geo = { lat: 53.37, lon: 14.97, street: "ul. Polna", radius: 100 };
  const source: Source = {
    id: "otodom", label: "Otodom", minDelayMs: 0, pageHosts: /x/, imageHosts: /x/,
    parsePlaceUrl: () => "ref",
    search: async () => ({ offers: [listed(1), listed(2)], next: null, areaLabel: null, total: 2 }),
    fetchOffer: async (url) => {
      state.fetched++;
      const n = Number(url.at(-1));
      if (n === 2 && state.gone) throw new GoneError("Otodom: HTTP 410.");
      return { offer: listed(n), region: null, geo, description: "Opis" };
    },
  };
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = createApp({ db: openDb(join(dir, "t.db")), sources: [source], dataDir: dir, delayMs: 0, checkAgeMs: 0 });
  const call = async (method: "GET" | "POST", url: string, payload?: object) =>
    (await app.app.inject({ method, url, payload, headers: { host: "localhost:8787" } })).json();
  const placeId = (await call("POST", "/api/places", { name: "Grzędzice", urls: ["x"] })).id;
  const searchId = (await call("POST", "/api/searches", { name: "T", refreshHours: 0, criteria: { placeIds: [placeId] } })).id;
  await app.runner.run(searchId);
  const offers = await call("GET", `/api/searches/${searchId}/offers`);
  const id = (title: string) => offers.find((o: any) => o.title === title).id as number;
  return { state, call, app, first: id("Dom 1"), second: id("Dom 2") };
}

test("położenie pobieramy z portalu raz i pokazujemy przy ofercie", async (t) => {
  const s = await start(t);
  const found = { lat: 53.37, lon: 14.97, street: "ul. Polna", radius: 100, fromLocality: false };
  assert.deepEqual((await s.call("POST", `/api/offers/${s.first}/location`)).geo, found);
  assert.deepEqual((await s.call("POST", `/api/offers/${s.first}/location`)).geo, found);
  assert.equal(s.state.fetched, 1);
  assert.equal((await s.call("GET", `/api/offers/${s.first}`)).title, "Dom 1");
});

test("usunięte ogłoszenie dostaje przybliżony punkt z tej samej miejscowości", async (t) => {
  const s = await start(t);
  const groupId = (await s.call("POST", "/api/groups", { name: "G" })).id;
  for (const offerId of [s.first, s.second]) await s.call("POST", `/api/groups/${groupId}/items`, { offerId });
  s.state.gone = true;
  await s.app.updates.start();
  const items = (await s.call("GET", `/api/groups/${groupId}/items`)).items;
  const geo = (title: string) => items.find((i: any) => i.title === title).geo;
  assert.equal(geo("Dom 1").fromLocality, false);
  assert.deepEqual(geo("Dom 2"), { lat: 53.37, lon: 14.97, street: null, radius: null, fromLocality: true });
});
