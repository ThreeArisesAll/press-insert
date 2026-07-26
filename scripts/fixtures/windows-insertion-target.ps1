param(
    [Parameter(Mandatory = $true)]
    [string]$WindowTitle
)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

$form = New-Object System.Windows.Forms.Form
$form.Text = $WindowTitle
$form.Width = 720
$form.Height = 420
$form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen

$textBox = New-Object System.Windows.Forms.TextBox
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
