using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using PressInsert.App.Localization;
using PressInsert.App.Services;
using PressInsert.App.Themes;
using PressInsert.App.ViewModels;
using PressInsert.App.Views;
using PressInsert.Core.Contracts;
using Xunit;
using AppThemeMode = PressInsert.Core.Contracts.ThemeMode;

namespace PressInsert.App.Tests;

[Collection("WpfSta")]
public sealed class ScreenshotCaptureTests(WpfStaTestHost host)
{
    private const double CaptureDpi = 144.0; // Crisp 1.5x HiDPI capture

    [Fact]
    public async Task RenderFullWindowVisuals_ProducesNonBlankHiDpiBitmaps_AndSavesWhenEnvConfigured()
    {
        await host.RunAsync(async () =>
        {
            var outputDir = Environment.GetEnvironmentVariable("PRESSINSERT_CAPTURE_SCREENSHOT_DIR");
            var shouldSave = !string.IsNullOrWhiteSpace(outputDir);
            if (shouldSave)
            {
                Directory.CreateDirectory(outputDir!);
            }

            using var services = new TestAppServices();
            var loc = new LocalizationService();
            loc.ApplyLocale("en");
            var theme = new ThemeManager(services.DwmHelper, services.Logger);
            theme.ApplyTheme(AppThemeMode.Light);
            var sound = new SoundFeedbackService(services.Logger) { IsEnabled = false };
            var thumbs = new ThumbnailLoader();
            var memory = new TemplateSessionMemory();

            var vm = new MainViewModel(services, theme, loc, sound, thumbs, memory, services.Logger);
            vm.Initialize();

            try
            {
                // Seed rich, realistic bilingual PressInsert demo libraries & items
                var pngPath = WpfStaTestHost.CreateSamplePreviewPng(Path.Combine(services.TempRoot, "sunset-banner.png"), 360, 240);
                var demoVideoPath = Path.Combine(services.TempRoot, "release-walkthrough.mp4");
                File.WriteAllBytes(demoVideoPath, new byte[4096]);

                vm.CreateLibrary("Workspace Snippets");
                var workLibId = vm.SelectedLibrary!.Id;
                vm.CreateLibrary("AI Prompts");
                var promptLibId = vm.SelectedLibrary!.Id;

                services.Database.CreateContent(new CreateContentRequest(
                    LibraryId: promptLibId,
                    ContentType: ContentType.Text,
                    TextValue: "Summarize the git diff into concise release notes focusing on user-visible behavior.",
                    RapidAlias: "diff_notes",
                    NoteText: "Release summary prompt",
                    Tags: ["ai", "git"]));

                var c1 = services.Database.CreateContent(new CreateContentRequest(
                    LibraryId: workLibId,
                    ContentType: ContentType.Text,
                    TextValue: "Hi team — PressInsert Windows Native (.NET 10 WPF + Win32) is ready for review with instant inline triggers (*-, --, =-).",
                    RapidAlias: "intro_a",
                    NoteText: "Release intro / 发布开场白",
                    Tags: ["release", "team", "windows"],
                    IsStarred: true));

                var c2 = services.Database.CreateContent(new CreateContentRequest(
                    LibraryId: workLibId,
                    ContentType: ContentType.Text,
                    TextValue: "Hello {{user}} in {{city}}! Welcome to PressInsert — your snippet arrived with zero clipboard loss.",
                    RapidAlias: "tpl_greet",
                    NoteText: "Bilingual onboarding template / 双语欢迎模板",
                    Tags: ["template", "onboarding"],
                    IsStarred: true));

                services.Database.CreateContent(new CreateContentRequest(
                    LibraryId: workLibId,
                    ContentType: ContentType.File,
                    FilePath: demoVideoPath,
                    RapidAlias: "demo_vid",
                    NoteText: "Quick Insert 30s walkthrough clip",
                    Tags: ["media", "demo"],
                    IsStarred: false));

                var c4 = services.Database.CreateContent(new CreateContentRequest(
                    LibraryId: workLibId,
                    ContentType: ContentType.Url,
                    UrlValue: "https://github.com/ThreeArisesAll/press-insert",
                    RapidAlias: "repo_url",
                    NoteText: "Upstream PressInsert repository",
                    Tags: ["github", "docs"],
                    IsStarred: false));

                // Create image card last so it sits at the top of "Other Items" with its crisp thumbnail fully visible
                var c3 = services.Database.CreateContent(new CreateContentRequest(
                    LibraryId: workLibId,
                    ContentType: ContentType.File,
                    FilePath: pngPath,
                    RapidAlias: "pic_f",
                    NoteText: "Terracotta hero artwork thumbnail",
                    Tags: ["design", "image"],
                    IsStarred: false));

                vm.ReloadLibrariesAndContents(workLibId);
                vm.Toasts.Clear();

                // Select two cards in order so #1 / #2 multi-select badges shine in screenshots
                var cardIntro = vm.ContentList.Single(c => c.Id == c1.Id);
                var cardTpl = vm.ContentList.Single(c => c.Id == c2.Id);
                var cardPic = vm.ContentList.Single(c => c.Id == c3.Id);
                vm.HandleCardClick(cardIntro, isCtrl: false, isShift: false);
                vm.HandleCardClick(cardTpl, isCtrl: true, isShift: false);

                // Wait for async non-locking image thumbnail load to complete
                for (var i = 0; i < 40 && !cardPic.HasThumbnail; i++)
                {
                    await Task.Delay(25);
                    WpfStaTestHost.PumpDispatcher();
                }
                Assert.True(cardPic.HasThumbnail, "Sample PNG card thumbnail should finish loading before screenshot capture.");

                var mainWindow = new MainWindow(vm)
                {
                    Width = 800,
                    Height = 960,
                    WindowStartupLocation = WindowStartupLocation.Manual,
                    Left = 40,
                    Top = 20,
                    ShowActivated = false,
                };

                try
                {
                    // 1. Light Theme MainWindow (exact 800x960 client DIPs -> 1200x1440 px at 144 DPI)
                    theme.ApplyTheme(AppThemeMode.Light);
                    mainWindow.Show();
                    await PumpAndLayoutAsync(mainWindow);
                    EnsureExactClientSize(mainWindow, 800, 960);
                    await PumpAndLayoutAsync(mainWindow);
                    var bmpLight = RenderWindowContent(mainWindow, CaptureDpi);
                    AssertNonBlankBitmap(bmpLight);
                    if (shouldSave) SavePng(bmpLight, Path.Combine(outputDir!, "01-mainwindow-light.png"));

                    // 2. Dark Theme MainWindow (exact 800x960 client DIPs)
                    theme.ApplyTheme(AppThemeMode.Dark);
                    await PumpAndLayoutAsync(mainWindow);
                    var bmpDark = RenderWindowContent(mainWindow, CaptureDpi);
                    AssertNonBlankBitmap(bmpDark);
                    if (shouldSave) SavePng(bmpDark, Path.Combine(outputDir!, "02-mainwindow-dark.png"));

                    // 3. Dark Theme MainWindow with centered Quick Insert InputIndicatorOverlay active ("intro_a + pic_f")
                    foreach (var ch in "intro_a") vm.QuickInsert.AppendChar(ch);
                    Assert.True(vm.QuickInsert.ConfirmCurrentTokenSeparator());
                    foreach (var ch in "pic_f") vm.QuickInsert.AppendChar(ch);
                    Assert.True(vm.QuickInsert.IsOpen);
                    await PumpAndLayoutAsync(mainWindow);
                    var bmpOverlay = RenderWindowContent(mainWindow, CaptureDpi);
                    AssertNonBlankBitmap(bmpOverlay);
                    if (shouldSave) SavePng(bmpOverlay, Path.Combine(outputDir!, "03-quick-insert-overlay.png"));
                    vm.QuickInsert.Reset();
                }
                finally
                {
                    mainWindow.AllowFinalClose();
                    mainWindow.Close();
                }

                // 4. Detached TemplateVariablesWindow (Dark Theme, pre-filled with verbatim whitespace)
                memory.Remember(new Dictionary<string, string>
                {
                    ["user"] = "  Alice  ",
                    ["city"] = " Tokyo ",
                });
                var tplVm = new TemplateVariablesViewModel(["user", "city"], memory, "Target A");
                var tplWindow = new TemplateVariablesWindow(tplVm, new ScreenRect(0, 0, 1920, 1040))
                {
                    ShowActivated = false,
                };

                try
                {
                    theme.ApplyTheme(AppThemeMode.Dark);
                    tplWindow.Show();
                    await PumpAndLayoutAsync(tplWindow);
                    var w = Math.Max(460, tplWindow.ActualWidth);
                    var h = Math.Max(300, tplWindow.ActualHeight);
                    var bmpTpl = RenderDetachedCardOnCanvas(tplWindow, w, h, CaptureDpi);
                    AssertNonBlankBitmap(bmpTpl);
                    if (shouldSave) SavePng(bmpTpl, Path.Combine(outputDir!, "04-template-variables-window.png"));
                }
                finally
                {
                    tplWindow.Close();
                }

                _ = c4;
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    private static async Task PumpAndLayoutAsync(Window window)
    {
        window.InvalidateVisual();
        window.UpdateLayout();
        WpfStaTestHost.PumpDispatcher(DispatcherPriority.Render);
        await Task.Delay(60);
        window.UpdateLayout();
        WpfStaTestHost.PumpDispatcher(DispatcherPriority.Background);
    }

    private static void EnsureExactClientSize(Window window, double targetClientW, double targetClientH)
    {
        if (window.Content is not FrameworkElement fe) return;
        if (fe.ActualWidth > 0 && fe.ActualHeight > 0)
        {
            window.Width += targetClientW - fe.ActualWidth;
            window.Height += targetClientH - fe.ActualHeight;
        }
    }

    private static RenderTargetBitmap RenderWindowContent(Window window, double dpi)
    {
        var content = (FrameworkElement)window.Content;
        var dipWidth = Math.Max(1, content.ActualWidth);
        var dipHeight = Math.Max(1, content.ActualHeight);
        var scale = dpi / 96.0;
        var pxW = (int)Math.Ceiling(dipWidth * scale);
        var pxH = (int)Math.Ceiling(dipHeight * scale);

        var dv = new DrawingVisual();
        using (var dc = dv.RenderOpen())
        {
            var bg = window.Background ?? Brushes.White;
            dc.DrawRectangle(bg, null, new Rect(0, 0, dipWidth, dipHeight));
            var vb = new VisualBrush(content) { Stretch = Stretch.None, AlignmentX = AlignmentX.Left, AlignmentY = AlignmentY.Top };
            dc.DrawRectangle(vb, null, new Rect(0, 0, dipWidth, dipHeight));
        }

        var rtb = new RenderTargetBitmap(pxW, pxH, dpi, dpi, PixelFormats.Pbgra32);
        rtb.Render(dv);
        rtb.Freeze();
        return rtb;
    }

    private static RenderTargetBitmap RenderDetachedCardOnCanvas(Window window, double dipWidth, double dipHeight, double dpi)
    {
        const double pad = 16;
        var totalW = dipWidth + pad * 2;
        var totalH = dipHeight + pad * 2;
        var scale = dpi / 96.0;
        var pxW = (int)Math.Ceiling(totalW * scale);
        var pxH = (int)Math.Ceiling(totalH * scale);

        var content = (UIElement)window.Content;
        content.Measure(new Size(dipWidth, dipHeight));
        content.Arrange(new Rect(0, 0, dipWidth, dipHeight));
        content.UpdateLayout();

        var dv = new DrawingVisual();
        using (var dc = dv.RenderOpen())
        {
            // Subtle slate backdrop so the frameless rounded card & drop shadow inspect cleanly
            dc.DrawRectangle(new SolidColorBrush(Color.FromRgb(0x12, 0x11, 0x16)), null, new Rect(0, 0, totalW, totalH));
            var vb = new VisualBrush(content) { Stretch = Stretch.None, AlignmentX = AlignmentX.Left, AlignmentY = AlignmentY.Top };
            dc.DrawRectangle(vb, null, new Rect(pad, pad, dipWidth, dipHeight));
        }

        var rtb = new RenderTargetBitmap(pxW, pxH, dpi, dpi, PixelFormats.Pbgra32);
        rtb.Render(dv);
        rtb.Freeze();
        return rtb;
    }

    private static void AssertNonBlankBitmap(BitmapSource bitmap)
    {
        Assert.True(bitmap.PixelWidth > 100 && bitmap.PixelHeight > 100);
        var stride = bitmap.PixelWidth * 4;
        var pixels = new byte[stride * bitmap.PixelHeight];
        bitmap.CopyPixels(pixels, stride, 0);

        // Verify meaningful visual variance (not a solid uniform rectangle)
        var firstR = pixels[2];
        var firstG = pixels[1];
        var firstB = pixels[0];
        var diffCount = 0;
        for (var i = 0; i < pixels.Length; i += 64)
        {
            if (Math.Abs(pixels[i + 2] - firstR) > 12 ||
                Math.Abs(pixels[i + 1] - firstG) > 12 ||
                Math.Abs(pixels[i] - firstB) > 12)
            {
                diffCount++;
            }
        }
        Assert.True(diffCount > 100, $"Expected rich rendered UI pixels, found only {diffCount} varying samples.");
    }

    private static void SavePng(BitmapSource bitmap, string filePath)
    {
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var fs = new FileStream(filePath, FileMode.Create, FileAccess.Write, FileShare.None);
        encoder.Save(fs);
    }
}
