namespace PressInsert.Core.Insertion;

public enum InsertSessionOwner
{
    MainWindow,
    DirectInsert,
}

/// <summary>
/// Atomic mutual-exclusion lock enforcing symmetric conflict prevention between
/// <see cref="InsertSessionOwner.MainWindow"/> and <see cref="InsertSessionOwner.DirectInsert"/>.
/// </summary>
public sealed class InsertSessionCoordinator
{
    private readonly Lock _sync = new();
    private InsertSessionOwner? _activeOwner;
    private long _sessionToken;

    public InsertSessionOwner? ActiveOwner
    {
        get
        {
            lock (_sync)
            {
                return _activeOwner;
            }
        }
    }

    public bool IsActive => ActiveOwner.HasValue;

    public bool TryAcquire(InsertSessionOwner owner, out InsertSessionGuard? guard)
    {
        lock (_sync)
        {
            if (_activeOwner.HasValue)
            {
                guard = null;
                return false;
            }

            _activeOwner = owner;
            var token = ++_sessionToken;
            guard = new InsertSessionGuard(this, owner, token);
            return true;
        }
    }

    public void ForceReset()
    {
        lock (_sync)
        {
            _activeOwner = null;
            _sessionToken++;
        }
    }

    internal void Release(long token)
    {
        lock (_sync)
        {
            if (_sessionToken == token)
            {
                _activeOwner = null;
            }
        }
    }
}

/// <summary>
/// RAII guard that releases an acquired insert session when disposed.
/// </summary>
public sealed class InsertSessionGuard : IDisposable
{
    private readonly InsertSessionCoordinator _coordinator;
    private readonly long _token;
    private int _disposed;

    internal InsertSessionGuard(InsertSessionCoordinator coordinator, InsertSessionOwner owner, long token)
    {
        _coordinator = coordinator;
        Owner = owner;
        _token = token;
    }

    public InsertSessionOwner Owner { get; }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 0)
        {
            _coordinator.Release(_token);
        }
    }
}
