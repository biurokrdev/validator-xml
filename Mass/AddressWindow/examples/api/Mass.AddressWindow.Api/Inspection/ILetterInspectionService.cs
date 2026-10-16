using Mass.AddressWindow.Api.Contracts;

namespace Mass.AddressWindow.Api.Inspection;

// Application service behind the controller: one method per variant, each ending in the same inspection.
public interface ILetterInspectionService
{
    Task<LetterInspectionResponse> InspectUploadedAsync(
        string? fileName, byte[] content, EnvelopeType envelope, bool includePreview, CancellationToken cancellationToken);

    Task<LetterInspectionResponse> InspectOrderedAsync(
        EnvelopeType envelope, IEnumerable<string>? recipientLines, string? registeredNumber, string? source, bool includePreview, CancellationToken cancellationToken);

    Task<LetterInspectionResponse> InspectFormAsync(EnvelopeType envelope, string? formId, bool includePreview, CancellationToken cancellationToken);
}
