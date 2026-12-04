using System.Text;
using PressInsert.Core.Contracts;

namespace PressInsert.Core.Templates;

/// <summary>
/// Extracts, sanitizes, and renders <c>{{variable_name}}</c> templates with exact upstream parity,
/// including session-scoped variable value memory for pre-filling repeated prompts.
/// </summary>
public sealed class TemplateEngine : ITemplateEngine
{
    private readonly Lock _memorySync = new();
    private readonly Dictionary<string, string> _sessionValues = new(StringComparer.Ordinal);

    public IReadOnlyList<string> ExtractVariables(string text)
    {
        if (string.IsNullOrEmpty(text))
        {
            return [];
        }

        var variables = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var cursor = 0;

        while (TryFindNextToken(text, cursor, out _, out var nextCursor, out var variableName))
        {
            if (IsValidVariableName(variableName) && seen.Add(variableName))
            {
                variables.Add(variableName);
            }

            cursor = nextCursor;
        }

        return variables;
    }

    public IReadOnlyList<string> CollectVariables(
        IReadOnlyList<RapidToken> tokens,
        IReadOnlyList<ContentRecord> contents)
    {
        ArgumentNullException.ThrowIfNull(tokens);
        ArgumentNullException.ThrowIfNull(contents);

        var variables = new List<string>();
        var seen = new HashSet<string>(StringComparer.Ordinal);

        foreach (var token in tokens)
        {
            var content = FindContentMatchingToken(contents, token);
            if (content is null)
            {
                continue;
            }

            var text = GetRenderableText(content);
            if (string.IsNullOrEmpty(text))
            {
                continue;
            }

            foreach (var variable in ExtractVariables(text))
            {
                if (seen.Add(variable))
                {
                    variables.Add(variable);
                }
            }
        }

        return variables;
    }

    public string SanitizeValue(string value, bool targetIsTerminal)
    {
        if (string.IsNullOrEmpty(value))
        {
            return string.Empty;
        }

        return targetIsTerminal
            ? value.Replace("\n", " ", StringComparison.Ordinal)
                   .Replace("\r", string.Empty, StringComparison.Ordinal)
                   .Replace("\t", " ", StringComparison.Ordinal)
            : value.Replace("\r", string.Empty, StringComparison.Ordinal);
    }

    public IReadOnlyDictionary<string, string> SanitizeValues(
        IReadOnlyDictionary<string, string> values,
        bool targetIsTerminal)
    {
        ArgumentNullException.ThrowIfNull(values);

        var sanitized = new Dictionary<string, string>(values.Count, StringComparer.Ordinal);
        foreach (var (key, value) in values)
        {
            sanitized[key] = SanitizeValue(value, targetIsTerminal);
        }

        return sanitized;
    }

    public string RenderText(string text, IReadOnlyDictionary<string, string> values)
    {
        if (TryRenderText(text, values, out var rendered, out var missing))
        {
            return rendered;
        }

        throw new MissingTemplateVariablesException(missing);
    }

    public bool TryRenderText(
        string text,
        IReadOnlyDictionary<string, string> values,
        out string rendered,
        out IReadOnlyList<string> missingVariables)
    {
        ArgumentNullException.ThrowIfNull(values);

        if (string.IsNullOrEmpty(text))
        {
            rendered = text ?? string.Empty;
            missingVariables = [];
            return true;
        }

        var builder = new StringBuilder(text.Length);
        var missing = new List<string>();
        var missingSeen = new HashSet<string>(StringComparer.Ordinal);
        var cursor = 0;

        while (TryFindNextToken(text, cursor, out var start, out var nextCursor, out var variableName))
        {
            builder.Append(text, cursor, start - cursor);

            if (!IsValidVariableName(variableName))
            {
                builder.Append(text, start, nextCursor - start);
                cursor = nextCursor;
                continue;
            }

            if (values.TryGetValue(variableName, out var value))
            {
                // Preserve leading/trailing whitespace intentionally entered by the user.
                builder.Append(value);
            }
            else if (missingSeen.Add(variableName))
            {
                missing.Add(variableName);
            }

            cursor = nextCursor;
        }

        builder.Append(text, cursor, text.Length - cursor);

        if (missing.Count == 0)
        {
            rendered = builder.ToString();
            missingVariables = [];
            return true;
        }

        rendered = string.Empty;
        missingVariables = missing;
        return false;
    }

    public void RememberValues(IReadOnlyDictionary<string, string> values)
    {
        ArgumentNullException.ThrowIfNull(values);
        lock (_memorySync)
        {
            foreach (var (key, value) in values)
            {
                if (IsValidVariableName(key))
                {
                    _sessionValues[key] = value;
                }
            }
        }
    }

    public IReadOnlyDictionary<string, string> GetRememberedValues(IReadOnlyList<string> variables)
    {
        ArgumentNullException.ThrowIfNull(variables);
        lock (_memorySync)
        {
            var result = new Dictionary<string, string>(variables.Count, StringComparer.Ordinal);
            foreach (var variable in variables)
            {
                result[variable] = _sessionValues.TryGetValue(variable, out var remembered)
                    ? remembered
                    : string.Empty;
            }

            return result;
        }
    }

    public void ClearRememberedValues()
    {
        lock (_memorySync)
        {
            _sessionValues.Clear();
        }
    }

    internal static string? GetRenderableText(ContentRecord content) =>
        content.ContentType switch
        {
            ContentType.Text => content.TextValue,
            ContentType.Url => content.UrlValue,
            ContentType.File => null,
            _ => null,
        };

    internal static ContentRecord? FindContentMatchingToken(
        IReadOnlyList<ContentRecord> contents,
        RapidToken token)
    {
        foreach (var content in contents)
        {
            if (ContentMatchesToken(content, token))
            {
                return content;
            }
        }

        return null;
    }

    internal static bool ContentMatchesToken(ContentRecord content, RapidToken token) =>
        token.Kind switch
        {
            RapidTokenKind.Id => content.RapidId == token.Id,
            RapidTokenKind.Alias => !string.IsNullOrEmpty(content.RapidAlias) &&
                                    string.Equals(content.RapidAlias, token.Alias, StringComparison.OrdinalIgnoreCase),
            _ => false,
        };

    public static bool IsValidVariableName(string name)
    {
        if (string.IsNullOrEmpty(name) || name.Length > PressInsertConstants.MaxTemplateVariableNameLength)
        {
            return false;
        }

        if (!char.IsAsciiLetter(name[0]))
        {
            return false;
        }

        for (var i = 1; i < name.Length; i++)
        {
            var ch = name[i];
            if (!(char.IsAsciiLetterOrDigit(ch) || ch == '_'))
            {
                return false;
            }
        }

        return true;
    }

    private static bool TryFindNextToken(
        string text,
        int cursor,
        out int start,
        out int nextCursor,
        out string variableName)
    {
        var openIdx = text.IndexOf("{{", cursor, StringComparison.Ordinal);
        if (openIdx < 0)
        {
            start = 0;
            nextCursor = 0;
            variableName = string.Empty;
            return false;
        }

        var tokenStart = openIdx + 2;
        var closeIdx = text.IndexOf("}}", tokenStart, StringComparison.Ordinal);
        if (closeIdx < 0)
        {
            start = 0;
            nextCursor = 0;
            variableName = string.Empty;
            return false;
        }

        start = openIdx;
        nextCursor = closeIdx + 2;
        variableName = text[tokenStart..closeIdx].Trim();
        return true;
    }
}
