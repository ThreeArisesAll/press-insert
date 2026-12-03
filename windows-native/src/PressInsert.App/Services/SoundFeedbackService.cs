using System.IO;
using System.Windows;
using System.Windows.Media;

namespace PressInsert.App.Services;

/// <summary>
/// Plays bundled PressInsert audio cues (Assets\sounds\{success-1..3,cancel-1..2}.mp3)
/// via WPF <see cref="MediaPlayer"/> with graceful degradation on headless/no-audio systems.
/// </summary>
public sealed class SoundFeedbackService : IDisposable
{
    private static readonly string[] SuccessFiles = ["success-1.mp3", "success-2.mp3", "success-3.mp3"];
    private static readonly string[] CancelFiles = ["cancel-1.mp3", "cancel-2.mp3"];

    private readonly AppLogger _logger;
    private readonly string _soundsDirectory;
    private readonly Random _random = new();
    private MediaPlayer? _player;
    private bool _disposed;

    public SoundFeedbackService(AppLogger logger)
    {
        _logger = logger;
        _soundsDirectory = Path.Combine(AppContext.BaseDirectory, "Assets", "sounds");
    }

    public bool IsEnabled { get; set; } = true;

    public void PlaySuccess()
    {
        if (!IsEnabled || _disposed) return;
        PlayRandom(SuccessFiles);
    }

    public void PlayCancel()
    {
        if (!IsEnabled || _disposed) return;
        PlayRandom(CancelFiles);
    }

    private void PlayRandom(string[] candidates)
    {
        var file = candidates[_random.Next(candidates.Length)];
        var fullPath = Path.Combine(_soundsDirectory, file);
        if (!File.Exists(fullPath))
        {
            return;
        }

        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.HasShutdownStarted)
        {
            return;
        }

        if (dispatcher.CheckAccess())
        {
            PlayOnUiThread(fullPath);
        }
        else
        {
            _ = dispatcher.BeginInvoke(() => PlayOnUiThread(fullPath));
        }
    }

    private void PlayOnUiThread(string fullPath)
    {
        if (_disposed) return;
        try
        {
            _player ??= CreatePlayer();
            _player.Stop();
            _player.Open(new Uri(fullPath, UriKind.Absolute));
            _player.Volume = 0.65;
            _player.Play();
        }
        catch (Exception ex)
        {
            // Never fail on server OS or missing audio endpoints.
            _logger.Warn("Sound", $"Audio playback skipped ({ex.GetType().Name}).");
        }
    }

    private MediaPlayer CreatePlayer()
    {
        var player = new MediaPlayer();
        player.MediaFailed += (_, e) =>
        {
            _logger.Warn("Sound", $"MediaPlayer failed ({e.ErrorException?.GetType().Name ?? "UnknownMediaError"}).");
        };
        return player;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        try
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is not null && !dispatcher.HasShutdownStarted)
            {
                if (dispatcher.CheckAccess())
                {
                    _player?.Close();
                    _player = null;
                }
                else
                {
                    dispatcher.BeginInvoke(() =>
                    {
                        _player?.Close();
                        _player = null;
                    });
                }
            }
        }
        catch
        {
            // Best-effort cleanup.
        }
    }
}
