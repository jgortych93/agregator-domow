import { useState } from "react";
import { api, useLoad } from "./api.ts";
import type { Group, Offer, Place, Search, SourceInfo } from "./api.ts";
import { OfferCard } from "./OfferCard.tsx";
import { AddPlace } from "./AddPlace.tsx";
import { SearchForm } from "./SearchForm.tsx";
import { ConfirmButton, ErrorBox } from "./ui.tsx";

export function NewSearch() {
  const places = useLoad<Place[]>("/api/places");
  if (!places.data) return <ErrorBox error={places.error} />;
  if (!places.data.length) {
    return (
      <>
        <h1>Zacznij od miejsca</h1>
        <AddPlace onAdded={places.reload} />
      </>
    );
  }
  return (
    <>
      <h1>Szukaj domu</h1>
      <SearchForm places={places.data} submitLabel="Szukaj" onSubmit={async (input) => {
        const { id } = await api<{ id: number }>("POST", "/api/searches", input);
        location.hash = `#/wyszukiwania/${id}`;
      }} />
    </>
  );
}

const when = (t: number | null) => (t ? new Date(t).toLocaleString("pl-PL", { dateStyle: "short", timeStyle: "short" }) : "jeszcze nie");

export function SearchList() {
  const { data, error } = useLoad<Search[]>("/api/searches", 5000);
  return (
    <>
      <h1>Zapisane wyszukiwania</h1>
      <ErrorBox error={error} />
      {data?.length === 0 && <p>Nie ma jeszcze wyszukiwań. <a href="#/szukaj">Utwórz pierwsze.</a></p>}
      <ul className="list">
        {data?.map((s) => (
          <li key={s.id}>
            <a href={`#/wyszukiwania/${s.id}`}>
              <b>{s.name}</b>
              <span className="hint">ofert: {s.total} · odświeżone: {s.running ? "trwa pobieranie…" : when(s.lastRunAt)}</span>
              {s.fresh > 0 && <span className="badge inline">nowych: {s.fresh}</span>}
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}

const SORTS: Record<string, { label: string; key: (o: Offer) => number | null }> = {
  found: { label: "ostatnio znalezione", key: (o) => -o.foundAt },
  cheap: { label: "cena rosnąco", key: (o) => o.price },
  expensive: { label: "cena malejąco", key: (o) => (o.price == null ? null : -o.price) },
  area: { label: "największy dom", key: (o) => (o.areaM2 == null ? null : -o.areaM2) },
  perMeter: { label: "cena za m² rosnąco", key: (o) => (o.price == null || !o.areaM2 ? null : o.price / o.areaM2) },
};

const STATUS: Record<string, string> = {
  running: "pobieram…", ok: "gotowe", truncated: "ucięte po 10 stronach, zawęź kryteria", error: "błąd", blocked: "odmowa dostępu", skipped: "pominięty",
};

export function Results({ id }: { id: number }) {
  const [sort, setSort] = useState("found");
  const [portal, setPortal] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  const [limit, setLimit] = useState(60);
  const [editing, setEditing] = useState(false);

  const [polling, setPolling] = useState(true);
  const search = useLoad<Search>(`/api/searches/${id}`, polling ? 2000 : 0);
  const offers = useLoad<Offer[]>(`/api/searches/${id}/offers`, polling ? 3000 : 0);
  const groups = useLoad<Group[]>("/api/groups");
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const places = useLoad<Place[]>("/api/places");

  const s = search.data;
  if (s && s.running !== polling) {
    setPolling(s.running);
    void offers.reload();
  }
  if (!s) return <ErrorBox error={search.error} />;

  const label = (sid: string) => sources.data?.find((x) => x.id === sid)?.label ?? sid;
  const { key } = SORTS[sort]!;
  const shown = (offers.data ?? [])
    .filter((o) => (!portal || o.listings.some((l) => l.source === portal)) && (!onlyNew || o.isNew))
    // oferty bez wartości idą na koniec
    .sort((a, b) => (key(a) ?? Infinity) - (key(b) ?? Infinity) || a.id - b.id);
  const reloadAll = async () => { await Promise.all([search.reload(), offers.reload(), groups.reload()]); };

  return (
    <>
      <div className="title">
        <h1>{s.name}</h1>
        <button disabled={s.running} onClick={async () => { await api("POST", `/api/searches/${id}/run`); setPolling(true); await search.reload(); }}>
          {s.running ? "Pobieram…" : "Odśwież"}
        </button>
        <button className="quiet" disabled={s.running} onClick={() => setEditing(!editing)}>Zmień kryteria</button>
        <ConfirmButton onConfirm={async () => { await api("DELETE", `/api/searches/${id}`); location.hash = "#/wyszukiwania"; }}>Usuń</ConfirmButton>
      </div>

      {editing && places.data && (
        <SearchForm places={places.data} initial={s} submitLabel="Zapisz i szukaj" onSubmit={async (input) => {
          await api("PUT", `/api/searches/${id}`, input);
          setEditing(false);
          setPolling(true);
          await reloadAll();
        }} />
      )}

      <ul className="runs">
        {s.runs.map((r) => (
          <li key={r.source} className={/promie/i.test(r.error ?? "") ? `${r.status} radius` : r.status}>
            <b>{label(r.source)}</b>: {r.status === "skipped" ? "" : `${r.found} · `}{STATUS[r.status] ?? r.status}
            {r.error && <span> ({r.error})</span>}
          </li>
        ))}
      </ul>

      <div className="toolbar">
        <span>Pasujących: <b>{shown.length}</b></span>
        <label>Portal
          <select value={portal} onChange={(e) => setPortal(e.target.value)}>
            <option value="">wszystkie</option>
            {sources.data?.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select>
        </label>
        <label>Sortuj
          <select value={sort} onChange={(e) => setSort(e.target.value)}>
            {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
        </label>
        <label className="chip"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> tylko nowe</label>
        {s.fresh > 0 && (
          <button className="quiet" onClick={async () => { await api("POST", `/api/searches/${id}/seen`); await reloadAll(); }}>
            Oznacz jako obejrzane
          </button>
        )}
      </div>

      <ErrorBox error={offers.error} />
      {offers.data && !shown.length && !s.running && <p>Brak ofert dla tych kryteriów.</p>}
      <div className="grid">
        {shown.slice(0, limit).map((o) => (
          <OfferCard key={o.id} offer={o} groups={groups.data ?? []} sources={sources.data ?? []}
            onChange={async () => { await Promise.all([offers.reload(), groups.reload()]); }} />
        ))}
      </div>
      {shown.length > limit && <div className="row"><button className="quiet" onClick={() => setLimit(limit + 60)}>Pokaż więcej</button></div>}
    </>
  );
}
