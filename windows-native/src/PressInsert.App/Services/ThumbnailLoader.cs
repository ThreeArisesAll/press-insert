using System.Collections.Concurrent;
using System.IO;
using System.Windows.Media.Imaging;
using PressInsert.Core.Contracts;

namespace PressInsert.App.Services;

/// <summary>
/// Non-locking async thumbnail loader (uses <see cref="BitmapCacheOption.OnLoad"/>) and
/// upstream-aligned file subtype classifier.
/// </summary>
public sealed class ThumbnailLoader
{
    private const int MaxCacheEntries = 200;

    private static readonly HashSet<string> ImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".gif", ".bmp", ".webp", ".svg", ".tiff", ".tif", ".ico", ".heic", ".heif", ".avif",
    };

    private static readonly HashSet<string> VideoExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi", ".wmv", ".flv", ".mpeg", ".mpg", ".ts", ".3gp", ".ogv",
    };

    private static readonly HashSet<string> AudioExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a", ".wma", ".opus", ".aiff", ".alac",
    };

    private static readonly HashSet<string> WpfDecodableImageExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".jpg", ".jpeg", ".png", ".gif", ".bmp", ".tiff", ".tif", ".ico",
    };

    private readonly ConcurrentDictionary<string, BitmapSource> _cache = new(StringComparer.OrdinalIgnoreCase);

    public static FileSubtype ClassifyFileSubtype(string? filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath)) return FileSubtype.Generic;
        var ext = Path.GetExtension(filePath);
        if (ImageExtensions.Contains(ext)) return FileSubtype.Image;
        if (VideoExtensions.Contains(ext)) return FileSubtype.Video;
        if (AudioExtensions.Contains(ext)) return FileSubtype.Audio;
        return FileSubtype.Generic;
    }

    public static bool IsWpfDecodableImage(string? filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath)) return false;
        return WpfDecodableImageExtensions.Contains(Path.GetExtension(filePath));
    }

    public static string FormatFileSize(long bytes)
    {
        if (bytes < 1024) return $"{bytes} B";
        if (bytes < 1024 * 1024) return $"{bytes / 1024.0:0.#} KB";
        if (bytes < 1024L * 1024 * 1024) return $"{bytes / (1024.0 * 1024.0):0.##} MB";
        return $"{bytes / (1024.0 * 1024.0 * 1024.0):0.##} GB";
    }

    public async Task<BitmapSource?> LoadThumbnailAsync(
        string? path,
        int decodePixelWidth = 160,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(path) || !IsWpfDecodableImage(path))
        {
            return null;
        }

        var cacheKey = $"{path}|{decodePixelWidth}";
        if (_cache.TryGetValue(cacheKey, out var cached))
        {
            return cached;
        }

        return await Task.Run<BitmapSource?>(() =>
        {
            if (cancellationToken.IsCancellationRequested || !File.Exists(path))
            {
                return null;
            }

            try
            {
                using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                if (stream.Length == 0 || stream.Length > 64L * 1024 * 1024)
                {
                    return null;
                }

                var bitmap = new BitmapImage();
                bitmap.BeginInit();
                bitmap.CacheOption = BitmapCacheOption.OnLoad;
                bitmap.CreateOptions = BitmapCreateOptions.IgnoreColorProfile;
                if (decodePixelWidth > 0)
                {
                    bitmap.DecodePixelWidth = decodePixelWidth;
                }
                bitmap.StreamSource = stream;
                bitmap.EndInit();
                bitmap.Freeze();

                if (_cache.Count >= MaxCacheEntries)
                {
                    _cache.Clear();
                }
                _cache[cacheKey] = bitmap;
                return bitmap;
            }
            catch
            {
                return null;
            }
        }, cancellationToken);
    }

    public void Invalidate(string? path)
    {
        if (string.IsNullOrWhiteSpace(path)) return;
        foreach (var key in _cache.Keys)
        {
            if (key.StartsWith(path + "|", StringComparison.OrdinalIgnoreCase))
            {
                _cache.TryRemove(key, out _);
            }
        }
    }
}
