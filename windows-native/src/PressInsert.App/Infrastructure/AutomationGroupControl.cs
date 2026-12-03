using System.Windows.Automation.Peers;
using System.Windows.Controls;

namespace PressInsert.App.Infrastructure;

/// <summary>
/// Transparent <see cref="ContentControl"/> wrapper that guarantees a container element
/// is always exposed in the UI Automation Control View with its <c>AutomationId</c>.
/// </summary>
public sealed class AutomationGroupControl : ContentControl
{
    public AutomationGroupControl()
    {
        Focusable = false;
        IsTabStop = false;
    }

    protected override AutomationPeer OnCreateAutomationPeer() =>
        new AutomationGroupPeer(this);

    private sealed class AutomationGroupPeer(AutomationGroupControl owner) : FrameworkElementAutomationPeer(owner)
    {
        protected override AutomationControlType GetAutomationControlTypeCore() =>
            AutomationControlType.Group;

        protected override bool IsControlElementCore() => true;

        protected override bool IsContentElementCore() => true;
    }
}
