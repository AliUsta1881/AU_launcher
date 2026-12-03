using System.Diagnostics;
using AULauncher.Core.Protocol;

namespace AULauncher.Core.Game;

public interface IGameController
{
    void Launch(string connectAddress);
    bool IsRunning();
    void KillAll();
}

/// <summary>FiveM'i fivem://connect ile başlatır, süreçlerini izler. FiveM süreçlerine yalnız Kill uygular.</summary>
public sealed class FiveMController : IGameController
{
    public void Launch(string connectAddress)
    {
        // Sunucudan gelen adres doğrulanmadan URI'ye konmaz (keyfi protokol çalıştırma engeli).
        if (!Validators.IsConnectAddress(connectAddress)) throw new InvalidOperationException("Sunucu adresi geçersiz.");
        using var _ = Process.Start(new ProcessStartInfo($"fivem://connect/{connectAddress}") { UseShellExecute = true });
    }

    public bool IsRunning()
    {
        var found = false;
        foreach (var p in FindAll())
        {
            found = true;
            p.Dispose();
        }
        return found;
    }

    public void KillAll()
    {
        foreach (var p in FindAll())
        {
            using (p)
            {
                try
                {
                    p.Kill(entireProcessTree: true);
                }
                catch (Exception ex) when (ex is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException)
                {
                    // Süreç zaten kapanmış ya da erişim yok.
                }
            }
        }
    }

    internal static bool IsFiveMProcessName(string name) =>
        name.StartsWith("FiveM", StringComparison.OrdinalIgnoreCase);

    private static IEnumerable<Process> FindAll()
    {
        foreach (var p in Process.GetProcesses())
        {
            string name;
            try
            {
                name = p.ProcessName;
            }
            catch (InvalidOperationException)
            {
                p.Dispose();
                continue;
            }
            if (IsFiveMProcessName(name)) yield return p;
            else p.Dispose();
        }
    }
}
