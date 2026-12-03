using System.Reflection;

namespace AULauncher.Core;

public static class LauncherInfo
{
    /// <summary>Derleme sürümü (Directory.Build.props: Version), "1.0.0" biçiminde.</summary>
    public static string Version { get; } = ReadVersion();

    /// <summary>Launcher'a gömülü KVKK metninin sürümü. Metin değişince artırılır, sunucuda au_launcher_consent_version da güncellenir.</summary>
    public const string ConsentVersion = "2026-12-01";

    private static string ReadVersion()
    {
        var v = typeof(LauncherInfo).Assembly.GetName().Version ?? new Version(0, 0, 0);
        return $"{v.Major}.{v.Minor}.{v.Build}";
    }
}
