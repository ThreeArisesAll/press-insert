using System.Windows;
using System.Windows.Input;
using Microsoft.Win32;
using PressInsert.App.ViewModels;

namespace PressInsert.App.Views.Dialogs;

public partial class ContentEditorDialog : Window
{
    private readonly ContentEditorViewModel _viewModel;
    private readonly Func<ContentEditorViewModel, bool> _saveHandler;

    public ContentEditorDialog(
        ContentEditorViewModel viewModel,
        string title,
        Func<ContentEditorViewModel, bool> saveHandler)
    {
        InitializeComponent();
        _viewModel = viewModel;
        _saveHandler = saveHandler;
        Title = title;
        DataContext = _viewModel;

        Loaded += (_, _) =>
        {
            if (_viewModel.IsTextType) ContentTextInput.Focus();
            else if (_viewModel.IsUrlType) ContentUrlInput.Focus();
            else FilePathInput.Focus();
        };
    }

    private void OnBrowseFileClick(object sender, RoutedEventArgs e)
    {
        var dialog = new OpenFileDialog
        {
            Title = "Select File",
            CheckFileExists = true,
            Multiselect = false,
            Filter = "All Files (*.*)|*.*|Images|*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp|Videos|*.mp4;*.mov;*.mkv;*.webm;*.avi|Audio|*.mp3;*.wav;*.flac;*.m4a;*.ogg",
        };

        if (dialog.ShowDialog(this) == true)
        {
            _viewModel.FilePath = dialog.FileName;
        }
    }

    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            DialogResult = false;
            Close();
        }
        else if (e.Key == Key.Enter && (Keyboard.Modifiers & ModifierKeys.Control) == ModifierKeys.Control)
        {
            e.Handled = true;
            TrySave();
        }
    }

    private void OnSaveClick(object sender, RoutedEventArgs e) => TrySave();

    private void OnCancelClick(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    private void TrySave()
    {
        if (!_viewModel.ValidateAll()) return;
        if (_saveHandler(_viewModel))
        {
            DialogResult = true;
            Close();
        }
    }
}
