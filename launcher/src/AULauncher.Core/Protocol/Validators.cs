using System.Text.RegularExpressions;

namespace AULauncher.Core.Protocol;

/// <summary>Sunucudan ya da yapılandırmadan gelen değerlerin biçim kontrolleri.</summary>
public static partial class Validators
{
    [GeneratedRegex(@"^AU-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}\z", RegexOptions.CultureInvariant)]
    private static partial Regex BanCodeRegex();

    // Sunucudaki CONNECT_ADDRESS_RE ile aynı: cfx.re/join/<kod> ya da host[:port].
    [GeneratedRegex(@"^(cfx\.re/join/[a-z0-9]{4,10}|[A-Za-z0-9.-]{1,253}(:\d{1,5})?)\z", RegexOptions.CultureInvariant)]
    private static partial Regex ConnectAddressRegex();

    [GeneratedRegex(@"^[A-Za-z0-9_-]{22}\z", RegexOptions.CultureInvariant)]
    private static partial Regex SessionIdRegex();

    [GeneratedRegex(@"^[0-9]{17,20}\z", RegexOptions.CultureInvariant)]
    private static partial Regex DiscordIdRegex();

    public static bool IsBanCode(string? value) => value is not null && BanCodeRegex().IsMatch(value);

    public static bool IsConnectAddress(string? value) => value is not null && ConnectAddressRegex().IsMatch(value);

    public static bool IsSessionId(string? value) => value is not null && SessionIdRegex().IsMatch(value);

    public static bool IsDiscordId(string? value) => value is not null && DiscordIdRegex().IsMatch(value);

    /// <summary>Tarayıcıda açılacak dış bağlantılar yalnız https olabilir (file://, özel protokol vb. engellenir).</summary>
    public static bool IsSafeHttpsUrl(string? value) =>
        Uri.TryCreate(value, UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps
        && string.IsNullOrEmpty(uri.UserInfo)
        && uri.IsDefaultPort;
}


