/** Statusy, które można nadać ofercie. Nowy potrzebuje jeszcze koloru w `style.css`. */
export const STATUSES = [
  { id: "interested", label: "Interesuje mnie" },
  { id: "waiting", label: "Czekam na odpowiedź" },
] as const;

export type StatusId = (typeof STATUSES)[number]["id"];
