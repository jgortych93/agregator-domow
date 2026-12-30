import { useEffect, useState } from "react";
import { api, useLoad } from "./api.ts";
import type { Updates as State } from "./api.ts";

const NOTIFIED = "notifiedChange";
const supported = "Notification" in window;

/**
 * Przy otwarciu aplikacji (i powrocie do niej) zleca sprawdzenie zapisanych ofert,
 * pokazuje zmiany i wysyła o nich powiadomienie systemowe.
 */
export function Updates() {
  const [checking, setChecking] = useState(false);
  const { data, reload } = useLoad<State>("/api/updates", checking ? 3000 : 60_000);
  const [permission, setPermission] = useState(supported ? Notification.permission : "denied");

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
    note.onclick = () => { window.focus(); location.hash = `#/grupy/${fresh[0]!.groupId}`; };
  }, [data, permission]);

  if (!changes.length && !data?.checking && !data?.problems.length) return null;
  return (
    <section className="panel" aria-live="polite">
      {data?.checking && <p className="hint">Sprawdzam zapisane oferty…</p>}
      {changes.length > 0 && (
        <>
          <h2>Zmiany w zapisanych ofertach ({changes.length})</h2>
          <ul className="preview">
            {changes.map((c) => <li key={c.id}><a href={`#/grupy/${c.groupId}`}>{c.title}</a>: {c.text}</li>)}
          </ul>
          <div className="row">
            <button type="button" onClick={async () => { await api("POST", "/api/updates/seen", { upTo: changes[0]!.id }); await reload(); }}>
              Oznacz jako przeczytane
            </button>
            {supported && permission === "default" && (
              <button type="button" className="quiet" onClick={async () => setPermission(await Notification.requestPermission())}>
                Włącz powiadomienia
              </button>
            )}
          </div>
        </>
      )}
      {data?.problems.map((p) => <p key={p} className="hint">{p}</p>)}
    </section>
  );
}
