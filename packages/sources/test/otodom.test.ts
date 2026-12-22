import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as otodom from "../src/otodom.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("Otodom: oferty, stronicowanie i inwestycja bez ceny", () => {
  const page = otodom.parsePage(fixture("otodom.html"), { placeIds: [] });
  assert.equal(page.offers.length, 3);
  const [house, , investment] = page.offers;
  assert.deepEqual([house!.price, house!.areaM2, house!.rooms, house!.isPrivate], [1087000, 87.27, 4, false]);
  assert.match(house!.url, /^https:\/\/www\.otodom\.pl\/pl\/oferta\/.+-ID4Cy6N$/);
  assert.match(house!.imageUrl!, /olxcdn\.com/);
  assert.equal(investment!.price, null);
  assert.equal(page.next, "2");
});

test("Otodom: rozpoznawanie linków i filtry w adresie", () => {
  assert.equal(
    otodom.parsePlaceUrl("https://www.otodom.pl/pl/wyniki/sprzedaz/dom/malopolskie/krakow/krakow/krakow?priceMax=1&distanceRadius=10"),
    "malopolskie/krakow/krakow/krakow?distanceRadius=10",
  );
  assert.equal(otodom.parsePlaceUrl("https://www.otodom.pl/pl/wyniki/sprzedaz/dom,rynek-wtorny/malopolskie/wielicki"), "malopolskie/wielicki");
  const criteria = { placeIds: [], priceMax: 900000, plotMin: 300, privateOnly: true, market: "secondary" as const };
  const u = new URL(otodom.buildUrl(criteria, "malopolskie/wielicki", 2));
  assert.deepEqual(
    ["priceMax", "terrainAreaMin", "ownerTypeSingleSelect", "market", "page"].map((k) => u.searchParams.get(k)),
    ["900000", "300", "PRIVATE", "SECONDARY", "2"],
  );
});
