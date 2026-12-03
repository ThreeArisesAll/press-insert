using PressInsert.Core.Contracts;

namespace PressInsert.Win32;

/// <summary>
/// Background adaptive clipboard monitor (<c>250 -> 500 -> 750 -> 1000ms</c>) driven by
/// <c>GetClipboardSequenceNumber</c> with ref-counted RAII pause guards that resync the sequence
/// number on resume so self-pastes and snapshot restores are never captured.
/// Serializes reader execution and retains active worker references until exit so Stop/Start
/// cycles can never spawn concurrent clipboard readers.
/// </summary>
public sealed class ClipboardMonitorService : IClipboardMonitorService
{
    private static readonly int[] BackoffIntervalsMs = [250, 500, 750, 1000];

    private readonly IClipboardEngine _clipboardEngine;
    private readonly string? _clipboardMediaDirectory;
    private readonly object _sync = new();
    private readonly SemaphoreSlim _readerGate = new(1, 1);

    private Thread? _workerThread;
    private CancellationTokenSource? _runCts;
    private volatile bool _isRunning;
    private int _pauseRefCount;
    private uint _lastObservedSequence;
    private bool _disposed;

    public bool IsRunning => _isRunning;

    public event EventHandler<ClipboardCapturedItem>? ClipboardChanged;

    public ClipboardMonitorService(IClipboardEngine clipboardEngine, string? clipboardMediaDirectory = null)
    {
        _clipboardEngine = clipboardEngine ?? throw new ArgumentNullException(nameof(clipboardEngine));
        _clipboardMediaDirectory = string.IsNullOrWhiteSpace(clipboardMediaDirectory)
            ? null
            : clipboardMediaDirectory.Trim();
    }

    public void Start()
    {
        while (true)
        {
            Thread? lingeringThread;
            CancellationTokenSource? lingeringCts;

            lock (_sync)
            {
                ObjectDisposedException.ThrowIf(_disposed, this);
                if (_isRunning)
                {
                    return;
                }

                if (_workerThread is null || !_workerThread.IsAlive)
                {
                    _workerThread = null;
                    _lastObservedSequence = _clipboardEngine.GetSequenceNumber();
                    var cts = new CancellationTokenSource();
                    _runCts = cts;
                    _isRunning = true;

                    var thread = new Thread(() => MonitorLoop(cts))
                    {
                        IsBackground = true,
                        Name = "PressInsert-ClipboardMonitor",
                    };
                    _workerThread = thread;
                    thread.Start();
                    return;
                }

                // A previous stopping worker is still unwinding; cancel & wait outside the lock
                // before spawning a replacement so two monitor threads never coexist.
                lingeringThread = _workerThread;
                lingeringCts = _runCts;
            }

            try
            {
                lingeringCts?.Cancel();
            }
            catch (ObjectDisposedException)
            {
                // Already disposed by exiting worker.
            }

            if (lingeringThread != Thread.CurrentThread)
            {
                lingeringThread.Join(TimeSpan.FromSeconds(2));
            }
            else
            {
                return;
            }
        }
    }

    public void Stop()
    {
        Thread? thread;
        CancellationTokenSource? cts;
        lock (_sync)
        {
            if (!_isRunning && _workerThread is null)
            {
                return;
            }
            _isRunning = false;
            cts = _runCts;
            thread = _workerThread;
            _runCts = null;
            // Keep _workerThread populated until the thread has actually exited so a subsequent
            // Start() cannot launch a concurrent second reader while the previous one is blocked.
        }

        try
        {
            cts?.Cancel();
        }
        catch (ObjectDisposedException)
        {
            // Already disposed by worker thread teardown.
        }

        if (thread is not null && thread.IsAlive && thread != Thread.CurrentThread)
        {
            if (thread.Join(TimeSpan.FromSeconds(2)))
            {
                lock (_sync)
                {
                    if (ReferenceEquals(_workerThread, thread))
                    {
                        _workerThread = null;
                    }
                }
            }
        }
    }

    public IDisposable PauseMonitoring()
    {
        Interlocked.Increment(ref _pauseRefCount);
        return new PauseGuard(this);
    }

    private void ReleasePause()
    {
        int remaining = Interlocked.Decrement(ref _pauseRefCount);
        if (remaining <= 0)
        {
            if (remaining < 0)
            {
                Interlocked.Exchange(ref _pauseRefCount, 0);
            }

            // Resync sequence number on resume so any synthetic paste/restore during pause is ignored.
            Volatile.Write(ref _lastObservedSequence, _clipboardEngine.GetSequenceNumber());
        }
    }

    private void MonitorLoop(CancellationTokenSource cts)
    {
        CancellationToken ct = cts.Token;
        int backoffIndex = 0;

        try
        {
            while (!ct.IsCancellationRequested)
            {
                if (Volatile.Read(ref _pauseRefCount) > 0)
                {
                    if (WaitOrCancelled(ct, BackoffIntervalsMs[0]))
                    {
                        break;
                    }
                    continue;
                }

                uint currentSeq = _clipboardEngine.GetSequenceNumber();
                uint lastSeq = Volatile.Read(ref _lastObservedSequence);

                if (currentSeq == 0 || currentSeq == lastSeq)
                {
                    int delay = BackoffIntervalsMs[backoffIndex];
                    if (backoffIndex < BackoffIntervalsMs.Length - 1)
                    {
                        backoffIndex++;
                    }
                    if (WaitOrCancelled(ct, delay))
                    {
                        break;
                    }
                    continue;
                }

                Volatile.Write(ref _lastObservedSequence, currentSeq);

                // Re-check pause right before reading to close race windows with PasteExecutor.
                if (Volatile.Read(ref _pauseRefCount) > 0)
                {
                    if (WaitOrCancelled(ct, BackoffIntervalsMs[0]))
                    {
                        break;
                    }
                    continue;
                }

                ClipboardCapturedItem? captured = null;
                bool gateAcquired = false;
                try
                {
                    _readerGate.Wait(ct);
                    gateAcquired = true;
                    if (!ct.IsCancellationRequested && Volatile.Read(ref _pauseRefCount) == 0)
                    {
                        captured = _clipboardEngine.ReadCurrentItem();
                    }
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch
                {
                    // Transient clipboard lock contention; retry on next poll.
                    backoffIndex = 0;
                    if (WaitOrCancelled(ct, BackoffIntervalsMs[0]))
                    {
                        break;
                    }
                    continue;
                }
                finally
                {
                    if (gateAcquired)
                    {
                        _readerGate.Release();
                    }
                }

                if (captured is not null && !ct.IsCancellationRequested && Volatile.Read(ref _pauseRefCount) == 0)
                {
                    captured = PersistImageIfConfigured(captured);
                    backoffIndex = 0;
                    ClipboardChanged?.Invoke(this, captured);
                    if (WaitOrCancelled(ct, BackoffIntervalsMs[0]))
                    {
                        break;
                    }
                }
                else
                {
                    int delay = BackoffIntervalsMs[backoffIndex];
                    if (backoffIndex < BackoffIntervalsMs.Length - 1)
                    {
                        backoffIndex++;
                    }
                    if (WaitOrCancelled(ct, delay))
                    {
                        break;
                    }
                }
            }
        }
        finally
        {
            lock (_sync)
            {
                if (ReferenceEquals(_workerThread, Thread.CurrentThread))
                {
                    _workerThread = null;
                }
                if (ReferenceEquals(_runCts, cts))
                {
                    _runCts = null;
                }
            }

            // Worker owns disposal of its own per-run CTS so Stop() never disposes it out from under WaitHandle.
            cts.Dispose();
        }
    }

    private ClipboardCapturedItem PersistImageIfConfigured(ClipboardCapturedItem item)
    {
        if (item.Kind != ClipboardCapturedKind.ImageBytes ||
            string.IsNullOrWhiteSpace(_clipboardMediaDirectory) ||
            item.BinaryData is null ||
            item.BinaryData.Length == 0)
        {
            return item;
        }

        try
        {
            Directory.CreateDirectory(_clipboardMediaDirectory);
            string ext = string.IsNullOrWhiteSpace(item.Extension) ? "png" : item.Extension.TrimStart('.');
            string name = string.IsNullOrWhiteSpace(item.ContentFingerprint)
                ? Guid.NewGuid().ToString("N")
                : item.ContentFingerprint;
            string fullPath = Path.Combine(_clipboardMediaDirectory, $"{name}.{ext}");
            if (!File.Exists(fullPath))
            {
                File.WriteAllBytes(fullPath, item.BinaryData);
            }
            return item with { FilePath = fullPath };
        }
        catch
        {
            return item;
        }
    }

    private static bool WaitOrCancelled(CancellationToken ct, int delayMs)
    {
        return ct.WaitHandle.WaitOne(delayMs);
    }

    public void Dispose()
    {
        lock (_sync)
        {
            if (_disposed)
            {
                return;
            }
            _disposed = true;
        }
        Stop();

        bool workerExited;
        lock (_sync)
        {
            workerExited = _workerThread is null || !_workerThread.IsAlive;
        }
        if (workerExited)
        {
            _readerGate.Dispose();
        }
    }

    private sealed class PauseGuard(ClipboardMonitorService owner) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                owner.ReleasePause();
            }
        }
    }
}
