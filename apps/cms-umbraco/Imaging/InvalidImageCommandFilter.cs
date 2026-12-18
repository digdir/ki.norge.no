using System.Globalization;
using SixLabors.ImageSharp.Web.Commands;

namespace KiNorge.Cms.Imaging;

/// <summary>
/// Removes image commands whose values ImageSharp cannot parse, so the image is served
/// without them instead of the request failing with a 500 and an unhandled exception.
/// Umbraco already does this for width and height.
/// </summary>
public static class InvalidImageCommandFilter
{
    // The commands ImageSharp parses with Convert.ChangeType, which throws on a bad value.
    // The others (rmode, format, colors and so on) fall back to a default themselves.
    private static readonly (string Command, Action<CommandParser, string?, CultureInfo> Parse)[] TypedCommands =
    [
        ("quality", (parser, value, culture) => parser.ParseValue<int>(value, culture)),
        ("rxy", (parser, value, culture) => parser.ParseValue<float[]>(value, culture)),
        ("cc", (parser, value, culture) => parser.ParseValue<float[]>(value, culture)),
        ("autoorient", (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
        ("orient", (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
        ("rcompand", (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
        ("rorient", (parser, value, culture) => parser.ParseValue<bool>(value, culture)),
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
        catch (Exception ex) when (ex is FormatException or InvalidCastException or OverflowException)
        {
            return false;
        }
    }
}
