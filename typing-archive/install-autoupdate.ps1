<#
  Registers a Windows scheduled task that runs update.ps1 every few hours.

  Install:  powershell -NoProfile -ExecutionPolicy Bypass -File .\install-autoupdate.ps1
  Run now:  Start-ScheduledTask -TaskName TypingArchiveUpdate
  Remove:   Unregister-ScheduledTask -TaskName TypingArchiveUpdate -Confirm:$false

  The task only downloads files. Chrome still needs a reload (control panel
  button) or a browser restart before the new code is running.
#>
param(
  [string]$Repo = 'things-apps/typingarchive',
  [string]$Branch = 'main',
  [string]$SubPath = 'typing-archive',
  [int]$EveryHours = 6
)

$ErrorActionPreference = 'Stop'
$TaskName = 'TypingArchiveUpdate'
$updater = Join-Path $PSScriptRoot 'update.ps1'

if (-not (Test-Path $updater)) {
  throw "update.ps1 was not found next to this script ($PSScriptRoot)."
}
if ($EveryHours -lt 1 -or $EveryHours -gt 24) {
  throw 'EveryHours must be between 1 and 24.'
}

$arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{0}" -Quiet -Repo "{1}" -Branch "{2}" -SubPath "{3}"' -f $updater, $Repo, $Branch, $SubPath
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments

# Daily anchor plus a repetition window: keeps running every N hours.
$trigger = New-ScheduledTaskTrigger -Daily -At '00:05'
$repeat = New-ScheduledTaskTrigger -Once -At '00:05' `
  -RepetitionInterval (New-TimeSpan -Hours $EveryHours) `
  -RepetitionDuration (New-TimeSpan -Days 1)
$trigger.Repetition = $repeat.Repetition

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -Description 'Updates the Typing Archive browser extension from GitHub.' `
    -Force | Out-Null
}
catch {
  throw "Could not register the task. Try running this script from an elevated (Administrator) PowerShell. $($_.Exception.Message)"
}

Write-Host "Scheduled task '$TaskName' installed: every $EveryHours hour(s)."
Write-Host "Run it now:  Start-ScheduledTask -TaskName $TaskName"
Write-Host "Remove it:   Unregister-ScheduledTask -TaskName $TaskName -Confirm:`$false"
