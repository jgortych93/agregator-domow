# Agregator domów

Lokalna aplikacja do przeszukiwania ofert domów na sprzedaż w Otodom, OLX i Adresowo, z własnymi grupami ofert.
Projekt i decyzje: [PROJEKT.md](PROJEKT.md).

## Uruchomienie

```bash
./start.sh
```

Potem otwórz <http://localhost:8787>. Wymaga Node.js 24 lub nowszego (`~/.local/opt/node` albo w `PATH`).

## Pierwsze kroki

1. Dodaj miejsce: otwórz w każdym portalu listę domów na sprzedaż dla swojej okolicy i wklej jej adres.
2. Ustaw kryteria i kliknij „Szukaj”.
3. Przyciskiem „Dodaj do grupy” zapisuj ciekawe oferty.

## Dane

Baza i zapisane zdjęcia są w folderze `data/` (poza gitem). Kopia tego folderu to pełna kopia zapasowa.

## Rozwój

```bash
npm test
```

```bash
npm run typecheck
```

Nowy portal to nowy plik w `packages/sources/src/` i wpis w `packages/sources/src/index.ts`.

## Uwaga o portalach

Narzędzie jest do prywatnego użytku. Regulaminy portali ograniczają automatyczne pobieranie i dalsze udostępnianie
ofert (Adresowo zakazuje botów wprost). Aplikacja pyta rzadko, przy odmowie się zatrzymuje i nie obchodzi blokad.
