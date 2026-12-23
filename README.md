# Agregator domów

> Ten projekt to vibe coding z Claude.

Lokalna aplikacja do przeszukiwania ofert domów na sprzedaż w Otodom, OLX i Adresowo, z własnymi grupami ofert.
Projekt i decyzje: [PROJEKT.md](PROJEKT.md).

## Uruchomienie

```bash
./start.sh
```

Potem otwórz <http://localhost:8787>. Wymaga Node.js 24 lub nowszego (`~/.local/opt/node` albo w `PATH`).

## Pierwsze kroki

1. Dodaj miejsce: wpisz nazwę miejscowości, gminy lub powiatu i wybierz pozycję z listy. Za pierwszym razem
   pobieranie list z portali trwa około minuty; potem są trzymane w bazie przez 30 dni.
   Gdy miejsca brakuje, wklej link do listy domów prosto z portalu.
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

## Statusy ofert

Na kafelku oferty (w wynikach i w grupie) są przyciski „Interesuje mnie” i „Czekam na odpowiedź”. Wybrany status
koloruje kafelek; drugie kliknięcie go zdejmuje. Oferta ma jeden status naraz.

## Grupy

Grupę można oglądać jako kafelki albo listę. Kolejność ofert zmienisz przeciągając je myszą, a na liście także
strzałkami (działają też na telefonie). Pierwsza oferta daje grupie zdjęcie; nowo dodane trafiają na początek.

Ofertę można też dodać, wklejając link do ogłoszenia. Aplikacja szuka potem tego domu na pozostałych portalach:
pewne kopie (OLX wskazujący na Otodom) łączy sama, a podobne pod względem ceny i metrażu pokazuje do potwierdzenia.
