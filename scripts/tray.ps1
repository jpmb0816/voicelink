# VoiceLink tray icon for Windows: shows whether the server runs, starts / stops / restarts it, gives the links,
# the log and the settings. Needs no admin rights, except the setting "Start the server when Windows starts":
# it changes the background task, so Windows asks for them.
# Started without a window by VoiceLink.exe (installer\launcher.cs, built by install.ps1):
#   VoiceLink.exe          -> tray.ps1 -Launch: starts the server, shows the tray, opens the panel once the server is up
#   VoiceLink.exe --tray   -> tray.ps1: only the tray (at sign-in, if set). The server starts only when asked.
# The menu's Quit stops the server, then closes the tray.
# -Quit closes a running tray without stopping the server (install.ps1 and uninstall.ps1 stop it themselves).
# -AutoStart on|off is run by the tray itself, as administrator, to change the background task.
param([ValidateSet('on', 'off')][string]$AutoStart, [switch]$Quit, [switch]$Launch)
$root = Split-Path $PSScriptRoot

if ($AutoStart) {
  $svc = New-Object -ComObject Schedule.Service; $svc.Connect(); $folder = $svc.GetFolder('\')
  $def = $folder.GetTask('VoiceLink').Definition
  $def.Triggers.Clear(); if ($AutoStart -eq 'on') { $null = $def.Triggers.Create(8) } # 8: when Windows starts
  $null = $folder.RegisterTaskDefinition('VoiceLink', $def, 4, $def.Principal.UserId, $null, $def.Principal.LogonType) # 4: update
  exit 0
}
if ($Quit) { try { $null = [Threading.EventWaitHandle]::OpenExisting('Local\VoiceLinkTrayQuit').Set() } catch {}; exit 0 }

# One tray per sign-in. Starting it again shows the running one's status instead.
$one = New-Object Threading.Mutex($false, 'Local\VoiceLinkTray')
$showEvt = New-Object Threading.EventWaitHandle($false, 'AutoReset', 'Local\VoiceLinkTrayShow')
$launchEvt = New-Object Threading.EventWaitHandle($false, 'AutoReset', 'Local\VoiceLinkTrayLaunch')
try { $own = $one.WaitOne(0) } catch [Threading.AbandonedMutexException] { $own = $true }
if (-not $own) { if ($Launch) { $null = $launchEvt.Set() } else { $null = $showEvt.Set() }; exit 0 }
$quitEvt = New-Object Threading.EventWaitHandle($false, 'AutoReset', 'Local\VoiceLinkTrayQuit')

try { Add-Type -Namespace VL -Name Dpi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; $null = [VL.Dpi]::SetProcessDPIAware() } catch {}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()

# ---- settings and paths ----
$cfgFile = Join-Path $env:APPDATA 'VoiceLink\tray.json'
$cfg = @{ notify = $true; trayAtSignIn = $true }
try { (Get-Content $cfgFile -Raw -ErrorAction Stop | ConvertFrom-Json).psobject.Properties | ForEach-Object { $cfg[$_.Name] = $_.Value } } catch {}
function Save-Cfg { New-Item -ItemType Directory -Force (Split-Path $cfgFile) | Out-Null; $cfg | ConvertTo-Json | Set-Content $cfgFile -Encoding UTF8 }
$startup = [Environment]::GetFolderPath('Startup')
$trayLink = Join-Path $startup 'VoiceLink tray.lnk'
$panelLink = Join-Path $startup 'VoiceLink.url'
$version = try { (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version } catch { '' }
$guide = 'https://github.com/jpmb0816/voicelink/blob/main/docs/SETUP.md'
$friendsGuide = "$guide#5b-let-friends-connect-from-anywhere"

function Get-EnvValue($k) {
  $f = Join-Path $root '.env'
  if (Test-Path $f) { $l = Get-Content $f | Where-Object { $_ -match "^$k=" } | Select-Object -Last 1; if ($l) { return $l.Substring($k.Length + 1).Trim() } }
}
function Get-Port { $p = 0; if ([int]::TryParse((Get-EnvValue PORT), [ref]$p) -and $p -gt 0) { $p } else { 3051 } }
# This server as a device, and its data profile (server/device.js keeps them in the base data folder).
function Get-DeviceInfo {
  $d = Get-EnvValue VL_DATA; if (-not $d) { $d = 'data' }; if (-not [IO.Path]::IsPathRooted($d)) { $d = Join-Path $root $d }
  $dev = try { Get-Content (Join-Path $d 'device.json') -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $null }
  $pr = try { Get-Content (Join-Path $d 'profiles.json') -Raw -ErrorAction Stop | ConvertFrom-Json } catch { $null }
  $name = if ($dev.name) { $dev.name } else { $env:COMPUTERNAME }
  $prof = 'Default'; if ($pr -and $pr.active) { $x = @($pr.list) | Where-Object { $_.id -eq $pr.active } | Select-Object -First 1; if ($x) { $prof = $x.name } }
  "Device $name $mid profile $prof"
}
function Get-LogFile { $d = Get-EnvValue VL_DATA; if (-not $d) { $d = 'data' }; if (-not [IO.Path]::IsPathRooted($d)) { $d = Join-Path $root $d }; Join-Path $d 'voicelink.log' }
# The address other devices use: the IPv4 address of a network that has a gateway (not a virtual adapter).
function Get-LanIP {
  $up = [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces() | Where-Object { $_.OperationalStatus -eq 'Up' -and $_.NetworkInterfaceType -ne 'Loopback' }
  $ips = foreach ($n in $up) {
    $p = $n.GetIPProperties()
    $gw = [bool]($p.GatewayAddresses | Where-Object { $_.Address.AddressFamily -eq 'InterNetwork' -and "$($_.Address)" -ne '0.0.0.0' })
    foreach ($a in $p.UnicastAddresses) { if ($a.Address.AddressFamily -eq 'InterNetwork' -and "$($a.Address)" -notmatch '^169\.254\.') { [pscustomobject]@{ ip = "$($a.Address)"; gw = $gw } } }
  }
  ($ips | Sort-Object { -not $_.gw } | Select-Object -First 1).ip
}
# Tailscale address (100.64.0.0/10): friends on Tailscale use it (see docs/SETUP.md 5b).
function Get-TailscaleIP {
  foreach ($n in [Net.NetworkInformation.NetworkInterface]::GetAllNetworkInterfaces()) {
    if ($n.OperationalStatus -ne 'Up') { continue }
    foreach ($a in $n.GetIPProperties().UnicastAddresses) { $b = $a.Address.GetAddressBytes(); if ($b.Length -eq 4 -and $b[0] -eq 100 -and $b[1] -ge 64 -and $b[1] -lt 128) { return "$($a.Address)" } }
  }
}
function Test-Listening($p) { [bool]([Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() | Where-Object { $_.Port -eq $p }) }

# ---- the background task (scheduled task "VoiceLink", made by install.ps1) ----
$svc = New-Object -ComObject Schedule.Service; $svc.Connect()
function Get-Task { try { $svc.GetFolder('\').GetTask('VoiceLink') } catch { $null } }
function Test-AutoStart($t) { [bool]($t -and ($t.Definition.Triggers | Where-Object { $_.Enabled })) }
# Server processes of a copy not run by the task (npm start, node scripts\run.js), as scripts\stop.ps1 finds them.
function Get-ServerProcs($what) { Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match $what } }

$script:busy = $null      # 'stopping' or 'restarting', until the server is down
$script:busyUntil = $null
$script:byUser = $false   # the last change was asked here: no "stopped unexpectedly" message
$script:upSince = $null
$script:state = $null
$script:quitting = $false # Quit: close the tray once the server is down
$script:openWhenUp = $false

function Start-Server {
  $script:byUser = $true
  $t = Get-Task
  if ($t) { $null = $t.Run($null) }
  else {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { Show-Tip 'Node.js was not found' 'Run Repair VoiceLink from the Start menu.' 'Error'; return }
    Start-Process $node -ArgumentList 'scripts\run.js' -WorkingDirectory $root -WindowStyle Hidden
  }
}
# Stopping the task ends scripts\run.js; the server then saves the music queue and exits by itself.
# A server still up after 10 s (or one started without run.js) is ended in Update-State.
function Stop-Server($then) {
  $script:byUser = $true; $script:busy = $then; $script:busyUntil = (Get-Date).AddSeconds(10)
  $t = Get-Task
  if ($t -and $t.State -eq 4) { $t.Stop(0) }
  Get-ServerProcs 'scripts\\run\.js' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Update-State
}

# ---- icons: the VoiceLink icon with a status dot; grey when stopped ----
$size = [Windows.Forms.SystemInformation]::SmallIconSize
$icoFile = Join-Path $root 'installer\icon.ico'
# The largest image of the .ico; a PNG one is read directly (Icon.ToBitmap cannot read PNG frames).
function Get-BaseImage {
  try {
    $b = [IO.File]::ReadAllBytes($icoFile); $best = 6; $bw = -1
    for ($i = 0; $i -lt [BitConverter]::ToUInt16($b, 4); $i++) { $e = 6 + 16 * $i; $w = $b[$e]; if ($w -eq 0) { $w = 256 }; if ($w -gt $bw) { $bw = $w; $best = $e } }
    $len = [BitConverter]::ToInt32($b, $best + 8); $off = [BitConverter]::ToInt32($b, $best + 12)
    if ($b[$off] -eq 0x89) { return New-Object Drawing.Bitmap (New-Object IO.MemoryStream($b, $off, $len)) }
    (New-Object Drawing.Icon($icoFile, $size)).ToBitmap()
  } catch { [Drawing.SystemIcons]::Application.ToBitmap() }
}
$base = Get-BaseImage
function New-StateIcon($dot, [bool]$grey) {
  $bmp = New-Object Drawing.Bitmap $size.Width, $size.Height
  $g = [Drawing.Graphics]::FromImage($bmp); $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'
  $rect = New-Object Drawing.Rectangle 0, 0, $size.Width, $size.Height
  if ($grey) {
    $m = [float[][]]@([float[]]@(0.3, 0.3, 0.3, 0, 0), [float[]]@(0.59, 0.59, 0.59, 0, 0), [float[]]@(0.11, 0.11, 0.11, 0, 0), [float[]]@(0, 0, 0, 0.75, 0), [float[]]@(0, 0, 0, 0, 1))
    $ia = New-Object Drawing.Imaging.ImageAttributes; $ia.SetColorMatrix((New-Object Drawing.Imaging.ColorMatrix -ArgumentList (, $m)))
    $g.DrawImage($base, $rect, 0, 0, $base.Width, $base.Height, 'Pixel', $ia)
  } else { $g.DrawImage($base, $rect) }
  if ($dot) {
    $d = [Math]::Round($size.Width * 0.45); $x = $size.Width - $d
    $g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(20, 20, 20))), $x - 1, $x - 1, $d + 1, $d + 1)
    $g.FillEllipse((New-Object Drawing.SolidBrush ([Drawing.ColorTranslator]::FromHtml($dot))), $x, $x, $d - 1, $d - 1)
  }
  $g.Dispose(); [Drawing.Icon]::FromHandle($bmp.GetHicon())
}
$icons = @{ Running = New-StateIcon '#3ba55d' $false; Starting = New-StateIcon '#f0b232' $false; Stopped = New-StateIcon $null $true }

# ---- menu ----
$ni = New-Object Windows.Forms.NotifyIcon
$menu = New-Object Windows.Forms.ContextMenuStrip
$menu.ShowImageMargin = $false; $menu.ShowCheckMargin = $false
$dot = [char]0x25CF; $ring = [char]0x25CB; $ell = [char]0x2026; $mid = [char]0xB7
function Add-Item($text, $onClick, $parent) { $i = New-Object Windows.Forms.ToolStripMenuItem $text; if ($onClick) { $i.add_Click($onClick) }; if ($parent) { $null = $parent.DropDownItems.Add($i) } else { $null = $menu.Items.Add($i) }; $i }
function Add-Label($text) { $l = New-Object Windows.Forms.ToolStripLabel $text; $l.Padding = New-Object Windows.Forms.Padding 0, 2, 0, 2; $null = $menu.Items.Add($l); $l }
function Add-Sep { $null = $menu.Items.Add((New-Object Windows.Forms.ToolStripSeparator)) }
function Copy-Text($s) { [Windows.Forms.Clipboard]::SetText($s); Show-Tip 'Link copied' $s 'Info' }
function Show-Tip($title, $text, $kind = 'Info') { $ni.BalloonTipTitle = $title; $ni.BalloonTipText = $text; $ni.BalloonTipIcon = $kind; $ni.ShowBalloonTip(5000) }
function Open-Log { $f = Get-LogFile; Start-Process powershell.exe -ArgumentList '-NoProfile', '-NoExit', '-Command', "`$Host.UI.RawUI.WindowTitle = 'VoiceLink log'; Get-Content -LiteralPath '$f' -Wait -Tail 50" }

$title = Add-Label "VoiceLink server $version"; $title.Font = New-Object Drawing.Font($menu.Font, [Drawing.FontStyle]::Bold)
$status = Add-Label ''
$where = Add-Label ''; $where.ForeColor = [Drawing.SystemColors]::GrayText
$devLabel = Add-Label ''; $devLabel.ForeColor = [Drawing.SystemColors]::GrayText
Add-Sep
$open = Add-Item 'Open panel' { Start-Process "https://localhost:$(Get-Port)" }; $open.Font = New-Object Drawing.Font($menu.Font, [Drawing.FontStyle]::Bold)
$copyLocal = Add-Item 'Copy link for this PC' { Copy-Text "https://localhost:$(Get-Port)" }
$copyLan = Add-Item 'Copy link for phones and other devices' { $ip = Get-LanIP; if ($ip) { Copy-Text "https://${ip}:$(Get-Port)" } }
$copyTs = Add-Item 'Copy Tailscale link (friends away from home)' { $ip = Get-TailscaleIP; if ($ip) { Copy-Text "https://${ip}:$(Get-Port)" } else { Start-Process $friendsGuide } }
$null = Add-Item 'Let friends connect from anywhere (guide)' { Start-Process $friendsGuide }
Add-Sep
$startItem = Add-Item 'Start server' { Start-Server; Update-State }
$stopItem = Add-Item 'Stop server' { Stop-Server 'stopping' }
$restartItem = Add-Item 'Restart server' { Stop-Server 'restarting' }
Add-Sep
$null = Add-Item 'Show log' { Open-Log }
$null = Add-Item 'Open VoiceLink folder' { Start-Process explorer.exe $root }
$settings = Add-Item 'Settings'
$autoItem = Add-Item 'Start the server when Windows starts' {
  $want = if ($autoItem.Checked) { 'off' } else { 'on' }
  try {
    $p = Start-Process powershell.exe -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-AutoStart', $want
    if ($p.ExitCode) { Show-Tip 'Setting not changed' 'The background task could not be changed. Run Repair VoiceLink from the Start menu.' 'Error' }
  } catch { } # the admin prompt was cancelled
  Update-Settings
} $settings
$autoItem.ToolTipText = 'Starts even before anyone signs in. Changing it asks for admin rights.'
$trayItem = Add-Item 'Show this icon when I sign in' {
  if ($trayItem.Checked) { Remove-Item $trayLink -ErrorAction SilentlyContinue; $cfg.trayAtSignIn = $false }
  else {
    $l = (New-Object -ComObject WScript.Shell).CreateShortcut($trayLink); $exe = Join-Path $root 'VoiceLink.exe'
    if (Test-Path $exe) { $l.TargetPath = $exe; $l.Arguments = '--tray' }
    else { $l.TargetPath = "$env:SystemRoot\System32\conhost.exe"; $l.Arguments = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$PSCommandPath`"" }
    $l.WorkingDirectory = $root; $l.IconLocation = $icoFile; $l.Description = 'VoiceLink tray: server status, start, stop, links'; $l.Save(); $cfg.trayAtSignIn = $true
  }
  Save-Cfg; Update-Settings
} $settings
$panelItem = Add-Item 'Open the panel when I sign in' {
  if ($panelItem.Checked) { Remove-Item $panelLink -ErrorAction SilentlyContinue } else { Set-Content $panelLink "[InternetShortcut]`r`nURL=https://localhost:$(Get-Port)`r`n" -Encoding ASCII }
  Update-Settings
} $settings
$notifyItem = Add-Item 'Notify me when the server starts or stops' { $cfg.notify = -not $notifyItem.Checked; Save-Cfg; Update-Settings } $settings
$null = Add-Item 'Setup guide (help)' { Start-Process $guide }
Add-Sep
$quitItem = Add-Item 'Quit (stops the server)' { $script:quitting = $true; $quitItem.Enabled = $false; if ($script:state -eq 'Stopped') { Exit-Tray } else { Stop-Server 'stopping' } }
function Exit-Tray { $timer.Stop(); $ni.Visible = $false; $ni.Dispose(); [Windows.Forms.Application]::ExitThread() }
# VoiceLink.exe: start the server if it is stopped, and open the panel as soon as it answers.
function Invoke-Launch { if ($script:quitting) { return }; $script:openWhenUp = $true; Update-State; if ($script:state -eq 'Stopped') { Start-Server; Update-State } }

function Update-Settings {
  $t = Get-Task
  $autoItem.Enabled = [bool]$t; $autoItem.Checked = Test-AutoStart $t
  if (-not $t) { $autoItem.ToolTipText = 'Needs the background task: run Repair VoiceLink from the Start menu.' }
  $trayItem.Checked = Test-Path $trayLink
  $panelItem.Checked = Test-Path $panelLink
  $notifyItem.Checked = [bool]$cfg.notify
}

function Format-Span($ts) { if ($ts.TotalMinutes -lt 1) { 'just now' } elseif ($ts.TotalHours -lt 1) { '{0} min' -f [int][Math]::Floor($ts.TotalMinutes) } elseif ($ts.TotalDays -lt 1) { '{0} h {1} min' -f [int][Math]::Floor($ts.TotalHours), $ts.Minutes } else { '{0} d {1} h' -f [int][Math]::Floor($ts.TotalDays), $ts.Hours } }

function Update-State {
  $port = Get-Port; $t = Get-Task
  $taskRuns = $t -and $t.State -eq 4
  $listening = Test-Listening $port
  if ($script:busy -and -not $listening -and -not $taskRuns) {
    if ($script:busy -eq 'restarting') { $script:busy = $null; Start-Server; $taskRuns = $true } else { $script:busy = $null }
  } elseif ($script:busy -and (Get-Date) -gt $script:busyUntil) {
    Get-ServerProcs '(scripts|server)\\(run|index)\.js' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    $script:busyUntil = (Get-Date).AddSeconds(5)
  }
  $state = if ($script:busy -eq 'stopping') { 'Stopping' } elseif ($script:busy) { 'Restarting' } elseif ($listening) { 'Running' } elseif ($taskRuns) { 'Starting' } else { 'Stopped' }

  if ($listening -and -not $script:upSince) { $script:upSince = if ($taskRuns -and $t.LastRunTime -gt (Get-Date).AddYears(-1)) { $t.LastRunTime } else { Get-Date } }
  if (-not $listening) { $script:upSince = $null }
  $prev = $script:state; $script:state = $state
  if ($script:quitting -and $state -eq 'Stopped') { Exit-Tray; return }
  if ($script:openWhenUp -and $state -eq 'Running') { $script:openWhenUp = $false; Start-Process "https://localhost:$port" }
  if ($prev -and $prev -ne $state -and $cfg.notify -and -not $script:quitting) {
    if ($state -eq 'Running') { Show-Tip 'VoiceLink is running' "https://localhost:$port" }
    elseif ($state -eq 'Stopped' -and $prev -ne 'Stopping') { if ($script:byUser) { Show-Tip 'VoiceLink stopped' 'Start it again from this icon.' } else { Show-Tip 'VoiceLink stopped unexpectedly' 'Click here to see the log.' 'Warning' } }
  }
  if ($state -eq 'Stopped' -and $prev -eq 'Stopping' -and $cfg.notify -and -not $script:quitting) { Show-Tip 'VoiceLink stopped' 'Start it again from this icon.' }
  if ($state -in 'Running', 'Stopped') { $script:byUser = $false }

  $status.Text = switch ($state) {
    'Running' { $s = $script:upSince; $day = if ($s.Date -eq (Get-Date).Date) { $s.ToString('HH:mm') } else { $s.ToString('MMM d, HH:mm') }; "$dot Running since $day ($(Format-Span ((Get-Date) - $s)))" }
    'Starting' { "$dot Starting$ell" } 'Stopping' { "$dot Stopping$ell" } 'Restarting' { "$dot Restarting$ell" } default { "$ring Stopped" }
  }
  $status.ForeColor = switch ($state) { 'Running' { [Drawing.Color]::FromArgb(36, 128, 60) } 'Stopped' { [Drawing.SystemColors]::GrayText } default { [Drawing.Color]::FromArgb(176, 112, 0) } }
  $ip = Get-LanIP
  $where.Text = "Port $port" + $(if ($t) { if (Test-AutoStart $t) { " $mid starts with Windows" } else { " $mid starts only when you start it" } } else { " $mid no background task" })
  $devLabel.Text = Get-DeviceInfo
  $copyLocal.ShortcutKeyDisplayString = "localhost:$port"
  $tsIp = Get-TailscaleIP; $copyTs.ShortcutKeyDisplayString = $(if ($tsIp) { "${tsIp}:$port" } else { 'not installed: guide' })
  $copyLan.Enabled = [bool]$ip; $copyLan.ShortcutKeyDisplayString = $(if ($ip) { "${ip}:$port" } else { 'no network' })
  $open.Enabled = $listening
  $startItem.Enabled = $state -eq 'Stopped' -and -not $script:quitting
  $stopItem.Enabled = $state -in 'Running', 'Starting'; $restartItem.Enabled = $stopItem.Enabled
  $ni.Icon = $icons[$(if ($state -eq 'Running') { 'Running' } elseif ($state -eq 'Stopped') { 'Stopped' } else { 'Starting' })]
  $ni.Text = "VoiceLink: $($state.ToLower())" + $(if ($state -eq 'Running') { " $mid localhost:$port" } else { '' })
}

$ni.ContextMenuStrip = $menu
$menu.add_Opening({ try { Update-State; Update-Settings } catch {} })
# A left click opens the menu too, like the right click.
$ni.add_MouseUp({ param($s, $e) if ($e.Button -eq 'Left') { $ni.GetType().GetMethod('ShowContextMenu', [Reflection.BindingFlags]'Instance,NonPublic').Invoke($ni, $null) } })
$ni.add_BalloonTipClicked({ if ($ni.BalloonTipIcon -eq 'Warning') { Open-Log } elseif ($script:state -eq 'Running') { Start-Process "https://localhost:$(Get-Port)" } })

$timer = New-Object Windows.Forms.Timer; $timer.Interval = 2000
$timer.add_Tick({
  try {
    if ($quitEvt.WaitOne(0)) { Exit-Tray; return }
    if ($launchEvt.WaitOne(0)) { Invoke-Launch }
    Update-State
    if ($showEvt.WaitOne(0)) { Show-Tip "VoiceLink: $($script:state.ToLower())" 'The VoiceLink icon is here, in the notification area. Click it for start, stop, links and settings.' }
  } catch {}
})
Update-State; Update-Settings
$ni.Visible = $true
if ($Launch) { Invoke-Launch }
$timer.Start()
[Windows.Forms.Application]::Run()
