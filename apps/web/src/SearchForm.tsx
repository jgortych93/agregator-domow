import { RADII } from "@agg/core";
import type { Criteria } from "@agg/core";
import { useState } from "react";
import { useLoad } from "./api.ts";
import type { Place, Search, SourceInfo } from "./api.ts";
import { ErrorBox } from "./ui.tsx";

export interface SearchInput { name: string; refreshHours: number; criteria: Criteria }

const RANGES = [
  { label: "Cena (zł)", min: "priceMin", max: "priceMax" },
  { label: "Metraż domu (m²)", min: "areaMin", max: "areaMax" },
  { label: "Działka (m²)", min: "plotMin", max: "plotMax" },
] as const;

export function SearchForm({ places, initial, submitLabel, onSubmit }: {
  places: Place[]; initial?: Search; submitLabel: string; onSubmit: (input: SearchInput) => Promise<void>;
}) {
  const c = initial?.criteria;
  const [placeIds, setPlaceIds] = useState<number[]>(c?.placeIds ?? (places.length === 1 ? [places[0]!.id] : []));
  // null = wszystkie portale, także te dodane później
  const [picked, setPicked] = useState<string[] | null>(c?.sources ?? null);
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const portals = sources.data ?? [];
  const isPicked = (id: string) => picked == null || picked.includes(id);
  function pick(id: string, on: boolean) {
    const next = portals.map((p) => p.id).filter((x) => (x === id ? on : isPicked(x)));
    setPicked(next.length === portals.length ? null : next);
  }
  const [radius, setRadius] = useState(String(c?.radiusKm ?? ""));
  const noRadius = portals.filter((p) => !p.radius && isPicked(p.id)).map((p) => p.label).join(", ");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(form: FormData) {
    const num = (key: string) => {
      const raw = String(form.get(key) ?? "").replace(/\s/g, "");
      return raw === "" ? null : Number(raw);
    };
    if (!placeIds.length) return setError("Wybierz przynajmniej jedno miejsce.");
    if (picked && !picked.length) return setError("Wybierz przynajmniej jeden serwis.");
    const criteria: Criteria = {
      placeIds,
      priceMin: num("priceMin"), priceMax: num("priceMax"), areaMin: num("areaMin"), areaMax: num("areaMax"),
      plotMin: num("plotMin"), plotMax: num("plotMax"), roomsMin: num("roomsMin"),
      market: (form.get("market") || null) as Criteria["market"],
      privateOnly: form.get("privateOnly") === "on",
      ...(picked ? { sources: picked } : {}),
      ...(radius ? { radiusKm: Number(radius) as Criteria["radiusKm"] } : {}),
    };
    const names = places.filter((p) => placeIds.includes(p.id)).map((p) => p.name).join(", ");
    setBusy(true);
    setError(undefined);
    try {
      await onSubmit({ name: String(form.get("name")).trim() || names.slice(0, 100), refreshHours: Number(form.get("refreshHours")), criteria });
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); void submit(new FormData(e.currentTarget)); }}>
      <fieldset>
        <legend>Miejsca</legend>
        <div className="chips">
          {places.map((p) => (
            <label key={p.id} className="chip">
              <input type="checkbox" checked={placeIds.includes(p.id)}
                onChange={(e) => setPlaceIds(e.target.checked ? [...placeIds, p.id] : placeIds.filter((x) => x !== p.id))} />
              {p.name}
            </label>
          ))}
          <a href="#/ustawienia">+ dodaj miejsce</a>
        </div>
      </fieldset>
      <fieldset>
        <legend>Serwisy</legend>
        <div className="chips">
          {portals.map((p) => (
            <label key={p.id} className="chip">
              <input type="checkbox" checked={isPicked(p.id)} onChange={(e) => pick(p.id, e.target.checked)} />
              {p.label}{!p.enabled && " (wyłączony w Ustawieniach)"}
            </label>
          ))}
        </div>
      </fieldset>
      {radius && (
        <p className="warning" role="status">
          {noRadius && <><b>Uwaga: {noRadius} nie obsługuje promienia.</b> Pokaże oferty tylko z samych wybranych miejsc,
            więc przy przeszukiwaniu zbiorczym odfiltruj go sam albo odznacz w „Serwisach”. </>}
          Promień liczy się od miejscowości; Adresowo pomija go dla powiatów i gmin.
        </p>
      )}
      <div className="fields">
        <label>Promień od miejsca
          <select value={radius} onChange={(e) => setRadius(e.target.value)}>
            <option value="">bez promienia</option>
            {RADII.map((km) => <option key={km} value={km}>+{km} km</option>)}
          </select>
        </label>
        {RANGES.map((r) => (
          <fieldset key={r.min}>
            <legend>{r.label}</legend>
            <div className="range">
              <input name={r.min} type="number" min="0" placeholder="od" aria-label={`${r.label} od`} defaultValue={c?.[r.min] ?? ""} />
              <input name={r.max} type="number" min="0" placeholder="do" aria-label={`${r.label} do`} defaultValue={c?.[r.max] ?? ""} />
            </div>
          </fieldset>
        ))}
        <label>Pokoje od
          <input name="roomsMin" type="number" min="0" defaultValue={c?.roomsMin ?? ""} />
        </label>
        <label>Rynek
          <select name="market" defaultValue={c?.market ?? ""}>
            <option value="">dowolny</option>
            <option value="primary">pierwotny</option>
            <option value="secondary">wtórny</option>
          </select>
        </label>
        <label>Odświeżaj sam
          <select name="refreshHours" defaultValue={initial?.refreshHours ?? 6}>
            <option value="0">wyłączone</option>
            <option value="3">co 3 godziny</option>
            <option value="6">co 6 godzin</option>
            <option value="12">co 12 godzin</option>
            <option value="24">raz dziennie</option>
          </select>
        </label>
        <label>Nazwa (opcjonalnie)
          <input name="name" maxLength={100} defaultValue={initial?.name ?? ""} />
        </label>
      </div>
      <label className="chip">
        <input type="checkbox" name="privateOnly" defaultChecked={c?.privateOnly} /> tylko bez pośredników
      </label>
      <ErrorBox error={error} />
      <div className="row"><button disabled={busy}>{submitLabel}</button></div>
    </form>
  );
}
