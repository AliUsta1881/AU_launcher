using AULauncher.Core.Api;
using AULauncher.Core.Capture;
using AULauncher.Core.Game;
using AULauncher.Core.Scanning;

namespace AULauncher.Core.Session;

/// <summary>
/// Oturum açıkken iki iş yapar: düzenli heartbeat ve düzenli tarama.
/// Tespit olursa kanıtı gönderir, FiveM'i kapatır ve Banned olayını tetikler.
/// </summary>
public sealed class SessionRunner
{
    private readonly ApiClient _api;
    private readonly SessionInfo _session;
    private readonly ISystemProbe _probe;
    private readonly IFileHasher _hasher;
    private readonly IScreenCapture _capture;
    private readonly IGameController _game;
    private readonly TimeProvider _time;
    private RuleMatcher _matcher;
    private int _networkFailures;

    public SessionRunner(ApiClient api, SessionInfo session, ISystemProbe probe, IFileHasher hasher,
        IScreenCapture capture, IGameController game, TimeProvider? time = null)
    {
        _api = api;
        _session = session;
        _probe = probe;
        _hasher = hasher;
        _capture = capture;
        _game = game;
        _time = time ?? TimeProvider.System;
        _matcher = new RuleMatcher(session.Rules);
    }

    /// <summary>Ban kodu ile tetiklenir.</summary>
    public event EventHandler<string>? Banned;

    /// <summary>Oturum sona erdi (sunucu reddetti) — kullanıcı yeniden giriş yapmalı.</summary>
    public event EventHandler<string>? Ended;

    /// <summary>Bilgi/uyarı mesajı (ağ sorunu vb.).</summary>
    public event EventHandler<string>? Status;

    public async Task RunAsync(CancellationToken ct)
    {
        using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
        var heartbeat = LoopAsync(TimeSpan.FromSeconds(Math.Clamp(_session.HeartbeatSeconds, 10, 60)), HeartbeatOnceAsync, linked);
        var scan = LoopAsync(TimeSpan.FromSeconds(Math.Clamp(_session.ScanSeconds, 5, 60)), ScanOnceAsync, linked);
        try
        {
            await Task.WhenAll(heartbeat, scan).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (linked.IsCancellationRequested)
        {
        }
    }

    private async Task LoopAsync(TimeSpan interval, Func<CancellationToken, Task<bool>> step, CancellationTokenSource cts)
    {
        using var timer = new PeriodicTimer(interval, _time);
        do
        {
            if (!await step(cts.Token).ConfigureAwait(false))
            {
                await cts.CancelAsync().ConfigureAwait(false);
                return;
            }
        }
        while (await timer.WaitForNextTickAsync(cts.Token).ConfigureAwait(false));
    }

    /// <returns>false: oturum bitti, döngüler durmalı.</returns>
    internal async Task<bool> HeartbeatOnceAsync(CancellationToken ct)
    {
        SignedResponse res;
        try
        {
            res = await _api.SendSignedAsync(_session, "/session/heartbeat",
                new HeartbeatPayload(_matcher.Rules.Version, _game.IsRunning()), ct).ConfigureAwait(false);
        }
        catch (ApiException)
        {
            ReportTransient();
            return true;
        }

        if (!res.Ok)
        {
            if (IsSessionFatal(res.Error))
            {
                Ended?.Invoke(this, res.Error!);
                return false;
            }
            ReportTransient(); // rate_limited, internal vb. geçici
            return true;
        }
        _networkFailures = 0;
        if (res.Rules is not null) _matcher = new RuleMatcher(res.Rules);
        return true;
    }

    private void ReportTransient()
    {
        _networkFailures++;
        Status?.Invoke(this, _networkFailures >= 3
            ? "Sunucuya ulaşılamıyor. Bağlantı düzelmezse oyundan düşeceksin."
            : "Sunucuya ulaşılamadı, yeniden deneniyor...");
    }

    /// <summary>Oturumu geçersiz kılan hatalar: yeniden giriş gerekir.</summary>
    internal static bool IsSessionFatal(string? error) => error is "no_session" or "bad_signature" or "replay" or "stale";

    /// <returns>false: ban yazıldı, döngüler durmalı.</returns>
    internal async Task<bool> ScanOnceAsync(CancellationToken ct)
    {
        var snapshot = await Task.Run(_probe.Capture, ct).ConfigureAwait(false);
        var findings = _matcher.Match(snapshot, _hasher.Hash);
        if (findings.Count == 0) return true;

        // Hile açıkken oyun sürmesin: sunucuya ulaşılamasa bile FiveM kapatılır.
        _game.KillAll();
        var shot = _capture.CaptureJpeg();
        var payload = new DetectPayload(findings, shot is null ? null : Convert.ToBase64String(shot), shot is null ? null : "jpeg");
        try
        {
            var res = await _api.SendSignedAsync(_session, "/session/detect", payload, ct).ConfigureAwait(false);
            if (res.Ok && Protocol.Validators.IsBanCode(res.BanCode))
            {
                Banned?.Invoke(this, res.BanCode!);
                return false;
            }
            if (IsSessionFatal(res.Error))
            {
                Ended?.Invoke(this, res.Error!);
                return false;
            }
        }
        catch (ApiException)
        {
            Status?.Invoke(this, "Tespit sunucuya iletilemedi, yeniden denenecek.");
        }
        return true;
    }
}
