# Privacy Policy

_Last updated: December 25, 2026_

This policy explains what data the VoiceLink Discord bot and its web panel ("the bot") handle. See also the [Terms of Service](TERMS.md).

VoiceLink is self-hosted: all data below is stored only on the computer of the bot's **operator** (the person who installed it), not by the VoiceLink project. "We" means that operator. The project author has no access to other people's installations.

## What we handle
- **Discord information**: IDs of users, servers and channels, and the names shown in saved clips.
- **Live voice**: audio in a voice channel the bot has joined is relayed to people allowed to listen in the web panel. They can also record what they hear in their own browser. While music plays, the bot checks in memory whether someone is speaking, to lower the music; this check is not stored.
- **Voice recordings and clips**: audio is stored only when someone with permission uses these features.
  - **Recording** saves up to 1 hour. Each person is saved as a separate track.
  - **Clip mode** keeps the last 5 minutes in memory so a moment can be saved. If the bot restarts, this is written to disk briefly so it can carry on.
  - Other bots are not recorded.
- **Text made from speech**: transcripts of clips (speaker, text and time), made only when someone asks for one. This is done on the bot's own server, not by an outside service.
- **Text-to-speech**: the text you send, including a list of recent items.
- **Sounds and music**: uploaded sounds, entrance sounds chosen for a person, how often each sound is played, the music queue and recently played items.
- **Discord access lists**: the Discord user IDs the bot's owner allows to use `/vl` commands, the music player (`/music`) or the soundboard panel in Discord, and which of these they may use.
- **Desktop soundboard app sign-ins**: when you sign in to the VoiceLink Soundboard app with Discord, your Discord user ID, display name and avatar link, kept with a sign-in token (stored hashed) for 30 days or until you sign out. Only the `identify` scope is asked for; Discord's own token is revoked right after sign-in.
- **Speech drafts and saved phrases**. Drafts stay in page memory until reload. Saved phrases are plain text in browser storage, separated by account. Anyone with access to that browser profile can inspect storage. Clear site data to remove saved phrases and older shared drafts and phrases. This also signs you out.
- **Layout profiles**: how a panel user sorted or arranged sounds and saved phrases. Saved phrases in a layout are stored only as hashes.
- **Text chat**: channel messages are shown in the web panel to people allowed to see them, and the panel can send messages. The bot does not keep its own copy of chat messages.
- **Web panel accounts**: username, hashed password, two-factor settings, and signed-in devices with their IP address.
- **Activity logs**: actions taken through the bot, the panel, Discord commands, the soundboard panel in Discord or the API, with the account or Discord user, device and IP address.

## Notices and opting out
- The bot posts a message in the voice channel's chat when a recording, or clip mode is turned on. The message can't appear if the bot isn't allowed to write there, and people who join later may not see it.
- Anyone can use `/vl recordme allow:False` to keep their voice out of future recordings and clips. Only they can undo it.
- Opting out does not change clips already saved. It does not stop live listening or someone recording in their own browser. To avoid those, leave the voice channel.

## How long we keep it
| Data | Kept for |
|---|---|
| Recordings and clips, with their transcripts | 7 days, unless someone marks the clip to be kept |
| Activity logs | 90 days |
| Accounts, settings, sounds and opt-out choices | Until deleted |

Clips that are downloaded, added as a sound, or posted to Discord are separate copies and are not deleted automatically. The operator may also keep encrypted backups, which can hold older data. Backups do not include clip audio.

## Who can see it
People the bot's owner has given access to, according to their permissions, and the operator of the server. Recording and clips need a separate permission. Clips posted to Discord can be seen by anyone who can read that channel.

## Outside services
We do not sell data. Data is sent only where a feature needs it:
- **Discord**: to run the bot.
- **Microsoft Edge text-to-speech** receives text when you use Edge. Local Qwen3-TTS runs on the VoiceLink server.
- **Remote Qwen** sends speech text and voice selection over an encrypted connection to the PC paired by the administrator. The PC operator can access that text and audio. Each Qwen engine keeps up to 24 recent phrases and their audio in memory. Restarting the corresponding server clears the cache.
- **YouTube and Spotify**: music searches and links (YouTube is reached through yt-dlp).
- **MyInstants and Freesound**: sound searches and links.
- **Speech-to-text model download**: the first time a clip is transcribed, the model is downloaded. No audio is sent.
- **Webhooks**: if the bot's owner sets them up, events such as joins and leaves are sent to the address they chose.

## Deleting your data
Removing the bot from a server stops new data from being collected, but does not delete what is already stored. To have data deleted, ask the bot's operator. The VoiceLink project cannot delete data from someone else's installation. **GitHub issues are public**, so do not post private details there.

## Children
The bot follows Discord's minimum age requirements.

## Changes
We may update this policy. The date at the top shows the latest version.
