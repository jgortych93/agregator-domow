import { useState } from "react";
import type { ReactNode } from "react";

export function Photo({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return <div className="photo empty">brak zdjęcia</div>;
  return <img className="photo" src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(true)} />;
}

/** Usuwanie wymaga drugiego kliknięcia. */
export function ConfirmButton({ onConfirm, children }: { onConfirm: () => void; children: ReactNode }) {
  const [armed, setArmed] = useState(false);
  return (
    <button type="button" className={armed ? "danger" : "quiet"} onBlur={() => setArmed(false)}
      onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? "Na pewno?" : children}
    </button>
  );
}

export const ErrorBox = ({ error }: { error?: string | null }) => (error ? <p className="error" role="alert">{error}</p> : null);
