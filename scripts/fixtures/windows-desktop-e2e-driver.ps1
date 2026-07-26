param(
    [Parameter(Mandatory = $true)]
    [int]$PressInsertProcessId,
    [Parameter(Mandatory = $true)]
    [string]$TargetWindowTitle,
    [Parameter(Mandatory = $true)]
    [string]$LibraryName,
    [Parameter(Mandatory = $true)]
    [string]$ContentText,
    [Parameter(Mandatory = $true)]
    [string]$ClipboardSentinel
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;

public static class PressInsertE2EWin32
{
    [DllImport("user32.dll")]
    public static extern bool SetForegroundWindow(IntPtr hWnd);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();
}
"@

function Wait-Until {
    param(
        [string]$Description,
        [scriptblock]$Check,
        [int]$TimeoutMilliseconds = 15000
    )

    $deadline = [DateTime]::UtcNow.AddMilliseconds($TimeoutMilliseconds)
    $lastError = $null
    while ([DateTime]::UtcNow -lt $deadline) {
        try {
            $result = & $Check
            if ($null -ne $result -and $result -ne $false) {
                return $result
            }
        }
        catch {
            $lastError = $_
        }
        Start-Sleep -Milliseconds 150
    }

    $detail = if ($null -ne $lastError) { ": $($lastError.Exception.Message)" } else { "" }
    throw "Timed out waiting for $Description$detail"
}

function Get-PressInsertRoot {
    $process = Get-Process -Id $PressInsertProcessId -ErrorAction Stop
    $process.Refresh()
    if ($process.MainWindowHandle -eq [IntPtr]::Zero) {
        return $null
    }
    return [System.Windows.Automation.AutomationElement]::FromHandle($process.MainWindowHandle)
}

function Get-TargetRoot {
    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty,
        $TargetWindowTitle
    )
    return [System.Windows.Automation.AutomationElement]::RootElement.FindFirst(
        [System.Windows.Automation.TreeScope]::Children,
        $condition
    )
}

function Find-ElementByAutomationId {
    param(
        [System.Windows.Automation.AutomationElement]$Root,
        [string]$AutomationId
    )

    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::AutomationIdProperty,
        $AutomationId
    )
    return $Root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $condition)
}

function Find-ElementByAutomationIdPrefix {
    param(
        [System.Windows.Automation.AutomationElement]$Root,
        [string]$Prefix
    )

    $elements = $Root.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition
    )
    foreach ($element in $elements) {
        $automationId = $element.Current.AutomationId
        if ($null -ne $automationId -and $automationId.StartsWith($Prefix, [StringComparison]::Ordinal)) {
            return $element
        }
    }
    return $null
}

function Invoke-Element {
    param([System.Windows.Automation.AutomationElement]$Element)

    $pattern = $null
    if ($Element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) {
        ([System.Windows.Automation.InvokePattern]$pattern).Invoke()
        return
    }

    $pattern = $null
    if ($Element.TryGetCurrentPattern([System.Windows.Automation.LegacyIAccessiblePattern]::Pattern, [ref]$pattern)) {
        ([System.Windows.Automation.LegacyIAccessiblePattern]$pattern).DoDefaultAction()
        return
    }

    throw "Element '$($Element.Current.AutomationId)' has no invokable UI Automation pattern"
}

function Set-ElementValue {
    param(
        [System.Windows.Automation.AutomationElement]$Element,
        [string]$Value
    )

    $pattern = $null
    if (-not $Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        throw "Element '$($Element.Current.AutomationId)' has no ValuePattern"
    }
    ([System.Windows.Automation.ValuePattern]$pattern).SetValue($Value)
}

function Get-ElementValue {
    param([System.Windows.Automation.AutomationElement]$Element)

    $pattern = $null
    if (-not $Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        throw "Element '$($Element.Current.AutomationId)' has no ValuePattern"
    }
    return ([System.Windows.Automation.ValuePattern]$pattern).Current.Value
}

$targetRoot = Wait-Until "the independent WinForms insertion target" { Get-TargetRoot }
$targetTextBox = Wait-Until "the insertion target text box" {
    Find-ElementByAutomationId $targetRoot "desktop-e2e-insertion-target"
}
$pressInsertRoot = Wait-Until "the PressInsert E2E window" { Get-PressInsertRoot }

$createLibraryButton = Wait-Until "the create-library button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-library"
}
Invoke-Element $createLibraryButton

$libraryNameInput = Wait-Until "the library-name input" {
    Find-ElementByAutomationId $pressInsertRoot "library-name"
}
Set-ElementValue $libraryNameInput $LibraryName
$createLibrarySubmit = Wait-Until "the create-library submit button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-library-submit"
}
Invoke-Element $createLibrarySubmit

$createContentButton = Wait-Until "the create-content button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content"
}
Invoke-Element $createContentButton

$contentTextArea = Wait-Until "the create-content text area" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-text"
}
Set-ElementValue $contentTextArea $ContentText
$createContentSubmit = Wait-Until "the create-content submit button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-submit"
}
Invoke-Element $createContentSubmit

$insertButton = Wait-Until "the content insertion test hook" {
    Find-ElementByAutomationIdPrefix $pressInsertRoot "desktop-e2e-insert-content-"
}

Set-ElementValue $targetTextBox ""
[void][PressInsertE2EWin32]::SetForegroundWindow([IntPtr]$targetRoot.Current.NativeWindowHandle)
$targetTextBox.SetFocus()
[System.Windows.Forms.Clipboard]::SetText($ClipboardSentinel)
Start-Sleep -Milliseconds 150

[void][PressInsertE2EWin32]::SetForegroundWindow([IntPtr]$pressInsertRoot.Current.NativeWindowHandle)
$pressInsertRoot.SetFocus()
Invoke-Element $insertButton

Wait-Until "text insertion into the independent WinForms target" {
    (Get-ElementValue $targetTextBox) -eq $ContentText
} | Out-Null
Wait-Until "focus restoration to the independent WinForms target" {
    [PressInsertE2EWin32]::GetForegroundWindow() -eq [IntPtr]$targetRoot.Current.NativeWindowHandle
} | Out-Null
Wait-Until "the original clipboard text to be restored" {
    [System.Windows.Forms.Clipboard]::ContainsText() -and [System.Windows.Forms.Clipboard]::GetText() -eq $ClipboardSentinel
} | Out-Null

Write-Output "Windows desktop E2E passed:"
Write-Output "- created a library and text content through the real WebView2 window"
Write-Output "- inserted through the native Ctrl+V pipeline into an independent WinForms text window"
Write-Output "- restored focus to that target and preserved the original text clipboard"
