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
    [string]$SecondContentText,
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

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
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

function Find-ElementsByAutomationIdPrefix {
    param(
        [System.Windows.Automation.AutomationElement]$Root,
        [string]$Prefix
    )

    $matches = @()
    $elements = $Root.FindAll(
        [System.Windows.Automation.TreeScope]::Descendants,
        [System.Windows.Automation.Condition]::TrueCondition
    )
    foreach ($element in $elements) {
        $automationId = $element.Current.AutomationId
        if ($null -ne $automationId -and $automationId.StartsWith($Prefix, [StringComparison]::Ordinal)) {
            $matches += $element
        }
    }
    return $matches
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

function Get-ElementText {
    param([System.Windows.Automation.AutomationElement]$Element)

    $pattern = $null
    if ($Element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) {
        return ([System.Windows.Automation.ValuePattern]$pattern).Current.Value
    }
    return $Element.Current.Name
}

function Prepare-Target {
    Set-ElementValue $targetTextBox ""
    [void][PressInsertE2EWin32]::SetForegroundWindow([IntPtr]$targetRoot.Current.NativeWindowHandle)
    $targetTextBox.SetFocus()
}

function Activate-PressInsert {
    $handle = [IntPtr]$pressInsertRoot.Current.NativeWindowHandle
    [void][PressInsertE2EWin32]::ShowWindow($handle, 5)
    [void][PressInsertE2EWin32]::SetForegroundWindow($handle)
    $pressInsertRoot.SetFocus()
    Start-Sleep -Milliseconds 100
}

function Assert-Insertion {
    param(
        [string]$Description,
        [string]$ExpectedText,
        [string]$ClipboardValue
    )

    Wait-Until "$Description text insertion into the independent WinForms target" {
        (Get-ElementValue $targetTextBox) -eq $ExpectedText
    } | Out-Null
    Wait-Until "$Description focus restoration to the independent WinForms target" {
        [PressInsertE2EWin32]::GetForegroundWindow() -eq [IntPtr]$targetRoot.Current.NativeWindowHandle
    } | Out-Null
    Wait-Until "$Description original clipboard restoration" {
        [System.Windows.Forms.Clipboard]::ContainsText() -and
            [System.Windows.Forms.Clipboard]::GetText() -eq $ClipboardValue
    } | Out-Null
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
$rapidAliasInput = Wait-Until "the create-content Rapid Alias input" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-rapid-alias"
}
Set-ElementValue $rapidAliasInput "MiXeD-Intro"
$createContentSubmit = Wait-Until "the create-content submit button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-submit"
}
Invoke-Element $createContentSubmit

$firstContentCard = Wait-Until "the first created content card" {
    Find-ElementByAutomationIdPrefix $pressInsertRoot "desktop-e2e-content-"
}
$firstContentCardId = $firstContentCard.Current.AutomationId

$createSecondContentButton = Wait-Until "the create-content button after the first write" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content"
}
Invoke-Element $createSecondContentButton
$secondContentTextArea = Wait-Until "the second create-content text area" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-text"
}
Set-ElementValue $secondContentTextArea $SecondContentText
$secondRapidAliasInput = Wait-Until "the second create-content Rapid Alias input" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-rapid-alias"
}
Set-ElementValue $secondRapidAliasInput "OutRo_2"
$secondCreateContentSubmit = Wait-Until "the second create-content submit button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-submit"
}
Invoke-Element $secondCreateContentSubmit

$secondContentCard = Wait-Until "the second created content card" {
    foreach ($candidate in (Find-ElementsByAutomationIdPrefix $pressInsertRoot "desktop-e2e-content-")) {
        if ($candidate.Current.AutomationId -ne $firstContentCardId) {
            return $candidate
        }
    }
    return $null
}

$firstRapidId = "1"
$secondRapidId = "2"
$aliasExpression = "mixed-intro{+}$secondRapidId,OUTRO_2"
$aliasExpectedText = "$ContentText $SecondContentText $SecondContentText"
$selectionExpectedText = "$SecondContentText $ContentText"
$selectionClipboard = "$ClipboardSentinel Ordered selection"

Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($selectionClipboard)
Activate-PressInsert
[System.Windows.Forms.SendKeys]::SendWait("+{DOWN}")
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "ordered multi-selection Enter" $selectionExpectedText $selectionClipboard

$quickClipboard = "$ClipboardSentinel Quick Insert"

Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($quickClipboard)

Activate-PressInsert
[System.Windows.Forms.SendKeys]::SendWait($aliasExpression)

$quickPreview = Wait-Until "the Quick Insert multi-token preview" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-quick-insert-preview"
}
Wait-Until "the expected Quick Insert preview text" {
    (Get-ElementText $quickPreview) -eq $aliasExpectedText
} | Out-Null
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "Quick Insert Rapid Alias" $aliasExpectedText $quickClipboard

foreach ($prefix in @("*-", "--", "=-")) {
    $directClipboard = "$ClipboardSentinel Direct Insert $prefix"
    Prepare-Target
    [System.Windows.Forms.Clipboard]::SetText($directClipboard)
    Start-Sleep -Milliseconds 150
    [System.Windows.Forms.SendKeys]::SendWait("$prefix$secondRapidId{ENTER}")
    Assert-Insertion "Direct Insert $prefix" $SecondContentText $directClipboard
}

Write-Output "Windows desktop E2E passed:"
Write-Output "- created a library and two aliased text contents through the real WebView2 window"
Write-Output "- inserted an ordered Shift+Down multi-selection with Enter"
Write-Output "- previewed and inserted a case-insensitive mixed Rapid Alias expression"
Write-Output "- executed Direct Insert through the *-, --, and =- prefixes in the independent WinForms target"
Write-Output "- restored target focus and preserved the original text clipboard after every insertion"
