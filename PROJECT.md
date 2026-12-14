# VoiceLink — Discord voice bridge

Rule: use fewer tokens; don't waste tokens.
Rule: every change → bug, UI/UX, vulnerability, code check.

## Goal
Multi-account web panel to run Discord bots in voice channels: hear the room live, talk (open mic / push-to-talk, chosen input device), TTS (EN / TL / Taglish), full bot control from web and Discord commands. Runs in background.

## Stack
- Node 22, discord.js v14, @discordjs/voice + @snazzah/davey (DAVE E2EE), opusscript, libsodium
- express + ws (one port), node:sqlite (db), ffmpeg (decode), msedge-tts (neural voices)
- Frontend: vanilla JS, AudioWorklet, SVG icons only (no emoji), PWA

## Accounts and roles
- Register / login (scrypt hash, httpOnly session cookie, login rate limit)
- First account = admin
- Admin panel: turn registration on/off, approve / disable / delete accounts, set admin role, see all bots and sessions
- Each account can add its own bot(s) (token encrypted at rest, AES-256-GCM, key from env)
- Share a bot with other accounts: role Controller (full control) or Listener (listen + chat only)

## Multi-user / presence
- Many bots run at once (one process manages all)
- One bot = one voice connection per server (Discord limit); can be in several servers at once
- Live presence: every viewer of a bot sees "In use by <account> on <device> — <server> / <room>", plus who is listening / talking
- Control lock per voice session: one active talker-controller; others see who holds it; owner/admin can take over

## Room view
- All people in the voice room: avatar, name, server mute/deaf, self mute/deaf, streaming, camera, speaking ring
- Per-user volume + local mute
- Voice channel text chat: history + live messages + send (needs Message Content intent)

## Bot control (web)
- Join any voice channel the bot can Connect+Speak, move to another channel, disconnect
- Self mute / self deafen, nickname, status
- Members (if bot has permission): server mute/deafen, move, disconnect — permission-checked
- TTS: language (EN / TL / Taglish auto), voice, rate; queue, skip, stop
- Soundboard: upload short clips (size/type limited), play, delete
- Follow user (bot auto-follows a member between channels)
- Record what you hear (browser WAV)
- Activity log (join/leave/move/commands)

## Discord slash commands (/vl ...)
- join [channel], leave, move <channel>, mute, deafen, tts <text> [lang], follow <user>, stop
- allow <user|role>, deny <user|role>, perms (list)
- Who can use them: bot owner's linked Discord ID, server admins, and users/roles granted via allow (stored per server)

## Audio path
- Listen: opus per user → decode → 48k mono frames tagged by user → WS → browser worklet mix
- Talk: getUserMedia(deviceId) → worklet → Int16 → WS → server mixer (mic + TTS + soundboard) → Opus → Discord
- Mixer always sends 20ms frames (silence when idle) = instant mic start

## Background
PWA + service worker, Media Session, audio element sink, wake lock, WS auto-reconnect; systemd unit for server.

## Security
CSP + headers, CSRF-safe (SameSite=Strict + Origin check), WS origin + session check, per-bot authorization on every API/WS action, input validation, upload limits, safe filenames, TTS text escaped (msedge-tts does not escape SSML), tokens never sent to client, timing-safe compares.

## Steps
1. [x] Plan
2. [x] Install dependencies
3. [x] DB, auth, admin, bot manager
4. [x] Voice: mixer, receiver, TTS, soundboard, presence/lock
5. [x] Slash commands + permissions
6. [x] Frontend: login, admin, bots, room, chat, controls, worklets, PWA
7. [x] Checks: bug / UI-UX / vulnerability / code
8. [x] Screenshots (DEMO=1 fake data)

## Status
v1 built. Tested in sandbox: auth, admin, sharing, lock/presence, mixer->Opus (50 frames/s), mic upload path, UI desktop+mobile, no console errors, npm audit 0.
Not testable here (no internet): real Discord login/voice, Edge TTS. Test on the Pi.
Recording saves .webm (not WAV).

## Files
server/: index.js (HTTP/API), hub.js (WebSocket, presence, actions), bot.js (Discord + /vl), session.js (voice session, lock, queue), mixer.js (Opus mixer, ffmpeg), tts.js, db.js, auth.js, demo.js
public/: index.html (SVG sprite), app.css, app.js, worklets.js, sw.js, manifest
deploy/voicelink.service

## Fixed during checks
- cookie v2 API, opusscript bitrate call, demo ID precision, null nodes rendered, layout height, tab overflow, mobile header/dock
- ffmpeg reads only from a pipe (blocks playlist/file tricks in uploads)
- mic auto-off when someone takes over

## Ideas next
- Kick other devices' sockets after a password change
- Per-user recording tracks

## Notes
- Discord voice needs DAVE E2EE → @snazzah/davey.
- Edge TTS needs internet from the server.
- Bot needs intents: Guilds, GuildVoiceStates, GuildMessages, MessageContent (enable in Developer Portal).

# v2 — Phases (recommended order)
Each phase: build → bug / UI-UX / vulnerability / code check → tick.

## Phase 1 — Live captions (speech-to-text)
- [x] Python worker (faster-whisper, int8, model via STT_MODEL, default base); Node spawns it, JSON over stdio
- [x] Per speaker: buffer decoded PCM while talking, cut at silence or 15 s, 16 kHz → worker queue (drop if backlog)
- [x] Language auto (English / Tagalog / Taglish) or fixed
- [x] Toggle per bot+server (controllers), off by default; stored in DB with speaker, text, time
- [x] Captions tab: live list, search, export .txt; graceful "STT not installed" state

## Phase 2 — Scheduled actions
- [x] Table schedules: once (date+time) or weekly (days + time), IANA time zone from browser
- [x] Actions: join channel, leave, TTS, play sound, mute/unmute, deafen/undeafen
- [x] Ticker every 15 s, runs once per slot, logs result; next-run preview
- [x] Auto-leave when bot is alone for N minutes (per bot setting)
- [x] Schedules tab: list, add, enable/disable, run now, delete

## Phase 3 — API keys + webhooks
- [x] API keys per bot (hashed, shown once, scopes, last used); Bearer auth on /api/v1 (no cookies, no CSRF surface)
- [x] POST /api/v1/bots/:id/actions {action, guild, ...}: tts, sound, join, leave, mute, deafen, stop, chat; rate limited
- [x] Outgoing webhooks: URL + secret, HMAC-SHA256 signature, events (member join/leave, bot disconnected, takeover, caption, command), 5 s timeout, no redirects
- [x] Integrations tab with curl examples

## Phase 4 — Granular share permissions
- [x] Rights: listen, chat, talk, tts, sound, move, self, moderate, follow, schedule, captions
- [x] Presets Listener / Controller / Custom; enforced in WS, REST and API scopes
- [x] Sharing UI with checkboxes

## Phase 5 — Persistent audit log
- [x] Table audit: time, bot, actor, source (web / discord / api / schedule / system), device, IP, action, detail; 90-day retention
- [x] Log tab reads DB with filters + CSV export; admin sees all bots

## v2 status
All 5 phases built and checked. Fixed during checks: async error wrapper (sync throws gave "Bad request"), search focus lost on re-render, bad-key rate limit on API, CSV formula injection guarded, LIKE wildcards escaped, schedule double-fire guard (slot marked before running).
Not testable here: real whisper model download/accuracy (blocked network; protocol tested with a fake worker), real Discord.
Notes: webhooks may target LAN (by design for Home Assistant).

# v3 — Phases
## Phase 6 — Backup & restore (admin)
- [x] Encrypted backup file (.vlbk): DB snapshot (VACUUM INTO) + sounds + secret key, tar+gzip, AES-256-GCM with passphrase (scrypt)
- [x] Restore: upload + passphrase → validate → stage → restart swaps files before DB opens
- [x] Optional daily auto-backup to BACKUP_DIR (e.g. another drive) with BACKUP_PASSPHRASE, keep 7

## Phase 7 — Sessions + two-factor login
- [x] Sessions list (device, IP, last seen, current), sign out one / all others; closes their live connections
- [x] TOTP 2FA (authenticator app): QR setup, confirm code, 8 recovery codes (hashed, shown once), disable with password + code
- [x] Login asks for code when enabled; replay-protected; admin can reset a user's 2FA

## Phase 8 — Health + auto-rejoin
- [x] Auto-rejoin after network drops (backoff, 5 tries); not after being kicked
- [x] Remember voice rooms; rejoin after server restart (per-bot toggle)
- [x] Admin health panel: CPU, load, temp, RAM, disk, uptime, STT; per bot gateway ping, voice ping, reconnects, listeners

## v3 status
Phases 6–8 built and checked. Tested: backup round trip + wrong passphrase + restore swap on restart; 2FA setup, login, wrong code, replay blocked, recovery code single-use; sessions list + sign out others; health endpoint.
Fixed during checks: health panel never started (interval cleared before mount), modal autofocus on long forms, link-button underline, password change now also drops other devices' live connections.
Not testable here: real Discord voice drop → auto-rejoin path.
