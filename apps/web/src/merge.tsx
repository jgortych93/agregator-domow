/** Ręczne łączenie dwóch ofert w jedną: wskazujesz pierwszą, potem drugą, na dowolnej stronie. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { api, MERGED, zl } from "./api.ts";
import type { Link } from "./api.ts";
import { ErrorBox, Photo } from "./ui.tsx";

export interface Side { offerId: number; title: string; image: string | null; price: number | null; location: string | null; links: Link[] }

let picked: { first: Side | null; second: Side | null } = { first: null, second: null };
const listeners = new Set<() => void>();
const pick = (first: Side | null, second: Side | null = null) => {
  picked = { first, second };
  listeners.forEach((notify) => notify());
};
const usePicked = () => useSyncExternalStore((notify) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
}, () => picked);

export function MergeButton({ offer }: { offer: Side }) {
  const { first } = usePicked();
  if (!first) return <button type="button" className="quiet" onClick={() => pick(offer)}>Połącz z inną…</button>;
  if (first.offerId === offer.offerId) return <button type="button" className="quiet" onClick={() => pick(null)}>Anuluj łączenie</button>;
  return <button type="button" onClick={() => pick(first, offer)}>To ten sam dom</button>;
}

/** Pasek pod nawigacją w trakcie łączenia i okno z potwierdzeniem. */
export function MergeBar({ label }: { label: (source: string) => string }) {
  const { first, second } = usePicked();
  if (!first) return null;
  return (
    <>
      <div className="merge-bar" role="status">
        <span>Łączysz: <b>{first.title}</b>. Przy drugiej ofercie kliknij „To ten sam dom”.</span>
        <button type="button" className="quiet" onClick={() => pick(null)}>Anuluj</button>
      </div>
      {/* poza nawigacją, żeby nie brać jej stylów */}
      {second && createPortal(<Confirm first={first} second={second} label={label} />, document.body)}
    </>
  );
}

function Confirm({ first, second, label }: { first: Side; second: Side; label: (source: string) => string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!dialog.current!.open) dialog.current!.showModal();
  }, []);

  async function merge() {
    setBusy(true);
    setError(undefined);
    try {
      const { offerId } = await api<{ offerId: number }>("POST", `/api/offers/${first.offerId}/merge`, { otherId: second.offerId });
      pick(null);
      // strona wchłoniętej oferty już nie istnieje
      const open = [first, second].find((s) => location.hash === `#/oferty/${s.offerId}`);
      if (open && open.offerId !== offerId) location.replace(`#/oferty/${offerId}`);
      else dispatchEvent(new Event(MERGED));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} className="merge" aria-label="Połączyć te oferty?" onClose={() => pick(first)}>
      <h2>Połączyć w jedną ofertę?</h2>
      <div className="sides">
        {[first, second].map((s) => (
          <div key={s.offerId}>
            <Photo src={s.image} alt={s.title} />
            <h3>{s.title}</h3>
            <p className="price">{zl(s.price)}</p>
            {s.location && <p className="hint">{s.location}</p>}
            <p className="links">{s.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{label(l.source)} ↗</a>)}</p>
          </div>
        ))}
      </div>
      <p className="hint">
        Zostaną grupy, notatki i ogłoszenia z obu. Gdy obie są w tej samej grupie, zostaje karta pierwszej, a gdy obie mają
        status, jej status. Tego nie da się cofnąć.
      </p>
      <ErrorBox error={error} />
      <div className="row">
        <button type="button" disabled={busy} onClick={() => void merge()}>{busy ? "Łączę…" : "Połącz w jedną"}</button>
        <button type="button" className="quiet" disabled={busy} onClick={() => pick(first)}>Wróć</button>
      </div>
    </dialog>
  );
}
