using System.Net;
using System.Text;
using System.Text.Json;
using AULauncher.Core.Api;

namespace AULauncher.Tests;

/// <summary>İstekleri kaydeden ve verilen işlevle yanıt üreten sahte HTTP işleyici.</summary>
internal sealed class FakeHandler(Func<HttpRequestMessage, string, HttpResponseMessage> respond) : HttpMessageHandler
{
    public List<(HttpRequestMessage Request, string Body)> Requests { get; } = [];

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
        Requests.Add((request, body));
        return respond(request, body);
    }

    public static HttpResponseMessage Json(HttpStatusCode status, object body) => new(status)
    {
        Content = new StringContent(JsonSerializer.Serialize(body), Encoding.UTF8, "application/json"),
    };
}

internal sealed class FixedTime(DateTimeOffset now) : TimeProvider
{
    public DateTimeOffset Now { get; set; } = now;

    public override DateTimeOffset GetUtcNow() => Now;
}

internal static class TestData
{
    public static SessionInfo Session(ScanRules? rules = null) => new()
    {
        SessionId = "AAAAAAAAAAAAAAAAAAAAAA",
        SessionKey = Enumerable.Range(0, 32).Select(i => (byte)i).ToArray(),
        DiscordId = "123456789012345678",
        Username = "oyuncu",
        HeartbeatSeconds = 30,
        ScanSeconds = 15,
        ConnectAddress = "cfx.re/join/abc123",
        Rules = rules ?? ScanRules.Empty,
    };

    public static string TempDir()
    {
        var dir = Path.Combine(Path.GetTempPath(), "au-launcher-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        return dir;
    }
}
