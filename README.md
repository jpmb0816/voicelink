# VoiceLink

Web panel for Discord voice bots. Hear a voice room live, talk into it from your browser, send TTS (English, Tagalog, Taglish), and control the bot from the web or with `/vl` commands. Supports multiple accounts and multiple bots.

Project status, pending work and technical details: **[PROJECT.md](PROJECT.md)**.

## Requirements
- Node.js 22.5+ and ffmpeg (`sudo apt install ffmpeg`)
- Internet access from the server (Discord + Edge neural TTS)
- yt-dlp for music (`install.sh` installs it to `~/.local/bin`)
- HTTPS: `install.sh` makes a self-signed certificate in `certs/` (needed for Listen and the mic on other devices)

## Setup
On a Raspberry Pi / Debian, the easy way (installs everything and runs it in the background):
```bash
./install.sh             # then open https://<pi-ip>:3051
```
By hand: `npm install && npm start`. Full run/stop/restart/troubleshooting guide: **[GUIDE.md](GUIDE.md)**.
1. Open the site and create the first account. It becomes **admin**.
2. In the Discord Developer Portal: New Application → Bot → Reset Token. Turn on **Message Content Intent** (needed for room chat text).
3. In VoiceLink, click **Add bot**, paste the token, then open **Bot settings → Open invite link** to add it to a server.

## Features
- **Auto music turn-down**: music lowers while a real person talks (AI speech detector, Silero VAD in `models/`, run via `onnxruntime-node`) or a TTS/sound plays; live level graph and on/off switch under the music player. Settings: Bot settings → Voice detection.
- **Music** (Music tab): YouTube search (songs or playlists), paste YouTube / Spotify links (track, album, playlist; Spotify plays the YouTube match). Player with timeline, pause, ±10 s, previous/next, shuffle, repeat, volume, queue, private preview and "Listen privately" ↔ "Broadcast". Music ducks when people talk or TTS/sounds play.
- **TTS** (TTS tab): Edge neural voices for English, Tagalog, Taglish; recent TTS (remove one or clear all), saved phrases, "Add to soundboard".
- **Soundboards** (Sounds tab): Most used, Recent (remove one or clear all; play counts stay), Custom (upload, MyInstants, Freesound, direct link), This server and Discord defaults (played by Discord's real soundboard; locked sounds can play through the bot instead, with a toggle). Up to 8 sounds can play at once, each with its own stop button. Custom sounds have a player with timeline, pause, ±5 s, repeat, volume.
- **Sorting and profiles**: sort your soundboards, Discord sounds and saved phrases by name or age, or press **Arrange** and drag them. Each profile keeps its own arrangement, per account and bot; pick one from the Profile menu. Changes save to the selected profile.
- **Volumes**: master, music, TTS and soundboard, saved per server.
- **Chat** (Chat tab): voice-channel chat or any text channel, replies, @mention picker (sent as user IDs), highlighted mentions. Loaded only while the tab is open.
- **Saved across restarts**: recent history, music queue, current song position, volumes (limits in Bot settings).
- Temporary music cache in `data/cache` (wiped on every start, max 1 GB).

## Accounts and sharing
- Admin → turn **Allow new accounts** on or off, and choose whether new accounts need approval. You can also approve, disable, delete or promote accounts.
- Each account can add up to 10 bots. Tokens are stored encrypted (AES-256-GCM).
- Bot settings → **Share** with another account as **Controller** (full control) or **Listener** (listen and chat).
- Only one account controls a bot in a server at a time. Everyone else sees "In use by NAME (DEVICE) in SERVER / ROOM". The owner and admins can **Take over**.

## Discord commands
`/vl join|move|leave|mute|deafen|tts|stop|replay|music|skip|pause|follow|allow|deny|perms`
These work for the Discord app owner, members with Manage Server, and users or roles added with `/vl allow` (or in the panel under **Access**).

## Background use
- Install the site as an app (PWA). Audio plays through a media element with Media Session controls (lock screen play/pause, mic toggle), so it keeps running in the background.
- Optional: keep the screen awake. The connection reconnects by itself.
- Server: `deploy/voicelink.service` (systemd). Copy the app to `/opt/voicelink`, create the `voicelink` user, then run `sudo systemctl enable --now voicelink`.

## Clips and recording
- **Clips** tab: turn on clip mode to save the last 30 s to 5 min, or record everyone for up to 1 hour. Each person is saved as a separate track. The bot posts a notice in the room chat.
- In the editor: mute, solo, volume and noise suppression per person, trim, export (MP3, WAV, OGG, FLAC, M4A), add to the soundboard, or transcribe with speaker names (needs faster-whisper, see below).
- Recordings and the clip buffer survive a server restart: the recording continues in the same clip once the bot is back in the same channel (the restart itself is silent). If it is not back within 10 minutes, what was recorded is saved.
- Pick the transcription model (Tiny to Large v3 Turbo) in the Clips tab. Admins only; it applies to the whole server, live captions included. Bigger models are too slow for live captions on a Pi.
- A transcription can be paused, resumed later (also after a restart) or stopped.
- Clips are deleted after 7 days unless kept. They are not part of backups. Only owners have the `record` right until they grant it.

- `/vl clip [seconds]` saves the last moments (clip mode must be on) and posts the MP3. The editor can also post to any text channel (the bot needs Attach Files).
- Search finds words in transcribed clips. **Skip silence** cuts quiet parts.
- **Recording and storage**: turn recording off for the server or for one person, and set a size limit. Anyone can use `/vl recordme allow:False` to never be recorded; only they can undo it.

## Entrance sounds and hotkeys
**Sounds** tab: **Entrance sounds** plays a sound when someone joins. In **Edit**, give a sound a hotkey: one letter or number, active only while the page is focused and you are not typing. Hotkeys are stored in the browser.

## Copy sounds to another bot
**Sounds** tab: press **Select**, pick sounds (or Select all), then **Copy to bot**. You need the `sound` right on both bots. Copies are independent; sounds already there are skipped.

## Live captions
- Install on the server: `pip install faster-whisper`. The first time captions turn on, the model downloads (STT_MODEL=tiny|base|small, default base; STT_THREADS=4 on a Pi 5). Set STT=0 to disable.
- Turn captions on in the **Captions** tab. Choose Auto (Taglish), English or Tagalog. The bot posts a notice in the room chat when captions turn on. Transcripts are kept 30 days, and you can search them or export them as .txt.

## Schedules
**Schedules** tab: run once or weekly in your time zone. Actions: join, leave, TTS, sound, mute, deafen, captions. Owners can also set auto-leave after N minutes alone.

## API and webhooks (API tab, owner only)
- API keys are shown once, can be limited to certain actions, and are rate limited to 60 requests per minute.
  `POST /api/v1/bots/ID/actions` with `Authorization: Bearer vlk_...` and JSON `{"action":"tts","guild":"SERVER_ID","text":"Hello"}`.
  Actions: tts, sound (id or name), join, leave, mute, deafen, stop, chat, captions. `GET /api/v1/bots/ID/status`.
- Webhooks send POST JSON `{event, bot, ts, data}` with `X-VoiceLink-Signature: sha256=HMAC(secret, body)`. Events: member.join/leave, bot.join/leave, control.takeover, caption, command, schedule.run. Webhooks can call local addresses (for Home Assistant), so only add URLs you trust.

## Permissions
When sharing, use the Controller or Listener preset, or pick exact rights: listen, chat, talk, tts, sound, move, self, moderate, follow, schedule, captions, record (never included in a preset).

## Audit log
Every action from the web, Discord, the API, schedules and the system is saved with the actor, device and IP for 90 days. Bot owners see it in the **Log** tab and admins see all of it on the Admin page. Both can export to CSV.

## Backup and restore (Admin)
- **Download** makes an encrypted `.vlbk` file containing accounts, bot tokens, the encryption key, schedules, sounds and settings. You choose the passphrase. Without it the file can't be opened.
- **Restore** checks the file, then restarts the server and swaps in the data. Your previous data is kept in `data/pre-restore-*`. When running under systemd it comes back by itself. Otherwise, start it again.
- Automatic daily backups: set `BACKUP_DIR` (for example a folder on another drive) and `BACKUP_PASSPHRASE`. The last 7 are kept.
- If you set `VL_SECRET` in `.env`, keep the same value on the restored machine.

## Sessions and two-factor login
Account → **Signed-in devices** lets you sign out one device or all others; this also cuts their live connection. **Two-factor login** works with any authenticator app, comes with 8 one-time recovery codes, and blocks a code from being reused. Admins can reset two-factor for a user who lost their phone.

## Health and auto-rejoin
Admin → **System health** shows CPU, temperature, memory, disk, uptime and speech-to-text status, plus each bot's gateway ping, voice ping, listener count and reconnect count. If the voice connection drops, the bot retries after 3 s, 10 s, 30 s, 1 min and 2 min. It does not rejoin if someone disconnected it on purpose. With **Rejoin voice after restart** on (the default), bots go back to their rooms after the server restarts.

## Demo
`npm run demo` shows fake servers and members (login `demo` / `demo1234`). Use it only for testing.

## Notes
- A bot can be in one voice room per server (Discord limit). It can be in rooms on several servers at once.
- Discord voice uses DAVE end-to-end encryption, handled by `@snazzah/davey`.

## Legal
[Terms of Service](https://github.com/jpmb0816/voicelink-legal/blob/main/TERMS.md) · [Privacy Policy](https://github.com/jpmb0816/voicelink-legal/blob/main/PRIVACY.md)
