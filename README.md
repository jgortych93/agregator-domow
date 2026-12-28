# Agregator domów

> Ten projekt to vibe coding z Claude.

Lokalna aplikacja do przeszukiwania ofert domów na sprzedaż w Otodom, OLX i Adresowo, z własnymi grupami ofert.
Projekt i decyzje: [PROJEKT.md](PROJEKT.md).

## Jak to wygląda

Dane i obrazki na zrzutach są przykładowe.

Wyniki wyszukiwania: oferty z trzech portali, ten sam dom na jednym kafelku, statusy i notatki.

![Wyniki wyszukiwania z kafelkami ofert](docs/screeny/wyniki.png)

Grupa ofert: własna kolejność i dodawanie ogłoszenia z linku.

![Grupa „Do obejrzenia”](docs/screeny/grupa.png)

Formularz wyszukiwania:

![Formularz z kryteriami wyszukiwania](docs/screeny/szukaj.png)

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

## Notatki

Przyciskiem „+ Notatka” na kafelku dopiszesz krótki komentarz (do 200 znaków), widoczny w wynikach i w grupach.
Kliknięcie w tekst otwiera edycję: Enter zapisuje, Shift+Enter robi nowy wiersz, Esc anuluje, a pusta notatka znika.

## Grupy

Grupę można oglądać jako kafelki albo listę. Kolejność ofert zmienisz przeciągając je myszą, a na liście także
strzałkami (działają też na telefonie). Pierwsza oferta daje grupie zdjęcie; nowo dodane trafiają na początek.

Ofertę można też dodać, wklejając link do ogłoszenia. Aplikacja szuka potem tego domu na pozostałych portalach:
pewne kopie (OLX wskazujący na Otodom) łączy sama, a podobne pod względem ceny i metrażu pokazuje do potwierdzenia.

## Wyszukiwanie przez Claude (MCP)

Serwer MCP pozwala napisać Claude'owi, czego szukasz, np. „znajdź w Grzędzicach domy do 800 tys., nie do remontu,
z dobrym dojazdem, i dodaj najlepsze do nowej grupy”. Claude korzysta z działającej aplikacji, więc najpierw
uruchom `./start.sh`. Wyszukiwania, grupy i statusy, które utworzy, zobaczysz w przeglądarce.

Claude Code (polecenie wykonaj w folderze projektu):

```bash
claude mcp add --scope user agregator-domow -- "$HOME/.local/opt/node/bin/node" "$PWD/apps/mcp/src/main.ts"
```

Claude Desktop: w Ustawieniach → Developer → Edit Config dopisz serwer z pełnymi ścieżkami i uruchom aplikację
ponownie.

```json
{
  "mcpServers": {
    "agregator-domow": {
      "command": "/pełna/ścieżka/do/node",
      "args": ["/pełna/ścieżka/do/agregator-domow/apps/mcp/src/main.ts"]
    }
  }
}
```

Inny adres aplikacji ustawisz zmienną `AGG_URL`.

- Claude nie ma narzędzi do usuwania. Łączenie dwóch ofert jest nieodwracalne i wymaga Twojego potwierdzenia.
- Opisy ogłoszeń są pobierane po jednym, z zachowaniem przerw między zapytaniami, i pamiętane przez 7 dni.
- To, co Claude odczyta (oferty, opisy, grupy), trafia do niego jak treść zwykłej rozmowy.
