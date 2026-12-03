using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Controls;
using AULauncher.Core;
using AULauncher.Core.Api;
using AULauncher.Core.Auth;
using AULauncher.Core.Capture;
using AULauncher.Core.Config;
using AULauncher.Core.Game;
using AULauncher.Core.Hwid;
using AULauncher.Core.Protocol;
using AULauncher.Core.Scanning;
using AULauncher.Core.Session;

namespace AULauncher.App;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Design", "CA1001", Justification = "WPF Window IDisposable değildir; kaynaklar OnClosed'da bırakılır.")]
public partial class MainWindow : Window
{
    private static readonly TimeSpan LoginTimeout = TimeSpan.FromMinutes(3);
    private readonly ConsentStore _consent = new();
    private readonly FiveMController _game = new();
    private LauncherConfig? _config;
    private ApiClient? _api;
    private SessionInfo? _session;
    private CancellationTokenSource? _runnerCts;
    private Action? _errorAction;
    private bool _closingConfirmed;

    public MainWindow()
    {
        InitializeComponent();
        Loaded += OnLoaded;
        Closing += OnClosing;
    }

    // ---------- Açılış ----------

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            _config = LauncherConfig.Load(AppContext.BaseDirectory, ReadEmbeddedConfig());
            _api = new ApiClient(_config.ApiBaseUrl);
        }
        catch (Exception ex) when (ex is InvalidOperationException or ArgumentException or IOException or UnauthorizedAccessException)
        {
            ShowError(ex.Message, "Kapat", Close);
            return;
        }

        ServerNameText.Text = _config.ServerName;
        SubtitleText.Text = $"AU_launcher {LauncherInfo.Version}";
        ConsentText.Text = ReadConsentText();
        if (_consent.HasConsent(LauncherInfo.ConsentVersion)) ShowLogin();
        else ShowConsent();
    }

    /// <summary>Derlemede src/AULauncher.App/launcher.json varsa exe'ye gömülür (bkz. csproj); yoksa null.</summary>
    private static string? ReadEmbeddedConfig()
    {
        using var stream = typeof(MainWindow).Assembly.GetManifestResourceStream("AULauncher.Config");
        if (stream is null) return null;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    private static string ReadConsentText()
    {
        using var stream = typeof(MainWindow).Assembly.GetManifestResourceStream("AULauncher.Kvkk")
            ?? throw new InvalidOperationException("KVKK metni bulunamadı.");
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd();
    }

    // ---------- Rıza ----------

    private void ShowConsent()
    {
        ShowPanel(ConsentPanel);
        RevokeButton.Visibility = Visibility.Collapsed;
        ConsentProcess.IsChecked = false;
        ConsentTransfer.IsChecked = false;
        ConsentScroll.ScrollToTop();
    }

    private void OnConsentScroll(object sender, ScrollChangedEventArgs e)
    {
        // Metin sonuna kadar okunmadan onay kutuları açılmaz.
        var atEnd = ConsentScroll.ScrollableHeight <= 0 || ConsentScroll.VerticalOffset >= ConsentScroll.ScrollableHeight - 4;
        if (!atEnd) return;
        ConsentProcess.IsEnabled = true;
        ConsentTransfer.IsEnabled = true;
        ConsentScrollHint.Visibility = Visibility.Collapsed;
    }

    private void OnConsentChanged(object sender, RoutedEventArgs e) =>
        ConsentAcceptButton.IsEnabled = ConsentProcess.IsChecked == true && ConsentTransfer.IsChecked == true;

    private void OnConsentAccept(object sender, RoutedEventArgs e)
    {
        if (ConsentProcess.IsChecked != true || ConsentTransfer.IsChecked != true) return;
        _consent.Accept(LauncherInfo.ConsentVersion, transferAbroad: true, DateTimeOffset.UtcNow);
        ShowLogin();
    }

    private void OnConsentDecline(object sender, RoutedEventArgs e)
    {
        _closingConfirmed = true;
        Close();
    }

    private async void OnRevokeConsent(object sender, RoutedEventArgs e)
    {
        var answer = MessageBox.Show(this,
            "Rızanı geri alırsan oyun kapanır ve launcher'ı yeniden onay verene kadar kullanamazsın. Devam edilsin mi?",
            "Rızamı geri al", MessageBoxButton.YesNo, MessageBoxImage.Warning);
        if (answer != MessageBoxResult.Yes) return;
        _game.KillAll();
        await EndSessionAsync();
        _consent.Revoke();
        ShowConsent();
    }

    // ---------- Giriş ----------

    private void ShowLogin(string? status = null)
    {
        ShowPanel(LoginPanel);
        RevokeButton.Visibility = Visibility.Visible;
        LoginButton.IsEnabled = true;
        StatusText.Text = status ?? "";
    }

    private async void OnLogin(object sender, RoutedEventArgs e)
    {
        if (_config is null || _api is null) return;
        LoginButton.IsEnabled = false;
        StatusText.Text = "Tarayıcıda Discord girişi bekleniyor...";
        try
        {
            using var receiver = LoopbackReceiver.Start(_config.RedirectPorts);
            var (verifier, challenge) = Pkce.Create();
            var state = Pkce.NewState();
            OpenUrl(Pkce.AuthorizeUrl(_config.DiscordClientId, receiver.RedirectUri, state, challenge).AbsoluteUri);
            var code = await receiver.WaitForCodeAsync(state, LoginTimeout, CancellationToken.None);
            Activate();

            StatusText.Text = "Sunucuya bağlanılıyor...";
            var hwid = await Task.Run(HardwareId.Current);
            var res = await _api.StartAsync(new StartRequest(LauncherInfo.Version, LauncherInfo.ConsentVersion, code, verifier, receiver.RedirectUri, hwid), CancellationToken.None);
            HandleStart(res);
        }
        catch (TimeoutException)
        {
            ShowLogin("Discord girişi zaman aşımına uğradı. Tekrar dene.");
        }
        catch (OperationCanceledException)
        {
            ShowLogin("Discord girişi iptal edildi.");
        }
        catch (Exception ex) when (ex is ApiException or InvalidOperationException or IOException)
        {
            ShowLogin($"Giriş yapılamadı: {ex.Message}");
        }
    }

    private void HandleStart(StartResponse res)
    {
        if (!res.Ok)
        {
            switch (res.Error)
            {
                case "banned" when Validators.IsBanCode(res.BanCode):
                    ShowBanned(res.BanCode!);
                    return;
                case "outdated":
                    ShowError($"Launcher sürümün eski (en az {res.MinVersion} gerekli). Yeni sürümü indir.", "İndirme sayfasını aç", () => OpenUrl(_config?.ReleasesUrl));
                    return;
                case "consent_required":
                    ShowError("Aydınlatma metni güncellendi. Yeni launcher sürümünü indirip yeniden onay vermelisin.", "İndirme sayfasını aç", () => OpenUrl(_config?.ReleasesUrl));
                    return;
                case "oauth_failed":
                    ShowLogin("Discord girişi doğrulanamadı. Tekrar dene.");
                    return;
                case "rate_limited":
                    ShowLogin("Çok fazla deneme yapıldı. Bir dakika sonra tekrar dene.");
                    return;
                default:
                    ShowLogin($"Sunucu girişi reddetti ({res.Error}).");
                    return;
            }
        }

        byte[] key;
        try
        {
            key = Convert.FromBase64String(res.SessionKey ?? "");
        }
        catch (FormatException)
        {
            key = [];
        }
        if (key.Length != 32 || !Validators.IsSessionId(res.SessionId) || !Validators.IsConnectAddress(res.ConnectAddress)
            || !Validators.IsDiscordId(res.DiscordId) || res.Rules is null)
        {
            ShowLogin("Sunucudan beklenmeyen yanıt geldi.");
            return;
        }

        _session = new SessionInfo
        {
            SessionId = res.SessionId!,
            SessionKey = key,
            DiscordId = res.DiscordId!,
            Username = res.Username ?? "",
            HeartbeatSeconds = res.HeartbeatSeconds,
            ScanSeconds = res.ScanSeconds,
            ConnectAddress = res.ConnectAddress!,
            Rules = res.Rules,
        };
        StartRunner(_session);
        WelcomeText.Text = $"Hoş geldin, {_session.Username}";
        ShowPanel(ReadyPanel);
        StatusText.Text = "";
    }

    // ---------- Oturum ----------

    private void StartRunner(SessionInfo session)
    {
        var runner = new SessionRunner(_api!, session, new WindowsSystemProbe(), new CachedFileHasher(), new GdiScreenCapture(), _game);
        runner.Banned += (_, code) => Dispatcher.Invoke(() =>
        {
            _session = null;
            ShowBanned(code);
        });
        runner.Ended += (_, error) => Dispatcher.Invoke(() =>
        {
            _session = null;
            ShowLogin(error == "stale"
                ? "Bilgisayarının saati yanlış. Saati otomatik ayarla ve yeniden giriş yap."
                : "Oturum sona erdi, yeniden giriş yap.");
        });
        runner.Status += (_, msg) => Dispatcher.Invoke(() => StatusText.Text = msg);
        _runnerCts = new CancellationTokenSource();
        _ = runner.RunAsync(_runnerCts.Token);
    }

    private void OnPlay(object sender, RoutedEventArgs e)
    {
        if (_session is null) return;
        try
        {
            _game.Launch(_session.ConnectAddress);
            StatusText.Text = "FiveM başlatıldı.";
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception)
        {
            StatusText.Text = $"FiveM başlatılamadı: {ex.Message}";
        }
    }

    private async Task EndSessionAsync()
    {
        _runnerCts?.Cancel();
        _runnerCts?.Dispose();
        _runnerCts = null;
        var session = _session;
        _session = null;
        if (session is null || _api is null) return;
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(3));
            await _api.SendSignedAsync(session, "/session/end", new { }, cts.Token);
        }
        catch (Exception ex) when (ex is ApiException or OperationCanceledException)
        {
            // Kapanışta sunucuya ulaşılamazsa oturum zaten zaman aşımıyla düşer.
        }
    }

    // ---------- Ban / hata ----------

    private void ShowBanned(string banCode)
    {
        _runnerCts?.Cancel();
        BanCodeBox.Text = banCode;
        DiscordButton.Visibility = _config?.DiscordInviteUrl is null ? Visibility.Collapsed : Visibility.Visible;
        ShowPanel(BannedPanel);
        StatusText.Text = "";
    }

    private void OnCopyBanCode(object sender, RoutedEventArgs e)
    {
        try
        {
            Clipboard.SetText(BanCodeBox.Text);
            StatusText.Text = "Ban kodu kopyalandı.";
        }
        catch (System.Runtime.InteropServices.COMException)
        {
            StatusText.Text = "Pano kullanılamadı, kodu elle seçip kopyala.";
        }
    }

    private void OnOpenDiscord(object sender, RoutedEventArgs e) => OpenUrl(_config?.DiscordInviteUrl);

    private void ShowError(string message, string actionText, Action action)
    {
        ErrorText.Text = message;
        ErrorActionButton.Content = actionText;
        _errorAction = action;
        ShowPanel(ErrorPanel);
    }

    private void OnErrorAction(object sender, RoutedEventArgs e) => _errorAction?.Invoke();

    // ---------- Yardımcılar ----------

    private void ShowPanel(FrameworkElement panel)
    {
        foreach (var p in new FrameworkElement[] { ConsentPanel, LoginPanel, ReadyPanel, BannedPanel, ErrorPanel })
        {
            p.Visibility = p == panel ? Visibility.Visible : Visibility.Collapsed;
        }
    }

    /// <summary>Yalnız https adresler tarayıcıda açılır.</summary>
    private void OpenUrl(string? url)
    {
        if (!Validators.IsSafeHttpsUrl(url))
        {
            StatusText.Text = "Bağlantı yapılandırılmamış.";
            return;
        }
        using var _ = Process.Start(new ProcessStartInfo(url!) { UseShellExecute = true });
    }

    protected override void OnClosed(EventArgs e)
    {
        _runnerCts?.Cancel();
        _runnerCts?.Dispose();
        _api?.Dispose();
        base.OnClosed(e);
    }

    private async void OnClosing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (_closingConfirmed || _session is null) return;
        if (_game.IsRunning())
        {
            var answer = MessageBox.Show(this, "Launcher kapanırsa sunucudan düşersin. Yine de kapatılsın mı?",
                "AU_launcher", MessageBoxButton.YesNo, MessageBoxImage.Warning);
            if (answer != MessageBoxResult.Yes)
            {
                e.Cancel = true;
                return;
            }
        }
        e.Cancel = true;
        _closingConfirmed = true;
        await EndSessionAsync();
        Close();
    }
}

