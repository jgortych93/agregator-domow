import { useState } from "react";
import { api, useLoad, zl } from "./api.ts";
import type { Group, GroupItem, SourceInfo } from "./api.ts";
import { StatusPicker } from "./Status.tsx";
import { ConfirmButton, ErrorBox, Photo } from "./ui.tsx";

export function GroupList() {
  const { data, error, reload } = useLoad<Group[]>("/api/groups");
  const [name, setName] = useState("");
  return (
    <>
      <h1>Grupy</h1>
      <form className="row" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        await api("POST", "/api/groups", { name: name.trim() });
        setName("");
        await reload();
      }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nazwa nowej grupy" aria-label="Nazwa nowej grupy" maxLength={100} />
        <button disabled={!name.trim()}>Utwórz grupę</button>
      </form>
      <ErrorBox error={error} />
      {data?.length === 0 && <p>Nie ma jeszcze grup.</p>}
      <div className="grid">
        {data?.map((g) => (
          <a key={g.id} className="card" href={`#/grupy/${g.id}`}>
            <Photo src={g.cover} alt="" />
            <div className="body"><h3>{g.name}</h3><p className="hint">ofert: {g.count}</p></div>
          </a>
        ))}
      </div>
    </>
  );
}

export function GroupPage({ id }: { id: number }) {
  const group = useLoad<{ id: number; name: string; items: GroupItem[] }>(`/api/groups/${id}/items`);
  const groups = useLoad<Group[]>("/api/groups");
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const [renaming, setRenaming] = useState<string>();
  const g = group.data;
  if (!g) return <ErrorBox error={group.error} />;
  const others = groups.data?.filter((x) => x.id !== id) ?? [];
  const label = (sid: string) => sources.data?.find((x) => x.id === sid)?.label ?? sid;

  return (
    <>
      <p><a href="#/grupy">← Grupy</a></p>
      <div className="title">
        {renaming === undefined ? (
          <>
            <h1>{g.name}</h1>
            <button className="quiet" onClick={() => setRenaming(g.name)}>Zmień nazwę</button>
          </>
        ) : (
          <form className="row" onSubmit={async (e) => {
            e.preventDefault();
            if (renaming.trim()) await api("PATCH", `/api/groups/${id}`, { name: renaming.trim() });
            setRenaming(undefined);
            await Promise.all([group.reload(), groups.reload()]);
          }}>
            <input value={renaming} onChange={(e) => setRenaming(e.target.value)} aria-label="Nazwa grupy" maxLength={100} autoFocus />
            <button>Zapisz</button>
          </form>
        )}
        <ConfirmButton onConfirm={async () => { await api("DELETE", `/api/groups/${id}`); location.hash = "#/grupy"; }}>Usuń grupę</ConfirmButton>
      </div>
      {!g.items.length && <p>Grupa jest pusta. Oferty dodasz z wyników wyszukiwania.</p>}
      <div className="grid">
        {g.items.map((item) => (
          <article className="card" key={item.offerId} data-status={item.status ?? undefined}>
            <a href={item.links.find((l) => l.source === "otodom")?.url ?? item.links[0]?.url} target="_blank" rel="noreferrer">
              <Photo src={item.image} alt={item.title} />
            </a>
            <div className="body">
              <h3>{item.title}</h3>
              <p className="hint">{zl(item.price)} <small>(przy dodaniu)</small></p>
              <p className="links">{item.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{label(l.source)} ↗</a>)}</p>
              <StatusPicker offerId={item.offerId} status={item.status} onChange={group.reload} />
              <div className="row">
                {others.length > 0 && (
                  <select value="" aria-label="Przenieś do grupy" onChange={async (e) => {
                    await api("POST", `/api/groups/${id}/items/${item.offerId}/move`, { toGroupId: Number(e.target.value) });
                    await group.reload();
                  }}>
                    <option value="" disabled>Przenieś do…</option>
                    {others.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                  </select>
                )}
                <ConfirmButton onConfirm={async () => { await api("DELETE", `/api/groups/${id}/items/${item.offerId}`); await group.reload(); }}>Usuń</ConfirmButton>
              </div>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
