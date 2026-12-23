using Umbraco.Cms.Core.Events;
using Umbraco.Cms.Core.Models;
using Umbraco.Cms.Core.Notifications;

namespace KiNorge.Cms.Calendar;

/// <summary>
/// Stops the publish of a kalenderhendelse the calendar cannot show.
/// - A digdirLenke must be an https address on digdir.no ending in a node id. Whether digdir.no
///   has an event with that id is not asked here: this runs inside Umbraco's write lock on the
///   content tree, which every save and publish waits for. The frontend leaves out an event
///   digdir.no does not have.
/// - Without a digdirLenke, Startdato must be filled in, since an event fetched from digdir.no
///   is the only kind that gets its date elsewhere.
/// Tittel falls back to the node name, and ContentSlugHandler fills the slug.
/// </summary>
public class CalendarEventPublishValidator : INotificationHandler<ContentPublishingNotification>
{
    private const string ExampleLink = "https://www.digdir.no/datadeling/samt-bu-markedsdialog/8557";

    // Umbraco cancels the whole operation, also when the events are published with their
    // parent, so the message names every event that stops it.
    public void Handle(ContentPublishingNotification notification)
    {
        var problems = notification.PublishedEntities
            .Select(content => (content.Name, Problem: Problem(content)))
            .Where(p => p.Problem != null)
            .Select(p => $"«{p.Name}»: {p.Problem}")
            .ToList();
        if (problems.Count == 0) return;

        notification.CancelOperation(new EventMessage(
            problems.Count == 1 ? "Kan ikke publisere arrangementet" : "Kan ikke publisere arrangementene",
            string.Join(" ", problems),
            EventMessageType.Error));
    }

    private static string? Problem(IContent content)
    {
        if (content.ContentType.Alias != "kalenderhendelse") return null;

        var link = DigdirEvent.Link(content);
        if (link.Length == 0)
        {
            return content.GetValue("startDato") is null or ""
                ? "Fyll ut Startdato, eller lim inn en lenke til arrangementet på digdir.no."
                : null;
        }

        return DigdirEvent.NodeId(link) == null
            ? $"Lenken til digdir.no må være adressen til et arrangement, f.eks. {ExampleLink}."
            : null;
    }
}
