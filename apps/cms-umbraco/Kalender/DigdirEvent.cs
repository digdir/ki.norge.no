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

    private static readonly HashSet<string> Hosts = new(StringComparer.OrdinalIgnoreCase) { "www.digdir.no", "digdir.no" };

    /// <summary>
    /// An https address on digdir.no whose last path segment is the event's node id, the same rule
    /// as digdirNodeId in the frontend. A query or fragment, as from a newsletter link, is allowed.
    /// </summary>
    public static bool IsEventUrl(string link)
    {
        if (!Uri.TryCreate(link.Trim(), UriKind.Absolute, out var uri)) return false;
        if (uri.Scheme != Uri.UriSchemeHttps || !Hosts.Contains(uri.Host)) return false;
        var lastSegment = uri.AbsolutePath.TrimEnd('/').Split('/').Last();
        return lastSegment.Length > 0 && lastSegment.All(char.IsAsciiDigit);
    }
}
