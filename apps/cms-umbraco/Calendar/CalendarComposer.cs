using Microsoft.Extensions.DependencyInjection;
using Umbraco.Cms.Core.Composing;
using Umbraco.Cms.Core.Notifications;

namespace KiNorge.Cms.Calendar;

public class CalendarComposer : IComposer
{
    public void Compose(IUmbracoBuilder builder)
    {
        builder.Services.AddHttpClient<DigdirEventLookup>(http =>
        {
            http.BaseAddress = new Uri("https://www.digdir.no/");
            // The editor waits for this on publish.
            http.Timeout = TimeSpan.FromSeconds(3);
        });
        builder.AddNotificationHandler<ContentPublishingNotification, CalendarEventPublishValidator>();
    }
}
