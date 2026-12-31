# VoiceLink: project file

Everything about the project in one place: what it does, how it is built, what is pending, known limits and history.
Updated 2026-12-31. Setup: [docs/SETUP.md](docs/SETUP.md). Feature overview: [README.md](README.md).

Rules for changes: check every change for bugs, UI/UX, security and code quality; then update sections 1 to 3 here and add a line to the History.

Contents: 1 Status · 2 Pending · 3 Features · 4 Limits · 5 Architecture · 6 Files · 7 Data · 8 API · 9 Settings and operations · 10 Security and privacy · 11 Decisions · 12 History

## 1. Status
| Area | State |
|---|---|
| Platforms | Linux / Raspberry Pi (main, in daily use on a Pi 5) and Windows 10/11 (not tested on real Windows yet) |
| Automated tests | 2026-12-31 on Linux ARM64 with Node 22.24.0. The isolated suite passed 24 checks including Electron UI (11 assertions). One installer check skipped. Discord and OAuth responses simulated. |
| Speech checks | Local Qwen and Linux loopback tests passed, including pairing, cancellation, cache reuse, switching voices and unpairing. Edge cancellation used a simulated connection. |
| Browser | Headless Chromium at widths 1600, 1366, 981, 953, 390 and 320. Verified a 720 px sidebar and expanded soundboards at 953 × 431. Visually inspected sign-in, room, chat, tools and mobile controls. |
| Dependencies | Root and desktop npm audits returned zero known vulnerabilities after updating Electron to 45.8.2 and electron-builder to 26.18.0. Desktop overrides cover tar, minimatch and semver. Windows x64 unpacked build verified. |

### What has been checked
| Feature | Checked with | Not checked yet |
|---|---|---|
| Clips: separate tracks, mute, trim, export to 5 formats, add to soundboard | Fake audio: passed | Real voices in a real call |
| Noise suppression | Test tones only | Real speech and background noise |
| Recording continues after a restart or crash | Fake audio: passed | Real call |
| Transcription, pause / resume / stop, model switch | Stand-in worker: passed. One real clip finished with the real worker | Accuracy and speed of models bigger than Base |
| Copy sounds to another bot | Passed | |
| Post clip to Discord | Fake send: passed | Real upload |
| `/vl clip`, `/vl recordme` | The code behind `/vl clip` only | Both commands inside Discord |
| Transcript search, skip silence, recording off, opt-out | Passed | |
| Clip size limit (deletes oldest unkept) | Not tested | All of it. Try with clips you can lose |
| Entrance sounds | Simulated: passed | Someone really joining a room |
| Soundboard panel in Discord (`/vl sounds`, `/vl soundpanel`) | Simulated clicks: passed | Real clicks in a real call |
| Access tab (incl. many people at once, bulk remove) | Simulated and demo: passed | Real member search and names |
| Web soundboards | Demo clip playback, pending counts, Stop all, legacy acknowledgements, automatic list updates and switching at the bottom of a simulated 90-sound list | Native Discord timing in a live call |
| Sound hotkeys | Browser: passed | |
| Music and Spotify | Real links, search and audio stream: passed (2026-12-15) | |
| Side panel twitching | Positions stayed fixed under rapid updates. The shorter "Level 25%" label added afterwards was only syntax-checked | A look during a real call |

## 2. Pending

- Check native sound indicators and locked sound fallback in a live Discord server. Discord supplies no playback end event to the panel, so native indicators use audio metadata and a timeout.

- Verify the remote Qwen package on Windows 10 and 11, including pairing from a separate Pi, cancellation and switching between English and NOESIS. The automated remote test runs on Linux over loopback.

### Handoff · 2026-12-27

**Completed**
- Updated navigation, keyboard focus, channel picker, empty states, narrow layouts and dialog cancellation. Fixed demo channel routing and live chat updates. Demo soundboards now show a clear live-bot requirement.
- Demo defaults to loopback and separate storage. Service worker vl-v9 caches the shell only. Electron restricts external links and IPC senders. Test-only TLS relaxation is limited to loopback requests in the smoke runner.
- Added isolated server and browser tests. No production configuration, bot accounts or live Discord channels were needed.

**Reproduce**
1. Run `npm run test:demo` with the server dependencies installed. The runner starts a loopback server with a temporary database, simulates Discord membership and OAuth rejection, then deletes its test directory. The separate `npm test` targets a running server and writes temporary rows in its database.
2. For the Electron checks, install the desktop dependencies and runtime per desktop/README.md. The certificate test requires local HTTPS. Headless Linux uses a test-only storage fallback for a synthetic token when no keyring is available.
3. For browser coverage, make Playwright available to Node and install Chromium (e.g. `npm install --no-save --package-lock=false playwright` and `npx playwright install chromium`). Run `npm run test:demo -- --ui`. Optional `VL_SHOTS` sets a screenshot folder and `CHROME` selects a local Chromium executable.
4. Run `npm audit` in both root and desktop. Recheck the overrides after builder upgrades. Remove each when the upstream range accepts a patched version.

**Next checks in order**
- [ ] On Windows, build both NSIS installers, install and upgrade, test native secure storage and Discord OAuth, then uninstall with data retention. The Linux packaging check produced an unpacked app only.
- [ ] In a designated Discord test server, verify two-way voice, push-to-talk, permission changes, sound playback, recording with consent, transcription and reconnect. Test music and TTS with live providers.
- [ ] Check mobile touch, microphone permission and background audio on physical devices. Browser viewport tests cover layout only for these device-specific behaviors.

### Earlier work

### Now (2026-12-25): music commands + review pass
**Done**
- [x] `/music` slash command (`server/musiccmd.js`, registered next to `/vl`): play [query] (top result, YouTube link or playlist, Spotify; empty = resume), pause, resume, next, previous, stop, nowplaying, queue, shuffle, repeat [mode], volume, seek, remove, clear. Own access permission **Music player** (`music` in `access_users`), separate from *Commands*; it also guards the `vlyt` picker and `/vl music|skip|pause`. One-time migration `access_v2` gave it to everyone who had *Commands*. Old `/vl music|skip|pause` kept.
- [x] `/music nowplaying` posts a public player with buttons (`vlmu:*`): prev, play/pause, next, stop, shuffle, repeat, volume -/+10, refresh. Each press checks access.
- [x] One shared `control()` used by Discord, the API and schedules, so they behave the same.
- [x] API: `music` action and **Music** key scope (existing keys do not have it: edit or make a new key). `/status` now returns `music`.
- [x] Schedules: new actions **Music** (play a song, pause, resume, next, stop, shuffle, set volume) and **Stop all audio**. Web panel form and labels updated.
- [x] Bug: auto-rejoin after a restart tried once, so a boot-time DNS error (`EAI_AGAIN` seen in the audit log) or voice timeout left the bot out of voice. Now retries 5 times (5 s to 120 s), stops if the channel is gone or someone else moved the bot.
- [x] Small leak: `/vl music` search results were kept per user forever; capped at 100 users.
- [x] Service worker cache `vl-v5`; `npm test` has a music-controls test (15 pass).

- [x] UI check (headless Chromium on `--demo`, 1366×800 and 390×844, every tab): no script errors, broken images, layout shifts or sideways page scroll; panel ready in about 0.1 s after sign-in. Fixed: phone header settings button was not right-aligned (`.viewers` spacer is hidden on phones); sort list in the soundboard layout bar was squeezed and cut its text. Service worker cache `vl-v6`.
- Not a bug: `dsounds` returns 400 "Server not found" in demo mode only (the demo bot has no real Discord server); the panel shows the message and retries when the Sounds tab is opened again.

- [x] Server code review (ESLint recommended rules + manual pass on music, sessions, WebSocket actions, desktop app API). Fixed:
  - Music: a song that fails at once (network, yt-dlp) restarted every ~100 ms with repeat one, and cycled forever with repeat queue. Now never repeated; 3 quick failures in a row stop the music with a log line.
  - Spotify track lookup error stopped the queue; now goes on to the next song.
  - Playlist / Spotify `count` was the playlist length even when the queue limit cut it; now the real number (`total` too), and `/music play` says how many were left out.
  - `Session.destroy()` (bot stop / Discord reconnect) did not save first, so a save pending at that moment wrote music as stopped; also its 10 s autosave timer was never cleared (destroyed sessions stayed in memory). Now saves, then stops its timers and ignores later saves.
  - WebSocket `replay` with an index no longer in Recent threw a raw TypeError; now a clear message.
  - Checked and fine: rights checks on every WebSocket action, desktop app API auth and board ownership, error handlers on all ffmpeg / yt-dlp / python processes, no paths built from request input.

- [x] Missing Discord commands (compared with web panel actions): added `/vl sound <name>` (autocomplete over custom sounds, same checks as the sound panel via `panel.play`), `/vl volume <master|tts|sfx>`, `/vl nick`, `/vl status`, `/vl help` (shows only what the caller can use; open to everyone). `/vl` now has 24 of Discord's 25 subcommands: put new ones under `/music` or a new top-level command. Registration errors are logged instead of swallowed. Not added on purpose: member moderation (Discord has it), schedules and clip editing (panel only).

- [x] Efficiency pass (measured on the Pi, in 2 voice rooms, nobody listening in the panel; CPU profile over the inspector):
  - Before: 7-10% CPU, JS busy ~8%: opus decode (opusscript, wasm), packet decrypt, speech detection (onnxruntime), for every speaker all the time.
  - `onOpus` now stores the raw packet for clips and sets the speaking ring, then decodes + runs speech detection only if a panel client listens (`hub.listening`) or music plays with ducking on. After: 2-4% CPU, JS busy ~2% (speaker count not controlled, so approximate).
  - Gzip for `public/*.js|css|svg|webmanifest` in `server/index.js` (compressed once per file version, kept in memory, own ETag, 304 works): app.js 213 KB → 63 KB.
  - discord.js caches: messages capped at 50 per channel and swept after 30 min; no reaction, sticker or presence caches.
  - Looked at and fine: mixer tick, music buffering (~10 s), desktop app membership checks (cache first), static revalidation.
  - Idea, not done: `@discordjs/opus` (native) instead of opusscript would cut decode cost further when listening, but needs a native build on Windows/ARM.

- [x] Docs pass: PROJECT.md features (schedules, all commands, Discord access types), architecture (when voice is decoded, gzip, SW cache name), data (`access_users` values, `access_v1/v2`), operations (restart without sudo); README features, volumes, rights (`sound` covers music in the panel); SETUP access types and two log-message rows; PRIVACY (music player access, in-memory speech check for music ducking, date 2026-12-25); panel API tab lists every action; SW cache `vl-v8`.

**Handoff / to check in Discord**
- Access tab shows **Music player**; a member with only Music player can use `/music` but gets refused on `/vl join`.
- `/music` shows up (restart Discord if not). Try `/vl sound` (type part of a name), `/vl status`, `/vl help` as a member with few rights, `/vl nick` (bot needs Change Nickname). Try play with a name, a link and a playlist; nowplaying buttons; seek 1:30; volume 50.
- A schedule with action Music → Play, and Stop all audio.

### Now (2026-12-23, evening): first real Windows install + desktop soundboard app
First real Windows 11 install (task, port 3051) and the desktop app, tested on a real Discord bot.

**Done**
- [x] Installer bug: the `Winget` helper called itself forever (PowerShell names ignore case, so `winget` inside it was the function). Renamed to `Install-Pkg`, which calls `winget.exe`.
- [x] Installer bug: `yt-dlp -U` stopped the install when yt-dlp (pip) wrote a warning to stderr (`$ErrorActionPreference = 'Stop'` on Windows PowerShell 5.1). Now in try/catch.
- [x] Bot bug: discord.js reports a disallowed intent as gateway close **4014**, not as a login error, so the "retry without Message Content" fallback never ran and the bot retried forever. `shardDisconnect` 4014 now restarts without the intent and shows the warning.
- [x] New Discord access permission **Add sounds** (`upload`): Access tab, `/vl allow`, `/vl deny`.
- [x] Desktop app `desktop/` (Electron) + `server/appapi.js` (`/api/app/*`): Discord sign-in, checks for server membership, access and the same voice channel, with a guide for each failure. Tabs: Soundboard / Discord sounds / Add sound / Help. Cached sound lists (ETag) and preview audio. Pinned self-signed certificate. See [desktop/README.md](desktop/README.md).
- [x] Web panel: Bot settings → **Desktop soundboard app** (client secret on or off, redirect URI shown).
- [x] Installers built into `dist\` (not in git): `VoiceLink Soundboard Setup 1.0.0.exe` (the app, with its uninstaller) and `VoiceLink-Setup-1.0.0.exe` (the server, below).
- [x] **Server setup + uninstaller as .exe** (NSIS): `installer/voicelink.nsi`, built by `npm run build:installer` (`scripts/build-installer.js` stages the files git tracks, without `desktop/`). The setup copies the files and runs `install.ps1 -NoBrowser`, showing its output; the uninstaller asks keep / delete data and runs `uninstall.ps1`. `install.ps1` points the Apps entry and Start menu at `Uninstall VoiceLink.exe` when it exists. Tested silently: install, Apps entry, uninstall (data kept), all removed. Bug found and fixed: the 32-bit setup started 32-bit PowerShell, which wrote the Apps entry to WOW6432Node; it now uses `Sysnative`.
- [x] Checked: app sign-in screen, certificate trust, "not in a server" guide, account menu, board, Discord sounds and add-sound screens (screenshots); API membership checks; the packaged exe starts.

**Waiting on the user**
- [ ] Invite the bot to their own server (invite link in Bot settings). A watcher script joins **room 2** automatically and says "Voicelink 3 is ready". If it has stopped, use `/vl join` or the web panel.
- [ ] Real Discord sign-in in the app (redirect `http://127.0.0.1:43871/callback` is already registered on the Discord app). Then try play, stop, add sound, and the no-access and wrong-voice-channel guides with a second account.
- [ ] Turn on **Message Content Intent** in the Developer Portal (room chat text), optional.
- [ ] Remaining Windows checks: reboot, phone on Wi-Fi, music restart, uninstall (n / y).

**Plan / ideas**
- Code-sign the app (SmartScreen warning); auto-update (electron-updater + GitHub releases).
- Global hotkeys for sounds in the app; tray icon.
- Push voice and sound list changes over a WebSocket instead of checking every 4 s.
- Attach both setups to a GitHub Release.
- `npm test` does not yet cover: playing in a real call, uploading from the app as a member, the no-access guide (needs a member without access).

### Last work (2026-12-23): UI fix pass: done, confirmed good by the user
- [x] Crash fix: an unhandled `error` on the voice connection (Discord HTTP 522) stopped the whole server on 2026-12-22. It is now logged (`conn.on('error')` in `server/bot.js`), and unhandled promise rejections are logged instead of crashing.
- [x] Static files are revalidated on every load (were cached 1 h), and the service worker cache was bumped to `vl-v4`, so fixes reach browsers at once.
- [x] Soundboard jump: the real cause was the side pane scrolling as a whole, so each re-render clamped the scroll position. Now only `#side` scrolls and the tabs stay fixed. The TTS / sound player and the volume rows are built once and updated in place, at a fixed height.
- [x] Flicker: header, viewers, banners, channels, room and dock use `put()`, which skips the DOM update when the markup did not change. Speaking rings are toggled in place (`paintSpeaking`). Unchanged sound cards are kept on re-render. Images decode synchronously.
- [x] Live captions removed everywhere (tab, `/api/v1` action, webhook event, schedule action, `captions` right, transcript export). Stored captions are deleted at startup. Clip transcription stays. Old schedules with the captions action fail with a clear message.
- [x] Access tab: give access to many people at once (tick people, pick permissions). **Select** mode removes many entries at once (per box **All**, or **Select all**). The server takes `targets: [...]` in `permAdd` / `permDel` (at most 50), and one failure does not block the rest.
- [x] Bugs: music repeat mode was not restored after a restart (code commented out by accident). A `dsound` play was counted before the rights check.
- [x] Sound cache for instant play. Server (`server/mixer.js`): decoded sound files stay in memory (64 MB, dropped after 30 min unused). The key holds file size and mtime, so a changed file is decoded again. Measured on the Pi: first play 118 ms, replay 0 ms. Browser: file URLs carry `?v=` (part of the random file name), cached as immutable; a new file means a new URL. "Also play in my browser" keeps the last 60 decoded sounds in memory, warmed on hover. Discord CDN sounds still use an `<audio>` element (the page's CSP allows fetch only to its own server).
- [x] Member menus redraw when rights or lock change, even if nothing visible changed.
- [x] Share with accounts (bot settings): type several usernames (chips), set permissions once for all. Tick shared accounts (or Select all) to edit permissions or remove many at once. An unknown username is reported, and the rest are still saved.
- [x] Connection notices float over the page and never move the layout: "Reconnecting…" (web panel link) shows only after 2 s down, so short blips are invisible. Discord reconnect messages ("Lost connection to Discord…") are a floating pill too. When the browser goes back online it reconnects at once instead of waiting out the backoff.
- [x] Checked headless with `npm run demo` (Chromium via playwright-core in a scratch folder): grid stays in place while 3 sounds stack up, no room re-render during play, Access grant / bulk remove works, all tabs open without errors.

**Handoff / next**
- Try in a real call: play several sounds quickly, watch for jumps and flicker; leave it running to confirm no more crashes (`journalctl -u voicelink -f`).
- Ideas not done: split `public/app.js` (about 1,600 lines); automated UI test kept in the repo.

### Handoff (2026-12-23): test on a Windows PC
Everything is pushed to `main`. Nothing here has run on Windows yet; report results back (or tick these boxes).

**Get it**: `git clone https://github.com/jpmb0816/voicelink.git C:\VoiceLink` (or `git pull` in an existing copy). A ZIP from GitHub also works: right-click it → Properties → **Unblock** before extracting. Do not use `C:\Program Files`.

**Test list**
- [x] (2026-12-23, after the two installer fixes) Fresh install: double-click `install.cmd` → UAC Yes → ends with "Installed." and the browser opens `https://localhost:3051`. Accept the certificate warning.
- [ ] Create the first account (becomes admin), add a bot, join a voice room; listen, talk, play sounds (several at once), music (yt-dlp), TTS.
- [ ] Shortcuts: desktop *VoiceLink*; Start menu → VoiceLink → *VoiceLink logs* shows the live log, *Restart VoiceLink* restarts it.
- [ ] Settings → Apps → VoiceLink is listed; Modify runs the repair.
- [ ] Reboot: the panel works again without signing in to Windows first (task runs at startup).
- [x] (back in 5 s) Crash recovery: Task Manager → end the child `node.exe` (the one running `server\index.js`) → back within seconds, noted in `data\voicelink.log`.
- [x] Repair: run `install.cmd` again → "already installed: repairing", same port, data kept.
- [ ] Clean stop: play music, *Restart VoiceLink* → queue and position come back.
- [x] Backup restore (Admin → Backup) → the server comes back by itself.
- [ ] Other device on the same Wi-Fi (network profile **Private**) opens `https://<pc-ip>:3051`.
- [ ] Options: `powershell -ExecutionPolicy Bypass -File .\install.ps1 -OpenAtLogin` (panel opens at sign-in), `-Captions` (clip transcription).
- [ ] Uninstall: *Uninstall VoiceLink* → answer **n** to delete data → task, firewall rule, shortcuts and Apps entry gone, `data\` kept. Install again → everything back. Then uninstall with **y** → `data`, `certs`, `.env` gone.

**If something fails**: send the installer window text and the last 50 lines of `data\voicelink.log` (`Get-Content data\voicelink.log -Tail 50`). To see errors live: stop the task (`Stop-ScheduledTask VoiceLink` as admin) and run `npm start` in the folder.
**Most likely problem spots**: winget missing or blocked (install *App Installer*), ffmpeg/yt-dlp not found by the task (check `FFMPEG=` / `YTDLP=` in `.env`), the S4U task needing "Log on as a batch job" on some PCs, native packages (`onnxruntime-node`, `@snazzah/davey`) on Windows on ARM.

### To do
- [ ] Test `install.ps1` and a real call on Windows. Prepared 2026-12-23 (not run on Windows): task runs `scripts/run.js` (supervisor: restart with backoff, `data/voicelink.log` rotated at 5 MB, IPC disconnect makes the server save and exit, checked on Linux by killing child and supervisor); `-Uninstall`; Store-alias Python check; `npm run demo` uses `--demo` (no `DEMO=1` shell syntax). Installers 2026-12-23: re-run = repair (keeps port from `.env`/unit), shortcuts, Apps entry, uninstallers that ask before deleting data; Linux side syntax- and logic-checked only (not run on this Pi: it would rewrite the live unit). Check on Windows: double-click install.cmd from ZIP, repair, uninstall (keep / delete data), Apps entry, shortcuts, task survives reboot, restore restarts, `Stop-ScheduledTask` saves the queue, ffmpeg/yt-dlp paths in `.env`, onnxruntime and davey load.
- [ ] Add CI back (removed 2026-12-18: GitHub account billing lock blocks Actions).
- [ ] Try the "Not checked yet" list above in a real call. Start with `/vl clip`: it covers capture, export and posting.
- [ ] Give the bot **Attach Files** in channels where clips are posted.
- [ ] Confirm what "a toggle for turning off the recording" meant. Built as: recording off per server and per person. The "recording started" chat notice was kept on.

### Known problem
- [x] **Fixed 2026-12-18: the service now reads `.env`** (`EnvironmentFile=` added). Values in `.env` override the unit's `Environment=` lines (HOST, TRUST_PROXY in the drop-in), so leave unused keys commented out, never empty.

### Skipped or parked by choice
- Synced lyrics: parked 2026-12-16. Bots can't share a screen. If it comes back: a live lyrics message in chat plus a full-screen page in the Music tab, using LRCLIB for timed lyrics, following the playback position, with − / + timing buttons.
- Stronger noise removal: skipped.
- More transcription work: parked. Leave it as it is for now.

### Ideas, not requested
- Split `public/app.js` into smaller files as features change.

## 3. Features
**Panel navigation**
- Desktop shows all nine tool labels and SVG icons. Phones add Room and Channels to a scrollable tab strip. Use Left, Right, Home and End with a tab focused. Browse channels opens a desktop picker or the mobile channel list.

**Voice room**
- Hear the room live, talk from the browser (open mic or push-to-talk, chosen mic), per-person volume and local mute.
- See who is in the room: speaking, muted, streaming, camera.
- Join, move, leave, self mute / deafen, nickname, follow a person; mute, deafen, move or disconnect members.
- Browser recording of what you hear (.webm).
- One person controls a bot per server at a time. Others see who, on which device; the owner and admins can take over.

**Music**
- YouTube search and links, playlists, Spotify track / album / playlist links (plays the YouTube match).
- Timeline, ±10 s, previous / next, shuffle, repeat, queue, volume, private listening.
- Music lowers while a person talks or a TTS / sound plays (Silero speech detector), with a live level graph under **Music → Audio settings**.

**TTS → Voice settings** supports Edge voices and optional local or paired Qwen workers. English and experimental NOESIS Tagalog / Taglish synthesis support progress updates and cancellation. Users can manage recent phrases and save a clip as a sound. Drafts clear on reload. Saved phrases and voice preferences stay in the browser per account.

**Sounds**
- The pinned source switcher updates the selected list automatically. **Tools** groups search, settings, sorting and editing. Small screens offer an expanded view with the source switcher and Stop all pinned.
- Custom sounds support sequential playback with up to 20 waiting plays, overlap and replacement. The browser retains earlier overlap preferences. The server sends sound keys and play IDs in `fx.list` and `fx.pending` so repeated plays count separately on every board containing a sound.
- Stop all clears sounds, pending plays and speech while preserving music. Native Discord sounds play to completion.
- Custom boards, shared `audioTimeline` waveform and trim controls for clips, uploads and saved sounds, local preview, favourites, most used, recent, Discord's own soundboard.
- Add by upload, MyInstants, Freesound (needs a key) or direct link.
- Sort by name or age, or drag into your own order (custom boards, Discord sounds, saved phrases). Layout profiles are per account and bot; the selected one is remembered per browser.
- Select several and copy to another bot.
- Entrance sound per person: first 10 s, at most once a minute, never interrupts another sound.
- Hotkeys: one letter or number, only while the page is focused, not typing and no dialog open. Saved per browser.

**Clips and recording**
- Clip mode keeps the last 5 minutes; save 30 s to 5 min. Or record for up to 1 hour. Each person is a separate track.
- Editor: mute, solo, volume and noise suppression per person, trim, skip silence. Originals are never changed.
- Export MP3, WAV, OGG, FLAC, M4A; add to soundboard; post to Discord; transcribe with names.
- Transcription: pause, resume, stop, show / hide, model picker (Tiny, Base, Small, Medium, Large v3 Turbo), search with jump.
- Storage view with optional size limit. Recording off per server or per person; `/vl recordme` to opt yourself out.

**Schedules**: once or weekly: join, leave, TTS, sound, mute, deafen, music (play, pause, resume, next, stop, shuffle, volume), stop all audio. Auto-leave when alone.
**Accounts**: register / approve, admin role, sharing with exact rights, signed-in devices, two-factor login.
**Admin**: system health, encrypted backup and restore, daily auto-backup, audit log with CSV.
**Integrations**: API keys and signed webhooks.
**Background**: installable web app, lock-screen controls, auto-reconnect, bots rejoin after a restart.

**Discord commands** (`/vl`, 24 of Discord's 25 subcommands): join, move, leave, mute, deafen, tts, stop, replay, music, skip, pause, clip, recordme, follow, allow, deny, perms, sounds, soundpanel, sound, volume, nick, status, help. **`/music`**: play, pause, resume, next, previous, stop, nowplaying (buttons), queue, shuffle, repeat, volume, seek, remove, clear.
**Discord access** (per person, `access_users`): *Commands* (`/vl`), *Music player* (`/music`, player buttons, `/vl music|skip|pause`), *Custom sounds* (`/vl sounds`, `/vl sound`), *Discord sounds*, *Add sounds* (desktop app). `recordme` and `help` are open to everyone; the app owner and Manage Server always have everything.

## 4. Limits
| What | Limit |
|---|---|
| Bots per account | 10 |
| Voice rooms | One per bot per server (Discord's rule) |
| Sounds / boards per bot | 200 / 30 |
| Layout profiles per account and bot | 20 |
| Sound upload or import | 3 MB |
| Clip added as a sound | 120 s |
| Clip buffer / recording | 5 min / 1 hour |
| Clip lifetime | 7 days unless kept |
| Waiting for the bot to rejoin before a recording is closed | 10 min |
| Clip posted to Discord | Kept under about 9.5 MB, so up to about 39 min |
| TTS text | 500 characters for Edge, 100 for Qwen English, 50 for NOESIS |
| Music cache | 1 GB, emptied on every start |
| Audit log / login | Kept 90 days / 30 days |
| API | 60 requests per minute per key |

Known behaviour
- The restart itself is a silent gap in a recording.
- Skip silence shortens gaps to about a second; it doesn't remove them.
- Hotkeys don't work while another window or a game is focused. That is what prevents clashes.
- Clip audio is not in backups.
- YouTube playback depends on yt-dlp; update it when music breaks.

## 5. Architecture
- **Server**: Node 22 (CommonJS), express 5 and ws on one port, `node:sqlite`, discord.js 14, `@discordjs/voice` with `@snazzah/davey` (Discord's end-to-end voice encryption), opusscript, ffmpeg, yt-dlp, msedge-tts, onnxruntime (Silero VAD), Python worker with faster-whisper.
- **Page**: plain JavaScript, AudioWorklet, SVG icons, PWA. No build step: files in `public/` are served straight from disk.
- **Listen**: Opus per person → decode → 48 kHz mono frames tagged by person → WebSocket → mixed in the browser. Decode and speech detection run only while a panel listens or music needs ducking; otherwise packets only feed clips and the speaking ring.
- **Panel files**: `public/` text files are sent gzipped (cached per file version in memory), always revalidated by ETag; service worker cache name in `public/sw.js` is bumped when the panel changes.
- **Talk**: mic → worklet → WebSocket → server mixer (mic + TTS + sounds + music) → Opus → Discord. The mixer always sends 20 ms frames.
- **Recording**: Discord sends each person separately, so each one's Opus packets go unchanged into their own Ogg file, with silence filling the gaps to stay aligned. About 1 s is written at a time, so a crash loses very little. Edits are stored as data and applied on export.
- **Clip buffer**: kept in memory, saved to disk on a clean shutdown.
- **Transcription jobs**: stored in the database, so they survive restarts. One worker is shared by all bots.

## 6. Files
| File | Job |
|---|---|
| `server/index.js` | HTTP server, most API routes, startup and shutdown |
| `server/hub.js` | WebSocket, who is online, control lock, live actions |
| `server/bot.js` | Discord client, `/vl` commands, chat, entrance trigger |
| `server/session.js` | One bot in one server: voice connection, queue, music |
| `server/mixer.js` | Mixes audio into Opus frames, runs ffmpeg |
| `server/clips.js` | Clips, recording, editor export, transcription jobs, storage |
| `server/access.js` | Who may use a bot from Discord (per person and permission), unique bot names |
| `server/panel.js` | Soundboard panel inside Discord |
| `server/boards.js` | Boards, favourites, copying, entrance sounds |
| `server/musiccmd.js` | `/music` command, now-playing buttons, shared music controls (API, schedules) |
| `server/music.js`, `spotify.js` | YouTube search and streaming; Spotify links to song names |
| `server/sfx.js`, `tts.js` | Sound import and speech engine selection |
| `server/qwen.js`, `remote-tts.js`, `speech-jobs.js` | Local synthesis, remote pairing, progress and cancellation |
| `remote-qwen/` | Paired PC listener, native worker and launcher |
| `server/vad.js`, `models/silero_vad.onnx` | Speech detection |
| `server/stt.js`, `stt_worker.py` | Whisper worker manager and worker |
| `server/scheduler.js` | Schedules and auto-leave |
| `server/integrations.js` | API keys, `/api/v1`, webhooks |
| `server/auth.js`, `audit.js`, `backup.js`, `db.js` | Login and 2FA; log; backups; database, encryption, rights |
| `server/demo.js` | Fake servers for `npm run demo` |
| `server/appapi.js` | API for the desktop app: Discord sign-in, access checks, sounds, play, upload |
| `desktop/` | VoiceLink Soundboard Windows app (Electron), see its README |
| `installer/`, `scripts/build-installer.js` | Server setup and uninstaller .exe (NSIS); `npm run build:installer` → `dist/` |
| `public/app.js`, `app.css`, `index.html` | The whole interface |
| `public/worklets.js`, `sw.js` | Audio worklets; service worker |
| `install.sh`, `uninstall.sh` | Linux install/repair (systemd service, menu entry) and removal |
| `install.cmd`, `install.ps1`, `uninstall.cmd`, `uninstall.ps1`, `restart.cmd`, `scripts/stop.ps1` | Windows install/repair (task, shortcuts, Apps entry), removal, restart. `.cmd` files self-elevate; `.gitattributes` keeps them CRLF |
| `deploy/` | systemd units (example and hardened) |
| `scripts/run.js` | Supervisor for the Windows task (`npm run service`): restart, log file, clean stop |
| `scripts/cert.js` | Self-signed HTTPS certificate (`npm run cert`) |
| `docs/SETUP.md` | Setup guide |

## 7. Data
Stored in `data/` (not in git): `voicelink.db`, `secret.key`, `sounds/`, `clips/`, `cache/`, `tmp/`.
**`secret.key` (or `VL_SECRET`) decrypts the bot tokens. Without it they can't be recovered.**

| Tables | Hold |
|---|---|
| `accounts`, `sessions`, `settings` | Accounts, logins, server-wide settings |
| `bots`, `shares`, `access_users`, `sess_state` | Bots (encrypted token), sharing, Discord access (`access` = commands, music, sounds, discord, upload; `cmd_perms` is the old table; settings `access_v1` / `access_v2` mark one-time migrations), state restored after a restart |
| `sounds`, `boards`, `board_items`, `sound_favs`, `sound_uses`, `entrances` | Sounds and how they are used |
| `layouts` | Layout profiles: sort and order per view. Phrases are stored only as hashes |
| `clips`, `clip_mode`, `clip_off`, `rec_out` | Clips with edits and transcripts; clip mode on; recording off; people opted out |
| `transcripts` | Unused since 2026-12-23 (live captions removed; emptied at startup) |
| `schedules`, `api_keys`, `webhooks`, `audit` | As named |

In `clips`, `len = 0` means the recording is still running or waiting to resume; `tjob` holds an unfinished transcription.

## 8. API
- Desktop app: `/api/app/` bots, login, logout, me, state, sounds (ETag), file/:sid, play, stop, sounds (POST upload). `Authorization: Bearer vla_...`, issued after Discord OAuth2. Owner side: `GET/PUT /api/bots/:id/app`.
- Public: `POST /api/v1/bots/ID/actions` and `GET /api/v1/bots/ID/status` with `Authorization: Bearer vlk_...`. Actions: tts, sound, join, leave, mute, deafen, stop, chat, music (`do` + `query`/`value`, scope `music`).
- Webhook events: member.join / leave, bot.join / leave, control.takeover, command, schedule.run. Signed with HMAC-SHA256.
- Page (login cookie): `/api/bots/:id/` + sounds, boards, entrances, clips, schedules, shares, settings, audit, transcript, integrations; `/api/admin/`, `/api/music/`, `/api/tts/`, `/api/sfx/`, `/api/stt/model`.
- List every route: `grep -nE "app\.(get|post|put|patch|delete)\(" server/*.js`. Clip routes start with the `B` prefix in `clips.js`.

## 9. Settings and operations
- Restart after changing `server/`: `sudo systemctl restart voicelink`. Without sudo: `kill -TERM $(systemctl show voicelink -p MainPID --value)` (the unit has `Restart=always`; the server saves music state on SIGTERM). Changes in `public/` only need a page refresh (bump the cache name in `public/sw.js`).
- Logs: `journalctl -u voicelink -f`. Demo: `npm run demo`.
- Environment: `PORT`, `VL_SECRET`, `TRUST_PROXY`, `VL_DATA`, `FFMPEG`, `YTDLP`, `PYTHON`, `BACKUP_DIR`, `BACKUP_PASSPHRASE`, `STT`, `STT_MODEL`, `STT_THREADS`, `FREESOUND_KEY`, `DEMO`. Examples in `.env.example`. The live service doesn't read `.env` yet (see Pending).
- Per bot: auto-leave, rejoin after restart, history and queue size, resume music, lower music when people talk, clip size limit.
- Discord: turn on Message Content Intent. Permissions: Connect, Speak, Send Messages, Attach Files, plus mute / deafen / move members if wanted.
- Outside services used: Discord, YouTube, Spotify embed pages, Microsoft Edge TTS, MyInstants, Freesound, and the model download for transcription.
- Legal pages: [legal/TERMS.md](legal/TERMS.md) and [legal/PRIVACY.md](legal/PRIVACY.md) (merged from the old voicelink-legal repo 2026-12-18), linked from the sign-in page, the account window, the README and the bot's Developer Portal (Terms of Service URL, Privacy Policy URL). Update them whenever what is stored, how long, or which outside services are used changes.

## 10. Security and privacy
- Passwords hashed with scrypt; bot tokens encrypted (AES-256-GCM) and never sent to the browser; optional two-factor login.
- Same-site cookies plus Origin checks, security headers, login rate limit, and a rights check on every action.
- Uploads are size-limited; ffmpeg reads them only through a pipe.
- Webhooks may call local addresses on purpose (Home Assistant). Only add URLs you trust.
- Rights: listen, chat, talk, tts, sound, move, self, moderate, follow, schedule, record. `record` is never in a preset and must be given on purpose.
- The bot posts a notice in chat when recording, or clip mode turns on. If someone opts out with `/vl recordme`, only they can undo it.
- Bots are never recorded.

## 11. Decisions
| Decision | Why |
|---|---|
| Record each person's original Opus packets | Discord already separates people; no quality loss and little CPU |
| Edits saved as data | Always possible to undo or export again |
| Spotify plays the YouTube match | Spotify's audio is protected |
| Hotkeys without Ctrl / Alt, page focus only | Avoids clashes with Windows, browser and games |
| No bot screen share | Not supported for bots; workaround breaks Discord's rules |
| Plain JavaScript, no build step | Simple to run and edit on the Pi |

## 12. History
- **2026-12-31** · Added local and paired Qwen speech generation, cancellation and progress. Separated saved phrases by account and kept drafts in memory.
- **2026-12-27** · Labeled tabs, responsive controls, dialog and demo fixes, isolated QA runner, Electron 45 and dependency updates.
- **v1** (phases below): accounts, bots, live voice, TTS, soundboard, `/vl`.
- **v2**: captions, schedules, API and webhooks, exact rights, audit log.
- **v3**: backups, sessions and 2FA, health and auto-rejoin.
- **v4** (about 2026-12-13 to 15): music and Spotify, soundboards and sound import, volumes, chat tab, speech-based music lowering, saved state.
- **v5** (2026-12-15): clips and recording, editor, transcription controls, copying sounds between bots, `/vl clip` and `recordme`, post to Discord, transcript search, skip silence, storage, entrance sounds, hotkeys, twitching fix.
- **2026-12-16**: this file rewritten; lyrics proposed, then parked; terms and privacy policy updated for recording and linked in the app.
- **2026-12-16**: sorting, drag and drop and layout profiles for sounds, Discord sounds and saved phrases.
- **2026-12-16**: remove one or clear all in Recent (TTS, music, sounds, Discord sounds). Sound play counts stay for Most used.
- **2026-12-17**: sounds can overlap (up to 8) and stop one by one; locked Discord sounds play through the bot (both have a toggle).
- **2026-12-17**: private soundboard panel inside Discord with its own access types; the limit of sounds at the same time is a bot setting (default 8).
- **2026-12-17**: bot names are unique; new Access tab: give one person one or more permissions, with a list per permission. Discord roles are not used for access.
- **2026-12-18**: README rewritten (scope, setup, configuration, limits); the live service now reads `.env`.
- **2026-12-18**: going public: MIT license, Windows installer, `npm run cert`, full setup guide (GUIDE.md merged into it), CI on Ubuntu and Windows, Node 22.9+ (needed by `--env-file-if-exists`).
- **2026-12-18**: legal pages moved into `legal/` and updated for self-hosting, Discord access lists, layouts and the Discord sound panel.
- **2026-12-21**: network loss no longer looks like a lost token: login errors other than a 401 / close code 4004 retry with backoff (5 s to 5 min, `Bot.retry` in `server/bot.js`); gateway disconnects and invalidated sessions restart the client; the panel shows a "Can't reach Discord" banner while it retries. Soundboard player is always shown (idle when nothing plays) and the "N playing" list moved into a menu, so the layout does not jump. Flicker fixes: avatars and Discord sound emojis are no longer lazy-loaded (a lazy image in a rebuilt node painted blank for a frame); Discord sounds, Top and Recent keep the old list while refreshing on tab switch and WebSocket reconnect instead of showing skeletons; duplicate `dsounds` requests are skipped.
- **2026-12-23**: crash on Discord voice errors fixed; soundboard jump fixed (side pane scroll); less flicker (skip unchanged renders, player updated in place); live captions removed (stored captions deleted); Access tab gives and removes access for many people at once; repeat mode restored after restart; files revalidated on every load.
- **2026-12-23**: first real Windows install (two installer bugs fixed); gateway close 4014 handled; **Add sounds** permission; desktop soundboard app (`desktop/`, `server/appapi.js`) with Discord sign-in, a guide for each failed check, and cached sounds.
- **2026-12-23**: server setup and uninstaller as .exe (NSIS), next to the scripts; both installers build into `dist/`. Project moved to the main branch.
- **2026-12-31** — Simplified the web panel navigation, speech composer and music controls. Added compact soundboards, pinned switching, queue badges and active tile indicators. Fixed empty sound acknowledgements and kept music and sound stop actions independent.

---

# Original plan and build log (v1 to v3)
Kept as written at the time. Where it differs from the sections above, the sections above are right.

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
- 2026-12-25: `/vl sound <name>`, volume, nick, status, help
- 2026-12-25: separate `/music` command (play, pause, resume, next, previous, stop, nowplaying, queue, shuffle, repeat, volume, seek, remove, clear)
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
