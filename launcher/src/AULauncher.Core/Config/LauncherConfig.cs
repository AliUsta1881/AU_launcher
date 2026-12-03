using System.Text.Json;
using AULauncher.Core.Api;
using AULauncher.Core.Protocol;

namespace AULauncher.Core.Config;

/// <summary>exe yanındaki launcher.json. Gizli bilgi içermez (client secret sunucuda).</summary>
public sealed record LauncherConfig
{
    public string ServerName { get; init; } = "Sunucu";
    public string ApiBaseUrl { get; init; } = "";
    public string DiscordClientId { get; init; } = "";
    public IReadOnlyList<int> RedirectPorts { get; init; } = [47801, 47802, 47803];
    public string? DiscordInviteUrl { get; init; }
    public string? ReleasesUrl { get; init; }

    public const string FileName = "launcher.json";
    private const long MaxFileBytes = 64 * 1024;

    public static LauncherConfig Load(string directory)
    {
        var path = Path.Combine(directory, FileName);
        var info = new FileInfo(path);
        if (!info.Exists) throw new InvalidOperationException($"{FileName} bulunamadı. launcher.example.json dosyasını kopyalayıp doldur.");
        if (info.Length > MaxFileBytes) throw new InvalidOperationException($"{FileName} çok büyük.");
        LauncherConfig config;
        try
        {
            config = JsonSerializer.Deserialize<LauncherConfig>(File.ReadAllText(path), Json.Options)
                ?? throw new InvalidOperationException($"{FileName} boş.");
        }
        catch (JsonException ex)
        {
            throw new InvalidOperationException($"{FileName} okunamadı: {ex.Message}", ex);
        }
        config.Validate();
        return config;
    }

    public void Validate()
    {
        ApiClient.ValidateBaseUrl(ApiBaseUrl);
        if (!Validators.IsDiscordId(DiscordClientId)) throw new InvalidOperationException("discordClientId geçersiz.");
        if (RedirectPorts.Count is 0 or > 5 || RedirectPorts.Any(p => p is < 1024 or > 65535))
        {
            throw new InvalidOperationException("redirectPorts 1-5 adet, 1024-65535 arası olmalı.");
        }
        if (DiscordInviteUrl is not null && !Validators.IsSafeHttpsUrl(DiscordInviteUrl)) throw new InvalidOperationException("discordInviteUrl https olmalı.");
        if (ReleasesUrl is not null && !Validators.IsSafeHttpsUrl(ReleasesUrl)) throw new InvalidOperationException("releasesUrl https olmalı.");
        if (string.IsNullOrWhiteSpace(ServerName) || ServerName.Length > 64) throw new InvalidOperationException("serverName 1-64 karakter olmalı.");
    }
}
