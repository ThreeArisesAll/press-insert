using PressInsert.App.Infrastructure;

namespace PressInsert.App.ViewModels;

public enum ToastSeverity
{
    Info,
    Success,
    Warning,
    Error,
}

public sealed class ToastItemViewModel(string message, ToastSeverity severity) : ObservableObject
{
    public Guid Id { get; } = Guid.NewGuid();
    public string Message { get; } = message;
    public ToastSeverity Severity { get; } = severity;

    public bool IsSuccess => Severity == ToastSeverity.Success;
    public bool IsWarning => Severity == ToastSeverity.Warning;
    public bool IsError => Severity == ToastSeverity.Error;
    public bool IsInfo => Severity == ToastSeverity.Info;
}
