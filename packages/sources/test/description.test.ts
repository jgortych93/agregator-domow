import assert from "node:assert/strict";
import { test } from "node:test";
import * as adresowo from "../src/adresowo.ts";
import * as olx from "../src/olx.ts";
import * as otodom from "../src/otodom.ts";
import { plainText } from "../src/util.ts";

test("opis: sam tekst z akapitami, listami i polskimi znakami", () => {
  assert.equal(
    plainText("<p>Dom <strong>g&oacute;rny</strong><br />\ncichy</p><ul><li>garaż</li><li>ogród</li></ul><script>alert(1)</script>"),
    "Dom górny\ncichy\n• garaż\n• ogród",
  );
  assert.equal(plainText("  "), null);
  assert.equal(plainText(undefined), null);
});

test("opis ze strony ogłoszenia z każdego portalu", () => {
  const next = { props: { pageProps: { ad: { id: 1, title: "Dom", description: "<p>Z Otodom</p>" } } } };
  const otodomPage = otodom.parseOffer(
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(next)}</script>`,
    "https://www.otodom.pl/pl/oferta/dom-IDaaa",
  );
  assert.equal(otodomPage.description, "Z Otodom");

  const state = JSON.stringify(JSON.stringify({ ad: { ad: { id: 2, title: "Dom", description: "Z OLX<br />\ndrugi wiersz" } } }));
  const olxPage = olx.parseOffer(`<script>window.__PRERENDERED_STATE__= ${state};</script>`, "https://www.olx.pl/d/oferta/x");
  assert.equal(olxPage.description, "Z OLX\ndrugi wiersz");

  const crumb = (path: string, name: string) => ({ item: { "@id": `https://adresowo.pl${path}`, name } });
  const crumbs = { "@type": "BreadcrumbList", itemListElement: [
    crumb("/domy/fzp", "zachodniopomorskie"), crumb("/domy/grzedzice/", "Grzędzice"),
  ] };
  const adresowoPage = adresowo.parseOffer(
    `<meta property="og:title" content="Dom 101 m²"><script type="application/ld+json">${JSON.stringify(crumbs)}</script>
     <p id="description">  Z Adresowo<br />
       blisko <a href="/domy/grzedzice/">lasu</a>. </p>`,
    "https://adresowo.pl/o/dom-x",
  );
  assert.equal(adresowoPage.description, "Z Adresowo\nblisko lasu.");
});
