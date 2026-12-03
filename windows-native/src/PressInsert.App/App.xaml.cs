using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Threading;
using PressInsert.App.Bootstrap;
using PressInsert.App.Services;
using PressInsert.Win32;

namespace PressInsert.App;

/// <summary>
/// Entry point for the pure Windows native WPF (.NET 10) PressInsert desktop client.
/// </summary>
public partial class App : Application
{
    private static readonly nint DpiAwarenessContextPerMonitorAwareV2 = new(-4);

    private AppLogger? _logger;
    private SingleInstanceGuard? _singleInstanceGuard;
    private AppController? _controller;

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetProcessDpiAwarenessContext(nint value);

    protected override void OnStartup(StartupEventArgs e)
    {
        try
        {
            _ = SetProcessDpiAwarenessContext(DpiAwarenessContextPerMonitorAwareV2);
        }
        catch
        {
            // Ignore on older OS builds where DPI awareness is already configured.
        }

        base.OnStartup(e);

        _logger = new AppLogger();
        DispatcherUnhandledException += OnDispatcherUnhandledException;
        AppDomain.CurrentDomain.UnhandledException += OnDomainUnhandledException;

        try
        {
            _singleInstanceGuard = new SingleInstanceGuard();
            if (!_singleInstanceGuard.IsPrimaryInstance)
            {
                _logger.Info("App", "Secondary instance detected; waking primary PressInsert instance and exiting.");
                _singleInstanceGuard.NotifyExistingInstance();
                _singleInstanceGuard.Dispose();
                _singleInstanceGuard = null;
                Shutdown(0);
                return;
            }

            _logger.Info("App", "PressInsert native WPF starting...");
            var services = ServiceBootstrapper.CreateProductionServices(_logger);
            _controller = new AppController(_logger, services);
            MainWindow = _controller.MainWindow;
            _controller.MainWindow.RegisterWakeMessage(_singleInstanceGuard.WakeWindowMessage);
            _controller.Start();
            _logger.Info("App", $"PressInsert ready (productionWired={services.IsProductionWired}).");
        }
        catch (Exception ex)
        {
            _logger.Error("App", "Fatal startup failure", ex);
            SafeDispose(_controller);
            _controller = null;
            SafeDispose(_singleInstanceGuard);
            _singleInstanceGuard = null;

            MessageBox.Show(
                $"PressInsert failed to start ({ex.GetType().Name}). See logs for details.",
                "PressInsert",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
            Shutdown(1);
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        SafeDispose(_controller);
        _controller = null;

        SafeDispose(_singleInstanceGuard);
        _singleInstanceGuard = null;

        try
        {
            _logger?.Info("App", "PressInsert exited cleanly.");
        }
        catch
        {
            // Never throw during shutdown.
        }
        SafeDispose(_logger);
        _logger = null;

        base.OnExit(e);
    }

    private static void SafeDispose(IDisposable? disposable)
    {
        if (disposable is null) return;
        try
        {
            disposable.Dispose();
        }
        catch
        {
            // Isolate per-resource cleanup failures so remaining resources still release.
        }
    }

    private void OnDispatcherUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        _logger?.Error("UnhandledUI", "Unhandled WPF dispatcher exception", e.Exception);
        e.Handled = true;
    }

    private void OnDomainUnhandledException(object sender, UnhandledExceptionEventArgs e)
    {
        if (e.ExceptionObject is Exception ex)
        {
            _logger?.Error("UnhandledDomain", "Unhandled AppDomain exception", ex);
        }
    }
}
