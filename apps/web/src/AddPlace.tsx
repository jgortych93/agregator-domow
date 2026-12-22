import { VOIVODESHIPS, slugify } from "@agg/core";
import type { PlaceSuggestion } from "@agg/core";
import { useState } from "react";
import { api, useLoad } from "./api.ts";
import type { SourceInfo } from "./api.ts";
import { PlaceForm } from "./PlaceForm.tsx";
import { ErrorBox } from "./ui.tsx";

interface Found {
  suggestions: PlaceSuggestion[];
  similar: string[];
  errors: { source: string; message: string }[];
}

const words = (slug: string) => slug.replace(/-/g, " ");

function describe(s: PlaceSuggestion) {
  const voivodeship = s.voivodeship ? (VOIVODESHIPS[s.voivodeship] ?? words(s.voivodeship)) : null;
  const title = {
    voivodeship: `województwo ${voivodeship}`,
    county: `powiat ${s.name.toLowerCase()}`,
    commune: `gmina ${s.name}`,
    locality: s.name,
    district: `${s.name} (dzielnica lub osiedle)`,
  }[s.level];
  const own = slugify(s.name);
  const detail = [
    s.level !== "county" && s.county && slugify(s.county) !== own && s.county !== s.commune && `pow. ${words(s.county)}`,
    (s.level === "locality" || s.level === "district") && s.commune && s.commune !== own && `gm. ${words(s.commune)}`,
    s.level !== "voivodeship" && (voivodeship ?? "województwo nieznane"),
  ].filter(Boolean).join(" · ");
  return { title, detail, name: (voivodeship && s.level !== "voivodeship" ? `${title} (${voivodeship})` : title).slice(0, 100) };
}

export function AddPlace({ onAdded }: { onAdded: () => void }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const label = (id: string) => sources.data?.find((s) => s.id === id)?.label ?? id;

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try { await fn(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const search = (q: string) => act(async () => {
    setQuery(q);
    setFound(undefined);
    setFound(await api<Found>("POST", "/api/places/search", { q }));
  });

  return (
    <>
      <section className="panel">
        <h2>Nowe miejsce</h2>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (query.trim().length > 1) void search(query.trim()); }}>
          <input className="grow" value={query} onChange={(e) => setQuery(e.target.value)} maxLength={100}
            placeholder="Miejscowość, gmina lub powiat, np. Wieliczka" aria-label="Nazwa miejsca" />
          <button disabled={busy || query.trim().length < 2}>Szukaj miejsca</button>
        </form>
        {busy && <p className="hint">Szukam… Za pierwszym razem może to potrwać około minuty, bo pobieram listy z portali.</p>}
        <ErrorBox error={error} />
        {found?.errors.map((e) => <p key={e.source} className="missing">{label(e.source)}: {e.message}</p>)}
        {found && !found.suggestions.length && (
          <p>
            Nie ma takiej nazwy na listach portali.
            {found.similar.length > 0 && " Podobne: "}
            {found.similar.map((n) => <button key={n} type="button" className="quiet" onClick={() => void search(n)}>{n}</button>)}
          </p>
        )}
        <ul className="list">
          {found?.suggestions.map((s) => {
            const d = describe(s);
            const missing = sources.data?.filter((x) => x.enabled && !(x.id in s.refs)).map((x) => x.label) ?? [];
            return (
              <li key={JSON.stringify(s.refs) + s.level} className="suggestion">
                <div>
                  <b>{d.title}</b> <span className="hint">{d.detail}</span>
                  <div className="hint">
                    Przeszuka: {Object.keys(s.refs).map(label).join(", ")}
                    {missing.length > 0 && <span className="missing"> · bez: {missing.join(", ")}</span>}
                  </div>
                  {s.level === "commune" && Object.keys(s.refs).some((id) => id !== "otodom") && (
                    <div className="missing">
                      Całą gminę obejmie tylko Otodom. {Object.keys(s.refs).filter((id) => id !== "otodom").map(label).join(" i ")}: sama
                      miejscowość {s.name}.
                    </div>
                  )}
                </div>
                <button type="button" disabled={busy} onClick={() => void act(async () => {
                  await api("POST", "/api/places/from-suggestion", { name: d.name, refs: s.refs });
                  setFound(undefined);
                  setQuery("");
                  onAdded();
                })}>Dodaj</button>
              </li>
            );
          })}
        </ul>
      </section>
      <details>
        <summary>Nie ma miejsca na liście? Wklej linki z portali</summary>
        <PlaceForm onAdded={onAdded} />
      </details>
    </>
  );
}
