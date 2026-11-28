#!/usr/bin/env bash
# Günlük yedek zamanlayıcısını (kullanıcı systemd'si, yalnız accrora-backup.*) kurar. Başka birime dokunmaz.
set -euo pipefail
[ "$(hostname)" = doku ] || { echo "yalnız doku üzerinde çalışır" >&2; exit 1; }
here="$(cd "$(dirname "$0")" && pwd -P)"
unit_dir="$HOME/.config/systemd/user"
mkdir -p -- "$unit_dir"
install -m 644 "$here/accrora-backup.service" "$here/accrora-backup.timer" "$unit_dir/"
systemctl --user daemon-reload
systemctl --user enable --now accrora-backup.timer
systemctl --user list-timers accrora-backup.timer --no-pager
