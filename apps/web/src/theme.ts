/** Motyw strony: domyślnie jak w systemie, a ręczny wybór zostaje w tej przeglądarce. */
export const THEMES = [["system", "Jak w systemie"], ["light", "Jasny"], ["dark", "Ciemny"]] as const;
export type Theme = (typeof THEMES)[number][0];

const system = matchMedia("(prefers-color-scheme: dark)");

export function savedTheme(): Theme {
  const theme = localStorage.getItem("theme");
  return theme === "light" || theme === "dark" ? theme : "system";
}

function apply() {
  const theme = savedTheme();
  document.documentElement.dataset.theme = theme === "system" ? (system.matches ? "dark" : "light") : theme;
}

export function chooseTheme(theme: Theme) {
  localStorage.setItem("theme", theme);
  apply();
}

system.addEventListener("change", apply);
// wybór zrobiony w innej karcie
addEventListener("storage", apply);
apply();
