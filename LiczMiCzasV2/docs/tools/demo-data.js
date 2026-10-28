// Dane demo LiczMiCzas v2 do zrzutów ekranu: październik 2026, „teraz” = śr 28.10.2026 13:40.
let n = 0;
const uid = () => `d${(++n).toString(36)}`;
const at = (date, hhmm) => { const [y, m, d] = date.split("-").map(Number); const [h, mi] = hhmm.split(":").map(Number); return new Date(y, m - 1, d, h, mi, 0).getTime(); };
const addMin = (hhmm, min) => { const [h, m] = hhmm.split(":").map(Number); const t = h * 60 + m + min; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`; };

const T = {
  // bieżący sprint (Sprint 23 w danych MOCK)
  parser: { wi: "7011", title: "Parser pliku parametrów", typeId: "praca", type: "praca", estimateH: 6, parentId: "701" },
  walid: { wi: "7012", title: "Walidacja i komunikaty błędów", typeId: "praca", type: "praca", estimateH: 4, parentId: "701" },
  popr: { wi: "6122", title: "Poprawki po testach walidacji", typeId: "praca", type: "praca", estimateH: 2, parentId: "612" },
  xsd: { wi: "6121", title: "Schemat XSD zamówienia", typeId: "praca", type: "praca", estimateH: 3, parentId: "612" },
  szablon: { wi: "", title: "Szablon HTML powiadomienia", typeId: "praca", type: "praca", estimateH: 2, parentId: "702" },
  // wcześniejsze tygodnie – taski już wysłane do Azure
  arkusz: { wi: "6111", title: "Generator arkusza XLSX", typeId: "praca", type: "praca", estimateH: 16 },
  migracja: { wi: "6201", title: "Migracja słowników do nowej bazy", typeId: "praca", type: "praca", estimateH: 24 },
  biblioteki: { wi: "6202", title: "Aktualizacja bibliotek .NET", typeId: "praca", type: "praca", estimateH: 12 },
  zgloszenia: { wi: "6203", title: "Obsługa zgłoszeń z produkcji", typeId: "wsparcie", type: "praca", estimateH: null },
  risk: { wi: "6204", title: "Przegląd uprawnień – kwartał", typeId: "itrisk", type: "praca", estimateH: 3 },
  // bez numeru Azure
  daily: { wi: "", title: "Daily", typeId: "scrum", type: "org", estimateH: null },
  refine: { wi: "", title: "Refinement backlogu", typeId: "scrum", type: "org", estimateH: null },
  dba: { wi: "", title: "Konsultacja z zespołem DBA", typeId: "praca", type: "praca", estimateH: null },
  lekarz: { wi: "", title: "Lekarz", typeId: "inne", type: "other", estimateH: null },
};

/** blocks: [klucz taska | null (przerwa), minuty, komentarz?]; open = ostatni blok trwa (dzień w toku). */
function makeDay(date, start, blocks, { open = false } = {}) {
  const day = { date, status: open ? "working" : "paused", startedAt: at(date, start), tasks: [], segments: [], events: [] };
  const taskIds = {};
  let cur = start;
  blocks.forEach(([key, min, comment = ""], i) => {
    const s = at(date, cur), endHM = addMin(cur, min), last = i === blocks.length - 1;
    let taskId = null;
    if (key) {
      if (!taskIds[key]) { taskIds[key] = uid(); day.tasks.push({ id: taskIds[key], ...T[key] }); }
      taskId = taskIds[key];
    }
    day.segments.push({ id: uid(), kind: key ? "task" : "break", taskId, start: s, end: open && last ? null : at(date, endHM), comment });
    cur = endHM;
  });
  day.events.push({ id: uid(), type: "start", at: at(date, start) });
  if (!open) day.events.push({ id: uid(), type: "stop", at: at(date, cur) });
  return day;
}

const days = {};
const put = (d) => { days[d.date] = d; };
const pattern = [["arkusz", "migracja", "zgloszenia"], ["migracja", "biblioteki", "dba"], ["biblioteki", "arkusz", "refine"], ["migracja", "zgloszenia", "risk"], ["arkusz", "biblioteki", "zgloszenia"]];
const older = ["2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06", "2026-10-07", "2026-10-08", "2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15",
  "2026-10-16", "2026-10-19", "2026-10-21", "2026-10-22", "2026-10-23"];
older.forEach((date, i) => {
  const [a, b, c] = pattern[i % pattern.length], start = ["07:45", "08:00", "08:10", "07:55", "08:05"][i % 5];
  const v = (i * 7) % 25;
  put(makeDay(date, start, [
    [a, 80 + v], ["daily", 15, i === 0 ? "Daily – status sprintu" : ""], [null, 10], [b, 115 - v], [null, 35, i % 2 ? "obiad" : ""],
    [c, c === "refine" ? 60 : 45], [a, 60 + (i % 3) * 10], [null, 15], [b, 40 + (i % 4) * 10],
  ]));
});
put(makeDay("2026-10-24", "10:00", [["zgloszenia", 70, "Awaria środowiska testowego – restart usług"]])); // sobota → nadgodziny
days["2026-10-09"] = { date: "2026-10-09", status: "paused", startedAt: null, tasks: [], segments: [], events: [], off: "urlop" };
// 20.10 – celowo bez wpisów („brak wpisów” w podsumowaniu miesiąca)
put(makeDay("2026-10-26", "08:00", [
  ["parser", 90, "Szkielet parsera"], ["daily", 15], [null, 10], ["xsd", 90], [null, 30, "obiad"], ["popr", 60], ["zgloszenia", 40], [null, 10], ["refine", 60],
]));
put(makeDay("2026-10-27", "07:30", [
  ["szablon", 60, "Pierwsza wersja szablonu"], ["daily", 15], ["walid", 80], [null, 30, "obiad"], ["lekarz", 60, "Kontrola"],
  ["popr", 75, "Poprawki z code review"], ["migracja", 90], [null, 10], ["dba", 30],
]));
// dziś: dzień w toku, trwa Parser
put(makeDay("2026-10-28", "08:00", [
  ["parser", 90, "Obsługa sekcji [Parametry] i [Mapowania]"], ["daily", 15], [null, 15], ["walid", 80, "Komunikaty z numerem linii"],
  [null, 30, "obiad"], ["dba", 30, "Indeksy na tabeli PARAM"], ["popr", 25], [null, 20], ["parser", 35],
], { open: true }));

// taski spoza bieżącego sprintu są już wysłane do Azure (bez ikony synchronizacji)
const backlog = {};
for (const key of ["arkusz", "migracja", "biblioteki", "zgloszenia", "risk"]) {
  const t = T[key];
  let sec = 0;
  for (const d of Object.values(days)) for (const task of d.tasks.filter((x) => x.wi === t.wi)) for (const s of d.segments.filter((x) => x.taskId === task.id)) sec += (s.end - s.start) / 1000;
  backlog[`wi:${t.wi}`] = { ...t, status: "active", sentSec: sec, sentAt: at("2026-10-23", "16:00"), azureCompletedH: Math.round(sec / 36) / 100 };
}
backlog["wi:6121"] = { ...T.xsd, status: "active", skipAzure: true }; // pominięty w wysyłce (ikona paczki)

const state = {
  settings: { orgUrl: "https://dev.azure.com/firma/Projekt", azureProject: "Projekt", azureTeam: "", sprintPath: "Projekt\\Sprint 23", sprints: [], workHours: 8, breakHours: 2, dayStart: "08:00", dayEnd: "16:00" },
  days, backlog, stories: {},
};
module.exports = { state, NOW: new Date(2026, 9, 28, 13, 40, 0).getTime() };
