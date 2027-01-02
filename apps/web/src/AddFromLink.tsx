import { useState } from "react";
import { api, m2, zl } from "./api.ts";
import type { Elsewhere, SourceInfo } from "./api.ts";
import { ErrorBox, Photo } from "./ui.tsx";

/** Wklejony link trafia do grupy od razu; potem szukamy tego domu na pozostałych portalach. */
export function AddFromLink({ groupId, sources, onChange }: {
  groupId: number; sources: SourceInfo[]; onChange: () => Promise<void>;
}) {
  const [url, setUrl] = useState("");
  const [step, setStep] = useState<"adding" | "searching">();
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<Elsewhere>();
  const label = (id: string) => sources.find((s) => s.id === id)?.label ?? id;

  async function submit() {
    setError(undefined);
    setResult(undefined);
    setMessage(undefined);
    setStep("adding");
    try {
      const added = await api<{ offerId: number; title: string; alreadyThere: boolean }>(
        "POST", `/api/groups/${groupId}/items/from-link`, { url: url.trim() });
      setMessage(added.alreadyThere ? `Ta oferta jest już w grupie: ${added.title}` : `Dodano: ${added.title}`);
      setUrl("");
      await onChange();
      setStep("searching");
      setResult(await api<Elsewhere>("POST", `/api/offers/${added.offerId}/elsewhere`));
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
    setStep(undefined);
  }

  async function merge(otherId: number) {
    if (!result) return;
    setError(undefined);
    try {
      const { offerId } = await api<{ offerId: number }>("POST", `/api/offers/${result.offerId}/merge`, { otherId });
      const chosen = result.candidates.find((c) => c.offerId === otherId)!;
      // z jednego portalu dołączamy jedno ogłoszenie, więc pozostałe propozycje z niego znikają
      const taken = chosen.links.map((l) => l.source);
      setResult({
        ...result, offerId, merged: [...new Set([...result.merged, ...taken])],
        candidates: result.candidates.filter((c) => !c.links.some((l) => taken.includes(l.source))),
      });
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <div className="panel">
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (url.trim() && !step) void submit(); }}>
        <input className="grow" type="url" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Link do ogłoszenia"
          placeholder="Wklej link do ogłoszenia z Otodom, OLX, Gratki lub Adresowo" />
        <button disabled={!url.trim() || step !== undefined}>Dodaj z linku</button>
      </form>
      {message && <p>{message}</p>}
      {step === "adding" && <p className="hint">Pobieram ogłoszenie…</p>}
      {step === "searching" && <p className="hint">Szukam tego domu na pozostałych portalach, to może potrwać do minuty…</p>}
      <ErrorBox error={error} />
      {result && (
        <>
          {result.merged.length > 0 && <p>Połączono z ogłoszeniem w: {result.merged.map(label).join(", ")}.</p>}
          {result.notes.map((n) => <p key={n} className="hint">{n}</p>)}
          {result.candidates.length > 0 && <p><b>Czy to ten sam dom?</b> Dołącz tylko te, które na pewno nim są.</p>}
          {result.candidates.map((c) => (
            <div className="suggestion" key={c.offerId}>
              <a className="thumb-small" href={c.links[0]?.url} target="_blank" rel="noreferrer"><Photo src={c.imageUrl} alt={c.title} /></a>
              <div className="grow">
                <b><a href={c.links[0]?.url} target="_blank" rel="noreferrer">{c.title}</a></b>
                <p className="links">
                  {c.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{label(l.source)} ↗</a>)}
                </p>
                <div className="hint">
                  {[zl(c.price), c.areaM2 != null && `dom ${m2(c.areaM2)}`, c.plotM2 != null && `działka ${m2(c.plotM2)}`,
                    c.rooms != null && `pokoje: ${c.rooms}`].filter(Boolean).join(" · ")}
                </div>
              </div>
              <button type="button" onClick={() => void merge(c.offerId)}>To ten sam</button>
              <button type="button" className="quiet"
                onClick={() => setResult({ ...result, candidates: result.candidates.filter((x) => x.offerId !== c.offerId) })}>Pomiń</button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
