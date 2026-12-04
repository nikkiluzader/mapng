# Started by Windows Task Scheduler ("MapNG planet nightly", 01:00 daily, wakes the PC): runs the nightly planet tile
# update in WSL (scripts/planet/nightly.py through ~/osm-planet/live/run-nightly.sh) and keeps Windows from going to
# sleep until it ends. Installed copy: %USERPROFILE%\mapng-planet\nightly.ps1 (scripts/planet/windows/install.ps1).
$sig = '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint esFlags);'
$power = Add-Type -MemberDefinition $sig -Name Power -Namespace MapNGPlanet -PassThru
# ES_CONTINUOUS | ES_SYSTEM_REQUIRED: no sleep while this runs (the screen may still turn off)
$power::SetThreadExecutionState([uint32]"0x80000001") | Out-Null
try {
    & wsl.exe -d Ubuntu -u nikluz -- bash -lc '~/osm-planet/live/run-nightly.sh'
} finally {
    $power::SetThreadExecutionState([uint32]"0x80000000") | Out-Null
}
