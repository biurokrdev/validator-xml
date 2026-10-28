// INSTRUKCJA.md → HTML → PDF (Chrome headless). Użycie: node build-pdf.js <docs-dir>
const fs = require("fs"), path = require("path"), http = require("http");
const { marked } = require("marked");
const puppeteer = require("puppeteer-core");
const DOCS = process.argv[2];
const md = fs.readFileSync(path.join(DOCS, "INSTRUKCJA.md"), "utf8");

// identyfikatory nagłówków jak w GitHubie, żeby spis treści (#1-instalacja-...) działał w PDF
const slug = (t) => t.toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");
const renderer = new marked.Renderer();
renderer.heading = ({ tokens, depth }) => { const text = renderer.parser.parseInline(tokens); return `<h${depth} id="${slug(text)}">${text}</h${depth}>`; };
const body = marked.parse(md, { renderer, gfm: true });

const html = `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>LiczMiCzas v2 – instrukcja użytkownika</title>
<style>
  @page { size: A4; margin: 18mm 16mm 20mm 16mm; }
  html { font-family: "Segoe UI", Arial, sans-serif; font-size: 10.5pt; line-height: 1.45; color: #1b1b1b; }
  body { margin: 0; }
  h1 { font-size: 22pt; margin: 0 0 10pt; }
  h2 { font-size: 15pt; margin: 0 0 8pt; padding-bottom: 3pt; border-bottom: 1px solid #c8c8c8; page-break-after: avoid; }
  h3 { font-size: 12pt; margin: 14pt 0 6pt; page-break-after: avoid; }
  h2:not(:first-of-type) { page-break-before: always; }
  p, ul, ol, table, pre, blockquote { margin: 0 0 8pt; }
  li { margin-bottom: 2pt; }
  img { display: block; max-width: 100%; max-height: 200mm; height: auto; margin: 6pt auto 10pt; border: 1px solid #d0d0d0; border-radius: 4px; page-break-inside: avoid; }
  table { border-collapse: collapse; width: 100%; font-size: 9.5pt; page-break-inside: auto; }
  th, td { border: 1px solid #c8c8c8; padding: 3pt 6pt; vertical-align: top; text-align: left; }
  th { background: #efefef; }
  tr { page-break-inside: avoid; }
  td img { margin: 0; border: none; max-height: 120mm; }
  code { font-family: Consolas, "Courier New", monospace; font-size: 9pt; background: #f1f1f1; padding: 0 3px; border-radius: 3px; }
  pre { background: #f1f1f1; padding: 6pt 8pt; border-radius: 4px; font-size: 8.5pt; white-space: pre-wrap; page-break-inside: avoid; }
  pre code { background: none; padding: 0; }
  blockquote { margin-left: 0; padding: 4pt 10pt; border-left: 3px solid #2f7bd9; background: #eef4fc; color: #333; page-break-inside: avoid; }
  a { color: #1a5fb4; text-decoration: none; }
  hr { display: none; }
</style></head><body>${body}</body></html>`;
fs.writeFileSync(path.join(DOCS, "INSTRUKCJA.html"), html);

const MIME = { ".html": "text/html; charset=utf-8", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const p = path.join(DOCS, decodeURIComponent(req.url.split("?")[0]));
  fs.readFile(p, (err, buf) => { if (err) { res.writeHead(404); res.end(); return; } res.writeHead(200, { "Content-Type": MIME[path.extname(p)] || "application/octet-stream" }); res.end(buf); });
}).listen(0);

(async () => {
  const browser = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/INSTRUKCJA.html`, { waitUntil: "networkidle0" });
  await page.pdf({
    path: path.join(DOCS, "INSTRUKCJA.pdf"), format: "A4", printBackground: true, preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: `<div style="font-size:8pt;color:#777;width:100%;padding:0 16mm;">LiczMiCzas v2 – instrukcja użytkownika</div>`,
    footerTemplate: `<div style="font-size:8pt;color:#777;width:100%;padding:0 16mm;text-align:right;"><span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
  });
  await browser.close(); server.close();
  fs.unlinkSync(path.join(DOCS, "INSTRUKCJA.html"));
  console.log("PDF gotowy");
})().catch((e) => { console.error(e); process.exit(1); });
