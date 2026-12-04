using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using PressInsert.App.Services;
using PressInsert.App.ViewModels;
using PressInsert.Core.Contracts;

namespace PressInsert.App.Views;

/// <summary>
/// Frameless, always-on-top, rounded-card window for filling <c>{{var}}</c> template placeholders
/// in both Direct Insert (Phase 1 -> Phase 2) and Quick Insert / Card Insert flows.
/// </summary>
public partial class TemplateVariablesWindow : Window
{
    private readonly TemplateVariablesViewModel _viewModel;
    private readonly ScreenRect? _targetMonitorWorkArea;
    private TextBox? _firstInputTextBox;

    public TemplateVariablesWindow(
        TemplateVariablesViewModel viewModel,
        ScreenRect? targetMonitorWorkArea = null)
    {
        InitializeComponent();
        _viewModel = viewModel;
        _targetMonitorWorkArea = targetMonitorWorkArea;
        DataContext = _viewModel;
        Loaded += OnWindowLoaded;
    }

    public IReadOnlyDictionary<string, string>? ConfirmedValues { get; private set; }

    private void OnWindowLoaded(object sender, RoutedEventArgs e)
    {
        UpdateLayout();
        WindowGeometryHelper.CenterOnMonitorWorkArea(this, _targetMonitorWorkArea);
        WindowGeometryHelper.ForceForegroundActivate(this);
        FocusFirstInput();
    }

    private void OnHeaderMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ButtonState == MouseButtonState.Pressed)
        {
            DragMove();
        }
    }

    private void OnVariableInputLoaded(object sender, RoutedEventArgs e)
    {
        if (sender is not TextBox tb) return;
        if (tb.DataContext is TemplateVariableFieldViewModel { Index: 0 })
        {
            _firstInputTextBox = tb;
            FocusFirstInput();
        }
    }

    private void FocusFirstInput()
    {
        if (_firstInputTextBox is null) return;
        _ = Dispatcher.BeginInvoke(() =>
        {
            _firstInputTextBox.Focus();
            Keyboard.Focus(_firstInputTextBox);
            _firstInputTextBox.SelectAll();
        });
    }

    private void OnVariableInputPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Enter && sender is TextBox tb)
        {
            if ((Keyboard.Modifiers & ModifierKeys.Shift) == ModifierKeys.Shift)
            {
                // Replace any active selection when inserting a verbatim newline via Shift+Enter
                InsertNewlineReplacingSelection(tb);
                e.Handled = true;
                return;
            }

            e.Handled = true;
            ConfirmAndClose();
        }
    }

    public static void InsertNewlineReplacingSelection(TextBox textBox)
    {
        var start = textBox.SelectionStart;
        var length = textBox.SelectionLength;
        var current = textBox.Text ?? string.Empty;
        textBox.Text = current.Remove(start, length).Insert(start, "\n");
        textBox.CaretIndex = start + 1;
        textBox.SelectionLength = 0;
    }

    private void OnWindowPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape)
        {
            e.Handled = true;
            CancelAndClose();
        }
        else if (e.Key == Key.Enter && Keyboard.FocusedElement is not Button)
        {
            if ((Keyboard.Modifiers & ModifierKeys.Shift) == 0)
            {
                e.Handled = true;
                ConfirmAndClose();
            }
        }
    }

    private void OnConfirmClick(object sender, RoutedEventArgs e) => ConfirmAndClose();

    private void OnCancelClick(object sender, RoutedEventArgs e) => CancelAndClose();

    private void ConfirmAndClose()
    {
        ConfirmedValues = _viewModel.BuildValues();
        DialogResult = true;
        Close();
    }

    private void CancelAndClose()
    {
        ConfirmedValues = null;
        DialogResult = false;
        Close();
    }
}
