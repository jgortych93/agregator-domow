import assert from "node:assert/strict";
import { test } from "node:test";
import * as adresowo from "../src/adresowo.ts";
import * as olx from "../src/olx.ts";
import * as otodom from "../src/otodom.ts";

const otodomPage = (location: object) =>
  otodom.parseOffer(
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { ad: { id: 1, title: "Dom", location } } } })}</script>`,
    "https://www.otodom.pl/pl/oferta/dom-IDaaa",
  ).geo;

test("położenie z Otodom: punkt, ulica i promień", () => {
  const coordinates = { latitude: 53.36843, longitude: 14.97308 };
  assert.deepEqual(otodomPage({ coordinates, mapDetails: { radius: 0 }, address: { street: { name: "ul. Polna" } } }),
    { lat: 53.36843, lon: 14.97308, street: "ul. Polna", radius: null });
  assert.deepEqual(otodomPage({ coordinates, mapDetails: { radius: 100 }, address: { street: null } }),
    { lat: 53.36843, lon: 14.97308, street: null, radius: 100 });
  assert.equal(otodomPage({}), null);
  // punkt spoza Polski to błąd w danych, nie położenie
  assert.equal(otodomPage({ coordinates: { latitude: 0, longitude: 0 } }), null);
});

test("położenie z OLX: promień w kilometrach", () => {
  const ad = { id: 2, title: "Dom", map: { lat: 53.46, lon: 14.45, radius: 1, show_detailed: false } };
  const state = JSON.stringify(JSON.stringify({ ad: { ad } }));
  const page = olx.parseOffer(`<script>window.__PRERENDERED_STATE__= ${state};</script>`, "https://www.olx.pl/d/oferta/x");
  assert.deepEqual(page.geo, { lat: 53.46, lon: 14.45, street: null, radius: 1000 });
});

test("położenie z Adresowo: punkt z danych strony, ulica tylko gdy jest", () => {
  const crumb = (path: string, name: string) => ({ item: { "@id": `https://adresowo.pl${path}`, name } });
  const crumbs = { "@type": "BreadcrumbList", itemListElement: [crumb("/domy/fzp", "zachodniopomorskie"), crumb("/domy/bialun/", "Białuń")] };
  const page = (streetAddress: string) => {
    const place = { "@graph": [{ "@type": "Place", address: { streetAddress }, geo: { latitude: 53.616069, longitude: 14.847126 } }] };
    return adresowo.parseOffer(
      `<meta property="og:title" content="Dom"><script type="application/ld+json">${JSON.stringify(crumbs)}</script>
       <script type="application/ld+json">${JSON.stringify(place)}</script><script>re.geo.radius = 1000;</script>`,
      "https://adresowo.pl/o/dom-x",
    ).geo;
  };
  assert.deepEqual(page("ul. Agrestowa, Białuń, gmina Goleniów"), { lat: 53.616069, lon: 14.847126, street: "ul. Agrestowa", radius: 1000 });
  assert.equal(page("Białuń, gmina Goleniów")!.street, null);
});
