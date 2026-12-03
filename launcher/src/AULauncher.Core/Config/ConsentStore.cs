using System.Text.Json;
using AULauncher.Core.Api;

namespace AULauncher.Core.Config;

public sealed record ConsentRecord(string Version, DateTimeOffset AcceptedAtUtc, bool TransferAbroad);

/// <summary>KVKK açık rıza kaydı: %LOCALAPPDATA%\AU_launcher\consent.json. Rıza geri alınabilir.</summary>
public sealed class ConsentStore
{
    private readonly string _file;

    public ConsentStore(string? directory = null)
    {
        var dir = directory ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AU_launcher");
        _file = Path.Combine(dir, "consent.json");
    }

    public bool HasConsent(string version)
    {
        var record = Read();
        return record is not null && record.Version == version && record.TransferAbroad;
    }

    public void Accept(string version, bool transferAbroad, DateTimeOffset now)
    {
        if (!transferAbroad) throw new InvalidOperationException("Yurt dışına aktarım rızası olmadan devam edilemez.");
        Directory.CreateDirectory(Path.GetDirectoryName(_file)!);
        var tmp = _file + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(new ConsentRecord(version, now, transferAbroad), Json.Options));
        File.Move(tmp, _file, overwrite: true);
    }

    public void Revoke()
    {
        if (File.Exists(_file)) File.Delete(_file);
    }

    private ConsentRecord? Read()
    {
        try
        {
            if (!File.Exists(_file) || new FileInfo(_file).Length > 4096) return null;
            return JsonSerializer.Deserialize<ConsentRecord>(File.ReadAllText(_file), Json.Options);
        }
        catch (Exception ex) when (ex is JsonException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }
}
