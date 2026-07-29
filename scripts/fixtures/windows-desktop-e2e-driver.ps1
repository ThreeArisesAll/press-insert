param(
    [Parameter(Mandatory = $true)]
    [int]$PressInsertProcessId,
    [Parameter(Mandatory = $true)]
    [string]$TargetWindowTitle,
    [Parameter(Mandatory = $true)]
    [string]$SecondaryTargetWindowTitle,
    [Parameter(Mandatory = $true)]
    [string]$LibraryName,
    [Parameter(Mandatory = $true)]
    [string]$ContentText,
    [Parameter(Mandatory = $true)]
    [string]$SecondContentText,
    [Parameter(Mandatory = $true)]
    [string]$FileFixturePath,
    [Parameter(Mandatory = $true)]
    [string]$TargetStatePath,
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

    [DllImport("user32.dll")]
    public static extern bool SetCursorPos(int x, int y);

    [DllImport("user32.dll")]
    public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extraInfo);

    [DllImport("user32.dll")]
    public static extern void keybd_event(byte virtualKey, byte scanCode, uint flags, UIntPtr extraInfo);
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
    param([string]$WindowTitle = $TargetWindowTitle)

    $condition = [System.Windows.Automation.PropertyCondition]::new(
        [System.Windows.Automation.AutomationElement]::NameProperty,
        $WindowTitle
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
    param(
        [System.Windows.Automation.AutomationElement]$Root = $targetRoot,
        [System.Windows.Automation.AutomationElement]$TextBox = $targetTextBox,
        [switch]$SkipTargetState
    )

    if ($SkipTargetState) {
        Remove-Item -LiteralPath $TargetStatePath -Force -ErrorAction SilentlyContinue
    }
    else {
        [System.IO.File]::WriteAllText(
            $TargetStatePath,
            $Root.Current.NativeWindowHandle.ToString([System.Globalization.CultureInfo]::InvariantCulture)
        )
    }
    Start-Sleep -Milliseconds 150
    Set-ElementValue $TextBox ""
    [void][PressInsertE2EWin32]::SetForegroundWindow([IntPtr]$Root.Current.NativeWindowHandle)
    $TextBox.SetFocus()
    Start-Sleep -Milliseconds 250
}

function Activate-PressInsert {
    $handle = [IntPtr]$pressInsertRoot.Current.NativeWindowHandle
    [void][PressInsertE2EWin32]::ShowWindow($handle, 5)
    [void][PressInsertE2EWin32]::SetForegroundWindow($handle)
    $pressInsertRoot.SetFocus()
    Start-Sleep -Milliseconds 250
}

function Click-Element {
    param(
        [System.Windows.Automation.AutomationElement]$Element,
        [switch]$Control,
        [switch]$Middle,
        [switch]$Right
    )

    $bounds = $Element.Current.BoundingRectangle
    if ($bounds.Width -le 0 -or $bounds.Height -le 0) {
        throw "Element '$($Element.Current.AutomationId)' has no clickable bounds"
    }

    $x = [int]($bounds.X + ($bounds.Width / 2))
    $y = [int]($bounds.Y + ($bounds.Height / 2))
    [void][PressInsertE2EWin32]::SetCursorPos($x, $y)
    if ($Control) {
        [PressInsertE2EWin32]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero)
    }
    try {
        $down = if ($Middle) { 0x0020 } elseif ($Right) { 0x0008 } else { 0x0002 }
        $up = if ($Middle) { 0x0040 } elseif ($Right) { 0x0010 } else { 0x0004 }
        [PressInsertE2EWin32]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 100
        [PressInsertE2EWin32]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero)
        Start-Sleep -Milliseconds 250
    }
    finally {
        if ($Control) {
            [PressInsertE2EWin32]::keybd_event(0x11, 0, 0x0002, [UIntPtr]::Zero)
        }
    }
}

function Assert-Insertion {
    param(
        [string]$Description,
        [string]$ExpectedText,
        [string]$ClipboardValue,
        [System.Windows.Automation.AutomationElement]$Root = $targetRoot,
        [System.Windows.Automation.AutomationElement]$TextBox = $targetTextBox
    )

    Wait-Until "$Description text insertion into the independent WinForms target" {
        (Get-ElementValue $TextBox) -eq $ExpectedText
    } | Out-Null
    Wait-Until "$Description focus restoration to the independent WinForms target" {
        [PressInsertE2EWin32]::GetForegroundWindow() -eq [IntPtr]$Root.Current.NativeWindowHandle
    } | Out-Null
    Wait-Until "$Description original clipboard restoration" {
        [System.Windows.Forms.Clipboard]::ContainsText() -and
            [System.Windows.Forms.Clipboard]::GetText() -eq $ClipboardValue
    } | Out-Null
}

function Get-NormalizedFilePath {
    param([string]$FilePath)

    $normalized = [System.IO.Path]::GetFullPath($FilePath)
    if ($normalized.StartsWith("\\?\", [StringComparison]::Ordinal)) {
        return $normalized.Substring(4)
    }
    return $normalized
}

function Assert-FileInsertion {
    param(
        [string]$Description,
        [string]$ExpectedPath,
        [string]$ClipboardValue,
        [string]$LeadingText = "",
        [string]$TrailingText = ""
    )

    $normalizedExpectedPath = Get-NormalizedFilePath $ExpectedPath
    $fileMarkerPrefix = "$LeadingText" + "FILE:"
    Wait-Until "$Description file-list insertion into the independent WinForms target" {
        $actual = Get-ElementValue $targetTextBox
        if (
            -not $actual.StartsWith($fileMarkerPrefix, [StringComparison]::Ordinal) -or
            -not $actual.EndsWith($TrailingText, [StringComparison]::Ordinal)
        ) {
            return $false
        }
        $pathLength = $actual.Length - $fileMarkerPrefix.Length - $TrailingText.Length
        if ($pathLength -lt 1) {
            return $false
        }
        $actualPath = $actual.Substring($fileMarkerPrefix.Length, $pathLength)
        (Get-NormalizedFilePath $actualPath) -eq $normalizedExpectedPath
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
$secondaryTargetRoot = Wait-Until "the secondary independent WinForms insertion target" {
    Get-TargetRoot $SecondaryTargetWindowTitle
}
$secondaryTargetTextBox = Wait-Until "the secondary insertion target text box" {
    Find-ElementByAutomationId $secondaryTargetRoot "desktop-e2e-insertion-target"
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

Activate-PressInsert
Click-Element $secondContentCard
Click-Element $firstContentCard
Click-Element $secondContentCard -Control

$controlClickClipboard = "$ClipboardSentinel Control-click Enter"
Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($controlClickClipboard)
Activate-PressInsert
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "ordered Control-click Enter" "$ContentText $SecondContentText" $controlClickClipboard

$middleClickClipboard = "$ClipboardSentinel Middle-click"
Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($middleClickClipboard)
Activate-PressInsert
Start-Sleep -Milliseconds 300
Click-Element $firstContentCard -Middle
Assert-Insertion "ordered selection middle-click" "$ContentText $SecondContentText" $middleClickClipboard

$contentMenuClipboard = "$ClipboardSentinel Content menu"
Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($contentMenuClipboard)
Activate-PressInsert
Start-Sleep -Milliseconds 300
Click-Element $firstContentCard -Right
$insertMenuItem = Wait-Until "the content-menu Insert item" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-content-menu-insert"
}
Start-Sleep -Milliseconds 300
Click-Element $insertMenuItem
Assert-Insertion "ordered selection content-menu insert" "$ContentText $SecondContentText" $contentMenuClipboard

$primaryGlobalShortcutSnapshot = Get-ElementValue $targetTextBox
$globalShortcutClipboard = "$ClipboardSentinel Global shortcut foreground capture"
Prepare-Target -Root $secondaryTargetRoot -TextBox $secondaryTargetTextBox -SkipTargetState
[System.Windows.Forms.Clipboard]::SetText($globalShortcutClipboard)
[System.Windows.Forms.SendKeys]::SendWait("^%i")
Wait-Until "PressInsert activation from the global shortcut" {
    [PressInsertE2EWin32]::GetForegroundWindow() -eq [IntPtr]$pressInsertRoot.Current.NativeWindowHandle
} | Out-Null
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "global shortcut foreground capture" "$ContentText $SecondContentText" $globalShortcutClipboard `
    -Root $secondaryTargetRoot -TextBox $secondaryTargetTextBox
if ((Get-ElementValue $targetTextBox) -ne $primaryGlobalShortcutSnapshot) {
    throw "Target A changed while the global shortcut should have captured target B"
}

$primarySnapshot = Get-ElementValue $targetTextBox
$secondarySwitchClipboard = "$ClipboardSentinel Target B"
Prepare-Target -Root $secondaryTargetRoot -TextBox $secondaryTargetTextBox
[System.Windows.Forms.Clipboard]::SetText($secondarySwitchClipboard)
Activate-PressInsert
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "target switch A to B" "$ContentText $SecondContentText" $secondarySwitchClipboard -Root $secondaryTargetRoot -TextBox $secondaryTargetTextBox
if ((Get-ElementValue $targetTextBox) -ne $primarySnapshot) {
    throw "Target A changed while inserting into target B"
}

$secondarySnapshot = Get-ElementValue $secondaryTargetTextBox
$primarySwitchClipboard = "$ClipboardSentinel Target A"
Prepare-Target -Root $targetRoot -TextBox $targetTextBox
[System.Windows.Forms.Clipboard]::SetText($primarySwitchClipboard)
Activate-PressInsert
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "target switch B to A" "$ContentText $SecondContentText" $primarySwitchClipboard
if ((Get-ElementValue $secondaryTargetTextBox) -ne $secondarySnapshot) {
    throw "Target B changed while inserting into target A"
}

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

$createFileContentButton = Wait-Until "the create-content button before the file write" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content"
}
Invoke-Element $createFileContentButton
$fileContentTab = Wait-Until "the file content tab" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-tab-file"
}
Invoke-Element $fileContentTab
Start-Sleep -Milliseconds 300
$filePathInput = Wait-Until "the E2E file path input" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-file-path"
}
Set-ElementValue $filePathInput $FileFixturePath
$fileRapidAliasInput = Wait-Until "the file content Rapid Alias input" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-rapid-alias"
}
Set-ElementValue $fileRapidAliasInput "E2E-File"
Start-Sleep -Milliseconds 300
$fileCreateContentSubmit = Wait-Until "the file create-content submit button" {
    Find-ElementByAutomationId $pressInsertRoot "desktop-e2e-create-content-submit"
}
Invoke-Element $fileCreateContentSubmit
Start-Sleep -Milliseconds 300

$fileClipboard = "$ClipboardSentinel File content"
Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($fileClipboard)
Activate-PressInsert
[System.Windows.Forms.SendKeys]::SendWait("e2e-file")
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-FileInsertion "Quick Insert file content" $FileFixturePath $fileClipboard

$mixedFileClipboard = "$ClipboardSentinel Mixed text and file"
Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($mixedFileClipboard)
Activate-PressInsert
[System.Windows.Forms.SendKeys]::SendWait("mixed-intro{+}e2e-file{+}OUTRO_2")
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-FileInsertion "Quick Insert mixed text and file content" $FileFixturePath $mixedFileClipboard `
    -LeadingText $ContentText -TrailingText $SecondContentText

$primaryFileRejectionSnapshot = Get-ElementValue $targetTextBox
$fileRejectionClipboard = "$ClipboardSentinel File rejected"
Prepare-Target -Root $secondaryTargetRoot -TextBox $secondaryTargetTextBox
[System.Windows.Forms.Clipboard]::SetText($fileRejectionClipboard)
Activate-PressInsert
[System.Windows.Forms.SendKeys]::SendWait("e2e-file")
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Wait-Until "the secondary target to observe and reject the CF_HDROP paste" {
    $secondaryTargetRoot.Current.Name.EndsWith("[file rejected]", [StringComparison]::Ordinal)
} | Out-Null
Assert-Insertion "Quick Insert file rejected by target" "" $fileRejectionClipboard `
    -Root $secondaryTargetRoot -TextBox $secondaryTargetTextBox
if ((Get-ElementValue $targetTextBox) -ne $primaryFileRejectionSnapshot) {
    throw "Target A changed while target B rejected the file paste"
}

$directInsertCases = @(
    @{ Prefix = "*-"; Expression = $secondRapidId; ExpectedText = $SecondContentText },
    @{ Prefix = "--"; Expression = "OUTRO_2"; ExpectedText = $SecondContentText },
    @{ Prefix = "=-"; Expression = $aliasExpression; ExpectedText = $aliasExpectedText }
)
foreach ($directInsertCase in $directInsertCases) {
    $prefix = $directInsertCase.Prefix
    $directClipboard = "$ClipboardSentinel Direct Insert $prefix"
    Prepare-Target
    [System.Windows.Forms.Clipboard]::SetText($directClipboard)
    Start-Sleep -Milliseconds 150
    [System.Windows.Forms.SendKeys]::SendWait("$prefix$($directInsertCase.Expression){ENTER}")
    Assert-Insertion "Direct Insert $prefix" $directInsertCase.ExpectedText $directClipboard
}

Remove-Item -LiteralPath $FileFixturePath -Force
$missingFileClipboard = "$ClipboardSentinel Missing file"
Prepare-Target
[System.Windows.Forms.Clipboard]::SetText($missingFileClipboard)
Activate-PressInsert
[System.Windows.Forms.SendKeys]::SendWait("e2e-file")
Start-Sleep -Milliseconds 300
[System.Windows.Forms.SendKeys]::SendWait("{ENTER}")
Assert-Insertion "Quick Insert missing file skipped" "" $missingFileClipboard

Write-Output "Windows desktop E2E passed:"
Write-Output "- created a library and two aliased text contents through the real WebView2 window"
Write-Output "- inserted an ordered Control-click selection with Enter"
Write-Output "- inserted the ordered selection through a native middle click"
Write-Output "- inserted the ordered selection through the content menu"
Write-Output "- captured target B through the production global shortcut without the E2E target override"
Write-Output "- switched target focus from A to B and back to A without writing to the stale target"
Write-Output "- inserted an ordered Shift+Down multi-selection with Enter"
Write-Output "- previewed and inserted a case-insensitive mixed Rapid Alias expression"
Write-Output "- inserted single and mixed text/file Quick expressions through the native CF_HDROP clipboard"
Write-Output "- completed safely when the active target rejected a CF_HDROP paste"
Write-Output "- skipped a content record whose referenced file was removed before insertion"
Write-Output "- executed numeric, Rapid Alias, and mixed Direct Insert expressions through all three prefixes"
Write-Output "- restored target focus and preserved the original text clipboard after every insertion"
