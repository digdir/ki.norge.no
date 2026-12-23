using Umbraco.Cms.Core.Composing;
using Umbraco.Cms.Core.Notifications;

namespace KiNorge.Cms.Kalender;

public class KalenderComposer : IComposer
{
    public void Compose(IUmbracoBuilder builder)
    {
        builder.AddNotificationHandler<ContentPublishingNotification, KalenderhendelsePublishValidator>();
    }
}
