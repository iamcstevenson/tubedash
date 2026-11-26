#!/usr/bin/env bash
# One-time server setup for Ubuntu 24.04. Run as root; safe to run again.
# Installs Node 24, creates the tubedash user, checks out the code and installs the service.
# Afterwards: put settings in /opt/tubedash/.env (see .env.example), then `systemctl start tubedash`.
set -euo pipefail

# The repository to install from, e.g. REPO=https://github.com/you/tubedash.git ./setup.sh
REPO=${REPO:?Set REPO to the repository to clone, e.g. REPO=https://github.com/you/tubedash.git}
# A private repository (git@github.com:... address) is read with the server's own read-only deploy key
KEY=/etc/tubedash/deploy_key

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
apt-get install -y git sqlite3 rclone

id tubedash >/dev/null 2>&1 || useradd --system --home-dir /opt/tubedash --shell /usr/sbin/nologin tubedash
install -d -o tubedash -g tubedash -m 750 /var/lib/tubedash
install -d -o tubedash -g tubedash -m 700 /etc/tubedash
if [[ "$REPO" == git@* ]] && [ ! -f "$KEY" ]; then
  sudo -u tubedash ssh-keygen -q -t ed25519 -N '' -C "tubedash@$(hostname) deploy key" -f "$KEY"
fi
SSH_CMD="ssh -i $KEY -o IdentitiesOnly=yes -o UserKnownHostsFile=/etc/tubedash/known_hosts -o StrictHostKeyChecking=accept-new"
if [ ! -d /opt/tubedash/.git ]; then
  install -d -o tubedash -g tubedash -m 755 /opt/tubedash
  if ! sudo -u tubedash GIT_SSH_COMMAND="$SSH_CMD" git clone "$REPO" /opt/tubedash; then
    echo "Couldn't clone $REPO." >&2
    [ -f "$KEY.pub" ] && { echo "For a private repository, add this public key as a read-only deploy key (repository Settings > Deploy keys), then run setup.sh again:" >&2; cat "$KEY.pub" >&2; }
    exit 1
  fi
  [[ "$REPO" == git@* ]] && sudo -u tubedash git -C /opt/tubedash config core.sshCommand "$SSH_CMD"
fi
sudo -u tubedash bash -c 'cd /opt/tubedash && npm ci --omit=dev --no-audit --no-fund --cache /tmp/tubedash-npm-cache'

for unit in tubedash.service tubedash-backup.service tubedash-backup.timer; do
  install -m 644 "/opt/tubedash/deploy/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable tubedash
systemctl enable --now tubedash-backup.timer
echo "Setup done. Next: create /opt/tubedash/.env (owner tubedash, mode 600) with DB_PATH=/var/lib/tubedash/tubedash.db,"
echo "ALLOWED_HOSTS=<this server's Tailscale name> and CLAUDE_FALLBACK=off, then: systemctl start tubedash"
echo "Backups: set up an encrypted rclone remote for root (rclone config), then put REMOTE=<remote>:tubedash in"
echo "/etc/tubedash/backup.env (root, mode 600). See Running on a server in the README."
