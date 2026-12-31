/** Wywołania API działającej aplikacji. Dzięki temu limity portali i baza są w jednym miejscu. */
export type Api = <T = any>(method: "GET" | "POST" | "PUT" | "PATCH", path: string, body?: object) => Promise<T>;

export function httpApi(base = "http://127.0.0.1:8787"): Api {
  return async (method, path, body) => {
    let res: Response;
    try {
      res = await fetch(base + path, {
        method,
        headers: body ? { "Content-Type": "application/json" } : {},
        body: body && JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      });
    } catch (e) {
      if ((e as Error).name === "TimeoutError") throw new Error("Aplikacja nie odpowiedziała na czas.");
      throw new Error(`Aplikacja nie działa pod ${base}. Uruchom ./start.sh w katalogu projektu i spróbuj ponownie.`);
    }
    const data: any = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.message ?? `Aplikacja zwróciła błąd HTTP ${res.status}.`);
    return data;
  };
}
