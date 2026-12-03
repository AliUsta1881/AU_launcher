using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;

namespace AULauncher.Core.Auth;

/// <summary>RFC 7636 PKCE (S256) ve OAuth state üretimi.</summary>
public static class Pkce
{
    public static (string Verifier, string Challenge) Create()
    {
        var verifier = Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(48)); // 64 karakter
        return (verifier, ChallengeFor(verifier));
    }

    public static string ChallengeFor(string verifier) =>
        Base64Url.EncodeToString(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));

    public static string NewState() => Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(24));

    /// <summary>Discord yetkilendirme adresi. Tüm parametreler kaçışlanır.</summary>
    public static Uri AuthorizeUrl(string clientId, string redirectUri, string state, string challenge)
    {
        var query = string.Join('&', new[]
        {
            ("response_type", "code"),
            ("client_id", clientId),
            ("scope", "identify"),
            ("redirect_uri", redirectUri),
            ("state", state),
            ("code_challenge", challenge),
            ("code_challenge_method", "S256"),
            ("prompt", "none"),
        }.Select(p => $"{p.Item1}={Uri.EscapeDataString(p.Item2)}"));
        return new Uri($"https://discord.com/oauth2/authorize?{query}");
    }
}
