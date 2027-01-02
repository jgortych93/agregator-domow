import { STATUSES } from "@agg/core";
import { useEffect, useState } from "react";
import { Alerts, when } from "./Alerts.tsx";
import { api, useLoad } from "./api.ts";
import type { Group, GroupItem, SourceInfo } from "./api.ts";
import { OfferPage } from "./OfferPage.tsx";
import { ConfirmButton, ErrorBox } from "./ui.tsx";

/** Oferty grupy jedna po drugiej, w kolejności z grupy. */
export function Review({ id }: { id: number }) {
  const group = useLoad<{ name: string; items: GroupItem[] }>(`/api/groups/${id}/items`);
  const groups = useLoad<Group[]>("/api/groups");
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const [at, setAt] = useState(0);
  const [removed, setRemoved] = useState(0);
  const [moved, setMoved] = useState(0);
  // z niezapisaną notatką nie przechodzimy dalej, żeby nie przepadła
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();

  const items = group.data?.items ?? [];
  const item = items[at];
  const go = (next: number) => {
    if (editing || next < 0 || next > items.length) return;
    setError(undefined);
    setAt(next);
    window.scrollTo(0, 0);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // strzałki w polu tekstowym, liście i mapie mają własne znaczenie
      if ((e.target as Element).closest?.("input, textarea, select, .leaflet-container")) return;
      if (e.key === "ArrowLeft") go(at - 1);
      if (e.key === "ArrowRight") go(at + 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!group.data) return <ErrorBox error={group.error} />;
  const name = group.data.name;
  const back = <p className="crumbs"><a href={`#/grupy/${id}`}>← {name}</a></p>;
  const label = (sid: string) => sources.data?.find((s) => s.id === sid)?.label ?? sid;

  async function act(fn: () => Promise<unknown>) {
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    await group.reload();
  }

  if (!item) {
    const count = (status: string | null) => items.filter((i) => i.status === status).length;
    return (
      <>
        {back}
        <h1>{items.length || removed || moved ? "To wszystkie oferty" : "Grupa jest pusta"}</h1>
        <div className="panel">
          <p>W grupie: {items.length}{STATUSES.map((s) => ` · ${s.label}: ${count(s.id)}`).join("")} · bez statusu: {count(null)}</p>
          {removed > 0 && <p>Usunięte z grupy: {removed}</p>}
          {moved > 0 && <p>Przeniesione do innych grup: {moved}</p>}
          <div className="row">
            {items.length > 0 && <button type="button" className="quiet" onClick={() => { setRemoved(0); setMoved(0); go(0); }}>Od początku</button>}
            <a className="button" href={`#/grupy/${id}`}>Wróć do grupy</a>
          </div>
        </div>
      </>
    );
  }

  const others = (groups.data ?? []).filter((g) => g.id !== id);
  return (
    <>
      <OfferPage key={item.offerId} id={item.offerId} top={back} onChange={group.reload} onEditing={setEditing}>
        <p className="hint">{item.checkedAt ? `sprawdzono ${when(item.checkedAt)}` : "jeszcze nie sprawdzono"}</p>
        <Alerts item={item} label={label} act={act} />
        <div className="row">
          {others.length > 0 && (
            <select value="" aria-label="Przenieś do grupy" onChange={(e) => {
              const toGroupId = Number(e.target.value);
              void act(async () => {
                await api("POST", `/api/groups/${id}/items/${item.offerId}/move`, { toGroupId });
                setMoved((n) => n + 1);
              });
            }}>
              <option value="" disabled>Przenieś do…</option>
              {others.map((g) => <option key={g.id} value={g.id}>{g.path}</option>)}
            </select>
          )}
          <ConfirmButton onConfirm={() => void act(async () => {
            await api("DELETE", `/api/groups/${id}/items/${item.offerId}`);
            setRemoved((n) => n + 1);
          })}>Usuń z grupy</ConfirmButton>
        </div>
        <ErrorBox error={error} />
      </OfferPage>
      <div className="review-bar">
        {editing && <p className="hint">Zapisz albo anuluj notatkę, żeby przejść dalej.</p>}
        <button type="button" className="quiet" disabled={at === 0 || editing} onClick={() => go(at - 1)}>← Poprzednia</button>
        <span>
          {at + 1} z {items.length}
          <progress value={at + 1} max={items.length} aria-hidden="true" />
        </span>
        <button type="button" disabled={editing} onClick={() => go(at + 1)}>{at === items.length - 1 ? "Zakończ" : "Następna →"}</button>
      </div>
    </>
  );
}
