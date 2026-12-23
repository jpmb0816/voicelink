# Stops VoiceLink on Windows: the background task, and any copy left over (old installs ran server\index.js directly).
# Stopping scripts\run.js makes the server save its state and exit.
Stop-ScheduledTask -TaskName VoiceLink -ErrorAction SilentlyContinue
$vlNode = (Get-Command node -ErrorAction SilentlyContinue).Source
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $vlNode -and $_.CommandLine -match '(scripts|server)\\(run|index)\.js' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep 2
