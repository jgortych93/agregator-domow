import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { RawOffer, Source } from "@agg/core";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createApp } from "../../server/src/app.ts";
import { openDb } from "../../server/src/db.ts";
import { httpApi } from "../src/api.ts";
import type { Api } from "../src/api.ts";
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

async function connect(api: Api, waitMs?: number) {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createMcpServer(api, waitMs).connect(serverSide);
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
  // podgrupa: tworzenie, przeniesienie na poziom główny i z powrotem
  const child = (await call("create_group", { name: "Pilne", parentGroupId: groupId })).data.groupId;
  const tree = async () => (await call("group_offers", { groupId })).data.subgroups.map((g: any) => g.name);
  assert.deepEqual(await tree(), ["Pilne"]);
  await call("move_group", { groupId: child });
  assert.deepEqual(await tree(), []);
  await call("move_group", { groupId: child, parentGroupId: groupId });
  assert.deepEqual(await tree(), ["Pilne"]);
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

test("MCP: proste schematy, które przyjmie każdy klient", async (t) => {
  const { client } = await connect(httpApi("http://127.0.0.1:1"));
  t.after(() => client.close());
  const schemas = JSON.stringify((await client.listTools()).tools.map((tool) => tool.inputSchema));
  assert.doesNotMatch(schemas, /anyOf|oneOf|allOf|\$ref|propertyNames|"null"/);
});

test("MCP: wolna aplikacja nie przekracza limitu czasu klienta", async (t) => {
  const slow: Api = async (_method, path) => {
    if (path.endsWith("/details") && path.includes("/1/")) return { url: "u", description: "d", notes: [] } as any;
    if (path.endsWith("/from-link")) return { offerId: 1, title: "Dom", alreadyThere: false } as any;
    return new Promise(() => {});
  };
  const { client, call } = await connect(slow, 50);
  t.after(() => client.close());
  const details = (await call("offer_details", { offerIds: [1, 2, 3] })).data;
  assert.deepEqual([details.offers.length, details.pending], [1, [2, 3]]);
  assert.equal((await call("find_places", { query: "Kraków" })).data.pending, true);
  const linked = (await call("add_link_to_group", { groupId: 1, url: "x" })).data;
  assert.deepEqual([linked.offerId, linked.pending], [1, true]);
});

// klienci mówią różnymi wersjami protokołu, a uruchamiają serwer skryptem z dowolnego katalogu
test("MCP: mcp.sh po stdio odpowiada starszym i nowszym klientom", async () => {
  for (const version of ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]) {
    const server = spawn(fileURLToPath(new URL("../../../mcp.sh", import.meta.url)), [], { cwd: tmpdir() });
    const lines = createInterface({ input: server.stdout })[Symbol.asyncIterator]();
    const send = (message: object) => server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    const reply = async () => JSON.parse((await lines.next()).value!).result;
    send({ id: 1, method: "initialize", params: { protocolVersion: version, capabilities: {}, clientInfo: { name: "t", version: "1" } } });
    assert.equal((await reply()).protocolVersion, version);
    send({ method: "notifications/initialized" });
    send({ id: 2, method: "tools/list" });
    assert.ok((await reply()).tools.length >= 10);
    server.stdin.end();
    await once(server, "exit");
  }
});

test("MCP: czytelny komunikat, gdy aplikacja nie działa", async (t) => {
  const { client, call } = await connect(httpApi("http://127.0.0.1:1"));
  t.after(() => client.close());
  const result = await call("overview");
  assert.ok(result.error);
  assert.match(result.text, /start\.sh/);
});
