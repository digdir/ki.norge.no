using Umbraco.Cms.Core.Composing;
using Umbraco.Cms.Core.Notifications;

namespace KiNorge.Cms.Calendar;

public class CalendarComposer : IComposer
{
    public void Compose(IUmbracoBuilder builder)
    {
        builder.AddNotificationHandler<ContentPublishingNotification, CalendarEventPublishValidator>();
    }
}
