import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { sources } from "@agg/sources";
import { createApp } from "./app.ts";
import { openDb } from "./db.ts";

const root = resolve(import.meta.dirname, "../../..");
const dataDir = process.env.DATA_DIR ?? join(root, "data");
const port = Number(process.env.PORT ?? 8787);
mkdirSync(dataDir, { recursive: true });

const { app, runner } = createApp({
  db: openDb(join(dataDir, "agregator.db")),
  sources,
  dataDir,
  webDir: join(root, "apps/web/dist"),
});

// Tylko 127.0.0.1: przed otwarciem na sieć potrzebne jest logowanie.
await app.listen({ host: "127.0.0.1", port });
console.log(`Agregator działa: http://localhost:${port}`);

let busy = false;
setInterval(async () => {
  if (busy) return;
  busy = true;
  try {
    await runner.runDue();
  } finally {
    busy = false;
  }
}, 60_000);
