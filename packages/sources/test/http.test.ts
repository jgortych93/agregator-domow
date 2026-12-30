import assert from "node:assert/strict";
import { test } from "node:test";
import { BlockedError, GoneError } from "@agg/core";
import type { Source } from "@agg/core";
import { createHttp } from "../src/http.ts";

const portal = { label: "Portal", pageHosts: /^www\.portal\.pl$/ } as Source;
const reply = (status: number, body = "ok") => async () => new Response(body, { status });

test("HTTP: 403 i 429 to blokada, obca domena jest odrzucana", async () => {
  for (const status of [403, 429]) {
    await assert.rejects(createHttp(portal, reply(status), 0).get("https://www.portal.pl/x"), BlockedError);
  }
  await assert.rejects(createHttp(portal, reply(200), 0).get("https://example.com/"), /spoza portalu/);
});

test("HTTP: 404 i 410 to usunięte ogłoszenie", async () => {
  for (const status of [404, 410]) {
    await assert.rejects(createHttp(portal, reply(status), 0).get("https://www.portal.pl/x"), GoneError);
  }
});

test("HTTP: zapytania idą pojedynczo z przerwą, także po błędzie", async () => {
  const starts: number[] = [];
  const http = createHttp(portal, async () => {
    starts.push(Date.now());
    return new Response("", { status: starts.length === 1 ? 500 : 200 });
  }, 60);
  const results = await Promise.allSettled([http.get("https://www.portal.pl/a"), http.get("https://www.portal.pl/b")]);
  assert.deepEqual(results.map((r) => r.status), ["rejected", "fulfilled"]);
  assert.ok(starts[1]! - starts[0]! >= 55);
});
