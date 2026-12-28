import { useEffect, useState } from "react";
import { api } from "./api.ts";
import { ErrorBox } from "./ui.tsx";

/** Własna krótka notatka o ofercie; kliknięcie w tekst otwiera edycję. */
export function Note({ offerId, note, onChange, onEditing }: {
  offerId: number; note: string | null; onChange: () => Promise<void>;
  /** Kafelek przeciągany myszą musi wtedy dać zaznaczać tekst. */
  onEditing?: (editing: boolean) => void;
}) {
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const editing = draft !== undefined;
  useEffect(() => {
    if (!editing) return;
    onEditing?.(true);
    return () => onEditing?.(false);
  }, [editing]);

  function close() {
    setDraft(undefined);
    setError(undefined);
  }
  async function save(text: string) {
    setBusy(true);
    setError(undefined);
    try {
      await api("PUT", `/api/offers/${offerId}/note`, { note: text });
      await onChange();
      close();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="notebox">
      {!editing ? (
        note ? (
          <button type="button" className="note" title="Zmień notatkę" onClick={() => setDraft(note)}>{note}</button>
        ) : (
          <button type="button" className="quiet add-note" onClick={() => setDraft("")}>+ Notatka</button>
        )
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void save(draft); }}>
          <textarea value={draft} rows={3} maxLength={200} autoFocus aria-label="Notatka o ofercie"
            placeholder="Np. ok, ale ogrzewanie elektryczne i trochę za drogi"
            onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void save(draft);
              }
            }} />
          <div className="row">
            <button disabled={busy}>Zapisz</button>
            <button type="button" className="quiet" disabled={busy} onClick={close}>Anuluj</button>
          </div>
        </form>
      )}
      <ErrorBox error={error} />
    </div>
  );
}
