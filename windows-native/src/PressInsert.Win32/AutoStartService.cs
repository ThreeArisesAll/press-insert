using Microsoft.Win32;
using PressInsert.Core.Contracts;

namespace PressInsert.Win32;

/// <summary>
/// Manages per-user Windows login auto-start via <c>HKCU\Software\Microsoft\Windows\CurrentVersion\Run</c>.
/// </summary>
public sealed class AutoStartService : IAutoStartService
{
    public const string DefaultRunSubKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    public const string DefaultValueName = "PressInsertNative";

    private readonly string _runSubKey;
    private readonly string _valueName;

    public AutoStartService(string? valueName = null, string? registrySubKey = null)
    {
        _valueName = string.IsNullOrWhiteSpace(valueName) ? DefaultValueName : valueName.Trim();
        _runSubKey = string.IsNullOrWhiteSpace(registrySubKey) ? DefaultRunSubKey : registrySubKey.Trim();
    }

    public bool IsEnabled()
    {
        using RegistryKey? key = Registry.CurrentUser.OpenSubKey(_runSubKey, writable: false);
        object? value = key?.GetValue(_valueName);
        return value is string s && !string.IsNullOrWhiteSpace(s);
    }

    public void SetEnabled(bool enabled, string? executablePath = null)
    {
        using RegistryKey key = Registry.CurrentUser.CreateSubKey(_runSubKey, writable: true)
            ?? throw new InvalidOperationException($"Unable to open HKCU\\{_runSubKey} for writing.");

        if (!enabled)
        {
            key.DeleteValue(_valueName, throwOnMissingValue: false);
            return;
        }

        string resolvedPath = string.IsNullOrWhiteSpace(executablePath)
            ? (Environment.ProcessPath ?? throw new InvalidOperationException("Unable to determine current executable path."))
            : executablePath.Trim();

        string trimmedQuotes = resolvedPath.Trim('"');
        string command = $"\"{trimmedQuotes}\"";
        key.SetValue(_valueName, command, RegistryValueKind.String);
    }
}
