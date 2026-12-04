using System.Globalization;
using System.Windows;

namespace PressInsert.App.Localization;

/// <summary>
/// Manages live UI localization between <c>zh-CN</c> and <c>en</c> with automatic OS culture detection.
/// Swaps the active string <see cref="ResourceDictionary"/> on <see cref="Application.Current"/> so all
/// <c>DynamicResource</c> bindings update immediately.
/// </summary>
public sealed class LocalizationService
{
    private const string EnUri = "Localization/Strings.en.xaml";
    private const string ZhCnUri = "Localization/Strings.zh-CN.xaml";

    private ResourceDictionary? _activeDictionary;

    public string CurrentLocale { get; private set; } = "en";

    public event EventHandler<string>? LocaleChanged;

    public static string DetectSystemLocale()
    {
        var uiCulture = CultureInfo.CurrentUICulture.Name;
        return uiCulture.StartsWith("zh", StringComparison.OrdinalIgnoreCase) ? "zh-CN" : "en";
    }

    public static string NormalizeLocale(string? locale)
    {
        if (string.IsNullOrWhiteSpace(locale))
        {
            return DetectSystemLocale();
        }
        return locale.StartsWith("zh", StringComparison.OrdinalIgnoreCase) ? "zh-CN" : "en";
    }

    public void ApplyLocale(string? locale)
    {
        var normalized = NormalizeLocale(locale);
        var uriPath = normalized == "zh-CN" ? ZhCnUri : EnUri;

        var newDict = new ResourceDictionary
        {
            Source = new Uri($"pack://application:,,,/PressInsert;component/{uriPath}", UriKind.Absolute),
        };

        var app = Application.Current;
        if (app is not null)
        {
            var merged = app.Resources.MergedDictionaries;
            var existing = _activeDictionary ?? merged.FirstOrDefault(d =>
                d.Source?.OriginalString.Contains("Localization/Strings.", StringComparison.OrdinalIgnoreCase) == true);
            if (existing is not null)
            {
                var idx = merged.IndexOf(existing);
                if (idx >= 0)
                {
                    merged[idx] = newDict;
                }
                else
                {
                    merged.Add(newDict);
                }
            }
            else
            {
                merged.Add(newDict);
            }
        }

        _activeDictionary = newDict;
        CurrentLocale = normalized;
        LocaleChanged?.Invoke(this, CurrentLocale);
    }

    public string ToggleLocale()
    {
        var next = CurrentLocale == "zh-CN" ? "en" : "zh-CN";
        ApplyLocale(next);
        return next;
    }

    public string Get(string key)
    {
        if (_activeDictionary is not null && _activeDictionary.Contains(key) && _activeDictionary[key] is string s)
        {
            return s;
        }
        if (Application.Current?.TryFindResource(key) is string res)
        {
            return res;
        }
        return key;
    }

    public string Format(string key, params object[] args)
    {
        var template = Get(key);
        try
        {
            return string.Format(CultureInfo.CurrentCulture, template, args);
        }
        catch
        {
            return template;
        }
    }
}
