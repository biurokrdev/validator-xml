using Mass.AddressWindow.Pdf.Text;

namespace Mass.AddressWindow.Rules.Labels;

/// <summary>
/// Numer nadawczy wydrukowany przy nalepce jako tekst PDF, a nie jako część obrazu (częste, gdy generator wstawia kod
/// jako grafikę, a numer pod nim zwykłym tekstem). Rozpoznawany po cyfrach zgodnych z numerem odczytanym z kodu.
/// </summary>
internal sealed record PrintedNumber(RectangleMm Bounds, IReadOnlySet<TextBlock> Blocks)
{
    private const double SearchMarginMm = 3;
    private const int MinMatchedChars = 8;

    public static PrintedNumber? Find(IReadOnlyList<TextBlock> texts, string number, RectangleMm labelBounds)
    {
        var area = labelBounds.Deflate(-SearchMarginMm);
        var pieces = texts
            .SelectMany(block => block.Lines.Select(line => (Block: block, Line: line, Chars: Normalize(line.Text))))
            .Where(p => p.Line.Bounds.IntersectionArea(area) > 0 && p.Chars.Length > 0 && number.Contains(p.Chars, StringComparison.Ordinal))
            .ToList();

        // The longest fragment of the number is the printed number; pieces on the same baseline (a check digit set
        // apart, "(00)" in a smaller font) belong to it.
        var main = pieces.OrderByDescending(p => p.Chars.Length).FirstOrDefault();
        if (main.Line is null || main.Chars.Length < Math.Min(MinMatchedChars, number.Length))
        {
            return null;
        }

        var sameLine = pieces.Where(p => VerticalOverlap(p.Line.Bounds, main.Line.Bounds) >= 0.5).ToList();
        var bounds = sameLine.Select(p => p.Line.Bounds).Aggregate((a, b) => a.Union(b));
        return new PrintedNumber(bounds, sameLine.Select(p => p.Block).ToHashSet());
    }

    private static string Normalize(string text) =>
        new(text.ToUpperInvariant().Where(c => c is >= 'A' and <= 'Z' or >= '0' and <= '9').ToArray());

    private static double VerticalOverlap(RectangleMm a, RectangleMm b)
    {
        var overlap = Math.Min(a.Bottom, b.Bottom) - Math.Max(a.Top, b.Top);
        return overlap <= 0 ? 0 : overlap / Math.Min(a.Height, b.Height);
    }
}
