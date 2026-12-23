#!/usr/bin/env bash
# VoiceLink installer for Linux / Raspberry Pi (Debian, Ubuntu, Raspberry Pi OS): ./install.sh
# Options: --port 4000   --open-at-login (open the panel when you sign in to the desktop)   --no-service
# Run it again when VoiceLink is already installed and it repairs: missing tools are installed, packages,
# service and menu entry are fixed, and your settings, port, certificate and data are kept.
# Remove with ./uninstall.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$PWD"; USR="${SUDO_USER:-$USER}"; HOMEDIR="$(getent passwd "$USR" | cut -d: -f6)"
say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] && { echo "Run without sudo: ./install.sh (it asks for sudo when needed)"; exit 1; }
UNIT=/etc/systemd/system/voicelink.service; OPEN_AT_LOGIN=0; NO_SERVICE=0; ARG_PORT=""
while [ $# -gt 0 ]; do case "$1" in
  --port) ARG_PORT="${2:?--port needs a number}"; shift ;;
  --open-at-login) OPEN_AT_LOGIN=1 ;;
  --no-service) NO_SERVICE=1 ;;
  -h|--help) sed -n '2,6p' "$0"; exit 0 ;;
  *) echo "Unknown option: $1 (see ./install.sh --help)"; exit 1 ;;
esac; shift; done
# Already installed? Then repair, and keep the port unless told otherwise.
REPAIR=0; [ -f "$UNIT" ] || [ -f .env ] && REPAIR=1
OLD_PORT="$(sed -n 's/^Environment=PORT=//p' "$UNIT" 2>/dev/null | tail -1 || true)"
[ -n "$OLD_PORT" ] || OLD_PORT="$(sed -n 's/^PORT=//p' .env 2>/dev/null | tail -1 || true)"
PORT="${ARG_PORT:-${PORT:-${OLD_PORT:-3051}}}"
[[ "$PORT" =~ ^[0-9]+$ ]] || { echo "Port must be a number"; exit 1; }
if [ "$REPAIR" = 1 ]; then say "VoiceLink is already installed here: repairing (port $PORT, settings and data kept)"; else say "Installing VoiceLink (port $PORT)"; fi

command -v curl >/dev/null || sudo apt-get install -y curl

say "Checking Node.js (needs 22.9+)"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a==22&&b>=9)?0:1)' 2>/dev/null; then
  echo "Installing Node.js 22..."; curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
fi
node -v

say "Checking ffmpeg"
command -v ffmpeg >/dev/null || sudo apt-get install -y ffmpeg

say "Installing npm packages"
npm install --omit=dev --no-audit --no-fund

say "Installing/updating yt-dlp (YouTube music)"
mkdir -p "$HOMEDIR/.local/bin"
if [ -x "$HOMEDIR/.local/bin/yt-dlp" ]; then "$HOMEDIR/.local/bin/yt-dlp" -U -q || true
else curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o "$HOMEDIR/.local/bin/yt-dlp" && chmod +x "$HOMEDIR/.local/bin/yt-dlp"; fi

say "HTTPS certificate"
IP="$(hostname -I | awk '{print $1}')"
npm run -s cert
[ -f .env ] || cp .env.example .env

say "App menu entry"
URL="https://localhost:$PORT"
APPS="$HOMEDIR/.local/share/applications"; AUTO="$HOMEDIR/.config/autostart"
mkdir -p "$APPS"
ENTRY="[Desktop Entry]
Type=Application
Name=VoiceLink
Comment=Open the VoiceLink panel
Exec=xdg-open $URL
Icon=$DIR/public/icon.svg
Categories=AudioVideo;Network;
Terminal=false"
printf '%s\n' "$ENTRY" > "$APPS/voicelink.desktop"
if [ "$OPEN_AT_LOGIN" = 1 ]; then mkdir -p "$AUTO"; printf '%s\n' "$ENTRY" > "$AUTO/voicelink.desktop"; echo "The panel opens when you sign in."; fi
command -v xdg-open >/dev/null || echo "(No desktop found: the menu entry is only used on a desktop. Open $URL in a browser.)"

if [ "$NO_SERVICE" = 1 ]; then
  say "Done. Start it with: npm start   (then open https://$IP:$PORT)"; exit 0
fi

say "Background service (starts on boot, restarts if it stops)"
sudo tee /etc/systemd/system/voicelink.service >/dev/null <<UNIT
[Unit]
Description=VoiceLink Discord voice bridge
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USR
WorkingDirectory=$DIR
Environment=PORT=$PORT
EnvironmentFile=-$DIR/.env
ExecStart=$(command -v node) server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT
if ss -ltnp 2>/dev/null | grep -q ":$PORT\b" && ! systemctl is-active -q voicelink; then
  echo "Port $PORT is in use (maybe 'npm start' in another terminal). Stop it with Ctrl+C, then re-run."; exit 1
fi
if command -v ufw >/dev/null && sudo ufw status | grep -q "Status: active"; then
  say "Opening port $PORT in the firewall (home network only)"
  sudo ufw allow from 192.168.0.0/16 to any port "$PORT" proto tcp comment VoiceLink >/dev/null
  sudo ufw allow from 10.0.0.0/8 to any port "$PORT" proto tcp comment VoiceLink >/dev/null
fi
sudo systemctl daemon-reload
sudo systemctl enable voicelink >/dev/null
sudo systemctl restart voicelink
up=0; for _ in $(seq 15); do sleep 2; if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then up=1; break; fi; systemctl is-active -q voicelink || break; done
# HOST in .env may leave out 127.0.0.1, so a running service also counts.
[ "$up" = 1 ] || systemctl is-active -q voicelink || { echo "VoiceLink did not start. Logs:"; journalctl -u voicelink -n 30 --no-pager; exit 1; }
if [ "$REPAIR" = 1 ]; then say "Repair complete."; else say "Installed."; fi
echo "Open https://$IP:$PORT (or $URL on this computer; app menu: VoiceLink). It starts on boot by itself."
echo "Manage: sudo systemctl start|stop|restart voicelink   Logs: journalctl -u voicelink -f   Remove: ./uninstall.sh"
