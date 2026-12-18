# VoiceLink

Web panel for Discord voice bots. Hear a voice room live, talk into it from your browser, play music, TTS (English, Tagalog, Taglish) and soundboards, record clips, and control the bot from the web, from Discord with `/vl`, or through an API. Supports multiple accounts and multiple bots.

Project status, pending work and technical details: **[PROJECT.md](PROJECT.md)**. Run/stop/troubleshooting: **[GUIDE.md](GUIDE.md)**.

## Scope
- **Self-hosted**, one server (built and tested on a Raspberry Pi 5, Debian). Each install has its own accounts, bots and data.
- **Bring your own bot**: every bot is a Discord application you create; VoiceLink runs it with your token.
- **For private use**: friends, a home network or Tailscale. It is not a public multi-tenant service.
- Not included: video or screen sharing, Discord user accounts (bots only), automated tests.

## Requirements
- Linux (Debian / Raspberry Pi OS), Node.js 22.5+, ffmpeg, openssl
- Internet access from the server (Discord, Edge neural TTS, YouTube)
- yt-dlp for music (installed by `install.sh` to `~/.local/bin`)
- Optional: Python 3 + `faster-whisper` for captions and transcription
- HTTPS is required for Listen and the mic on other devices (`install.sh` makes a self-signed certificate in `certs/`)

## Installation
**Easy way** (installs Node 22, ffmpeg, npm packages, yt-dlp, a certificate, a systemd service, and opens the port to the home network in UFW if it is on):
```bash
git clone <repo> voicelink && cd voicelink
cp .env.example .env     # optional, see Configuration
./install.sh             # run without sudo; re-run any time to update/repair
```
Then open `https://<server-ip>:3051` and click **Advanced → Proceed** on the certificate warning (once per device).

**By hand**: `npm install && npm start` (`npm start` reads `.env`; stops when the terminal closes).

**Hardened service** (optional): `deploy/voicelink.service` runs as a `voicelink` user from `/opt/voicelink`. Copy the app there, create the user, `sudo cp deploy/voicelink.service /etc/systemd/system/`, then `sudo systemctl enable --now voicelink`.

**Captions / transcription** (optional): `pip install faster-whisper`. The model downloads on first use.

### First run
1. Create the first account. It becomes **admin**.
2. Discord Developer Portal → New Application → Bot → Reset Token. Turn on **Message Content Intent** (for room chat text; without it the bot still works, but chat from others is empty).
3. VoiceLink → **Add bot** → paste the token → **Bot settings → Open invite link** to add it to a server. The bot needs Connect and Speak in voice rooms, and Attach Files where clips are posted.

## Configuration (`.env`)
| Variable | Use |
|---|---|
| `PORT` | Default 3051 |
| `HOST` | Bind addresses, comma-separated (e.g. `192.168.1.40,127.0.0.1` so Tailscale Serve can share the port). Unset = all |
| `VL_SECRET` | 64 hex chars, encrypts bot tokens. Unset = `data/secret.key` is generated. **Never change it on an existing install**: saved tokens stop decrypting |
| `TRUST_PROXY` | Set (e.g. `1` or `loopback`) when behind a reverse proxy |
| `VL_DATA`, `FFMPEG`, `YTDLP`, `PYTHON` | Custom paths |
| `BACKUP_DIR`, `BACKUP_PASSPHRASE` | Daily encrypted backups (last 7 kept) |
| `STT`, `STT_MODEL`, `STT_THREADS` | `STT=0` disables speech-to-text; model `tiny`/`base`/`small` (default base); 4 threads on a Pi 5 |
| `FREESOUND_KEY` | Freesound search ([get a key](https://freesound.org/apiv2/apply)) |

The service made by `install.sh` reads `.env`. An older unit without `EnvironmentFile=` ignores it: re-run `./install.sh` to fix. Values in `.env` override the service's `Environment=` lines, so keep unused keys commented out, not empty.

## Features
- **Voice room**: listen live, talk (open mic or push-to-talk), per-person volume and local mute, see who speaks/streams. Join, move, leave, self mute/deafen, nickname, follow a person; mute, deafen, move or disconnect members. Record what you hear (.webm).
- **Music** (Music tab): YouTube search (songs or playlists), YouTube / Spotify links (track, album, playlist; Spotify plays the YouTube match). Timeline, pause, ±10 s, previous/next, shuffle, repeat, volume, queue, private preview, "Listen privately" ↔ "Broadcast".
- **Auto music turn-down**: music lowers while a real person talks (Silero VAD in `models/`, via `onnxruntime-node`) or a TTS/sound plays; live level graph and on/off switch. Settings: Bot settings → Voice detection.
- **TTS** (TTS tab): Edge neural voices; recent list (remove one or clear all), saved phrases, "Add to soundboard".
- **Soundboards** (Sounds tab): Most used, Recent (remove one or clear all; play counts stay), Custom (upload, MyInstants, Freesound, direct link), This server and Discord defaults (played by Discord's soundboard; locked sounds can play through the bot instead, with a toggle). Up to 8 sounds play at once (Bot settings: 2 to 24; more uses more CPU), each with its own stop button. Custom sounds have a player with timeline, pause, ±5 s, repeat, volume.
- **Sorting and profiles**: sort soundboards, Discord sounds and saved phrases by name or age, or press **Arrange** and drag. Each profile keeps its own arrangement, per account and bot (Profile menu).
- **Entrance sounds and hotkeys**: play a sound when someone joins (first 10 s, at most once a minute). In **Edit**, give a sound a one-key hotkey (works only while the page is focused and you are not typing; stored per browser).
- **Copy sounds**: **Select** → **Copy to bot**. Needs the `sound` right on both bots; duplicates are skipped.
- **Volumes**: master, music, TTS and soundboard, saved per server.
- **Chat** (Chat tab): voice-channel or any text channel, replies, @mention picker, highlighted mentions.
- **Saved across restarts**: recent history, music queue and position, volumes. Music cache in `data/cache` (max 1 GB, wiped on start).

## Clips and recording (Clips tab)
- Clip mode keeps the last 5 min; save 30 s to 5 min. Or record everyone for up to 1 hour. Each person is a separate track; the bot posts a notice in the room chat.
- Editor: mute, solo, volume, noise suppression per person, trim, skip silence; export MP3, WAV, OGG, FLAC, M4A; add to soundboard; post to a text channel; transcribe with speaker names; search transcripts.
- Transcription can be paused, resumed (also after a restart) or stopped. Model (Tiny to Large v3 Turbo) is picked by admins and applies to live captions too.
- Recordings survive a restart: they continue in the same clip once the bot is back in the channel (within 10 min, otherwise what was recorded is saved).
- Clips are deleted after 7 days unless kept. Optional storage size limit (deletes the oldest unkept).
- Recording can be turned off per server or per person. Anyone can run `/vl recordme allow:False` to never be recorded; only they can undo it. Only owners have the `record` right until they grant it.

## Captions
**Captions** tab: Auto (Taglish), English or Tagalog. The bot posts a notice when captions turn on. Transcripts are kept 30 days, searchable, exportable as .txt.

## Schedules
**Schedules** tab: once or weekly, in your time zone. Actions: join, leave, TTS, sound, mute, deafen, captions. Owners can set auto-leave after N minutes alone.

## Accounts, sharing and permissions
- Admin: allow new accounts, require approval, approve, disable, delete or promote accounts.
- Up to 10 bots per account. Bot names must be unique. Tokens are stored encrypted (AES-256-GCM).
- Bot settings → **Share** as **Controller** (full control), **Listener** (listen and chat), or exact rights: listen, chat, talk, tts, sound, move, self, moderate, follow, schedule, captions, record (never in a preset).
- One account controls a bot per server at a time. Others see "In use by NAME (DEVICE) in SERVER / ROOM"; the owner and admins can **Take over**.
- Account → **Signed-in devices** (sign out one or all others) and **Two-factor login** (any authenticator app, 8 recovery codes). Admins can reset 2FA.

## Discord commands
`/vl join|move|leave|mute|deafen|tts|stop|replay|music|skip|pause|clip|recordme|follow|allow|deny|perms|sounds|soundpanel`
- Allowed for the Discord app owner, members with Manage Server, and people given access with `/vl allow` or in the panel's **Access** tab. Access is per person and per permission: *Commands*, *Custom sounds*, *Discord sounds*. It is stored in VoiceLink; Discord roles are not used. `recordme` is open to everyone.
- **Soundboard inside Discord**: `/vl sounds` opens a private panel (only you see it) with all *Custom* or *Discord* sounds in one scroll, grouped and coloured by board. `/vl soundpanel` posts a button that opens it for anyone with access. Sound access does not give access to other commands. Users must be in the bot's voice channel; sounds from different people play together.
- `/vl clip [seconds]` posts the last moments as MP3 (clip mode must be on; bot needs Attach Files).

## API and webhooks (API tab, owner only)
- API keys are shown once, can be limited to certain actions, 60 requests/min per key.
  `POST /api/v1/bots/ID/actions` with `Authorization: Bearer vlk_...` and JSON `{"action":"tts","guild":"SERVER_ID","text":"Hello"}`. Actions: tts, sound (id or name), join, leave, mute, deafen, stop, chat, captions. Status: `GET /api/v1/bots/ID/status`.
- Webhooks POST `{event, bot, ts, data}` with `X-VoiceLink-Signature: sha256=HMAC(secret, body)`. Events: member.join/leave, bot.join/leave, control.takeover, caption, command, schedule.run. Webhooks may call local addresses (e.g. Home Assistant): only add URLs you trust.

## Admin
- **Audit log**: every action (web, Discord, API, schedules, system) with actor, device and IP, kept 90 days. Owners see the **Log** tab, admins see all. CSV export.
- **Backup**: encrypted `.vlbk` (accounts, tokens, encryption key, schedules, sounds, settings) with your passphrase. **Restore** checks the file, restarts and swaps data; old data stays in `data/pre-restore-*`. Clip audio is not backed up. Keep the same `VL_SECRET` on the restored machine.
- **System health**: CPU, temperature, memory, disk, uptime, speech-to-text status, and per bot: gateway/voice ping, listeners, reconnects.
- **Auto-rejoin**: on a voice drop the bot retries after 3 s, 10 s, 30 s, 1 min, 2 min (not if disconnected on purpose). With **Rejoin voice after restart** on (default), bots return to their rooms after a restart.

## Background use
Install the site as an app (PWA). Audio uses Media Session controls (lock-screen play/pause, mic toggle) so it keeps running in the background; the connection reconnects by itself. Optional: keep the screen awake.

## Limits
| What | Limit |
|---|---|
| Bots per account | 10 |
| Voice rooms | 1 per bot per server (Discord rule); several servers at once is fine |
| Sounds / boards per bot | 200 / 30 |
| Sounds playing at once | 8 by default (2 to 24) |
| Layout profiles per account and bot | 20 |
| Sound upload or import | 3 MB |
| TTS text | 500 characters |
| Clip buffer / recording / clip as sound | 5 min / 1 hour / 120 s |
| Clip posted to Discord | about 9.5 MB (about 39 min) |
| Kept for | clips 7 days, captions 30 days, logins 30 days, audit log 90 days |
| API | 60 requests/min per key |

## Known limitations
- Self-signed certificate: each device must accept the warning once.
- YouTube playback depends on yt-dlp; when music breaks, update it (re-run `./install.sh`).
- Models bigger than Base are too slow for live captions on a Pi.
- Hotkeys only work while the panel is focused.
- A server restart leaves a silent gap in a recording; skip silence shortens gaps to about a second, it doesn't remove them.
- Not yet tested in a real call: `/vl clip`, `/vl recordme`, Discord sound panel clicks, entrance sounds, real clip upload, clip size limit (see PROJECT.md).
- Discord voice uses DAVE end-to-end encryption via `@snazzah/davey`; Discord changes to it may need a package update.

## Recent changes
- **2026-12-17**: Discord sound panel (`/vl sounds`, `/vl soundpanel`) with its own access types; new **Access** tab (per person, per permission, no Discord roles); unique bot names; sounds-at-once limit is a bot setting.
- **2026-12-17**: up to 8 overlapping sounds with separate stop buttons; locked Discord sounds play through the bot.
- **2026-12-16**: sorting, drag-and-drop and layout profiles; remove one / clear all in Recent; terms and privacy policy linked.
- **2026-12-15**: clips and recording, editor, transcription, copy sounds between bots, entrance sounds, hotkeys.

Full history: PROJECT.md §12.

## Demo
`npm run demo` shows fake servers and members (login `demo` / `demo1234`). Testing only.

## Legal
[Terms of Service](https://github.com/jpmb0816/voicelink-legal/blob/main/TERMS.md) · [Privacy Policy](https://github.com/jpmb0816/voicelink-legal/blob/main/PRIVACY.md)
