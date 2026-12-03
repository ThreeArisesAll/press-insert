using PressInsert.Core.Contracts;

namespace PressInsert.Core.Parsing;

/// <summary>
/// Thread-safe Direct Insert input buffer supporting 128-byte UTF-8 overflow eviction,
/// 8-second idle reset, foreground HWND change reset, backspace popping, and Enter consumption.
/// </summary>
public sealed class TriggerBuffer
{
    private readonly Lock _sync = new();
    private readonly IRapidExpressionParser _parser;
    private readonly TimeSpan _idleReset;
    private readonly Func<DateTimeOffset> _clock;
    private readonly int _maxUtf8Bytes;

    private string _buffer = string.Empty;
    private nint _lastForegroundHwnd;
    private DateTimeOffset? _lastInputAt;

    public TriggerBuffer(
        IRapidExpressionParser parser,
        TimeSpan? idleReset = null,
        Func<DateTimeOffset>? clock = null,
        int maxUtf8Bytes = PressInsertConstants.MaxTriggerBufferBytes)
    {
        _parser = parser ?? throw new ArgumentNullException(nameof(parser));
        _idleReset = idleReset ?? TimeSpan.FromSeconds(InsertTimingConfig.Default.TriggerBufferIdleResetSeconds);
        _clock = clock ?? (() => DateTimeOffset.UtcNow);
        _maxUtf8Bytes = maxUtf8Bytes;
    }

    public string CurrentText
    {
        get
        {
            lock (_sync)
            {
                return _buffer;
            }
        }
    }

    public void OnOwnProcessForeground()
    {
        lock (_sync)
        {
            _buffer = string.Empty;
            _lastInputAt = _clock();
        }
    }

    public void Touch()
    {
        lock (_sync)
        {
            _lastInputAt = _clock();
        }
    }

    public void Clear()
    {
        lock (_sync)
        {
            _buffer = string.Empty;
        }
    }

    public void AppendChar(char ch, nint foregroundHwnd)
    {
        lock (_sync)
        {
            RefreshForegroundLocked(foregroundHwnd);
            ResetIfIdleLocked();
            _buffer = _parser.AppendBufferCharWithLimit(_buffer, ch, _maxUtf8Bytes);
            _lastInputAt = _clock();
        }
    }

    public void Backspace(nint foregroundHwnd)
    {
        lock (_sync)
        {
            RefreshForegroundLocked(foregroundHwnd);
            ResetIfIdleLocked();

            if (_buffer.Length > 0)
            {
                var removeLen = _buffer.Length >= 2 &&
                                char.IsLowSurrogate(_buffer[^1]) &&
                                char.IsHighSurrogate(_buffer[^2])
                    ? 2
                    : 1;
                _buffer = _buffer[..^removeLen];
            }

            _lastInputAt = _clock();
        }
    }

    public ParsedTriggerExpression? TryConsumeOnEnter(nint foregroundHwnd)
    {
        lock (_sync)
        {
            RefreshForegroundLocked(foregroundHwnd);
            ResetIfIdleLocked();

            var parsed = _parser.ExtractDirectTrigger(_buffer);
            _buffer = string.Empty;
            _lastInputAt = _clock();
            return parsed;
        }
    }

    private void RefreshForegroundLocked(nint foregroundHwnd)
    {
        if (_lastForegroundHwnd != foregroundHwnd)
        {
            _lastForegroundHwnd = foregroundHwnd;
            _buffer = string.Empty;
        }
    }

    private void ResetIfIdleLocked()
    {
        if (_lastInputAt is { } last && (_clock() - last) > _idleReset)
        {
            _buffer = string.Empty;
        }
    }
}
