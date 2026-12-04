using System.Windows;
using System.Windows.Input;

namespace PressInsert.App.Views.Dialogs;

public partial class ConfirmDialog : Window
{
    public ConfirmDialog(string title, string message, string? confirmLabel = null, bool isDestructive = true)
    {
        InitializeComponent();
        Title = title;
        MessageTextBlock.Text = message;
        if (!string.IsNullOrWhiteSpace(confirmLabel))
        {
            ConfirmButton.Content = confirmLabel;
        }
        if (!isDestructive && TryFindResource("PrimaryButtonStyle") is Style primary)
        {
            ConfirmButton.Style = primary;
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
    }

    private void OnConfirmClick(object sender, RoutedEventArgs e)
    {
        DialogResult = true;
        Close();
    }

    private void OnCancelClick(object sender, RoutedEventArgs e)
    {
        DialogResult = false;
        Close();
    }
}
