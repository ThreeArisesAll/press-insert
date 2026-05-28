Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

function Invoke-TimedCommand {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Name,
    [Parameter(Mandatory = $true)]
    [scriptblock]$Command
  )

  Write-Host ">>> Running: $Name"
  $elapsed = Measure-Command { & $Command }
  $seconds = [Math]::Round($elapsed.TotalSeconds, 2)
  Write-Host "<<< Done: $Name (${seconds}s)"
  return [pscustomobject]@{
    Name = $Name
    Seconds = $seconds
  }
}

$results = @()

$results += Invoke-TimedCommand -Name "npm run build" -Command { npm run build | Out-Null }
$results += Invoke-TimedCommand -Name "npx vitest run" -Command { npx vitest run | Out-Null }
$results += Invoke-TimedCommand -Name "cargo check --manifest-path src-tauri/Cargo.toml" -Command { cargo check --manifest-path src-tauri/Cargo.toml | Out-Null }
$results += Invoke-TimedCommand -Name "cargo test --manifest-path src-tauri/Cargo.toml" -Command { cargo test --manifest-path src-tauri/Cargo.toml | Out-Null }

Write-Host ""
Write-Host "=== PERF SMOKE SUMMARY ==="
$results | ForEach-Object {
  Write-Host ("{0}: {1}s" -f $_.Name, $_.Seconds)
}

$total = [Math]::Round(($results | Measure-Object -Property Seconds -Sum).Sum, 2)
Write-Host ("Total: {0}s" -f $total)

