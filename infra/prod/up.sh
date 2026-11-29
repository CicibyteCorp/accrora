#!/usr/bin/env bash
# Üretim yığınını kurar/günceller (doku). Kullanım: bash infra/prod/up.sh [derleme-dizini]
#   derleme-dizini: testleri ve derlemesi geçmiş kopya (varsayılan ~/accrora/ci/launch)
# Adımlar: imaj (yalnız kopyalama), sırlar (yoksa üretilir), veri dizinleri (700), yapılandırmanın
# ~/accrora/prod'a kurulması, docker compose up (migrasyon API'den önce), sağlık beklemesi.
# Bu betik hiçbir veri silmez; birimler ve veri dizinleri korunur.
set -euo pipefail
[ "$(hostname)" = doku ] || { echo "yalnız doku üzerinde çalışır" >&2; exit 1; }
repo="$(cd "$(dirname "$0")/../.." && pwd -P)"
build="${1:-$HOME/accrora/ci/launch}"
build="$(cd "$build" && pwd -P)"
case "$build" in "$HOME"/accrora/ci/?*) ;; *) echo "derleme dizini ~/accrora/ci altında olmalı: $build" >&2; exit 1 ;; esac
for f in apps/web/.next/BUILD_ID apps/api/node_modules apps/web/node_modules node_modules; do
  [ -e "$build/$f" ] || { echo "derleme eksik: $build/$f (önce scripts/remote-test.sh)" >&2; exit 1; }
done
tag="$(git -C "$repo" rev-parse --short=12 HEAD)"
prod="$HOME/accrora/prod"
data="$HOME/accrora/data/prod"
secrets="$HOME/accrora/secrets"

# 1) İmaj: bağlam derlenmiş kopya; ağ kapalı, yalnız COPY.
cp "$repo/infra/prod/dockerignore" "$build/.dockerignore"
docker build --network none -q -t "accrora-prod-app:$tag" -f "$repo/infra/prod/Dockerfile" "$build" >/dev/null
echo "imaj: accrora-prod-app:$tag"

# 2) Sırlar ve veri dizinleri.
bash "$repo/infra/prod/init-secrets.sh"
[ -f "$secrets/smtp.env" ] || { echo "$secrets/smtp.env yok" >&2; exit 1; }
mkdir -p -- "$data/attachments" "$data/quarantine"
chmod 700 "$HOME/accrora/data" "$data" "$data/attachments" "$data/quarantine"

# 3) Yapılandırma sabit dizine (çalışma ağacı silinse de yığın yeniden başlayabilsin).
mkdir -p -- "$prod"
install -m 644 "$repo/infra/prod/compose.yaml" "$repo/infra/prod/nginx.conf" "$prod/"
install -m 755 "$repo/infra/prod/backup.sh" "$prod/"
cat > "$prod/.env" <<ENV
ACCRORA_IMAGE_TAG=$tag
ACCRORA_UID=$(id -u)
ACCRORA_GID=$(id -g)
ACCRORA_SECRETS=$secrets
ACCRORA_DATA=$data
ACCRORA_EDGE_PORT=${ACCRORA_EDGE_PORT:-8070}
ENV
chmod 600 "$prod/.env"

# 4) Başlat. clamav ilk açılışta imza indirir (ağ gerekir); API ona bağlı değildir, ulaşamazsa yükleme 503.
cd "$prod"
docker compose -p accrora-prod up -d --remove-orphans
for svc in accrora-prod-pg accrora-prod-api accrora-prod-web accrora-prod-edge; do
  for _ in $(seq 1 60); do
    st="$(docker inspect -f '{{.State.Health.Status}}' "$svc" 2>/dev/null || echo missing)"
    [ "$st" = healthy ] && break
    sleep 3
  done
  echo "$svc: $st"
done
# Web, API'ye ulaşamazsa giriş yöntemleri sessizce gizlenir; kurulum bunu hata sayar.
docker exec accrora-prod-web node -e "fetch(process.env.ACCRORA_API_ORIGIN+'/v1/auth/providers',{signal:AbortSignal.timeout(5000)}).then(async r=>{console.log('web → api giriş yöntemleri: '+r.status+' '+await r.text());process.exit(r.ok?0:1)},e=>{console.error('web API\'ye ulaşamıyor: '+(e.cause?.code||e.message));process.exit(1)})"
echo "migrate: $(docker inspect -f '{{.State.Status}} exit={{.State.ExitCode}}' accrora-prod-migrate)"
echo "clamav: $(docker inspect -f '{{.State.Health.Status}}' accrora-clamav 2>/dev/null)"
echo "kenar: http://127.0.0.1:${ACCRORA_EDGE_PORT:-8070}  (cloudflared: accrora-prod-tunnel ağı → accrora-prod-edge:8080)"
