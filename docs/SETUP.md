# VoiceLink setup guide

From nothing to a working bot in a Discord voice room: create the Discord bot, install VoiceLink on Linux / Raspberry Pi or Windows, connect them, then run and maintain it.

**Contents**: [1. What you need](#1-what-you-need) · [2. Create the Discord bot](#2-create-the-discord-bot) · [3a. Install on Linux / Raspberry Pi](#3a-install-on-linux--raspberry-pi) · [3b. Install on Windows](#3b-install-on-windows) · [4. First run](#4-first-run) · [5. Use it from phones and other devices](#5-use-it-from-phones-and-other-devices) · [5b. Let friends connect from anywhere](#5b-let-friends-connect-from-anywhere) · [5c. Several devices and profiles](#5c-several-devices-and-profiles) · [6. Optional extras](#6-optional-extras) · [7. Configuration](#7-configuration) · [8. Running, stopping, updating](#8-running-stopping-updating) · [9. Troubleshooting](#9-troubleshooting)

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

**From the release** (recommended; no git needed): download and run the installer.
```bash
curl -L https://github.com/jpmb0816/voicelink/releases/latest/download/voicelink-server-linux.tar.gz | tar xz
cd voicelink
./install.sh
```
To update later, run the same two first lines in the same place (your data, `.env` and certificate stay), then `./install.sh` again.

**With git** (to follow the latest code):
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
3. Wait until it says **Installed.** The **VoiceLink tray icon** appears in the notification area (bottom right; it may be under the **^** arrow). To start VoiceLink, open **VoiceLink** on the desktop or in the Start menu: it starts the server, the tray icon and the panel in your browser.

**What it does**: installs Node.js LTS, ffmpeg and yt-dlp with winget, the npm packages, an HTTPS certificate and `.env`; opens the port in Windows Firewall for **Private** networks only; and adds:
- a background task **VoiceLink** that runs the server and restarts it if it stops (a crash, or after a backup restore). It runs `scripts\run.js`, which writes the log to `data\voicelink.log`. It does **not** start by itself: start it with **VoiceLink** (desktop or Start menu) or the tray icon, or turn on *Start the server when Windows starts* in the tray's settings (then it starts even before you sign in);
- a **tray icon** (see [8. Running, stopping, updating](#8-running-stopping-updating)), shown each time you sign in;
- **`VoiceLink.exe`**, built during the install from `installer\launcher.cs` with the C# compiler that comes with Windows. It starts the server, the tray icon and the panel (`VoiceLink.exe --tray`: only the tray icon, used at sign-in);
- **shortcuts**: *VoiceLink* on the desktop and in the Start menu (`VoiceLink.exe`), plus a Start menu folder **VoiceLink** with *VoiceLink logs*, *Restart VoiceLink*, *Repair VoiceLink* and *Uninstall VoiceLink*;
- an entry in **Settings → Apps → Installed apps** (Modify = repair, Uninstall = remove).

**Run it again = repair.** If VoiceLink is already installed, `install.cmd` repairs it: missing tools are installed again, packages and the task are fixed, and your port, settings, certificate and data are kept. Use it after an update too.

**Options** (PowerShell as administrator, in the folder): `powershell -ExecutionPolicy Bypass -File .\install.ps1` plus
- `-OpenAtLogin`: open the panel in your browser each time you sign in to Windows;
- `-Port 4000`: use another port (kept on later repairs);
- `-Captions` (or `-Transcribe`): also install Python and faster-whisper for clip transcription;
- `-AutoStart`: start the server when Windows starts (same as the tray setting; `-NoAutoStart` turns it off; a repair keeps the current choice);
- `-Start`: at the end, open VoiceLink (server, tray icon and panel);
- `-NoService`: no background task; the tray's *Start server* then runs `scripts\run.js` without it, or start it yourself with `npm start`.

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
6. In Discord, type `/vl` (bot control) or `/music` (music player) to see the bot's commands. If they don't show yet, wait a minute or restart Discord.

Check your Discord server lets the bot use voice: it needs **Connect** and **Speak** in the rooms it joins, and **Use Soundboard** (usually on for everyone) to play Discord's own sounds.

### Try the soundboard

1. Join a voice channel and open **Sounds → My soundboards**. Choose **Add sound → Upload a file** to add a short clip.
2. Open **Tools → Playback settings** and choose **Play in order**. Close **Tools** to return to the tiles.
3. Tap the same tile three times before the first play finishes. The green tile shows **+2** and the board's clock badge counts down as each waiting sound starts.
4. Select **Stop all** to stop sounds and speech and clear pending plays. Music continues. Discord controls native sounds and lets them finish.
5. Switch to **Discord sounds** using the pinned tabs. On small screens, the expand icon keeps the switcher and **Stop all** visible while giving the tiles more space.

If playback works but the queue indicators are missing after an upgrade, restart the updated VoiceLink server and reload the browser tab. **Overlap sounds** and **Replace current sound** play immediately, so they do not build a waiting list.


Try it without Discord: `npm run demo` starts with fake servers and members (sign in with `demo` / `demo1234`). Don't use demo mode for real use.

---

## 5. Use it from phones and other devices
- Use the computer's local IP: on Linux `hostname -I`, on Windows `ipconfig` (IPv4 Address). Open `https://<ip>:3051`.
- Always use **https://**. Browsers only allow listening and the microphone on secure pages.
- The certificate is made for the IPs the computer had when `npm run cert` ran. If the IP changes, run `npm run cert -- --force` and restart. A fixed IP (DHCP reservation in your router) avoids this.
- On a phone, use the browser menu → **Add to Home screen / Install app**. Audio then keeps playing in the background with lock-screen controls.
- **Outside your home**: don't forward the port on your router. Put VoiceLink online with a tunnel, or use [Tailscale](https://tailscale.com): see [5b](#5b-let-friends-connect-from-anywhere). (If Tailscale Serve must use the same port as VoiceLink, set `HOST=<lan-ip>,127.0.0.1`, section 7.)

---

## 5b. Let friends connect from anywhere
Your friends need a link to your VoiceLink server: in a browser, or in the [Windows soundboard app](../desktop/README.md). At home, the local links (section 5) work. For friends in their own homes, pick one of these.

### Option 1 (best): put VoiceLink online
Friends just open one link, from any device, and install nothing. Choose one:

- **Tailscale Funnel** (from the computer that runs VoiceLink, no router changes). Install [Tailscale](https://tailscale.com/download) on it and sign in, then:
  ```bash
  sudo tailscale funnel --bg https+insecure://localhost:3051    # Windows: tailscale funnel --bg https+insecure://localhost:3051
  ```
  The link is `https://<machine-name>.<your-tailnet>.ts.net`, with a real certificate (no warning). `tailscale funnel status` shows it; `tailscale funnel --https=443 off` stops it.
- **Cloudflare Tunnel** (needs a free Cloudflare account and a domain on it). Install `cloudflared`, create a tunnel to `https://localhost:3051` with *No TLS Verify* on, and give it a hostname such as `voicelink.example.com`. To try it without a domain: `cloudflared tunnel --url https://localhost:3051 --no-tls-verify` prints a temporary `trycloudflare.com` link.
- **A cloud server (VPS)**, for example a small Linux VPS, or a free ARM one. Install VoiceLink there with `./install.sh` (section 3a), open the port in the provider's firewall, or put [Caddy](https://caddyserver.com) in front for a domain with a real certificate.

With Funnel, Cloudflare Tunnel or Caddy in front, add `TRUST_PROXY=loopback` to `.env` and restart (section 7). VoiceLink then accepts the public address and sees the real visitor addresses.

**Before going online**, because anyone can reach the sign-in page:
- in **Admin**, keep **Allow new accounts** off, or on with **Require admin approval**;
- turn on **two-factor** for admin accounts (Account menu), and use long passwords;
- keep VoiceLink updated, and make a backup (Admin → Backup).

### Option 2: Tailscale on every computer
If you can't put it online, make a private network with [Tailscale](https://tailscale.com) (free for personal use). Nothing is open to the internet.

1. Install Tailscale on **the computer that runs VoiceLink**, on **your computer** and on **each friend's computer or phone**, and sign in on each.
2. Share the VoiceLink machine with your friends: [Tailscale admin console](https://login.tailscale.com/admin/machines) → the VoiceLink machine → **⋯ → Share** → send them the invite. They accept it with their own Tailscale account (they don't join your whole network).
3. Friends open `https://<tailscale-ip>:3051` (the `100.x.x.x` address). **Admin → Let friends connect** in the panel, and the tray icon's **Copy Tailscale link** on Windows, show this link.
4. If the panel shows a **certificate** badge next to the Tailscale link, Tailscale was installed after the certificate was made: run `npm run cert -- --force` in the VoiceLink folder and restart VoiceLink.

To skip the certificate warning, use **Tailscale Serve** on the VoiceLink computer: `tailscale serve --bg https+insecure://localhost:3051`. Friends then open `https://<machine-name>.<your-tailnet>.ts.net`, and you add `TRUST_PROXY=loopback` to `.env`.

### Then, for each friend
1. Send them the link (Option 1 or 2).
2. They create an account, if you allow sign-ups, or you make one for them. Or they use the **Windows soundboard app** and sign in with Discord: no VoiceLink account is needed (the admin turns it on in **Bot settings → Desktop soundboard app**).
3. Give them access in the bot's **Access** tab, or in Discord with `/vl allow`. Discord access types: **Commands** (`/vl`), **Music player** (`/music` only), **Custom sounds**, **Discord sounds**, **Add sounds** (Windows app). `/vl help` shows each person what they can use.

---

## 5c. Several devices and profiles
Run the same bot on **one device at a time**. If the same bot runs on two VoiceLink servers at once (for example a Raspberry Pi and your Windows PC), the two fight. Each one sees the other's voice connection as its own dropping and joins again, so the bot keeps leaving voice and coming back.

**What VoiceLink does about it** (VoiceLink 1.2 or newer, on both devices):
- **Without any setup**: Discord tells each server which session put the bot in voice. When a server sees the bot in voice from somewhere else, it steps back: it leaves its own voice connection quietly (without kicking the other one out), stops rejoining and stops answering `/vl` commands. The panel then says **"<Bot> is in use on another device"**, with **Take over here**. Taking over makes the other side step back in turn, so there is no loop. If the other device takes the bot straight back, the panel says so: that device probably runs an older VoiceLink or another program. Update it, or stop the bot there.
- **With linked devices** (Admin → *This device, profiles and linked devices*), the panel also names the device (**"in use on Pi5"**). **Take over here** stops the bot on that device first and keeps it stopped there, also after a restart, until it is started there again. When both start the same bot, the one that started later steps back, even before anyone joins voice.
- **In the Windows soundboard app**, a paused bot shows **"In use on <device>"**: connect the app to the VoiceLink server on that device (the app keeps each server and account in its saved accounts, so switching back is one click), or take the bot over here.

**Device name and ID**: Admin shows this device's name (edit it, for example "Pi5" or "Gaming PC") and its ID. The Windows tray icon shows the name and the profile.

**Link two devices** (do this once):
1. On the first device (for example the Pi): Admin → **Show pairing code**. It shows an 8-digit code (valid 10 minutes) and this device's addresses.
2. On the other device: Admin → **Link to a device…**, enter one of those addresses and the code, then **Link**.

The two devices must reach each other: on the same home network, both on **Tailscale** (works from anywhere, section 5b), or at an online address. They trust each other's certificate from the first link. If a device is reinstalled with a new certificate, unlink it and link it again.

**Copy all data** between linked devices (accounts, bots, sounds, soundboards, schedules and settings): in the linked device's **⋯** menu, choose **Get all data from …** (replaces this device's current profile) or **Send my data to …** (replaces the other device's current profile). The replaced data is kept in a `pre-restore-…` folder, and the device that receives the data restarts. The copy happens once: later changes are not synced. Copy the data when you move the bot to another device.

**Profiles**: one server can keep several separate sets of data. Each profile has its own bots, sounds, soundboards, schedules and settings. Admin → **Profiles**:
- **Create**: a new profile starts empty, with the same accounts (so you stay signed in).
- **Use**: VoiceLink restarts and shows only that profile's bots and data. The other profiles stay saved, and switching back brings them back.
- **Rename** or **Delete** (not the profile in use; Default cannot be deleted).

For example, the Pi uses the *Default* profile with your main bot, and the Windows PC uses a *Test* profile with a second bot, so they never fight. The profiles are in `data/` (Default) and `data/profiles/<id>/`. The device name, the profiles list and the linked devices are in `data/device.json`, `data/profiles.json` and `data/peers.json`, shared by all profiles.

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

**Windows: the tray icon.** Click the VoiceLink icon in the notification area (left or right click). It shows the version, whether the server runs and since when, the port, and whether it starts with Windows. The icon has a green dot while the server runs, an orange dot while it starts or stops, and is grey when it is stopped.

- **Open panel**, **Copy link for this PC** (`https://localhost:3051`) and **Copy link for phones and other devices** (`https://<this PC's IP>:3051`);
- **Start server**, **Stop server**, **Restart server** (no admin rights needed);
- **Show log**, **Open VoiceLink folder**, **Setup guide**;
- **Settings**: *Start the server when Windows starts* (off by default; changing it asks for admin rights), *Show this icon when I sign in*, *Open the panel when I sign in*, *Notify me when the server starts or stops*;
- **Quit**: stops the server, then closes the tray icon. Open **VoiceLink** to start everything again.

**VoiceLink** (desktop, Start menu, `VoiceLink.exe`) starts the server if it is stopped, shows the tray icon and opens the panel once the server answers. At sign-in only the tray icon is shown; the server starts only when you open VoiceLink or click *Start server* (or with Windows, if you turn that on). Its own settings are in `%APPDATA%\VoiceLink\tray.json`.

**Windows (scheduled task from `install.ps1`)**, in PowerShell:

| Task | Command |
|---|---|
| Start / stop | tray icon, or `Start-ScheduledTask VoiceLink` / `Stop-ScheduledTask VoiceLink` |
| Status | tray icon, or `Get-ScheduledTask VoiceLink` (State: Running) |
| Start with Windows (on / off) | tray icon → Settings, or `install.cmd -AutoStart` / `install.cmd -NoAutoStart` |
| Restart | tray icon, Start menu → VoiceLink → *Restart VoiceLink*, or `restart.cmd` |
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
| `/vl` or `/music` commands missing | Wait about a minute, restart Discord. Make sure the bot was invited with the link from **Bot settings** |
| Log: "Could not register slash commands in …" | Re-invite the bot with the link from **Bot settings** (it needs the `applications.commands` scope), then restart VoiceLink |
| Log: "Music stopped: 3 songs in a row failed to play" | Check the internet connection, then update yt-dlp (`yt-dlp -U`, or the curl line above) |
| YouTube search or play fails | Update yt-dlp, restart |
| No sound at all | Check ffmpeg is installed (`ffmpeg -version`); on Windows set `FFMPEG=` in `.env` to its full path |
| Windows: "running scripts is disabled" | Use `install.cmd`, or the full command `powershell -ExecutionPolicy Bypass -File .\install.ps1`. If the files came from a ZIP: right-click the ZIP → Properties → **Unblock** before extracting |
| Windows: task shows Running but the page won't open | Read `data\voicelink.log`. Or stop the task and run `npm start` in the folder to see the error |
| Windows: `ffmpeg` or `yt-dlp` not found after install | Close and reopen PowerShell, then re-run `install.ps1` (it saves their full paths in `.env`) |
| Windows: transcription says Python is missing | `python` may be only the Microsoft Store shortcut. Re-run `install.ps1 -Captions`, or install Python from python.org and set `PYTHON=` in `.env` |
| Transcription shows an error ("Cannot start Python" or a missing `faster_whisper`) | Install faster-whisper for the same Python VoiceLink uses, or set `PYTHON=` in `.env` to that Python |
| Token leaked | Portal → Bot → **Reset Token** right away, then paste the new one in VoiceLink |
| Forgot your password | There is no password reset. Sign in on a device that is still signed in and change it under **Account**. Tip: make a second admin account as a spare |

### Optional local Qwen3-TTS on Linux

Edge remains the default. To enable offline English synthesis, install Git, CMake, a C++17 toolchain, curl and GNU coreutils. Build [qwentts.cpp](https://github.com/ServeurpersoCom/qwentts.cpp) separately from VoiceLink and download the two [GGUF files](https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF) as the service user.

```bash
mkdir -p "$HOME/qwen-tts" && cd "$HOME/qwen-tts"
git clone https://github.com/ServeurpersoCom/qwentts.cpp.git
git -C qwentts.cpp checkout f7e9ad57e01b2fb6a3f55785d683e09a19cc0153
git -C qwentts.cpp submodule update --init --recursive
cmake -S qwentts.cpp -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2 --target qwen-tts
for f in qwen-talker-0.6b-customvoice-Q4_K_M.gguf qwen-tokenizer-12hz-Q8_0.gguf; do
  curl -fL "https://huggingface.co/Serveurperso/Qwen3-TTS-GGUF/resolve/main/$f" -o "$f"
done
pwd
```

Set `VL_QWEN_DIR` in VoiceLink's `.env` to the absolute directory printed by `pwd`. From the VoiceLink folder, run `node --env-file=.env scripts/test-qwen.js` to check generation and caching. Restart VoiceLink and choose **TTS → Voice settings → Speech engine → Qwen3-TTS · Local**. Preview a short phrase before speaking. The progress bar tracks model loading, text preparation, speech generation and audio decoding. During speech generation it advances with the frames produced against the 20-second limit. The final audio length is unknown until Qwen finishes speaking. Select **Cancel** to stop a preview, room request or soundboard save. A shared generation continues if someone else still needs it. Generation buttons stay disabled until the request finishes. If autoplay is blocked, press Play in the preview player. The player lets you replay without generating again. The same text and voice can reuse one of the last 24 clips in server memory. Saving to the soundboard keeps a permanent copy.

The local engine uses English at normal speed and accepts up to 100 characters. It rejects audio at the 20-second cutoff. A new generation needs 2.25 GiB available RAM on Linux, runs at low priority, and times out after 150 seconds. Only one distinct phrase can generate at a time. A failed local request never falls back to Edge. API clients can add `"engine":"qwen","voice":"aiden"` to a TTS action. Discord slash commands and schedules use Edge.

#### Optional Filipino voice for local Qwen

On the Pi with the experimental NOESIS conversion, select **Qwen3-TTS · Local → Voice → NOESIS · Tagalog / Taglish (beta)**. Try “Kumusta ka?” or “Tara, join ka na!” first. The accent can vary and English words in mixed phrases may sound unusual. This is a separate 1.7B model with a single automatic voice. The English presets continue to use the original 0.6B model.

This option needs the shared codec in `VL_QWEN_DIR` and a separate `VL_NOESIS_DIR` with a compatible `build/qwen-tts` and `noesis-fil-Q4_0.gguf`. The latter is a custom CPU conversion of [NOESIS Talker Combo](https://huggingface.co/AMAImedia/NOESIS-Qwen3-TTS-1.7B-Talker-Combo-LLM2-ASR2-BF16) with the Austronesian adapter applied at scale 0.32 before quantization. A generic GGUF download lacks this adapter. The runtime uses automatic language selection. Model weights and the experimental build are external to the VoiceLink installer.

NOESIS needs 2.75 GiB available RAM to start a new phrase. Use up to 50 characters and less than 6 seconds of audio. The cache and cancel controls work as for English. For API actions use `"engine":"qwen","voice":"noesis-fil"`.

### Remote Qwen3-TTS on a Windows PC

The remote engine runs on a Windows 10/11 x64 CPU. The Pi manages Discord, audio mixing, and control. This is optional. Existing local speech and Edge settings keep working.

1. Download `VoiceLink-Qwen-Windows-x64.zip` from [PiShare](https://pi-5-john.tailba7c12.ts.net:8690/#/public) or [PiShare on home Wi-Fi](http://192.168.1.40:8690/#/public). Allow about 5 GB for the ZIP and extracted files.
2. Extract the **whole folder** to an SSD if possible. Start `Start.cmd` and keep the window open. Node, CPU binaries and models are included. If asked, allow the program on your trusted private network. The Pi connects to TCP 8765. Keep this port off the public internet.
3. Copy the complete line beginning with `VLQ1|` for the PC address the Pi can reach. Usually this is the home LAN address, or the Tailscale IPv4 address if both devices use Tailscale.
4. In VoiceLink, open **Admin → Remote Qwen**, paste the private pairing code, and press **Test and save**. VoiceLink checks the PC certificate and the code before saving it encrypted in the active profile. A blank field retests the saved connection. **Disconnect** removes the pairing from this profile.
5. Select **TTS → Voice settings → Speech engine → Qwen3-TTS · Remote PC**. Pick an English voice or **NOESIS · Tagalog / Taglish (beta)**. Preview a short phrase. Repeating the same text and voice can use the PC's cache. The first generation after a model change or ten idle minutes includes model loading.

The remote engine uses the same limits and controls as the corresponding local voices. Cancelling a request closes its connection and stops active synthesis. A failed remote request does not fall back to Edge or the Pi. If a PC changes address, copy its new code and pair again. To revoke a code on the PC, close the program, remove `pairing-private.json` and restart it. Never share this file or a paired installation folder.

API clients with TTS scope can use `"engine":"remote","voice":"aiden"` or `"engine":"remote","voice":"noesis-fil"`. The PC receives the selected voice and text. The Pi keeps Discord credentials and sends the audio to the room. The remote server does not require a VoiceLink bot token.
