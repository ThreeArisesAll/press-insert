using System.IO.Compression;
using PressInsert.Core.Contracts;
using PressInsert.Core.Data;
using PressInsert.Core.ImportExport;
using Xunit;

namespace PressInsert.Core.Tests;

public sealed class ArchiveAndFindLostFilesTests : IDisposable
{
    private readonly string _rootDir;

    public ArchiveAndFindLostFilesTests()
    {
        _rootDir = Path.Combine(Path.GetTempPath(), $"pi-archive-{Guid.NewGuid():N}");
        Directory.CreateDirectory(_rootDir);
    }

    public void Dispose()
    {
        if (Directory.Exists(_rootDir))
        {
            try { Directory.Delete(_rootDir, recursive: true); } catch { }
        }
    }

    [Fact]
    public async Task ArchiveService_RoundTripZipV2_IncrementalAndOverwrite()
    {
        var srcDataDir = Path.Combine(_rootDir, "src-data");
        var dstDataDir = Path.Combine(_rootDir, "dst-data");
        var zipPath = Path.Combine(_rootDir, "export.zip");
        var sampleFile = Path.Combine(_rootDir, "sample.png");
        await File.WriteAllBytesAsync(sampleFile, [0x89, 0x50, 0x4E, 0x47, 10, 20, 30, 40]);

        using var srcDb = new PressInsertDatabase(srcDataDir);
        srcDb.Initialize();
        // Clipboard history entry must NOT be exported.
        srcDb.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: "clipboard-only"));

        var customLib = srcDb.CreateLibrary(new CreateLibraryRequest("Snippets"));
        srcDb.CreateContent(new CreateContentRequest(customLib.Id, ContentType.Text, TextValue: "Hi {{name}}", NoteText: "Note1", Tags: ["ai"], RapidAlias: "greet"));
        srcDb.CreateContent(new CreateContentRequest(customLib.Id, ContentType.File, FilePath: sampleFile, NoteText: "Logo", IsStarred: true));

        var exporter = new PressInsertArchiveService(srcDb);
        var exportResult = await exporter.ExportCustomLibrariesAsync(zipPath, MissingMediaPolicy.Strict);

        Assert.Equal(1, exportResult.LibraryCount);
        Assert.Equal(2, exportResult.ContentCount);
        Assert.Equal(1, exportResult.FileCount);
        Assert.True(File.Exists(zipPath));

        using (var zip = ZipFile.OpenRead(zipPath))
        {
            Assert.NotNull(zip.GetEntry("press-insert.json"));
            Assert.Contains(zip.Entries, e => e.FullName.StartsWith("media/", StringComparison.Ordinal) && e.FullName.EndsWith(".png", StringComparison.Ordinal));
        }

        var detect = await exporter.DetectImportFormatAsync(zipPath);
        Assert.True(detect.IsSupported);
        Assert.Equal("press-insert", detect.DetectedFormat);
        Assert.Equal(2, detect.Version);
        Assert.Equal(1, detect.LibraryCount);
        Assert.Equal(2, detect.ContentCount);

        using var dstDb = new PressInsertDatabase(dstDataDir);
        dstDb.Initialize();
        dstDb.UpsertClipboardContent(new ClipboardCapturedItem(ClipboardCapturedKind.Text, TextValue: "keep-clipboard"));
        var importer = new PressInsertArchiveService(dstDb);

        var firstImport = await importer.ImportCustomLibrariesAsync(zipPath, ArchiveImportMode.Incremental);
        Assert.Equal(1, firstImport.LibrariesProcessed);
        Assert.Equal(2, firstImport.ContentsAdded);

        // Incremental re-import skips identical items.
        var secondImport = await importer.ImportCustomLibrariesAsync(zipPath, ArchiveImportMode.Incremental);
        Assert.Equal(0, secondImport.ContentsAdded);
        Assert.Equal(2, secondImport.ContentsSkipped);

        // Overwrite replaces custom libraries but preserves Clipboard History.
        dstDb.CreateLibrary(new CreateLibraryRequest("ToBeRemoved"));
        var overwrite = await importer.ImportCustomLibrariesAsync(zipPath, ArchiveImportMode.Overwrite);
        Assert.Equal(2, overwrite.ContentsAdded);
        var dstLibs = dstDb.GetLibraries();
        Assert.Equal(2, dstLibs.Count); // Clipboard + Snippets
        Assert.Single(dstDb.GetContents(dstDb.GetOrCreateClipboardLibrary().Id));
    }

    [Fact]
    public async Task ArchiveService_StrictVsBestEffortOnMissingMedia()
    {
        var dataDir = Path.Combine(_rootDir, "missing-data");
        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var lib = db.CreateLibrary(new CreateLibraryRequest("Files"));
        db.CreateContent(new CreateContentRequest(lib.Id, ContentType.File, FilePath: Path.Combine(_rootDir, "gone.png")));

        var svc = new PressInsertArchiveService(db);
        var strictZip = Path.Combine(_rootDir, "strict.zip");
        await Assert.ThrowsAsync<FileNotFoundException>(() => svc.ExportCustomLibrariesAsync(strictZip, MissingMediaPolicy.Strict));

        var bestEffortZip = Path.Combine(_rootDir, "best.zip");
        var res = await svc.ExportCustomLibrariesAsync(bestEffortZip, MissingMediaPolicy.BestEffort);
        Assert.Equal(1, res.SkippedFileCount);
        Assert.NotEmpty(res.Warnings);
    }

    [Fact]
    public async Task ArchiveService_RejectsTamperedMediaSha256OnImport()
    {
        var zipPath = Path.Combine(_rootDir, "tampered.zip");
        var dataDir = Path.Combine(_rootDir, "tamper-data");
        var manifestJson = """
            {
              "format": "press-insert",
              "version": 2,
              "exported_at": 1700000000,
              "app": { "name": "PressInsert", "version": "0.2.29" },
              "libraries": [
                {
                  "name": "Tampered",
                  "library_type": "custom",
                  "position": 1,
                  "created_at": 1700000000,
                  "updated_at": 1700000000,
                  "contents": [
                    {
                      "rapid_id": 1,
                      "content_type": "file",
                      "file": {
                        "file": "media/fake.png",
                        "mime": "image/png",
                        "sha256": "0000000000000000000000000000000000000000000000000000000000000000"
                      },
                      "is_starred": false,
                      "position": 0,
                      "created_at": 1700000000,
                      "updated_at": 1700000000
                    }
                  ]
                }
              ]
            }
            """;

        using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            using (var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open()))
            {
                await w.WriteAsync(manifestJson);
            }

            using (var s = zip.CreateEntry("media/fake.png").Open())
            {
                await s.WriteAsync(new byte[] { 0x89, 0x50, 0x4E, 0x47, 9, 9, 9 });
            }
        }

        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var importer = new PressInsertArchiveService(db);
        var result = await importer.ImportCustomLibrariesAsync(zipPath, ArchiveImportMode.Incremental);

        Assert.Equal(0, result.ContentsAdded);
        Assert.Equal(1, result.ContentsSkipped);
        Assert.Contains(result.Warnings, w => w.Contains("SHA-256 mismatch", StringComparison.Ordinal));
    }

    [Fact]
    public async Task ArchiveService_Overwrite_Invalid101CharLibraryName_PreservesExistingCustomLibraries()
    {
        var dataDir = Path.Combine(_rootDir, "overwrite-101-data");
        var zipPath = Path.Combine(_rootDir, "invalid-101-lib.zip");
        var tooLongName = new string('L', PressInsertConstants.MaxLibraryNameLength + 1);

        var manifestJson = $$"""
            {
              "format": "press-insert",
              "version": 2,
              "exported_at": 1700000000,
              "app": { "name": "PressInsert", "version": "0.2.29" },
              "libraries": [
                {
                  "name": "{{tooLongName}}",
                  "library_type": "custom",
                  "position": 1,
                  "created_at": 1700000000,
                  "updated_at": 1700000000,
                  "contents": [
                    {
                      "rapid_id": 1,
                      "content_type": "text",
                      "text_value": "should not wipe",
                      "is_starred": false,
                      "position": 0,
                      "created_at": 1700000000,
                      "updated_at": 1700000000
                    }
                  ]
                }
              ]
            }
            """;

        using (var zip = ZipFile.Open(zipPath, ZipArchiveMode.Create))
        {
            using var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open());
            await w.WriteAsync(manifestJson);
        }

        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var existingLib = db.CreateLibrary(new CreateLibraryRequest("ExistingSafeLib"));
        db.CreateContent(new CreateContentRequest(existingLib.Id, ContentType.Text, TextValue: "keep-me", RapidAlias: "safe_keep"));

        var svc = new PressInsertArchiveService(db);
        await Assert.ThrowsAsync<ArgumentException>(() => svc.ImportCustomLibrariesAsync(zipPath, ArchiveImportMode.Overwrite));

        // Existing custom library and its content must remain completely untouched.
        var customLibs = db.GetLibraries().Where(l => l.LibraryType == LibraryType.Custom).ToList();
        Assert.Single(customLibs);
        Assert.Equal("ExistingSafeLib", customLibs[0].Name);
        var items = db.GetContents(customLibs[0].Id);
        Assert.Single(items);
        Assert.Equal("keep-me", items[0].TextValue);
    }

    [Fact]
    public async Task ArchiveService_Overwrite_MissingOrTamperedMedia_PreservesExistingCustomLibraries()
    {
        var dataDir = Path.Combine(_rootDir, "overwrite-media-data");
        var missingZip = Path.Combine(_rootDir, "missing-media.zip");
        var tamperedZip = Path.Combine(_rootDir, "tampered-overwrite.zip");

        var missingManifest = """
            {
              "format": "press-insert",
              "version": 2,
              "exported_at": 1700000000,
              "libraries": [
                {
                  "name": "Incoming",
                  "library_type": "custom",
                  "contents": [
                    {
                      "rapid_id": 1,
                      "content_type": "file",
                      "file": { "file": "media/not-in-zip.png", "mime": "image/png" }
                    }
                  ]
                }
              ]
            }
            """;

        using (var zip = ZipFile.Open(missingZip, ZipArchiveMode.Create))
        {
            using var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open());
            await w.WriteAsync(missingManifest);
        }

        var tamperedManifest = """
            {
              "format": "press-insert",
              "version": 2,
              "exported_at": 1700000000,
              "libraries": [
                {
                  "name": "Incoming",
                  "library_type": "custom",
                  "contents": [
                    {
                      "rapid_id": 1,
                      "content_type": "file",
                      "file": {
                        "file": "media/bad.png",
                        "mime": "image/png",
                        "sha256": "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
                      }
                    }
                  ]
                }
              ]
            }
            """;

        using (var zip = ZipFile.Open(tamperedZip, ZipArchiveMode.Create))
        {
            using (var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open()))
            {
                await w.WriteAsync(tamperedManifest);
            }

            using (var s = zip.CreateEntry("media/bad.png").Open())
            {
                await s.WriteAsync(new byte[] { 1, 2, 3, 4 });
            }
        }

        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var existingLib = db.CreateLibrary(new CreateLibraryRequest("OriginalLib"));
        db.CreateContent(new CreateContentRequest(existingLib.Id, ContentType.Text, TextValue: "intact-item"));

        var svc = new PressInsertArchiveService(db);
        await Assert.ThrowsAsync<InvalidDataException>(() => svc.ImportCustomLibrariesAsync(missingZip, ArchiveImportMode.Overwrite));
        await Assert.ThrowsAsync<InvalidDataException>(() => svc.ImportCustomLibrariesAsync(tamperedZip, ArchiveImportMode.Overwrite));

        var customLibs = db.GetLibraries().Where(l => l.LibraryType == LibraryType.Custom).ToList();
        Assert.Single(customLibs);
        Assert.Equal("OriginalLib", customLibs[0].Name);
        Assert.Single(db.GetContents(customLibs[0].Id));
    }

    [Fact]
    public async Task ArchiveService_RejectsZipBomb_OversizedManifestAndCumulativeBytes()
    {
        var dataDir = Path.Combine(_rootDir, "zipbomb-data");
        var bigManifestZip = Path.Combine(_rootDir, "big-manifest.zip");
        var cumulativeZip = Path.Combine(_rootDir, "cumulative-bomb.zip");

        // 1) Manifest exceeding configured cap (highly compressible zeros/spaces).
        var paddedManifest = "{\"format\":\"press-insert\",\"version\":2,\"libraries\":[" +
            new string(' ', 8192) + "]}";
        using (var zip = ZipFile.Open(bigManifestZip, ZipArchiveMode.Create))
        {
            using var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open());
            await w.WriteAsync(paddedManifest);
        }

        // 2) Two media entries each within single-entry limit, but cumulative decompressed bytes exceed total budget.
        var cumulativeManifest = """
            {
              "format": "press-insert",
              "version": 2,
              "libraries": [
                {
                  "name": "BombLib",
                  "library_type": "custom",
                  "contents": [
                    { "rapid_id": 1, "content_type": "file", "file": { "file": "media/part1.bin" } },
                    { "rapid_id": 2, "content_type": "file", "file": { "file": "media/part2.bin" } }
                  ]
                }
              ]
            }
            """;

        using (var zip = ZipFile.Open(cumulativeZip, ZipArchiveMode.Create))
        {
            using (var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open()))
            {
                await w.WriteAsync(cumulativeManifest);
            }

            var chunk = new byte[4096];
            Array.Fill(chunk, (byte)'A');
            using (var s1 = zip.CreateEntry("media/part1.bin", CompressionLevel.SmallestSize).Open())
            {
                await s1.WriteAsync(chunk);
            }

            using (var s2 = zip.CreateEntry("media/part2.bin", CompressionLevel.SmallestSize).Open())
            {
                await s2.WriteAsync(chunk);
            }
        }

        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var existing = db.CreateLibrary(new CreateLibraryRequest("SafeBeforeBomb"));

        var boundedSvc = new PressInsertArchiveService(
            db,
            maxManifestBytes: 2048,
            maxTotalDecompressedBytes: 6000,
            maxMediaEntryBytes: 5000,
            maxThumbnailEntryBytes: 2048);

        var detected = await boundedSvc.DetectImportFormatAsync(bigManifestZip);
        Assert.False(detected.IsSupported);
        await Assert.ThrowsAsync<InvalidDataException>(() => boundedSvc.ImportCustomLibrariesAsync(bigManifestZip, ArchiveImportMode.Overwrite));
        await Assert.ThrowsAsync<InvalidDataException>(() => boundedSvc.ImportCustomLibrariesAsync(cumulativeZip, ArchiveImportMode.Overwrite));

        // Original DB library must remain untouched.
        var customLibs = db.GetLibraries().Where(l => l.LibraryType == LibraryType.Custom).ToList();
        Assert.Single(customLibs);
        Assert.Equal(existing.Id, customLibs[0].Id);
    }

    [Fact]
    public void Database_ExecuteAtomicTransaction_RollsBackDeletesAndPreservesManagedFilesOnFailure()
    {
        var dataDir = Path.Combine(_rootDir, "atomic-tx-data");
        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();

        var managedDir = Path.Combine(dataDir, PressInsertConstants.ImportedMediaFilesDirName);
        Directory.CreateDirectory(managedDir);
        var managedFile = Path.Combine(managedDir, "keep-asset.bin");
        File.WriteAllBytes(managedFile, [9, 8, 7, 6]);

        var lib = db.CreateLibrary(new CreateLibraryRequest("AtomicLib"));
        db.CreateContent(new CreateContentRequest(lib.Id, ContentType.File, FilePath: managedFile));

        Assert.Throws<InvalidOperationException>(() =>
            db.ExecuteAtomicTransaction<int>(() =>
            {
                db.DeleteLibrary(lib.Id);
                db.CreateLibrary(new CreateLibraryRequest("TransientLib"));
                throw new InvalidOperationException("Simulated mid-transaction failure");
            }));

        // Transaction rolled back: original library, item, and managed media file are all intact.
        var customLibs = db.GetLibraries().Where(l => l.LibraryType == LibraryType.Custom).ToList();
        Assert.Single(customLibs);
        Assert.Equal("AtomicLib", customLibs[0].Name);
        Assert.Single(db.GetContents(customLibs[0].Id));
        Assert.True(File.Exists(managedFile));
    }

    [Fact]
    public async Task ArchiveService_RejectsMissingOrNullLibrariesField_AndPreservesExistingCustomLibraries()
    {
        var dataDir = Path.Combine(_rootDir, "missing-libs-data");
        var missingKeyZip = Path.Combine(_rootDir, "missing-libraries-key.zip");
        var nullValueZip = Path.Combine(_rootDir, "null-libraries.zip");

        using (var zip = ZipFile.Open(missingKeyZip, ZipArchiveMode.Create))
        {
            using var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open());
            await w.WriteAsync("""{"format":"press-insert","version":2,"exported_at":1700000000}""");
        }

        using (var zip = ZipFile.Open(nullValueZip, ZipArchiveMode.Create))
        {
            using var w = new StreamWriter(zip.CreateEntry("press-insert.json").Open());
            await w.WriteAsync("""{"format":"press-insert","version":2,"exported_at":1700000000,"libraries":null}""");
        }

        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var managedDir = Path.Combine(dataDir, PressInsertConstants.ImportedMediaFilesDirName);
        Directory.CreateDirectory(managedDir);
        var managedFile = Path.Combine(managedDir, "keep-managed.bin");
        await File.WriteAllBytesAsync(managedFile, [1, 3, 5, 7]);

        var lib = db.CreateLibrary(new CreateLibraryRequest("KeepExisting"));
        db.CreateContent(new CreateContentRequest(lib.Id, ContentType.File, FilePath: managedFile));

        var svc = new PressInsertArchiveService(db);

        foreach (var badZip in new[] { missingKeyZip, nullValueZip })
        {
            var detected = await svc.DetectImportFormatAsync(badZip);
            Assert.False(detected.IsSupported);
            Assert.Contains("libraries", detected.Message, StringComparison.OrdinalIgnoreCase);

            await Assert.ThrowsAsync<InvalidDataException>(() => svc.ImportCustomLibrariesAsync(badZip, ArchiveImportMode.Overwrite));
            await Assert.ThrowsAsync<InvalidDataException>(() => svc.ImportCustomLibrariesAsync(badZip, ArchiveImportMode.Incremental));
        }

        var customLibs = db.GetLibraries().Where(l => l.LibraryType == LibraryType.Custom).ToList();
        Assert.Single(customLibs);
        Assert.Equal("KeepExisting", customLibs[0].Name);
        Assert.Single(db.GetContents(customLibs[0].Id));
        Assert.True(File.Exists(managedFile));
    }

    [Fact]
    public async Task FindLostFilesService_RelinksMovedFileAndThumbnailBySha256()
    {
        var dataDir = Path.Combine(_rootDir, "lost-data");
        var originalDir = Path.Combine(_rootDir, "orig");
        var movedDir = Path.Combine(_rootDir, "moved");
        Directory.CreateDirectory(originalDir);
        Directory.CreateDirectory(movedDir);

        var origFile = Path.Combine(originalDir, "asset.bin");
        var origThumb = Path.Combine(originalDir, "thumb.jpg");
        await File.WriteAllBytesAsync(origFile, [1, 2, 3, 4, 5, 6, 7, 8]);
        await File.WriteAllBytesAsync(origThumb, [0xFF, 0xD8, 0xFF, 0xE0, 9, 8, 7]);

        using var db = new PressInsertDatabase(dataDir);
        db.Initialize();
        var lib = db.CreateLibrary(new CreateLibraryRequest("Media"));
        var fileItem = db.CreateContent(new CreateContentRequest(lib.Id, ContentType.File, FilePath: origFile));
        var urlItem = db.CreateContent(new CreateContentRequest(lib.Id, ContentType.Url, UrlValue: "https://ex.test", ThumbnailPath: origThumb));

        var movedFile = Path.Combine(movedDir, "renamed-asset.bin");
        var movedThumb = Path.Combine(movedDir, "renamed-thumb.jpg");
        File.Move(origFile, movedFile);
        File.Move(origThumb, movedThumb);

        var finder = new FindLostFilesService(db);
        var matches = await finder.ScanAndRecoverAsync([movedDir], applyUpdates: true);

        Assert.Equal(2, matches.Count);
        Assert.Equal(movedFile, db.GetContent(fileItem.Id)!.FilePath);
        Assert.Equal(movedThumb, db.GetContent(urlItem.Id)!.ThumbnailPath);
    }
}
