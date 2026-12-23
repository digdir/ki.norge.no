using Umbraco.Cms.Core.Models;

namespace KiNorge.Cms.Kalender;

/// <summary>
/// A kalenderhendelse that points to an event on digdir.no. The frontend fetches its details
/// from digdir.no and links the card there, so it has no page of its own on ki.norge.no.
/// </summary>
public static class DigdirEvent
{
    public const string LinkAlias = "digdirLenke";

    public static bool Is(IContent content) =>
        content.ContentType.Alias == "kalenderhendelse"
        && content.HasProperty(LinkAlias)
        && !string.IsNullOrWhiteSpace(content.GetValue<string>(LinkAlias));
}
