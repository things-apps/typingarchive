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
  # Accept tags such as V1.4.0, v1/4/0 and 1.4.0-beta.
  $clean = ([string]$Value).Trim() -replace '^[vV]', ''
  $clean = $clean -replace '/', '.'
  if ($clean -match '(\d+(\.\d+){0,3})') {
    $version = $matches[1]
    if ($version -notmatch '\.') { $version = "$version.0" }
    return [version]$version
  }
  throw "Cannot parse version '$Value'."
}

try {
  $apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
  $headers = @{
    'User-Agent' = 'TypingArchive-Updater'
    'Accept' = 'application/vnd.github+json'
  }

  $localManifestPath = Join-Path $Target 'manifest.json'
  if (-not (Test-Path $localManifestPath)) { throw "manifest.json not found in $Target" }

  $local = Get-Content $localManifestPath -Raw | ConvertFrom-Json
  $localVersion = Parse-Version ([string]$local.version)

  # Primary source: the latest published, non-prerelease GitHub release.
  # Fallback: manifest.json on the branch (no release yet, or API limited).
  $remoteVersion = $null
  $downloadUrl = $null

  try {
    $release = Invoke-RestMethod -Uri $apiUrl -Headers $headers -TimeoutSec 30
    $tag = [string]$release.tag_name
    $remoteVersion = Parse-Version $tag
    $asset = @($release.assets) |
      Where-Object { $_ -and $_.name -match '\.zip$' } |
      Select-Object -First 1
    if ($asset) { $downloadUrl = [string]$asset.browser_download_url }
    Write-Log "Latest release: $tag."
  } catch {
    Write-Log "Release lookup failed ($($_.Exception.Message)); falling back to manifest."
  }

  if (-not $remoteVersion) {
    $base = "https://raw.githubusercontent.com/$Repo/$Branch"
    $manifestUrl = if ($SubPath) { "$base/$SubPath/manifest.json" } else { "$base/manifest.json" }
    $remote = Invoke-RestMethod -Uri $manifestUrl -Headers @{ 'User-Agent' = 'TypingArchive-Updater' } -TimeoutSec 30
    $remoteVersion = Parse-Version ([string]$remote.version)
  }

  if ($remoteVersion -le $localVersion) {
    Write-Log "Already up to date ($localVersion)."
    exit 0
  }

  Write-Log "Updating $localVersion -> $remoteVersion ..."

  $zip = Join-Path $env:TEMP ('typingarchive-{0}.zip' -f $remoteVersion)
  if ($downloadUrl) {
    # Use the release asset URL as returned by the API: tags may contain
    # characters (e.g. slashes) that must not be rebuilt by hand.
    Invoke-WebRequest -Uri $downloadUrl -OutFile $zip -UseBasicParsing -TimeoutSec 180
  } else {
    Invoke-WebRequest -Uri "https://github.com/$Repo/archive/refs/heads/$Branch.zip" `
      -OutFile $zip -UseBasicParsing -TimeoutSec 180
  }

  $work = Join-Path $env:TEMP 'typingarchive-extract'
  if (Test-Path $work) { Remove-Item $work -Recurse -Force }
  Expand-Archive -Path $zip -DestinationPath $work -Force

  # Release assets and branch archives can nest the extension differently, so
  # locate manifest.json instead of assuming a fixed folder.
  $manifestFile = Get-ChildItem -Path $work -Filter 'manifest.json' -Recurse -File |
    Select-Object -First 1
  if (-not $manifestFile) { throw 'Downloaded archive contains no manifest.json.' }

  $source = $manifestFile.Directory.FullName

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
