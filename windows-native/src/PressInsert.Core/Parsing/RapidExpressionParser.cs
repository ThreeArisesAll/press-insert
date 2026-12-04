using System.Text;
using PressInsert.Core.Contracts;

namespace PressInsert.Core.Parsing;

/// <summary>
/// Upstream-compatible parser for Direct Insert trigger buffers (<c>*-</c>, <c>--</c>, <c>=-</c>)
/// and Rapid ID / Rapid Alias expressions joined by <c>+</c> or <c>,</c>.
/// </summary>
public sealed class RapidExpressionParser : IRapidExpressionParser
{
    private static readonly char[] TokenSeparators = ['+', ','];

    public ParsedTriggerExpression? ExtractDirectTrigger(string buffer)
    {
        if (string.IsNullOrEmpty(buffer))
        {
            return null;
        }

        string? bestPrefix = null;
        var bestIndex = -1;

        foreach (var prefix in PressInsertConstants.TriggerPrefixes)
        {
            var idx = buffer.LastIndexOf(prefix, StringComparison.Ordinal);
            if (idx > bestIndex)
            {
                bestIndex = idx;
                bestPrefix = prefix;
            }
        }

        if (bestIndex < 0 || bestPrefix is null)
        {
            return null;
        }

        var token = buffer[bestIndex..];
        if (token.Length <= bestPrefix.Length)
        {
            return null;
        }

        var expression = token[bestPrefix.Length..];
        var parsedTokens = ParseExpression(expression);
        if (parsedTokens is null || parsedTokens.Count == 0)
        {
            return null;
        }

        var charCount = CountUnicodeScalars(token);
        return new ParsedTriggerExpression(bestPrefix, parsedTokens, charCount);
    }

    public IReadOnlyList<RapidToken>? ParseExpression(string expression)
    {
        if (string.IsNullOrEmpty(expression))
        {
            return null;
        }

        var segments = expression.Split(TokenSeparators);
        var tokens = new List<RapidToken>(segments.Length);

        foreach (var rawSegment in segments)
        {
            var trimmed = rawSegment.Trim();
            if (trimmed.Length == 0)
            {
                return null;
            }

            if (IsAllAsciiDigits(trimmed))
            {
                if (!long.TryParse(trimmed, out var id) || id <= 0 || id > PressInsertConstants.MaxRapidId)
                {
                    return null;
                }

                tokens.Add(RapidToken.FromId(id));
                continue;
            }

            if (!IsValidRapidAliasSegment(trimmed))
            {
                return null;
            }

            tokens.Add(RapidToken.FromAlias(trimmed));
        }

        return tokens;
    }

    public bool IsValidRapidAlias(string? alias, out string? errorMessage)
    {
        if (string.IsNullOrWhiteSpace(alias))
        {
            errorMessage = null;
            return true;
        }

        var trimmed = alias.Trim();
        foreach (var ch in trimmed)
        {
            if (!(char.IsAsciiLetterOrDigit(ch) || ch == '-' || ch == '_'))
            {
                errorMessage = "Rapid Alias can only contain English letters, digits, hyphens, and underscores";
                return false;
            }
        }

        if (!trimmed.Any(char.IsAsciiLetter))
        {
            errorMessage = "Rapid Alias must contain at least one English letter";
            return false;
        }

        if (CountUnicodeScalars(trimmed) > PressInsertConstants.MaxRapidAliasLength)
        {
            errorMessage = $"Rapid Alias too long. Maximum length is {PressInsertConstants.MaxRapidAliasLength} characters";
            return false;
        }

        errorMessage = null;
        return true;
    }

    public string AppendBufferCharWithLimit(
        string buffer,
        char ch,
        int maxUtf8Bytes = PressInsertConstants.MaxTriggerBufferBytes)
    {
        ArgumentOutOfRangeException.ThrowIfNegativeOrZero(maxUtf8Bytes);

        var combined = (buffer ?? string.Empty) + ch;
        if (Encoding.UTF8.GetByteCount(combined) <= maxUtf8Bytes)
        {
            return combined;
        }

        // Front-evict whole Unicode scalar values until UTF-8 byte length fits.
        var startIndex = 0;
        var currentBytes = Encoding.UTF8.GetByteCount(combined);
        while (startIndex < combined.Length && currentBytes > maxUtf8Bytes)
        {
            var step = char.IsHighSurrogate(combined[startIndex]) &&
                       startIndex + 1 < combined.Length &&
                       char.IsLowSurrogate(combined[startIndex + 1])
                ? 2
                : 1;

            currentBytes -= Encoding.UTF8.GetByteCount(combined.AsSpan(startIndex, step));
            startIndex += step;
        }

        return startIndex >= combined.Length ? string.Empty : combined[startIndex..];
    }

    private static bool IsAllAsciiDigits(string text)
    {
        foreach (var ch in text)
        {
            if (!char.IsAsciiDigit(ch))
            {
                return false;
            }
        }

        return text.Length > 0;
    }

    private static bool IsValidRapidAliasSegment(string segment)
    {
        if (segment.Length > PressInsertConstants.MaxRapidAliasLength)
        {
            return false;
        }

        var hasLetter = false;
        foreach (var ch in segment)
        {
            if (char.IsAsciiLetter(ch))
            {
                hasLetter = true;
            }
            else if (!(char.IsAsciiDigit(ch) || ch == '-' || ch == '_'))
            {
                return false;
            }
        }

        return hasLetter;
    }

    private static int CountUnicodeScalars(string text)
    {
        var count = 0;
        foreach (var _ in text.EnumerateRunes())
        {
            count++;
        }

        return count;
    }
}
