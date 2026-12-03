using System.Net;
using System.Net.Sockets;
using System.Text;
using AULauncher.Core.Auth;

namespace AULauncher.Tests;

public class PkceTests
{
    [Fact]
    public void Create_Always_ReturnsRfc7636CompliantPair()
    {
        var (verifier, challenge) = Pkce.Create();

        Assert.Matches("^[A-Za-z0-9_-]{43,128}$", verifier);
        Assert.Equal(Pkce.ChallengeFor(verifier), challenge);
        Assert.DoesNotContain("=", challenge, StringComparison.Ordinal);
    }

    [Fact]
    public void ChallengeFor_Rfc7636AppendixB_MatchesKnownValue()
    {
        // RFC 7636 Ek B'deki örnek.
        Assert.Equal("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", Pkce.ChallengeFor("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"));
    }

    [Fact]
    public void NewState_CalledTwice_ReturnsDifferentValues() =>
        Assert.NotEqual(Pkce.NewState(), Pkce.NewState());

    [Fact]
    public void AuthorizeUrl_SpecialCharacters_AreEscaped()
    {
        var url = Pkce.AuthorizeUrl("1", "http://127.0.0.1:47801/callback", "a&b=c", "x");

        Assert.Equal("discord.com", url.Host);
        Assert.Equal(Uri.UriSchemeHttps, url.Scheme);
        Assert.Contains("state=a%26b%3Dc", url.Query, StringComparison.Ordinal);
        Assert.Contains("code_challenge_method=S256", url.Query, StringComparison.Ordinal);
    }
}

public class CallbackParserTests
{
    private const string State = "dogru-state";

    [Fact]
    public void Parse_ValidCallback_ReturnsCode()
    {
        var r = CallbackParser.Parse($"GET /callback?code=abc123&state={State} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", State);

        Assert.Equal(CallbackKind.Code, r.Kind);
        Assert.Equal("abc123", r.Code);
    }

    [Theory]
    [InlineData("GET /callback?code=abc&state=yanlis HTTP/1.1")]
    [InlineData("GET /callback?code=abc HTTP/1.1")]
    [InlineData("GET /callback?state=dogru-state HTTP/1.1")]
    [InlineData("GET /callback?code=a%27%20OR%201=1&state=dogru-state HTTP/1.1")]
    [InlineData("GET /callback?code=abc&state=dogru-state&state=dogru-state HTTP/1.1")]
    [InlineData("POST /callback?code=abc&state=dogru-state HTTP/1.1")]
    [InlineData("GET /callback?code=abc&state=dogru-state")]
    [InlineData("GET /callback?code=%ZZ&state=dogru-state HTTP/1.1")]
    [InlineData("")]
    [InlineData("rastgele çöp")]
    public void Parse_BadRequest_ReturnsInvalid(string head) =>
        Assert.Equal(CallbackKind.Invalid, CallbackParser.Parse(head, State).Kind);

    [Fact]
    public void Parse_UserDenied_ReturnsDenied() =>
        Assert.Equal(CallbackKind.Denied, CallbackParser.Parse($"GET /callback?error=access_denied&state={State} HTTP/1.1", State).Kind);

    [Fact]
    public void Parse_DeniedWithWrongState_IsInvalid() =>
        Assert.Equal(CallbackKind.Invalid, CallbackParser.Parse("GET /callback?error=access_denied&state=x HTTP/1.1", State).Kind);

    [Theory]
    [InlineData("GET /favicon.ico HTTP/1.1")]
    [InlineData("GET /callback/../x?code=abc&state=dogru-state HTTP/1.1")]
    public void Parse_OtherPath_IsIgnored(string head) =>
        Assert.Equal(CallbackKind.Ignore, CallbackParser.Parse(head, State).Kind);

    [Fact]
    public void Parse_OversizedQuery_IsInvalid() =>
        Assert.Equal(CallbackKind.Invalid, CallbackParser.Parse($"GET /callback?code=abc&state={State}&x={new string('a', 3000)} HTTP/1.1", State).Kind);
}

public class LoopbackReceiverTests
{
    private static int FreePort()
    {
        using var l = new TcpListener(IPAddress.Loopback, 0);
        l.Start();
        return ((IPEndPoint)l.LocalEndpoint).Port;
    }

    private static async Task<string> SendRawAsync(int port, string head)
    {
        using var client = new TcpClient();
        await client.ConnectAsync(IPAddress.Loopback, port);
        var stream = client.GetStream();
        await stream.WriteAsync(Encoding.ASCII.GetBytes(head));
        using var reader = new StreamReader(stream, Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    [Fact]
    public void Start_Always_BindsOnlyToLoopback()
    {
        using var r = LoopbackReceiver.Start([FreePort()]);

        Assert.Equal(IPAddress.Loopback, r.LocalEndpoint.Address);
        Assert.StartsWith("http://127.0.0.1:", r.RedirectUri, StringComparison.Ordinal);
    }

    [Fact]
    public void Start_FirstPortBusy_UsesNextPort()
    {
        var busyPort = FreePort();
        using var blocker = new TcpListener(IPAddress.Loopback, busyPort);
        blocker.Server.ExclusiveAddressUse = true;
        blocker.Start();
        var free = FreePort();

        using var r = LoopbackReceiver.Start([busyPort, free]);

        Assert.Equal(free, r.Port);
    }

    [Fact]
    public async Task WaitForCodeAsync_WrongStateThenCorrect_ReturnsCodeAndDoesNotEchoInput()
    {
        using var r = LoopbackReceiver.Start([FreePort()]);
        var wait = r.WaitForCodeAsync("s1", TimeSpan.FromSeconds(10), CancellationToken.None);

        var bad = await SendRawAsync(r.Port, "GET /callback?code=abc&state=<script>alert(1)</script> HTTP/1.1\r\n\r\n");
        var good = await SendRawAsync(r.Port, "GET /callback?code=xyz789&state=s1 HTTP/1.1\r\n\r\n");

        Assert.Equal("xyz789", await wait);
        Assert.StartsWith("HTTP/1.1 400", bad, StringComparison.Ordinal);
        Assert.DoesNotContain("<script>", bad, StringComparison.Ordinal);
        Assert.StartsWith("HTTP/1.1 200", good, StringComparison.Ordinal);
        Assert.Contains("Content-Security-Policy: default-src 'none'", good, StringComparison.Ordinal);
    }

    [Fact]
    public async Task WaitForCodeAsync_NoCallback_TimesOut()
    {
        using var r = LoopbackReceiver.Start([FreePort()]);

        await Assert.ThrowsAsync<TimeoutException>(() => r.WaitForCodeAsync("s", TimeSpan.FromMilliseconds(200), CancellationToken.None));
    }

    [Fact]
    public async Task WaitForCodeAsync_Denied_ThrowsOperationCanceled()
    {
        using var r = LoopbackReceiver.Start([FreePort()]);
        var wait = r.WaitForCodeAsync("s1", TimeSpan.FromSeconds(10), CancellationToken.None);

        await SendRawAsync(r.Port, "GET /callback?error=access_denied&state=s1 HTTP/1.1\r\n\r\n");

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => wait);
    }

    [Fact]
    public async Task WaitForCodeAsync_SlowClientWithoutHeaders_IsDroppedAfterReadTimeout()
    {
        using var r = LoopbackReceiver.Start([FreePort()]);
        var wait = r.WaitForCodeAsync("s1", TimeSpan.FromSeconds(15), CancellationToken.None);

        using var slow = new TcpClient();
        await slow.ConnectAsync(IPAddress.Loopback, r.Port, TestContext.Current.CancellationToken); // hiç veri göndermez (slowloris)
        var good = SendRawAsync(r.Port, "GET /callback?code=ok1&state=s1 HTTP/1.1\r\n\r\n");

        Assert.Equal("ok1", await wait);
        await good;
    }
}
