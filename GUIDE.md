# VoiceLink — Run Guide

Panel address: **https://192.168.1.157:3051** (any device on the same Wi-Fi).
First visit on a device: click **Advanced → Proceed** on the security warning (self-signed certificate).

---

## Option A: Run by hand (simple, stops when you close the terminal)

| Task | Command |
|---|---|
| Start | `cd ~/programming/voicelink && npm start` |
| Stop | Press **Ctrl + C** in that terminal |
| Restart | **Ctrl + C**, then `npm start` again |
| Demo mode (no Discord) | `npm run demo` |

## Option B: Run in the background (recommended, starts on boot)

### One-time setup (or to update/repair)
```bash
cd ~/programming/voicelink && ./install.sh
```
It checks Node 22+, ffmpeg, npm packages, yt-dlp and the HTTPS certificate, then installs and starts the service. Safe to re-run.

### Daily use
| Task | Command |
|---|---|
| Start | `sudo systemctl start voicelink` |
| Stop | `sudo systemctl stop voicelink` |
| Restart (after code changes) | `sudo systemctl restart voicelink` |
| Is it running? | `systemctl status voicelink` |
| Live logs | `journalctl -u voicelink -f` (Ctrl + C to exit) |
| Last 100 log lines | `journalctl -u voicelink -n 100` |
| Don't start on boot | `sudo systemctl disable voicelink` |
| Start on boot again | `sudo systemctl enable voicelink` |

> Use only one option at a time. If the service is running, `npm start` fails with "address already in use". Stop the service first.

---

## After changing code
- **Server files (`server/`)**: restart (Option A or B).
- **Page files (`public/`)**: just refresh the browser with **Ctrl + Shift + R**.

## Updating tools
| Task | Command |
|---|---|
| Reinstall packages | `cd ~/programming/voicelink && npm install` |
| Update YouTube downloader (if music breaks) | `~/.local/bin/yt-dlp -U` |
| Check Node version (needs 22.5+) | `node -v` |

## Common problems
| Problem | Fix |
|---|---|
| `address already in use :3051` | Something is already running. `sudo systemctl stop voicelink`, or close the other terminal. To find it: `sudo lsof -i :3051` |
| `No such built-in module: node:sqlite` | Node is too old. Install Node 22+ |
| Page won't load from phone | Use `https://` not `http://`. Check the Pi's IP with `hostname -I` |
| Listen / mic doesn't work | Must open the panel with `https://` |
| Chat shows no message text | Turn on **Message Content Intent** in the Discord Developer Portal → Bot, then restart |
| New `/vl` commands missing | Restart; wait about a minute for Discord to update |
| YouTube search/play fails | `~/.local/bin/yt-dlp -U`, then restart |
| Bot token leaked | Developer Portal → Bot → **Reset Token**, paste the new one in the panel |

## Where things are
| What | Where |
|---|---|
| Code | `~/programming/voicelink` |
| Database, sounds, secret key | `~/programming/voicelink/data` (back up from **Admin → Backup**) |
| HTTPS certificate | `~/programming/voicelink/certs` (delete the folder to go back to plain http) |
| Legal pages (ToS/Privacy) | `~/programming/voicelink-legal` → github.com/jpmb0816/voicelink-legal |

## Optional: Freesound (free sound effects search)
1. Get a free API key: https://freesound.org/apiv2/apply
2. Create `~/programming/voicelink/.env` with:
   ```
   FREESOUND_KEY=your_key_here
   ```
3. Restart VoiceLink. Then use **Sounds → Find online → Freesound**.
