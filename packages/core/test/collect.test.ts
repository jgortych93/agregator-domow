import assert from "node:assert/strict";
import { test } from "node:test";
import { BlockedError, collect, MAX_PAGES } from "../src/index.ts";
import type { Source } from "../src/index.ts";

const fields = { price: 900_000, areaM2: 120, plotM2: null, rooms: 4, market: null, isPrivate: null };

const offer = (sourceId: string) => ({
  ...fields, sourceId, url: "u", externalUrl: null, title: "t", location: null, imageUrl: null,
});
const source = (search: Source["search"]) => ({ search }) as Source;
const http = { get: async () => "" };

test("collect ogranicza liczbę stron", async () => {
  let calls = 0;
  const endless = source(async () => ({ offers: [offer(String(calls))], next: String(++calls), areaLabel: null, total: null }));
  const r = await collect(endless, { placeIds: [] }, ["a"], http, () => {});
  assert.equal(r.status, "truncated");
  assert.equal(calls, MAX_PAGES);
});

test("blokada w połowie zachowuje zebrane oferty", async () => {
  const saved: string[] = [];
  const blocked = source(async (_c, _p, page) => {
    if (page) throw new BlockedError("blokada");
    return { offers: [offer("1")], next: "2", areaLabel: null, total: null };
  });
  const r = await collect(blocked, { placeIds: [] }, ["a"], http, (o) => saved.push(...o.map((x) => x.sourceId)));
  assert.deepEqual([r.status, r.found, saved], ["blocked", 1, ["1"]]);
});
