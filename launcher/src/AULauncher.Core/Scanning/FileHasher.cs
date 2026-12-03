using System.Security.Cryptography;

namespace AULauncher.Core.Scanning;

public interface IFileHasher
{
    /// <summary>Dosyanın SHA256'sı (küçük harf hex) ya da okunamıyorsa null.</summary>
    string? Hash(string path);
}

/// <summary>Boyut + değişiklik zamanına göre önbellekli SHA256. Büyük dosyalar hashlenmez.</summary>
public sealed class CachedFileHasher : IFileHasher
{
    public const long MaxFileBytes = 256L * 1024 * 1024;
    private const int MaxCacheEntries = 4096;
    private readonly Dictionary<string, (long Size, DateTime Modified, string Hash)> _cache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Lock _lock = new();

    public string? Hash(string path)
    {
        try
        {
            var info = new FileInfo(path);
            if (!info.Exists || info.Length > MaxFileBytes) return null;
            lock (_lock)
            {
                if (_cache.TryGetValue(path, out var c) && c.Size == info.Length && c.Modified == info.LastWriteTimeUtc) return c.Hash;
            }
            string hash;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            {
                hash = Convert.ToHexStringLower(SHA256.HashData(stream));
            }
            lock (_lock)
            {
                if (_cache.Count >= MaxCacheEntries) _cache.Clear();
                _cache[path] = (info.Length, info.LastWriteTimeUtc, hash);
            }
            return hash;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return null;
        }
    }
}
