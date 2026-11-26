#!/usr/bin/env bash
# Nightly backup: a consistent copy of the database, compressed, uploaded with rclone, keeping 14 days.
# Where to: REMOTE in /etc/tubedash/backup.env, an rclone remote and folder, e.g. REMOTE=mycrypt:tubedash.
# Use an encrypted (crypt) remote: the database holds your YouTube sign-in.
# Run by tubedash-backup.timer; can also be run by hand as root.
set -euo pipefail

[ -f /etc/tubedash/backup.env ] && . /etc/tubedash/backup.env
DATA=/var/lib/tubedash
: "${REMOTE:?Set REMOTE in /etc/tubedash/backup.env, e.g. REMOTE=mycrypt:tubedash (an encrypted rclone remote and folder)}"
KEEP=${KEEP:-14d}
STAMP=$(date -u +%Y-%m-%dT%H%MZ)
WORK=$(mktemp -d -p /var/tmp tubedash-backup.XXXXXX)
trap 'rm -rf "$WORK"' EXIT

# SQLite's online backup copies a consistent snapshot while Tubedash keeps running.
sqlite3 -cmd ".timeout 60000" "$DATA/tubedash.db" ".backup '$WORK/tubedash.db'"
check=$(sqlite3 "$WORK/tubedash.db" "PRAGMA quick_check;")
[ "$check" = "ok" ] || { echo "Backup copy failed its integrity check: $check" >&2; exit 1; }

archive="$WORK/tubedash-$STAMP.tar.gz"
tar -czf "$archive" -C "$WORK" tubedash.db

# For S3-style storage. --s3-no-head: Cloudflare R2 checks the upload against its MD5 on arrival; the extra HEAD
# rclone 1.60 makes afterwards asks for a versionId, which R2 rejects (501). Other remotes ignore these flags.
rclone copy "$archive" "$REMOTE" --s3-no-check-bucket --s3-no-head
rclone delete "$REMOTE" --min-age "$KEEP" --s3-no-check-bucket
echo "Uploaded tubedash-$STAMP.tar.gz ($(du -h "$archive" | cut -f1)); kept the last $KEEP."
