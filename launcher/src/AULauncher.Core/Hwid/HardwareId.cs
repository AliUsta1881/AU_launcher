using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using AULauncher.Core.Scanning;
using Microsoft.Win32;

namespace AULauncher.Core.Hwid;

/// <summary>
/// Bilgisayar kimliği: SHA256(MachineGuid | sistem birimi seri no). Ham değerler sunucuya gitmez;
/// sunucu bu özeti gizli pepper ile tekrar HMAC'ler.
/// </summary>
public static unsafe class HardwareId
{
    public static string Compute(string machineGuid, uint volumeSerial)
    {
        var text = $"{machineGuid.Trim().ToLowerInvariant()}|{volumeSerial.ToString("x8", CultureInfo.InvariantCulture)}";
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));
    }

    public static string Current()
    {
        using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
            .OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
        var guid = key?.GetValue("MachineGuid") as string ?? "";
        var root = Path.GetPathRoot(Environment.SystemDirectory) ?? @"C:\";
        NativeMethods.GetVolumeInformation(root, null, 0, out var serial, out _, out _, null, 0);
        return Compute(guid, serial);
    }
}
