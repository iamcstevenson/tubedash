#!/usr/bin/env bash
# Downloads a backup and unpacks it into a folder. It never touches the live database.
#   restore.sh                     newest backup into /var/tmp/tubedash-restore
#   restore.sh FILE.tar.gz [DIR]   a specific backup (see: rclone ls with the REMOTE below)
# To put it live: systemctl stop tubedash; copy tubedash.db into /var/lib/tubedash
# (delete any tubedash.db-wal and -shm there first); chown tubedash:tubedash /var/lib/tubedash/tubedash.db;
# systemctl start tubedash.
set -euo pipefail

[ -f /etc/tubedash/backup.env ] && . /etc/tubedash/backup.env
: "${REMOTE:?Set REMOTE in /etc/tubedash/backup.env (the same rclone remote and folder backup.sh uses)}"
file=${1:-$(rclone lsf "$REMOTE" --s3-no-check-bucket | sort | tail -1)}
dir=${2:-/var/tmp/tubedash-restore}
[ -n "$file" ] || { echo "No backups found in $REMOTE" >&2; exit 1; }

# The copy holds the YouTube sign-in, so only root can read it. Delete the folder when done.
rm -rf "$dir" && mkdir -p -m 700 "$dir"
rclone copy "$REMOTE/$file" "$dir" --s3-no-check-bucket
tar -xzf "$dir/$file" -C "$dir" && rm "$dir/$file"
check=$(sqlite3 "$dir/tubedash.db" "PRAGMA quick_check;")
echo "Restored $file into $dir (integrity: $check, videos: $(sqlite3 "$dir/tubedash.db" 'select count(*) from videos;'))"
