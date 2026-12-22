import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Source } from "@agg/core";
import { USER_AGENT } from "@agg/sources";
import type { Fetch } from "@agg/sources";

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
const MAX_BYTES = 10 * 1024 * 1024;

/** Kopiuje główne zdjęcie na dysk. Zwraca nazwę pliku albo null, gdy się nie da. */
export async function saveImage(
  sources: Source[], dir: string, offerId: number, url: string | null, fetchFn: Fetch = fetch,
): Promise<string | null> {
  if (!url) return null;
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || !sources.some((s) => s.imageHosts.test(u.hostname))) return null;
    const res = await fetchFn(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(15_000) });
    const ext = TYPES[res.headers.get("content-type")?.split(";")[0] ?? ""];
    if (!res.ok || !ext) return null;
    const body = Buffer.from(await res.arrayBuffer());
    if (body.length > MAX_BYTES) return null;
    const file = `${offerId}.${ext}`;
    await writeFile(join(dir, file), body);
    return file;
  } catch {
    return null;
  }
}
