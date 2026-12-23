import assert from "node:assert/strict";
import { test } from "node:test";
import { matchOffer, mergeListings, offerKey, similarity } from "../src/index.ts";

const fields = { price: 900_000, areaM2: 120, plotM2: null, rooms: 4, market: null, isPrivate: null };

test("brak danych nie odrzuca oferty, tylko jest oznaczany", () => {
  const m = matchOffer(fields, { placeIds: [], priceMax: 1_000_000, plotMin: 500, market: "primary" });
  assert.deepEqual(m, { ok: true, missing: ["działka", "rynek"] });
});

test("pole poza zakresem odrzuca ofertę", () => {
  assert.equal(matchOffer(fields, { placeIds: [], priceMax: 800_000 }).ok, false);
  assert.equal(matchOffer(fields, { placeIds: [], roomsMin: 5 }).ok, false);
  assert.equal(matchOffer({ ...fields, isPrivate: false }, { placeIds: [], privateOnly: true }).ok, false);
});

test("OLX z linkiem do Otodom ma ten sam klucz co oferta Otodom", () => {
  const otodom = { sourceId: "1", url: "https://www.otodom.pl/pl/oferta/dom-ID4BT7L", externalUrl: null };
  const olx = { sourceId: "2", url: "https://www.olx.pl/d/oferta/x-ID1b.html", externalUrl: "https://www.otodom.pl/pl/oferta/dom-ID4BT7L" };
  assert.equal(offerKey("otodom", otodom), offerKey("olx", olx));
  assert.equal(offerKey("olx", { ...olx, externalUrl: null }), "olx:2");
  assert.equal(offerKey("olx", { ...olx, externalUrl: "https://zly.pl/otodom.pl/x-ID4BT7L" }), "olx:2");
});

test("scalanie uzupełnia brakujące pola z kolejnego portalu", () => {
  const merged = mergeListings([
    { source: "olx", title: "B", plotM2: 500, rooms: null },
    { source: "otodom", title: "A", plotM2: null, rooms: 4 },
  ]);
  assert.deepEqual(merged, { source: "otodom", title: "A", plotM2: 500, rooms: 4 });
});

test("ta sama cena i działka pozwalają na inaczej liczony metraż", () => {
  const house = { price: 725_000, areaM2: 91, plotM2: 800, rooms: 5 };
  assert.notEqual(similarity(house, { ...house, areaM2: 104, rooms: null }), null);
  assert.equal(similarity(house, { ...house, areaM2: 104, price: 740_000 }), null, "inna cena");
  assert.equal(similarity(house, { ...house, areaM2: 104, plotM2: null, rooms: null }), null, "nic nie potwierdza");
  assert.equal(similarity(house, { ...house, price: 900_000 }), null);
  assert.ok(similarity(house, house)! < similarity(house, { ...house, areaM2: 93 })!);
});
