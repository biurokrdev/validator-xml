using Mass.AddressWindow.Rules.Labels;

namespace Mass.AddressWindow.Pdf.Tests;

public class ImageOrientationTests
{
    // Source 3×2:  1 2 3
    //              4 5 6
    private static readonly GrayImage Source = new(3, 2, [1, 2, 3, 4, 5, 6]);

    [Theory]
    // first pixel, end of first row, start of last row (page mm, y down) -> image as seen on the page
    [InlineData(0, 0, 3, 0, 0, 2, 3, new byte[] { 1, 2, 3, 4, 5, 6 })] // upright
    [InlineData(0, 2, 3, 2, 0, 0, 3, new byte[] { 4, 5, 6, 1, 2, 3 })] // stored upside down
    [InlineData(3, 0, 0, 0, 3, 2, 3, new byte[] { 3, 2, 1, 6, 5, 4 })] // mirrored left-right
    [InlineData(3, 2, 0, 2, 3, 0, 3, new byte[] { 6, 5, 4, 3, 2, 1 })] // rotated 180°
    [InlineData(2, 0, 2, 3, 0, 0, 2, new byte[] { 4, 1, 5, 2, 6, 3 })] // rotated 90° clockwise
    public void ImageIsTurnedToPageOrientation(double fx, double fy, double rx, double ry, double lx, double ly, int width, byte[] expected)
    {
        var orientation = ImageOrientation.From((fx, fy), (rx, ry), (lx, ly));

        var page = orientation.Apply(Source);

        Assert.Equal(width, page.Width);
        Assert.Equal(expected, page.Pixels);
    }
}
