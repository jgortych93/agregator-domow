export type Market = "primary" | "secondary";

export interface Criteria {
  placeIds: number[];
  priceMin?: number | null;
  priceMax?: number | null;
  areaMin?: number | null;
  areaMax?: number | null;
  plotMin?: number | null;
  plotMax?: number | null;
  roomsMin?: number | null;
  market?: Market | null;
  privateOnly?: boolean;
  /** Portale do przeszukania; brak znaczy „wszystkie”, także dodane później. */
  sources?: string[] | null;
  /** Promień w km od wybranych miejscowości; nie każdy portal go stosuje (`Source.supportsRadius`). */
  radiusKm?: (typeof RADII)[number] | null;
}

/** Progi, które stosują wszystkie portale z promieniem. */
export const RADII = [5, 10, 20, 50] as const;

/** Pola oferty, po których filtrujemy. `null` znaczy „portal nie podał”. */
export interface OfferFields {
  price: number | null;
  areaM2: number | null;
  plotM2: number | null;
  rooms: number | null;
  market: Market | null;
  isPrivate: boolean | null;
}

export interface RawOffer extends OfferFields {
  sourceId: string;
  url: string;
  /** Link do tego samego ogłoszenia w innym portalu (OLX → Otodom). */
  externalUrl: string | null;
  title: string;
  location: string | null;
  imageUrl: string | null;
}

export type PlaceRef = string;
export type PageToken = string;

export interface Http {
  get(url: string): Promise<string>;
}

export interface SearchPage {
  offers: RawOffer[];
  next: PageToken | null;
  /** Nagłówek strony wyników, czyli jak portal zrozumiał miejsce. */
  areaLabel: string | null;
  total: number | null;
}

export type PlaceLevel = "voivodeship" | "county" | "commune" | "locality" | "district";

/** Jedna pozycja z listy miejsc portalu. Jednostki nadrzędne to slugi bez polskich znaków. */
export interface PlaceEntry {
  ref: PlaceRef;
  name: string;
  level: PlaceLevel;
  voivodeship: string | null;
  county: string | null;
  commune: string | null;
}

/** Miejscowość, o którą pytamy portal. Region jako slugi, np. `zachodniopomorskie`, `stargardzki`. */
export interface PlaceTarget {
  name: string;
  voivodeship: string;
  county: string;
}

/** Gdzie leży dom z pojedynczego ogłoszenia. Województwo i powiat jako slugi. */
export interface OfferRegion {
  locality: string;
  voivodeship: string;
  county: string | null;
}

/** Punkt z mapy na stronie ogłoszenia. */
export interface Geo {
  lat: number;
  lon: number;
  /** Ulica, gdy ogłoszenie ją podaje. */
  street: string | null;
  /** Z jaką dokładnością portal pokazuje punkt, w metrach; `null`, gdy tego nie mówi. */
  radius: number | null;
}

export interface OfferPage {
  offer: RawOffer;
  region: OfferRegion | null;
  geo?: Geo | null;
  /** Opis ze strony ogłoszenia, sam tekst. */
  description?: string | null;
}

export interface Source {
  id: string;
  label: string;
  minDelayMs: number;
  /** Portal dodany później: aplikacja sama dopisuje go do miejsc zapisanych wcześniej. */
  fillPlaces?: boolean;
  /** Czy `criteria.radiusKm` zadziała dla tego miejsca. Bez tej metody portal nie zna promienia. */
  supportsRadius?(place: PlaceRef): boolean;
  /** Domeny, z których wolno pobierać strony i zdjęcia. */
  pageHosts: RegExp;
  imageHosts: RegExp;
  parsePlaceUrl(url: string): PlaceRef | null;
  /** Link do pojedynczego ogłoszenia sprowadzony do jednej postaci; `null`, gdy to coś innego. */
  parseOfferUrl?(url: string): string | null;
  fetchOffer?(url: string, http: Http): Promise<OfferPage>;
  search(criteria: Criteria, place: PlaceRef, page: PageToken | null, http: Http): Promise<SearchPage>;
  /** Dla portali, które zły adres przyjmują po cichu: rzuca `UnknownPlaceError`. */
  verifyPlace?(place: PlaceRef, http: Http): Promise<void>;
  /** Wszystkie miejsca, które portal udostępnia publicznie. Bez tego zostaje wklejanie linków. */
  listPlaces?(http: Http): Promise<PlaceEntry[]>;
  /** Dla miejscowości spoza listy: szuka jej strony po nazwie i potwierdza region. */
  findPlace?(target: PlaceTarget, http: Http): Promise<{ ref: PlaceRef; name: string } | null>;
  /** Dopytuje o dane, których brakuje na liście (np. województwo). */
  describePlace?(place: PlaceRef, http: Http): Promise<{ name: string; voivodeship: string } | null>;
}

/** Portal nie zna miejsca z adresu. */
export class UnknownPlaceError extends Error {
  name = "UnknownPlaceError";
}

/** Ogłoszenia już nie ma (404, 410). */
export class GoneError extends Error {
  name = "GoneError";
}

/** Portal odmawia dostępu (403, 429, CAPTCHA). Nie obchodzimy tego. */
export class BlockedError extends Error {
  name = "BlockedError";
}
