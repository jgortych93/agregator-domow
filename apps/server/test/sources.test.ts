import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

function portal(id: string, asked: string[]): Source {
  return {
    id, label: id, minDelayMs: 0, pageHosts: /x/, imageHosts: /x/,
    parsePlaceUrl: (url) => `ref-${url}`,
    search: async () => {
      asked.push(id);
      return { offers: [], next: null, areaLabel: null, total: 0 };
    },
  };
}

test("wyszukiwanie pyta tylko wybrane portale, a bez wyboru wszystkie", async (t) => {
  const asked: string[] = [];
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const two = createApp({
    db: openDb(join(dir, "u.db")), sources: [portal("a", asked), portal("b", asked)], dataDir: dir, delayMs: 0,
  });
  const call = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) =>
    (await two.app.inject({ method, url, payload, headers: { host: "localhost:8787" } })).json();
  const placeId = (await call("POST", "/api/places", { name: "P", urls: ["x"] })).id;
  // miejsce ma link tylko do „a”; drugiemu dopisujemy ręcznie
  const db = openDb(join(dir, "u.db"));
  db.exec(`INSERT INTO place_refs VALUES (${placeId}, 'b', 'ref-b')`);

  const criteria = { placeIds: [placeId], sources: ["b"] };
  const searchId = (await call("POST", "/api/searches", { name: "T", refreshHours: 0, criteria })).id;
  await two.runner.run(searchId);
  // dodanie wyszukiwania samo je uruchamia, więc liczy się kogo pytano, nie ile razy
  assert.deepEqual([...new Set(asked)], ["b"]);
  assert.deepEqual((await call("GET", `/api/searches/${searchId}`)).runs.map((r: any) => r.source), ["b"]);

  asked.length = 0;
  await call("PUT", `/api/searches/${searchId}`, { name: "T", refreshHours: 0, criteria: { placeIds: [placeId] } });
  await two.runner.run(searchId);
  assert.deepEqual([...new Set(asked)].sort(), ["a", "b"]);
});
