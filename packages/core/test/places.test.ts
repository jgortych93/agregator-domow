import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePlaceQuery, slugify, suggestPlaces } from "../src/index.ts";
import type { PlaceEntry } from "../src/index.ts";

const e = (source: string, ref: string, extra: Partial<PlaceEntry> = {}) => ({
  source, ref, name: "zielonki", level: "locality" as const, voivodeship: "malopolskie",
  county: null, commune: null, ...extra,
});

test("slugify i rodzaj jednostki w zapytaniu", () => {
  assert.equal(slugify("Łódź, Nowy Sącz!"), "lodz-nowy-sacz");
  assert.deepEqual(parsePlaceQuery(" powiat Wielicki "), { text: "Wielicki", key: "wielicki", level: "county" });
});

test("jednoznaczne wpisy łączą się w jedną podpowiedź", () => {
  const found = suggestPlaces("zielonki", [
    e("otodom", "o-gmina", { level: "commune", county: "krakowski" }),
    e("otodom", "o-wies", { county: "krakowski" }),
    e("olx", "x-mal"),
    e("olx", "x-sw", { voivodeship: "swietokrzyskie", name: "Zielonki" }),
    e("adresowo", "a-mal", { county: "krakowski" }),
  ]);
  assert.deepEqual(found.map((s) => [s.level, s.voivodeship, s.refs]), [
    ["locality", "malopolskie", { otodom: "o-wies", adresowo: "a-mal", olx: "x-mal" }],
    ["locality", "swietokrzyskie", { olx: "x-sw" }],
    ["commune", "malopolskie", { otodom: "o-gmina", adresowo: "a-mal", olx: "x-mal" }],
  ]);
});

test("przy wątpliwości portale zostają osobno", () => {
  const twoCounties = suggestPlaces("zielonki", [
    e("otodom", "a", { county: "krakowski" }), e("otodom", "b", { county: "tarnowski" }), e("olx", "x"),
  ]);
  assert.equal(twoCounties.filter((s) => "olx" in s.refs && "otodom" in s.refs).length, 0);
  assert.equal(twoCounties.length, 3);

  const twins = suggestPlaces("zielonki", [e("otodom", "a"), e("olx", "x1"), e("olx", "x2")]);
  assert.deepEqual(twins.map((s) => Object.keys(s.refs)), [["otodom"], ["olx"], ["olx"]]);
});

test("nazwa dostaje polskie znaki i można zawęzić do powiatu", () => {
  const found = suggestPlaces("powiat niepołomicki", [
    e("otodom", "a", { name: "niepolomicki", level: "county" }),
    e("otodom", "b", { name: "niepolomicki" }),
  ]);
  assert.deepEqual(found.map((s) => [s.level, s.name]), [["county", "Niepołomicki"]]);
});

test("miasto wygrywa z gminą wiejską o tej samej nazwie", () => {
  const found = suggestPlaces("tarnów", [
    e("otodom", "miasto", { name: "tarnow", county: "tarnow" }),
    e("otodom", "gmina", { name: "tarnow", level: "commune", county: "tarnowski" }),
    e("adresowo", "a", { name: "Tarnów" }),
    e("olx", "x", { name: "Tarnów" }),
  ]);
  assert.deepEqual(found.map((s) => [s.level, s.refs]), [
    ["locality", { otodom: "miasto", adresowo: "a", olx: "x" }],
    ["commune", { otodom: "gmina" }],
  ]);
});
