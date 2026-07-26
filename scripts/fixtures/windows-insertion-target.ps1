param(
    [Parameter(Mandatory = $true)]
    [string]$WindowTitle,
    [switch]$RejectFiles
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -ReferencedAssemblies System.Windows.Forms -TypeDefinition @"
using System;
using System.Windows.Forms;

public sealed class FileAwareTextBox : TextBox
{
    public bool RejectFiles { get; set; }
    public event EventHandler FilePasteRejected;

    protected override void WndProc(ref Message message)
    {
        const int WmPaste = 0x0302;
        if (message.Msg == WmPaste && Clipboard.ContainsFileDropList())
        {
            if (RejectFiles)
            {
                FilePasteRejected?.Invoke(this, EventArgs.Empty);
                return;
            }
            var paths = Clipboard.GetFileDropList();
            var values = new string[paths.Count];
            paths.CopyTo(values, 0);
            SelectedText = "FILE:" + String.Join(Environment.NewLine, values);
            return;
        }
        base.WndProc(ref message);
    }
}
"@

$form = New-Object System.Windows.Forms.Form
$form.Text = $WindowTitle
$form.Width = 720
$form.Height = 420
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen

$textBox = New-Object FileAwareTextBox
$textBox.RejectFiles = $RejectFiles.IsPresent
$textBox.add_FilePasteRejected({
    $form.Text = "$WindowTitle [file rejected]"
})
$textBox.Name = "desktop-e2e-insertion-target"
$textBox.AccessibleName = "PressInsert insertion target"
$textBox.Multiline = $true
$textBox.Dock = [System.Windows.Forms.DockStyle]::Fill
$textBox.Font = New-Object System.Drawing.Font("Segoe UI", 12)
$form.Controls.Add($textBox)

$form.Add_Shown({
    $form.Activate()
    $textBox.Focus()
})

[System.Windows.Forms.Application]::Run($form)
