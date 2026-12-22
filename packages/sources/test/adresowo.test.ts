import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BlockedError } from "@agg/core";
import * as adresowo from "../src/adresowo.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("Adresowo: karty, sprzedający i następna strona", () => {
  const page = adresowo.parsePage(fixture("adresowo.html"));
  const [first, second] = page.offers;
  assert.deepEqual([first!.price, first!.areaM2, first!.rooms, first!.isPrivate], [1749000, 185, 5, true]);
  assert.equal(first!.title, "Dom, Kraków Bieżanów, ul. Michała i Stanisława Jaglarzów");
  assert.match(first!.imageUrl!, /^https:\/\/s2\.adresowa\.pl\//);
  assert.equal(second!.isPrivate, false);
  assert.equal(page.next, "https://adresowo.pl/domy/krakow/_l2");
  assert.equal(page.total, 168);
});

test("Adresowo: rozpoznawanie linków i CAPTCHA jako blokada", () => {
  assert.equal(adresowo.parsePlaceUrl("https://adresowo.pl/domy/krakow/_l3"), "/domy/krakow/");
  assert.equal(adresowo.parsePlaceUrl("https://adresowo.pl/f/domy/wieliczka-1/g10"), "/f/domy/wieliczka-1/g10");
  assert.throws(() => adresowo.parsePage("<html>captcha</html>"), BlockedError);
});
