# Mimari

Modüler monolit. Tek API, üç istemci. Mikroservis yok.

```
 web (Next.js)      masaüstü (Tauri 2)      mobil (Expo)
       \                    |                    /
        └──────────  HTTPS / sürümlü API (/v1)  ┘
                            |
              API (Node + TypeScript, Fastify)
              alan modülleri · yetki · denetim
                  |                    |
             PostgreSQL (RLS)    özel dosya deposu
                  |
             arka plan işleri (PostgreSQL tabanlı kuyruk)
```

## Yığın

| Katman | Seçim | Not |
|---|---|---|
| Dil | TypeScript | Tüm katmanlarda |
| Depo | pnpm çalışma alanı | Tek depo |
| Web | Next.js | Duyarlı, PWA'ya hazır |
| Masaüstü | Tauri 2 | Web arayüzünü paketler |
| Mobil | Expo (React Native) | Kamera ile fiş, yerel his |
| API | Fastify + Zod | Üç istemci için ayrı servis |
| Veri | PostgreSQL + Drizzle, SQL migrasyonları | Değişmezler veritabanında da zorlanır |
| Kimlik | Better Auth (kendi sunucumuzda) | M1'de MFA, oturum iptali ve organizasyon desteği doğrulanır |
| Abonelik | Stripe, sağlayıcı bağdaştırıcısı arkasında | Bu proje için ayrı kısıtlı anahtar |
| E-posta | SMTP bağdaştırıcısı → mevcut BillionMail | |
| Test | `node:test` (çekirdek), entegrasyon için gerçek PostgreSQL, Playwright | |

Sabitlenen sürümler (2026-11-28): Node 24, TypeScript 6.0.3 (K16), pnpm 10.34.9, Fastify 5.12.8, Zod 4.6.7,
Next.js 16.4.6, React 19.3.1, Drizzle ORM 0.45.4 / drizzle-kit 0.31.11, pg 8.23.1, Better Auth 1.7.28, PostgreSQL 18.7.

## Uygulanan düzen (M1)

```
apps/api      Fastify; src/app.ts (Better Auth /auth/*, /v1/*), src/routes/v1.ts, src/db/{schema,client,bootstrap,migrate,setup}.ts
              drizzle/0000_init.sql (şema), drizzle/0001_rls.sql (roller, RLS, güvenlik fonksiyonları)
apps/web      Next.js App Router; app/[locale]/… TR/EN; /api/* → API yeniden yazımı (next.config.ts)
packages/api-client  /v1 sözleşmesi (Zod) + tipli istemci; sunucu aynı şemaları kullanır
packages/i18n        TR/EN metinleri; anahtar ve yer tutucu eşliği testle denetlenir
scripts/remote-test.sh  sınırlı konteynerde kurulum + tip denetimi + test + derleme (+ ACCRORA_SMOKE=1 duman testi)
infra/postgres/up.sh, infra/staging/{up,down}.sh
```

Defter (M2): `apps/api/src/routes/ledger.ts` → `packages/core` (doğrulama, ters kayıt) → tablolar `account`,
`journal_entry`, `journal_line`, `ledger_settings`, `currency`. Kurallar `drizzle/0005_ledger_rules.sql` tetikleyicilerinde
(değiştirilemezlik, kesinleştirme, ertelenmiş denge) ve RLS politikalarında. Tutarlar veritabanında `bigint` en küçük birim,
API'de ondalık metin.

İstek akışı: tarayıcı → web `/api/...` → API. Kiracı uç noktaları `inTenant` ile: oturum → `:id` UUID mi →
işlem içinde `app.user_id`/`app.tenant_id` → `app.member_role()` (üye değilse 404) → rol matrisi (`permissions.ts`, yetkisizse 403)
→ RLS'e tabi sorgular. Veritabanı reddi (42501) de 404'e çevrilir.

## Depo düzeni (hedef)

```
apps/{api,web,desktop,mobile}
packages/{core,api-client,i18n,ui}
infra/   dağıtım tanımları
scripts/ uzak test ve dağıtım betikleri
```

`packages/core` çatıdan bağımsızdır: para, yevmiye kuralları. Veritabanı veya ağ bilmez.

## Masaüstü (Tauri 2)

Masaüstü uygulaması web arayüzünü Tauri 2 ile paketler (henüz yazılmadı, M7). Kurulum dizini şirket kuralına uyar
(DECISIONS K105): Windows kurucusunun varsayılan dizini `C:\Program Files\CiciByte\Accrora\`. CiciByte'ın her
yazılımı Program Files (veya Program Files (x86)) altında ortak `CiciByte` dizininin içinde kendi dizinine kurulur.

## Kiracı modeli

`BillingAccount` (abonelik, haklar) → `Organization` (kiracı, `tenant_id`) → `Membership` → `Role`.
Abonelik organizasyonun üstündedir; böylece plan başına organizasyon sayısı ve muhasebecinin çok müşterisi modellenebilir.

Her kiracı kaydında `tenant_id` vardır. Sunucu üyeliği doğrular, işlem içinde kiracı bağlamını ayarlar, PostgreSQL RLS ikinci engeldir. Uygulama veritabanı rolü RLS'i atlayamaz ve tablo sahibi değildir.

## Modüller

PROJECT.md §11'deki 18 modül. Her modül kendi tablolarının sahibidir; başka modüle yalnız servis arayüzüyle erişir.

## Sunucu düzeni (Tailscale)

| Rol | Makine | Ayrıntı |
|---|---|---|
| Üretim (hedef, K14) | `doku` (100.83.19.28) | Docker compose projesi `accrora`; web `127.0.0.1:8060`, API `127.0.0.1:8061`; Accrora'ya ait ayrı Cloudflare Tunnel |
| Geliştirme, test | `doku` | Depo `~/accrora/repo`; test kopyası `~/accrora/ci/test` (her koşuda silinir); sırlar `~/accrora/secrets` (700) |
| Veritabanı | `doku` | Konteyner `accrora-pg` (PostgreSQL 18.7), ağ `accrora-net`, birim `accrora-pg-data`; **port dışa açık değil** |
| Hazırlık | `doku` | `infra/staging/up.sh`: yalnız `100.83.19.28:8062` (Tailscale), veritabanı `accrora_staging`, kopya `~/accrora/ci/staging` |
| Yedek kopyası | **açık karar** | Üretimden başka bir makine olmalı; gecelik, şifreli |
| Geçici | `cicibytetechnology` (100.65.84.67) | Bekleme sayfası, üretim `doku`'ya taşınana kadar |
| Kullanılmaz | `doku2` (disk dolu, emekliye ayrılıyor), `cicibyte-kale` (başka projeye ayrılmış) | |

### accrora.cicibyte.com

| Parça | Yer |
|---|---|
| DNS | Cloudflare `A accrora → 187.126.19.251`, vekil açık; bölge SSL modu strict |
| Sertifika | Cloudflare Origin CA, bitiş 2041-11-24; `infra/issue-origin-cert.sh`. Anahtar yalnız sunucuda |
| nginx | `infra/nginx/accrora.cicibyte.com.conf` → `/www/server/panel/vhost/nginx/` |
| Sayfa | `infra/site/index.html` → `/www/wwwroot/accrora.cicibyte.com/` |

Site aaPanel arayüzünden değil dosyayla eklendi; panel listesinde görünmez.
Geri alma: nginx dosyasını sil, `nginx -t && nginx -s reload`, DNS kaydını kaldır.

### Kısıtlar

- `doku` **paylaşımlı** bir ev sunucusudur (Doku platformu üretimi): elektrik ve internet kesintisi riski vardır. Gerçek müşteri verisinden önce ayrı sunucu yeniden değerlendirilir (M8).
- Yalnız Accrora kaynaklarına dokunulur.
- Geçmişte ağır derlemede kilitlendi: derleme ve testler CPU/bellek sınırlı konteynerde çalışır.
- GitHub Actions kullanılmaz (hesap faturalaması kapalı); doğrulama `scripts/remote-test.sh` ile.
- `dl380`, `yedek` (PBS) ve `doku-isci` 2026-11-28'de çevrimdışıydı.
