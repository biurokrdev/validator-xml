/* LiczMiCzas – timer dnia pracy i zadań z Azure Boards (bez zależności, localStorage + auto-zapis do pliku JSON). */
(() => {
  "use strict";

  const STORAGE_KEY = "liczmiczas.v2";
  const DEFAULTS = { orgUrl: "", azureProject: "", azureTeam: "", sprintPath: "", sprints: [], workHours: 8, breakHours: 2, dayStart: "08:00", dayEnd: "16:00" }; // dayStart/dayEnd: zwykłe godziny pracy
  // Kategorie bazowe – od nich zależy, jak czas wpisu jest liczony; typy z ustawień są tylko ich nazwanymi wariantami.
  const BASES = { praca: "praca", org: "scrum", other: "inne", break: "przerwa" }; // trzy grupy czasu; "org" to historyczny klucz grupy „scrum” (dawniej „organizacyjne”)
  const DEFAULT_TYPES = [
    { id: "praca", name: "zadanie", base: "praca" },
    { id: "scrum", name: "scrum", base: "org" },
    { id: "inne", name: "inne", base: "other" },
    { id: "przerwa", name: "przerwa", base: "break" }, // czas wolny – liczy się jak zwykła przerwa (np. do uzupełnienia luki wstecz)
    { id: "wsparcie", name: "utrzymanie środowisk", base: "praca" },
    { id: "itrisk", name: "IT Risk", base: "praca" },
    { id: "org", name: "organizacyjne", base: "praca" },
  ];
  const TYPES_VERSION = 9;
  /**
   * Jednorazowe aktualizacje listy typów zapisanej w danych. Nazwy zmienione ręcznie przez użytkownika i jego własne typy zostają.
   *  v2: praca -> „zadanie”, wsparcie produkcji -> „utrzymanie środowisk”, „organizacyjne” liczone jako praca, nowe: IT Risk (praca), Scrum (przerwa)
   *  v3: „utrzymanie środowisk” -> „utrzymanie środ.”, usunięte typy lunch i daily (ich zadania zostają w swojej kategorii bazowej)
   *  v4: „Scrum” -> „scrum” i przeniesiony tuż pod „zadanie”, „organizacyjne” na koniec listy
   *  v5: „utrzymanie środ.” wraca do pełnej nazwy „utrzymanie środowisk”
   *  v8: typ „organizacyjne” liczony jako praca – także w danych, w których został (ręcznie lub przez starą wersję) w grupie scrum
   *  v7: nowa grupa czasu i typ „inne” (liczone w puli razem z przerwą i scrumem), wstawiony pod „scrum”
   *  v6: grupa „organizacyjne” nazywa się „scrum”; typ „scrum” przechodzi z przerwy do tej grupy (obie schodzą z puli przerwy, więc sumy się nie zmieniają)
   */
  function migrateTypes(types, days, from) {
    const byId = (id) => types.find((t) => t.id === id), hasName = (name) => types.some((t) => t.name.trim().toLowerCase() === name.toLowerCase());
    const rename = (id, olds, to) => { const t = byId(id); if (t && olds.includes(t.name.trim().toLowerCase()) && !hasName(to)) t.name = to; };
    if (from < 2) {
      rename("praca", ["praca"], "zadanie");
      const org = byId("org");
      if (org && org.base === "org") org.base = "praca";
      for (const id of ["itrisk", "scrum"]) { const def = DEFAULT_TYPES.find((t) => t.id === id); if (!byId(id) && !hasName(def.name)) types.push({ ...def }); }
    }
    rename("wsparcie", ["wsparcie produkcji", "utrzymanie środ."], "utrzymanie środowisk");
    for (const [id, name] of [["lunch", "lunch"], ["daily", "daily"]]) {
      const t = byId(id);
      if (!t || t.name.trim().toLowerCase() !== name) continue;
      // jak przy ręcznym usuwaniu typu: zadania zapamiętują kategorię bazową usuwanego typu
      for (const day of Object.values(days)) for (const task of day.tasks || []) if ((task.typeId ?? task.type) === id) { task.type = t.base; task.typeId = ""; } // "" = typ usunięty → liczy się kategoria z task.type
      types.splice(types.indexOf(t), 1);
    }
    const scrum = byId("scrum"), orgType = byId("org");
    if (scrum) {
      if (scrum.name.trim() === "Scrum") scrum.name = "scrum";
      types.splice(types.indexOf(scrum), 1);
      types.splice(types.indexOf(byId("praca")) + 1, 0, scrum); // tuż pod „zadanie” (albo na początek, gdy go nie ma)
    }
    if (orgType) { types.splice(types.indexOf(orgType), 1); types.push(orgType); }
    if (scrum && scrum.base === "break") scrum.base = "org";
    const orgLike = byId("org") || types.find((t) => t.name.trim().toLowerCase() === "organizacyjne");
    if (orgLike && orgLike.base !== "praca") orgLike.base = "praca";
    if (!byId("inne") && !hasName("inne")) types.splice((scrum ? types.indexOf(scrum) : types.indexOf(byId("praca"))) + 1, 0, { ...DEFAULT_TYPES.find((t) => t.id === "inne") });
    // v9: typ „przerwa” (kategoria przerwa) – zaraz pod „inne”
    if (!byId("przerwa") && !hasName("przerwa")) { const inne = byId("inne") || types.find((t) => t.name.trim().toLowerCase() === "inne"); types.splice(inne ? types.indexOf(inne) + 1 : types.length, 0, { ...DEFAULT_TYPES.find((t) => t.id === "przerwa") }); }
    return types;
  }
  const H = 3600;

  // Model: state.days[YYYY-MM-DD] = { date, status: "working"|"paused", startedAt, tasks, segments, events }
  //  Type    = { id, name, base: "praca"|"org"|"break" }  – state.settings.types
  //  Task    = { id, wi, title, typeId, type (kategoria bazowa z chwili zapisu – zapas, gdy typ usunięto), estimateH }
  //  Segment = { id, kind: "task"|"break", taskId|null, start, end|null, comment }  – w trakcie pracy dokładnie jeden ma end === null
  //  Event   = { id, type: "start"|"stop"|"resume", at }

  // ---------- Dane ----------
  const normalize = (p) => {
    const settings = { ...DEFAULTS, ...(p?.settings || {}) };
    const types = Array.isArray(settings.types) ? settings.types.filter((t) => t && t.id && String(t.name || "").trim() && BASES[t.base]) : [];
    const days = p?.days && typeof p.days === "object" ? p.days : {}, version = settings.typesVersion || 1;
    settings.types = !types.length ? DEFAULT_TYPES.map((t) => ({ ...t })) : version < TYPES_VERSION ? migrateTypes(types, days, version) : types;
    if (!settings.types.length) settings.types = DEFAULT_TYPES.map((t) => ({ ...t }));
    settings.typesVersion = TYPES_VERSION;
    // rejestr zadań (lista w panelu): klucz = ID Azure albo tytuł; stan New / Active / Closed
    const backlog = p?.backlog && typeof p.backlog === "object" && !Array.isArray(p.backlog) ? p.backlog : {};
    // historyjki (User Story / PBI) z importu Azure – tylko jako rodzice dla nowych tasków, czasu się na nich nie liczy
    const stories = p?.stories && typeof p.stories === "object" && !Array.isArray(p.stories) ? p.stories : {};
    return { settings, days, backlog, stories };
  };
  let state;
  try { state = normalize(JSON.parse(localStorage.getItem(STORAGE_KEY))); } catch { state = normalize(null); }

  let onSaved = null; // auto-zapis do pliku JSON podpina się tu później (sekcja File System Access)
  const save = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    onSaved?.();
  };
  const S = () => state.settings;
  const workLimit = () => S().workHours * H;
  const breakLimit = () => S().breakHours * H;
  const obligo = () => Math.max(0, S().workHours - S().breakHours) * H;

  // ---------- Pomocnicze ----------
  const pad = (n) => String(n).padStart(2, "0");
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const ymd = (key) => key.split("-").map(Number);
  const dateKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => dateKey();
  const fmtDatePl = (key) => key.split("-").reverse().join(".");
  const shiftDate = (key, n) => { const [y, m, d] = ymd(key); return dateKey(new Date(y, m - 1, d + n)); };
  const endOfDay = (key) => { const [y, m, d] = ymd(key); return new Date(y, m - 1, d + 1).getTime() - 1000; };
  const timeOnDay = (key, hhmm) => { const [y, m, d] = ymd(key), [hh, mm] = hhmm.split(":").map(Number); return new Date(y, m - 1, d, hh, mm).getTime(); };
  const fmtClock = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const mins = (sec) => Math.round(Math.max(0, sec) / 60);
  const fmtHM = (sec) => `${Math.floor(mins(sec) / 60)}:${pad(mins(sec) % 60)}`;                       // 1:32
  const fmtHMin = (sec) => { const m = mins(sec), h = Math.floor(m / 60), r = m % 60; return h && r ? `${h} h ${r} min` : h ? `${h} h` : `${r} min`; };
  /** Czas zaokrąglony w górę do pełnego kwadransa: 10:05 -> "10h 15m", 10:49 -> "11h". */
  /** Czas jako liczba godzin do pola Completed / Remaining Work w Azure Boards: 0:30 -> "0.5", 1:45 -> "1.75" (kropka dziesiętna, 2 miejsca, bez zbędnych zer). */
  const fmtAzure = (sec) => String(Math.round((mins(sec) / 60) * 100) / 100);
  const fmtQuarterUp = (sec) => { const m = Math.ceil(Math.max(1, mins(sec)) / 15) * 15, h = Math.floor(m / 60), r = m % 60; return h && r ? `${h}h ${r}m` : h ? `${h}h` : `${r}m`; };
  const fmtHMS =(sec) => { sec = Math.max(0, Math.floor(sec)); return `${pad(Math.floor(sec / H))}:${pad(Math.floor((sec % H) / 60))}:${pad(sec % 60)}`; };
  // polska liczba mnoga: 1 task, 2–4 taski (ale 12–14 tasków), 0 / 5+ tasków
  const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many}`;

  /** "8:30" | "8.5" | "8,5" | "8" | "0:00" -> godziny (>= 0) albo null */
  function parseHours(str) {
    const v = String(str ?? "").trim();
    if (!v) return null;
    const hm = v.match(/^(\d{1,3}):([0-5]?\d)$/);
    if (hm) return Number(hm[1]) + Number(hm[2]) / 60;
    if (v.includes(":")) return null;
    const n = parseFloat(v.replace(",", "."));
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  /** Estymata: jak parseHours, ale zero = brak estymaty. */
  const parseEstimate = (str) => parseHours(str) || null;
  const estimateToInput = (h) => (h ? fmtHM(h * H) : "");

  // ---------- Dostęp do danych ----------
  const getDay = (key) => state.days[key] || null;
  const todayDay = () => getDay(today());
  function ensureDay(key) {
    const day = (state.days[key] ??= { date: key, status: "paused", startedAt: null, tasks: [], segments: [], events: [] });
    day.events ??= [];
    return day;
  }
  const findTask = (day, id) => day.tasks.find((t) => t.id === id) || null;
  const openSegment = (day) => day.segments.find((s) => s.end === null) || null;
  const segDuration = (s, now) => Math.max(0, ((s.end ?? now) - s.start) / 1000);
  const isWorking = (day) => !!day && day.status === "working";
  const types = () => S().types;
  /** Typ zadania z ustawień; starsze zadania mają tylko type ("praca"|"org"), które jest zarazem id typu wbudowanego. */
  const typeOf = (task) => types().find((t) => t.id === (task.typeId ?? task.type)) || null;
  const baseOf = (task) => typeOf(task)?.base ?? (BASES[task.type] ? task.type : "praca");
  const typeIdFor = (task) => (typeOf(task) ?? types().find((t) => t.base === baseOf(task)) ?? types()[0]).id;
  /** Kategoria bazowa wpisu: przerwa automatyczna albo kategoria typu zadania. */
  const segBase = (day, s) => (s.kind === "break" ? "break" : baseOf(findTask(day, s.taskId) || {}));
  const isWorkSeg = (day, s) => segBase(day, s) === "praca";
  const segsOf = (day, taskId) => day.segments.filter((s) => s.taskId === taskId);
  const taskSecondsInDay = (day, taskId, now) => segsOf(day, taskId).reduce((a, s) => a + segDuration(s, now), 0);
  /** Między dniami zadania łączą się wyłącznie po ID Azure. */
  const taskSecondsAllDays = (day, task, now) =>
    task.wi
      ? Object.values(state.days).reduce((sum, d) => sum + d.tasks.filter((t) => t.wi === task.wi).reduce((a, t) => a + taskSecondsInDay(d, t.id, now), 0), 0)
      : taskSecondsInDay(day, task.id, now);
  // komentarz może mieć kilka linii – w podsumowaniach i CSV-zadań sklejamy je w jedną
  const uniqComments = (segs) => [...new Set(segs.map((s) => (s.comment || "").trim().replace(/\s*\n\s*/g, " ")).filter(Boolean))];
  const taskTitle = (t) => (t.title || "").trim() || (t.wi ? `Zadanie #${t.wi}` : "(bez tytułu)");
  const typeLabel = (t) => (t ? typeOf(t)?.name ?? BASES[baseOf(t)] : "przerwa");
  const workItemUrl = (wi) => { const base = (S().orgUrl || "").trim().replace(/\/+$/, ""); return base && wi ? `${base}/_workitems/edit/${encodeURIComponent(wi)}` : null; };
  const fmtHM2 = (sec) => fmtHM(sec).padStart(5, "0"); // 00:30, 12:34 – format kart zadań
  const azureH = (sec) => (Math.round(sec / 36) / 100).toFixed(2); // sekundy → godziny dziesiętnie „0.07” (jednostka Azure, do 0,01 h)
  const entryDetails = new Set(); // id wpisów z rozwiniętymi szczegółami (estymata / dziś / łącznie / Azure) na osi czasu
  // karta zadania: estymata, czas dziś, łącznie ze wszystkich dni i ten sam czas łączny w godzinach dziesiętnych (tak trafia do Azure jako Completed Work)
  const hoursOf = (sec) => Math.round(sec / 36) / 100; // sekundy → godziny dziesiętnie (0,01 h) – jednostka Completed Work w Azure
  /**
   * „Łącznie” taska: czas zanotowany w Azure + lokalny jeszcze nie wysłany (ponad ostatnio wysłany); bez danych z Azure – czas lokalny.
   * Azure trzyma godziny do 0,01 h (36 s), więc dopóki wartość w Azure jest tą, którą sami wysłaliśmy, bazą są dokładne wysłane
   * sekundy (sentCompletedSec) – inaczej „Łącznie” odjeżdżało od czasu lokalnego o kilkadziesiąt sekund.
   */
  const combinedSec = (entry, totalSec) => {
    const az = entry?.azureCompletedH;
    if (az == null || isNaN(Number(az))) return totalSec;
    const exact = entry.sentCompletedSec;
    const base = exact != null && hoursOf(exact) === Number(az) ? exact : Math.round(Number(az) * H);
    return base + Math.max(0, totalSec - (entry.sentSec ?? 0));
  };
  const taskInfo = (daySec, totalSec, estSec, entry = null) =>
    `Estymata: ${estSec ? fmtHM2(estSec) : "—"} · Dziś: ${fmtHM2(daySec)} · Łącznie: ${fmtHM2(combinedSec(entry, totalSec))}${entry?.tags?.length ? ` · Tagi: ${esc(entry.tags.join(", "))}` : ""}`;
  // ---------- Rejestr zadań (lista w panelu) ----------
  //  state.backlog[klucz] = { wi, title, typeId, type, estimateH, status: "new"|"active"|"closed" }
  //  Zadania dnia (day.tasks) łączą się z rejestrem po kluczu: ID Azure, a bez ID – tytuł.
  const TASK_STATES = { new: "New", active: "Active", closed: "Closed" };
  // stany z Azure (Agile / Scrum / Basic / CMMI) → trzy stany listy
  const AZURE_STATE = { new: "new", "to do": "new", proposed: "new", active: "active", "in progress": "active", doing: "active", committed: "active", resolved: "active", closed: "closed", done: "closed", removed: "closed" };
  /** User Story w stanie New przechodzi na Active (lokalnie i w Azure) – gdy pod nią powstaje / rusza task. Innych stanów nie rusza. */
  const activateStory = (id) => { const s = id && state.stories[id]; if (s && (AZURE_STATE[(s.state || "").toLowerCase()] || "new") === "new") { s.state = "Active"; pushState(`User Story #${s.id}`, s.id, "active"); } };
  const storyLabel = (id) => { const s = state.stories[id]; return s ? `#${s.id} ${s.title}` : `#${id}`; };
  /** Zamknięta User Story, pod którą jest zadanie (klucz z listy) – na takiej nie wolno wznawiać ani zakładać tasków; inaczej null. */
  const closedStoryOf = (key) => { const e = state.backlog[key], s = e?.parentId && state.stories[e.parentId]; return s && (AZURE_STATE[(s.state || "").toLowerCase()] || "new") === "closed" ? s : null; };
  const closedStoryMsg = (s) => `User Story ${storyLabel(s.id)} jest zamknięta – nie można wznowić zadania ani założyć pod nią taska.`;
  const taskKey = (t) => (t.wi ? `wi:${String(t.wi).trim()}` : `t:${(t.title || "").trim().toLowerCase()}`);
  const taskState = (t) => state.backlog[taskKey(t)]?.status || "active";
  /** Każde zadanie z dowolnego dnia ma wpis w rejestrze; dane wpisu idą za najnowszym dniem. Zadanie, które ma już czas, nie może być „New”. */
  /** Ten sam task dodany dwa razy w dniu (dawny formularz dublował zadanie): wpisy przepinamy na pierwsze wystąpienie, duplikat znika. */
  function mergeDuplicateTasks() {
    for (const day of Object.values(state.days)) {
      const first = new Map(), drop = new Set();
      for (const t of day.tasks) {
        const key = taskKey(t);
        if (key === "t:") continue;
        const f = first.get(key);
        if (!f) { first.set(key, t); continue; }
        for (const s of day.segments) if (s.taskId === t.id) s.taskId = f.id;
        if (f.estimateH == null && t.estimateH != null) f.estimateH = t.estimateH;
        if (!f.parentId && t.parentId) f.parentId = t.parentId;
        drop.add(t);
      }
      if (drop.size) day.tasks = day.tasks.filter((t) => !drop.has(t));
    }
  }
  function syncBacklog() {
    mergeDuplicateTasks();
    const usedKeys = new Set();
    for (const day of Object.values(state.days).sort((a, b) => a.date.localeCompare(b.date))) for (const t of day.tasks) {
      const key = taskKey(t);
      if (key === "t:") continue;
      const used = segsOf(day, t.id).length > 0, entry = (state.backlog[key] ??= { status: "active" });
      Object.assign(entry, { wi: t.wi || "", title: t.title || "", typeId: t.typeId ?? t.type, type: t.type, estimateH: t.estimateH ?? null });
      if (t.parentId) entry.parentId = t.parentId;
      if (used) usedKeys.add(key);
    }
    // stan: Closed zostaje do „Wróć” / „Wznów”; Active = ma wpisy lokalnie ALBO jest Active w Azure (azureState z pobrania); New = reszta
    for (const [key, e] of Object.entries(state.backlog)) if (e.status !== "closed") e.status = usedKeys.has(key) || (AZURE_STATE[(e.azureState || "").toLowerCase()] || "new") === "active" ? "active" : "new";
  }
  /** Zadanie z rejestru jako zadanie dzisiejszego dnia (istniejące albo nowe) – do wznowienia z panelu. */
  function todayTaskFor(key) {
    const entry = state.backlog[key], day = ensureDay(today());
    let task = day.tasks.find((t) => taskKey(t) === key);
    if (!task) {
      const type = types().find((x) => x.id === entry.typeId);
      task = { id: uid(), wi: entry.wi || "", title: entry.title || "", typeId: type ? type.id : entry.typeId ?? "", type: type ? type.base : entry.type || "praca", estimateH: entry.estimateH ?? null, ...(entry.parentId ? { parentId: entry.parentId } : {}) };
      day.tasks.push(task);
    }
    return task;
  }
  /** Klucz zadania, na którym właśnie liczy się czas ("" – trwa przerwa albo nic). */
  const runningTaskKey = () => { const day = todayDay(), open = day && openSegment(day); return open?.kind === "task" ? taskKey(findTask(day, open.taskId) || {}) : ""; };
  /** Sekundy zadania ze wszystkich dni + data ostatniej pracy (do sortowania i opisu na liście). */
  function keyUsage(key, now) {
    let sec = 0, last = 0, entries = 0;
    for (const day of Object.values(state.days)) for (const t of day.tasks) if (taskKey(t) === key) for (const s of segsOf(day, t.id)) { sec += segDuration(s, now); last = Math.max(last, s.start); entries++; }
    return { sec, last, entries };
  }

  function knownTasks() {
    const map = new Map();
    for (const day of Object.values(state.days)) for (const t of day.tasks) map.set(t.wi ? `wi:${t.wi}` : `t:${(t.title || "").trim().toLowerCase()}`, t);
    return [...map.values()];
  }

  /** Moment, w którym naliczony czas (opcjonalnie tylko praca) osiągnął limit; null, gdy jeszcze nie. */
  function limitReachedAt(day, limit, now, onlyWork) {
    let acc = 0;
    for (const s of [...day.segments].sort((a, b) => a.start - b.start)) {
      if (onlyWork && !isWorkSeg(day, s)) continue;
      const dur = segDuration(s, now);
      if (acc + dur >= limit) return s.start + (limit - acc) * 1000;
      acc += dur;
    }
    return null;
  }

  /**
   * Sumy dnia. Obligo = dzień − przerwa. Dzień jest zaliczony w chwili, gdy praca osiągnie obligo (doneAt),
   * niezależnie od tego, ile trwały przerwy (krótsza przerwa = wcześniej do domu, dłuższa = dłuższy dzień – nic do odpracowania).
   * Nadgodziny są dopiero wtedy, gdy cały dzień (zadania + pula inne / scrum / przerwa) przekroczy dzień pracy (np. 8 h), i tylko z pracy
   * ponad obligo: min(praca − obligo, dzień − dzień pracy). overAt = chwila, od której zaczęły się nadgodziny.
   * Do odpracowania (tylko dla zamkniętego dnia, final) = brakująca praca do obliga.
   */
  function dayTotals(day, now, final = false) {
    const t = { work: 0, org: 0, other: 0, idle: 0, brk: 0, total: 0, overtime: 0, owed: 0, breakOver: 0, doneAt: null, overAt: null, shortWork: 0 };
    if (!day) return t;
    for (const s of day.segments) {
      const dur = segDuration(s, now);
      const base = segBase(day, s);
      if (base === "break") t.idle += dur;
      else if (base === "org") t.org += dur;
      else if (base === "other") t.other += dur;
      else t.work += dur;
    }
    t.brk = t.idle + t.org + t.other; // wspólna pula z limitem: przerwa + scrum + inne
    t.total = t.work + t.brk;
    if (day.off) { // dzień wolny: nie ma obliga ani nic do odpracowania, a każda praca to nadgodziny
      t.overtime = t.work;
      if (day.segments.length) t.doneAt = t.overAt = day.startedAt ?? Math.min(...day.segments.map((s) => s.start));
      return t;
    }
    t.breakOver = Math.max(0, t.brk - breakLimit());
    const workAt = t.work >= obligo() ? limitReachedAt(day, obligo(), now, true) : null;
    if (workAt !== null) {
      t.doneAt = workAt;
      t.overtime = Math.max(0, Math.min(t.work - obligo(), t.total - workLimit()));
      if (t.overtime > 0) t.overAt = Math.max(workAt, limitReachedAt(day, workLimit(), now, false) ?? workAt);
    } else if (final) t.owed = Math.max(0, obligo() - t.work);
    if (final) t.shortWork = Math.max(0, obligo() - t.work);
    return t;
  }

  // Dzień wolny: day.off = rodzaj ("urlop" | "swieto" | "szkolenie" | "l4"; starsze dane mają true = bez rodzaju)
  // „szkolenie” nie jest już w menu (mylące), ale zostaje w słownikach – dni oznaczone wcześniej wyświetlają się bez zmian
  const OFF_KINDS = { urlop: "urlop", swieto: "święto", szkolenie: "szkolenie", l4: "L4" };
  const OFF_MENU = ["urlop", "swieto", "l4"];
  const OFF_SHORT = { urlop: "U", swieto: "Ś", szkolenie: "Sz", l4: "L4" };
  const offLabel = (day) => (day?.off ? OFF_KINDS[day.off] ?? "wolne" : "");
  /** Ustawia rodzaj dnia wolnego (null = cofnięcie); dzień bez wpisów i bez oznaczenia jest usuwany, żeby nie zostawały puste obiekty. */
  function setDayOff(key, kind) {
    const day = ensureDay(key);
    if (kind) day.off = kind; else delete day.off;
    if (!kind && !day.segments.length && !day.events.length && !day.tasks.length) delete state.days[key];
    commit();
  }

  // ---------- Operacje ----------
  const commit = () => { syncBacklog(); save(); render(); };
  const closeOpen = (day, now) => { const o = openSegment(day); if (o) o.end = Math.max(o.start, now); };
  const pushSegment = (day, seg) => day.segments.push({ id: uid(), kind: "break", taskId: null, start: Date.now(), end: null, comment: "", ...seg });
  const addEvent = (day, type, at) => ensureDay(day.date).events.push({ id: uid(), type, at });
  function beginWorking(day, now) {
    if (!day.startedAt) { day.startedAt = now; addEvent(day, "start", now); }
    else if (day.status !== "working") addEvent(day, "resume", now);
    day.status = "working";
  }
  function startWork() {
    const day = ensureDay(today());
    if (isWorking(day)) return;
    const now = Date.now();
    beginWorking(day, now);
    pushSegment(day, { start: now });
    commit();
  }
  function stopWork() {
    const day = todayDay();
    if (!isWorking(day)) return;
    const now = Date.now();
    closeOpen(day, now);
    day.status = "paused";
    addEvent(day, "stop", now);
    commit();
  }
  function startTask(taskId) {
    const day = ensureDay(today()), now = Date.now();
    if (isWorking(day)) closeOpen(day, now); else beginWorking(day, now);
    pushSegment(day, { kind: "task", taskId, start: now });
    // rozpoczęcie pracy nad zadaniem przywraca je na listę (New / Closed → Active); jego User Story w stanie New też przechodzi na Active
    const started = findTask(day, taskId), entry = started && state.backlog[taskKey(started)];
    if (entry) {
      setTaskStatus(taskKey(started), "active");
      activateStory(entry.parentId); // User Story New → Active (także w Azure)
    }
    commit();
  }
  /** Zmiana stanu taska na liście; task z numerem Azure dostaje ten sam stan także w Azure (w tle). Stan New nie jest wysyłany. */
  function setTaskStatus(key, status) {
    const e = state.backlog[key];
    if (!e || e.status === status) return;
    e.status = status;
    if (e.wi && status !== "new") { e.azureState = status === "closed" ? "Closed" : "Active"; pushState(`#${e.wi}`, e.wi, status); }
  }
  /** Stan elementu w Azure (task albo User Story) w tle: kind "active" | "closed"; wynik i błąd jako powiadomienie. */
  function pushState(label, id, kind) {
    const cfg = safeCfg();
    if (!cfg) return;
    Azure.setState(cfg, id, kind)
      .then((st) => toast(`${label}: stan ${st} zapisany w Azure.`, "ok"))
      .catch((err) => { azureFail(err); toast(`${label}: nie udało się zmienić stanu w Azure – ${err.message || err}`, "error"); });
  }
  /** Zatrzymuje zadanie – czas leci dalej jako przerwa. */
  /** „Zakończ” na karcie: zadanie dostaje stan Closed (znika z listy zadań), a jeśli właśnie trwa – zatrzymuje się i zaczyna przerwa. */
  function closeTask(day, seg) {
    const task = findTask(day, seg.taskId);
    if (!task) return;
    const key = taskKey(task);
    if (!state.backlog[key]) syncBacklog();
    setTaskStatus(key, "closed");
    if (seg.end === null && day === todayDay()) stopTask(); else commit();
  }
  function stopTask() {
    const day = todayDay();
    if (!isWorking(day) || openSegment(day)?.kind !== "task") return;
    const now = Date.now();
    closeOpen(day, now);
    pushSegment(day, { start: now });
    commit();
  }
  /** Ostatnie zadanie dnia (wpis niebędący przerwą) – do wznowienia po pauzie. */
  function lastTask(day) {
    const seg = day?.segments.filter((s) => s.kind === "task" && findTask(day, s.taskId) && segBase(day, s) !== "break").reduce((a, s) => (!a || s.start >= a.start ? s : a), null);
    return seg ? findTask(day, seg.taskId) : null;
  }
  /** Wznawia ostatnie zadanie – zamyka przerwę i dodaje nowy wpis tego zadania. */
  function resumeLastTask() {
    const day = todayDay(), task = lastTask(day), open = day ? openSegment(day) : null;
    if (!task || (open && segBase(day, open) !== "break")) return;
    startTask(task.id);
  }
  /** Pary wpisów nakładających się w czasie (wcześniejszy, późniejszy, sekundy policzone podwójnie) – skutek ręcznej edycji godzin. */
  function findOverlaps(day, now = Date.now()) {
    const segs = [...(day?.segments || [])].sort((a, b) => a.start - b.start), pairs = [];
    for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length && segs[j].start < (segs[i].end ?? now); j++) {
      const sec = (Math.min(segs[i].end ?? now, segs[j].end ?? now) - segs[j].start) / 1000;
      if (sec >= 1) pairs.push({ a: segs[i], b: segs[j], sec });
    }
    return pairs;
  }
  const segName = (day, s) => { const t = s.kind === "task" ? findTask(day, s.taskId) : null; return `${t ? taskTitle(t) : "Przerwa"} (${fmtClock(s.start)}–${s.end === null ? "…" : fmtClock(s.end)})`; };
  /** Dni inne niż dzisiejszy z otwartym wpisem – zamknij na koniec tamtego dnia. */
  /**
   * Dzień zostawiony bez „Zakończ pracę”: zamykamy go przy starcie / o północy o zwykłej godzinie końca pracy (ustawienia „Zwykle do”).
   *  - otwarta przerwa: trwa do tej godziny (jeśli zaczęła się później – dzień kończy się na jej początku, przerwa znika), nie rośnie do 23:59;
   *  - otwarte zadanie: nie wiemy, kiedy skończyłeś – koniec o zwykłej godzinie (zadanie zaczęte po niej: 23:59:59) i znacznik
   *    „zamknięty automatycznie”, do poprawienia ołówkiem.
   */
  function closeStaleDays() {
    for (const day of Object.values(state.days)) {
      if (day.date === today()) continue;
      const open = openSegment(day), usual = timeOnDay(day.date, parseClock(S().dayEnd || "") || "16:00");
      let stopAt = endOfDay(day.date);
      if (open && open.kind === "break") {
        if (open.start < usual) { open.end = usual; stopAt = usual; } else { stopAt = open.start; day.segments = day.segments.filter((s) => s !== open); }
      } else if (open) { stopAt = open.start < usual ? usual : endOfDay(day.date); open.end = stopAt; open.autoClosed = true; }
      else if (day.status === "working") stopAt = Math.max(usual, ...day.segments.map((s) => s.end ?? s.start)); // bez otwartego wpisu: koniec dnia o zwykłej godzinie (nie wcześniej niż ostatni wpis)
      if (day.status === "working") { day.status = "paused"; addEvent(day, "stop", stopAt); }
    }
  }

  // ---------- DOM ----------
  const $ = (id) => document.getElementById(id);
  const on = (id, ev, fn) => $(id).addEventListener(ev, fn);
  const setText = (id, text) => { $(id).textContent = text; };

  let selectedDate = today();
  // dzień pokazywany na liście wpisów (◀ ▶ Dziś / kalendarz w nagłówku listy); domyślnie dzisiaj
  let listDate = today();
  const listDay = () => getDay(listDate);
  const DAY_NAMES = ["Niedziela", "Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota"];
  const dayLabel = (key) => (key === today() ? "Dzisiaj" : key === shiftDate(today(), -1) ? "Wczoraj" : key === shiftDate(today(), 1) ? "Jutro" : DAY_NAMES[new Date(...ymd(key).map((v, i) => (i === 1 ? v - 1 : v))).getDay()]);
  let editing = null;      // { dayKey, segId }
  let searchQuery = "";
  let eventsOpen = false;  // rozwinięcie „Zdarzenia dnia” przeżywa odświeżanie co sekundę
  let lastSummaryHtml = "";

  const taskMatches = (task, q) => !q || (task.wi || "").toLowerCase().includes(q) || (task.title || "").toLowerCase().includes(q) || (task.tags || []).some((t) => t.toLowerCase().includes(q));
  const normQuery = () => searchQuery.trim().toLowerCase().replace(/^#/, "");

  function renderClock() {
    const d = new Date();
    setText("clock-date", fmtDatePl(dateKey(d)));
    setText("clock-time", `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`);
  }

  function setBar(id, value, limit) {
    const pct = limit > 0 ? Math.min(100, (value / limit) * 100) : 0;
    $(id).style.width = `${pct}%`;
    $(id).className = value > limit ? "over" : pct >= 90 ? "warn" : "";
  }

  function renderWorkday() {
    const day = todayDay(), now = Date.now(), t = dayTotals(day, now);
    const working = isWorking(day), started = !!day?.startedAt;

    setText("wd-timer", fmtHMS(t.total));
    const off = !!day?.off;
    $("wd-status").className = "workday-status " + (working ? "working" : started ? "paused" : off ? "off" : "");
    setText("wd-status", (working ? "W toku" : started ? "Zatrzymano" : off ? `Dzień wolny · ${offLabel(day)}` : "Nie rozpoczęto") + (off && started ? ` · dzień wolny (${offLabel(day)})` : ""));
    $("wd-off").hidden = started; // po rozpoczęciu pracy dzień wolny zmienia się już tylko na liście miesiąca
    // sama ikonka strzałki – opis w dymku (stan dnia wolnego widać też w wd-status)
    $("wd-off").title = off ? `Dzień wolny: ${offLabel(day)} – kliknij, aby zmienić lub cofnąć` : "Oznacza dzisiejszy dzień jako wolny (urlop, święto, L4). Inne dni oznaczysz na liście w „Podsumowaniu miesiąca”.";
    $("wd-start").hidden = started;
    $("wd-resume").hidden = !started || working;
    $("wd-stop").hidden = !working;

    setText("st-work", fmtHM(t.work));
    setText("st-work-limit", fmtHM(obligo()));
    setBar("st-work-bar", t.work, obligo());
    setText("st-break", fmtHM(t.brk));
    $("st-break").classList.toggle("over", t.brk > breakLimit());
    setText("st-break-limit", fmtHM(breakLimit()));
    setBar("st-break-bar", t.brk, breakLimit());

    // nad licznikiem: "praca 4:30 / 6:00 · do obliga 1:30" | "od 16:45 nadgodziny (1 h 20 min)"
    const total = $("wd-total");
    total.classList.remove("over", "owed");
    if (off && t.doneAt === null) {
      total.innerHTML = `${esc(offLabel(day))} · praca liczy się jako nadgodziny`;
    } else if (day && t.overAt !== null) {
      total.innerHTML = `od <span>${fmtClock(t.overAt)}</span> nadgodziny <span>(${fmtHMin(t.overtime)})</span>`;
      total.classList.add("over");
    } else if (day && t.doneAt !== null) {
      total.innerHTML = `obligo zaliczone o <span>${fmtClock(t.doneAt)}</span> · nadgodziny po <span>${fmtHM(workLimit())}</span> dnia`;
    } else {
      total.innerHTML = `praca <span>${fmtHM(t.work)}</span> / ${fmtHM(obligo())} · do obliga <span>${fmtHM(obligo() - t.work)}</span>`;
    }

    setText("st-overtime", fmtHM(t.overtime));
    const showOvertime = mins(t.overtime) > 0, showOwed = mins(t.owed) > 0; // ten sam próg co wyświetlana wartość (h:mm)
    for (const [sel, show] of [[".stat.overtime", showOvertime], [".stat.owed", showOwed]]) {
      const el = document.querySelector(sel);
      el.hidden = !show;
      el.classList.toggle("wide", show && !(showOvertime && showOwed));
    }
    document.querySelector(".stat.overtime").classList.toggle("active", t.overtime > 0);
    setText("st-overtime-sub", t.overAt !== null ? `od ${fmtClock(t.overAt)}` : "brak");
    setText("st-owed", fmtHM(t.owed));
    document.querySelector(".stat.owed").classList.toggle("active", t.owed > 0);
    setText("st-owed-sub", t.owed > 0 ? `do obliga ${fmtHM(obligo())}` : "brak");

    const open = day ? openSegment(day) : null;
    const openTask = open?.kind === "task" ? findTask(day, open.taskId) : null;
    const onBreak = !open || segBase(day, open) === "break"; // przerwa automatyczna albo zadanie typu „przerwa” (np. lunch)
    const resumable = onBreak ? lastTask(day) : null;
    $("task-controls").hidden = !working; // dzień nierozpoczęty albo zatrzymany – jest tylko „Rozpocznij / Wznów pracę”
    // jeden przycisk naraz: w trakcie zadania „Przerwa”, w trakcie przerwy „Wznów ostatnie zadanie”
    $("task-pause").hidden = onBreak;
    $("task-resume").hidden = !onBreak;
    $("task-resume").disabled = !resumable;
    $("task-resume").title = resumable ? `Wznawia: ${taskTitle(resumable)} – kończy przerwę i dodaje nową kartę tego zadania` : "Nie ma jeszcze zadania, do którego można wrócić – dodaj je w „Zadanie”";
    document.title = openTask
      ? `▶ ${fmtHMS(segDuration(open, now))} ${taskTitle(openTask)} – LiczMiCzas`
      : working ? `☕ ${fmtHMS(t.total)} – LiczMiCzas` : "LiczMiCzas – Timer zadań Azure Boards";
  }

  const activeStories = () => Object.values(state.stories).filter((s) => (AZURE_STATE[(s.state || "").toLowerCase()] || "new") !== "closed");
  // „Wskaż User Story”: przełącznik + numer i tytuł do wyboru – tylko aktywne historyjki zaimportowane z CSV Azure; wybór w formParentId
  let formParentId = "", parentPop = null;
  const storyOn = () => $("f-story-on").checked;
  function renderStoryOptions() {
    const stories = activeStories(), has = stories.length > 0;
    $("f-story-on").disabled = !has;
    $("f-story-switch").title = has ? "Task pod User Story ze sprintu wybranego w górnej belce. Taki task przy eksporcie powstaje w Azure jako nowy – tytuł jest wymagany, numer Task (Azure) nada Azure."
      : "Brak User Story – wybierz sprint w górnej belce (Azure DevOps).";
    if (!has && storyOn()) { $("f-story-on").checked = false; showStory(false); }
    if (formParentId && !stories.some((s) => s.id === formParentId)) setFormParent("");
    else if (formParentId && document.activeElement !== $("f-story")) $("f-story").value = state.stories[formParentId]?.title || ""; // tytuł mógł się zmienić po odświeżeniu sprintu
  }
  function showStory(on) {
    $("f-story-row").hidden = !on; $("f-mine-switch").hidden = !on;
    // w trybie User Story task jest zawsze nowy w Azure – numer nada Azure, więc pole Task (Azure) znika
    $("f-wi").closest("label").hidden = on;
    if (on) $("f-wi").value = "";
    $("f-title").placeholder = on ? "Tytuł nowego taska (wymagany)" : "Opis zadania";
    $("f-wi").placeholder = on ? "opcjonalnie" : "np. 12345";
    if (!on) setFormParent("");
  }
  on("f-mine", "change", () => { if (storyPop && storyPopFor) showStoryPop(storyPopFor); }); // bez zapamiętywania – po każdym starcie i wyczyszczeniu formularza znów włączone
  on("f-story-on", "change", () => { showStory(storyOn()); if (storyOn()) $("f-story-id").focus(); });
  // ---- wyszukiwarka User Story: lista podpowiedzi pod polem numeru (po numerze) i pod polem tytułu (po tytule albo numerze) ----
  let storyPop = null, storyPopFor = null;
  const closeStoryPop = () => { storyPop?.remove(); storyPop = null; storyPopFor = null; };
  const clearFormParent = () => { formParentId = ""; syncTypeWithParent("f-type", "f-type-wrap", false); };
  /** Historyjka przypisana do zalogowanego użytkownika (konto albo nazwa z Azure – zapamiętane przy pobieraniu sprintu). */
  // dopasowanie luźne: Azure zwraca w Assigned To raz konto (e-mail), raz nazwę wyświetlaną, czasem „Nazwa <e-mail>” – wystarczy, że jedno zawiera drugie
  const isMine = (s) => { const a = (s.assigned || "").trim().toLowerCase(); return !!a && [S().azureUser, S().azureUserName].some((me) => { const m = (me || "").trim().toLowerCase(); return m && (a === m || a.includes(m) || m.includes(a)); }); };
  /** Historyjki do wyboru w formularzu: aktywne ze sprintu; z włączonym „Moje UserStory” – tylko Twoje. */
  const formStories = () => activeStories().filter((s) => !$("f-mine").checked || isMine(s));
  function storyHits(q, byId) {
    const s = q.trim().toLowerCase().replace(/^#/, "");
    return formStories().filter((st) => !s || String(st.id).includes(s) || (!byId && (st.title || "").toLowerCase().includes(s)))
      .sort((a, b) => (byId ? String(a.id).localeCompare(String(b.id), undefined, { numeric: true }) : (a.title || "").localeCompare(b.title || ""))).slice(0, 12);
  }
  function showStoryPop(anchor) {
    const byId = anchor.id === "f-story-id", hits = storyHits(anchor.value, byId);
    if (!storyPop) {
      storyPop = document.createElement("div"); storyPop.className = "pop pick-pop story-pop"; storyPop.innerHTML = `<ul class="pick-list"></ul>`;
      const pickFrom = (e) => { const b = e.target.closest("button[data-id]"); if (b && storyPop) { e.preventDefault(); const id = b.dataset.id; closeStoryPop(); setFormParent(id); $("f-title").focus(); } };
      storyPop.addEventListener("mousedown", (e) => { e.preventDefault(); pickFrom(e); });
      storyPop.addEventListener("click", pickFrom);
    }
    storyPopFor = anchor;
    storyPop.querySelector("ul").innerHTML = hits.length
      ? hits.map((st, i) => `<li><button type="button" class="${i === 0 ? "first" : ""}" data-id="${esc(st.id)}"><span class="entry-wi">#${esc(st.id)}</span><span class="pick-title">${esc(st.title)}<small>${esc(st.state || "")}${st.sp != null ? ` · ${esc(st.sp)} SP` : ""}${st.assigned ? ` · ${esc(st.assigned)}` : ""}</small></span></button></li>`).join("")
      : `<li class="muted small">${!activeStories().length ? "Brak aktywnych User Story – wybierz sprint w górnej belce (Iteration) albo pobierz z Azure."
        : anchor.value.trim() ? `Brak User Story pasującej do „${esc(anchor.value.trim())}”${$("f-mine").checked ? " wśród Twoich" : ""}.`
        : "Brak aktywnych User Story przypisanych do Ciebie w tym sprincie – wyłącz „Moje UserStory”, żeby zobaczyć wszystkie."}</li>`;
    placePop(storyPop, anchor);
  }
  on("f-story-id", "input", () => {
    const v = $("f-story-id").value.trim().replace(/^#/, ""), hit = formStories().find((s) => s.id === v);
    if (hit) { setFormParent(hit.id); closeStoryPop(); return; }
    clearFormParent(); $("f-story").value = ""; $("f-story").classList.remove("invalid"); $("f-story-id").classList.remove("invalid"); // czerwone dopiero po wyjściu z pola
    showStoryPop($("f-story-id"));
  });
  on("f-story", "input", () => {
    const v = $("f-story").value.trim(), sel = formParentId && state.stories[formParentId];
    if (!sel || sel.title !== v) { clearFormParent(); $("f-story-id").value = ""; $("f-story-id").classList.remove("invalid"); }
    $("f-story").classList.remove("invalid"); // czerwone dopiero po wyjściu z pola bez wyboru
    showStoryPop($("f-story"));
  });
  for (const id of ["f-story-id", "f-story"]) {
    on(id, "click", () => showStoryPop($(id)));
    on(id, "keydown", (e) => {
      if (e.key === "Escape" && storyPop) { e.preventDefault(); e.stopPropagation(); closeStoryPop(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); if (!storyPop) showStoryPop($(id)); storyPop?.querySelector("button[data-id]")?.focus(); }
      else if (e.key === "Enter") { // Enter nie wysyła formularza – wybiera pierwszą podpowiedź (albo jedyną pasującą)
        e.preventDefault();
        const hits = storyHits($(id).value, id === "f-story-id"), pick = storyPop ? hits[0] : hits.length === 1 ? hits[0] : null;
        closeStoryPop();
        if (pick) { setFormParent(pick.id); $("f-title").focus(); }
      }
    });
    on(id, "blur", () => setTimeout(() => {
      if (storyPopFor === $(id) && !storyPop?.contains(document.activeElement)) closeStoryPop();
      if (!storyPop?.contains(document.activeElement)) $(id).classList.toggle("invalid", !!$(id).value.trim() && !formParentId); // wpisane, ale nic nie wybrane
    }, 120));
  }
  document.addEventListener("mousedown", (e) => { if (storyPop && !e.target.closest(".story-pop, #f-story, #f-story-id")) closeStoryPop(); }, true);
  /** Task pod User Story ma typ wynikający z historyjki (w Azure to zawsze praca) – lista „Typ” jest wtedy ukryta, a wybór ustawiony na typ „zadanie”. */
  const storyTaskTypeId = () => (types().find((t) => t.id === "praca") ?? types().find((t) => t.base === "praca") ?? types()[0]).id;
  function syncTypeWithParent(selectId, wrapId, hasParent) { $(wrapId).hidden = hasParent; if (hasParent) $(selectId).value = storyTaskTypeId(); }
  function setFormParent(id) {
    formParentId = id;
    syncTypeWithParent("f-type", "f-type-wrap", !!id);
    $("f-story-id").value = id || "";
    $("f-story-id").classList.remove("invalid");
    $("f-story").value = id && state.stories[id] ? state.stories[id].title : "";
    $("f-story").classList.remove("invalid");
    if (id && !storyOn()) { $("f-story-on").checked = true; showStory(true); } // np. autouzupełnienie zadania, które ma historyjkę
  }

  // pole „Task (Azure)”: podpowiedzi z listy zadań (numer albo tytuł); wybór wypełnia cały formularz, brak dopasowania = wpisany tekst zostaje
  let wiPop = null;
  const closeWiPop = () => { wiPop?.remove(); wiPop = null; };
  function wiMatches(q) {
    const s = q.trim().toLowerCase().replace(/^#/, "");
    // tylko zadania z numerem Azure – to wyszukiwarka po polu Task (Azure); zadania bez numeru podpowiada pole tytułu
    return Object.entries(state.backlog).filter(([, e]) => e.wi && e.status !== "closed" && (!s || e.wi.toLowerCase().includes(s) || (e.title || "").toLowerCase().includes(s)))
      .map(([key, e]) => ({ key, e, ...keyUsage(key, Date.now()) })).sort((a, b) => b.last - a.last || taskTitle(a.e).localeCompare(taskTitle(b.e))).slice(0, 12);
  }
  function showWiPop() {
    const hits = wiMatches($("f-wi").value);
    if (!wiPop) { wiPop = document.createElement("div"); wiPop.className = "pop pick-pop wi-pop"; wiPop.innerHTML = `<ul class="pick-list"></ul>`;
      const pickFrom = (e) => { const b = e.target.closest("button[data-key]"); if (b && wiPop) { e.preventDefault(); const entry = state.backlog[b.dataset.key]; closeWiPop(); if (entry) { fillForm(entry); $("f-title").focus(); } } };
      wiPop.addEventListener("mousedown", (e) => { e.preventDefault(); pickFrom(e); });
      wiPop.addEventListener("click", pickFrom); }
    wiPop.querySelector("ul").innerHTML = hits.length
      ? hits.map(({ key, e }, i) => { const type = types().find((x) => x.id === e.typeId); return `<li><button type="button" class="${i === 0 ? "first" : ""}" data-key="${esc(key)}">${e.wi ? `<span class="entry-wi">#${esc(e.wi)}</span>` : ""}<span class="pick-title">${esc(taskTitle(e))}<small>${esc(type ? type.name : BASES[e.type] || "")} · ${TASK_STATES[e.status]}</small></span></button></li>`; }).join("")
      : `<li class="muted small">${Object.keys(state.backlog).length ? "Brak zadania z takim numerem lub tytułem – wpisany numer zostanie użyty jako nowy." : "Lista zadań jest pusta – wpisany numer zostanie użyty jako nowy."}</li>`;
    placePop(wiPop, $("f-wi"));
  }
  on("f-wi", "click", showWiPop); // lista tylko po kliknięciu / wpisaniu – nie wyskakuje, gdy fokus wraca do pola po dodaniu zadania
  on("f-wi", "input", showWiPop);
  on("f-wi", "keydown", (e) => {
    if (e.key === "Escape" && wiPop) { e.preventDefault(); e.stopPropagation(); closeWiPop(); }
    if (e.key === "ArrowDown") { e.preventDefault(); wiPop?.querySelector("button[data-key]")?.focus(); }
    if (e.key === "Enter" && wiPop) { // Enter wybiera zadanie tylko przy dokładnym numerze; inaczej formularz wysyła się jak zwykle z wpisanym tekstem
      const exact = wiMatches($("f-wi").value).find(({ e: x }) => x.wi && x.wi.toLowerCase() === $("f-wi").value.trim().replace(/^#/, "").toLowerCase());
      closeWiPop();
      if (exact) { e.preventDefault(); fillForm(exact.e); $("f-title").focus(); }
    }
  });
  on("f-wi", "blur", () => setTimeout(() => { if (document.activeElement !== $("f-wi")) closeWiPop(); }, 120));
  document.addEventListener("mousedown", (e) => { if (wiPop && !e.target.closest(".wi-pop, #f-wi")) closeWiPop(); }, true);
  // wyszukiwarka po tytule: lista pod polem „Tytuł” z niezamkniętymi zadaniami (także bez numeru), klik / Enter wypełnia formularz
  let titlePop = null, titlePopFor = null;
  const closeTitlePop = () => { titlePop?.remove(); titlePop = null; titlePopFor = null; };
  function titleMatches(q) {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return Object.entries(state.backlog).filter(([, e]) => e.status !== "closed" && ((e.title || "").toLowerCase().includes(s) || (e.wi || "").toLowerCase().includes(s.replace(/^#/, ""))))
      .map(([key, e]) => ({ key, e, ...keyUsage(key, Date.now()) })).sort((a, b) => b.last - a.last || taskTitle(a.e).localeCompare(taskTitle(b.e))).slice(0, 12);
  }
  const pickItemHtml = (key, e, i) => { const type = types().find((x) => x.id === e.typeId); return `<li><button type="button" class="${i === 0 ? "first" : ""}" data-key="${esc(key)}">${e.wi ? `<span class="entry-wi">#${esc(e.wi)}</span>` : ""}<span class="pick-title">${esc(taskTitle(e))}<small>${esc(type ? type.name : BASES[e.type] || "")} · ${TASK_STATES[e.status]}</small></span></button></li>`; };
  function showTitlePop(inputId, onPick) {
    if (inputId === "f-title" && $("f-story-on").checked) { closeTitlePop(); return; } // tryb User Story: zawsze nowy task
    const input = $(inputId), hits = titleMatches(input.value);
    if (!hits.length) { closeTitlePop(); return; }
    if (!titlePop || titlePopFor !== inputId) {
      closeTitlePop();
      titlePop = document.createElement("div"); titlePop.className = "pop pick-pop title-pop"; titlePop.innerHTML = `<ul class="pick-list"></ul>`; titlePopFor = inputId;
      const pickFrom = (e) => { const b = e.target.closest("button[data-key]"); if (b && titlePop) { e.preventDefault(); const entry = state.backlog[b.dataset.key]; closeTitlePop(); if (entry) onPick(entry); } };
      titlePop.addEventListener("mousedown", (e) => { e.preventDefault(); pickFrom(e); });
      titlePop.addEventListener("click", pickFrom);
    }
    titlePop.querySelector("ul").innerHTML = hits.map(({ key, e }, i) => pickItemHtml(key, e, i)).join("");
    placePop(titlePop, input);
  }
  function attachTitleSearch(inputId, onPick) {
    on(inputId, "input", () => showTitlePop(inputId, onPick));
    on(inputId, "keydown", (e) => {
      if (e.key === "Escape" && titlePop) { e.preventDefault(); e.stopPropagation(); closeTitlePop(); }
      if (e.key === "ArrowDown" && titlePop) { e.preventDefault(); titlePop.querySelector("button[data-key]")?.focus(); }
      if (e.key === "Enter" && titlePop) { // Enter przy dokładnym tytule wybiera zadanie; inaczej formularz idzie dalej z wpisanym tekstem
        const exact = titleMatches($(inputId).value).find(({ e: x }) => (x.title || "").trim().toLowerCase() === $(inputId).value.trim().toLowerCase());
        closeTitlePop();
        if (exact) { e.preventDefault(); onPick(exact.e); }
      }
    });
    on(inputId, "blur", () => setTimeout(() => { if (titlePopFor === inputId && document.activeElement !== $(inputId)) closeTitlePop(); }, 120)); // zamyka tylko własną listę – nie tę otwartą już pod innym polem
  }
  attachTitleSearch("f-title", (entry) => { fillForm(entry); $("f-est").focus(); });
  attachTitleSearch("c-title", (entry) => { fillConvert(entry); $("c-start").focus(); });
  document.addEventListener("mousedown", (e) => { if (titlePop && !e.target.closest(".title-pop, #f-title, #c-title")) closeTitlePop(); }, true);
  function renderSuggestions() {
    renderStoryOptions();
    const tasks = knownTasks();
    $("wi-suggestions").innerHTML = tasks.filter((t) => t.wi).map((t) => `<option value="${esc(t.wi)}">${esc(taskTitle(t))}</option>`).join("");
  }

  const EVENT_LABEL = { start: "▶ Rozpoczęto pracę", stop: "■ Zakończono pracę", resume: "▶ Wznowiono pracę" };

  // zakładka listy dnia: "tasks" (wpisy – oś czasu) | "stories" (kafle User Story ze sprintu z ich taskami)
  let mainTab = "tasks", lastStoryHtml = "";
  const storyDetails = new Set(); // klucze tasków z rozwiniętymi szczegółami (czas) na zakładce UserStory
  try { if (localStorage.getItem("liczmiczas.mainTab") === "stories") mainTab = "stories"; } catch { /* tryb prywatny */ }
  function renderTimeline() {
    for (const t of document.querySelectorAll(".main-tabs .tab")) { const on = t.dataset.tab === mainTab; t.classList.toggle("active", on); t.setAttribute("aria-selected", String(on)); }
    $("timeline").hidden = mainTab !== "tasks";
    $("new-task-panel").hidden = mainTab !== "tasks"; // UserStory: zostaje sama lista historyjek (z nawigacją po dniach i filtrem)
    const day = listDay(), now = Date.now(), q = normQuery();
    setText("list-date", fmtDatePl(listDate)); setText("list-label", dayLabel(listDate));
    $("list-date-input").value = listDate; $("list-today").disabled = listDate === today();
    // zakładka UserStory: lista zawsze „na dziś” – bez wyboru dnia, nagłówek „Lista zadań”
    const storiesTab = mainTab === "stories";
    document.querySelector(".list-nav").hidden = storiesTab; $("list-date").hidden = storiesTab;
    if (storiesTab) setText("list-label", "Lista moich zadań");
    const overlaps = findOverlaps(day, now);
    $("overlap-warn").hidden = !overlaps.length;
    if (overlaps.length) setText("overlap-text", `⚠ ${plural(overlaps.length, "para wpisów nakłada", "pary wpisów nakładają", "par wpisów nakłada")} się w czasie – ${fmtHMS(overlaps.reduce((a, o) => a + o.sec, 0))} jest policzone podwójnie.`);
    const all = day ? day.segments : [];
    // przy wyszukiwaniu tylko wpisy zadań pasujące do frazy (bez przerw i zdarzeń)
    const segments = q ? all.filter((s) => s.kind === "task" && taskMatches(findTask(day, s.taskId) || {}, q)) : all;
    const events = q ? [] : day?.events || [];
    $("empty-info").hidden = !!q || all.length > 0 || events.length > 0 || mainTab !== "tasks";
    $("search-info").hidden = !q;
    if (q) {
      const tasks = new Set(segments.map((s) => s.taskId)).size;
      setText("search-info", segments.length ? `${plural(segments.length, "wpis", "wpisy", "wpisów")} · ${plural(tasks, "zadanie", "zadania", "zadań")}` : "brak wyników");
    }
    // ostatni wpis zadania – po kluczu (numer albo tytuł), żeby zdublowane zadanie w danych liczyło się jako jedno
    const segKey = (s) => { const t = findTask(day, s.taskId); return t ? taskKey(t) : s.taskId; }, lastSegOfTask = new Map();
    for (const s of segments) if (s.kind === "task") lastSegOfTask.set(segKey(s), s.id);

    // wpisy i zdarzenia w jednej osi, najnowsze na górze
    $("timeline").innerHTML = [
      ...segments.map((s) => ({ at: s.start, order: 1, html: entryHtml(day, s, now, lastSegOfTask.get(segKey(s)) === s.id) })),
      ...events.map((ev) => ({ at: ev.at, order: ev.type === "stop" ? 2 : 0, html: `<li class="event ${ev.type}"><span>${EVENT_LABEL[ev.type] || ev.type}</span><b>${fmtClock(ev.at)}</b><button type="button" class="btn entry-btn event-edit" data-ev="${ev.id}" title="Zmień godzinę tego zdarzenia" aria-label="Zmień godzinę: ${EVENT_LABEL[ev.type] || ev.type}">${ICON.edit}</button></li>` })),
    ].sort((a, b) => b.at - a.at || b.order - a.order).map((i) => i.html).join("");
    for (const el of $("timeline").querySelectorAll("textarea[data-comment]")) fitComment(el);
    renderStoryView();
  }
  /**
   * Zakładka UserStory na liście dnia (jak w AsystentCzasu): kafel każdej User Story ze sprintu – numer, tytuł, stan, Story Points,
   * czas tasków w wybranym dniu i łącznie, „+” (nowy task pod historyjką przez formularz „Zadanie”) i samolocik przy
   * niezsynchronizowanych – a w kaflu jej taski (także zamknięte) z czasem z dnia, łącznym i estymatą oraz przyciskami
   * Rozpocznij / Wznów / Zatrzymaj / Wróć, synchronizacji i edycji. Taski dnia bez historyjki – kafel „Bez User Story”.
   */
  function renderStoryView() {
    const list = $("story-timeline"), empty = $("story-empty");
    list.hidden = mainTab !== "stories";
    $("story-mine-wrap").hidden = mainTab !== "stories";
    if (mainTab !== "stories") { empty.hidden = true; return; }
    const mineOnly = $("story-mine").checked;
    const day = todayDay(), now = Date.now(), q = normQuery(), pending = azurePending(now); // zawsze dzisiejszy dzień
    const open = day ? openSegment(day) : null, runningKey = open?.kind === "task" ? taskKey(findTask(day, open.taskId) || {}) : "";
    const f2 = fmtHM2;
    const tagChips = (tags) => (tags?.length ? `<span class="taglist" title="Tagi w Azure">${tags.map((t) => `<span class="tag-chip">${esc(t)}</span>`).join("")}</span>` : "");
    const daySec = new Map();
    for (const t of day?.tasks || []) { const k = taskKey(t); daySec.set(k, (daySec.get(k) || 0) + taskSecondsInDay(day, t.id, now)); }
    const row = (key, e) => ({ key, e, daySec: daySec.get(key) || 0, total: keyUsage(key, now).sec, running: key === runningKey });
    const order = { active: 0, new: 1, closed: 2 };
    const sortRows = (a, b) => b.running - a.running || b.daySec - a.daySec || order[a.e.status] - order[b.e.status] || taskTitle(a.e).localeCompare(taskTitle(b.e));
    const taskHtml = ({ key, e, daySec: dSec, total, running }) => {
      const url = workItemUrl(e.wi), type = types().find((x) => x.id === e.typeId), base = type ? type.base : BASES[e.type] ? e.type : "praca";
      const wiHtml = !e.wi ? `<span class="badge noid" title="Task bez numeru w Azure – numer nada Azure przy wysyłce">Brak ID Azure</span>` : url ? `<a class="entry-wi" href="${esc(url)}" target="_blank" rel="noopener">#${esc(e.wi)}</a>` : `<span class="entry-wi">#${esc(e.wi)}</span>`;
      const locked = !running && closedStoryOf(key);
      const main = locked ? `<button type="button" class="btn entry-btn main" disabled title="User Story jest zamknięta – nie można wznowić zadania ani zakładać pod nią tasków" aria-label="Zamknięta User Story">${ICON.lock}</button>`
        : running ? `<button type="button" class="btn entry-btn main stop" data-act="stop" title="Zatrzymaj zadanie – zaczyna się przerwa" aria-label="Zatrzymaj">${ICON.stop}</button>`
        : e.status === "closed" ? `<button type="button" class="btn entry-btn main reopen" data-act="reopen" title="Wróć – przywraca zadanie (Active) i od razu je wznawia na dzisiejszej liście" aria-label="Wróć">${ICON.play}</button>`
        : `<button type="button" class="btn entry-btn main resume" data-act="resume" title="${total ? "Wznów" : "Rozpocznij"} – nowy wpis tego zadania na dzisiejszej liście" aria-label="${total ? "Wznów" : "Rozpocznij"}">${ICON.play}</button>`;
      const closeBtn = e.status === "closed" || locked ? "" : `<button type="button" class="btn entry-btn close" data-act="close" title="Zamknij task (stan Closed)${running ? " – zatrzymuje go, zaczyna się przerwa" : ""}" aria-label="Zamknij task">${ICON.close}</button>`;
      return `
          <li class="story-task ${base} ${running ? "running" : ""} ${e.status} ${e.estimateH && total > e.estimateH * H ? "over-est" : ""}" data-key="${esc(key)}"${e.estimateH && total > e.estimateH * H ? ' title="Przekroczona estymata"' : ""}>
            <div class="st-main">
              <div class="st-title">${wiHtml}<span>${esc(taskTitle(e))}</span></div>
              <div class="st-tags"><span class="badge ${base}">${esc(type ? type.name : BASES[base])}</span><span class="state-label ${e.status}" title="Stan zadania">${TASK_STATES[e.status]}</span>${(e.assigned || S().azureUserName || S().azureUser) ? `<span class="st-assigned" title="Przypisany do zadania${e.assigned ? "" : " (nowy task – przy wysyłce zostanie przypisany do Ciebie)"}">${esc(e.assigned || S().azureUserName || S().azureUser)}</span>` : ""}</div>
              <div class="st-meta" ${storyDetails.has(key) ? "" : "hidden"}><span title="Estymata zadania (Original Estimate)">Estymata: <b>${e.estimateH ? f2(e.estimateH * H) : "—"}</b></span>${dSec ? `<span title="Czas dziś">Dziś: <b>${f2(dSec)}</b></span>` : ""}<span title="Czas zanotowany w Azure (Completed Work) + lokalny jeszcze nie wysłany; obok w jednostce Azure (godziny dziesiętnie)">Łącznie: <b>${f2(combinedSec(e, total))}</b> <span class="az-h">${azureH(combinedSec(e, total))} h</span></span>${tagChips(e.tags)}</div>
            </div>
            <div class="st-actions">
              <button type="button" class="btn entry-btn details ${storyDetails.has(key) ? "open" : ""}" data-act="details" aria-expanded="${storyDetails.has(key)}" title="${storyDetails.has(key) ? "Ukryj szczegóły (czas)" : "Pokaż szczegóły: estymata, czas dziś, łącznie"}" aria-label="Pokaż / ukryj szczegóły">${ICON.chevron}</button>
              ${e.skipAzure ? `<button type="button" class="btn entry-btn skip-az" data-act="unskip" title="Task pominięty w wysyłkach do Azure (usunięty w oknie wysyłki) – kliknij, żeby wrócił na listę wysyłki" aria-label="Przywróć task do wysyłki do Azure">${ICON.box}</button>` : ""}
              ${pending.has(key) ? `<button type="button" class="btn entry-btn sync" data-act="push" title="${esc(pendingTitle(pending.get(key)))}" aria-label="Wyślij ten task do Azure">${ICON.sync}</button>` : ""}
              <button type="button" class="btn entry-btn edit" data-act="edit" title="Edytuj zadanie (Task, tytuł, typ, estymata, User Story)" aria-label="Edytuj zadanie">${ICON.edit}</button>
              ${!e.wi ? `<button type="button" class="btn entry-btn delete" data-act="remove" title="Usuń task z listy – nie ma go jeszcze w Azure, więc nic tam nie zostaje" aria-label="Usuń task">${ICON.trash}</button>` : ""}
              ${closeBtn}
              ${main}
            </div>
          </li>`;
    };
    const entries = Object.entries(state.backlog), pendOf = (id) => [...pending.keys()].filter((k) => state.backlog[k]?.parentId === id).length;
    const closedStory = (s) => (AZURE_STATE[(s.state || "").toLowerCase()] || "new") === "closed";
    const storyMatch = (s) => !q || String(s.id).includes(q) || (s.title || "").toLowerCase().includes(q) || (s.tags || []).some((t) => t.toLowerCase().includes(q));
    const stories = Object.values(state.stories).sort((a, b) => closedStory(a) - closedStory(b) || (a.title || "").localeCompare(b.title || ""));
    const cards = [];
    for (const s of stories) {
      const id = String(s.id), rows = entries.filter(([, e]) => e.parentId === id).map(([k, e]) => row(k, e)).sort(sortRows);
      if (mineOnly && !isMine(s) && !rows.length) continue; // „Tylko moje”: historyjki przypisane do Ciebie albo z Twoimi taskami
      const shown = storyMatch(s) ? rows : rows.filter((r) => taskMatches(r.e, q));
      if (q && !storyMatch(s) && !shown.length) continue;
      const url = workItemUrl(id), sumDay = rows.reduce((a, r) => a + r.daySec, 0), np = pendOf(id), closed = closedStory(s);
      // „Łącznie” historyjki: Completed Work wszystkich tasków z Azure (s.azH, także cudze) + lokalny czas jeszcze nie wysłany;
      // bez azH (starsze dane / historyjka spoza sprintu) – suma „Łącznie” jej tasków z listy
      const azH = Number(s.azH) || 0;
      const sumTotal = azH ? Math.round(azH * H) + rows.reduce((a, r) => a + (r.e.azureCompletedH != null ? Math.max(0, r.total - (r.e.sentSec ?? 0)) : r.total), 0)
        : rows.reduce((a, r) => a + combinedSec(r.e, r.total), 0);
      // estymata historyjki: Story Points z Azure czytane jak godziny i pokazywane jako czas (2 → 02:00, 13.5 → 13:30);
      // w Azure pole pozostaje Story Points. Bez SP – suma estymat tasków (h:mm)
      const estSec = s.sp != null ? s.sp * H : rows.reduce((a, r) => a + (r.e.estimateH || 0) * H, 0);
      const estShown = f2(estSec);
      const estTitle = s.sp != null ? `Story Points z User Story (${esc(s.sp)} SP) pokazywane jako czas – u nas czytane jak godziny` : "Suma estymat tasków – historyjka nie ma Story Points w Azure";
      cards.push(`
        <li class="story-card ${closed ? "closed" : ""} ${estSec > 0 && sumTotal > estSec ? "over-est" : ""}" data-story="${esc(id)}"${estSec > 0 && sumTotal > estSec ? ' title="Suma czasu tasków przekroczyła estymatę User Story"' : ""}>
          <div class="story-head">
            <div class="story-main">
              <div class="story-title">${url ? `<a class="entry-wi" href="${esc(url)}" target="_blank" rel="noopener">#${esc(id)}</a>` : `<span class="entry-wi">#${esc(id)}</span>`}<span>${esc(s.title || `User Story #${id}`)}</span></div>
              <div class="story-meta">
                <span class="state-label ${closed ? "closed" : "active"}" title="Stan User Story w Azure">${esc(s.state || "—")}</span>
                <span title="${esc(estTitle)}">Estymata: <b>${estShown}</b></span>
                ${sumDay ? `<span class="story-total" title="Czas tasków tej historyjki dziś">${ICON.clock}Dziś: <b>${f2(sumDay)}</b></span>` : ""}
                <span title="Czas tasków tej historyjki łącznie: zanotowany w Azure (wszystkie taski, także cudze) + lokalny jeszcze nie wysłany; obok w jednostce Azure (godziny dziesiętnie)">Łącznie: <b>${f2(sumTotal)}</b> <span class="az-h">${azureH(sumTotal)} h</span></span>
                <span>${plural(rows.length, "task", "taski", "tasków")}</span>
                ${s.assigned ? `<span title="Przypisana do">${esc(s.assigned)}</span>` : ""}
                ${tagChips(s.tags)}
              </div>
            </div>
            <div class="story-btns">
              ${np ? `<button type="button" class="btn st-push" data-story-push title="${plural(np, "niezsynchronizowany task", "niezsynchronizowane taski", "niezsynchronizowanych tasków")} pod tą User Story – wyślij do Azure">${ICON.plane}${np}</button>` : ""}
            </div>
          </div>
          ${closed ? "" : `<form class="story-add" data-story="${esc(id)}" novalidate title="Nowy task pod tą User Story – trafia na listę (New), w Azure powstanie przy wysyłce">
            <input type="text" name="title" placeholder="Tytuł nowego taska" autocomplete="off" spellcheck="false" aria-label="Tytuł nowego taska" />
            <input type="text" name="est" class="story-add-est" placeholder="Estymata, np. 1:30" inputmode="decimal" autocomplete="off" aria-label="Estymata (czas)" />
            <button type="submit" class="btn primary">Dodaj</button>
          </form>`}
          ${shown.length ? `<ul class="story-tasks">${shown.map(taskHtml).join("")}</ul>` : `<p class="muted story-none">${rows.length ? "Żaden task nie pasuje do filtra." : closed ? "Brak tasków." : "Brak tasków – dodaj pierwszy powyżej."}</p>`}
        </li>`);
    }
    // taski z wybranego dnia bez historyjki (ad hoc, spoza sprintu)
    const orphans = [...daySec.keys()].filter((k) => state.backlog[k] && !(state.backlog[k].parentId && state.stories[state.backlog[k].parentId])).map((k) => row(k, state.backlog[k])).filter((r) => taskMatches(r.e, q)).sort(sortRows);
    if (orphans.length) cards.push(`
        <li class="story-card orphans" data-story="">
          <div class="story-head"><div class="story-main"><div class="story-title"><span>Bez User Story</span></div>
            <div class="story-meta"><span>${plural(orphans.length, "task", "taski", "tasków")} z dzisiaj</span><span>historyjkę przypiszesz w edycji taska (ołówek)</span></div></div></div>
          <ul class="story-tasks">${orphans.map(taskHtml).join("")}</ul>
        </li>`);
    const html = cards.join("");
    if (html !== lastStoryHtml) {
      // formularze „dodaj task” w kaflach: nie przebudowuj listy, gdy ktoś w nich pisze; w innym razie zachowaj wpisane, niewysłane wartości
      if (document.activeElement?.matches?.("form.story-add input") && list.contains(document.activeElement)) return;
      const drafts = new Map([...list.querySelectorAll("form.story-add")].filter((f) => f.title.value || f.est.value).map((f) => [f.dataset.story, [f.title.value, f.est.value]]));
      list.innerHTML = html; lastStoryHtml = html;
      for (const [sid, [t, e]] of drafts) { const f = list.querySelector(`form.story-add[data-story="${CSS.escape(sid)}"]`); if (f) { f.title.value = t; f.est.value = e; } }
    }
    empty.hidden = !!html;
    setText("story-empty", q ? "Brak User Story ani tasków pasujących do filtra."
      : mineOnly && stories.length ? "Brak User Story przypisanych do Ciebie w tym sprincie – wyłącz „Tylko moje”, żeby zobaczyć wszystkie."
      : "Brak User Story – wybierz sprint w górnej belce (Iteration) albo odśwież z Azure.");
  }
  on("story-mine", "change", () => {
    try { localStorage.setItem("liczmiczas.storyMine", $("story-mine").checked ? "1" : ""); } catch { /* tryb prywatny */ }
    lastStoryHtml = ""; renderStoryView();
  });
  for (const t of document.querySelectorAll(".main-tabs .tab")) t.addEventListener("click", () => {
    mainTab = t.dataset.tab;
    try { localStorage.setItem("liczmiczas.mainTab", mainTab); } catch { /* tryb prywatny */ }
    lastStoryHtml = ""; renderTimeline();
  });
  // kafel User Story: prosta formatka „tytuł + estymata + Dodaj” – nowy task (New) pod historyjką; numer nada Azure przy wysyłce
  on("story-timeline", "submit", (e) => {
    const form = e.target.closest("form.story-add");
    if (!form) return;
    e.preventDefault();
    const storyId = form.dataset.story, story = state.stories[storyId];
    if (!story || (AZURE_STATE[(story.state || "").toLowerCase()] || "new") === "closed") { toast("Ta User Story jest zamknięta albo zniknęła z listy – odśwież sprint.", "error"); return; }
    const title = form.title.value.trim(), estStr = form.est.value.trim(), estimateH = estStr ? parseEstimate(estStr) : null;
    if (!title) { toast("Podaj tytuł nowego taska.", "error"); form.title.focus(); return; }
    if (estStr && estimateH === null) { toast(`Nie rozumiem estymaty „${estStr}” – wpisz np. 1:30 albo 1.5.`, "error"); form.est.focus(); return; }
    const key = taskKey({ wi: "", title });
    if (state.backlog[key]) { toast(`Task „${title}” już jest na liście${state.backlog[key].parentId ? ` (${storyLabel(state.backlog[key].parentId)})` : ""}.`, "error"); form.title.focus(); return; }
    const type = types().find((t) => t.base === "praca") ?? types()[0];
    state.backlog[key] = { wi: "", title, typeId: type.id, type: type.base, estimateH, status: "new", parentId: storyId };
    form.reset(); if (form.contains(document.activeElement)) document.activeElement.blur(); // lista nie przebudowuje się, gdy fokus jest w formatce
    lastStoryHtml = ""; commit();
    toast(`Dodano task „${title}” pod ${storyLabel(storyId)} – w Azure powstanie przy wysyłce (samolocik).`, "ok");
  });
  on("story-timeline", "click", (e) => {
    const card = e.target.closest("li[data-story]"), storyId = card?.dataset.story || "";
    if (e.target.closest("button[data-story-push]")) { if (storyId) pushNow((k) => state.backlog[k]?.parentId === storyId, `User Story ${storyLabel(storyId)}`); return; }
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    const key = btn.closest("li[data-key]")?.dataset.key, entry = key && state.backlog[key];
    if (!entry) return;
    if (act === "details") { if (storyDetails.has(key)) storyDetails.delete(key); else storyDetails.add(key); lastStoryHtml = ""; renderStoryView(); }
    else if (act === "stop") stopTask();
    else if (act === "close") { // zamknięcie taska z kafla: stan Closed; trwający – najpierw zatrzymany (zaczyna się przerwa)
      const wasRunning = runningTaskKey() === key;
      setTaskStatus(key, "closed");
      if (wasRunning) stopTask(); else commit();
    }
    else if (act === "resume" || act === "reopen") { // Wznów / Wróć: nowy wpis dziś i od razu zakładka Taski (oś czasu z trwającym wpisem)
      const cs = closedStoryOf(key);
      if (cs) { toast(closedStoryMsg(cs), "error"); return; }
      startTask(todayTaskFor(key).id);
      if (listDate !== today()) listDate = today();
      mainTab = "tasks"; try { localStorage.setItem("liczmiczas.mainTab", mainTab); } catch { /* tryb prywatny */ }
      renderTimeline();
    }
    else if (act === "edit") openBacklogEdit(key);
    else if (act === "push") pushNow((k) => k === key, `task „${taskTitle(entry)}”`);
    else if (act === "unskip") { delete entry.skipAzure; commit(); toast(`Task „${taskTitle(entry)}” wraca na listę wysyłki do Azure.`, "ok"); }
    else if (act === "remove") { // tylko task bez numeru – w Azure jeszcze go nie ma; z wpisami na osi czasu nie da się usunąć (zginąłby czas)
      if (entry.wi) return;
      const used = keyUsage(key, Date.now());
      if (used.entries) { toast(`Task „${taskTitle(entry)}” ma ${plural(used.entries, "wpis", "wpisy", "wpisów")} na osi czasu – usuń je koszem na karcie albo przypisz ołówkiem do innego taska; wtedy zniknie z listy.`, "error"); return; }
      if (!confirm(`Usunąć task „${taskTitle(entry)}” z listy?`)) return;
      for (const d of Object.values(state.days)) d.tasks = d.tasks.filter((t) => taskKey(t) !== key); // zadanie dnia bez wpisów też – inaczej wróciłoby przy zapisie
      delete state.backlog[key];
      commit();
      toast(`Usunięto task „${taskTitle(entry)}”.`, "ok");
    }
  });
  /** Pole komentarza ma tyle wysokości, ile zajmuje tekst (długi komentarz zawija się zamiast chować za krawędzią). */
  function fitComment(el) { el.style.height = "auto"; el.style.height = `${Math.max(26, el.scrollHeight + 2)}px`; }

  const svgIcon = (d) => `<svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
  const ICON = {
    lock: svgIcon("M10 2a4 4 0 0 0-4 4v2H5.5A1.5 1.5 0 0 0 4 9.5v7A1.5 1.5 0 0 0 5.5 18h9a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 14.5 8H14V6a4 4 0 0 0-4-4zm-2.5 4a2.5 2.5 0 0 1 5 0v2h-5V6z"),
    chevron: svgIcon("M5.22 7.72a.75.75 0 0 1 1.06 0L10 11.44l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 8.78a.75.75 0 0 1 0-1.06z"),
    sync: svgIcon("M10 3.5a6.5 6.5 0 0 1 5.5 3.04V4.75a.75.75 0 0 1 1.5 0v4a.75.75 0 0 1-.75.75h-4a.75.75 0 0 1 0-1.5h2.23A5 5 0 1 0 15 11.2a.75.75 0 0 1 1.46.36A6.5 6.5 0 1 1 10 3.5z"),
    plane: svgIcon("M17.6 2.4a.75.75 0 0 1 .17.8l-5.5 14a.75.75 0 0 1-1.38.06l-2.6-5.5-5.5-2.6a.75.75 0 0 1 .06-1.38l14-5.5a.75.75 0 0 1 .75.12zM9.4 11.66l1.8 3.8 3.67-9.33-5.47 5.53zm-1.06-1.06l5.53-5.47-9.33 3.67 3.8 1.8z"),
    edit: svgIcon("M12.9 4.6l2.5 2.5-8.3 8.3-3.4.9.9-3.4 8.3-8.3zM14 3.5l.9-.9a1.5 1.5 0 0 1 2.1 0l.4.4a1.5 1.5 0 0 1 0 2.1l-.9.9L14 3.5z"),
    trash: svgIcon("M8.5 2a1.5 1.5 0 0 0-1.5 1.5V4H3.75a.75.75 0 0 0 0 1.5h.6l.72 10.13A2 2 0 0 0 7.07 17.5h5.86a2 2 0 0 0 2-1.87l.72-10.13h.6a.75.75 0 0 0 0-1.5H13v-.5A1.5 1.5 0 0 0 11.5 2h-3zm3 2h-3v-.5h3V4zM5.86 5.5h8.28l-.71 10.02a.5.5 0 0 1-.5.48H7.07a.5.5 0 0 1-.5-.48L5.86 5.5zM8.5 7.75a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0V8.5a.75.75 0 0 1 .75-.75zm3 0a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0V8.5a.75.75 0 0 1 .75-.75z"),
    stop: svgIcon("M5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5v-9A1.5 1.5 0 0 1 5.5 4z"),
    clock: svgIcon("M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16zm0 1.5a6.5 6.5 0 1 1 0 13 6.5 6.5 0 0 1 0-13zm-.75 2.25v4.56l3.1 1.86.77-1.28-2.37-1.42V5.75h-1.5z"),
    search: svgIcon("M8.5 3a5.5 5.5 0 0 1 4.38 8.82l4.15 4.15a.75.75 0 0 1-1.06 1.06l-4.15-4.15A5.5 5.5 0 1 1 8.5 3zm0 1.5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"),
    play: svgIcon("M6.5 3.7a1 1 0 0 1 1.52-.85l9.1 5.8a1.6 1.6 0 0 1 0 2.7l-9.1 5.8a1 1 0 0 1-1.52-.85V3.7z"),
    close: svgIcon("M4.47 4.47a.75.75 0 0 1 1.06 0L10 8.94l4.47-4.47a.75.75 0 1 1 1.06 1.06L11.06 10l4.47 4.47a.75.75 0 1 1-1.06 1.06L10 11.06l-4.47 4.47a.75.75 0 0 1-1.06-1.06L8.94 10 4.47 5.53a.75.75 0 0 1 0-1.06z"),
    // paczka z plusem: przywrócenie taska na listę wysyłki do Azure
    box: svgIcon("M8.3 5.24l5.62 2.62L8.3 10.48 2.68 7.86 8.3 5.24zM2.45 8.98l5.27 2.46v5.93l-5.27-2.46V8.98zm11.7 0v5.93l-5.26 2.46v-5.93l5.26-2.46zM15.5 1.4a.8.8 0 0 1 .8.8v1.9h1.9a.8.8 0 0 1 0 1.6h-1.9v1.9a.8.8 0 0 1-1.6 0V5.7h-1.9a.8.8 0 0 1 0-1.6h1.9V2.2a.8.8 0 0 1 .8-.8z"),
  };


  function entryHtml(day, s, now, isLastOfTask) {
    const running = s.end === null;
    const task = s.kind === "task" ? findTask(day, s.taskId) : null;
    const type = task ? baseOf(task) : "break";
    let head, sub, overEst = false;
    if (task) {
      const url = workItemUrl(task.wi), title = taskTitle(task);
      const wiHtml = !task.wi ? "" : url ? `<a class="entry-wi" href="${esc(url)}" target="_blank" rel="noopener">#${esc(task.wi)}</a>` : `<span class="entry-wi">#${esc(task.wi)}</span>`;
      // etykiety nad tytułem: „Brak ID Azure” (gdy brak numeru), typ, Closed; pod nimi numer i tytuł
      const tags = `${task.wi || type === "break" ? "" : `<span class="badge noid" title="Zadanie bez ID w Azure Boards">Brak ID Azure</span>`}<span class="badge ${type}">${typeLabel(task)}</span>${taskState(task) === "closed" ? `<span class="entry-closed" title="Zadanie zamknięte (Closed) – stan można zmienić w liście zadań">Closed</span>` : ""}${task.parentId ? `<span class="entry-parent" title="User Story – rodzic taska w Azure (zmiana w edycji ✎)">User Story: ${esc(storyLabel(task.parentId))}</span>` : ""}`;
      head = `<div class="entry-tags">${tags}${s.autoClosed ? `<span class="badge auto-closed" title="Dzień nie został zakończony – wpis zamknięto automatycznie o zwykłej godzinie końca pracy z ustawień (zaczęty po niej – o 23:59:59). Popraw godzinę końca ołówkiem (albo klikając godziny), wtedy znacznik zniknie.">zamknięty automatycznie ${s.end ? fmtClock(s.end) : ""}</span>` : ""}</div><div class="entry-title-line">${wiHtml}<span class="entry-title inline-edit" data-inline="title" title="${esc(title)} – kliknij, aby zmienić tytuł">${esc(title)}</span></div>`;
      const daySec = taskSecondsInDay(day, task.id, now), allSec = taskSecondsAllDays(day, task, now);
      overEst = !!task.estimateH && allSec > task.estimateH * H;
      sub = taskInfo(daySec, allSec, task.estimateH * H, state.backlog[taskKey(task)]);
    } else {
      head = `<div class="entry-tags"><span class="badge break">przerwa</span></div><div class="entry-title-line"><span class="entry-title">Przerwa</span></div>`;
      sub = "";
    }
    // stałe kolumny: [akcja zadania] [edycja] [usuń] – ikony równo we wszystkich kartach
    const actions = [];
    // X „zamknij” (jak „Wznów”) tylko na ostatnim wpisie danego zadania w dniu – na lewym skraju, przed koszem
    const storyLocked = !!task && !!closedStoryOf(taskKey(task)); // zamknięta User Story: bez X i bez Wznów / Wróć (zostaje edycja – tam można przepiąć historyjkę)
    if (task && isLastOfTask && taskState(task) !== "closed" && !storyLocked) actions.push(`<button class="btn entry-btn close" data-act="close-task" title="Zamknij zadanie (stan Closed w liście zadań)${running ? " – zatrzymuje je i zaczyna przerwę; czas leci dalej, dopóki nie rozpoczniesz nowego zadania" : ""}" aria-label="Zamknij zadanie">${ICON.close}</button>`);
    if (task && isLastOfTask && state.backlog[taskKey(task)]?.skipAzure) actions.push(`<button class="btn entry-btn skip-az" data-act="unskip-task" title="Task pominięty w wysyłkach do Azure (usunięty w oknie wysyłki) – kliknij, żeby wrócił na listę wysyłki" aria-label="Przywróć task do wysyłki do Azure">${ICON.box}</button>`);
    { // edycja i kosz na każdym wpisie (także starszych wpisach tego samego zadania); X i Wznów / Wróć tylko na ostatnim
      if (task) actions.push(`<button class="btn entry-btn details ${entryDetails.has(s.id) ? "open" : ""}" data-act="details" aria-expanded="${entryDetails.has(s.id)}" title="${entryDetails.has(s.id) ? "Ukryj szczegóły (czas)" : "Pokaż szczegóły: estymata, czas dziś, łącznie, Azure"}" aria-label="Pokaż / ukryj szczegóły">${ICON.chevron}</button>`);
      if (!running) actions.push(`<button class="btn entry-btn delete" data-act="delete" title="Usuń wpis" aria-label="Usuń wpis">${ICON.trash}</button>`);
      actions.push(`<button class="btn entry-btn edit" data-act="edit" title="Edytuj" aria-label="Edytuj">${ICON.edit}</button>`);
    }
    if (task && running) actions.push(`<button class="btn entry-btn main stop" data-act="stop-task" title="Zatrzymuje zadanie – czas leci dalej jako przerwa">${ICON.stop}Zatrzymaj</button>`);
    else if (task && isLastOfTask && !storyLocked) actions.push(taskState(task) === "closed"
      ? `<button class="btn entry-btn main reopen" data-act="reopen-task" title="Przywraca zadanie (stan Active) i od razu je wznawia – nowy wpis liczy dalej">Wróć</button>`
      : `<button class="btn entry-btn main resume" data-act="resume-task" title="Dodaje nowy wpis tego zadania i liczy dalej">${ICON.play}Wznów</button>`);
    else if (!task) actions.push(`<button class="btn entry-btn main convert" data-act="convert" title="Ten czas był jednak pracą? Przypisz do tej przerwy Task – do całej albo od wybranej godziny">Przypisz Task</button>`);

    return `
      <li class="entry ${type} ${running ? "running" : ""} ${overEst ? "over-est" : ""}" data-id="${s.id}" ${overEst ? 'title="Przekroczona estymata"' : ""}>
        <div class="entry-time">
          <b data-range data-inline="range" class="inline-edit" title="Kliknij, aby zmienić godziny">${fmtClock(s.start)} – ${running ? "…" : fmtClock(s.end)}</b>
          <span class="entry-dur"><span data-dur>${fmtHMS(segDuration(s, now))}</span>${task ? `<span class="entry-azure" data-azure title="Czas tego wpisu w jednostce Azure (godziny dziesiętnie, do 0,01 h)"> / ${azureH(segDuration(s, now))}</span>` : ""}</span>
        </div>
        <div class="entry-main">
          <div class="entry-head">${head}</div>
          ${sub ? `<div class="entry-sub" data-sub ${entryDetails.has(s.id) ? "" : "hidden"}>${sub}</div>` : ""}
          <textarea class="entry-comment" data-comment rows="1" placeholder="Komentarz…" title="Enter zatwierdza, Shift+Enter – nowa linia">${esc(s.comment)}</textarea>
        </div>
        <div class="entry-actions">${actions.join("")}</div>
      </li>`;
  }

  /** Liczniki otwartego wpisu bez przebudowy listy (nie psuje wpisywanego komentarza). */
  function updateRunningEntry() {
    const day = listDay(), open = day ? openSegment(day) : null;
    const li = open && $("timeline").querySelector(`li[data-id="${open.id}"]`);
    if (!li) return;
    const now = Date.now();
    li.querySelector("[data-dur]").textContent = fmtHMS(segDuration(open, now));
    const az = li.querySelector("[data-azure]"); if (az) az.textContent = ` / ${azureH(segDuration(open, now))}`;
    const task = open.kind === "task" ? findTask(day, open.taskId) : null;
    const sub = li.querySelector("[data-sub]");
    if (task && sub) {
      const daySec = taskSecondsInDay(day, task.id, now), allSec = taskSecondsAllDays(day, task, now);
      li.classList.toggle("over-est", !!task.estimateH && allSec > task.estimateH * H);
      sub.textContent = taskInfo(daySec, allSec, task.estimateH * H, state.backlog[taskKey(task)]);
    }
  }

  // ---------- Podsumowanie ----------
  const EV_LABEL = { start: "rozpoczęto", stop: "zakończono", resume: "wznowiono" };
  const rangeStr = (s) => `${fmtClock(s.start)}–${s.end === null ? "…" : fmtClock(s.end)}`;

  /** Model podsumowania – wspólny dla widoku HTML i wersji tekstowej. */
  function summaryModel(key) {
    const day = getDay(key), now = Date.now();
    const mode = $("summary-mode").value;
    const m = { key, date: fmtDatePl(key), empty: true, off: offLabel(day), showId: $("summary-show-id").checked, showRanges: $("summary-show-ranges").checked, mode };
    if (!day || day.segments.length === 0) return m;

    const t = dayTotals(day, now, key < today());
    const running = day.segments.some((s) => s.end === null);
    Object.assign(m, {
      empty: false, totals: t, running,
      limits: { work: workLimit(), obligo: obligo(), brk: breakLimit() },
      start: fmtClock(day.startedAt ?? day.segments[0].start),
      end: running ? "…" : fmtClock(Math.max(...day.segments.map((s) => s.end))),
      doneAt: t.doneAt !== null ? fmtClock(t.doneAt) : null, overAt: t.overAt !== null ? fmtClock(t.overAt) : null,
      events: [...(day.events || [])].sort((a, b) => a.at - b.at).map((ev) => ({ type: ev.type, label: EV_LABEL[ev.type] || ev.type, at: fmtClock(ev.at) })),
    });

    const toRow = (task, i) => {
      const daySec = taskSecondsInDay(day, task.id, now), totalSec = taskSecondsAllDays(day, task, now);
      const segs = segsOf(day, task.id), estSec = task.estimateH ? task.estimateH * H : 0;
      return {
        no: i + 1, id: task.wi || "", idLabel: task.wi ? `#${task.wi}` : "Brak ID", url: workItemUrl(task.wi),
        title: (task.title || "").trim(), displayTitle: taskTitle(task), type: baseOf(task), typeName: typeLabel(task),
        daySec, totalSec, estSec, estStr: estSec ? fmtHM(estSec) : "", parent: task.parentId ? storyLabel(task.parentId) : "", entry: state.backlog[taskKey(task)] || null,
        timeStr: mode === "total" ? fmtHM(totalSec) : mode === "both" ? `${fmtHM(daySec)} (łącznie ${fmtHM(totalSec)})` : fmtHM(daySec),
        overEst: estSec ? totalSec > estSec : false, // zawsze czas łączny względem estymaty
        running: segs.some((s) => s.end === null),
        ranges: segs.map(rangeStr), comments: uniqComments(segs),
      };
    };
    // trwające zadanie zawsze na początku listy (numeracja idzie za kolejnością)
    const isRunning = (task) => segsOf(day, task.id).some((s) => s.end === null);
    const withTime = day.tasks.filter((task) => taskSecondsInDay(day, task.id, now) > 0).sort((a, b) => isRunning(b) - isRunning(a));
    const ofBase = (base) => withTime.filter((task) => baseOf(task) === base).map(toRow);
    m.work = ofBase("praca");
    m.org = ofBase("org");
    m.oth = ofBase("other");
    m.brk = ofBase("break"); // nazwane przerwy (zadania typu „przerwa”, np. lunch)
    const breaks = day.segments.filter((s) => segBase(day, s) === "break" && segDuration(s, now) >= 60);
    m.breaks = { sec: t.idle, ranges: breaks.map(rangeStr), comments: uniqComments(breaks) };
    return m;
  }

  /** Wersja tekstowa (czas jako godziny:minuty, jak w całym interfejsie). */
  function summaryText(m) {
    const L = [`Dzień: ${m.date}`];
    if (m.off) L.push(`Dzień wolny: ${m.off}`);
    if (m.empty) return L.concat(m.off ? [] : "(brak zarejestrowanego czasu)").join("\n");
    const t = m.totals;
    L.push(`Praca: ${m.start} – ${m.end} · łącznie ${fmtHM(t.total)} / ${fmtHM(m.limits.work)}` + (t.overtime > 0 ? ` · nadgodziny ${fmtHM(t.overtime)}` : ""));
    L.push(`Zadania: ${fmtHM(t.work)} / ${fmtHM(m.limits.obligo)} · inne + scrum: ${fmtHM(t.brk)} / ${fmtHM(m.limits.brk)} (scrum ${fmtHM(t.org)}, inne ${fmtHM(t.other)}, przerwa ${fmtHM(t.idle)})`);
    if (t.overtime > 0) L.push(`Nadgodziny: ${fmtHM(t.overtime)} (od ${m.overAt})`);
    if (t.owed > 0) L.push(`Do odpracowania: ${fmtHM(t.owed)}` + (t.breakOver > 0 ? ` (przerwa ponad limit ${fmtHM(t.breakOver)})` : ""));
    if (m.events.length) L.push(`Zdarzenia: ${m.events.map((ev) => `${ev.label} ${ev.at}`).join(", ")}`);

    const ranges = (r) => (m.showRanges && r.ranges.length ? ` (${r.ranges.join(", ")})` : "");
    const comments = (r) => (r.comments.length ? ` – ${r.comments.join("; ")}` : "");
    const row = (r) => {
      const name = ((m.showId ? `${r.idLabel} ` : "") + (r.title || (m.showId ? "" : r.displayTitle))).trim();
      return `${r.no} - ${name}${r.parent ? ` (↳ ${r.parent})` : ""} [${r.timeStr}${r.estStr ? ` / ${r.estStr}` : ""}]${ranges(r)}${comments(r)} → ${fmtQuarterUp(m.mode === "total" ? r.totalSec : r.daySec)} · Azure: ${fmtAzure(m.mode === "total" ? r.totalSec : r.daySec)}`;
    };
    L.push("", "Lista zadań:", ...(m.work.length ? m.work.map(row) : ["(brak)"]));
    if (m.org.length) L.push("", "Scrum:", ...m.org.map(row));
    if (m.oth.length) L.push("", "Inne:", ...m.oth.map(row));
    if (m.brk.length) L.push("", "Przerwy nazwane:", ...m.brk.map(row));
    if (m.breaks.sec > 0) L.push("", `Przerwy: ${fmtHM(m.breaks.sec)}${ranges(m.breaks)}${comments(m.breaks)}`);
    return L.join("\n");
  }

  /** Widok HTML podsumowania. */
  function summaryHtml(m) {
    const head = (extra = "") => `<div class="sum-head"><span class="sum-date">${esc(m.date)}</span>${extra}</div>`;
    if (m.empty) return head() + `<p class="muted">${m.off ? `Dzień wolny (${esc(m.off)}) – bez zarejestrowanego czasu.` : "Brak zarejestrowanego czasu w tym dniu."}</p>`;
    const t = m.totals;
    const chip = (label, value, cls = "") => `<li class="sum-stat ${cls}"><span>${label}</span><b>${value}</b></li>`;
    const chips = [
      chip("Łącznie", `${fmtHM(t.total)} <small>/ ${fmtHM(m.limits.work)}</small>`, t.total > m.limits.work ? "over" : ""),
      chip("Zadania", `${fmtHM(t.work)} <small>/ ${fmtHM(m.limits.obligo)}</small>`, t.shortWork > 0 ? "over" : ""),
      chip("Scrum", fmtHM(t.org)),
      chip("Inne", fmtHM(t.other)),
      chip("Przerwa", fmtHM(t.idle)),
      chip("Inne + scrum + przerwa", `${fmtHM(t.brk)} <small>/ ${fmtHM(m.limits.brk)}</small>`, t.brk > m.limits.brk ? "over" : ""),
      t.overtime > 0 ? chip("Nadgodziny", `${fmtHM(t.overtime)} <small>od ${m.overAt}</small>`, "over") : "",
      t.owed > 0 ? chip("Do odpracowania", fmtHM(t.owed), "warn") : "",
    ];
    const meta = (r) => {
      const parts = [];
      if (m.showRanges && r.ranges.length) parts.push(`<span class="sum-ranges">${esc(r.ranges.join(", "))}</span>`);
      if (r.comments.length) parts.push(`<span class="sum-comment">${esc(r.comments.join("; "))}</span>`);
      return parts.join("");
    };
    const rowHtml = (r) => {
      const idHtml = !m.showId ? ""
        : !r.id ? `<span class="sum-id noid">Brak ID</span>`
        : r.url ? `<a class="sum-id" href="${esc(r.url)}" target="_blank" rel="noopener">#${esc(r.id)}</a>` : `<span class="sum-id">#${esc(r.id)}</span>`;
      const title = r.title || (m.showId && r.id ? "(bez tytułu)" : r.displayTitle);
      const rowMeta = meta(r);
      return `
        <li class="sum-row ${r.type} ${r.running ? "running" : ""} ${r.overEst ? "over-est" : ""}" ${r.overEst ? 'title="Przekroczona estymata"' : ""}>
          <span class="sum-no">${r.no}</span>
          <div class="sum-main">
            <div class="sum-title-line">${idHtml}<span class="sum-title">${esc(title)}</span></div>
            <div class="sum-info">${taskInfo(r.daySec, r.totalSec, r.estSec, r.entry)}</div>
            ${r.parent ? `<div class="sum-parent" title="User Story – rodzic w Azure">↳ ${esc(r.parent)}</div>` : ""}
            ${rowMeta ? `<div class="sum-meta">${rowMeta}</div>` : ""}
          </div>
          <div class="sum-time"><b>${fmtHM(m.mode === "total" ? r.totalSec : r.daySec)}</b><small class="sum-azure" title="Wartość do wpisania w Azure Boards (godziny dziesiętnie)">Azure ${fmtAzure(m.mode === "total" ? r.totalSec : r.daySec)}</small>${m.mode === "both" ? `<small>łącznie ${fmtHM(r.totalSec)}</small>` : ""}${r.estSec ? `<small>/ ${fmtHM(r.estSec)}</small>` : ""}</div>
        </li>`;
    };
    const section = (title, rows, emptyText) => `
      <h4 class="sum-section">${title} <span class="muted">(${rows.length})</span></h4>
      ${rows.length ? `<ol class="sum-list">${rows.map(rowHtml).join("")}</ol>` : `<p class="muted small">${emptyText}</p>`}`;

    let eventsHtml = "";
    if (m.events.length) {
      const stops = m.events.filter((ev) => ev.type === "stop").length, last = m.events.at(-1);
      const brief = `start <b>${m.events[0].at}</b>` + (stops ? ` · przerw: <b>${stops}</b>` : "") + (last.type !== "start" ? ` · ${last.label} <b>${last.at}</b>` : "");
      eventsHtml = `
        <details class="sum-events-box" ${eventsOpen ? "open" : ""}>
          <summary><span class="sum-events-title">Zdarzenia dnia (${m.events.length})</span><span class="sum-events-brief">${brief}</span></summary>
          <div class="sum-events">${m.events.map((ev) => `<span class="sum-event ${ev.type}">${ev.label} <b>${ev.at}</b></span>`).join("")}</div>
        </details>`;
    }
    return `
      ${head(`<span class="sum-hours ${m.running ? "running" : ""}">${m.off ? `${esc(m.off)} · ` : ""}${m.start} – ${m.end}</span>`)}
      <ul class="sum-stats">${chips.join("")}</ul>
      ${eventsHtml}
      ${section("Lista zadań", m.work, "Brak zadań typu praca.")}
      ${m.org.length ? section("Scrum", m.org, "") : ""}
      ${m.oth.length ? section("Inne", m.oth, "") : ""}
      ${m.brk.length ? section("Przerwy nazwane", m.brk, "") : ""}
      ${m.breaks.sec > 0 ? `<div class="sum-breaks"><span>Przerwy</span><b>${fmtHM(m.breaks.sec)}</b>${meta(m.breaks)}</div>` : ""}`;
  }

  // ---------- Aktywność: wykres kolumnowy całej doby (dzień wybrany w podsumowaniu) ----------
  const ACT_FROM = 0, ACT_TO = 24;
  const ACT_SERIES = [["work", "praca"], ["org", "scrum"], ["oth", "inne"], ["brk", "przerwa"]];
  const binSum = (b) => ACT_SERIES.reduce((a, [k]) => a + b[k], 0); // kolejność stosu od linii bazowej
  let lastActivityHtml = "", actModel = null;

  /** Sekundy pracy / organizacyjnych / przerwy w każdej godzinie zakresu + czas poza zakresem. */
  function activityModel(key) {
    const day = getDay(key), now = Date.now(), [y, mo, d] = ymd(key), bins = [];
    for (let hr = ACT_FROM; hr < ACT_TO; hr++) bins.push({ hr, from: new Date(y, mo - 1, d, hr).getTime(), to: new Date(y, mo - 1, d, hr + 1).getTime(), work: 0, org: 0, oth: 0, brk: 0 });
    let outside = 0;
    for (const s of day?.segments || []) {
      const end = s.end ?? now, cat = { break: "brk", org: "org", other: "oth", praca: "work" }[segBase(day, s)];
      let inside = 0;
      for (const b of bins) { const sec = Math.max(0, Math.min(end, b.to) - Math.max(s.start, b.from)) / 1000; b[cat] += sec; inside += sec; }
      outside += Math.max(0, segDuration(s, now) - inside);
    }
    return { bins, outside, any: bins.some((b) => binSum(b) > 0) };
  }
  const binLabel = (b) => `${b.hr}:00–${b.hr + 1}:00`;

  function activitySvg(m) {
    const W = 368, ML = 26, MR = 8, MT = 8, PH = 120, MB = 18, band = (W - ML - MR) / m.bins.length, CW = Math.min(18, Math.floor(band - 4)), base = MT + PH;
    const yOf = (min) => base - (min / 60) * PH;
    let out = `<svg viewBox="0 0 ${W} ${MT + PH + MB}" role="img" aria-label="Aktywność w godzinach ${ACT_FROM}:00–${ACT_TO}:00, minuty w godzinie">`;
    for (const min of [0, 30, 60]) out += `<line class="chart-grid" x1="${ML}" x2="${W - MR}" y1="${yOf(min)}" y2="${yOf(min)}"/><text class="chart-axis" x="${ML - 6}" y="${yOf(min) + 3.5}" text-anchor="end">${min}</text>`;
    const labelStep = m.bins.length > 12 ? 3 : 1; // przy całej dobie podpis co 3 godziny, żeby się nie zlewały
    for (let i = 0; i <= m.bins.length; i += labelStep) out += `<text class="chart-axis" x="${ML + i * band}" y="${base + 13}" text-anchor="middle">${ACT_FROM + i}</text>`;
    m.bins.forEach((b, i) => {
      const x = Math.round(ML + i * band + (band - CW) / 2);
      const sum = binSum(b), scale = sum > H ? H / sum : 1; // nakładające się wpisy: godzina ma najwyżej 60 min
      const parts = ACT_SERIES.map(([k]) => [k, Math.round(((b[k] * scale) / H) * PH)]).filter(([, px]) => px > 0);
      let y = base, marks = "";
      parts.forEach(([k, px], n) => {
        const top = y - px, gap = n > 0 && px > 3 ? 2 : 0, yb = y - gap; // 2 px przerwy w kolorze tła między segmentami
        if (n === parts.length - 1) {
          const r = Math.min(4, yb - top, CW / 2); // zaokrąglony tylko koniec kolumny, podstawa prosta
          marks += `<path class="seg-${k}" d="M${x},${yb}V${top + r}Q${x},${top} ${x + r},${top}H${x + CW - r}Q${x + CW},${top} ${x + CW},${top + r}V${yb}Z"/>`;
        } else marks += `<rect class="seg-${k}" x="${x}" y="${top}" width="${CW}" height="${yb - top}"/>`;
        y = top;
      });
      const label = `${binLabel(b)}: ` + ACT_SERIES.map(([k, name]) => `${name} ${fmtHM(b[k])}`).join(", ");
      out += `<g class="chart-col" tabindex="0" data-i="${i}" role="img" aria-label="${esc(label)}"><rect class="chart-hit" x="${ML + i * band}" y="${MT}" width="${band}" height="${PH}"/>${marks}</g>`;
    });
    return out + "</svg>";
  }

  function renderActivity() {
    const m = (actModel = activityModel(selectedDate));
    setText("act-date", fmtDatePl(selectedDate));
    const html = activitySvg(m);
    if (html !== lastActivityHtml) { // przebudowa tylko przy zmianie o pełny piksel – nie gubi najechania ani fokusu co sekundę
      const focused = document.activeElement?.closest?.("#act-chart .chart-col")?.dataset.i;
      $("act-chart").querySelector("svg")?.remove();
      $("act-chart").insertAdjacentHTML("afterbegin", html);
      lastActivityHtml = html;
      if (focused !== undefined) $("act-chart").querySelector(`.chart-col[data-i="${focused}"]`)?.focus();
    }
    const notes = [];
    if (!m.any) notes.push("Brak aktywności w tym dniu.");
    const over = m.bins.filter((b) => binSum(b) > H + 1);
    if (over.length) notes.push(`⚠ Wpisy nakładają się w czasie (${over.map(binLabel).join(", ")}) – w tych godzinach naliczono ponad 60 min; kolumny przeskalowano do 60.`);
    if (m.outside >= 60) notes.push(`Poza zakresem wykresu: ${fmtHM(m.outside)}.`);
    $("act-note").hidden = !notes.length;
    setText("act-note", notes.join(" "));
    $("act-table").innerHTML = `<tr><th>Godzina</th>${ACT_SERIES.map(([, name]) => `<th>${name}</th>`).join("")}</tr>` +
      m.bins.map((b) => `<tr><td>${binLabel(b)}</td>${ACT_SERIES.map(([k]) => `<td>${fmtHM(b[k])}</td>`).join("")}</tr>`).join("");
    const tip = $("act-chart").querySelector(".chart-tip");
    if (tip) showActivityTip(Number(tip.dataset.i));
  }

  function showActivityTip(i) {
    const b = actModel?.bins[i], col = $("act-chart").querySelector(`.chart-col[data-i="${i}"]`);
    if (!b || !col) return hideActivityTip();
    let tip = $("act-chart").querySelector(".chart-tip");
    if (!tip) { tip = document.createElement("div"); tip.className = "chart-tip"; $("act-chart").appendChild(tip); }
    tip.dataset.i = i;
    tip.innerHTML = `<b>${binLabel(b)}</b>` + ACT_SERIES.map(([k, name]) => `<div><span class="chart-key ${k}"></span><span>${name}</span><span>${fmtHM(b[k])}</span></div>`).join("");
    const wrap = $("act-chart").getBoundingClientRect(), c = col.getBoundingClientRect();
    // obok kolumny (z prawej, a gdy brak miejsca – z lewej), żeby nie zasłaniać nagłówka i legendy
    const right = c.right - wrap.left + 6, fits = right + tip.offsetWidth <= wrap.width;
    tip.style.left = `${Math.max(0, fits ? right : c.left - wrap.left - tip.offsetWidth - 6)}px`;
    tip.style.top = `${Math.max(0, c.top - wrap.top)}px`;
  }
  const hideActivityTip = () => $("act-chart").querySelector(".chart-tip")?.remove();
  const tipFromEvent = (e) => { const col = e.target.closest?.(".chart-col"); if (col) showActivityTip(Number(col.dataset.i)); };
  on("act-chart", "mouseover", tipFromEvent);
  on("act-chart", "focusin", tipFromEvent);
  on("act-chart", "mouseleave", hideActivityTip);
  on("act-chart", "focusout", hideActivityTip);

  // ---------- Wykres dnia (okno): kolumna = godzina, pozycja w kolumnie = minuta; każdy wpis to osobny fragment ----------
  let lastDayChartHtml = "", dayChart = null;
  const dayChartOpen = () => $("day-chart-dialog").open;
  const DAY_EV_LABEL = { start: "Rozpoczęto pracę", stop: "Zatrzymano pracę", resume: "Wznowiono pracę" };

  function dayChartModel(key) {
    const day = getDay(key), now = Date.now(), [y, mo, d] = ymd(key);
    const hourAt = (hr) => new Date(y, mo - 1, d, hr).getTime();
    const segs = [...(day?.segments || [])].sort((a, b) => a.start - b.start), parts = [];
    for (const s of segs) {
      const end = s.end ?? now;
      for (let hr = 0; hr < 24; hr++) {
        const from = Math.max(s.start, hourAt(hr)), to = Math.min(end, hourAt(hr + 1));
        if (to > from) parts.push({ s, hr, a: (from - hourAt(hr)) / 60000, b: (to - hourAt(hr)) / 60000 }); // minuty w godzinie
      }
    }
    const events = (day?.events || []).filter((ev) => dateKey(new Date(ev.at)) === key)
      .map((ev) => { const t = new Date(ev.at); return { ev, hr: t.getHours(), min: t.getMinutes() + t.getSeconds() / 60 }; });
    const total = segs.reduce((a, s) => a + segDuration(s, now), 0);
    return { day, now, segs, parts, events, total };
  }

  function dayChartSvg(m) {
    const W = 1120, ML = 44, MR = 8, MT = 10, PH = 420, MB = 22, band = (W - ML - MR) / 24, CW = 24, base = MT + PH;
    const yOf = (min) => Math.round(base - (min / 60) * PH);
    let out = `<svg viewBox="0 0 ${W} ${MT + PH + MB}" role="img" aria-label="Wykres dnia: godziny doby na osi X, minuty godziny na osi Y">`;
    for (let hr = 0; hr < 24; hr++) {
      const x = Math.round(ML + hr * band + (band - CW) / 2);
      out += `<rect class="day-track" x="${x}" y="${MT}" width="${CW}" height="${PH}" rx="2"/><text class="chart-axis" x="${x + CW / 2}" y="${base + 14}" text-anchor="middle">${pad(hr)}:00</text>`;
    }
    for (const min of [0, 15, 30, 45, 60]) out += `<line class="chart-grid" x1="${ML}" x2="${W - MR}" y1="${yOf(min)}" y2="${yOf(min)}"/><text class="chart-axis" x="${ML - 8}" y="${yOf(min) + 3.5}" text-anchor="end">${min}:00</text>`;
    m.parts.forEach((p, i) => {
      const x = Math.round(ML + p.hr * band + (band - CW) / 2), top = yOf(p.b), bottom = yOf(p.a);
      const full = bottom - top, hgt = Math.max(2, full - (full > 6 ? 2 : full > 3 ? 1 : 0)); // przerwa w kolorze tła między wpisami; nawet sekundowy wpis ma 2 px
      const cls = { break: "seg-brk", org: "seg-org", other: "seg-oth", praca: "seg-work" }[segBase(m.day, p.s)];
      out += `<rect class="day-seg ${cls}" data-part="${i}" x="${x}" y="${top}" width="${CW}" height="${hgt}" rx="2"/>`;
    });
    m.events.forEach((e, i) => {
      const x = ML + e.hr * band, y = yOf(e.min);
      out += `<g class="day-ev ev-${e.ev.type}" data-ev="${i}"><rect class="chart-hit" x="${x}" y="${y - 7}" width="${band}" height="14"/><line x1="${x + 2}" x2="${x + band - 2}" y1="${y}" y2="${y}"/><circle cx="${x + 5}" cy="${y}" r="4.5"/></g>`;
    });
    return out + "</svg>";
  }

  function dayChartTipHtml(target) {
    const m = dayChart;
    if (target.dataset.ev !== undefined) {
      const e = m.events[Number(target.dataset.ev)];
      return e ? `<b>${DAY_EV_LABEL[e.ev.type] || e.ev.type}</b><span class="tip-line">${fmtClock(e.ev.at)}</span>` : "";
    }
    const p = m.parts[Number(target.dataset.part)];
    if (!p) return "";
    const s = p.s, task = s.kind === "task" ? findTask(m.day, s.taskId) : null, base = segBase(m.day, s);
    const title = task ? (task.wi ? `#${task.wi} ` : "") + taskTitle(task) : "Przerwa";
    const type = task ? typeLabel(task) + (typeLabel(task) !== BASES[base] ? ` (${BASES[base]})` : "") : "czas bez zadania";
    return `<b>${esc(title)}</b><span class="tip-line">${esc(type)}</span>` +
      `<span class="tip-line">${fmtClock(s.start)}–${s.end === null ? "… (trwa)" : fmtClock(s.end)} · ${fmtHMS(segDuration(s, m.now))}</span>` +
      ((s.comment || "").trim() ? `<span class="tip-comment">„${esc(s.comment.trim())}”</span>` : "");
  }
  function showDayChartTip(target) {
    const html = dayChartTipHtml(target), wrap = $("day-chart");
    if (!html) return hideDayChartTip();
    let tip = wrap.querySelector(".chart-tip");
    if (!tip) { tip = document.createElement("div"); tip.className = "chart-tip"; wrap.appendChild(tip); }
    tip.dataset.key = target.dataset.ev !== undefined ? `ev:${target.dataset.ev}` : `part:${target.dataset.part}`;
    tip.innerHTML = html;
    const w = wrap.getBoundingClientRect(), c = target.getBoundingClientRect();
    const right = c.right - w.left + 8, fits = right + tip.offsetWidth <= w.width;
    tip.style.left = `${Math.max(0, fits ? right : c.left - w.left - tip.offsetWidth - 8)}px`;
    tip.style.top = `${Math.min(Math.max(0, c.top - w.top - 4), Math.max(0, w.height - tip.offsetHeight))}px`;
  }
  const hideDayChartTip = () => $("day-chart").querySelector(".chart-tip")?.remove();

  function renderDayChart() {
    if (!dayChartOpen()) return;
    const m = (dayChart = dayChartModel(selectedDate));
    setText("day-chart-date", fmtDatePl(selectedDate));
    const stops = m.events.filter((e) => e.ev.type === "stop").length;
    setText("day-chart-stats", m.segs.length
      ? `${plural(m.segs.length, "wpis", "wpisy", "wpisów")} · średnio ${fmtHM(m.total / m.segs.length)} na wpis` + (stops ? ` · zatrzymań pracy: ${stops}` : "")
      : "Brak zarejestrowanego czasu w tym dniu.");
    const html = dayChartSvg(m);
    if (html === lastDayChartHtml) return;
    const key = $("day-chart").querySelector(".chart-tip")?.dataset.key;
    $("day-chart").querySelector("svg")?.remove();
    $("day-chart").insertAdjacentHTML("afterbegin", html);
    lastDayChartHtml = html;
    if (key) { // dymek przeżywa odświeżenie wykresu
      const [kind, i] = key.split(":"), el = $("day-chart").querySelector(kind === "ev" ? `[data-ev="${i}"]` : `[data-part="${i}"]`);
      if (el) showDayChartTip(el); else hideDayChartTip();
    }
  }
  on("day-chart-open", "click", () => { $("day-chart-dialog").showModal(); lastDayChartHtml = ""; renderDayChart(); });
  on("day-chart-close", "click", () => $("day-chart-dialog").close());
  on("day-chart", "mouseover", (e) => { const t = e.target.closest?.("[data-part], [data-ev]"); if (t) showDayChartTip(t); else hideDayChartTip(); });
  on("day-chart", "mouseleave", hideDayChartTip);

  function renderSummary() {
    $("summary-date").value = selectedDate;
    const m = summaryModel(selectedDate), html = summaryHtml(m);
    if (html !== lastSummaryHtml) { $("summary-view").innerHTML = html; lastSummaryHtml = html; } // nie gubi rozwinięcia ani zaznaczenia
    setText("summary-text", summaryText(m));
  }
  // ---------- Podsumowanie miesiąca ----------
  const MONTHS = ["styczeń", "luty", "marzec", "kwiecień", "maj", "czerwiec", "lipiec", "sierpień", "wrzesień", "październik", "listopad", "grudzień"];
  let selectedMonth = today().slice(0, 7), lastMonthHtml = "", monthDetailsOpen = false; // lista dni domyślnie zwinięta

  /** Wiersz na każdy dzień miesiąca + sumy. Dzień roboczy bez wpisów = wolne; praca w sobotę / niedzielę = w całości nadgodziny. */
  function monthModel(ym) {
    const [y, m] = ym.split("-").map(Number);
    return { ym, y, m, ...daysModel(`${y}-${pad(m)}-01`, dateKey(new Date(y, m, 0))) };
  }
  /**
   * Harmonogram dowolnego zakresu dni (miesiąc, tydzień, kwartał) – wspólna podstawa „Podsumowania miesiąca” i „Bilansu godzin”.
   * Dzień roboczy = pn–pt bez oznaczonego wolnego; wymagane = obligo × dni robocze; praca w weekend / dzień wolny = w całości nadgodziny.
   */
  function daysModel(from, to) {
    const now = Date.now(), tdy = today();
    const rows = [], sum = { workdays: 0, offDays: 0, offKinds: {}, worked: 0, extraDays: 0, missing: 0, work: 0, workReg: 0, brk: 0, org: 0, other: 0, idle: 0, owed: 0, overtime: 0, extraWork: 0,
      required: 0, workdaysLeft: 0, todayWorkday: false, workToday: 0, todayRow: null };
    for (let key = from; key <= to; key = shiftDate(key, 1)) {
      const [y, m, d] = ymd(key), dow = new Date(y, m - 1, d).getDay(), weekend = dow === 0 || dow === 6;
      const day = getDay(key), started = !!day && day.segments.length > 0, off = weekend ? "" : offLabel(day);
      const row = { key, d, dow, weekend, off, offShort: off ? OFF_SHORT[day.off] ?? "W" : "", holiday: !weekend && day?.off === "swieto", started, future: key > tdy, isToday: key === tdy, t: started ? dayTotals(day, now, key < tdy) : null };
      if (!weekend) sum.workdays++;
      if (off) { sum.offDays++; sum.offKinds[off] = (sum.offKinds[off] || 0) + 1; }
      if (!weekend && !off) { sum.required += obligo(); if (key > tdy) sum.workdaysLeft++; if (key === tdy) sum.todayWorkday = true; }
      if (key === tdy) { sum.todayRow = row; sum.workToday = started ? row.t.work : 0; }
      if (started) {
        sum.work += row.t.work; sum.brk += row.t.brk; sum.org += row.t.org; sum.other += row.t.other; sum.idle += row.t.idle;
        if (weekend || off) { sum.extraDays++; sum.extraWork += row.t.work; } // praca w weekend / dzień wolny = w całości nadgodziny
        else { sum.worked++; sum.workReg += row.t.work; sum.owed += row.t.owed; sum.overtime += row.t.overtime; }
      } else if (!weekend && !off && key < tdy) sum.missing++;
      rows.push(row);
    }
    return { rows, sum };
  }

  function monthHtml(mm) {
    const s = mm.sum, days = s.worked + s.extraDays, overtime = s.overtime + s.extraWork, balance = overtime - s.owed;
    const poolTitle = (t) => `scrum ${fmtHM(t.org)} · inne ${fmtHM(t.other)} · przerwa ${fmtHM(t.idle)}`;
    const rowHtml = (r) => {
      const dayCell = `<button type="button" class="month-day" title="Pokaż ten dzień w „Podsumowaniu dnia”">${pad(r.d)}.${pad(mm.m)}<span class="dow">${WEEKDAYS[r.dow]}</span></button>`;
      let cells;
      if (!r.started) cells = r.off ? `<span class="wide dayoff">${esc(r.off)}</span>`
        : `<span class="wide ${!r.weekend && !r.future && !r.isToday ? "missing" : "free"}">${r.future ? "—" : r.isToday ? "nie rozpoczęto" : r.weekend ? "weekend" : "brak wpisów"}</span>`;
      else if (r.weekend || r.off) cells = `<span class="wide over">nadgodziny ${fmtHM(r.t.work)}<small>${r.off ? ` · ${esc(r.off)}` : ""}${r.t.brk >= 60 ? ` · inne + scrum ${fmtHM(r.t.brk)}` : ""}</small></span>`;
      else cells = `<span>${fmtHM(r.t.work)}</span><span class="${r.t.brk > breakLimit() ? "owed" : ""}" title="${poolTitle(r.t)}">${fmtHM(r.t.brk)}</span>` +
        (r.t.owed >= 30 ? `<span class="owed">${fmtHM(r.t.owed)}</span>` : r.t.overtime >= 30 ? `<span class="over" title="Nadgodziny">+${fmtHM(r.t.overtime)}</span>` : `<span class="free">0:00</span>`);
      // soboty i niedziele są wolne z definicji – przełącznik mają tylko dni robocze
      const offBtn = r.weekend ? "<span></span>" : `<button type="button" class="month-off ${r.off ? "on" : ""}" data-off="${r.key}" aria-pressed="${!!r.off}" title="${r.off ? `Dzień wolny: ${esc(r.off)} – kliknij, aby zmienić lub cofnąć` : "Oznacz jako dzień wolny (urlop, święto, L4)"}">${r.off ? r.offShort : "W"}</button>`;
      const cls = `month-row ${r.weekend || r.holiday ? "weekend" : ""} ${r.holiday ? "holiday" : ""} ${r.isToday ? "today" : ""} ${r.key === selectedDate ? "selected" : ""}`;
      return `<div class="${cls}" data-day="${r.key}">${dayCell}${cells}${offBtn}</div>`;
    };
    const stat = (label, value, cls = "") => `<li class="sum-stat ${cls}"><span>${label}</span><b>${value}</b></li>`;
    const toggle = `<button type="button" class="btn month-toggle" data-month-toggle aria-expanded="${monthDetailsOpen}">${monthDetailsOpen ? "▴ Ukryj szczegóły" : "▾ Rozwiń szczegóły"}</button>`;
    const details = !monthDetailsOpen ? "" : `
      <div class="month-table">
        <div class="month-row head"><span>Dzień</span><span>Praca</span><span title="Wspólna pula z limitem: scrum + inne + przerwa">Inne + scrum</span><span>Do odprac.</span><span title="Dzień wolny">W</span></div>
        ${mm.rows.map(rowHtml).join("")}
      </div>
      ${toggle}`; // lista jest długa – przycisk ukrywania także pod nią
    return `
      <ul class="sum-stats">
        ${stat("Dni robocze (pn–pt)", s.offDays ? `${s.workdays - s.offDays} <small>z ${s.workdays}</small>` : s.workdays)}
        ${stat("Dni wolne (oznaczone)", `${s.offDays}${s.offDays ? ` <small>${Object.entries(s.offKinds).map(([k, n]) => `${esc(k)} ${n}`).join(" · ")}</small>` : ""}`)}
        ${stat("Dni przepracowane", `${s.worked}${s.extraDays ? ` <small>+ ${s.extraDays} w weekend / dzień wolny</small>` : ""}`)}
        ${stat("Dni robocze bez wpisów (do wczoraj)", s.missing, s.missing ? "warn" : "")}
        ${stat("Praca nad zadaniami", fmtHM(s.work))}
        ${stat("Praca w dni robocze", `${fmtHM(s.workReg)} <small>/ ${fmtHM(s.worked * obligo())} obliga</small>`, s.worked && s.workReg < s.worked * obligo() ? "warn" : "")}
        ${stat("Inne + scrum (pula)", `${fmtHM(s.brk)} <small>/ ${fmtHM(days * breakLimit())} limitu</small>`, s.brk > days * breakLimit() ? "warn" : "")}
        ${stat("· scrum", fmtHM(s.org))}
        ${stat("· inne", fmtHM(s.other))}
        ${stat("· przerwa", fmtHM(s.idle))}
        ${stat("Średnio na dzień pracy", days ? `${fmtHM(s.work / days)} <small>pracy · ${fmtHM(s.brk / days)} inne + scrum</small>` : "—")}
        ${stat("Do odpracowania", fmtHM(s.owed), s.owed >= 30 ? "warn" : "")}
        ${stat("Nadgodziny", `${fmtHM(overtime)}${s.extraWork >= 30 ? ` <small>w tym weekendy i dni wolne ${fmtHM(s.extraWork)}</small>` : ""}`, overtime >= 30 ? "over" : "")}
        ${stat("Bilans (nadgodziny − do odpracowania)", `${balance < -29 ? "−" : balance > 29 ? "+" : ""}${fmtHM(Math.abs(balance))}`, balance < -29 ? "warn" : balance > 29 ? "ok" : "")}
      </ul>
      ${toggle}${details}`;
  }

  // ---------- Bilans godzin ----------
  let balPeriod = "week", balAnchor = today();
  const isoWeek = (key) => { const [y, m, d] = ymd(key), dt = new Date(Date.UTC(y, m - 1, d)), dow = dt.getUTCDay() || 7; dt.setUTCDate(dt.getUTCDate() + 4 - dow); const y1 = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1)); return Math.ceil(((dt - y1) / 86400000 + 1) / 7); };
  /** Zakres okresu zawierającego dzień „anchor”: od–do (klucze dat) + etykieta. Tydzień = pn–nd. */
  function periodRange(period, anchor) {
    const [y, m, d] = ymd(anchor);
    if (period === "day") return { from: anchor, to: anchor, label: `${WEEKDAYS[new Date(y, m - 1, d).getDay()]} ${fmtDatePl(anchor)}` };
    if (period === "week") { const dow = (new Date(y, m - 1, d).getDay() + 6) % 7, from = shiftDate(anchor, -dow), to = shiftDate(from, 6); return { from, to, label: `tydzień ${isoWeek(anchor)} · ${fmtDatePl(from).slice(0, 5)}–${fmtDatePl(to)}` }; }
    if (period === "month") return { from: `${y}-${pad(m)}-01`, to: dateKey(new Date(y, m, 0)), label: `${MONTHS[m - 1]} ${y}` };
    const q = Math.floor((m - 1) / 3), fm = q * 3 + 1;
    return { from: `${y}-${pad(fm)}-01`, to: dateKey(new Date(y, fm + 2, 0)), label: `${q + 1}. kwartał ${y} · ${MONTHS[fm - 1].slice(0, 3)}–${MONTHS[fm + 1].slice(0, 3)}` };
  }
  function shiftPeriod(n) {
    const [y, m, d] = ymd(balAnchor);
    balAnchor = balPeriod === "day" ? shiftDate(balAnchor, n) : balPeriod === "week" ? shiftDate(balAnchor, 7 * n) : dateKey(new Date(y, m - 1 + (balPeriod === "month" ? n : 3 * n), 1));
    renderBalance();
  }
  /**
   * Bilans godzin – oparty o pełne okresy rozliczeniowe (miesiąc, kwartał) i te same wiersze dzienne co „Podsumowanie miesiąca”:
   * saldo = nadgodziny − do odpracowania; dni wolne (urlop, święto…) zmniejszają wymagane, praca w weekend / dzień wolny = nadgodziny.
   * Tydzień na przełomie miesięcy jest dzielony na części – każda liczy się w swoim miesiącu (rozliczenie jest miesięczne / kwartalne).
   */
  const balSigned = (sec) => (sec < -29 ? `−${fmtHM(-sec)}` : sec > 29 ? `+${fmtHM(sec)}` : "0:00");
  const balCls = (sec) => (sec < -29 ? "warn" : sec > 29 ? "ok" : "");
  const monthOf = (key) => { const [y, m] = ymd(key); return { y, m, from: `${y}-${pad(m)}-01`, to: dateKey(new Date(y, m, 0)), label: `${MONTHS[m - 1]} ${y}` }; };
  /** Lista dni (tydzień): co się działo w każdym dniu i jak wpływa na bilans. */
  function balDaysHtml(rows) {
    const tdy = today();
    return `<div class="bal-days">${rows.map((r) => {
      let what, val = "", cls = "";
      if (r.started && (r.weekend || r.off)) { what = r.off ? `${esc(r.off)} · praca` : "weekend · praca"; val = `+${fmtHM(r.t.work)}`; cls = "over"; }
      else if (r.off) { what = esc(r.off); val = "wolne"; cls = "muted"; }
      else if (r.weekend) { what = "weekend"; val = "—"; cls = "muted"; }
      else if (r.future) { what = "przed Tobą"; val = fmtHM(obligo()); cls = "muted"; }
      else if (!r.started) { what = r.isToday ? "dziś · nie rozpoczęto" : "brak wpisów – oznacz wolne albo uzupełnij"; val = r.isToday ? `0:00 / ${fmtHM(obligo())}` : "?"; cls = "warn"; }
      else if (r.isToday) { what = `dziś (w toku) · praca ${fmtHM(r.t.work)}`; val = r.t.overtime > 29 ? `+${fmtHM(r.t.overtime)}` : r.t.work < obligo() ? `brakuje ${fmtHM(obligo() - r.t.work)}` : "obligo ✓"; cls = r.t.overtime > 29 ? "over" : r.t.work < obligo() ? "" : "ok"; }
      else { const b = r.t.overtime - r.t.owed; what = `praca ${fmtHM(r.t.work)}${r.t.brk >= 60 ? ` · inne + scrum ${fmtHM(r.t.brk)}` : ""}`; val = balSigned(b); cls = b < -29 ? "warn" : b > 29 ? "over" : "muted"; }
      const dcls = `bal-day ${r.weekend ? "weekend" : ""} ${r.holiday ? "holiday" : ""} ${r.key === tdy ? "today" : ""}`;
      return `<div class="${dcls}" data-day="${r.key}" title="Pokaż ten dzień w „Podsumowaniu dnia”"><span>${r.key.slice(8)}.${r.key.slice(5, 7)}<span class="dow">${WEEKDAYS[r.dow]}</span></span><span class="what ${cls === "warn" ? "warn" : ""}">${what}</span><span class="val ${cls}">${val}</span></div>`;
    }).join("")}</div>`;
  }
  /** Bilans jednego zakresu dni (pełny miesiąc, kwartał, dzień albo część tygodnia w jednym miesiącu). */
  function balanceSection(from, to, opts = {}) {
    const { rows: dayRows, sum: s } = daysModel(from, to), tdy = today(), pastOnly = to < tdy, futureOnly = from > tdy;
    const stat = (l, v, cls = "") => `<li class="sum-stat ${cls}"><span>${l}</span><b>${v}</b></li>`;
    const overtime = s.overtime + s.extraWork, balance = overtime - s.owed, days = s.worked + s.extraDays, workdaysNet = s.workdays - s.offDays;
    const offTxt = s.offDays ? ` · wolne: ${Object.entries(s.offKinds).map(([k, n]) => `${esc(k)} ${n}`).join(", ")}` : "";
    const verdict = futureOnly
      ? `<div class="bal-verdict"><span>Okres jeszcze się nie zaczął</span><b>${fmtHM(s.required)}</b><span>do przepracowania · ${plural(workdaysNet, "dzień roboczy", "dni robocze", "dni roboczych")} × ${fmtHM(obligo())}${offTxt}</span></div>`
      : `<div class="bal-verdict ${balCls(balance)}"><span>${pastOnly ? "Bilans zamknięty" : "Bilans do tej pory"} (nadgodziny − do odpracowania)</span><b>${balSigned(balance)}</b><span>nadgodziny ${fmtHM(overtime)} · do odpracowania ${fmtHM(s.owed)}${s.missing ? ` · ${plural(s.missing, "dzień", "dni", "dni")} bez wpisów – nie wliczone` : ""}</span></div>`;
    const rows = [
      stat("Dni robocze", `${workdaysNet} <small>${s.offDays ? `z ${s.workdays} pn–pt${offTxt}` : "pn–pt"}</small>`),
      stat("Wymagane (obligo)", `${fmtHM(s.required)} <small>${workdaysNet} × ${fmtHM(obligo())}</small>`),
      stat("Praca nad zadaniami", `${fmtHM(s.work)}${!pastOnly && !futureOnly && s.workToday ? ` <small>w tym dziś ${fmtHM(s.workToday)}</small>` : ""}${s.extraWork >= 60 ? ` <small>w tym weekend / wolne ${fmtHM(s.extraWork)}</small>` : ""}`),
    ];
    if (!opts.compact) {
      rows.push(stat("Dni przepracowane", `${s.worked}${s.extraDays ? ` <small>+ ${s.extraDays} w weekend / dzień wolny</small>` : ""}`));
      rows.push(stat("Praca w dni robocze", `${fmtHM(s.workReg)} <small>/ ${fmtHM(s.worked * obligo())} obliga</small>`, s.worked && s.workReg < s.worked * obligo() ? "warn" : ""));
    }
    rows.push(stat("Do odpracowania", fmtHM(s.owed), s.owed >= 30 ? "warn" : ""));
    rows.push(stat("Nadgodziny", `${fmtHM(overtime)}${s.extraWork >= 30 ? ` <small>w tym weekendy i dni wolne ${fmtHM(s.extraWork)}</small>` : ""}`, overtime >= 30 ? "over" : ""));
    if (!opts.compact && !pastOnly && !futureOnly && s.workdaysLeft) rows.push(stat("Pozostałe dni robocze", `${s.workdaysLeft} <small>× ${fmtHM(obligo())} = ${fmtHM(s.workdaysLeft * obligo())}</small>`));
    if (!opts.compact && s.missing) rows.push(stat("Dni robocze bez wpisów (do wczoraj)", `${s.missing} <small>oznacz jako wolne albo uzupełnij</small>`, "warn"));
    if (!opts.compact) rows.push(stat("Inne + scrum + przerwa", `${fmtHM(s.brk)}${days ? ` <small>/ ${fmtHM(days * breakLimit())} limitu</small>` : ""}`, days && s.brk > days * breakLimit() ? "warn" : ""));
    return { s, balance, futureOnly, html: verdict + (opts.days ? balDaysHtml(dayRows) : "") + `<ul class="sum-stats">${rows.join("")}</ul>` };
  }
  function renderBalance() {
    const { from, to, label } = periodRange(balPeriod, balAnchor), tdy = today();
    setText("bal-label", label);
    for (const b of $("bal-period").querySelectorAll("[data-p]")) b.classList.toggle("on", b.dataset.p === balPeriod);
    let html;
    if (balPeriod === "week") {
      // tydzień dzielony na części miesięcy – każda liczona w swoim miesiącu
      const parts = [];
      for (let a = from; a <= to; ) { const mo = monthOf(a), b = mo.to < to ? mo.to : to; parts.push({ a, b, mo }); a = shiftDate(b, 1); }
      html = (parts.length > 1 ? `<p class="bal-note">Tydzień przechodzi przez dwa miesiące – każda część liczy się do swojego miesiąca (rozliczenie miesięczne / kwartalne).</p>` : "") +
        parts.map(({ a, b, mo }) => {
          const sec = balanceSection(a, b, { compact: true, days: true }), n = sec.s.workdays - sec.s.offDays;
          return `<section class="bal-part"><h3><span>${parts.length > 1 ? `${MONTHS[mo.m - 1]} · ` : ""}${fmtDatePl(a).slice(0, 5)}–${fmtDatePl(b).slice(0, 5)}</span><small>${plural(n, "dzień roboczy", "dni robocze", "dni roboczych")} · ${fmtHM(sec.s.required)}</small></h3>${sec.html}</section>`;
        }).join("");
    } else if (balPeriod === "quarter") {
      const total = balanceSection(from, to);
      const months = [0, 1, 2].map((i) => monthOf(dateKey(new Date(ymd(from)[0], ymd(from)[1] - 1 + i, 1))));
      const mrows = months.map((mo) => {
        const { sum: s } = daysModel(mo.from, mo.to), bal = s.overtime + s.extraWork - s.owed, future = mo.from > tdy;
        return `<div class="bal-month" data-ym="${mo.from}" title="Pokaż bilans tego miesiąca"><span>${MONTHS[mo.m - 1]}${mo.from <= tdy && mo.to >= tdy ? " (bieżący)" : ""}</span><span>${s.workdays - s.offDays}${s.offDays ? `<small class="muted"> −${s.offDays}</small>` : ""}</span><span>${fmtHM(s.required)}</span><span>${future ? '<span class="muted">—</span>' : fmtHM(s.work)}${s.missing ? ` <small class="warn" title="Dni robocze bez wpisów (nie wliczone do bilansu) – oznacz jako wolne albo uzupełnij">⚠ ${s.missing}</small>` : ""}</span><span class="${future ? "muted" : balCls(bal)}">${future ? "—" : balSigned(bal)}</span></div>`;
      }).join("");
      const ts = total.s;
      html = total.html + `<div class="bal-months"><div class="bal-month head"><span>Miesiąc</span><span>Dni rob.</span><span>Wymagane</span><span>Praca</span><span>Bilans</span></div>${mrows}<div class="bal-month total"><span>Kwartał</span><span>${ts.workdays - ts.offDays}</span><span>${fmtHM(ts.required)}</span><span>${fmtHM(ts.work)}</span><span class="${balCls(total.balance)}">${balSigned(total.balance)}</span></div></div>`;
    } else html = balanceSection(from, to).html;
    if (html !== lastBalanceHtml) { $("bal-view").innerHTML = html; lastBalanceHtml = html; }
  }
  on("bal-view", "click", (e) => {
    const mo = e.target.closest("[data-ym]"), dayEl = e.target.closest(".bal-day[data-day]");
    if (mo) { balPeriod = "month"; balAnchor = mo.dataset.ym; renderBalance(); }
    else if (dayEl) showDay(dayEl.dataset.day);
  });
  let lastBalanceHtml = "";
  on("bal-period", "click", (e) => { const b = e.target.closest("[data-p]"); if (b) { balPeriod = b.dataset.p; renderBalance(); } });
  on("bal-prev", "click", () => shiftPeriod(-1));
  on("bal-next", "click", () => shiftPeriod(1));
  on("bal-current", "click", () => { balAnchor = today(); renderBalance(); });

  function renderMonth() {
    setText("month-label", `${MONTHS[Number(selectedMonth.slice(5)) - 1]} ${selectedMonth.slice(0, 4)}`);
    const html = monthHtml(monthModel(selectedMonth));
    if (html !== lastMonthHtml) { $("month-view").innerHTML = html; lastMonthHtml = html; }
  }
  const shiftMonth = (n) => { const [y, m] = selectedMonth.split("-").map(Number), d = new Date(y, m - 1 + n, 1); selectedMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; renderMonth(); };
  on("month-prev", "click", () => shiftMonth(-1));
  on("month-next", "click", () => shiftMonth(1));
  on("month-current", "click", () => { selectedMonth = today().slice(0, 7); renderMonth(); });
  on("month-view", "click", (e) => {
    const offBtn = e.target.closest("[data-off]"), row = e.target.closest("[data-day]");
    if (offBtn) openOffMenu(offBtn.dataset.off, offBtn);
    else if (row) showDay(row.dataset.day);
    else if (e.target.closest("[data-month-toggle]")) { monthDetailsOpen = !monthDetailsOpen; renderMonth(); }
  });

  // ---------- Lista zadań (panel wysuwany) ----------
  let backlogQuery = "", lastBacklogHtml = "";
  const backlogOpen = () => !$("backlog").hidden;
  function renderBacklog() {
    if (!backlogOpen()) return;
    const now = Date.now(), q = backlogQuery.trim().toLowerCase().replace(/^#/, ""), showClosed = $("backlog-closed").checked;
    const day = todayDay(), open = day ? openSegment(day) : null, runningKey = open?.kind === "task" ? taskKey(findTask(day, open.taskId) || {}) : "";
    const all = Object.entries(state.backlog).map(([key, e]) => ({ key, e, ...keyUsage(key, now) })), pending = azurePending(now);
    const order = { active: 0, new: 1, closed: 2 };
    const items = all.filter(({ e }) => (showClosed || e.status !== "closed") && (!q || (e.wi || "").toLowerCase().includes(q) || (e.title || "").toLowerCase().includes(q)))
      .sort((a, b) => (b.key === runningKey) - (a.key === runningKey) || order[a.e.status] - order[b.e.status] || b.last - a.last || taskTitle(a.e).localeCompare(taskTitle(b.e)));
    setText("backlog-count", `(${all.filter(({ e }) => e.status !== "closed").length})`);
    const stories = Object.values(state.stories).filter((s) => !q || String(s.id).includes(q) || (s.title || "").toLowerCase().includes(q)).sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    $("sprint-stories").hidden = !Object.keys(state.stories).length;
    setText("sprint-stories-count", `(${stories.length})`);
    const pendOf = (id) => [...pending.keys()].filter((k) => state.backlog[k]?.parentId === id).length;
    $("sprint-stories-list").innerHTML = stories.map((s) => { const u = workItemUrl(s.id), np = pendOf(s.id); return `<li data-story="${esc(s.id)}">${u ? `<a class="entry-wi" href="${esc(u)}" target="_blank" rel="noopener">#${esc(s.id)}</a>` : `<span class="entry-wi">#${esc(s.id)}</span>`}<span class="st-title" title="${esc(s.title)}">${esc(s.title)}</span><span class="muted small">${esc(s.state || "")}${s.sp != null ? ` · ${esc(s.sp)} SP` : ""}${s.assigned ? ` · ${esc(s.assigned)}` : ""}${Number(s.azH) ? ` · <span title="Suma Completed Work wszystkich tasków tej historyjki w Azure (godziny dziesiętnie)">Azure ${Number(s.azH).toFixed(2)} h</span>` : ""}</span>${np ? `<button type="button" class="btn st-push" data-story-push title="${plural(np, "niezsynchronizowany task", "niezsynchronizowane taski", "niezsynchronizowanych tasków")} pod tą User Story – wyślij do Azure">${ICON.plane}${np}</button>` : ""}</li>`; }).join("") || `<li class="muted">Brak User Story pasujących do wyszukiwania.</li>`;
    const html = items.map(({ key, e, sec, last, entries }) => {
      const running = key === runningKey, url = workItemUrl(e.wi), type = types().find((x) => x.id === e.typeId), base = type ? type.base : BASES[e.type] ? e.type : "praca";
      const wiHtml = !e.wi ? "" : url ? `<a class="entry-wi" href="${esc(url)}" target="_blank" rel="noopener">#${esc(e.wi)}</a>` : `<span class="entry-wi">#${esc(e.wi)}</span>`;
      return `
        <li class="backlog-item ${base} ${running ? "running" : ""} ${e.status}" data-key="${esc(key)}">
          <div class="backlog-title">${wiHtml}<span>${esc(taskTitle(e))}</span>${e.parentId ? `<small class="backlog-parent" title="User Story – rodzic w Azure">↳ ${esc(storyLabel(e.parentId))}</small>` : ""}</div>
          <div class="backlog-meta"><span class="badge ${base}">${esc(type ? type.name : BASES[base])}</span><span class="state-label ${e.status}" title="Stan zadania: New – jeszcze bez wpisów, Active – w pracy, Closed – zamknięte (ikona X tutaj albo na karcie dnia)">${TASK_STATES[e.status]}</span>
            <span>${combinedSec(e, sec) > 0 ? `łącznie ${fmtHM(combinedSec(e, sec))}` : "jeszcze bez czasu"}${e.estimateH ? ` / ${fmtHM(e.estimateH * H)}` : ""}${last ? ` · ostatnio ${fmtDatePl(dateKey(new Date(last)))}` : ""}</span></div>
          <div class="backlog-actions">
            ${running ? `<button type="button" class="btn" disabled>trwa…</button>` : closedStoryOf(key) ? `<button type="button" class="btn" disabled title="User Story jest zamknięta – nie można wznowić zadania">Zamknięta US</button>` : e.status === "closed" ? `<button type="button" class="btn primary" data-act="resume" title="Przywraca zadanie (stan Active) i od razu je wznawia – nowa karta na dzisiejszej liście">${ICON.play}Wróć</button>` : `<button type="button" class="btn success" data-act="resume" title="Rozpoczyna liczenie czasu tego zadania (nowa karta na dzisiejszej liście)">${ICON.play}${sec > 0 ? "Wznów" : "Rozpocznij"}</button>`}
            <div class="backlog-icons">
              ${e.skipAzure ? `<button type="button" class="btn entry-btn skip-az" data-act="unskip" title="Task pominięty w wysyłkach do Azure (usunięty w oknie wysyłki) – kliknij, żeby wrócił na listę wysyłki" aria-label="Przywróć task do wysyłki do Azure">${ICON.box}</button>` : ""}
              ${pending.has(key) ? `<button type="button" class="btn entry-btn sync" data-act="push" title="${esc(pendingTitle(pending.get(key)))}" aria-label="Wyślij ten task do Azure">${ICON.sync}</button>` : ""}
              ${e.status === "closed" || closedStoryOf(key) ? "" : `<button type="button" class="btn entry-btn close" data-act="close" title="Zamknij zadanie (stan Closed – znika z listy, „pokaż też zamknięte” je przywraca)${running ? "; trwające jest najpierw zatrzymywane – zaczyna się przerwa" : ""}" aria-label="Zamknij zadanie">${ICON.close}</button>`}
              <button type="button" class="btn entry-btn edit" data-act="edit" title="Edytuj zadanie (Task, tytuł, typ, estymata)" aria-label="Edytuj zadanie">${ICON.edit}</button>
              <button type="button" class="btn entry-btn delete" data-act="remove" ${entries ? "disabled" : ""} title="${entries ? `Nie można usunąć – zadanie ma ${plural(entries, "powiązany wpis", "powiązane wpisy", "powiązanych wpisów")} na liście dnia` : "Usuń z listy zadań"}" aria-label="Usuń z listy">${ICON.trash}</button>
            </div>
          </div>
        </li>`;
    }).join("");
    if (html !== lastBacklogHtml) { $("backlog-list").innerHTML = html; lastBacklogHtml = html; }
    $("backlog-empty").hidden = items.length > 0;
    setText("backlog-empty", q ? "Brak zadań pasujących do wyszukiwania." : "Lista jest pusta – zadania trafiają tu same, gdy zaczniesz nad nimi pracę.");
  }
  function toggleBacklog(show = !backlogOpen()) {
    $("backlog").hidden = !show;
    $("backlog-toggle").classList.toggle("active", show);
    $("backlog-toggle").setAttribute("aria-expanded", String(show));
    if (show) { lastBacklogHtml = ""; renderBacklog(); $("backlog-search").focus(); }
  }
  on("backlog-toggle", "click", () => toggleBacklog());
  document.addEventListener("mousedown", (e) => { if (backlogOpen() && !e.target.closest("#backlog, #backlog-toggle, dialog, .pop")) toggleBacklog(false); }, true);
  on("backlog-close", "click", () => toggleBacklog(false));
  // „Wyczyść listę”: wpisy bez powiązanych zadań dnia znikają; reszta (ma czas, którego nie wolno stracić) dostaje Closed i chowa się z listy
  on("backlog-clear", "click", () => {
    const now = Date.now(), open = Object.entries(state.backlog).filter(([, e]) => e.status !== "closed"), storyCount = Object.keys(state.stories).length;
    if (!open.length && !storyCount) { alert("Lista jest już pusta."); return; }
    const free = open.filter(([key]) => !keyUsage(key, now).entries), used = open.length - free.length;
    const msg = [`Wyczyścić listę zadań${open.length ? ` (${plural(open.length, "zadanie", "zadania", "zadań")})` : ""}?`,
      free.length ? `• ${plural(free.length, "zadanie bez wpisów zostanie usunięte", "zadania bez wpisów zostaną usunięte", "zadań bez wpisów zostanie usuniętych")}` : "",
      used ? `• ${plural(used, "zadanie z wpisami dostanie", "zadania z wpisami dostaną", "zadań z wpisami dostanie")} stan Closed (czas i wpisy zostają; „pokaż też zamknięte” pozwala je przywrócić)` : "",
      storyCount ? `• ${plural(storyCount, "User Story zostanie usunięta", "User Story zostaną usunięte", "User Story zostanie usuniętych")} (pole „User Story” w formularzu zniknie)` : ""].filter(Boolean).join("\n");
    if (!confirm(msg)) return;
    for (const [key] of free) delete state.backlog[key];
    for (const [key, e] of open) if (state.backlog[key]) e.status = "closed";
    state.stories = {};
    setFormParent("");
    commit();
  });
  on("backlog-search", "input", () => { backlogQuery = $("backlog-search").value; renderBacklog(); });
  on("sprint-stories-list", "click", (e) => {
    const btn = e.target.closest("button[data-story-push]"), id = btn?.closest("li[data-story]")?.dataset.story;
    if (id) pushNow((k) => state.backlog[k]?.parentId === id, `User Story ${storyLabel(id)}`);
  });
  on("backlog-closed", "change", renderBacklog);
  on("backlog-list", "click", (e) => {
    const btn = e.target.closest("button[data-act]"), key = btn?.closest("li[data-key]").dataset.key;
    if (!btn || !state.backlog[key]) return;
    if (btn.dataset.act === "resume") { const cs = closedStoryOf(key); if (cs) { toast(closedStoryMsg(cs), "error"); return; } startTask(todayTaskFor(key).id); }
    else if (btn.dataset.act === "close") { // zamknięcie z panelu: stan Closed; trwające zadanie jest najpierw zatrzymywane (zaczyna się przerwa)
      const wasRunning = runningTaskKey() === key;
      setTaskStatus(key, "closed");
      if (wasRunning) stopTask(); else commit();
    }
    else if (btn.dataset.act === "edit") openBacklogEdit(key);
    else if (btn.dataset.act === "push") pushNow((k) => k === key, `task „${taskTitle(state.backlog[key])}”`);
    else if (btn.dataset.act === "unskip") { delete state.backlog[key].skipAzure; commit(); toast(`Task „${taskTitle(state.backlog[key])}” wraca na listę wysyłki do Azure.`, "ok"); }
    else if (btn.dataset.act === "remove" && !keyUsage(key, Date.now()).entries && confirm(`Usunąć z listy zadanie „${taskTitle(state.backlog[key])}”?`)) { delete state.backlog[key]; commit(); }
  });
  // edycja zadania z listy: zmiana dotyczy wpisu w rejestrze i wszystkich wpisów tego zadania w każdym dniu
  let editingBacklogKey = null;
  function openBacklogEdit(key) {
    const e = state.backlog[key];
    if (!e) return;
    editingBacklogKey = key;
    $("b-wi").value = e.wi || "";
    $("b-title").value = e.title || "";
    $("b-type").value = (types().find((x) => x.id === e.typeId) ?? types().find((x) => x.base === e.type) ?? types()[0]).id;
    $("b-est").value = estimateToInput(e.estimateH);
    $("b-status").value = e.status;
    $("b-parent").innerHTML = `<option value="">— brak —</option>` + Object.values(state.stories).map((s) => `<option value="${esc(s.id)}">${esc(storyLabel(s.id))}</option>`).join("") + (e.parentId && !state.stories[e.parentId] ? `<option value="${esc(e.parentId)}">#${esc(e.parentId)} (spoza listy)</option>` : "");
    $("b-parent").value = e.parentId || "";
    $("b-parent").closest("label").hidden = !Object.keys(state.stories).length && !e.parentId;
    const daysUsed = Object.values(state.days).filter((d) => d.tasks.some((t) => taskKey(t) === key)).length;
    setText("b-hint", daysUsed ? `Zmiana Task (Azure), tytułu, typu i estymaty obejmie wpisy tego zadania ze wszystkich dni (${plural(daysUsed, "dzień", "dni", "dni")}).` : "To zadanie nie ma jeszcze żadnych wpisów.");
    $("backlog-dialog").showModal();
    $("b-title").focus();
  }
  on("b-cancel", "click", () => $("backlog-dialog").close());
  on("backlog-edit-form", "submit", (ev) => {
    const oldKey = editingBacklogKey, entry = state.backlog[oldKey];
    if (!entry) return;
    const fail = (msg, id) => { ev.preventDefault(); alert(msg); $(id).focus(); };
    const wi = $("b-wi").value.trim(), title = $("b-title").value.trim();
    if (!wi && !title) return fail("Podaj Task (Azure) lub tytuł zadania.", "b-title");
    const fields = { wi, title, ...pickedType("b-type"), estimateH: parseEstimate($("b-est").value) }, newKey = taskKey(fields);
    if (newKey !== oldKey && state.backlog[newKey]) return fail(`Na liście jest już zadanie „${taskTitle(state.backlog[newKey])}” z takim Task (Azure) / tytułem.`, wi ? "b-wi" : "b-title");
    for (const d of Object.values(state.days)) for (const t of d.tasks) if (taskKey(t) === oldKey) Object.assign(t, fields);
    delete state.backlog[oldKey];
    const { wi: _w, title: _t, typeId: _ti, type: _ty, estimateH: _e, parentId: _p, ...rest } = entry; // reszta (czas wysłany, tagi, pominięcie) zostaje
    state.backlog[newKey] = { ...rest, ...fields, ...($("b-parent").value ? { parentId: $("b-parent").value } : {}) };
    const status = $("b-status").value;
    if (status !== entry.status) setTaskStatus(newKey, status); // zmiana stanu w oknie – task z numerem dostaje go też w Azure
    activateStory($("b-parent").value);
    editingBacklogKey = null;
    commit();
  });

  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && backlogOpen() && !document.querySelector("dialog[open], .pop")) toggleBacklog(false); });

  function renderSettings() {
    $("s-work").value = fmtHM(S().workHours * H);
    $("s-break").value = fmtHM(S().breakHours * H);
    $("s-day-start").value = S().dayStart || "08:00"; $("s-day-end").value = S().dayEnd || "16:00";
    $("s-org").value = S().orgUrl || "";
    $("s-project").value = S().azureProject || "";
    $("s-team").value = S().azureTeam || "";
    resetTypeForm();
    renderTypeOptions();
  }

  // ---------- Typy zadań ----------
  let editingTypeId = null;
  /** Wybrany w formularzu typ jako pola zadania. */
  const pickedType = (selectId) => { const t = types().find((x) => x.id === $(selectId).value) ?? types()[0]; return { typeId: t.id, type: t.base }; };
  /** Listy „Typ” w formularzu nowego zadania i w edycji wpisu (z zachowaniem wyboru). */
  function renderTypeOptions() {
    const html = types().map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("");
    for (const id of ["f-type", "e-type", "c-type", "b-type"]) { const prev = $(id).value; $(id).innerHTML = html; if (types().some((t) => t.id === prev)) $(id).value = prev; }
  }
  function renderTypes() {
    const only = types().length < 2;
    $("types-list").innerHTML = types().map((t) => `
      <li data-id="${esc(t.id)}" class="${t.id === editingTypeId ? "editing" : ""}">
        <span class="types-name" title="${esc(t.name)}">${esc(t.name)}</span>
        <span class="badge ${t.base}">${BASES[t.base]}</span>
        <button type="button" class="btn entry-btn edit" data-act="edit" title="Edytuj typ" aria-label="Edytuj typ ${esc(t.name)}">${ICON.edit}</button>
        <button type="button" class="btn entry-btn delete" data-act="delete" title="${only ? "Musi zostać co najmniej jeden typ" : "Usuń typ"}" aria-label="Usuń typ ${esc(t.name)}" ${only ? "disabled" : ""}>${ICON.trash}</button>
      </li>`).join("");
  }
  function resetTypeForm() {
    editingTypeId = null;
    $("type-name").value = "";
    $("type-base").value = "praca";
    setText("type-save", "Dodaj");
    $("type-cancel").hidden = true;
    renderTypes();
  }
  const typesChanged = () => { resetTypeForm(); renderTypeOptions(); commit(); };
  function saveType() {
    const name = $("type-name").value.trim(), base = BASES[$("type-base").value] ? $("type-base").value : "praca";
    if (!name) { $("type-name").focus(); return; }
    if (types().some((t) => t.id !== editingTypeId && t.name.trim().toLowerCase() === name.toLowerCase())) { alert("Typ o tej nazwie już istnieje."); return; }
    const current = types().find((t) => t.id === editingTypeId);
    if (current) Object.assign(current, { name, base }); else types().push({ id: uid(), name, base });
    typesChanged();
  }
  on("type-save", "click", saveType);
  on("type-cancel", "click", resetTypeForm);
  on("type-name", "keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveType(); } });
  on("types-list", "click", (e) => {
    const btn = e.target.closest("button[data-act]"), t = btn && types().find((x) => x.id === btn.closest("li").dataset.id);
    if (!t) return;
    if (btn.dataset.act === "edit") {
      editingTypeId = t.id;
      $("type-name").value = t.name;
      $("type-base").value = t.base;
      setText("type-save", "Zapisz");
      $("type-cancel").hidden = false;
      renderTypes();
      $("type-name").focus();
    } else if (types().length > 1) {
      const used = Object.values(state.days).reduce((n, d) => n + d.tasks.filter((task) => typeOf(task) === t).length, 0);
      if (!confirm(`Usunąć typ „${t.name}”?` + (used ? ` Używa go ${plural(used, "zadanie", "zadania", "zadań")} – zostaną w kategorii „${BASES[t.base]}”.` : ""))) return;
      // zadania usuwanego typu zapamiętują jego kategorię bazową
      for (const d of Object.values(state.days)) for (const task of d.tasks) if (typeOf(task) === t) { task.type = t.base; task.typeId = ""; } // "" = typ usunięty (brak pola oznacza stare dane sprzed typów)
      S().types = types().filter((x) => x !== t);
      typesChanged();
    }
  });
  function render() {
    renderAzurePending(); renderClock(); renderWorkday(); renderTimeline(); renderSuggestions(); renderSummary(); renderActivity(); renderDayChart(); renderMonth(); renderBalance(); renderBacklog();
  }
  let tickDay = today();
  function tick() {
    // północ: wpisy wczorajszego dnia zamykają się o 23:59:59, zamiast liczyć dalej do przeładowania strony
    if (tickDay !== today()) { if (listDate === tickDay) listDate = today(); tickDay = today(); closeStaleDays(); commit(); } // lista „Dzisiaj” przechodzi na nowy dzień
    renderClock();
    if (isWorking(todayDay())) { renderWorkday(); updateRunningEntry(); if (mainTab === "stories") renderStoryView(); renderSummary(); renderActivity(); renderDayChart(); renderMonth(); renderBalance(); renderBacklog(); }
  }

  // ---------- Zdarzenia: dzień pracy i nowe zadanie ----------
  on("wd-start", "click", startWork);
  on("wd-resume", "click", startWork);
  on("wd-stop", "click", stopWork);
  on("wd-off", "click", () => openOffMenu(today(), $("wd-off")));
  on("task-pause", "click", stopTask);
  on("task-resume", "click", resumeLastTask);

  /** Czy w chwili t dzień pracy trwał (wg znaczników start / wznowienie / zatrzymanie). */
  const workingAt = (day, t) => { let on = false; for (const ev of [...day.events].sort((a, b) => a.at - b.at)) { if (ev.at > t) break; on = ev.type !== "stop"; } return on; };
  /**
   * Plan wstawienia wpisu zadania w godzinach [from, to) (to = null → trwa od „from”).
   * Przerwy w tym czasie są przycinane po cichu; nachodzące wpisy zadań – po potwierdzeniu. Zwraca komunikat błędu albo plan.
   */
  function planRange(day, from, to, now) {
    const end = to ?? now;
    if (from > now) return { error: "Godzina rozpoczęcia jest w przyszłości." };
    if (to !== null && to > now) return { error: "Godzina zakończenia jest w przyszłości – zostaw „Do” puste, jeśli zadanie trwa." };
    if (to !== null && to <= from) return { error: "Godzina zakończenia musi być późniejsza niż rozpoczęcia." };
    const inside = day.events.filter((ev) => ev.at > from && ev.at < end);
    if (inside.length) return { error: `W tych godzinach dzień pracy był ${inside.map((ev) => `${ev.type === "stop" ? "zatrzymany" : "wznowiony"} o ${fmtClock(ev.at)}`).join(", ")} – podaj godziny w jednym ciągu pracy albo popraw je w kilku krokach.` };
    const hits = day.segments.filter((s) => s.start < end && (s.end ?? now) > from);
    const tasksHit = hits.filter((s) => s.kind === "task");
    return { from, to, end, hits, tasksHit, working: workingAt(day, from) };
  }
  /** Wycina [from, end) z wpisów dnia (przycina, dzieli albo usuwa), potem dodaje wpis zadania i znaczniki dnia pracy. */
  function applyRange(day, task, plan, now) {
    const { from, to, end } = plan;
    for (const s of [...plan.hits]) {
      const sEnd = s.end ?? now;
      if (s.start < from && sEnd > end) { // wpis obejmuje cały zakres – dzielimy
        if (to !== null) pushSegment(day, { kind: s.kind, taskId: s.taskId, start: end, end: s.end, comment: s.comment });
        s.end = from;
      } else if (s.start >= from && sEnd <= end) day.segments = day.segments.filter((x) => x !== s); // w całości w środku – znika
      else if (s.start < from) s.end = from; // nachodzi z lewej
      else s.start = end;                    // nachodzi z prawej
    }
    pushSegment(day, { kind: "task", taskId: task.id, start: from, end: to });
    day.segments.sort((a, b) => a.start - b.start);
    // znaczniki dnia pracy: zakres poza pracą dostaje start / wznowienie i (dla zakończonego) zatrzymanie
    if (!plan.working) {
      const firstStart = day.events.find((ev) => ev.type === "start");
      if (!day.startedAt || (firstStart && from < firstStart.at)) {
        if (firstStart) { firstStart.type = "resume"; } // wcześniejszy początek dnia: dawny start staje się wznowieniem
        day.startedAt = from;
        addEvent(day, "start", from);
      } else addEvent(day, "resume", from);
      if (to !== null) addEvent(day, "stop", to);
      else day.status = "working";
    }
    if (to === null) day.status = "working";
  }

  const showRange = (on) => { $("f-range").hidden = !on; $("f-range-row").hidden = !on; };
  /** Czyści cały formularz „Zadanie”: pola, User Story, zakres godzin i oba przełączniki (stan domyślny). */
  function clearTaskForm() {
    $("task-form").reset();
    $("f-story-on").checked = false; showStory(false); $("f-mine").checked = true; // „Moje UserStory” wraca do domyślnego: włączone
    $("f-manual").checked = false; showRange(false); syncSubmitLabel();
    for (const id of ["f-title", "f-wi", "f-story-id", "f-story", "f-from", "f-to"]) { $(id).classList.remove("invalid"); $(id).setCustomValidity?.(""); }
    syncClearBtn();
    $("f-wi").focus();
  }
  /** „Wyczyść” widać tylko, gdy w formularzu coś jest (pole, historyjka, zakres albo włączony przełącznik). */
  const formHasData = () => ["f-wi", "f-title", "f-est", "f-story-id", "f-story", "f-from", "f-to"].some((id) => $(id).value.trim()) || storyOn() || $("f-manual").checked || !!formParentId;
  const syncClearBtn = () => { $("f-clear").hidden = !formHasData(); };
  on("f-clear", "click", clearTaskForm);
  on("task-form", "input", syncClearBtn);
  on("task-form", "change", syncClearBtn);
  on("f-story-on", "change", syncClearBtn);
  on("f-manual", "change", syncClearBtn);
  on("f-manual", "change", () => { if ($("f-manual").checked && !$("f-date").value) $("f-date").value = today(); if ($("f-manual").checked && !$("f-from").value && !listDay()?.segments.length) $("f-from").value = S().dayStart || "08:00"; showRange($("f-manual").checked); syncSubmitLabel(); if ($("f-manual").checked && !$("f-from").value) $("f-from").focus(); });
  const syncSubmitLabel = () => { const pastOnly = $("f-manual").checked && $("f-to").value.trim(); $("task-form").querySelector('button[type="submit"]').innerHTML = pastOnly ? "＋ Dodaj wpis" : "▶ Rozpocznij"; };
  for (const id of ["f-from", "f-to"]) { on(id, "input", syncSubmitLabel); on(id, "change", () => { normalizeClock($(id)); syncSubmitLabel(); }); on(id, "blur", () => normalizeClock($(id))); }

  on("task-form", "submit", (e) => {
    e.preventDefault();
    let title = $("f-title").value.trim();
    const wi = storyOn() ? "" : $("f-wi").value.trim(); // pod User Story numer nada Azure
    // przerwa (typ z kategorią „przerwa”) nie potrzebuje tytułu – wpis dostaje nazwę typu
    if (!title && !wi && pickedType("f-type").type === "break" && !formParentId) title = $("f-type").selectedOptions[0]?.textContent.trim() || "przerwa";
    if (!title && !wi && !storyOn()) { $("f-title").setCustomValidity("Podaj ID Azure lub tytuł zadania."); $("f-title").reportValidity(); return; }
    const manual = $("f-manual").checked, now = Date.now();
    const dayKey = manual && $("f-date").value ? $("f-date").value : today();
    if (dayKey > today()) { alert("Dzień wpisu nie może być w przyszłości."); $("f-date").focus(); return; }
    if (manual && dayKey !== today() && !$("f-to").value.trim()) { alert("Dla wcześniejszego dnia podaj też godzinę zakończenia – wpis nie może „trwać” w przeszłości."); $("f-to").focus(); return; }
    const day = ensureDay(dayKey);
    if (storyOn()) {
      if (!formParentId) { alert($("f-story-id").value.trim() ? `Nie ma aktywnej User Story #${$("f-story-id").value.trim().replace(/^#/, "")} – wybierz ją z listy tytułów albo wyłącz „Wskaż User Story”.` : "Wskaż User Story – wpisz jej numer albo wybierz tytuł z listy."); $("f-story-id").focus(); return; }
      if (!title) { $("f-title").setCustomValidity("Podaj tytuł – Azure utworzy nowy task pod tą User Story."); $("f-title").reportValidity(); return; }
    }
    // tryb „Określ czas trwania”: walidacja przed jakąkolwiek zmianą danych
    let plan = null;
    if (manual) {
      if (!$("f-from").value.trim() || !normalizeClock($("f-from"))) { alert(`Podaj godzinę rozpoczęcia, np. 9:30 albo 930.`); $("f-from").focus(); return; }
      if (!normalizeClock($("f-to"))) { alert(`Nie rozumiem godziny zakończenia „${$("f-to").value}”. Wpisz np. 11:00 albo zostaw puste.`); $("f-to").focus(); return; }
      const from = timeOnDay(day.date, $("f-from").value), to = $("f-to").value ? timeOnDay(day.date, $("f-to").value) : null;
      plan = planRange(day, from, to, now);
      if (plan.error) { alert(plan.error); $(plan.error.includes("zakończenia") ? "f-to" : "f-from").focus(); return; }
      if (plan.tasksHit.length) {
        const names = plan.tasksHit.map((s) => `• ${taskTitle(findTask(day, s.taskId) || {})} ${rangeStr(s)}`).join("\n");
        if (!confirm(`Te godziny nachodzą na wpisy zadań:\n${names}\n\nPrzyciąć je (wpis leżący w całości w tym zakresie zostanie usunięty)?`)) return;
      }
    }
    const fields = { wi, title, ...pickedType("f-type"), estimateH: parseEstimate($("f-est").value), ...(formParentId ? { parentId: formParentId } : {}) };
    // to samo zadanie już dziś było? dopisujemy kolejny wpis do niego zamiast dublować zadanie (jak przy „Przypisz zadanie”)
    const key = taskKey(fields);
    let task = key !== "t:" ? day.tasks.find((t) => taskKey(t) === key) : null;
    if (task) Object.assign(task, fields, { title: title || task.title, estimateH: fields.estimateH ?? task.estimateH });
    else { task = { id: uid(), ...fields }; day.tasks.push(task); }
    activateStory(formParentId);
    if (plan) {
      applyRange(day, task, plan, now);
      const entry = state.backlog[taskKey(task)];
      if (entry) entry.status = "active";
      commit();
    } else startTask(task.id);
    clearTaskForm(); // po „Rozpocznij” / „Dodaj wpis” formularz i przełączniki wracają do domyślnych
    if (dayKey !== today()) showListDay(dayKey); // pokaż dzień, do którego trafił wpis
  });
  // autouzupełnianie z wcześniejszych zadań
  const fillForm = (t) => { $("f-wi").value = t.wi || ""; $("f-title").value = t.title || ""; $("f-type").value = typeIdFor(t); $("f-est").value = estimateToInput(t.estimateH); setFormParent(!t.wi && t.parentId && activeStories().some((s) => s.id === t.parentId) ? t.parentId : ""); };
  on("f-title", "input", () => $("f-title").setCustomValidity(""));
  on("f-wi", "input", () => $("f-title").setCustomValidity(""));
  on("f-wi", "change", () => { const known = knownTasks().find((t) => t.wi === $("f-wi").value.trim()); if (known && !$("f-title").value.trim()) fillForm(known); });
  on("f-title", "change", () => {
    const title = $("f-title").value.trim().toLowerCase();
    const known = title && knownTasks().find((t) => (t.title || "").trim().toLowerCase() === title);
    if (known && !$("f-wi").value.trim()) fillForm(known);
  });

  // ---------- Zdarzenia: oś czasu ----------
  const segFromEvent = (target, sel) => {
    const node = target.closest(sel);
    const day = listDay();
    const seg = node && day?.segments.find((s) => s.id === node.closest("li[data-id]").dataset.id);
    return [node, day, seg];
  };
  on("timeline", "click", (e) => {
    const inl = e.target.closest("[data-inline]");
    if (inl) { startInlineEdit(inl); return; }
    const evBtn = e.target.closest("button[data-ev]");
    if (evBtn) { openEventEdit(evBtn.dataset.ev); return; }
    const [btn, day, seg] = segFromEvent(e.target, "button[data-act]");
    if (!seg) return;
    const act = btn.dataset.act;
    if (act === "details") { if (entryDetails.has(seg.id)) entryDetails.delete(seg.id); else entryDetails.add(seg.id); renderTimeline(); }
    else if (act === "stop-task") stopTask();
    else if (act === "close-task") closeTask(day, seg);
    else if (act === "reopen-task" || act === "resume-task") resumeFromList(day, seg); // „Wróć” = Active + nowy wpis zadania, jak „Wznów”
    else if (act === "edit") openEdit(listDate, seg.id);
    else if (act === "unskip-task") {
      const task = seg.kind === "task" ? findTask(day, seg.taskId) : null, entry = task && state.backlog[taskKey(task)];
      if (entry) { delete entry.skipAzure; commit(); toast(`Task „${taskTitle(entry)}” wraca na listę wysyłki do Azure.`, "ok"); }
    }
    else if (act === "convert") openConvert(seg.id);
    else if (act === "delete") {
      const task = seg.kind === "task" ? findTask(day, seg.taskId) : null;
      if (!confirm(`Usunąć wpis ${task ? `zadania "${taskTitle(task)}"` : "przerwy"} (${fmtClock(seg.start)} – ${seg.end ? fmtClock(seg.end) : "…"})?`)) return;
      day.segments = day.segments.filter((s) => s.id !== seg.id);
      if (task && !segsOf(day, task.id).length) day.tasks = day.tasks.filter((t) => t.id !== task.id);
      commit();
    }
  });
  /** Wznowienie z listy: dziś – ten sam task; z innego dnia – zadanie o tym samym kluczu na dzisiejszej liście (wpis zawsze powstaje dziś). */
  function resumeFromList(day, seg) {
    const t0 = findTask(day, seg.taskId), cs = t0 && closedStoryOf(taskKey(t0));
    if (cs) { toast(closedStoryMsg(cs), "error"); return; }
    if (listDate === today()) { startTask(seg.taskId); return; }
    const task = findTask(day, seg.taskId);
    if (!task) return;
    startTask(todayTaskFor(taskKey(task)).id);
    showListDay(today());
  }
  // komentarz zapisuje się na bieżąco przy pisaniu; Enter tylko „zatwierdza” – zdejmuje fokus z pola
  on("timeline", "keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && e.target.matches("[data-comment]")) { e.preventDefault(); e.target.blur(); } });
  window.addEventListener("resize", () => { for (const el of $("timeline").querySelectorAll("textarea[data-comment]")) fitComment(el); });
  on("timeline", "input", (e) => {
    const [input, , seg] = segFromEvent(e.target, "[data-comment]");
    if (!seg) return;
    fitComment(input);
    seg.comment = input.value;
    save();
    renderSummary();
  });

  // ---------- Nakładające się wpisy ----------
  on("overlap-fix", "click", () => {
    const day = listDay(), now = Date.now();
    // wcześniejszy wpis kończy się tam, gdzie zaczyna się późniejszy; par, w których jeden wpis leży w całości w drugim, nie ruszamy
    const fixes = findOverlaps(day, now).filter(({ a, b }) => a.end !== null && b.start > a.start && (b.end ?? now) >= a.end);
    const manual = findOverlaps(day, now).length - fixes.length;
    if (!fixes.length) { alert("Tych nakładek nie da się przyciąć automatycznie (jeden wpis leży w całości w drugim) – popraw godziny ręcznie ikoną ołówka."); return; }
    if (!confirm("Skrócić wcześniejsze wpisy tak, żeby kończyły się w chwili rozpoczęcia następnych?\n\n" +
      fixes.map(({ a, b }) => `• ${segName(day, a)} → koniec ${fmtClock(b.start)}`).join("\n") + (manual ? `\n\nPozostanie do ręcznej poprawy: ${manual}.` : ""))) return;
    for (const { a, b } of fixes) a.end = Math.max(a.start, Math.min(a.end, b.start));
    commit();
  });

  // ---------- Wyszukiwarka ----------
  const setSearch = (value) => { $("task-search").value = value; searchQuery = value; $("task-search-clear").hidden = !value; renderTimeline(); };
  on("task-search", "input", () => setSearch($("task-search").value));
  // ---------- Lista: nawigacja po dniach ----------
  const showListDay = (key) => { listDate = key; renderTimeline(); };
  on("list-prev", "click", () => showListDay(shiftDate(listDate, -1)));
  on("list-next", "click", () => showListDay(shiftDate(listDate, 1)));
  on("list-today", "click", () => showListDay(today()));
  on("list-date-input", "change", () => showListDay($("list-date-input").value || listDate));
  // ikona kalendarza otwiera systemowy wybór dnia na ukrytym polu daty (showPicker wymaga kliknięcia użytkownika)
  on("list-cal", "click", () => {
    const inp = $("list-date-input"); inp.value = listDate;
    if (typeof inp.showPicker === "function") { try { inp.showPicker(); } catch { /* bez gestu użytkownika – nic */ } }
    else { inp.classList.remove("cal-hidden"); inp.focus(); inp.addEventListener("blur", () => inp.classList.add("cal-hidden"), { once: true }); } // stara przeglądarka: pokaż pole
  });
  on("task-search", "keydown", (e) => { if (e.key === "Escape") setSearch(""); });
  on("task-search-clear", "click", () => { setSearch(""); $("task-search").focus(); });

  // ---------- Pole godziny (edycja wpisu): wpisywanie z klawiatury + kroki ±1 / ±5 min zamiast systemowego wybieraka ----------
  /** "930" | "9:30" | "9.30" | "0930" | "9" -> "09:30" / "09:00"; null, gdy to nie godzina. */
  function parseClock(str) {
    const v = String(str ?? "").trim();
    const m = v.match(/^(\d{1,2})\s*[:.,;\s-]\s*(\d{1,2})$/) || v.match(/^(\d{1,2})(\d{2})$/) || v.match(/^(\d{1,2})()$/);
    if (!m) return null;
    const hh = Number(m[1]), mm = Number(m[2] || 0);
    return hh <= 23 && mm <= 59 ? `${pad(hh)}:${pad(mm)}` : null;
  }
  /** Porządkuje wpisaną wartość; pusta zostaje pusta. Zwraca false, gdy nie da się jej odczytać. */
  function normalizeClock(input) {
    if (!input.value.trim()) { input.value = ""; return true; }
    const v = parseClock(input.value);
    if (v) input.value = v;
    input.classList.toggle("invalid", !v);
    return !!v;
  }
  function stepClock(input, delta) {
    const base = parseClock(input.value) ?? fmtClock(Date.now()); // puste pole startuje od „teraz”
    const [hh, mm] = base.split(":").map(Number), total = Math.min(23 * 60 + 59, Math.max(0, hh * 60 + mm + delta));
    input.value = `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
    input.classList.remove("invalid");
  }
  /** Pole godziny: porządkowanie po wpisaniu, zaznaczanie przy wejściu, strzałki ↑ ↓ (Shift = 5 min). */
  function wireClockInput(input) {
    input.addEventListener("change", () => normalizeClock(input));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      stepClock(input, (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 5 : 1));
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  // ---------- Wyskakujące okienka: wybierak godziny (siatka – bez przewijania) i estymata „od – do” ----------
  let clockPop = null, estPop = null; // { el, input } / { el, target }
  /** Okienko przy polu: pod nim, a gdy brak miejsca – nad nim. Rodzicem jest otwarty dialog (warstwa modalna) albo body. */
  function placePop(el, anchor) {
    (anchor.closest("dialog") || document.body).appendChild(el);
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, ht = el.offsetHeight;
    el.style.left = `${Math.max(8, Math.min(r.left, innerWidth - w - 8))}px`;
    el.style.top = `${r.bottom + 4 + ht <= innerHeight - 8 ? r.bottom + 4 : Math.max(8, r.top - ht - 4)}px`;
  }
  function closeClock() { clockPop?.el.remove(); clockPop = null; }
  function closeEst() { closeClock(); estPop?.el.remove(); estPop = null; }

  function renderClockPop() {
    const cur = parseClock(clockPop.input.value), [ch, cm] = cur ? cur.split(":").map(Number) : [null, null];
    const cells = (n, attr, on) => Array.from({ length: n }, (_, i) => `<button type="button" data-${attr}="${i}" class="${i === on ? "on" : ""} ${attr === "m" && i % 5 === 0 ? "five" : ""}">${pad(i)}</button>`).join("");
    clockPop.el.innerHTML = `<h5>Godzina</h5><div class="clock-grid hours">${cells(24, "h", ch)}</div><h5>Minuta</h5><div class="clock-grid minutes">${cells(60, "m", cm)}</div>`;
  }
  function openClock(input, anchor) {
    const same = clockPop?.input === input;
    closeClock();
    if (same) return; // drugie kliknięcie w zegar zamyka
    const el = document.createElement("div");
    el.className = "pop clock-pop";
    clockPop = { el, input };
    renderClockPop();
    placePop(el, anchor);
    el.addEventListener("click", (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;
      const [hh, mm] = (parseClock(input.value) ?? `${pad(new Date().getHours())}:00`).split(":").map(Number);
      const pickedMinute = btn.dataset.m !== undefined;
      input.value = pickedMinute ? `${pad(hh)}:${pad(Number(btn.dataset.m))}` : `${pad(Number(btn.dataset.h))}:${pad(mm)}`;
      input.classList.remove("invalid");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (pickedMinute) { closeClock(); input.focus(); } else renderClockPop(); // godzina → jeszcze minuta; minuta kończy wybór
    });
  }

  const EST_PRESETS = ["0:30", "1:00", "2:00", "4:00", "6:00", "8:00"];
  function openEst(target, anchor) {
    const same = estPop?.target === target;
    closeEst();
    if (same) return;
    const el = document.createElement("div");
    el.className = "pop est-pop";
    el.innerHTML = `
      <h5>Estymata z godzin „od – do”</h5>
      <div class="est-row">
        <label>Od<span class="field-btn"><input type="text" id="est-from" inputmode="numeric" placeholder="gg:mm" maxlength="5" autocomplete="off" /><button type="button" class="btn icon-btn field-pick" data-clock="est-from" title="Wybierz godzinę" aria-label="Wybierz godzinę: od">${ICON.clock}</button></span></label>
        <label>Do<span class="field-btn"><input type="text" id="est-to" inputmode="numeric" placeholder="gg:mm" maxlength="5" autocomplete="off" /><button type="button" class="btn icon-btn field-pick" data-clock="est-to" title="Wybierz godzinę" aria-label="Wybierz godzinę: do">${ICON.clock}</button></span></label>
      </div>
      <p class="est-result" id="est-result"></p>
      <h5>albo gotowa wartość</h5>
      <div class="est-presets">${EST_PRESETS.map((p) => `<button type="button" class="btn" data-preset="${p}">${p}</button>`).join("")}</div>
      <div class="actions"><button type="button" class="btn" data-est-cancel>Anuluj</button><button type="button" class="btn primary" data-est-apply disabled>Wstaw</button></div>`;
    estPop = { el, target };
    placePop(el, anchor);
    const from = el.querySelector("#est-from"), to = el.querySelector("#est-to"), apply = el.querySelector("[data-est-apply]");
    from.value = fmtClock(Date.now());
    for (const input of [from, to]) wireClockInput(input);
    const setEstimate = (text) => { target.value = text; target.dispatchEvent(new Event("input", { bubbles: true })); closeEst(); target.focus(); };
    /** Minuty między „od” a „do”; „do” wcześniejsze niż „od” oznacza koniec następnego dnia. */
    const diff = () => {
      const a = parseClock(from.value), b = parseClock(to.value);
      if (!a || !b) return null;
      const min = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3)), d = min(b) - min(a);
      return d === 0 ? null : { min: d > 0 ? d : d + 1440, overnight: d < 0 };
    };
    const refresh = () => {
      const d = diff();
      apply.disabled = !d;
      el.querySelector("#est-result").innerHTML = d ? `= <b>${fmtHM(d.min * 60)}</b>${d.overnight ? " (przez północ)" : ""}` : "Podaj godzinę „od” i „do” – czas wyliczy się sam.";
    };
    el.addEventListener("input", refresh);
    el.addEventListener("change", refresh);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); normalizeClock(from); normalizeClock(to); refresh(); const d = diff(); if (d) setEstimate(fmtHM(d.min * 60)); } });
    el.addEventListener("click", (e) => {
      const d = diff();
      if (e.target.closest("[data-est-apply]") && d) setEstimate(fmtHM(d.min * 60));
      else if (e.target.closest("[data-est-cancel]")) closeEst();
      else if (e.target.closest("[data-preset]")) setEstimate(e.target.closest("[data-preset]").dataset.preset);
    });
    refresh();
    to.focus();
  }

  for (const input of [$("e-start"), $("e-end"), $("ev-time"), $("c-start")]) wireClockInput(input);
  for (const btn of document.querySelectorAll("button[data-clock]")) btn.innerHTML = ICON.clock;
  for (const btn of document.querySelectorAll("button[data-est]")) btn.innerHTML = ICON.clock;
  // przyciski wybieraków (także te tworzone w okienku estymaty)
  document.addEventListener("click", (e) => {
    const clockBtn = e.target.closest("button[data-clock]"), estBtn = e.target.closest("button[data-est]");
    if (clockBtn) openClock($(clockBtn.dataset.clock), clockBtn.closest(".field-btn"));
    else if (estBtn) openEst($(estBtn.dataset.est), estBtn.closest(".field-btn"));
  });
  // kliknięcie poza okienkiem je zamyka
  document.addEventListener("mousedown", (e) => {
    if (e.target.closest(".pop, button[data-clock], button[data-est]")) return;
    closeEst();
  }, true);
  document.addEventListener("mousedown", (e) => { if (clockPop && !e.target.closest(".clock-pop, button[data-clock]")) closeClock(); }, true);
  // menu rodzaju dnia wolnego (przycisk w „Dniu pracy” i kółko W na liście miesiąca)
  let offPop = null;
  function closeOffMenu() { offPop?.remove(); offPop = null; }
  function openOffMenu(key, anchor) {
    const same = offPop?.dataset.key === key;
    closeOffMenu();
    if (same) return;
    const current = getDay(key)?.off;
    const el = document.createElement("div");
    el.className = "pop off-pop";
    el.dataset.key = key;
    el.innerHTML = `<h5>Dzień wolny ${fmtDatePl(key)}</h5>` +
      OFF_MENU.map((k) => `<button type="button" class="btn ${current === k ? "primary" : ""}" data-kind="${k}">${OFF_KINDS[k]}</button>`).join("") +
      (current ? `<button type="button" class="btn off-clear" data-kind="">Cofnij dzień wolny</button>` : "");
    offPop = el;
    placePop(el, anchor);
    el.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-kind]");
      if (!btn) return;
      closeOffMenu();
      setDayOff(key, btn.dataset.kind || null);
    });
  }
  document.addEventListener("mousedown", (e) => { if (offPop && !e.target.closest(".off-pop, [data-off], #wd-off")) closeOffMenu(); }, true);

  // wyszukiwarka zadań z listy zadań (okienko przy polu) – wybrane zadanie wypełnia pola formularza
  let pickPop = null;
  function closePick() { pickPop?.remove(); pickPop = null; }
  function openPick(anchor, onPick) {
    if (pickPop) { closePick(); return; }
    const el = document.createElement("div");
    el.className = "pop pick-pop";
    el.innerHTML = `<input type="search" placeholder="Szukaj w liście zadań (Task lub tytuł)" autocomplete="off" spellcheck="false" aria-label="Szukaj w liście zadań" /><ul class="pick-list"></ul>`;
    pickPop = el;
    const input = el.querySelector("input"), list = el.querySelector("ul"), now = Date.now();
    // tylko zadania z numerem Azure, bez zamkniętych; ostatnio używane na górze
    const all = Object.entries(state.backlog).filter(([, e]) => e.wi && e.status !== "closed").map(([key, e]) => ({ key, e, ...keyUsage(key, now) })).sort((a, b) => b.last - a.last || taskTitle(a.e).localeCompare(taskTitle(b.e)));
    const render = () => {
      const q = input.value.trim().toLowerCase().replace(/^#/, "");
      const hits = all.filter(({ e }) => !q || (e.wi || "").toLowerCase().includes(q) || (e.title || "").toLowerCase().includes(q));
      list.innerHTML = hits.length ? hits.map(({ key, e }, i) => {
        const type = types().find((x) => x.id === e.typeId);
        return `<li><button type="button" class="${i === 0 ? "first" : ""}" data-key="${esc(key)}">${e.wi ? `<span class="entry-wi">#${esc(e.wi)}</span>` : ""}<span class="pick-title">${esc(taskTitle(e))}<small>${esc(type ? type.name : BASES[e.type] || "")} · ${TASK_STATES[e.status]}</small></span></button></li>`;
      }).join("") : `<li class="muted small">${all.length ? "Brak zadań pasujących do wyszukiwania." : "Brak zadań z numerem Task (Azure) na liście."}</li>`;
    };
    const pick = (key) => { const e = state.backlog[key]; closePick(); if (e) onPick(e); };
    render();
    placePop(el, anchor);
    input.addEventListener("input", render);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); const first = list.querySelector("button[data-key]"); if (first) pick(first.dataset.key); } });
    list.addEventListener("click", (e) => { const btn = e.target.closest("button[data-key]"); if (btn) pick(btn.dataset.key); });
    input.focus();
  }
  for (const btn of document.querySelectorAll("button[data-pick]")) btn.innerHTML = ICON.search;
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-pick]");
    if (btn?.dataset.pick === "convert") openPick(btn.closest(".field-btn"), (entry) => { fillConvert(entry); $("c-start").focus(); });
  });
  document.addEventListener("mousedown", (e) => { if (pickPop && !e.target.closest(".pick-pop, button[data-pick]")) closePick(); }, true);

  // Esc zamyka najpierw okienko, dopiero potem dialog
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || (!clockPop && !estPop && !offPop && !pickPop)) return;
    if (wiPop || parentPop) return; // te listy zamykają swoje pola same
    e.preventDefault(); e.stopPropagation();
    if (pickPop) closePick(); else if (offPop) closeOffMenu(); else if (clockPop) closeClock(); else closeEst();
  }, true);
  for (const dlg of document.querySelectorAll("dialog")) {
    dlg.addEventListener("cancel", (e) => { if (clockPop || estPop || pickPop) { e.preventDefault(); if (pickPop) closePick(); else if (clockPop) closeClock(); else closeEst(); } });
    dlg.addEventListener("close", () => { closeEst(); closePick(); });
  }

  // ---------- Godzina zdarzenia dnia (rozpoczęcie / zatrzymanie / wznowienie pracy) ----------
  // Zdarzenie i wpis powstają w tej samej chwili, więc przesunięcie zdarzenia przesuwa też krawędź „swojego” wpisu:
  // start / wznowienie = początek wpisu, który wtedy ruszył; zatrzymanie = koniec wpisu, który wtedy zamknięto.
  let editingEvent = null;
  const EVENT_NAME = { start: "Rozpoczęcie pracy", stop: "Zatrzymanie pracy", resume: "Wznowienie pracy" };
  function eventContext(day, ev) {
    const events = [...day.events].sort((a, b) => a.at - b.at), i = events.indexOf(ev);
    const near = (pick) => day.segments.map((s) => ({ s, d: Math.abs(pick(s) - ev.at) })).filter((x) => x.d < 60000).sort((a, b) => a.d - b.d)[0]?.s || null;
    const seg = ev.type === "stop" ? near((s) => s.end ?? Infinity) : near((s) => s.start);
    return { prev: events[i - 1] || null, next: events[i + 1] || null, seg };
  }
  function openEventEdit(evId) {
    const day = listDay(), ev = day?.events.find((x) => x.id === evId);
    if (!ev) return;
    editingEvent = evId;
    const { seg } = eventContext(day, ev);
    setText("ev-heading", `${EVENT_NAME[ev.type] || "Zdarzenie"} – zmień godzinę`);
    $("ev-time").value = fmtClock(ev.at);
    $("ev-time").classList.remove("invalid");
    setText("ev-hint", !seg ? "Zmieni się tylko godzina zdarzenia (nie znalazłem wpisu, który zaczyna się / kończy w tej chwili)."
      : ev.type === "stop" ? `Razem ze zdarzeniem przesunie się koniec wpisu „${segName(day, seg)}”.`
      : `Razem ze zdarzeniem przesunie się początek wpisu „${segName(day, seg)}” – np. praca od 7:00 zamiast 10:00 wydłuży ten wpis o 3 godziny. Jeśli to przerwa, a faktycznie pracowałeś, zamień ją potem przyciskiem „Przypisz Task” na karcie przerwy.`);
    $("ev-delete").hidden = ev.type === "start"; // „Rozpoczęto pracę” zostaje – to początek dnia
    $("event-dialog").showModal();
    $("ev-time").focus();
  }
  on("ev-cancel", "click", () => $("event-dialog").close());
  // usunięcie zdarzenia (przypadkowe „Zakończono pracę” / „Wznowiono pracę”): znika tylko znacznik na osi, wpisy i stan dnia bez zmian
  on("ev-delete", "click", () => {
    const day = listDay(), ev = day?.events.find((x) => x.id === editingEvent);
    if (!ev || ev.type === "start") return;
    if (!confirm(`Usunąć zdarzenie „${EVENT_NAME[ev.type] || ev.type}” o ${fmtClock(ev.at)}?\n\nWpisy zadań i przerw zostają bez zmian – jeśli przy okazji przerwało to wpis, popraw jego godziny ołówkiem.`)) return;
    day.events = day.events.filter((x) => x.id !== ev.id);
    editingEvent = null;
    $("event-dialog").close();
    commit();
  });
  on("event-form", "submit", (e) => {
    const day = listDay(), ev = day?.events.find((x) => x.id === editingEvent);
    if (!ev) return;
    const fail = (msg) => { e.preventDefault(); alert(msg); $("ev-time").focus(); };
    if (!$("ev-time").value.trim() || !normalizeClock($("ev-time"))) return fail(`Nie rozumiem godziny „${$("ev-time").value}”. Wpisz np. 7:00 albo 700.`);
    const at = fmtClock(ev.at) === $("ev-time").value ? ev.at : timeOnDay(day.date, $("ev-time").value); // niezmieniona godzina zachowuje sekundy
    const { prev, next, seg } = eventContext(day, ev), now = Date.now();
    if (at > now) return fail("Godzina nie może być w przyszłości.");
    if (prev && at < prev.at) return fail(`To zdarzenie nie może być wcześniej niż poprzednie („${EVENT_NAME[prev.type]}” o ${fmtClock(prev.at)}).`);
    if (next && at > next.at) return fail(`To zdarzenie nie może być później niż następne („${EVENT_NAME[next.type]}” o ${fmtClock(next.at)}).`);
    if (seg) {
      if (ev.type === "stop") {
        if (at < seg.start) return fail(`Zatrzymanie nie może być przed początkiem wpisu „${segName(day, seg)}”.`);
        const clash = day.segments.find((o) => o !== seg && o.start < at && (o.end ?? now) > seg.start && o.start >= seg.start);
        if (clash) return fail(`Ta godzina nachodzi na wpis „${segName(day, clash)}”.`);
      } else {
        if (at >= (seg.end ?? now)) return fail(`Ta godzina jest po końcu wpisu „${segName(day, seg)}” – skróć albo usuń najpierw ten wpis.`);
        const clash = day.segments.find((o) => o !== seg && (o.end ?? now) > at && o.start < seg.start);
        if (clash) return fail(`Ta godzina nachodzi na wcześniejszy wpis „${segName(day, clash)}”.`);
      }
      if (ev.type === "stop") seg.end = at; else seg.start = at;
    }
    ev.at = at;
    if (ev.type === "start") day.startedAt = at;
    editingEvent = null;
    commit();
  });

  // ---------- Zamiana przerwy na zadanie ----------
  let convertingSeg = null;
  function openConvert(segId) {
    const day = listDay(), seg = day?.segments.find((s) => s.id === segId);
    if (!seg || seg.kind !== "break") return;
    convertingSeg = segId;
    for (const id of ["c-wi", "c-title", "c-est"]) $(id).value = "";
    // okno zawsze startuje puste – wcześniejsze zadania podpowiadają się z listy przy wpisywaniu ID / tytułu
    $("c-type").value = types().find((t) => t.base === "praca")?.id ?? types()[0].id;
    $("c-start").value = fmtClock(seg.start);
    $("c-start").classList.remove("invalid");
    setText("c-info", `Przerwa ${fmtClock(seg.start)}–${seg.end === null ? "… (trwa)" : fmtClock(seg.end)} · ${fmtHMS(segDuration(seg, Date.now()))}`);
    setText("c-hint", `Zostaw ${fmtClock(seg.start)}, aby cała przerwa stała się zadaniem. Późniejsza godzina dzieli wpis: do niej zostaje przerwa, od niej liczy się zadanie${seg.end === null ? " (i liczy dalej)" : ""}.`);
    $("convert-dialog").showModal();
    $("c-title").focus();
  }
  const fillConvert = (t) => { $("c-wi").value = t.wi || ""; $("c-title").value = t.title || ""; $("c-type").value = typeIdFor(t); $("c-est").value = estimateToInput(t.estimateH); };
  on("c-wi", "change", () => { const known = knownTasks().find((t) => t.wi === $("c-wi").value.trim()); if (known) fillConvert(known); });
  on("c-title", "change", () => {
    const title = $("c-title").value.trim().toLowerCase(), known = title && knownTasks().find((t) => (t.title || "").trim().toLowerCase() === title);
    if (known && !$("c-wi").value.trim()) fillConvert(known);
  });
  on("c-cancel", "click", () => $("convert-dialog").close());
  on("convert-form", "submit", (e) => {
    const day = listDay(), seg = day?.segments.find((s) => s.id === convertingSeg);
    if (!seg || seg.kind !== "break") return;
    const fail = (msg, id) => { e.preventDefault(); alert(msg); $(id).focus(); };
    const wi = $("c-wi").value.trim(), title = $("c-title").value.trim(), now = Date.now();
    if (!wi && !title) return fail("Podaj ID Azure lub tytuł zadania.", "c-title");
    if (!$("c-start").value.trim() || !normalizeClock($("c-start"))) return fail(`Nie rozumiem godziny „${$("c-start").value}”. Wpisz np. 9:30 albo 930.`, "c-start");
    const from = fmtClock(seg.start) === $("c-start").value ? seg.start : timeOnDay(day.date, $("c-start").value);
    if (from < seg.start || from >= (seg.end ?? now)) return fail(`Zadanie musi zaczynać się w trakcie tej przerwy (${fmtClock(seg.start)}–${seg.end === null ? "teraz" : fmtClock(seg.end)}).`, "c-start");
    // to samo zadanie już dziś było? dopisujemy kolejny wpis do niego zamiast dublować zadanie
    let task = day.tasks.find((t) => (wi ? t.wi === wi : !t.wi && (t.title || "").trim().toLowerCase() === title.toLowerCase()));
    if (!task) { task = { id: uid(), wi, title, ...pickedType("c-type"), estimateH: parseEstimate($("c-est").value) }; day.tasks.push(task); }
    if (from === seg.start) Object.assign(seg, { kind: "task", taskId: task.id });           // cała przerwa staje się zadaniem
    else { pushSegment(day, { kind: "task", taskId: task.id, start: from, end: seg.end }); seg.end = from; } // podział: przerwa do „from”, zadanie od „from”
    convertingSeg = null;
    commit();
  });

  // ---------- Edycja wpisu ----------
  function openEdit(dayKey, segId) { if (fillEdit(dayKey, segId)) $("edit-dialog").showModal(); }
  /** Wypełnia okno edycji danymi wpisu (bez otwierania) – używa go też edycja w miejscu na karcie. */
  function fillEdit(dayKey, segId) {
    const day = getDay(dayKey), seg = day?.segments.find((s) => s.id === segId);
    if (!seg) return false;
    editing = { dayKey, segId };
    const task = seg.kind === "task" ? findTask(day, seg.taskId) : null;
    setText("e-heading", task ? "Edytuj wpis zadania" : "Edytuj przerwę");
    $("e-task-fields").hidden = !task;
    if (task) {
      $("e-wi").value = task.wi || ""; $("e-title").value = task.title || ""; $("e-type").value = typeIdFor(task); $("e-est").value = estimateToInput(task.estimateH);
      const stories = activeStories(), cur = task.parentId || "";
      setEditParent(cur);
      $("e-parent-wrap").hidden = !stories.length && !cur; // bez historyjek i bez podpięcia nie ma czego zmieniać
    }
    for (const id of ["e-start", "e-end"]) $(id).classList.remove("invalid");
    $("e-start").value = fmtClock(seg.start);
    $("e-end").value = seg.end === null ? "" : fmtClock(seg.end);
    setText("e-end-hint", seg.end === null ? "Wpis trwa – zostaw koniec pusty, aby dalej liczyć." : "");
    $("e-end-hint").hidden = seg.end !== null;
    $("e-comment").value = seg.comment || "";
    return true;
  }
  /** Edycja w miejscu: klik w tytuł zadania albo w godziny wpisu zamienia je w pole; Enter / wyjście z pola zapisuje, Esc anuluje. */
  function startInlineEdit(el) {
    if (el.classList.contains("editing")) return;
    const li = el.closest("li[data-id]"), day = listDay(), seg = day?.segments.find((s) => s.id === li?.dataset.id);
    if (!seg) return;
    const kind = el.dataset.inline, task = seg.kind === "task" ? findTask(day, seg.taskId) : null;
    if (kind === "title" && !task) return;
    el.classList.add("editing");
    el.innerHTML = kind === "title"
      ? `<input class="inline-input" data-f="title" value="${esc(task.title || "")}" placeholder="${esc(taskTitle(task))}" aria-label="Tytuł zadania" />`
      : `<input class="inline-input" data-f="start" inputmode="numeric" maxlength="5" value="${fmtClock(seg.start)}" aria-label="Początek" />–<input class="inline-input" data-f="end" inputmode="numeric" maxlength="5" value="${seg.end === null ? "" : fmtClock(seg.end)}" placeholder="…" aria-label="Koniec (puste = trwa)" title="Puste = wpis trwa" />`;
    const inputs = [...el.querySelectorAll("input")];
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      if (!save) { renderTimeline(); return; }
      const val = (f) => el.querySelector(`[data-f="${f}"]`)?.value.trim();
      const changed = kind === "title" ? val("title") !== (task.title || "") : val("start") !== fmtClock(seg.start) || val("end") !== (seg.end === null ? "" : fmtClock(seg.end));
      if (!changed || !fillEdit(listDate, seg.id)) { renderTimeline(); return; }
      if (kind === "title") $("e-title").value = val("title");
      else { $("e-start").value = val("start"); $("e-end").value = val("end"); }
      $("edit-form").requestSubmit(); // te same reguły co w oknie edycji; przy błędzie komunikat i powrót do widoku karty
      editing = null;
      renderTimeline();
    };
    for (const input of inputs) {
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); finish(true); }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); finish(false); }
      });
      input.addEventListener("blur", () => setTimeout(() => { if (!inputs.includes(document.activeElement)) finish(true); }, 0));
      input.addEventListener("click", (e) => e.stopPropagation());
    }
    inputs[0].focus(); inputs[0].select();
  }
  on("e-cancel", "click", () => $("edit-dialog").close());
  // pole „User Story (rodzic w Azure)”: wyszukiwarka po numerze albo tytule (jak w formularzu), nie sam wybór z listy; puste = bez historyjki
  let editParentId = "", editStoryPop = null;
  const closeEditStoryPop = () => { editStoryPop?.remove(); editStoryPop = null; };
  function setEditParent(id) {
    editParentId = id || "";
    $("e-parent").value = editParentId ? storyLabel(editParentId) : "";
    $("e-parent").classList.remove("invalid");
    syncTypeWithParent("e-type", "e-type-wrap", !!editParentId);
  }
  const editStoryHits = (q) => { const s = q.trim().toLowerCase().replace(/^#/, ""); return activeStories()
    .filter((st) => !s || String(st.id).includes(s) || (st.title || "").toLowerCase().includes(s))
    .sort((a, b) => (a.title || "").localeCompare(b.title || "")).slice(0, 12); };
  function showEditStoryPop() {
    const hits = editStoryHits($("e-parent").value);
    if (!editStoryPop) {
      editStoryPop = document.createElement("div"); editStoryPop.className = "pop pick-pop story-pop"; editStoryPop.innerHTML = `<ul class="pick-list"></ul>`;
      editStoryPop.addEventListener("mousedown", (e) => { e.preventDefault(); const b = e.target.closest("button[data-id]"); if (b) { setEditParent(b.dataset.id); closeEditStoryPop(); } });
    }
    editStoryPop.querySelector("ul").innerHTML = hits.length
      ? hits.map((st, i) => `<li><button type="button" class="${i === 0 ? "first" : ""}" data-id="${esc(st.id)}"><span class="entry-wi">#${esc(st.id)}</span><span class="pick-title">${esc(st.title)}<small>${esc(st.state || "")}${st.sp != null ? ` · ${esc(st.sp)} SP` : ""}${st.assigned ? ` · ${esc(st.assigned)}` : ""}</small></span></button></li>`).join("")
      : `<li class="muted small">${activeStories().length ? "Brak aktywnej User Story pasującej do wpisu." : "Brak aktywnych User Story – wybierz sprint w górnej belce (Iteration) albo pobierz z Azure."} Puste pole = bez historyjki.</li>`;
    placePop(editStoryPop, $("e-parent"));
  }
  on("e-parent", "input", () => {
    const v = $("e-parent").value.trim(), hit = v && activeStories().find((s) => s.id === v.replace(/^#/, ""));
    if (hit) { setEditParent(hit.id); showEditStoryPop(); return; }
    editParentId = ""; $("e-parent").classList.remove("invalid"); // czerwone dopiero po wyjściu z pola
    syncTypeWithParent("e-type", "e-type-wrap", false);
    showEditStoryPop();
  });
  on("e-parent", "click", showEditStoryPop);
  on("e-parent", "keydown", (e) => {
    if (e.key === "Escape" && editStoryPop) { e.preventDefault(); e.stopPropagation(); closeEditStoryPop(); }
    else if (e.key === "Enter") { e.preventDefault(); const pick = editStoryHits($("e-parent").value)[0]; if (pick) setEditParent(pick.id); closeEditStoryPop(); }
  });
  on("e-parent", "blur", () => setTimeout(() => {
    if (!editStoryPop?.contains(document.activeElement)) { closeEditStoryPop(); $("e-parent").classList.toggle("invalid", !!$("e-parent").value.trim() && !editParentId); }
  }, 120));
  document.addEventListener("mousedown", (e) => { if (editStoryPop && !e.target.closest(".story-pop, #e-parent")) closeEditStoryPop(); }, true);
  on("edit-form", "submit", (e) => {
    const day = editing && getDay(editing.dayKey), seg = day?.segments.find((s) => s.id === editing.segId);
    if (!seg) return;
    for (const id of ["e-start", "e-end"]) {
      if (!normalizeClock($(id))) { e.preventDefault(); alert(`Nie rozumiem godziny „${$(id).value}”. Wpisz np. 9:30 albo 930.`); $(id).focus(); return; }
    }
    // pole ma dokładność do minuty – niezmieniona godzina zachowuje oryginalne sekundy (bez dziur i nakładek z sąsiednimi wpisami)
    const pick = (value, old) => (!value ? null : old !== null && fmtClock(old) === value ? old : timeOnDay(day.date, value));
    const start = pick($("e-start").value, seg.start);
    const end = pick($("e-end").value, seg.end);
    if (end !== null && end < start) { e.preventDefault(); alert("Koniec nie może być wcześniejszy niż początek."); return; }
    if (Math.max(start, end ?? 0) > Date.now()) { e.preventDefault(); alert("Godzina wpisu nie może być w przyszłości."); return; }
    const task = seg.kind === "task" ? findTask(day, seg.taskId) : null;
    const wi = $("e-wi").value.trim(), title = $("e-title").value.trim();
    if (task && !wi && !title) { e.preventDefault(); alert("Podaj ID Azure lub tytuł zadania."); return; }
    if (task && !$("e-parent-wrap").hidden && $("e-parent").value.trim() && !editParentId) {
      e.preventDefault(); alert("Nie rozpoznaję wpisanej User Story – wybierz z podpowiedzi albo wyczyść pole (puste = bez historyjki)."); $("e-parent").focus(); return;
    }
    // nowe godziny nie mogą nachodzić na inne wpisy: sąsiada przycinamy (za zgodą), wpisu leżącego w środku nie ruszamy
    const now = Date.now(), newEnd = end ?? now, trims = [];
    for (const o of day.segments) {
      const oEnd = o.end ?? now;
      if (o === seg || oEnd <= start || o.start >= newEnd) continue;
      if (o.start < start && oEnd <= newEnd && o.end !== null) trims.push({ o, end: start });        // poprzednik kończy się w nowym zakresie
      else if (o.start >= start && oEnd > newEnd) trims.push({ o, start: newEnd });                   // następnik zaczyna się w nowym zakresie
      else { e.preventDefault(); alert(`Te godziny pokrywają się z wpisem „${segName(day, o)}”. Zmień najpierw tamten wpis albo wybierz inne godziny.`); return; }
    }
    if (trims.length && !confirm("Nowe godziny nachodzą na sąsiednie wpisy. Przyciąć je, żeby czas nie liczył się podwójnie?\n\n" +
      trims.map((t) => `• ${segName(day, t.o)} → ${fmtClock(t.start ?? t.o.start)}–${t.end !== undefined ? fmtClock(t.end) : t.o.end === null ? "…" : fmtClock(t.o.end)}`).join("\n"))) { e.preventDefault(); return; }
    for (const t of trims) { if (t.end !== undefined) t.o.end = t.end; else t.o.start = t.start; }
    if (task) {
      const oldKey = taskKey(task), parentId = $("e-parent-wrap").hidden ? task.parentId || "" : editParentId;
      Object.assign(task, { wi, title, ...pickedType("e-type"), estimateH: parseEstimate($("e-est").value) });
      // User Story idzie za zadaniem do wszystkich jego wpisów i do listy zadań (także odpięcie)
      for (const d of Object.values(state.days)) for (const t of d.tasks) if (t === task || taskKey(t) === oldKey) { if (parentId) t.parentId = parentId; else delete t.parentId; }
      if (state.backlog[oldKey]) { if (parentId) state.backlog[oldKey].parentId = parentId; else delete state.backlog[oldKey].parentId; }
      activateStory(parentId);
      const newKey = taskKey(task), stillUsed = Object.values(state.days).some((d) => d.tasks.some((t) => t !== task && taskKey(t) === oldKey));
      if (newKey !== oldKey && state.backlog[oldKey] && !stillUsed) { state.backlog[newKey] ??= state.backlog[oldKey]; delete state.backlog[oldKey]; }
    }
    const wasOpen = seg.end === null;
    Object.assign(seg, { start, end, comment: $("e-comment").value.trim() });
    delete seg.autoClosed; // godziny poprawione ręcznie – znacznik „zamknięty automatycznie” znika
    // otwarty wpis zamknięto ręcznie → dzień dalej trwa jako przerwa
    if (wasOpen && end !== null && isWorking(day) && day.date === today()) pushSegment(day, { start: end });
    if (day.startedAt && start < day.startedAt) day.startedAt = start;
    editing = null;
    commit();
  });

  // ---------- Podsumowanie: nawigacja i opcje ----------
  const showDay = (key) => { selectedDate = key; selectedMonth = key.slice(0, 7); renderSummary(); renderActivity(); renderMonth(); };
  on("summary-date", "change", () => showDay($("summary-date").value || selectedDate));
  on("day-prev", "click", () => showDay(shiftDate(selectedDate, -1)));
  on("day-next", "click", () => showDay(shiftDate(selectedDate, 1)));
  on("day-today", "click", () => showDay(today()));
  $("summary-view").addEventListener("toggle", (e) => { if (e.target.classList?.contains("sum-events-box")) eventsOpen = e.target.open; }, true);
  on("summary-options-toggle", "click", () => {
    const open = $("summary-options").hidden;
    $("summary-options").hidden = !open;
    $("summary-options-toggle").classList.toggle("active", open);
    $("summary-options-toggle").setAttribute("aria-expanded", String(open));
  });
  on("refresh-summary", "click", () => {
    renderSummary();
    $("refresh-summary").classList.add("spin");
    setTimeout(() => $("refresh-summary").classList.remove("spin"), 500);
  });
  for (const id of ["summary-mode", "summary-show-id", "summary-show-ranges"]) on(id, "change", renderSummary);

  // ---------- Ustawienia ----------
  for (const [id, key] of [["s-day-start", "dayStart"], ["s-day-end", "dayEnd"]]) { // zwykłe godziny pracy (gg:mm)
    on(id, "change", () => { if (normalizeClock($(id)) && $(id).value) S()[key] = $(id).value; renderSettings(); commit(); });
  }
  for (const [id, key, ok] of [["s-work", "workHours", (v) => v > 0], ["s-break", "breakHours", (v) => v >= 0]]) {
    on(id, "change", () => { const v = parseHours($(id).value); if (v !== null && ok(v)) S()[key] = v; renderSettings(); commit(); });
  }
  on("s-org", "change", () => { S().orgUrl = $("s-org").value.trim(); commit(); });
  on("s-project", "change", () => { S().azureProject = $("s-project").value.trim(); commit(); });
  on("s-team", "change", () => { S().azureTeam = $("s-team").value.trim(); commit(); });

  // ---------- Azure DevOps (SSO) ----------
  /** Konfiguracja z ustawień; bez adresu organizacji – komunikat i otwarte ustawienia (null). */
  function azureCfg() {
    try {
      const cfg = Azure.configFrom(S());
      if (cfg) return cfg;
      alert("Najpierw wpisz adres organizacji Azure DevOps w ustawieniach (sekcja „Azure DevOps”).");
    } catch (err) { alert(err.message || String(err)); }
    renderSettings(); $("settings-dialog").showModal(); $("s-org").focus();
    return null;
  }
  on("settings-open", "click", () => { renderSettings(); $("settings-dialog").showModal(); });
  on("settings-close", "click", () => $("settings-dialog").close());

  // ---------- Eksport / import ----------
  function downloadFile(name, content, type) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  const exportJson = () => { save(); downloadFile(`liczmiczas-${today()}.json`, JSON.stringify(state, null, 2), "application/json"); };
  on("export-json", "click", exportJson);
  on("export-json-all", "click", exportJson);

  // ---------- Auto-zapis do pliku JSON (File System Access) ----------
  // Raz wskazany plik (uchwyt trzymany w IndexedDB) jest nadpisywany przy każdej zmianie danych – kopia na dysku przeżywa
  // czyszczenie przeglądarki. Po restarcie Chrome może wymagać ponownej zgody (przycisk „Wznów” w Ustawieniach).
  const FS_DB = "liczmiczas-fs", FS_KEY = "backup";
  const fsStore = (mode, run) => new Promise((resolve, reject) => {
    const open = indexedDB.open(FS_DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore("handles");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction("handles", mode), req = run(tx.objectStore("handles"));
      tx.oncomplete = () => { open.result.close(); resolve(req?.result); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
  let fsHandle = null, fsTimer = null, fsState = "off"; // off | ok | prompt | error
  function renderAutosave() {
    const st = $("s-autosave-status"), btn = $("s-autosave"), off = $("s-autosave-off");
    off.hidden = !fsHandle;
    btn.textContent = fsHandle ? (fsState === "prompt" ? "Wznów (zezwól)" : "Zmień plik…") : "Wybierz plik…";
    st.textContent = !fsHandle ? "Wyłączony – wskaż plik, a każda zmiana będzie zapisywana do niego automatycznie (dane przeżyją czyszczenie przeglądarki)."
      : fsState === "ok" ? `Włączony – plik „${fsHandle.name}” jest nadpisywany przy każdej zmianie.`
      : fsState === "prompt" ? `Plik „${fsHandle.name}” czeka na zgodę po restarcie przeglądarki – kliknij „Wznów (zezwól)”.`
      : `Nie udało się zapisać do „${fsHandle.name}” – wybierz plik jeszcze raz.`;
  }
  async function writeAutosave() {
    if (!fsHandle) return;
    try {
      if (await fsHandle.queryPermission({ mode: "readwrite" }) !== "granted") { fsState = "prompt"; renderAutosave(); return; }
      const w = await fsHandle.createWritable();
      await w.write(JSON.stringify(state, null, 2));
      await w.close();
      fsState = "ok"; renderAutosave();
    } catch { fsState = "error"; renderAutosave(); }
  }
  const scheduleAutosave = () => { if (fsHandle) { clearTimeout(fsTimer); fsTimer = setTimeout(writeAutosave, 1500); } }; // zbiorczo, nie przy każdym tyknięciu
  onSaved = scheduleAutosave;
  const FS_TYPES = [{ description: "JSON", accept: { "application/json": [".json"] } }];
  /** Wczytuje dane z pliku (zastępują bieżące) i podłącza go jako plik auto-zapisu. ask=false – bez pytania o zastąpienie. */
  async function adoptAutosaveFile(handle, { ask = true } = {}) {
    const parsed = JSON.parse(await (await handle.getFile()).text());
    if (!parsed.days || typeof parsed.days !== "object") throw new Error("to nie jest plik danych LiczMiCzas");
    if (ask && !confirm(`Wczytać dane z pliku „${handle.name}”? Bieżące dane w aplikacji zostaną zastąpione.`)) return false;
    // Zgoda na zapis: Chrome potrafi jej odmówić bez pytania (gest użytkownika „zużyty” przez okno wyboru pliku i confirm).
    // Wczytanie nie może na tym polec – dane i tak czytamy, a auto-zapis poczeka wtedy na „Wznów (zezwól)” / „Zezwól”.
    let granted = false;
    try {
      granted = (await handle.queryPermission({ mode: "readwrite" })) === "granted"
        || (await handle.requestPermission({ mode: "readwrite" })) === "granted";
    } catch { /* brak gestu – zgoda przy następnym kliknięciu */ }
    state = normalize(parsed);
    closeStaleDays();
    renderSettings();
    fsHandle = handle; fsState = granted ? "ok" : "prompt";
    await fsStore("readwrite", (s) => s.put(handle, FS_KEY));
    commit();
    renderAutosave();
    toast(granted ? `Wczytano dane z „${handle.name}” – plik jest teraz nadpisywany automatycznie.`
      : `Wczytano dane z „${handle.name}”. Chrome nie pozwolił jeszcze na zapis – kliknij „Wznów (zezwól)” w Ustawieniach, żeby włączyć auto-zapis.`, granted ? "ok" : "");
    return true;
  }
  /** „Wczytaj istniejący…”: wybór pliku z danymi – wczytuje i włącza na nim auto-zapis. */
  async function autosaveLoad() {
    try {
      const [h] = await showOpenFilePicker({ types: FS_TYPES });
      return await adoptAutosaveFile(h);
    } catch (err) { if (err?.name !== "AbortError") alert("Nie udało się wczytać pliku: " + (err.message || err)); return false; }
  }
  /** Włącza auto-zapis (gest użytkownika wymagany): zgoda na zapamiętany plik albo wybór/utworzenie pliku. true = działa. */
  async function autosaveAction() {
    try {
      if (fsHandle && fsState === "prompt") { // można poprosić o zgodę bez wybierania pliku od nowa
        if (await fsHandle.requestPermission({ mode: "readwrite" }) === "granted") { await writeAutosave(); renderAutosave(); return true; }
      }
      const picked = await showSaveFilePicker({ suggestedName: "liczmiczas-dane.json", types: FS_TYPES });
      // wskazany plik już zawiera dane LiczMiCzas? – „Utwórz nowy” NIGDY go nie nadpisuje: proponuje wczytanie, Anuluj zostawia plik w spokoju
      try {
        const f = await picked.getFile();
        if (f.size > 0) {
          let parsed = null;
          try { parsed = JSON.parse(await f.text()); } catch { /* nie-JSON – traktujemy jak pusty */ }
          if (parsed?.days && typeof parsed.days === "object") {
            if (confirm(`Plik „${picked.name}” już zawiera dane LiczMiCzas. Wczytać je do aplikacji (zastąpią bieżące)?\n\n„Anuluj” nic nie zmienia – plik zostaje nietknięty. Żeby zacząć od zera, utwórz plik pod nową nazwą.`))
              return await adoptAutosaveFile(picked, { ask: false });
            renderAutosave();
            return false;
          }
        }
      } catch { /* nie udało się podejrzeć zawartości – zapisujemy bieżące dane */ }
      fsHandle = picked; fsState = "ok";
      await fsStore("readwrite", (s) => s.put(picked, FS_KEY));
      await writeAutosave();
      toast(`Auto-zapis włączony – dane będą zapisywane do „${picked.name}”.`, "ok");
    } catch { /* anulowano wybór pliku / odmowa zgody */ }
    renderAutosave();
    return fsState === "ok";
  }
  on("s-autosave", "click", autosaveAction);
  on("s-autosave-load", "click", autosaveLoad);
  on("s-autosave-off", "click", async () => {
    fsHandle = null; fsState = "off"; clearTimeout(fsTimer);
    try { await fsStore("readwrite", (s) => s.delete(FS_KEY)); } catch { /* bez IndexedDB trudno – uchwyt i tak nieużywany */ }
    renderAutosave();
  });
  // okienko na starcie (jak dawniej przy imporcie): bez pliku – utwórz nowy albo wczytaj istniejący; plik czeka na zgodę – wznowienie
  on("autosave-pick", "click", async () => { if (await autosaveAction()) $("autosave-dialog").close(); });
  on("autosave-load", "click", async () => { if (await autosaveLoad()) $("autosave-dialog").close(); });
  on("autosave-later", "click", () => $("autosave-dialog").close());
  (async () => { // po starcie: odtwórz uchwyt i sprawdź zgodę
    try {
      fsHandle = (await fsStore("readonly", (s) => s.get(FS_KEY))) || null;
      if (fsHandle) fsState = (await fsHandle.queryPermission({ mode: "readwrite" })) === "granted" ? "ok" : "prompt";
    } catch { fsHandle = null; }
    renderAutosave();
    if (fsState !== "ok") {
      setText("autosave-dialog-text", fsState === "prompt"
        ? `Auto-zapis do pliku „${fsHandle.name}” czeka na zgodę po restarcie przeglądarki. Kliknij „Zezwól”, żeby dane dalej zapisywały się na dysk (w dymku Chrome możesz zaznaczyć „Zezwalaj przy każdej wizycie”).`
        : "Dane aplikacji żyją w przeglądarce i giną przy czyszczeniu jej danych. Utwórz plik JSON auto-zapisu albo wczytaj istniejący (np. po czyszczeniu danych – jego zawartość zastąpi dane w aplikacji); każda zmiana będzie potem zapisywana do niego automatycznie.");
      setText("autosave-pick", fsState === "prompt" ? "Zezwól" : "Utwórz nowy…");
      $("autosave-dialog").showModal();
    }
  })();
  on("export-open", "click", () => {
    const range = $("csv-range").options;
    range[1].textContent = `miesiąc ${selectedDate.slice(5, 7)}.${selectedDate.slice(0, 4)}`;
    $("csv-day").value = selectedDate;
    $("csv-day").max = today();
    $("csv-day-row").hidden = $("csv-range").value !== "day";
    const fresh = newAzureTasks().length;
    $("export-newtasks-info").hidden = !fresh;
    setText("export-newtasks-count", plural(fresh, "nowy task", "nowe taski", "nowych tasków"));
    $("azure-title").disabled = fresh > 0; // nowe elementy wymagają tytułu – kolumna Title obowiązkowa
    if (fresh) $("azure-title").checked = true;
    $("export-dialog").showModal();
  });
  on("csv-range", "change", () => { $("csv-day-row").hidden = $("csv-range").value !== "day"; });
  on("export-close", "click", () => $("export-dialog").close());

  // CSV: separator ";" i BOM UTF-8 – otwiera się poprawnie w polskim Excelu; czasy trwania co do sekundy jako h:mm:ss (Excel je sumuje, a suma zadań zgadza się z sumą dnia)
  /** Komórka CSV: cudzysłowy wg RFC 4180; tekst zaczynający się od = + - @ dostaje apostrof, żeby Excel nie wykonał go jako formuły. */
  const csvCell = (v) => {
    let s = String(v ?? "");
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const sortedDays = () => Object.values(state.days).sort((a, b) => a.date.localeCompare(b.date));
  /** Dni do eksportu wg wybranego zakresu (dzień / miesiąc liczone od daty z „Podsumowania dnia”). */
  function csvScope(withOff = false) {
    const mode = $("csv-range").value, month = selectedDate.slice(0, 7), dayKey = $("csv-day").value || selectedDate;
    const days = sortedDays().filter((d) => (d.segments.length || (withOff && d.off)) && (mode === "day" ? d.date === dayKey : mode === "month" ? d.date.startsWith(month) : true));
    return { days, tag: mode === "day" ? dayKey : mode === "month" ? month : `wszystko-${today()}` };
  }
  function csvExport(kind, header, rowsOf, withOff = false) {
    const { days, tag } = csvScope(withOff);
    if (!days.length) { alert("Brak danych w wybranym zakresie."); return; }
    const now = Date.now(), rows = [header];
    for (const day of days) rows.push(...rowsOf(day, now));
    csvDownload(kind, tag, rows);
  }
  const csvDownload = (kind, tag, rows) => downloadFile(`liczmiczas-${kind}-${tag}.csv`, "\uFEFF" + rows.map((r) => r.map(csvCell).join(";")).join("\r\n") + "\r\n", "text/csv;charset=utf-8");
  const estCsv = (task) => (task.estimateH ? fmtHM(task.estimateH * H) : "");
  const fmtClockSec = (ts) => { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const WEEKDAYS = ["nd", "pn", "wt", "śr", "cz", "pt", "sb"];
  const weekday = (key) => { const [y, m, d] = ymd(key); return WEEKDAYS[new Date(y, m - 1, d).getDay()]; };

  /** Wpisy: każdy wpis (zadanie / przerwa) jako osobny wiersz, co do sekundy – widać każde przerwanie. */
  on("export-csv-entries", "click", () => csvExport("wpisy",
    ["Data", "Lp.", "Typ", "Grupa czasu", "ID Azure", "Tytuł", "Start", "Koniec", "Czas [h:mm:ss]", "W toku", "Komentarz"],
    (day, now) => [...day.segments].sort((a, b) => a.start - b.start).map((seg, i) => {
      const task = seg.kind === "task" ? findTask(day, seg.taskId) : null;
      return [fmtDatePl(day.date), i + 1, typeLabel(task), BASES[segBase(day, seg)], task?.wi || "", task ? task.title || "" : "Przerwa",
        fmtClockSec(seg.start), seg.end === null ? "" : fmtClockSec(seg.end), fmtHMS(segDuration(seg, now)), seg.end === null ? "tak" : "", seg.comment || ""];
    })));

  /** Zadania per dzień: czysta tabela (bez wierszy sum – te są w arkuszu „Dni”), gotowa pod tabelę przestawną. */
  on("export-csv-tasks", "click", () => csvExport("zadania",
    ["Data", "Typ", "Grupa czasu", "ID Azure", "Tytuł", "Czas dnia [h:mm:ss]", "Czas łączny [h:mm:ss]", "Estymata [h:mm]", "Ponad estymatę", "Wpisów", "Komentarze"],
    (day, now) => {
      const date = fmtDatePl(day.date), rows = [];
      for (const task of day.tasks) {
        const sec = taskSecondsInDay(day, task.id, now), all = taskSecondsAllDays(day, task, now), segs = segsOf(day, task.id);
        if (sec > 0) rows.push([date, typeLabel(task), BASES[baseOf(task)], task.wi || "", task.title || "", fmtHMS(sec), fmtHMS(all), estCsv(task),
          task.estimateH && all > task.estimateH * H ? "tak" : "", segs.length, uniqComments(segs).join("; ")]);
      }
      // przerwy nazwane (zadania typu „przerwa”) mają własne wiersze – tu tylko przerwy automatyczne
      const auto = day.segments.filter((s) => s.kind === "break"), autoSec = auto.reduce((a, s) => a + segDuration(s, now), 0);
      if (autoSec > 0) rows.push([date, "przerwa", "przerwa", "", "Przerwy (automatyczne)", fmtHMS(autoSec), "", "", "", auto.length, uniqComments(auto).join("; ")]);
      return rows;
    }));

  /**
   * Dni: jeden wiersz na dzień – te same zasady co w „Podsumowaniu miesiąca”: praca w sobotę / niedzielę / dzień wolny to w całości
   * nadgodziny (bez obliga i bez „do odpracowania”), pula „inne + scrum” = scrum + inne + przerwa, porównywana z limitem dnia.
   */
  on("export-csv-days", "click", () => csvExport("dni",
    ["Data", "Dzień tyg.", "Rodzaj dnia", "Start", "Koniec", "Łącznie [h:mm:ss]", "Praca [h:mm:ss]", "Scrum [h:mm:ss]", "Inne [h:mm:ss]", "Przerwa [h:mm:ss]",
      "Inne + scrum – pula [h:mm:ss]", "Limit puli [h:mm]", "Pula ponad limit [h:mm:ss]", "Nadgodziny [h:mm:ss]", "Do odpracowania [h:mm:ss]", "Zadań", "Wpisów", "Zatrzymań pracy"],
    (day, now) => {
      const t = dayTotals(day, now, day.date < today()), running = day.segments.some((s) => s.end === null), any = day.segments.length > 0;
      const [y, m, d] = ymd(day.date), dow = new Date(y, m - 1, d).getDay(), free = dow === 0 || dow === 6 || !!day.off;
      return [[fmtDatePl(day.date), weekday(day.date), day.off ? offLabel(day) : dow === 0 || dow === 6 ? "weekend" : "roboczy",
        any ? fmtClock(day.startedAt ?? Math.min(...day.segments.map((s) => s.start))) : "", running || !any ? "" : fmtClock(Math.max(...day.segments.map((s) => s.end))),
        fmtHMS(t.total), fmtHMS(t.work), fmtHMS(t.org), fmtHMS(t.other), fmtHMS(t.idle),
        fmtHMS(t.brk), free ? "" : fmtHM(breakLimit()), fmtHMS(free ? 0 : t.breakOver), fmtHMS(free ? t.work : t.overtime), fmtHMS(free ? 0 : t.owed),
        day.tasks.filter((task) => segsOf(day, task.id).length).length, day.segments.length, (day.events || []).filter((ev) => ev.type === "stop").length]];
    }, true));

  /** Zadania za zakres: jeden wiersz na zadanie (łączone po ID Azure, a bez ID – po tytule), zsumowane ze wszystkich dni zakresu. */
  on("export-csv-tasks-range", "click", () => {
    const { days, tag } = csvScope(), now = Date.now(), map = new Map();
    for (const day of days) for (const task of day.tasks) {
      const sec = taskSecondsInDay(day, task.id, now);
      if (sec <= 0) continue;
      const key = task.wi ? `wi:${task.wi}` : `t:${(task.title || "").trim().toLowerCase()}`;
      const r = map.get(key) || { task, sec: 0, all: taskSecondsAllDays(day, task, now), days: 0, segs: 0, comments: new Set(), est: 0 };
      r.task = task; r.sec += sec; r.days++; r.segs += segsOf(day, task.id).length;
      for (const c of uniqComments(segsOf(day, task.id))) r.comments.add(c);
      if (task.estimateH) r.est = task.estimateH * H;
      map.set(key, r);
    }
    // przerwy automatyczne – jeden wiersz na cały zakres
    const auto = days.flatMap((d) => d.segments.filter((s) => s.kind === "break")), autoSec = auto.reduce((a, s) => a + segDuration(s, now), 0);
    if (!map.size && autoSec <= 0) { alert("Brak danych w wybranym zakresie."); return; }
    const rows = [["Typ", "Grupa czasu", "ID Azure", "Tytuł", "Czas w zakresie [h:mm:ss]", "Czas w zakresie [h dziesiętnie]", "Czas łączny [h:mm:ss]", "Estymata [h:mm]", "Ponad estymatę", "Dni", "Wpisów", "Komentarze"]];
    for (const r of [...map.values()].sort((a, b) => b.sec - a.sec)) {
      rows.push([typeLabel(r.task), BASES[baseOf(r.task)], r.task.wi || "", r.task.title || "", fmtHMS(r.sec), fmtAzure(r.sec), fmtHMS(r.all),
        r.est ? fmtHM(r.est) : "", r.est && r.all > r.est ? "tak" : "", r.days, r.segs, [...r.comments].join("; ")]);
    }
    if (autoSec > 0) rows.push(["przerwa", "przerwa", "", "Przerwy (automatyczne)", fmtHMS(autoSec), fmtAzure(autoSec), "", "", "", new Set(auto.map((s) => dateKey(new Date(s.start)))).size, auto.length, ""]);
    csvDownload("zadania-zakres", tag, rows);
  });

  /** Miesiące: jeden wiersz na miesiąc – liczby z „Podsumowania miesiąca” (monthModel), dla miesięcy objętych wybranym zakresem. */
  on("export-csv-months", "click", () => {
    const { days, tag } = csvScope(true);
    if (!days.length) { alert("Brak danych w wybranym zakresie."); return; }
    const rows = [["Miesiąc", "Dni robocze (pn–pt)", "Dni wolne (oznaczone)", "Dni robocze bez dni wolnych", "Dni przepracowane", "Dni pracy w weekend / dzień wolny", "Dni robocze bez wpisów",
      "Praca łącznie [h:mm:ss]", "Praca w dni robocze [h:mm:ss]", "Obligo [h:mm]", "Scrum [h:mm:ss]", "Inne [h:mm:ss]", "Przerwa [h:mm:ss]", "Inne + scrum – pula [h:mm:ss]", "Limit puli [h:mm]",
      "Do odpracowania [h:mm:ss]", "Nadgodziny [h:mm:ss]", "w tym weekendy i dni wolne [h:mm:ss]", "Bilans", "Bilans [h:mm:ss]"]];
    for (const ym of [...new Set(days.map((d) => d.date.slice(0, 7)))]) {
      const s = monthModel(ym).sum, workDays = s.worked + s.extraDays, overtime = s.overtime + s.extraWork, balance = overtime - s.owed;
      rows.push([`${ym.slice(5)}.${ym.slice(0, 4)}`, s.workdays, s.offDays, s.workdays - s.offDays, s.worked, s.extraDays, s.missing,
        fmtHMS(s.work), fmtHMS(s.workReg), fmtHM(s.worked * obligo()), fmtHMS(s.org), fmtHMS(s.other), fmtHMS(s.idle), fmtHMS(s.brk), fmtHM(workDays * breakLimit()),
        fmtHMS(s.owed), fmtHMS(overtime), fmtHMS(s.extraWork), balance < 0 ? "na minus" : balance > 0 ? "na plus" : "zero", fmtHMS(Math.abs(balance))]);
    }
    csvDownload("miesiace", tag, rows);
  });

  /**
   * Azure Boards – import: przecinek, UTF-8 z BOM, kropka dziesiętna – format, którego oczekuje „Import work items”.
   * Jeden wiersz na ID Azure (ze wszystkich dni zakresu), tylko zadania z ID. Nazwy kolumn = nazwy pól w Azure; nic poza nimi,
   * bo importer odrzuca nieznane kolumny. Import zastępuje wartości pól (nie dodaje), stąd domyślnie czas ze wszystkich dni.
   */
  /** Nowe taski (bez numeru) pod historyjką → plik do „Import work items”: pusty ID = Azure tworzy element; Parent = numer historyjki. */
  // także zamknięte (X), jeśli mają naliczony czas – inaczej przepracowane godziny nie trafiłyby do Azure
  /** Kategoria bazowa wpisu listy (typ z ustawień albo zapasowa kategoria). */
  const entryBase = (e) => types().find((t) => t.id === e.typeId)?.base ?? (BASES[e.type] ? e.type : "praca");
  const newAzureTasks = () => Object.entries(state.backlog).filter(([key, e]) => !e.wi && e.parentId && entryBase(e) === "praca" && (e.status !== "closed" || keyUsage(key, Date.now()).sec > 0)).map(([key, e]) => ({ key, e }));
  on("s-azure-check", "click", async () => {
    const st = $("s-azure-status"); st.className = "muted small"; st.textContent = "Sprawdzanie…";
    S().orgUrl = $("s-org").value.trim(); S().azureProject = $("s-project").value.trim(); S().azureTeam = $("s-team").value.trim(); save();
    let cfg; try { cfg = Azure.configFrom(S()); if (!cfg) throw new Error("Wpisz adres organizacji."); } catch (err) { st.className = "small error"; st.textContent = err.message || String(err); return; }
    try {
      const [who, sprints] = await Promise.all([Azure.me(cfg), Azure.iterations(cfg)]);
      const cur = sprints.find((sp) => sp.timeFrame === "current");
      st.className = "small ok"; st.textContent = `Połączono jako ${who.name || who.account || "?"} · ${plural(sprints.length, "sprint", "sprinty", "sprintów")}${cur ? ` (bieżący: ${cur.name})` : ""}`;
      azureBar(false);
      if (await loadSprints()) syncSprint();
    } catch (err) { azureFail(err); st.className = "small error"; st.textContent = err.message || String(err); }
  });

  // ---------- Sprint z Azure (zamiast importu CSV) ----------
  const fmtSprintDate = (iso) => (iso ? iso.slice(0, 10).split("-").reverse().join(".") : "");
  const sprintSelectable = (sp) => sp.timeFrame !== "future"; // na razie: bieżący i zakończone
  const sprintList = () => (Array.isArray(S().sprints) ? S().sprints : []).filter(sprintSelectable);
  const sprintName = (sp) => `${sp.name}${sp.timeFrame === "current" ? " (bieżący)" : ""}`;
  /** Pole sprintu (combo): pokazuje wybrany sprint; lista rozwija się po kliknięciu albo wpisaniu fragmentu nazwy. */
  function renderSprintBar() {
    const list = sprintList(), cur = list.find((sp) => sp.path === S().sprintPath), inp = $("sprint-input");
    if (document.activeElement !== inp) inp.value = cur ? sprintName(cur) : "";
    inp.placeholder = list.length ? "— sprint —" : "— brak sprintów —";
    inp.disabled = !list.length; $("sprint-toggle").disabled = !list.length;
    if (!$("sprint-pop").hidden) renderSprintPop(inp.value);
  }
  let sprintActive = -1; // podświetlona pozycja listy (klawiatura)
  function renderSprintPop(q = "") {
    const needle = q.trim().toLowerCase(), cur = S().sprintPath;
    const items = sprintList().filter((sp) => !needle || sprintName(sp).toLowerCase().includes(needle) || sp.path.toLowerCase().includes(needle));
    sprintActive = Math.min(sprintActive, items.length - 1);
    $("sprint-pop").innerHTML = items.map((sp, i) => `<li role="option" data-path="${esc(sp.path)}" class="${sp.path === cur ? "selected" : ""}${i === sprintActive ? " active" : ""}" aria-selected="${sp.path === cur}"><span class="combo-name">${esc(sprintName(sp))}</span><span class="combo-dates">${esc(fmtSprintDate(sp.start))} – ${esc(fmtSprintDate(sp.finish))}</span></li>`).join("")
      || `<li class="combo-empty">Brak sprintu pasującego do „${esc(q.trim())}”</li>`;
    $("sprint-pop").querySelector("li.active")?.scrollIntoView({ block: "nearest" });
  }
  function openSprintPop(q = "") {
    if (!sprintList().length) return;
    sprintActive = -1; renderSprintPop(q);
    $("sprint-pop").hidden = false; $("sprint-combo").classList.add("open"); $("sprint-input").setAttribute("aria-expanded", "true");
  }
  function closeSprintPop() {
    $("sprint-pop").hidden = true; $("sprint-combo").classList.remove("open"); $("sprint-input").setAttribute("aria-expanded", "false");
    const cur = sprintList().find((sp) => sp.path === S().sprintPath); $("sprint-input").value = cur ? sprintName(cur) : "";
  }
  function selectSprint(sprintPath) {
    const changed = sprintPath !== S().sprintPath;
    if (changed) { S().sprintPath = sprintPath; save(); }
    closeSprintPop(); $("sprint-input").blur(); renderSprintBar();
    if (changed) { if (sprintPath) syncSprint(); else sprintStatus(""); }
  }
  // ---------- Powiadomienia u dołu strony ----------
  const TOAST_MS = 10000;
  /** Powiadomienie: znika po 10 s (najechanie wstrzymuje), X zamyka od razu; kind: "" | "ok" | "error" | "busy" (busy nie znika samo – zastępuje je następny komunikat). */
  function toast(text, kind = "") {
    const box = $("toasts"), el = document.createElement("div");
    el.className = `toast${kind ? " " + kind : ""}`;
    el.innerHTML = `<div class="toast-text"></div><button type="button" class="btn toast-close" title="Zamknij" aria-label="Zamknij powiadomienie">✕</button>`;
    el.querySelector(".toast-text").textContent = text;
    let timer = null;
    const close = () => { clearTimeout(timer); el.remove(); };
    const arm = () => { if (kind !== "busy") timer = setTimeout(close, TOAST_MS); };
    el.querySelector(".toast-close").addEventListener("click", close);
    el.addEventListener("mouseenter", () => clearTimeout(timer));
    el.addEventListener("mouseleave", arm);
    box.append(el);
    while (box.children.length > 4) box.firstElementChild.remove();
    arm();
    return close;
  }
  let busyToast = null;
  /** Komunikat synchronizacji/wysyłki: tekst z „…” to postęp (jedno powiadomienie, podmieniane), reszta – zwykłe powiadomienie na 10 s. */
  function sprintStatus(text, cls = "") {
    if (busyToast) { busyToast(); busyToast = null; }
    if (!text) return;
    if (text.endsWith("…")) busyToast = toast(text, "busy");
    else toast(text, cls === "error" ? "error" : "ok");
  }
  const safeCfg = () => { try { return Azure.configFrom(S()); } catch { return null; } };
  // ---------- Cienka belka nad stroną: brak połączenia z Azure DevOps ----------
  // Pokazuje się, gdy zapytanie do Azure padnie na SSO (401) albo sieci; co minutę po cichu sprawdza sesję (Azure.me)
  // i znika sama, gdy połączenie wróci. Link prowadzi do Azure Boards – wejście tam odnawia sesję SSO w przeglądarce.
  let azureBarTimer = null;
  const azureBoardsUrl = () => { const cfg = safeCfg(); return !cfg ? "https://dev.azure.com" : cfg.project ? `${cfg.base}/${encodeURIComponent(cfg.project)}/_boards/board` : cfg.base; };
  function azureBar(down, { quiet = false } = {}) {
    const bar = $("azure-bar");
    clearTimeout(azureBarTimer); azureBarTimer = null;
    if (!down) { if (!bar.hidden && !quiet) toast("Połączenie z Azure DevOps wróciło.", "ok"); bar.hidden = true; return; }
    $("azure-bar-link").href = azureBoardsUrl();
    bar.hidden = false;
    azureBarTimer = setTimeout(async () => {
      const cfg = safeCfg();
      if (!cfg) { azureBar(false, { quiet: true }); return; } // ustawienia Azure wyczyszczone – belka nie ma już czego pilnować
      try { await Azure.me(cfg); azureBar(false); } catch { azureBar(true); }
    }, 60000);
  }
  /** Do bloków catch zapytań Azure: błąd SSO / sieci włącza belkę (inne błędy jej nie dotyczą). */
  const azureFail = (err) => { if (err instanceof Azure.AuthError || /nie udało się połączyć/i.test(err?.message || "")) azureBar(true); };
  let sprintBusy = false;
  /** Sprinty zespołu z Azure → ustawienia; wybór zostaje przy zapisanym sprincie, inaczej przechodzi na bieżący. */
  async function loadSprints({ quiet = false } = {}) {
    let cfg; try { cfg = Azure.configFrom(S()); } catch (err) { if (!quiet) sprintStatus(err.message, "error"); return false; }
    if (!cfg) { if (!quiet) sprintStatus("Wpisz adres organizacji i projekt w ustawieniach (⚙).", "error"); return false; }
    try {
      const sprints = (await Azure.iterations(cfg)).sort((a, b) => (b.start || "").localeCompare(a.start || "") || b.name.localeCompare(a.name));
      S().sprints = sprints;
      const list = sprints.filter(sprintSelectable);
      if (!list.some((sp) => sp.path === S().sprintPath)) S().sprintPath = (list.find((sp) => sp.timeFrame === "current") || list[0])?.path || "";
      save(); renderSprintBar();
      azureBar(false);
      if (!list.length) sprintStatus("Zespół nie ma jeszcze żadnego bieżącego ani zakończonego sprintu.", "error");
      return true;
    } catch (err) { azureFail(err); sprintStatus(err.message || String(err), "error"); return false; }
  }
  /** User Story (wszystkie w sprincie) i Twoje taski ze sprintu → lista zadań. To zastępuje dawny import z pliku CSV. */
  async function syncSprint() {
    const sprintPath = S().sprintPath, cfg = safeCfg();
    if (!sprintPath || !cfg || sprintBusy) return;
    sprintBusy = true; $("sprint-refresh").disabled = true; sprintStatus("Pobieranie…");
    try {
      const [who, stories, tasks, work] = await Promise.all([Azure.me(cfg).catch(() => null), Azure.sprintStories(cfg, sprintPath), Azure.sprintTasks(cfg, sprintPath),
        Azure.sprintWork(cfg, sprintPath).catch(() => [])]); // Completed Work wszystkich tasków sprintu (także cudzych) – sumy na kaflach User Story
      if (who?.account) S().azureUser = who.account; // przypisanie nowych tasków w Azure
      if (who?.name) S().azureUserName = who.name; // do rozpoznania „moich” historyjek (Azure zwraca w Assigned To konto albo nazwę)
      // historyjki: ze sprintu + te spoza niego, pod którymi są jeszcze niewysłane taski (potrzebne do „Wyślij do Azure”)
      const keep = new Set(Object.values(state.backlog).filter((e) => !e.wi && e.parentId).map((e) => e.parentId));
      const next = {};
      for (const s of stories) next[String(s.id)] = { id: String(s.id), title: (s.title || "").trim() || `User Story #${s.id}`, state: s.state, kind: s.type, area: s.area, iteration: s.iteration,
        project: s.project, sp: s.storyPoints, tags: s.tags || [], ...(s.assigned ? { assigned: s.assigned } : {}) };
      // Twoje taski w sprincie pod historyjką z innej iteracji (np. historyjka przeniesiona na następny sprint): dociągnij rodziców po numerze
      const missing = [...new Set(tasks.map((t) => t.parentId && String(t.parentId)).filter((p) => p && !next[p]))];
      if (missing.length) for (const s of await Azure.storiesByIds(cfg, missing).catch(() => [])) next[String(s.id)] = { id: String(s.id), title: (s.title || "").trim() || `User Story #${s.id}`, state: s.state, kind: s.type, area: s.area, iteration: s.iteration,
        project: s.project, sp: s.storyPoints, tags: s.tags || [], ...(s.assigned ? { assigned: s.assigned } : {}) };
      for (const id of keep) if (!next[id] && state.stories[id]) next[id] = state.stories[id];
      // suma Completed Work tasków per historyjka (wszyscy właściciele); historyjki spoza sprintu zachowują poprzednią wartość
      const azSum = {};
      for (const w of work) if (w.parentId && w.completedH) azSum[String(w.parentId)] = (azSum[String(w.parentId)] || 0) + w.completedH;
      for (const [id, st] of Object.entries(next)) st.azH = azSum[id] ?? st.azH ?? 0;
      state.stories = next;
      // taski: nowe trafiają na listę (typ „zadanie”, estymata i stan z Azure); znane – także te z samym tytułem – dostają numer i rodzica, typ i estymata lokalna zostają
      const defType = types().find((t) => t.base === "praca") ?? types()[0];
      let added = 0;
      for (const t of tasks) {
        const wi = String(t.id), title = (t.title || "").trim(), key = `wi:${wi}`;
        const oldKey = state.backlog[key] ? key : title && state.backlog[taskKey({ wi: "", title })] ? taskKey({ wi: "", title }) : "";
        const old = oldKey ? state.backlog[oldKey] : null;
        const fields = { wi, title: title || old?.title || `Task #${wi}`, typeId: old?.typeId ?? defType.id, type: old?.type ?? defType.base, estimateH: old?.estimateH ?? (t.estimateH || null), assigned: t.assigned || old?.assigned || "" };
        for (const d of Object.values(state.days)) for (const x of d.tasks) if (taskKey(x) === (oldKey || key)) Object.assign(x, fields);
        if (oldKey && oldKey !== key) delete state.backlog[oldKey];
        const parentId = t.parentId ? String(t.parentId) : old?.parentId || "";
        // stan: Azure jest źródłem prawdy (Closed / Active); task New w Azure zachowuje stan lokalny (np. Active, gdy wysyłka stanu nie doszła)
        const azState = AZURE_STATE[(t.state || "").toLowerCase()] || "new";
        state.backlog[key] = { ...fields, status: azState === "closed" ? "closed" : azState === "active" ? "active" : old?.status || "new", azureState: t.state || "", tags: t.tags || [], ...(parentId ? { parentId } : {}),
          ...(old?.sentSec != null ? { sentSec: old.sentSec, sentAt: old.sentAt } : {}), ...(old?.sentCompletedSec != null ? { sentCompletedSec: old.sentCompletedSec } : {}), ...(old?.skipAzure ? { skipAzure: true } : {}),
          azureCompletedH: t.completedH ?? null, azureAt: Date.now() }; // Completed Work z Azure – do porównania z czasem lokalnym
        if (!old) added++;
      }
      S().sprintSyncedAt = Date.now();
      const sp = sprintList().find((x) => x.path === sprintPath);
      sprintStatus(`${sp ? sp.name : sprintPath}: ${plural(stories.length, "User Story", "User Story", "User Story")}, ${plural(tasks.length, "Twój task", "Twoje taski", "Twoich tasków")}${added ? ` (+${added} na liście)` : ""}`);
      commit();
      azureBar(false);
    } catch (err) { azureFail(err); sprintStatus(err.message || String(err), "error"); }
    finally { sprintBusy = false; $("sprint-refresh").disabled = false; }
  }
  on("sprint-input", "focus", () => { $("sprint-input").select(); openSprintPop(""); });
  on("sprint-input", "input", () => { sprintActive = -1; if ($("sprint-pop").hidden) openSprintPop($("sprint-input").value); else renderSprintPop($("sprint-input").value); });
  on("sprint-input", "keydown", (e) => {
    const items = [...$("sprint-pop").querySelectorAll("li[data-path]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if ($("sprint-pop").hidden) { openSprintPop(""); sprintActive = 0; renderSprintPop(""); return; } if (!items.length) return; sprintActive = (sprintActive + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; renderSprintPop($("sprint-input").value); }
    else if (e.key === "Enter") { e.preventDefault(); const pick = items[sprintActive] || (items.length === 1 ? items[0] : null); if (pick) selectSprint(pick.dataset.path); }
    else if (e.key === "Escape") { e.preventDefault(); closeSprintPop(); $("sprint-input").blur(); }
  });
  on("sprint-input", "blur", () => setTimeout(() => { if (!$("sprint-combo").contains(document.activeElement)) closeSprintPop(); }, 120));
  $("sprint-pop").addEventListener("mousedown", (e) => { e.preventDefault(); const li = e.target.closest("li[data-path]"); if (li) selectSprint(li.dataset.path); }); // mousedown: przed blur pola
  on("sprint-toggle", "click", () => { if ($("sprint-pop").hidden) { $("sprint-input").focus(); } else closeSprintPop(); });
  on("sprint-refresh", "click", async () => { if (!azureCfg()) return; if (await loadSprints()) await syncSprint(); });

  /** Wiersze do Azure (te same dla pliku CSV i wysyłki REST): istniejące taski z czasem + nowe taski pod historyjkami. */
  function azureExportRows() {
    const { days, tag } = csvScope();
    return { ...azureRows({ days, useTotal: $("azure-total").checked, withTitle: $("azure-title").checked }), tag };
  }
  /** Wiersze do Azure z podanych dni; filter(key) zawęża do wybranych zadań (jeden task, taski jednej historyjki). */
  function azureRows({ days, useTotal = true, withTitle = false, filter = null }) {
    const now = Date.now();
    const byWi = new Map();
    for (const day of days) for (const task of day.tasks) {
      if (!task.wi || !segsOf(day, task.id).length || baseOf(task) !== "praca") continue; // do Azure tylko kategoria praca
      const row = byWi.get(task.wi) || { wi: task.wi, title: "", est: 0, inRange: 0, total: taskSecondsAllDays(day, task, now) };
      row.inRange += taskSecondsInDay(day, task.id, now);
      if ((task.title || "").trim()) row.title = task.title.trim(); // ostatni dzień zakresu ma pierwszeństwo
      if (task.estimateH) row.est = task.estimateH * H;
      byWi.set(task.wi, row);
    }
    const rows = [...byWi.values()].sort((a, b) => a.wi.localeCompare(b.wi, undefined, { numeric: true }));
    // nowe taski (bez numeru) pod historyjką – te same wiersze, tylko z pustym ID: Azure je utworzy
    const fresh = newAzureTasks().map(({ key, e }) => { const story = state.stories[e.parentId] || {}; return { key, wi: "", title: e.title, est: (e.estimateH || 0) * H, total: keyUsage(key, now).sec, inRange: keyUsage(key, now).sec, parent: e.parentId, assigned: S().azureUser || story.assigned || "", closed: e.status === "closed", active: e.status === "active", area: story.area || "", iteration: story.iteration || "" }; });
    for (const r of rows) {
      const e = state.backlog[`wi:${r.wi}`];
      r.parent = e?.parentId || "";
      r.comb = combinedSec(e, r.total); // Completed Work do wysłania = czas zanotowany w Azure + lokalny jeszcze nie wysłany (jak „Łącznie” na kartach)
    }
    // skipAzure = task usunięty z okna wysyłki („Pomiń”): pomijany w wysyłce i CSV, dopóki ikona paczki go nie przywróci
    // trwający task (czas wciąż rośnie) nie wchodzi do wysyłki – najpierw go zatrzymaj
    const running = runningTaskKey();
    const keep = (key) => key !== running && !state.backlog[key]?.skipAzure && (!filter || filter(key));
    return { rows: rows.filter((r) => keep(`wi:${r.wi}`)), fresh: fresh.filter((r) => keep(r.key)), useTotal, withTitle, now };
  }
  const daysWithEntries = () => sortedDays().filter((d) => d.segments.length);
  /** Zadania niezsynchronizowane z Azure: "new" – bez numeru pod historyjką (powstanie w Azure), "time" – z numerem, a suma czasu inna niż ostatnio wysłana. */
  function azurePending(now = Date.now()) {
    const out = new Map(), running = runningTaskKey(); // trwający task nie jest „do wysłania”, dopóki liczy się na nim czas
    for (const { key, e } of newAzureTasks()) { if (!e.skipAzure && key !== running) out.set(key, "new"); }
    // niezsynchronizowany = lokalny czas inny niż ostatnio wysłany; sam czas w Azure (np. dopisany w Boards) nie wymaga wysyłki – wysyłka i tak go sumuje
    for (const [key, e] of Object.entries(state.backlog)) { if (!e.wi || entryBase(e) !== "praca" || e.skipAzure || key === running) continue; const sec = keyUsage(key, now).sec; if (sec > 0 && sec !== (e.sentSec || 0)) out.set(key, "time"); }
    return out;
  }
  const pendingTitle = (kind) => (kind === "new" ? "Nowy task – nie ma go jeszcze w Azure. Wyślij: powstanie pod swoją User Story (z czasem i estymatą)"
    : "Czas tego taska różni się od ostatnio wysłanego do Azure. Wyślij: zapisze Completed Work");
  function renderAzurePending() {
    const n = azurePending().size, btn = $("azure-push"), b = $("azure-pending");
    b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n);
    btn.classList.toggle("has-pending", n > 0);
    btn.title = n ? `${plural(n, "niezsynchronizowany task", "niezsynchronizowane taski", "niezsynchronizowanych tasków")} – wyślij do Azure DevOps (nowe powstaną pod User Story, reszcie zapisze się Completed Work)` : "Wszystko zsynchronizowane z Azure DevOps";
  }
  /**
   * Wysyłka do Azure (SSO, REST): nowe taski pod User Story powstają w Azure (przypisane do Ciebie, z czasem) i od razu dostają numer
   * w aplikacji (wpisy i lista przechodzą na „wi:<numer>”); istniejące dostają Completed Work i estymatę. Zapamiętuje wysłany czas
   * (sentSec) – po nim widać, który task jest niezsynchronizowany. Zwraca listy komunikatów done / errors.
   */
  async function pushToAzure(cfg, { rows, fresh, useTotal, withTitle }) {
    const done = [], errors = [];
    try {
      const who = await Azure.me(cfg).catch(() => null), assignee = who?.account || S().azureUser || "";
      if (who?.account) S().azureUser = who.account;
      for (const r of fresh) {
        const story = state.stories[r.parent];
        if (!story) { errors.push(`„${r.title}”: nie znam User Story #${r.parent} – odśwież sprint z Azure.`); continue; }
        try {
          const made = await Azure.createTask(cfg, story, { title: r.title, assignee, estimateH: r.est / H, completedH: hoursOf(r.sendSec ?? r.total), closed: r.closed, active: !r.closed && (r.active || (r.sendSec ?? r.total) > 0) });
          const newKey = `wi:${made.id}`;
          for (const d of Object.values(state.days)) for (const t of d.tasks) if (taskKey(t) === r.key) t.wi = String(made.id);
          if (state.backlog[r.key]) { state.backlog[newKey] = { ...state.backlog[r.key], wi: String(made.id), sentSec: r.total, sentAt: Date.now(), sentCompletedSec: r.sendSec ?? r.total, azureCompletedH: hoursOf(r.sendSec ?? r.total), azureAt: Date.now(), azureState: r.closed ? "Closed" : "Active" }; delete state.backlog[r.key]; }
          done.push(`#${made.id} „${r.title}” utworzony${r.closed ? " (Closed)" : ""}, ${fmtAzure(r.sendSec ?? r.total)} h`);
        } catch (err) { azureFail(err); errors.push(`„${r.title}”: ${err.message || err}`); }
      }
      for (const r of rows) {
        // Completed Work = suma „Łącznie” (Azure + lokalny niewysłany); opcja „tylko czas z zakresu” – sam przyrost, jak dotąd
        const local = useTotal ? r.total : r.inRange, completed = r.sendSec ?? (useTotal ? r.comb ?? local : local); // sendSec: czas poprawiony w oknie przeglądu
        try {
          await Azure.setWork(cfg, r.wi, { completedH: hoursOf(completed), estimateH: r.est > 0 ? r.est / H : 0, title: (withTitle || r.titleChanged) && r.title ? r.title : "" });
          const e = state.backlog[`wi:${r.wi}`];
          if (e) { e.sentSec = local; e.sentAt = Date.now(); e.sentCompletedSec = completed; e.azureCompletedH = hoursOf(completed); e.azureAt = Date.now(); } // „zsynchronizowany” = lokalny czas poszedł (nawet gdy w oknie go poprawiono)
          done.push(`#${r.wi}: Completed Work = ${fmtAzure(completed)} h${r.est > 0 ? `, estymata ${fmtAzure(r.est)} h` : ""}`);
        } catch (err) { azureFail(err); errors.push(`#${r.wi}: ${err.message || err}`); }
      }
    } finally { commit(); }
    return { done, errors };
  }
  const pushSummary = ({ done, errors }) => [done.length ? `Wysłano do Azure:\n${done.map((x) => "• " + x).join("\n")}` : "", errors.length ? `Nie wysłano:\n${errors.map((x) => "• " + x).join("\n")}` : ""].filter(Boolean).join("\n");
  const pushWhat = (rows, fresh) => [rows.length ? `zaktualizować czas ${plural(rows.length, "taska", "tasków", "tasków")}` : "", fresh.length ? `utworzyć ${plural(fresh.length, "nowy task", "nowe taski", "nowych tasków")} pod User Story` : ""].filter(Boolean).join(" i ");
  /**
   * Okno przeglądu przed wysyłką: każdy task do wysłania z edytowalnym tytułem i czasem (Completed Work). Zwraca pakiet z poprawkami
   * (sendSec, title, titleChanged) po „Wyślij” albo null po „Anuluj” / Esc. Poprawki nie zmieniają wpisów w aplikacji.
   */
  function reviewPush({ rows, fresh, useTotal, withTitle, now }, label) {
    const items = [...fresh.map((r) => ({ kind: "fresh", r, sec: r.total })), ...rows.map((r) => ({ kind: "row", r, sec: useTotal ? r.comb ?? r.total : r.inRange }))];
    setText("push-info", `${label} · ${plural(items.length, "task", "taski", "tasków")}`);
    $("push-table").innerHTML = `<div class="push-row head"><span>Task</span><span>Tytuł</span><span>Estymata</span><span>Czas (h:mm)</span><span>Azure</span><span></span></div>` + items.map((it, i) => `
      <div class="push-row" data-i="${i}">
        <span class="push-id">${it.kind === "fresh" ? `<span class="badge noid">nowy</span><small title="User Story – rodzic">${esc(storyLabel(it.r.parent))}</small>` : `<span class="entry-wi">#${esc(it.r.wi)}</span>${it.r.parent ? `<small title="User Story – rodzic">${esc(storyLabel(it.r.parent))}</small>` : ""}`}</span>
        <input type="text" data-f="title" value="${esc(it.r.title || "")}" placeholder="Tytuł taska" autocomplete="off" spellcheck="false" ${it.kind === "fresh" ? "required" : ""} />
        <input type="text" data-f="est" class="push-est" value="${it.r.est > 0 ? fmtHM(it.r.est) : ""}" placeholder="h:mm" inputmode="decimal" autocomplete="off" title="Estymata (Original Estimate) – puste = bez estymaty" />
        <input type="text" data-f="time" value="${fmtHM(it.sec)}" placeholder="h:mm" inputmode="decimal" autocomplete="off" />
        <span class="push-azure" title="Completed Work w godzinach dziesiętnych – tak trafi do Azure"><b data-az>${azureH(it.sec)}</b></span>
        <button type="button" class="btn entry-btn delete push-skip" data-skip title="Usuń z wysyłki – task będzie pomijany w kolejnych wysyłkach, aż przywrócisz go ikoną paczki na tasku" aria-label="Usuń task z wysyłki">${ICON.trash}</button>
      </div>`).join("");
    const dlg = $("push-dialog"), form = $("push-form");
    return new Promise((resolve) => {
      // zdarzenie „close” okna przychodzi asynchronicznie – sprzątamy tylko własne uchwyty, żeby spóźnione zamknięcie nie zepsuło kolejnego otwarcia
      let done = false;
      const finish = (ok) => { if (done) return; done = true; if (dlg.onclose === onClose) dlg.onclose = null; if (form.onsubmit === onSubmit) form.onsubmit = null; if ($("push-table").onclick === onSkip) $("push-table").onclick = null; resolve(ok); };
      const onClose = () => finish(null);
      // „Usuń z wysyłki”: task dostaje skipAzure – znika z okna i z kolejnych wysyłek, aż ikona paczki na tasku go przywróci
      const onSkip = (ev) => {
        const b = ev.target.closest("button[data-skip]");
        if (!b) return;
        const rowEl = b.closest(".push-row"), it = items[Number(rowEl.dataset.i)];
        const e = state.backlog[it.kind === "fresh" ? it.r.key : `wi:${it.r.wi}`];
        if (e) { e.skipAzure = true; commit(); }
        it.skipped = true; rowEl.remove();
        const left = items.filter((x) => !x.skipped).length;
        setText("push-info", `${label} · ${plural(left, "task", "taski", "tasków")}`);
        toast(`Task ${it.kind === "fresh" ? `„${it.r.title}”` : `#${it.r.wi}`} pominięty w wysyłkach do Azure – przywrócisz go ikoną paczki na tasku.`);
        if (!left) { finish(null); dlg.close(); }
      };
      const onSubmit = (e) => {
        e.preventDefault();
        const out = { rows: [], fresh: [], useTotal, withTitle, now };
        for (const [i, it] of items.entries()) {
          if (it.skipped) continue;
          const row = $("push-table").querySelector(`.push-row[data-i="${i}"]`), tIn = row.querySelector('[data-f="title"]'), hIn = row.querySelector('[data-f="time"]'), eIn = row.querySelector('[data-f="est"]');
          const title = tIn.value.trim(), hRaw = hIn.value.trim(), eRaw = eIn.value.trim(), h = hRaw ? parseHours(hRaw) : 0, est = eRaw ? parseHours(eRaw) : 0;
          eIn.classList.toggle("invalid", est === null || est < 0);
          if (est === null || est < 0) { eIn.focus(); return; }
          tIn.classList.toggle("invalid", it.kind === "fresh" && !title); hIn.classList.toggle("invalid", h === null || h < 0);
          if (it.kind === "fresh" && !title) { tIn.focus(); return; }
          if (h === null || h < 0) { hIn.focus(); return; }
          // pole nietknięte → dokładne sekundy (h:mm w oknie to tylko zaokrąglony podgląd – inaczej do Azure szło do 30 s mniej lub więcej); poprawione → wpisana wartość
          const sendSec = hRaw === fmtHM(it.sec) ? Math.round(it.sec) : Math.round(h * H);
          const estSec = it.r.est > 0 && eRaw === fmtHM(it.r.est) ? Math.round(it.r.est) : Math.round(est * H); // 0 = bez estymaty (Original Estimate nie jest wysyłany; Remaining Work – nigdy)
          if (it.kind === "fresh") out.fresh.push({ ...it.r, title, sendSec, est: estSec });
          else out.rows.push({ ...it.r, title: title || it.r.title, titleChanged: !!title && title !== (it.r.title || ""), sendSec, est: estSec });
        }
        finish(out); dlg.close();
      };
      dlg.onclose = onClose; form.onsubmit = onSubmit; $("push-table").onclick = onSkip;
      dlg.showModal();
      $("push-table").querySelector('input[data-f="title"]')?.focus();
    });
  }
  on("push-cancel", "click", () => $("push-dialog").close());
  on("push-table", "input", (e) => { // podgląd wartości dziesiętnej przy zmianie czasu
    if (e.target.dataset.f !== "time") return;
    const h = e.target.value.trim() ? parseHours(e.target.value) : 0, az = e.target.closest(".push-row").querySelector("[data-az]");
    e.target.classList.toggle("invalid", h === null || h < 0); if (h !== null && h >= 0) az.textContent = azureH(Math.round(h * H));
  });
  let pushBusy = false;
  /** Synchronizacja na żądanie (belka, historyjka, pojedynczy task): wszystkie dni, Completed Work = suma; wynik w belce. */
  async function pushNow(filter, label) {
    if (pushBusy) return;
    const cfg = azureCfg();
    if (!cfg) return;
    const pend = azurePending(); // tylko niezsynchronizowane (w zawężeniu z filtra)
    const pack = azureRows({ days: daysWithEntries(), useTotal: true, withTitle: false, filter: (k) => pend.has(k) && (!filter || filter(k)) });
    if (!pack.rows.length && !pack.fresh.length) { sprintStatus(`${label}: wszystko już zsynchronizowane – nic do wysłania.`); return; }
    const reviewed = await reviewPush(pack, label); // okno przeglądu – tytuł i czas do poprawy; „Wyślij” wysyła, „Anuluj” przerywa
    if (!reviewed) return;
    pushBusy = true; $("azure-push").disabled = true; sprintStatus("Wysyłanie do Azure…");
    try {
      const res = await pushToAzure(cfg, reviewed);
      sprintStatus(`${label}: ${res.done.length ? plural(res.done.length, "wysłany task", "wysłane taski", "wysłanych tasków") : ""}${res.errors.length ? `${res.done.length ? ", " : ""}${plural(res.errors.length, "błąd", "błędy", "błędów")}` : ""}`, res.errors.length ? "error" : "");
      if (res.errors.length) toast(pushSummary(res), "error");
    } finally { pushBusy = false; $("azure-push").disabled = false; }
  }
  on("azure-push", "click", () => pushNow(null, "wszystkie taski"));
  on("export-azure", "click", () => {
    const { rows, fresh, useTotal, withTitle, tag } = azureExportRows();
    if (!rows.length && !fresh.length) { alert("W wybranym zakresie nie ma zadań z numerem Task (Azure) ani nowych tasków pod User Story."); return; }
    const all = [...rows, ...fresh], anyEst = all.some((r) => r.est > 0), title = withTitle || fresh.length > 0;
    const CRLF = String.fromCharCode(13, 10), DQ = String.fromCharCode(34);
    const quote = (v) => (typeof v === "string" && v !== "" && !/^[0-9.]+$/.test(v) ? DQ + v.split(DQ).join(DQ + DQ) + DQ : String(v)); // tekst w cudzysłowie (przecinki, cudzysłowy w tytule)
    // Remaining Work: organizacja nie pozwala go wypełniać, ale przy tworzeniu taska Azure wymaga niepustej wartości –
    // dlatego plik z nowymi taskami ma kolumnę Remaining Work z 0 tylko w ich wierszach; przy samej aktualizacji kolumny nie ma
    const estCells = (r) => (anyEst ? (r.est > 0 ? [fmtAzure(r.est)] : [""]) : []);
    if (fresh.length) {
      /*
       * Import Azure Boards nie przyjmuje pustej komórki w kolumnie „Parent” („Parent link cannot be empty”), a istniejące taski
       * często nie mają znanego rodzica. Dlatego plik z nowymi taskami ma oficjalny format drzewa: wiersz historyjki z „Title 1”
       * (z jej ID – Azure jej nie tworzy, tylko wskazuje rodzica), a pod nim nowe taski z „Title 2” i pustym ID. Istniejące taski idą
       * na górze jako osobne wiersze „Title 1” – aktualizacja Completed Work jak dotąd.
       */
      // „Reason” jest wymagany przy przejściu w stan Closed (Agile: domyślny powód zamknięcia taska = „Completed”)
      const header = ["ID", "Work Item Type", "Title 1", "Title 2", "Area Path", "Iteration Path", "Assigned To", "State", "Reason", "Completed Work", ...(anyEst ? ["Original Estimate"] : []), "Remaining Work"];
      const blank = (n) => Array(n).fill("");
      const lines = [header, ...rows.map((r) => [r.wi, "Task", r.title || `Zadanie #${r.wi}`, "", "", "", "", "", "", fmtAzure(useTotal ? r.comb ?? r.total : r.inRange), ...estCells(r), ""])];
      const groups = new Map();
      for (const r of fresh) { if (!groups.has(r.parent)) groups.set(r.parent, []); groups.get(r.parent).push(r); }
      for (const [storyId, kids] of groups) {
        const s = state.stories[storyId] || { id: storyId, title: `User Story #${storyId}` };
        // wiersz rodzica: tylko ID, typ i tytuł – pozostałe pola puste, więc historyjka się nie zmienia
        lines.push([storyId, s.kind || "User Story", s.title, "", ...blank(5), "", ...(anyEst ? [""] : []), ""]);
        // nowy task: Remaining Work = 0 (wymagane niepuste przy tworzeniu; nic nie szacujemy)
        for (const r of kids) lines.push(["", "Task", "", r.title, r.area || "", r.iteration || "", r.assigned || "", r.closed ? "Closed" : "", r.closed ? "Completed" : "", fmtAzure(r.total), ...estCells(r), "0"]);
      }
      const csv = lines.map((l) => l.map(quote).join(",")).join(CRLF) + CRLF;
      downloadFile(`azure-boards-import-${tag}.csv`, "\uFEFF" + csv, "text/csv;charset=utf-8");
      return;
    }
    const withParent = fresh.length > 0, withArea = fresh.some((r) => r.area), withIter = fresh.some((r) => r.iteration);
    const withAssigned = fresh.some((r) => r.assigned), withState = fresh.some((r) => r.closed); // tylko dla nowych tasków; istniejące – puste = bez zmian
    const header = ["ID", "Work Item Type", ...(title ? ["Title"] : []), ...(withParent ? ["Parent"] : []), ...(withArea ? ["Area Path"] : []), ...(withIter ? ["Iteration Path"] : []),
      ...(withAssigned ? ["Assigned To"] : []), ...(withState ? ["State", "Reason"] : []),
      "Completed Work", ...(anyEst ? ["Original Estimate"] : [])];
    const lines = [header, ...all.map((r) => {
      const completed = r.wi ? (useTotal ? r.comb ?? r.total : r.inRange) : r.total;
      return [r.wi, "Task", ...(title ? [r.title || `Zadanie #${r.wi}`] : []), ...(withParent ? [r.parent || ""] : []), ...(withArea ? [r.area || ""] : []), ...(withIter ? [r.iteration || ""] : []),
        ...(withAssigned ? [r.wi ? "" : r.assigned || ""] : []), ...(withState ? (!r.wi && r.closed ? ["Closed", "Completed"] : ["", ""]) : []),
        fmtAzure(completed), ...estCells(r)];
    })];
    const csv = lines.map((l) => l.map(quote).join(",")).join(CRLF) + CRLF;
    downloadFile(`azure-boards-import-${tag}.csv`, "﻿" + csv, "text/csv;charset=utf-8");
  });

  /**
   * „Wyślij do Azure” (SSO, REST) – to samo, co zrobiłby import pliku CSV: istniejące taski dostają Completed Work (suma albo czas
   * z zakresu – jak w opcji wyżej) i estymatę; nowe taski pod User Story powstają w Azure (przypisane do Ciebie, z czasem),
   * a aplikacja od razu nadaje im numer – wpisy i lista zadań przechodzą na „wi:<numer>”.
   */
  on("export-azure-push", "click", async () => {
    const cfg = azureCfg();
    if (!cfg) return;
    const pack = azureExportRows();
    if (!pack.rows.length && !pack.fresh.length) { alert("W wybranym zakresie nie ma zadań z numerem Task (Azure) ani nowych tasków pod User Story."); return; }
    const reviewed = await reviewPush(pack, "eksport");
    if (!reviewed) return;
    const btn = $("export-azure-push"), st = $("export-azure-status");
    btn.disabled = true; st.hidden = false; st.className = "muted small azure-status"; st.textContent = "Wysyłanie…";
    try {
      const res = await pushToAzure(cfg, reviewed);
      st.className = `small azure-status${res.errors.length ? " error" : " muted"}`;
      st.textContent = pushSummary(res);
    } finally { btn.disabled = false; }
  });

  on("import-json", "change", async () => {
    const input = $("import-json"), file = input.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed.days || typeof parsed.days !== "object") throw new Error("Brak danych dni w pliku.");
      if (!confirm("Zaimportować dane? Bieżące dane zostaną zastąpione.")) return;
      state = normalize(parsed);
      closeStaleDays();
      renderSettings();
      commit();
    } catch (err) {
      alert("Nie udało się zaimportować pliku: " + err.message);
    } finally {
      input.value = "";
    }
  });

  on("clear-day", "click", () => {
    if (!todayDay() || !confirm(`Usunąć wszystkie wpisy z dnia ${fmtDatePl(today())}?`)) return;
    delete state.days[today()];
    commit();
    $("settings-dialog").close();
  });

  // Ctrl+Shift+S – zatrzymaj bieżące zadanie
  document.addEventListener("keydown", (e) => { if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); stopTask(); } });

  // ---------- Motyw ----------
  on("theme-toggle", "click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("liczmiczas.theme", next); } catch { /* tryb prywatny */ }
  });

  syncBacklog(); // rejestr zadań z dni zapisanych przed wprowadzeniem listy

  // ---------- Start ----------
  closeStaleDays();
  save();
  renderSettings();
  try { $("story-mine").checked = localStorage.getItem("liczmiczas.storyMine") === "1"; } catch { /* tryb prywatny */ } // „Tylko moje” (zakładka UserStory) – zapamiętane
  render();
  renderSprintBar();
  $("f-mine").checked = true; // „Moje UserStory” – zawsze domyślnie włączone
  if (safeCfg()) loadSprints({ quiet: true }).then((ok) => ok && syncSprint()); // bez ustawień – bez prób; błędy tylko w belce
  setInterval(tick, 1000);
  setInterval(renderAzurePending, 30000);
})();
