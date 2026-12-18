# VoiceLink installer for Windows 10/11. Run in PowerShell as administrator, from the voicelink folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1            (add -Captions for speech-to-text)
# Re-run any time to update or repair.
param([switch]$Captions, [switch]$NoService, [int]$Port = 3051)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Say($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Winget($id) { winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Null; Refresh-Path }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Run PowerShell as administrator (right-click > Run as administrator), then run this again.' -ForegroundColor Red; exit 1 }
if (-not (Has winget)) { Write-Host 'winget is missing. Install "App Installer" from the Microsoft Store, then run this again.' -ForegroundColor Red; exit 1 }

Say 'Checking Node.js (needs 22.9+)'
$ok = (Has node) -and ((node -e "const [a,b]=process.versions.node.split('.').map(Number);console.log(a>22||(a==22&&b>=9))") -eq 'true')
if (-not $ok) { Winget 'OpenJS.NodeJS.LTS' }
node -v

Say 'Checking ffmpeg'
if (-not (Has ffmpeg)) { Winget 'Gyan.FFmpeg' }

Say 'Installing/updating yt-dlp (YouTube music)'
if (Has yt-dlp) { yt-dlp -U -q 2>$null } else { Winget 'yt-dlp.yt-dlp' }

if ($Captions) {
  Say 'Speech-to-text (Python + faster-whisper)'
  if (-not (Has python)) { Winget 'Python.Python.3.12' }
  python -m pip install --upgrade --quiet faster-whisper
}

Say 'Installing npm packages'
npm install --omit=dev --no-audit --no-fund
if ($LASTEXITCODE) { throw 'npm install failed' }

Say 'HTTPS certificate'
npm run -s cert
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# The background task may not see this session's PATH, so save full paths and the port in .env.
function Set-Env($k, $v) { $l = @(Get-Content .env | Where-Object { $_ -notmatch "^$k=" }); Set-Content .env ($l + "$k=$v") }
Set-Env PORT $Port
Set-Env FFMPEG (Get-Command ffmpeg).Source
if (Has yt-dlp) { Set-Env YTDLP (Get-Command yt-dlp).Source }
if ($Captions) { Set-Env PYTHON (Get-Command python).Source }

Say "Opening port $Port for private networks"
Get-NetFirewallRule -DisplayName 'VoiceLink' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'VoiceLink' -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow | Out-Null

if ($NoService) { Say 'Done. Start it with: npm start'; exit 0 }

Say 'Background task (starts with Windows)'
$node = (Get-Command node).Source
$act = New-ScheduledTaskAction -Execute $node -Argument '--env-file-if-exists=.env server\index.js' -WorkingDirectory $PSScriptRoot
$trg = New-ScheduledTaskTrigger -AtStartup
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
Stop-ScheduledTask -TaskName VoiceLink -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $node -and (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.Id)").CommandLine -like '*server\index.js*' } | Stop-Process -Force
Register-ScheduledTask -TaskName VoiceLink -Action $act -Trigger $trg -Settings $set -Principal $who -Force | Out-Null
Start-ScheduledTask -TaskName VoiceLink
Start-Sleep 4
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | Select-Object -First 1).IPAddress
$up = Test-NetConnection 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue
if ($up) { Say "Done! Open https://localhost:$Port on this PC or https://${ip}:$Port on other devices" }
else { Write-Host "VoiceLink did not start. Run 'npm start' in this folder to see the error." -ForegroundColor Red; exit 1 }
Write-Host 'Manage: Start-ScheduledTask VoiceLink | Stop-ScheduledTask VoiceLink   Logs: stop the task, then run npm start'
