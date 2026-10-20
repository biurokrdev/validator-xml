namespace Mass.AddressWindow.Rules.Labels;

/// <summary>
/// Jak wiersze i kolumny obrazu z PDF leżą na stronie. Obraz może być zapisany odwrócony albo obrócony i dopiero
/// macierz w PDF ustawia go prosto; bez tej korekty góra obrazu w pikselach nie jest górą na stronie.
/// </summary>
internal readonly record struct ImageOrientation(bool SwapAxes, bool FlipX, bool FlipY)
{
    public static ImageOrientation Upright { get; } = new(false, false, false);

    // Corners on the page (mm, y down) of the image's first pixel (top-left of the samples), the end of its first
    // row and the start of its last row.
    public static ImageOrientation From((double X, double Y) firstPixel, (double X, double Y) endOfFirstRow, (double X, double Y) startOfLastRow)
    {
        var (ux, uy) = (endOfFirstRow.X - firstPixel.X, endOfFirstRow.Y - firstPixel.Y);
        var (vx, vy) = (startOfLastRow.X - firstPixel.X, startOfLastRow.Y - firstPixel.Y);
        return Math.Abs(uy) > Math.Abs(ux)
            ? new ImageOrientation(true, vx < 0, uy < 0)
            : new ImageOrientation(false, ux < 0, vy < 0);
    }

    // Returns the image as seen on the page: row 0 at the top, column 0 at the left.
    public GrayImage Apply(GrayImage source)
    {
        if (this == Upright)
        {
            return source;
        }

        var (width, height) = SwapAxes ? (source.Height, source.Width) : (source.Width, source.Height);
        var pixels = new byte[width * height];
        for (var y = 0; y < height; y++)
        {
            for (var x = 0; x < width; x++)
            {
                var px = FlipX ? width - 1 - x : x;
                var py = FlipY ? height - 1 - y : y;
                var (sx, sy) = SwapAxes ? (py, px) : (px, py);
                pixels[y * width + x] = source.Pixels[sy * source.Width + sx];
            }
        }

        return new GrayImage(width, height, pixels);
    }
}
