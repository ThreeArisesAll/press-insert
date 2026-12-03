using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Input;
using Microsoft.Win32;
using PressInsert.App.ViewModels;

namespace PressInsert.App.Views.Dialogs;

public partial class SettingsDialog : Window
{
    private readonly SettingsViewModel _viewModel;

    public SettingsDialog(SettingsViewModel viewModel)
    {
        InitializeComponent();
        _viewModel = viewModel;
        DataContext = _viewModel;
    }

    private async void OnExportZipClick(object sender, RoutedEventArgs e)
    {
        var dialog = new SaveFileDialog
        {
            Title = "Export PressInsert Libraries (ZIP v2)",
            Filter = "PressInsert Archive (*.zip)|*.zip",
            FileName = $"press-insert-backup-{DateTime.Now:yyyyMMdd-HHmm}.zip",
        };

        if (dialog.ShowDialog(this) == true)
        {
            await _viewModel.ExportZipAsync(dialog.FileName);
        }
    }

    private async void OnImportZipClick(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "Import PressInsert Libraries (ZIP v2)",
            Filter = "PressInsert Archive (*.zip)|*.zip|All Files (*.*)|*.*",
            CheckFileExists = true,
        };

        if (dialog.ShowDialog(this) == true)
        {
            await _viewModel.ImportZipAsync(dialog.FileName);
        }
    }

    private void OnOpenDataFolderClick(object sender, RoutedEventArgs e) =>
        OpenDirectory(_viewModel.DataDirectoryPath);

    private void OnOpenLogsFolderClick(object sender, RoutedEventArgs e) =>
        OpenDirectory(_viewModel.LogsDirectoryPath);

    private static void OpenDirectory(string path)
    {
        try
        {
            Directory.CreateDirectory(path);
            Process.Start(new ProcessStartInfo("explorer.exe", $"\"{path}\"") { UseShellExecute = true });
        }
        catch
        {
            // Ignore shell launch errors.
        }
    }

    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            Close();
        }
    }

    private void OnCloseClick(object sender, RoutedEventArgs e) => Close();
}
