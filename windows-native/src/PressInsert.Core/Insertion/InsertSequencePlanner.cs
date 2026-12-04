using PressInsert.Core.Contracts;
using PressInsert.Core.Templates;

namespace PressInsert.Core.Insertion;

/// <summary>
/// Pure sequence planner that resolves Rapid tokens to <see cref="InsertPart"/>s,
/// merges consecutive text/URL parts with configured separator and sentence-end suffix,
/// skips unavailable file parts without aborting, and keeps file steps separate.
/// </summary>
public sealed class InsertSequencePlanner : IInsertSequencePlanner
{
    private readonly ITemplateEngine _templateEngine;

    public InsertSequencePlanner(ITemplateEngine templateEngine)
    {
        _templateEngine = templateEngine ?? throw new ArgumentNullException(nameof(templateEngine));
    }

    public IReadOnlyList<InsertPart> BuildPartsFromContents(
        IReadOnlyList<RapidToken> tokens,
        IReadOnlyList<ContentRecord> contents,
        IReadOnlyDictionary<string, string> templateValues,
        bool targetIsTerminal)
    {
        ArgumentNullException.ThrowIfNull(tokens);
        ArgumentNullException.ThrowIfNull(contents);
        ArgumentNullException.ThrowIfNull(templateValues);

        var sanitized = _templateEngine.SanitizeValues(templateValues, targetIsTerminal);
        var parts = new List<InsertPart>(tokens.Count);

        foreach (var token in tokens)
        {
            var content = TemplateEngine.FindContentMatchingToken(contents, token);
            if (content is null)
            {
                throw new KeyNotFoundException($"Content for token '{token.DisplayText}' was not found.");
            }

            AppendContentPart(parts, content, sanitized);
        }

        return parts;
    }

    /// <summary>
    /// Builds insert parts directly from an ordered list of selected contents (Quick Insert / card insert).
    /// </summary>
    public IReadOnlyList<InsertPart> BuildPartsFromOrderedContents(
        IReadOnlyList<ContentRecord> orderedContents,
        IReadOnlyDictionary<string, string> templateValues,
        bool targetIsTerminal)
    {
        ArgumentNullException.ThrowIfNull(orderedContents);
        ArgumentNullException.ThrowIfNull(templateValues);

        var sanitized = _templateEngine.SanitizeValues(templateValues, targetIsTerminal);
        var parts = new List<InsertPart>(orderedContents.Count);

        foreach (var content in orderedContents)
        {
            AppendContentPart(parts, content, sanitized);
        }

        return parts;
    }

    public InsertExecutionPlan PlanSequence(
        IReadOnlyList<InsertPart> parts,
        string separator = " ",
        string sentenceEnd = "",
        Func<string, bool>? fileExistsCheck = null)
    {
        ArgumentNullException.ThrowIfNull(parts);
        var exists = fileExistsCheck ?? File.Exists;

        var steps = new List<InsertStep>();
        var skipped = new List<SkippedInsertPart>();
        var textRun = new List<string>();
        var textRunStartIndex = -1;

        void FlushTextRun()
        {
            if (textRun.Count == 0)
            {
                return;
            }

            var merged = JoinTextParts(textRun, separator, string.Empty);
            if (merged.Length > 0)
            {
                steps.Add(new InsertStep(InsertPart.FromText(merged), textRunStartIndex));
            }

            textRun.Clear();
            textRunStartIndex = -1;
        }

        for (var i = 0; i < parts.Count; i++)
        {
            var part = parts[i];
            if (part.Kind == InsertPartKind.Text)
            {
                if (string.IsNullOrEmpty(part.Value))
                {
                    continue;
                }

                if (textRun.Count == 0)
                {
                    textRunStartIndex = i;
                }

                textRun.Add(part.Value);
                continue;
            }

            FlushTextRun();

            var filePath = part.Value?.Trim() ?? string.Empty;
            if (filePath.Length == 0)
            {
                skipped.Add(new SkippedInsertPart(i, string.Empty, "File path is empty"));
                continue;
            }

            if (!exists(filePath))
            {
                skipped.Add(new SkippedInsertPart(i, filePath, $"File not found: {filePath}"));
                continue;
            }

            steps.Add(new InsertStep(InsertPart.FromFilePath(filePath), i));
        }

        FlushTextRun();

        // Append sentence-end suffix once to the final text step (if non-empty).
        if (!string.IsNullOrEmpty(sentenceEnd))
        {
            for (var i = steps.Count - 1; i >= 0; i--)
            {
                if (!steps[i].Part.IsFile)
                {
                    var current = steps[i];
                    steps[i] = current with { Part = InsertPart.FromText(current.Part.Value + sentenceEnd) };
                    break;
                }
            }
        }

        var hasFilePart = steps.Any(step => step.Part.IsFile);
        return new InsertExecutionPlan(steps, skipped, hasFilePart);
    }

    public string JoinTextParts(IReadOnlyList<string> textParts, string separator = " ", string sentenceEnd = "")
    {
        ArgumentNullException.ThrowIfNull(textParts);
        if (textParts.Count == 0)
        {
            return string.Empty;
        }

        return string.Join(separator ?? string.Empty, textParts) + (sentenceEnd ?? string.Empty);
    }

    private void AppendContentPart(
        List<InsertPart> parts,
        ContentRecord content,
        IReadOnlyDictionary<string, string> sanitizedValues)
    {
        var renderable = TemplateEngine.GetRenderableText(content);
        if (renderable is not null)
        {
            if (renderable.Length > 0)
            {
                var rendered = _templateEngine.RenderText(renderable, sanitizedValues);
                if (rendered.Length > 0)
                {
                    parts.Add(InsertPart.FromText(rendered));
                }
            }

            return;
        }

        if (content.ContentType == ContentType.File)
        {
            parts.Add(InsertPart.FromFilePath(content.FilePath?.Trim() ?? string.Empty));
        }
    }
}
