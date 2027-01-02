import { createReadStream, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { PRIORITY, RADII, STATUSES, UnknownPlaceError } from "@agg/core";
import type { Criteria, Http, Source } from "@agg/core";
import { createHttp } from "@agg/sources";
import type { Fetch } from "@agg/sources";
import type { Db } from "./db.ts";
import { createDirectory } from "./directory.ts";
import { createElsewhere } from "./elsewhere.ts";
import { saveImage } from "./images.ts";
import { createRunner } from "./runner.ts";
import { createStore } from "./store.ts";
import { createUpdates } from "./updates.ts";

export interface AppOptions {
  db: Db;
  sources: Source[];
  dataDir: string;
  webDir?: string;
  fetchFn?: Fetch;
  delayMs?: number;
  /** Jak świeże sprawdzenie ogłoszenia wystarcza przy kolejnym otwarciu. */
  checkAgeMs?: number;
}

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

const id = { type: "integer" } as const;
const name = { type: "string", minLength: 1, maxLength: 100 } as const;
const amount = { type: ["number", "null"], minimum: 0 } as const;
const body = (properties: object, required: string[]) => ({
  schema: { body: { type: "object", properties, required, additionalProperties: false } },
});
const searchBody = body(
  {
    name,
    refreshHours: { type: "integer", minimum: 0, maximum: 168 },
    criteria: {
      type: "object",
      additionalProperties: false,
      required: ["placeIds"],
      properties: {
        placeIds: { type: "array", items: id, minItems: 1, maxItems: 20 },
        priceMin: amount, priceMax: amount, areaMin: amount, areaMax: amount,
        plotMin: amount, plotMax: amount, roomsMin: amount,
        market: { enum: ["primary", "secondary", null] },
        privateOnly: { type: "boolean" },
        sources: { type: "array", items: { type: "string", maxLength: 30 }, minItems: 1, maxItems: 20 },
        radiusKm: { enum: [...RADII, null] },
      },
    },
  },
  ["name", "refreshHours", "criteria"],
);
const urlsSchema = { type: "array", items: { type: "string", maxLength: 2000 }, minItems: 1, maxItems: 10 };

class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export function createApp(options: AppOptions) {
  const { db, sources, dataDir, webDir, fetchFn = fetch, delayMs, checkAgeMs } = options;
  const imageDir = join(dataDir, "images");
  mkdirSync(imageDir, { recursive: true });

  const store = createStore(db);
  const https = new Map<string, Http>(sources.map((s) => [s.id, createHttp(s, fetchFn, delayMs)]));
  const directory = createDirectory(store, sources, https);
  const runner = createRunner(store, sources, https, directory);
  const elsewhere = createElsewhere(store, sources, https, directory);
  const updates = createUpdates(store, sources, https, elsewhere, imageDir, fetchFn, checkAgeMs);
  // removeAdditional: false, żeby literówka w polu dawała błąd zamiast znikać po cichu
  const app = Fastify({ ajv: { customOptions: { removeAdditional: false, coerceTypes: false } } });

  // Serwer jest tylko lokalny: odrzucamy obce nagłówki Host i żądania z innych stron.
  app.addHook("onRequest", async (req) => {
    const origin = req.headers.origin;
    if (!LOCAL.test(req.headers.host ?? "") || (origin && !LOCAL.test(origin.replace(/^https?:\/\//, "")))) {
      throw new HttpError(403, "Dostęp tylko lokalny.");
    }
  });

  const must = <T>(value: T | null | undefined, what: string): T => {
    if (value == null) throw new HttpError(404, `Nie ma takiego zasobu: ${what}.`);
    return value;
  };
  const num = (req: any, key: string) => Number(req.params[key]);

  /** Rozpoznaje wklejone linki; każdy musi pasować do jednego portalu. */
  function parsePlace(urls: string[]) {
    const refs: Record<string, string> = {};
    for (const url of urls.map((u) => u.trim()).filter(Boolean)) {
      const hit = sources.map((s) => ({ s, ref: s.parsePlaceUrl(url) })).find((x) => x.ref != null);
      if (!hit) throw new HttpError(400, `Nie rozpoznano linku do wyników domów na sprzedaż: ${url}`);
      if (refs[hit.s.id] != null) throw new HttpError(400, `Dwa linki do portalu ${hit.s.label}. Dodaj je jako osobne miejsca.`);
      refs[hit.s.id] = hit.ref!;
    }
    if (!Object.keys(refs).length) throw new HttpError(400, "Wklej przynajmniej jeden link.");
    return refs;
  }

  // --- portale i miejsca ---
  app.get("/api/sources", async () =>
    sources.map((s) => ({ id: s.id, label: s.label, radius: !!s.supportsRadius, ...store.sourceSetting(s.id) })),
  );
  app.patch("/api/sources/:id", body({ enabled: { type: "boolean" } }, ["enabled"]), async (req: any) => {
    must(sources.find((s) => s.id === req.params.id), "portal");
    store.setSourceEnabled(req.params.id, req.body.enabled);
    return {};
  });

  app.get("/api/places", async () => store.places());
  app.post("/api/places/preview", body({ urls: urlsSchema }, ["urls"]), async (req: any) => {
    const refs = parsePlace(req.body.urls);
    return Promise.all(
      Object.entries(refs).map(async ([sourceId, ref]) => {
        const source = sources.find((s) => s.id === sourceId)!;
        try {
          const page = await source.search({ placeIds: [] }, ref, null, https.get(sourceId)!);
          return { source: sourceId, ref, areaLabel: page.areaLabel, total: page.total, error: null };
        } catch (e) {
          return { source: sourceId, ref, areaLabel: null, total: null, error: (e as Error).message };
        }
      }),
    );
  });
  app.post("/api/places", body({ name, urls: urlsSchema }, ["name", "urls"]), async (req: any) => {
    const refs = parsePlace(req.body.urls);
    for (const source of sources) {
      const ref = refs[source.id];
      if (ref == null || !source.verifyPlace) continue;
      try {
        await source.verifyPlace(ref, https.get(source.id)!);
      } catch (e) {
        if (e instanceof UnknownPlaceError) throw new HttpError(400, e.message);
        // Brak sieci lub blokada nie mówią nic o adresie, więc miejsce można dodać.
      }
    }
    return { id: store.addPlace(req.body.name, refs) };
  });
  // POST, bo pierwsze wyszukanie pobiera listy z portali
  app.post("/api/places/search", body({ q: { type: "string", minLength: 2, maxLength: 100 } }, ["q"]), async (req: any) =>
    directory.search(req.body.q),
  );
  const refsSchema = { type: "object", minProperties: 1, additionalProperties: { type: "string", maxLength: 300 } };
  app.post("/api/places/from-suggestion", body({ name, refs: refsSchema }, ["name", "refs"]), async (req: any) => {
    const refs = req.body.refs as Record<string, string>;
    // Przyjmujemy tylko adresy z pobranych list, nigdy dowolne ścieżki.
    for (const [source, ref] of Object.entries(refs)) {
      if (!store.hasPlaceRef(source, ref)) throw new HttpError(400, "Nie ma takiego miejsca na liście. Wyszukaj je jeszcze raz.");
    }
    return { id: store.addPlace(req.body.name, refs) };
  });
  app.delete("/api/places/:id", async (req) => {
    const placeId = num(req, "id");
    const used = store.searches().filter((s) => s.criteria.placeIds.includes(placeId));
    if (used.length) throw new HttpError(409, `Miejsce jest używane w: ${used.map((s) => s.name).join(", ")}.`);
    store.deletePlace(placeId);
    return {};
  });

  // --- wyszukiwania ---
  const describe = (s: NonNullable<ReturnType<typeof store.search>>) => {
    const offers = store.searchOffers(s.id);
    return { ...s, running: runner.isRunning(s.id), total: offers.length, fresh: offers.filter((o) => o.isNew).length };
  };
  app.get("/api/searches", async () => store.searches().map(describe));
  app.get("/api/searches/:id", async (req) => describe(must(store.search(num(req, "id")), "wyszukiwanie")));
  app.get("/api/searches/:id/offers", async (req) => store.searchOffers(num(req, "id")));
  app.post("/api/searches", searchBody, async (req: any) => {
    const searchId = store.addSearch(req.body.name, req.body.criteria as Criteria, req.body.refreshHours);
    void runner.run(searchId);
    return { id: searchId };
  });
  app.put("/api/searches/:id", searchBody, async (req: any) => {
    const searchId = must(store.search(num(req, "id")), "wyszukiwanie").id;
    if (runner.isRunning(searchId)) throw new HttpError(409, "Poczekaj na koniec pobierania.");
    store.updateSearch(searchId, req.body.name, req.body.criteria, req.body.refreshHours);
    if (store.search(searchId)!.lastRunAt == null) void runner.run(searchId);
    return { id: searchId };
  });
  app.delete("/api/searches/:id", async (req) => {
    store.deleteSearch(num(req, "id"));
    return {};
  });
  app.post("/api/searches/:id/run", async (req, reply) => {
    const searchId = must(store.search(num(req, "id")), "wyszukiwanie").id;
    void runner.run(searchId);
    return reply.code(202).send({});
  });
  app.post("/api/searches/:id/seen", async (req) => {
    store.markSeen(num(req, "id"));
    return {};
  });

  app.get("/api/offers/:id", async (req) => must(store.offer(num(req, "id")), "oferta"));
  // POST, bo brakujące położenie pobieramy z portalu
  app.post("/api/offers/:id/location", async (req) => must(await elsewhere.locate(num(req, "id")), "oferta"));

  // --- statusy i notatki ofert ---
  const statusSchema = { enum: [...STATUSES.map((s) => s.id), null] };
  app.put("/api/offers/:id/status", body({ status: statusSchema }, ["status"]), async (req: any) => {
    const offerId = num(req, "id");
    must(store.offer(offerId), "oferta");
    store.setStatus(offerId, req.body.status);
    return {};
  });

  // pusta notatka ją usuwa
  app.put("/api/offers/:id/note", body({ note: { type: "string", maxLength: 200 } }, ["note"]), async (req: any) => {
    const offerId = num(req, "id");
    must(store.offer(offerId), "oferta");
    store.setNote(offerId, req.body.note.trim());
    return {};
  });

  // --- grupy ---
  app.get("/api/groups", async () => store.groups());
  const parentId = { type: ["integer", "null"], minimum: 1 } as const;
  const parent = (value: number | null) => (value === null ? null : must(store.group(value), "grupa nadrzędna").id);
  app.post("/api/groups", body({ name, parentId }, ["name"]), async (req: any) => ({
    id: store.addGroup(req.body.name, parent(req.body.parentId ?? null)),
  }));
  // zmiana nazwy, przeniesienie do innej grupy albo jedno i drugie
  app.patch("/api/groups/:id", body({ name, parentId }, []), async (req: any) => {
    const group = must(store.group(num(req, "id")), "grupa");
    if (req.body.parentId !== undefined && !store.moveGroup(group.id, parent(req.body.parentId))) {
      throw new HttpError(400, "Grupy nie można przenieść do niej samej ani do jej podgrupy.");
    }
    if (req.body.name !== undefined) store.renameGroup(group.id, req.body.name);
    return {};
  });
  app.delete("/api/groups/:id", async (req) => {
    store.deleteGroup(num(req, "id"));
    return {};
  });
  app.get("/api/groups/items", async () => store.groupedOffers());
  app.get("/api/groups/:id/items", async (req) => {
    const group = must(store.group(num(req, "id")), "grupa");
    return { ...group, items: store.groupItems(group.id) };
  });
  app.post("/api/groups/:id/items/from-link", body({ url: { type: "string", maxLength: 2000 } }, ["url"]), async (req: any) => {
    const group = must(store.group(num(req, "id")), "grupa");
    const offer = must(store.offer(await elsewhere.fromLink(req.body.url)), "oferta");
    const alreadyThere = store.isInGroup(group.id, offer.id);
    if (!alreadyThere) store.addToGroup(group.id, offer, await saveImage(sources, imageDir, offer.id, offer.imageUrl, fetchFn));
    return { offerId: offer.id, title: offer.title, alreadyThere };
  });
  // POST, bo brakujący opis pobieramy z portalu
  app.post("/api/offers/:id/details", async (req) => must(await elsewhere.details(num(req, "id")), "oferta"));
  app.post("/api/offers/:id/elsewhere", async (req) => must(await elsewhere.search(num(req, "id")), "oferta"));
  app.post("/api/offers/:id/merge", body({ otherId: id }, ["otherId"]), async (req: any) => {
    const first = must(store.offer(num(req, "id")), "oferta");
    const second = must(store.offer(req.body.otherId), "oferta");
    const gone = (offer: typeof first) => offer.listings.every((l) => store.check(l.url)?.gone);
    const replaced = gone(first) && !gone(second);
    const merged = store.mergeOffers(first.id, second.id);
    // karta pierwszej zostaje, ale z tego, co jeszcze działa, i ze zdjęciem, jeśli któraś je ma
    if (replaced || (second.imageUrl && store.cardLacksImage(merged))) {
      const imageFile = await saveImage(sources, imageDir, merged, second.imageUrl, fetchFn);
      store.updateCards(merged, {
        ...(replaced ? { price: second.price, title: second.title } : {}),
        ...(imageFile ? { imageUrl: second.imageUrl!, imageFile } : {}),
      });
    }
    return { offerId: merged };
  });
  app.post("/api/groups/:id/items", body({ offerId: id }, ["offerId"]), async (req: any) => {
    const group = must(store.group(num(req, "id")), "grupa");
    const offer = must(store.offer(req.body.offerId), "oferta");
    const file = await saveImage(sources, imageDir, offer.id, offer.imageUrl, fetchFn);
    store.addToGroup(group.id, offer, file);
    return { imageSaved: file != null };
  });
  app.put("/api/groups/:id/order", body({ offerIds: { type: "array", items: id, maxItems: 5000 } }, ["offerIds"]), async (req: any) => {
    const group = must(store.group(num(req, "id")), "grupa");
    if (!store.reorderGroup(group.id, req.body.offerIds)) throw new HttpError(409, "Zawartość grupy się zmieniła. Odśwież stronę.");
    return {};
  });
  app.delete("/api/groups/:id/items/:offerId", async (req) => {
    store.removeFromGroup(num(req, "id"), num(req, "offerId"));
    return {};
  });
  app.post("/api/groups/:id/items/:offerId/move", body({ toGroupId: id }, ["toGroupId"]), async (req: any) => {
    const to = must(store.group(req.body.toGroupId), "grupa");
    store.moveItem(num(req, "id"), to.id, num(req, "offerId"));
    return {};
  });

  // --- usunięte oferty ---
  app.post("/api/offers/:id/watch", async (req) => {
    const offerId = must(store.offer(num(req, "id")), "oferta").id;
    store.restartWatch(offerId);
    void updates.start();
    return {};
  });
  // „to ten dom” dołącza nowe ogłoszenie do oferty, „to nie to” chowa propozycję na stałe
  app.post(
    "/api/offers/:id/relisted", body({ url: { type: "string", maxLength: 2000 }, accept: { type: "boolean" } }, ["url", "accept"]),
    async (req: any) => {
      const offerId = must(store.offer(num(req, "id")), "oferta").id;
      const found = must(store.relisted(offerId).find((r) => r.url === req.body.url), "propozycja");
      if (!req.body.accept) {
        store.rejectRelisted(offerId, found.url);
        return { offerId };
      }
      store.clearRelisted(offerId, found.source);
      const merged = store.mergeOffers(offerId, must(store.offerIdByUrl(found.source, found.url), "ogłoszenie"));
      // karta pokazuje od razu nowe ogłoszenie, chyba że działa jeszcze ważniejsze
      const rank = (source: string) => PRIORITY.indexOf(source) >>> 0;
      const better = store.offer(merged)!.listings
        .some((l) => !store.check(l.url)?.gone && rank(l.source) < rank(found.source));
      if (!better) {
        const imageFile = await saveImage(sources, imageDir, merged, found.imageUrl, fetchFn);
        store.updateCards(merged, {
          price: found.price, title: found.title, ...(imageFile ? { imageUrl: found.imageUrl!, imageFile } : {}),
        });
      }
      return { offerId: merged };
    },
  );

  // --- zmiany w zapisanych ofertach ---
  app.post("/api/refresh", async (_req, reply) => {
    void updates.start();
    return reply.code(202).send({});
  });
  app.get("/api/updates", async () => updates.state());
  app.post("/api/updates/seen", body({ upTo: id }, ["upTo"]), async (req: any) => {
    store.markChangesSeen(req.body.upTo);
    return {};
  });

  app.get("/api/images/:file", async (req: any, reply) => {
    const file: string = req.params.file;
    const path = join(imageDir, file);
    if (!/^\d+\.(jpg|png|webp|avif)$/.test(file) || !existsSync(path)) throw new HttpError(404, "Nie ma takiego zdjęcia.");
    const type = file.endsWith("jpg") ? "image/jpeg" : `image/${file.split(".")[1]}`;
    return reply.type(type).header("X-Content-Type-Options", "nosniff").header("Cache-Control", "no-cache").send(createReadStream(path));
  });

  if (webDir && existsSync(webDir)) app.register(fastifyStatic, { root: webDir });

  return { app, store, runner, updates };
}
