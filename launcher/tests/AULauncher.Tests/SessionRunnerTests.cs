using System.Net;
using System.Text.Json;
using AULauncher.Core.Api;
using AULauncher.Core.Capture;
using AULauncher.Core.Game;
using AULauncher.Core.Scanning;
using AULauncher.Core.Session;

namespace AULauncher.Tests;

public class SessionRunnerTests
{
    private sealed class FakeProbe(SystemSnapshot snapshot) : ISystemProbe
    {
        public SystemSnapshot Capture() => snapshot;
    }

    private sealed class FakeHasher : IFileHasher
    {
        public string? Hash(string path) => new('c', 64);
    }

    private sealed class FakeCapture(byte[]? bytes) : IScreenCapture
    {
        public byte[]? CaptureJpeg() => bytes;
    }

    private sealed class FakeGame : IGameController
    {
        public int Kills { get; private set; }
        public bool Running { get; set; } = true;

        public void Launch(string connectAddress) { }

        public bool IsRunning() => Running;

        public void KillAll()
        {
            Kills++;
            Running = false;
        }
    }

    private static readonly ScanRules CheatRules = new("v1", ["cheat.exe"], [], [], []);

    private static SystemSnapshot WithCheat() => new([new ProcessEntry(5, "cheat.exe", @"C:\x\cheat.exe")], [], []);

    private static SystemSnapshot Clean() => new([new ProcessEntry(5, "explorer.exe", @"C:\Windows\explorer.exe")], [], []);

    private static (SessionRunner Runner, FakeHandler Handler, FakeGame Game) Build(SystemSnapshot snapshot, Func<HttpRequestMessage, string, HttpResponseMessage> respond, byte[]? shot = null)
    {
        var handler = new FakeHandler(respond);
        var api = new ApiClient("https://x/AU_launcher/", handler);
        var game = new FakeGame();
        var runner = new SessionRunner(api, TestData.Session(CheatRules), new FakeProbe(snapshot), new FakeHasher(), new FakeCapture(shot), game);
        return (runner, handler, game);
    }

    [Fact]
    public async Task ScanOnceAsync_CleanSystem_SendsNothing()
    {
        var (runner, handler, game) = Build(Clean(), (_, _) => throw new InvalidOperationException("istek gitmemeli"));

        Assert.True(await runner.ScanOnceAsync(CancellationToken.None));
        Assert.Empty(handler.Requests);
        Assert.Equal(0, game.Kills);
    }

    [Fact]
    public async Task ScanOnceAsync_CheatFound_KillsGameSendsEvidenceAndRaisesBanned()
    {
        var shot = new byte[] { 0xFF, 0xD8, 0xFF, 0x00 };
        var (runner, handler, game) = Build(WithCheat(), (_, _) => FakeHandler.Json(HttpStatusCode.OK, new { ok = true, banCode = "AU-0000-0007" }), shot);
        string? banned = null;
        runner.Banned += (_, code) => banned = code;

        var keepRunning = await runner.ScanOnceAsync(CancellationToken.None);

        Assert.False(keepRunning);
        Assert.Equal("AU-0000-0007", banned);
        Assert.Equal(1, game.Kills);
        var (request, body) = Assert.Single(handler.Requests);
        Assert.EndsWith("/session/detect", request.RequestUri!.AbsolutePath, StringComparison.Ordinal);
        using var payload = JsonDocument.Parse(JsonDocument.Parse(body).RootElement.GetProperty("payload").GetString()!);
        var finding = payload.RootElement.GetProperty("findings")[0];
        Assert.Equal("process", finding.GetProperty("kind").GetString());
        Assert.Equal("p:0", finding.GetProperty("ruleId").GetString());
        Assert.Equal(Convert.ToBase64String(shot), payload.RootElement.GetProperty("screenshot").GetString());
        Assert.Equal("jpeg", payload.RootElement.GetProperty("screenshotType").GetString());
    }

    [Fact]
    public async Task ScanOnceAsync_ServerUnreachable_StillKillsGameAndRetries()
    {
        var (runner, _, game) = Build(WithCheat(), (_, _) => throw new HttpRequestException("yok"));
        string? status = null;
        runner.Status += (_, s) => status = s;

        Assert.True(await runner.ScanOnceAsync(CancellationToken.None));
        Assert.Equal(1, game.Kills);
        Assert.NotNull(status);
    }

    [Fact]
    public async Task ScanOnceAsync_ServerReturnsInvalidBanCode_DoesNotRaiseBanned()
    {
        var (runner, _, _) = Build(WithCheat(), (_, _) => FakeHandler.Json(HttpStatusCode.OK, new { ok = true, banCode = "<script>" }));
        var raised = false;
        runner.Banned += (_, _) => raised = true;

        await runner.ScanOnceAsync(CancellationToken.None);

        Assert.False(raised);
    }

    [Fact]
    public async Task HeartbeatOnceAsync_NewRules_AreApplied()
    {
        var newRules = new { version = "v2", processNames = new[] { "explorer.exe" }, fileHashes = Array.Empty<string>(), windowTitlePatterns = Array.Empty<string>(), driverNames = Array.Empty<string>() };
        var calls = 0;
        var (runner, handler, game) = Build(Clean(), (req, _) =>
        {
            calls++;
            return req.RequestUri!.AbsolutePath.EndsWith("heartbeat", StringComparison.Ordinal)
                ? FakeHandler.Json(HttpStatusCode.OK, new { ok = true, rules = newRules })
                : FakeHandler.Json(HttpStatusCode.OK, new { ok = true, banCode = "AU-0000-0008" });
        });

        Assert.True(await runner.HeartbeatOnceAsync(CancellationToken.None));
        Assert.False(await runner.ScanOnceAsync(CancellationToken.None)); // explorer.exe artık kural

        Assert.Equal(2, calls);
        Assert.Equal(1, game.Kills);
    }

    [Theory]
    [InlineData("no_session")]
    [InlineData("bad_signature")]
    [InlineData("replay")]
    [InlineData("stale")]
    public async Task HeartbeatOnceAsync_SessionFatalError_RaisesEndedAndStops(string error)
    {
        var (runner, _, _) = Build(Clean(), (_, _) => FakeHandler.Json(HttpStatusCode.Unauthorized, new { ok = false, error }));
        string? ended = null;
        runner.Ended += (_, e) => ended = e;

        Assert.False(await runner.HeartbeatOnceAsync(CancellationToken.None));
        Assert.Equal(error, ended);
    }

    [Theory]
    [InlineData("rate_limited")]
    [InlineData("internal")]
    public async Task HeartbeatOnceAsync_TransientError_KeepsRunning(string error)
    {
        var (runner, _, _) = Build(Clean(), (_, _) => FakeHandler.Json(HttpStatusCode.TooManyRequests, new { ok = false, error }));
        var ended = false;
        runner.Ended += (_, _) => ended = true;

        Assert.True(await runner.HeartbeatOnceAsync(CancellationToken.None));
        Assert.False(ended);
    }

    [Fact]
    public async Task RunAsync_Cancelled_StopsCleanly()
    {
        var (runner, _, _) = Build(Clean(), (_, _) => FakeHandler.Json(HttpStatusCode.OK, new { ok = true }));
        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));

        await runner.RunAsync(cts.Token);
    }
}
