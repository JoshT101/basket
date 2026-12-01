# Sets up the daily Windows task that runs tools/coles-pc.ps1.
# Runs at 6:30 pm, or as soon as the PC is next on if it was off then. Only while you're logged in,
# so it needs no password. Remove it any time with:
#   Unregister-ScheduledTask -TaskName 'Basket Coles prices' -Confirm:$false
$script = Join-Path $PSScriptRoot 'coles-pc.ps1'
$action = New-ScheduledTaskAction -Execute 'powershell.exe' `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`""
$trigger = New-ScheduledTaskTrigger -Daily -At '18:30'
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Hours 2) -DontStopIfGoingOnBatteries -AllowStartIfOnBatteries
Register-ScheduledTask -TaskName 'Basket Coles prices' -Action $action -Trigger $trigger -Settings $settings `
  -Description 'Fetches Coles prices for the Basket app and uploads them for the daily GitHub run.' -Force | Out-Null
Write-Output "Task 'Basket Coles prices' set up: daily at 6:30 pm, or when the PC is next on."
