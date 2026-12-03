using System.Diagnostics;
using System.Runtime.InteropServices;

namespace AULauncher.Core.Scanning;

public interface ISystemProbe
{
    SystemSnapshot Capture();
}

/// <summary>Süreçler, görünür pencere başlıkları ve yüklü sürücülerin listesini çıkarır (yalnız okuma).</summary>
public sealed unsafe class WindowsSystemProbe : ISystemProbe
{
    private const int MaxWindows = 2048;

    public SystemSnapshot Capture() => new(ReadProcesses(), ReadWindowTitles(), ReadDrivers());

    private static List<ProcessEntry> ReadProcesses()
    {
        var list = new List<ProcessEntry>();
        foreach (var process in Process.GetProcesses())
        {
            using (process)
            {
                int pid;
                try
                {
                    pid = process.Id;
                }
                catch (InvalidOperationException)
                {
                    continue;
                }
                var path = ImagePath((uint)pid);
                var name = path is not null ? Path.GetFileName(path) : SafeName(process) + ".exe";
                if (!string.IsNullOrEmpty(name)) list.Add(new ProcessEntry(pid, name, path));
            }
        }
        return list;
    }

    private static string SafeName(Process p)
    {
        try
        {
            return p.ProcessName;
        }
        catch (InvalidOperationException)
        {
            return "";
        }
    }

    private static string? ImagePath(uint pid)
    {
        var handle = NativeMethods.OpenProcess(NativeMethods.ProcessQueryLimitedInformation, false, pid);
        if (handle == 0) return null;
        try
        {
            var buffer = stackalloc char[1024];
            uint size = 1024;
            return NativeMethods.QueryFullProcessImageName(handle, 0, buffer, ref size) ? new string(buffer, 0, (int)size) : null;
        }
        finally
        {
            NativeMethods.CloseHandle(handle);
        }
    }

    private static List<string> ReadWindowTitles()
    {
        var titles = new List<string>();
        var handle = GCHandle.Alloc(titles);
        try
        {
            NativeMethods.EnumWindows(&EnumWindowCallback, GCHandle.ToIntPtr(handle));
        }
        finally
        {
            handle.Free();
        }
        return titles;
    }

    [UnmanagedCallersOnly]
    private static int EnumWindowCallback(nint hwnd, nint param)
    {
        var titles = (List<string>)GCHandle.FromIntPtr(param).Target!;
        if (titles.Count >= MaxWindows) return 0;
        if (!NativeMethods.IsWindowVisible(hwnd)) return 1;
        var length = NativeMethods.GetWindowTextLength(hwnd);
        if (length <= 0) return 1;
        length = Math.Min(length, 512);
        var buffer = stackalloc char[length + 1];
        var copied = NativeMethods.GetWindowText(hwnd, buffer, length + 1);
        if (copied > 0) titles.Add(new string(buffer, 0, copied));
        return 1;
    }

    private static List<string> ReadDrivers()
    {
        var names = new List<string>();
        NativeMethods.EnumDeviceDrivers(null, 0, out var needed);
        if (needed == 0) return names;
        var count = (int)(needed / (uint)sizeof(nint)) + 16;
        var bases = new nint[count];
        fixed (nint* p = bases)
        {
            if (!NativeMethods.EnumDeviceDrivers(p, (uint)(count * sizeof(nint)), out needed)) return names;
        }
        var actual = Math.Min(count, (int)(needed / (uint)sizeof(nint)));
        var buffer = stackalloc char[260];
        for (var i = 0; i < actual; i++)
        {
            var len = NativeMethods.GetDeviceDriverBaseName(bases[i], buffer, 260);
            if (len > 0) names.Add(new string(buffer, 0, (int)len));
        }
        return names;
    }
}
