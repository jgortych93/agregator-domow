import assert from "node:assert/strict";
import { test } from "node:test";
import { adresowo, supportsRadius, withRadius } from "../src/adresowo.ts";
import { gratka } from "../src/gratka.ts";
import { buildUrl as olxUrl } from "../src/olx.ts";
import { buildUrl as otodomUrl } from "../src/otodom.ts";

const c = { placeIds: [], radiusKm: 10 } as const;

test("promień trafia do adresu i zastępuje ten z wklejonego linku", () => {
  const otodom = new URL(otodomUrl({ ...c, placeIds: [] }, "a/b?distanceRadius=50", 1));
  assert.equal(otodom.searchParams.get("distanceRadius"), "10");
  assert.equal(new URL(olxUrl({ ...c, placeIds: [] }, "grzedzice?dist=50", 1)).searchParams.get("search[dist]"), "10");
  assert.equal(withRadius("/domy/grzedzice/", 10), "/domy/grzedzice/g10");
  assert.equal(withRadius("/domy/grzedzice", 10), "/domy/grzedzice/g10");
  assert.equal(withRadius("/f/domy/grzedzice/g50", 10), "/f/domy/grzedzice/g10");
});

test("bez promienia w kryteriach zostaje ten z linku", () => {
  const none = { placeIds: [] };
  assert.equal(new URL(otodomUrl(none, "a/b?distanceRadius=50", 1)).searchParams.get("distanceRadius"), "50");
  assert.equal(new URL(olxUrl(none, "grzedzice?dist=50", 1)).searchParams.get("search[dist]"), "50");
  assert.equal(withRadius("/domy/grzedzice/g50", null), "/domy/grzedzice/g50");
});

test("Adresowo nie ma promienia dla obszarów, a Gratka wcale", () => {
  for (const area of ["/domy/powiat-stargardzki/", "/domy/gmina-kozielice/", "/domy/fzp"]) {
    assert.equal(supportsRadius(area), false, area);
    assert.equal(withRadius(area, 10), area);
  }
  assert.equal(adresowo.supportsRadius!("/domy/police/"), true);
  assert.equal(gratka.supportsRadius, undefined);
});
