# LiczMiCzas v2 – instrukcja użytkownika

LiczMiCzas to wtyczka do Chrome, która liczy czas Twojego dnia pracy: nad jakimi taskami pracowałeś, ile trwały przerwy,
scrum i sprawy „inne”, czy wyrobiłeś obligo i ile masz nadgodzin. Jest połączona z **Azure DevOps Boards** – pobiera
User Story i Twoje taski z bieżącego sprintu, a zanotowany czas wysyła do pola **Completed Work** jednym kliknięciem.

Wszystkie zrzuty w tej instrukcji pochodzą z przykładowych danych (środa 28.10.2026, godzina 13:40, Sprint 23). Stan na 28.10.2026.

## Spis treści

1. [Instalacja i pierwsze uruchomienie](#1-instalacja-i-pierwsze-uruchomienie)
2. [Ekran główny w skrócie](#2-ekran-główny-w-skrócie)
3. [Dzień pracy: start, przerwa, koniec](#3-dzień-pracy-start-przerwa-koniec)
4. [Rejestrowanie zadań – formularz „Zadanie”](#4-rejestrowanie-zadań--formularz-zadanie)
5. [Oś czasu – karty wpisów](#5-oś-czasu--karty-wpisów)
6. [Typy zadań i grupy czasu](#6-typy-zadań-i-grupy-czasu)
7. [Zakładka UserStory](#7-zakładka-userstory)
8. [Synchronizacja z Azure DevOps](#8-synchronizacja-z-azure-devops)
9. [Aktywność i wykres dnia](#9-aktywność-i-wykres-dnia)
10. [Podsumowanie dnia](#10-podsumowanie-dnia)
11. [Podsumowanie miesiąca i dni wolne](#11-podsumowanie-miesiąca-i-dni-wolne)
12. [Bilans godzin](#12-bilans-godzin)
13. [Eksport: CSV, Azure, kopia JSON](#13-eksport-csv-azure-kopia-json)
14. [Ustawienia](#14-ustawienia)
15. [Twoje dane i auto-zapis do pliku](#15-twoje-dane-i-auto-zapis-do-pliku)
16. [Jak liczony jest czas – przykłady](#16-jak-liczony-jest-czas--przykłady)
17. [Wskazówki, skróty i rozwiązywanie problemów](#17-wskazówki-skróty-i-rozwiązywanie-problemów)

---

## 1. Instalacja i pierwsze uruchomienie

### Instalacja

1. Otwórz w Chrome adres `chrome://extensions` i włącz przełącznik **Tryb dewelopera** (prawy górny róg).
2. Kliknij **Załaduj rozpakowane** i wskaż folder `LiczMiCzasV2`.
3. Kliknij ikonę wtyczki (niebieski zegar) na pasku Chrome – aplikacja otworzy się w osobnej karcie. Kolejne kliknięcie
   przełącza na tę kartę, zamiast otwierać nową.

> Po aktualizacji plików wtyczki kliknij ikonę odświeżania przy LiczMiCzas na stronie `chrome://extensions`, a potem
> przeładuj kartę aplikacji.

### Okienko auto-zapisu na starcie

![Okienko „Auto-zapis do pliku JSON” przy starcie aplikacji](img/01-autozapis-start.png)

Dane aplikacji są przechowywane w przeglądarce. Jeśli Twoja organizacja czyści dane przeglądarki (np. codziennie),
**bez pliku auto-zapisu stracisz historię**. Dlatego przy starcie, dopóki auto-zapis nie działa, pojawia się to okienko:

- **Utwórz nowy…** – wybierasz miejsce i nazwę pliku (np. `liczmiczas-dane.json` w Dokumentach). Od teraz każda zmiana
  danych jest automatycznie zapisywana do tego pliku. Wybierz to przy pierwszym uruchomieniu.
- **Wczytaj istniejący…** – wskazujesz plik, który już masz. Jego zawartość **zastępuje** dane w aplikacji, a plik od razu
  staje się plikiem auto-zapisu. Tego używasz po wyczyszczeniu przeglądarki – dwa kliknięcia i cała historia wraca.
- **Później** – zamyka okienko do następnego uruchomienia.

Po restarcie przeglądarki Chrome może poprosić o ponowną zgodę na zapis do pliku – wtedy okienko ma przycisk **Zezwól**.
W dymku Chrome możesz zaznaczyć „Zezwalaj przy każdej wizycie”, a pytanie przestanie się pojawiać.

> „Utwórz nowy…” **nigdy nie nadpisze** pliku, który już zawiera dane LiczMiCzas. Jeśli przez pomyłkę wskażesz taki plik,
> aplikacja zaproponuje jego wczytanie, a „Anuluj” zostawi plik nietknięty.

Więcej o danych: [rozdział 15](#15-twoje-dane-i-auto-zapis-do-pliku).

### Połączenie z Azure DevOps

Otwórz **Ustawienia** (zębatka w prawym górnym rogu) i w sekcji **Azure DevOps (logowanie SSO)** wpisz:

| Pole | Przykład | Uwagi |
|---|---|---|
| Adres organizacji albo projektu | `https://dev.azure.com/firma/Projekt` | może być od razu z nazwą projektu |
| Projekt | `Projekt` | puste = projekt z adresu |
| Zespół | `Zespół Integracji` | puste = domyślny zespół projektu; sprinty należą do zespołu |

Kliknij **Sprawdź połączenie** – zobaczysz, jako kto jesteś zalogowany i ile sprintów ma zespół.

Wtyczka **nie potrzebuje hasła ani tokenu**: korzysta z Twojego zalogowania do Azure DevOps w tej samej przeglądarce (SSO).
Wystarczy, że jesteś zalogowany do Azure Boards w tym profilu Chrome.

---

## 2. Ekran główny w skrócie

![Ekran główny – zakładka Taski](img/02-widok-glowny.png)

Ekran ma dwie kolumny:

- **Lewa kolumna** – zakładki **Taski** (formularz „Zadanie” i oś czasu dnia) oraz **UserStory** (historyjki sprintu z ich
  taskami).
- **Prawa kolumna** – panel **Dzień pracy** z licznikiem i kafelkami, wykres **Aktywność**, **Podsumowanie dnia**,
  **Podsumowanie miesiąca** i **Bilans godzin**.

### Górna belka

![Górna belka aplikacji](img/03-gorna-belka.png)

Od lewej:

- **Iteration** – wybór sprintu. Możesz wpisać fragment nazwy, żeby zawęzić listę; strzałki ↑ ↓ i Enter wybierają, Esc
  zamyka. Widać sprint bieżący i zakończone.
- **Pobierz** (strzałka w dół) – pobiera z Azure sprinty, User Story i Twoje taski. Robi się to też samo przy starcie
  i po zmianie sprintu.
- **Samolocik z licznikiem** – wysyła do Azure wszystkie niezsynchronizowane taski (liczba w kółku mówi, ile ich jest).
  Szczegóły w [rozdziale 8](#8-synchronizacja-z-azure-devops).
- **Data i zegar**, **Ustawienia** (zębatka) i **przełącznik motywu** (słońce / księżyc).

### Motyw jasny

Domyślny jest motyw ciemny. Przycisk ze słońcem przełącza na jasny – wybór jest zapamiętywany.

![Aplikacja w motywie jasnym](img/27-motyw-jasny.png)

### Kolory kart

Lewy brzeg każdej karty mówi, czego dotyczy wpis – tak jak na Azure Boards:

| Kolor | Znaczenie |
|---|---|
| żółty | praca (Task) |
| fioletowy | scrum |
| morski | inne (np. lekarz) |
| szary | przerwa |
| niebieska ramka | wpis, który właśnie trwa |
| czerwonawe tło | przekroczona estymata |

---

## 3. Dzień pracy: start, przerwa, koniec

![Panel Dzień pracy](img/14-dzien-pracy.png)

Panel **Dzień pracy** to licznik całej Twojej obecności w pracy. Nad licznikiem widać, ile pracy już masz i ile brakuje
do obliga (na zrzucie: „praca 4:20 / 6:00 · do obliga 1:40”).

**Typowy dzień:**

1. Rano klikasz **Rozpocznij pracę** – licznik startuje od 0:00:00. Dopóki nie zaczniesz zadania, czas liczy się jako
   **przerwa**. (Jeśli od razu wystartujesz zadanie, dzień rozpocznie się sam.)
2. Rozpoczynasz zadanie w formularzu „Zadanie” albo przyciskiem **Wznów** na karcie – od tej chwili liczy się czas zadania.
3. Wychodzisz na kawę – klikasz żółty przycisk **Przerwa**. Zadanie zostaje zamknięte i zaczyna się wpis przerwy.
4. Wracasz – ten sam przycisk zmienia się w zielony **Wznów ostatnie zadanie** i dolicza czas do zadania, nad którym
   pracowałeś przed przerwą (dymek podpowiada, które to).
5. Na koniec dnia klikasz **Zakończ pracę** – wszystko się zatrzymuje. Czas po zakończeniu nie jest liczony wcale.
6. Jeśli jednak wracasz do pracy tego samego dnia – **Wznów pracę**.

**Kafelki:**

- **Zadania (praca)** – czas zadań typu praca w porównaniu z obligiem (domyślnie 6:00 = 8 h dnia − 2 h przerwy).
- **Inne + scrum** – wspólna pula na scrum, sprawy inne i przerwy, w porównaniu z limitem (domyślnie 2:00).
- **Nadgodziny** i **Czas do odpracowania** – pojawiają się tylko wtedy, gdy mają wartość większą od zera.

**Dzień wolny** – zanim rozpoczniesz pracę, przy przycisku startu jest strzałka **▾**, która pozwala oznaczyć dzisiejszy
dzień jako urlop, święto albo L4. Dni wolne wstecz i z wyprzedzeniem oznaczasz w
[Podsumowaniu miesiąca](#11-podsumowanie-miesiąca-i-dni-wolne).

> Zapomniałeś kliknąć „Zakończ pracę”? Dzień zostanie zamknięty sam o północy (albo przy następnym uruchomieniu) o Twojej
> zwykłej godzinie końca pracy z ustawień. Trwające wtedy zadanie dostaje czerwony znacznik „zamknięty automatycznie” –
> popraw godzinę końca, a znacznik zniknie.

---

## 4. Rejestrowanie zadań – formularz „Zadanie”

![Formularz Zadanie](img/04-formularz.png)

Formularz jest w zakładce **Taski**, nad osią czasu.

| Pole | Co wpisać |
|---|---|
| **Task (Azure)** | numer taska z Azure, np. `7011` (opcjonalnie) |
| **Tytuł zadania** | opis, np. `Parser pliku parametrów` |
| **Typ** | rodzaj pracy: zadanie, scrum, inne, przerwa, utrzymanie środowisk… ([rozdział 6](#6-typy-zadań-i-grupy-czasu)) |
| **Estymata (czas)** | planowany czas, np. `1:30` albo `1.5` (zamieni się na 1:30) |

Wymagany jest numer **albo** tytuł. Kliknij **▶ Rozpocznij** – wpis trafia na oś czasu i od razu liczy czas (bieżąca
przerwa się zamyka).

### Podpowiedzi zadań

![Podpowiedzi pod polem tytułu](img/04b-formularz-podpowiedzi.png)

Nie musisz wpisywać zadania od nowa każdego dnia. Zacznij pisać tytuł albo numer – pod polem pojawi się lista pasujących
zadań, nad którymi już pracowałeś (także pobranych z Azure). Kliknięcie albo Enter wypełnia numer, tytuł, typ i estymatę.

**Przykład:** wpisujesz `par` → wybierasz „#7011 Parser pliku parametrów” → **Rozpocznij**.

### Estymata z godzin „od – do”

![Okienko wyliczania estymaty](img/05-estymata-od-do.png)

Ikona zegara obok pola **Estymata** otwiera okienko, w którym podajesz godzinę od i do, a aplikacja wylicza czas:

- `8:00`–`16:30` → `8:30`
- `22:00`–`02:00` → `4:00` (przez północ)

Są tam też gotowe wartości (0:30 … 8:00). Estymatę zawsze możesz też wpisać ręcznie.

### Nowy task pod User Story („Wskaż User Story”)

![Formularz z włączonym przełącznikiem Wskaż User Story](img/06-formularz-user-story.png)

Gdy zaczynasz pracę, której jeszcze nie ma w Azure, włącz przełącznik **Wskaż User Story**:

1. W polu **User Story (nr)** albo **User Story (tytuł)** wpisz fragment numeru albo tytułu i wybierz historyjkę z listy
   (numer, tytuł, stan, Story Points, osoba).
2. Wpisz tytuł nowego taska (pole numeru Task znika – numer nada Azure przy wysyłce).
3. **Rozpocznij**.

Przełącznik **Moje UserStory** (domyślnie włączony) zawęża listę do historyjek przypisanych do Ciebie. Wyłącz go, żeby
widzieć wszystkie historyjki sprintu. Wybrana historyjka w stanie New dostaje automatycznie stan Active.

Task utworzony w ten sposób ma na karcie etykietę **Brak ID Azure** – po wysyłce do Azure dostanie numer.

### Wpis z przeszłości („Określ czas trwania”)

![Formularz z włączonym przełącznikiem Określ czas trwania](img/07-formularz-czas-trwania.png)

Zapomniałeś włączyć licznik? Włącz przełącznik **Określ czas trwania** – pojawią się pola **Dzień**, **Od** i **Do**:

- **Od + Do** – dopisuje zakończony wpis wstecz (przycisk zmienia się na **＋ Dodaj wpis**).
  Przykład: `Przegląd kodu – import`, Od `07:00`, Do `07:45`.
- **Samo Od** (puste Do) – zadanie trwa od podanej godziny do teraz. Przykład: zacząłeś o 10:15, a licznik włączasz o 10:40.
- **Wcześniejszy dzień** – dopisuje wpis do tamtego dnia (wtedy godzina Do jest wymagana).

Przerwy w tym czasie są automatycznie przycinane lub dzielone, a jeśli wpis nachodzi na inne zadanie, aplikacja zapyta, czy
je przyciąć. Godzin w przyszłości aplikacja nie przyjmie.

Przycisk **Anuluj** w nagłówku formularza czyści wszystkie pola i przełączniki.

---

## 5. Oś czasu – karty wpisów

![Oś czasu dnia](img/08-os-czasu.png)

Pod formularzem jest lista wpisów dnia – najnowsze na górze. Każde rozpoczęcie, zakończenie i wznowienie pracy ma własny
znacznik z godziną (np. „Rozpoczęto pracę 08:00” na dole).

**Nawigacja po dniach:** ◀ ▶ zmieniają dzień, ikona kalendarza otwiera wybór daty, **Dziś** wraca do dzisiaj. Na innym
dniu działa wszystko to samo co na dzisiejszym (edycja, komentarze, usuwanie).

**Filtr** nad listą zawęża wpisy po numerze Azure albo tytule.

### Karta zadania

![Karta trwającego zadania](img/09-karta-wpisu.png)

- **Lewa kolumna** – godziny wpisu i czas trwania. Po ukośniku ten sam czas w godzinach dziesiętnych, tak jak w Azure
  (`00:35:11 / 0.59`).
- **Etykiety** – typ, „Brak ID Azure” (task bez numeru), „Closed”, a także User Story, do której należy task.
- **Szczegóły** (strzałka ⌄) – rozwija linię `Estymata: 06:00 · Dziś: 02:05 · Łącznie: 05:05 · Tagi: backend`.
  **Łącznie** = czas już zanotowany w Azure + czas lokalny jeszcze niewysłany; **Tagi** to tagi taska z Azure (jeśli ma).
- **Komentarz** – pole pod tytułem; komentarze trafiają do podsumowania dnia. Enter zatwierdza, Shift+Enter dodaje nową linię.

**Przyciski karty (od prawej):**

| Przycisk | Działanie |
|---|---|
| **Zatrzymaj** (czerwony) | kończy trwające zadanie – czas leci dalej jako przerwa |
| **Wznów** (zielony) | nowy wpis tego samego zadania – liczy dalej |
| **Wróć** (niebieski) | przy zamkniętym zadaniu: przywraca je (Active) i od razu wznawia |
| ✎ | edycja wpisu |
| kosz | usuwa wpis |
| ⌄ | pokaż / ukryj szczegóły czasu |
| ✕ | zamyka zadanie (stan Closed) |
| paczka z plusem | pojawia się tylko przy tasku usuniętym z wysyłki do Azure – przywraca go do wysyłki ([rozdział 8](#usuwanie-tasków-z-wysyłki)) |

„Wznów”, „Wróć” i ✕ są tylko na ostatnim wpisie danego zadania w dniu. „Wznów” z innego dnia zawsze zakłada wpis **dziś**.

**Edycja w miejscu:** kliknij tytuł albo godziny na karcie („10:00 – 11:20”), żeby od razu je poprawić. Enter zapisuje,
Esc anuluje.

### Karta przerwy i „Przypisz Task”

![Karta przerwy](img/10-karta-przerwy.png)

Czas bez zadania to przerwa. Jeśli się okaże, że to była jednak praca, kliknij **Przypisz Task**:

![Okno Przypisz Task do przerwy](img/12-przypisz-task.png)

- Podaj zadanie: wpisz je albo kliknij lupę przy polu **Task (Azure)** i wybierz z listy.
- **Zadanie trwa od** – zostaw godzinę początku przerwy, żeby cała przerwa stała się zadaniem. Późniejsza godzina dzieli
  wpis: do niej zostaje przerwa, od niej liczy się zadanie.

**Przykład:** przerwa 12:45–13:05, a od 12:50 rozmawiałeś z klientem o tasku #7012 → wybierz #7012, „Zadanie trwa od” `12:50`.
Wynik: przerwa 12:45–12:50 i zadanie #7012 12:50–13:05.

### Edycja wpisu

![Okno Edytuj wpis zadania](img/11-edycja-wpisu.png)

Ołówek ✎ otwiera okno, w którym zmienisz:

- numer Task, tytuł, typ i estymatę – **dla wszystkich wpisów tego zadania**,
- **User Story** (rodzica w Azure) – pole z wyszukiwarką: wpisz numer albo fragment tytułu; puste = bez historyjki,
- godziny początku i końca tego wpisu (puste „Koniec” przy trwającym wpisie = wpis dalej trwa),
- komentarz.

Godziny wpisujesz z klawiatury (`930`, `9:30`, `9.30`, samo `9` = 09:00) albo wybierasz z siatki pod ikoną zegara
(wszystkie godziny i minuty widoczne naraz). Strzałki ↑ ↓ zmieniają o minutę, z Shift o 5 minut.

### Edycja godziny rozpoczęcia, zakończenia, wznowienia pracy

![Okno zmiany godziny zdarzenia](img/13-edycja-zdarzenia.png)

Ołówek przy znaczniku „Rozpoczęto pracę” (oraz „Zakończono” / „Wznowiono”) zmienia jego godzinę. Razem ze zdarzeniem
przesuwa się krawędź sąsiedniego wpisu – np. „Rozpoczęto pracę” 10:00 → 07:00 wydłuża pierwszy wpis o 3 godziny.

Przypadkowe „Zakończono pracę” / „Wznowiono pracę” usuniesz przyciskiem **Usuń** w tym samym oknie.

### Nakładające się wpisy

Dwa wpisy nie mogą trwać w tym samym czasie (te same minuty liczyłyby się podwójnie). Przy edycji aplikacja zapyta, czy
przyciąć sąsiedni wpis. Jeśli nakładki są już w danych, nad listą pojawia się żółty pasek z przyciskiem **Napraw**.

---

## 6. Typy zadań i grupy czasu

Każdy typ zadania należy do jednej z czterech **grup czasu** – od grupy zależy, jak liczony jest czas:

| Grupa | Przykładowe typy | Jak się liczy |
|---|---|---|
| **praca** | zadanie, utrzymanie środowisk, IT Risk, organizacyjne | schodzi z obliga pracy (6:00); **tylko ona trafia do Azure** |
| **scrum** | scrum (daily, planowanie, refinement) | schodzi z puli przerwy (2:00) |
| **inne** | inne (lekarz, urząd, sprawy prywatne) | schodzi z puli przerwy, w podsumowaniach pokazywane osobno |
| **przerwa** | przerwa (np. lunch) | liczy się jak zwykła przerwa, ale ma własną kartę i nazwę |

**Przykład:** Daily 15 minut wpisz jako typ **scrum** – nie zmniejszy czasu pracy, zmieści się w puli 2:00 i nie zostanie
wysłany do Azure.

Listę typów zmienisz w **Ustawieniach → Typy zadań**: dodasz własny typ (np. „wsparcie produkcji” w grupie praca), zmienisz
nazwę albo grupę. Zmiana typu działa na wszystkie jego zadania, także z poprzednich dni. Usunięcie typu nie kasuje czasu –
zadania zostają w swojej grupie.

---

## 7. Zakładka UserStory

![Zakładka UserStory](img/20-userstory.png)

Zakładka **UserStory** pokazuje kafle wszystkich User Story z wybranego sprintu, a w każdym kaflu – taski tej historyjki.
To najwygodniejszy widok do pracy w sprincie. Pokazuje zawsze dzień dzisiejszy.

### Kafel historyjki

![Kafel User Story z taskami](img/21-kafel-user-story.png)

Nagłówek kafla:

- **numer** (link do Azure) i **tytuł**, **stan** w Azure,
- **Estymata** – Story Points z Azure pokazane jako czas: `8` SP → **08:00**, `13.5` SP → **13:30** (w Azure pole zostaje
  Story Points; oryginalną liczbę SP widać w dymku). Historyjka bez SP pokazuje sumę estymat swoich tasków,
- **Dziś** – czas tasków historyjki dzisiaj (widoczny tylko, gdy jest większy od zera),
- **Łącznie** – czas zanotowany w Azure przez **wszystkich** (także innych osób) + Twój czas lokalny jeszcze niewysłany; obok ten sam
  czas **w jednostce Azure** (godziny dziesiętnie, np. `07:45` = `7.76 h`),
- liczba tasków, osoba przypisana i **tagi** historyjki z Azure (szare etykiety),
- **samolocik z liczbą** – wysyła niezsynchronizowane taski tej historyjki.

Pod nagłówkiem jest szybka formatka **tytuł + estymata + Dodaj** – nowy task trafia pod historyjkę ze stanem New, a numer
dostanie w Azure przy wysyłce.

**Przykład:** w kaflu #701 wpisujesz `Dokumentacja formatu pliku`, estymata `1:30`, **Dodaj** → task pojawia się na liście
z etykietą „Brak ID Azure”.

### Wiersz taska

Każdy task ma tytuł w pierwszej linii, a pod nim typ, stan i osobę przypisaną w Azure. Przyciski (same ikony, opisy
w dymkach):

| Ikona | Działanie |
|---|---|
| ▶ | **Rozpocznij / Wznów** – zakłada wpis dziś i przełącza na zakładkę Taski. Task w stanie New dostaje Active, a jego User Story w stanie New – też Active |
| ■ | **Zatrzymaj** trwający task |
| ✕ | **Zamknij** task (stan Closed) |
| ✎ | edycja taska |
| kosz | tylko przy tasku **bez numeru Azure** (jeszcze niewysłanym) – usuwa go z listy; task z wpisami na osi czasu trzeba najpierw „rozładować” (usunąć wpisy albo przypisać je ołówkiem do innego taska) |
| żółta ikona odświeżania | task niezsynchronizowany – klik wysyła tylko ten task |
| paczka z plusem | task usunięty z wysyłki – klik przywraca go do wysyłki |
| ⌄ | szczegóły: Estymata · Dziś · Łącznie (obok w godzinach dziesiętnych, np. `05:05` = `5.09 h`) oraz tagi taska z Azure |

**Przykład:** dodałeś przez pomyłkę task „Dokumentacja formatu pliku” pod #701 – ma etykietę „Brak ID Azure” i kosz. Klik w kosz,
potwierdzenie – i taska nie ma. Gdyby już miał numer z Azure, kosza nie będzie (w Azure nic nie kasujemy); taki task zamykasz ✕.

### Przekroczona estymata

Gdy czas taska przekroczy jego estymatę, wiersz dostaje czerwone tło i obramowanie. To samo dzieje się z całym kaflem,
gdy suma czasu tasków przekroczy estymatę historyjki. Na zrzucie poniżej task #6122 ma estymatę 2:00, a zajął 2:40.

![Kafel z przekroczoną estymatą i taskiem pominiętym w wysyłce](img/22-task-pominiety.png)

### „Tylko moje”

Checkbox **Tylko moje** nad listą zawęża kafle do historyjek przypisanych do Ciebie oraz tych, pod którymi masz taski.
Wybór jest zapamiętywany.

![Zakładka UserStory z włączonym „Tylko moje”](img/20b-userstory-tylko-moje.png)

**Inne zachowania:**

- Taski z dzisiaj bez historyjki są w kaflu **Bez User Story** na końcu listy. Historyjkę przypiszesz im w edycji (✎).
- Pod **zamkniętą** User Story nie da się wznowić taska ani dodać nowego.
- **Filtr** nad listą działa po numerze, tytule **i tagach** historyjki albo jej tasków. Przykład: wpisz `walidacja` – zostaną kafle,
  których historyjka albo któryś task ma taki tag lub słowo w tytule (na zrzutach: #612 i task #7012).

### Stany tasków i historyjek a Azure

Stany, które zmieniasz w aplikacji, trafiają do Azure **od razu** (potwierdza to powiadomienie na dole ekranu):

| Co robisz | Co dzieje się w Azure |
|---|---|
| ▶ Rozpocznij na tasku **New** | task dostaje **Active**; jeśli jego User Story jest New – ona też dostaje Active |
| wskazujesz historyjkę **New** w formularzu „Zadanie” albo w edycji | historyjka dostaje Active |
| ✕ Zamknij task | task dostaje **Closed** |
| Wróć na zamkniętym tasku | task dostaje Active |
| wysyłka tworzy nowy task | z naliczonym czasem – Active; zamknięty w aplikacji – Closed |

W drugą stronę: przy każdym pobraniu sprintu **stan z Azure jest ważniejszy** – task zamknięty albo aktywowany w Boards tak samo
pokaże się na liście. Task, który jest Active w Azure, ale nie ma jeszcze żadnego Twojego wpisu, też widnieje jako Active
(wcześniej pokazywał się jako New – stan wynikał tylko z lokalnego użycia).

---

## 8. Synchronizacja z Azure DevOps

### Co aplikacja pobiera

Przy starcie, po zmianie sprintu i po kliknięciu **Pobierz** w górnej belce aplikacja pobiera z Azure:

- wszystkie **User Story** wybranego sprintu (także cudze – pod każdą możesz założyć task),
- **Twoje taski** z tego sprintu (także zamknięte) z ich estymatą, stanem i czasem **Completed Work**,
- czas Completed Work wszystkich tasków sprintu (do sumy „Łącznie” na kaflach historyjek).

### Kiedy task jest niezsynchronizowany

Task wymaga wysyłki, gdy:

- **nie ma jeszcze numeru** (nowy task pod User Story – powstanie w Azure), albo
- jego **czas lokalny różni się** od czasu ostatnio wysłanego.

Taki task ma żółtą ikonę odświeżania, a licznik przy samolociku w górnej belce pokazuje, ile jest takich tasków.
Do Azure trafiają **tylko taski z grupy praca** – scrum, inne i przerwy nigdy nie są wysyłane.

**Task, na którym właśnie liczy się czas, nie wchodzi do wysyłki** (ani do licznika, ani do okna przeglądu) – jego czas wciąż
rośnie, więc wysłana wartość byłaby od razu nieaktualna. Zatrzymaj go, a pojawi się na liście. Na zrzutach trwa #7011, dlatego
w oknie przeglądu są 3 taski, a nie 4.

### Wysyłka i okno przeglądu

Wysłać możesz:

- **jeden task** – żółta ikona odświeżania na tasku,
- **taski jednej historyjki** – samolocik na kaflu User Story,
- **wszystko** – samolocik w górnej belce.

Każda wysyłka najpierw otwiera **okno przeglądu**:

![Okno przeglądu wysyłki do Azure](img/23-wysylka-przeglad.png)

- **Task** – numer (albo „nowy” i historyjka, pod którą powstanie),
- **Tytuł** – możesz go poprawić przed wysyłką,
- **Estymata** – Original Estimate (puste = bez estymaty),
- **Czas (h:mm)** – to, co trafi do Completed Work; możesz poprawić,
- **Azure** – ten sam czas w godzinach dziesiętnych, tak jak zapisze go Azure,
- **kosz** – usuwa task z wysyłki (patrz niżej).

Dopiero **Wyślij** wysyła; **Anuluj** albo Esc przerywa. Poprawki w tym oknie dotyczą tylko tej wysyłki – wpisy
w aplikacji się nie zmieniają. Wynik pokazuje się jako powiadomienie na dole ekranu (błędy – na czerwono).

> Czas w oknie jest pokazany z dokładnością do minuty, ale **nietknięte pole wysyła dokładne sekundy** – jeśli task ma 2:39:50,
> do Azure trafi 2.66 h, a nie 2:40. Wartość zaokrągloną wysyłasz tylko wtedy, gdy sam ją wpiszesz. Dzięki temu „Łącznie” na kartach
> i czas w Azure się zgadzają (wcześniej potrafiły różnić się o pół minuty).

**Co dokładnie trafia do Azure:**

- **Completed Work = „Łącznie”**, czyli czas już zanotowany w Azure + Twój czas lokalny jeszcze niewysłany. Czas dopisany
  w Boards (np. z innego komputera) nie ginie.

  *Przykład:* w Azure task #7011 ma Completed Work 1,5 h. Lokalnie przepracowałeś nad nim 3:35. Do Azure trafi
  1:30 + 3:35 = **5:05** (5.09 h). Jeśli po wysyłce popracujesz jeszcze 0:30, następna wysyłka zapisze 5:35.
- **Original Estimate** – jeśli task ma estymatę.
- **Nowe taski** powstają pod wskazaną User Story, przypisane do Ciebie, z obszarem i iteracją historyjki. Od razu dostają
  numer w aplikacji. Task zamknięty w aplikacji dostaje w Azure stan Closed.
- **Remaining Work nie jest uzupełniane.** Przy aktualizacji pole nie jest w ogóle zmieniane, a przy tworzeniu nowego taska
  dostaje `0` (Azure wymaga przy tworzeniu niepustej wartości).

### Usuwanie tasków z wysyłki

Nie chcesz wysyłać jakiegoś taska (np. czas jest jeszcze do wyjaśnienia)? Kliknij **kosz** przy jego wierszu w oknie
przeglądu. Task znika z okna i jest **pomijany we wszystkich kolejnych wysyłkach** (także w pliku CSV) – nie ma żółtej
ikony i nie liczy się do licznika przy samolociku.

Pominięty task ma na karcie ikonę **paczki z plusem** (w zakładce Taski, w zakładce UserStory i w liście zadań).
Kliknięcie paczki przywraca go na listę wysyłki.

### Brak połączenia z Azure

![Belka braku połączenia z Azure](img/26-brak-polaczenia.png)

Gdy sesja Azure wygaśnie albo nie ma sieci, nad całą stroną pojawia się cienka czerwona belka. Kliknij w niej link
**Azure Boards** i zaloguj się w tej przeglądarce. Aplikacja co minutę sprawdza połączenie – belka zniknie sama, gdy
połączenie wróci. W tym czasie możesz normalnie liczyć czas; wyślesz go później.

---

## 9. Aktywność i wykres dnia

![Panel Aktywność](img/15-aktywnosc.png)

**Aktywność** to wykres całej doby: każda kolumna to jedna godzina, a jej wysokość to liczba minut (0–60) z podziałem na
pracę, scrum, inne i przerwę. Najechanie na kolumnę pokazuje dokładne czasy; te same liczby są w rozwijanej **Tabeli**.

Przycisk **Wykres** otwiera **Wykres dnia** – szczegółowy obraz tego, jak dzień był poszatkowany:

![Wykres dnia](img/16-wykres-dnia.png)

Każdy wpis jest osobnym fragmentem w miejscu, w którym faktycznie trwał (oś X – godziny doby, oś Y – minuty w godzinie).
Najechanie na fragment pokazuje zadanie, typ, godziny i komentarz. Kropki oznaczają zdarzenia: zielona – rozpoczęcie
pracy, czerwona – zatrzymanie, niebieska – wznowienie. W nagłówku jest liczba wpisów i średni czas na wpis.

---

## 10. Podsumowanie dnia

![Podsumowanie dnia](img/17-podsumowanie-dnia.png)

Panel pokazuje wybrany dzień (◀ ▶, kalendarz, **Dziś**):

- sumy: **Łącznie**, **Zadania**, **Scrum**, **Inne**, **Przerwa** i pula **Inne + scrum + przerwa** z limitem,
- **zdarzenia dnia** (rozpoczęcia, zakończenia, wznowienia),
- **listę zadań** z czasem, estymatą, User Story i komentarzami. Przy każdym zadaniu niebieska wartość **Azure** – czas
  w godzinach dziesiętnych gotowy do wpisania w Boards (`0:30` → `0.5`, `1:20` → `1.33`),
- osobne sekcje **Scrum**, **Inne** i **Przerwy**.

Zębatka w panelu ustawia: czas z dnia albo łączny (ze wszystkich dni), pokazywanie numerów zadań i godzin wpisów.

**Wersja tekstowa** (rozwijana na dole panelu) to gotowy tekst do skopiowania, np. do raportu albo wiadomości:

```
Dzień: 28.10.2026
Praca: 08:00 – … · łącznie 5:40 / 8:00
Zadania: 4:20 / 6:00 · inne + scrum: 1:20 / 2:00 (scrum 0:15, inne 0:00, przerwa 1:05)
Zdarzenia: rozpoczęto 08:00

Lista zadań:
1 - #7011 Parser pliku parametrów (↳ #701 Import parametryzacji z pliku) [2:05 / 6:00] – Obsługa sekcji [Parametry] i [Mapowania] → 2h 15m · Azure: 2.08
2 - #7012 Walidacja i komunikaty błędów (↳ #701 Import parametryzacji z pliku) [1:20 / 4:00] – Komunikaty z numerem linii → 1h 30m · Azure: 1.33
3 - Brak ID Konsultacja z zespołem DBA [0:30] – Indeksy na tabeli PARAM → 30m · Azure: 0.5
4 - #6122 Poprawki po testach walidacji (↳ #612 Walidacja XML zamówień) [0:25 / 2:00] → 30m · Azure: 0.42

Scrum:
1 - Brak ID Daily [0:15] → 15m · Azure: 0.25

Przerwy: 1:05 – obiad
```

W nawiasie kwadratowym jest czas i estymata, po myślniku komentarz, a po strzałce `→` czas zaokrąglony w górę do pełnego
kwadransa (`2:05` → `2h 15m`).

---

## 11. Podsumowanie miesiąca i dni wolne

![Podsumowanie miesiąca z rozwiniętą listą dni](img/18-podsumowanie-miesiaca.png)

Na górze statystyka miesiąca: dni robocze, dni wolne, dni przepracowane, praca łącznie i w dni robocze względem obliga,
pula „inne + scrum” z rozbiciem, średnie na dzień, czas do odpracowania, nadgodziny i **bilans**.

**Rozwiń szczegóły** pokazuje listę wszystkich dni miesiąca: pracę, pulę „inne + scrum” (żółta po przekroczeniu limitu)
i czas do odpracowania (albo nadgodziny jako `+0:30`). Kliknięcie dnia pokazuje go w Podsumowaniu dnia i na wykresach.

Oznaczenia na liście:

- **weekend** – sobota i niedziela (czerwony skrót dnia),
- **urlop / święto / L4** – dzień wolny (niebieski),
- **brak wpisów** (żółty) – dzień roboczy bez żadnego wpisu: oznacz go jako wolny albo uzupełnij,
- **nadgodziny 1:10** – praca w weekend albo dzień wolny liczy się w całości jako nadgodziny.

**Jak oznaczyć dzień wolny:** kliknij kółko **W** na końcu wiersza dnia i wybierz rodzaj: urlop, święto albo L4. Działa
wstecz i z wyprzedzeniem. Ponowne kliknięcie pozwala zmienić rodzaj albo cofnąć dzień wolny. Kółko pokazuje wtedy skrót
(U, Ś, L4).

> Święta nie są rozpoznawane automatycznie – oznacz je jako dzień wolny, żeby nie liczyły się jako dzień do odpracowania.

---

## 12. Bilans godzin

Panel odpowiada na pytanie „czy nie brakuje mi godzin przed rozliczeniem”. Okres wybierasz przyciskami **Dzień / Tydzień /
Miesiąc / Kwartał**, a ◀ ▶ i **Bieżący** zmieniają okres.

**Bilans** = nadgodziny − do odpracowania (na zielono nadwyżka, na żółto brak). Czas do odpracowania liczy się tylko za dni
już zamknięte – dzisiejszy jeszcze trwa.

| Tydzień | Miesiąc | Kwartał |
|---|---|---|
| ![Bilans – tydzień](img/19b-bilans-tydzien.png) | ![Bilans – miesiąc](img/19-bilans-miesiac.png) | ![Bilans – kwartał](img/19c-bilans-kwartal.png) |

- **Tydzień** pokazuje każdy dzień z wynikiem (−brak / +nadgodziny). Tydzień na przełomie miesięcy jest podzielony na
  części – każda liczy się do swojego miesiąca (np. tydzień 44: październik 26–31.10 i listopad 01.11).
- **Miesiąc** – wymagane obligo (dni robocze × 6:00), praca, do odpracowania, nadgodziny, pozostałe dni robocze i dni bez
  wpisów.
- **Kwartał** – to samo dla całego kwartału plus tabela trzech miesięcy (⚠ = są dni robocze bez wpisów). Kliknięcie
  miesiąca przełącza na niego panel.

---

## 13. Eksport: CSV, Azure, kopia JSON

Przycisk **Eksport** w panelu Podsumowanie dnia otwiera okno eksportu:

![Okno Eksport](img/24-eksport.png)

**Zakres arkuszy CSV** (lista na górze): wszystkie dni, miesiąc (miesiąc dnia z podsumowania) albo konkretny dzień.

**Blok Azure Boards:**

- **Wyślij do Azure** – wysyła czas przez połączenie z Azure (to samo co samolocik, ale z zakresem i opcjami z tego okna).
- **Pobierz CSV** – plik do ręcznego importu w *Boards → Queries → Import work items*. Aktualizuje Completed Work
  istniejących tasków i tworzy nowe taski pod User Story.
- **Completed Work = „Łącznie”** (domyślnie) – do pola trafia czas z Azure + lokalny niewysłany. Odznaczone: tylko czas
  z wybranego zakresu.
- **dołącz kolumnę Title** – Azure nadpisze tytuł taska tym z aplikacji. Odznacz, jeśli w aplikacji używasz skróconych
  tytułów.

**Arkusze CSV** (otwierają się poprawnie w polskim Excelu; czasy co do sekundy, więc sumy się zgadzają):

- **Wpisy** – każdy wpis osobno z godziną początku i końca. Dobry do pokazania przerwań w ciągu dnia.
- **Zadania** – jeden wiersz na zadanie zsumowane za zakres: czas w zakresie, czas łączny, estymata, liczba dni i wpisów,
  komentarze.

**Kopia zapasowa (JSON)** – wszystkie dni i ustawienia w jednym pliku, do wczytania przez **Import** w Ustawieniach.

---

## 14. Ustawienia

![Okno Ustawienia](img/25-ustawienia.png)

- **Limity dnia** – długość dnia pracy (domyślnie 8:00) i maksymalna przerwa (2:00). Obligo pracy = dzień − przerwa (6:00).
  **Zwykle pracuję od … do …** – godziny używane m.in. przy automatycznym zamykaniu niezakończonego dnia.
- **Typy zadań** – lista typów z grupą czasu; ołówek zmienia, kosz usuwa, pole na dole dodaje nowy typ.
- **Azure DevOps (logowanie SSO)** – adres organizacji, projekt, zespół i **Sprawdź połączenie**
  ([rozdział 1](#połączenie-z-azure-devops)).
- **Eksport i import** – kopia JSON (Eksport / Import) i **Auto-zapis do pliku JSON** (Wczytaj… / Wybierz plik…; po
  włączeniu także „Zmień plik…”, „Wyłącz” i stan zapisu).
- **Czyszczenie** – usuwa wszystkie wpisy z dzisiaj. Tego nie da się cofnąć.

---

## 15. Twoje dane i auto-zapis do pliku

- Dane są zapisywane **lokalnie w przeglądarce** (w danych strony wtyczki). Nie trafiają nigdzie poza Twój komputer
  i Azure DevOps.
- Do Azure trafiają tylko taski z grupy praca i tylko wtedy, gdy je wysyłasz. Historia dnia (kiedy i co robiłeś, przerwy,
  scrum, komentarze) jest **tylko w aplikacji** – Azure przechowuje wyłącznie sumę czasu taska.
- Dlatego tak ważny jest **auto-zapis do pliku JSON**: raz wskazany plik na dysku jest nadpisywany automatycznie przy każdej
  zmianie, więc przeżywa czyszczenie przeglądarki.

**Jak odzyskać dane po wyczyszczeniu przeglądarki:**

1. Otwórz aplikację – pojawi się okienko auto-zapisu.
2. Kliknij **Wczytaj istniejący…** i wskaż swój plik (np. `Dokumenty\liczmiczas-dane.json`).
3. Potwierdź wczytanie. Gotowe – historia wróciła, a auto-zapis znów działa na tym pliku.

Jeśli Chrome nie pozwoli od razu na zapis, dane i tak się wczytają – kliknij wtedy **Wznów (zezwól)** w Ustawieniach.

**Dobra praktyka:** trzymaj plik auto-zapisu w folderze, który jest kopiowany (np. OneDrive), i raz na jakiś czas pobierz
dodatkową kopię przez **Eksport → Kopia zapasowa (JSON)**.

---

## 16. Jak liczony jest czas – przykłady

Domyślne ustawienia: dzień pracy **8:00**, maksymalna przerwa **2:00**, więc **obligo pracy = 6:00**.

**Dzień jest zaliczony**, gdy praca nad zadaniami (grupa praca) osiągnie 6:00 – niezależnie od długości przerw.

**Nadgodziny** pojawiają się dopiero wtedy, gdy cały dzień (praca + scrum + inne + przerwy) przekroczy 8:00, i tylko
z pracy ponad obligo:

| Praca | Pula inne + scrum + przerwa | Cały dzień | Nadgodziny | Do odpracowania |
|---|---|---|---|---|
| 7:00 | 0:30 | 7:30 | brak (dzień < 8:00) | 0:00 |
| 7:00 | 2:00 | 9:00 | **1:00** | 0:00 |
| 6:00 | 3:00 | 9:00 | brak (praca nie przekracza obliga) | 0:00 |
| 5:35 | 1:55 | 7:30 | brak | **0:25** |

- **Do odpracowania** liczy się tylko dla zamkniętych dni (brakująca praca do 6:00).
- W **weekend i dzień wolny** nie ma obliga – cała praca to nadgodziny (np. sobota 24.10: 1:10 pracy = 1:10 nadgodzin).
- **Zadania łączą się między dniami po numerze Azure** – „Łącznie” to suma ze wszystkich dni. Zadanie bez numeru jest
  osobnym zadaniem każdego dnia.
- **Format czasu** to wszędzie godziny:minuty (`1:32`). W polach czasu możesz wpisać `8.5` albo `8,5` – zamieni się na `8:30`.

---

## 17. Wskazówki, skróty i rozwiązywanie problemów

**Skróty i wygoda**

- `Ctrl+Shift+S` – zatrzymuje bieżące zadanie.
- W polach godzin: strzałki ↑ ↓ zmieniają o minutę, z Shift o 5 minut.
- Wybrana zakładka (Taski / UserStory), sprint i „Tylko moje” są zapamiętywane.
- Powiadomienia na dole ekranu znikają po 10 sekundach; najechanie myszką je zatrzymuje, ✕ zamyka od razu.

**Rozwiązywanie problemów**

| Problem | Co zrobić |
|---|---|
| Czerwona belka „Brak połączenia z Azure DevOps” | otwórz Azure Boards z linku w belce i zaloguj się; belka zniknie sama |
| Lista sprintów jest pusta | sprawdź w Ustawieniach adres, projekt i zespół; kliknij **Sprawdź połączenie** |
| Nie widzę swojej User Story | wybierz właściwy sprint w górnej belce, wyłącz „Tylko moje” albo „Moje UserStory” w formularzu |
| Task nie chce się wysłać | sprawdź komunikat błędu na czerwonym powiadomieniu; jeśli task ma ikonę paczki – jest pominięty, kliknij paczkę |
| Taska nie ma w oknie wysyłki | właśnie liczy się na nim czas – zatrzymaj go (■ albo „Przerwa”), wtedy wejdzie na listę |
| Stan taska w Azure nie zmienił się | zmiany stanu idą od razu – zobacz czerwone powiadomienie po kliknięciu (np. brak połączenia); po zalogowaniu kliknij jeszcze raz |
| Chcę usunąć task, którego nie ma w Azure | w zakładce UserStory task bez numeru ma kosz; jeśli ma wpisy na osi czasu, najpierw je usuń albo przypisz do innego taska |
| Po czyszczeniu przeglądarki dane zniknęły | **Wczytaj istniejący…** w okienku startowym albo **Wczytaj…** w Ustawieniach ([rozdział 15](#15-twoje-dane-i-auto-zapis-do-pliku)) |
| Okienko auto-zapisu pokazuje „Zezwól” | Chrome po restarcie prosi o zgodę na zapis – kliknij **Zezwól**; zaznacz „Zezwalaj przy każdej wizycie” |
| Dzień nie został zakończony wczoraj | wpis ma znacznik „zamknięty automatycznie” – popraw godzinę końca ołówkiem |
| Ten sam czas liczy się podwójnie | wpisy się nakładają – kliknij **Napraw** na żółtym pasku nad listą |
| Zmiany w plikach wtyczki nie działają | `chrome://extensions` → ikona odświeżania przy LiczMiCzas, potem przeładuj kartę |
