# VoiceLink installer for Windows 10/11.
# Easiest: double-click install.cmd. Or in PowerShell as administrator, from the voicelink folder:
#   powershell -ExecutionPolicy Bypass -File .\install.ps1
# Options: -Port 4000  -Captions (or -Transcribe: clip transcription)  -OpenAtLogin (open the panel when you sign in)  -NoBrowser (accepted, no effect: nothing opens unless -Start)
#          -AutoStart / -NoAutoStart (start the server when Windows starts, or not; a repair keeps the choice)  -Start (start the server, tray and panel at the end, like VoiceLink.exe)
#          -NoService (no background task)  -Uninstall (same as uninstall.ps1)
# The server starts only when you start it (tray icon > Start server), unless -AutoStart or the tray's setting says otherwise.
# Run it again when VoiceLink is already installed and it repairs: missing tools are installed, packages and
# the background task are fixed, and your settings, port, certificate and data are kept.
param([Alias('Transcribe')][switch]$Captions, [switch]$NoService, [switch]$OpenAtLogin, [switch]$Uninstall, [switch]$NoBrowser, [switch]$AutoStart, [switch]$NoAutoStart, [switch]$Start, [int]$Port = 3051)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
if ($Uninstall) { & "$PSScriptRoot\uninstall.ps1"; exit $LASTEXITCODE }
function Say($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }
function Fail($m) { Write-Host "`n$m" -ForegroundColor Red; exit 1 }
function Refresh-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') }
function Has($c) { [bool](Get-Command $c -ErrorAction SilentlyContinue) }
function Install-Pkg($id) { winget.exe install --id $id -e --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Null; Refresh-Path }
function Get-EnvValue($k) { if (Test-Path .env) { $l = Get-Content .env | Where-Object { $_ -match "^$k=" } | Select-Object -Last 1; if ($l) { return $l.Substring($k.Length + 1).Trim() } } }
function Set-EnvValue($k, $v) { $l = @(Get-Content .env | Where-Object { $_ -notmatch "^$k=" }); Set-Content .env ($l + "$k=$v") -Encoding ASCII }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Fail 'Run this as administrator: double-click install.cmd, or right-click PowerShell > Run as administrator.' }
if ($PSScriptRoot -like "$env:ProgramFiles*") { Fail 'Move the voicelink folder out of Program Files (for example to C:\VoiceLink), then run this again.' }

# Already installed? Then repair, and keep the port and settings unless told otherwise.
$task = Get-ScheduledTask -TaskName VoiceLink -ErrorAction SilentlyContinue
$repair = [bool]$task -or (Test-Path .env)
if (-not $PSBoundParameters.ContainsKey('Port') -and (Get-EnvValue PORT)) { $Port = [int](Get-EnvValue PORT) }
if ($repair) { Say "VoiceLink is already installed here: repairing (port $Port, settings and data kept)" } else { Say "Installing VoiceLink (port $Port)" }
if (-not (Has winget)) { Fail 'winget is missing. Install "App Installer" from the Microsoft Store, then run this again.' }

Say 'Node.js (needs 22.9+)'
$ok = (Has node) -and ((node -e "const [a,b]=process.versions.node.split('.').map(Number);console.log(a>22||(a==22&&b>=9))") -eq 'true')
if (-not $ok) { Install-Pkg 'OpenJS.NodeJS.LTS' }
if (-not (Has node)) { Fail 'Node.js did not install. Install Node.js 22 LTS from nodejs.org, then run this again.' }
node -v

Say 'ffmpeg'
if (-not (Has ffmpeg)) { Install-Pkg 'Gyan.FFmpeg' }
if (-not (Has ffmpeg)) { Fail 'ffmpeg did not install. Close this window, open a new one and run the installer again.' }

Say 'yt-dlp (YouTube music)'
if (Has yt-dlp) { try { yt-dlp -U -q 2>$null } catch {} } else { Install-Pkg 'yt-dlp.yt-dlp' }

if ($Captions) {
  Say 'Clip transcription (Python + faster-whisper)'
  # 'python' may be only the Microsoft Store shortcut, which does nothing: check that it really runs.
  $py = { try { (& python -c "print('ok')" 2>$null) -eq 'ok' } catch { $false } }
  if (-not (& $py)) { Install-Pkg 'Python.Python.3.12' }
  if (-not (& $py)) { Fail 'Python did not install. Install Python 3.12 from python.org (tick "Add to PATH"), then run this again.' }
  python -m pip install --upgrade --quiet faster-whisper
}

# Stop a running copy first: Windows locks files that are in use, so npm could not update them. The tray is closed
# too (it is opened again at the end) and the server stays stopped unless -Start.
& "$PSScriptRoot\scripts\tray.ps1" -Quit
. "$PSScriptRoot\scripts\stop.ps1"
Say 'npm packages'
npm install --omit=dev --no-audit --no-fund
if ($LASTEXITCODE) { Fail 'npm install failed. Check the internet connection and run this again.' }

Say 'HTTPS certificate and settings'
npm run -s cert
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
# The background task may not see this session's PATH, so save full paths and the port in .env.
Set-EnvValue PORT $Port
Set-EnvValue FFMPEG (Get-Command ffmpeg).Source
if (Has yt-dlp) { Set-EnvValue YTDLP (Get-Command yt-dlp).Source }
if ($Captions) { Set-EnvValue PYTHON (Get-Command python).Source }

Say "Firewall: port $Port for private networks"
Get-NetFirewallRule -DisplayName 'VoiceLink' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
New-NetFirewallRule -DisplayName 'VoiceLink' -Direction Inbound -Protocol TCP -LocalPort $Port -Profile Private -Action Allow | Out-Null

Say 'VoiceLink.exe (starts the server, the tray icon and the panel)'
# Built here with the C# compiler that comes with Windows (.NET Framework 4), from installer\launcher.cs.
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"; if (-not (Test-Path $csc)) { $csc = "$env:WINDIR\Microsoft.NET\Framework\v4.0.30319\csc.exe" }
$exe = "$PSScriptRoot\VoiceLink.exe"
& $csc /nologo /target:winexe /optimize "/win32icon:$PSScriptRoot\installer\icon.ico" "/out:$exe" "$PSScriptRoot\installer\launcher.cs"
if ($LASTEXITCODE -or -not (Test-Path $exe)) { Fail 'VoiceLink.exe could not be built (see the messages above). Run this again; if it keeps failing, enable .NET Framework 4 in Windows Features.' }

Say 'Shortcuts (Start menu and desktop)'
$url = "https://localhost:$Port"
$menu = Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'VoiceLink'
New-Item -ItemType Directory -Force $menu | Out-Null
$sh = New-Object -ComObject WScript.Shell
function Link($file, $target, $arguments, $desc) { $l = $sh.CreateShortcut($file); $l.TargetPath = $target; $l.Arguments = $arguments; $l.WorkingDirectory = $PSScriptRoot; $l.Description = $desc; $l.Save() }
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
Set-Content "$PSScriptRoot\VoiceLink.url" "[InternetShortcut]`r`nURL=$url`r`n" -Encoding ASCII
# Older installs had the panel link (.url) there; VoiceLink.exe replaces it.
$desk = [Environment]::GetFolderPath('CommonDesktopDirectory')
Remove-Item "$menu\VoiceLink.url", "$desk\VoiceLink.url", "$menu\VoiceLink tray.lnk" -ErrorAction SilentlyContinue
Link "$menu\VoiceLink logs.lnk" $ps "-NoExit -Command `"Get-Content '$PSScriptRoot\data\voicelink.log' -Wait -Tail 50`"" 'Live VoiceLink log'
Link "$menu\Restart VoiceLink.lnk" "$PSScriptRoot\restart.cmd" '' 'Restart the VoiceLink server'
Link "$menu\Repair VoiceLink.lnk" "$PSScriptRoot\install.cmd" '' 'Repair or update VoiceLink'
# Installed with the setup .exe: its uninstaller is used. From a ZIP or git copy: the script.
$unexe = "$PSScriptRoot\Uninstall VoiceLink.exe"; $un = if (Test-Path $unexe) { $unexe } else { "$PSScriptRoot\uninstall.cmd" }
$icon = if (Test-Path "$PSScriptRoot\installer\icon.ico") { "$PSScriptRoot\installer\icon.ico" } else { "$ps,0" }
Link "$menu\Uninstall VoiceLink.lnk" $un '' 'Remove VoiceLink from this PC'
# Tray icon: status, start / stop / restart, links, settings. Shown at sign-in unless turned off in its settings.
# VoiceLink (desktop, Start menu): starts the server, the tray icon and the panel. At sign-in: only the tray icon.
# Opened through explorer.exe so they run as the signed-in person, not as administrator.
function Open-Tray { $t = Join-Path $env:TEMP 'VoiceLink tray.lnk'; Link $t $exe '--tray' ''; Start-Process explorer.exe "`"$t`"" }
$appLink = "$menu\VoiceLink.lnk"
Link $appLink $exe '' 'Start VoiceLink: server, tray icon and panel'
Copy-Item $appLink "$desk\VoiceLink.lnk" -Force
$trayCfg = Join-Path $env:APPDATA 'VoiceLink\tray.json'
$trayOff = try { (Get-Content $trayCfg -Raw -ErrorAction Stop | ConvertFrom-Json).trayAtSignIn -eq $false } catch { $false }
if (-not $trayOff) { Link (Join-Path ([Environment]::GetFolderPath('Startup')) 'VoiceLink tray.lnk') $exe '--tray' 'VoiceLink tray icon (does not start the server)' }
$startup = Join-Path ([Environment]::GetFolderPath('Startup')) 'VoiceLink.url'
if ($OpenAtLogin) { Copy-Item "$PSScriptRoot\VoiceLink.url" $startup -Force } elseif (-not $repair) { Remove-Item $startup -ErrorAction SilentlyContinue }

Say 'Apps list entry (Settings > Apps)'
$ver = (Get-Content package.json -Raw | ConvertFrom-Json).version
$key = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\VoiceLink'
New-Item $key -Force | Out-Null
$vals = @{ DisplayName = 'VoiceLink'; DisplayVersion = $ver; Publisher = 'VoiceLink (open source)'; InstallLocation = $PSScriptRoot; URLInfoAbout = 'https://github.com/jpmb0816/voicelink'
  UninstallString = "`"$un`""; ModifyPath = "`"$PSScriptRoot\install.cmd`""; DisplayIcon = $icon }
foreach ($k in $vals.Keys) { Set-ItemProperty $key $k $vals[$k] }
Set-ItemProperty $key NoRepair 1 -Type DWord

if ($NoService) {
  Unregister-ScheduledTask -TaskName VoiceLink -Confirm:$false -ErrorAction SilentlyContinue
  Open-Tray
  Say "Done. Start it from the VoiceLink tray icon (or: npm start), then open $url"; exit 0
}

Say 'Background task (restarts VoiceLink if it stops)'
$node = (Get-Command node).Source
# scripts\run.js restarts VoiceLink if it stops (also after a backup restore) and writes data\voicelink.log.
$act = New-ScheduledTaskAction -Execute $node -Argument 'scripts\run.js' -WorkingDirectory $PSScriptRoot
# Start with Windows only when asked (-AutoStart, or the tray's setting, which a repair keeps).
$auto = if ($AutoStart -or $NoAutoStart) { [bool]$AutoStart } else { [bool]($task -and ($task.Triggers | Where-Object { $_ -and $_.Enabled })) }
$trg = if ($auto) { @(New-ScheduledTaskTrigger -AtStartup) } else { @() }
$set = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$who = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType S4U -RunLevel Limited
if ($trg.Count) { Register-ScheduledTask -TaskName VoiceLink -Action $act -Trigger $trg -Settings $set -Principal $who -Force | Out-Null }
else { Register-ScheduledTask -TaskName VoiceLink -Action $act -Settings $set -Principal $who -Force | Out-Null }
# -Start: VoiceLink.exe starts the server, the tray icon and the panel. Otherwise only the tray icon.
if ($Start) { Start-Process explorer.exe "`"$exe`"" } else { Open-Tray }
$ip = (Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | Select-Object -First 1).IPAddress
if ($repair) { Say 'Repair complete.' } else { Say 'Installed.' }
Write-Host 'Start VoiceLink with the VoiceLink icon (desktop or Start menu): it starts the server, the tray icon and the panel.'
Write-Host 'The tray icon (notification area) starts, stops and restarts the server, and has the links and settings. Quit stops the server.'
if ($auto) { Write-Host 'The server starts with Windows (change it in the tray icon > Settings).' } else { Write-Host 'The server starts only when you start it (VoiceLink icon, or tray icon > Start server). To start it with Windows: tray icon > Settings.' }
Write-Host "Once it runs: $url on this PC, or https://${ip}:$Port on other devices."
