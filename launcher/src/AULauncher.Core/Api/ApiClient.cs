using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using AULauncher.Core.Protocol;

namespace AULauncher.Core.Api;

public sealed class ApiException : Exception
{
    public ApiException(string error, HttpStatusCode? status = null)
        : base($"API hatası: {error}")
    {
        Error = error;
        Status = status;
    }

    public ApiException() : this("unknown") { }

    public ApiException(string message, Exception inner) : base(message, inner)
    {
        Error = "network";
    }

    public string Error { get; } = "unknown";
    public HttpStatusCode? Status { get; }
}

/// <summary>AU_launcher sunucu API istemcisi. İmzalı istekler sırayla gönderilir (seq sırası bozulmasın).</summary>
public sealed class ApiClient : IDisposable
{
    private const int MaxResponseBytes = 1024 * 1024;
    private readonly HttpClient _http;
    private readonly Uri _base;
    private readonly TimeProvider _time;
    private readonly SemaphoreSlim _signedLock = new(1, 1);
    private long _seq;

    public ApiClient(string baseUrl, HttpMessageHandler? handler = null, TimeProvider? time = null)
    {
        _base = ValidateBaseUrl(baseUrl);
        _time = time ?? TimeProvider.System;
        // Yönlendirme takip edilmez: https -> http düşürmesi ya da başka hosta sızma olmasın.
        handler ??= new SocketsHttpHandler
        {
            AllowAutoRedirect = false,
            UseCookies = false,
            ConnectTimeout = TimeSpan.FromSeconds(10),
        };
        _http = new HttpClient(handler, disposeHandler: true)
        {
            Timeout = TimeSpan.FromSeconds(60),
            MaxResponseContentBufferSize = MaxResponseBytes,
        };
        _http.DefaultRequestHeaders.UserAgent.Add(new ProductInfoHeaderValue("AU_launcher", LauncherInfo.Version));
    }

    /// <summary>Yalnız https; geliştirme için http yalnız loopback adreste. Kullanıcı bilgisi/sorgu/parça yasak.</summary>
    public static Uri ValidateBaseUrl(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) throw new ArgumentException("apiBaseUrl geçersiz", nameof(url));
        var secure = uri.Scheme == Uri.UriSchemeHttps;
        var localDev = uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback;
        if (!secure && !localDev) throw new ArgumentException("apiBaseUrl https olmalı", nameof(url));
        if (!string.IsNullOrEmpty(uri.UserInfo) || !string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment))
        {
            throw new ArgumentException("apiBaseUrl kullanıcı bilgisi, sorgu ya da parça içeremez", nameof(url));
        }
        var text = uri.GetLeftPart(UriPartial.Path);
        return new Uri(text.EndsWith('/') ? text : text + "/");
    }

    public async Task<StartResponse> StartAsync(StartRequest request, CancellationToken ct)
    {
        var body = JsonSerializer.Serialize(request, Json.Options);
        var (_, text) = await PostAsync("session/start", body, ct).ConfigureAwait(false);
        return Deserialize<StartResponse>(text);
    }

    /// <summary>Oturum anahtarıyla imzalı istek. Ağ hatasında ApiException(network) fırlatır.</summary>
    public async Task<SignedResponse> SendSignedAsync(SessionInfo session, string path, object payload, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(session);
        var payloadText = JsonSerializer.Serialize(payload, payload.GetType(), Json.Options);
        await _signedLock.WaitAsync(ct).ConfigureAwait(false);
        try
        {
            var seq = Interlocked.Increment(ref _seq);
            var ts = _time.GetUtcNow().ToUnixTimeSeconds();
            var sig = Signer.Sign(session.SessionKey, path, session.SessionId, seq, ts, payloadText);
            var envelope = JsonSerializer.Serialize(new { sessionId = session.SessionId, seq, ts, payload = payloadText, sig });
            var (_, text) = await PostAsync(path.TrimStart('/'), envelope, ct).ConfigureAwait(false);
            return Deserialize<SignedResponse>(text);
        }
        finally
        {
            _signedLock.Release();
        }
    }

    private async Task<(HttpStatusCode status, string text)> PostAsync(string relative, string json, CancellationToken ct)
    {
        using var content = new StringContent(json, Encoding.UTF8, "application/json");
        HttpResponseMessage response;
        try
        {
            response = await _http.PostAsync(new Uri(_base, relative), content, ct).ConfigureAwait(false);
        }
        catch (HttpRequestException ex)
        {
            throw new ApiException("Sunucuya ulaşılamadı", ex);
        }
        catch (TaskCanceledException ex) when (!ct.IsCancellationRequested)
        {
            throw new ApiException("Sunucu zaman aşımı", ex);
        }

        using (response)
        {
            var code = (int)response.StatusCode;
            if (code is >= 300 and < 400) throw new ApiException("redirect_refused", response.StatusCode);
            var mediaType = response.Content.Headers.ContentType?.MediaType;
            if (mediaType != "application/json") throw new ApiException("bad_content_type", response.StatusCode);
            string text;
            try
            {
                text = await response.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            }
            catch (HttpRequestException ex)
            {
                throw new ApiException("Yanıt okunamadı", ex);
            }
            return (response.StatusCode, text);
        }
    }

    private static T Deserialize<T>(string text)
    {
        try
        {
            return JsonSerializer.Deserialize<T>(text, Json.Options) ?? throw new ApiException("bad_response");
        }
        catch (JsonException)
        {
            throw new ApiException("bad_response");
        }
    }

    public void Dispose()
    {
        _http.Dispose();
        _signedLock.Dispose();
    }
}
