# Accrora mobil (Android)

`apps/mobile` — Expo SDK 58, Expo Router, TypeScript. Bütün veriler mevcut API'den gelir; muhasebe kuralları sunucudadır, istemci yalnız gösterir ve girdi denetler (tutarlar `@accrora/core` ile, kayan nokta yok).

## Yapı

| Klasör | İçerik |
|---|---|
| `src/app` | Ekranlar (dosya tabanlı yönlendirme): `(auth)` giriş, `(app)/(tabs)` Özet · Belgeler · Defter · Raporlar · Diğer |
| `src/api` | Ağ katmanı (K153), oturum, sorgu kancaları |
| `src/ui`, `src/theme` | Tasarım sistemi: belirteçler (açık/koyu) ve ortak bileşenler |
| `src/lib`, `src/features` | Biçim, tarih, tutar, dosya; alan mantığı |
| `src/i18n` | TR/EN mobil metinleri (ortak anahtarlar `packages/i18n`) |
| `scripts/make-assets.mjs` | Simge, açılış ve mağaza görselleri |

## Denetim ve derleme (sunucuda)

```bash
ACCRORA_MOBILE=1 REMOTE_HOST=local REMOTE_DIR=accrora/ci/mobile ACCRORA_CONTAINER=accrora-mobile bash scripts/remote-test.sh
bash scripts/mobile/android-build.sh dev-apk
bash scripts/mobile/android-build.sh prod-aab   # ANDROID_VERSION_CODE=<n>, her yüklemede artar
```

## Ortamlar

`APP_ENV` = `development` | `staging` | `production`; API adresi `EXPO_PUBLIC_API_URL`. Üretim derlemesi https adresi olmadan başlamaz; düz http yalnız `development` derlemesinde açıktır. Kaynakta sır yoktur.

## Önkoşul

Uygulama, K153'ü içeren API sürümü yayına alınmadan üretim sunucusuna **giriş yapamaz**.
