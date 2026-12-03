using System.Text.Json;
using AULauncher.Core.Api;
using AULauncher.Core.Protocol;

namespace AULauncher.Core.Config;

/// <summary>
/// Launcher ayarları. Öncelik: exe yanındaki launcher.json, yoksa derlemede exe'ye gömülen ayar.
/// Gizli bilgi içermez (client secret sunucuda).
/// </summary>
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

    /// <param name="directory">exe klasörü; buradaki launcher.json gömülü ayarın önüne geçer.</param>
    /// <param name="embeddedJson">Derlemede exe'ye gömülen ayar metni; yoksa null.</param>
    public static LauncherConfig Load(string directory, string? embeddedJson = null)
    {
        var path = Path.Combine(directory, FileName);
        var info = new FileInfo(path);
        if (info.Exists)
        {
            if (info.Length > MaxFileBytes) throw new InvalidOperationException($"{FileName} çok büyük.");
            return Parse(File.ReadAllText(path), FileName);
        }
        if (embeddedJson is not null) return Parse(embeddedJson, "Gömülü ayar");
        throw new InvalidOperationException(
            "Bu launcher sürümünde sunucu ayarı yok. Sunucunun resmi indirme bağlantısındaki sürümü kullan " +
            $"ya da exe'nin yanına {FileName} koy (örnek: launcher.example.json).");
    }

    private static LauncherConfig Parse(string json, string source)
    {
        if (json.Length > MaxFileBytes) throw new InvalidOperationException($"{source} çok büyük.");
        LauncherConfig config;
        try
        {
            config = JsonSerializer.Deserialize<LauncherConfig>(json, Json.Options)
                ?? throw new InvalidOperationException($"{source} boş.");
        }
        catch (JsonException ex)
        {
            throw new InvalidOperationException($"{source} okunamadı: {ex.Message}", ex);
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
