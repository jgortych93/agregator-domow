import assert from "node:assert/strict";
import { test } from "node:test";
import { GoneError, UnknownPlaceError } from "@agg/core";
import { confirmPlace, parseOffer, parseOfferUrl, parsePage, parsePlaces, parsePlaceUrl } from "../src/gratka.ts";

// zmyślone strony w układzie Gratki: dane w __NUXT_DATA__ (płaska tablica z numerami pozycji) i ld+json

/** Zapisuje obiekt tak, jak robi to Nuxt. */
function nuxt(data: unknown): string {
  const table: unknown[] = [["Reactive", 1]];
  const add = (v: unknown): number => {
    const i = table.push(null) - 1;
    table[i] = Array.isArray(v) ? v.map(add)
      : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, add(x)]))
      : v;
    return i;
  };
  add(data);
  return `<script type="application/json" id="__NUXT_DATA__">${JSON.stringify(table)}</script>`;
}

const crumbs = (...parts: [string, string][]) => ({
  "@type": "BreadcrumbList",
  itemListElement: [["gratka.pl", "/"], ["domy na sprzedaż", "/nieruchomosci/domy"], ...parts]
    .map(([name, path]) => ({ name, item: { "@id": `https://gratka.pl${path}` } })),
});
const village = crumbs(
  ["zachodniopomorskie", "/nieruchomosci/domy/zachodniopomorskie"],
  ["stargardzki", "/nieruchomosci/domy/powiat-stargardzki"],
  ["gmina Stargard", "/nieruchomosci/domy/gmina-stargard"],
  ["Lipowa Dolina", "/nieruchomosci/domy/lipowa-dolina-123"],
);
const page = (graph: object[], data: unknown, head = "") =>
  `<html><head>${head}</head><body><h1>Domy na sprzedaż Lipowa Dolina</h1>
   <script type="application/ld+json">${JSON.stringify({ "@graph": graph })}</script>${nuxt(data)}</body></html>`;

const node = {
  idOnFrontend: "1001", url: "/nieruchomosci/dom-lipowa-dolina/ob/1001", advertisementText: "Dom pod lasem",
  price: { amount: "749000.00", currency: "PLN" }, area: "121,36", numberOfRooms: "4 pokoje",
  location: { location: ["zachodniopomorskie", "stargardzki", "Stargard", "Lipowa Dolina"], street: null },
  contact: { company: { type: "AGENCY" }, person: { type: "AGENT" } },
};

test("adresy list i ogłoszeń", () => {
  assert.equal(parsePlaceUrl("https://gratka.pl/nieruchomosci/domy/stargard?cena-calkowita:max=1"), "/nieruchomosci/domy/stargard");
  assert.equal(parsePlaceUrl("https://www.gratka.pl/nieruchomosci/domy/stargard/osiedle-x/"), "/nieruchomosci/domy/stargard/osiedle-x");
  for (const bad of ["https://gratka.pl/nieruchomosci/mieszkania/stargard", "https://gratka.pl/nieruchomosci/domy/wynajem",
    "https://gratka.pl/nieruchomosci/domy"]) assert.equal(parsePlaceUrl(bad), null, bad);
  assert.equal(parseOfferUrl("https://gratka.pl/nieruchomosci/dom-x-y/ob/123?a=1"), "https://gratka.pl/nieruchomosci/dom-x-y/ob/123");
  assert.equal(parseOfferUrl("https://gratka.pl/nieruchomosci/mieszkanie-x/ob/123"), null);
});

test("lista wyników: dane ogłoszeń, sprzedający i zdjęcie", () => {
  const owner = { ...node, idOnFrontend: "1002", url: "/nieruchomosci/dom-lipowa-dolina/ob/1002", contact: { company: null, person: { type: "OWNER" } } };
  const product = { "@type": "Product", url: `https://gratka.pl${node.url}`, image: { url: "https://img1.staticmorizon.com.pl/a.jpg" } };
  const result = parsePage(page([village, product], { properties: { nodes: [node, owner], totalCount: 2 } },
    '<link rel="next" href="https://gratka.pl/nieruchomosci/domy/lipowa-dolina-123?page=2">'));
  assert.deepEqual(result.offers[0], {
    sourceId: "1001", url: "https://gratka.pl/nieruchomosci/dom-lipowa-dolina/ob/1001", externalUrl: null, title: "Dom pod lasem",
    price: 749000, areaM2: 121.36, plotM2: null, rooms: 4, market: null, isPrivate: false,
    location: "Lipowa Dolina, Stargard, stargardzki, zachodniopomorskie", imageUrl: "https://img1.staticmorizon.com.pl/a.jpg",
  });
  assert.equal(result.offers[1]!.isPrivate, true);
  assert.equal(result.total, 2);
  assert.match(result.next!, /page=2$/);
});

test("lista: za daleka strona nie jest pobierana, a nieznane miejsce to błąd", () => {
  const data = { properties: { nodes: [], totalCount: 0 } };
  const deep = '<link rel="next" href="https://gratka.pl/nieruchomosci/domy/x?page=11">';
  assert.equal(parsePage(page([village], data, deep)).next, null);
  assert.throws(() => parsePage(page([crumbs()], data)), UnknownPlaceError);
});

const offer = {
  ...node, presentationType: "ACTIVE", marketType: "Rynek pierwotny", description: "<p>Ciepły dom.</p><p>Duży ogród.</p>",
  location: { ...node.location, street: "Kwiatowa", map: { center: { latitude: 53.4, longitude: 15.1 }, zoom: 13 } },
  detailedInformation: [{ label: "Pow. działki", value: "1 050 m²" }],
};

test("rynek znamy tylko z listy jednego rynku, a przy zerze wyników nie bierzemy ofert z okolicy", () => {
  const data = { properties: { nodes: [node], totalCount: 1 } };
  const canonical = (end: string) => `<link rel="canonical" href="https://gratka.pl/nieruchomosci/domy/x${end}">`;
  assert.equal(parsePage(page([village], data, canonical("/wtorny"))).offers[0]!.market, "secondary");
  assert.equal(parsePage(page([village], data, canonical(""))).offers[0]!.market, null);
  assert.deepEqual(parsePage(page([village], { properties: { nodes: [node], totalCount: 0 } })).offers, []);
});

test("strona ogłoszenia: działka, rynek, położenie i opis", () => {
  const result = parseOffer(page([village], { propertyData: offer }), "https://gratka.pl/nieruchomosci/dom-lipowa-dolina/ob/1001");
  assert.equal(result.offer.plotM2, 1050);
  assert.equal(result.offer.market, "primary");
  assert.deepEqual(result.region, { locality: "Lipowa Dolina", voivodeship: "zachodniopomorskie", county: "stargardzki" });
  assert.deepEqual(result.geo, { lat: 53.4, lon: 15.1, street: "Kwiatowa", radius: null });
  assert.equal(result.description, "Ciepły dom.\nDuży ogród.");
});

test("usunięte ogłoszenie, które nadal odpowiada, to GoneError", () => {
  assert.throws(() => parseOffer(page([village], { propertyData: { ...offer, presentationType: "DELETED" } }), "x"), GoneError);
  assert.throws(() => parseOffer(page([village], { propertyData: {} }), "x"), /układ/);
});

test("miejsca z mapy strony i potwierdzanie miejscowości", () => {
  const loc = (s: string) => `<loc>https://gratka.pl/nieruchomosci/domy/${s}</loc>`;
  const places = parsePlaces(["zachodniopomorskie", "szczecin", "powiat-brzeski-216", "gmina-stare-pole", "lipowa-dolina", "stargard/ul-x"].map(loc).join(""));
  assert.deepEqual(places.map((p) => [p.level, p.name, p.voivodeship]), [
    ["voivodeship", "zachodniopomorskie", "zachodniopomorskie"],
    ["locality", "Szczecin", "zachodniopomorskie"],
    ["county", "brzeski", null],
    ["commune", "stare-pole", null],
  ]);
  const html = page([village], {});
  const target = { name: "Lipowa Dolina", voivodeship: "zachodniopomorskie", county: "stargardzki" };
  assert.deepEqual(confirmPlace(html, target), { ref: "/nieruchomosci/domy/lipowa-dolina-123", name: "Lipowa Dolina" });
  assert.equal(confirmPlace(html, { ...target, voivodeship: "pomorskie" }), null);
});
