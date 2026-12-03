using System.Collections.Concurrent;

namespace PressInsert.App.Services;

/// <summary>
/// Remembers last confirmed template variable values for the current app session
/// so repeated insertions pre-fill previous values while preserving whitespace verbatim.
/// </summary>
public sealed class TemplateSessionMemory
{
    private readonly ConcurrentDictionary<string, string> _values = new(StringComparer.Ordinal);

    public string GetOrDefault(string variableName) =>
        _values.TryGetValue(variableName, out var value) ? value : string.Empty;

    public void Remember(IReadOnlyDictionary<string, string> confirmedValues)
    {
        foreach (var (key, value) in confirmedValues)
        {
            _values[key] = value;
        }
    }

    public void Clear() => _values.Clear();
}
