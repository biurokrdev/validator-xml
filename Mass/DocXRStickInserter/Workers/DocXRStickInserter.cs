using System;
using Mass.RLabel;
using Microsoft.Extensions.Logging;
using Newtonsoft.Json;

namespace CommonDocXDataBinder.DocX.Workers
{
    /// <summary>
    /// Generuje nalepkę „R” listu poleconego (czerwona litera R, kod kreskowy GS1-128 / Code 128, numer pod kodem)
    /// i osadza ją jako obraz PNG w miejscu formantu o podanym tagu.
    /// </summary>
    [JsonObject]
    public class DocXRStickInserter : DocXConditionalWorker
    {
        [JsonProperty("tag")]
        public string Tag { get; set; }

        [JsonProperty("property-path")]
        public string PropertyPath { get; set; }

        [JsonProperty("property-expression")]
        public string PropertyExpression { get; set; }

        /* możliwe opcje:
            auto           - krajowy, gdy numer ma same cyfry; zagraniczny, gdy ma litery
            domestic       - krajowy, GS1 SSCC, 20 cyfr (np. 00759007731512000621)
            international  - zagraniczny, UPU S10, 13 znaków (np. RR473124829PL) */
        [JsonProperty("mail-type")]
        public string MailType { get; set; } = "auto";

        // Wymiar nalepki na papierze. 48×12 mm mieści się w oknie nadawcy koperty C65 (najwyżej 49×13 mm).
        [JsonProperty("label-width-mm")]
        public double LabelWidthMm { get; set; } = 48;

        [JsonProperty("label-height-mm")]
        public double LabelHeightMm { get; set; } = 12;

        // Rozdzielczość grafiki; zapisywana w PNG. Przy 600 DPI najwęższa kreska kodu ma kilka pikseli.
        [JsonProperty("dpi")]
        public int Dpi { get; set; } = 600;

        // Rozmiar obrazu przekazywany do CommonUtilities.AddImage, w tych samych jednostkach co w DocXBarcodeInserter.
        // 0 = wyliczony z label-width-mm / label-height-mm przy 96 DPI.
        [JsonProperty("width")]
        public int Width { get; set; }

        [JsonProperty("height")]
        public int Height { get; set; }

        [JsonProperty("validate-check-digit")]
        public bool ValidateCheckDigit { get; set; } = true;

        [JsonProperty("draw-border")]
        public bool DrawBorder { get; set; }

        public DocXRStickInserter(ILogger logger) : base(logger)
        {
        }

        public override void Run(DocXWorkerContext ctx)
        {
            logger.LogInformation("DocxWorker: {WorkerName}", nameof(DocXRStickInserter));
            try
            {
                if (!base.IsValid(ctx))
                {
                    return;
                }

                string number = null;
                if (!string.IsNullOrWhiteSpace(this.PropertyPath))
                    number = ctx.JModel.SelectToken(this.PropertyPath)?.ToString();
                else if (!string.IsNullOrWhiteSpace(this.PropertyExpression))
                    number = ctx.GetExpressionValue<string>(this.PropertyExpression);

                if (string.IsNullOrWhiteSpace(number))
                {
                    logger.LogWarning("Worker {WorkerName}: brak numeru nadawczego w modelu (tag {Tag}), nalepka nie została wstawiona.",
                        nameof(DocXRStickInserter), Tag);
                    return;
                }

                var label = new RegisteredLabelRenderer().Render(new RegisteredLabelRequest
                {
                    Number = number,
                    Type = ResolveMailType(number),
                    WidthMm = LabelWidthMm,
                    HeightMm = LabelHeightMm,
                    Dpi = Dpi,
                    DrawBorder = DrawBorder,
                    ValidateCheckDigit = ValidateCheckDigit,
                });

                var width = Width > 0 ? Width : MmToPx96(LabelWidthMm);
                var height = Height > 0 ? Height : MmToPx96(LabelHeightMm);

                CommonUtilities.AddImage(ctx.WordDoc, label.Base64, Tag, width, height);
                logger.LogInformation("Worker {WorkerName}: wstawiono nalepkę {Number} w tag {Tag}.",
                    nameof(DocXRStickInserter), label.HumanReadableNumber, Tag);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Worker {WorkerName} exception message: {Message}", nameof(DocXRStickInserter), ex.Message);
            }
        }

        private Mass.RLabel.MailType ResolveMailType(string number)
        {
            if (string.Equals(MailType, "domestic", StringComparison.OrdinalIgnoreCase))
                return Mass.RLabel.MailType.Domestic;
            if (string.Equals(MailType, "international", StringComparison.OrdinalIgnoreCase))
                return Mass.RLabel.MailType.International;

            foreach (var c in number)
            {
                if (char.IsLetter(c))
                    return Mass.RLabel.MailType.International;
            }

            return Mass.RLabel.MailType.Domestic;
        }

        private static int MmToPx96(double mm) => (int)Math.Round(mm / 25.4 * 96);
    }
}
