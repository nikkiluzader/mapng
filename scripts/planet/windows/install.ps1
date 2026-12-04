# Installs the nightly planet update's scheduled task for the signed-in user (no admin rights needed).
#   powershell -ExecutionPolicy Bypass -File install.ps1 [-At 01:00]
param([string]$At = "01:00")
$dir = Join-Path $env:USERPROFILE "mapng-planet"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
if ((Resolve-Path $PSScriptRoot).Path -ne (Resolve-Path $dir).Path) {
    Copy-Item -Force (Join-Path $PSScriptRoot "nightly.ps1") (Join-Path $dir "nightly.ps1")
}
$action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dir\nightly.ps1`""
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 20) -MultipleInstances IgnoreNew
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName "MapNG planet nightly" -Action $action -Trigger $trigger -Settings $settings `
    -Principal $principal -Description "MapNG: nightly update of the OSM planet tiles (scripts/planet/nightly.py)" -Force |
    Select-Object TaskName, State
