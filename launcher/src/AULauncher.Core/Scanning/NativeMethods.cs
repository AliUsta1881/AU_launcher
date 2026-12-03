using System.Runtime.InteropServices;

namespace AULauncher.Core.Scanning;

/// <summary>Yalnız okuma amaçlı Win32 çağrıları. Başka sürecin belleğine erişilmez, enjeksiyon yapılmaz.</summary>
internal static unsafe partial class NativeMethods
{
    public const uint ProcessQueryLimitedInformation = 0x1000;

    [LibraryImport("kernel32.dll", SetLastError = true)]
    public static partial nint OpenProcess(uint access, [MarshalAs(UnmanagedType.Bool)] bool inherit, uint pid);

    [LibraryImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool CloseHandle(nint handle);

    [LibraryImport("kernel32.dll", EntryPoint = "QueryFullProcessImageNameW", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool QueryFullProcessImageName(nint process, uint flags, char* buffer, ref uint size);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool EnumWindows(delegate* unmanaged<nint, nint, int> callback, nint param);

    [LibraryImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool IsWindowVisible(nint hwnd);

    [LibraryImport("user32.dll", EntryPoint = "GetWindowTextLengthW")]
    public static partial int GetWindowTextLength(nint hwnd);

    [LibraryImport("user32.dll", EntryPoint = "GetWindowTextW")]
    public static partial int GetWindowText(nint hwnd, char* buffer, int max);

    [LibraryImport("kernel32.dll", EntryPoint = "K32EnumDeviceDrivers", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool EnumDeviceDrivers(nint* drivers, uint cb, out uint needed);

    [LibraryImport("kernel32.dll", EntryPoint = "K32GetDeviceDriverBaseNameW")]
    public static partial uint GetDeviceDriverBaseName(nint imageBase, char* name, uint size);

    [LibraryImport("kernel32.dll", EntryPoint = "GetVolumeInformationW", StringMarshalling = StringMarshalling.Utf16, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    public static partial bool GetVolumeInformation(string root, char* name, uint nameSize, out uint serial, out uint maxComponent, out uint flags, char* fs, uint fsSize);

    [LibraryImport("user32.dll")]
    public static partial int GetSystemMetrics(int index);
}
