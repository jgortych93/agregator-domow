import { useState } from "react";
import { api } from "./api.ts";
import { ErrorBox } from "./ui.tsx";

const PORTALS = [
  { id: "otodom", label: "Otodom", home: "https://www.otodom.pl/", example: "https://www.otodom.pl/pl/wyniki/sprzedaz/dom/malopolskie/wielicki" },
  { id: "olx", label: "OLX", home: "https://www.olx.pl/nieruchomosci/domy/sprzedaz/", example: "https://www.olx.pl/nieruchomosci/domy/sprzedaz/wieliczka/" },
  { id: "gratka", label: "Gratka", home: "https://gratka.pl/nieruchomosci/domy", example: "https://gratka.pl/nieruchomosci/domy/stargard" },
  { id: "adresowo", label: "Adresowo", home: "https://adresowo.pl/domy/", example: "https://adresowo.pl/domy/krakow/" },
];

interface Preview { source: string; areaLabel: string | null; total: number | null; error: string | null }

export function PlaceForm({ onAdded }: { onAdded: () => void }) {
  const [name, setName] = useState("");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview[]>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const filled = Object.values(urls).map((u) => u.trim()).filter(Boolean);

  async function act(fn: () => Promise<void>) {
    setBusy(true);
    setError(undefined);
    try { await fn(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }

  return (
    <form className="panel" onSubmit={(e) => {
      e.preventDefault();
      void act(async () => {
        await api("POST", "/api/places", { name: name.trim(), urls: filled });
        setName(""); setUrls({}); setPreview(undefined);
        onAdded();
      });
    }}>
      <h2>Miejsce z linków</h2>
      <p className="hint">
        Otwórz w portalu listę domów na sprzedaż dla wybranej okolicy i wklej jej adres. Wystarczy jeden portal,
        ale tylko portale z linkiem będą przeszukiwane.
      </p>
      <label>Nazwa
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="np. Wieliczka i okolice" required maxLength={100} />
      </label>
      {PORTALS.map((p) => (
        <label key={p.id}>
          <span>{p.label} <a href={p.home} target="_blank" rel="noreferrer">otwórz portal</a></span>
          <input value={urls[p.id] ?? ""} placeholder={p.example}
            onChange={(e) => { setUrls({ ...urls, [p.id]: e.target.value }); setPreview(undefined); }} />
        </label>
      ))}
      {preview && (
        <ul className="preview">
          {preview.map((r) => (
            <li key={r.source}>
              <b>{PORTALS.find((p) => p.id === r.source)?.label}:</b>{" "}
              {r.error ? <span className="error">{r.error}</span> : <>{r.areaLabel ?? "rozpoznano"}{r.total != null && ` (${r.total} ofert)`}</>}
            </li>
          ))}
        </ul>
      )}
      <ErrorBox error={error} />
      <div className="row">
        <button type="button" className="quiet" disabled={busy || !filled.length}
          onClick={() => void act(async () => setPreview(await api<Preview[]>("POST", "/api/places/preview", { urls: filled })))}>
          Sprawdź linki
        </button>
        <button disabled={busy || !filled.length || !name.trim()}>Dodaj miejsce</button>
      </div>
    </form>
  );
}
