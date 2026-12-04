using System.Windows;
using Microsoft.Win32;
using PressInsert.App.Services;
using PressInsert.Core.Contracts;
using AppThemeMode = PressInsert.Core.Contracts.ThemeMode;
using WpfThemeMode = System.Windows.ThemeMode;

namespace PressInsert.App.Themes;

/// <summary>
/// Synchronizes PressInsert theme selection (<see cref="AppThemeMode"/>: System / Light / Dark)
/// across .NET 10 WPF Fluent <see cref="WpfThemeMode"/>, PressInsert color dictionaries,
/// and Win32 DWM window chrome (<see cref="IDwmHelper"/>).
/// </summary>
public sealed class ThemeManager : IDisposable
{
    private const string LightUri = "Themes/LightTheme.xaml";
    private const string DarkUri = "Themes/DarkTheme.xaml";

    private readonly IDwmHelper _dwmHelper;
    private readonly AppLogger _logger;
    private ResourceDictionary? _activeThemeDictionary;
    private bool _disposed;

    public ThemeManager(IDwmHelper dwmHelper, AppLogger logger)
    {
        _dwmHelper = dwmHelper;
        _logger = logger;
        SystemEvents.UserPreferenceChanged += OnSystemPreferenceChanged;
    }

    public AppThemeMode CurrentMode { get; private set; } = AppThemeMode.System;

    public bool IsDarkEffective { get; private set; }

    public event EventHandler<bool>? EffectiveThemeChanged;

    public void ApplyTheme(AppThemeMode mode)
    {
        CurrentMode = mode;
        var isDark = mode switch
        {
            AppThemeMode.Dark => true,
            AppThemeMode.Light => false,
            _ => DetectWindowsDarkTheme(),
        };

        IsDarkEffective = isDark;
        ApplyWpfTheme(mode, isDark);
        ApplyToAllOpenWindows();
        EffectiveThemeChanged?.Invoke(this, isDark);
    }

    public AppThemeMode CycleTheme()
    {
        var next = CurrentMode switch
        {
            AppThemeMode.System => AppThemeMode.Light,
            AppThemeMode.Light => AppThemeMode.Dark,
            _ => AppThemeMode.System,
        };
        ApplyTheme(next);
        return next;
    }

    public void ApplyToWindow(Window window, bool enableMica = true, bool roundedCorners = true)
    {
        if (window is null) return;
        var hwnd = WindowGeometryHelper.GetHandle(window);
        if (hwnd == nint.Zero)
        {
            window.SourceInitialized += OnWindowSourceInitialized;
            return;
        }

        ApplyDwmSafe(hwnd, enableMica, roundedCorners);

        void OnWindowSourceInitialized(object? sender, EventArgs e)
        {
            window.SourceInitialized -= OnWindowSourceInitialized;
            var handle = WindowGeometryHelper.GetHandle(window);
            if (handle != nint.Zero)
            {
                ApplyDwmSafe(handle, enableMica, roundedCorners);
            }
        }
    }

    private void ApplyWpfTheme(AppThemeMode mode, bool isDark)
    {
        var app = Application.Current;
        if (app is null) return;

        try
        {
#pragma warning disable WPF0001
            app.ThemeMode = mode switch
            {
                AppThemeMode.Light => WpfThemeMode.Light,
                AppThemeMode.Dark => WpfThemeMode.Dark,
                _ => WpfThemeMode.System,
            };
#pragma warning restore WPF0001
        }
        catch (Exception ex)
        {
            _logger.Warn("Theme", $"Failed to set WPF Fluent ThemeMode ({ex.GetType().Name}).");
        }

        var uriPath = isDark ? DarkUri : LightUri;
        var newDict = new ResourceDictionary
        {
            Source = new Uri($"pack://application:,,,/PressInsert;component/{uriPath}", UriKind.Absolute),
        };

        var merged = app.Resources.MergedDictionaries;
        var existing = _activeThemeDictionary ?? merged.FirstOrDefault(d =>
            d.Source?.OriginalString.Contains("Themes/LightTheme.xaml", StringComparison.OrdinalIgnoreCase) == true ||
            d.Source?.OriginalString.Contains("Themes/DarkTheme.xaml", StringComparison.OrdinalIgnoreCase) == true);
        if (existing is not null)
        {
            var idx = merged.IndexOf(existing);
            if (idx >= 0)
            {
                merged[idx] = newDict;
            }
            else
            {
                merged.Insert(0, newDict);
            }
        }
        else
        {
            merged.Insert(0, newDict);
        }

        _activeThemeDictionary = newDict;
    }

    private void ApplyToAllOpenWindows()
    {
        var app = Application.Current;
        if (app is null) return;

        foreach (Window win in app.Windows)
        {
            var hwnd = WindowGeometryHelper.GetHandle(win);
            if (hwnd != nint.Zero)
            {
                ApplyDwmSafe(hwnd, enableMica: !win.AllowsTransparency, roundedCorners: true);
            }
        }
    }

    private void ApplyDwmSafe(nint hwnd, bool enableMica, bool roundedCorners)
    {
        try
        {
            _dwmHelper.ApplyWindowChrome(hwnd, IsDarkEffective, enableMica, roundedCorners);
            _dwmHelper.ApplyImmersiveDarkMode(hwnd, IsDarkEffective);
        }
        catch (Exception ex)
        {
            _logger.Warn("Theme", $"DWM chrome update skipped ({ex.GetType().Name}).");
        }
    }

    private void OnSystemPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        if (_disposed || CurrentMode != AppThemeMode.System) return;
        if (e.Category is UserPreferenceCategory.General or UserPreferenceCategory.Color)
        {
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is not null && !dispatcher.HasShutdownStarted)
            {
                _ = dispatcher.BeginInvoke(() => ApplyTheme(AppThemeMode.System));
            }
        }
    }

    public static bool DetectWindowsDarkTheme()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            if (key?.GetValue("AppsUseLightTheme") is int value)
            {
                return value == 0;
            }
        }
        catch
        {
            // Fall back to light theme when registry cannot be queried.
        }
        return false;
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        SystemEvents.UserPreferenceChanged -= OnSystemPreferenceChanged;
    }
}
