# Agregator ofert domów: projekt wersji 1

Stan na 2026-12-22. Wersja 1 jest zbudowana; różnice względem pierwotnego projektu są w punkcie 11.

## 1. Zakres

**Wersja 1 potrafi:**

1. Wyszukać domy na sprzedaż w Otodom, OLX i Adresowo według jednego zestawu kryteriów.
2. Zapisać wyszukiwanie i odświeżać je ręcznie albo automatycznie, z oznaczeniem nowych ofert.
3. Tworzyć własne grupy i dodawać do nich oferty. Jedna oferta może być w wielu grupach.
4. Pokazać grupę jako karty: główne zdjęcie i nazwa oferty. Kliknięcie otwiera ogłoszenie w portalu.

**Poza wersją 1:** mapa, powiadomienia, konta użytkowników, mieszkania i działki, wyszukiwanie w promieniu, aplikacja mobilna. Punkt 8 pokazuje, gdzie się je dołączy.

**Założenie:** narzędzie działa lokalnie i tylko dla właściciela. Nie udostępnia ofert innym.

## 2. Co zwracają portale

Sprawdzone 2026-12-22 na pojedynczych stronach wyników dla domów w Krakowie, zwykłym zapytaniem HTTP.

| | Otodom | OLX | Adresowo |
|---|---|---|---|
| Skąd dane | JSON `__NEXT_DATA__` w stronie wyników | JSON `__PRERENDERED_STATE__` w stronie wyników | karty HTML `[data-offer-card]` |
| Tytuł, link, zdjęcie, cena, metraż | tak | tak | tak (tytuł składany z miejscowości i ulicy) |
| Liczba pokoi | tak | brak na liście | zwykle |
| Powierzchnia działki | pole puste na liście | tak | czasem w opisie |
| Filtr ceny w adresie | potwierdzony | potwierdzony | nieznany, filtrujemy u siebie |
| Stronicowanie | znana liczba stron | znana liczba stron | link `rel="next"` |

Wnioski, które wpływają na projekt:

- **API OLX (`/api/v1/offers/`) odpowiada 403.** Nie obchodzimy blokady, bo strona wyników zawiera potrzebne dane.
- **OLX i Otodom mocno się pokrywają.** 36 z 41 ofert na sprawdzonej stronie OLX miało w polu `externalUrl` link do Otodom. Duplikaty z tej pary wykryjemy pewnie, bez zgadywania.
- **Portale nie podają wszystkich pól.** Brak danych nie może oznaczać odrzucenia oferty.
- **Końcówki adresów Adresowo są nieprzewidywalne** (`wieliczka-1`, `bochnia-Q`). Nie wolno ich zgadywać.

## 3. Architektura

```
 przeglądarka (React, później telefon)
        │  HTTP/JSON
        ▼
   API  ──►  logika: wyszukiwanie, duplikaty, grupy
                │                    │
                ▼                    ▼
        rejestr źródeł           baza SQLite
     otodom │ olx │ adresowo     + folder ze zdjęciami
```

**Technologie:** TypeScript w całości, Node.js, Fastify (API), SQLite, React + Vite (interfejs). Jeden język i jedna baza w pliku, bez Dockera i osobnego serwera bazy. Wymaga instalacji Node.js, którego nie ma jeszcze na tym komputerze.

```
agregator-domow/
  packages/core/      typy, logika, duplikaty; bez HTTP i bez bazy
  packages/sources/   otodom/ olx/ adresowo/ + rejestr
  apps/server/        API, baza, harmonogram
  apps/web/           interfejs
  data/               baza i zdjęcia (poza gitem)
```

Zasada: interfejs nie wie nic o portalach, a źródła nie wiedzą nic o bazie i grupach.

## 4. Źródła jako wtyczki

```ts
interface Source {
  id: string;                      // "otodom"
  label: string;                   // "Otodom"
  minDelayMs: number;              // przerwa między zapytaniami
  parsePlaceUrl(url: string): PlaceRef | null;
  search(c: Criteria, place: PlaceRef, page: PageToken | null, http: Http): Promise<{
    offers: RawOffer[];
    next: PageToken | null;
  }>;
}
```

Nowy portal to nowy folder i jeden wpis w rejestrze. Identyfikator źródła jest w bazie zwykłym tekstem, więc nie wymaga to migracji.

**Zasady pobierania, wspólne dla wszystkich źródeł:**

- jedno zapytanie naraz na portal, z przerwą co najmniej 3 s i limitem 10 stron na wyszukiwanie,
- tylko strony wyników, bez masowego otwierania ogłoszeń,
- przy 403, 429 lub CAPTCHA źródło zatrzymuje się i pokazuje komunikat; bez proxy, podszywania się i obchodzenia blokad,
- błąd jednego portalu nie przerywa pozostałych,
- każde źródło ma wyłącznik w ustawieniach.

**Regulaminy.** Adresowo wymienia parsowanie botami jako niedozwolone (§3) i zakazuje kopiowania ogłoszeń bez zgody (§7). Źródło jest w projekcie decyzją właściciela. Ryzyko to głównie blokada adresu IP. Otodom i, według znalezionych wersji regulaminu, OLX zakazują agregowania danych w celu udostępniania ich innym. Publiczne udostępnienie narzędzia wymagałoby więc zgody portali.

## 5. Kryteria i miejsca

Kryteria: miejsca (jedno lub więcej), cena od–do, metraż od–do, działka od–do, liczba pokoi od, rynek, tylko bez pośredników.

Portal dostaje filtry, które obsługuje. Potem **wszystkie** kryteria sprawdzamy jeszcze raz u siebie. Oferta bez danego pola zostaje na liście z etykietą „brak danych”, na przykład „działka: brak danych”.

**Miejsca:** każdy portal inaczej zapisuje tę samą lokalizację. Miejsce dodaje się raz, wpisując nazwę (punkt 12). Wklejenie linków z portali zostaje jako opcja zapasowa.

## 6. Dane

| Tabela | Najważniejsze pola |
|---|---|
| `places` | nazwa |
| `place_refs` | miejsce, źródło, identyfikator w portalu |
| `searches` | nazwa, kryteria (JSON), co ile odświeżać |
| `search_runs` | wyszukiwanie, źródło, czas, wynik, błąd |
| `listings` | źródło, id w portalu, link, tytuł, cena, metraż, działka, pokoje, zdjęcie, pierwszy i ostatni raz widziana, `offer_id` |
| `offers` | wspólny „dom” dla ogłoszeń z różnych portali |
| `search_offers` | które wyszukiwanie znalazło ofertę, czy obejrzana |
| `groups` | nazwa, kolejność |
| `group_items` | grupa, oferta, data dodania, zapisana nazwa i zdjęcie |

- **Ogłoszenie i oferta to osobne rzeczy.** Dom wystawiony na OLX i Otodom to dwa ogłoszenia i jedna karta z dwoma linkami. Rozdzielenie ich od początku oszczędza późniejszej migracji.
- **Duplikaty:** automatycznie łączymy tylko pary wskazane linkiem `externalUrl`. Podobieństwa z Adresowo w wersji 1 nie zgadujemy, bo błędne połączenie ukryłoby ofertę.
- **Zapis w grupie jest trwały.** Przy dodaniu kopiujemy nazwę i główne zdjęcie na dysk, więc karta przetrwa usunięcie ogłoszenia. Zdjęć pozostałych ofert nie pobieramy, wyświetlamy je z portalu.

## 7. Interfejs

- **Szukaj:** formularz kryteriów, wyniki jako karty, filtr portalu, sortowanie, stan każdego źródła („Otodom: 42, OLX: 35, Adresowo: błąd”). Na karcie przycisk „Dodaj do grupy” z wyborem lub utworzeniem grupy.
- **Zapisane wyszukiwania:** lista z liczbą nowych ofert i przyciskiem „Odśwież”.
- **Grupy:** lista grup, a w środku siatka kart ze zdjęciem i nazwą. Tworzenie, zmiana nazwy, usuwanie, przenoszenie ofert.
- **Ustawienia:** miejsca, włączanie źródeł, częstotliwość odświeżania.

Układ od początku działa na wąskim ekranie. Automatyczne odświeżanie działa, gdy aplikacja jest uruchomiona, domyślnie co 6 godzin.

**API:** `/api/searches`, `/api/searches/:id/run`, `/api/offers`, `/api/groups`, `/api/groups/:id/items`, `/api/places`, `/api/sources`.

## 8. Późniejsze rozszerzenia

| Rozszerzenie | Co trzeba zrobić | Co już to umożliwia |
|---|---|---|
| Nowy portal | nowy folder w `sources` | wspólny interfejs i rejestr |
| Serwer domowy, dostęp z telefonu | uruchomić na innym urządzeniu, dodać logowanie | osobne API, dane w jednym folderze |
| Aplikacja mobilna | nowy klient tego samego API | brak logiki w interfejsie |
| Powiadomienia | reakcja na nowe oferty po odświeżeniu | `search_offers` wie, co jest nowe |
| Mapa, historia cen | nowe pola i tabela | ogłoszenia mają stałe identyfikatory |

W wersji 1 serwer słucha tylko na `127.0.0.1`. Nie wolno otwierać go na sieć przed dodaniem logowania.

## 9. Kolejność prac

1. Szkielet projektu, baza i interfejs źródła.
2. Trzy źródła z testami na zapisanych, przyciętych stronach.
3. Wyszukiwanie, filtrowanie i łączenie duplikatów.
4. Ekran wyszukiwania.
5. Grupy z trwałym zapisem nazwy i zdjęcia.
6. Zapisane wyszukiwania i automatyczne odświeżanie.

**Gotowe, gdy:** jedno wyszukiwanie zwraca oferty z trzech portali, awaria jednego nie psuje reszty, dom z OLX i Otodom widać raz, a oferta dodana do grupy zachowuje nazwę i zdjęcie po ponownym uruchomieniu aplikacji.

## 10. Do sprawdzenia w trakcie

- Dokładne nazwy filtrów metrażu, działki i pokoi w Otodom oraz rynku i sprzedawcy w OLX.
- Czy Adresowo ma filtry ceny w adresie. Jeśli tak, pobierzemy mniej stron.
- Limit 10 stron może uciąć wyniki w dużych miastach. Aplikacja ma to wtedy wyraźnie pokazać.

## 11. Wyszło w praktyce

- Limit 10 stron działa na portal **i miejsce**, żeby kilka miejsc nie obcinało się nawzajem.
- Liczbę pokoi w Otodom filtrujemy u siebie, nie w adresie.
- Powierzchni działki z opisów Adresowo nie czytamy, bo błędny odczyt ukryłby ofertę.
- Baza to wbudowany `node:sqlite` (Node.js 26), bez bibliotek kompilowanych.
- Test na żywo (domy w Krakowie do 1,2 mln zł): 121 pasujących ofert, 21 połączonych par OLX i Otodom.
- Zostało 12 grup ofert z różnych portali o tej samej cenie i metrażu. To prawdopodobne duplikaty,
  głównie z Adresowo, których wersja 1 świadomie nie łączy.

## 12. Wyszukiwanie miejsca po nazwie

- **Źródła list:** mapy stron Otodom i OLX oraz 16 stron województw Adresowo. Autouzupełniania portali nie
  używamy, bo leży w ścieżkach zamkniętych w `robots.txt`.
- **Łączenie:** Otodom daje pełną hierarchię i jest szkieletem. OLX i Adresowo dołączamy tylko przy jednoznacznym
  dopasowaniu województwa i powiatu; inaczej są osobną pozycją.
- **Pokrycie:** małych wsi może brakować w części portali. Adresowo ma strony tylko dla miejsc z ogłoszeniami.
- Nowy portal bez publicznej listy miejsc działa dalej przez wklejony link.
- **Niepełne listy Adresowo:** strony województw i powiatów pokazują tylko część miejscowości. Dla brakującej
  aplikacja otwiera `/domy/<nazwa>/` i przyjmuje adres tylko wtedy, gdy nawigacja strony wskazuje to samo
  województwo i powiat. Adresów z przyrostkiem szuka na liście powiatu. Na jedno wyszukanie sprawdza
  najwyżej 6 miejscowości.
