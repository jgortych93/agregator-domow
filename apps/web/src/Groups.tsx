import { matchesText } from "@agg/core";
import { useEffect, useState } from "react";
import type { DragEvent } from "react";
import { api, m2, useLoad, zl } from "./api.ts";
import type { Group, GroupedOffer, GroupItem, SourceInfo } from "./api.ts";
import { AddFromLink } from "./AddFromLink.tsx";
import { MapView } from "./MapView.tsx";
import { Note } from "./Note.tsx";
import { StatusPicker } from "./Status.tsx";
import { ConfirmButton, ErrorBox, Photo } from "./ui.tsx";

const matches = (query: string, item: GroupItem) => matchesText(query, item.title, item.location, item.geo?.street);
const where = (item: GroupItem) => [item.geo?.street, item.location].filter(Boolean).join(", ");

function SearchBox({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <input type="search" className="find" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} />;
}

/** Ile ofert i podgrup ma grupa; zera pomijamy, gdy jest co pokazać. */
const size = (g: Group) =>
  g.subgroups ? [g.count && `ofert: ${g.count}`, `podgrup: ${g.subgroups}`].filter(Boolean).join(" · ") : `ofert: ${g.count}`;

/** Przeciągnięcie grupy na inną wkłada ją do środka, a na okruszek nad listą wyjmuje wyżej. */
function useGroupDrag(groups: Group[], onMoved: () => Promise<unknown>, onError: (message?: string) => void) {
  const [dragged, setDragged] = useState<Group>();
  const [over, setOver] = useState<number | null>();
  const end = () => { setDragged(undefined); setOver(undefined); };
  /** `null` to poziom główny. Siebie, swoich podgrup i obecnego rodzica nie pokazujemy jako celu. */
  const accepts = (target: number | null) => {
    if (!dragged || target === dragged.parentId) return false;
    for (let at = target; at !== null; at = groups.find((g) => g.id === at)?.parentId ?? null) if (at === dragged.id) return false;
    return true;
  };
  return {
    source: (group: Group) => ({
      draggable: true,
      onDragStart: (e: DragEvent) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", group.name);
        setDragged(group);
      },
      onDragEnd: end,
    }),
    target: (id: number | null) => ({
      "data-over": (over === id && accepts(id)) || undefined,
      onDragOver: (e: DragEvent) => {
        if (!accepts(id)) return;
        e.preventDefault();
        setOver(id);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(undefined);
      },
      onDrop: async (e: DragEvent) => {
        if (!accepts(id)) return;
        e.preventDefault();
        const moved = dragged!.id;
        end();
        onError(undefined);
        try {
          await api("PATCH", `/api/groups/${moved}`, { parentId: id });
        } catch (error) {
          onError((error as Error).message);
        }
        await onMoved();
      },
    }),
  };
}

/**
 * Wyniki szukania w wielu grupach; oferta z kilku grup pojawia się raz. `within` zawęża do
 * podgrup otwartej grupy, a `skip` pomija oferty już pokazane nad nimi.
 */
function Found({ query, within, skip }: { query: string; within?: Set<number>; skip?: Set<number> }) {
  const { data, error } = useLoad<GroupedOffer[]>("/api/groups/items");
  if (!data) return <ErrorBox error={error} />;
  const found = data.filter((o) => matches(query, o) && !skip?.has(o.offerId) && (!within || o.groups.some((g) => within.has(g.id))));
  if (within && !found.length) return null;
  return (
    <>
      {within && <h2>W podgrupach</h2>}
      <p role="status">{found.length ? <>Pasujących: <b>{found.length}</b></> : "Nic nie pasuje w żadnej grupie."}</p>
      <div className="grid">
        {found.map((o) => (
          <article key={o.offerId} className="card" data-status={o.status ?? undefined}>
            <a href={`#/oferty/${o.offerId}`}><Photo src={o.image} alt={o.title} /></a>
            <div className="body">
              <h3><a href={`#/oferty/${o.offerId}`}>{o.title}</a></h3>
              <p className="price">{zl(o.price)}</p>
              {where(o) && <p className="hint">{where(o)}</p>}
              {o.note && <p><i>{o.note}</i></p>}
              <p className="links">{o.groups.map((g) => <a key={g.id} href={`#/grupy/${g.id}`}>{g.name}</a>)}</p>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}

export function GroupList() {
  const [query, setQuery] = useState("");
  const { data, error, reload } = useLoad<Group[]>("/api/groups");
  const [name, setName] = useState("");
  const [moveError, setMoveError] = useState<string>();
  const drag = useGroupDrag(data ?? [], reload, setMoveError);
  const top = data?.filter((g) => g.parentId === null) ?? [];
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
      <ErrorBox error={error ?? moveError} />
      {data?.length === 0 && <p>Nie ma jeszcze grup.</p>}
      {!!data?.length && <div className="toolbar"><SearchBox value={query} onChange={setQuery} label="Szukaj ofert: nazwa lub miejscowość" /></div>}
      {query.trim() ? <Found query={query} /> : (
        <div className="grid">
          {top.length > 1 && <p className="hint wide">Przeciągnij grupę na inną, żeby włożyć ją do środka.</p>}
          {top.map((g) => (
            <a key={g.id} className="card" href={`#/grupy/${g.id}`} {...drag.source(g)} {...drag.target(g.id)}>
              <Photo src={g.cover} alt="" />
              <div className="body"><h3>{g.name}</h3><p className="hint">{size(g)}</p></div>
            </a>
          ))}
        </div>
      )}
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
  const [subgroup, setSubgroup] = useState("");
  const [view, setView] = useState<View>(() => (localStorage.getItem("groupView") === "list" ? "list" : "tiles"));
  // kolejność pokazywana od razu, zanim serwer potwierdzi zapis
  const [order, setOrder] = useState<number[]>();
  const [dragged, setDragged] = useState<number>();
  const [over, setOver] = useState<number>();
  // otwarte edytory notatek: w tym czasie kafelków nie przeciągamy
  const [editing, setEditing] = useState(0);
  const [error, setError] = useState<string>();
  const [query, setQuery] = useState("");
  /** Oferta pod kursorem, wyróżniana na mapie. */
  const [active, setActive] = useState<number | null>(null);
  const drag = useGroupDrag(groups.data ?? [], () => groups.reload(), setError);
  // świeżo dodane oferty nie mają jeszcze punktu na mapie: serwer doczyta tylko te niesprawdzone
  const unchecked = group.data?.items.filter((i) => !i.geo && !i.checkedAt).map((i) => i.offerId).join() ?? "";
  useEffect(() => {
    if (unchecked) void api("POST", "/api/refresh").catch(() => {});
  }, [unchecked]);
  const g = group.data;
  if (!g) return <ErrorBox error={group.error} />;
  const all = groups.data ?? [];
  const others = all.filter((x) => x.id !== id);
  const self = all.find((x) => x.id === id);
  const children = all.filter((x) => x.parentId === id);
  // od poziomu głównego do grupy nadrzędnej
  const ancestors: Group[] = [];
  for (let at = self?.parentId; at != null; at = ancestors[0]!.parentId) {
    const parent = all.find((x) => x.id === at);
    if (!parent) break;
    ancestors.unshift(parent);
  }
  // serwer podaje grupy w kolejności drzewa, więc rodzic zawsze jest przed dzieckiem
  const inside = new Set<number>();
  for (const x of all) if (x.parentId === id || (x.parentId !== null && inside.has(x.parentId))) inside.add(x.id);
  const label = (sid: string) => sources.data?.find((x) => x.id === sid)?.label ?? sid;
  const items = order ? order.flatMap((o) => g.items.find((i) => i.offerId === o) ?? []) : g.items;
  const ids = items.map((i) => i.offerId);
  // przy szukaniu kolejności nie zmieniamy: widać tylko część grupy
  const filtering = query.trim() !== "";
  const shown = filtering ? items.filter((i) => matches(query, i)) : items;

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
    draggable: !filtering && items.length > 1 && editing === 0,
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
  const points = shown.flatMap((i) => i.geo
    ? [{ offerId: i.offerId, lat: i.geo.lat, lon: i.geo.lon, status: i.status, title: i.title, text: zl(i.price), href: page(i) }]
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

  const pointAt = (offerId: number) => ({
    onMouseEnter: () => setActive(offerId),
    onMouseLeave: () => setActive(null),
    onFocus: () => setActive(offerId),
    onBlur: () => setActive(null),
  });

  const details = (item: GroupItem) => (
    <>
      {where(item) && <p className="hint">{where(item)}</p>}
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
              {r.imageUrl && (
                <a href={r.url} target="_blank" rel="noreferrer" aria-label={r.title}>
                  <img src={r.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                </a>
              )}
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
            {others.map((o) => <option key={o.id} value={o.id}>{o.path}</option>)}
          </select>
        )}
        <ConfirmButton onConfirm={async () => { await api("DELETE", `/api/groups/${id}/items/${item.offerId}`); await group.reload(); }}>Usuń</ConfirmButton>
      </div>
    </>
  );

  return (
    <>
      <p className="crumbs">
        <a href="#/grupy" {...drag.target(null)}>← Grupy</a>
        {ancestors.map((a) => <span key={a.id}> / <a href={`#/grupy/${a.id}`} {...drag.target(a.id)}>{a.name}</a></span>)}
      </p>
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
        {all.length > 1 && (
          <select value={self?.parentId ?? 0} aria-label="Grupa, w której leży ta grupa" onChange={(e) => void act(async () => {
            await api("PATCH", `/api/groups/${id}`, { parentId: Number(e.target.value) || null });
            await groups.reload();
          })}>
            <option value={0}>Na poziomie głównym</option>
            {others.filter((o) => !inside.has(o.id)).map((o) => <option key={o.id} value={o.id}>W grupie: {o.path}</option>)}
          </select>
        )}
        <ConfirmButton onConfirm={async () => {
          await api("DELETE", `/api/groups/${id}`);
          location.hash = self?.parentId ? `#/grupy/${self.parentId}` : "#/grupy";
        }}>Usuń grupę</ConfirmButton>
      </div>
      <div className="folders">
        {children.map((c) => (
          <a key={c.id} href={`#/grupy/${c.id}`} {...drag.source(c)} {...drag.target(c.id)}>📁 {c.name} <small>{size(c)}</small></a>
        ))}
        <form className="row" onSubmit={(e) => {
          e.preventDefault();
          void act(async () => {
            await api("POST", "/api/groups", { name: subgroup.trim(), parentId: id });
            setSubgroup("");
            await groups.reload();
          });
        }}>
          <input value={subgroup} onChange={(e) => setSubgroup(e.target.value)} placeholder="Nowa podgrupa" aria-label="Nazwa nowej podgrupy" maxLength={100} />
          <button className="quiet" disabled={!subgroup.trim()}>Dodaj</button>
        </form>
        {children.length > 0 && <span className="hint">Przeciągnij podgrupę na inną albo na nazwę nad tytułem.</span>}
      </div>
      <AddFromLink groupId={id} sources={sources.data ?? []} onChange={group.reload} />
      {!items.length && <p>{children.length ? "Ta grupa nie ma własnych ofert." : "Grupa jest pusta."} Oferty dodasz z wyników wyszukiwania albo z linku.</p>}
      {(items.length > 0 || children.length > 0) && (
        <div className="toolbar">
          {items.length > 0 && <div className="switch" role="group" aria-label="Widok">
            <button type="button" className="quiet" aria-pressed={view === "tiles"} onClick={() => show("tiles")}>Kafelki</button>
            <button type="button" className="quiet" aria-pressed={view === "list"} onClick={() => show("list")}>Lista</button>
          </div>}
          <SearchBox value={query} onChange={setQuery} label={children.length ? "Szukaj w grupie i podgrupach" : "Szukaj w grupie: nazwa lub miejscowość"} />
          {filtering && items.length > 0 && <span role="status">{shown.length ? `Pasujących: ${shown.length} z ${items.length}` : "Nic nie pasuje."}</span>}
          {!filtering && items.length > 1 && (
            <span className="hint">{view === "list" ? "Przeciągnij wiersz albo użyj strzałek." : "Przeciągnij kafelek, żeby zmienić kolejność."}</span>
          )}
        </div>
      )}
      <ErrorBox error={error} />
      <div className={items.length ? "with-map" : undefined}>
      {items.length > 0 && (
        <aside>
          <MapView label="Mapa ofert z grupy" points={points} active={active} />
          {points.length < shown.length && <p className="hint">Bez położenia na mapie: {shown.length - points.length}.</p>}
        </aside>
      )}
      {view === "tiles" ? (
        <div className="grid">
          {shown.map((item) => (
            <article className={className(item.offerId)} key={item.offerId} data-status={item.status ?? undefined} {...dragProps(item.offerId)} {...pointAt(item.offerId)}>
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
          {shown.map((item, index) => (
            <article className={className(item.offerId, "line")} key={item.offerId} data-status={item.status ?? undefined} {...dragProps(item.offerId)} {...pointAt(item.offerId)}>
              {!filtering && <div className="order">
                <button type="button" className="quiet" aria-label={`Wyżej: ${item.title}`} disabled={index === 0 || order !== undefined}
                  onClick={() => void place(item.offerId, index - 1)}>↑</button>
                <button type="button" className="quiet" aria-label={`Niżej: ${item.title}`} disabled={index === items.length - 1 || order !== undefined}
                  onClick={() => void place(item.offerId, index + 1)}>↓</button>
              </div>}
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
      {filtering && inside.size > 0 && <Found query={query} within={inside} skip={new Set(ids)} />}
    </>
  );
}
