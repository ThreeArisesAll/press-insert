using System.IO.Compression;
using System.Text.Json;
using System.Text.Json.Serialization;
using PressInsert.Core.Contracts;
using PressInsert.Core.Data;
using PressInsert.Core.Media;
using PressInsert.Core.Parsing;

namespace PressInsert.Core.ImportExport;

/// <summary>
/// Upstream wire-compatible PressInsert ZIP v2 export/import service
/// (<c>press-insert.json</c> + deduplicated <c>media/&lt;sha256&gt;.&lt;ext&gt;</c> entries).
/// Pre-validates manifests and media with strict decompressed byte limits (zip-bomb defense)
/// before mutating storage, and commits all database changes inside a single atomic SQLite transaction.
/// </summary>
public sealed class PressInsertArchiveService : IArchiveService
{
    public const long DefaultMaxManifestBytes = 32L * 1024 * 1024;
    public const long DefaultMaxTotalDecompressedBytes = 1024L * 1024 * 1024;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNameCaseInsensitive = true,
        WriteIndented = false,
    };

    private readonly IPressInsertDatabase _database;
    private readonly RapidExpressionParser _aliasValidator = new();
    private readonly long _maxManifestBytes;
    private readonly long _maxTotalDecompressedBytes;
    private readonly long _maxMediaEntryBytes;
    private readonly long _maxThumbnailEntryBytes;

    public PressInsertArchiveService(IPressInsertDatabase database)
        : this(
            database,
            DefaultMaxManifestBytes,
            DefaultMaxTotalDecompressedBytes,
            PressInsertConstants.MaxFileDataBytes,
            PressInsertConstants.MaxThumbnailFileBytes)
    {
    }

    internal PressInsertArchiveService(
        IPressInsertDatabase database,
        long maxManifestBytes,
        long maxTotalDecompressedBytes,
        long maxMediaEntryBytes,
        long maxThumbnailEntryBytes)
    {
        _database = database ?? throw new ArgumentNullException(nameof(database));
        _maxManifestBytes = maxManifestBytes > 0
            ? maxManifestBytes
            : throw new ArgumentOutOfRangeException(nameof(maxManifestBytes));
        _maxTotalDecompressedBytes = maxTotalDecompressedBytes > 0
            ? maxTotalDecompressedBytes
            : throw new ArgumentOutOfRangeException(nameof(maxTotalDecompressedBytes));
        _maxMediaEntryBytes = maxMediaEntryBytes > 0
            ? maxMediaEntryBytes
            : throw new ArgumentOutOfRangeException(nameof(maxMediaEntryBytes));
        _maxThumbnailEntryBytes = maxThumbnailEntryBytes > 0
            ? maxThumbnailEntryBytes
            : throw new ArgumentOutOfRangeException(nameof(maxThumbnailEntryBytes));
    }

    public Task<ArchiveExportResult> ExportCustomLibrariesAsync(
        string destinationZipPath,
        MissingMediaPolicy missingMediaPolicy = MissingMediaPolicy.BestEffort,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(destinationZipPath);
        return Task.Run(() => ExportCore(destinationZipPath, missingMediaPolicy, cancellationToken), cancellationToken);
    }

    public Task<ArchiveFormatDetectionResult> DetectImportFormatAsync(
        string zipPath,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(zipPath);
        return Task.Run(() => DetectCore(zipPath, cancellationToken), cancellationToken);
    }

    public Task<ArchiveImportResult> ImportCustomLibrariesAsync(
        string zipPath,
        ArchiveImportMode mode,
        CancellationToken cancellationToken = default)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(zipPath);
        return Task.Run(() => ImportCore(zipPath, mode, cancellationToken), cancellationToken);
    }

    private ArchiveExportResult ExportCore(
        string destinationZipPath,
        MissingMediaPolicy missingMediaPolicy,
        CancellationToken ct)
    {
        var fullOutputPath = Path.GetFullPath(destinationZipPath);
        var parentDir = Path.GetDirectoryName(fullOutputPath);
        if (!string.IsNullOrWhiteSpace(parentDir))
        {
            Directory.CreateDirectory(parentDir);
        }

        var customLibraries = _database.GetLibraries()
            .Where(l => l.LibraryType == LibraryType.Custom)
            .OrderBy(l => l.Position)
            .ThenBy(l => l.Id)
            .ToList();

        var mediaEntries = new Dictionary<string, byte[]>(StringComparer.Ordinal);
        var warnings = new List<string>();
        var exportLibraries = new List<ExportLibraryDto>(customLibraries.Count);
        var exportedContents = 0;
        var fileCount = 0;
        var skippedFileCount = 0;

        foreach (var library in customLibraries)
        {
            ct.ThrowIfCancellationRequested();
            var contents = _database.GetContents(library.Id);
            var exportItems = new List<ExportContentDto>(contents.Count);

            foreach (var content in contents)
            {
                ct.ThrowIfCancellationRequested();

                ExportMediaDto? fileMedia = null;
                if (content.ContentType == ContentType.File)
                {
                    if (!TryResolveMediaAsset(
                            content.FilePath,
                            _maxMediaEntryBytes,
                            missingMediaPolicy,
                            $"Library '{library.Name}' item #{content.RapidId} file",
                            warnings,
                            mediaEntries,
                            out fileMedia))
                    {
                        skippedFileCount++;
                        continue;
                    }

                    fileCount++;
                }

                ExportMediaDto? thumbMedia = null;
                if (!string.IsNullOrWhiteSpace(content.ThumbnailPath))
                {
                    if (TryResolveMediaAsset(
                            content.ThumbnailPath,
                            _maxThumbnailEntryBytes,
                            missingMediaPolicy,
                            $"Library '{library.Name}' item #{content.RapidId} thumbnail",
                            warnings,
                            mediaEntries,
                            out thumbMedia))
                    {
                        fileCount++;
                    }
                }

                exportItems.Add(new ExportContentDto
                {
                    RapidId = content.RapidId,
                    ContentType = content.ContentType.ToString().ToLowerInvariant(),
                    TextValue = content.TextValue,
                    NoteText = content.NoteText,
                    File = fileMedia,
                    Tags = content.Tags.Count > 0 ? content.Tags.ToList() : null,
                    IsStarred = content.IsStarred,
                    Position = content.Position,
                    CreatedAt = content.CreatedAt,
                    UpdatedAt = content.UpdatedAt,
                    UrlValue = content.UrlValue,
                    ThumbnailPath = content.ThumbnailPath,
                    Thumbnail = thumbMedia,
                    RapidAlias = content.RapidAlias,
                });
                exportedContents++;
            }

            exportLibraries.Add(new ExportLibraryDto
            {
                Name = library.Name,
                LibraryType = "custom",
                Position = library.Position,
                CreatedAt = library.CreatedAt,
                UpdatedAt = library.UpdatedAt,
                Contents = exportItems,
            });
        }

        var payload = new ExportPayloadDto
        {
            Format = PressInsertConstants.ExportFormat,
            Version = PressInsertConstants.ExportVersion,
            ExportedAt = DateTimeOffset.UtcNow.ToUnixTimeSeconds(),
            App = new ExportAppInfoDto
            {
                Name = "PressInsert",
                Version = "0.2.29",
            },
            Libraries = exportLibraries,
        };

        var tempPath = $"{fullOutputPath}.tmp-{Guid.NewGuid():N}";
        try
        {
            using (var fs = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None))
            using (var zip = new ZipArchive(fs, ZipArchiveMode.Create, leaveOpen: false))
            {
                foreach (var (entryPath, bytes) in mediaEntries)
                {
                    ct.ThrowIfCancellationRequested();
                    var entry = zip.CreateEntry(entryPath, CompressionLevel.Optimal);
                    using var entryStream = entry.Open();
                    entryStream.Write(bytes, 0, bytes.Length);
                }

                var manifestEntry = zip.CreateEntry(PressInsertConstants.ExportManifestFileName, CompressionLevel.Optimal);
                using var manifestStream = manifestEntry.Open();
                JsonSerializer.Serialize(manifestStream, payload, JsonOptions);
            }

            File.Move(tempPath, fullOutputPath, overwrite: true);
        }
        catch
        {
            TryDelete(tempPath);
            throw;
        }

        return new ArchiveExportResult(
            fullOutputPath,
            customLibraries.Count,
            exportedContents,
            fileCount,
            skippedFileCount,
            warnings);
    }

    private ArchiveFormatDetectionResult DetectCore(string zipPath, CancellationToken ct)
    {
        if (!File.Exists(zipPath))
        {
            return new ArchiveFormatDetectionResult(false, "unknown", null, 0, 0, 0, "Archive file not found.");
        }

        try
        {
            using var zip = ZipFile.OpenRead(zipPath);
            var remainingBytes = _maxTotalDecompressedBytes;
            var payload = ReadManifestBounded(zip, _maxManifestBytes, ref remainingBytes, ct);
            if (payload is null)
            {
                return new ArchiveFormatDetectionResult(
                    false,
                    "unknown",
                    null,
                    0,
                    0,
                    0,
                    $"Missing '{PressInsertConstants.ExportManifestFileName}' inside archive.");
            }

            ct.ThrowIfCancellationRequested();

            var isFormatValid =
                string.Equals(payload.Format, PressInsertConstants.ExportFormat, StringComparison.OrdinalIgnoreCase) &&
                payload.Version is >= 1 and <= PressInsertConstants.ExportVersion;

            if (isFormatValid && payload.Libraries is null)
            {
                return new ArchiveFormatDetectionResult(
                    false,
                    payload.Format ?? "unknown",
                    payload.Version,
                    0,
                    0,
                    0,
                    "Archive manifest is missing required 'libraries' array.");
            }

            var isSupported = isFormatValid && payload.Libraries is not null;
            var libraryCount = payload.Libraries?.Count ?? 0;
            var contentCount = payload.Libraries?.Sum(l => l.Contents?.Count ?? 0) ?? 0;
            var mediaEntryCount = zip.Entries.Count(e =>
                e.FullName.StartsWith($"{PressInsertConstants.ExportMediaDirName}/", StringComparison.OrdinalIgnoreCase) &&
                !e.FullName.EndsWith('/'));

            return new ArchiveFormatDetectionResult(
                isSupported,
                payload.Format ?? "unknown",
                payload.Version,
                libraryCount,
                contentCount,
                mediaEntryCount,
                isSupported ? "Valid PressInsert archive." : $"Unsupported archive format/version ({payload.Format} v{payload.Version}).");
        }
        catch (Exception ex) when (ex is InvalidDataException or JsonException)
        {
            return new ArchiveFormatDetectionResult(false, "invalid", null, 0, 0, 0, $"Invalid archive: {ex.Message}");
        }
    }

    private ArchiveImportResult ImportCore(string zipPath, ArchiveImportMode mode, CancellationToken ct)
    {
        if (!File.Exists(zipPath))
        {
            throw new FileNotFoundException($"Archive not found: {zipPath}", zipPath);
        }

        // Phase 1: Full pre-validation + bounded decompression BEFORE any database or disk mutation.
        PreparedArchiveImport prepared;
        using (var zip = ZipFile.OpenRead(zipPath))
        {
            prepared = PrepareAndValidateImport(zip, mode, ct);
        }

        var importedMediaDir = Path.Combine(_database.AppDataDirectory, PressInsertConstants.ImportedMediaFilesDirName);
        var newlyCreatedMediaFiles = new List<string>();
        var mediaPathByShaAndExt = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            if (prepared.MediaAssets.Count > 0)
            {
                Directory.CreateDirectory(importedMediaDir);
                foreach (var asset in prepared.MediaAssets.Values)
                {
                    ct.ThrowIfCancellationRequested();
                    var fileKey = $"{asset.Sha256}.{asset.Extension}";
                    var destPath = Path.Combine(importedMediaDir, fileKey);
                    if (!File.Exists(destPath))
                    {
                        var tempDest = $"{destPath}.tmp-{Guid.NewGuid():N}";
                        try
                        {
                            File.WriteAllBytes(tempDest, asset.Bytes);
                            File.Move(tempDest, destPath, overwrite: false);
                            newlyCreatedMediaFiles.Add(destPath);
                        }
                        catch (IOException) when (File.Exists(destPath))
                        {
                            TryDelete(tempDest);
                        }
                        catch
                        {
                            TryDelete(tempDest);
                            throw;
                        }
                    }

                    mediaPathByShaAndExt[asset.EntryPath] = destPath;
                }
            }

            // Phase 2: Commit all database mutations inside a single atomic SQLite transaction.
            ArchiveImportResult ExecuteDbPhase() => ApplyPreparedImportToDatabase(prepared, mode, mediaPathByShaAndExt, ct);

            return _database is PressInsertDatabase sqliteDb
                ? sqliteDb.ExecuteAtomicTransaction(ExecuteDbPhase)
                : ExecuteDbPhase();
        }
        catch
        {
            // Roll back any newly extracted media files if the atomic DB transaction failed or was cancelled.
            foreach (var createdPath in newlyCreatedMediaFiles)
            {
                TryDelete(createdPath);
            }

            throw;
        }
    }

    private PreparedArchiveImport PrepareAndValidateImport(
        ZipArchive zip,
        ArchiveImportMode mode,
        CancellationToken ct)
    {
        var remainingBytes = _maxTotalDecompressedBytes;
        var payload = ReadManifestBounded(zip, _maxManifestBytes, ref remainingBytes, ct)
            ?? throw new InvalidDataException($"Missing '{PressInsertConstants.ExportManifestFileName}' in archive.");

        if (!string.Equals(payload.Format, PressInsertConstants.ExportFormat, StringComparison.OrdinalIgnoreCase) ||
            payload.Version is < 1 or > PressInsertConstants.ExportVersion)
        {
            throw new InvalidDataException($"Unsupported PressInsert archive format '{payload.Format}' v{payload.Version}.");
        }

        if (payload.Libraries is null)
        {
            throw new InvalidDataException("Archive manifest is missing required 'libraries' array.");
        }

        var warnings = new List<string>();
        var mediaCache = new Dictionary<string, PreparedMediaAsset>(StringComparer.OrdinalIgnoreCase);
        var preparedLibraries = new List<PreparedLibrary>();
        var preSkipped = 0;

        foreach (var srcLib in payload.Libraries)
        {
            ct.ThrowIfCancellationRequested();

            var rawLibType = (srcLib.LibraryType ?? string.Empty).Trim();
            if (string.Equals(rawLibType, "clipboard", StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            if (rawLibType.Length > 0 && !string.Equals(rawLibType, "custom", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidDataException($"Unsupported library_type '{rawLibType}' in archive manifest.");
            }

            var libName = (srcLib.Name ?? string.Empty).Trim();
            if (libName.Length == 0)
            {
                throw new ArgumentException("Archive manifest contains a library with an empty name.");
            }

            if (libName.Length > PressInsertConstants.MaxLibraryNameLength)
            {
                throw new ArgumentException(
                    $"Library name exceeds maximum length of {PressInsertConstants.MaxLibraryNameLength} characters.");
            }

            var preparedItems = new List<PreparedContent>();
            foreach (var srcContent in (srcLib.Contents ?? []).OrderByDescending(c => c.Position))
            {
                ct.ThrowIfCancellationRequested();

                if (!TryParseContentType(srcContent.ContentType, out var contentType))
                {
                    if (mode == ArchiveImportMode.Overwrite)
                    {
                        throw new InvalidDataException($"Unsupported content_type '{srcContent.ContentType}' in library '{libName}'.");
                    }

                    warnings.Add($"Skipped unsupported content type '{srcContent.ContentType}'.");
                    preSkipped++;
                    continue;
                }

                if (!ValidateContentFields(contentType, srcContent, out var fieldError))
                {
                    if (mode == ArchiveImportMode.Overwrite)
                    {
                        throw new InvalidDataException($"Invalid content in library '{libName}': {fieldError}");
                    }

                    warnings.Add($"Skipped invalid content in '{libName}': {fieldError}");
                    preSkipped++;
                    continue;
                }

                PreparedMediaAsset? fileAsset = null;
                if (contentType == ContentType.File)
                {
                    if (!TryLoadAndVerifyMediaEntry(
                            zip,
                            srcContent.File,
                            _maxMediaEntryBytes,
                            mediaCache,
                            ref remainingBytes,
                            ct,
                            out fileAsset,
                            out var mediaErr,
                            out var isSecurityOrLimitError))
                    {
                        if (isSecurityOrLimitError || mode == ArchiveImportMode.Overwrite)
                        {
                            throw new InvalidDataException($"Invalid file content in library '{libName}': {mediaErr}");
                        }

                        warnings.Add($"Skipped file content in '{libName}': {mediaErr}");
                        preSkipped++;
                        continue;
                    }
                }

                PreparedMediaAsset? thumbAsset = null;
                if (srcContent.Thumbnail is not null)
                {
                    if (!TryLoadAndVerifyMediaEntry(
                            zip,
                            srcContent.Thumbnail,
                            _maxThumbnailEntryBytes,
                            mediaCache,
                            ref remainingBytes,
                            ct,
                            out thumbAsset,
                            out var thumbErr,
                            out var isThumbSecurityOrLimitError))
                    {
                        if (isThumbSecurityOrLimitError || mode == ArchiveImportMode.Overwrite)
                        {
                            throw new InvalidDataException($"Invalid thumbnail in library '{libName}': {thumbErr}");
                        }

                        warnings.Add($"Skipped thumbnail in '{libName}': {thumbErr}");
                    }
                }

                string? normalizedAlias = null;
                if (!string.IsNullOrWhiteSpace(srcContent.RapidAlias))
                {
                    var candidate = srcContent.RapidAlias.Trim();
                    if (_aliasValidator.IsValidRapidAlias(candidate, out _))
                    {
                        normalizedAlias = candidate;
                    }
                    else
                    {
                        warnings.Add($"Cleared invalid Rapid Alias '{candidate}' on import.");
                    }
                }

                preparedItems.Add(new PreparedContent(
                    contentType,
                    contentType == ContentType.Text ? srcContent.TextValue : null,
                    contentType == ContentType.Url ? srcContent.UrlValue : null,
                    srcContent.NoteText,
                    srcContent.Tags ?? [],
                    srcContent.IsStarred,
                    normalizedAlias,
                    fileAsset,
                    thumbAsset));
            }

            preparedLibraries.Add(new PreparedLibrary(libName, preparedItems));
        }

        return new PreparedArchiveImport(
            payload.Format ?? PressInsertConstants.ExportFormat,
            payload.Version,
            preparedLibraries,
            mediaCache,
            warnings,
            preSkipped);
    }

    private ArchiveImportResult ApplyPreparedImportToDatabase(
        PreparedArchiveImport prepared,
        ArchiveImportMode mode,
        IReadOnlyDictionary<string, string> mediaPathsByEntry,
        CancellationToken ct)
    {
        var warnings = new List<string>(prepared.Warnings);

        if (mode == ArchiveImportMode.Overwrite)
        {
            foreach (var existingLib in _database.GetLibraries().Where(l => l.LibraryType == LibraryType.Custom))
            {
                ct.ThrowIfCancellationRequested();
                _database.DeleteLibrary(existingLib.Id);
            }
        }

        var existingCustomLibraries = _database.GetLibraries()
            .Where(l => l.LibraryType == LibraryType.Custom)
            .ToDictionary(l => l.Name, StringComparer.OrdinalIgnoreCase);

        var existingAliases = _database.GetAllContents()
            .Where(c => !string.IsNullOrWhiteSpace(c.RapidAlias))
            .Select(c => c.RapidAlias!)
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        var librariesProcessed = 0;
        var contentsAdded = 0;
        var contentsUpdated = 0;
        var contentsSkipped = prepared.PreSkippedCount;

        foreach (var srcLib in prepared.Libraries)
        {
            ct.ThrowIfCancellationRequested();

            if (!existingCustomLibraries.TryGetValue(srcLib.Name, out var targetLib))
            {
                targetLib = _database.CreateLibrary(new CreateLibraryRequest(srcLib.Name, LibraryType.Custom));
                existingCustomLibraries[srcLib.Name] = targetLib;
            }

            librariesProcessed++;

            var existingInLib = _database.GetContents(targetLib.Id);
            var existingByFingerprint = new Dictionary<string, ContentRecord>(StringComparer.OrdinalIgnoreCase);
            foreach (var rec in existingInLib)
            {
                var fp = ComputeRecordFingerprint(rec);
                existingByFingerprint.TryAdd(fp, rec);
            }

            foreach (var item in srcLib.Contents)
            {
                ct.ThrowIfCancellationRequested();

                string? filePath = null;
                string? fileSha = null;
                if (item.FileAsset is not null)
                {
                    filePath = mediaPathsByEntry[item.FileAsset.EntryPath];
                    fileSha = item.FileAsset.Sha256;
                }

                string? thumbPath = null;
                string? thumbSha = null;
                if (item.ThumbnailAsset is not null)
                {
                    thumbPath = mediaPathsByEntry[item.ThumbnailAsset.EntryPath];
                    thumbSha = item.ThumbnailAsset.Sha256;
                }

                var incomingFp = FileClassification.ComputeExportFingerprint(
                    item.ContentType,
                    item.TextValue,
                    item.UrlValue,
                    fileSha ?? filePath,
                    item.NoteText,
                    item.Tags);

                if (mode == ArchiveImportMode.Incremental && existingByFingerprint.TryGetValue(incomingFp, out var existing))
                {
                    var changed = false;
                    if (existing.IsStarred != item.IsStarred)
                    {
                        _database.UpdateContentStarred(existing.Id, item.IsStarred);
                        changed = true;
                    }

                    if (thumbPath is not null && !string.Equals(existing.ThumbnailPath, thumbPath, StringComparison.OrdinalIgnoreCase))
                    {
                        _database.UpdateContentThumbnail(existing.Id, thumbPath, thumbSha);
                        changed = true;
                    }

                    if (changed)
                    {
                        contentsUpdated++;
                    }
                    else
                    {
                        contentsSkipped++;
                    }

                    continue;
                }

                string? aliasToAssign = null;
                if (!string.IsNullOrWhiteSpace(item.RapidAlias))
                {
                    if (!existingAliases.Contains(item.RapidAlias))
                    {
                        aliasToAssign = item.RapidAlias;
                        existingAliases.Add(item.RapidAlias);
                    }
                    else
                    {
                        warnings.Add($"Cleared conflicting Rapid Alias '{item.RapidAlias}' on import.");
                    }
                }

                var created = _database.CreateContent(new CreateContentRequest(
                    LibraryId: targetLib.Id,
                    ContentType: item.ContentType,
                    TextValue: item.TextValue,
                    FilePath: filePath,
                    NoteText: item.NoteText,
                    Tags: item.Tags,
                    UrlValue: item.UrlValue,
                    ThumbnailPath: thumbPath,
                    ThumbnailFingerprint: thumbSha,
                    RapidAlias: aliasToAssign,
                    IsStarred: item.IsStarred));

                existingByFingerprint[incomingFp] = created;
                contentsAdded++;
            }
        }

        return new ArchiveImportResult(
            prepared.Format,
            prepared.Version,
            mode,
            librariesProcessed,
            contentsAdded,
            contentsUpdated,
            contentsSkipped,
            warnings);
    }

    private static bool ValidateContentFields(
        ContentType contentType,
        ExportContentDto dto,
        out string? error)
    {
        error = null;
        if (!string.IsNullOrWhiteSpace(dto.NoteText) && dto.NoteText.Trim().Length > PressInsertConstants.MaxNoteLength)
        {
            error = $"note_text exceeds maximum length of {PressInsertConstants.MaxNoteLength}.";
            return false;
        }

        switch (contentType)
        {
            case ContentType.Text:
                if (string.IsNullOrWhiteSpace(dto.TextValue))
                {
                    error = "text_value cannot be empty.";
                    return false;
                }

                if (dto.TextValue.Length > PressInsertConstants.MaxTextLength)
                {
                    error = $"text_value exceeds maximum length of {PressInsertConstants.MaxTextLength}.";
                    return false;
                }

                return true;

            case ContentType.Url:
                if (string.IsNullOrWhiteSpace(dto.UrlValue))
                {
                    error = "url_value cannot be empty.";
                    return false;
                }

                var trimmedUrl = dto.UrlValue.Trim();
                if (!trimmedUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                    !trimmedUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                {
                    error = "url_value must start with http:// or https://.";
                    return false;
                }

                if (dto.UrlValue.Length > PressInsertConstants.MaxTextLength)
                {
                    error = $"url_value exceeds maximum length of {PressInsertConstants.MaxTextLength}.";
                    return false;
                }

                return true;

            case ContentType.File:
                return true;

            default:
                error = "Unsupported content type.";
                return false;
        }
    }

    private static bool TryResolveMediaAsset(
        string? filePath,
        long maxBytes,
        MissingMediaPolicy policy,
        string label,
        List<string> warnings,
        Dictionary<string, byte[]> mediaEntries,
        out ExportMediaDto? mediaDto)
    {
        mediaDto = null;
        if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
        {
            var msg = $"{label} is missing: '{filePath}'";
            if (policy == MissingMediaPolicy.Strict)
            {
                throw new FileNotFoundException(msg, filePath);
            }

            warnings.Add(msg);
            return false;
        }

        var info = new FileInfo(filePath);
        if (info.Length > maxBytes)
        {
            var msg = $"{label} exceeds size limit ({info.Length} > {maxBytes}): '{filePath}'";
            if (policy == MissingMediaPolicy.Strict)
            {
                throw new InvalidOperationException(msg);
            }

            warnings.Add(msg);
            return false;
        }

        var bytes = File.ReadAllBytes(filePath);
        var sha256 = FileClassification.ComputeSha256Hex(bytes);
        var mime = FileClassification.InferMime(filePath);
        var ext = mime is not null
            ? FileClassification.ExtensionFromMime(mime)
            : (FileClassification.GetFileExtension(filePath) is { Length: > 0 } rawExt ? rawExt : "bin");

        var entryPath = $"{PressInsertConstants.ExportMediaDirName}/{sha256}.{ext}";
        mediaEntries.TryAdd(entryPath, bytes);
        mediaDto = new ExportMediaDto { File = entryPath };
        return true;
    }

    private static bool TryLoadAndVerifyMediaEntry(
        ZipArchive zip,
        ExportMediaDto? media,
        long maxEntryBytes,
        Dictionary<string, PreparedMediaAsset> cache,
        ref long remainingTotalBytes,
        CancellationToken ct,
        out PreparedMediaAsset? asset,
        out string? error,
        out bool isSecurityOrLimitError)
    {
        asset = null;
        error = null;
        isSecurityOrLimitError = false;

        var entryPath = media?.File?.Trim().Replace('\\', '/');
        if (string.IsNullOrWhiteSpace(entryPath))
        {
            error = "Missing media entry path.";
            return false;
        }

        if (entryPath.Contains("..", StringComparison.Ordinal) ||
            entryPath.StartsWith('/') ||
            !entryPath.StartsWith($"{PressInsertConstants.ExportMediaDirName}/", StringComparison.OrdinalIgnoreCase))
        {
            error = $"Rejected unsafe media entry path '{entryPath}'.";
            isSecurityOrLimitError = true;
            return false;
        }

        if (!cache.TryGetValue(entryPath, out var cached))
        {
            var entry = zip.GetEntry(entryPath);
            if (entry is null)
            {
                error = $"Media entry '{entryPath}' not found in archive.";
                return false;
            }

            if (entry.Length > maxEntryBytes || entry.Length > remainingTotalBytes)
            {
                error = $"Media entry '{entryPath}' exceeds allowed decompressed size limit.";
                isSecurityOrLimitError = true;
                return false;
            }

            byte[] bytes;
            try
            {
                bytes = ReadEntryBytesBounded(entry, maxEntryBytes, ref remainingTotalBytes, ct);
            }
            catch (InvalidDataException ex)
            {
                error = ex.Message;
                isSecurityOrLimitError = true;
                return false;
            }

            var sha256 = FileClassification.ComputeSha256Hex(bytes);
            var ext = FileClassification.GetFileExtension(entryPath);
            if (string.IsNullOrWhiteSpace(ext))
            {
                ext = FileClassification.ExtensionFromMime(media?.Mime);
            }

            cached = new PreparedMediaAsset(entryPath, bytes, sha256, ext);
            cache[entryPath] = cached;
        }

        var expectedSha = media?.Sha256?.Trim();
        if (!string.IsNullOrEmpty(expectedSha) &&
            !string.Equals(expectedSha, cached.Sha256, StringComparison.OrdinalIgnoreCase))
        {
            error = $"Media entry '{entryPath}' SHA-256 mismatch (expected {expectedSha}, got {cached.Sha256}).";
            return false;
        }

        asset = cached;
        return true;
    }

    private static ExportPayloadDto? ReadManifestBounded(
        ZipArchive zip,
        long maxManifestBytes,
        ref long remainingTotalBytes,
        CancellationToken ct)
    {
        var entry = zip.GetEntry(PressInsertConstants.ExportManifestFileName);
        if (entry is null)
        {
            return null;
        }

        var bytes = ReadEntryBytesBounded(entry, maxManifestBytes, ref remainingTotalBytes, ct);
        return JsonSerializer.Deserialize<ExportPayloadDto>(bytes, JsonOptions);
    }

    private static byte[] ReadEntryBytesBounded(
        ZipArchiveEntry entry,
        long maxEntryBytes,
        ref long remainingTotalBytes,
        CancellationToken ct)
    {
        if (entry.Length > maxEntryBytes)
        {
            throw new InvalidDataException(
                $"Archive entry '{entry.FullName}' exceeds maximum allowed size ({maxEntryBytes} bytes).");
        }

        if (entry.Length > remainingTotalBytes)
        {
            throw new InvalidDataException(
                $"Archive entry '{entry.FullName}' exceeds cumulative decompressed size budget.");
        }

        var effectiveCap = Math.Min(maxEntryBytes, remainingTotalBytes);
        var initialCapacity = (int)Math.Min(Math.Max(entry.Length, 0), 64 * 1024);
        using var stream = entry.Open();
        using var ms = new MemoryStream(initialCapacity);
        var buffer = new byte[64 * 1024];
        long totalRead = 0;

        while (true)
        {
            ct.ThrowIfCancellationRequested();
            var read = stream.Read(buffer, 0, buffer.Length);
            if (read == 0)
            {
                break;
            }

            totalRead += read;
            if (totalRead > effectiveCap)
            {
                throw new InvalidDataException(
                    $"Archive entry '{entry.FullName}' exceeded decompressed byte limit ({effectiveCap} bytes; possible zip bomb).");
            }

            ms.Write(buffer, 0, read);
        }

        remainingTotalBytes -= totalRead;
        return ms.ToArray();
    }

    private static string ComputeRecordFingerprint(ContentRecord rec)
    {
        var fileKey = rec.ContentType == ContentType.File
            ? rec.ContentFingerprint ?? FileClassification.TryComputeFileSha256Hex(rec.FilePath) ?? rec.FilePath
            : null;
        return FileClassification.ComputeExportFingerprint(
            rec.ContentType,
            rec.TextValue,
            rec.UrlValue,
            fileKey,
            rec.NoteText,
            rec.Tags);
    }

    private static bool TryParseContentType(string? raw, out ContentType type)
    {
        switch ((raw ?? string.Empty).Trim().ToLowerInvariant())
        {
            case "text":
                type = ContentType.Text;
                return true;
            case "url":
                type = ContentType.Url;
                return true;
            case "file":
                type = ContentType.File;
                return true;
            default:
                type = ContentType.Text;
                return false;
        }
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch
        {
            // Ignore cleanup failure.
        }
    }

    // -----------------------------------------------------------------------
    // Internal pre-validated import plan models
    // -----------------------------------------------------------------------

    private sealed record PreparedArchiveImport(
        string Format,
        int Version,
        IReadOnlyList<PreparedLibrary> Libraries,
        IReadOnlyDictionary<string, PreparedMediaAsset> MediaAssets,
        IReadOnlyList<string> Warnings,
        int PreSkippedCount);

    private sealed record PreparedLibrary(
        string Name,
        IReadOnlyList<PreparedContent> Contents);

    private sealed record PreparedContent(
        ContentType ContentType,
        string? TextValue,
        string? UrlValue,
        string? NoteText,
        IReadOnlyList<string> Tags,
        bool IsStarred,
        string? RapidAlias,
        PreparedMediaAsset? FileAsset,
        PreparedMediaAsset? ThumbnailAsset);

    private sealed record PreparedMediaAsset(
        string EntryPath,
        byte[] Bytes,
        string Sha256,
        string Extension);

    // -----------------------------------------------------------------------
    // Upstream snake_case JSON wire DTOs (press-insert.json)
    // -----------------------------------------------------------------------

    private sealed class ExportPayloadDto
    {
        [JsonPropertyName("format")] public string? Format { get; set; }
        [JsonPropertyName("version")] public int Version { get; set; }
        [JsonPropertyName("exported_at")] public long ExportedAt { get; set; }
        [JsonPropertyName("app")] public ExportAppInfoDto? App { get; set; }
        [JsonPropertyName("libraries")] public List<ExportLibraryDto>? Libraries { get; set; }
    }

    private sealed class ExportAppInfoDto
    {
        [JsonPropertyName("name")] public string? Name { get; set; }
        [JsonPropertyName("version")] public string? Version { get; set; }
    }

    private sealed class ExportLibraryDto
    {
        [JsonPropertyName("name")] public string? Name { get; set; }
        [JsonPropertyName("library_type")] public string? LibraryType { get; set; }
        [JsonPropertyName("position")] public long Position { get; set; }
        [JsonPropertyName("created_at")] public long CreatedAt { get; set; }
        [JsonPropertyName("updated_at")] public long UpdatedAt { get; set; }
        [JsonPropertyName("contents")] public List<ExportContentDto>? Contents { get; set; }
    }

    private sealed class ExportContentDto
    {
        [JsonPropertyName("rapid_id")] public long RapidId { get; set; }
        [JsonPropertyName("content_type")] public string? ContentType { get; set; }
        [JsonPropertyName("text_value")] public string? TextValue { get; set; }
        [JsonPropertyName("note_text")] public string? NoteText { get; set; }
        [JsonPropertyName("file")] public ExportMediaDto? File { get; set; }
        [JsonPropertyName("tags")] public List<string>? Tags { get; set; }
        [JsonPropertyName("is_starred")] public bool IsStarred { get; set; }
        [JsonPropertyName("position")] public long Position { get; set; }
        [JsonPropertyName("created_at")] public long CreatedAt { get; set; }
        [JsonPropertyName("updated_at")] public long UpdatedAt { get; set; }
        [JsonPropertyName("url_value")] public string? UrlValue { get; set; }
        [JsonPropertyName("thumbnail_path")] public string? ThumbnailPath { get; set; }
        [JsonPropertyName("thumbnail")] public ExportMediaDto? Thumbnail { get; set; }
        [JsonPropertyName("rapid_alias")] public string? RapidAlias { get; set; }
    }

    private sealed class ExportMediaDto
    {
        [JsonPropertyName("file")] public string? File { get; set; }
        [JsonPropertyName("mime")] public string? Mime { get; set; }
        [JsonPropertyName("sha256")] public string? Sha256 { get; set; }
    }
}
