import type { Source } from "@agg/core";
import { adresowo } from "./adresowo.ts";
import { gratka } from "./gratka.ts";
import { olx } from "./olx.ts";
import { otodom } from "./otodom.ts";

/** Rejestr portali. Nowy portal = nowy plik i jeden wpis tutaj. */
export const sources: Source[] = [otodom, olx, gratka, adresowo];

export { createHttp, USER_AGENT } from "./http.ts";
export type { Fetch } from "./http.ts";
