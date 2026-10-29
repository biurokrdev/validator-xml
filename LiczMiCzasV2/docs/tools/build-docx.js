// INSTRUKCJA.md → INSTRUKCJA.docx (biblioteka docx). Użycie: node build-docx.js <docs-dir>
const fs = require("fs"), path = require("path");
const { marked } = require("marked");
const D = require("docx");
const DOCS = process.argv[2];
const md = fs.readFileSync(path.join(DOCS, "INSTRUKCJA.md"), "utf8");

const PAGE_W = 11906, PAGE_H = 16838, MARGIN = 1134; // A4, 2 cm (DXA)
const CONTENT_DXA = PAGE_W - 2 * MARGIN; // 9638
const CONTENT_PX = Math.floor(CONTENT_DXA / 1440 * 96); // ~642 px przy 96 dpi
const FONT = "Calibri", MONO = "Consolas";
const unescapeHtml = (s) => String(s).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const slug = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-");
const pngSize = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });

let orderedInstance = 0;
const children = [];
let firstH2 = true;

function image(href, maxW = CONTENT_PX, maxH = 760) {
  const file = path.join(DOCS, href);
  const data = fs.readFileSync(file);
  const { w, h } = pngSize(data);
  const k = Math.min(1, maxW / w, maxH / h);
  return new D.ImageRun({ type: "png", data, transformation: { width: Math.round(w * k), height: Math.round(h * k) } });
}

/** Tokeny inline → tablica TextRun / Hyperlink / ImageRun. */
function inline(tokens, opts = {}, maxImgW = CONTENT_PX) {
  const out = [];
  for (const t of tokens || []) {
    switch (t.type) {
      case "text": if (t.tokens) out.push(...inline(t.tokens, opts, maxImgW)); else out.push(new D.TextRun({ text: unescapeHtml(t.text), ...opts })); break;
      case "escape": out.push(new D.TextRun({ text: unescapeHtml(t.text), ...opts })); break;
      case "strong": out.push(...inline(t.tokens, { ...opts, bold: true }, maxImgW)); break;
      case "em": out.push(...inline(t.tokens, { ...opts, italics: true }, maxImgW)); break;
      case "codespan": out.push(new D.TextRun({ text: unescapeHtml(t.text), font: MONO, size: 19, shading: { type: D.ShadingType.CLEAR, fill: "EDEDED" }, ...opts })); break;
      case "br": out.push(new D.TextRun({ break: 1 })); break;
      case "link": {
        const runs = inline(t.tokens, { ...opts, style: "Hyperlink" }, maxImgW);
        if (t.href.startsWith("#")) out.push(new D.InternalHyperlink({ anchor: t.href.slice(1), children: runs }));
        else out.push(new D.ExternalHyperlink({ link: t.href, children: runs }));
        break;
      }
      case "image": out.push(image(t.href, maxImgW)); break;
      case "html": break;
      default: out.push(new D.TextRun({ text: unescapeHtml(t.raw || ""), ...opts }));
    }
  }
  return out;
}

function paragraphOf(tokens, extra = {}) { return new D.Paragraph({ children: inline(tokens), spacing: { after: 120 }, ...extra }); }

function list(token, level = 0) {
  const instance = token.ordered ? ++orderedInstance : 0;
  for (const item of token.items) {
    let first = true;
    for (const t of item.tokens) {
      if (t.type === "text" || t.type === "paragraph") {
        children.push(new D.Paragraph({
          children: inline(t.tokens), spacing: { after: 60 },
          numbering: first ? { reference: token.ordered ? "numbers" : "bullets", level, instance } : undefined,
          indent: first ? undefined : { left: 720 * (level + 1) },
        }));
        first = false;
      } else if (t.type === "list") list(t, level + 1);
      else if (t.type === "space") { /* nic */ }
    }
  }
}

function table(token) {
  const cols = token.header.length, colW = Math.floor(CONTENT_DXA / cols), widths = Array(cols).fill(colW);
  widths[cols - 1] += CONTENT_DXA - colW * cols;
  const cellImgW = Math.floor(colW / 1440 * 96) - 12;
  const cell = (c, i, head) => new D.TableCell({
    width: { size: widths[i], type: D.WidthType.DXA },
    shading: head ? { type: D.ShadingType.CLEAR, fill: "EFEFEF", color: "auto" } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new D.Paragraph({ children: inline(c.tokens, head ? { bold: true } : {}, cellImgW), spacing: { after: 0 } })],
  });
  children.push(new D.Table({
    width: { size: CONTENT_DXA, type: D.WidthType.DXA }, columnWidths: widths,
    rows: [new D.TableRow({ tableHeader: true, children: token.header.map((c, i) => cell(c, i, true)) }),
      ...token.rows.map((r) => new D.TableRow({ children: r.map((c, i) => cell(c, i, false)) }))],
  }));
  children.push(new D.Paragraph({ spacing: { after: 60 } }));
}

for (const t of marked.lexer(md, { gfm: true })) {
  switch (t.type) {
    case "heading": {
      const text = t.text.replace(/[*_`]/g, "");
      const level = [D.HeadingLevel.TITLE, D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3][t.depth - 1] || D.HeadingLevel.HEADING_3;
      const pageBreak = t.depth === 2 && !firstH2;
      if (t.depth === 2) firstH2 = false;
      children.push(new D.Paragraph({ heading: level, pageBreakBefore: pageBreak, keepNext: true, spacing: { before: t.depth === 1 ? 0 : 240, after: 120 },
        children: [new D.Bookmark({ id: slug(text), children: inline(t.tokens) })] }));
      break;
    }
    case "paragraph": {
      // sam obrazek w akapicie – wyśrodkowany, z odstępem
      if (t.tokens.length === 1 && t.tokens[0].type === "image") children.push(new D.Paragraph({ children: [image(t.tokens[0].href)], alignment: D.AlignmentType.CENTER, spacing: { before: 60, after: 160 }, keepNext: false }));
      else children.push(paragraphOf(t.tokens));
      break;
    }
    case "list": list(t); children.push(new D.Paragraph({ spacing: { after: 60 } })); break;
    case "table": table(t); break;
    case "code": {
      const lines = t.text.split("\n");
      lines.forEach((ln, i) => children.push(new D.Paragraph({
        children: [new D.TextRun({ text: ln || " ", font: MONO, size: 17 })], spacing: { after: 0, line: 240 },
        shading: { type: D.ShadingType.CLEAR, fill: "F1F1F1", color: "auto" }, indent: { left: 200, right: 200 },
        border: i === lines.length - 1 ? { bottom: { style: D.BorderStyle.SINGLE, size: 4, color: "DDDDDD", space: 4 } } : undefined,
      })));
      children.push(new D.Paragraph({ spacing: { after: 120 } }));
      break;
    }
    case "blockquote": {
      for (const p of t.tokens) if (p.type === "paragraph") children.push(new D.Paragraph({
        children: inline(p.tokens), spacing: { after: 120 }, indent: { left: 300, right: 300 },
        shading: { type: D.ShadingType.CLEAR, fill: "EEF4FC", color: "auto" },
        border: { left: { style: D.BorderStyle.SINGLE, size: 18, color: "2F7BD9", space: 8 } },
      }));
      break;
    }
    case "hr": case "space": case "html": break;
    default: children.push(new D.Paragraph({ children: [new D.TextRun(unescapeHtml(t.raw || ""))] }));
  }
}

const bulletLevel = (lvl, text) => ({ level: lvl, format: D.LevelFormat.BULLET, text, alignment: D.AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 * (lvl + 1), hanging: 360 } } } });
const numberLevel = (lvl) => ({ level: lvl, format: D.LevelFormat.DECIMAL, text: `%${lvl + 1}.`, alignment: D.AlignmentType.LEFT, style: { paragraph: { indent: { left: 720 * (lvl + 1), hanging: 360 } } } });

const doc = new D.Document({
  creator: "LiczMiCzas v2", title: "LiczMiCzas v2 – instrukcja użytkownika",
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: "Title", name: "Title", basedOn: "Normal", next: "Normal", run: { size: 44, bold: true, font: FONT, color: "1B1B1B" }, paragraph: { spacing: { after: 200 } } },
      { id: "Heading1", name: "Heading 1", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 30, bold: true, font: FONT, color: "1B1B1B" }, paragraph: { spacing: { before: 240, after: 120 }, outlineLevel: 0 } },
      { id: "Heading2", name: "Heading 2", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 25, bold: true, font: FONT, color: "1B1B1B" }, paragraph: { spacing: { before: 240, after: 100 }, outlineLevel: 1 } },
      { id: "Heading3", name: "Heading 3", basedOn: "Normal", next: "Normal", quickFormat: true, run: { size: 22, bold: true, font: FONT, color: "1B1B1B" }, paragraph: { spacing: { before: 200, after: 80 }, outlineLevel: 2 } },
    ],
    characterStyles: [{ id: "Hyperlink", name: "Hyperlink", run: { color: "1A5FB4", underline: {} } }],
  },
  numbering: { config: [
    { reference: "bullets", levels: [bulletLevel(0, "•"), bulletLevel(1, "–"), bulletLevel(2, "•")] },
    { reference: "numbers", levels: [numberLevel(0), numberLevel(1), numberLevel(2)] },
  ] },
  sections: [{
    properties: { page: { size: { width: PAGE_W, height: PAGE_H }, margin: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN } } },
    headers: { default: new D.Header({ children: [new D.Paragraph({ children: [new D.TextRun({ text: "LiczMiCzas v2 – instrukcja użytkownika", size: 16, color: "777777" })] })] }) },
    footers: { default: new D.Footer({ children: [new D.Paragraph({ alignment: D.AlignmentType.RIGHT, children: [new D.TextRun({ children: [D.PageNumber.CURRENT, " / ", D.PageNumber.TOTAL_PAGES], size: 16, color: "777777" })] })] }) },
    children,
  }],
});

D.Packer.toBuffer(doc).then((buf) => { fs.writeFileSync(path.join(DOCS, "INSTRUKCJA.docx"), buf); console.log("DOCX gotowy,", (buf.length / 1024 / 1024).toFixed(1), "MB"); });
