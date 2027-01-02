import { api, m2, zl } from "./api.ts";
import type { GroupItem } from "./api.ts";

export const when = (at: number) => new Date(at).toLocaleString("pl-PL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

const daysLeft = (until: number) => {
  const days = Math.ceil((until - Date.now()) / (24 * 3600_000));
  return days === 1 ? "obserwuję jeszcze 1 dzień" : `obserwuję jeszcze ${days} dni`;
};

/** Co się dzieje z ogłoszeniem: usunięcia, propozycje ponownego wystawienia i zmiany od ostatniego odczytu. */
export function Alerts({ item, label, act }: {
  item: GroupItem; label: (source: string) => string;
  /** Wykonuje zapis i odświeża dane; błędy pokazuje po swojemu. */
  act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const decide = (url: string, accept: boolean) =>
    act(() => api("POST", `/api/offers/${item.offerId}/relisted`, { url, accept }));
  return (
    <>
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
                <button type="button" onClick={() => void decide(r.url, true)}>To ten dom</button>
                <button type="button" className="quiet" onClick={() => void decide(r.url, false)}>To nie to</button>
              </div>
            </div>
          ))}
        </section>
      )}
      {item.changes.map((c, i) => <p key={i} className="change">{c}</p>)}
    </>
  );
}
