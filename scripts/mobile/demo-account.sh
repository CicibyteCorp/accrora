#!/usr/bin/env bash
# Google Play inceleyicisi için üretimde demo hesap. Parolayı hesap sahibi yazar (görünmez); hiçbir yere kaydedilmez.
# Kullanım (laptoptan): ssh -t doku bash accrora/mobile/release/scripts/mobile/demo-account.sh
set -euo pipefail
[ "$(hostname)" = doku ] || { echo "yalnız doku üzerinde çalışır" >&2; exit 1; }
script="$(cat "$(dirname "$0")/demo-account.mjs")"
if [ -t 0 ]; then
  read -rsp "Demo hesap için parola (en az 12 karakter): " p1; echo
  read -rsp "Aynı parolayı tekrar yazın: " p2; echo
  [ "$p1" = "$p2" ] || { echo "parolalar farklı, hiçbir şey yapılmadı" >&2; exit 1; }
else
  # demo-account.ps1: parola standart girdiden gelir (yalnız harf ve rakam; satır sonu atılır).
  p1="$(tr -cd 'A-Za-z0-9')"
fi
[ "${#p1}" -ge 12 ] || { echo "en az 12 karakter olmalı, hiçbir şey yapılmadı" >&2; exit 1; }
printf '%s' "$p1" | docker exec -i accrora-prod-api node --input-type=module -e "$script"
[ ! -t 0 ] || echo "Play Console'a e-posta olarak play-review@cicibyte.com ve az önce yazdığınız parolayı girin."
