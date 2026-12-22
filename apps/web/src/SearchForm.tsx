import type { Criteria } from "@agg/core";
import { useState } from "react";
import type { Place, Search } from "./api.ts";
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
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(form: FormData) {
    const num = (key: string) => {
      const raw = String(form.get(key) ?? "").replace(/\s/g, "");
      return raw === "" ? null : Number(raw);
    };
    if (!placeIds.length) return setError("Wybierz przynajmniej jedno miejsce.");
    const criteria: Criteria = {
      placeIds,
      priceMin: num("priceMin"), priceMax: num("priceMax"), areaMin: num("areaMin"), areaMax: num("areaMax"),
      plotMin: num("plotMin"), plotMax: num("plotMax"), roomsMin: num("roomsMin"),
      market: (form.get("market") || null) as Criteria["market"],
      privateOnly: form.get("privateOnly") === "on",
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
      <div className="fields">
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
