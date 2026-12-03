using System.Text.RegularExpressions;
using AULauncher.Core.Api;

namespace AULauncher.Core.Scanning;

public sealed record ProcessEntry(int Pid, string Name, string? Path);

public sealed record SystemSnapshot(
    IReadOnlyList<ProcessEntry> Processes,
    IReadOnlyList<string> WindowTitles,
    IReadOnlyList<string> Drivers);

/// <summary>Sistem görüntüsünü sunucudan gelen kurallarla karşılaştırır. Saf mantık: test edilebilir.</summary>
public sealed class RuleMatcher
{
    public const int MaxFindings = 50;
    public const int MaxTitleLength = 256;
    public const int MaxPathLength = 520;
    public const int MaxNameLength = 128;
    private static readonly TimeSpan RegexTimeout = TimeSpan.FromMilliseconds(50);

    private readonly Dictionary<string, int> _processNames;
    private readonly Dictionary<string, int> _fileHashes;
    private readonly Dictionary<string, int> _driverNames;
    private readonly List<(int Index, Regex Regex)> _windowPatterns = [];

    public RuleMatcher(ScanRules rules)
    {
        ArgumentNullException.ThrowIfNull(rules);
        Rules = rules;
        _processNames = IndexOf(rules.ProcessNames);
        _fileHashes = IndexOf(rules.FileHashes);
        _driverNames = IndexOf(rules.DriverNames);
        for (var i = 0; i < rules.WindowTitlePatterns.Count; i++)
        {
            try
            {
                _windowPatterns.Add((i, new Regex(rules.WindowTitlePatterns[i],
                    RegexOptions.IgnoreCase | RegexOptions.CultureInvariant, RegexTimeout)));
            }
            catch (ArgumentException)
            {
                // Bozuk desen atlanır; diğer kurallar çalışmaya devam eder.
            }
        }
    }

    public ScanRules Rules { get; }

    public int InvalidPatternCount => Rules.WindowTitlePatterns.Count - _windowPatterns.Count;

    public IReadOnlyList<Finding> Match(SystemSnapshot snapshot, Func<string, string?> hashFile)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        ArgumentNullException.ThrowIfNull(hashFile);
        var findings = new List<Finding>();
        var seen = new HashSet<string>(StringComparer.Ordinal);

        void Add(Finding f)
        {
            if (findings.Count < MaxFindings && seen.Add($"{f.Kind}|{f.RuleId}|{f.Path}|{f.Title}|{f.Name}")) findings.Add(f);
        }

        foreach (var p in snapshot.Processes)
        {
            var name = p.Name.ToLowerInvariant();
            var path = p.Path is { Length: <= MaxPathLength } ? p.Path : null;
            var safeName = name.Length <= MaxNameLength ? name : null;
            string? hash = null;
            if (path is not null && _fileHashes.Count > 0) hash = hashFile(path);

            if (safeName is not null && _processNames.TryGetValue(safeName, out var pi))
            {
                // Kanıt için hash: kural listesinde hash yoksa da eşleşen süreç için bir kez hesaplanır.
                hash ??= path is not null ? hashFile(path) : null;
                Add(new Finding("process", $"p:{pi}", Name: safeName, Path: path, Sha256: hash));
            }
            if (hash is not null && _fileHashes.TryGetValue(hash, out var hi))
            {
                Add(new Finding("file", $"h:{hi}", Name: safeName, Path: path, Sha256: hash));
            }
        }

        foreach (var title in snapshot.WindowTitles)
        {
            if (string.IsNullOrEmpty(title)) continue;
            var t = title.Length > MaxTitleLength ? title[..MaxTitleLength] : title;
            foreach (var (index, regex) in _windowPatterns)
            {
                bool hit;
                try
                {
                    hit = regex.IsMatch(t);
                }
                catch (RegexMatchTimeoutException)
                {
                    hit = false; // Kötü desen launcher'ı kilitleyemez.
                }
                if (hit) Add(new Finding("window", $"w:{index}", Title: t));
            }
        }

        foreach (var driver in snapshot.Drivers)
        {
            var name = driver.ToLowerInvariant();
            if (name.Length <= MaxNameLength && _driverNames.TryGetValue(name, out var di))
            {
                Add(new Finding("driver", $"d:{di}", Name: name));
            }
        }

        return findings;
    }

    private static Dictionary<string, int> IndexOf(IReadOnlyList<string> list)
    {
        var map = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var i = 0; i < list.Count; i++) map.TryAdd(list[i].ToLowerInvariant(), i);
        return map;
    }
}
