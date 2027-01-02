import { useEffect, useRef, useState } from "react";
import { api, useLoad } from "./api.ts";
import type { Updates as State } from "./api.ts";

const NOTIFIED = "notifiedChange";
const supported = "Notification" in window;

/**
 * Przy otwarciu aplikacji (i powrocie do niej) zleca sprawdzenie zapisanych ofert,
 * pokazuje zmiany pod dzwoneczkiem i wysyła o nich powiadomienie systemowe.
 */
export function NotificationBell() {
  const [checking, setChecking] = useState(false);
  const { data, reload } = useLoad<State>("/api/updates", checking ? 3000 : 60_000);
  const [permission, setPermission] = useState(supported ? Notification.permission : "denied");
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // lista zamyka się po kliknięciu obok, klawiszem Esc i po przejściu na inną stronę
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const outside = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    window.addEventListener("hashchange", close);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
      window.removeEventListener("hashchange", close);
    };
  }, [open]);

  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      await api("POST", "/api/refresh").catch(() => {});
      await reload();
    };
    void check();
    document.addEventListener("visibilitychange", check);
    return () => document.removeEventListener("visibilitychange", check);
  }, [reload]);
  useEffect(() => setChecking(data?.checking ?? false), [data]);

  const changes = data?.changes ?? [];
  // powiadomienie dopiero po sprawdzeniu, jedno na całą paczkę, i tylko o tym, o czym jeszcze nie było
  useEffect(() => {
    if (!data || data.checking || permission !== "granted") return;
    const last = Number(localStorage.getItem(NOTIFIED) ?? 0);
    const fresh = data.changes.filter((c) => c.id > last);
    if (!fresh.length) return;
    localStorage.setItem(NOTIFIED, String(fresh[0]!.id));
    const body = fresh.slice(0, 3).map((c) => `${c.title}: ${c.text}`).join("\n");
    const note = new Notification(fresh.length === 1 ? "Zmiana w zapisanej ofercie" : `Zmiany w zapisanych ofertach: ${fresh.length}`, { body });
    // o jednej ofercie otwieramy ją od razu, o kilku pokazujemy listę do wyboru
    note.onclick = () => {
      window.focus();
      if (fresh.every((c) => c.offerId === fresh[0]!.offerId)) location.hash = `#/oferty/${fresh[0]!.offerId}`;
      else setOpen(true);
    };
  }, [data, permission]);

  const count = changes.length;
  return (
    <div className="bell" ref={root}>
      <button type="button" aria-expanded={open} title="Powiadomienia"
        aria-label={count ? `Powiadomienia, nieprzeczytane: ${count}` : "Powiadomienia"} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8"
          strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9M10 20a2.2 2.2 0 0 0 4 0" />
        </svg>
        {count > 0 && <span className="count" aria-hidden="true">{count > 99 ? "99+" : count}</span>}
      </button>
      {open && (
        <section className="panel dropdown" aria-label="Powiadomienia">
          <h2>Zmiany w zapisanych ofertach</h2>
          {data?.checking && <p className="hint">Sprawdzam zapisane oferty…</p>}
          {count === 0 && !data?.checking && <p className="hint">Nie ma nowych zmian.</p>}
          {count > 0 && (
            <>
              <ul className="preview">
                {changes.map((c) => (
                  // link do strony, na której już jesteśmy, nie zmienia adresu, więc listę zamykamy sami
                  <li key={c.id}><a href={`#/oferty/${c.offerId}`} onClick={() => setOpen(false)}>{c.title}</a>: {c.text}</li>
                ))}
              </ul>
              <button type="button" onClick={async () => { await api("POST", "/api/updates/seen", { upTo: changes[0]!.id }); await reload(); }}>
                Oznacz jako przeczytane
              </button>
            </>
          )}
          {data?.problems.map((p) => <p key={p} className="hint">{p}</p>)}
          {supported && permission === "default" && (
            <button type="button" className="quiet" onClick={async () => setPermission(await Notification.requestPermission())}>
              Włącz powiadomienia systemowe
            </button>
          )}
          {supported && permission === "denied" && <p className="hint">Powiadomienia systemowe są zablokowane w przeglądarce.</p>}
        </section>
      )}
    </div>
  );
}
