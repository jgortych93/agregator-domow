import { STATUSES } from "@agg/core";
import { useState } from "react";
import { api } from "./api.ts";
import { ErrorBox } from "./ui.tsx";

/** Przyciski statusu na kafelku; drugie kliknięcie zdejmuje status. */
export function StatusPicker({ offerId, status, onChange }: {
  offerId: number; status: string | null; onChange: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function set(next: string | null) {
    setBusy(true);
    setError(undefined);
    try {
      await api("PUT", `/api/offers/${offerId}/status`, { status: next });
      await onChange();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }
  return (
    <div className="statuses" role="group" aria-label="Status oferty">
      {STATUSES.map((s) => (
        <button key={s.id} type="button" className="status" data-status={s.id} disabled={busy}
          aria-pressed={status === s.id} onClick={() => void set(status === s.id ? null : s.id)}>
          {s.label}
        </button>
      ))}
      <ErrorBox error={error} />
    </div>
  );
}
