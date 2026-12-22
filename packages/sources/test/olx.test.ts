import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as olx from "../src/olx.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("OLX: parametry, działka i link do Otodom", () => {
  const page = olx.parsePage(fixture("olx.html"), 1);
  const [first] = page.offers;
  assert.deepEqual([first!.price, first!.areaM2, first!.plotM2, first!.market], [835000, 167, 381, "secondary"]);
  assert.match(first!.externalUrl!, /otodom\.pl/);
  assert.equal(page.offers[2]!.externalUrl, null);
  assert.equal(page.next, "2");
  assert.equal(page.areaLabel, "Kraków, Małopolskie");
});

test("OLX: rozpoznawanie linków i filtry w adresie", () => {
  assert.equal(olx.parsePlaceUrl("https://www.olx.pl/nieruchomosci/domy/sprzedaz/wieliczka/?search%5Bdist%5D=15"), "wieliczka?dist=15");
  const u = new URL(olx.buildUrl({ placeIds: [], plotMin: 300 }, "wieliczka?dist=15", 1));
  assert.equal(u.pathname, "/nieruchomosci/domy/sprzedaz/wieliczka/");
  assert.equal(u.searchParams.get("search[filter_float_area:from]"), "300");
  assert.equal(u.searchParams.get("search[dist]"), "15");
});

test("OLX: zmieniony układ strony daje czytelny błąd", () => {
  assert.throws(() => olx.parsePage("<html></html>", 1), /zmienić układ/);
});

test("OLX: miejsca z mapy strony i województwo z wyników", () => {
  const places = olx.parseSitemap(
    "<loc>https://www.olx.pl/zielonki_129741/</loc><loc>https://www.olx.pl/nowy-sacz/</loc><loc>https://www.olx.pl/dom/q-x/</loc>",
  );
  assert.deepEqual(places.map((p) => [p.ref, p.name]), [["zielonki_129741", "zielonki"], ["nowy-sacz", "nowy sacz"]]);
  assert.deepEqual(olx.parseRegion("Zielonki, Świętokrzyskie"), { name: "Zielonki", voivodeship: "swietokrzyskie" });
  assert.equal(olx.parseRegion(null), null);
});
