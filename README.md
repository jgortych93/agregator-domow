# Agregator domów

> Ten projekt to vibe coding z Claude.

Lokalna aplikacja do przeszukiwania ofert domów na sprzedaż w Otodom, OLX, Gratce i Adresowo, z własnymi grupami ofert.
Projekt i decyzje: [PROJEKT.md](PROJEKT.md).

## Jak to wygląda

Zrzuty pochodzą z osobnej instancji z domami z okolic Poznania. Statusy, notatki i zmiany są na nich przykładowe, a treść ogłoszeń i zdjęcia należą do ich autorów.

Wyniki wyszukiwania: oferty z trzech portali, ten sam dom na jednym kafelku, statusy i notatki.

![Wyniki wyszukiwania z kafelkami ofert](docs/screeny/wyniki.png)

Grupa ofert: podgrupy, własna kolejność, dodawanie ogłoszenia z linku i mapa z kropkami.

![Grupa „Do obejrzenia” z mapą](docs/screeny/grupa.png)

Strona oferty z położeniem i opisem:

![Oferta z mapą](docs/screeny/oferta.png)

Formularz wyszukiwania:

![Formularz z kryteriami wyszukiwania](docs/screeny/szukaj.png)

Dzwoneczek ze zmianami w zapisanych ofertach:

![Lista zmian pod dzwoneczkiem](docs/screeny/powiadomienia.png)

## Uruchomienie

```bash
./start.sh
```

Potem otwórz <http://localhost:8787>. Wymaga Node.js 24 lub nowszego (`~/.local/opt/node` albo w `PATH`).

### Aplikacja na macOS

Zamiast terminala można używać ikony. Zbuduj ją raz (potrzebne narzędzia Xcode):

```bash
scripts/build-app.sh
```

W katalogu projektu powstanie „Agregator domów.app”; można ją przeciągnąć do Docka. Kliknięcie uruchamia serwer i
otwiera stronę w domyślnej przeglądarce, a zamknięcie aplikacji (⌘Q albo „Zakończ” w Docku) zatrzymuje serwer.
Serwera włączonego wcześniej przez `./start.sh` aplikacja nie zatrzymuje. Log jest w `data/serwer.log`. Po
przeniesieniu katalogu projektu aplikację trzeba zbudować od nowa.

## Pierwsze kroki

1. Dodaj miejsce: wpisz nazwę miejscowości, gminy lub powiatu i wybierz pozycję z listy. Za pierwszym razem
   pobieranie list z portali trwa około minuty; potem są trzymane w bazie przez 30 dni.
   Gdy miejsca brakuje, wklej link do listy domów prosto z portalu.
2. Ustaw kryteria i kliknij „Szukaj”. W „Serwisach” możesz zawęzić wyszukiwanie do wybranych portali (domyślnie
   wszystkie). „Promień od miejsca” dodaje 5, 10, 20 lub 50 km (zobacz [Promień](#promień)).
3. Przyciskiem „Dodaj do grupy” zapisuj ciekawe oferty.

### Tryb ciemny

Strona i aplikacja iOS domyślnie mają motyw taki jak system. W „Ustawieniach” można na stałe wybrać jasny albo
ciemny; wybór zapamiętuje każda przeglądarka i każde urządzenie osobno.

### Przeglądanie po kolei

Zamiast listy można dostać oferty z grupy jedna po drugiej: „Przeglądaj po kolei” w otwartej grupie albo od razu na
liście grup (na iOS niebieski przycisk ▶). Każda oferta zajmuje cały ekran, z opisem, mapą i zmianami od ostatniego
sprawdzenia; tu też ustawia się status i notatkę, usuwa ofertę z grupy albo przenosi ją do innej. Na końcu jest
krótkie podsumowanie. W przeglądarce działają strzałki ← i →. Oferty z podgrup przegląda się osobno, w nich.

### Łączenie ofert ręcznie

Gdy ten sam dom widać jako dwie oferty, kliknij przy jednej „Połącz z inną…”, a przy drugiej „To ten sam dom” i
potwierdź. Druga może być w innej grupie, w wynikach wyszukiwania albo na swojej stronie. Na iOS przesuń wiersz
oferty w prawo (albo przytrzymaj go) lub użyj przycisku na ekranie oferty. Zostają grupy, notatki i ogłoszenia
z obu. Gdy obie były w tej samej grupie, zostaje karta pierwszej, a gdy obie miały status, jej status. Połączenia
nie da się cofnąć.

### Mapa w grupie

Mapę przybliża się kółkiem myszy albo gładzikiem, gdy kursor jest nad nią. Po najechaniu na kafelek albo wiersz oferty jej kropka na mapie się powiększa i dostaje żółtą obwódkę.

### Podgrupy

Grupę można włożyć w inną grupę jak folder w folder, dowolnie głęboko; każda może też mieć własne oferty. Podgrupę
tworzy się w otwartej grupie, a całą grupę z zawartością przenosi się listą obok jej nazwy (w iOS menu z ikoną
folderu). Wystarczy też przeciągnąć grupę na inną (na iOS po przytrzymaniu); w przeglądarce przeciągnięcie
podgrupy na nazwę nad tytułem wyjmuje ją poziom wyżej. Usunięcie grupy nie usuwa jej podgrup: przechodzą poziom wyżej. Szukanie w grupie obejmuje też podgrupy.

### Szukanie w grupach

W „Grupach” jest pole szukania po nazwie i miejscowości: na liście grup przeszukuje wszystkie naraz, a w otwartej
grupie tylko ją (mapa pokazuje wtedy same pasujące). Wielkość liter i polskie znaki nie mają znaczenia. Lokalizacja
zawiera zwykle gminę i powiat, więc „Stargard” znajdzie też wsie z gminy i powiatu stargardzkiego.

### Promień

**Gratka nie obsługuje promienia.** Przy przeszukiwaniu zbiorczym pokazuje oferty tylko z samych wybranych miejsc:
odfiltruj ją sam albo odznacz w „Serwisach”. Aplikacja przypomina o tym w formularzu, przy wynikach i przez MCP.

Otodom, OLX i Adresowo liczą promień od miejscowości. Adresowo pomija go dla powiatów i gmin, o czym też jest
informacja przy wynikach.

### Gratka

- Miejsca zapisane przed dodaniem Gratki dostają ją same przy najbliższym wyszukiwaniu, o ile portal ma dokładnie to
  samo miejsce.
- Filtry w adresie portal zamyka dla automatów (poza rynkiem, który ma osobne listy), więc kryteria sprawdza
  aplikacja. Z jednego miejsca pobiera najwyżej 10 stron.
- Lista wyników nie podaje powierzchni działki. Zna ją dopiero strona ogłoszenia, czytana dla ofert w grupach.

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
ofert (Adresowo zakazuje botów wprost, a Gratka zautomatyzowanego pobierania danych do celów komercyjnych). Aplikacja pyta rzadko, przy odmowie się zatrzymuje i nie obchodzi blokad.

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

### Zmiany w zapisanych ofertach

Po otwarciu aplikacji serwer sprawdza strony ogłoszeń zapisanych w grupach: cenę, tytuł, metraż, działkę, pokoje,
lokalizację, opis, zdjęcie główne i to, czy ogłoszenie nadal istnieje. Karta pokazuje aktualne dane i to, co się
zmieniło. Dzwoneczek (w przeglądarce w górnym menu, na iOS u góry ekranu) liczy nieprzeczytane zmiany i pokazuje ich
listę, dopóki nie oznaczysz ich jako przeczytane.
Pozycja na liście otwiera ofertę; powiadomienie o jednej ofercie otwiera ją od razu, o kilku pokazuje listę.

- Pierwsze sprawdzenie porównuje cenę z kartą. Pozostałe pola porównujemy od drugiego sprawdzenia.
- To samo ogłoszenie pytamy najwyżej raz na godzinę, po jednym zapytaniu do portalu naraz.
- Powiadomienia (w przeglądarce po „Włącz powiadomienia”, na iOS po zgodzie) przychodzą tylko wtedy, gdy aplikacja
  jest otwarta. Przy zamkniętej nic nie sprawdza zmian.
- „Usunięte” oznacza, że portal odpowiedział, że strony nie ma (404 lub 410).

### Usunięte ogłoszenia

Ogłoszenie usunięte z portalu aplikacja obserwuje przez 30 dni, raz dziennie:

- sprawdza, czy wróciło pod tym samym adresem,
- szuka tego samego domu pod nowym: w tej samej miejscowości, z prawie takim samym metrażem i działką. Cena może
  być niższa o dowolną kwotę, a wyższa najwyżej o 10%,
- znalezione ogłoszenia pokazuje na karcie jako propozycje („To ten dom” / „To nie to”). Po potwierdzeniu karta
  zachowuje status, notatkę i miejsce w grupie, a dalej śledzi nowe ogłoszenie.

Po 30 dniach przestaje sprawdzać, do czasu kliknięcia „Obserwuj kolejne 30 dni”. Niczego sama nie usuwa. Dotyczy to
ofert zapisanych w grupach i działa tylko przy otwartej aplikacji.

### Mapa

Po kliknięciu w ofertę widać jej położenie, a w grupie mapę z kropkami wszystkich jej ofert. Kropka ma kolor statusu;
oferty z tego samego miejsca dzielą jedną kropkę z liczbą.

- Położenie pochodzi ze strony ogłoszenia i bywa przybliżone. Gdy brakuje ulicy, punkt oznacza miejscowość.
- Gdy ogłoszenie zniknęło, zanim je sprawdziliśmy, punkt bierzemy z innych ofert z tej samej miejscowości.
- W przeglądarce to mapa OpenStreetMap, więc przeglądarka pobiera kafelki oglądanego obszaru z
  `tile.openstreetmap.org`. Na iOS to Mapy Apple.

## Wyszukiwanie przez asystenta AI (MCP)

Serwer MCP pozwala napisać asystentowi, czego szukasz, np. „znajdź w Grzędzicach domy do 800 tys., nie do remontu,
i dodaj najlepsze do nowej grupy”. Nie jest związany z jednym narzędziem: zadziała w każdym kliencie MCP, który
uruchamia lokalne serwery przez stdio. Asystent korzysta z działającej aplikacji, więc najpierw uruchom `./start.sh`.

W kliencie podaj jedno polecenie, bez argumentów: **pełną ścieżkę do `mcp.sh`** z tego repozytorium. Inny adres
aplikacji ustawisz zmienną środowiskową `AGG_URL`.

**Claude Code** (w folderze projektu):

```bash
claude mcp add --scope user agregator-domow -- "$PWD/mcp.sh"
```

**Claude Desktop** (Ustawienia → Developer → Edit Config), **Cursor** (`~/.cursor/mcp.json`) i **Gemini CLI**
(`~/.gemini/settings.json`):

```json
{
  "mcpServers": {
    "agregator-domow": { "command": "/pełna/ścieżka/do/agregator-domow/mcp.sh" }
  }
}
```

**Codex CLI i aplikacja ChatGPT na komputerze** (`~/.codex/config.toml`):

```toml
[mcp_servers.agregator-domow]
command = "/pełna/ścieżka/do/agregator-domow/mcp.sh"
```

**VS Code** (`.vscode/mcp.json` albo konfiguracja użytkownika):

```json
{
  "servers": {
    "agregator-domow": { "type": "stdio", "command": "/pełna/ścieżka/do/agregator-domow/mcp.sh" }
  }
}
```

Po zmianie konfiguracji uruchom klienta ponownie. Wersje przeglądarkowe i telefoniczne asystentów nie uruchomią
lokalnego serwera.

- Nie ma narzędzi do usuwania. Łączenie dwóch ofert jest nieodwracalne: serwer każe modelowi najpierw zapytać,
  ale sam tego nie wymusi, więc nie włączaj dla `merge_offers` automatycznego zatwierdzania.
- Narzędzia odpowiadają w około 45 s. Gdy praca trwa dłużej, mówią, żeby wywołać je ponownie.
- Opisy ogłoszeń są pobierane po jednym, z zachowaniem przerw między zapytaniami, i pamiętane przez 7 dni.
- To, co asystent odczyta (oferty, opisy, grupy, notatki), trafia do dostawcy modelu, którego używasz.

## Aplikacja na iOS

Natywna aplikacja (SwiftUI, iOS 18 i nowszy) w `apps/ios`. Sama niczego nie pobiera z portali: łączy się z działającą
aplikacją serwera, więc najpierw uruchom `./start.sh`.

Potrzebny jest Xcode. Otwórz `apps/ios/AgregatorDomow.xcodeproj`, wybierz symulator iPhone'a i naciśnij ▶.
W symulatorze domyślny adres serwera `http://127.0.0.1:8787` działa od razu.

W aplikacji są: wyszukiwania i ich wyniki, nowe wyszukiwanie z zapisanych miejsc, statusy, notatki, opisy ogłoszeń,
grupy z kolejnością, przeglądaniem po kolei i dodawaniem z linku. Dodawanie miejsc, ustawienia portali oraz usuwanie grup i wyszukiwań
zostają w przeglądarce.

<p>
  <img src="docs/screeny/ios-start.png" width="260" alt="Ekran wyszukiwań z dzwoneczkiem i licznikiem zmian">
  <img src="docs/screeny/ios-zmiany.png" width="260" alt="Lista zmian w zapisanych ofertach">
  <img src="docs/screeny/ios-grupa.png" width="260" alt="Grupa ofert z podgrupą, mapą i notatkami">
  <img src="docs/screeny/ios-oferta.png" width="260" alt="Oferta z położeniem na mapie">
</p>

Zrzuty z symulatora, na zmyślonych ofertach.

**Na prawdziwym telefonie jeszcze nie zadziała:** serwer przyjmuje tylko połączenia z tego samego komputera i nie ma
logowania. Trzeba to zmienić razem z wyborem miejsca, w którym serwer będzie działał.

