using Microsoft.Data.Sqlite;
using PressInsert.Core.Contracts;
using PressInsert.Core.Data;
using Xunit;

namespace PressInsert.Core.Tests;

public sealed class PressInsertDatabaseTests : IDisposable
{
    private readonly string _tempDir;
    private readonly PressInsertDatabase _db;

    public PressInsertDatabaseTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"pi-core-db-{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempDir);
        _db = new PressInsertDatabase(_tempDir);
        _db.Initialize();
    }

    public void Dispose()
    {
        _db.Dispose();
        if (Directory.Exists(_tempDir))
        {
            try { Directory.Delete(_tempDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public void Initialize_CreatesExactUpstreamSchemaIndexesAndDefaultClipboardLibrary()
    {
        using var conn = new SqliteConnection($"Data Source={_db.DatabasePath};Pooling=False");
        conn.Open();

        var tables = ReadStrings(conn, "SELECT name FROM sqlite_master WHERE type='table'");
        Assert.Contains("libraries", tables);
        Assert.Contains("contents", tables);
        Assert.Contains("settings", tables);
        Assert.Contains("license", tables);

        var indexes = ReadStrings(conn, "SELECT name FROM sqlite_master WHERE type='index'");
        Assert.Contains("idx_contents_rapid_id", indexes);
        Assert.Contains("idx_contents_library_position", indexes);
        Assert.Contains("idx_contents_library_fingerprint", indexes);
        Assert.Contains("idx_contents_rapid_alias_lower", indexes);

        var columns = ReadStrings(conn, "SELECT name FROM pragma_table_info('contents')");
        Assert.Equal(
            [
                "id", "rapid_id", "library_id", "content_type", "text_value", "file_path",
                "note_text", "tags", "content_fingerprint", "is_starred", "position",
                "created_at", "updated_at", "url_value", "thumbnail_path",
                "thumbnail_fingerprint", "rapid_alias",
            ],
            columns);

        using var walCmd = conn.CreateCommand();
        walCmd.CommandText = "PRAGMA journal_mode;";
        Assert.Equal("wal", walCmd.ExecuteScalar()?.ToString()?.ToLowerInvariant());

        var libs = _db.GetLibraries();
        Assert.Single(libs);
        Assert.Equal(LibraryType.Clipboard, libs[0].LibraryType);
        Assert.Equal(0, libs[0].Position);
    }

    [Fact]
    public void ContentCrud_RapidIdAllocation_CaseInsensitiveAlias_AndTokenLookup()
    {
        var lib = _db.CreateLibrary(new CreateLibraryRequest("Prompts"));

        var c1 = _db.CreateContent(new CreateContentRequest(
            lib.Id, ContentType.Text, TextValue: "Hello", NoteText: "Greeting", Tags: ["work", "intro"], RapidAlias: "MyIntro"));
        var c2 = _db.CreateContent(new CreateContentRequest(
            lib.Id, ContentType.Url, UrlValue: "https://example.com", NoteText: "Docs", RapidAlias: "DocsSite"));

        Assert.Equal(1, c1.RapidId);
        Assert.Equal(2, c2.RapidId);
        Assert.Equal("MyIntro", c1.RapidAlias);

        // Case-insensitive duplicate alias must fail due to unique index.
        Assert.ThrowsAny<Exception>(() => _db.CreateContent(new CreateContentRequest(
            lib.Id, ContentType.Text, TextValue: "Other", RapidAlias: "myintro")));

        var matched = _db.GetContentsByTokens([RapidToken.FromAlias("MYINTRO"), RapidToken.FromId(2)]);
        Assert.Equal(2, matched.Count);
        Assert.Contains(matched, c => c.Id == c1.Id);
        Assert.Contains(matched, c => c.Id == c2.Id);
    }

    [Fact]
    public void UpsertClipboardContent_DedupsAndMovesToTop_AndEnforces1000FifoLimit()
    {
        var first = _db.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: "alpha"));
        var second = _db.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: "beta"));
        var deduped = _db.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: "alpha"));

        Assert.Equal(first.Id, deduped.Id);
        Assert.Equal(first.RapidId, deduped.RapidId);
        Assert.Equal(0, deduped.Position);

        // Sentinel text is ignored.
        Assert.Throws<InvalidOperationException>(() =>
            _db.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: "__pi_test__ignore")));

        // Binary image dedup by fingerprint.
        var pngBytes = new byte[] { 0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4 };
        var img1 = _db.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.ImageBytes, BinaryData: pngBytes, Extension: "png"));
        var img2 = _db.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.ImageBytes, BinaryData: pngBytes, Extension: "png"));
        Assert.Equal(img1.Id, img2.Id);
        Assert.True(File.Exists(img2.FilePath));

        // 1000-item FIFO cap check on a dedicated library.
        var capLib = _db.CreateLibrary(new CreateLibraryRequest("CapTest"));
        for (var i = 0; i < 1005; i++)
        {
            _db.CreateContent(new CreateContentRequest(capLib.Id, ContentType.Text, TextValue: $"item-{i}"));
        }

        Assert.Equal(PressInsertConstants.MaxLibraryContentItems, _db.GetContents(capLib.Id).Count);
    }

    [Fact]
    public void StarPartitionedSorting_SearchFilters_Swap_AndCrossLibraryMove()
    {
        var libA = _db.CreateLibrary(new CreateLibraryRequest("AlphaLib"));
        var libB = _db.CreateLibrary(new CreateLibraryRequest("BetaLib"));

        var c1 = _db.CreateContent(new CreateContentRequest(libA.Id, ContentType.Text, TextValue: "hello world", NoteText: "Item 10", Tags: ["t1"], RapidAlias: "zAlias"));
        var c2 = _db.CreateContent(new CreateContentRequest(libA.Id, ContentType.Url, UrlValue: "https://a.test", NoteText: "Item 2", Tags: ["t2"], RapidAlias: "aAlias"));
        var c3 = _db.CreateContent(new CreateContentRequest(libA.Id, ContentType.File, FilePath: @"C:\x\pic.png", NoteText: null, Tags: ["t1", "t3"], IsStarred: true));

        // Starred item always comes first regardless of sort mode/direction.
        var byNoteAsc = _db.SearchContents(new SearchFilterOptions(Scope: SearchScope.Current, SelectedLibraryId: libA.Id), SortMode.Note, SortDirection.Asc);
        Assert.Equal([c3.Id, c2.Id, c1.Id], byNoteAsc.Select(c => c.Id)); // "Item 2" < "Item 10" (natural)

        var byTypeAsc = _db.SearchContents(new SearchFilterOptions(Scope: SearchScope.Current, SelectedLibraryId: libA.Id), SortMode.ContentType, SortDirection.Asc);
        Assert.Equal([c3.Id, c1.Id, c2.Id], byTypeAsc.Select(c => c.Id)); // starred first, then text < url

        // Global search matches library name and tag OR union.
        var globalByLib = _db.SearchContents(new SearchFilterOptions(Query: "AlphaLib", Scope: SearchScope.Global));
        Assert.Equal(3, globalByLib.Count);

        var tagOr = _db.SearchContents(new SearchFilterOptions(Scope: SearchScope.Current, SelectedLibraryId: libA.Id, SelectedTags: ["t2", "t3"]));
        Assert.Equal(2, tagOr.Count);

        // Cross-star swap is blocked; same-star swap succeeds in Manual mode.
        var libContents = _db.GetContents(libA.Id);
        Assert.Null(ContentOrdering.ComputeSwapBelowTarget(libContents, [c1.Id], c3.Id, SortMode.Manual));
        Assert.Null(ContentOrdering.ComputeSwapBelowTarget(libContents, [c1.Id], c2.Id, SortMode.RapidId));

        var swapUpdates = ContentOrdering.ComputeSwapBelowTarget(libContents, [c2.Id], c1.Id, SortMode.Manual);
        Assert.NotNull(swapUpdates);
        _db.UpdateContentPositions(libA.Id, swapUpdates);
        var afterSwap = _db.GetContents(libA.Id);
        Assert.Equal(c2.Id, afterSwap[^1].Id);

        // Cross-library transfer.
        var moved = _db.TransferContentToLibrary(c1.Id, libB.Id);
        Assert.Equal(libB.Id, moved.LibraryId);
        Assert.Single(_db.GetContents(libB.Id));
    }

    [Fact]
    public void SettingsGeometryRoundTrip_AndDailyBackup()
    {
        var saved = new AppSettingsSnapshot(
            Theme: ThemeMode.Dark,
            Locale: "en",
            WindowBehavior: WindowBehavior.AlwaysOnTop,
            WindowGeometry: new WindowGeometry(100, 200, 820, 960),
            AutoAppendMultiTokenSpace: true,
            MultiTokenSeparator: " | ",
            MultiTokenSentenceEnd: ".",
            SoundEnabled: false,
            ContentItemTooltipEnabled: true,
            QuickSettingsBarVisible: false,
            ContentSortMode: SortMode.RapidAlias,
            ContentSortDirection: SortDirection.Desc);

        _db.SaveSettingsSnapshot(saved);
        var loaded = _db.LoadSettingsSnapshot();

        Assert.Equal(ThemeMode.Dark, loaded.Theme);
        Assert.Equal("en", loaded.Locale);
        Assert.Equal(WindowBehavior.AlwaysOnTop, loaded.WindowBehavior);
        Assert.Equal(new WindowGeometry(100, 200, 820, 960), loaded.WindowGeometry);
        Assert.Equal(" | ", loaded.MultiTokenSeparator);
        Assert.Equal(".", loaded.MultiTokenSentenceEnd);
        Assert.Equal(SortMode.RapidAlias, loaded.ContentSortMode);
        Assert.Equal(SortDirection.Desc, loaded.ContentSortDirection);

        var backup1 = _db.CreateBackupIfNeeded();
        Assert.NotNull(backup1);
        Assert.True(File.Exists(backup1));
        // Second call within 24h is skipped.
        Assert.Null(_db.CreateBackupIfNeeded());

        // Disabling AutoAppendMultiTokenSpace syncs empty effective values to upstream keys
        // while preserving configured separator/sentence-end for re-enable.
        _db.SaveSettingsSnapshot(saved with { AutoAppendMultiTokenSpace = false });
        Assert.Equal(string.Empty, _db.GetSetting(PressInsertConstants.SettingMultiTokenSeparator));
        Assert.Equal(string.Empty, _db.GetSetting(PressInsertConstants.SettingMultiTokenSentenceEnd));
        var reloadedDisabled = _db.LoadSettingsSnapshot();
        Assert.False(reloadedDisabled.AutoAppendMultiTokenSpace);
        Assert.Equal(" | ", reloadedDisabled.MultiTokenSeparator);
        Assert.Equal(".", reloadedDisabled.MultiTokenSentenceEnd);
    }

    private static List<string> ReadStrings(SqliteConnection conn, string sql)
    {
        var list = new List<string>();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = sql;
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            list.Add(reader.GetString(0));
        }

        return list;
    }
}
