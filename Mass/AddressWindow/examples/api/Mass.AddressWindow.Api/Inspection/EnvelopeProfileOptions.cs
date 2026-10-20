namespace Mass.AddressWindow.Api.Inspection;

// Which envelope geometry the library uses and whether the business has confirmed its dimensions.
// Until Confirmed is true the result must be presented as a demonstration, not as proof of fit.
public sealed class EnvelopeProfileOptions
{
    public const string Section = "Envelope";

    public string Profile { get; set; } = "C65TwoWindows";

    public bool Confirmed { get; set; }

    public string Note { get; set; } =
        "Profil demonstracyjny: wymiary okienek i założenie o składaniu kartki wymagają potwierdzenia biznesowego.";

    // true: the recipient address is looked for only in text that overlaps the recipient window (a footer address is ignored).
    public bool RecipientOnlyInWindow { get; set; }

    // false: the R label may stick out of the window as long as its printed number is fully visible with part of the bars.
    public bool WholeLabelInWindow { get; set; } = true;

    public EnvelopeLayout Layout => Profile switch
    {
        "C65TwoWindows" => EnvelopeLayouts.C65TwoWindows,
        "C65SingleWindow" => EnvelopeLayouts.C65SingleWindow,
        "Measured229x110SingleWindow" => EnvelopeLayouts.Measured229x110SingleWindow,
        "DlTwoWindowsLeft" => EnvelopeLayouts.DlTwoWindowsLeft,
        "DlSingleWindowDin5008B" => EnvelopeLayouts.DlSingleWindowDin5008B,
        "DlSingleWindowDin5008A" => EnvelopeLayouts.DlSingleWindowDin5008A,
        _ => throw new InvalidOperationException($"Nieznany profil koperty w konfiguracji: „{Profile}”."),
    };
}
