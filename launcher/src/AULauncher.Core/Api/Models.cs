using System.Text.Json;
using System.Text.Json.Serialization;

namespace AULauncher.Core.Api;

public sealed record ScanRules(
    string Version,
    IReadOnlyList<string> ProcessNames,
    IReadOnlyList<string> FileHashes,
    IReadOnlyList<string> WindowTitlePatterns,
    IReadOnlyList<string> DriverNames)
{
    public static ScanRules Empty { get; } = new("", [], [], [], []);
}

public sealed record StartRequest(
    string LauncherVersion,
    string ConsentVersion,
    string OauthCode,
    string CodeVerifier,
    string RedirectUri,
    string Hwid);

public sealed record StartResponse
{
    public bool Ok { get; init; }
    public string? Error { get; init; }
    public string? BanCode { get; init; }
    public string? MinVersion { get; init; }
    public string? ConsentVersion { get; init; }
    public string? SessionId { get; init; }
    public string? SessionKey { get; init; }
    public string? DiscordId { get; init; }
    public string? Username { get; init; }
    public int HeartbeatSeconds { get; init; }
    public int ScanSeconds { get; init; }
    public string? ConnectAddress { get; init; }
    public ScanRules? Rules { get; init; }
}

public sealed record SignedResponse
{
    public bool Ok { get; init; }
    public string? Error { get; init; }
    public string? BanCode { get; init; }
    public ScanRules? Rules { get; init; }
}

public sealed record Finding(
    string Kind,
    string RuleId,
    string? Name = null,
    string? Path = null,
    string? Sha256 = null,
    string? Title = null);

public sealed record HeartbeatPayload(string RulesVersion, bool FivemRunning);

public sealed record DetectPayload(IReadOnlyList<Finding> Findings, string? Screenshot, string? ScreenshotType);

/// <summary>Oturum bilgisi: anahtar yalnız bellekte tutulur, diske yazılmaz.</summary>
public sealed class SessionInfo
{
    public required string SessionId { get; init; }
    public required byte[] SessionKey { get; init; }
    public required string DiscordId { get; init; }
    public required string Username { get; init; }
    public required int HeartbeatSeconds { get; init; }
    public required int ScanSeconds { get; init; }
    public required string ConnectAddress { get; init; }
    public required ScanRules Rules { get; set; }
}

internal static class Json
{
    public static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        MaxDepth = 16,
    };
}
