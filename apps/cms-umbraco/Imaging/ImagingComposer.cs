using Microsoft.Extensions.DependencyInjection;
using SixLabors.ImageSharp.Web.Middleware;
using Umbraco.Cms.Core.Composing;
using Umbraco.Cms.Core.DependencyInjection;

namespace KiNorge.Cms.Imaging;

/// <summary>
/// Keeps media requests with malformed image commands, such as quality=80%201200w from a
/// client that copies a srcset candidate with its descriptor, from throwing in ImageSharp.
/// </summary>
public class ImagingComposer : IComposer
{
    public void Compose(IUmbracoBuilder builder)
    {
        // PostConfigure runs after Umbraco's ConfigureImageSharpMiddlewareOptions, which sets
        // OnParseCommandsAsync to check width and height. Wrap it rather than replace it.
        builder.Services.PostConfigure<ImageSharpMiddlewareOptions>(options =>
        {
            var umbracoOnParseCommands = options.OnParseCommandsAsync;
            options.OnParseCommandsAsync = context =>
            {
                InvalidImageCommandFilter.RemoveUnparsable(context.Commands, context.Parser, context.Culture);
                return umbracoOnParseCommands(context);
            };
        });
    }
}
