import { useState } from "react";
import { api, useLoad } from "./api.ts";
import type { Place, SourceInfo } from "./api.ts";
import { PlaceForm } from "./PlaceForm.tsx";
import { ConfirmButton, ErrorBox } from "./ui.tsx";

export function Settings() {
  const places = useLoad<Place[]>("/api/places");
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const [error, setError] = useState<string>();
  return (
    <>
      <h1>Ustawienia</h1>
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
      <PlaceForm onAdded={places.reload} />
    </>
  );
}
