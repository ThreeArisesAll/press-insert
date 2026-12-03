using System.Text;
using PressInsert.Core.Contracts;
using PressInsert.Core.Parsing;
using Xunit;

namespace PressInsert.Core.Tests;

public sealed class RapidExpressionParserAndTriggerBufferTests
{
    private readonly RapidExpressionParser _parser = new();

    [Theory]
    [InlineData("*-123", "*-", 123L, 5)]
    [InlineData("--456", "--", 456L, 5)]
    [InlineData("=-789", "=-", 789L, 5)]
    [InlineData("abc*-42", "*-", 42L, 4)]
    public void ExtractDirectTrigger_SingleId_AllThreePrefixes(
        string buffer,
        string expectedPrefix,
        long expectedId,
        int expectedCharCount)
    {
        var result = _parser.ExtractDirectTrigger(buffer);

        Assert.NotNull(result);
        Assert.Equal(expectedPrefix, result.Prefix);
        Assert.Equal(expectedCharCount, result.TriggerCharCount);
        Assert.Single(result.Tokens);
        Assert.Equal(RapidToken.FromId(expectedId), result.Tokens[0]);
    }

    [Fact]
    public void ExtractDirectTrigger_MixedIdAndAlias_WithPlusAndComma()
    {
        var result = _parser.ExtractDirectTrigger("hello =-3+Hello_World,99");

        Assert.NotNull(result);
        Assert.Equal("=-", result.Prefix);
        Assert.Equal(18, result.TriggerCharCount);
        Assert.Equal(
            [
                RapidToken.FromId(3),
                RapidToken.FromAlias("hello_world"),
                RapidToken.FromId(99),
            ],
            result.Tokens);
    }

    [Fact]
    public void ExtractDirectTrigger_RightmostPrefixWins()
    {
        var result = _parser.ExtractDirectTrigger("*-12 and --34 and =-56+78");

        Assert.NotNull(result);
        Assert.Equal("=-", result.Prefix);
        Assert.Equal(7, result.TriggerCharCount);
        Assert.Equal([RapidToken.FromId(56), RapidToken.FromId(78)], result.Tokens);
    }

    [Theory]
    [InlineData("*-0")]
    [InlineData("*-3++4")]
    [InlineData("*-3+")]
    [InlineData("*-56=20")]
    [InlineData("*-56＋20")]
    [InlineData("*-___")]
    [InlineData("*---")]
    [InlineData("*-hello@world")]
    [InlineData("*-hello world")]
    [InlineData("--")]
    public void ExtractDirectTrigger_RejectsInvalidExpressions(string buffer)
    {
        Assert.Null(_parser.ExtractDirectTrigger(buffer));
    }

    [Fact]
    public void IsValidRapidAlias_EnforcesUpstreamRules()
    {
        Assert.True(_parser.IsValidRapidAlias(null, out _));
        Assert.True(_parser.IsValidRapidAlias("   ", out _));
        Assert.True(_parser.IsValidRapidAlias("My-Alias_1", out _));

        Assert.False(_parser.IsValidRapidAlias("12345", out _));
        Assert.False(_parser.IsValidRapidAlias("___", out _));
        Assert.False(_parser.IsValidRapidAlias("bad@alias", out _));
        Assert.False(_parser.IsValidRapidAlias(new string('a', 65), out _));
    }

    [Fact]
    public void AppendBufferCharWithLimit_HandlesUtf8MultibyteOverflowSafely()
    {
        var buffer = string.Empty;
        for (var i = 0; i < 60; i++)
        {
            buffer = _parser.AppendBufferCharWithLimit(buffer, '中');
        }

        Assert.True(Encoding.UTF8.GetByteCount(buffer) <= PressInsertConstants.MaxTriggerBufferBytes);
        Assert.All(buffer, ch => Assert.Equal('中', ch));

        buffer = _parser.AppendBufferCharWithLimit(buffer, '*');
        buffer = _parser.AppendBufferCharWithLimit(buffer, '-');
        buffer = _parser.AppendBufferCharWithLimit(buffer, '7');

        Assert.True(Encoding.UTF8.GetByteCount(buffer) <= PressInsertConstants.MaxTriggerBufferBytes);
        var parsed = _parser.ExtractDirectTrigger(buffer);
        Assert.NotNull(parsed);
        Assert.Equal([RapidToken.FromId(7)], parsed.Tokens);
    }

    [Fact]
    public void TriggerBuffer_ResetsOnIdleAndForegroundChangeAndSupportsBackspace()
    {
        var now = new DateTimeOffset(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);
        var buffer = new TriggerBuffer(_parser, TimeSpan.FromSeconds(8), () => now);
        nint hwndA = 0x1001;
        nint hwndB = 0x2002;

        foreach (var ch in "*-1234")
        {
            buffer.AppendChar(ch, hwndA);
        }

        buffer.Backspace(hwndA); // now "*-123"
        var parsed = buffer.TryConsumeOnEnter(hwndA);
        Assert.NotNull(parsed);
        Assert.Equal([RapidToken.FromId(123)], parsed.Tokens);
        Assert.Equal(string.Empty, buffer.CurrentText);

        // Foreground window switch clears buffer.
        foreach (var ch in "--88") buffer.AppendChar(ch, hwndA);
        buffer.AppendChar('8', hwndB);
        Assert.Null(buffer.TryConsumeOnEnter(hwndB));

        // 8s idle resets buffer.
        foreach (var ch in "=-99") buffer.AppendChar(ch, hwndA);
        now = now.AddSeconds(9);
        Assert.Null(buffer.TryConsumeOnEnter(hwndA));
    }
}
