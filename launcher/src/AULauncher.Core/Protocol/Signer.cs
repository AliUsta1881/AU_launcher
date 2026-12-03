using System.Globalization;
using System.Security.Cryptography;
using System.Text;

namespace AULauncher.Core.Protocol;

/// <summary>Sunucuyla ortak istek imzası (docs/PROTOCOL.md).</summary>
public static class Signer
{
    public const string Tag = "AU1";

    public static string Sha256Hex(string text) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    public static string Canonical(string path, string sessionId, long seq, long ts, string payload) =>
        string.Join('\n',
            Tag,
            path,
            sessionId,
            seq.ToString(CultureInfo.InvariantCulture),
            ts.ToString(CultureInfo.InvariantCulture),
            Sha256Hex(payload));

    public static string Sign(byte[] key, string path, string sessionId, long seq, long ts, string payload)
    {
        ArgumentNullException.ThrowIfNull(key);
        var data = Encoding.UTF8.GetBytes(Canonical(path, sessionId, seq, ts, payload));
        return Convert.ToHexStringLower(HMACSHA256.HashData(key, data));
    }
}
