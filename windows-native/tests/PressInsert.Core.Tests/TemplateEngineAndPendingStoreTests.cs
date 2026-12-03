using PressInsert.Core.Contracts;
using PressInsert.Core.Templates;
using Xunit;

namespace PressInsert.Core.Tests;

public sealed class TemplateEngineAndPendingStoreTests
{
    private readonly TemplateEngine _engine = new();

    [Fact]
    public void ExtractVariables_OrderedDeduplicated_IgnoresInvalidTokens()
    {
        var vars = _engine.ExtractVariables(
            "Hi {{ name }}, ticket {{ticket_id}} for {{name}}. Ignore {{123}} {{bad-name}} {{open");

        Assert.Equal(["name", "ticket_id"], vars);
    }

    [Fact]
    public void RenderText_PreservesWhitespaceAndEmptyValues_ThrowsOnMissing()
    {
        var values = new Dictionary<string, string>
        {
            ["name"] = "  Alice  ",
            ["empty"] = "",
        };

        var rendered = _engine.RenderText("Hi {{name}}, [{{empty}}] {{bad-name}}", values);
        Assert.Equal("Hi   Alice  , [] {{bad-name}}", rendered);

        var ex = Assert.Throws<MissingTemplateVariablesException>(
            () => _engine.RenderText("{{name}} {{missing}} {{missing}}", values));
        Assert.Equal(["missing"], ex.MissingVariables);
    }

    [Fact]
    public void SanitizeValue_TerminalVsNonTerminal()
    {
        Assert.Equal("hello world !end", _engine.SanitizeValue("hello\nworld\t!\rend", targetIsTerminal: true));
        Assert.Equal("hello\nworld\t!end", _engine.SanitizeValue("hello\nworld\t!\rend", targetIsTerminal: false));
    }

    [Fact]
    public void CollectVariables_SkipsFileContentsAndCollectsTextAndUrl()
    {
        var contents = new[]
        {
            new ContentRecord(1, 10, 1, ContentType.Text, "Hello {{user}}", null, null, [], null, false, 0, 1, 1, null, null, null, "greet"),
            new ContentRecord(2, 20, 1, ContentType.Url, null, null, null, [], null, false, 1, 1, 1, "https://ex.com/{{slug}}?u={{user}}", null, null, null),
            new ContentRecord(3, 30, 1, ContentType.File, null, @"C:\{{ignored}}.png", null, [], null, false, 2, 1, 1, null, null, null, null),
        };

        var tokens = new[] { RapidToken.FromAlias("GREET"), RapidToken.FromId(20), RapidToken.FromId(30) };
        Assert.Equal(["user", "slug"], _engine.CollectVariables(tokens, contents));
    }

    [Fact]
    public void SessionMemory_RemembersAndPrefillsValues()
    {
        _engine.RememberValues(new Dictionary<string, string> { ["client"] = "Acme" });
        var prefill = _engine.GetRememberedValues(["client", "other"]);
        Assert.Equal("Acme", prefill["client"]);
        Assert.Equal(string.Empty, prefill["other"]);

        _engine.ClearRememberedValues();
        Assert.Equal(string.Empty, _engine.GetRememberedValues(["client"])["client"]);
    }

    [Fact]
    public void PendingTemplateJobStore_ReplacesPriorAndEvictsAfterTtl()
    {
        var now = new DateTimeOffset(2026, 12, 3, 12, 0, 0, TimeSpan.Zero);
        using var store = new PendingTemplateJobStore(TimeSpan.FromMinutes(5), () => now);
        var target = new TargetWindowSnapshot(0x100, 0, 123, "notepad.exe", "Untitled", false, FocusTargetKind.WindowHandle);

        var guard1 = new TrackingDisposable();
        var job1 = store.Store([RapidToken.FromId(1)], [], ["a"], target, captureGuard: guard1);
        Assert.StartsWith("direct-insert-template-", job1.RequestId);
        Assert.False(guard1.Disposed);

        // Storing a second job clears the first and disposes its guard.
        var guard2 = new TrackingDisposable();
        var job2 = store.Store([RapidToken.FromId(2)], [], ["b"], target, captureGuard: guard2);
        Assert.True(guard1.Disposed);
        Assert.False(guard2.Disposed);
        Assert.Single(store.PeekPending());

        // Advance past 5-minute TTL -> lazy eviction disposes guard2.
        now = now.AddMinutes(6);
        Assert.Empty(store.PeekPending());
        Assert.True(guard2.Disposed);
        Assert.False(store.TryTake(job2.RequestId, out _, out _));
    }

    [Fact]
    public void PendingTemplateJobStore_ValidatesLimits()
    {
        var tooMany = Enumerable.Range(0, PressInsertConstants.MaxTemplateValuesCount + 1)
            .ToDictionary(i => $"k{i}", _ => "v");
        Assert.False(PendingTemplateJobStore.TryValidateValues(tooMany, out _));

        var tooLong = new Dictionary<string, string>
        {
            ["big"] = new string('x', PressInsertConstants.MaxTemplateValueLength + 1),
        };
        Assert.False(PendingTemplateJobStore.TryValidateValues(tooLong, out _));
    }

    private sealed class TrackingDisposable : IDisposable
    {
        public bool Disposed { get; private set; }
        public void Dispose() => Disposed = true;
    }
}
