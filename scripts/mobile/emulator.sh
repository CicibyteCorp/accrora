#!/usr/bin/env bash
# Emülatör test ortamı (sunucuda): atılabilir veritabanlı API + başsız Android emülatörü, ikisi de sınırlı konteyner.
# Emülatör API konteynerinin ağını paylaşır; uygulamadaki 10.0.2.2:8061 o API'dir. Dışarıya port açılmaz.
#
#   bash scripts/mobile/emulator.sh up      ortamı kurar, dev APK'yı yükler ve açar
#   bash scripts/mobile/emulator.sh down    konteynerleri ve atılabilir veritabanını kaldırır
#   docker exec accrora-mobile-emu adb ...  etkileşim (ekran: adb exec-out screencap -p)
set -euo pipefail
cd "$(dirname "$0")/../.."
base="$HOME/accrora/android"
db=accrora_test_mobile
secrets="$HOME/accrora/secrets/test.env"

down() {
  docker rm -f accrora-mobile-emu >/dev/null 2>&1 || true
  if docker inspect accrora-mobile-api >/dev/null 2>&1; then
    docker exec -w /work/apps/api accrora-mobile-api node --input-type=module -e "
      const { dropDatabase } = await import('./src/db/bootstrap.ts');
      await dropDatabase(process.env.DATABASE_ADMIN_URL, '$db');" || true
    docker rm -f accrora-mobile-api >/dev/null
  fi
}
if [ "${1:-}" = down ]; then down; exit 0; fi
[ "${1:-}" = up ] || { echo "kullanım: $0 up|down" >&2; exit 1; }
[ -f "$base/out/accrora-dev.apk" ] || { echo "önce android-build.sh dev-apk" >&2; exit 1; }
down

src="$base/api-src"
rm -rf -- "$base/api-src"
mkdir -p -- "$src"
git ls-files -z --cached --others --exclude-standard | tar --null -cf - -T - | tar -xf - -C "$src"

docker run -d --name accrora-mobile-api --cpus 2 --memory 2g --network accrora-net --env-file "$secrets" \
  --user "$(id -u):$(id -g)" -e HOME=/tmp -e CI=true -e npm_config_store_dir=/pnpm-store -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  -v accrora-pnpm-store:/pnpm-store -v "$src":/work -w /work node:24-bookworm-slim bash -c "
    set -e
    mkdir -p /tmp/bin && corepack enable --install-directory /tmp/bin && export PATH=/tmp/bin:\$PATH
    pnpm install --frozen-lockfile --filter '@accrora/api...' >/dev/null
    node scripts/e2e/fake-clamd.mjs 3311 &
    cd apps/api
    ACCRORA_DB_NAME=$db node src/db/setup.ts
    export DATABASE_URL=\$(node -e \"const u=new URL(process.env.DATABASE_ADMIN_URL);u.username='accrora_app';u.password=process.env.ACCRORA_APP_PASSWORD;u.pathname='/$db';process.stdout.write(u.toString())\")
    NODE_ENV=test ACCRORA_TEST_MAILBOX=1 CLAMD_HOST=127.0.0.1 CLAMD_PORT=3311 PUBLIC_WEB_URL=http://127.0.0.1:8060 \
      ACCRORA_ATTACHMENTS_DIR=/tmp/att ACCRORA_QUARANTINE_DIR=/tmp/quar ACCRORA_MAIL_OUTBOX_DIR=/tmp/outbox exec node src/server.ts > /tmp/api.log 2>&1"

for _ in $(seq 1 90); do
  docker exec accrora-mobile-api node -e "fetch('http://127.0.0.1:8061/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" 2>/dev/null && break
  sleep 2
done
docker exec -e SEED_DB=$db accrora-mobile-api node /work/scripts/mobile/seed.mjs

image="system-images;android-36;google_apis;x86_64"
docker run -d --name accrora-mobile-emu --cpus 4 --memory 4g --network container:accrora-mobile-api \
  --device /dev/kvm --group-add "$(stat -c %g /dev/kvm)" --user "$(id -u):$(id -g)" \
  -e HOME=/home/build -e ANDROID_HOME=/sdk -e ANDROID_AVD_HOME=/home/build/avd \
  -v accrora-android-sdk:/sdk -v accrora-android-home:/home/build -v "$base/out":/out:ro accrora-android-emu:1 bash -c "
    set -e
    export PATH=/sdk/cmdline-tools/latest/bin:/sdk/platform-tools:/sdk/emulator:\$PATH
    sdkmanager 'emulator' 'platform-tools' '$image' >/dev/null
    mkdir -p /home/build/avd
    echo no | avdmanager create avd -f -n accrora -k '$image' -d pixel_7 >/dev/null
    exec emulator -avd accrora -no-window -no-audio -no-boot-anim -no-snapshot -wipe-data -gpu swiftshader_indirect -memory 2048"

adb() { docker exec accrora-mobile-emu /sdk/platform-tools/adb "$@"; }
for _ in $(seq 1 150); do
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
  docker inspect accrora-mobile-emu >/dev/null || exit 1
  sleep 4
done
[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ] || { docker logs --tail 40 accrora-mobile-emu; exit 1; }
adb install -r /out/accrora-dev.apk
adb shell am start -n com.cicibyte.accrora.dev/.MainActivity
echo "emülatör hazır"
