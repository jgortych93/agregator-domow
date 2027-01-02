import { useState } from "react";
import { api, m2, zl } from "./api.ts";
import type { Group, Offer, SourceInfo } from "./api.ts";
import { MergeButton } from "./merge.tsx";
import { Note } from "./Note.tsx";
import { StatusPicker } from "./Status.tsx";
import { ErrorBox, Photo } from "./ui.tsx";

export function OfferCard({ offer, groups, sources, onChange }: {
  offer: Offer; groups: Group[]; sources: SourceInfo[]; onChange: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [newGroup, setNewGroup] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const label = (id: string) => sources.find((s) => s.id === id)?.label ?? id;

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try { await fn(); await onChange(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const toggle = (groupId: number, checked: boolean) =>
    act(() => checked
      ? api("POST", `/api/groups/${groupId}/items`, { offerId: offer.id })
      : api("DELETE", `/api/groups/${groupId}/items/${offer.id}`));

  return (
    <article className="card" data-status={offer.status ?? undefined}>
      <a href={`#/oferty/${offer.id}`} className="cover">
        <Photo src={offer.imageUrl} alt={offer.title} />
        {offer.isNew && <span className="badge">Nowa</span>}
      </a>
      <div className="body">
        <h3><a href={`#/oferty/${offer.id}`}>{offer.title}</a></h3>
        <p className="price">{zl(offer.price)}</p>
        <p>
          {[offer.areaM2 != null && `dom ${m2(offer.areaM2)}`, offer.plotM2 != null && `działka ${m2(offer.plotM2)}`,
            offer.rooms != null && `pokoje: ${offer.rooms}`].filter(Boolean).join(" · ")}
        </p>
        {offer.location && <p className="hint">{offer.location}</p>}
        {offer.missing.length > 0 && <p className="missing">brak danych: {offer.missing.join(", ")}</p>}
        <p className="links">
          {offer.listings.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{label(l.source)} ↗</a>)}
        </p>
        <Note offerId={offer.id} note={offer.note} onChange={onChange} />
        <StatusPicker offerId={offer.id} status={offer.status} onChange={onChange} />
        <div className="row">
          <button type="button" className={offer.groupIds.length ? "" : "quiet"} aria-expanded={open} onClick={() => setOpen(!open)}>
            {offer.groupIds.length ? `W grupach: ${offer.groupIds.length}` : "Dodaj do grupy"}
          </button>
          <MergeButton offer={{
            offerId: offer.id, title: offer.title, image: offer.imageUrl, price: offer.price, location: offer.location, links: offer.listings,
          }} />
        </div>
        {open && (
          <div className="picker">
            {groups.map((g) => (
              <label key={g.id} className="chip">
                <input type="checkbox" disabled={busy} checked={offer.groupIds.includes(g.id)} onChange={(e) => void toggle(g.id, e.target.checked)} />
                {g.path}
              </label>
            ))}
            <form className="row" onSubmit={(e) => {
              e.preventDefault();
              if (!newGroup.trim()) return;
              void act(async () => {
                const { id } = await api<{ id: number }>("POST", "/api/groups", { name: newGroup.trim() });
                await api("POST", `/api/groups/${id}/items`, { offerId: offer.id });
                setNewGroup("");
              });
            }}>
              <input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} placeholder="Nowa grupa" aria-label="Nazwa nowej grupy" maxLength={100} />
              <button disabled={busy || !newGroup.trim()}>Utwórz</button>
            </form>
            <ErrorBox error={error} />
          </div>
        )}
      </div>
    </article>
  );
}
