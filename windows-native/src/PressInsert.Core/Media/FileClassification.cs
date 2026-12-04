using System.Security.Cryptography;
using System.Text;
using PressInsert.Core.Contracts;

namespace PressInsert.Core.Media;

/// <summary>
/// File subtype classification, MIME mapping, path validation/canonicalization,
/// and SHA-256 fingerprinting aligned with upstream <c>filePreview.ts</c> and <c>file_utils.rs</c>.
/// </summary>
public static class FileClassification
{
    public static readonly IReadOnlySet<string> ImageExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "jpg", "jpeg", "png", "gif", "bmp", "webp", "svg", "tiff", "tif", "ico", "heic", "heif", "avif",
    };

    public static readonly IReadOnlySet<string> VideoExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "mp4", "mov", "m4v", "webm", "mkv", "avi", "wmv", "flv", "mpeg", "mpg", "ts", "3gp", "ogv",
    };

    public static readonly IReadOnlySet<string> AudioExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
    {
        "mp3", "wav", "ogg", "flac", "aac", "m4a", "wma", "opus", "aiff", "alac",
    };

    public static string GetFileExtension(string? filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath))
        {
            return string.Empty;
        }

        var ext = Path.GetExtension(filePath);
        return ext.Length > 1 ? ext[1..].ToLowerInvariant() : string.Empty;
    }

    public static FileSubtype Classify(string? filePath, string? mimeType = null)
    {
        if (!string.IsNullOrWhiteSpace(mimeType))
        {
            if (mimeType.StartsWith("image/", StringComparison.OrdinalIgnoreCase))
            {
                return FileSubtype.Image;
            }

            if (mimeType.StartsWith("video/", StringComparison.OrdinalIgnoreCase))
            {
                return FileSubtype.Video;
            }

            if (mimeType.StartsWith("audio/", StringComparison.OrdinalIgnoreCase))
            {
                return FileSubtype.Audio;
            }
        }

        var ext = GetFileExtension(filePath);
        if (ImageExtensions.Contains(ext))
        {
            return FileSubtype.Image;
        }

        if (VideoExtensions.Contains(ext))
        {
            return FileSubtype.Video;
        }

        if (AudioExtensions.Contains(ext))
        {
            return FileSubtype.Audio;
        }

        return FileSubtype.Generic;
    }

    public static string? InferMime(string? filePath) =>
        GetFileExtension(filePath) switch
        {
            "png" => "image/png",
            "gif" => "image/gif",
            "jpg" or "jpeg" => "image/jpeg",
            "webp" => "image/webp",
            "bmp" => "image/bmp",
            "svg" => "image/svg+xml",
            "tiff" or "tif" => "image/tiff",
            "ico" => "image/x-icon",
            "heic" => "image/heic",
            "heif" => "image/heif",
            "avif" => "image/avif",
            "mp4" => "video/mp4",
            "mov" => "video/quicktime",
            "avi" => "video/x-msvideo",
            "mkv" => "video/x-matroska",
            "webm" => "video/webm",
            "m4v" => "video/x-m4v",
            "wmv" => "video/x-ms-wmv",
            "flv" => "video/x-flv",
            "mpeg" or "mpg" => "video/mpeg",
            "ts" => "video/mp2t",
            "3gp" => "video/3gpp",
            "ogv" => "video/ogg",
            "mp3" => "audio/mpeg",
            "wav" => "audio/wav",
            "m4a" => "audio/mp4",
            "flac" => "audio/flac",
            "ogg" => "audio/ogg",
            "aac" => "audio/aac",
            "opus" => "audio/opus",
            "wma" => "audio/x-ms-wma",
            "aiff" => "audio/aiff",
            "alac" => "audio/alac",
            "pdf" => "application/pdf",
            _ => null,
        };

    public static string ExtensionFromMime(string? mime) =>
        (mime ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "image/png" => "png",
            "image/gif" => "gif",
            "image/jpeg" or "image/jpg" => "jpg",
            "image/webp" => "webp",
            "image/bmp" => "bmp",
            "image/svg+xml" => "svg",
            "image/tiff" => "tiff",
            "image/x-icon" => "ico",
            "image/heic" => "heic",
            "image/heif" => "heif",
            "image/avif" => "avif",
            "video/mp4" => "mp4",
            "video/quicktime" => "mov",
            "video/x-msvideo" => "avi",
            "video/x-matroska" => "mkv",
            "video/webm" => "webm",
            "video/x-m4v" => "m4v",
            "video/x-ms-wmv" => "wmv",
            "video/x-flv" => "flv",
            "video/mpeg" => "mpeg",
            "video/mp2t" => "ts",
            "video/3gpp" => "3gp",
            "video/ogg" => "ogv",
            "audio/mpeg" => "mp3",
            "audio/wav" or "audio/x-wav" => "wav",
            "audio/mp4" or "audio/x-m4a" => "m4a",
            "audio/flac" or "audio/x-flac" => "flac",
            "audio/ogg" => "ogg",
            "audio/aac" => "aac",
            "audio/opus" => "opus",
            "audio/x-ms-wma" => "wma",
            "audio/aiff" => "aiff",
            "audio/alac" => "alac",
            "application/pdf" => "pdf",
            _ => "bin",
        };

    public static string ValidateAndCanonicalizeFilePath(string rawPath)
    {
        if (string.IsNullOrWhiteSpace(rawPath))
        {
            throw new ArgumentException("File path must not be empty.", nameof(rawPath));
        }

        var fullPath = Path.GetFullPath(rawPath.Trim());
        var info = new FileInfo(fullPath);
        if (!info.Exists)
        {
            throw new FileNotFoundException($"File not found: {fullPath}", fullPath);
        }

        if (info.Length > PressInsertConstants.MaxFileDataBytes)
        {
            throw new InvalidOperationException(
                $"File exceeds maximum allowed size of {PressInsertConstants.MaxFileDataBytes} bytes.");
        }

        return fullPath;
    }

    public static string ComputeSha256Hex(ReadOnlySpan<byte> data)
    {
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(data, hash);
        return Convert.ToHexStringLower(hash);
    }

    public static string ComputeSha256Hex(string text) =>
        ComputeSha256Hex(Encoding.UTF8.GetBytes(text));

    public static string ComputeFileSha256Hex(string filePath)
    {
        var fullPath = ValidateAndCanonicalizeFilePath(filePath);
        using var stream = File.OpenRead(fullPath);
        var hash = SHA256.HashData(stream);
        return Convert.ToHexStringLower(hash);
    }

    public static string? TryComputeFileSha256Hex(string? filePath)
    {
        if (string.IsNullOrWhiteSpace(filePath))
        {
            return null;
        }

        try
        {
            var info = new FileInfo(filePath);
            if (!info.Exists || info.Length > PressInsertConstants.MaxFileDataBytes)
            {
                return null;
            }

            using var stream = File.OpenRead(info.FullName);
            var hash = SHA256.HashData(stream);
            return Convert.ToHexStringLower(hash);
        }
        catch
        {
            return null;
        }
    }

    public static bool IsSha256Hex(string? value)
    {
        if (string.IsNullOrEmpty(value) || value.Length != 64)
        {
            return false;
        }

        foreach (var ch in value)
        {
            if (!char.IsAsciiHexDigit(ch))
            {
                return false;
            }
        }

        return true;
    }

    public static string BuildContentFingerprint(ContentType contentType, string payloadKey)
    {
        var typeStr = contentType switch
        {
            ContentType.Text => "text",
            ContentType.Url => "url",
            ContentType.File => "file",
            _ => "file",
        };
        return ComputeSha256Hex($"{typeStr}|{payloadKey}");
    }

    public static string ComputeExportFingerprint(
        ContentType contentType,
        string? textValue,
        string? urlValue,
        string? fileSha256OrPath,
        string? noteText,
        IReadOnlyList<string>? tags)
    {
        var typePart = contentType switch
        {
            ContentType.Text => (textValue ?? string.Empty).Trim(),
            ContentType.Url => (urlValue ?? string.Empty).Trim(),
            ContentType.File => string.IsNullOrWhiteSpace(fileSha256OrPath)
                ? "missing-file"
                : fileSha256OrPath,
            _ => string.Empty,
        };
        var notePart = (noteText ?? string.Empty).Trim();
        var tagsPart = tags is { Count: > 0 } ? string.Join(",", tags) : string.Empty;
        return BuildContentFingerprint(contentType, $"{typePart}|{notePart}|{tagsPart}");
    }
}
