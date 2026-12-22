import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BlockedError, UnknownPlaceError } from "@agg/core";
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

test("Adresowo: strona bez nazwy miejsca to nierozpoznany adres", () => {
  const page = (h1: string) => `<h1>${h1}</h1><div id="offer-list-results"></div>`;
  assert.throws(() => adresowo.parsePage(page("Domy na sprzedaż Najwięcej bez pośredników")), UnknownPlaceError);
  assert.throws(() => adresowo.parsePage(page("Domy na sprzedaż Najwięcej bez pośredników , strona 2")), UnknownPlaceError);
  for (const name of ["Wieliczka", "powiat wielicki", ", małopolskie"]) {
    assert.equal(adresowo.parsePage(page(`Domy na sprzedaż ${name} Najwięcej bez pośredników`)).offers.length, 0);
  }
});

test("Adresowo: miejsca ze strony województwa razem z powiatem wsi", () => {
  const html = `<a href="/domy/">Domy na sprzedaż</a><a href="/domy/nowy-sacz-h/">Domy Nowy Sącz</a>
    <a href="/domy/powiat-tatrzanski/">Domy tatrzański</a>
    <div id="powiat-tatrzanski217547-22"><a href="/domy/zab/">Ząb</a></div>
    <a href="/domy/_l2">2</a><a href="/domy/fma">Domy małopolskie</a>`;
  assert.deepEqual(adresowo.parsePlaces(html, "malopolskie").map((p) => [p.ref, p.name, p.level, p.county]), [
    ["/domy/nowy-sacz-h/", "Nowy Sącz", "locality", null],
    ["/domy/powiat-tatrzanski/", "tatrzański", "county", "tatrzanski"],
    ["/domy/zab/", "Ząb", "locality", "tatrzanski"],
  ]);
});

const crumbs = (...items: [string, string][]) => `<script type="application/ld+json">${JSON.stringify({
  "@type": "BreadcrumbList",
  itemListElement: items.map(([path, name]) => ({ item: { "@id": `https://adresowo.pl${path}`, name } })),
})}</script>`;
const region: [string, string][] = [["/domy/fzp", "zachodniopomorskie"], ["/domy/powiat-stargardzki/", "powiat stargardzki"]];
const target = { name: "Grzedzice", voivodeship: "zachodniopomorskie", county: "stargardzki" };

test("Adresowo: strona miejscowości musi być z właściwego regionu", () => {
  const html = crumbs(...region, ["/domy/grzedzice/", "Grzędzice"]);
  assert.deepEqual(adresowo.confirmPlace(html, target), { ref: "/domy/grzedzice/", name: "Grzędzice" });
  assert.equal(adresowo.confirmPlace(html, { ...target, county: "gryfinski" }), null);
  assert.equal(adresowo.confirmPlace(html, { ...target, voivodeship: "lubuskie" }), null);
  assert.equal(adresowo.confirmPlace(crumbs(...region), target), null);
  assert.equal(adresowo.confirmPlace("<h1>Domy</h1>", target), null);
});

test("Adresowo: adres z przyrostkiem bierzemy z listy powiatu", async () => {
  const asked: string[] = [];
  const http = {
    get: async (url: string) => {
      asked.push(new URL(url).pathname);
      return url.includes("/powiat-") ? crumbs(...region) + '<a href="/domy/grabowo-M/">Domy Grabowo</a>' : "";
    },
  };
  const found = await adresowo.adresowo.findPlace!({ ...target, name: "Grabowo" }, http);
  assert.deepEqual(found, { ref: "/domy/grabowo-M/", name: "Grabowo" });
  assert.deepEqual(asked, ["/domy/grabowo/", "/domy/powiat-stargardzki/"]);
});
