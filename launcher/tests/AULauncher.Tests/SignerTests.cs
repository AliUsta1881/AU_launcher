using System.Text.Json;
using AULauncher.Core.Protocol;

namespace AULauncher.Tests;

public class SignerTests
{
    private static JsonElement Vector()
    {
        using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "test-vectors.json")));
        return doc.RootElement.GetProperty("signature").Clone();
    }

    [Fact]
    public void Sign_SharedTestVector_MatchesServerImplementation()
    {
        var v = Vector();
        var key = Convert.FromBase64String(v.GetProperty("keyBase64").GetString()!);

        var canonical = Signer.Canonical(v.GetProperty("path").GetString()!, v.GetProperty("sessionId").GetString()!,
            v.GetProperty("seq").GetInt64(), v.GetProperty("ts").GetInt64(), v.GetProperty("payload").GetString()!);
        var sig = Signer.Sign(key, v.GetProperty("path").GetString()!, v.GetProperty("sessionId").GetString()!,
            v.GetProperty("seq").GetInt64(), v.GetProperty("ts").GetInt64(), v.GetProperty("payload").GetString()!);

        Assert.Equal(v.GetProperty("canonical").GetString(), canonical);
        Assert.Equal(v.GetProperty("sig").GetString(), sig);
    }

    [Theory]
    [InlineData("/session/detect", "AAAAAAAAAAAAAAAAAAAAAA", 7, 1764806400L)]
    [InlineData("/session/heartbeat", "BAAAAAAAAAAAAAAAAAAAAA", 7, 1764806400L)]
    [InlineData("/session/heartbeat", "AAAAAAAAAAAAAAAAAAAAAA", 8, 1764806400L)]
    [InlineData("/session/heartbeat", "AAAAAAAAAAAAAAAAAAAAAA", 7, 1764806401L)]
    public void Sign_AnyFieldChanged_ProducesDifferentSignature(string path, string sessionId, long seq, long ts)
    {
        var v = Vector();
        var key = Convert.FromBase64String(v.GetProperty("keyBase64").GetString()!);

        var sig = Signer.Sign(key, path, sessionId, seq, ts, v.GetProperty("payload").GetString()!);

        Assert.NotEqual(v.GetProperty("sig").GetString(), sig);
    }

    [Fact]
    public void Sha256Hex_Utf8Text_IsLowercaseHex()
    {
        var hash = Signer.Sha256Hex("çğış");

        Assert.Matches("^[0-9a-f]{64}$", hash);
    }
}
