using System.Globalization;
using SixLabors.ImageSharp;
using SixLabors.ImageSharp.Web.Commands;
using SixLabors.ImageSharp.Web.Processors;
using Umbraco.Cms.Imaging.ImageSharp.ImageProcessors;

namespace KiNorge.Cms.Imaging;

/// <summary>
/// Removes image commands whose values ImageSharp cannot parse, so the image is served
/// without them instead of the request failing with a 500 and an unhandled exception.
/// Umbraco already does this for width and height.
/// </summary>
public static class InvalidImageCommandFilter
{
    // The commands whose converters throw on a bad value. The others (rmode, ranchor, rsampler
    // and format) fall back to a default themselves, and Umbraco checks width and height.
    private static readonly (string Command, Action<CommandParser, string?, CultureInfo> Parse)[] TypedCommands =
    [
        (QualityWebProcessor.Quality, (parser, value, culture) => parser.ParseValue<int>(value, culture)),
        (ResizeWebProcessor.Xy, (parser, value, culture) => parser.ParseValue<float[]>(value, culture)),
        (CropWebProcessor.Coordinates, (parser, value, culture) => parser.ParseValue<float[]>(value, culture)),
        (AutoOrientWebProcessor.AutoOrient, (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
        (ResizeWebProcessor.Orient, (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
        (ResizeWebProcessor.Compand, (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
        (ResizeWebProcessor.Color, (parser, value, culture) => parser.ParseValue<Color>(value, culture)),
        (BackgroundColorWebProcessor.Color, (parser, value, culture) => parser.ParseValue<Color>(value, culture)),
    ];

    public static void RemoveUnparsable(CommandCollection commands, CommandParser parser, CultureInfo culture)
    {
        foreach ((string command, Action<CommandParser, string?, CultureInfo> parse) in TypedCommands)
        {
            if (commands.Contains(command) && !CanParse(parse, parser, commands.GetValueOrDefault(command), culture))
            {
                commands.Remove(command);
            }
        }
    }

    private static bool CanParse(
        Action<CommandParser, string?, CultureInfo> parse,
        CommandParser parser,
        string? value,
        CultureInfo culture)
    {
        try
        {
            parse(parser, value, culture);
            return true;
        }
        catch (Exception ex) when (ex is FormatException or InvalidCastException or OverflowException or ArgumentException)
        {
            return false;
        }
    }
}
