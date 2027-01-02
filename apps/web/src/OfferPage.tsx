import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, m2, useLoad, zl } from "./api.ts";
import type { Located, Offer, SourceInfo } from "./api.ts";
import { MapView } from "./MapView.tsx";
import { MergeButton } from "./merge.tsx";
import { Note } from "./Note.tsx";
import { StatusPicker } from "./Status.tsx";
import { ErrorBox, Photo } from "./ui.tsx";

interface Details { description: string | null; notes: string[] }

export function OfferPage({ id, top, children, onChange, onEditing }: {
  id: number;
  /** Zamiast przycisku „Wróć”. */
  top?: ReactNode;
  /** Dodatki pod statusem, np. działania na ofercie w grupie. */
  children?: ReactNode;
  onChange?: () => Promise<void>;
  onEditing?: (editing: boolean) => void;
}) {
  const offer = useLoad<Offer>(`/api/offers/${id}`);
  const sources = useLoad<SourceInfo[]>("/api/sources");
  const [located, setLocated] = useState<Located>();
  const [details, setDetails] = useState<Details>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    // po kolei: pierwsze zapytanie pobiera stronę ogłoszenia, drugie bierze z niej opis bez nowego pobierania
    void (async () => {
      try {
        setLocated(await api<Located>("POST", `/api/offers/${id}/location`));
        setDetails(await api<Details>("POST", `/api/offers/${id}/details`));
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, [id]);

  const changed = async () => {
    await offer.reload();
    await onChange?.();
  };

  const o = offer.data;
  if (!o) return <ErrorBox error={offer.error} />;
  const label = (sid: string) => sources.data?.find((s) => s.id === sid)?.label ?? sid;
  const geo = located?.geo;
  const place = [geo?.street, o.location].filter(Boolean).join(", ");
  // bez ulicy punkt oznacza całą miejscowość, więc rysujemy go razem z okręgiem
  const circle = geo && !geo.street ? Math.max(geo.radius ?? 0, 600) : 0;

  return (
    <>
      {top ?? <p><button type="button" className="quiet" onClick={() => history.back()}>← Wróć</button></p>}
      <h1>{o.title}</h1>
      <div className="offer">
        <div className="panel" data-status={o.status ?? undefined}>
          <Photo src={o.imageUrl} alt={o.title} />
          <p className="price">{zl(o.price)}</p>
          <p>
            {[o.areaM2 != null && `dom ${m2(o.areaM2)}`, o.plotM2 != null && `działka ${m2(o.plotM2)}`,
              o.rooms != null && `pokoje: ${o.rooms}`].filter(Boolean).join(" · ")}
          </p>
          <p className="links">{o.listings.map((l) => <a key={l.url} href={l.url} target="_blank" rel="noreferrer">{label(l.source)} ↗</a>)}</p>
          <Note offerId={o.id} note={o.note} onChange={changed} onEditing={onEditing} />
          <StatusPicker offerId={o.id} status={o.status} onChange={changed} />
          <div className="row">
            <MergeButton offer={{
              offerId: o.id, title: o.title, image: o.imageUrl, price: o.price, location: o.location, links: o.listings,
            }} />
          </div>
          {children}
        </div>
        <div>
          <section className="panel">
            <h2>Położenie</h2>
            {!located && !error && <p className="hint">Sprawdzam położenie…</p>}
            {located && !geo && <p className="hint">Ogłoszenie nie podaje położenia{o.location ? `: ${o.location}` : ""}.</p>}
            {geo && (
              <>
                <p>{place}</p>
                <p className="hint">
                  {geo.fromLocality ? "Punkt orientacyjny: z innych ofert z tej miejscowości."
                    : geo.street ? "Punkt podany przez portal, zwykle przybliżony."
                    : "Ogłoszenie nie podaje ulicy, więc punkt oznacza miejscowość."}
                </p>
                <MapView label="Położenie oferty" zoom={geo.street ? 15 : 13} circle={circle}
                  points={[{ lat: geo.lat, lon: geo.lon, status: o.status, title: o.title, text: place }]} />
              </>
            )}
            {located?.notes.map((n) => <p key={n} className="hint">{n}</p>)}
          </section>
          <section className="panel">
            <h2>Opis</h2>
            {!details && !error && <p className="hint">Pobieram opis…</p>}
            {details && (details.description ? <p className="description">{details.description}</p> : <p className="hint">Brak opisu.</p>)}
            <ErrorBox error={error} />
          </section>
        </div>
      </div>
    </>
  );
}
