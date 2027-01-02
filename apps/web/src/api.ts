import type { Criteria } from "@agg/core";
import { useCallback, useEffect, useState } from "react";

export interface SourceInfo { id: string; label: string; enabled: boolean; radius: boolean }
export interface Place { id: number; name: string; refs: Record<string, string> }
export interface Run { source: string; status: string; found: number; error: string | null }
export interface Search {
  id: number; name: string; criteria: Criteria; refreshHours: number; lastRunAt: number | null;
  runs: Run[]; running: boolean; total: number; fresh: number;
}
export interface Link { source: string; url: string }
export interface Offer {
  id: number; title: string; imageUrl: string | null; price: number | null; areaM2: number | null;
  plotM2: number | null; rooms: number | null; location: string | null;
  listings: (Link & { price: number | null })[]; missing: string[]; isNew: boolean; foundAt: number; groupIds: number[];
  status: string | null; note: string | null;
}
export interface Group {
  id: number; name: string; count: number; cover: string | null;
  /** Grupa, w której ta leży jako podgrupa; `path` to nazwy od poziomu głównego. */
  parentId: number | null; path: string; subgroups: number;
}
export interface GroupItem {
  offerId: number; title: string; image: string | null; price: number | null; location: string | null; links: Link[]; status: string | null; note: string | null;
  checkedAt: number | null; gone: string[]; changes: string[]; geo: Geo | null;
  /** Do kiedy obserwujemy usunięte ogłoszenie. */
  watchUntil: number | null; relisted: Relisted[];
}
export interface GroupedOffer extends GroupItem { groups: { id: number; name: string }[] }
export interface Relisted {
  source: string; url: string; title: string; price: number | null; areaM2: number | null; imageUrl: string | null; sameText: boolean;
}
export interface Geo { lat: number; lon: number; street: string | null; radius: number | null; fromLocality: boolean }
export interface Located { offerId: number; geo: Geo | null; notes: string[] }
export interface Change { id: number; offerId: number; groupId: number; title: string; text: string; at: number }
export interface Updates { checking: boolean; changes: Change[]; problems: string[] }

export async function api<T = unknown>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.message ?? `Błąd ${res.status}`);
  return data as T;
}

/** Zdarzenie po połączeniu ofert: wszystko, co je pokazuje, ma się pobrać od nowa. */
export const MERGED = "offers-merged";

/** Pobiera dane z API; `pollMs` > 0 odświeża je co chwilę. */
export function useLoad<T>(url: string, pollMs = 0) {
  const [state, setState] = useState<{ url: string; data?: T; error?: string }>({ url });
  const reload = useCallback(async () => {
    try {
      const data = await api<T>("GET", url);
      setState({ url, data });
    } catch (e) {
      setState((s) => ({ ...s, url, error: (e as Error).message }));
    }
  }, [url]);
  useEffect(() => void reload(), [reload]);
  useEffect(() => {
    addEventListener(MERGED, reload);
    return () => removeEventListener(MERGED, reload);
  }, [reload]);
  useEffect(() => {
    if (!pollMs) return;
    const timer = setInterval(reload, pollMs);
    return () => clearInterval(timer);
  }, [reload, pollMs]);
  const current = state.url === url ? state : { data: undefined, error: undefined };
  return { data: current.data, error: current.error, reload };
}

const money = new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 0 });
export const zl = (v: number | null) => (v == null ? "cena: brak danych" : `${money.format(v)} zł`);
export const m2 = (v: number) => `${money.format(v)} m²`;

export interface Candidate {
  offerId: number; links: Link[]; title: string; price: number | null; areaM2: number | null;
  plotM2: number | null; rooms: number | null; imageUrl: string | null;
}
export interface Elsewhere { offerId: number; merged: string[]; candidates: Candidate[]; notes: string[] }
