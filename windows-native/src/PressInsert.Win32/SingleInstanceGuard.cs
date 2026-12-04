using PressInsert.Win32.Interop;

namespace PressInsert.Win32;

/// <summary>
/// Named per-user <see cref="Mutex"/> single-instance guard with a registered Win32 broadcast message
/// to wake an already running instance. Uses an isolated mutex name when <c>PRESSINSERT_DESKTOP_E2E=1</c>.
/// </summary>
public sealed class SingleInstanceGuard : IDisposable
{
    public const string DefaultMutexName = @"Local\PressInsert.Native.SingleInstance";
    public const string E2EMutexName = @"Local\PressInsert.Native.SingleInstance.E2E";
    public const string DefaultWakeMessageName = "PressInsert.Native.WakeExistingInstance";
    public const string E2EWakeMessageName = "PressInsert.Native.WakeExistingInstance.E2E";

    private Mutex? _mutex;
    private bool _ownsMutex;
    private bool _disposed;

    public string MutexName { get; }
    public bool IsPrimaryInstance => _ownsMutex;
    public uint WakeWindowMessage { get; }

    public SingleInstanceGuard(string? mutexName = null, string? wakeMessageName = null)
    {
        bool isE2E = IsDesktopE2EMode();
        MutexName = string.IsNullOrWhiteSpace(mutexName)
            ? (isE2E ? E2EMutexName : DefaultMutexName)
            : mutexName;

        string messageName = string.IsNullOrWhiteSpace(wakeMessageName)
            ? (isE2E ? E2EWakeMessageName : DefaultWakeMessageName)
            : wakeMessageName;

        WakeWindowMessage = NativeMethods.RegisterWindowMessageW(messageName);

        bool createdNew;
        try
        {
            _mutex = new Mutex(initiallyOwned: true, MutexName, out createdNew);
            if (!createdNew)
            {
                // Only take over if the mutex was abandoned by a crashed prior instance.
                // On the same thread, WaitOne(0) succeeds via Win32 mutex reentrancy without throwing
                // AbandonedMutexException — release that recursive count and keep createdNew=false.
                try
                {
                    if (_mutex.WaitOne(0))
                    {
                        _mutex.ReleaseMutex();
                    }
                }
                catch (AbandonedMutexException)
                {
                    createdNew = true;
                }
            }
        }
        catch (AbandonedMutexException)
        {
            createdNew = true;
        }

        _ownsMutex = createdNew;
    }

    /// <summary>
    /// Broadcasts the registered wake message so the active instance brings its main window to the foreground.
    /// </summary>
    public bool NotifyExistingInstance()
    {
        if (WakeWindowMessage == 0)
        {
            return false;
        }
        return NativeMethods.PostMessageW(NativeMethods.HWND_BROADCAST, WakeWindowMessage, 0, 0);
    }

    public static bool IsDesktopE2EMode()
    {
        string? raw = Environment.GetEnvironmentVariable("PRESSINSERT_DESKTOP_E2E")?.Trim();
        return string.Equals(raw, "1", StringComparison.Ordinal)
            || string.Equals(raw, "true", StringComparison.OrdinalIgnoreCase);
    }

    public void Dispose()
    {
        if (_disposed)
        {
            return;
        }
        _disposed = true;

        if (_mutex is not null)
        {
            if (_ownsMutex)
            {
                try
                {
                    _mutex.ReleaseMutex();
                }
                catch (ApplicationException)
                {
                    // Mutex released from a different thread during process teardown.
                }
                _ownsMutex = false;
            }
            _mutex.Dispose();
            _mutex = null;
        }
    }
}
