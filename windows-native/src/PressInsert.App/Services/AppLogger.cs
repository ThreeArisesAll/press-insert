using System.IO;
using System.Text;

namespace PressInsert.App.Services;

/// <summary>
/// Thread-safe daily rolling file logger writing to %LOCALAPPDATA%\PressInsert\Logs\pi-native.log.
/// Strictly avoids logging clipboard payloads or user content text.
/// </summary>
public sealed class AppLogger : IDisposable
{
    private const int RetentionDays = 30;
    private readonly object _gate = new();
    private DateOnly _currentDate;
    private bool _disposed;

    public AppLogger(string? logsDirectoryOverride = null)
    {
        LogsDirectory = ResolveLogsDirectory(logsDirectoryOverride);

        _currentDate = DateOnly.FromDateTime(DateTime.Now);
        EnsureDirectoryAndRotate();
    }

    public static string ResolveLogsDirectory(string? logsDirectoryOverride = null)
    {
        if (!string.IsNullOrWhiteSpace(logsDirectoryOverride))
        {
            return logsDirectoryOverride;
        }

        var envDataDir = Environment.GetEnvironmentVariable("PRESSINSERT_DATA_DIR");
        if (!string.IsNullOrWhiteSpace(envDataDir))
        {
            return Path.Combine(envDataDir, "Logs");
        }

        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "PressInsert",
            "Logs");
    }

    public string LogsDirectory { get; }

    public string ActiveLogPath => Path.Combine(LogsDirectory, "pi-native.log");

    public void Info(string category, string message) => Write("INFO", category, message, null);

    public void Warn(string category, string message) => Write("WARN", category, message, null);

    public void Error(string category, string message, Exception? ex = null) => Write("ERROR", category, message, ex);

    private void Write(string level, string category, string message, Exception? ex)
    {
        if (_disposed) return;

        var now = DateTime.Now;
        var sb = new StringBuilder(160);
        sb.Append(now.ToString("yyyy-MM-dd HH:mm:ss.fff"))
          .Append(" [").Append(level).Append("] [").Append(category).Append("] ")
          .Append(message);

        if (ex is not null)
        {
            // Log only exception type and HResult — never raw exception messages that could
            // contain user content, clipboard payloads, or archive manifest strings.
            sb.Append(" | ").Append(ex.GetType().Name)
              .Append(" (0x").Append(ex.HResult.ToString("X8")).Append(')');
        }

        sb.AppendLine();

        lock (_gate)
        {
            if (_disposed) return;
            try
            {
                var today = DateOnly.FromDateTime(now);
                if (today != _currentDate)
                {
                    RotateCurrentFile(_currentDate);
                    _currentDate = today;
                    PruneOldLogs();
                }

                Directory.CreateDirectory(LogsDirectory);
                File.AppendAllText(ActiveLogPath, sb.ToString(), Encoding.UTF8);
            }
            catch
            {
                // Logging must never crash the desktop host.
            }
        }
    }

    private void EnsureDirectoryAndRotate()
    {
        lock (_gate)
        {
            try
            {
                Directory.CreateDirectory(LogsDirectory);
                if (File.Exists(ActiveLogPath))
                {
                    var lastWriteDate = DateOnly.FromDateTime(File.GetLastWriteTime(ActiveLogPath));
                    if (lastWriteDate < _currentDate)
                    {
                        RotateCurrentFile(lastWriteDate);
                    }
                }
                PruneOldLogs();
            }
            catch
            {
                // Best-effort log rotation.
            }
        }
    }

    private void RotateCurrentFile(DateOnly fileDate)
    {
        if (!File.Exists(ActiveLogPath)) return;

        var archivedName = $"pi-native-{fileDate:yyyy-MM-dd}.log";
        var archivedPath = Path.Combine(LogsDirectory, archivedName);
        if (File.Exists(archivedPath))
        {
            archivedName = $"pi-native-{fileDate:yyyy-MM-dd}-{DateTime.Now:HHmmss}.log";
            archivedPath = Path.Combine(LogsDirectory, archivedName);
        }
        File.Move(ActiveLogPath, archivedPath);
    }

    private void PruneOldLogs()
    {
        var cutoff = DateTime.Now.AddDays(-RetentionDays);
        foreach (var file in Directory.EnumerateFiles(LogsDirectory, "pi-native-*.log"))
        {
            try
            {
                if (File.GetLastWriteTime(file) < cutoff)
                {
                    File.Delete(file);
                }
            }
            catch
            {
                // Ignore locked files during pruning.
            }
        }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            _disposed = true;
        }
    }
}
