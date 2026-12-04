using System.Collections.Concurrent;

namespace PressInsert.Win32.Interop;

/// <summary>
/// Dedicated STA background thread for safe Win32 clipboard / OLE operations without deadlocking UI threads.
/// Uses lock-free <see cref="TaskCompletionSource{TResult}"/> signaling (no <see cref="ManualResetEventSlim"/>
/// disposal races) and only disposes the work queue once the STA worker has exited cleanly.
/// </summary>
internal sealed class StaWorkerThread : IDisposable
{
    private readonly BlockingCollection<Action> _queue = new();
    private readonly Thread _thread;
    private readonly int _managedThreadId;
    private volatile bool _disposed;
    private volatile bool _disposeQueueOnWorkerExit;
    private int _queueDisposed;

    public StaWorkerThread(string name)
    {
        var ready = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        _thread = new Thread(() =>
        {
            ready.TrySetResult(Environment.CurrentManagedThreadId);
            try
            {
                foreach (Action work in _queue.GetConsumingEnumerable())
                {
                    work();
                }
            }
            catch (ObjectDisposedException)
            {
                // Queue closed during shutdown.
            }
            catch (InvalidOperationException)
            {
                // Queue completed during shutdown.
            }
            finally
            {
                if (_disposeQueueOnWorkerExit)
                {
                    TryDisposeQueueOnce();
                }
            }
        })
        {
            IsBackground = true,
            Name = name,
        };
        _thread.SetApartmentState(ApartmentState.STA);
        _thread.Start();
        _managedThreadId = ready.Task.GetAwaiter().GetResult();
    }

    public T Invoke<T>(Func<T> action)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (Environment.CurrentManagedThreadId == _managedThreadId)
        {
            return action();
        }

        var tcs = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        try
        {
            _queue.Add(() =>
            {
                try
                {
                    tcs.TrySetResult(action());
                }
                catch (Exception ex)
                {
                    tcs.TrySetException(ex);
                }
            });
        }
        catch (Exception ex) when (ex is ObjectDisposedException or InvalidOperationException)
        {
            throw new ObjectDisposedException(nameof(StaWorkerThread), ex);
        }

        return tcs.Task.GetAwaiter().GetResult();
    }

    public void Invoke(Action action)
    {
        Invoke<int>(() =>
        {
            action();
            return 0;
        });
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }
        _disposed = true;

        try
        {
            _queue.CompleteAdding();
        }
        catch (ObjectDisposedException)
        {
            return;
        }

        bool isSelfThread = Environment.CurrentManagedThreadId == _managedThreadId;
        if (isSelfThread)
        {
            // Never dispose _queue while the STA worker thread itself is still inside GetConsumingEnumerable;
            // defer disposal until the worker loop finishes unwinding.
            _disposeQueueOnWorkerExit = true;
            return;
        }

        bool exited = !_thread.IsAlive || _thread.Join(TimeSpan.FromSeconds(2));
        if (exited)
        {
            TryDisposeQueueOnce();
        }
        else
        {
            _disposeQueueOnWorkerExit = true;
            if (!_thread.IsAlive)
            {
                TryDisposeQueueOnce();
            }
        }
    }

    private void TryDisposeQueueOnce()
    {
        if (Interlocked.Exchange(ref _queueDisposed, 1) == 0)
        {
            try
            {
                _queue.Dispose();
            }
            catch
            {
                // Best-effort cleanup.
            }
        }
    }
}
