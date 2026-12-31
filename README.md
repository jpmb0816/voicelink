# VoiceLink

Web panel for Discord voice bots. Hear a voice room live, talk into it from your browser, play music, TTS (English, Tagalog, Taglish) and soundboards, record clips, and control the bot from the web, from Discord with `/vl`, or through an API. Supports multiple accounts and multiple bots.

**Full setup guide (Discord bot, Linux / Raspberry Pi, Windows): [docs/SETUP.md](docs/SETUP.md)**. Developer notes: [PROJECT.md](PROJECT.md).

## Scope
- **Self-hosted** on one computer: Linux / Raspberry Pi (built and tested on a Pi 5) or Windows 10/11. Each install has its own accounts, bots and data.
- **Bring your own bot**: every bot is a Discord application you create; VoiceLink runs it with your token.
- **For private use**: friends, a home network or Tailscale. It is not a public multi-tenant service.
- Not included: video or screen sharing, Discord user accounts (bots only).

## Requirements
- Linux (Debian, Ubuntu, Raspberry Pi OS) or Windows 10/11
- Node.js 22.9+, ffmpeg, yt-dlp (the installers set these up)
- Optional: Python 3 + `faster-whisper` for clip transcription
- A Discord bot token (see the [setup guide](docs/SETUP.md#2-create-the-discord-bot))

## Quick start
**Downloads** ([Releases](https://github.com/jpmb0816/voicelink/releases/latest)):

| For | File |
|---|---|
| Server on Raspberry Pi 5 / Linux | `voicelink-server-linux.tar.gz` |
| Server on Windows 10/11 | `VoiceLink-Setup-x.y.z.exe` |
| Soundboard app for friends (Windows client) | `VoiceLink-Soundboard-Setup-x.y.z.exe` |

**Friends in other homes**: best, put VoiceLink online (Tailscale Funnel, Cloudflare Tunnel or a VPS) so they just open a link; otherwise install Tailscale on the server, your computer and each friend's. See [docs/SETUP.md, 5b](docs/SETUP.md#5b-let-friends-connect-from-anywhere). The panel's **Admin → Let friends connect** and the Windows tray icon show the links.

**Linux / Raspberry Pi**
```bash
curl -L https://github.com/jpmb0816/voicelink/releases/latest/download/voicelink-server-linux.tar.gz | tar xz && cd voicelink
./install.sh            # again later = repair/update; ./uninstall.sh removes it
```
Or from git:
```bash
git clone https://github.com/jpmb0816/voicelink.git && cd voicelink
./install.sh            # again later = repair/update; ./uninstall.sh removes it
```
It adds a service that starts on boot and a **VoiceLink** app-menu entry. Add `--open-at-login` to open the panel when you sign in.

**Windows**: run **`VoiceLink-Setup-x.y.z.exe`** from the GitHub Releases page (or build it: `npm run build:installer`). It asks for a folder (default `C:\VoiceLink`). Without the setup: download the ZIP, extract it and **double-click `install.cmd`**. It installs everything with winget, adds a background task that restarts VoiceLink if it stops, a **VoiceLink** app (desktop and Start menu: starts the server, a tray icon and the panel), a tray icon (start / stop / restart, links, log, settings, Quit stops the server; the server starts only when you start it, or with Windows if you turn that on), and an entry in Settings → Apps. Run it again to repair; remove with **Uninstall VoiceLink** (an .exe when installed with the setup) in the Start menu or Settings → Apps. **Soundboard app** for Windows (sign in with Discord): `VoiceLink-Soundboard-Setup-x.y.z.exe`, see [desktop/README.md](desktop/README.md). Step-by-step: [docs/SETUP.md, 3b](docs/SETUP.md#3b-install-on-windows).

Then open `https://<computer-ip>:3051`, accept the certificate warning, create the first account (it becomes admin), click **Add bot**, paste the token, and use **Bot settings → Open invite link** to add the bot to your server.

By hand on either system: `npm install --omit=dev && npm run cert && npm start`. Settings go in `.env` ([list](docs/SETUP.md#7-configuration)).

## Features
- **Voice room**: listen live, talk (open mic or push-to-talk), per-person volume and local mute, see who speaks/streams. Join, move, leave, self mute/deafen, nickname, follow a person; mute, deafen, move or disconnect members. Record what you hear (.webm).
- **Music** (Music tab): YouTube search (songs or playlists), YouTube / Spotify links (track, album, playlist; Spotify plays the YouTube match). Timeline, pause, ±10 s, previous/next, shuffle, repeat, volume, queue, private preview, "Listen privately" ↔ "Broadcast". Also from Discord (`/music`, with a now-playing message that has control buttons), the API and schedules. A song that fails to load is skipped (never repeated); music stops after 3 failures in a row.
- **Auto music turn-down**: music lowers while a real person talks (Silero VAD in `models/`, via `onnxruntime-node`) or a TTS/sound plays; live level graph and on/off switch. Settings: Bot settings → Voice detection.
- **TTS** (TTS tab): Edge neural voices and optional [local Qwen3-TTS](docs/SETUP.md#optional-local-qwen3-tts-on-linux) for short English phrases and experimental NOESIS Filipino support, with [remote Windows CPU processing](docs/SETUP.md#remote-qwen3-tts-on-a-windows-pc) available for both; recent list (remove one or clear all), saved phrases, "Add to soundboard". Use **Cancel** in the progress panel to stop generation. Drafts clear on reload. Saved phrases and voice settings stay in this browser per account. Earlier shared phrases are no longer displayed.
- **Sounds** keeps **My soundboards** and **Discord sounds** pinned while you scroll. Switching sources updates the list automatically. On small screens, select **Expand soundboard** to give the tiles more space. Select **Exit expanded view** to return.
- **Tools** opens search, playback settings, sorting and editing. On **Discord sounds**, open **Tools → Playback settings** to see available sounds, locked sounds and server slots.
- **Soundboards** include custom uploads, MyInstants, Freesound, direct links, server sounds and Discord defaults. Click a tile to play it. Green marks active sounds. Under **My soundboards → Tools → Playback settings**, choose **Play in order** to queue up to 20 custom sounds, **Overlap sounds** to layer them, or **Replace current sound**. Each board shows its pending count and each tile shows how many more times it will play. New browsers default to playing in order. Existing overlap preferences are preserved.
- **Stop all** clears pending sounds and stops bot playback of sounds and speech while music continues. Discord controls its own native sounds, so their green indicator uses estimated timing and they play to completion.
- **Trim custom sounds** in the web panel under **Sounds → My soundboards**. Choose **Add sound → Upload a file** or press **Tools → Edit** and pick a saved sound. Select **Trim audio** to open the same waveform timeline used by Clips. Drag across the waveform to select audio, then drag either edge to fine-tune it. You can also focus a handle and use the arrow keys or type the start and end times in seconds. Click the waveform to seek and use **Play** or **Pause** to hear the selection locally. **Reset** keeps the full audio. Saving replaces the audio on every board for that bot. Favorites, shortcuts, replays, entrances and schedules use the updated sound. Copies on other bots stay independent. Keep a copy of the original if you need it later.
- **Sorting and profiles**: sort soundboards, Discord sounds and saved phrases by name or age, or press **Arrange** and drag. Each profile keeps its own arrangement, per account and bot (Profile menu).
- **Entrance sounds and hotkeys**: play a sound when someone joins (first 10 s, at most once a minute). In **Tools → Edit**, give a sound a one-key hotkey (works only while the page is focused and you are not typing; stored per browser).
- **Copy sounds**: **Tools → Select** → **Copy to bot**. Needs the `sound` right on both bots; duplicates are skipped.
- **Volumes**: master, music, TTS and soundboard, saved per server. From Discord: `/vl volume` and `/music volume`.
- **Chat** (Chat tab): voice-channel or any text channel, replies, @mention picker, highlighted mentions.
- **Saved across restarts**: recent history, music queue and position, volumes. Music cache in `data/cache` (max 1 GB, wiped on start).
- **Light on the Pi**: voice is decoded only while someone listens in the panel or music needs turning down; panel files are sent gzipped; Discord caches are kept small.

## Clips and recording (Clips tab)
- Clip mode keeps the last 5 min; save 30 s to 5 min. Or record everyone for up to 1 hour. Each person is a separate track; the bot posts a notice in the room chat.
- Editor: mute, solo, volume, noise suppression per person, trim, skip silence; export MP3, WAV, OGG, FLAC, M4A; add to soundboard; post to a text channel; transcribe with speaker names; search transcripts.
- Transcription can be paused, resumed (also after a restart) or stopped. Model (Tiny to Large v3 Turbo) is picked by admins.
- Recordings survive a restart: they continue in the same clip once the bot is back in the channel (within 10 min, otherwise what was recorded is saved).
- Clips are deleted after 7 days unless kept. Optional storage size limit (deletes the oldest unkept).
- Recording can be turned off per server or per person. Anyone can run `/vl recordme allow:False` to never be recorded; only they can undo it. Only owners have the `record` right until they grant it.

## Schedules
**Schedules** tab: once or weekly, in your time zone. Actions: join, leave, TTS, sound, mute, deafen, music (play a song, pause, resume, next, stop, shuffle, set volume), stop all audio. Owners can set auto-leave after N minutes alone.

## Accounts, sharing and permissions
- Admin: allow new accounts, require approval, approve, disable, delete or promote accounts.
- Up to 10 bots per account. Bot names must be unique. Tokens are stored encrypted (AES-256-GCM).
- Bot settings → **Share** as **Controller** (full control), **Listener** (listen and chat), or exact rights: listen, chat, talk, tts, sound (soundboards and music), move, self, moderate, follow, schedule, record (never in a preset). Type several usernames to share with many at once; tick shared accounts (or **Select all**) to edit or remove many.
- One account controls a bot per server at a time. Others see "In use by NAME (DEVICE) in SERVER / ROOM"; the owner and admins can **Take over**.
- Account → **Signed-in devices** (sign out one or all others) and **Two-factor login** (any authenticator app, 8 recovery codes). Admins can reset 2FA.

## Discord commands
`/vl join|move|leave|mute|deafen|tts|stop|replay|music|skip|pause|clip|recordme|follow|allow|deny|perms|sounds|soundpanel|sound|volume|nick|status|help`
- `/vl sound <name>` plays one custom sound (type to search; needs *Custom sounds* and the same voice channel as the bot). `/vl volume <master|tts|sounds> <0-150>`, `/vl nick [name]` (empty resets), `/vl status` (channel, what plays, volumes). `/vl help` lists only the commands you can use and is open to everyone.

`/music play [query]|pause|resume|next|previous|stop|nowplaying|queue|shuffle|repeat [mode]|volume <0-150>|seek <m:ss>|remove <position>|clear`
- `/music play` takes a song name (plays the top result), a YouTube link or playlist, or a Spotify link; with no text it resumes. `/vl music` still shows a list of results to pick from.
- `/music nowplaying` posts the current song with buttons: ⏮ ⏯ ⏭ ⏹ 🔀 🔁 🔉 🔊 ↻. Anyone with *Music player* access can press them.
- Needs the separate **Music player** access (Access tab, or `/vl allow access:Music player`). It covers only music: `/music`, the buttons, and `/vl music|skip|pause`. *Commands* no longer includes music; people who had *Commands* before were given *Music player* once, so nobody lost access. Bot owners and server managers always have it.
- Allowed for the Discord app owner, members with Manage Server, and people given access with `/vl allow` or in the panel's **Access** tab. Access is per person and per permission: *Commands*, *Music player*, *Custom sounds*, *Discord sounds*, *Add sounds*. It is stored in VoiceLink; Discord roles are not used. Tick several people to give access in one go; **Select** removes many entries at once. `recordme` is open to everyone.
- **Soundboard inside Discord**: `/vl sounds` opens a private panel (only you see it) with all *Custom* or *Discord* sounds in one scroll, grouped and coloured by board. `/vl soundpanel` posts a button that opens it for anyone with access. Sound access does not give access to other commands. Users must be in the bot's voice channel; sounds from different people play together.
- `/vl clip [seconds]` posts the last moments as MP3 (clip mode must be on; bot needs Attach Files).

## API and webhooks (API tab, owner only)
- API keys are shown once, can be limited to certain actions, 60 requests/min per key.
  `POST /api/v1/bots/ID/actions` with `Authorization: Bearer vlk_...` and JSON `{"action":"tts","guild":"SERVER_ID","text":"Hello"}`. Actions: tts, sound (id or name), join, leave, mute, deafen, stop, chat, music. Music (key needs the **Music** permission): `{"action":"music","guild":"SERVER_ID","do":"play","query":"song or link"}`; `do` is play, pause, resume, next, prev, stop, shuffle, repeat (value off/all/one), volume (value 0-150), seek (value seconds or m:ss), remove (value = position), clear, now, queue. The reply has `message` and `music`. Status: `GET /api/v1/bots/ID/status` (now includes `music`).
- Webhooks POST `{event, bot, ts, data}` with `X-VoiceLink-Signature: sha256=HMAC(secret, body)`. Events: member.join/leave, bot.join/leave, control.takeover, command, schedule.run. Webhooks may call local addresses (e.g. Home Assistant): only add URLs you trust.

## Admin
- **Audit log**: every action (web, Discord, API, schedules, system) with actor, device and IP, kept 90 days. Owners see the **Log** tab, admins see all. CSV export.
- **Backup**: encrypted `.vlbk` (accounts, tokens, encryption key, schedules, sounds, settings) with your passphrase. **Restore** checks the file, restarts and swaps data; old data stays in `data/pre-restore-*`. Clip audio is not backed up. Keep the same `VL_SECRET` on the restored machine.
- **Devices and profiles**: this device's name and ID; **profiles** (separate sets of bots and data, switch any time); **linked devices** (your Pi and PC see each other, take a bot over, copy all data across). A bot in use on another device is paused here instead of fighting over voice. See [docs/SETUP.md, 5c](docs/SETUP.md#5c-several-devices-and-profiles).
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
| Trimmed selection | Up to 120 seconds, saved as MP3 |
| TTS text | 500 characters for Edge, 100 for Qwen English, 50 for NOESIS Filipino |
| Clip buffer / recording / clip as sound | 5 min / 1 hour / 120 s |
| Clip posted to Discord | about 9.5 MB (about 39 min) |
| Kept for | clips 7 days, logins 30 days, audit log 90 days |
| API | 60 requests/min per key |

## Known limitations
- Self-signed certificate: each device must accept the warning once, and it must be remade if the computer's IP changes.
- No password reset: keep a second admin account.
- Windows: the installer and a real voice call on Windows have not been tested yet. Please report problems as an issue.
- YouTube playback depends on yt-dlp; when music breaks, update it (re-run the installer).
- Hotkeys only work while the panel is focused.
- A server restart leaves a silent gap in a recording; skip silence shortens gaps to about a second, it doesn't remove them.
- Not yet tested in a real call: `/vl clip`, `/vl recordme`, Discord sound panel clicks, entrance sounds, real clip upload, clip size limit (see PROJECT.md).
- Discord voice uses DAVE end-to-end encryption via `@snazzah/davey`; Discord changes to it may need a package update.

## Recent changes
- **2026-12-31** — The web panel has a compact soundboard with pinned controls, queue counts and green playback indicators. **TTS → Voice settings** contains the engine, language and voice controls. **Music → Audio settings** contains master volume and the live level graph during playback. Restart the updated server and reload the panel to use the new queue features.
- **2026-12-25 (efficiency)**: incoming voice is only decoded when someone listens in the panel or music needs ducking (speaking rings and clips still work), about a quarter of the CPU it used while in a call. The panel's files are sent gzipped (app.js 213 KB → 63 KB). Smaller Discord caches for long uptimes.
- **2026-12-25 (commands)**: new `/vl sound` (autocomplete), `/vl volume`, `/vl nick`, `/vl status`, `/vl help`. Slash command registration errors now show in the bot log.
- **2026-12-25 (server fixes)**: a song that fails to load is no longer repeated in a fast loop (repeat one / queue); music stops after 3 failed songs in a row. A Spotify song that cannot be looked up skips to the next one instead of stopping the queue. Playlist and Spotify messages show how many songs were really added when the queue is full. Music keeps its place after a Discord reconnect.
- **2026-12-25 (UI check)**: phone header: the bot settings button sits at the right edge again; soundboard sort list no longer cuts off its text ("Name A–Z").
- **2026-12-25**: `/music` slash command with play, pause, resume, next, previous, stop, now playing (with control buttons), queue, shuffle, repeat, volume, seek, remove and clear. New **Music player** access permission, separate from *Commands*. Music controls in the API (`music` action, new **Music** key permission) and in **Schedules** (music, stop all audio). The bot now retries joining voice after a restart (5 tries over about 4 minutes) instead of giving up on the first network error.
- **2026-12-23 (1.3.0)**: Windows soundboard app: **saved accounts** with fast switching (menu at the top right, or Ctrl+Shift+A): every Discord account you sign in with stays saved with its server and bot, so switching takes one click and no new Discord sign-in. Rapid clicks now play (no 1 s cooldown in the app; at the sound limit your oldest sound makes room). The app knows when the bot is paused because it runs on another device (1.2.0) and says where. Real icons in the app (the web panel's set) instead of text symbols; sounds that use a server's own emoji show its picture, and sounds without an emoji show a music or speaker icon.
- **2026-12-23 (1.2.0)**: one bot, several devices. A server that sees its bot in voice from another device (Discord tells which session) steps back instead of fighting, which stops the bot from leaving and rejoining voice over and over; the panel says where the bot is in use and offers **Take over here**. Devices have a name and ID. **Linked devices** (pairing code, over the home network or Tailscale): see each other's bots, take over stops the bot on the other device, and copy all data either way. **Profiles**: separate sets of bots and data on one server, switch in Admin. Guide: [docs/SETUP.md, 5c](docs/SETUP.md#5c-several-devices-and-profiles).
- **2026-12-23**: Windows tray icon (`scripts/tray.ps1`): server status and uptime, start / stop / restart, links for this PC and other devices, log, folder, and settings (start the server with Windows, show the icon at sign-in, open the panel at sign-in, notifications), Copy Tailscale link. New guide for friends in other homes (online with Tailscale Funnel / Cloudflare Tunnel / VPS, or Tailscale on every computer): docs/SETUP.md 5b, the panel's Admin → Let friends connect (links with copy buttons, certificate check), the soundboard app's sign-in and Help. Behind a local proxy with `TRUST_PROXY`, the public address in `X-Forwarded-Host` passes the same-origin check. Releases: Pi/Linux server tarball, Windows server setup, Windows soundboard app. **VoiceLink.exe** (desktop and Start menu) starts the server, the tray icon and the panel; the tray's Quit stops the server. The server no longer starts with Windows unless that setting (or `install.ps1 -AutoStart`) is on, and the installer no longer starts it (`-Start` or the setup's Finish page does).
- **2026-12-23**: proper installers. Windows: double-click `install.cmd` (asks for admin), shortcuts (panel, logs, restart, repair, uninstall), Settings → Apps entry, `uninstall.cmd`, optional open-at-login; the task runs `scripts/run.js` (auto-restart, also after a backup restore; log in `data\voicelink.log`; saves state when stopped). Linux: `./install.sh` repairs when already installed (keeps port and settings), app-menu entry, `--open-at-login`, `--port`, `--no-service`; new `./uninstall.sh`. Both uninstallers ask before deleting data. `npm run demo` works on Windows.
- **2026-12-23**: UI fix pass. The soundboard no longer jumps while sounds play, and the page no longer flickers on updates. Connection notices float over the page instead of pushing it down, and short blips are hidden. Multi-select in the Access tab and in Share with accounts. Instant sound replay (cache). Live captions removed (clip transcription stays). Fixed a server crash on Discord voice errors and lost music repeat mode after restart.
- **2026-12-21**: bots survive internet drops. Before, a failed Discord login (no internet, DNS, Discord down) left the bot in an error state asking to "Fix token", even though the saved token was fine. Now only a real auth failure (401 / close code 4004) counts as a bad token; anything else retries with backoff (5 s up to 5 min) and shows "Can't reach Discord… Retrying". Gateway drops after login also reconnect on their own. The soundboard player no longer pops in on top of the sound grid when a sound plays, and avatars and sound lists no longer flicker on updates.
- **2026-12-18**: Windows support (`install.ps1`), full [setup guide](docs/SETUP.md), `npm run cert` on any system, MIT license.
- **2026-12-17**: Discord sound panel (`/vl sounds`, `/vl soundpanel`) with its own access types; new **Access** tab (per person, per permission, no Discord roles); unique bot names; sounds-at-once limit is a bot setting.
- **2026-12-17**: up to 8 overlapping sounds with separate stop buttons; locked Discord sounds play through the bot.
- **2026-12-16**: sorting, drag-and-drop and layout profiles; remove one / clear all in Recent; terms and privacy policy linked.
- **2026-12-15**: clips and recording, editor, transcription, copy sounds between bots, entrance sounds, hotkeys.

Full history: PROJECT.md §12.

## Demo
Run `npm run test:demo` for smoke tests with a simulated Discord bot and disposable storage. Add `-- --ui` to check panel layouts with Playwright and Chromium. Run `node scripts/test-tts-cancel.js` to test Edge cancellation and retry offline. The optional local and remote Qwen integration tests require model files and native workers.

`npm run demo` shows fake servers and members (login `demo` / `demo1234`). Testing only. Demo mode defaults to 127.0.0.1 and a separate demo-data/ directory. Keep HOST local and use a disposable VL_DATA directory if overriding these defaults.

## License
[MIT](LICENSE)

## Legal
[Terms of Service](https://github.com/jpmb0816/voicelink/blob/main/legal/TERMS.md) · [Privacy Policy](https://github.com/jpmb0816/voicelink/blob/main/legal/PRIVACY.md)
