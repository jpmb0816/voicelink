# VoiceLink installer for Windows 10/11. Run in PowerShell as administrator, from the voicelink folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1            (add -Captions for clip transcription)
# Re-run any time to update or repair. -Uninstall removes the background task and firewall rule (keeps data\).
param([Alias('Transcribe')][switch]$Captions, [switch]$NoService, [switch]$Uninstall, [int]$Port = 3051)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Say($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Winget($id) { winget install --id $id -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Null; Refresh-Path }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Host 'Run PowerShell as administrator (right-click > Run as administrator), then run this again.' -ForegroundColor Red; exit 1 }
function Stop-VoiceLink { Stop-ScheduledTask -TaskName VoiceLink -ErrorAction SilentlyContinue
  # Also stop a copy left from an older install (it ran server\index.js directly). Stopping run.js makes the server save and exit.
  $n = (Get-Command node -ErrorAction SilentlyContinue).Source
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $n -and $_.CommandLine -match '(scripts|server)\\(run|index)\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep 2 }
if ($Uninstall) {
  Stop-VoiceLink
  Unregister-ScheduledTask -TaskName VoiceLink -Confirm:$false -ErrorAction SilentlyContinue
  Get-NetFirewallRule -DisplayName 'VoiceLink' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
  Say 'Removed the VoiceLink task and firewall rule. Your data\ folder, certs\ and .env are kept; delete the folder to remove everything.'; exit 0
}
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
  # 'python' may be only the Microsoft Store shortcut, which does nothing: check that it really runs.
  $py = { try { (& python -c "print('ok')" 2>$null) -eq 'ok' } catch { $false } }
  if (-not (& $py)) { Winget 'Python.Python.3.12' }
  if (-not (& $py)) { throw 'Python did not install. Install Python 3.12 from python.org (tick "Add to PATH"), then run this again.' }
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
# scripts\run.js restarts VoiceLink if it stops (also after a backup restore) and writes data\voicelink.log.
$act = New-ScheduledTaskAction -Execute $node -Argument 'scripts\run.js' -WorkingDirectory $PSScriptRoot
$trg = New-ScheduledTaskTrigger -AtStartup
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
Stop-VoiceLink
Register-ScheduledTask -TaskName VoiceLink -Action $act -Trigger $trg -Settings $set -Principal $who -Force | Out-Null
Start-ScheduledTask -TaskName VoiceLink
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | Select-Object -First 1).IPAddress
$up = $false; for ($i = 0; $i -lt 15 -and -not $up; $i++) { Start-Sleep 2; $up = Test-NetConnection 127.0.0.1 -Port $Port -InformationLevel Quiet -WarningAction SilentlyContinue }
if ($up) { Say "Done! Open https://localhost:$Port on this PC or https://${ip}:$Port on other devices" }
else { Write-Host "VoiceLink did not start. See data\voicelink.log, or stop the task and run 'npm start' here to see the error." -ForegroundColor Red; exit 1 }
Write-Host 'Manage: Start-ScheduledTask VoiceLink | Stop-ScheduledTask VoiceLink   Logs: Get-Content data\voicelink.log -Wait -Tail 50'
