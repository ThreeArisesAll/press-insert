using PressInsert.Core.Contracts;

namespace PressInsert.Core.Templates;

/// <summary>
/// Holds at most one in-flight Direct Insert template job across Phase 1 and Phase 2,
/// using UUID v4 request IDs, clearing prior jobs on new inserts, and lazily evicting
/// jobs older than 5 minutes.
/// </summary>
public sealed class PendingTemplateJobStore : IDisposable
{
    private readonly Lock _sync = new();
    private readonly TimeSpan _ttl;
    private readonly Func<DateTimeOffset> _clock;

    private PendingTemplateJob? _activeJob;
    private IDisposable? _activeCaptureGuard;

    public PendingTemplateJobStore(
        TimeSpan? ttl = null,
        Func<DateTimeOffset>? clock = null)
    {
        _ttl = ttl ?? TimeSpan.FromSeconds(PressInsertConstants.PendingTemplateJobTtlSeconds);
        _clock = clock ?? (() => DateTimeOffset.UtcNow);
    }

    public PendingTemplateJob Store(
        IReadOnlyList<RapidToken> tokens,
        IReadOnlyList<ContentRecord> contents,
        IReadOnlyList<string> variables,
        TargetWindowSnapshot targetWindow,
        string separator = " ",
        string sentenceEnd = "",
        IDisposable? captureGuard = null)
    {
        ArgumentNullException.ThrowIfNull(tokens);
        ArgumentNullException.ThrowIfNull(contents);
        ArgumentNullException.ThrowIfNull(variables);
        ArgumentNullException.ThrowIfNull(targetWindow);

        var job = new PendingTemplateJob(
            RequestId: $"direct-insert-template-{Guid.NewGuid():D}",
            Tokens: tokens.ToArray(),
            Contents: contents.ToArray(),
            Variables: variables.ToArray(),
            TargetWindow: targetWindow,
            Separator: separator,
            SentenceEnd: sentenceEnd,
            CreatedAt: _clock());

        IDisposable? replacedGuard;
        lock (_sync)
        {
            replacedGuard = _activeCaptureGuard;
            _activeJob = job;
            _activeCaptureGuard = captureGuard;
        }

        replacedGuard?.Dispose();
        return job;
    }

    public bool TryTake(string requestId, out PendingTemplateJob? job, out IDisposable? captureGuard)
    {
        IDisposable? expiredGuard = null;
        lock (_sync)
        {
            expiredGuard = EvictIfExpiredLocked();

            if (_activeJob is not null &&
                string.Equals(_activeJob.RequestId, requestId, StringComparison.Ordinal))
            {
                job = _activeJob;
                captureGuard = _activeCaptureGuard;
                _activeJob = null;
                _activeCaptureGuard = null;
            }
            else
            {
                job = null;
                captureGuard = null;
            }
        }

        expiredGuard?.Dispose();
        return job is not null;
    }

    public IReadOnlyList<PendingTemplateJob> PeekPending()
    {
        IDisposable? expiredGuard;
        PendingTemplateJob? snapshot;
        lock (_sync)
        {
            expiredGuard = EvictIfExpiredLocked();
            snapshot = _activeJob;
        }

        expiredGuard?.Dispose();
        return snapshot is null ? [] : [snapshot];
    }

    public void Clear()
    {
        IDisposable? guard;
        lock (_sync)
        {
            guard = _activeCaptureGuard;
            _activeJob = null;
            _activeCaptureGuard = null;
        }

        guard?.Dispose();
    }

    public static bool TryValidateValues(
        IReadOnlyDictionary<string, string>? values,
        out string? errorMessage)
    {
        if (values is null)
        {
            errorMessage = null;
            return true;
        }

        if (values.Count > PressInsertConstants.MaxTemplateValuesCount)
        {
            errorMessage = $"Too many template values ({values.Count} > {PressInsertConstants.MaxTemplateValuesCount}).";
            return false;
        }

        foreach (var (key, value) in values)
        {
            if (value is not null && value.Length > PressInsertConstants.MaxTemplateValueLength)
            {
                errorMessage = $"Template value '{key}' exceeds maximum length ({value.Length} > {PressInsertConstants.MaxTemplateValueLength}).";
                return false;
            }
        }

        errorMessage = null;
        return true;
    }

    private IDisposable? EvictIfExpiredLocked()
    {
        if (_activeJob is null || !_activeJob.IsExpired(_ttl, _clock()))
        {
            return null;
        }

        var guard = _activeCaptureGuard;
        _activeJob = null;
        _activeCaptureGuard = null;
        return guard;
    }

    public void Dispose() => Clear();
}
