#!/usr/bin/env bash
# VoiceLink uninstaller for Linux: ./uninstall.sh [--remove-data] [--yes]
# Removes the systemd service, firewall rules and app menu entry. Your data (accounts, bots, sounds, clips),
# certificate and .env are kept unless you choose to delete them. Node.js, ffmpeg and yt-dlp stay installed.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$PWD"; USR="${SUDO_USER:-$USER}"; HOMEDIR="$(getent passwd "$USR" | cut -d: -f6)"
say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] && { echo "Run without sudo: ./uninstall.sh (it asks for sudo when needed)"; exit 1; }
YES=0; DATA=0
for a in "$@"; do case "$a" in --yes|-y) YES=1 ;; --remove-data) DATA=1 ;; -h|--help) sed -n '2,4p' "$0"; exit 0 ;; *) echo "Unknown option: $a"; exit 1 ;; esac; done
ask() { [ "$YES" = 1 ] && return 1; read -r -p "$1 (y/n) " r; [[ "$r" =~ ^[Yy] ]]; }
if [ "$YES" = 0 ]; then ask "Remove VoiceLink from this computer?" || { echo "Nothing changed."; exit 0; }; fi
UNIT=/etc/systemd/system/voicelink.service
if [ -f "$UNIT" ]; then
  if ! grep -q "^WorkingDirectory=$DIR\$" "$UNIT"; then echo "The voicelink service runs from another folder ($(sed -n 's/^WorkingDirectory=//p' "$UNIT")). Run uninstall.sh from there."; exit 1; fi
  say "Stopping and removing the service"
  sudo systemctl disable --now voicelink 2>/dev/null || true
  sudo rm -f "$UNIT"; sudo rm -rf /etc/systemd/system/voicelink.service.d
  sudo systemctl daemon-reload
fi
if command -v ufw >/dev/null && sudo ufw status | grep -q VoiceLink; then
  say "Removing firewall rules"
  sudo ufw status numbered | grep VoiceLink | grep -o '^\[ *[0-9]*' | tr -d '[ ' | sort -rn | while read -r n; do yes | sudo ufw delete "$n" >/dev/null; done
fi
say "Removing the app menu entry"
rm -f "$HOMEDIR/.local/share/applications/voicelink.desktop" "$HOMEDIR/.config/autostart/voicelink.desktop"
if [ "$DATA" = 1 ] || ask "Also delete your data (accounts, bots, sounds, clips, settings)? This cannot be undone. Make a backup first (Admin > Backup)."; then
  say "Deleting data, certificate and settings"; rm -rf data certs .env; echo "Data deleted."
else echo "Kept: $DIR/data, certs and .env. Run ./install.sh again to bring VoiceLink back with everything as it was."; fi
say "VoiceLink is uninstalled. You can now delete the folder $DIR."
