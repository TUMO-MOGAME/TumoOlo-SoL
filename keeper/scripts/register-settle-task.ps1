# Registers the "Nearcast settle (devnet)" Windows scheduled task: settle-hourly.ps1 every hour from
# Fri 4 Dec 2026 00:00 UTC (02:00 SAST) for 17 days (to 21 Dec), which covers the last markets (15 Dec) through their 3-day
# fallback window. Runs as the logged-on user (the \\wsl.localhost key paths need the user's WSL session).
#
#   powershell -NoProfile -ExecutionPolicy Bypass -File keeper\scripts\register-settle-task.ps1 [-Disabled]
#   Unregister-ScheduledTask -TaskName "Nearcast settle (devnet)" -Confirm:$false     # to remove it
param([switch]$Disabled)

$name = "Nearcast settle (devnet)"
$script = Join-Path $PSScriptRoot "settle-hourly.ps1"
$startUtc = [datetime]::SpecifyKind([datetime]"2026-12-04T00:00:00", [DateTimeKind]::Utc)

$action = New-ScheduledTaskAction -Execute "powershell.exe" `
  -Argument "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Once -At $startUtc.ToLocalTime() `
  -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Days 17)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -WakeToRun `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 50) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited

$task = Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
  -Description "Nearcast keeper: settles devnet markets hourly (keeper\src\settle.ts). Keys stay in WSL." -Force
if ($Disabled) { $task = Disable-ScheduledTask -TaskName $name }
$task | Select-Object TaskName, State
