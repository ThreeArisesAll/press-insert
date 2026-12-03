using PressInsert.Core.Contracts;
using PressInsert.Core.Insertion;
using PressInsert.Core.Templates;
using Xunit;

namespace PressInsert.Core.Tests;

public sealed class InsertSequencePlannerAndSessionGuardTests
{
    private readonly InsertSequencePlanner _planner = new(new TemplateEngine());

    [Fact]
    public void PlanSequence_MergesAdjacentText_KeepsFilesSeparate_AppendsSentenceEndOnce_SkipsMissingFiles()
    {
        var existingFile = @"C:\files\photo.png";
        var missingFile = @"C:\files\missing.mp4";
        var parts = new[]
        {
            InsertPart.FromText("Hello"),
            InsertPart.FromText("World"),
            InsertPart.FromFilePath(missingFile),
            InsertPart.FromFilePath(existingFile),
            InsertPart.FromText("Done"),
        };

        var plan = _planner.PlanSequence(
            parts,
            separator: ", ",
            sentenceEnd: "。",
            fileExistsCheck: path => path == existingFile);

        Assert.True(plan.HasFilePart);
        Assert.Single(plan.SkippedParts);
        Assert.Equal(missingFile, plan.SkippedParts[0].FilePath);

        Assert.Equal(3, plan.Steps.Count);
        Assert.Equal(InsertPart.FromText("Hello, World"), plan.Steps[0].Part);
        Assert.Equal(InsertPart.FromFilePath(existingFile), plan.Steps[1].Part);
        Assert.Equal(InsertPart.FromText("Done。"), plan.Steps[2].Part);
    }

    [Fact]
    public void BuildPartsFromContents_RendersTemplatesAndSanitizesForTerminal()
    {
        var contents = new[]
        {
            new ContentRecord(1, 10, 1, ContentType.Text, "echo {{msg}}", null, null, [], null, false, 0, 1, 1, null, null, null, "cmd"),
            new ContentRecord(2, 20, 1, ContentType.File, null, @"C:\a.png", null, [], null, false, 1, 1, 1, null, null, null, null),
        };

        var parts = _planner.BuildPartsFromContents(
            [RapidToken.FromAlias("cmd"), RapidToken.FromId(20)],
            contents,
            new Dictionary<string, string> { ["msg"] = "line1\nline2" },
            targetIsTerminal: true);

        Assert.Equal(2, parts.Count);
        Assert.Equal(InsertPart.FromText("echo line1 line2"), parts[0]);
        Assert.Equal(InsertPart.FromFilePath(@"C:\a.png"), parts[1]);
    }

    [Fact]
    public void InsertSessionCoordinator_EnforcesSymmetricMutualExclusion()
    {
        var coordinator = new InsertSessionCoordinator();

        Assert.True(coordinator.TryAcquire(InsertSessionOwner.MainWindow, out var mainGuard));
        Assert.NotNull(mainGuard);
        Assert.Equal(InsertSessionOwner.MainWindow, coordinator.ActiveOwner);

        // DirectInsert is symmetrically blocked while MainWindow holds the session.
        Assert.False(coordinator.TryAcquire(InsertSessionOwner.DirectInsert, out var directGuard));
        Assert.Null(directGuard);

        mainGuard.Dispose();
        mainGuard.Dispose(); // Idempotent dispose.
        Assert.False(coordinator.IsActive);

        Assert.True(coordinator.TryAcquire(InsertSessionOwner.DirectInsert, out directGuard));
        Assert.False(coordinator.TryAcquire(InsertSessionOwner.MainWindow, out _));

        coordinator.ForceReset();
        Assert.False(coordinator.IsActive);
        directGuard!.Dispose(); // Must not affect subsequent sessions.
    }
}
