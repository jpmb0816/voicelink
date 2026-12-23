# VoiceLink Soundboard (Windows app)

A small Windows app for one job: play and add soundboard sounds through a VoiceLink bot. People sign in with Discord, so nobody needs a VoiceLink account.

## For people using it
1. Install `VoiceLink-Soundboard-Setup-x.y.z.exe` (GitHub Releases). Windows SmartScreen may warn because the app is not signed: choose **More info → Run anyway**.
2. Enter the VoiceLink server address, for example `https://192.168.1.195:3051`, and click **Connect**. Away from the server's home, use the online link from the admin, or the Tailscale address (`https://100.x.x.x:3051`) after installing Tailscale and accepting the shared server: see [docs/SETUP.md, 5b](../docs/SETUP.md#5b-let-friends-connect-from-anywhere).
3. The first time, check the certificate fingerprint and click **Trust and continue**. VoiceLink uses its own certificate. If the fingerprint ever changes, the app says so.
4. Click **Sign in with Discord**.
5. Join the bot's voice channel in Discord, then click a sound. Click as fast as you like: when too many sounds play at once, your oldest one makes room. Right-click or ▶ previews a sound on your PC only, and ★ adds it to Favorites.
6. **More than one Discord account?** Menu at the top right → **+ Add another Discord account**. Every account you sign in with is saved (with its server and bot), and the menu lists the others: one click switches, without signing in to Discord again. **Ctrl+Shift+A** switches to the account you used before. **Sign out** removes only the account in use.

| Tab | Who sees it |
|---|---|
| Soundboard | People with **Custom sounds** access |
| Discord sounds | People with **Discord sounds** access |
| Add sound | People with **Add sounds** access (server managers and the bot owner always have it) |
| Help | Everyone |

The app checks every step and explains what to do when one fails:
- **Not in a server with the bot**: join that Discord server, or use another Discord account (menu at the top right). The screen also offers the bot's invite link for server admins.
- **No access**: a server admin types `/vl allow target:@you access:Custom sounds` in Discord, or adds you in the VoiceLink web panel → **Access** tab.
- **Not in the same voice channel**: a status pill at the top shows where you and the bot are. Playing a sound only works in the same channel.
- **Bot in use on another device**: the same bot runs on another VoiceLink server (see [docs/SETUP.md, 5c](../docs/SETUP.md#5c-several-devices-and-profiles)). Connect to that server, or ask the admin to use **Take over here** on this one.
- **Bot offline or server unreachable**: the app shows sounds it has already saved, but playing a sound needs the server.

## For the VoiceLink admin
1. Open the web panel → bot → **Bot settings** → **Desktop soundboard app**. Paste the Discord application's **client secret** (Developer Portal → OAuth2) and click **Turn on**.
2. In the Developer Portal → OAuth2 → Redirects, add `http://127.0.0.1:43871/callback`. The app catches this address itself, so nothing needs to listen on it.
3. Give people access in the **Access** tab, or with `/vl allow` in Discord: **Custom sounds**, **Discord sounds**, **Add sounds**.

## How it works
- `src/main.js` handles settings, the Discord sign-in window, the certificate check, API calls and the caches. The sign-in token stays here, encrypted with Windows (Electron `safeStorage`). The page never sees it.
- `src/preload.js` gives the page a fixed list of calls (`window.vl`).
- `src/index.html`, `app.js` and `app.css` are the interface, with the same look and icons as the web panel (SVG symbols in `index.html`). A sound with a server's own emoji shows the emoji picture from Discord's CDN.
- Server side, `server/appapi.js` serves `/api/app/*` with Bearer tokens, using the same rules as the soundboard panel inside Discord (`panel.play`).
- Sign-in uses OAuth2 with the `identify` scope only. The server swaps the code for a token, reads who you are, revokes Discord's token at once, and then issues its own 30-day app token.
- **Saved accounts**: `token.bin` holds the account in use; `accounts.bin` holds the token of every saved account, both encrypted with Windows. `config.json` lists their name, picture, server and bot. Switching swaps the token and server address. A token the server refuses is removed from the list.
- Playing from the app has no cooldown (the Discord panel keeps its 1 s one; this needs server 1.3.0 or newer, so update and restart the server); at the sound limit the person's oldest sound stops to make room.
- Every request checks access again: membership in the server, the Access list, and the voice channel. Taking access away works immediately.
- **Caching:**
  - Sound lists are saved per bot and server, and checked with an ETag, so the server usually answers 304. They are shown at once and still shown when the server is offline.
  - Preview audio is saved on disk under the sound id and file version, so each file downloads once.
  - The app checks every 4 s for voice changes and for sound list changes (a short tag).

## Build
```
cd desktop
npm install
npm start                # run from source
npm run dist             # dist\VoiceLink Soundboard Setup x.y.z.exe (NSIS, per-user)
```
On Node 24 or newer, `npm install` may leave `node_modules\electron\dist` almost empty: npm skips install scripts, or extract-zip stops early. To fix it, unzip `%LOCALAPPDATA%\electron\Cache\*\electron-v*-win32-x64.zip` into `node_modules\electron\dist` with `tar -xf` (Windows tar), and write `electron.exe` into `node_modules\electron\path.txt`.

Settings and caches live in `%APPDATA%\VoiceLink Soundboard\` (`config.json`, `token.bin`, `accounts.bin`, `cache\`).
