#!/usr/bin/env bash
# Kurulum, tip denetimi ve testleri sunucuda, sınırlı bir konteynerde çalıştırır.
#
# Kullanım:
#   bash scripts/remote-test.sh                      laptoptan: ssh ile doku'ya kopyalar, orada çalıştırır
#   bash scripts/remote-test.sh                      doku'da: ssh olmadan yerelde çalıştırır (kendiliğinden)
#   REMOTE_HOST=local bash scripts/remote-test.sh    yerel kipi zorla
#
# Değişkenler:
#   REMOTE_HOST  varsayılan doku
#   REMOTE_DIR   varsayılan accrora/ci/test ($HOME'a göre); yalnız accrora/ci/<ad> kabul edilir
#   ACCRORA_NET  (yerel kip) test konteynerinin bağlanacağı docker ağı; adı accrora ile başlamalı
#   ACCRORA_ENV_FILE  (yerel kip) test konteynerine --env-file ile verilir (veritabanı bağlantıları);
#                varsayılan ~/accrora/secrets/test.env varsa o. Yalnız ~/accrora/secrets altı kabul edilir.
#                Değerler komut satırına yazılmaz, böylece `ps` çıktısında görünmez.
#   ACCRORA_CONTAINER  test konteynerinin adı (varsayılan accrora-test); aynı anda iki oturum koşarken ayrı ad
#   ACCRORA_E2E=1  Playwright imajında (aynı tek sınırlı konteyner) derleme + uçtan uca test (scripts/e2e/run.sh)
#   ACCRORA_SMOKE=1  derlemeden sonra uçtan uca duman testini (scripts/smoke/run.sh) da çalıştır
#   ACCRORA_MOBILE=1  (yerel kip) yalnız mobil uygulama: bütün çalışma alanını kurar, apps/mobile tip denetimi,
#                birim testleri ve Android JS paketi. Diğer koşular mobil bağımlılıklarını kurmaz ve denetlemez.
#   ACCRORA_LOCK_UPDATE=1  kilit dosyasını güncelleyerek kur (bağımlılık değişince); yoksa --frozen-lockfile
#   ACCRORA_TEST_FILES="test/a.test.ts test/b.test.ts"  (yerel kip) yalnız bu API test dosyalarını çalıştır:
#                tip denetimi ve derleme yapılmaz (önce-başarısız-test sayımı için); tam doğrulama yerine geçmez
#   ACCRORA_WEB_TEST_FILES="test/a.test.ts"  (yerel kip) aynısı, web birim testleri için (apps/web)
#   ACCRORA_E2E_ONLY=1  (ACCRORA_E2E=1 ile) tip denetimi ve birim testleri atlanır, yalnız derleme + Playwright
#                (önce-başarısız uçtan uca test sayımı için; kopyadaki apps/web/test silinir); tam doğrulama yerine geçmez
#   ACCRORA_E2E_SPEC=checkbox-layout.spec.ts  (yerel kip, ACCRORA_E2E=1 ile) Playwright yalnız bu spec dosyasını çalıştırır
#
# DİKKAT: hedef dizin her koşuda `rm -rf` ile silinir. Bu yüzden hedef yalnız
# $HOME/accrora/ci/<ad> olabilir; ci kökü, depo (~/accrora/repo) ve başka her yer reddedilir.
set -euo pipefail

host="${REMOTE_HOST:-doku}"
dir="${REMOTE_DIR:-accrora/ci/test}"
case "${ACCRORA_CONTAINER:-accrora-test}" in accrora*) ;; *) echo "ACCRORA_CONTAINER 'accrora' ile başlamalı" >&2; exit 1 ;; esac
net="${ACCRORA_NET:-}"

# --- Hedef dizin koruması (iki kipte de geçerli) ---
# Yalnız ~/accrora/ci altında tek düzey bir dizin (ör. accrora/ci/test, accrora/ci/staging):
# ci kökünün kendisi hedef olamaz, böylece bir koşu kardeş dizinleri (çalışan hazırlık) silmez.
case "$dir" in
  accrora/ci/*/*) echo "REMOTE_DIR accrora/ci altında tek düzey olmalı: $dir" >&2; exit 1 ;;
  accrora/ci/?*) ;;
  *) echo "REMOTE_DIR 'accrora/ci/<ad>' olmalı: $dir" >&2; exit 1 ;;
esac
case "$dir" in
  *..*|*//*|*/.|*/./*|*/) echo "REMOTE_DIR içinde '..', '.', '//' veya sonda '/' olamaz: $dir" >&2; exit 1 ;;
esac
if [ -n "$net" ]; then
  case "$net" in accrora*) ;; *) echo "ACCRORA_NET 'accrora' ile başlamalı: $net" >&2; exit 1 ;; esac
fi

cd "$(dirname "$0")/.."
src="$(pwd -P)"

# Konteyner içinde çalışan betik (stdin'den okunur).
test_script='set -e
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 NEXT_TELEMETRY_DISABLED=1
if command -v corepack >/dev/null; then
  mkdir -p /tmp/bin && corepack enable --install-directory /tmp/bin && export PATH=/tmp/bin:$PATH
else
  # Node 25+ corepack içermez (Playwright imajı): pnpm sabit sürümüyle geçici dizine kurulur.
  npm install --silent --prefix /tmp/pnpm pnpm@10.34.9 && export PATH=/tmp/pnpm/node_modules/.bin:$PATH
fi
if [ -d /pnpm-store ] && [ -w /pnpm-store ]; then export npm_config_store_dir=/pnpm-store; fi
# Web/API koşusu ve üretim imajı mobil (Expo) bağımlılıklarını içermez.
only="--filter=!@accrora/mobile"
if [ "${ACCRORA_MOBILE:-}" = 1 ]; then only=""; fi
if [ "${ACCRORA_LOCK_UPDATE:-}" = 1 ] || [ ! -f pnpm-lock.yaml ]; then pnpm install --no-frozen-lockfile; else pnpm install --frozen-lockfile $only; fi
# Ayrı satırlar: `set -e` bir `&&` zincirindeki hatada durmaz.
if [ "${ACCRORA_MOBILE:-}" = 1 ]; then
  cd apps/mobile
  pnpm typecheck
  pnpm test
  # Paket çözümlemesi: Android JS paketi derlenebiliyor mu (yerel derleme değil).
  exec pnpm exec expo export --platform android --output-dir /tmp/export
fi
if [ -n "${ACCRORA_TEST_FILES:-}" ]; then cd apps/api && exec node --test --test-concurrency=1 --test-timeout=120000 --test-force-exit $ACCRORA_TEST_FILES; fi
if [ -n "${ACCRORA_WEB_TEST_FILES:-}" ]; then cd apps/web && exec node --test --test-concurrency=1 $ACCRORA_WEB_TEST_FILES; fi
# E2E_ONLY: kopyadaki web birim testleri derlemeye girmez (next build tip denetimi önce-başarısız testlerde durmasın).
if [ "${ACCRORA_E2E_ONLY:-}" != 1 ]; then pnpm -r $only typecheck; pnpm -r $only test; else rm -rf apps/web/test; fi
pnpm -r $only --if-present build
if [ "${ACCRORA_SMOKE:-}" = 1 ]; then bash scripts/smoke/run.sh; fi
if [ "${ACCRORA_E2E:-}" = 1 ]; then bash scripts/e2e/run.sh; fi'

if [ "$host" = "local" ] || [ "$(hostname)" = "$host" ]; then
  # ---------------- Yerel kip (doku üzerinde, ssh yok) ----------------
  ci_root="$HOME/accrora/ci"
  target="$HOME/$dir"
  mkdir -p -- "$ci_root"
  ci_root_real="$(cd "$ci_root" && pwd -P)"
  if [ -L "$target" ]; then echo "Hedef sembolik bağ, reddedildi: $target" >&2; exit 1; fi
  parent_real="$(mkdir -p -- "$(dirname "$target")" && cd "$(dirname "$target")" && pwd -P)"
  target_real="$parent_real/$(basename "$target")"
  # Hedefin gerçek yolu ci kökünün altında olmalı (kökün kendisi değil).
  case "$target_real" in
    "$ci_root_real"/?*) ;;
    *) echo "Hedef $ci_root_real dışında, reddedildi: $target_real" >&2; exit 1 ;;
  esac
  # Depo (~/accrora/repo) ve çalıştırılan depo hiçbir koşulda hedef olamaz; biri ötekini içeremez.
  for forbidden in "$HOME/accrora/repo" "$src"; do
    [ -e "$forbidden" ] && forbidden="$(cd "$forbidden" && pwd -P)"
    case "$target_real/" in "$forbidden"/*) echo "Hedef depo içinde, reddedildi: $target_real" >&2; exit 1 ;; esac
    case "$forbidden/" in "$target_real"/*) echo "Depo hedefin içinde, reddedildi: $target_real" >&2; exit 1 ;; esac
  done

  rm -rf -- "$target_real"
  mkdir -p -- "$target_real"
  git ls-files -z --cached --others --exclude-standard |
    tar --null -cf - -T - | tar -xf - -C "$target_real"

  # Bağımlılık önbelleği (adı accrora ile başlayan birim); ilk kullanımda sahipliği ver.
  docker run --rm --name "${ACCRORA_CONTAINER:-accrora-test}-store-init" -v accrora-pnpm-store:/pnpm-store \
    node:24-bookworm-slim chown "$(id -u):$(id -g)" /pnpm-store

  args=(--rm -i --name "${ACCRORA_CONTAINER:-accrora-test}" --cpus 4 --memory 4g
    --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI=true
    -v accrora-pnpm-store:/pnpm-store -v "$target_real":/work -w /work)
  if [ -n "$net" ]; then args+=(--network "$net"); fi
  if [ "${ACCRORA_LOCK_UPDATE:-}" = 1 ]; then args+=(-e ACCRORA_LOCK_UPDATE=1); fi
  if [ "${ACCRORA_SMOKE:-}" = 1 ]; then args+=(-e ACCRORA_SMOKE=1); fi
  if [ "${ACCRORA_MOBILE:-}" = 1 ]; then args+=(-e ACCRORA_MOBILE=1); fi
  if [ -n "${ACCRORA_TEST_FILES:-}" ]; then
    case "$ACCRORA_TEST_FILES" in *[!a-zA-Z0-9_./\ -]*) echo "ACCRORA_TEST_FILES yalnız dosya yolları içerebilir" >&2; exit 1 ;; esac
    args+=(-e "ACCRORA_TEST_FILES=$ACCRORA_TEST_FILES")
  fi
  if [ -n "${ACCRORA_WEB_TEST_FILES:-}" ]; then
    case "$ACCRORA_WEB_TEST_FILES" in *[!a-zA-Z0-9_./\ -]*) echo "ACCRORA_WEB_TEST_FILES yalnız dosya yolları içerebilir" >&2; exit 1 ;; esac
    args+=(-e "ACCRORA_WEB_TEST_FILES=$ACCRORA_WEB_TEST_FILES")
  fi
  image=node:24-bookworm-slim
  if [ "${ACCRORA_E2E:-}" = 1 ]; then
    if [ "${ACCRORA_E2E_ONLY:-}" = 1 ]; then args+=(-e ACCRORA_E2E_ONLY=1); fi
    if [ -n "${ACCRORA_E2E_SPEC:-}" ]; then
      case "$ACCRORA_E2E_SPEC" in *[!A-Za-z0-9._-]*) echo "ACCRORA_E2E_SPEC yalnız dosya adı olmalı: $ACCRORA_E2E_SPEC" >&2; exit 1 ;; esac
      args+=(-e "ACCRORA_E2E_SPEC=$ACCRORA_E2E_SPEC")
    fi
    args+=(-e ACCRORA_E2E=1 -e PLAYWRIGHT_BROWSERS_PATH=/ms-playwright -e PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1)
    image=mcr.microsoft.com/playwright:v1.65.1-noble
  fi
  env_file="${ACCRORA_ENV_FILE:-$HOME/accrora/secrets/test.env}"
  if [ -f "$env_file" ]; then
    env_real="$(cd "$(dirname "$env_file")" && pwd -P)/$(basename "$env_file")"
    case "$env_real" in
      "$HOME"/accrora/secrets/*) args+=(--env-file "$env_real") ;;
      *) echo "ACCRORA_ENV_FILE ~/accrora/secrets altında olmalı: $env_real" >&2; exit 1 ;;
    esac
  elif [ -n "${ACCRORA_ENV_FILE:-}" ]; then
    echo "ACCRORA_ENV_FILE bulunamadı: $env_file" >&2; exit 1
  fi

  # doku başka işler de taşıyor: CPU ve bellek sınırlıdır.
  status=0
  printf '%s\n' "$test_script" | docker run "${args[@]}" "$image" bash -s || status=$?

  # Kilit dosyası testler başarısız olsa da geri alınır (kurulum başarılıysa).
  if [ -f "$target_real/pnpm-lock.yaml" ] && { [ ! -f pnpm-lock.yaml ] || ! cmp -s "$target_real/pnpm-lock.yaml" pnpm-lock.yaml; }; then
    cp -- "$target_real/pnpm-lock.yaml" pnpm-lock.yaml
    echo "pnpm-lock.yaml güncellendi; depoya ekle."
  fi
  exit "$status"
fi

# ---------------- ssh kipi (laptop) ----------------
git ls-files -z --cached --others --exclude-standard |
  tar --null -czf - -T - |
  ssh "$host" "rm -rf -- '$dir' && mkdir -p -- '$dir' && tar -xzf - -C '$dir'"

# doku başka işler de taşıyor: CPU ve bellek sınırlıdır.
printf '%s\n' "$test_script" | ssh "$host" "cd '$dir' && docker run --rm -i \
  --name accrora-test --cpus 4 --memory 4g \
  --user \"\$(id -u):\$(id -g)\" -e HOME=/tmp -e CI=true \
  -v \"\$PWD\":/work -w /work node:24-bookworm-slim bash -s"

if [ ! -f pnpm-lock.yaml ]; then
  scp -q "$host:$dir/pnpm-lock.yaml" pnpm-lock.yaml
  echo "pnpm-lock.yaml alındı; depoya ekle."
fi
