using System.Windows;
using System.Windows.Input;

namespace PressInsert.App.Views.Dialogs;

public partial class LibraryNameDialog : Window
{
    public LibraryNameDialog(string title, string initialName = "")
    {
        InitializeComponent();
        Title = title;
        NameTextBox.Text = initialName;
        Loaded += (_, _) =>
        {
            NameTextBox.Focus();
            NameTextBox.SelectAll();
        };
    }

    public string LibraryName => NameTextBox.Text.Trim();

    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            DialogResult = false;
            Close();
        }
        else if (e.Key == Key.Enter)
        {
            e.Handled = true;
            TryCommit();
        }
    }

    private void OnSaveClick(object sender, RoutedEventArgs e) => TryCommit();

    private void OnCancelClick(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }

    private void TryCommit()
    {
        if (string.IsNullOrWhiteSpace(NameTextBox.Text))
        {
            ErrorTextBlock.Text = "Library name cannot be empty.";
            ErrorTextBlock.Visibility = Visibility.Visible;
            return;
        }
        DialogResult = true;
        Close();
    }
}
