using System.Globalization;
using System.Text.Json;
using Microsoft.Data.Sqlite;
using PressInsert.Core.Contracts;
using PressInsert.Core.Media;
using PressInsert.Core.Parsing;

namespace PressInsert.Core.Data;

/// <summary>
/// Upstream-compatible SQLite database implementation for <c>pi.db</c>.
/// Preserves exact table columns, constraints, indexes, WAL pragmas, Rapid ID allocation,
/// 1000-item FIFO cap, clipboard dedup-to-top, and daily verified backups.
/// </summary>
public sealed class PressInsertDatabase : IPressInsertDatabase
{
    private const string ContentSelectColumns =
        "id, rapid_id, library_id, content_type, text_value, file_path, note_text, tags, " +
        "content_fingerprint, is_starred, position, created_at, updated_at, url_value, " +
        "thumbnail_path, thumbnail_fingerprint, rapid_alias";

    private readonly Lock _writeSync = new();
    private readonly DataPaths _paths;
    private readonly string _connectionString;
    private readonly RapidExpressionParser _aliasValidator = new();
    private AtomicTransactionScope? _activeScope;

    private sealed class AtomicTransactionScope(
        int threadId,
        SqliteConnection connection,
        SqliteTransaction transaction)
    {
        public int ThreadId { get; } = threadId;
        public SqliteConnection Connection { get; } = connection;
        public SqliteTransaction Transaction { get; } = transaction;
        public HashSet<string> DeferredCleanupPaths { get; } = new(StringComparer.OrdinalIgnoreCase);
    }

    internal T ExecuteAtomicTransaction<T>(Func<T> action)
    {
        ArgumentNullException.ThrowIfNull(action);
        lock (_writeSync)
        {
            if (TryGetActiveScope() is not null)
            {
                return action();
            }

            using var conn = OpenConfiguredConnection();
            using var tx = conn.BeginTransaction();
            var scope = new AtomicTransactionScope(Environment.CurrentManagedThreadId, conn, tx);
            _activeScope = scope;
            try
            {
                var result = action();
                tx.Commit();
                _activeScope = null;

                if (scope.DeferredCleanupPaths.Count > 0)
                {
                    CleanupUnreferencedManagedFiles(conn, scope.DeferredCleanupPaths);
                }

                return result;
            }
            catch
            {
                _activeScope = null;
                throw;
            }
        }
    }

    private AtomicTransactionScope? TryGetActiveScope()
    {
        var scope = _activeScope;
        return scope is not null && scope.ThreadId == Environment.CurrentManagedThreadId ? scope : null;
    }

    public PressInsertDatabase(string? appDataDirectory = null, string? databasePath = null)
    {
        _paths = new DataPaths(appDataDirectory, databasePath);
        _connectionString = new SqliteConnectionStringBuilder
        {
            DataSource = _paths.DatabasePath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Shared,
            DefaultTimeout = 5,
        }.ToString();
    }

    public string DatabasePath => _paths.DatabasePath;
    public string AppDataDirectory => _paths.AppDataDirectory;

    public void Initialize()
    {
        lock (_writeSync)
        {
            _paths.EnsureDirectoriesExist();

            using var conn = OpenConfiguredConnection();
            EnsureSchemaTables(conn);
            EnsureLicenseSingleton(conn);
            EnsureDefaultClipboardLibrary(conn);
            CreateContentIndexes(conn);
        }
    }

    public string? CreateBackupIfNeeded()
    {
        lock (_writeSync)
        {
            if (!File.Exists(DatabasePath))
            {
                return null;
            }

            var backupDir = _paths.BackupsDirectory;
            Directory.CreateDirectory(backupDir);

            var cutoff = DateTime.UtcNow - TimeSpan.FromSeconds(PressInsertConstants.DatabaseBackupIntervalSeconds);
            var existingBackups = Directory.EnumerateFiles(backupDir, "*.db")
                .Select(path => new FileInfo(path))
                .ToList();

            if (existingBackups.Any(info => info.LastWriteTimeUtc >= cutoff))
            {
                return null;
            }

            var timestamp = DateTime.UtcNow.ToString("yyyyMMdd_HHmmss", CultureInfo.InvariantCulture);
            var backupPath = Path.Combine(backupDir, $"pi_{timestamp}.db");

            try
            {
                var backupConnStr = new SqliteConnectionStringBuilder
                {
                    DataSource = backupPath,
                    Mode = SqliteOpenMode.ReadWriteCreate,
                    Pooling = false,
                }.ToString();

                using (var source = OpenConfiguredConnection())
                using (var dest = new SqliteConnection(backupConnStr))
                {
                    dest.Open();
                    source.BackupDatabase(dest);

                    using var checkCmd = dest.CreateCommand();
                    checkCmd.CommandText = "PRAGMA quick_check;";
                    var status = checkCmd.ExecuteScalar()?.ToString();
                    if (!string.Equals(status, "ok", StringComparison.OrdinalIgnoreCase))
                    {
                        throw new InvalidOperationException($"Database backup verification failed: {status}");
                    }
                }

                PruneBackups(backupDir);
                return backupPath;
            }
            catch
            {
                TryDeleteFile(backupPath);
                return null;
            }
        }
    }

    // -----------------------------------------------------------------------
    // Libraries
    // -----------------------------------------------------------------------

    public IReadOnlyList<LibraryRecord> GetLibraries()
    {
        var scope = TryGetActiveScope();
        var conn = scope?.Connection ?? OpenConfiguredConnection();
        try
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = scope?.Transaction;
            cmd.CommandText =
                "SELECT id, name, library_type, position, created_at, updated_at " +
                "FROM libraries ORDER BY position ASC, id ASC";

            var result = new List<LibraryRecord>();
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                result.Add(ReadLibrary(reader));
            }

            return result;
        }
        finally
        {
            if (scope is null)
            {
                conn.Dispose();
            }
        }
    }

    public LibraryRecord? GetLibrary(long id)
    {
        var scope = TryGetActiveScope();
        var conn = scope?.Connection ?? OpenConfiguredConnection();
        try
        {
            return GetLibraryInternal(conn, id, scope?.Transaction);
        }
        finally
        {
            if (scope is null)
            {
                conn.Dispose();
            }
        }
    }

    public LibraryRecord GetOrCreateClipboardLibrary()
    {
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            EnsureDefaultClipboardLibrary(conn);

            using var cmd = conn.CreateCommand();
            cmd.CommandText =
                "SELECT id, name, library_type, position, created_at, updated_at " +
                "FROM libraries WHERE library_type = 'clipboard' ORDER BY position ASC, id ASC LIMIT 1";
            using var reader = cmd.ExecuteReader();
            if (!reader.Read())
            {
                throw new InvalidOperationException("Failed to resolve default Clipboard History library.");
            }

            return ReadLibrary(reader);
        }
    }

    public LibraryRecord CreateLibrary(CreateLibraryRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var name = ValidateLibraryName(request.Name);
        var now = NowUnix();

        lock (_writeSync)
        {
            var scope = TryGetActiveScope();
            var conn = scope?.Connection ?? OpenConfiguredConnection();
            var tx = scope?.Transaction ?? conn.BeginTransaction();
            try
            {
                long nextPos;
                using (var posCmd = conn.CreateCommand())
                {
                    posCmd.Transaction = tx;
                    posCmd.CommandText = "SELECT COALESCE(MAX(position), -1) + 1 FROM libraries";
                    nextPos = Convert.ToInt64(posCmd.ExecuteScalar(), CultureInfo.InvariantCulture);
                }

                long id;
                using (var insertCmd = conn.CreateCommand())
                {
                    insertCmd.Transaction = tx;
                    insertCmd.CommandText =
                        "INSERT INTO libraries (name, library_type, position, created_at, updated_at) " +
                        "VALUES ($name, $type, $pos, $now, $now); SELECT last_insert_rowid();";
                    insertCmd.Parameters.AddWithValue("$name", name);
                    insertCmd.Parameters.AddWithValue("$type", LibraryTypeToString(request.LibraryType));
                    insertCmd.Parameters.AddWithValue("$pos", nextPos);
                    insertCmd.Parameters.AddWithValue("$now", now);
                    id = Convert.ToInt64(insertCmd.ExecuteScalar(), CultureInfo.InvariantCulture);
                }

                if (scope is null)
                {
                    tx.Commit();
                }

                return GetLibraryInternal(conn, id, scope?.Transaction)!;
            }
            finally
            {
                if (scope is null)
                {
                    tx.Dispose();
                    conn.Dispose();
                }
            }
        }
    }

    public LibraryRecord RenameLibrary(long id, string newName)
    {
        var name = ValidateLibraryName(newName);
        var now = NowUnix();

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            var existing = GetLibraryInternal(conn, id)
                ?? throw new KeyNotFoundException($"Library {id} not found.");
            if (existing.LibraryType == LibraryType.Clipboard)
            {
                throw new InvalidOperationException("Clipboard History library cannot be renamed.");
            }

            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE libraries SET name = $name, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$name", name);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();

            return GetLibraryInternal(conn, id)!;
        }
    }

    public void UpdateLibraryPosition(long id, long newPosition)
    {
        var now = NowUnix();
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            var existing = GetLibraryInternal(conn, id)
                ?? throw new KeyNotFoundException($"Library {id} not found.");
            if (existing.LibraryType == LibraryType.Clipboard)
            {
                return;
            }

            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE libraries SET position = $pos, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$pos", newPosition);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$id", id);
            cmd.ExecuteNonQuery();
        }
    }

    public void DeleteLibrary(long id)
    {
        lock (_writeSync)
        {
            var scope = TryGetActiveScope();
            var conn = scope?.Connection ?? OpenConfiguredConnection();
            try
            {
                var existing = GetLibraryInternal(conn, id, scope?.Transaction)
                    ?? throw new KeyNotFoundException($"Library {id} not found.");
                if (existing.LibraryType == LibraryType.Clipboard)
                {
                    throw new InvalidOperationException("Clipboard History library cannot be deleted.");
                }

                var candidatePaths = CollectLibraryMediaPaths(conn, id, scope?.Transaction);
                using (var cmd = conn.CreateCommand())
                {
                    cmd.Transaction = scope?.Transaction;
                    cmd.CommandText = "DELETE FROM libraries WHERE id = $id";
                    cmd.Parameters.AddWithValue("$id", id);
                    cmd.ExecuteNonQuery();
                }

                if (scope is not null)
                {
                    foreach (var p in candidatePaths)
                    {
                        scope.DeferredCleanupPaths.Add(p);
                    }
                }
                else
                {
                    CleanupUnreferencedManagedFiles(conn, candidatePaths);
                }
            }
            finally
            {
                if (scope is null)
                {
                    conn.Dispose();
                }
            }
        }
    }

    public int ClearLibraryContents(long libraryId)
    {
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            var candidatePaths = CollectLibraryMediaPaths(conn, libraryId);

            int deleted;
            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "DELETE FROM contents WHERE library_id = $libId";
                cmd.Parameters.AddWithValue("$libId", libraryId);
                deleted = cmd.ExecuteNonQuery();
            }

            CleanupUnreferencedManagedFiles(conn, candidatePaths);
            return deleted;
        }
    }

    // -----------------------------------------------------------------------
    // Contents
    // -----------------------------------------------------------------------

    public IReadOnlyList<ContentRecord> GetContents(long libraryId)
    {
        var scope = TryGetActiveScope();
        var conn = scope?.Connection ?? OpenConfiguredConnection();
        try
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = scope?.Transaction;
            cmd.CommandText =
                $"SELECT {ContentSelectColumns} FROM contents WHERE library_id = $libId ORDER BY position ASC, id ASC";
            cmd.Parameters.AddWithValue("$libId", libraryId);

            var result = new List<ContentRecord>();
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                result.Add(ReadContent(reader));
            }

            return result;
        }
        finally
        {
            if (scope is null)
            {
                conn.Dispose();
            }
        }
    }

    public IReadOnlyList<ContentRecord> GetAllContents()
    {
        var scope = TryGetActiveScope();
        var conn = scope?.Connection ?? OpenConfiguredConnection();
        try
        {
            using var cmd = conn.CreateCommand();
            cmd.Transaction = scope?.Transaction;
            cmd.CommandText =
                $"SELECT {ContentSelectColumns} FROM contents ORDER BY library_id ASC, position ASC, id ASC";

            var result = new List<ContentRecord>();
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                result.Add(ReadContent(reader));
            }

            return result;
        }
        finally
        {
            if (scope is null)
            {
                conn.Dispose();
            }
        }
    }

    public ContentRecord? GetContent(long id)
    {
        var scope = TryGetActiveScope();
        var conn = scope?.Connection ?? OpenConfiguredConnection();
        try
        {
            return GetContentInternal(conn, id, scope?.Transaction);
        }
        finally
        {
            if (scope is null)
            {
                conn.Dispose();
            }
        }
    }

    public IReadOnlyList<ContentRecord> GetContentsByTokens(IReadOnlyList<RapidToken> tokens)
    {
        ArgumentNullException.ThrowIfNull(tokens);
        if (tokens.Count == 0)
        {
            return [];
        }

        var ids = tokens
            .Where(t => t.Kind == RapidTokenKind.Id && t.Id.HasValue)
            .Select(t => t.Id!.Value)
            .Distinct()
            .ToList();
        var aliases = tokens
            .Where(t => t.Kind == RapidTokenKind.Alias && !string.IsNullOrWhiteSpace(t.Alias))
            .Select(t => t.Alias!.Trim().ToLowerInvariant())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        var results = new List<ContentRecord>();
        var seenIds = new HashSet<long>();

        using var conn = OpenConfiguredConnection();

        if (ids.Count > 0)
        {
            using var cmd = conn.CreateCommand();
            var paramNames = new string[ids.Count];
            for (var i = 0; i < ids.Count; i++)
            {
                paramNames[i] = $"$id{i}";
                cmd.Parameters.AddWithValue(paramNames[i], ids[i]);
            }

            cmd.CommandText =
                $"SELECT {ContentSelectColumns} FROM contents " +
                $"WHERE rapid_id IN ({string.Join(", ", paramNames)}) ORDER BY rapid_id ASC, id ASC";
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                var record = ReadContent(reader);
                if (seenIds.Add(record.Id))
                {
                    results.Add(record);
                }
            }
        }

        if (aliases.Count > 0)
        {
            using var cmd = conn.CreateCommand();
            var paramNames = new string[aliases.Count];
            for (var i = 0; i < aliases.Count; i++)
            {
                paramNames[i] = $"$al{i}";
                cmd.Parameters.AddWithValue(paramNames[i], aliases[i]);
            }

            cmd.CommandText =
                $"SELECT {ContentSelectColumns} FROM contents " +
                $"WHERE LOWER(rapid_alias) IN ({string.Join(", ", paramNames)}) ORDER BY rapid_id ASC, id ASC";
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                var record = ReadContent(reader);
                if (seenIds.Add(record.Id))
                {
                    results.Add(record);
                }
            }
        }

        return results;
    }

    public ContentRecord CreateContent(CreateContentRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);

        string? textValue = null;
        string? filePath = null;
        string? urlValue = null;
        string? thumbnailPath = NormalizeOptionalString(request.ThumbnailPath);

        switch (request.ContentType)
        {
            case ContentType.Text:
                textValue = RequireNonEmpty("text_value", request.TextValue);
                ValidateMaxLength("text_value", textValue, PressInsertConstants.MaxTextLength);
                thumbnailPath = null;
                break;

            case ContentType.Url:
                urlValue = RequireNonEmpty("url_value", request.UrlValue);
                ValidateUrlScheme(urlValue);
                ValidateMaxLength("url_value", urlValue, PressInsertConstants.MaxTextLength);
                break;

            case ContentType.File:
                filePath = RequireNonEmpty("file_path", request.FilePath);
                break;

            default:
                throw new ArgumentOutOfRangeException(nameof(request), "Unsupported content type.");
        }

        var noteText = NormalizeOptionalString(request.NoteText);
        if (noteText is not null)
        {
            ValidateMaxLength("note_text", noteText, PressInsertConstants.MaxNoteLength);
        }

        var tags = NormalizeTags(request.Tags);
        var rapidAlias = ValidateAndNormalizeAlias(request.RapidAlias);

        var contentFingerprint = request.ContentType == ContentType.File
            ? FileClassification.TryComputeFileSha256Hex(filePath)
            : null;
        var thumbnailFingerprint = NormalizeOptionalString(request.ThumbnailFingerprint)
            ?? FileClassification.TryComputeFileSha256Hex(thumbnailPath);

        var now = NowUnix();

        lock (_writeSync)
        {
            var scope = TryGetActiveScope();
            var conn = scope?.Connection ?? OpenConfiguredConnection();
            var tx = scope?.Transaction ?? conn.BeginTransaction();
            try
            {
                var insertionPosition = request.IsStarred ? 0L : ComputeInsertionPosition(conn, tx, request.LibraryId);
                ShiftPositionsForInsert(conn, tx, request.LibraryId, insertionPosition);
                var nextRapidId = AllocateNextRapidId(conn, tx);

                long contentId;
                using (var cmd = conn.CreateCommand())
                {
                    cmd.Transaction = tx;
                    cmd.CommandText =
                        "INSERT INTO contents " +
                        "(rapid_id, library_id, content_type, text_value, file_path, note_text, tags, content_fingerprint, " +
                        " is_starred, position, created_at, updated_at, url_value, thumbnail_path, thumbnail_fingerprint, rapid_alias) " +
                        "VALUES ($rapidId, $libId, $type, $text, $file, $note, $tags, $fp, " +
                        " $starred, $pos, $now, $now, $url, $thumb, $thumbFp, $alias); " +
                        "SELECT last_insert_rowid();";

                    cmd.Parameters.AddWithValue("$rapidId", nextRapidId);
                    cmd.Parameters.AddWithValue("$libId", request.LibraryId);
                    cmd.Parameters.AddWithValue("$type", ContentTypeToString(request.ContentType));
                    cmd.Parameters.AddWithValue("$text", (object?)textValue ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$file", (object?)filePath ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$note", (object?)noteText ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$tags", SerializeTags(tags));
                    cmd.Parameters.AddWithValue("$fp", (object?)contentFingerprint ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$starred", request.IsStarred ? 1 : 0);
                    cmd.Parameters.AddWithValue("$pos", insertionPosition);
                    cmd.Parameters.AddWithValue("$now", now);
                    cmd.Parameters.AddWithValue("$url", (object?)urlValue ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$thumb", (object?)thumbnailPath ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$thumbFp", (object?)thumbnailFingerprint ?? DBNull.Value);
                    cmd.Parameters.AddWithValue("$alias", (object?)rapidAlias ?? DBNull.Value);

                    contentId = Convert.ToInt64(cmd.ExecuteScalar(), CultureInfo.InvariantCulture);
                }

                if (scope is null)
                {
                    tx.Commit();
                    EnforceLibraryItemLimit(conn, request.LibraryId);
                    return GetContentInternal(conn, contentId)!;
                }

                EnforceLibraryItemLimit(conn, request.LibraryId, scope);
                return GetContentInternal(conn, contentId, scope.Transaction)!;
            }
            finally
            {
                if (scope is null)
                {
                    tx.Dispose();
                    conn.Dispose();
                }
            }
        }
    }

    public ContentRecord UpdateContent(UpdateContentRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var now = NowUnix();

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            var existing = GetContentInternal(conn, request.Id)
                ?? throw new KeyNotFoundException($"Content {request.Id} not found.");

            var textValue = existing.TextValue;
            var filePath = existing.FilePath;
            var urlValue = existing.UrlValue;
            var contentFingerprint = existing.ContentFingerprint;
            var thumbnailPath = request.ThumbnailPath is not null
                ? NormalizeOptionalString(request.ThumbnailPath)
                : existing.ThumbnailPath;
            var thumbnailFingerprint = request.ThumbnailFingerprint is not null
                ? NormalizeOptionalString(request.ThumbnailFingerprint)
                : existing.ThumbnailFingerprint;

            if (existing.ContentType == ContentType.Text && request.TextValue is not null)
            {
                textValue = RequireNonEmpty("text_value", request.TextValue);
                ValidateMaxLength("text_value", textValue, PressInsertConstants.MaxTextLength);
            }
            else if (existing.ContentType == ContentType.Url && request.UrlValue is not null)
            {
                urlValue = RequireNonEmpty("url_value", request.UrlValue);
                ValidateUrlScheme(urlValue);
                ValidateMaxLength("url_value", urlValue, PressInsertConstants.MaxTextLength);
            }
            else if (existing.ContentType == ContentType.File && request.FilePath is not null)
            {
                filePath = RequireNonEmpty("file_path", request.FilePath);
                contentFingerprint = FileClassification.TryComputeFileSha256Hex(filePath) ?? existing.ContentFingerprint;
            }

            var noteText = request.NoteText is not null
                ? NormalizeOptionalString(request.NoteText)
                : existing.NoteText;
            if (noteText is not null)
            {
                ValidateMaxLength("note_text", noteText, PressInsertConstants.MaxNoteLength);
            }

            if (request.ThumbnailPath is not null && thumbnailFingerprint is null && thumbnailPath is not null)
            {
                thumbnailFingerprint = FileClassification.TryComputeFileSha256Hex(thumbnailPath);
            }

            using var cmd = conn.CreateCommand();
            cmd.CommandText =
                "UPDATE contents SET text_value = $text, file_path = $file, note_text = $note, " +
                "content_fingerprint = $fp, url_value = $url, thumbnail_path = $thumb, " +
                "thumbnail_fingerprint = $thumbFp, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$text", (object?)textValue ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$file", (object?)filePath ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$note", (object?)noteText ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$fp", (object?)contentFingerprint ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$url", (object?)urlValue ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$thumb", (object?)thumbnailPath ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$thumbFp", (object?)thumbnailFingerprint ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$id", request.Id);
            cmd.ExecuteNonQuery();

            return GetContentInternal(conn, request.Id)!;
        }
    }

    public ContentRecord UpdateContentTags(long id, IReadOnlyList<string> tags)
    {
        var normalized = NormalizeTags(tags);
        var now = NowUnix();

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE contents SET tags = $tags, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$tags", SerializeTags(normalized));
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$id", id);
            if (cmd.ExecuteNonQuery() == 0)
            {
                throw new KeyNotFoundException($"Content {id} not found.");
            }

            return GetContentInternal(conn, id)!;
        }
    }

    public ContentRecord UpdateContentStarred(long id, bool isStarred)
    {
        var now = NowUnix();

        lock (_writeSync)
        {
            var scope = TryGetActiveScope();
            var conn = scope?.Connection ?? OpenConfiguredConnection();
            var tx = scope?.Transaction ?? conn.BeginTransaction();
            try
            {
                var existing = GetContentInternal(conn, id, tx)
                    ?? throw new KeyNotFoundException($"Content {id} not found.");

                if (existing.IsStarred != isStarred)
                {
                    var targetPos = isStarred
                        ? 0L
                        : ComputeInsertionPosition(conn, tx, existing.LibraryId);

                    ShiftPositionsForInsert(conn, tx, existing.LibraryId, targetPos);

                    using var cmd = conn.CreateCommand();
                    cmd.Transaction = tx;
                    cmd.CommandText =
                        "UPDATE contents SET is_starred = $starred, position = $pos, updated_at = $now WHERE id = $id";
                    cmd.Parameters.AddWithValue("$starred", isStarred ? 1 : 0);
                    cmd.Parameters.AddWithValue("$pos", targetPos);
                    cmd.Parameters.AddWithValue("$now", now);
                    cmd.Parameters.AddWithValue("$id", id);
                    cmd.ExecuteNonQuery();
                }

                if (scope is null)
                {
                    tx.Commit();
                }

                return GetContentInternal(conn, id, scope?.Transaction)!;
            }
            finally
            {
                if (scope is null)
                {
                    tx.Dispose();
                    conn.Dispose();
                }
            }
        }
    }

    public ContentRecord UpdateContentRapidId(long id, long newRapidId)
    {
        if (newRapidId <= 0 || newRapidId > PressInsertConstants.MaxRapidId)
        {
            throw new ArgumentOutOfRangeException(
                nameof(newRapidId),
                $"Rapid ID must be between 1 and {PressInsertConstants.MaxRapidId}.");
        }

        var now = NowUnix();
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE contents SET rapid_id = $rapidId, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$rapidId", newRapidId);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$id", id);
            if (cmd.ExecuteNonQuery() == 0)
            {
                throw new KeyNotFoundException($"Content {id} not found.");
            }

            return GetContentInternal(conn, id)!;
        }
    }

    public ContentRecord UpdateContentRapidAlias(long id, string? newRapidAlias)
    {
        var normalized = ValidateAndNormalizeAlias(newRapidAlias);
        var now = NowUnix();

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "UPDATE contents SET rapid_alias = $alias, updated_at = $now WHERE id = $id";
            cmd.Parameters.AddWithValue("$alias", (object?)normalized ?? DBNull.Value);
            cmd.Parameters.AddWithValue("$now", now);
            cmd.Parameters.AddWithValue("$id", id);
            if (cmd.ExecuteNonQuery() == 0)
            {
                throw new KeyNotFoundException($"Content {id} not found.");
            }

            return GetContentInternal(conn, id)!;
        }
    }

    public ContentRecord UpdateContentThumbnail(long id, string? thumbnailPath, string? thumbnailFingerprint = null)
    {
        var normalizedThumb = NormalizeOptionalString(thumbnailPath);
        var normalizedFp = NormalizeOptionalString(thumbnailFingerprint)
            ?? FileClassification.TryComputeFileSha256Hex(normalizedThumb);
        var now = NowUnix();

        lock (_writeSync)
        {
            var scope = TryGetActiveScope();
            var conn = scope?.Connection ?? OpenConfiguredConnection();
            try
            {
                using var cmd = conn.CreateCommand();
                cmd.Transaction = scope?.Transaction;
                cmd.CommandText =
                    "UPDATE contents SET thumbnail_path = $thumb, thumbnail_fingerprint = $fp, updated_at = $now WHERE id = $id";
                cmd.Parameters.AddWithValue("$thumb", (object?)normalizedThumb ?? DBNull.Value);
                cmd.Parameters.AddWithValue("$fp", (object?)normalizedFp ?? DBNull.Value);
                cmd.Parameters.AddWithValue("$now", now);
                cmd.Parameters.AddWithValue("$id", id);
                if (cmd.ExecuteNonQuery() == 0)
                {
                    throw new KeyNotFoundException($"Content {id} not found.");
                }

                return GetContentInternal(conn, id, scope?.Transaction)!;
            }
            finally
            {
                if (scope is null)
                {
                    conn.Dispose();
                }
            }
        }
    }

    public void UpdateContentPositions(long libraryId, IReadOnlyList<ContentPositionUpdate> updates)
    {
        ArgumentNullException.ThrowIfNull(updates);
        if (updates.Count == 0)
        {
            return;
        }

        var now = NowUnix();
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var tx = conn.BeginTransaction();

            using var cmd = conn.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText =
                "UPDATE contents SET position = $pos, updated_at = $now WHERE id = $id AND library_id = $libId";
            var pPos = cmd.Parameters.Add("$pos", SqliteType.Integer);
            var pNow = cmd.Parameters.Add("$now", SqliteType.Integer);
            var pId = cmd.Parameters.Add("$id", SqliteType.Integer);
            var pLib = cmd.Parameters.Add("$libId", SqliteType.Integer);
            pNow.Value = now;
            pLib.Value = libraryId;

            foreach (var update in updates)
            {
                pPos.Value = update.Position;
                pId.Value = update.ContentId;
                cmd.ExecuteNonQuery();
            }

            tx.Commit();
        }
    }

    public ContentRecord TransferContentToLibrary(long contentId, long targetLibraryId)
    {
        var now = NowUnix();

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            if (GetLibraryInternal(conn, targetLibraryId) is null)
            {
                throw new KeyNotFoundException($"Target library {targetLibraryId} not found.");
            }

            using var tx = conn.BeginTransaction();
            var existing = GetContentInternal(conn, contentId, tx)
                ?? throw new KeyNotFoundException($"Content {contentId} not found.");

            if (existing.LibraryId == targetLibraryId)
            {
                tx.Commit();
                return existing;
            }

            var targetPosition = existing.IsStarred
                ? 0L
                : ComputeInsertionPosition(conn, tx, targetLibraryId);
            ShiftPositionsForInsert(conn, tx, targetLibraryId, targetPosition);

            using (var cmd = conn.CreateCommand())
            {
                cmd.Transaction = tx;
                cmd.CommandText =
                    "UPDATE contents SET library_id = $libId, position = $pos, updated_at = $now WHERE id = $id";
                cmd.Parameters.AddWithValue("$libId", targetLibraryId);
                cmd.Parameters.AddWithValue("$pos", targetPosition);
                cmd.Parameters.AddWithValue("$now", now);
                cmd.Parameters.AddWithValue("$id", contentId);
                cmd.ExecuteNonQuery();
            }

            tx.Commit();
            EnforceLibraryItemLimit(conn, targetLibraryId);
            return GetContentInternal(conn, contentId)!;
        }
    }

    public void DeleteContent(long id)
    {
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            var existing = GetContentInternal(conn, id);
            if (existing is null)
            {
                return;
            }

            using (var cmd = conn.CreateCommand())
            {
                cmd.CommandText = "DELETE FROM contents WHERE id = $id";
                cmd.Parameters.AddWithValue("$id", id);
                cmd.ExecuteNonQuery();
            }

            var candidatePaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            if (!string.IsNullOrWhiteSpace(existing.FilePath)) candidatePaths.Add(existing.FilePath);
            if (!string.IsNullOrWhiteSpace(existing.ThumbnailPath)) candidatePaths.Add(existing.ThumbnailPath);
            CleanupUnreferencedManagedFiles(conn, candidatePaths);
        }
    }

    public ContentRecord UpsertClipboardContent(ClipboardCapturedItem item)
    {
        ArgumentNullException.ThrowIfNull(item);

        if (item.Kind == ClipboardCapturedKind.Text &&
            item.TextValue is not null &&
            item.TextValue.StartsWith(PressInsertConstants.ClipboardTestSentinel, StringComparison.Ordinal))
        {
            throw new InvalidOperationException("Test sentinel clipboard payload ignored.");
        }

        var clipboardLibrary = GetOrCreateClipboardLibrary();
        ContentType contentType;
        string matchColumn;
        string matchValue;
        string? textValue = null;
        string? urlValue = null;
        string? filePath = null;
        string? fingerprint = item.ContentFingerprint;

        switch (item.Kind)
        {
            case ClipboardCapturedKind.Text:
                textValue = RequireNonEmpty("text_value", item.TextValue);
                ValidateMaxLength("text_value", textValue, PressInsertConstants.MaxTextLength);
                contentType = ContentType.Text;
                matchColumn = "text_value";
                matchValue = textValue;
                break;

            case ClipboardCapturedKind.Url:
                urlValue = RequireNonEmpty("url_value", item.UrlValue);
                ValidateUrlScheme(urlValue);
                ValidateMaxLength("url_value", urlValue, PressInsertConstants.MaxTextLength);
                contentType = ContentType.Url;
                matchColumn = "url_value";
                matchValue = urlValue;
                break;

            case ClipboardCapturedKind.FilePath:
                filePath = RequireNonEmpty("file_path", item.FilePath);
                contentType = ContentType.File;
                matchColumn = "file_path";
                matchValue = filePath;
                fingerprint ??= FileClassification.TryComputeFileSha256Hex(filePath);
                break;

            case ClipboardCapturedKind.ImageBytes:
                if (item.BinaryData is null || item.BinaryData.Length == 0)
                {
                    throw new ArgumentException("BinaryData must not be empty for ImageBytes.", nameof(item));
                }

                fingerprint ??= FileClassification.ComputeSha256Hex(item.BinaryData);
                var ext = string.IsNullOrWhiteSpace(item.Extension) ? "png" : item.Extension.Trim().TrimStart('.').ToLowerInvariant();
                Directory.CreateDirectory(_paths.ClipboardMediaDirectory);
                filePath = Path.Combine(_paths.ClipboardMediaDirectory, $"{Guid.NewGuid():N}.{ext}");
                File.WriteAllBytes(filePath, item.BinaryData);

                contentType = ContentType.File;
                matchColumn = "content_fingerprint";
                matchValue = fingerprint;
                break;

            default:
                throw new ArgumentOutOfRangeException(nameof(item), "Unsupported clipboard item kind.");
        }

        var now = NowUnix();

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var tx = conn.BeginTransaction();

            var matches = new List<(long Id, long Position, string? FilePath, string? ThumbnailPath, bool IsStarred)>();
            using (var queryCmd = conn.CreateCommand())
            {
                queryCmd.Transaction = tx;
                queryCmd.CommandText =
                    $"SELECT id, position, file_path, thumbnail_path, is_starred FROM contents " +
                    $"WHERE library_id = $libId AND content_type = $type AND {matchColumn} = $val " +
                    $"ORDER BY position ASC, id ASC";
                queryCmd.Parameters.AddWithValue("$libId", clipboardLibrary.Id);
                queryCmd.Parameters.AddWithValue("$type", ContentTypeToString(contentType));
                queryCmd.Parameters.AddWithValue("$val", matchValue);

                using var reader = queryCmd.ExecuteReader();
                while (reader.Read())
                {
                    matches.Add((
                        reader.GetInt64(0),
                        reader.GetInt64(1),
                        reader.IsDBNull(2) ? null : reader.GetString(2),
                        reader.IsDBNull(3) ? null : reader.GetString(3),
                        reader.GetInt32(4) == 1));
                }
            }

            var cleanupPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            long resultId;

            if (matches.Count > 0)
            {
                var primary = matches[0];
                resultId = primary.Id;

                for (var i = 1; i < matches.Count; i++)
                {
                    using var delCmd = conn.CreateCommand();
                    delCmd.Transaction = tx;
                    delCmd.CommandText = "DELETE FROM contents WHERE id = $id";
                    delCmd.Parameters.AddWithValue("$id", matches[i].Id);
                    delCmd.ExecuteNonQuery();

                    if (!string.IsNullOrWhiteSpace(matches[i].FilePath)) cleanupPaths.Add(matches[i].FilePath!);
                    if (!string.IsNullOrWhiteSpace(matches[i].ThumbnailPath)) cleanupPaths.Add(matches[i].ThumbnailPath!);
                }

                // For binary image dedup, keep the existing file if still on disk and clean up newly written temp copy;
                // otherwise swap to the new file and collect old path for cleanup.
                var useNewFilePath = item.Kind == ClipboardCapturedKind.ImageBytes;
                if (useNewFilePath && !string.IsNullOrWhiteSpace(primary.FilePath))
                {
                    cleanupPaths.Add(primary.FilePath);
                }

                var targetPos = primary.IsStarred
                    ? 0L
                    : ComputeInsertionPosition(conn, tx, clipboardLibrary.Id);

                if (primary.Position > targetPos)
                {
                    using var shiftCmd = conn.CreateCommand();
                    shiftCmd.Transaction = tx;
                    shiftCmd.CommandText =
                        "UPDATE contents SET position = position + 1 " +
                        "WHERE library_id = $libId AND position >= $target AND position < $before AND id != $id";
                    shiftCmd.Parameters.AddWithValue("$libId", clipboardLibrary.Id);
                    shiftCmd.Parameters.AddWithValue("$target", targetPos);
                    shiftCmd.Parameters.AddWithValue("$before", primary.Position);
                    shiftCmd.Parameters.AddWithValue("$id", primary.Id);
                    shiftCmd.ExecuteNonQuery();
                }

                using var updCmd = conn.CreateCommand();
                updCmd.Transaction = tx;
                if (useNewFilePath)
                {
                    updCmd.CommandText =
                        "UPDATE contents SET position = $pos, file_path = $file, content_fingerprint = $fp, updated_at = $now WHERE id = $id";
                    updCmd.Parameters.AddWithValue("$pos", Math.Min(primary.Position, targetPos));
                    updCmd.Parameters.AddWithValue("$file", (object?)filePath ?? DBNull.Value);
                    updCmd.Parameters.AddWithValue("$fp", (object?)fingerprint ?? DBNull.Value);
                    updCmd.Parameters.AddWithValue("$now", now);
                    updCmd.Parameters.AddWithValue("$id", primary.Id);
                }
                else
                {
                    updCmd.CommandText =
                        "UPDATE contents SET position = $pos, updated_at = $now WHERE id = $id";
                    updCmd.Parameters.AddWithValue("$pos", Math.Min(primary.Position, targetPos));
                    updCmd.Parameters.AddWithValue("$now", now);
                    updCmd.Parameters.AddWithValue("$id", primary.Id);
                }

                updCmd.ExecuteNonQuery();
            }
            else
            {
                var insertionPos = ComputeInsertionPosition(conn, tx, clipboardLibrary.Id);
                ShiftPositionsForInsert(conn, tx, clipboardLibrary.Id, insertionPos);
                var nextRapidId = AllocateNextRapidId(conn, tx);

                using var insCmd = conn.CreateCommand();
                insCmd.Transaction = tx;
                insCmd.CommandText =
                    "INSERT INTO contents " +
                    "(rapid_id, library_id, content_type, text_value, file_path, note_text, tags, content_fingerprint, " +
                    " is_starred, position, created_at, updated_at, url_value, thumbnail_path, thumbnail_fingerprint, rapid_alias) " +
                    "VALUES ($rapidId, $libId, $type, $text, $file, NULL, '[]', $fp, 0, $pos, $now, $now, $url, NULL, NULL, NULL); " +
                    "SELECT last_insert_rowid();";
                insCmd.Parameters.AddWithValue("$rapidId", nextRapidId);
                insCmd.Parameters.AddWithValue("$libId", clipboardLibrary.Id);
                insCmd.Parameters.AddWithValue("$type", ContentTypeToString(contentType));
                insCmd.Parameters.AddWithValue("$text", (object?)textValue ?? DBNull.Value);
                insCmd.Parameters.AddWithValue("$file", (object?)filePath ?? DBNull.Value);
                insCmd.Parameters.AddWithValue("$fp", (object?)fingerprint ?? DBNull.Value);
                insCmd.Parameters.AddWithValue("$pos", insertionPos);
                insCmd.Parameters.AddWithValue("$now", now);
                insCmd.Parameters.AddWithValue("$url", (object?)urlValue ?? DBNull.Value);

                resultId = Convert.ToInt64(insCmd.ExecuteScalar(), CultureInfo.InvariantCulture);
            }

            tx.Commit();
            CleanupUnreferencedManagedFiles(conn, cleanupPaths);
            EnforceLibraryItemLimit(conn, clipboardLibrary.Id);
            return GetContentInternal(conn, resultId)!;
        }
    }

    // -----------------------------------------------------------------------
    // Search & Sorting
    // -----------------------------------------------------------------------

    public IReadOnlyList<ContentRecord> SearchContents(
        SearchFilterOptions options,
        SortMode sortMode = SortMode.Manual,
        SortDirection sortDirection = SortDirection.Asc)
    {
        ArgumentNullException.ThrowIfNull(options);
        var libraries = GetLibraries().ToDictionary(l => l.Id);
        var contents = options.Scope == SearchScope.Current && options.SelectedLibraryId.HasValue
            ? GetContents(options.SelectedLibraryId.Value)
            : GetAllContents();

        return ContentOrdering.FilterAndSort(contents, libraries, options, sortMode, sortDirection);
    }

    // -----------------------------------------------------------------------
    // Settings
    // -----------------------------------------------------------------------

    public string? GetSetting(string key)
    {
        using var conn = OpenConfiguredConnection();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT value FROM settings WHERE key = $key";
        cmd.Parameters.AddWithValue("$key", key);
        var scalar = cmd.ExecuteScalar();
        return scalar is DBNull or null ? null : Convert.ToString(scalar, CultureInfo.InvariantCulture);
    }

    public void SetSetting(string key, string value)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(key);
        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "INSERT OR REPLACE INTO settings (key, value) VALUES ($key, $val)";
            cmd.Parameters.AddWithValue("$key", key);
            cmd.Parameters.AddWithValue("$val", value ?? string.Empty);
            cmd.ExecuteNonQuery();
        }
    }

    public AppSettingsSnapshot LoadSettingsSnapshot()
    {
        var all = new Dictionary<string, string>(StringComparer.Ordinal);
        using (var conn = OpenConfiguredConnection())
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = "SELECT key, value FROM settings";
            using var reader = cmd.ExecuteReader();
            while (reader.Read())
            {
                all[reader.GetString(0)] = reader.GetString(1);
            }
        }

        var defaults = new AppSettingsSnapshot();
        var hasExplicitAutoSpace = all.TryGetValue(PressInsertConstants.SettingAutoAppendMultiTokenSpace, out var rawAutoSpace);
        var hasUpstreamSep = all.TryGetValue(PressInsertConstants.SettingMultiTokenSeparator, out var rawSep);
        var hasUpstreamEnd = all.TryGetValue(PressInsertConstants.SettingMultiTokenSentenceEnd, out var rawEnd);

        var autoAppend = hasExplicitAutoSpace
            ? ParseBool(rawAutoSpace) ?? defaults.AutoAppendMultiTokenSpace
            : (hasUpstreamSep ? !string.IsNullOrEmpty(rawSep) : defaults.AutoAppendMultiTokenSpace);

        var separator = autoAppend
            ? (hasUpstreamSep && !string.IsNullOrEmpty(rawSep) ? rawSep! : defaults.MultiTokenSeparator)
            : (all.TryGetValue($"{PressInsertConstants.SettingMultiTokenSeparator}_configured", out var cfgSep) && !string.IsNullOrEmpty(cfgSep)
                ? cfgSep
                : (hasUpstreamSep && !string.IsNullOrEmpty(rawSep) ? rawSep! : defaults.MultiTokenSeparator));

        var sentenceEnd = autoAppend
            ? (hasUpstreamEnd ? rawEnd! : defaults.MultiTokenSentenceEnd)
            : (all.TryGetValue($"{PressInsertConstants.SettingMultiTokenSentenceEnd}_configured", out var cfgEnd)
                ? cfgEnd
                : (hasUpstreamEnd ? rawEnd! : defaults.MultiTokenSentenceEnd));

        return new AppSettingsSnapshot(
            Theme: ParseTheme(GetOrNull(all, PressInsertConstants.SettingTheme)) ?? defaults.Theme,
            Locale: GetOrNull(all, PressInsertConstants.SettingLocale) ?? defaults.Locale,
            WindowBehavior: ParseWindowBehavior(GetOrNull(all, PressInsertConstants.SettingWindowBehavior)) ?? defaults.WindowBehavior,
            WindowGeometry: ParseWindowGeometry(GetOrNull(all, PressInsertConstants.SettingWindowGeometry)),
            AutoAppendMultiTokenSpace: autoAppend,
            MultiTokenSeparator: separator,
            MultiTokenSentenceEnd: sentenceEnd,
            SoundEnabled: ParseBool(GetOrNull(all, PressInsertConstants.SettingSoundEnabled)) ?? defaults.SoundEnabled,
            ContentItemTooltipEnabled: ParseBool(GetOrNull(all, PressInsertConstants.SettingContentTooltipEnabled)) ?? defaults.ContentItemTooltipEnabled,
            QuickSettingsBarVisible: ParseBool(GetOrNull(all, PressInsertConstants.SettingQuickSettingsBarVisible)) ?? defaults.QuickSettingsBarVisible,
            ContentSortMode: ParseSortMode(GetOrNull(all, PressInsertConstants.SettingContentSortMode)) ?? defaults.ContentSortMode,
            ContentSortDirection: ParseSortDirection(GetOrNull(all, PressInsertConstants.SettingContentSortDirection)) ?? defaults.ContentSortDirection,
            AutoStartEnabled: defaults.AutoStartEnabled,
            StartMinimized: ParseBool(GetOrNull(all, PressInsertConstants.SettingStartMinimized)) ?? defaults.StartMinimized,
            ClipboardMonitoringEnabled: ParseBool(GetOrNull(all, PressInsertConstants.SettingClipboardMonitoringEnabled)) ?? defaults.ClipboardMonitoringEnabled);
    }

    public void SaveSettingsSnapshot(AppSettingsSnapshot snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);

        lock (_writeSync)
        {
            using var conn = OpenConfiguredConnection();
            using var tx = conn.BeginTransaction();

            void Put(string key, string value)
            {
                using var cmd = conn.CreateCommand();
                cmd.Transaction = tx;
                cmd.CommandText = "INSERT OR REPLACE INTO settings (key, value) VALUES ($k, $v)";
                cmd.Parameters.AddWithValue("$k", key);
                cmd.Parameters.AddWithValue("$v", value);
                cmd.ExecuteNonQuery();
            }

            Put(PressInsertConstants.SettingTheme, snapshot.Theme.ToString().ToLowerInvariant());
            Put(PressInsertConstants.SettingLocale, snapshot.Locale);
            Put(PressInsertConstants.SettingWindowBehavior, WindowBehaviorToString(snapshot.WindowBehavior));
            if (snapshot.WindowGeometry is not null)
            {
                Put(PressInsertConstants.SettingWindowGeometry, JsonSerializer.Serialize(snapshot.WindowGeometry));
            }
            Put(PressInsertConstants.SettingAutoAppendMultiTokenSpace, snapshot.AutoAppendMultiTokenSpace ? "true" : "false");
            // Upstream parity (src/hooks/useDesktopSettings.ts): sync effective values ("" when disabled)
            // into pi_multi_token_separator / pi_multi_token_sentence_end so macOS/Tauri honors them directly.
            Put(
                PressInsertConstants.SettingMultiTokenSeparator,
                snapshot.AutoAppendMultiTokenSpace ? snapshot.MultiTokenSeparator : string.Empty);
            Put(
                PressInsertConstants.SettingMultiTokenSentenceEnd,
                snapshot.AutoAppendMultiTokenSpace ? snapshot.MultiTokenSentenceEnd : string.Empty);
            Put($"{PressInsertConstants.SettingMultiTokenSeparator}_configured", snapshot.MultiTokenSeparator);
            Put($"{PressInsertConstants.SettingMultiTokenSentenceEnd}_configured", snapshot.MultiTokenSentenceEnd);
            Put(PressInsertConstants.SettingSoundEnabled, snapshot.SoundEnabled ? "true" : "false");
            Put(PressInsertConstants.SettingContentTooltipEnabled, snapshot.ContentItemTooltipEnabled ? "true" : "false");
            Put(PressInsertConstants.SettingQuickSettingsBarVisible, snapshot.QuickSettingsBarVisible ? "true" : "false");
            Put(PressInsertConstants.SettingContentSortMode, SortModeToString(snapshot.ContentSortMode));
            Put(PressInsertConstants.SettingContentSortDirection, snapshot.ContentSortDirection == SortDirection.Desc ? "desc" : "asc");
            Put(PressInsertConstants.SettingStartMinimized, snapshot.StartMinimized ? "true" : "false");
            Put(PressInsertConstants.SettingClipboardMonitoringEnabled, snapshot.ClipboardMonitoringEnabled ? "true" : "false");

            tx.Commit();
        }
    }

    public void Dispose()
    {
        using var conn = new SqliteConnection(_connectionString);
        SqliteConnection.ClearPool(conn);
    }

    // -----------------------------------------------------------------------
    // Internal helpers
    // -----------------------------------------------------------------------

    private SqliteConnection OpenConfiguredConnection()
    {
        var conn = new SqliteConnection(_connectionString);
        try
        {
            conn.Open();
            using var pragma = conn.CreateCommand();
            pragma.CommandText =
                "PRAGMA busy_timeout = 5000;" +
                "PRAGMA foreign_keys = ON;" +
                "PRAGMA journal_mode = WAL;" +
                "PRAGMA synchronous = NORMAL;";
            pragma.ExecuteNonQuery();
            return conn;
        }
        catch
        {
            conn.Dispose();
            throw;
        }
    }

    private static void EnsureSchemaTables(SqliteConnection conn)
    {
        using (var cmd = conn.CreateCommand())
        {
            cmd.CommandText = """
                CREATE TABLE IF NOT EXISTS libraries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    name TEXT NOT NULL,
                    library_type TEXT NOT NULL,
                    position INTEGER NOT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS contents (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    rapid_id INTEGER NOT NULL,
                    library_id INTEGER NOT NULL,
                    content_type TEXT NOT NULL,
                    text_value TEXT,
                    file_path TEXT,
                    note_text TEXT,
                    tags TEXT NOT NULL DEFAULT '[]',
                    content_fingerprint TEXT,
                    is_starred BOOLEAN NOT NULL DEFAULT 0,
                    position INTEGER NOT NULL,
                    created_at INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    url_value TEXT,
                    thumbnail_path TEXT,
                    thumbnail_fingerprint TEXT,
                    rapid_alias TEXT,
                    FOREIGN KEY (library_id) REFERENCES libraries(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS license (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    license_key TEXT,
                    machine_code TEXT,
                    instance_id TEXT,
                    activated_at INTEGER,
                    last_validated_at INTEGER,
                    expires_at INTEGER,
                    consecutive_failures INTEGER NOT NULL DEFAULT 0,
                    last_failure_at INTEGER,
                    deactivated_at INTEGER,
                    deactivation_pending_sync INTEGER NOT NULL DEFAULT 0,
                    deactivation_sync_attempts INTEGER NOT NULL DEFAULT 0,
                    last_deactivation_sync_error TEXT,
                    is_active BOOLEAN NOT NULL DEFAULT 0
                );
                """;
            cmd.ExecuteNonQuery();
        }

        // Idempotent migration for pre-existing upstream DBs created before thumbnail_fingerprint.
        try
        {
            using var alter = conn.CreateCommand();
            alter.CommandText = "ALTER TABLE contents ADD COLUMN thumbnail_fingerprint TEXT";
            alter.ExecuteNonQuery();
        }
        catch (SqliteException ex) when (ex.Message.Contains("duplicate column", StringComparison.OrdinalIgnoreCase))
        {
            // Expected when column already exists.
        }
    }

    private static void EnsureLicenseSingleton(SqliteConnection conn)
    {
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "INSERT OR IGNORE INTO license (id) VALUES (1)";
        cmd.ExecuteNonQuery();
    }

    private static void EnsureDefaultClipboardLibrary(SqliteConnection conn)
    {
        using (var checkCmd = conn.CreateCommand())
        {
            checkCmd.CommandText =
                "SELECT id FROM libraries WHERE library_type = 'clipboard' ORDER BY position ASC, id ASC LIMIT 1";
            if (checkCmd.ExecuteScalar() is not null)
            {
                return;
            }
        }

        var now = NowUnix();
        using var tx = conn.BeginTransaction();
        using (var shiftCmd = conn.CreateCommand())
        {
            shiftCmd.Transaction = tx;
            shiftCmd.CommandText = "UPDATE libraries SET position = position + 1, updated_at = $now";
            shiftCmd.Parameters.AddWithValue("$now", now);
            shiftCmd.ExecuteNonQuery();
        }

        using (var insertCmd = conn.CreateCommand())
        {
            insertCmd.Transaction = tx;
            insertCmd.CommandText =
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at) " +
                "VALUES ($name, 'clipboard', 0, $now, $now)";
            insertCmd.Parameters.AddWithValue("$name", PressInsertConstants.DefaultClipboardLibraryName);
            insertCmd.Parameters.AddWithValue("$now", now);
            insertCmd.ExecuteNonQuery();
        }

        tx.Commit();
    }

    private static void CreateContentIndexes(SqliteConnection conn)
    {
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_id
                ON contents(rapid_id);
            CREATE INDEX IF NOT EXISTS idx_contents_library_position
                ON contents(library_id, position);
            CREATE INDEX IF NOT EXISTS idx_contents_library_fingerprint
                ON contents(library_id, content_fingerprint);
            CREATE UNIQUE INDEX IF NOT EXISTS idx_contents_rapid_alias_lower
                ON contents(LOWER(rapid_alias)) WHERE rapid_alias IS NOT NULL;
            """;
        cmd.ExecuteNonQuery();
    }

    private static long AllocateNextRapidId(SqliteConnection conn, SqliteTransaction tx)
    {
        using (var cmd = conn.CreateCommand())
        {
            cmd.Transaction = tx;
            cmd.CommandText = "SELECT COALESCE(MAX(rapid_id), 0) FROM contents";
            var maxId = Convert.ToInt64(cmd.ExecuteScalar(), CultureInfo.InvariantCulture);
            if (maxId < PressInsertConstants.MaxRapidId)
            {
                return maxId + 1;
            }
        }

        var used = new HashSet<long>();
        using (var scanCmd = conn.CreateCommand())
        {
            scanCmd.Transaction = tx;
            scanCmd.CommandText = "SELECT rapid_id FROM contents";
            using var reader = scanCmd.ExecuteReader();
            while (reader.Read())
            {
                used.Add(reader.GetInt64(0));
            }
        }

        for (long candidate = 1; candidate <= PressInsertConstants.MaxRapidId; candidate++)
        {
            if (!used.Contains(candidate))
            {
                return candidate;
            }
        }

        throw new InvalidOperationException("Rapid ID space exhausted.");
    }

    private static long ComputeInsertionPosition(SqliteConnection conn, SqliteTransaction tx, long libraryId)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText =
            "SELECT COALESCE(" +
            "  MIN(CASE WHEN is_starred = 0 THEN position END)," +
            "  COALESCE(MAX(position), -1) + 1" +
            ") FROM contents WHERE library_id = $libId";
        cmd.Parameters.AddWithValue("$libId", libraryId);
        return Convert.ToInt64(cmd.ExecuteScalar(), CultureInfo.InvariantCulture);
    }

    private static void ShiftPositionsForInsert(
        SqliteConnection conn,
        SqliteTransaction tx,
        long libraryId,
        long insertionPosition)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText =
            "UPDATE contents SET position = position + 1 WHERE library_id = $libId AND position >= $pos";
        cmd.Parameters.AddWithValue("$libId", libraryId);
        cmd.Parameters.AddWithValue("$pos", insertionPosition);
        cmd.ExecuteNonQuery();
    }

    private void EnforceLibraryItemLimit(
        SqliteConnection conn,
        long libraryId,
        AtomicTransactionScope? scope = null)
    {
        long count;
        using (var countCmd = conn.CreateCommand())
        {
            countCmd.Transaction = scope?.Transaction;
            countCmd.CommandText = "SELECT COUNT(*) FROM contents WHERE library_id = $libId";
            countCmd.Parameters.AddWithValue("$libId", libraryId);
            count = Convert.ToInt64(countCmd.ExecuteScalar(), CultureInfo.InvariantCulture);
        }

        if (count <= PressInsertConstants.MaxLibraryContentItems)
        {
            return;
        }

        var excess = (int)(count - PressInsertConstants.MaxLibraryContentItems);
        var toDelete = new List<(long Id, string? FilePath, string? ThumbPath)>(excess);

        using (var selCmd = conn.CreateCommand())
        {
            selCmd.Transaction = scope?.Transaction;
            selCmd.CommandText =
                "SELECT id, file_path, thumbnail_path FROM contents WHERE library_id = $libId " +
                "ORDER BY created_at ASC, id ASC LIMIT $limit";
            selCmd.Parameters.AddWithValue("$libId", libraryId);
            selCmd.Parameters.AddWithValue("$limit", excess);
            using var reader = selCmd.ExecuteReader();
            while (reader.Read())
            {
                toDelete.Add((
                    reader.GetInt64(0),
                    reader.IsDBNull(1) ? null : reader.GetString(1),
                    reader.IsDBNull(2) ? null : reader.GetString(2)));
            }
        }

        var candidatePaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var tx = scope?.Transaction ?? conn.BeginTransaction();
        try
        {
            using var delCmd = conn.CreateCommand();
            delCmd.Transaction = tx;
            delCmd.CommandText = "DELETE FROM contents WHERE id = $id";
            var pId = delCmd.Parameters.Add("$id", SqliteType.Integer);

            foreach (var item in toDelete)
            {
                pId.Value = item.Id;
                delCmd.ExecuteNonQuery();
                if (!string.IsNullOrWhiteSpace(item.FilePath)) candidatePaths.Add(item.FilePath);
                if (!string.IsNullOrWhiteSpace(item.ThumbPath)) candidatePaths.Add(item.ThumbPath);
            }

            if (scope is null)
            {
                tx.Commit();
            }
        }
        finally
        {
            if (scope is null)
            {
                tx.Dispose();
            }
        }

        if (scope is not null)
        {
            foreach (var path in candidatePaths)
            {
                scope.DeferredCleanupPaths.Add(path);
            }
        }
        else
        {
            CleanupUnreferencedManagedFiles(conn, candidatePaths);
        }
    }

    private HashSet<string> CollectLibraryMediaPaths(
        SqliteConnection conn,
        long libraryId,
        SqliteTransaction? tx = null)
    {
        var paths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "SELECT file_path, thumbnail_path FROM contents WHERE library_id = $libId";
        cmd.Parameters.AddWithValue("$libId", libraryId);
        using var reader = cmd.ExecuteReader();
        while (reader.Read())
        {
            if (!reader.IsDBNull(0)) paths.Add(reader.GetString(0));
            if (!reader.IsDBNull(1)) paths.Add(reader.GetString(1));
        }

        return paths;
    }

    private void CleanupUnreferencedManagedFiles(SqliteConnection conn, IEnumerable<string> candidatePaths)
    {
        var managedRoots = new[]
        {
            _paths.ClipboardMediaDirectory,
            _paths.ImportedMediaDirectory,
            _paths.PageThumbnailsDirectory,
            _paths.VideoThumbnailsDirectory,
        };

        foreach (var path in candidatePaths)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                continue;
            }

            string fullPath;
            try
            {
                fullPath = Path.GetFullPath(path);
            }
            catch
            {
                continue;
            }

            var isManaged = managedRoots.Any(root =>
                fullPath.StartsWith(Path.GetFullPath(root) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase));
            if (!isManaged || !File.Exists(fullPath))
            {
                continue;
            }

            using var refCmd = conn.CreateCommand();
            refCmd.CommandText =
                "SELECT COUNT(*) FROM contents WHERE file_path = $p OR thumbnail_path = $p";
            refCmd.Parameters.AddWithValue("$p", path);
            var refCount = Convert.ToInt64(refCmd.ExecuteScalar(), CultureInfo.InvariantCulture);
            if (refCount == 0)
            {
                TryDeleteFile(fullPath);
            }
        }
    }

    private static void PruneBackups(string backupDir)
    {
        var backups = Directory.EnumerateFiles(backupDir, "*.db")
            .Select(path => new FileInfo(path))
            .OrderByDescending(info => info.LastWriteTimeUtc)
            .ToList();

        foreach (var old in backups.Skip(PressInsertConstants.MaxDatabaseBackups))
        {
            TryDeleteFile(old.FullName);
        }
    }

    private static void TryDeleteFile(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                File.Delete(path);
            }
        }
        catch
        {
            // Best-effort cleanup.
        }
    }

    private static LibraryRecord? GetLibraryInternal(
        SqliteConnection conn,
        long id,
        SqliteTransaction? tx = null)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText =
            "SELECT id, name, library_type, position, created_at, updated_at FROM libraries WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        using var reader = cmd.ExecuteReader();
        return reader.Read() ? ReadLibrary(reader) : null;
    }

    private static ContentRecord? GetContentInternal(
        SqliteConnection conn,
        long id,
        SqliteTransaction? tx = null)
    {
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = $"SELECT {ContentSelectColumns} FROM contents WHERE id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        using var reader = cmd.ExecuteReader();
        return reader.Read() ? ReadContent(reader) : null;
    }

    private static LibraryRecord ReadLibrary(SqliteDataReader reader) =>
        new(
            Id: reader.GetInt64(0),
            Name: reader.GetString(1),
            LibraryType: ParseLibraryType(reader.GetString(2)),
            Position: reader.GetInt64(3),
            CreatedAt: reader.GetInt64(4),
            UpdatedAt: reader.GetInt64(5));

    private static ContentRecord ReadContent(SqliteDataReader reader) =>
        new(
            Id: reader.GetInt64(0),
            RapidId: reader.GetInt64(1),
            LibraryId: reader.GetInt64(2),
            ContentType: ParseContentType(reader.GetString(3)),
            TextValue: reader.IsDBNull(4) ? null : reader.GetString(4),
            FilePath: reader.IsDBNull(5) ? null : reader.GetString(5),
            NoteText: reader.IsDBNull(6) ? null : reader.GetString(6),
            Tags: DeserializeTags(reader.IsDBNull(7) ? "[]" : reader.GetString(7)),
            ContentFingerprint: reader.IsDBNull(8) ? null : reader.GetString(8),
            IsStarred: reader.GetInt32(9) == 1,
            Position: reader.GetInt64(10),
            CreatedAt: reader.GetInt64(11),
            UpdatedAt: reader.GetInt64(12),
            UrlValue: reader.IsDBNull(13) ? null : reader.GetString(13),
            ThumbnailPath: reader.IsDBNull(14) ? null : reader.GetString(14),
            ThumbnailFingerprint: reader.IsDBNull(15) ? null : reader.GetString(15),
            RapidAlias: reader.IsDBNull(16) ? null : reader.GetString(16));

    private static string ValidateLibraryName(string name)
    {
        var trimmed = RequireNonEmpty("name", name);
        ValidateMaxLength("name", trimmed, PressInsertConstants.MaxLibraryNameLength);
        return trimmed;
    }

    private string? ValidateAndNormalizeAlias(string? alias)
    {
        if (string.IsNullOrWhiteSpace(alias))
        {
            return null;
        }

        if (!_aliasValidator.IsValidRapidAlias(alias, out var error))
        {
            throw new ArgumentException(error ?? "Invalid Rapid Alias.", nameof(alias));
        }

        return alias.Trim();
    }

    private static string RequireNonEmpty(string field, string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new ArgumentException($"{field} cannot be empty.", field);
        }

        return value;
    }

    private static string? NormalizeOptionalString(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static void ValidateMaxLength(string field, string value, int maxLength)
    {
        if (value.Length > maxLength)
        {
            throw new ArgumentException($"{field} exceeds maximum length of {maxLength}.", field);
        }
    }

    private static void ValidateUrlScheme(string url)
    {
        var trimmed = url.Trim();
        if (!trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
            !trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            throw new ArgumentException("url_value must start with http:// or https://.", nameof(url));
        }
    }

    private static IReadOnlyList<string> NormalizeTags(IReadOnlyList<string>? tags)
    {
        if (tags is null || tags.Count == 0)
        {
            return [];
        }

        var result = new List<string>(Math.Min(tags.Count, PressInsertConstants.MaxTagsPerContent));
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var raw in tags)
        {
            var trimmed = raw?.Trim() ?? string.Empty;
            if (trimmed.Length == 0)
            {
                continue;
            }

            if (trimmed.Length > PressInsertConstants.MaxTagLength)
            {
                trimmed = trimmed[..PressInsertConstants.MaxTagLength];
            }

            if (seen.Add(trimmed))
            {
                result.Add(trimmed);
                if (result.Count >= PressInsertConstants.MaxTagsPerContent)
                {
                    break;
                }
            }
        }

        return result;
    }

    private static string SerializeTags(IReadOnlyList<string> tags) =>
        JsonSerializer.Serialize(tags);

    private static IReadOnlyList<string> DeserializeTags(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
        {
            return [];
        }

        try
        {
            return JsonSerializer.Deserialize<List<string>>(json) ?? [];
        }
        catch
        {
            return [];
        }
    }

    private static long NowUnix() => DateTimeOffset.UtcNow.ToUnixTimeSeconds();

    private static string LibraryTypeToString(LibraryType type) =>
        type == LibraryType.Clipboard ? "clipboard" : "custom";

    private static LibraryType ParseLibraryType(string value) =>
        value.Trim().Equals("clipboard", StringComparison.OrdinalIgnoreCase)
            ? LibraryType.Clipboard
            : LibraryType.Custom;

    private static string ContentTypeToString(ContentType type) =>
        type switch
        {
            ContentType.Text => "text",
            ContentType.Url => "url",
            ContentType.File => "file",
            _ => "text",
        };

    private static ContentType ParseContentType(string value) =>
        value.Trim().ToLowerInvariant() switch
        {
            "text" => ContentType.Text,
            "url" => ContentType.Url,
            "file" => ContentType.File,
            _ => throw new InvalidDataException($"Invalid content_type '{value}'."),
        };

    private static string WindowBehaviorToString(WindowBehavior behavior) =>
        behavior switch
        {
            WindowBehavior.Minimize => "minimize",
            WindowBehavior.AlwaysOnTop => "always-on-top",
            _ => "normal",
        };

    private static WindowBehavior? ParseWindowBehavior(string? value) =>
        value?.Trim().Trim('"').ToLowerInvariant() switch
        {
            "normal" => WindowBehavior.Normal,
            "minimize" => WindowBehavior.Minimize,
            "always-on-top" => WindowBehavior.AlwaysOnTop,
            _ => null,
        };

    private static ThemeMode? ParseTheme(string? value) =>
        value?.Trim().ToLowerInvariant() switch
        {
            "light" => ThemeMode.Light,
            "dark" => ThemeMode.Dark,
            "system" => ThemeMode.System,
            _ => null,
        };

    private static string SortModeToString(SortMode mode) =>
        mode switch
        {
            SortMode.ContentType => "content-type",
            SortMode.RapidId => "rapid-id",
            SortMode.Note => "note",
            SortMode.RapidAlias => "rapid-alias",
            _ => "manual",
        };

    private static SortMode? ParseSortMode(string? value) =>
        value?.Trim().ToLowerInvariant() switch
        {
            "manual" => SortMode.Manual,
            "content-type" => SortMode.ContentType,
            "rapid-id" => SortMode.RapidId,
            "note" => SortMode.Note,
            "rapid-alias" => SortMode.RapidAlias,
            _ => null,
        };

    private static SortDirection? ParseSortDirection(string? value) =>
        value?.Trim().ToLowerInvariant() switch
        {
            "asc" => SortDirection.Asc,
            "desc" => SortDirection.Desc,
            _ => null,
        };

    private static bool? ParseBool(string? value) =>
        value?.Trim().ToLowerInvariant() switch
        {
            "true" or "1" => true,
            "false" or "0" => false,
            _ => null,
        };

    private static WindowGeometry? ParseWindowGeometry(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<WindowGeometry>(value);
        }
        catch
        {
            return null;
        }
    }

    private static string? GetOrNull(Dictionary<string, string> dict, string key) =>
        dict.TryGetValue(key, out var val) ? val : null;
}
