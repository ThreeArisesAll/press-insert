<#
.SYNOPSIS
    Reusable standalone WinForms insertion target fixture for PressInsert Windows native E2E tests.

.DESCRIPTION
    Launches an independent native WinForms window containing a FileAwareTextBox:
    - Target A (default): accepts plain text pastes and CF_HDROP file-drop pastes
      (records canonical file paths as "FILE:<fullPath>").
    - Target B (-RejectFiles): accepts plain text pastes and deliberately rejects
      CF_HDROP file-drop pastes while updating the window title with "[FILE_REJECTED]"
      and leaving the text box untouched.

    Writes real HWND + PID metadata to -StateFile (or $env:PRESSINSERT_E2E_TARGET_STATE_FILE)
    and supports deterministic control commands via -ControlFile:
      - clear
      - activate
      - snapshot:<jsonPath>
      - exit
#>
param(
    [string]$WindowTitle = "PressInsert E2E Target A",
    [switch]$RejectFiles,
    [string]$StateFile = "",
    [string]$ControlFile = "",
    [int]$PositionX = -1,
    [int]$PositionY = -1,
    [int]$Width = 720,
    [int]$Height = 420
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($StateFile) -and -not [string]::IsNullOrWhiteSpace($env:PRESSINSERT_E2E_TARGET_STATE_FILE)) {
    $StateFile = $env:PRESSINSERT_E2E_TARGET_STATE_FILE
}

# Enable PerMonitorV2 DPI awareness BEFORE loading System.Windows.Forms / System.Drawing so target
# window sizing, positioning, and HWND bounds stay crisp and consistent on 4K HiDPI desktops.
if (-not ("PressInsertE2E.TargetDpiBootstrap" -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

namespace PressInsertE2E
{
    public static class TargetDpiBootstrap
    {
        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        public static void EnablePerMonitorDpiV2()
        {
            try
            {
                if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
                {
                    SetProcessDpiAwarenessContext(new IntPtr(-3));
                }
            }
            catch
            {
                // Ignore if already configured or running on older host.
            }
        }
    }
}
"@
}
[PressInsertE2E.TargetDpiBootstrap]::EnablePerMonitorDpiV2()

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

if (-not ("PressInsertE2E.FileAwareTextBox" -as [type])) {
    Add-Type -ReferencedAssemblies @("System.Windows.Forms", "System.Drawing") -TypeDefinition @"
using System;
using System.Collections.Specialized;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

namespace PressInsertE2E
{
    public sealed class FileAwareTextBox : TextBox
    {
        private const int WmPaste = 0x0302;

        public bool RejectFiles { get; set; }
        public int FileRejectedCount { get; private set; }
        public event EventHandler FilePasteRejected;

        public void ResetCounters()
        {
            FileRejectedCount = 0;
        }

        private static bool TryReadClipboardFileDropList(out bool hasFiles, out StringCollection paths)
        {
            hasFiles = false;
            paths = null;
            for (var attempt = 0; attempt < 12; attempt++)
            {
                try
                {
                    if (!Clipboard.ContainsFileDropList())
                    {
                        hasFiles = false;
                        return true;
                    }

                    paths = Clipboard.GetFileDropList();
                    hasFiles = (paths != null && paths.Count > 0);
                    return true;
                }
                catch (ExternalException)
                {
                    Thread.Sleep(15);
                }
            }
            return false;
        }

        private bool HandleFileDropPaste()
        {
            bool hasFiles;
            StringCollection paths;
            if (!TryReadClipboardFileDropList(out hasFiles, out paths) || !hasFiles)
            {
                return false;
            }

            if (RejectFiles)
            {
                FileRejectedCount++;
                var handler = FilePasteRejected;
                if (handler != null)
                {
                    handler(this, EventArgs.Empty);
                }
                return true;
            }

            var canonical = new string[paths.Count];
            for (var i = 0; i < paths.Count; i++)
            {
                var p = paths[i] ?? string.Empty;
                try
                {
                    canonical[i] = string.IsNullOrWhiteSpace(p) ? p : Path.GetFullPath(p);
                }
                catch
                {
                    canonical[i] = p;
                }
            }

            SelectedText = "FILE:" + string.Join(Environment.NewLine, canonical);
            return true;
        }

        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == (Keys.Control | Keys.V) || keyData == (Keys.Control | Keys.Shift | Keys.V))
            {
                if (HandleFileDropPaste())
                {
                    return true;
                }
            }

            return base.ProcessCmdKey(ref msg, keyData);
        }

        protected override void WndProc(ref Message message)
        {
            if (message.Msg == WmPaste && HandleFileDropPaste())
            {
                return;
            }

            base.WndProc(ref message);
        }
    }

    public static class NativeFocus
    {
        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("imm32.dll")]
        private static extern IntPtr ImmAssociateContext(IntPtr hWnd, IntPtr hIMC);

        public static void DisableIme(IntPtr hWnd)
        {
            if (hWnd == IntPtr.Zero) return;
            try
            {
                ImmAssociateContext(hWnd, IntPtr.Zero);
            }
            catch
            {
                // Ignore if imm32 is unavailable.
            }
        }
    }
}
"@
}

function Write-JsonAtomic {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][hashtable]$Data
    )

    $dir = Split-Path -Parent $Path
    if (-not [string]::IsNullOrWhiteSpace($dir) -and -not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }

    $json = $Data | ConvertTo-Json -Compress
    $tmp = "$Path.tmp-$([Guid]::NewGuid().ToString('N'))"
    [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    if (Test-Path $Path) {
        Remove-Item -Path $Path -Force -ErrorAction SilentlyContinue
    }
    Move-Item -Path $tmp -Destination $Path -Force
}

$form = New-Object System.Windows.Forms.Form
$form.Text = $WindowTitle
$form.ImeMode = [System.Windows.Forms.ImeMode]::Disable
$form.Width = $Width
$form.Height = $Height
if ($PositionX -ge 0 -and $PositionY -ge 0) {
    $form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
    $form.Location = New-Object System.Drawing.Point($PositionX, $PositionY)
} else {
    $form.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
}

$textBox = New-Object PressInsertE2E.FileAwareTextBox
$textBox.RejectFiles = $RejectFiles.IsPresent
$textBox.Name = "desktop-e2e-insertion-target"
$textBox.AccessibleName = "PressInsert insertion target"
$textBox.Multiline = $true
$textBox.AcceptsReturn = $false
$textBox.ImeMode = [System.Windows.Forms.ImeMode]::Disable
$textBox.ScrollBars = [System.Windows.Forms.ScrollBars]::Vertical
$textBox.Dock = [System.Windows.Forms.DockStyle]::Fill
$textBox.Font = New-Object System.Drawing.Font("Segoe UI", 12)
$textBox.add_FilePasteRejected({
    $form.Text = "$WindowTitle [FILE_REJECTED]"
})

$form.Controls.Add($textBox)

$writeState = {
    if (-not [string]::IsNullOrWhiteSpace($StateFile)) {
        $hwndInt = $form.Handle.ToInt64()
        $focusInt = $textBox.Handle.ToInt64()
        Write-JsonAtomic -Path $StateFile -Data @{
            hwnd        = ("0x{0:X}" -f $hwndInt)
            hwndInt     = $hwndInt
            focusHwnd   = ("0x{0:X}" -f $focusInt)
            pid         = $PID
            title       = $form.Text
            rejectFiles = $RejectFiles.IsPresent
        }
    }
}

$form.Add_Shown({
    [PressInsertE2E.NativeFocus]::DisableIme($form.Handle)
    [PressInsertE2E.NativeFocus]::DisableIme($textBox.Handle)
    [PressInsertE2E.NativeFocus]::BringWindowToTop($form.Handle) | Out-Null
    [PressInsertE2E.NativeFocus]::SetForegroundWindow($form.Handle) | Out-Null
    $form.Activate()
    $textBox.Focus() | Out-Null
    & $writeState
})

$form.Add_Activated({
    # Whenever PressInsert restores focus to this target window via SetForegroundWindow,
    # ensure IME stays disabled and the Win32 Edit control immediately owns keyboard focus.
    [PressInsertE2E.NativeFocus]::DisableIme($form.Handle)
    [PressInsertE2E.NativeFocus]::DisableIme($textBox.Handle)
    if (-not $textBox.Focused) {
        $textBox.Focus() | Out-Null
    }
})

$timer = $null
if (-not [string]::IsNullOrWhiteSpace($ControlFile)) {
    $timer = New-Object System.Windows.Forms.Timer
    $timer.Interval = 50
    $timer.Add_Tick({
        if (-not (Test-Path $ControlFile)) {
            return
        }

        $command = ""
        try {
            $command = ([System.IO.File]::ReadAllText($ControlFile)).Trim()
            Remove-Item -Path $ControlFile -Force -ErrorAction SilentlyContinue
        } catch {
            return
        }

        if ([string]::IsNullOrWhiteSpace($command)) {
            return
        }

        if ($command -eq "clear") {
            $textBox.Clear()
            $textBox.SelectionStart = 0
            $textBox.SelectionLength = 0
            $textBox.ResetCounters()
            $form.Text = $WindowTitle
            & $writeState
        } elseif ($command -eq "activate") {
            [PressInsertE2E.NativeFocus]::BringWindowToTop($form.Handle) | Out-Null
            [PressInsertE2E.NativeFocus]::SetForegroundWindow($form.Handle) | Out-Null
            $form.Activate()
            $textBox.Focus() | Out-Null
            $textBox.SelectionStart = $textBox.TextLength
            $textBox.SelectionLength = 0
            & $writeState
        } elseif ($command.StartsWith("snapshot:")) {
            $outPath = $command.Substring("snapshot:".Length).Trim()
            if (-not [string]::IsNullOrWhiteSpace($outPath)) {
                $hwndInt = $form.Handle.ToInt64()
                Write-JsonAtomic -Path $outPath -Data @{
                    hwnd              = ("0x{0:X}" -f $hwndInt)
                    hwndInt           = $hwndInt
                    pid               = $PID
                    title             = $form.Text
                    text              = $textBox.Text
                    fileRejectedCount = $textBox.FileRejectedCount
                    rejectFiles       = $RejectFiles.IsPresent
                }
            }
        } elseif ($command -eq "exit") {
            $timer.Stop()
            $form.Close()
        }
    })
    $timer.Start()
}

$form.Add_FormClosed({
    if ($null -ne $timer) {
        $timer.Stop()
        $timer.Dispose()
    }
})

[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::Run($form)
