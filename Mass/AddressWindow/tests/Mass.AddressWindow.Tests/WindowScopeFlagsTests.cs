using Mass.RLabel;
using SkiaSharp;

namespace Mass.AddressWindow.Pdf.Tests;

// Układ C65: okno adresata x 119–190, y 54–84 mm; okno nadawcy x 28–79, y 64–79 mm, odstęp 1 mm.
public class WindowScopeFlagsTests
{
    private static readonly string[] Recipient = ["Pan Jan Kowalski", "ul. Marszalkowska 142 m. 5", "00-061 Warszawa"];
    private static readonly string[] FooterAddress = ["Urzad Gminy Wolka", "ul. Polna 1", "21-100 Lubartow"];

    private readonly IPdfAddressWindowValidator _validator = new PdfAddressWindowValidator();

    private static byte[] Label(double widthMm, double heightMm) => new RegisteredLabelRenderer().Render(new RegisteredLabelRequest
    {
        Number = "00759007731512000621",
        Type = MailType.Domestic,
        WidthMm = widthMm,
        HeightMm = heightMm,
        Dpi = 600,
    }).Bytes;

    private static MiniPdf Letter(params string[] windowText) => new MiniPdf()
        .Text(25, 25, 11, "Lubartow, 28 wrzesnia 2026 r.")
        .Text(121, 56, 10, windowText)
        .Text(25, 100, 11, "Szanowny Panie,", "tresc pisma w kilku wierszach.")
        .Text(25, 270, 8, FooterAddress);

    private static string[] Codes(WindowCheckResult window) => window.Issues.Select(i => i.Code).ToArray();

    // ------------------------------------------------------------ 1. adres tylko w oknie

    [Fact]
    public void NonAddressTextInWindow_ByDefault_FooterAddressIsTakenAndReportedOutside()
    {
        var result = _validator.Validate(Letter("Pan Jan Kowalski").Build(), WindowMode.Single);

        var window = result.For(WindowRole.Recipient)!;
        Assert.Contains(IssueCodes.AddressOutsideWindow, Codes(window));
        Assert.Equal(FooterAddress, window.Block!.Lines);
    }

    [Fact]
    public void NonAddressTextInWindow_WithWindowOnlySearch_IsJudgedWhereItIs()
    {
        var profile = new ValidationProfile { SearchRecipientOnlyInWindow = true };

        var result = _validator.Validate(Letter("Pan Jan Kowalski").Build(), WindowMode.Single, profile);

        var window = result.For(WindowRole.Recipient)!;
        Assert.DoesNotContain(IssueCodes.AddressOutsideWindow, Codes(window));
        Assert.Contains(IssueCodes.TooFewLines, Codes(window));
        Assert.Equal(["Pan Jan Kowalski"], window.Block!.Lines);
    }

    [Fact]
    public void ExpectedRecipientOnlyInFooter_WithWindowOnlySearch_IsNotFoundInWindow()
    {
        var profile = new ValidationProfile { ExpectedRecipient = FooterAddress, SearchRecipientOnlyInWindow = true };

        var result = _validator.Validate(Letter(Recipient).Build(), WindowMode.Single, profile);

        var window = result.For(WindowRole.Recipient)!;
        Assert.Equal([IssueCodes.AddressNotFound], Codes(window));
        Assert.Contains("okno adresata", window.Issues[0].Message);
    }

    [Fact]
    public void CorrectAddressInWindow_WithWindowOnlySearch_IsValid()
    {
        var profile = new ValidationProfile { ExpectedRecipient = Recipient, SearchRecipientOnlyInWindow = true };

        var result = _validator.Validate(Letter(Recipient).Build(), WindowMode.Single, profile);

        Assert.True(result.IsValid, string.Join("\n", result.Issues));
        Assert.Equal(RecipientMatch.Matched, result.For(WindowRole.Recipient)!.RecipientMatch);
    }

    // ------------------------------------------------------------ 2. nalepka cała albo sam numer

    private static readonly ValidationProfile NumberVisible = new() { LabelRules = new RegisteredLabelRules { RequireWholeLabelInWindow = false } };

    [Fact]
    public void NumberIsLocatedUnderTheBarcode()
    {
        var result = _validator.Validate(Letter(Recipient).Image(29.5, 65.5, 48, 12, Label(48, 12)).Build(), WindowMode.Double);

        var label = result.For(WindowRole.Sender)!.Label!;
        var bars = label.BarcodeBounds!.Value;
        var number = label.NumberBounds!.Value;
        Assert.True(bars.Bottom < number.Top, $"kod {bars}, numer {number}");
        Assert.InRange(number.Top, 65.5 + 12 * 0.6, 77.5);
        Assert.InRange(number.Bottom, 65.5 + 12 * 0.8, 77.5);
        Assert.InRange(bars.Left, 29.5 + 48 * 0.15, 29.5 + 48 * 0.5);
    }

    // A stripe across the middle of the bars must not be taken for the end of the barcode.
    [Fact]
    public void BreakAcrossTheBars_DoesNotMoveTheNumberUp()
    {
        using var bitmap = SKBitmap.Decode(Label(48, 12));
        using (var canvas = new SKCanvas(bitmap))
        using (var white = new SKPaint { Color = SKColors.White })
        {
            canvas.DrawRect(0, bitmap.Height * 0.35f, bitmap.Width, bitmap.Height * 0.05f, white);
            using var ink = new SKPaint { Color = SKColors.Black };
            for (var x = bitmap.Width * 0.3f; x < bitmap.Width * 0.95f; x += 14)
            {
                canvas.DrawRect(x, bitmap.Height * 0.37f, 5, bitmap.Height * 0.01f, ink);
            }
        }

        using var data = SKImage.FromBitmap(bitmap).Encode(SKEncodedImageFormat.Png, 100);
        var result = _validator.Validate(Letter(Recipient).Image(29.5, 65.5, 48, 12, data.ToArray()).Build(), WindowMode.Double, NumberVisible);

        var window = result.For(WindowRole.Sender)!;
        var number = window.Label!.NumberBounds!.Value;
        Assert.InRange(number.Top, 65.5 + 12 * 0.6, 77.5);
        Assert.True(window.IsValid, string.Join(" | ", window.Issues));
    }

    // Only the top of the bars decodes; below them run bars that cannot be read. They must not count as the number.
    [Fact]
    public void UndecodableLowerBars_AreNotTakenForTheNumber()
    {
        using var bitmap = SKBitmap.Decode(Label(48, 12));
        using (var canvas = new SKCanvas(bitmap))
        using (var white = new SKPaint { Color = SKColors.White })
        using (var ink = new SKPaint { Color = SKColors.Black })
        {
            float top = bitmap.Height * 0.3f, height = bitmap.Height * 0.455f;
            canvas.DrawRect(bitmap.Width * 0.25f, top, bitmap.Width * 0.75f, height, white);
            for (var x = bitmap.Width * 0.28f; x < bitmap.Width * 0.97f; x += 9)
            {
                canvas.DrawRect(x, top, 4, height, ink);
            }
        }

        using var data = SKImage.FromBitmap(bitmap).Encode(SKEncodedImageFormat.Png, 100);
        var result = _validator.Validate(Letter(Recipient).Image(29.5, 65.5, 48, 12, data.ToArray()).Build(), WindowMode.Double, NumberVisible);

        var number = result.For(WindowRole.Sender)!.Label!.NumberBounds!.Value;
        Assert.InRange(number.Top, 65.5 + 12 * 0.75, 77.5);
    }

    // Samples stored bottom row first and flipped back by the PDF matrix: the page looks normal, the pixels do not.
    [Fact]
    public void LabelStoredUpsideDownInPdf_IsReadInPageOrientation()
    {
        var pdf = Letter(Recipient).Image(29.5, 65.5, 48, 12, Label(48, 12), flipVertical: true).Build();

        var result = _validator.Validate(pdf, WindowMode.Double, NumberVisible);

        var label = result.For(WindowRole.Sender)!.Label!;
        Assert.InRange(label.NumberBounds!.Value.Top, 65.5 + 12 * 0.6, 77.5);
        Assert.InRange(label.BarcodeBounds!.Value.Top, 65.5, 67);
        Assert.True(result.IsValid, string.Join(" | ", result.Issues));
    }

    // The label image holds only the R and the bars; the number under it is PDF text. The image starts 9 mm above
    // the window, the printed number is inside it.
    [Fact]
    public void NumberPrintedAsPdfText_IsTakenFromTheTextLayer()
    {
        using var bitmap = SKBitmap.Decode(new RegisteredLabelRenderer().Render(new RegisteredLabelRequest
        {
            Number = "00359007730000329208",
            Type = MailType.Domestic,
            WidthMm = 52.7,
            HeightMm = 19.1,
            Dpi = 600,
        }).Bytes);
        using (var canvas = new SKCanvas(bitmap))
        using (var white = new SKPaint { Color = SKColors.White })
        {
            canvas.DrawRect(0, bitmap.Height * 0.76f, bitmap.Width, bitmap.Height, white);
        }

        using var data = SKImage.FromBitmap(bitmap).Encode(SKEncodedImageFormat.Png, 100);
        var pdf = Letter(Recipient)
            .Image(24, 55, 52.7, 15, data.ToArray())
            .Text(36, 71, 9, "(00) 3 5900773 0 00032920 8")
            .Build();

        var strict = _validator.Validate(pdf, WindowMode.Double).For(WindowRole.Sender)!;
        var relaxed = _validator.Validate(pdf, WindowMode.Double, NumberVisible).For(WindowRole.Sender)!;

        Assert.Equal(ValidationOutcome.Invalid, strict.Outcome);
        Assert.True(relaxed.Outcome == ValidationOutcome.Valid, string.Join(" | ", relaxed.Issues) + $" | numer {relaxed.Label!.NumberBounds}");
        Assert.InRange(relaxed.Label!.NumberBounds!.Value.Top, 70, 72);
        Assert.DoesNotContain(IssueCodes.OtherTextInWindow, Codes(relaxed));
    }

    // The bars are typed with a barcode font: a text line of the same digits, as tall as the bars, sits over the
    // image. The printed number is the small line under it, not that tall one.
    [Fact]
    public void BarcodeFontTextOverTheBars_IsNotTakenForTheNumber()
    {
        using var bitmap = SKBitmap.Decode(new RegisteredLabelRenderer().Render(new RegisteredLabelRequest
        {
            Number = "00359007730000329208",
            Type = MailType.Domestic,
            WidthMm = 52.7,
            HeightMm = 19.1,
            Dpi = 600,
        }).Bytes);
        using (var canvas = new SKCanvas(bitmap))
        using (var white = new SKPaint { Color = SKColors.White })
        {
            canvas.DrawRect(0, bitmap.Height * 0.76f, bitmap.Width, bitmap.Height, white);
        }

        using var data = SKImage.FromBitmap(bitmap).Encode(SKEncodedImageFormat.Png, 100);
        // Condensed to the width of the bars (a barcode font is tall and narrow), so the line stays inside the label.
        var pdf = Letter(Recipient)
            .Image(24, 55, 52.7, 15, data.ToArray())
            .Text(36, 55, 40, 24, "00359007730000329208")
            .Text(36, 71, 9, "(00) 3 5900773 0 00032920 8")
            .Build();

        var relaxed = _validator.Validate(pdf, WindowMode.Double, NumberVisible).For(WindowRole.Sender)!;

        Assert.True(relaxed.Outcome == ValidationOutcome.Valid, string.Join(" | ", relaxed.Issues) + $" | numer {relaxed.Label!.NumberBounds}");
        Assert.InRange(relaxed.Label!.NumberBounds!.Value.Top, 70, 72);
        Assert.DoesNotContain(IssueCodes.OtherTextInWindow, Codes(relaxed));
    }

    [Fact]
    public void OversizedLabel_WithNumberInWindow_IsTooLargeByDefault_ButAcceptedWhenOnlyNumberMustFit()
    {
        // 58×22 mm is larger than the window allows (49×13); the bars start above it, the printed number sits inside.
        var pdf = Letter(Recipient).Image(24.5, 56, 58, 22, Label(58, 22)).Build();

        var strict = _validator.Validate(pdf, WindowMode.Double).For(WindowRole.Sender)!;
        var relaxed = _validator.Validate(pdf, WindowMode.Double, NumberVisible).For(WindowRole.Sender)!;

        Assert.Contains(IssueCodes.LabelTooLarge, Codes(strict));
        Assert.True(relaxed.Outcome == ValidationOutcome.Valid, string.Join(" | ", relaxed.Issues));
        Assert.Contains(relaxed.Issues, i => i.Code == IssueCodes.LabelPartiallyVisible && i.Severity == IssueSeverity.Info);
        Assert.False(relaxed.Overflow.Any);
    }

    [Fact]
    public void OversizedLabel_WithNumberBelowWindow_IsInvalidEvenWhenOnlyNumberMustFit()
    {
        var pdf = Letter(Recipient).Image(21, 59, 65, 25, Label(65, 25)).Build();

        var window = _validator.Validate(pdf, WindowMode.Double, NumberVisible).For(WindowRole.Sender)!;

        Assert.Equal(ValidationOutcome.Invalid, window.Outcome);
        Assert.Contains(IssueCodes.LabelNumberOutsideWindow, Codes(window));
        Assert.True(window.Overflow.BottomMm > 0);
    }

    [Fact]
    public void StandardLabel_NumberWiderThanWindow_IsReportedWithOverflow()
    {
        // The printed number of a 65×25 mm label is about 52 mm wide, wider than the 51 mm window.
        var pdf = Letter(Recipient).Image(21, 53, 65, 25, Label(65, 25)).Build();

        var window = _validator.Validate(pdf, WindowMode.Double, NumberVisible).For(WindowRole.Sender)!;

        Assert.Contains(IssueCodes.LabelNumberOutsideWindow, Codes(window));
        Assert.DoesNotContain(IssueCodes.LabelPartiallyVisible, Codes(window));
    }

    [Fact]
    public void LabelInsideWindow_IsValidInBothModes()
    {
        var pdf = Letter(Recipient).Image(29.5, 65.5, 48, 12, Label(48, 12)).Build();

        Assert.True(_validator.Validate(pdf, WindowMode.Double).IsValid);
        var relaxed = _validator.Validate(pdf, WindowMode.Double, NumberVisible);
        Assert.True(relaxed.IsValid, string.Join("\n", relaxed.Issues));
        Assert.DoesNotContain(IssueCodes.LabelPartiallyVisible, Codes(relaxed.For(WindowRole.Sender)!));
    }
}
