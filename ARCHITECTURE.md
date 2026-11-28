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

Sürümler paket kurulurken sabitlenir. Henüz yalnızca `packages/core` vardır.

## Depo düzeni (hedef)

```
apps/{api,web,desktop,mobile}
packages/{core,api-client,i18n,ui}
infra/   dağıtım tanımları
scripts/ uzak test ve dağıtım betikleri
```

`packages/core` çatıdan bağımsızdır: para, yevmiye kuralları. Veritabanı veya ağ bilmez.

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
| Geliştirme, test, hazırlık | `doku` | `~/accrora`; hazırlık yalnız Tailscale'den; üretimden ayrı compose projesi, veritabanı ve portlar |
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
