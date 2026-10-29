# Narzędzia do dokumentacji

Generują zrzuty ekranu (`../img`) i plik `../INSTRUKCJA.pdf` z `../INSTRUKCJA.md`. Wymagają Node.js i Chrome.

```
cd docs/tools
npm init -y && npm i puppeteer-core@23 marked@14
```

1. **Zrzuty** – skopiuj folder wtyczki do katalogu tymczasowego, w kopii ustaw `const MOCK = true;` w `azure.js`
   (dane demo bez Azure), potem:
   `node shoot.js <katalog-kopii-wtyczki> ../img` (w `demo-data.js` są dane demo: październik 2026, „teraz” = 28.10 13:40).
2. **PDF** – `node build-pdf.js ..` (czyta `INSTRUKCJA.md`, zapisuje `INSTRUKCJA.pdf`).
3. **DOCX** – `node build-docx.js ..` (czyta `INSTRUKCJA.md`, zapisuje `INSTRUKCJA.docx`; wymaga pakietu `docx`: `npm i docx@9`).
