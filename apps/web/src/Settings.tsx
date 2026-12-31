import { useState } from "react";
import { api, useLoad } from "./api.ts";
import type { Place, SourceInfo } from "./api.ts";
import { AddPlace } from "./AddPlace.tsx";
import { chooseTheme, savedTheme, THEMES } from "./theme.ts";
import type { Theme } from "./theme.ts";
import { ConfirmButton, ErrorBox } from "./ui.tsx";

export function Settings() {
  const places = useLoad<Place[]>("/api/places");
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const [error, setError] = useState<string>();
  const [theme, setTheme] = useState(savedTheme);
  const pick = (next: Theme) => {
    chooseTheme(next);
    setTheme(next);
  };
  return (
    <>
      <h1>Ustawienia</h1>
      <section className="panel">
        <h2>Wygląd</h2>
        <div className="switch" role="group" aria-label="Motyw">
          {THEMES.map(([id, label]) => (
            <button key={id} type="button" className="quiet" aria-pressed={theme === id} onClick={() => pick(id)}>{label}</button>
          ))}
        </div>
      </section>
      <section className="panel">
        <h2>Portale</h2>
        {sources.data?.map((s) => (
          <label key={s.id} className="chip">
            <input type="checkbox" checked={s.enabled} onChange={async (e) => {
              await api("PATCH", `/api/sources/${s.id}`, { enabled: e.target.checked });
              await sources.reload();
            }} />
            {s.label}
          </label>
        ))}
        <p className="hint">Adresowo zakazuje w regulaminie automatycznego pobierania i może zablokować Twój adres IP. Możesz je tu wyłączyć.</p>
      </section>
      <section className="panel">
        <h2>Miejsca</h2>
        <ErrorBox error={error ?? places.error} />
        {places.data?.length === 0 && <p>Brak miejsc.</p>}
        <ul className="list">
          {places.data?.map((p) => (
            <li key={p.id} className="row">
              <b>{p.name}</b>
              <span className="hint">{Object.keys(p.refs).map((id) => sources.data?.find((s) => s.id === id)?.label ?? id).join(", ")}</span>
              <ConfirmButton onConfirm={async () => {
                setError(undefined);
                try { await api("DELETE", `/api/places/${p.id}`); await places.reload(); } catch (e) { setError((e as Error).message); }
              }}>Usuń</ConfirmButton>
            </li>
          ))}
        </ul>
      </section>
      <AddPlace onAdded={places.reload} />
    </>
  );
}
