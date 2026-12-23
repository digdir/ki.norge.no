using System.Text.RegularExpressions;
using Umbraco.Cms.Core.Events;
using Umbraco.Cms.Core.Models;
using Umbraco.Cms.Core.Notifications;

namespace KiNorge.Cms.Kalender;

/// <summary>
/// Stops the publish of a kalenderhendelse the calendar cannot show. Startdato is optional,
/// because an event fetched from digdir.no gets its date from there, so without a digdir.no
/// link it must be filled in. The link must end in the event's node id, which the frontend
/// looks the event up by. Tittel falls back to the node name, and ContentSlugHandler fills the slug.
/// </summary>
public class KalenderhendelsePublishValidator : INotificationHandler<ContentPublishingNotification>
{
    private static readonly Regex DigdirEventUrl = new(
        @"^https://(www\.)?digdir\.no/(.+/)?\d+/?$", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    public void Handle(ContentPublishingNotification notification)
    {
        foreach (var content in notification.PublishedEntities)
        {
            var problem = Problem(content);
            if (problem == null) continue;

            notification.CancelOperation(new EventMessage(
                "Kan ikke publisere arrangementet", problem, EventMessageType.Error));
            return;
        }
    }

    public static string? Problem(IContent content)
    {
        if (content.ContentType.Alias != "kalenderhendelse") return null;

        if (DigdirEvent.Is(content))
        {
            var link = content.GetValue<string>(DigdirEvent.LinkAlias)!.Trim();
            return DigdirEventUrl.IsMatch(link)
                ? null
                : "Lenken til digdir.no må være adressen til et arrangement, f.eks. https://www.digdir.no/datadeling/samt-bu-markedsdialog/8557.";
        }

        return content.GetValue("startDato") is null or ""
            ? "Fyll ut Startdato, eller lim inn en lenke til arrangementet på digdir.no."
            : null;
    }
}
