# LiczMiCzas v2 – wtyczka Chrome

> Instrukcja dla użytkowników ze zrzutami ekranu: [docs/INSTRUKCJA.md](docs/INSTRUKCJA.md). Ten plik to opis techniczny.

Timer dnia pracy i zadań z Azure Boards – ta sama aplikacja co `LiczMiCzas` (czysty HTML + CSS + JS, bez bibliotek i bez
backendu), spakowana jako **wtyczka Chrome** z **logowaniem SSO do Azure DevOps**. Kliknięcie ikony wtyczki otwiera aplikację
w pełnej karcie (a gdy karta już jest – przełącza na nią). Dane są zapisywane w `localStorage` strony wtyczki, a przed
organizacyjnym czyszczeniem danych przeglądarki chroni **Ustawienia → „Auto-zapis do pliku JSON”**: wskazany raz plik na dysku
jest nadpisywany automatycznie przy każdej zmianie danych (File System Access), więc historia dni – także scrum, przerwy i inne
wpisy, których nie ma w Azure – nie ginie; po utracie `localStorage` wczytujesz go przyciskiem Import. Gdy auto-zapis nie działa,
**zaraz po starcie wyskakuje okienko**: bez wskazanego pliku proponuje **„Utwórz nowy…”** albo **„Wczytaj istniejący…”**
(wczytany plik zastępuje dane w aplikacji i od razu staje się plikiem auto-zapisu – tak wracasz do danych po czyszczeniu
przeglądarki; „Utwórz nowy” wskazany na plik z danymi LiczMiCzas nigdy go nie nadpisuje – proponuje wczytanie, a „Anuluj”
zostawia plik nietknięty), a po restarcie przeglądarki – przycisk
„Zezwól” na ponowną zgodę na zapis (w dymku Chrome można zaznaczyć „Zezwalaj przy każdej wizycie”, wtedy pytanie znika na
stałe); „Później” zamyka okienko do następnego uruchomienia. Wczytanie nie wymaga od razu zgody na zapis – gdy Chrome jej nie
przyzna (gest użytkownika „zużyty” przez okna dialogowe), dane i tak się wczytują, a auto-zapis czeka na „Wznów (zezwól)”
w Ustawieniach. Ręczna kopia JSON (Ustawienia / okno Eksport) działa jak dotąd.

## Instalacja (tryb dewelopera)

1. Otwórz w Chrome adres `chrome://extensions` i włącz **Tryb dewelopera**.
2. Kliknij **Załaduj rozpakowane** i wskaż folder `LiczMiCzasV2`.
3. Kliknij ikonę wtyczki (niebieski zegar) – otworzy się karta z aplikacją. Po zmianie plików kliknij ikonę odświeżania przy
   wtyczce na stronie `chrome://extensions`.

Pliki wtyczki: `manifest.json` (Manifest V3), `app.html` + `app.css` + `app.js` (aplikacja – strony wtyczki nie mogą mieć skryptów
w HTML, stąd osobne pliki), `theme-init.js` (motyw przed renderem), `azure.js` (Azure DevOps REST, SSO), `background.js`
(otwieranie karty), `icons/`. Dane z wersji 1 przeniesiesz kopią JSON: w starym `index.html` Ustawienia → Eksport JSON,
w wtyczce Ustawienia → Import.

## Azure DevOps przez SSO

Wtyczka korzysta z Twojego zalogowania w przeglądarce (SSO / Microsoft Entra ID): ma uprawnienie do adresów `https://dev.azure.com/*`
i `https://*.visualstudio.com/*`, więc zapytania REST idą z ciasteczkami sesji Azure DevOps – bez hasła i bez tokenu. Wystarczy być
zalogowanym do Azure DevOps w tym samym profilu Chrome; gdy sesja wygaśnie, pojawi się komunikat „Brak dostępu – zaloguj się…”.

- **Ustawienia → Azure DevOps (logowanie SSO):** adres organizacji albo projektu (`https://dev.azure.com/firma/Projekt` – projekt
  z adresu jest używany, gdy pole „Projekt” jest puste), opcjonalnie **Zespół** (puste = domyślny zespół projektu; sprinty należą do
  zespołu) i przycisk **Sprawdź połączenie**, który pokazuje, jako kto jesteś zalogowany i ile sprintów ma zespół (z nazwą bieżącego).
  Ten sam adres daje linki „#ID” na kartach.
- **Sprint w górnej belce** (pole „Iteration:” na środku belki – combo z wyszukiwaniem: wpisz fragment nazwy, żeby zawęzić listę,
  strzałka rozwija całą, ↑ ↓ i Enter wybierają, Esc zamyka; zaraz za polem ikona „pobierz” (sprinty, User Story i taski z Azure)
  i samolocik wysyłki): wtyczka pobiera sprinty (iteracje) zespołu i pokazuje
  **bieżący i zakończone** (przyszłe na razie nie). Po starcie i po każdej zmianie sprintu ściąga **wszystkie User Story / PBI tego
  sprintu** (także cudze – pod każdą można założyć task) oraz **Twoje taski** z tego sprintu (`@Me`, także zamknięte, niezależnie od tego,
  czyja jest historyjka). Gdy Twój task leży w sprincie, a jego historyjka w innej iteracji (np. przeniesiona na następny sprint),
  historyjka jest dociągana po numerze i task jest pod nią, nie w „Bez User Story”. Wszystko to wpisuje na
  listę zadań: nowy task dostaje typ „zadanie”, estymatę i stan z Azure; task, który już był na liście (także tylko z tytułem), dostaje
  numer i rodzica, a jego typ, estymata i stan lokalny zostają. User Story ze sprintu są rozwijaną listą u góry panelu „Lista zadań”
  (numer, tytuł, stan, story pointy, przypisanie) i wyborem w przełączniku „Wskaż User Story”; historyjki spoza sprintu, pod którymi
  masz jeszcze niewysłane taski, zostają do czasu wysyłki. Wybrany sprint i lista sprintów są zapamiętane – po starcie bez sieci
  belka działa z ostatnich danych, a wynik odświeżenia (albo błąd) pokazuje **powiadomienie u dołu strony** (znika po 10 s, najechanie
  wstrzymuje, X zamyka od razu; postęp „Pobieranie…” to jedno powiadomienie podmieniane wynikiem). Importu z pliku CSV w v2 nie ma.
- **Stany tasków i User Story idą do Azure od razu:** „Rozpocznij” na tasku New ustawia mu Active (także w Azure – PATCH `System.State`,
  nazwy stanów próbowane po kolei dla procesów Agile / Scrum / CMMI), a jego User Story w stanie New też przechodzi na Active (lokalnie
  i w Azure; to samo, gdy wskażesz historyjkę New w formularzu albo w edycji). ✕ „Zamknij” wysyła Closed (z powodem Completed) / Done,
  „Wróć” – Active; nowy task tworzony przez wysyłkę z naliczonym czasem dostaje Active, zamknięty – Closed. Wynik każdej zmiany stanu
  to powiadomienie (błąd – czerwone). Przy pobraniu sprintu **stan z Azure jest źródłem prawdy**: task Active / Closed w Azure ma ten
  stan na liście (dawniej task Active w Azure bez lokalnych wpisów pokazywał się jako New – stan wynikał tylko z użycia); task New w Azure
  zachowuje stan lokalny. **Tagi** (System.Tags) tasków i historyjek są pobierane i widoczne w szczegółach taska (strzałka) i w nagłówku
  kafla User Story; filtr nad listą szuka także po tagach.
- **Synchronizacja tasków na żądanie** (jak samolocik w AsystentCzasu). Task jest **niezsynchronizowany**, gdy nie ma jeszcze numeru
  (nowy pod User Story – powstanie w Azure) albo gdy jego suma czasu różni się od ostatnio wysłanej (aplikacja pamięta wysłany czas).
  **Trwający task** (czas wciąż rośnie) **nie wchodzi do wysyłki** ani do licznika – najpierw go zatrzymaj.
  Taki task ma na liście zadań **żółtą ikonę odświeżania** – klik wysyła tylko jego. Przy User Story w panelu jest samolocik z liczbą
  jej niezsynchronizowanych tasków – klik wysyła taski tej historyjki. Samolocik w **górnej belce** (z licznikiem) wysyła wszystkie.
  Każda wysyłka (także „Wyślij do Azure” w oknie eksportu) najpierw otwiera **okno przeglądu**: lista tasków do wysłania z numerem
  (albo „nowy” i historyjką), edytowalnym tytułem, czasem Completed Work (h:mm, obok podgląd w godzinach dziesiętnych) i estymatą
  (puste = bez Original Estimate; Remaining Work nigdy nie dostaje wartości – nowy task ma wymagane 0). Czas w oknie to zaokrąglony
  do minut podgląd – **nietknięte pole wysyła dokładne sekundy** (dawniej szła wartość zaokrąglona do minuty, stąd rozbieżności do 30 s);
  poprawione pole wysyła wpisaną wartość. Kosz przy wierszu **usuwa task z wysyłki** – dostaje on znacznik „pomijany”
  i nie trafia do żadnej wysyłki (REST ani CSV), aż klikniesz **ikonę paczki** na tasku (lista User Story albo panel listy zadań),
  która przywraca go na listę wysyłki; dopiero **Wyślij** wysyła, „Anuluj” / Esc przerywa. Poprawki dotyczą tylko tej wysyłki – wpisy w aplikacji zostają, a task liczy się
  za zsynchronizowany względem czasu lokalnego. Wysyłka ustawia Completed Work na „Łącznie” (czas zanotowany w Azure + lokalny
  ze wszystkich dni jeszcze nie wysłany) i pokazuje wynik jako powiadomienie
  u dołu strony; błędy per task – osobne powiadomienie (czerwone). Trwający task jest zawsze niezsynchronizowany (jego czas rośnie). Przy odświeżeniu sprintu wtyczka zapamiętuje też
  **Completed Work z Azure** każdego Twojego taska i wlicza go do pola **Łącznie** taska (czas zanotowany w Azure + lokalny
  jeszcze nie wysłany – jedna wartość zamiast kilku pól czasu). Wysyłka zapisuje w Completed Work właśnie to **Łącznie** – czas
  dopisany w Boards (np. z innej maszyny) nie ginie, tylko sumuje się z lokalnym. Azure trzyma godziny do 0,01 h (36 s), dlatego
  aplikacja pamięta też dokładne wysłane sekundy (`sentCompletedSec`) i dopóki wartość w Azure jest tą, którą sama wysłała, „Łącznie”
  liczy od dokładnych sekund – bez tego odjeżdżało od czasu lokalnego o kilkadziesiąt sekund; sam inny czas w Azure nie czyni taska
  niezsynchronizowanym (niezsynchronizowany = lokalny czas inny niż ostatnio wysłany). Do Azure trafiają **tylko taski kategorii praca** –
  wpisy typu scrum, przerwa i inne nie są wysyłane (ani do pliku CSV), nie liczą się jako niezsynchronizowane i nie dostają ikony.
- **Okno „Eksport” → blok Azure → „Wyślij do Azure”:** robi przez REST dokładnie to, co zrobiłby import pliku CSV z tego okna
  (ten sam zakres i te same opcje): istniejącym taskom ustawia `Completed Work` („Łącznie”: czas z Azure + lokalny jeszcze nie
  wysłany, albo sam czas z zakresu), przy
  estymacie także `Original Estimate`; `Remaining Work` **nigdy nie jest wypełniane wartością** – organizacja nie pozwala go
  uzupełniać; przy aktualizacji pole nie jest w ogóle dotykane, a przy tworzeniu taska (gdzie Azure wymaga niepustej wartości)
  idzie zawsze `0` – nic nie szacujemy (zabezpieczenie `test /rev` odrzuca zapis, gdy task zmienił się
  w międzyczasie), a nowe taski pod User Story tworzy w Azure (tytuł, przypisanie do Ciebie, obszar i iteracja historyjki, estymata,
  Completed Work, link do rodzica; zamknięte w aplikacji dostają stan Closed / Done). Utworzony task od razu dostaje numer w aplikacji –
  jego wpisy i karteczka przechodzą na `#numer`. Wynik (albo błędy per task) jest pod przyciskiem. „Pobierz CSV” zostaje jako droga ręczna.
- **Brak połączenia z Azure:** gdy zapytanie padnie na SSO (401) albo sieci, nad całą stroną pojawia się cienka czerwona belka
  z linkiem do Azure Boards – wejście tam i zalogowanie odnawia sesję SSO. Wtyczka co minutę po cichu sprawdza połączenie
  i belka znika sama, gdy wróci (z powiadomieniem).
- Ta ścieżka REST nie była jeszcze sprawdzona na prawdziwym Azure – pierwsze „Wyślij do Azure” zrób na jednym tasku.
- **Tryb testowy (MOCK):** na początku `azure.js` jest `const MOCK = false;` – wtyczka działa produkcyjnie, zapytania idą do
  prawdziwego Azure DevOps. Zmiana na `true` włącza tryb testowy: żadnych zapytań do Azure, zamiast nich przykładowe sprinty (21–24),
  User Story i taski; „Sprawdź połączenie” i wysyłki tylko udają (wynik w konsoli, nowe taski dostają numery od 9001).
  Po zmianie odśwież wtyczkę w `chrome://extensions`.

## Prywatność

Aplikacja nie ma zewnętrznych skryptów, stylów, fontów, obrazów ani analityki. Jedyne dozwolone połączenia sieciowe to
Azure DevOps – wymusza to `content_security_policy` w `manifest.json` (`connect-src 'self' https://dev.azure.com
https://*.visualstudio.com`) i `host_permissions`; każde inne połączenie przeglądarka zablokuje. Do Azure trafiają dane tylko na
Twoje żądanie (wybór/odświeżenie sprintu, „Wyślij do Azure”, „Sprawdź połączenie”, klik w link `#ID`) oraz przy starcie
(odświeżenie wybranego sprintu, gdy adres organizacji jest ustawiony). Eksport JSON/CSV to plik
zapisywany lokalnie.

## Wygląd

Styl na wzór Azure DevOps (Fluent UI). Domyślnie motyw **ciemny** (paleta „Dark” z Azure DevOps),
przycisk słońce/księżyc w prawym górnym rogu przełącza na jasny; wybór jest zapamiętywany w przeglądarce.
Karty na osi czasu mają kolorowy lewy brzeg jak na Azure Boards: żółty = praca (Task),
fioletowy = scrum, morski = inne, szary = przerwa.

## Workflow

**Lista wpisów ma nawigację po dniach** (nagłówek listy: data po lewej, po prawej ◀, ikona kalendarza, ▶, „Dziś” – jak w podsumowaniu
dnia, tylko zamiast pola z datą jest sama ikona, która otwiera systemowy kalendarz).
Nagłówek mówi „Dzisiaj” / „Wczoraj” / „Jutro” albo nazwę dnia tygodnia; „Dziś” jest nieaktywne, gdy lista już pokazuje dzisiaj.
Na innym dniu działa wszystko, co na dzisiejszym: filtr, edycja godzin i tytułu (ołówek i klik w pole), usuwanie, komentarze,
zamykanie, naprawa nakładek, edycja zdarzeń. „Wznów” / „Wróć” z innego dnia zakłada nowy wpis tego zadania **dziś** (wpisy zawsze
powstają w bieżącym dniu) i przełącza listę na dzisiaj. O północy lista ustawiona na „Dzisiaj” sama przechodzi na nowy dzień.

1. **Rozpocznij pracę** – licznik dnia startuje od `00:00:00`. Od tej chwili czas bez zadania
   liczy się jako **przerwa** (osobna karteczka na osi czasu z godziną początku i końca).
2. **Zadanie** – wpisz Task (Azure) lub tytuł (jedno z dwóch wymagane; pole Task podpowiada zadania z listy zadań po numerze
   albo tytule – wybór wypełnia cały formularz, a numer spoza listy zostaje jako nowy), typ i estymatę jako czas (`8:30` lub `8.5`), kliknij „▶ Rozpocznij”: wpis trafia na listę
   i od razu liczy czas (zamyka bieżącą przerwę). Jeśli dzień nie był rozpoczęty, startuje sam.
   - typ kategorii **praca** (np. „zadanie”, „utrzymanie środowisk”, „IT Risk”, „organizacyjne”) – schodzi z obliga pracy (domyślnie 6 h = 8 h − 2 h przerwy),
   - typ kategorii **scrum** (np. „scrum” – daily, planowanie, refinement; dawniej kategoria nazywała się „organizacyjne”) – schodzi z puli przerwy (2 h),
   - typ kategorii **inne** (np. „inne” – lekarz, sprawy prywatne, urzędowe) – też schodzi z puli przerwy, ale na wykresach i w podsumowaniu
     jest pokazywany osobno od przerw,
   - typ kategorii **przerwa** (własny typ, np. „lunch”) – nazwana przerwa: liczy się dokładnie jak zwykła przerwa, ale ma własną kartę i tytuł.
3. **Zatrzymaj** na karcie zadania – zamyka wpis, czas leci dalej jako przerwa.
4. **Wznów** – dodaje **nową kartę** tego samego zadania (nie dubluje danych zadania), dzięki czemu
   widać, że w ciągu dnia zadania były robione naprzemiennie; podsumowanie sumuje czas per zadanie.
   Na dole panelu „Dzień pracy” (tylko gdy dzień pracy trwa) jest jeden przycisk, który zmienia się zależnie od stanu:
   w trakcie zadania pomarańczowy **⏸ Przerwa** – zamyka bieżące zadanie i startuje kartę przerwy; w trakcie przerwy
   zielony **▶ Wznów ostatnie zadanie** – zamyka przerwę i dodaje nową kartę **ostatniego zadania** (niebędącego przerwą),
   do którego dalej dolicza się czas (dymek podpowiada, które to zadanie). „Wznów” na karcie wznawia konkretnie to zadanie,
   a „Wznów pracę” – zatrzymany dzień.
5. **Zakończ pracę** – zatrzymuje wszystko (czas do „Wznów pracę” nie jest liczony wcale).
6. **Wznów pracę** – kontynuuje liczenie dnia (jako przerwa, dopóki nie wystartujesz zadania).

Każde rozpoczęcie, zakończenie i wznowienie pracy jest zapisywane jako znacznik z godziną na osi czasu
i w podsumowaniu (linia „Zdarzenia”). Na karcie etykiety (typ zadania, **Brak ID Azure** przy zadaniu bez numeru, „Closed”) stoją
nad tytułem, a numer Azure przed tytułem. Przyciski karty od prawej: „Zatrzymaj” / „Wznów” / „Wróć”, edycja, kosz, ikona **X** (zamknięcie zadania) –
zawsze dosunięte do prawej, bez pustych miejsc; ikony mają delikatną ramkę.

**Edycja w miejscu:** klik w tytuł zadania na karcie albo w godziny wpisu („10:00 – 11:00”) zamienia je w pole. Enter albo
wyjście z pola zapisuje, Esc anuluje. Obowiązują te same zasady co w oknie edycji ✎ (walidacja godzin, pytanie o przycięcie
sąsiednich wpisów, zmiana tytułu we wszystkich wpisach zadania); puste pole końca przy trwającym wpisie oznacza, że wpis trwa.
Okno edycji ✎ działa bez zmian. Edycja i usuwanie są na każdym wpisie; X i „Wznów” / „Wróć” tylko na ostatnim
wpisie danego zadania.

**Tytuł zadania** na karcie jest w jednej linii (długi urywa się wielokropkiem, pełny tekst w dymku). Podpowiedzi pod polem
Task (Azure) pokazują tylko zadania z numerem. Pole **Tytuł** (w formularzu „Zadanie” i w oknie „Przypisz zadanie”) ma własną
wyszukiwarkę: po wpisaniu fragmentu tytułu (albo numeru) pod polem pojawia się lista pasujących, niezamkniętych zadań – także bez
numeru; klik albo Enter przy dokładnym tytule wypełnia Task, tytuł, typ i estymatę.

**Godziny w formularzu „Zadanie”:** domyślnie zadanie startuje teraz. Przełącznik **Określ czas trwania** (w prawym górnym rogu panelu) pokazuje pola „Dzień”, „Od” i „Do”
(godziny wpisywane z klawiatury albo z siatki zegara). „Dzień” to domyślnie dziś; wcześniejsza data dopisuje wpis do tamtego dnia
(wymaga godziny „Do” – wpis nie może trwać w przeszłości) i przełącza listę na ten dzień.
Po „▶ Rozpocznij” / „＋ Dodaj wpis” formularz wraca do stanu domyślnego (także oba przełączniki). Przycisk **Anuluj** na końcu nagłówka panelu (widoczny tylko, gdy w formularzu coś jest) czyści
wszystko: pola, User Story i zakres godzin. Puste „Do” = zadanie trwa od podanej godziny (bieżący wpis kończy się wtedy na tej
godzinie); wypełnione „Do” dopisuje zakończony wpis wstecz (przycisk zmienia się na „＋ Dodaj wpis”). Przerwy w tym czasie są
przycinane lub dzielone automatycznie, a nachodzące wpisy zadań – po potwierdzeniu. Zakres przed rozpoczęciem dnia albo w czasie,
gdy praca była zatrzymana, dostaje własne znaczniki rozpoczęcia / wznowienia i zatrzymania. Godzin w przyszłości, „Do” wcześniejszego
niż „Od” oraz zakresu przechodzącego przez zatrzymanie pracy aplikacja nie przyjmie. Przełącznik zostaje włączony po dodaniu, żeby
łatwo dopisać kilka wpisów.

W „Liście zadań” podsumowania dnia trwające zadanie jest zawsze na górze.

**Estymata z godzin „od – do”:** ikona obok pola „Estymata (czas)” (nowe zadanie i edycja wpisu) otwiera okienko, w którym
podajesz godzinę od i do (wpisując albo z siatki zegara), a aplikacja sama wylicza czas – `8:00`–`16:30` to `8:30`,
`22:00`–`02:00` to `4:00` (przez północ). Są tam też gotowe wartości (0:30 … 8:00). Estymatę nadal można wpisać ręcznie.

Każda karta (zadanie i przerwa) ma pole **komentarza**; komentarze trafiają do podsumowania. Pole jest wielolinijkowe i rośnie
razem z tekstem – długi komentarz zawija się, zamiast chować za krawędzią. Enter zatwierdza, Shift+Enter wstawia nową linię.

**Godzina rozpoczęcia / zatrzymania / wznowienia pracy** – ołówek przy zdarzeniu na osi czasu otwiera okno z godziną. Razem ze
zdarzeniem przesuwa się krawędź wpisu, który wtedy ruszył albo został zamknięty (np. „Rozpoczęto pracę” 10:00 → 7:00 wydłuża
pierwszy wpis do 7:00 i koryguje licznik dnia). Zdarzenia muszą zachować kolejność i nie mogą być w przyszłości.
W tym samym oknie jest **Usuń** – kasuje przypadkowe „Zakończono pracę” / „Wznowiono pracę” (po omyłkowym kliknięciu potrafi się
ich narobić). Znika tylko znacznik na osi: wpisy zadań i przerw oraz stan dnia zostają bez zmian, więc jeśli zdarzenie przecięło
wpis, popraw jego godziny ołówkiem. „Rozpoczęto pracę” nie ma „Usuń” – to początek dnia.

**Zakładki głównego widoku: Taski / UserStory** (nad formularzem „Zadanie”). „Taski” to wszystko jak dotąd: formularz
i oś czasu opisana wyżej. „UserStory” chowa formularz i oś czasu – zostaje sama lista „Lista moich zadań” (zawsze na dziś, bez wyboru
dnia; z filtrem), która jak w AsystentCzasu pokazuje kafle wszystkich User Story ze sprintu (checkbox **Tylko moje** nad listą
zawęża kafle do historyjek przypisanych do Ciebie – po koncie albo nazwie z Azure – oraz tych, pod którymi masz taski; wybór jest
zapamiętywany): numer (link do Azure), tytuł, stan,
**Estymata** (Story Points z Azure czytane jak godziny i pokazywane **jako czas** – wpisane 2 to „02:00”, 13.5 to „13:30”;
w Azure to nadal pole Story Points, a oryginalną liczbę SP widać w dymku; historyjka bez SP – suma estymat tasków, h:mm), **Dziś** (czas
tasków dzisiaj, zegar), **Łącznie** (czas zanotowany w Azure – Completed Work **wszystkich** tasków
historyjki, także cudzych, dociągany przy odświeżeniu sprintu – plus lokalny czas jeszcze nie wysłany; jedna wartość, widać ile
historyjka zajęła, zanim cokolwiek naliczysz lokalnie), liczbę tasków, przypisanie; przy niezsynchronizowanych taskach samolocik z liczbą (wysyła taski
tej historyjki), a otwarta historyjka (New / Active) ma pod nagłówkiem prostą formatkę „tytuł + estymata + Dodaj”: nowy task trafia na listę ze
stanem New pod tą historyjką (typ „zadanie”), numer dostanie w Azure przy wysyłce; wpisany, niewysłany tekst nie ginie przy
odświeżaniu listy. W kaflu są taski historyjki
(także zamknięte): tytuł w pierwszej linii, pod nim tag typu, stan i osoba przypisana w Azure (nowy task bez numeru pokazuje
Ciebie – przy wysyłce zostanie przypisany do Ciebie); ich czasy są domyślnie schowane – strzałka „pokaż / ukryj szczegóły” przy tasku rozwija wiersz
„Estymata: 18:00 · Dziś: 00:04 · Łącznie: 02:04 2.07 h” (Łącznie = czas zanotowany w Azure + lokalny jeszcze nie wysłany, obok ten sam
czas w jednostce Azure – godziny dziesiętnie; „Dziś” tylko, gdy jest większe od zera) oraz tagi taska z Azure; kafel historyjki ma
przy „Łącznie” także godziny dziesiętne i swoje tagi. Rozwinięcie zostaje do przeładowania strony. Task **bez numeru Azure** (jeszcze
nie wysłany) ma dodatkowo kosz – usuwa go z listy (tylko bez wpisów na osi czasu; z wpisami – komunikat, co zrobić). Obok są same ikony (opisy w dymkach): ▶ Rozpocznij / Wznów / Wróć (zakłada
wpis dziś i od razu przełącza na zakładkę Taski z osią czasu na dzisiaj), ■ Zatrzymaj, ✕ Zamknij task (stan Closed; trwający jest
najpierw zatrzymany), synchronizacja i edycja.
**Przekroczona estymata** jest wyróżniona graficznie (lekkie czerwone tło, czerwona krawędź i czerwone wartości, bez opisów):
task – gdy czas łączny przekroczy jego estymatę; User Story – gdy suma czasu jej tasków przekroczy estymatę historyjki (Story
Points czytane jak godziny: 21 SP = 21 h; bez SP – suma estymat tasków). Na osi czasu kartę taska
po estymacie wyróżnia to samo tło.

Na **zamkniętej User Story** nie da się nic wznowić ani założyć: jej taski mają nieaktywny przycisk „Zamknięta US” i nie ma formatki dodawania,
karty takich zadań na osi czasu nie mają X ani „Wznów” / „Wróć” (zostaje strzałka szczegółów, kosz i ołówek – w edycji można przepiąć
historyjkę), a w panelu „Lista zadań” zamiast „Wznów” jest nieaktywne „Zamknięta US” (historyjki zamkniętej nie ma też w przełączniku
„Wskaż User Story”). Dzisiejsze taski bez historyjki są w kaflu „Bez User Story”. Filtr działa w obu zakładkach (w UserStory po numerze
i tytule historyjki albo jej tasków), wybrana zakładka jest zapamiętana.

**Przerwa → zadanie** – przycisk „Przypisz Task” na karcie przerwy (także trwającej; okno „Przypisz Task do przerwy”). Okno otwiera się puste: podajesz zadanie – wpisując je albo
klikając **lupę przy polu Task (Azure)**, która otwiera wyszukiwarkę po liście zadań (tylko zadania z numerem Task (Azure), bez zamkniętych, ostatnio używane na górze;
klik albo Enter wypełnia Task, tytuł, typ i estymatę) – i godzinę, od której trwa: zostawiona bez zmian zamienia całą przerwę, późniejsza dzieli wpis – do niej przerwa,
od niej zadanie (trwająca przerwa liczy dalej już jako zadanie). Jeśli takie zadanie było już dziś, dochodzi do niego kolejny wpis.

Ikona ✎ pozwala poprawić godziny wpisu, ID/tytuł/typ/estymatę zadania, podpiętą User Story (zmiana albo odpięcie – dotyczy
wszystkich wpisów zadania) i komentarz. Karta zadania z historyjką pokazuje ją w linii etykiet nad tytułem, obok typu
(„User Story: #400 …”); w „Liście zadań” podsumowania dnia i w wersji tekstowej historyjka jest przy zadaniu („↳ #400 …”). Licznik wpisu (lewa kolumna) ma po „/” ten
sam czas w jednostce Azure („00:04:12 / 0.07” – godziny dziesiętnie, do 0,01 h). Szczegóły czasu zadania są domyślnie schowane –
strzałka „pokaż / ukryj szczegóły” (pierwsza ikona na karcie) rozwija linię „Estymata: 03:00 · Dziś: 00:04 · Łącznie: 02:04”
(Łącznie = czas zanotowany w Azure + lokalny jeszcze nie wysłany, ze wszystkich dni po numerze Azure; bez estymaty – kreska);
rozwinięcie zostaje do przeładowania strony. Ta sama linia jest zawsze
w „Liście zadań” podsumowania dnia. Gdy zadanie ma podpiętą User Story, pole „Typ” w oknie edycji jest ukryte – typ wynika z historyjki
(task pod User Story to zawsze „zadanie”, kategoria praca); po odpięciu historyjki pole wraca. Godzinę wpisuje się z klawiatury
(`930`, `9:30`, `9.30`, samo `9` = 09:00) albo wybiera z **siatki** pod ikoną zegara: 24 godziny i 60 minut widoczne naraz,
bez przewijania (klik w godzinę, potem w minutę). Strzałki ↑ ↓ zmieniają o minutę, z Shift o 5. Godziny edytuje się z dokładnością
do minuty; godzina, której nie zmienisz, zachowuje oryginalne sekundy (edycja samego komentarza nie przesuwa czasu).
Dzień zostawiony bez „Zakończ pracę” jest zamykany o północy (albo przy następnym uruchomieniu) **o zwykłej godzinie końca pracy**
z ustawień („Zwykle pracuję od … do …”, domyślnie 8:00–16:00): otwarta **przerwa** trwa do tej godziny (zadanie 9:00–10:00 i wyjście
daje 1:00 pracy i przerwę do 16:00 – pula i brak godzin liczą się uczciwie), a przerwa zaczęta po tej godzinie znika; otwarte
**zadanie** dostaje koniec o zwykłej godzinie (zaczęte po niej – 23:59:59) i czerwony znacznik „zamknięty automatycznie” na karcie –
popraw godzinę końca (ołówek albo klik w godziny), wtedy znacznik znika. Zwykła godzina rozpoczęcia jest podpowiedzią „Od” przy
„Określ czas trwania” na dniu bez wpisów. Nowy dzień trzeba rozpocząć ponownie.

**Wpisy nie mogą nakładać się w czasie** – inaczej te same minuty liczą się podwójnie (dzień i kafelki są zawyżone,
a godzina na wykresie miałaby ponad 60 min). Gdy przy edycji nowe godziny nachodzą na sąsiedni wpis, aplikacja pyta,
czy go przyciąć (np. cofasz start zadania o 10 min → poprzednia przerwa kończy się 10 min wcześniej). Jeśli inny wpis
znalazłby się w całości w środku edytowanego, zmiana jest blokowana. Nakładki, które już są w danych dzisiejszego dnia,
pokazuje żółty pasek nad listą z przyciskiem **Napraw** (wcześniejszy wpis kończy się tam, gdzie zaczyna się następny);
na wykresie aktywności taka godzina jest przeskalowana do 60 min i opisana pod wykresem.

## Lista zadań (panel wysuwany)


Przycisk ☰ jest obecnie **ukryty** (panel zostaje w kodzie – rejestr dalej działa w tle, zadania trafiają do niego same).
Wysuwał z lewej **listę zadań** – rejestr wszystkich zadań, nad którymi pracujesz, żeby nie
wpisywać ich każdego dnia od nowa. Trafiają tam same: każde zadanie rozpoczęte w aplikacji (z Task (Azure) albo z samym
tytułem), także te z dni sprzed wprowadzenia listy. Zadania łączą się po ID Azure, a bez ID – po tytule.

- **Wyszukiwanie** po ID lub tytule, potem **▶ Wznów** – zadanie trafia na dzisiejszą listę i od razu liczy czas
  (z tym samym typem i estymatą). Zadanie, które trwa, jest na górze listy i ma „trwa…” zamiast przycisku.
- **Stan** każdej karteczki wynika z użycia i nie wybiera się go ręcznie: *New* – jeszcze bez wpisów, *Active* – ma wpisy
  (rozpoczęte), *Closed* – zamknięte. Na karteczce w panelu stan jest etykietą; zamknięte zadanie ma zamiast „Wznów” niebieski
  przycisk **Wróć** (Active + od razu nowy wpis). Zamyka się ikoną **X** na karteczce w panelu (obok ołówka i kosza;
  trwające zadanie jest najpierw zatrzymywane) albo na karcie zadania na głównej liście dnia (tak jak „Wznów”, tylko na ostatnim (zamknij; tak jak „Wznów”, tylko na ostatnim
  wpisie danego zadania w dniu; zadanie dodane z formularza drugi raz tego samego dnia – ten sam numer albo tytuł – dostaje kolejny
  wpis, a nie osobną kopię; kopie z wcześniejszych danych są scalane automatycznie) – ustawia
  Closed, a jeśli zadanie właśnie trwa, zatrzymuje je i zaczyna przerwę (czas leci dalej, dopóki nie rozpoczniesz nowego zadania).
  Zamknięte zadanie ma na karcie napis „Closed”, a zamiast „Wznów” niebieski przycisk **Wróć**, który przywraca stan Active
  i od razu wznawia zadanie (nowy wpis liczy dalej, jak po „Wznów”). **Closed chowa zadanie z panelu**; wpisy i czas zostają,
  a opcja „pokaż też zamknięte” pozwala je zobaczyć i przywrócić. Rozpoczęcie pracy nad zadaniem zawsze ustawia je na Active.
- **Edycja z listy:** ołówek na karteczce otwiera okno z polami Task (Azure), tytuł, typ, estymata i stan. Zmiana obejmuje
  wpisy tego zadania ze wszystkich dni (np. nadanie ID zadaniu, które miało sam tytuł). Obok jest kosz – usuwa zadanie z listy; jest zablokowany, gdy zadanie ma już wpisy na liście dnia (dymek podaje ile).
- **Wyczyść listę** (przycisk obok nagłówka panelu): zadania bez wpisów są usuwane, a te z wpisami – ich czas musi zostać –
  dostają stan Closed i znikają z listy; „pokaż też zamknięte” pozwala je przywrócić. Pobrane User Story też są usuwane
  (wracają po odświeżeniu sprintu). Przed wykonaniem aplikacja pyta i podaje liczby.
- **User Story w formularzu „Zadanie”:** przełącznik **Wskaż User Story** w nagłówku panelu (obok „Określ czas trwania”).
  Domyślnie jest wyłączony i formularz działa jak zwykle. Działa na **aktywnych User Story ze sprintu wybranego w górnej belce** –
  bez nich przełącznik jest nieaktywny (dymek podpowiada wybór sprintu); historyjki nie da się założyć w aplikacji. Na historyjkach
  nie liczy się czasu (story pointy) – są tylko **rodzicami** nowych tasków; rodzica widać pod tytułem karteczki i można go zmienić w edycji. Po włączeniu pod polami
  po jego włączeniu obok pojawia się drugi przełącznik **Moje UserStory** (zawsze domyślnie włączony – po starcie i po „Anuluj”): włączony –
  wyszukiwarka podpowiada tylko historyjki sprintu przypisane do Ciebie (po koncie albo nazwie z Azure); wyłączony – wszystkie
  historyjki sprintu bez względu na osobę. Po włączeniu przełącznika
  pojawia się wiersz: **User Story (nr)** i **User Story (tytuł)** – oba pola to wyszukiwarki: wpisanie fragmentu numeru albo tytułu
  (albo klik w pole) pokazuje listę pasujących historyjek ze sprintu (numer, tytuł, stan, SP, przypisanie); klik, ↓ albo Enter
  wybiera i wypełnia oba pola, pełny numer wybiera od razu;
  numer, który nie jest aktywną historyjką, świeci na czerwono i blokuje dodanie. Wiersz historyjki stoi **nad** polami zadania.
  W tym trybie każdy task jest **nowym taskiem w Azure**: **tytuł jest wymagany**, a pola Task (Azure) nie ma – numer nada Azure
  przy imporcie. Wyszukiwarka pod tytułem nie podpowiada wtedy istniejących zadań (powstaje nowy task). Pole „Typ”
  znika – task pod User Story ma typ „zadanie” (kategoria praca), bo w Azure historyjka jest już przypisana do konkretnego Feature.
  Wybrana historyjka dostaje automatycznie stan Active (to samo przy przypisaniu rodzica w edycji z listy). Zadanie z historyjką ma ją
  jako rodzica (widać ją na karteczce w liście zadań i na karcie dnia), a bez numeru Azure trafia do eksportu jako nowy task. Po dodaniu
  przełącznik zostaje włączony (numer i tytuł się czyszczą – historyjkę wskazuje się dla każdego taska). Autouzupełnianie z wcześniejszego
  zadania, które ma historyjkę, samo włącza przełącznik i ją ustawia.
- **Wysłanie nowych tasków do Azure:** przez REST tworzy je „Wyślij do Azure” (albo samolocik), a w pliku CSV trafiają do **tego samego pliku** co aktualizacja czasu (blok Azure w oknie
  „Eksport”, przycisk „Pobierz CSV”). Gdy w pliku są nowe taski, ma on **format drzewa** Azure (tak jak eksport zapytania typu
  „Tree of work items”), bo import Azure nie przyjmuje pustych komórek w kolumnie „Parent” („Parent link cannot be empty”):
  - na górze istniejące taski – ID, `Work Item Type = Task`, tytuł w `Title 1`, `Completed Work`, estymata / pozostało (jak dotąd),
  - dla każdej historyjki wiersz rodzica: jej ID, typ (`User Story` albo `Product Backlog Item` – z importu) i tytuł w `Title 1`;
    pozostałe pola puste, więc Azure jej nie zmienia, tylko wskazuje jako rodzica,
  - pod nim nowe taski: **puste ID** (Azure je utworzy), `Task`, tytuł w `Title 2` (= dziecko historyjki), `Area Path` / `Iteration Path`
    przepisane z historyjki, `Assigned To` – osoba, która najczęściej występuje w kolumnie „Assigned To” tasków z ostatniego importu
    (czyli Ty; gdy jej brak – osoba z historyjki), `Completed Work` i estymata. Nowy task zamknięty w aplikacji (X) trafia do pliku,
    jeśli ma naliczony czas – ze stanem `State = Closed` i powodem `Reason = Completed` (Azure wymaga powodu przy
    zamknięciu; to domyślny powód zamknięcia taska w szablonie Agile); pozostałe mają pusty stan i powód (Azure nada domyślne).
  Bez nowych tasków plik jest płaski jak wcześniej (ID, Work Item Type, opcjonalnie Title, Completed Work…). Po imporcie w Azure
  wyeksportuj taski jeszcze raz i zaimportuj tutaj – aplikacja rozpozna task **po tytule**, nada mu numer i przeniesie na niego cały
  naliczony czas.
- Karteczka pokazuje typ, czas łączny ze wszystkich dni (i estymatę) oraz datę ostatniej pracy. Zwija go przycisk „« Zwiń” na dole panelu (jak w Azure DevOps), Esc albo kliknięcie gdziekolwiek poza panelem.

Rejestr jest częścią danych aplikacji (kopia JSON).

## Typy zadań

Listę typów definiuje się w **Ustawieniach → Typy zadań** (prosta lista z ikonami edycji i usuwania, pod nią pole
„nazwa + kategoria + Dodaj”). Każdy typ wskazuje jedną z czterech **kategorii bazowych** (grup czasu) – *praca*, *scrum*, *inne*
albo *przerwa* – i to od niej zależy liczenie czasu (obligo, pula przerwy, nadgodziny, wykres, podsumowanie).
Domyślne typy, w tej kolejności: **zadanie** (praca), **scrum** (grupa scrum), **inne** (grupa inne), **przerwa** (grupa przerwa),
**utrzymanie środowisk**, **IT Risk** i **organizacyjne** (wszystkie trzy liczone jako praca). Typ **przerwa** służy do uzupełniania
luk wstecz („Określ czas trwania” w formularzu): czas liczy się jak zwykła przerwa (pula „inne + scrum + przerwa”, nie praca),
a tytuł jest opcjonalny – pusty wpis dostaje nazwę „przerwa”. Przerwa wstawiona w środek zadania dzieli jego wpis. Karta takiej
przerwy nie ma etykiety „Brak ID Azure”. Typ „przerwa” jest dopisywany jednorazowo także do istniejących ustawień (pod „inne”),
chyba że lista ma już typ o tej nazwie. Dane ze starszą listą typów są aktualizowane jednorazowo przy wczytaniu: „praca” → „zadanie”, „wsparcie produkcji” /
„utrzymanie środ.” → „utrzymanie środowisk”, „organizacyjne” zaczyna liczyć się jako praca, dochodzą IT Risk i scrum (tuż pod „zadanie”; „organizacyjne” ląduje na końcu listy), a typy
„lunch” i „daily” znikają z listy (ich dotychczasowe wpisy dalej liczą się tak jak wcześniej – jako przerwa / scrum). Grupa czasu „organizacyjne” została
przemianowana na **„scrum”**, a typ „scrum” przeniesiony do niej z grupy „przerwa” – obie grupy schodzą z puli przerwy, więc
sumy dni się nie zmieniają, zmienia się tylko podział (kolor na wykresie, sekcja „Scrum” w podsumowaniu, kolumna w CSV).
Typy dodane lub przemianowane ręcznie zostają bez zmian.

- Zmiana nazwy lub kategorii typu działa na wszystkie jego zadania, także z poprzednich dni.
- Usunięcie typu nie rusza czasu: zadania zostają w jego kategorii bazowej (etykieta wraca do nazwy kategorii).
  Musi zostać co najmniej jeden typ.
- Zadanie typu „przerwa” zachowuje się jak przerwa także dla przycisku **Przerwa / Wznów ostatnie zadanie** – wznowienie wraca do
  ostatniego zadania, które przerwą nie jest.
- W podsumowaniu nazwane przerwy mają sekcję „Przerwy nazwane”; wiersz „Przerwy” to suma wszystkich przerw.
- Dane sprzed wprowadzenia typów (zadania „praca” / „organizacyjne”) działają bez migracji.

## Format czasu

Wszędzie – w interfejsie i w wersji tekstowej podsumowania – czas jest w formacie **godziny:minuty**, np. `1:32`.
Dotyczy to także limitów w ustawieniach; eksport CSV podaje czasy dokładniej, jako `h:mm:ss` (żeby sumy w Excelu się zgadzały). Pola czasu (estymata, limity dnia) przyjmują `8:30`;
dla wygody wpisane `8.5` lub `8,5` jest od razu zamieniane na `8:30`.

## Kafelki

Kafelki **Nadgodziny** i **Czas do odpracowania** pokazują się tylko wtedy, gdy mają wartość większą od 0:00 (samotny zajmuje
całą szerokość); przy 0:00 są ukryte. Obligo i limity we wszystkich kafelkach pochodzą z Ustawień (dzień pracy − maks. przerwa).

- **Zadania (praca)** – suma zadań typu praca vs obligo (dzień − przerwa).
- **Inne + scrum** – wspólna pula z limitem (domyślnie 2:00): zadania grup *inne* i *scrum* oraz przerwy (automatyczne i nazwane). Rozbicie na scrum / inne / przerwę jest w „Podsumowaniu dnia”.
- **Łącznie** – cały naliczony czas dnia vs 8 h; „do końca” = ile zostało do 8 h.
- **Nadgodziny** – są dopiero wtedy, gdy **cały dzień (zadania + pula inne / scrum / przerwa) przekroczy dzień pracy (8 h)**, i tylko
  z pracy ponad obligo: nadgodziny = mniejsza z wartości „praca − 6 h” i „cały dzień − 8 h”. Przykłady: 7 h pracy + 0:30 przerwy
  = 7:30 → brak nadgodzin; 7 h pracy + 2 h przerwy = 9 h → 1:00; 6 h pracy + 3 h przerwy = 9 h → brak (praca nie przekracza obliga).
  **Dzień jest zaliczony w chwili, gdy praca nad zadaniami osiągnie obligo 6 h** – niezależnie od tego, ile trwały przerwy
  (1:30 przerwy = wychodzisz o pół godziny wcześniej, 2:30 = dzień jest dłuższy; ani jedno, ani drugie nie jest „do odpracowania”).
- **Czas do odpracowania** – tylko dla zamkniętego dnia: brakująca praca do obliga 6 h. W trakcie dnia kafelek pokazuje 0:00,
  a to, ile pracy jeszcze zostało, jest w linii nad licznikiem. Limit przerwy (2 h) służy tylko do kolorowania kafelka „Inne + scrum”.

Linia nad licznikiem: przed zaliczeniem dnia „praca 4:30 / 6:00 · do obliga 1:30”, po zaliczeniu „obligo zaliczone o 14:00 ·
nadgodziny po 8:00 dnia”, a gdy nadgodziny już naliczono – „od 16:45 nadgodziny (1 h 20 min)”.
Licznik dnia nadal pokazuje całą obecność (praca + pula), a „Łącznie x / 8:00” w podsumowaniu jest tylko informacją.

Limity (dzień pracy `8:00` / przerwa `2:00`, wpisywane jako czas), typy zadań, kopia zapasowa (eksport/import JSON)
i czyszczenie dnia są w oknie **Ustawienia** (zębatka w górnym pasku).

## Podsumowanie miesiąca

Panel pod „Podsumowaniem dnia”: na górze statystyka miesiąca, pod nią – po kliknięciu **Rozwiń szczegóły** – lista
wszystkich dni (chowa ją **Ukryj szczegóły**, dostępne nad i pod listą; domyślnie lista jest zwinięta). (◀ ▶ zmieniają miesiąc, „Bieżący” wraca; panel sam
przechodzi na miesiąc dnia wybranego w podsumowaniu dnia). Soboty i niedziele są wyróżnione tłem i czerwonym skrótem dnia,
dzisiejszy dzień ma niebieski znacznik. Kliknięcie wiersza pokazuje ten dzień w „Podsumowaniu dnia” i na wykresach.

- **Dzień roboczy z pracą** – trzy wartości: praca nad zadaniami, pula **Inne + scrum** (scrum + inne + przerwa, jak na kafelku;
  żółta po przekroczeniu limitu, rozbicie w dymku po najechaniu) i czas do odpracowania (żółty). Gdy nie ma nic do odpracowania, a są nadgodziny, trzecia kolumna pokazuje je jako `+0:30`.
- **Dzień wolny** oznacza się ręcznie, wybierając **rodzaj: urlop, święto albo L4** (rodzaj „szkolenie” zniknął z menu jako
  mylący; dni oznaczone nim wcześniej wyświetlają się bez zmian). Menu z rodzajami otwiera
  przycisk ze strzałką **▾** w panelu „Dzień pracy” (sama ikonka, opis w dymku; dla dzisiaj, dopóki praca nie jest rozpoczęta) albo kółko **W** na końcu
  wiersza dowolnego dnia roboczego na liście miesiąca – także wstecz, gdy się zapomniało, i z wyprzedzeniem. Ponowne kliknięcie
  pozwala zmienić rodzaj albo wybrać „Cofnij dzień wolny”. Wiersz pokazuje rodzaj na niebiesko, a kółko jego skrót (U, Ś, Sz, L4);
  statystyka miesiąca podaje liczbę dni wolnych z podziałem na rodzaje, a kolumna „Dzień wolny” w CSV „Dni” – rodzaj.
- **Dzień roboczy bez wpisów i bez oznaczenia** – żółte „brak wpisów” (sygnał, że trzeba go oznaczyć jako wolny albo uzupełnić);
  dzisiejszy: „nie rozpoczęto”, przyszłe: „—”.
- **Sobota / niedziela albo dzień wolny z pracą** – zamiast trzech wartości: „nadgodziny H:MM” (cała praca tego dnia)
  i drobnym drukiem pula „inne + scrum”. W dzień oznaczony jako wolny nie ma obliga ani czasu do odpracowania – także na kafelkach
  i w podsumowaniu dnia cała praca liczy się jako nadgodziny.

Statystyka miesiąca (nad listą): dni robocze (pomniejszone o oznaczone dni wolne), dni wolne, dni przepracowane (osobno
te w weekend / dzień wolny), dni robocze bez wpisów, praca nad zadaniami łącznie, **praca w dni robocze względem obliga**
(bez pracy weekendowej – ta jest w nadgodzinach), pula **Inne + scrum** względem limitu (limit dzienny × dni pracy) z rozbiciem
na scrum / inne / przerwę, średnia pracy i puli na dzień, suma do odpracowania, nadgodziny (w tym weekendy i dni wolne)
oraz bilans = nadgodziny − do odpracowania. Święta nie są rozpoznawane automatycznie – oznacz je jako dzień wolny. Arkusz CSV „Dni” ma kolumnę „Dzień wolny”
i zawiera także dni wolne bez żadnych wpisów.

## Bilans godzin

Panel pod „Podsumowaniem miesiąca” odpowiada na pytanie „czy nie brakuje mi godzin przed rozliczeniem”. Rozliczenie jest
miesięczne i kwartalne, więc panel opiera się o **pełne okresy kalendarzowe** i liczy dokładnie tak samo jak „Podsumowanie
miesiąca” (te same wiersze dzienne – dla miesiąca oba panele pokazują ten sam bilans). Okres: **Dzień / Tydzień / Miesiąc /
Kwartał**, z nawigacją ◀ ▶ i „Bieżący”.

- **Dzień roboczy** = pn–pt bez oznaczonego dnia wolnego (urlop, święto, szkolenie, L4 – oznaczenia z „Podsumowania miesiąca”);
  wymagane = dni robocze × obligo. Święto czy urlop zmniejsza więc wymagane, a praca w sobotę, niedzielę albo dzień wolny
  w całości liczy się jako nadgodziny.
- **Bilans** – główna liczba: nadgodziny − do odpracowania (na zielono nadwyżka, na żółto brak). Do odpracowania liczy się tylko
  za dni zamknięte (dzisiejszy dzień jeszcze trwa). **Dni robocze bez wpisów** nie wchodzą do bilansu – panel je wylicza, żeby
  oznaczyć je jako wolne albo uzupełnić.
- **Tydzień** skupia się na dniach roboczych i **na przełomie miesięcy jest dzielony na części** – każda liczy się do swojego
  miesiąca (np. tydzień 40: wrzesień 28–30.09, 3 dni robocze, i październik 01–04.10, 2 dni robocze). Każda część ma własny bilans
  i listę dni: praca i wynik dnia (−brak / +nadgodziny), wolne, weekend, praca w weekend, brak wpisów, dziś w toku, dni przed Tobą.
  Klik w dzień pokazuje go w „Podsumowaniu dnia”.
- **Miesiąc** – pełny miesiąc: dni robocze (z rodzajami dni wolnych), wymagane obligo, praca (w tym dziś, w tym weekend / wolne),
  dni przepracowane, praca w dni robocze względem obliga, do odpracowania, nadgodziny, pozostałe dni robocze, dni bez wpisów
  i pula „inne + scrum + przerwa” względem limitu.
- **Kwartał** – to samo dla całego kwartału plus tabela trzech miesięcy: dni robocze (minus dni wolne), wymagane, praca (⚠ = dni
  robocze bez wpisów), bilans i wiersz sumy kwartału. Klik w miesiąc przełącza panel na ten miesiąc.
- Dla okresu przyszłego: ile będzie do przepracowania (dni robocze × obligo, z uwzględnieniem oznaczonych dni wolnych).

## Aktywność (wykres)

Panel **Aktywność** pod „Dniem pracy” to wykres kolumnowy **całej doby (0:00–24:00)**: każda kolumna to jedna godzina,
a jej wysokość to liczba minut (0–60) z podziałem na pracę, scrum, inne i przerwę (cztery kolory – „inne” jest oddzielone od przerw). Pokazuje dzień wybrany
w „Podsumowaniu dnia” (domyślnie dziś) i odświeża się na bieżąco. Najechanie lub fokus klawiaturą (Tab) na kolumnie
pokazuje dokładne czasy; te same liczby są w rozwijanej **Tabeli**. Wykres to czysty SVG generowany w JS – bez bibliotek.
Zakres godzin ustawiają stałe `ACT_FROM` / `ACT_TO` w `app.js`.

Przycisk **Wykres** w nagłówku panelu otwiera okno **Wykres dnia** – szczegółowy obraz tego samego dnia, pomyślany
do pokazania, jak bardzo dzień był poszatkowany. Oś X to godziny doby (00:00–23:00), oś Y to minuta danej godziny
(0:00 na dole, 60:00 u góry). **Każdy wpis jest osobnym fragmentem** w miejscu, w którym faktycznie trwał, więc
przerwania i skakanie między zadaniami widać jako pocięte kolumny. Najechanie na fragment pokazuje dymek: zadanie
(ID + tytuł) albo „Przerwa”, typ, godziny od–do z czasem trwania i komentarz. Kropki z kreską oznaczają zdarzenia dnia:
zielona – rozpoczęcie pracy, czerwona – zatrzymanie, niebieska – wznowienie (dymek podaje godzinę). W nagłówku okna jest
krótka statystyka: liczba wpisów, średni czas na wpis i liczba zatrzymań pracy. Lista „Dzisiaj” zostaje bez zmian.

## Eksport CSV

Przycisk **Eksport** w nagłówku panelu „Podsumowanie dnia” otwiera okno eksportu: wybór zakresu i przyciski
**Pobierz** – arkusze CSV, plik do importu w Azure Boards oraz kopia zapasowa JSON. (W ustawieniach została tylko kopia JSON z importem.)

Bez bibliotek – plik jest składany w JS i pobierany przez przeglądarkę. Separator `;`, kodowanie UTF-8 z BOM
(otwiera się poprawnie w polskim Excelu). Czasy trwania są **co do sekundy** (`h:mm:ss`) – Excel traktuje je jak czas,
więc dają się sumować, a suma zadań zgadza się z sumą dnia (w interfejsie czasy są zaokrąglane do minut).
Estymata zostaje jako `h:mm`.

**Zakres** (lista na górze okna): wszystkie dni, miesiąc (miesiąc dnia wybranego w „Podsumowaniu dnia”) albo
**konkretny dzień** – po jego wybraniu pojawia się pole daty (domyślnie dzień z podsumowania, można wskazać dowolny).
Zakres trafia do nazwy pliku, np. `liczmiczas-wpisy-2026-09.csv` albo `liczmiczas-dni-2026-09-19.csv`.

- **Wpisy** – każdy wpis osobno: Data; Lp.; Typ (nazwa); Grupa czasu (praca / scrum / inne / przerwa); ID Azure; Tytuł;
  Start; Koniec (z sekundami); Czas; W toku; Komentarz. Najlepszy do pokazania przerwań i skakania między zadaniami.
- **Zadania** – jeden wiersz na zadanie **zsumowane za wybrany zakres** (dzień / miesiąc / wszystko; zadania łączone po ID Azure,
  bez ID – po tytule): Typ; Grupa czasu; ID Azure; Tytuł; Czas w zakresie (h:mm:ss i dziesiętnie do Azure); Czas łączny (ze
  wszystkich dni); Estymata; Ponad estymatę; Dni; Wpisów; Komentarze. Przerwy automatyczne to jeden wiersz za cały zakres.
- Trzy dawne arkusze są ukryte w oknie (kod został): **Zadania per dzień** – czysta tabela pod tabelę przestawną: Data; Typ; Grupa czasu; ID Azure; Tytuł; Czas dnia;
  Czas łączny (to samo ID we wszystkich dniach); Estymata; Ponad estymatę; Wpisów (na ile kawałków pocięto zadanie);
  Komentarze. Przerwy automatyczne to jeden wiersz na dzień; nazwane (np. lunch) mają własne wiersze.
- **Dni** – jeden wiersz na dzień, liczony tak jak w „Podsumowaniu miesiąca”: Data; Dzień tyg.; Rodzaj dnia (roboczy / weekend /
  urlop / święto / szkolenie / L4); Start; Koniec; Łącznie; Praca; Scrum; Inne; Przerwa; pula „Inne + scrum”; Limit puli;
  Pula ponad limit; Nadgodziny; Do odpracowania; Zadań; Wpisów; Zatrzymań pracy. Praca w weekend albo dzień wolny to w całości
  nadgodziny (bez limitu puli i bez „do odpracowania”); dni wolne bez wpisów też mają swój wiersz.
- **Miesiące** – jeden wiersz na miesiąc objęty zakresem, z liczbami z „Podsumowania miesiąca”: dni robocze / wolne / przepracowane /
  bez wpisów, praca łącznie i w dni robocze względem obliga, scrum, inne, przerwa, pula z limitem, do odpracowania, nadgodziny
  (w tym weekendy i dni wolne) oraz bilans (osobno znak „na plus / na minus” i wartość, bo Excel nie lubi ujemnego czasu).

Komórki są cytowane wg RFC 4180 (średniki, cudzysłowy i entery w tytułach / komentarzach nie psują kolumn), a tekst
zaczynający się od `=`, `+`, `-` lub `@` dostaje na początku apostrof, żeby Excel nie potraktował go jak formuły.

## Import do Azure Boards

W oknie „Eksport” jest blok Azure z przyciskami **Wyślij do Azure** (REST przez SSO – opis wyżej) i **Pobierz CSV** – jeden plik, który aktualizuje czas istniejących
tasków i (gdy takie masz) tworzy nowe taski pod User Story. Plik jest w formacie, którego oczekuje *Boards → Queries →
Import work items* (przecinek, UTF-8, kropka dziesiętna) i zawiera **tylko zadania z ID Azure**, jeden wiersz na ID, jako
`Work Item Type = Task` (User Story i wyżej uzupełniasz ręcznie – nie trafiają do pliku, bo w aplikacji zapisujesz tylko taski).
Kolumny to nazwy pól Azure: `ID`, `Work Item Type`, `Title`, `Completed Work` (godziny dziesiętnie, np. 5.25), a gdy zadanie
ma estymatę – także `Original Estimate`. Kolumna `Remaining Work` jest tylko w pliku tworzącym nowe taski: nowe dostają `0`
(przy tworzeniu Azure wymaga niepustej wartości, a organizacja nie pozwala pola wypełniać – więc nic nie szacujemy),
istniejącym zostaje pusta komórka (bez zmiany pola). Nic poza tym, bo importer odrzuca nieznane
kolumny. Zakres eksportu decyduje, **które** zadania trafią do pliku (te, nad którymi pracowałeś w zakresie).

Dwie opcje w oknie:
- **Completed Work = „Łącznie”** (domyślnie) – Azure *zastępuje* wartość pola, nie dodaje, więc do pola trafia suma: czas już
  zanotowany w Azure + lokalny jeszcze nie wysłany (ze wszystkich dni, także spoza zakresu) – czas dopisany w Boards nie ginie.
  Odznaczone: tylko czas z zakresu (gdy wolisz dopisywać przyrosty ręcznie).
- **Dołącz kolumnę Title** (domyślnie) – Azure nadpisze tytuł zadania tym z aplikacji; odznacz, jeśli wpisujesz skrócone tytuły.

Import w Azure najpierw pokazuje wiersze do przejrzenia i dopiero „Save items” je zapisuje – tam widać, co się zmieni.
Pola Completed / Remaining / Original Estimate istnieją w procesach Agile, Scrum i CMMI; w procesie Basic ich nie ma.

## Podsumowanie dnia

Zadania są łączone między dniami **wyłącznie po ID Azure** (czas „łącznie”, porównanie z estymatą).
Zadanie bez ID jest osobnym zadaniem każdego dnia, nawet gdy tytuł się powtarza.

Lista sum pokazuje osobno: Łącznie, Zadania, Scrum, Inne, Przerwa oraz pulę „Inne + scrum + przerwa” z limitem;
zadania grup scrum i inne mają własne sekcje pod listą zadań. Nawigacja po dniach, przycisk odświeżania, opcje: czas z dnia / łączny (to samo ID w innych dniach),
ID zadania, godziny wpisów. Podsumowanie ma widok sformatowany (lista sum, lista zadań, komentarze,
zdarzenia dnia) oraz rozwijaną **wersję tekstową** do skopiowania:

```
Dzień: 11.09.2026
Praca: 06:50 – 15:10 · łącznie 8:20 / 8:00 · nadgodziny 0:15
Zadania: 6:15 / 6:00 · inne + scrum: 2:05 / 2:00 (scrum 0:15, inne 0:00, przerwa 1:50)
Nadgodziny: 0:15 (od 14:50)
Zdarzenia: rozpoczęto 06:50, zakończono 12:00, wznowiono 12:30

Lista zadań:
1 - #12345 Text text text [2:30 / 10:00] → 2h 30m · Azure: 2.5
2 - Brak ID Import parametryzacji – walidator XML [3:45 / 4:00] – czekam na dostęp do bazy → 3h 45m · Azure: 3.75

Scrum:
1 - #777 Daily [0:15] → 15m · Azure: 0.25

Przerwy: 1:50 – kawa
```

Przy każdym zadaniu jest też wartość **„Azure”** – ten sam czas jako liczba godzin dziesiętnie (`0:30` → `0.5`, `1:45` → `1.75`,
`0:20` → `0.33`), gotowa do wpisania w polu Completed / Remaining Work w Azure Boards: w widoku sformatowanym pod czasem
zadania (niebieska), w wersji tekstowej po `· Azure:`. Nie zmienia to niczego w liczeniu – to tylko inny zapis tej samej sumy.

Na końcu każdego wpisu zadania (po `→`) jest dodatkowo czas **zaokrąglony w górę do pełnego kwadransa**
(`10:00` → `10h`, `10:05` → `10h 15m`, `10:16` → `10h 30m`, `10:49` → `11h`). Dotyczy tego samego czasu,
co w nawiasie (z dnia, a w trybie „czas łączny” – łącznego).

Skrót `Ctrl+Shift+S` zatrzymuje bieżące zadanie. Eksport / import danych do JSON w ustawieniach.
