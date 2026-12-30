import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { PlaceEntry, Source } from "@agg/core";
import { createApp } from "../src/app.ts";
import { openDb } from "../src/db.ts";

const entry = (ref: string, county: string): PlaceEntry => ({
  ref, name: "Lipowa", level: "locality", voivodeship: "zachodniopomorskie", county, commune: null,
});

function portal(id: string, entries: PlaceEntry[], asked: string[], fillPlaces = false): Source {
  return {
    id, label: id, minDelayMs: 0, pageHosts: /x/, imageHosts: /x/, fillPlaces,
    parsePlaceUrl: (url) => url.startsWith(`${id}:`) ? url.slice(id.length + 1) : null,
    listPlaces: async () => entries,
    search: async (_criteria, place) => {
      asked.push(`${id} ${place}`);
      return { offers: [], next: null, areaLabel: null, total: 0 };
    },
  };
}

test("nowy portal dopisuje się do starego miejsca tylko wtedy, gdy to na pewno to samo miejsce", async (t) => {
  const asked: string[] = [];
  // gmina o tej samej nazwie nie może zablokować dopisania miejscowości
  const commune = (ref: string): PlaceEntry => ({ ...entry(ref, "pyrzycki"), level: "commune" });
  const sources = [
    portal("otodom", [entry("o-star", "stargardzki"), entry("o-pyr", "pyrzycki")], asked),
    portal("gratka", [entry("g-star", "stargardzki"), entry("g-pyr", "pyrzycki"), commune("g-gmina")], asked, true),
  ];
  const dir = mkdtempSync(join(tmpdir(), "agg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const app = createApp({ db: openDb(join(dir, "t.db")), sources, dataDir: dir, delayMs: 0 });
  const call = async (method: "GET" | "POST", url: string, payload?: object) =>
    (await app.app.inject({ method, url, payload, headers: { host: "localhost:8787" } })).json();
  const known = (await call("POST", "/api/places", { name: "Lipowa (zachodniopomorskie)", urls: ["otodom:o-pyr"] })).id;
  const unknown = (await call("POST", "/api/places", { name: "Lipowa", urls: ["otodom:recznie"] })).id;
  const searchId = (await call("POST", "/api/searches", { name: "T", refreshHours: 0, criteria: { placeIds: [known, unknown] } })).id;
  await app.runner.run(searchId);

  const refs = Object.fromEntries((await call("GET", "/api/places")).map((p: any) => [p.id, p.refs]));
  assert.deepEqual(refs[known], { otodom: "o-pyr", gratka: "g-pyr" });
  assert.deepEqual(refs[unknown], { otodom: "recznie" });
  assert.ok(asked.includes("gratka g-pyr"));
});
