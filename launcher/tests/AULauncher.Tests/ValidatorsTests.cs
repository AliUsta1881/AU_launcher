using AULauncher.Core.Protocol;

namespace AULauncher.Tests;

public class ValidatorsTests
{
    [Theory]
    [InlineData("AU-0000-0000", true)]
    [InlineData("AU-7K2M-9QXD", true)]
    [InlineData("AU-IIII-0000", false)]
    [InlineData("au-7k2m-9qxd", false)]
    [InlineData("AU-7K2M-9QX", false)]
    [InlineData("AU-7K2M-9QXD\n", false)]
    [InlineData(null, false)]
    public void IsBanCode_Input_ReturnsExpected(string? value, bool expected) =>
        Assert.Equal(expected, Validators.IsBanCode(value));

    [Theory]
    [InlineData("cfx.re/join/abc123", true)]
    [InlineData("play.example.com:30120", true)]
    [InlineData("1.2.3.4", true)]
    [InlineData("cfx.re/join/abc123&calc.exe", false)]
    [InlineData("evil.com/../../x", false)]
    [InlineData("host:30120 --flag", false)]
    [InlineData("\"; calc", false)]
    [InlineData("", false)]
    public void IsConnectAddress_Input_ReturnsExpected(string value, bool expected) =>
        Assert.Equal(expected, Validators.IsConnectAddress(value));

    [Theory]
    [InlineData("https://discord.gg/abc", true)]
    [InlineData("https://github.com/x/y/releases", true)]
    [InlineData("http://discord.gg/abc", false)]
    [InlineData("file:///C:/Windows/System32/calc.exe", false)]
    [InlineData("ms-settings:", false)]
    [InlineData("https://user:pass@evil.com", false)]
    [InlineData("https://evil.com:8443/", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData(null, false)]
    public void IsSafeHttpsUrl_Input_ReturnsExpected(string? value, bool expected) =>
        Assert.Equal(expected, Validators.IsSafeHttpsUrl(value));

    [Theory]
    [InlineData("123456789012345678", true)]
    [InlineData("1234", false)]
    [InlineData("12345678901234567a", false)]
    public void IsDiscordId_Input_ReturnsExpected(string value, bool expected) =>
        Assert.Equal(expected, Validators.IsDiscordId(value));
}
