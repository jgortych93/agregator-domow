import { useEffect, useState } from "react";
import type { DragEvent } from "react";
import { api, m2, useLoad, zl } from "./api.ts";
import type { Group, GroupItem, SourceInfo } from "./api.ts";
import { AddFromLink } from "./AddFromLink.tsx";
import { MapView } from "./MapView.tsx";
import { Note } from "./Note.tsx";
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

type View = "tiles" | "list";

const when = (at: number) => new Date(at).toLocaleString("pl-PL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

const daysLeft = (until: number) => {
  const days = Math.ceil((until - Date.now()) / (24 * 3600_000));
  return days === 1 ? "obserwuję jeszcze 1 dzień" : `obserwuję jeszcze ${days} dni`;
};

export function GroupPage({ id }: { id: number }) {
  const group = useLoad<{ id: number; name: string; items: GroupItem[] }>(`/api/groups/${id}/items`, 5000);
  const groups = useLoad<Group[]>("/api/groups");
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const [renaming, setRenaming] = useState<string>();
  const [view, setView] = useState<View>(() => (localStorage.getItem("groupView") === "list" ? "list" : "tiles"));
  // kolejność pokazywana od razu, zanim serwer potwierdzi zapis
  const [order, setOrder] = useState<number[]>();
  const [dragged, setDragged] = useState<number>();
  const [over, setOver] = useState<number>();
  // otwarte edytory notatek: w tym czasie kafelków nie przeciągamy
  const [editing, setEditing] = useState(0);
  const [error, setError] = useState<string>();
  // świeżo dodane oferty nie mają jeszcze punktu na mapie: serwer doczyta tylko te niesprawdzone
  const unchecked = group.data?.items.filter((i) => !i.geo && !i.checkedAt).map((i) => i.offerId).join() ?? "";
  useEffect(() => {
    if (unchecked) void api("POST", "/api/refresh").catch(() => {});
  }, [unchecked]);
  const g = group.data;
  if (!g) return <ErrorBox error={group.error} />;
  const others = groups.data?.filter((x) => x.id !== id) ?? [];
  const label = (sid: string) => sources.data?.find((x) => x.id === sid)?.label ?? sid;
  const items = order ? order.flatMap((o) => g.items.find((i) => i.offerId === o) ?? []) : g.items;
  const ids = items.map((i) => i.offerId);

  function show(next: View) {
    localStorage.setItem("groupView", next);
    setView(next);
  }

  async function place(offerId: number, index: number) {
    const next = ids.filter((o) => o !== offerId);
    next.splice(index, 0, offerId);
    if (next.join() === ids.join()) return;
    setOrder(next);
    setError(undefined);
    try {
      await api("PUT", `/api/groups/${id}/order`, { offerIds: next });
    } catch (e) {
      setError((e as Error).message);
    }
    await group.reload();
    setOrder(undefined);
  }

  const dragProps = (offerId: number) => ({
    draggable: items.length > 1 && editing === 0,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", String(offerId));
      setDragged(offerId);
    },
    onDragOver: (e: DragEvent) => {
      if (dragged === undefined) return;
      e.preventDefault();
      setOver(offerId);
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      if (dragged !== undefined) void place(dragged, ids.indexOf(offerId));
    },
    onDragEnd: () => { setDragged(undefined); setOver(undefined); },
  });

  const className = (offerId: number, extra = "") =>
    ["card", extra, dragged === offerId && "dragging", dragged !== undefined && dragged !== offerId && over === offerId && "over"]
      .filter(Boolean).join(" ");
  const page = (item: GroupItem) => `#/oferty/${item.offerId}`;
  const points = items.flatMap((i) => i.geo
    ? [{ lat: i.geo.lat, lon: i.geo.lon, status: i.status, title: i.title, text: zl(i.price), href: page(i) }]
    : []);

  async function act(fn: () => Promise<unknown>) {
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
    await group.reload();
  }
  const decide = (item: GroupItem, url: string, accept: boolean) =>
    act(() => api("POST", `/api/offers/${item.offerId}/relisted`, { url, accept }));

  const details = (item: GroupItem) => (
    <>
      <p className="price">
        {zl(item.price)}{" "}
        <small className="hint">{item.checkedAt ? `sprawdzono ${when(item.checkedAt)}` : "jeszcze nie sprawdzono"}</small>
      </p>
      {item.gone.length > 0 && (
        <p className="error">
          {item.links.every((l) => item.gone.includes(l.source)) ? "Ogłoszenie usunięte" : `Usunięte z: ${item.gone.map(label).join(", ")}`}
          {item.watchUntil && ` · ${item.watchUntil > Date.now() ? daysLeft(item.watchUntil) : "obserwacja zakończona"}`}
        </p>
      )}
      {item.watchUntil && item.watchUntil <= Date.now() && (
        <button type="button" className="quiet" onClick={() => void act(() => api("POST", `/api/offers/${item.offerId}/watch`))}>
          Obserwuj kolejne 30 dni
        </button>
      )}
      {item.relisted.length > 0 && (
        <section className="relisted" aria-label="Być może wystawiony ponownie">
          <p>Być może wystawiony ponownie:</p>
          {item.relisted.map((r) => (
            <div key={r.url}>
              {r.imageUrl && <img src={r.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />}
              <p>
                <a href={r.url} target="_blank" rel="noreferrer">{r.title} ↗</a>
                <br />
                {[label(r.source), zl(r.price), r.areaM2 != null && m2(r.areaM2)].filter(Boolean).join(" · ")}
                {r.sameText && <b> · taki sam opis</b>}
              </p>
              <div className="row">
                <button type="button" onClick={() => void decide(item, r.url, true)}>To ten dom</button>
                <button type="button" className="quiet" onClick={() => void decide(item, r.url, false)}>To nie to</button>
              </div>
            </div>
          ))}
        </section>
      )}
      {item.changes.map((c, i) => <p key={i} className="change">{c}</p>)}
      <p className="links">{item.links.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{label(l.source)} ↗</a>)}</p>
      <Note offerId={item.offerId} note={item.note} onChange={group.reload}
        onEditing={(on) => setEditing((n) => n + (on ? 1 : -1))} />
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
    </>
  );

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
      <AddFromLink groupId={id} sources={sources.data ?? []} onChange={group.reload} />
      {!items.length && <p>Grupa jest pusta. Oferty dodasz z wyników wyszukiwania albo z linku.</p>}
      {items.length > 0 && (
        <div className="toolbar">
          <div className="switch" role="group" aria-label="Widok">
            <button type="button" className="quiet" aria-pressed={view === "tiles"} onClick={() => show("tiles")}>Kafelki</button>
            <button type="button" className="quiet" aria-pressed={view === "list"} onClick={() => show("list")}>Lista</button>
          </div>
          {items.length > 1 && (
            <span className="hint">{view === "list" ? "Przeciągnij wiersz albo użyj strzałek." : "Przeciągnij kafelek, żeby zmienić kolejność."}</span>
          )}
        </div>
      )}
      <ErrorBox error={error} />
      <div className={items.length ? "with-map" : undefined}>
      {items.length > 0 && (
        <aside>
          <MapView label="Mapa ofert z grupy" points={points} />
          {points.length < items.length && <p className="hint">Bez położenia na mapie: {items.length - points.length}.</p>}
        </aside>
      )}
      {view === "tiles" ? (
        <div className="grid">
          {items.map((item) => (
            <article className={className(item.offerId)} key={item.offerId} data-status={item.status ?? undefined} {...dragProps(item.offerId)}>
              <a href={page(item)}>
                <Photo src={item.image} alt={item.title} />
              </a>
              <div className="body">
                <h3><a href={page(item)}>{item.title}</a></h3>
                {details(item)}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="rows">
          {items.map((item, index) => (
            <article className={className(item.offerId, "line")} key={item.offerId} data-status={item.status ?? undefined} {...dragProps(item.offerId)}>
              <div className="order">
                <button type="button" className="quiet" aria-label={`Wyżej: ${item.title}`} disabled={index === 0 || order !== undefined}
                  onClick={() => void place(item.offerId, index - 1)}>↑</button>
                <button type="button" className="quiet" aria-label={`Niżej: ${item.title}`} disabled={index === items.length - 1 || order !== undefined}
                  onClick={() => void place(item.offerId, index + 1)}>↓</button>
              </div>
              <a className="thumb" href={page(item)}>
                <Photo src={item.image} alt={item.title} />
              </a>
              <div className="body">
                <h3><a href={page(item)}>{item.title}</a></h3>
                {details(item)}
              </div>
            </article>
          ))}
        </div>
      )}
      </div>
    </>
  );
}
