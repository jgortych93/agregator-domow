import assert from "node:assert/strict";
import { test } from "node:test";
import { sources } from "../src/index.ts";

test("linki spoza portali i inne typy ogłoszeń są odrzucane", () => {
  for (const bad of [
    "https://otodom.pl.zly.pl/pl/wyniki/sprzedaz/dom/malopolskie",
    "https://www.otodom.pl/pl/wyniki/sprzedaz/mieszkanie/malopolskie",
    "https://adresowo.pl/o/dom-krakow-abc",
    "file:///etc/passwd",
    "krakow",
  ]) {
    for (const source of sources) assert.equal(source.parsePlaceUrl(bad), null, `${source.id}: ${bad}`);
  }
});
