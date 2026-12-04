using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using PressInsert.App.Infrastructure;
using PressInsert.App.Localization;
using PressInsert.App.Services;
using PressInsert.App.Themes;
using PressInsert.App.ViewModels;
using PressInsert.App.Views;
using PressInsert.App.Views.Dialogs;
using PressInsert.Core.Contracts;
using Xunit;
using AppThemeMode = PressInsert.Core.Contracts.ThemeMode;

namespace PressInsert.App.Tests;

[Collection("WpfSta")]
public sealed class MainViewModelAndUiWorkflowTests(WpfStaTestHost host)
{
    private static (MainViewModel Vm, ThemeManager Theme, LocalizationService Loc, SoundFeedbackService Sound, ThumbnailLoader Thumbs, TemplateSessionMemory Memory) CreateVmStack(TestAppServices services)
    {
        var loc = new LocalizationService();
        loc.ApplyLocale("en");
        var theme = new ThemeManager(services.DwmHelper, services.Logger);
        theme.ApplyTheme(AppThemeMode.Light);
        var sound = new SoundFeedbackService(services.Logger) { IsEnabled = false };
        var thumbs = new ThumbnailLoader();
        var memory = new TemplateSessionMemory();

        var vm = new MainViewModel(services, theme, loc, sound, thumbs, memory, services.Logger);
        vm.Initialize();
        return (vm, theme, loc, sound, thumbs, memory);
    }

    [Fact]
    public void LibraryCrud_KeepsClipboardHistoryPinnedFirst_AndSupportsCreateRenameClearDelete()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                Assert.Single(vm.Libraries);
                Assert.True(vm.Libraries[0].IsClipboard);
                Assert.False(vm.CanRenameOrDeleteSelectedLibrary);

                vm.CreateLibrary("Work Snippets");
                Assert.Equal(2, vm.Libraries.Count);
                Assert.True(vm.Libraries[0].IsClipboard);
                Assert.Equal("Work Snippets", vm.SelectedLibrary!.DisplayName);
                Assert.True(vm.CanRenameOrDeleteSelectedLibrary);

                // Add content, rename, clear, delete
                var editor = new ContentEditorViewModel(services.ExpressionParser, services.TemplateEngine)
                {
                    SelectedContentType = ContentType.Text,
                    TextValue = "Quick snippet",
                };
                Assert.NotNull(vm.SaveContentFromEditor(editor));
                Assert.Single(vm.ContentList);

                vm.RenameSelectedLibrary("Engineering Prompts");
                Assert.Equal("Engineering Prompts", vm.SelectedLibrary!.DisplayName);

                vm.ClearSelectedLibrary();
                Assert.Empty(vm.ContentList);

                vm.DeleteSelectedLibrary();
                Assert.Single(vm.Libraries);
                Assert.True(vm.Libraries[0].IsClipboard);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public void ContentCrud_SupportsTextUrlFileSubtypesAndTemplates_WithEditorValidation()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("Assets");

                // Real temp files for Image, Audio, Video, Generic
                var pngPath = WpfStaTestHost.CreateSamplePreviewPng(Path.Combine(services.TempRoot, "sample.png"));
                var mp3Path = Path.Combine(services.TempRoot, "cue.mp3");
                var mp4Path = Path.Combine(services.TempRoot, "demo.mp4");
                var pdfPath = Path.Combine(services.TempRoot, "spec.pdf");
                File.WriteAllBytes(mp3Path, [0x49, 0x44, 0x33, 0x03]);
                File.WriteAllBytes(mp4Path, [0x00, 0x00, 0x00, 0x18]);
                File.WriteAllText(pdfPath, "%PDF-1.7");

                // Validate invalid alias rejected
                var badEditor = new ContentEditorViewModel(services.ExpressionParser, services.TemplateEngine)
                {
                    SelectedContentType = ContentType.Text,
                    TextValue = "Alpha intro",
                    RapidAlias = "12345", // numeric-only alias invalid
                };
                Assert.False(badEditor.ValidateAll());
                Assert.True(badEditor.HasAliasValidationError);

                // Create Text + Template
                var tplEditor = new ContentEditorViewModel(services.ExpressionParser, services.TemplateEngine)
                {
                    SelectedContentType = ContentType.Text,
                    TextValue = "Hello {{user}} in {{city}}!",
                    RapidAlias = "tpl_greet",
                    NoteText = "Greeting template",
                    TagsText = "greeting, template",
                    IsStarred = true,
                };
                Assert.True(tplEditor.ValidateAll());
                Assert.Equal(["user", "city"], tplEditor.DetectedVariables);
                Assert.NotNull(vm.SaveContentFromEditor(tplEditor));

                // Create URL
                var urlEditor = new ContentEditorViewModel(services.ExpressionParser, services.TemplateEngine)
                {
                    SelectedContentType = ContentType.Url,
                    UrlValue = "https://github.com/ThreeArisesAll/press-insert",
                    RapidAlias = "site_u",
                    TagsText = "docs",
                };
                Assert.True(urlEditor.ValidateAll());
                Assert.NotNull(vm.SaveContentFromEditor(urlEditor));

                // Create File items (Image, Audio, Video, Generic)
                foreach (var (path, alias) in new[] { (pngPath, "pic_f"), (mp3Path, "aud_f"), (mp4Path, "vid_f"), (pdfPath, "doc_f") })
                {
                    var fEditor = new ContentEditorViewModel(services.ExpressionParser, services.TemplateEngine)
                    {
                        SelectedContentType = ContentType.File,
                        FilePath = path,
                        RapidAlias = alias,
                    };
                    Assert.True(fEditor.ValidateAll());
                    Assert.NotNull(vm.SaveContentFromEditor(fEditor));
                }

                Assert.Equal(6, vm.ContentList.Count);
                Assert.Equal(FileSubtype.Image, vm.ContentList.Single(c => c.RapidAlias == "pic_f").FileSubtype);
                Assert.Equal(FileSubtype.Audio, vm.ContentList.Single(c => c.RapidAlias == "aud_f").FileSubtype);
                Assert.Equal(FileSubtype.Video, vm.ContentList.Single(c => c.RapidAlias == "vid_f").FileSubtype);
                Assert.Equal(FileSubtype.Generic, vm.ContentList.Single(c => c.RapidAlias == "doc_f").FileSubtype);
                Assert.True(vm.ContentList.Single(c => c.RapidAlias == "tpl_greet").HasTemplateVariables);

                // Verify real ContentEditorDialog & SettingsDialog instantiate cleanly on STA thread
                var editorDialog = new ContentEditorDialog(tplEditor, "Edit", _ => true);
                Assert.Equal("Edit", editorDialog.Title);
                editorDialog.Close();

                var settingsVm = new SettingsViewModel(services, theme, vm.Localization, sound, services.Logger, vm.Settings, vm.ApplySettingsSnapshot, () => { });
                var settingsDialog = new SettingsDialog(settingsVm);
                Assert.NotNull(settingsDialog);
                settingsDialog.Close();
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public async Task OrderedMultiSelection_ShiftRange_AndCtrlAToggle_InsertInExactClickOrder()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("SelectionLib");
                var libId = vm.SelectedLibrary!.Id;
                services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "First", RapidAlias: "one"));
                services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Second", RapidAlias: "two"));
                services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Third", RapidAlias: "three"));
                vm.ReloadLibrariesAndContents(libId);

                var c0 = vm.ContentList[0];
                var c1 = vm.ContentList[1];
                var c2 = vm.ContentList[2];

                // Click card at index 2, then Ctrl+Click card at index 0 -> exact click order [c2 (#1), c0 (#2)]
                vm.HandleCardClick(c2, isCtrl: false, isShift: false);
                Assert.Equal("selected", c2.SelectionOrderStatus);
                vm.HandleCardClick(c0, isCtrl: true, isShift: false);
                Assert.Equal(1, c2.SelectionOrder);
                Assert.Equal(2, c0.SelectionOrder);
                Assert.Equal("#1", c2.SelectionOrderStatus);
                Assert.Equal("#2", c0.SelectionOrderStatus);
                Assert.Equal(string.Empty, c1.SelectionOrderStatus);
                Assert.False(c1.IsSelected);

                await vm.InsertSelectedAsync();
                Assert.Single(services.PasteExecutorSpy.OrderedInserts);
                var inserted = services.PasteExecutorSpy.OrderedInserts[0];
                Assert.Equal([c2.Record.TextValue, c0.Record.TextValue], inserted.Contents.Select(c => c.TextValue).ToList());
                Assert.Equal($"{c2.Record.TextValue} {c0.Record.TextValue}", inserted.Plan.Steps[0].Part.Value);

                // Shift+Click range from First to Third selects all 3
                vm.HandleCardClick(c0, isCtrl: false, isShift: false);
                vm.HandleCardClick(c2, isCtrl: false, isShift: true);
                Assert.Equal(3, vm.SelectedCount);

                // Ctrl+A toggles all off then all on
                vm.ToggleSelectAll();
                Assert.Equal(0, vm.SelectedCount);
                vm.ToggleSelectAll();
                Assert.Equal(3, vm.SelectedCount);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public void StarPartitionAlwaysAboveUnstarred_AcrossAll5SortModes_AndSearchFilters()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("LibA");
                var libA = vm.SelectedLibrary!.Id;
                vm.CreateLibrary("LibB");
                var libB = vm.SelectedLibrary!.Id;

                services.Database.CreateContent(new CreateContentRequest(libA, ContentType.Text, TextValue: "Unstarred zebra", NoteText: "zeta", RapidAlias: "z_item", Tags: ["alpha"], IsStarred: false));
                services.Database.CreateContent(new CreateContentRequest(libA, ContentType.Url, UrlValue: "https://example.org", NoteText: "alpha", RapidAlias: "a_star", Tags: ["web"], IsStarred: true));
                services.Database.CreateContent(new CreateContentRequest(libA, ContentType.Text, TextValue: "Starred beta", NoteText: "beta", RapidAlias: "b_star", Tags: ["alpha"], IsStarred: true));
                services.Database.CreateContent(new CreateContentRequest(libB, ContentType.Text, TextValue: "Global match item", RapidAlias: "g_item", Tags: ["globaltag"], IsStarred: false));

                vm.ReloadLibrariesAndContents(libA);

                foreach (var mode in Enum.GetValues<SortMode>())
                {
                    foreach (var dir in Enum.GetValues<SortDirection>())
                    {
                        vm.SortMode = mode;
                        vm.SortDirection = dir;

                        Assert.Equal(3, vm.ContentList.Count);
                        Assert.True(vm.ContentList[0].IsStarred, $"Expected index 0 starred for {mode}/{dir}");
                        Assert.True(vm.ContentList[1].IsStarred, $"Expected index 1 starred for {mode}/{dir}");
                        Assert.False(vm.ContentList[2].IsStarred, $"Expected index 2 unstarred for {mode}/{dir}");
                        Assert.True(vm.ContentList[2].IsFirstUnstarred, $"Expected divider on first unstarred card for {mode}/{dir}");
                    }
                }

                // Search Current with Type chip URL
                vm.FilterUrl = true;
                Assert.True(vm.IsSearchOrFilterActive);
                Assert.Empty(vm.ContentList);
                Assert.Single(vm.SearchResultsList);
                Assert.Equal(ContentType.Url, vm.SearchResultsList[0].ContentType);

                // Tag filter
                vm.ClearSearch();
                vm.SelectedTagFilter = "alpha";
                Assert.Equal(2, vm.SearchResultsList.Count);

                // Global search reaches LibB
                vm.ClearSearch();
                vm.SearchScope = SearchScope.Global;
                vm.SearchQuery = "Global match";
                Assert.Single(vm.SearchResultsList);
                Assert.Equal("g_item", vm.SearchResultsList[0].RapidAlias);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public void SwapMode_SupportsManualIntraLibraryReorder_BlocksCrossStar_AndTransfersCrossLibrary()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("SourceLib");
                var sourceLibId = vm.SelectedLibrary!.Id;
                vm.CreateLibrary("DestLib");
                var destLibId = vm.SelectedLibrary!.Id;

                var s1 = services.Database.CreateContent(new CreateContentRequest(sourceLibId, ContentType.Text, TextValue: "Starred 1", IsStarred: true));
                var u1 = services.Database.CreateContent(new CreateContentRequest(sourceLibId, ContentType.Text, TextValue: "Unstarred 1", IsStarred: false));
                var u2 = services.Database.CreateContent(new CreateContentRequest(sourceLibId, ContentType.Text, TextValue: "Unstarred 2", IsStarred: false));
                var u3 = services.Database.CreateContent(new CreateContentRequest(sourceLibId, ContentType.Text, TextValue: "Unstarred 3", IsStarred: false));

                vm.ReloadLibrariesAndContents(sourceLibId);
                vm.SortMode = SortMode.Manual;
                vm.SortDirection = SortDirection.Asc;

                // CreateContent prepends newest items at the top of the unstarred partition: [s1, u3, u2, u1]
                var initialOrder = vm.ContentList.Select(c => c.Id).ToList();
                Assert.Equal([s1.Id, u3.Id, u2.Id, u1.Id], initialOrder);

                // Select top unstarred card (u3) and enter Swap Mode
                var cardU3 = vm.ContentList.Single(c => c.Id == u3.Id);
                var cardU1 = vm.ContentList.Single(c => c.Id == u1.Id);
                var cardS1 = vm.ContentList.Single(c => c.Id == s1.Id);

                vm.HandleCardClick(cardU3, isCtrl: false, isShift: false);
                vm.ToggleSwapMode();
                Assert.True(vm.IsSwapMode);

                // Attempting cross-star swap (unstarred onto starred) must be blocked (stay in swap mode, order unchanged)
                vm.HandleCardClick(cardS1, isCtrl: false, isShift: false);
                Assert.True(vm.IsSwapMode);
                Assert.Equal([s1.Id, u3.Id, u2.Id, u1.Id], vm.ContentList.Select(c => c.Id).ToList());

                // Clicking u1 moves u3 right below u1 -> [s1, u2, u1, u3]
                vm.HandleCardClick(cardU1, isCtrl: false, isShift: false);
                Assert.False(vm.IsSwapMode);
                Assert.Equal([s1.Id, u2.Id, u1.Id, u3.Id], vm.ContentList.Select(c => c.Id).ToList());

                // Cross-library transfer: select u2, enter Swap Mode, click DestLib tab
                var cardU2 = vm.ContentList.Single(c => c.Id == u2.Id);
                vm.HandleCardClick(cardU2, isCtrl: false, isShift: false);
                vm.ToggleSwapMode();
                var destTab = vm.Libraries.Single(l => l.Id == destLibId);
                Assert.True(destTab.IsSwapTarget);

                vm.OnLibraryTabClicked(destTab);
                Assert.False(vm.IsSwapMode);
                Assert.Equal(3, services.Database.GetContents(sourceLibId).Count);
                Assert.Single(services.Database.GetContents(destLibId));
                Assert.Equal(u2.Id, services.Database.GetContents(destLibId)[0].Id);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public async Task QuickInsert_InputIndicator_CombinesTextAndFile_HandlesBackspaceCancelAndUnknownToken()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("QuickLib");
                var libId = vm.SelectedLibrary!.Id;
                var pngPath = WpfStaTestHost.CreateSamplePreviewPng(Path.Combine(services.TempRoot, "quick.png"));

                services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Intro paragraph", RapidAlias: "intro_a"));
                services.Database.CreateContent(new CreateContentRequest(libId, ContentType.File, FilePath: pngPath, RapidAlias: "pic_f"));
                vm.ReloadLibrariesAndContents(libId);

                // Type "intro_a" + '+' + "pic_f"
                foreach (var ch in "intro_a") vm.QuickInsert.AppendChar(ch);
                Assert.True(vm.QuickInsert.IsOpen);
                Assert.Contains("Intro paragraph", vm.QuickInsert.PreviewText);

                Assert.True(vm.QuickInsert.ConfirmCurrentTokenSeparator());
                Assert.Single(vm.QuickInsert.ConfirmedTokens);
                Assert.Equal(string.Empty, vm.QuickInsert.CurrentBuffer);

                foreach (var ch in "pic_f") vm.QuickInsert.AppendChar(ch);
                Assert.Contains("Intro paragraph", vm.QuickInsert.PreviewText);
                Assert.Contains("1 file", vm.QuickInsert.PreviewText);
                Assert.DoesNotContain("file(s)", vm.QuickInsert.PreviewText);

                // Backspace all of "pic_f", then one more Backspace pops "intro_a" back into CurrentBuffer
                for (var i = 0; i < "pic_f".Length; i++) vm.QuickInsert.Backspace();
                Assert.Equal(string.Empty, vm.QuickInsert.CurrentBuffer);
                Assert.Single(vm.QuickInsert.ConfirmedTokens);

                vm.QuickInsert.Backspace();
                Assert.Empty(vm.QuickInsert.ConfirmedTokens);
                Assert.Equal("intro_a", vm.QuickInsert.CurrentBuffer);

                // Unknown token yields advisory error and does not insert
                vm.QuickInsert.Reset();
                foreach (var ch in "nope_999") vm.QuickInsert.AppendChar(ch);
                Assert.Null(vm.QuickInsert.TryResolveForInsert());
                Assert.True(vm.QuickInsert.HasError);

                // Esc / Reset closes overlay cleanly
                vm.QuickInsert.Reset();
                Assert.False(vm.QuickInsert.IsOpen);

                // Valid combo intro_a+pic_f executes ordered insert cleanly
                foreach (var ch in "intro_a") vm.QuickInsert.AppendChar(ch);
                Assert.True(vm.QuickInsert.ConfirmCurrentTokenSeparator());
                foreach (var ch in "pic_f") vm.QuickInsert.AppendChar(ch);

                await vm.ExecuteQuickInsertAsync();
                Assert.False(vm.QuickInsert.IsOpen);
                Assert.Single(services.PasteExecutorSpy.OrderedInserts);
                var plan = services.PasteExecutorSpy.OrderedInserts[0].Plan;
                Assert.Equal(2, plan.Steps.Count);
                Assert.Equal("Intro paragraph", plan.Steps[0].Part.Value);
                Assert.True(plan.Steps[1].Part.IsFile);
                Assert.Equal(pngPath, plan.Steps[1].Part.Value);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public async Task DirectInsert_TemplateVariablesWindow_PreservesWhitespace_RemembersSession_AndReleasesSuspendCapture()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var lib = services.Database.CreateLibrary(new CreateLibraryRequest("Templates"));
            services.Database.CreateContent(new CreateContentRequest(
                lib.Id,
                ContentType.Text,
                TextValue: "Hello {{user}} in {{city}}!",
                RapidAlias: "tpl_greet"));

            using var controller = new AppController(services.Logger, services);
            controller.Start();
            try
            {
                var trigger = services.ExpressionParser.ExtractDirectTrigger("--tpl_greet")!;
                Assert.NotNull(trigger);

                // Phase 1 -> Phase 2 (Confirm with leading/trailing spaces preserved verbatim!)
                var completion1 = new TaskCompletionSource<InsertResult>(TaskCreationOptions.RunContinuationsAsynchronously);
                services.PasteExecutorSpy.NextDirectCompletion = completion1;

                var sawSuspendActiveDuringModal = false;
                var timer1 = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(35) };
                timer1.Tick += (_, _) =>
                {
                    var tplWin = Application.Current.Windows.OfType<TemplateVariablesWindow>().FirstOrDefault();
                    if (tplWin is null) return;
                    timer1.Stop();

                    sawSuspendActiveDuringModal = services.KeyboardHookSpy.ActiveSuspendCount == 1;
                    var vm = (TemplateVariablesViewModel)tplWin.DataContext;
                    vm.Fields[0].Value = "  Alice  ";
                    vm.Fields[1].Value = " Tokyo ";

                    var confirmBtn = FindVisualChildByAutomationId<System.Windows.Controls.Button>(tplWin, "TemplateConfirmButton");
                    Assert.NotNull(confirmBtn);
                    confirmBtn!.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent));
                };
                timer1.Start();

                services.KeyboardHookSpy.RaiseDirectTrigger(trigger, new nint(0x1001));
                var result1 = await completion1.Task.WaitAsync(TimeSpan.FromSeconds(5));
                WpfStaTestHost.PumpDispatcher();

                Assert.True(result1.Success);
                Assert.True(sawSuspendActiveDuringModal);
                Assert.Equal(0, services.KeyboardHookSpy.ActiveSuspendCount);
                Assert.Single(services.PasteExecutorSpy.DirectInserts);
                Assert.Equal("Hello   Alice   in  Tokyo !", services.PasteExecutorSpy.DirectInserts[0].Plan.Steps[0].Part.Value);

                // Second trigger: verify session memory pre-fills "  Alice  " / " Tokyo " AND cancel cleanly releases SuspendCapture!
                var completion2 = new TaskCompletionSource<InsertResult>(TaskCreationOptions.RunContinuationsAsynchronously);
                services.PasteExecutorSpy.NextDirectCompletion = completion2;

                string? prefilledUser = null;
                string? prefilledCity = null;
                var timer2 = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(35) };
                timer2.Tick += (_, _) =>
                {
                    var tplWin = Application.Current.Windows.OfType<TemplateVariablesWindow>().FirstOrDefault();
                    if (tplWin is null) return;
                    timer2.Stop();

                    var vm = (TemplateVariablesViewModel)tplWin.DataContext;
                    prefilledUser = vm.Fields[0].Value;
                    prefilledCity = vm.Fields[1].Value;

                    var cancelBtn = FindVisualChildByAutomationId<System.Windows.Controls.Button>(tplWin, "TemplateCancelButton");
                    Assert.NotNull(cancelBtn);
                    cancelBtn!.RaiseEvent(new RoutedEventArgs(System.Windows.Controls.Primitives.ButtonBase.ClickEvent));
                };
                timer2.Start();

                services.KeyboardHookSpy.RaiseDirectTrigger(trigger, new nint(0x1001));
                var result2 = await completion2.Task.WaitAsync(TimeSpan.FromSeconds(5));
                WpfStaTestHost.PumpDispatcher();

                Assert.False(result2.Success);
                Assert.Equal(InsertErrorKind.TemplateCancelled, result2.ErrorKind);
                Assert.Equal("  Alice  ", prefilledUser);
                Assert.Equal(" Tokyo ", prefilledCity);
                Assert.Equal(0, services.KeyboardHookSpy.ActiveSuspendCount);
                Assert.Equal(services.KeyboardHookSpy.TotalSuspendAcquires, services.KeyboardHookSpy.TotalSuspendReleases);
            }
            finally
            {
                controller.MainWindow.AllowFinalClose();
                controller.MainWindow.Close();
            }
        });
    }

    [Fact]
    public void ThemeSwitching_AndLiveLocalizationSwitching_UpdateBrushesDwmAndUiStrings()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, loc, sound, _, _) = CreateVmStack(services);
            try
            {
                var window = new MainWindow(vm);
                try
                {
                    window.Measure(new Size(800, 960));
                    window.Arrange(new Rect(0, 0, 800, 960));
                    window.UpdateLayout();

                    // Light -> Dark -> Light
                    theme.ApplyTheme(AppThemeMode.Light);
                    var lightBg = (SolidColorBrush)Application.Current.FindResource("AppBackgroundBrush");
                    Assert.Equal(Color.FromRgb(0xFF, 0xFF, 0xFF), lightBg.Color);

                    theme.ApplyTheme(AppThemeMode.Dark);
                    var darkBg = (SolidColorBrush)Application.Current.FindResource("AppBackgroundBrush");
                    Assert.Equal(Color.FromRgb(0x18, 0x17, 0x1C), darkBg.Color);
                    Assert.True(theme.IsDarkEffective);

                    // Localization en <-> zh-CN live switch
                    loc.ApplyLocale("en");
                    Assert.Equal("Clipboard History", vm.Libraries[0].DisplayName);
                    Assert.Equal("EN", vm.LanguageButtonText);

                    loc.ApplyLocale("zh-CN");
                    Assert.Equal("剪贴板历史", vm.Libraries[0].DisplayName);
                    Assert.Equal("中文", vm.LanguageButtonText);
                }
                finally
                {
                    window.AllowFinalClose();
                    window.Close();
                }
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public async Task QuickInsert_DuplicateToken_IntroAPlusIntroA_ResolvesPreviewsAndInsertsTwice()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("DupLib");
                var libId = vm.SelectedLibrary!.Id;
                services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "RepeatMe", RapidAlias: "intro_a"));
                vm.ReloadLibrariesAndContents(libId);

                foreach (var ch in "intro_a") vm.QuickInsert.AppendChar(ch);
                Assert.True(vm.QuickInsert.ConfirmCurrentTokenSeparator());
                foreach (var ch in "intro_a") vm.QuickInsert.AppendChar(ch);

                Assert.Equal("RepeatMe RepeatMe", vm.QuickInsert.PreviewText);
                Assert.False(vm.QuickInsert.HasError);

                var resolved = vm.QuickInsert.TryResolveForInsert();
                Assert.NotNull(resolved);
                Assert.Equal(2, resolved!.Value.Tokens.Count);
                Assert.Equal(2, resolved.Value.Contents.Count);

                await vm.ExecuteQuickInsertAsync();
                Assert.Single(services.PasteExecutorSpy.OrderedInserts);
                Assert.Equal(2, services.PasteExecutorSpy.OrderedInserts[0].Contents.Count);
                Assert.Equal("RepeatMe RepeatMe", services.PasteExecutorSpy.OrderedInserts[0].Plan.Steps[0].Part.Value);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public void StartMinimized_RegisterWakeMessage_EnsuresHandleAndShowsHiddenWindowOnWakeMessage()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            var window = new MainWindow(vm) { ShowActivated = false };
            try
            {
                // Simulate StartMinimized cold start: MainWindow has NEVER been Show()'d yet
                Assert.False(window.IsVisible);
                const uint testWakeMsg = 0x8000 + 0x55; // WM_APP + 0x55
                window.RegisterWakeMessage(testWakeMsg);

                var hwnd = new System.Windows.Interop.WindowInteropHelper(window).Handle;
                Assert.NotEqual(nint.Zero, hwnd);

                // Dispatch native wake message to the hidden HWND and verify MainWindow wakes up
                _ = SendMessageW(hwnd, testWakeMsg, 0, 0);
                Assert.True(window.IsVisible);
            }
            finally
            {
                window.AllowFinalClose();
                window.Close();
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public void WindowGeometryHelper_ClampsWithinCompact1280x672WorkArea()
    {
        var compactWorkArea = new Rect(0, 0, 1280, 672); // 1920x1080 @ 150% DPI minus taskbar

        var defaultBounds = WindowGeometryHelper.ComputeClampedBounds(null, compactWorkArea);
        Assert.InRange(defaultBounds.Width, WindowGeometryHelper.MinMainWidth, compactWorkArea.Width);
        Assert.InRange(defaultBounds.Height, WindowGeometryHelper.MinMainHeight, compactWorkArea.Height);
        Assert.True(defaultBounds.Top >= compactWorkArea.Top && defaultBounds.Bottom <= compactWorkArea.Bottom);
        Assert.True(defaultBounds.Left >= compactWorkArea.Left && defaultBounds.Right <= compactWorkArea.Right);

        var oversizedPersisted = new WindowGeometry(400, 300, 900, 960);
        var clamped = WindowGeometryHelper.ComputeClampedBounds(oversizedPersisted, compactWorkArea);
        Assert.True(clamped.Width <= compactWorkArea.Width);
        Assert.True(clamped.Height <= compactWorkArea.Height);
        Assert.True(clamped.Top >= compactWorkArea.Top && clamped.Bottom <= compactWorkArea.Bottom);
        Assert.True(clamped.Left >= compactWorkArea.Left && clamped.Right <= compactWorkArea.Right);
    }

    [Fact]
    public async Task HotkeyTargetCapture_IgnoresStaleAsyncExternalTargetChangedWithinGuardWindow()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("HkLib");
                var libId = vm.SelectedLibrary!.Id;
                var rec = services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Payload", RapidAlias: "p1"));
                vm.ReloadLibrariesAndContents(libId);

                var targetA = new TargetWindowSnapshot(new nint(0xA001), 0, 100, "a.exe", "Target A", false, FocusTargetKind.WindowHandle);
                var targetB = new TargetWindowSnapshot(new nint(0xB002), 0, 200, "b.exe", "Target B", false, FocusTargetKind.WindowHandle);

                // Hotkey synchronously captured Target B at t=10_000
                services.ForegroundTrackerSpy.CurrentTarget = targetA; // Background tracker still lagging behind on Target A
                vm.RecordHotkeyTarget(targetB, nowTicks: 10_000);

                // Stale async ExternalTargetChanged(Target A) arrives 120ms later -> must NOT overwrite Target B!
                Assert.False(vm.TryClearHotkeyTargetOnExternalChange(targetA, nowTicks: 10_120));

                await vm.ExecuteOrderedInsertWorkflowAsync([rec]);
                Assert.Single(services.PasteExecutorSpy.OrderedInserts);
                Assert.Equal(targetB.WindowHandle, services.PasteExecutorSpy.OrderedInserts[0].Target.WindowHandle);

                // Later, outside the guard window (t=11_000), a genuine switch to Target A DOES clear the hotkey target
                Assert.True(vm.TryClearHotkeyTargetOnExternalChange(targetA, nowTicks: 11_000));
                await vm.ExecuteOrderedInsertWorkflowAsync([rec]);
                Assert.Equal(2, services.PasteExecutorSpy.OrderedInserts.Count);
                Assert.Equal(targetA.WindowHandle, services.PasteExecutorSpy.OrderedInserts[1].Target.WindowHandle);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public async Task HotkeyTargetCapture_GenerationGuardPreventsToctouRaceDuringForegroundCheck()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            try
            {
                vm.CreateLibrary("ToctouLib");
                var libId = vm.SelectedLibrary!.Id;
                var rec = services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Payload", RapidAlias: "p2"));
                vm.ReloadLibrariesAndContents(libId);

                var targetA = new TargetWindowSnapshot(new nint(0xA101), 0, 101, "a.exe", "Target A", false, FocusTargetKind.WindowHandle);
                var targetB = new TargetWindowSnapshot(new nint(0xB202), 0, 202, "b.exe", "Target B", false, FocusTargetKind.WindowHandle);
                var targetC = new TargetWindowSnapshot(new nint(0xC303), 0, 303, "c.exe", "Target C", false, FocusTargetKind.WindowHandle);

                // Initial hotkey capture recorded Target B at t=10_000
                vm.RecordHotkeyTarget(targetB, nowTicks: 10_000);

                // Simulate TOCTOU race: right inside CaptureForegroundWindow() during TryClearHotkeyTargetOnExternalChange(targetA),
                // a concurrent hotkey press records Target C on another thread!
                services.ForegroundTrackerSpy.CaptureForegroundOverride = () =>
                {
                    vm.RecordHotkeyTarget(targetC, nowTicks: 11_050);
                    return targetA;
                };

                // Generation mismatch must prevent stale callback from wiping out Target C!
                Assert.False(vm.TryClearHotkeyTargetOnExternalChange(targetA, nowTicks: 11_000));

                services.ForegroundTrackerSpy.CaptureForegroundOverride = null;
                services.ForegroundTrackerSpy.CurrentTarget = targetA;
                await vm.ExecuteOrderedInsertWorkflowAsync([rec]);

                Assert.Single(services.PasteExecutorSpy.OrderedInserts);
                Assert.Equal(targetC.WindowHandle, services.PasteExecutorSpy.OrderedInserts[0].Target.WindowHandle);
            }
            finally
            {
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public void AppLogger_IsolatesUnderPressInsertDataDir_AndSanitizesExceptionPayloads()
    {
        var prev = Environment.GetEnvironmentVariable("PRESSINSERT_DATA_DIR");
        var tempData = Path.Combine(Path.GetTempPath(), "pi-log-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            Environment.SetEnvironmentVariable("PRESSINSERT_DATA_DIR", tempData);
            var resolved = AppLogger.ResolveLogsDirectory();
            Assert.Equal(Path.Combine(tempData, "Logs"), resolved);

            using (var logger = new AppLogger())
            {
                logger.Error("Archive", "Import failed", new InvalidOperationException("SECRET_CLIPBOARD_PAYLOAD_XYZ"));
            }

            var logText = File.ReadAllText(Path.Combine(tempData, "Logs", "pi-native.log"));
            Assert.Contains("InvalidOperationException", logText);
            Assert.DoesNotContain("SECRET_CLIPBOARD_PAYLOAD_XYZ", logText);
        }
        finally
        {
            Environment.SetEnvironmentVariable("PRESSINSERT_DATA_DIR", prev);
            if (Directory.Exists(tempData)) Directory.Delete(tempData, recursive: true);
        }
    }

    [Fact]
    public void TemplateVariablesWindow_ShiftEnter_ReplacesActiveSelectionWithNewline()
    {
        host.Run(() =>
        {
            var tb = new System.Windows.Controls.TextBox { Text = "Hello World" };
            tb.SelectionStart = 6;
            tb.SelectionLength = 5;

            TemplateVariablesWindow.InsertNewlineReplacingSelection(tb);

            Assert.Equal("Hello \n", tb.Text);
            Assert.Equal(7, tb.CaretIndex);
            Assert.Equal(0, tb.SelectionLength);
        });
    }

    [Fact]
    public void MainWindow_DisablesImeAndTextSearchOutsideTextInputs_WhileKeepingSearchInputImeEnabled()
    {
        host.Run(() =>
        {
            using var services = new TestAppServices();
            var (vm, theme, _, sound, _, _) = CreateVmStack(services);
            vm.CreateLibrary("ImeLib");
            var libId = vm.SelectedLibrary!.Id;
            services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Alpha intro", RapidAlias: "intro_a"));
            vm.ReloadLibrariesAndContents(libId);

            var window = new MainWindow(vm) { ShowActivated = false };
            try
            {
                window.Show();
                WpfStaTestHost.PumpDispatcher();
                var hwnd = new WindowInteropHelper(window).Handle;
                Assert.NotEqual(nint.Zero, hwnd);

                var contentList = FindVisualChildByAutomationId<ListBox>(window, "ContentList");
                var searchResultsList = FindVisualChildByAutomationId<ListBox>(window, "SearchResultsList");
                var searchBox = FindVisualChildByAutomationId<TextBox>(window, "SearchInput");
                var createBtn = FindVisualChildByAutomationId<Button>(window, "CreateContentButton");

                Assert.NotNull(contentList);
                Assert.NotNull(searchResultsList);
                Assert.NotNull(searchBox);
                Assert.NotNull(createBtn);

                // ListBoxes must disable WPF TextSearch & IME so Quick Insert receives raw ASCII keystrokes
                Assert.False(contentList!.IsTextSearchEnabled);
                Assert.False(searchResultsList!.IsTextSearchEnabled);
                Assert.False(InputMethod.GetIsInputMethodEnabled(window));
                Assert.False(InputMethod.GetIsInputMethodEnabled(contentList));
                Assert.Equal(InputMethodState.Off, InputMethod.GetPreferredImeState(contentList));
                Assert.False(InputMethod.GetIsInputMethodEnabled(searchResultsList));
                Assert.Equal(InputMethodState.Off, InputMethod.GetPreferredImeState(searchResultsList));

                // Realized ListBoxItem container must also disable IME (attached property is non-inherited)
                var cardItem = contentList.ItemContainerGenerator.ContainerFromIndex(0) as ListBoxItem;
                Assert.NotNull(cardItem);
                Assert.False(InputMethod.GetIsInputMethodEnabled(cardItem!));
                Assert.Equal(InputMethodState.Off, InputMethod.GetPreferredImeState(cardItem!));

                // Focusing ContentListBox must detach Win32 IMM context (himc == 0)
                contentList.Focus();
                Keyboard.Focus(contentList);
                WpfStaTestHost.PumpDispatcher();
                AssertImmDetached(hwnd);

                // Focusing a non-text Button must dynamically disable IME via PreviewGotKeyboardFocus
                createBtn!.Focus();
                Keyboard.Focus(createBtn);
                WpfStaTestHost.PumpDispatcher();
                Assert.False(InputMethod.GetIsInputMethodEnabled(createBtn));
                Assert.Equal(InputMethodState.Off, InputMethod.GetPreferredImeState(createBtn));
                AssertImmDetached(hwnd);

                // SearchInputBox must keep IME enabled so users can search in Chinese/Japanese/Korean
                Assert.True(InputMethod.GetIsInputMethodEnabled(searchBox!));
                searchBox!.Focus();
                Keyboard.Focus(searchBox);
                WpfStaTestHost.PumpDispatcher();
                Assert.True(InputMethod.GetIsInputMethodEnabled(searchBox));

                // Returning focus to ContentListBox detaches IMM again
                contentList.Focus();
                Keyboard.Focus(contentList);
                WpfStaTestHost.PumpDispatcher();
                AssertImmDetached(hwnd);
            }
            finally
            {
                window.AllowFinalClose();
                window.Close();
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    [Fact]
    public async Task QuickInsert_InputIndicatorExpression_ExposesFullExpressionInZhCn_AndMissingFileResetsCleanly()
    {
        await host.RunAsync(async () =>
        {
            using var services = new TestAppServices();
            var (vm, theme, loc, sound, _, _) = CreateVmStack(services);
            loc.ApplyLocale("zh-CN");
            vm.CreateLibrary("QiZhLib");
            var libId = vm.SelectedLibrary!.Id;
            var pngPath = WpfStaTestHost.CreateSamplePreviewPng(Path.Combine(services.TempRoot, "zh-quick.png"));
            services.Database.CreateContent(new CreateContentRequest(libId, ContentType.Text, TextValue: "Alpha intro text", RapidAlias: "intro_a"));
            services.Database.CreateContent(new CreateContentRequest(libId, ContentType.File, FilePath: pngPath, RapidAlias: "pic_f"));
            vm.ReloadLibrariesAndContents(libId);

            var window = new MainWindow(vm) { ShowActivated = false };
            try
            {
                window.Show();
                WpfStaTestHost.PumpDispatcher();

                var exprContainer = FindVisualChildByAutomationId<AutomationGroupControl>(window, "InputIndicatorExpression");
                var previewBlock = FindVisualChildByAutomationId<TextBlock>(window, "InputIndicatorPreview");
                Assert.NotNull(exprContainer);
                Assert.NotNull(previewBlock);

                foreach (var ch in "intro_a") vm.QuickInsert.AppendChar(ch);
                WpfStaTestHost.PumpDispatcher();
                Assert.Equal("intro_a", AutomationProperties.GetName(exprContainer!));
                Assert.Equal("Alpha intro text", previewBlock!.Text);

                Assert.True(vm.QuickInsert.ConfirmCurrentTokenSeparator());
                WpfStaTestHost.PumpDispatcher();
                Assert.Equal("intro_a +", AutomationProperties.GetName(exprContainer!));

                foreach (var ch in "pic_f") vm.QuickInsert.AppendChar(ch);
                WpfStaTestHost.PumpDispatcher();
                Assert.Equal("intro_a + pic_f", AutomationProperties.GetName(exprContainer!));
                Assert.Contains("Alpha intro text", previewBlock.Text);
                Assert.Contains("1 个文件", previewBlock.Text);
                Assert.DoesNotContain("输入快插", previewBlock.Text);

                // Delete temp PNG on disk and execute missing-file-only Quick Insert -> must reset cleanly without throwing
                vm.QuickInsert.Reset();
                File.Delete(pngPath);
                foreach (var ch in "pic_f") vm.QuickInsert.AppendChar(ch);
                await vm.ExecuteQuickInsertAsync();
                Assert.False(vm.QuickInsert.IsOpen);
            }
            finally
            {
                window.AllowFinalClose();
                window.Close();
                vm.Dispose();
                sound.Dispose();
                theme.Dispose();
            }
        });
    }

    private static void AssertImmDetached(nint hwnd)
    {
        var himc = ImmGetContext(hwnd);
        if (himc != nint.Zero)
        {
            _ = ImmReleaseContext(hwnd, himc);
        }
        Assert.Equal(nint.Zero, himc);
    }

    [System.Runtime.InteropServices.DllImport("imm32.dll")]
    private static extern nint ImmGetContext(nint hWnd);

    [System.Runtime.InteropServices.DllImport("imm32.dll")]
    [return: System.Runtime.InteropServices.MarshalAs(System.Runtime.InteropServices.UnmanagedType.Bool)]
    private static extern bool ImmReleaseContext(nint hWnd, nint hIMC);

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern nint SendMessageW(nint hWnd, uint msg, nint wParam, nint lParam);

    private static T? FindVisualChildByAutomationId<T>(DependencyObject root, string automationId) where T : FrameworkElement
    {
        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is T typed &&
                string.Equals(System.Windows.Automation.AutomationProperties.GetAutomationId(typed), automationId, StringComparison.Ordinal))
            {
                return typed;
            }
            var found = FindVisualChildByAutomationId<T>(child, automationId);
            if (found is not null) return found;
        }
        return null;
    }
}
