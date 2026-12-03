using AULauncher.Core.Config;
using AULauncher.Core.Game;
using AULauncher.Core.Hwid;

namespace AULauncher.Tests;

public class ConsentStoreTests
{
    [Fact]
    public void HasConsent_NoFile_ReturnsFalse() =>
        Assert.False(new ConsentStore(TestData.TempDir()).HasConsent("2026-12-01"));

    [Fact]
    public void Accept_ThenHasConsent_ReturnsTrueOnlyForSameVersion()
    {
        var store = new ConsentStore(TestData.TempDir());

        store.Accept("2026-12-01", transferAbroad: true, DateTimeOffset.UnixEpoch);

        Assert.True(store.HasConsent("2026-12-01"));
        Assert.False(store.HasConsent("2027-01-01"));
    }

    [Fact]
    public void Accept_WithoutTransferConsent_Throws() =>
        Assert.Throws<InvalidOperationException>(() => new ConsentStore(TestData.TempDir()).Accept("v", transferAbroad: false, DateTimeOffset.UnixEpoch));

    [Fact]
    public void Revoke_AfterAccept_RemovesConsent()
    {
        var store = new ConsentStore(TestData.TempDir());
        store.Accept("v", true, DateTimeOffset.UnixEpoch);

        store.Revoke();

        Assert.False(store.HasConsent("v"));
    }

    [Theory]
    [InlineData("{bozuk")]
    [InlineData("null")]
    [InlineData("{\"version\":\"v\",\"transferAbroad\":false}")]
    public void HasConsent_CorruptOrIncompleteFile_ReturnsFalse(string content)
    {
        var dir = TestData.TempDir();
        File.WriteAllText(Path.Combine(dir, "consent.json"), content);

        Assert.False(new ConsentStore(dir).HasConsent("v"));
    }
}

public class LauncherConfigTests
{
    private static string Write(string json)
    {
        var dir = TestData.TempDir();
        File.WriteAllText(Path.Combine(dir, LauncherConfig.FileName), json);
        return dir;
    }

    [Fact]
    public void Load_ValidFile_ReturnsConfig()
    {
        var dir = Write("""{"serverName":"Test","apiBaseUrl":"https://a.users.cfx.re/AU_launcher/","discordClientId":"123456789012345678","discordInviteUrl":"https://discord.gg/x"}""");

        var c = LauncherConfig.Load(dir);

        Assert.Equal("Test", c.ServerName);
        Assert.Equal([47801, 47802, 47803], c.RedirectPorts);
    }

    [Fact]
    public void Load_ExampleFileShippedWithApp_IsStructurallyValidJson()
    {
        var example = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", "src", "AULauncher.App", "launcher.example.json");
        var dir = TestData.TempDir();
        File.Copy(example, Path.Combine(dir, LauncherConfig.FileName));

        var c = LauncherConfig.Load(dir); // örnekteki discordClientId 0'lardan oluşur ama biçimi geçerlidir

        Assert.StartsWith("https://", c.ApiBaseUrl, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("""{"apiBaseUrl":"http://evil.com/","discordClientId":"123456789012345678"}""")]
    [InlineData("""{"apiBaseUrl":"https://a/","discordClientId":"abc"}""")]
    [InlineData("""{"apiBaseUrl":"https://a/","discordClientId":"123456789012345678","redirectPorts":[80]}""")]
    [InlineData("""{"apiBaseUrl":"https://a/","discordClientId":"123456789012345678","discordInviteUrl":"file:///C:/x.exe"}""")]
    [InlineData("""{"apiBaseUrl":"https://a/","discordClientId":"123456789012345678","releasesUrl":"ms-settings:"}""")]
    [InlineData("{bozuk")]
    public void Load_InvalidFile_Throws(string json) =>
        Assert.ThrowsAny<Exception>(() => LauncherConfig.Load(Write(json)));

    [Fact]
    public void Load_MissingFile_ThrowsWithHelpfulMessage()
    {
        var ex = Assert.Throws<InvalidOperationException>(() => LauncherConfig.Load(TestData.TempDir()));
        Assert.Contains("launcher.example.json", ex.Message, StringComparison.Ordinal);
    }

    private const string EmbeddedJson = """{"serverName":"Gomulu","apiBaseUrl":"https://g.users.cfx.re/AU_launcher/","discordClientId":"223456789012345678"}""";

    [Fact]
    public void Load_NoFileWithEmbedded_UsesEmbedded()
    {
        var c = LauncherConfig.Load(TestData.TempDir(), EmbeddedJson);

        Assert.Equal("Gomulu", c.ServerName);
    }

    [Fact]
    public void Load_FileAndEmbedded_FileWins()
    {
        var dir = Write("""{"serverName":"Dosya","apiBaseUrl":"https://a.users.cfx.re/AU_launcher/","discordClientId":"123456789012345678"}""");

        var c = LauncherConfig.Load(dir, EmbeddedJson);

        Assert.Equal("Dosya", c.ServerName);
    }

    [Theory]
    [InlineData("{bozuk")]
    [InlineData("""{"apiBaseUrl":"http://evil.example/","discordClientId":"123456789012345678"}""")]
    [InlineData("null")]
    public void Load_InvalidEmbedded_Throws(string json) =>
        Assert.ThrowsAny<Exception>(() => LauncherConfig.Load(TestData.TempDir(), json));

    [Fact]
    public void Load_OversizedEmbedded_Throws() =>
        Assert.Throws<InvalidOperationException>(() => LauncherConfig.Load(TestData.TempDir(), new string(' ', 70 * 1024)));
}

public class HardwareIdTests
{
    [Fact]
    public void Compute_SameInputs_IsStableAndCaseInsensitive()
    {
        var a = HardwareId.Compute("ABCD-1234", 0xDEADBEEF);
        var b = HardwareId.Compute(" abcd-1234 ", 0xDEADBEEF);

        Assert.Equal(a, b);
        Assert.Matches("^[0-9a-f]{64}$", a);
        Assert.DoesNotContain("abcd", a, StringComparison.Ordinal);
    }

    [Fact]
    public void Compute_DifferentSerial_ChangesHash() =>
        Assert.NotEqual(HardwareId.Compute("g", 1), HardwareId.Compute("g", 2));

    [Fact]
    public void Current_OnThisMachine_ReturnsHex() =>
        Assert.Matches("^[0-9a-f]{64}$", HardwareId.Current());
}

public class FiveMControllerTests
{
    [Theory]
    [InlineData("FiveM", true)]
    [InlineData("FiveM_GTAProcess", true)]
    [InlineData("FiveM_b3258_GTAProcess", true)]
    [InlineData("fivem_ChromeBrowser", true)]
    [InlineData("chrome", false)]
    [InlineData("NotFiveM", false)]
    public void IsFiveMProcessName_Input_ReturnsExpected(string name, bool expected) =>
        Assert.Equal(expected, FiveMController.IsFiveMProcessName(name));

    [Theory]
    [InlineData("cfx.re/join/abc&calc")]
    [InlineData("x\" & calc.exe & \"")]
    public void Launch_MaliciousAddress_ThrowsWithoutStartingProcess(string address) =>
        Assert.Throws<InvalidOperationException>(() => new FiveMController().Launch(address));
}
