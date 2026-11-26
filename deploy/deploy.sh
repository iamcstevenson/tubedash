#!/usr/bin/env bash
# Updates the server to the latest main and restarts Tubedash. Run as root on the server,
# or from your computer: ssh your-server /opt/tubedash/deploy/deploy.sh
set -euo pipefail
cd /opt/tubedash

before=$(sudo -u tubedash git rev-parse --short HEAD)
sudo -u tubedash git pull --ff-only --quiet
after=$(sudo -u tubedash git rev-parse --short HEAD)
sudo -u tubedash npm ci --omit=dev --no-audit --no-fund --cache /tmp/tubedash-npm-cache --silent

changed=0
for unit in tubedash.service tubedash-backup.service tubedash-backup.timer; do
  if ! cmp -s "deploy/$unit" "/etc/systemd/system/$unit"; then
    install -m 644 "deploy/$unit" "/etc/systemd/system/$unit"
    changed=1
  fi
done
if [ "$changed" = 1 ]; then
  systemctl daemon-reload
  systemctl enable --now --quiet tubedash-backup.timer
fi
systemctl restart tubedash
sleep 5
if systemctl is-active --quiet tubedash; then
  echo "Tubedash $before -> $after is running."
else
  echo "Tubedash failed to start. Recent log:" >&2
  journalctl -u tubedash -n 30 --no-pager >&2
  exit 1
fi
