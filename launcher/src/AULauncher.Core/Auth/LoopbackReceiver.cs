using System.Net;
using System.Net.Sockets;
using System.Text;

namespace AULauncher.Core.Auth;

/// <summary>
/// Discord'un yönlendirmesini yalnız 127.0.0.1 üzerinde dinler. Kendi küçük HTTP ayrıştırıcısı var:
/// en fazla 8 KB başlık okunur, gelen veri yanıta asla yansıtılmaz.
/// </summary>
public sealed class LoopbackReceiver : IDisposable
{
    private const int MaxHeadBytes = 8 * 1024;
    private static readonly TimeSpan ClientReadTimeout = TimeSpan.FromSeconds(5);
    private readonly TcpListener _listener;

    private LoopbackReceiver(TcpListener listener, int port)
    {
        _listener = listener;
        Port = port;
    }

    public int Port { get; }

    public string RedirectUri => $"http://127.0.0.1:{Port}/callback";

    public IPEndPoint LocalEndpoint => (IPEndPoint)_listener.LocalEndpoint;

    /// <summary>Listedeki ilk boş portta dinlemeye başlar. Hiçbiri boş değilse istisna fırlatır.</summary>
    public static LoopbackReceiver Start(IReadOnlyList<int> ports)
    {
        ArgumentNullException.ThrowIfNull(ports);
        foreach (var port in ports)
        {
            var listener = new TcpListener(IPAddress.Loopback, port);
            listener.Server.ExclusiveAddressUse = true;
            try
            {
                listener.Start(4);
                return new LoopbackReceiver(listener, port);
            }
            catch (SocketException)
            {
                listener.Dispose();
            }
        }
        throw new InvalidOperationException("Giriş için yerel port açılamadı (47801-47803 kullanımda).");
    }

    /// <summary>Geçerli kod gelene, kullanıcı reddedene ya da süre dolana kadar bekler.</summary>
    public async Task<string> WaitForCodeAsync(string expectedState, TimeSpan timeout, CancellationToken ct)
    {
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(timeout);
        while (true)
        {
            TcpClient client;
            try
            {
                client = await _listener.AcceptTcpClientAsync(cts.Token).ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!ct.IsCancellationRequested)
            {
                throw new TimeoutException("Discord girişi zaman aşımına uğradı.");
            }

            using (client)
            {
                var head = await ReadHeadAsync(client, cts.Token).ConfigureAwait(false);
                var result = CallbackParser.Parse(head ?? "", expectedState);
                switch (result.Kind)
                {
                    case CallbackKind.Code:
                        await RespondAsync(client, 200, "Giriş başarılı. Bu sekmeyi kapatıp launcher'a dönebilirsin.").ConfigureAwait(false);
                        return result.Code!;
                    case CallbackKind.Denied:
                        await RespondAsync(client, 200, "Giriş iptal edildi. Launcher'a dön.").ConfigureAwait(false);
                        throw new OperationCanceledException("Discord girişi reddedildi.");
                    case CallbackKind.Ignore:
                        await RespondAsync(client, 404, "Bulunamadı.").ConfigureAwait(false);
                        break;
                    default:
                        await RespondAsync(client, 400, "Geçersiz istek.").ConfigureAwait(false);
                        break;
                }
            }
        }
    }

    private static async Task<string?> ReadHeadAsync(TcpClient client, CancellationToken ct)
    {
        using var readCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        readCts.CancelAfter(ClientReadTimeout);
        var stream = client.GetStream();
        var buffer = new byte[MaxHeadBytes];
        var total = 0;
        try
        {
            while (total < buffer.Length)
            {
                var read = await stream.ReadAsync(buffer.AsMemory(total), readCts.Token).ConfigureAwait(false);
                if (read == 0) break;
                total += read;
                if (Encoding.ASCII.GetString(buffer, 0, total).Contains("\r\n\r\n", StringComparison.Ordinal)) break;
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return null;
        }
        catch (IOException)
        {
            return null;
        }
        return Encoding.ASCII.GetString(buffer, 0, total);
    }

    private static async Task RespondAsync(TcpClient client, int status, string message)
    {
        var reason = status switch { 200 => "OK", 404 => "Not Found", _ => "Bad Request" };
        // Yanıt sabit metinden üretilir; istekten gelen hiçbir şey eklenmez.
        var html = $"<!doctype html><html lang=\"tr\"><meta charset=\"utf-8\"><title>AU_launcher</title><body style=\"font-family:sans-serif;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0\"><p>{WebUtility.HtmlEncode(message)}</p></body></html>";
        var body = Encoding.UTF8.GetBytes(html);
        var header = Encoding.ASCII.GetBytes(
            $"HTTP/1.1 {status} {reason}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {body.Length}\r\n" +
            "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; style-src 'unsafe-inline'\r\n" +
            "Referrer-Policy: no-referrer\r\nConnection: close\r\n\r\n");
        try
        {
            var stream = client.GetStream();
            await stream.WriteAsync(header).ConfigureAwait(false);
            await stream.WriteAsync(body).ConfigureAwait(false);
        }
        catch (IOException)
        {
            // Tarayıcı bağlantıyı erken kapattıysa önemli değil.
        }
    }

    public void Dispose() => _listener.Dispose();
}
