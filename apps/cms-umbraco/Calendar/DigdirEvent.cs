using Umbraco.Cms.Core.Models;

namespace KiNorge.Cms.Calendar;

/// <summary>
/// A kalenderhendelse whose digdirLenke is the address of an event on digdir.no. The frontend
/// fetches its details from digdir.no and links the card there, so it has no page of its own on
/// ki.norge.no. Same rule as digdirEventLink in the frontend.
/// </summary>
public static class DigdirEvent
{
    public const string LinkAlias = "digdirLenke";

    private static readonly HashSet<string> Hosts = new(StringComparer.OrdinalIgnoreCase) { "www.digdir.no", "digdir.no" };

    public static bool Is(IContent content) =>
        content.ContentType.Alias == "kalenderhendelse" && NodeId(Link(content)) != null;

    /// <summary>The trimmed digdirLenke, or "" when the content has none.</summary>
    public static string Link(IContent content, bool published = false) =>
        content.HasProperty(LinkAlias)
            ? content.GetValue<string>(LinkAlias, published: published)?.Trim() ?? ""
            : "";

    /// <summary>
    /// The node id at the end of an https address on digdir.no, or null if the link is not one.
    /// A query or fragment, as from a newsletter link, is allowed. Same rule as digdirNodeId in the frontend.
    /// </summary>
    public static string? NodeId(string link)
    {
        if (!Uri.TryCreate(link, UriKind.Absolute, out var uri)) return null;
        if (uri.Scheme != Uri.UriSchemeHttps || !Hosts.Contains(uri.Host)) return null;
        var lastSegment = uri.AbsolutePath.TrimEnd('/').Split('/').Last();
        return lastSegment.Length > 0 && lastSegment.All(char.IsAsciiDigit) ? lastSegment : null;
    }
}
