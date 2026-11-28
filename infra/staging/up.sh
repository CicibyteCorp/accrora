#!/usr/bin/env bash
# Hazırlık ortamı: yalnız Tailscale adresinden erişilir (DNS, tünel, genel port yok).
#   web  http://<tailscale-ip>:8062   (API aynı konteynerde 127.0.0.1:8061, web /api ile iletir)
#   veritabanı accrora_staging (accrora-pg içinde; testlerin geçici veritabanlarından ayrı)
# Adımlar: testler + derleme (~/accrora/ci/staging), veritabanı kurulumu, konteyner.
# Durdurmak: bash infra/staging/down.sh. Bu betik veri silmez.
#
# TRUST_PROXY bilerek ayarlanmaz: Next.js'in dış yeniden yazım vekili istemcinin gönderdiği
# X-Forwarded-For başlığını olduğu gibi iletir, güvenilirse hız sınırı sahte IP ile atlatılır.
# Bu yüzden API tüm istekleri vekilin adresinden (127.0.0.1) görür; hız sınırı ortak kovadır.
#
# Bilinen kısıt: e-posta gönderimi bağlı değil (DECISIONS K24), bu yüzden hazırlıkta yeni
# kayıtlar e-posta doğrulamasını tamamlayamaz.
set -euo pipefail

[ "$(hostname)" = doku ] || { echo "yalnız doku üzerinde çalışır" >&2; exit 1; }
cd "$(dirname "$0")/../.."

ts_ip="$(ip -4 -o addr show tailscale0 | awk '{print $4}' | cut -d/ -f1)"
case "$ts_ip" in 100.*) ;; *) echo "Tailscale adresi bulunamadı" >&2; exit 1 ;; esac
port=8062
if ss -ltn | awk '{print $4}' | grep -q ":$port\$"; then
  docker container inspect accrora-staging >/dev/null 2>&1 && { echo "accrora-staging zaten çalışıyor"; exit 0; }
  echo "port $port kullanımda" >&2; exit 1
fi

secrets="$HOME/accrora/secrets"
# Fiş deposu: web kökü dışında, yalnız sahibin okuyabildiği dizin (700); dosyalar 600.
attachments="$HOME/accrora/data/attachments-staging"
quarantine="$HOME/accrora/data/quarantine-staging"
mkdir -p -- "$attachments" "$quarantine" && chmod 700 "$HOME/accrora/data" "$attachments" "$quarantine"
# Zararlı yazılım taraması (K74): accrora-clamav çalışıyorsa hazırlık ağına da bağlanır; yoksa yüklemeler reddedilir (503).
scan_env=()
if docker container inspect accrora-clamav >/dev/null 2>&1; then
  docker network connect accrora-net accrora-clamav 2>/dev/null || true
  scan_env=(-e CLAMD_HOST=accrora-clamav -e CLAMD_PORT=3310)
fi
test_env="$secrets/test.env"
staging_env="$secrets/staging.env"
[ -f "$test_env" ] || { echo "$test_env yok" >&2; exit 1; }

# 1) Testler ve derleme (başarısızsa durur).
ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/staging bash scripts/remote-test.sh

# 2) Ortam dosyası: yalnız uygulama rolü bağlantısı ve oturum anahtarı; süper kullanıcı yok.
if [ ! -f "$staging_env" ]; then
  (
    umask 077
    set -a; . "$test_env"; set +a
    {
      printf 'DATABASE_URL=postgres://accrora_app:%s@accrora-pg:5432/accrora_staging\n' "$ACCRORA_APP_PASSWORD"
      printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)"
      printf 'PUBLIC_WEB_URL=http://%s:%s\n' "$ts_ip" "$port"
      printf 'NEXT_TELEMETRY_DISABLED=1\n'
    } > "$staging_env"
  )
fi

# 3) Veritabanı (tek seferlik konteyner; süper kullanıcı bağlantısı yalnız burada).
bash infra/postgres/up.sh
docker run --rm --name accrora-staging-setup --cpus 1 --memory 512m --network accrora-net \
  --env-file "$test_env" -e ACCRORA_DB_NAME=accrora_staging \
  --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -v "$HOME/accrora/ci/staging":/work -w /work/apps/api node:24-bookworm-slim node src/db/setup.ts

# 4) Uygulama: yalnız Tailscale adresine bağlı.
docker run -d --rm --name accrora-staging --cpus 2 --memory 2g --network accrora-net \
  --env-file "$staging_env" --user "$(id -u):$(id -g)" -e HOME=/tmp \
  -p "$ts_ip:$port:$port" \
  -e ACCRORA_ATTACHMENTS_DIR=/attachments -v "$attachments":/attachments \
  -e ACCRORA_QUARANTINE_DIR=/quarantine -v "$quarantine":/quarantine "${scan_env[@]}" \
  -v "$HOME/accrora/ci/staging":/work node:24-bookworm-slim bash -c "
    cd /work/apps/api && node src/server.ts &
    cd /work/apps/web && node_modules/.bin/next start -p $port -H 0.0.0.0 &
    wait -n; exit 1" >/dev/null
echo "hazırlık: http://$ts_ip:$port (yalnız Tailscale)"
