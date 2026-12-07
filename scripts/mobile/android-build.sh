#!/usr/bin/env bash
# Android derlemesi sunucuda (doku), CPU/bellek sınırlı konteynerde. GitHub Actions ve ücretli derleme kullanılmaz.
#
# Kullanım (sunucuda, depo kopyasının kökünde):
#   bash scripts/mobile/android-build.sh dev-apk    emülatör için x86_64 APK (APP_ENV=development, http://10.0.2.2:8061)
#   bash scripts/mobile/android-build.sh prod-aab   Play için imzalı AAB (APP_ENV=production, bütün ABI'ler)
#
# Önkoşullar: accrora-android:1 imajı (JDK 17 + Android komut satırı araçları, /opt/cmdline) ve
# ~/accrora/android/licenses (hesap sahibinin kabul ettiği SDK lisans dosyaları).
# İmza: ~/accrora/secrets/android/upload.keystore ve signing.env. Yoksa prod-aab ilk koşuda üretir; parola yalnız bu
# dosyada durur, ekrana ve depoya yazılmaz. İKİSİNİN DE YEDEĞİ ALINMALIDIR.
# Çıktı: ~/accrora/android/out/
set -euo pipefail

mode="${1:-}"
case "$mode" in dev-apk|prod-aab) ;; *) echo "kullanım: $0 dev-apk|prod-aab" >&2; exit 1 ;; esac

cd "$(dirname "$0")/../.."
base="$HOME/accrora/android"
work="$base/build"
out="$base/out"
secrets="$HOME/accrora/secrets/android"
mkdir -p -- "$out"
rm -rf -- "$base/build"
mkdir -p -- "$work"
git ls-files -z --cached --others --exclude-standard | tar --null -cf - -T - | tar -xf - -C "$work"

limits=(--cpus 4 --memory 4g)
user=(--user "$(id -u):$(id -g)")

docker run --rm --name accrora-android-init "${limits[@]}" \
  -v accrora-android-sdk:/sdk -v accrora-android-home:/home/build -v accrora-pnpm-store:/pnpm-store \
  -v "$base/licenses":/licenses:ro accrora-android:1 bash -c "
    set -e
    mkdir -p /sdk/cmdline-tools /sdk/licenses
    [ -d /sdk/cmdline-tools/latest ] || cp -r /opt/cmdline/cmdline-tools /sdk/cmdline-tools/latest
    cp /licenses/* /sdk/licenses/
    chown -R $(id -u):$(id -g) /sdk /home/build
    chown $(id -u):$(id -g) /pnpm-store"

# cpuset: ninja çekirdek sayısını kotadan değil görünen çekirdeklerden hesaplar; 16 çekirdekte 4 GB aşıldı (OOM).
args=("${limits[@]}" --cpuset-cpus 0-3 "${user[@]}" -e HOME=/home/build -e ANDROID_HOME=/sdk -e CI=true -e NODE_ENV=production
  -e GRADLE_USER_HOME=/home/build/gradle -e CMAKE_BUILD_PARALLEL_LEVEL=2
  -v accrora-android-sdk:/sdk -v accrora-android-home:/home/build -v accrora-pnpm-store:/pnpm-store
  -v "$work":/work -w /work)

if [ "$mode" = prod-aab ]; then
  if [ ! -f "$secrets/upload.keystore" ]; then
    mkdir -p -- "$secrets"
    chmod 700 "$secrets"
    (umask 077
      password="$(openssl rand -hex 24)"
      printf '%s' "$password" > "$secrets/password"
      printf 'ACCRORA_SIGNING_STORE_FILE=/signing/upload.keystore\nACCRORA_SIGNING_KEY_ALIAS=upload\nACCRORA_SIGNING_STORE_PASSWORD=%s\nACCRORA_SIGNING_KEY_PASSWORD=%s\n' "$password" "$password" > "$secrets/signing.env")
    docker run --rm --name accrora-android-keygen "${limits[@]}" "${user[@]}" -v "$secrets":/signing accrora-android:1 \
      keytool -genkeypair -keystore /signing/upload.keystore -storetype PKCS12 -alias upload -keyalg RSA -keysize 4096 \
        -validity 10950 -dname "CN=Accrora upload, O=CiciByte Technology" -storepass:file /signing/password -keypass:file /signing/password
    rm -- "$secrets/password"
    chmod 600 "$secrets/upload.keystore"
    echo "Yeni yükleme anahtarı üretildi: $secrets (yedekleyin)"
  fi
  args+=(--env-file "$secrets/signing.env" -v "$secrets/upload.keystore":/signing/upload.keystore:ro
    -e APP_ENV=production -e EXPO_PUBLIC_API_URL=https://accrora.cicibyte.com/api -e "ANDROID_VERSION_CODE=${ANDROID_VERSION_CODE:-1}")
  task=bundleRelease
  abi="armeabi-v7a,arm64-v8a,x86,x86_64"
else
  args+=(-e APP_ENV=development -e EXPO_PUBLIC_API_URL=http://10.0.2.2:8061)
  task=assembleRelease
  abi="x86_64"
fi

docker run --rm -i --name accrora-android-build "${args[@]}" accrora-android:1 bash -s "$task" "$abi" <<'EOF'
set -e
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 npm_config_store_dir=/pnpm-store
mkdir -p /tmp/bin && corepack enable --install-directory /tmp/bin && export PATH=/tmp/bin:$PATH
NODE_ENV=development pnpm install --frozen-lockfile --filter '@accrora/mobile...' >/dev/null
cd apps/mobile
pnpm exec expo prebuild --platform android --no-install
mkdir -p "$GRADLE_USER_HOME"
printf 'org.gradle.jvmargs=-Xmx2g -XX:MaxMetaspaceSize=768m\norg.gradle.workers.max=1\norg.gradle.daemon=false\nkotlin.compiler.execution.strategy=in-process\n' > "$GRADLE_USER_HOME/gradle.properties"
cd android
# İmza, üretilen build.gradle'a eklenir: Expo şablonu release'i hata ayıklama anahtarıyla imzalar. Parola yalnız
# ortam değişkeninden okunur, dosyaya yazılmaz. Değişken adlarında nokta olmaz (kabuk zinciri onları iletmez).
if [ "$1" = bundleRelease ]; then
cat >> app/build.gradle <<'GRADLE'

android {
    signingConfigs {
        upload {
            storeFile file(System.getenv("ACCRORA_SIGNING_STORE_FILE"))
            storePassword System.getenv("ACCRORA_SIGNING_STORE_PASSWORD")
            keyAlias System.getenv("ACCRORA_SIGNING_KEY_ALIAS")
            keyPassword System.getenv("ACCRORA_SIGNING_KEY_PASSWORD")
        }
    }
    buildTypes { release { signingConfig signingConfigs.upload } }
}
GRADLE
fi
bash ./gradlew --no-daemon -q "$1" -PreactNativeArchitectures="$2"
EOF

if [ "$mode" = prod-aab ]; then
  cp -- "$work/apps/mobile/android/app/build/outputs/bundle/release/app-release.aab" "$out/accrora-${ANDROID_VERSION_CODE:-1}.aab"
  # İmzalayanın hata ayıklama anahtarı olmadığı doğrulanır.
  signer="$(docker run --rm --name accrora-android-verify "${limits[@]}" -v "$out":/out:ro accrora-android:1 \
    keytool -printcert -jarfile "/out/accrora-${ANDROID_VERSION_CODE:-1}.aab" | grep -E 'Owner|SHA256:')"
  echo "$signer"
  case "$signer" in *"CN=Accrora upload"*) ;; *) echo "AAB yükleme anahtarıyla imzalanmamış" >&2; exit 1 ;; esac
else
  cp -- "$work/apps/mobile/android/app/build/outputs/apk/release/app-release.apk" "$out/accrora-dev.apk"
fi
ls -l "$out"
