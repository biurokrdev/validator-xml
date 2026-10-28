/* LiczMiCzas v2 – dostęp do Azure DevOps (Boards) przez REST API.
 * Logowanie: sesja przeglądarki (SSO / Microsoft Entra ID). Wtyczka ma uprawnienie do adresów Azure DevOps, więc zapytania idą
 * z ciasteczkami zalogowanego użytkownika – bez hasła i bez tokenu. Dane trafiają wyłącznie do wskazanej organizacji. */
const Azure = (() => {
  // TRYB TESTOWY: true = żadnych zapytań do Azure, wtyczka dostaje przykładowe sprinty, User Story i taski (wysyłka tylko udaje).
  // Produkcja: ustaw false (albo usuń blok Mock na końcu pliku).
  const MOCK = false;
  const API = "api-version=7.1";
  const STORY_TYPES = ["User Story", "Product Backlog Item"];
  const CLOSED_STATES = ["Closed", "Done", "Removed"];
  const F = {
    title: "System.Title", state: "System.State", type: "System.WorkItemType", project: "System.TeamProject", area: "System.AreaPath",
    iteration: "System.IterationPath", parent: "System.Parent", assigned: "System.AssignedTo", reason: "System.Reason",
    est: "Microsoft.VSTS.Scheduling.OriginalEstimate", remaining: "Microsoft.VSTS.Scheduling.RemainingWork", completed: "Microsoft.VSTS.Scheduling.CompletedWork",
    sp: "Microsoft.VSTS.Scheduling.StoryPoints", effort: "Microsoft.VSTS.Scheduling.Effort", tags: "System.Tags",
  };
  /** „a; b; c” z pola System.Tags → ["a", "b", "c"]. */
  const tagList = (v) => String(v || "").split(";").map((t) => t.trim()).filter(Boolean);
  const round2 = (h) => Math.round(h * 100) / 100;

  /** Adres organizacji → { base, org, project }. Przyjmuje dev.azure.com/org[/projekt/...] i org.visualstudio.com[/projekt/...]. */
  function parseOrgUrl(input) {
    let s = String(input || "").trim();
    if (!s) throw new Error("Podaj adres organizacji Azure DevOps (Ustawienia → Azure DevOps).");
    if (!/^https?:\/\//i.test(s)) s = "https://" + s;
    let u;
    try { u = new URL(s); } catch { throw new Error("Adres Azure DevOps w ustawieniach nie jest poprawnym adresem."); }
    if (u.protocol !== "https:") throw new Error("Adres Azure DevOps musi zaczynać się od https://.");
    const host = u.hostname.toLowerCase();
    const parts = u.pathname.split("/").filter(Boolean).map((p) => decodeURIComponent(p));
    const projectFrom = (p) => (p && !p.startsWith("_") ? p : ""); // „_boards”, „_workitems”… to nie projekt
    if (host === "dev.azure.com") {
      if (!parts[0] || parts[0].startsWith("_")) throw new Error("W adresie brakuje nazwy organizacji, np. https://dev.azure.com/moja-organizacja.");
      return { base: `https://dev.azure.com/${encodeURIComponent(parts[0])}`, org: parts[0], project: projectFrom(parts[1]) };
    }
    const m = host.match(/^([a-z0-9][a-z0-9-]*)\.visualstudio\.com$/);
    if (m) return { base: `https://${host}`, org: m[1], project: projectFrom(parts[0]) };
    throw new Error("To nie wygląda na adres Azure DevOps (https://dev.azure.com/organizacja albo https://organizacja.visualstudio.com).");
  }
  /** Ustawienia aplikacji → konfiguracja zapytań; null, gdy adres nie jest ustawiony. */
  function configFrom(settings) {
    if (!(settings.orgUrl || "").trim()) return null;
    const p = parseOrgUrl(settings.orgUrl);
    return { base: p.base, project: (settings.azureProject || "").trim() || p.project, team: (settings.azureTeam || "").trim() };
  }

  class AuthError extends Error {}
  const authError = () => new AuthError("Brak dostępu do Azure DevOps – zaloguj się do niego w tej przeglądarce (SSO) i spróbuj ponownie.");

  /** Zapytanie do REST API z sesją przeglądarki. */
  async function call(cfg, path, body, contentType = "application/json", method = body ? "POST" : "GET") {
    const headers = { Accept: "application/json", "X-TFS-FedAuthRedirect": "Suppress" }; // bez przekierowania na stronę logowania – 401 zamiast HTML
    if (body) headers["Content-Type"] = contentType;
    let res;
    try {
      res = await fetch(cfg.base + path, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: "include" });
    } catch {
      throw new Error("Nie udało się połączyć z Azure DevOps – sprawdź adres organizacji w ustawieniach i połączenie z siecią.");
    }
    if (res.status === 401 || res.status === 203) throw authError();
    if (!(res.headers.get("content-type") || "").includes("json")) throw authError(); // strona logowania zamiast danych
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      if (res.status === 404) throw new Error("Nie znaleziono organizacji albo projektu – sprawdź ustawienia.");
      throw new Error(`Azure DevOps: ${res.status} ${data?.message || res.statusText || ""}`.trim());
    }
    return data;
  }
  const wiqlText = (s) => String(s).replace(/'/g, "''");
  const inList = (arr) => arr.map((t) => `'${t}'`).join(", ");

  /** Szczegóły work itemów (po 200 na zapytanie – limit API); bez listy pól = wszystkie pola. */
  async function fetchItems(cfg, ids, fields) {
    const out = [];
    for (let i = 0; i < ids.length; i += 200) {
      const data = await call(cfg, `/_apis/wit/workitems?ids=${ids.slice(i, i + 200).join(",")}${fields ? `&fields=${fields.join(",")}` : ""}&${API}`);
      out.push(...(data?.value || []));
    }
    return out;
  }
  async function queryIds(cfg, where) {
    const scope = cfg.project ? ` AND [System.TeamProject] = '${wiqlText(cfg.project)}'` : "";
    const wiql = await call(cfg, `/_apis/wit/wiql?$top=200&${API}`, { query: `SELECT [System.Id] FROM WorkItems WHERE ${where}${scope} ORDER BY [System.ChangedDate] DESC` });
    return (wiql?.workItems || []).map((w) => w.id).slice(0, 200);
  }
  const itemUrl = (cfg, project, id) => `${cfg.base}/${encodeURIComponent(project)}/_workitems/edit/${id}`;

  /** Zalogowany użytkownik (konto, np. e-mail – do „Assigned To” nowych tasków) – z connectionData. */
  async function me(cfg) {
    const d = await call(cfg, `/_apis/connectionData`);
    const u = d?.authenticatedUser || {};
    return { account: u.properties?.Account?.$value || "", name: u.providerDisplayName || u.customDisplayName || "" };
  }

  /** Sprinty (iteracje) zespołu – domyślny zespół projektu albo zespół z ustawień. Wymaga projektu. */
  async function iterations(cfg) {
    if (!cfg.project) throw new Error("Wpisz projekt w ustawieniach (Azure DevOps) – sprinty należą do zespołu w projekcie.");
    const team = cfg.team ? `/${encodeURIComponent(cfg.team)}` : "";
    const d = await call(cfg, `/${encodeURIComponent(cfg.project)}${team}/_apis/work/teamsettings/iterations?${API}`);
    return (d?.value || []).map((it) => ({ id: it.id, name: it.name || "", path: it.path || "", timeFrame: it.attributes?.timeFrame || "",
      start: it.attributes?.startDate || "", finish: it.attributes?.finishDate || "" }));
  }
  const person = (v) => (v && typeof v === "object" ? v.uniqueName || v.displayName || "" : v || "");
  const mapStory = (cfg, it) => {
    const f = it.fields || {}, project = f[F.project] || cfg.project || "";
    return { id: it.id, title: f[F.title] || "", state: f[F.state] || "", type: f[F.type] || "User Story", project, area: f[F.area] || "", iteration: f[F.iteration] || "",
      assigned: person(f[F.assigned]), storyPoints: f[F.sp] ?? f[F.effort] ?? null, tags: tagList(f[F.tags]), url: itemUrl(cfg, project, it.id) };
  };
  /** Wszystkie User Story / PBI ze sprintu (bez Removed) – także cudze: pod każdą można założyć task. */
  async function sprintStories(cfg, iterationPath) {
    const ids = await queryIds(cfg, `[System.WorkItemType] IN (${inList(STORY_TYPES)}) AND [System.IterationPath] UNDER '${wiqlText(iterationPath)}' AND [System.State] <> 'Removed'`);
    if (!ids.length) return [];
    const byId = new Map((await fetchItems(cfg, ids)).map((it) => [it.id, it]));
    return ids.map((id) => byId.get(id)).filter(Boolean).map((it) => mapStory(cfg, it));
  }
  /** Historyjki po numerach – rodzice Twoich tasków ze sprintu, które same leżą w innej iteracji (dowolny stan, dowolny właściciel). */
  async function storiesByIds(cfg, ids) {
    if (!ids.length) return [];
    return (await fetchItems(cfg, ids.map(Number))).filter((it) => STORY_TYPES.includes(it.fields?.[F.type])).map((it) => mapStory(cfg, it));
  }
  /** Taski ze sprintu przypisane do mnie (@Me), bez Removed – także zamknięte (sprint mógł się już skończyć). */
  async function sprintTasks(cfg, iterationPath) {
    const ids = await queryIds(cfg, `[System.WorkItemType] = 'Task' AND [System.AssignedTo] = @Me AND [System.IterationPath] UNDER '${wiqlText(iterationPath)}' AND [System.State] <> 'Removed'`);
    if (!ids.length) return [];
    const items = await fetchItems(cfg, ids, ["System.Id", F.title, F.state, F.project, F.parent, F.area, F.iteration, F.assigned, F.est, F.remaining, F.completed, F.tags]);
    const byId = new Map(items.map((it) => [it.id, it]));
    return ids.map((id) => byId.get(id)).filter(Boolean).map((it) => {
      const f = it.fields || {}, project = f[F.project] || cfg.project || "";
      return { id: it.id, title: f[F.title] || "", state: f[F.state] || "", project, area: f[F.area] || "", iteration: f[F.iteration] || "",
        assigned: person(f[F.assigned]), estimateH: f[F.est] ?? null, remainingH: f[F.remaining] ?? null, completedH: f[F.completed] ?? null, parentId: f[F.parent] || null, tags: tagList(f[F.tags]), url: itemUrl(cfg, project, it.id) };
    });
  }

  /** Completed Work wszystkich tasków sprintu (dowolny właściciel, bez Removed) – suma czasu per User Story na kaflu. */
  async function sprintWork(cfg, iterationPath) {
    const ids = await queryIds(cfg, `[System.WorkItemType] = 'Task' AND [System.IterationPath] UNDER '${wiqlText(iterationPath)}' AND [System.State] <> 'Removed'`);
    if (!ids.length) return [];
    return (await fetchItems(cfg, ids, ["System.Id", F.parent, F.completed]))
      .map((it) => ({ id: it.id, parentId: it.fields?.[F.parent] || null, completedH: it.fields?.[F.completed] ?? null }));
  }

  /**
   * Nowy Task pod User Story: tytuł, przypisanie, obszar i iteracja historyjki, estymata (tylko Original Estimate),
   * Completed Work i link rodzic → dziecko (Hierarchy-Reverse). Task zamknięty w aplikacji dostaje potem stan Closed (Agile) /
   * Done (Scrum). Remaining Work: organizacja nie pozwala go wypełniać (w formularzu jest read-only), ale przy tworzeniu bywa
   * wymagane niepuste – dlatego pierwsza próba idzie z 0 (nic nie szacujemy), a gdy Azure odrzuci właśnie przez to pole
   * (reguła read-only działa też na API), druga próba idzie w ogóle bez niego. Przy aktualizacjach pole nie jest nigdy dotykane.
   */
  async function createTask(cfg, story, { title, assignee, estimateH, completedH, closed, active }) {
    const project = story.project || cfg.project;
    if (!project) throw new Error("Nie wiem, w którym projekcie utworzyć task – ustaw projekt w ustawieniach (Azure DevOps).");
    const est = estimateH || 0, done = completedH || 0;
    const opsWith = (remaining) => [
      { op: "add", path: `/fields/${F.title}`, value: title },
      ...(assignee ? [{ op: "add", path: `/fields/${F.assigned}`, value: assignee }] : []),
      ...(story.area ? [{ op: "add", path: `/fields/${F.area}`, value: story.area }] : []),
      ...(story.iteration ? [{ op: "add", path: `/fields/${F.iteration}`, value: story.iteration }] : []),
      ...(est ? [{ op: "add", path: `/fields/${F.est}`, value: round2(est) }] : []),
      ...(remaining ? [{ op: "add", path: `/fields/${F.remaining}`, value: 0 }] : []),
      ...(done ? [{ op: "add", path: `/fields/${F.completed}`, value: round2(done) }] : []),
      { op: "add", path: "/relations/-", value: { rel: "System.LinkTypes.Hierarchy-Reverse", url: `${cfg.base}/_apis/wit/workItems/${story.id}` } },
    ];
    const create = (remaining) => call(cfg, `/${encodeURIComponent(project)}/_apis/wit/workitems/$Task?${API}`, opsWith(remaining), "application/json-patch+json");
    let it;
    try { it = await create(true); } catch (err) {
      if (err instanceof AuthError || !/remaining/i.test(err?.message || "")) throw err;
      it = await create(false); // odrzucone przez Remaining Work (pole read-only) – jeszcze raz bez niego
    }
    // stan: zamknięty w aplikacji → Closed / Done; z naliczonym czasem (w pracy) → Active / In Progress; inaczej zostaje New
    if (closed) await setState(cfg, it.id, "closed"); else if (active) await setState(cfg, it.id, "active");
    return { id: it.id, url: itemUrl(cfg, project, it.id) };
  }

  // Nazwy stanów zależą od procesu (Agile / Scrum / CMMI) – próbujemy po kolei, aż Azure przyjmie; Closed w Agile wymaga powodu
  const STATE_CANDIDATES = { active: [["Active"], ["In Progress"], ["Doing"], ["Committed"]], closed: [["Closed", "Completed"], ["Done"], ["Closed"]] };
  /** Stan elementu (task albo User Story): kind = "active" | "closed". Błąd dopiero, gdy żadna nazwa stanu procesu nie przejdzie. */
  async function setState(cfg, id, kind) {
    let last = null;
    for (const [state, reason] of STATE_CANDIDATES[kind] || []) {
      try {
        await call(cfg, `/_apis/wit/workitems/${id}?${API}`,
          [{ op: "add", path: `/fields/${F.state}`, value: state }, ...(reason ? [{ op: "add", path: `/fields/${F.reason}`, value: reason }] : [])], "application/json-patch+json", "PATCH");
        return state;
      } catch (err) { if (err instanceof AuthError) throw err; last = err; }
    }
    throw last || new Error("Nieznany stan");
  }

  /**
   * Czas istniejącego taska: Completed Work = podana suma (nie przyrost), przy estymacie także Original Estimate.
   * Remaining Work NIE jest tu wysyłane – organizacja nie pozwala go wypełniać (przy tworzeniu idzie wymagane 0).
   * „test /rev” odrzuca zapis, gdy task zmienił się w międzyczasie.
   */
  async function setWork(cfg, taskId, { completedH, estimateH, title }) {
    const it = await call(cfg, `/_apis/wit/workitems/${taskId}?fields=System.Id&${API}`);
    const ops = [
      { op: "test", path: "/rev", value: it.rev },
      { op: "add", path: `/fields/${F.completed}`, value: round2(completedH) },
      ...(estimateH ? [{ op: "add", path: `/fields/${F.est}`, value: round2(estimateH) }] : []),
      ...(title ? [{ op: "add", path: `/fields/${F.title}`, value: title }] : []),
    ];
    await call(cfg, `/_apis/wit/workitems/${taskId}?${API}`, ops, "application/json-patch+json", "PATCH");
  }

  // ---------- Mock: przykładowe dane (bez sieci) – ten sam interfejs co wyżej ----------
  const Mock = (() => {
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const day = (off) => new Date(Date.now() + off * 86400000).toISOString();
    const sprints = [
      { id: "m1", name: "Sprint 21", path: "Projekt\\Sprint 21", timeFrame: "past", start: day(-42), finish: day(-29) },
      { id: "m2", name: "Sprint 22", path: "Projekt\\Sprint 22", timeFrame: "past", start: day(-28), finish: day(-15) },
      { id: "m3", name: "Sprint 23", path: "Projekt\\Sprint 23", timeFrame: "current", start: day(-14), finish: day(-1) },
      { id: "m4", name: "Sprint 24", path: "Projekt\\Sprint 24", timeFrame: "future", start: day(0), finish: day(13) },
    ];
    const us = (id, title, state, sp, iter, assigned, tags = []) => ({ id, title, state, type: "User Story", project: "Projekt", area: "Projekt", iteration: iter, assigned, storyPoints: sp, tags, url: "#" });
    const tk = (id, title, state, est, parentId, iter, tags = []) => ({ id, title, state, project: "Projekt", area: "Projekt", iteration: iter, estimateH: est, remainingH: null, completedH: null, parentId, tags, url: "#" });
    const stories = {
      "Projekt\\Sprint 21": [us(601, "Logowanie SSO w portalu", "Closed", 5, "Projekt\\Sprint 21", "Jan Kowalski")],
      "Projekt\\Sprint 22": [us(611, "Raport miesięczny – eksport XLSX", "Closed", 8, "Projekt\\Sprint 22", "Jan Kowalski"), us(612, "Walidacja XML zamówień", "Active", 3, "Projekt\\Sprint 22", "Anna Nowak")],
      "Projekt\\Sprint 23": [us(701, "Import parametryzacji z pliku", "Active", 8, "Projekt\\Sprint 23", "Jan Kowalski", ["import", "backend"]), us(702, "Powiadomienia e-mail o błędach", "New", 3, "Projekt\\Sprint 23", "Jan Kowalski", ["notyfikacje"]), us(703, "Panel administratora – role", "Active", 5, "Projekt\\Sprint 23", "Anna Nowak", ["admin", "UI"])],
    };
    const tasks = {
      "Projekt\\Sprint 21": [tk(6011, "Konfiguracja Entra ID", "Closed", 4, 601, "Projekt\\Sprint 21")],
      "Projekt\\Sprint 22": [tk(6111, "Generator arkusza", "Closed", 6, 611, "Projekt\\Sprint 22"), tk(6121, "Schemat XSD zamówienia", "Active", 3, 612, "Projekt\\Sprint 22")],
      "Projekt\\Sprint 23": [{ ...tk(7011, "Parser pliku parametrów", "Active", 6, 701, "Projekt\\Sprint 23", ["backend"]), completedH: 1.5 }, tk(7012, "Walidacja i komunikaty błędów", "New", 4, 701, "Projekt\\Sprint 23", ["backend", "walidacja"]), tk(7013, "Testy integracyjne importu", "New", 3, 701, "Projekt\\Sprint 23"), tk(7021, "Szablon wiadomości", "New", 2, 702, "Projekt\\Sprint 23"), tk(6122, "Poprawki po testach walidacji", "Active", 2, 612, "Projekt\\Sprint 23", ["walidacja"])],
    };
    const nextId = () => { let n = 0; try { n = Number(localStorage.getItem("liczmiczas.mockNextId")) || 9001; localStorage.setItem("liczmiczas.mockNextId", String(n + 1)); } catch { n = 9001 + Math.floor(Math.random() * 1000); } return n; };
    return {
      configFrom, AuthError,
      call: async () => { throw new Error("Tryb testowy (MOCK) – bez połączenia z Azure."); },
      me: async () => { await delay(150); return { account: "jan.kowalski@firma.pl", name: "Jan Kowalski" }; },
      iterations: async () => { await delay(250); return sprints.map((x) => ({ ...x })); },
      sprintStories: async (cfg, p) => { await delay(300); return (stories[p] || []).map((x) => ({ ...x })); },
      storiesByIds: async (cfg, ids) => { await delay(150); const all = Object.values(stories).flat(); return ids.map((id) => all.find((s) => String(s.id) === String(id))).filter(Boolean).map((x) => ({ ...x })); },
      sprintTasks: async (cfg, p) => { await delay(300); return (tasks[p] || []).map((x) => ({ ...x, assigned: "Jan Kowalski" })); },
      sprintWork: async (cfg, p) => { await delay(200); const extra = { "Projekt\\Sprint 23": [{ id: 7031, parentId: 703, completedH: 3.5 }, { id: 7032, parentId: 703, completedH: 1.25 }] };
        return [...(tasks[p] || []).map((t) => ({ id: t.id, parentId: t.parentId, completedH: t.completedH ?? (t.state === "Closed" ? t.estimateH : null) })), ...(extra[p] || [])]; },
      createTask: async (cfg, story, { title }) => { await delay(400); const id = nextId(); console.info("[MOCK] createTask", story.id, title, "→ #" + id); return { id, url: "#" }; },
      setWork: async (cfg, id, w) => { await delay(250); console.info("[MOCK] setWork", id, w); },
      setState: async (cfg, id, kind) => { await delay(150); console.info("[MOCK] setState", id, kind); return kind === "closed" ? "Closed" : "Active"; },
    };
  })();

  const Real = { configFrom, me, iterations, sprintStories, storiesByIds, sprintTasks, sprintWork, createTask, setWork, setState, AuthError };
  return MOCK ? Mock : Real;
})();
