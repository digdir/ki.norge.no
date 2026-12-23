using System.Text.Json;
using Microsoft.Extensions.Logging;

namespace KiNorge.Cms.Calendar;

public enum DigdirEventStatus
{
    Found,
    Missing,
    /// <summary>digdir.no did not answer properly, so we cannot tell.</summary>
    Unknown,
}

/// <summary>
/// Asks digdir.no's JSON:API whether a node id is an event, as the frontend looks it up: as one
/// of the two event types, "course" and "coursefront".
/// </summary>
public class DigdirEventLookup
{
    private static readonly string[] NodeTypes = ["course", "coursefront"];

    private readonly HttpClient _http;
    private readonly ILogger<DigdirEventLookup> _logger;

    public DigdirEventLookup(HttpClient http, ILogger<DigdirEventLookup> logger)
    {
        _http = http;
        _logger = logger;
    }

    public async Task<DigdirEventStatus> CheckAsync(string nodeId, CancellationToken cancellationToken = default)
    {
        var statuses = await Task.WhenAll(NodeTypes.Select(type => CheckTypeAsync(type, nodeId, cancellationToken)));
        if (statuses.Contains(DigdirEventStatus.Found)) return DigdirEventStatus.Found;
        return statuses.Contains(DigdirEventStatus.Unknown) ? DigdirEventStatus.Unknown : DigdirEventStatus.Missing;
    }

    private async Task<DigdirEventStatus> CheckTypeAsync(string type, string nodeId, CancellationToken cancellationToken)
    {
        var filter = Uri.EscapeDataString("filter[drupal_internal__nid]");
        var fields = Uri.EscapeDataString($"fields[node--{type}]");
        try
        {
            using var response = await _http.GetAsync(
                $"api/content/node/{type}?{filter}={nodeId}&{fields}=title", cancellationToken);
            if (!response.IsSuccessStatusCode)
            {
                _logger.LogWarning("digdir.no answered {Status} for {Type} {NodeId}", (int)response.StatusCode, type, nodeId);
                return DigdirEventStatus.Unknown;
            }
            await using var body = await response.Content.ReadAsStreamAsync(cancellationToken);
            using var json = await JsonDocument.ParseAsync(body, cancellationToken: cancellationToken);
            return HasItems(json.RootElement) ? DigdirEventStatus.Found : DigdirEventStatus.Missing;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException)
        {
            _logger.LogWarning(ex, "Could not ask digdir.no about {Type} {NodeId}", type, nodeId);
            return DigdirEventStatus.Unknown;
        }
    }

    private static bool HasItems(JsonElement root) =>
        root.TryGetProperty("data", out var data)
        && data.ValueKind == JsonValueKind.Array
        && data.GetArrayLength() > 0;
}
