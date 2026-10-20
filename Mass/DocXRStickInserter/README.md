# DocXRStickInserter

Worker dla `CommonDocXDataBinder`: generuje nalepkę „R” listu poleconego z numeru nadawczego w modelu i wstawia ją jako obraz PNG w miejscu formantu o podanym tagu. Wzorowany na `DocXBarcodeInserter`. Nalepkę rysuje biblioteka `Mass.RLabel` (`Mass/RLabel`).

## Pliki

| Plik | Gdzie w projekcie |
|---|---|
| `Workers/DocXRStickInserter.cs` | `CommonDocXDataBinder/DocX/Workers/` |
| `Db/scripts/InsertDocXRStickInserter_20261018_001.sql` | `D2WebCore/Install/Db/scripts/` |

W `.csproj` projektu z workerami dodaj referencję do `Mass.RLabel` (fonty i SkiaSharp przychodzą razem z nią):

```xml
<ItemGroup>
  <ProjectReference Include="..\..\Mass\RLabel\src\Mass.RLabel\Mass.RLabel.csproj" />
</ItemGroup>
```

`Mass.RLabel` jest pod .NET 8, a `RegisteredLabelRequest` ma właściwości `required`, więc projekt z workerem musi być na .NET 8 i C# 11 lub nowszym.

## Konfiguracja

```json
{ "tag": "NalepkaR", "property-path": "sprawa.przesylka.numerNadawczy" }
```

Pełna lista opcji z opisami jest w skrypcie SQL. Najważniejsze: `mail-type` (`auto` / `domestic` / `international`), `label-width-mm` i `label-height-mm` (domyślnie 48×12 mm, mieści się w oknie nadawcy C65), `dpi` (600), `width` / `height` przekazywane do `CommonUtilities.AddImage` (0 = z wymiaru w mm przy 96 DPI, czyli 181×45).

Brak numeru: ostrzeżenie w logu, nic nie jest wstawiane. Numer o złej budowie albo złej cyfrze kontrolnej: błąd w logu, nic nie jest wstawiane (jak wyjątek w `DocXBarcodeInserter`).
