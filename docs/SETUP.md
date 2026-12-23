# VoiceLink setup guide

From nothing to a working bot in a Discord voice room: create the Discord bot, install VoiceLink on Linux / Raspberry Pi or Windows, connect them, then run and maintain it.

**Contents**: [1. What you need](#1-what-you-need) · [2. Create the Discord bot](#2-create-the-discord-bot) · [3a. Install on Linux / Raspberry Pi](#3a-install-on-linux--raspberry-pi) · [3b. Install on Windows](#3b-install-on-windows) · [4. First run](#4-first-run) · [5. Use it from phones and other devices](#5-use-it-from-phones-and-other-devices) · [6. Optional extras](#6-optional-extras) · [7. Configuration](#7-configuration) · [8. Running, stopping, updating](#8-running-stopping-updating) · [9. Troubleshooting](#9-troubleshooting)

---

## 1. What you need
- A computer that stays on while the bot is used: Raspberry Pi 4/5, a Linux PC or server, or a Windows 10/11 PC. 2 GB RAM is enough; 4 GB+ if you want clip transcription.
- A Discord account, and a server where you have **Manage Server** (to add the bot).
- Internet access from that computer.

VoiceLink installs these for you (or you install them by hand):

| Tool | Why | Version |
|---|---|---|
| Node.js | Runs VoiceLink | 22.9 or newer |
| ffmpeg | Audio mixing, clips, exports | any recent |
| yt-dlp | YouTube music | latest (update it often) |
| Python 3 + faster-whisper | Clip transcription | optional |

---

## 2. Create the Discord bot
Each bot is your own Discord application. You can add up to 10 per VoiceLink account.

1. Open the **[Discord Developer Portal](https://discord.com/developers/applications)** and sign in.
2. Click **New Application**, give it a name (this is the bot's name), accept the terms, click **Create**.
3. Optional: on **General Information**, set an app icon and description, and the **Terms of Service URL** and **Privacy Policy URL** (needed for app verification and the App Directory). You can use your own, or link to [legal/TERMS.md](../legal/TERMS.md) and [legal/PRIVACY.md](../legal/PRIVACY.md) and adapt them.
4. Open **Bot** in the left menu.
   - Under **Token**, click **Reset Token**, confirm (and enter your 2FA code if asked), then **Copy**. Discord shows it only once. If you lose it, reset it again.
   - **Keep the token secret.** Anyone with it controls your bot. Never post it or commit it to git.
   - Scroll to **Privileged Gateway Intents** and turn on **Message Content Intent**, then **Save Changes**. VoiceLink needs it to show chat messages from others; without it the bot still works but chat text is empty. Presence and Server Members intents are not needed.
5. Optional, to stop other people from adding your bot to their servers: open **Installation**, set **Install Link** to **None**, save; then on **Bot**, turn off **Public Bot**, save. (Discord refuses to make a bot private while it has an install link.)

You don't need to create an invite link in the portal: VoiceLink makes one with the right permissions (step 4.3).

---

## 3a. Install on Linux / Raspberry Pi
Tested on Raspberry Pi OS (Debian 12, 64-bit) on a Raspberry Pi 5. Other Debian/Ubuntu systems use the same steps.

**Easy way** (recommended):
```bash
sudo apt install -y git
git clone https://github.com/jpmb0816/voicelink.git
cd voicelink
./install.sh
```
Run it **without** `sudo`; it asks for your password when needed. It:
1. installs Node.js 22 (if missing or too old), ffmpeg and curl,
2. installs the npm packages,
3. installs yt-dlp to `~/.local/bin` (or updates it),
4. makes a self-signed HTTPS certificate in `certs/` and a `.env` from `.env.example`,
5. installs and starts a systemd service called `voicelink` that starts on boot and restarts if it crashes,
6. if the UFW firewall is on, opens the port for home networks only (192.168.x.x and 10.x.x.x).

7. adds a **VoiceLink** entry to the desktop app menu (opens the panel in your browser).

It ends with the address to open. **Run it again = repair**: if VoiceLink is already installed, `./install.sh` repairs and updates it and keeps your port, settings, certificate and data (also custom drop-ins in `/etc/systemd/system/voicelink.service.d/`).

**Options**: `./install.sh --open-at-login` (open the panel when you sign in to the desktop), `--port 4000` (another port, kept on later repairs), `--no-service` (no background service; use `npm start`).

**Uninstall**: `./uninstall.sh`. It stops and removes the service (and its drop-ins), the VoiceLink firewall rules and the menu entries, then asks whether to delete your data too (default: keep). Node.js, ffmpeg and yt-dlp stay installed. Add `--yes` to skip the questions (keeps data) or `--remove-data` to delete it.

**By hand** (no service, stops when you close the terminal):
```bash
sudo apt install -y ffmpeg
# Node.js 22: https://nodejs.org or https://github.com/nodesource/distributions
mkdir -p ~/.local/bin && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o ~/.local/bin/yt-dlp && chmod +x ~/.local/bin/yt-dlp
npm install --omit=dev
npm run cert
npm start
```

**Hardened service** (optional, for servers): [`deploy/voicelink.service`](../deploy/voicelink.service) runs VoiceLink as its own `voicelink` user from `/opt/voicelink`, with write access only to `data/`:
```bash
sudo useradd -r -s /usr/sbin/nologin voicelink
sudo cp -r . /opt/voicelink && sudo chown -R voicelink: /opt/voicelink
sudo cp deploy/voicelink.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now voicelink
```
With this unit, install yt-dlp to `/usr/local/bin` (not `~/.local/bin`).

---

## 3b. Install on Windows
For Windows 10 (21H2 or newer) and Windows 11, on a normal x64 or ARM PC. Needs **winget** (built in; if missing, install **App Installer** from the Microsoft Store). Pick a folder without special permissions, such as `C:\VoiceLink` (not `C:\Program Files`), and keep it: the background task runs from there.

**Easiest**: run **`VoiceLink-Setup-x.y.z.exe`** (GitHub Releases, or `npm run build:installer` makes `dist\VoiceLink-Setup-x.y.z.exe`). Click **Yes** for administrator rights, pick the folder, and the setup does steps 1 to 3 below for you, showing what it does. It adds **Uninstall VoiceLink.exe** (Start menu and Settings → Apps). Running the setup again repairs and keeps your data.

Without the setup:

1. Download VoiceLink: on GitHub click **Code → Download ZIP** and extract it (for example to `C:\VoiceLink`), or `git clone https://github.com/jpmb0816/voicelink.git`.
2. Open the folder and **double-click `install.cmd`**. Click **Yes** when Windows asks for administrator rights. If Windows SmartScreen says it protected your PC, click **More info → Run anyway**.
3. Wait until it says **Installed.** Your browser opens the panel by itself.

**What it does**: installs Node.js LTS, ffmpeg and yt-dlp with winget, the npm packages, an HTTPS certificate and `.env`; opens the port in Windows Firewall for **Private** networks only; and adds:
- a background task **VoiceLink** that starts with Windows (even before you sign in) and restarts VoiceLink if it stops (a crash, or after a backup restore). It runs `scripts\run.js`, which writes the log to `data\voicelink.log`;
- **shortcuts**: *VoiceLink* on the desktop and in the Start menu (opens the panel), plus a Start menu folder **VoiceLink** with *VoiceLink logs*, *Restart VoiceLink*, *Repair VoiceLink* and *Uninstall VoiceLink*;
- an entry in **Settings → Apps → Installed apps** (Modify = repair, Uninstall = remove).

**Run it again = repair.** If VoiceLink is already installed, `install.cmd` repairs it: missing tools are installed again, packages and the task are fixed, and your port, settings, certificate and data are kept. Use it after an update too.

**Options** (PowerShell as administrator, in the folder): `powershell -ExecutionPolicy Bypass -File .\install.ps1` plus
- `-OpenAtLogin`: open the panel in your browser each time you sign in to Windows;
- `-Port 4000`: use another port (kept on later repairs);
- `-Captions` (or `-Transcribe`): also install Python and faster-whisper for clip transcription;
- `-NoService`: no background task; start it yourself with `npm start`.

The first time you open the page, the browser warns about the certificate (it is made on your PC, not by a public authority). Click **Advanced → Continue**. Do this once on each device.

Make sure your home Wi-Fi is set to **Private** (Settings → Network & internet → your network → Network profile type), or other devices can't connect.

**Uninstall**: Start menu → VoiceLink → *Uninstall VoiceLink*, or **Settings → Apps** (with the setup: `Uninstall VoiceLink.exe`), or double-click `uninstall.cmd`. It removes the task, firewall rule, shortcuts and Apps entry, then asks whether to delete your data too (default: keep it, so installing again brings everything back). Node.js, ffmpeg and yt-dlp stay installed; remove them in Settings → Apps if you don't need them.

**By hand**: install [Node.js 22+](https://nodejs.org), then in a normal terminal:
```powershell
winget install Gyan.FFmpeg yt-dlp.yt-dlp
# open a new terminal so the new tools are found, then:
npm install --omit=dev
npm run cert
npm start
```
Leave the window open while you use it. To keep it running with auto-restart and a log file instead, use `npm run service`.

---

## 4. First run
1. Open `https://localhost:3051` on the same computer, or `https://<computer-ip>:3051` from another device. You'll see a certificate warning because the certificate is self-signed: click **Advanced → Proceed** (Chrome/Edge) or **Advanced → Accept the Risk** (Firefox). This is needed once per browser.
2. **Create the first account.** It becomes the **admin**. After that, new sign-ups are closed unless you turn them on in **Admin**.
3. Click **Add bot**, paste the token from step 2.4 and confirm. The token is stored encrypted and never shown again.
4. Open **Bot settings → Invite to a server → Open invite link**, pick your server and click **Authorize**. The link asks for: View Channels, Send Messages, Read Message History, Attach Files, Connect, Speak, Use Voice Activity, Mute / Deafen / Move Members and Change Nickname. You can untick the moderation ones if you don't need them.
5. Pick the server and a voice room in the panel and click **Join**. Click **Listen** to hear the room and the mic button to talk.
6. In Discord, type `/vl` to see the bot's commands. If they don't show yet, wait a minute or restart Discord.

Check your Discord server lets the bot use voice: it needs **Connect** and **Speak** in the rooms it joins, and **Use Soundboard** (usually on for everyone) to play Discord's own sounds.

Try it without Discord: `npm run demo` starts with fake servers and members (sign in with `demo` / `demo1234`). Don't use demo mode for real use.

---

## 5. Use it from phones and other devices
- Use the computer's local IP: on Linux `hostname -I`, on Windows `ipconfig` (IPv4 Address). Open `https://<ip>:3051`.
- Always use **https://**. Browsers only allow listening and the microphone on secure pages.
- The certificate is made for the IPs the computer had when `npm run cert` ran. If the IP changes, run `npm run cert -- --force` and restart. A fixed IP (DHCP reservation in your router) avoids this.
- On a phone, use the browser menu → **Add to Home screen / Install app**. Audio then keeps playing in the background with lock-screen controls.
- **Outside your home**: don't forward the port on your router. Use a VPN such as [Tailscale](https://tailscale.com) instead; with Tailscale Serve, set `HOST=<lan-ip>,127.0.0.1` (section 7) so both can use the same port.

---

## 6. Optional extras
**Clip transcription** (speech-to-text, runs on your computer):
```bash
pip install faster-whisper          # Linux; on Raspberry Pi OS: pip install --break-system-packages faster-whisper, or use a venv and set PYTHON
```
On Windows, re-run `install.ps1 -Captions`. The model downloads on first use. Pick it in the **Clips** tab (admin): Tiny or Base are fast on a Pi; bigger models are more accurate but slower.

**Freesound search** (free sound effects): get a key at https://freesound.org/apiv2/apply, add `FREESOUND_KEY=...` to `.env`, restart. Then **Sounds → Find online → Freesound**.

**Daily backups**: add `BACKUP_DIR=` (a folder, ideally on another drive) and `BACKUP_PASSPHRASE=` to `.env`, restart. The last 7 are kept. You can also download a backup any time in **Admin → Backup**.

**Clips posted to Discord**: give the bot **Attach Files** in that text channel.

---

## 7. Configuration
Settings live in `.env` in the VoiceLink folder (copied from [`.env.example`](../.env.example)). Restart after changing it.

| Setting | What it does |
|---|---|
| `PORT` | Port to listen on. Default 3051 |
| `HOST` | Addresses to listen on, comma-separated (for example `192.168.1.x,127.0.0.1`). Empty = all |
| `VL_SECRET` | 64 hex characters used to encrypt bot tokens. If unset, `data/secret.key` is created. **Never change it on an existing install**: saved tokens stop working. Keep it if you move to a new machine |
| `TRUST_PROXY` | Set to `1` or `loopback` when a reverse proxy (nginx, Caddy, Tailscale Serve) sits in front, so cookies and IPs are right |
| `VL_DATA` | Data folder. Default `data/` |
| `FFMPEG`, `YTDLP`, `PYTHON` | Full paths if the tools aren't found automatically |
| `BACKUP_DIR`, `BACKUP_PASSPHRASE` | Daily encrypted backups |
| `STT` | `0` turns speech-to-text off |
| `STT_MODEL`, `STT_THREADS` | Default model (`tiny`, `base`, `small`) and CPU threads (4 on a Pi 5) |
| `FREESOUND_KEY` | Freesound search |

Leave unused settings commented out (`# NAME=`), not empty: on Linux an empty `NAME=` in `.env` overrides the value set in the service.

What's stored where:

| What | Where |
|---|---|
| Database, sounds, clips, encryption key | `data/` (keep it private; back it up from **Admin → Backup**) |
| HTTPS certificate | `certs/` (delete it to fall back to plain http, which disables mic and listen on other devices) |
| Settings | `.env` |

---

## 8. Running, stopping, updating
**Linux (systemd service from `install.sh`)**

| Task | Command |
|---|---|
| Start / stop / restart | `sudo systemctl start voicelink` / `stop` / `restart` |
| Status | `systemctl status voicelink` |
| Live logs | `journalctl -u voicelink -f` |
| Don't start on boot | `sudo systemctl disable voicelink` |
| Repair / update | `./install.sh` |
| Remove | `./uninstall.sh` |

**Windows (scheduled task from `install.ps1`)**, in PowerShell as administrator:

| Task | Command |
|---|---|
| Start / stop | `Start-ScheduledTask VoiceLink` / `Stop-ScheduledTask VoiceLink` |
| Status | `Get-ScheduledTask VoiceLink` (State: Running) |
| Restart | Start menu → VoiceLink → *Restart VoiceLink*, or `restart.cmd` |
| Live logs | Start menu → VoiceLink → *VoiceLink logs*, or `Get-Content C:\VoiceLink\data\voicelink.log -Wait -Tail 50` (older log: `voicelink.log.1`) |
| Repair | Start menu → VoiceLink → *Repair VoiceLink*, or `install.cmd` |
| Remove | Start menu → VoiceLink → *Uninstall VoiceLink*, or `uninstall.cmd` |

Stopping the task lets VoiceLink save the music queue and position first. After a crash it restarts within seconds (longer if it keeps crashing; see the log).

Run only one copy at a time: if the service or task is running, `npm start` fails with "address already in use".

**Update VoiceLink**: `git pull` (or download the new ZIP over the old folder, keeping `data/`, `certs/` and `.env`), then run `./install.sh` or `install.cmd` again (repair).
**Update yt-dlp** (when music stops working): re-run the installer, or `~/.local/bin/yt-dlp -U` / `yt-dlp -U`, then restart.
**After a restore** (Admin → Backup → Restore): the server restarts by itself (Linux service, or the Windows task). If you started it with `npm start`, start it again.

---

## 9. Troubleshooting
| Problem | Fix |
|---|---|
| `address already in use :3051` | Another copy is running. Stop the service/task or close the other window. Find it: `sudo lsof -i :3051` (Linux), `netstat -ano \| findstr 3051` (Windows) |
| `No such built-in module: node:sqlite` or `bad option: --env-file-if-exists` | Node is too old. Install 22.9+ |
| Page won't load from a phone | Use `https://`, the right IP, and the same Wi-Fi. Windows: network must be **Private**. Linux: check the firewall (`sudo ufw status`) |
| Certificate warning every time / wrong IP | Run `npm run cert -- --force`, restart, accept the warning again |
| Listen or mic doesn't work | Open the panel with `https://`; allow microphone access in the browser |
| Bot shows offline / "invalid token" | Reset the token in the portal (**Bot → Reset Token**) and paste the new one in **Bot settings** |
| Chat shows no message text | Turn on **Message Content Intent** (portal → Bot), save, restart VoiceLink |
| Bot can't join a room | Give it **Connect** and **Speak** in that room. A bot can be in only one room per server |
| `/vl` commands missing | Wait about a minute, restart Discord. Make sure the bot was invited with the link from **Bot settings** |
| YouTube search or play fails | Update yt-dlp, restart |
| No sound at all | Check ffmpeg is installed (`ffmpeg -version`); on Windows set `FFMPEG=` in `.env` to its full path |
| Windows: "running scripts is disabled" | Use `install.cmd`, or the full command `powershell -ExecutionPolicy Bypass -File .\install.ps1`. If the files came from a ZIP: right-click the ZIP → Properties → **Unblock** before extracting |
| Windows: task shows Running but the page won't open | Read `data\voicelink.log`. Or stop the task and run `npm start` in the folder to see the error |
| Windows: `ffmpeg` or `yt-dlp` not found after install | Close and reopen PowerShell, then re-run `install.ps1` (it saves their full paths in `.env`) |
| Windows: transcription says Python is missing | `python` may be only the Microsoft Store shortcut. Re-run `install.ps1 -Captions`, or install Python from python.org and set `PYTHON=` in `.env` |
| Transcription shows an error ("Cannot start Python" or a missing `faster_whisper`) | Install faster-whisper for the same Python VoiceLink uses, or set `PYTHON=` in `.env` to that Python |
| Token leaked | Portal → Bot → **Reset Token** right away, then paste the new one in VoiceLink |
| Forgot your password | There is no password reset. Sign in on a device that is still signed in and change it under **Account**. Tip: make a second admin account as a spare |
