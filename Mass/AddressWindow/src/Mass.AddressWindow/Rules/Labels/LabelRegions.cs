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
        if (Code128Decoder.RowsWith(image, barcode.Text) is not var (top, bottom))
        {
            return null;
        }

        var (left, right) = BarcodeColumns(image.Row((top + bottom) / 2), barcode.ModulePx);
        if (right < left)
        {
            return null;
        }

        // Rows next to the decodable ones still carry the bars (anti-aliased ends, rows skipped by the scan step).
        var mask = DarkColumns(image.Row((top + bottom) / 2), left, right);
        while (top > 0 && LooksLikeBars(image.Row(top - 1), mask, left, right)) top--;
        while (bottom < image.Height - 1 && LooksLikeBars(image.Row(bottom + 1), mask, left, right)) bottom++;

        return new LabelRegions(new PixelRect(left, top, right, bottom), NumberBelow(image, bottom + 1));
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

    private static bool LooksLikeBars(ReadOnlySpan<byte> row, bool[] mask, int left, int right)
    {
        int matching = 0, total = 0;
        for (var x = left; x <= right; x++)
        {
            var isBar = mask[x - left];
            if (isBar) total++;
            if (isBar && row[x] < Dark) matching++;
        }

        return total > 0 && matching >= total * 0.8;
    }

    // First band of ink below the bars. A band of one or two rows touching the bars is their blurred end, not text.
    private static PixelRect? NumberBelow(GrayImage image, int fromRow)
    {
        var y = fromRow;
        while (y < image.Height)
        {
            while (y < image.Height && !HasInk(image.Row(y))) y++;
            if (y >= image.Height)
            {
                return null;
            }

            int top = y, left = image.Width, right = -1;
            for (; y < image.Height && HasInk(image.Row(y)); y++)
            {
                var row = image.Row(y);
                for (var x = 0; x < row.Length; x++)
                {
                    if (row[x] >= Dark) continue;
                    if (x < left) left = x;
                    if (x > right) right = x;
                }
            }

            var barRemnant = top == fromRow && y - top <= 2;
            if (!barRemnant && right >= left)
            {
                return new PixelRect(left, top, right, y - 1);
            }
        }

        return null;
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
