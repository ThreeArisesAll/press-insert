using PressInsert.Core.Contracts;
using PressInsert.Core.Media;

namespace PressInsert.Core.ImportExport;

/// <summary>
/// Scans internal media directories and standard user folders (Desktop, Documents, Downloads, Pictures)
/// by SHA-256 fingerprint to relink moved or renamed content files and thumbnails.
/// </summary>
public sealed class FindLostFilesService : IFindLostFilesService
{
    private readonly IPressInsertDatabase _database;

    public FindLostFilesService(IPressInsertDatabase database)
    {
        _database = database ?? throw new ArgumentNullException(nameof(database));
    }

    public Task<IReadOnlyList<LostFileMatch>> ScanAndRecoverAsync(
        IEnumerable<string>? extraSearchRoots = null,
        bool applyUpdates = true,
        CancellationToken cancellationToken = default) =>
        Task.Run(() => ScanCore(extraSearchRoots, applyUpdates, cancellationToken), cancellationToken);

    private IReadOnlyList<LostFileMatch> ScanCore(
        IEnumerable<string>? extraSearchRoots,
        bool applyUpdates,
        CancellationToken ct)
    {
        var allContents = _database.GetAllContents();
        var missingByHash = new Dictionary<string, List<(ContentRecord Record, bool IsThumbnail, string OldPath)>>(
            StringComparer.OrdinalIgnoreCase);

        foreach (var content in allContents)
        {
            if (content.ContentType == ContentType.File &&
                !string.IsNullOrWhiteSpace(content.FilePath) &&
                !File.Exists(content.FilePath) &&
                FileClassification.IsSha256Hex(content.ContentFingerprint))
            {
                AddMissing(missingByHash, content.ContentFingerprint!, content, isThumbnail: false, content.FilePath);
            }

            if (!string.IsNullOrWhiteSpace(content.ThumbnailPath) &&
                !File.Exists(content.ThumbnailPath) &&
                FileClassification.IsSha256Hex(content.ThumbnailFingerprint))
            {
                AddMissing(missingByHash, content.ThumbnailFingerprint!, content, isThumbnail: true, content.ThumbnailPath);
            }
        }

        if (missingByHash.Count == 0)
        {
            return [];
        }

        var searchRoots = BuildSearchRoots(extraSearchRoots);
        var foundByHash = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var remaining = new HashSet<string>(missingByHash.Keys, StringComparer.OrdinalIgnoreCase);

        foreach (var root in searchRoots)
        {
            ct.ThrowIfCancellationRequested();
            if (!Directory.Exists(root))
            {
                continue;
            }

            foreach (var filePath in EnumerateFilesSafe(root, ct))
            {
                if (remaining.Count == 0)
                {
                    break;
                }

                var hash = FileClassification.TryComputeFileSha256Hex(filePath);
                if (hash is null || !remaining.Contains(hash))
                {
                    continue;
                }

                foundByHash[hash] = Path.GetFullPath(filePath);
                remaining.Remove(hash);
            }

            if (remaining.Count == 0)
            {
                break;
            }
        }

        var matches = new List<LostFileMatch>();
        foreach (var (hash, foundPath) in foundByHash)
        {
            if (!missingByHash.TryGetValue(hash, out var targets))
            {
                continue;
            }

            foreach (var (record, isThumbnail, oldPath) in targets)
            {
                matches.Add(new LostFileMatch(record.Id, isThumbnail, oldPath, foundPath, hash));

                if (!applyUpdates)
                {
                    continue;
                }

                if (isThumbnail)
                {
                    _database.UpdateContentThumbnail(record.Id, foundPath, hash);
                }
                else
                {
                    _database.UpdateContent(new UpdateContentRequest(record.Id, FilePath: foundPath));
                }
            }
        }

        return matches;
    }

    private List<string> BuildSearchRoots(IEnumerable<string>? extraSearchRoots)
    {
        var roots = new List<string>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void AddRoot(string? path)
        {
            if (string.IsNullOrWhiteSpace(path))
            {
                return;
            }

            try
            {
                var full = Path.GetFullPath(path.Trim());
                if (Directory.Exists(full) && seen.Add(full))
                {
                    roots.Add(full);
                }
            }
            catch
            {
                // Ignore invalid paths.
            }
        }

        // Always prioritize internal app media directories first.
        AddRoot(Path.Combine(_database.AppDataDirectory, PressInsertConstants.PageThumbnailsDirName));
        AddRoot(Path.Combine(_database.AppDataDirectory, PressInsertConstants.ClipboardMediaFilesDirName));
        AddRoot(Path.Combine(_database.AppDataDirectory, PressInsertConstants.ImportedMediaFilesDirName));
        AddRoot(Path.Combine(_database.AppDataDirectory, PressInsertConstants.VideoThumbnailsDirName));

        if (extraSearchRoots is not null)
        {
            foreach (var extra in extraSearchRoots)
            {
                AddRoot(extra);
            }
        }
        else
        {
            AddRoot(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory));
            AddRoot(Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments));
            var profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            if (!string.IsNullOrWhiteSpace(profile))
            {
                AddRoot(Path.Combine(profile, "Downloads"));
            }

            AddRoot(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures));
        }

        return roots;
    }

    private static IEnumerable<string> EnumerateFilesSafe(string root, CancellationToken ct)
    {
        var pending = new Stack<string>();
        pending.Push(root);

        while (pending.Count > 0)
        {
            ct.ThrowIfCancellationRequested();
            var dir = pending.Pop();

            IEnumerable<string> files;
            try
            {
                files = Directory.EnumerateFiles(dir);
            }
            catch
            {
                continue;
            }

            foreach (var file in files)
            {
                yield return file;
            }

            IEnumerable<string> subDirs;
            try
            {
                subDirs = Directory.EnumerateDirectories(dir);
            }
            catch
            {
                continue;
            }

            foreach (var sub in subDirs)
            {
                try
                {
                    var attrs = File.GetAttributes(sub);
                    if ((attrs & FileAttributes.ReparsePoint) != 0)
                    {
                        continue;
                    }

                    pending.Push(sub);
                }
                catch
                {
                    // Skip inaccessible directory.
                }
            }
        }
    }

    private static void AddMissing(
        Dictionary<string, List<(ContentRecord, bool, string)>> map,
        string hash,
        ContentRecord record,
        bool isThumbnail,
        string oldPath)
    {
        if (!map.TryGetValue(hash, out var list))
        {
            list = [];
            map[hash] = list;
        }

        list.Add((record, isThumbnail, oldPath));
    }
}
