// Zrzuty ekranu LiczMiCzas v2 (kopia z MOCK = true) na danych demo. Użycie: node shoot.js <katalog-aplikacji> <katalog-wyjściowy>
const http = require("http"), fs = require("fs"), path = require("path");
const puppeteer = require("puppeteer-core");
const { state, NOW } = require("./demo-data");
const [APP, OUT] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });

const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
const server = http.createServer((req, res) => {
  const p = path.join(APP, decodeURIComponent(req.url.split("?")[0]) === "/" ? "app.html" : decodeURIComponent(req.url.split("?")[0]));
  fs.readFile(p, (err, buf) => { if (err) { res.writeHead(404); res.end(); return; } res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" }); res.end(buf); });
}).listen(0);
const URL_ = `http://127.0.0.1:${server.address().port}/app.html`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args: ["--lang=pl-PL", "--window-size=1500,1000"] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 1000, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.log("PAGE ERROR:", e.message));
  await page.evaluateOnNewDocument((now, seed) => {
    const Real = Date, off = now - Real.now();
    class FakeDate extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } }
    window.Date = FakeDate;
    if (!localStorage.getItem("liczmiczas.seeded")) {
      localStorage.setItem("liczmiczas.v2", seed);
      localStorage.setItem("liczmiczas.seeded", "1");
      localStorage.setItem("liczmiczas.mainTab", "tasks");
    }
  }, NOW, JSON.stringify(state));

  const shot = async (name, target, { pad = 0, extraBottom = 0 } = {}) => {
    try {
      await page.evaluate(() => { const t = document.getElementById("toasts"); if (t) t.innerHTML = ""; });
      const file = path.join(OUT, name + ".png");
      if (!target) { await page.screenshot({ path: file }); }
      else {
        const el = typeof target === "string" ? await page.$(target) : target;
        if (!el) throw new Error("brak elementu " + target);
        // przyklejona górna belka nie może zasłaniać fragmentu strony
        await page.evaluate(() => { const st = document.createElement("style"); st.id = "shot-style"; st.textContent = ".topbar{position:static!important}"; document.head.append(st); });
        await el.evaluate((e) => e.scrollIntoView({ block: "start" }));
        await sleep(150);
        const b = await el.boundingBox();
        if (!b) throw new Error("element niewidoczny");
        const [sx, sy] = await page.evaluate(() => [window.scrollX, window.scrollY]); // clip liczy się od początku dokumentu
        await page.screenshot({ path: file, captureBeyondViewport: true, clip: { x: Math.max(0, b.x + sx - pad), y: Math.max(0, b.y + sy - pad), width: b.width + 2 * pad, height: b.height + 2 * pad + extraBottom } });
        await page.evaluate(() => document.getElementById("shot-style")?.remove());
      }
      console.log("ok", name);
    } catch (e) { console.log("FAIL", name, e.message); }
  };
  const click = async (sel) => { await page.click(sel); await sleep(400); };
  const esc = async () => { await page.keyboard.press("Escape"); await sleep(300); };
  const closeDialogs = () => page.evaluate(() => document.querySelectorAll("dialog[open]").forEach((d) => d.close()));
  const panelOf = (sel) => page.evaluateHandle((s) => document.querySelector(s).closest(".panel"), sel);

  await page.goto(URL_, { waitUntil: "networkidle0" });
  await sleep(2500); // MOCK: sprinty, User Story i taski z „Azure”

  // 1. okienko auto-zapisu na starcie
  await shot("01-autozapis-start", "#autosave-dialog", { pad: 0 });
  await click("#autosave-later");

  // 2. widok główny – zakładka Taski
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot("02-widok-glowny");
  await page.setViewport({ width: 1500, height: 2600 });
  await sleep(300);
  await page.screenshot({ path: path.join(OUT, "02b-widok-glowny-caly.png"), fullPage: false });
  await page.setViewport({ width: 1500, height: 1000 });
  await sleep(300);

  // 3. górna belka
  await shot("03-gorna-belka", "header.topbar");

  // 4. formularz Zadanie – zwykły, z podpowiedziami
  await shot("04-formularz", "#new-task-panel");
  await page.type("#f-title", "par");
  await sleep(500);
  await shot("04b-formularz-podpowiedzi", "#new-task-panel", { extraBottom: 170 });
  await page.evaluate(() => { document.getElementById("f-title").value = ""; document.getElementById("f-title").dispatchEvent(new Event("input", { bubbles: true })); document.activeElement.blur(); });
  await sleep(300);
  // estymata od–do
  await click('button[data-est="f-est"]');
  await shot("05-estymata-od-do", ".est-pop", { pad: 4 });
  await esc(); await page.mouse.click(5, 990); await sleep(200);
  // Wskaż User Story
  await page.evaluate(() => document.getElementById("f-story-on").click()); await sleep(400);
  await page.click("#f-story"); await sleep(500);
  await shot("06-formularz-user-story", "#new-task-panel", { extraBottom: 200 });
  await page.mouse.click(5, 990); await sleep(200);
  await page.evaluate(() => document.getElementById("f-story-on").click()); await sleep(400);
  // Określ czas trwania
  await page.evaluate(() => document.getElementById("f-manual").click()); await sleep(400);
  await page.type("#f-title", "Przegląd kodu – import");
  await page.type("#f-from", "07:00"); await page.type("#f-to", "07:45");
  await page.mouse.click(5, 990); await sleep(300);
  await shot("07-formularz-czas-trwania", "#new-task-panel");
  await page.evaluate(() => document.getElementById("f-clear").click()); await sleep(300);
  await page.click('button[data-clock="f-from"]').catch(() => {});

  // 8. oś czasu – karty z rozwiniętymi szczegółami
  await page.evaluate(() => { document.querySelectorAll(".pop").forEach((p) => p.remove()); });
  await page.evaluate(() => { const b = document.querySelectorAll('#timeline button[data-act="details"]'); [0, 1].forEach((i) => b[i]?.click()); });
  await sleep(400);
  await shot("08-os-czasu", await panelOf("#timeline"));
  const first = await page.$("#timeline li.entry.running") || await page.$("#timeline li.entry");
  await shot("09-karta-wpisu", first, { pad: 6 });
  const brk = await page.$("#timeline li.entry.break");
  if (brk) await shot("10-karta-przerwy", brk, { pad: 6 });

  // 11. edycja wpisu
  await page.evaluate(() => document.querySelector('#timeline li.entry:not(.break) button[data-act="edit"]').click()); await sleep(500);
  await shot("11-edycja-wpisu", "#edit-dialog");
  await closeDialogs(); await sleep(200);
  // 12. przypisz Task do przerwy
  await page.evaluate(() => document.querySelector('#timeline button[data-act="convert"]').click()); await sleep(500);
  await shot("12-przypisz-task", "#convert-dialog");
  await closeDialogs(); await sleep(200);
  // 13. edycja zdarzenia
  await page.evaluate(() => document.querySelector("#timeline button[data-ev]").click()); await sleep(400);
  await shot("13-edycja-zdarzenia", "#event-dialog");
  await closeDialogs(); await sleep(200);

  // 14. panel Dzień pracy, Aktywność, wykres dnia
  await shot("14-dzien-pracy", ".panel.workday");
  await shot("15-aktywnosc", ".panel.activity");
  await page.evaluate(() => document.getElementById("day-chart-open").click()); await sleep(800);
  await shot("16-wykres-dnia", "#day-chart-dialog");
  await closeDialogs(); await sleep(200);

  // 17. podsumowanie dnia, miesiąca, bilans
  await shot("17-podsumowanie-dnia", await panelOf("#summary-view"));
  await page.evaluate(() => document.querySelector("[data-month-toggle]")?.click()); await sleep(400);
  await shot("18-podsumowanie-miesiaca", await panelOf("#month-view"));
  await page.evaluate(() => document.querySelector('#bal-period [data-p="month"]').click()); await sleep(400);
  await shot("19-bilans-miesiac", await panelOf("#bal-view"));
  await page.evaluate(() => document.querySelector('#bal-period [data-p="week"]').click()); await sleep(400);
  await shot("19b-bilans-tydzien", await panelOf("#bal-view"));
  await page.evaluate(() => document.querySelector('#bal-period [data-p="quarter"]').click()); await sleep(400);
  await shot("19c-bilans-kwartal", await panelOf("#bal-view"));
  await page.evaluate(() => document.querySelector('#bal-period [data-p="week"]').click()); await sleep(300);

  // 20. zakładka UserStory
  await page.evaluate(() => window.scrollTo(0, 0));
  await click("#mtab-stories"); await sleep(600);
  await page.evaluate(() => { document.querySelectorAll('#story-timeline button[data-act="details"]').forEach((b, i) => i < 3 && b.click()); });
  await sleep(400);
  await shot("20-userstory", await panelOf("#story-timeline"));
  const card = await page.$('#story-timeline li.story-card[data-story="701"]');
  if (card) await shot("21-kafel-user-story", card, { pad: 4 });
  const skipped = await page.evaluateHandle(() => document.querySelector("#story-timeline button.skip-az")?.closest("li.story-card"));
  if (skipped && (await skipped.evaluate((e) => !!e))) await shot("22-task-pominiety", skipped, { pad: 4 });
  await page.evaluate(() => { document.getElementById("story-mine").click(); }); await sleep(500);
  await shot("20b-userstory-tylko-moje", await panelOf("#story-timeline"));
  await page.evaluate(() => { document.getElementById("story-mine").click(); }); await sleep(300);
  await click("#mtab-tasks"); await sleep(400);

  // 23. okno przeglądu wysyłki do Azure
  await page.evaluate(() => window.scrollTo(0, 0));
  await click("#azure-push"); await sleep(600);
  await shot("23-wysylka-przeglad", "#push-dialog");
  await closeDialogs(); await sleep(300);

  // 24. eksport
  await page.evaluate(() => document.getElementById("export-open").click()); await sleep(500);
  await shot("24-eksport", "#export-dialog");
  await closeDialogs(); await sleep(200);

  // 25. ustawienia (wysoki widok, żeby okno zmieściło się w całości)
  await page.setViewport({ width: 1500, height: 2200 }); await sleep(300);
  await page.evaluate(() => document.getElementById("settings-open").click()); await sleep(500);
  await shot("25-ustawienia", "#settings-dialog");
  await closeDialogs();
  await page.setViewport({ width: 1500, height: 1000 }); await sleep(300);

  // 26. belka braku połączenia z Azure (pokazana ręcznie – w MOCK połączenie zawsze jest)
  await page.evaluate(() => { window.scrollTo(0, 0); document.getElementById("azure-bar").hidden = false; });
  await sleep(200);
  await page.screenshot({ path: path.join(OUT, "26-brak-polaczenia.png"), clip: { x: 0, y: 0, width: 1500, height: 80 } }); console.log("ok 26");
  await page.evaluate(() => { document.getElementById("azure-bar").hidden = true; });

  // 27. motyw jasny
  await click("#theme-toggle"); await sleep(400);
  await shot("27-motyw-jasny");
  await click("#theme-toggle");

  await browser.close(); server.close();
})().catch((e) => { console.error(e); process.exit(1); });
