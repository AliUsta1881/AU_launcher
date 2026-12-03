using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace AULauncher.Core.Auth;

public enum CallbackKind
{
    Code,
    Denied,
    Invalid,
    Ignore,
}

public sealed record CallbackResult(CallbackKind Kind, string? Code = null);

/// <summary>Loopback'e gelen HTTP isteğinin ilk satırını çözer: yalnız "GET /callback?code=..&amp;state=..".</summary>
public static partial class CallbackParser
{
    [GeneratedRegex(@"^[A-Za-z0-9]{1,128}\z", RegexOptions.CultureInvariant)]
    private static partial Regex CodeRegex();

    public static CallbackResult Parse(string requestHead, string expectedState)
    {
        ArgumentNullException.ThrowIfNull(expectedState);
        if (string.IsNullOrEmpty(requestHead)) return new(CallbackKind.Invalid);
        var lineEnd = requestHead.IndexOf("\r\n", StringComparison.Ordinal);
        var line = lineEnd >= 0 ? requestHead[..lineEnd] : requestHead;
        var parts = line.Split(' ');
        if (parts.Length != 3 || !parts[2].StartsWith("HTTP/1.", StringComparison.Ordinal)) return new(CallbackKind.Invalid);
        if (parts[0] != "GET") return new(CallbackKind.Invalid);

        var target = parts[1];
        var q = target.IndexOf('?', StringComparison.Ordinal);
        var path = q >= 0 ? target[..q] : target;
        if (path != "/callback") return new(CallbackKind.Ignore); // favicon vb.

        var query = ParseQuery(q >= 0 ? target[(q + 1)..] : "");
        if (query is null) return new(CallbackKind.Invalid);
        if (!query.TryGetValue("state", out var state) || !StateEquals(state, expectedState)) return new(CallbackKind.Invalid);
        if (query.ContainsKey("error")) return new(CallbackKind.Denied);
        if (!query.TryGetValue("code", out var code) || !CodeRegex().IsMatch(code)) return new(CallbackKind.Invalid);
        return new(CallbackKind.Code, code);
    }

    private static Dictionary<string, string>? ParseQuery(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        if (query.Length > 2048) return null;
        foreach (var pair in query.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            var eq = pair.IndexOf('=', StringComparison.Ordinal);
            if (eq <= 0) continue;
            string key, value;
            try
            {
                key = Uri.UnescapeDataString(pair[..eq].Replace('+', ' '));
                value = Uri.UnescapeDataString(pair[(eq + 1)..].Replace('+', ' '));
            }
            catch (UriFormatException)
            {
                return null;
            }
            // Aynı parametre iki kez gelirse (parametre kirletme) istek geçersiz.
            if (!result.TryAdd(key, value)) return null;
        }
        return result;
    }

    private static bool StateEquals(string a, string b) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(a), Encoding.UTF8.GetBytes(b));
}


