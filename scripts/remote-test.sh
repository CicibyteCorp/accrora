#!/usr/bin/env bash
# Kurulum, tip denetimi ve testleri sunucuda, sınırlı bir konteynerde çalıştırır.
# Kullanım: bash scripts/remote-test.sh   (REMOTE_HOST ve REMOTE_DIR ile değiştirilebilir)
set -euo pipefail

host="${REMOTE_HOST:-doku}"
dir="${REMOTE_DIR:-accrora/ci}"
case "$dir" in
  accrora/*) ;;
  *) echo "REMOTE_DIR 'accrora/' ile başlamalı: $dir" >&2; exit 1 ;;
esac

cd "$(dirname "$0")/.."

# Her koşu temiz bir kopyayla başlar; yalnız git'in bildiği ve yok saymadığı dosyalar gider.
git ls-files -z --cached --others --exclude-standard |
  tar --null -czf - -T - |
  ssh "$host" "rm -rf -- '$dir' && mkdir -p -- '$dir' && tar -xzf - -C '$dir'"

# doku başka işler de taşıyor: CPU ve bellek sınırlıdır.
ssh "$host" "cd '$dir' && docker run --rm \
  --name accrora-test --cpus 4 --memory 4g \
  --user \"\$(id -u):\$(id -g)\" -e HOME=/tmp -e CI=true \
  -v \"\$PWD\":/work -w /work node:24-bookworm-slim \
  bash -c 'set -e
    export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
    mkdir -p /tmp/bin && corepack enable --install-directory /tmp/bin && export PATH=/tmp/bin:\$PATH
    if [ -f pnpm-lock.yaml ]; then pnpm install --frozen-lockfile; else pnpm install; fi
    pnpm typecheck
    pnpm test'"

# İlk koşuda oluşan kilit dosyasını geri al.
if [ ! -f pnpm-lock.yaml ]; then
  scp -q "$host:$dir/pnpm-lock.yaml" pnpm-lock.yaml
  echo "pnpm-lock.yaml alındı; depoya ekle."
fi
