# VoiceLink uninstaller for Windows. Easiest: double-click uninstall.cmd (or Settings > Apps > VoiceLink > Uninstall).
#   powershell -ExecutionPolicy Bypass -File .\uninstall.ps1 [-RemoveData] [-Yes]
# Removes the background task, firewall rule, shortcuts and the Apps list entry. Your data (accounts, bots, sounds,
# clips), certificate and .env are kept unless you choose to delete them. Node.js, ffmpeg and yt-dlp stay installed.
param([switch]$RemoveData, [switch]$Yes)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Say($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Run this as administrator: double-click uninstall.cmd.' -ForegroundColor Red; exit 1 }
if (-not $Yes) { if ((Read-Host 'Remove VoiceLink from this PC? (y/n)') -notmatch '^y') { Write-Host 'Nothing changed.'; exit 0 } }

Say 'Stopping VoiceLink'
& "$PSScriptRoot\scripts\tray.ps1" -Quit
. "$PSScriptRoot\scripts\stop.ps1"
Unregister-ScheduledTask -TaskName VoiceLink -Confirm:$false -ErrorAction SilentlyContinue
Say 'Removing firewall rule, shortcuts and Apps list entry'
Get-NetFirewallRule -DisplayName 'VoiceLink' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
Remove-Item (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'VoiceLink') -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'VoiceLink.url'), (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'VoiceLink.lnk'), "$PSScriptRoot\VoiceLink.exe", (Join-Path ([Environment]::GetFolderPath('Startup')) 'VoiceLink.url'), (Join-Path ([Environment]::GetFolderPath('Startup')) 'VoiceLink tray.lnk'), "$PSScriptRoot\VoiceLink.url" -Force -ErrorAction SilentlyContinue
Remove-Item 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\VoiceLink' -Recurse -Force -ErrorAction SilentlyContinue

if (-not $RemoveData -and -not $Yes) { $RemoveData = (Read-Host 'Also delete your data (accounts, bots, sounds, clips, settings)? This cannot be undone. Make a backup first (Admin > Backup). (y/n)') -match '^y' }
if ($RemoveData) {
  Say 'Deleting data, certificate and settings'
  Remove-Item data, certs, .env -Recurse -Force -ErrorAction SilentlyContinue
  Remove-Item (Join-Path $env:APPDATA 'VoiceLink\tray.json') -Force -ErrorAction SilentlyContinue
  Write-Host 'Data deleted.'
} else { Write-Host "Kept: $PSScriptRoot\data, certs and .env. Run install.cmd again to bring VoiceLink back with everything as it was." }
Say "VoiceLink is uninstalled. You can now delete the folder $PSScriptRoot."
