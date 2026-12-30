import type { Geo } from "@agg/core";
import * as cheerio from "cheerio";
import { BlockedError } from "@agg/core";

/** "1 749 000", "12269,98" → liczba; pusty lub nieliczbowy tekst → null. */
export function num(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v !== "string") return null;
  const s = v.replace(/\s/g, "").replace(",", ".");
  const m = s.match(/^\d+(\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** Adres z wklejonego linku, tylko https/http i z podanej domeny. */
export function parseUrl(input: string, host: string): URL | null {
  try {
    const u = new URL(input.trim());
    const h = u.hostname.replace(/^www\./, "");
    return (u.protocol === "https:" || u.protocol === "http:") && h === host ? u : null;
  } catch {
    return null;
  }
}

/** Strona bez oczekiwanych danych: rozróżnia blokadę od zmiany układu portalu. */
export function unreadable(portal: string, body: string): Error {
  return /captcha|request blocked|access denied/i.test(body)
    ? new BlockedError(`${portal} blokuje automatyczne zapytania (CAPTCHA lub blokada).`)
    : new Error(`${portal}: nie rozpoznano strony wyników. Portal mógł zmienić układ.`);
}

export function setParam(u: URL, name: string, value: unknown): void {
  if (value !== null && value !== undefined && value !== "") u.searchParams.set(name, String(value));
}

/** Opis ogłoszenia z HTML na sam tekst z zachowanymi akapitami. */
export function plainText(html: unknown): string | null {
  if (typeof html !== "string") return null;
  const lines = html.replace(/<br\b[^>]*>(\r?\n)?/gi, "\n").replace(/<\/(p|li|div|h\d)>/gi, "$&\n").replace(/<li\b[^>]*>/gi, "$&• ");
  const $ = cheerio.load(lines, null, false);
  $("script, style").remove();
  const text = $.root().text().replace(/[ \t\r\u00a0]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return text || null;
}

/** Położenie z trzech pól portalu; `null`, gdy to nie jest punkt w Polsce. */
export function geoOf(lat: unknown, lon: unknown, street: unknown, radius: unknown): Geo | null {
  const [y, x, r] = [Number(lat), Number(lon), Number(radius)];
  if (!(y > 49 && y < 55 && x > 14 && x < 24.2)) return null;
  return { lat: y, lon: x, street: typeof street === "string" && street.trim() ? street.trim() : null, radius: r > 0 ? r : null };
}
