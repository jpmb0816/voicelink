#!/usr/bin/env bash
# VoiceLink installer: ./install.sh   (re-run any time to update/repair)
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$PWD"; USR="${SUDO_USER:-$USER}"; HOMEDIR="$(getent passwd "$USR" | cut -d: -f6)"; PORT="${PORT:-3051}"
say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] && { echo "Run without sudo: ./install.sh (it asks for sudo when needed)"; exit 1; }

say "Checking Node.js (needs 22.5+)"
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a==22&&b>=5)?0:1)' 2>/dev/null; then
  echo "Installing Node.js 22..."; curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y nodejs
fi
node -v

say "Checking ffmpeg and openssl"
command -v ffmpeg >/dev/null && command -v openssl >/dev/null || sudo apt-get install -y ffmpeg openssl

say "Installing npm packages"
npm install --omit=dev --no-audit --no-fund

say "Installing/updating yt-dlp (YouTube music)"
mkdir -p "$HOMEDIR/.local/bin"
if [ -x "$HOMEDIR/.local/bin/yt-dlp" ]; then "$HOMEDIR/.local/bin/yt-dlp" -U -q || true
else curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o "$HOMEDIR/.local/bin/yt-dlp" && chmod +x "$HOMEDIR/.local/bin/yt-dlp"; fi

say "HTTPS certificate"
IP="$(hostname -I | awk '{print $1}')"
if [ ! -f certs/key.pem ]; then
  mkdir -p certs
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -keyout certs/key.pem -out certs/cert.pem -subj "/CN=voicelink" -addext "subjectAltName=IP:$IP,DNS:localhost" 2>/dev/null
  chmod 600 certs/key.pem; echo "Created for $IP"
else echo "Already exists (delete certs/ and re-run to make a new one)"; fi

say "Installing background service"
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
sleep 2
systemctl is-active -q voicelink && say "Done! Open https://$IP:$PORT" || { echo "Service failed. Logs:"; journalctl -u voicelink -n 30 --no-pager; exit 1; }
echo "Manage: sudo systemctl start|stop|restart voicelink   Logs: journalctl -u voicelink -f"
