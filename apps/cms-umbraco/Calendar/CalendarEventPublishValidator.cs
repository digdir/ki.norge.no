using Umbraco.Cms.Core.Events;
using Umbraco.Cms.Core.Models;
using Umbraco.Cms.Core.Notifications;
using Umbraco.Cms.Core.Services;

namespace KiNorge.Cms.Calendar;

/// <summary>
/// Stops the publish of a kalenderhendelse the calendar cannot show.
/// - A digdirLenke must be the address of an event on digdir.no. The address alone cannot tell an
///   event from a news item, so a new or changed link is looked up on digdir.no. The publish is
///   stopped only when digdir.no answers that it has no such event, not when it does not answer.
/// - Without a digdirLenke, Startdato must be filled in, since an event fetched from digdir.no
///   is the only kind that gets its date elsewhere.
/// Tittel falls back to the node name, and ContentSlugHandler fills the slug.
/// </summary>
public class CalendarEventPublishValidator : INotificationHandler<ContentPublishingNotification>
{
    private const string ExampleLink = "https://www.digdir.no/datadeling/samt-bu-markedsdialog/8557";

    private readonly DigdirEventLookup _lookup;
    private readonly IContentService _contentService;

    public CalendarEventPublishValidator(DigdirEventLookup lookup, IContentService contentService)
    {
        _lookup = lookup;
        _contentService = contentService;
    }

    // Umbraco cancels the whole operation, also when the events are published with their
    // parent, so the message names every event that stops it.
    public void Handle(ContentPublishingNotification notification)
    {
        var checks = notification.PublishedEntities
            .Select(async content => (content.Name, Problem: await ProblemAsync(content)));
        var problems = Task.WhenAll(checks).GetAwaiter().GetResult()
            .Where(p => p.Problem != null)
            .Select(p => $"«{p.Name}»: {p.Problem}")
            .ToList();
        if (problems.Count == 0) return;

        notification.CancelOperation(new EventMessage(
            problems.Count == 1 ? "Kan ikke publisere arrangementet" : "Kan ikke publisere arrangementene",
            string.Join(" ", problems),
            EventMessageType.Error));
    }

    private async Task<string?> ProblemAsync(IContent content)
    {
        if (content.ContentType.Alias != "kalenderhendelse") return null;

        var link = DigdirEvent.Link(content);
        if (link.Length == 0)
        {
            return content.GetValue("startDato") is null or ""
                ? "Fyll ut Startdato, eller lim inn en lenke til arrangementet på digdir.no."
                : null;
        }

        var nodeId = DigdirEvent.NodeId(link);
        if (nodeId == null)
            return $"Lenken til digdir.no må være adressen til et arrangement, f.eks. {ExampleLink}.";

        // Already published with this link, so it was checked then.
        if (link == PublishedLink(content)) return null;

        return await _lookup.CheckAsync(nodeId) == DigdirEventStatus.Missing
            ? "digdir.no har ikke noe arrangement på denne adressen. Lenken må gå til et arrangement, ikke en nyhet eller en annen side."
            : null;
    }

    // The entity being published already carries the new values as its published ones, so the
    // previous link is read from the stored version, which the publish has not written yet.
    private string PublishedLink(IContent content)
    {
        var stored = content.HasIdentity ? _contentService.GetById(content.Key) : null;
        return stored is { Published: true } ? DigdirEvent.Link(stored, published: true) : "";
    }
}
