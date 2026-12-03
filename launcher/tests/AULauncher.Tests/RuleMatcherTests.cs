using System.Diagnostics;
using AULauncher.Core.Api;
using AULauncher.Core.Scanning;

namespace AULauncher.Tests;

public class RuleMatcherTests
{
    private static readonly string CheatHash = new('a', 64);

    private static ScanRules Rules(string[]? windows = null) => new(
        "v1",
        ["cheat.exe"],
        [CheatHash],
        windows ?? ["^Evil Menu"],
        ["evil.sys"]);

    private static SystemSnapshot Snapshot(ProcessEntry[]? processes = null, string[]? windows = null, string[]? drivers = null) =>
        new(processes ?? [], windows ?? [], drivers ?? []);

    [Fact]
    public void Match_CleanSystem_ReturnsNothing()
    {
        var m = new RuleMatcher(Rules());

        var f = m.Match(Snapshot([new ProcessEntry(1, "notepad.exe", @"C:\Windows\notepad.exe")], ["Belgesiz - Not Defteri"], ["ntfs.sys"]), _ => new string('b', 64));

        Assert.Empty(f);
    }

    [Fact]
    public void Match_ProcessNameDifferentCase_IsDetectedWithHash()
    {
        var m = new RuleMatcher(Rules());

        var f = Assert.Single(m.Match(Snapshot([new ProcessEntry(1, "CHEAT.EXE", @"C:\x\CHEAT.EXE")]), _ => new string('c', 64)));

        Assert.Equal("process", f.Kind);
        Assert.Equal("p:0", f.RuleId);
        Assert.Equal("cheat.exe", f.Name);
        Assert.Equal(new string('c', 64), f.Sha256);
    }

    [Fact]
    public void Match_RenamedFileWithKnownHash_IsDetected()
    {
        var m = new RuleMatcher(Rules());

        var f = Assert.Single(m.Match(Snapshot([new ProcessEntry(1, "masum.exe", @"C:\x\masum.exe")]), _ => CheatHash));

        Assert.Equal("file", f.Kind);
        Assert.Equal("h:0", f.RuleId);
    }

    [Fact]
    public void Match_WindowTitleAndDriver_AreDetected()
    {
        var m = new RuleMatcher(Rules());

        var f = m.Match(Snapshot(windows: ["Evil Menu v3"], drivers: ["EVIL.SYS"]), _ => null);

        Assert.Contains(f, x => x.Kind == "window" && x.RuleId == "w:0" && x.Title == "Evil Menu v3");
        Assert.Contains(f, x => x.Kind == "driver" && x.RuleId == "d:0" && x.Name == "evil.sys");
    }

    [Fact]
    public void Ctor_InvalidRegex_IsSkippedAndOthersStillWork()
    {
        var m = new RuleMatcher(Rules(["(bozuk", "^Evil Menu"]));

        var f = Assert.Single(m.Match(Snapshot(windows: ["Evil Menu"]), _ => null));

        Assert.Equal(1, m.InvalidPatternCount);
        Assert.Equal("w:1", f.RuleId);
    }

    [Fact]
    public void Match_CatastrophicRegex_TimesOutQuicklyWithoutFinding()
    {
        var m = new RuleMatcher(Rules(["^(a+)+$"]));
        var sw = Stopwatch.StartNew();

        var f = m.Match(Snapshot(windows: [new string('a', 40) + "!"]), _ => null);

        Assert.Empty(f);
        Assert.True(sw.Elapsed < TimeSpan.FromSeconds(2), $"süre {sw.Elapsed}");
    }

    [Fact]
    public void Match_LongTitleAndPath_AreBoundedForServerLimits()
    {
        var m = new RuleMatcher(Rules(["^Evil"]));
        var longPath = @"C:\" + new string('x', 600) + @"\cheat.exe";

        var f = m.Match(Snapshot([new ProcessEntry(1, "cheat.exe", longPath)], ["Evil" + new string('z', 1000)]), _ => null);

        var w = Assert.Single(f, x => x.Kind == "window");
        Assert.Equal(RuleMatcher.MaxTitleLength, w.Title!.Length);
        var p = Assert.Single(f, x => x.Kind == "process");
        Assert.Null(p.Path);
    }

    [Fact]
    public void Match_ManyDuplicates_IsDedupedAndCapped()
    {
        var m = new RuleMatcher(Rules());
        var procs = Enumerable.Range(0, 200).Select(i => new ProcessEntry(i, "cheat.exe", $@"C:\{i}\cheat.exe")).ToArray();
        var dupWindows = Enumerable.Repeat("Evil Menu", 30).ToArray();

        var f = m.Match(Snapshot(procs, dupWindows), _ => null);

        Assert.Equal(RuleMatcher.MaxFindings, f.Count);
        Assert.Equal(f.Count, f.Distinct().Count());
    }
}
