# Hourly settle run for the "Nearcast settle (devnet)" scheduled task on Tumo's PC.
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File keeper\scripts\settle-hourly.ps1 [-DryRun]
#
# Node runs on Windows (WSL has no Node); both keys stay in the WSL throwaway HOME and are read from there through
# \\wsl.localhost, so no key ever leaves this PC or enters the repo. Devnet only: settle.ts checks the genesis hash.
# Each run appends to a dated log under %LOCALAPPDATA%\nearcast\logs (outside the repo). The settled-<date>.json
# evidence files land in keeper\out as usual; commit them in a normal session.
param([switch]$DryRun)

$ErrorActionPreference = "Stop"
$keeper = Split-Path -Parent $PSScriptRoot
$wslHome = "\\wsl.localhost\Ubuntu\home\tumo\nearcast-home"
$logDir = Join-Path $env:LOCALAPPDATA "nearcast\logs"
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir ("settle-" + (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd") + ".log")

$env:WALLET = "$wslHome\.config\solana\id.json"
$env:ATTESTER = "$wslHome\keys\attester.json"
$node = (Get-Command node).Source
$nodeArgs = @("src/settle.ts")
if ($DryRun) { $nodeArgs += "--dry-run" }

"=== " + (Get-Date).ToUniversalTime().ToString("u") + " settle" + $(if ($DryRun) { " --dry-run" } else { "" }) | Add-Content $log
Push-Location $keeper
try {
  # Keep only the summary lines and real actions; the 'wait' lines repeat every hour.
  $ErrorActionPreference = "Continue"
  & $node @nodeArgs 2>&1 | ForEach-Object { "$_" } | Where-Object { $_ -notmatch "^\s+wait\s" -and $_ -notmatch "bigint: Failed" } | Add-Content $log
  $code = $LASTEXITCODE
} finally {
  Pop-Location
}
"exit $code" | Add-Content $log
exit $code
