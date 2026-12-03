using System.Net;
using System.Text;
using System.Text.Json;
using AULauncher.Core.Api;
using AULauncher.Core.Protocol;

namespace AULauncher.Tests;

public class ApiClientTests
{
    [Theory]
    [InlineData("https://abc.users.cfx.re/AU_launcher", "https://abc.users.cfx.re/AU_launcher/")]
    [InlineData("https://abc.users.cfx.re/AU_launcher/", "https://abc.users.cfx.re/AU_launcher/")]
    [InlineData("http://127.0.0.1:30120/AU_launcher/", "http://127.0.0.1:30120/AU_launcher/")]
    [InlineData("http://localhost:30120/AU_launcher/", "http://localhost:30120/AU_launcher/")]
    public void ValidateBaseUrl_Allowed_IsNormalized(string input, string expected) =>
        Assert.Equal(expected, ApiClient.ValidateBaseUrl(input).AbsoluteUri);

    [Theory]
    [InlineData("http://1.2.3.4:30120/AU_launcher/")]
    [InlineData("http://example.com/AU_launcher/")]
    [InlineData("ftp://example.com/")]
    [InlineData("https://user:pass@example.com/")]
    [InlineData("https://example.com/?x=1")]
    [InlineData("https://example.com/#a")]
    [InlineData("file:///C:/x")]
    [InlineData("example.com")]
    [InlineData("")]
    public void ValidateBaseUrl_Insecure_Throws(string input) =>
        Assert.Throws<ArgumentException>(() => ApiClient.ValidateBaseUrl(input));

    [Fact]
    public async Task SendSignedAsync_Always_SendsVerifiableEnvelopeWithIncreasingSeq()
    {
        var handler = new FakeHandler((_, _) => FakeHandler.Json(HttpStatusCode.OK, new { ok = true }));
        var time = new FixedTime(DateTimeOffset.FromUnixTimeSeconds(1764806400));
        using var api = new ApiClient("https://x.users.cfx.re/AU_launcher/", handler, time);
        var session = TestData.Session();

        await api.SendSignedAsync(session, "/session/heartbeat", new HeartbeatPayload("v1", true), CancellationToken.None);
        await api.SendSignedAsync(session, "/session/heartbeat", new HeartbeatPayload("v1", false), CancellationToken.None);

        Assert.Equal("https://x.users.cfx.re/AU_launcher/session/heartbeat", handler.Requests[0].Request.RequestUri!.AbsoluteUri);
        long lastSeq = 0;
        foreach (var (_, body) in handler.Requests)
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var seq = root.GetProperty("seq").GetInt64();
            var ts = root.GetProperty("ts").GetInt64();
            var payload = root.GetProperty("payload").GetString()!;
            var expected = Signer.Sign(session.SessionKey, "/session/heartbeat", session.SessionId, seq, ts, payload);
            Assert.Equal(expected, root.GetProperty("sig").GetString());
            Assert.Equal(1764806400, ts);
            Assert.True(seq > lastSeq);
            lastSeq = seq;
        }
        using var first = JsonDocument.Parse(JsonDocument.Parse(handler.Requests[0].Body).RootElement.GetProperty("payload").GetString()!);
        Assert.Equal("v1", first.RootElement.GetProperty("rulesVersion").GetString());
        Assert.True(first.RootElement.GetProperty("fivemRunning").GetBoolean());
    }

    [Fact]
    public async Task SendSignedAsync_ConcurrentCalls_AreSentInSeqOrder()
    {
        var handler = new FakeHandler((_, _) => FakeHandler.Json(HttpStatusCode.OK, new { ok = true }));
        using var api = new ApiClient("https://x.users.cfx.re/AU_launcher/", handler);
        var session = TestData.Session();

        await Task.WhenAll(Enumerable.Range(0, 20).Select(_ => api.SendSignedAsync(session, "/session/heartbeat", new HeartbeatPayload("v", true), CancellationToken.None)));

        var seqs = handler.Requests.Select(r => JsonDocument.Parse(r.Body).RootElement.GetProperty("seq").GetInt64()).ToList();
        Assert.Equal(seqs.OrderBy(s => s), seqs);
    }

    [Fact]
    public async Task StartAsync_ErrorResponse_IsReturnedNotThrown()
    {
        var handler = new FakeHandler((_, _) => FakeHandler.Json(HttpStatusCode.Forbidden, new { ok = false, error = "banned", banCode = "AU-0000-0001" }));
        using var api = new ApiClient("https://x/", handler);

        var res = await api.StartAsync(new StartRequest("1.0.0", "2026-12-01", "c", "v", "r", "h"), CancellationToken.None);

        Assert.False(res.Ok);
        Assert.Equal("banned", res.Error);
        Assert.Equal("AU-0000-0001", res.BanCode);
    }

    [Fact]
    public async Task StartAsync_Redirect_IsRefused()
    {
        var handler = new FakeHandler((_, _) =>
        {
            var r = new HttpResponseMessage(HttpStatusCode.Found);
            r.Headers.Location = new Uri("http://evil.example/");
            return r;
        });
        using var api = new ApiClient("https://x/", handler);

        var ex = await Assert.ThrowsAsync<ApiException>(() => api.StartAsync(new StartRequest("1.0.0", "c", "c", "v", "r", "h"), CancellationToken.None));
        Assert.Equal("redirect_refused", ex.Error);
    }

    [Fact]
    public async Task StartAsync_HtmlResponse_IsRejected()
    {
        var handler = new FakeHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("<html>captive portal</html>", Encoding.UTF8, "text/html"),
        });
        using var api = new ApiClient("https://x/", handler);

        var ex = await Assert.ThrowsAsync<ApiException>(() => api.StartAsync(new StartRequest("1.0.0", "c", "c", "v", "r", "h"), CancellationToken.None));
        Assert.Equal("bad_content_type", ex.Error);
    }

    [Fact]
    public async Task StartAsync_MalformedJson_IsRejected()
    {
        var handler = new FakeHandler((_, _) => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("{bozuk", Encoding.UTF8, "application/json"),
        });
        using var api = new ApiClient("https://x/", handler);

        var ex = await Assert.ThrowsAsync<ApiException>(() => api.StartAsync(new StartRequest("1.0.0", "c", "c", "v", "r", "h"), CancellationToken.None));
        Assert.Equal("bad_response", ex.Error);
    }

    [Fact]
    public async Task StartAsync_NetworkFailure_ThrowsNetworkError()
    {
        var handler = new FakeHandler((_, _) => throw new HttpRequestException("bağlantı reddedildi"));
        using var api = new ApiClient("https://x/", handler);

        var ex = await Assert.ThrowsAsync<ApiException>(() => api.StartAsync(new StartRequest("1.0.0", "c", "c", "v", "r", "h"), CancellationToken.None));
        Assert.Equal("network", ex.Error);
    }
}
