namespace Mass.AddressWindow.Rules.Labels;

/// <summary>Prostokąt w pikselach obrazu; prawa i dolna krawędź włącznie.</summary>
internal readonly record struct PixelRect(int Left, int Top, int Right, int Bottom)
{
    public RectangleMm OnPage(RectangleMm imageBounds, int widthPx, int heightPx)
    {
        var sx = imageBounds.Width / widthPx;
        var sy = imageBounds.Height / heightPx;
        return new RectangleMm(imageBounds.Left + Left * sx, imageBounds.Top + Top * sy, (Right - Left + 1) * sx, (Bottom - Top + 1) * sy);
    }
}

/// <summary>Gdzie na obrazie nalepki są kreski kodu i wydrukowany pod nimi numer.</summary>
internal sealed record LabelRegions(PixelRect Barcode, PixelRect? Number);

/// <summary>
/// Ustala położenie kodu i numeru na obrazie nalepki R: wiersze z czytelnym kodem wyznaczają kod, a pierwszy pas
/// tekstu pod nim to numer (tak jest na nalepce Poczty Polskiej i z generatora Mass.RLabel).
/// </summary>
internal static class LabelRegionLocator
{
    private const byte Dark = 128;

    public static LabelRegions? Locate(GrayImage image, Code128Reading barcode)
    {
        if (Code128Decoder.RowsWith(image, barcode.Text) is not var (top, bottom, sample))
        {
            return null;
        }

        var (left, right) = BarcodeColumns(image.Row(sample), barcode.ModulePx);
        if (right < left)
        {
            return null;
        }

        // The bars may continue past the decodable rows and even past a break across them (a printed stripe, a text
        // overlay), so the barcode ends at the last row that still carries the bar pattern, not at the first gap.
        var mask = DarkColumns(image.Row(sample), left, right);
        for (var y = top - 1; y >= 0; y--)
        {
            if (LooksLikeBars(image.Row(y), mask, left, right)) top = y;
        }

        for (var y = bottom + 1; y < image.Height; y++)
        {
            if (LooksLikeBars(image.Row(y), mask, left, right)) bottom = y;
        }

        return new LabelRegions(new PixelRect(left, top, right, bottom), NumberAtBottom(image, mask, left, right, bottom));
    }

    // The barcode is the largest cluster of dark runs whose gaps are narrower than the quiet zone; this leaves out
    // the red R and anything else beside the code.
    private static (int Left, int Right) BarcodeColumns(ReadOnlySpan<byte> row, double modulePx)
    {
        var maxGap = Math.Max(3, (int)Math.Round(modulePx * 6));
        (int Left, int Right, int Runs) best = (0, -1, 0), current = (0, -1, 0);
        var lastDark = -1;
        for (var x = 0; x < row.Length; x++)
        {
            if (row[x] >= Dark)
            {
                continue;
            }

            var newRun = x == 0 || row[x - 1] >= Dark;
            if (lastDark < 0 || x - lastDark > maxGap)
            {
                if (current.Runs > best.Runs) best = current;
                current = (x, x, 0);
            }

            current = (current.Left, x, current.Runs + (newRun ? 1 : 0));
            lastDark = x;
        }

        return current.Runs > best.Runs ? (current.Left, current.Right) : (best.Left, best.Right);
    }

    private static bool[] DarkColumns(ReadOnlySpan<byte> row, int left, int right)
    {
        var mask = new bool[right - left + 1];
        for (var x = left; x <= right; x++) mask[x - left] = row[x] < Dark;
        return mask;
    }

    private static bool LooksLikeBars(ReadOnlySpan<byte> row, bool[] mask, int left, int right, double share = 0.8)
    {
        int matching = 0, total = 0;
        for (var x = left; x <= right; x++)
        {
            var isBar = mask[x - left];
            if (isBar) total++;
            if (isBar && row[x] < Dark) matching++;
        }

        return total > 0 && matching >= total * share;
    }

    // The printed number is the lowest band of ink: walk up from the bottom edge of the image, skip blank rows, then
    // take ink rows until a blank row or a row that carries the bars. Walking up instead of down from the bars keeps
    // the result right even when only part of the bars could be decoded or a stripe runs across them.
    private static PixelRect? NumberAtBottom(GrayImage image, bool[] mask, int barLeft, int barRight, int barBottom)
    {
        var y = image.Height - 1;
        while (y > barBottom && !HasInk(image.Row(y))) y--;
        if (y <= barBottom)
        {
            return null;
        }

        int bottom = y, left = image.Width, right = -1;
        for (; y > barBottom; y--)
        {
            var row = image.Row(y);
            if (!HasInk(row) || LooksLikeBars(row, mask, barLeft, barRight, 0.6))
            {
                break;
            }

            for (var x = 0; x < row.Length; x++)
            {
                if (row[x] >= Dark) continue;
                if (x < left) left = x;
                if (x > right) right = x;
            }
        }

        return right < left ? null : new PixelRect(left, y + 1, right, bottom);
    }

    private static bool HasInk(ReadOnlySpan<byte> row)
    {
        foreach (var p in row)
        {
            if (p < Dark) return true;
        }

        return false;
    }
}
