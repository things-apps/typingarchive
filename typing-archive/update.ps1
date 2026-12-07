<#
  Typing Archive updater (Windows PowerShell 5.1+).

  Downloads the newest files from GitHub and copies them over this folder.
  Chrome applies the new code after "Reload extension" in the control panel,
  or after restarting the browser.

  Usage:
    powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1
    powershell -NoProfile -ExecutionPolicy Bypass -File .\update.ps1 -Quiet
#>
param(
  [string]$Repo = 'things-apps/typingarchive',
  [string]$Branch = 'main',
  [string]$SubPath = 'typing-archive',
  [switch]$Quiet
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Target = $PSScriptRoot
$LogFile = Join-Path $env:TEMP 'typingarchive-update.log'

function Write-Log {
  param([string]$Message)
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Message
  try { Add-Content -Path $LogFile -Value $line -Encoding UTF8 } catch { }
  if (-not $Quiet) { Write-Host $Message }
}

function Parse-Version {
  param([string]$Value)
  if ($Value -match '(\d+(\.\d+){0,3})') { return [version]$matches[1] }
  throw "Cannot parse version '$Value'."
}

try {
  $base = "https://raw.githubusercontent.com/$Repo/$Branch"
  $manifestUrl = if ($SubPath) { "$base/$SubPath/manifest.json" } else { "$base/manifest.json" }

  $headers = @{ 'User-Agent' = 'TypingArchive-Updater' }
  $remote = Invoke-RestMethod -Uri $manifestUrl -Headers $headers -TimeoutSec 30

  $localManifestPath = Join-Path $Target 'manifest.json'
  if (-not (Test-Path $localManifestPath)) { throw "manifest.json not found in $Target" }

  $local = Get-Content $localManifestPath -Raw | ConvertFrom-Json
  $remoteVersion = Parse-Version ([string]$remote.version)
  $localVersion = Parse-Version ([string]$local.version)

  if ($remoteVersion -le $localVersion) {
    Write-Log "Already up to date ($localVersion)."
    exit 0
  }

  Write-Log "Updating $localVersion -> $remoteVersion ..."

  $zip = Join-Path $env:TEMP ('typingarchive-{0}.zip' -f $remoteVersion)
  Invoke-WebRequest -Uri "https://github.com/$Repo/archive/refs/heads/$Branch.zip" `
    -OutFile $zip -UseBasicParsing -TimeoutSec 180

  $work = Join-Path $env:TEMP 'typingarchive-extract'
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $work -Force

  $root = Get-ChildItem $work -Directory | Select-Object -First 1
  if (-not $root) { throw 'Downloaded archive is empty.' }

  $source = if ($SubPath) { Join-Path $root.FullName $SubPath } else { $root.FullName }
  if (-not (Test-Path (Join-Path $source 'manifest.json'))) {
    throw "manifest.json not found under $source"
  }

  # Never overwrite the updater scripts that may be running.
  $keep = @('update.ps1', 'install-autoupdate.ps1', '.git')
  Get-ChildItem $source -Force | Where-Object { $keep -notcontains $_.Name } | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $Target -Recurse -Force
  }

  $newLocal = Get-Content $localManifestPath -Raw | ConvertFrom-Json
  Write-Log "Updated to $($newLocal.version). Reload the extension (chrome://extensions) or restart Chrome."

  Remove-Item $zip -Force -ErrorAction SilentlyContinue
  Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
  exit 0
}
catch {
  Write-Log "Update failed: $($_.Exception.Message)"
  if (-not $Quiet) { throw }
  exit 1
}
