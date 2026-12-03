using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Input;
using System.Windows.Threading;
using PressInsert.App.Localization;
using PressInsert.App.ViewModels;

namespace PressInsert.App.Views.Dialogs;

public partial class MediaPreviewDialog : Window
{
    private readonly MediaPreviewViewModel _viewModel;
    private readonly LocalizationService _loc;
    private readonly DispatcherTimer _mediaTimer;
    private bool _isPlaying;
    private bool _isDraggingScrub;

    public MediaPreviewDialog(MediaPreviewViewModel viewModel, LocalizationService loc)
    {
        InitializeComponent();
        _viewModel = viewModel;
        _loc = loc;
        DataContext = _viewModel;

        _mediaTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(250) };
        _mediaTimer.Tick += OnMediaTimerTick;

        Loaded += OnLoaded;
        Closed += OnClosed;
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        if ((_viewModel.IsVideoMode || _viewModel.IsAudioMode) && _viewModel.MediaUri is not null)
        {
            MediaPlayerPanel.Visibility = Visibility.Visible;
            PlayerElement.Volume = VolumeSlider.Value;
            PlayerElement.Source = _viewModel.MediaUri;
            StartPlayback();
        }
    }

    private void OnClosed(object? sender, EventArgs e)
    {
        _mediaTimer.Stop();
        try
        {
            PlayerElement.Stop();
            PlayerElement.Close();
        }
        catch
        {
            // Ignore media cleanup errors on headless hosts.
        }
    }

    private void StartPlayback()
    {
        try
        {
            PlayerElement.Play();
            _isPlaying = true;
            PlayPauseButton.Content = _loc.Get("Str.Preview.Pause");
            _mediaTimer.Start();
        }
        catch
        {
            _isPlaying = false;
        }
    }

    private void PausePlayback()
    {
        try
        {
            PlayerElement.Pause();
            _isPlaying = false;
            PlayPauseButton.Content = _loc.Get("Str.Preview.Play");
            _mediaTimer.Stop();
        }
        catch
        {
            _isPlaying = false;
        }
    }

    private void OnPlayPauseClick(object sender, RoutedEventArgs e)
    {
        if (_isPlaying) PausePlayback();
        else StartPlayback();
    }

    private void OnMediaOpened(object sender, RoutedEventArgs e)
    {
        if (PlayerElement.NaturalDuration.HasTimeSpan)
        {
            ScrubSlider.Maximum = Math.Max(1, PlayerElement.NaturalDuration.TimeSpan.TotalSeconds);
            UpdateTimeDisplay();
        }
    }

    private void OnMediaEnded(object sender, RoutedEventArgs e)
    {
        PlayerElement.Position = TimeSpan.Zero;
        PausePlayback();
        ScrubSlider.Value = 0;
        UpdateTimeDisplay();
    }

    private void OnMediaFailed(object sender, ExceptionRoutedEventArgs e)
    {
        PausePlayback();
        MediaTimeText.Text = e.ErrorException?.Message ?? "Media playback failed";
    }

    private void OnMediaTimerTick(object? sender, EventArgs e)
    {
        if (_isDraggingScrub) return;
        ScrubSlider.Value = PlayerElement.Position.TotalSeconds;
        UpdateTimeDisplay();
    }

    private void OnScrubMouseDown(object sender, MouseButtonEventArgs e) => _isDraggingScrub = true;

    private void OnScrubMouseUp(object sender, MouseButtonEventArgs e)
    {
        _isDraggingScrub = false;
        PlayerElement.Position = TimeSpan.FromSeconds(ScrubSlider.Value);
        UpdateTimeDisplay();
    }

    private void OnVolumeChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (PlayerElement is not null)
        {
            PlayerElement.Volume = e.NewValue;
        }
    }

    private void UpdateTimeDisplay()
    {
        var pos = PlayerElement.Position;
        var total = PlayerElement.NaturalDuration.HasTimeSpan
            ? PlayerElement.NaturalDuration.TimeSpan
            : TimeSpan.Zero;
        MediaTimeText.Text = $"{pos:mm\\:ss} / {total:mm\\:ss}";
    }

    private void OnZoomInClick(object sender, RoutedEventArgs e) => _viewModel.ZoomScale += 0.25;
    private void OnZoomOutClick(object sender, RoutedEventArgs e) => _viewModel.ZoomScale -= 0.25;
    private void OnZoomResetClick(object sender, RoutedEventArgs e) => _viewModel.ZoomScale = 1.0;

    private void OnOpenExplorerClick(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(_viewModel.FilePath)) return;
        try
        {
            var args = File.Exists(_viewModel.FilePath)
                ? $"/select,\"{_viewModel.FilePath}\""
                : $"\"{Path.GetDirectoryName(_viewModel.FilePath)}\"";
            Process.Start(new ProcessStartInfo("explorer.exe", args) { UseShellExecute = true });
        }
        catch
        {
            // Ignore shell errors.
        }
    }

    private void OnOpenDefaultClick(object sender, RoutedEventArgs e)
    {
        if (string.IsNullOrWhiteSpace(_viewModel.FilePath) || !File.Exists(_viewModel.FilePath)) return;
        try
        {
            Process.Start(new ProcessStartInfo(_viewModel.FilePath) { UseShellExecute = true });
        }
        catch
        {
            // Ignore shell errors.
        }
    }

    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            Close();
        }
        else if (e.Key == Key.Space && (_viewModel.IsVideoMode || _viewModel.IsAudioMode))
        {
            e.Handled = true;
            if (_isPlaying) PausePlayback();
            else StartPlayback();
        }
    }

    private void OnCloseClick(object sender, RoutedEventArgs e) => Close();
}
