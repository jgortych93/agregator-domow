import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { RawOffer, Source } from "@agg/core";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createApp } from "../../server/src/app.ts";
import { openDb } from "../../server/src/db.ts";
import { httpApi } from "../src/api.ts";
import { createMcpServer } from "../src/server.ts";

const region = { locality: "Grzędzice", voivodeship: "zachodniopomorskie", county: "stargardzki" };
const offer: RawOffer = {
  sourceId: "IDaaa", url: "https://www.otodom.pl/pl/oferta/dom-IDaaa", externalUrl: null, title: "Dom przy lesie",
  price: 700_000, areaM2: 100, plotM2: 400, rooms: 4, market: null, isPrivate: true, location: "Grzędzice", imageUrl: null,
};
const source: Source = {
  id: "otodom", label: "Otodom", minDelayMs: 0, pageHosts: /x/, imageHosts: /x/,
  parsePlaceUrl: () => null,
  parseOfferUrl: (u) => (u === offer.url ? u : null),
  fetchOffer: async () => ({ offer, region, description: "Cicha okolica, blisko lasu." }),
  search: async () => ({ offers: [offer], next: null, areaLabel: "Grzędzice", total: 1 }),
  listPlaces: async () => [{
    ref: "grzedzice", name: "grzedzice", level: "locality",
    voivodeship: region.voivodeship, county: region.county, commune: null,
  }],
};

async function connect(api: ReturnType<typeof httpApi>) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(api).connect(serverSide);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result: any = await client.callTool({ name, arguments: args });
    const text: string = result.content[0].text;
    return { error: Boolean(result.isError), text, data: result.isError ? null : JSON.parse(text) };
  };
  return { client, call };
}

test("MCP: od nazwy miejscowości do oferty z opisem w grupie", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  const db = openDb(join(dir, "t.db"));
  const { app, store } = createApp({ db, sources: [source], dataDir: dir, delayMs: 0 });
  const address = await app.listen({ host: "127.0.0.1", port: 0 });
  const { client, call } = await connect(httpApi(address));
  t.after(async () => {
    await client.close();
    await app.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const names = (await client.listTools()).tools.map((tool) => tool.name);
  assert.ok(names.includes("create_search") && !names.some((n) => /delete|remove/.test(n)), "bez usuwania");

  const [suggestion] = (await call("find_places", { query: "Grzędzice" })).data.suggestions;
  const { placeId } = (await call("add_place", { name: "Grzędzice", refs: suggestion.refs })).data;
  const run = (await call("create_search", { name: "Do 800 tys.", placeIds: [placeId], priceMax: 800_000 })).data;
  assert.deepEqual([run.running, run.total, run.portals[0].status], [false, 1, "ok"]);

  const [found] = (await call("search_results", { searchId: run.searchId })).data.offers;
  assert.deepEqual([found.title, found.price, found.links], ["Dom przy lesie", 700_000, [offer.url]]);
  const details = (await call("offer_details", { offerIds: [found.offerId, 999] })).data.offers;
  assert.equal(details[0].description, "Cicha okolica, blisko lasu.");
  assert.match(details[1].notes[0], /Nie ma takiego zasobu/);

  const { groupId } = (await call("create_group", { name: "Do obejrzenia" })).data;
  await call("add_to_group", { groupId, offerId: found.offerId });
  await call("set_status", { offerId: found.offerId, status: "interested" });
  const group = (await call("group_offers", { groupId })).data;
  assert.deepEqual([group.offers[0].title, group.offers[0].status], ["Dom przy lesie", "interested"]);

  const linked = (await call("add_link_to_group", { groupId, url: offer.url })).data;
  assert.deepEqual([linked.alreadyThere, linked.offerId], [true, found.offerId]);
  assert.equal((await call("overview")).data.searches[0].name, "Do 800 tys.");
  assert.equal(store.searches().length, 1);

  const bad = await call("search_results", { searchId: 999 });
  assert.ok(bad.error && /Nie ma takiego zasobu/.test(bad.text));
});

test("MCP: czytelny komunikat, gdy aplikacja nie działa", async (t) => {
  const { client, call } = await connect(httpApi("http://127.0.0.1:1"));
  t.after(() => client.close());
  const result = await call("overview");
  assert.ok(result.error);
  assert.match(result.text, /start\.sh/);
});
