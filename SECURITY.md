# Güvenlik

Gereksinimlerin tamamı PROJECT.md §9'dadır. Bu belge uygulama durumunu izler.

## En önemli tehditler

| Tehdit | Önlem | Aşama |
|---|---|---|
| Kiracılar arası veri sızıntısı | Sunucu yetki denetimi + RLS + her uç nokta için test | M1 |
| Rol yükseltme, IDOR | Sunucuda rol matrisi, testler | M1 |
| Oturum çalınması, kaba kuvvet | Güvenli çerez, CSRF, hız sınırı, oturum iptali, MFA | M1 |
| Defterin sonradan değiştirilmesi | Veritabanında değiştirilemezlik, yalnız eklenen denetim kaydı | M2 |
| Zararlı yükleme, imzalı bağlantı sızıntısı | Tür/boyut denetimi, özel depo, kısa ömürlü bağlantı | M3 |
| Sahte veya tekrarlanan ödeme webhook'u | İmza doğrulama, idempotency | M6 |
| Paylaşımlı sunucuda komşu uygulamanın ele geçirilmesi | Ayrı konteyner ağı ve DB; gerçek veri öncesi ayrı sunucu | M8 |
| İçe aktarılan belgede komut enjeksiyonu (YZ) | PROJECT.md §7 | M10 |

## Uygulama durumu (M1, 2026-11-28; M4 satırları 2026-11-29)

| Önlem | Durum | Kanıt |
|---|---|---|
| Kiracı yalıtımı: sunucu üyelik denetimi + PostgreSQL RLS | Uygulandı | `apps/api/test/rls.test.ts`, `tenant-isolation.test.ts` (her `/v1/organizations/:id…` uç noktası üye olmayana 404) |
| Uygulama rolü RLS'i atlayamaz, tablo/fonksiyon sahibi değil | Uygulandı | `rls.test.ts` "application role" |
| Rol matrisi sunucuda; sahiplik yalnız sahiple; son sahip korunur (eşzamanlı işlemlerde de: kiracı kilidi) | Uygulandı | `permissions.test.ts`, `concurrency.test.ts`, RLS politikaları, `membership_owner_remains` tetikleyicisi (0003) |
| Davet belirteci yalnız e-postada; veritabanında SHA-256 özeti; tek kullanımlık, 7 gün, e-posta eşleşmeli | Uygulandı | `rls.test.ts` "invitations" |
| E-posta doğrulaması olmadan giriş yok; parola en az 12 karakter (Better Auth scrypt) | Uygulandı | `auth.test.ts` |
| Oturum iptali (diğer oturumlar, çıkış), çerez önbelleği kapalı | Uygulandı | `auth.test.ts` "sessions" |
| Çerez HttpOnly, SameSite=Lax; https kökte Secure | Uygulandı | `auth.test.ts` |
| Köken (CSRF) denetimi: yabancı Origin reddedilir | Uygulandı (kimlik rotaları M1, çerezsiz kimlik istekleri dahil `m1-email-reset`/K52; **/v1 durum değiştiren tüm rotalar M3 doğrulamasından sonra**, K45; yüzde kodlu `/v1` yolları `routeOptions.url` ile) | `auth.test.ts`, `origin.test.ts`, `password-reset.test.ts`, duman testi |
| Hız sınırı: giriş/kayıt 5/dk, 2FA 5/dk (Better Auth, veritabanında); /v1 300/dk | Uygulandı | `auth.test.ts`; sahte `X-Forwarded-For` sınırı aşamaz |
| MFA (TOTP + yedek kod) | Hazır, isteğe bağlı | `auth.test.ts` "multi-factor"; ayrıcalıklı kullanıcıya zorunlu tutma henüz yok |
| Denetim kaydı: yalnız eklenir (uygulama ve sahip için) | Uygulandı | `rls.test.ts` "audit log" |
| Günlükte çerez/yetki başlığı maskeli; e-posta içeriği, alıcı, bağlantı, belirteç ve SMTP parolası günlüğe ve hata yanıtına yazılmaz | Uygulandı (alıcı/parola/belirteç denetimi `m1-email-reset`) | `app.ts` redact, `mail-service.ts`, `mail-delivery.test.ts` "logs and responses never carry secrets", `smtp.test.ts` |
| SMTP: STARTTLS zorunlu (465'te doğrudan TLS), sertifika ve ana makine doğrulaması, TLS ≥ 1.2, zaman aşımları; kısmi ayarla ve production'da ayarsız sunucu başlamaz (K24) | Uygulandı, hiçbir servise bağlı değil | `smtp.test.ts` (yerel sahte sunucu, test CA'sı yalnız testte) |
| Parola sıfırlama: aynı yanıt ve en az 300 ms, 30 dk tek kullanımlık belirteç (bağlantı parçasında), tüm oturumlar kapanır, 2FA atlanamaz (K51) | Uygulandı | `password-reset.test.ts` |
| Kimlik POST'larında Origin tam web kökeni (kardeş alt alan reddi), yönlendirme yalnız `PUBLIC_WEB_URL`, `email` tek düz adres ≤ 254 (K52) | Uygulandı | `password-reset.test.ts`, `origin.test.ts`, duman testi |
| E-posta içeriği: CR/LF başlık enjeksiyonu, kullanıcı metninde sahte bağlantı ve HTML enjeksiyonu yok; tek alıcılı zarf (K53) | Uygulandı | `mail-content.test.ts`, `smtp.test.ts` |
| E-posta gönderim sınırları: alıcı başına kimlik ve davet kovaları ayrı, gönderen, organizasyon, tür başına genel havuz; eşzamanlı isteklerde kilitli sayım; gönderim kaydı adres değil özet tutar, uygulama rolü okuyamaz (K50, `0013`) | Uygulandı | `mail-delivery.test.ts` (iki gerçek bağlantıyla eşzamanlı; anonim kayıtlar sıfırlamayı susturamaz; davetler kişinin kendi kotasını tüketemez) |
| Başarılı sıfırlama ve parola değişimi bekleyen tüm sıfırlama bağlantılarını geçersiz kılar; paralel iki belirteçten en çok biri başarılı (K51) | Uygulandı | `password-reset.test.ts` |
| İstek günlüğünde belirteç yok: `/auth/*` sorgu değerleri ve yol belirteci (önekten bağımsız), her yolda `token` sorgu değeri maskeli (K54) | Uygulandı | `log-redaction.test.ts`, uçtan uca günlük denetimi |
| Dış telemetri kapalı (Better Auth, Next.js) | Uygulandı | `auth.ts`, `remote-test.sh` |
| Defterin sonradan değiştirilmesi: kesinleşmiş kayıt/satır değişmez, silinmez, tablolar boşaltılamaz (tablo sahibine karşı da) | Uygulandı (M2) | `ledger-db.test.ts` A8 |
| Defter tablolarında RLS; satır yalnız aynı kiracının hesabına (bileşik FK, RLS'ten bağımsız) | Uygulandı (M2) | `ledger-db.test.ts` "ledger tenant isolation", `tenant-isolation.test.ts` (her defter uç noktası üye olmayana 404) |
| Görevler ayrılığı: onaylayıcı yazar olamaz | Uygulandı (M2) | `ledger-db.test.ts`, `ledger-api.test.ts` |
| Fiş yükleme: içerikten tür, boyut sınırı, sunucu adı, yol karakterleri temizlenir, özel depo 700/600 (K40) | Uygulandı (M3) | `bookkeeping-api.test.ts` "receipt attachments", `files.test.ts` |
| Fiş indirme: her istekte üyelik + RLS, bütünlük (SHA-256 ve tür), `attachment`, `nosniff`, sandbox CSP, `no-store` | Uygulandı (M3) | `bookkeeping-api.test.ts`; kiracılar arası `tenant-isolation.test.ts` |
| Zararlı yazılım taraması | **Yok** (strateji K41; gerçek veriden önce yerel ClamAV) | — |
| CSV formül enjeksiyonu | Uygulandı (M3, K43) | `reports.test.ts` "CSV export" |
| Fatura/ödeme tablolarında RLS (`invoice`, `invoice_line`, `payment`, `document_void`, `invoice_profile`); satır yalnız aynı kiracının hesabına/faturasına (bileşik FK); görüntüleyici yazamaz; fatura bilgilerini yalnız sahip/yönetici değiştirir | Uygulandı (M4) | `invoicing-db.test.ts` "A18 RLS", `tenant-isolation.test.ts` (her yeni uç nokta gerçek fatura ve ödeme kimliğiyle üye olmayana 404), `invoicing-api.test.ts` "a viewer reads but cannot write", `rls.test.ts` (kiracı sütunlu her tabloda RLS) |
| Kesilmiş faturanın sonradan değiştirilmesi, numara oynama: tablo sahibine karşı da donma; numara sütunu uygulamaya kapalı, yalnız kesinleştirme tetikleyicisi yazar | Uygulandı (M4, K58) | `invoicing-db.test.ts` A16, A17 |
| Bağlı kaydın genel yevmiyeden ters çevrilmesi, kaynak bağının sökülmesi, sahte kaynaklı kayıt | Veritabanında ve onay bekleyen yolda reddedilir (M4, K60) | `invoicing-db.test.ts` A18, A20; `invoicing-api.test.ts` |
| Durum değiştiren yeni `/v1` rotalarında köken ve içerik türü denetimi (yeni ek yükleme rotası dahil); yüzde kodlu yollar | Uygulandı (M4, K45/K52 kendiliğinden kapsar) | `origin.test.ts` (`registeredRoutes`, gerçek fatura/ödeme kimlikleri, fatura tabloları anlık görüntüde) |
| Sıkı istek şemaları: bilinmeyen alan (`number`, `status`, `journalEntryId`…) 400; NUL ve denetim karakterleri 400; uç değerler (64 bit taşan tutar, tarih aralığı dışı, 201 satır) 5xx değil 400 | Uygulandı (M4, K64) | `invoicing-api.test.ts` "boundary inputs never produce a 5xx" |
| PDF: tarayıcı yok, uzak kaynak/bağlantı/eylem yok, gömülü OFL yazı tipi, kullanıcı metni temizlenir ve sınırlanır, eşzamanlılık sınırı (2 + 8 kuyruk), indirmede üyelik ve güvenli başlıklar | Uygulandı (M4, K62) | `invoice-pdf.test.ts`, `invoicing-api.test.ts` "PDF" |
| Kesilmiş belgenin sonradan değişmiş bilgilerle yeniden basılması (aynı numarayla farklı alıcı/satıcı) | Kesim anı bilgileri faturada sabit, tablo sahibine karşı da değişmez (K67); iptal edilmiş/bekleyen belge damgalı (K66) | `invoicing-review.test.ts` |
| Bağlı kaydın genel yevmiyeden düzenlenmesi veya silinmesi (belgeyle kaydın ayrışması, takılı kalan iptal) | API ve veritabanında reddedilir (K68) | `invoicing-review.test.ts`, `bookkeeping-api.test.ts`, `bookkeeping-db.test.ts`, `invoicing-db.test.ts` |
| Tedarikçi faturası ekleri: M3 ek altyapısı ve sınırları; yetki ve tür gövdeden önce | Uygulandı (M4, K63) | `invoicing-api.test.ts` "supplier bills", `invoicing-db.test.ts` "attachments on bills" |

Açık riskler:
- **Üretim engeli — istemci IP'si vekil arkasında**: Next.js dış yeniden yazımı `X-Forwarded-For`'u istemciden olduğu gibi iletir; bu yüzden API vekile güvenmez (`TRUST_PROXY` yok) ve tüm istekler tek adresten görünür, hız sınırı ortak kovadır. Üretimde `/api` tünel/ters vekil düzeyinde API'ye yönlendirilmeli ve yalnız tünelin koyduğu başlık (`cf-connecting-ip`) güvenilmeli (M1 sonrası iş).
- Gerçek e-posta gönderimi bağlı değil: SMTP bağdaştırıcısı hazır, hazırlık/üretime bağlanması ve deneme e-postası kurucu onayı bekliyor (K24). Bağlanınca BillionMail'in sertifikası sistem köklerince doğrulanabilmeli (özel CA desteği yok).
- E-posta gönderimi süreç içi arka planda: süreç gönderim sırasında durursa e-posta kaybolur (kullanıcı yeniden ister). `mail_delivery` satırları silinmez; saklama süresi kurucu kararı (K50).
- Sınırlar tutucu: bir alıcı saatte en çok 3 e-posta alır (doğrulama + yeniden gönderme + sıfırlama dahil); meşru kullanıcı sınıra takılırsa bir saat bekler.
- Hız sınırı vekil arkasında hâlâ tek kovadır (üretim engeli, yukarıda): Better Auth IP sınırları (sıfırlama 3/dk) üretimde tüm kullanıcıları birlikte kısıtlayabilir.
- M4: SECURITY DEFINER tetikleyicileri satırı RLS'ten önce okur; başka kiracının fatura kimliğini bilen biri yazma denemesinde RLS hatası yerine kural hatası (`invoice_immutable`) görebilir (varlık sızıntısı yalnız kimlik biliniyorsa, yazma yine reddedilir; API bu yola hiç ulaşmaz — üyelik denetimi 404 döner).
- M4: PDF çizimi süreç içinde ve senkron yürür; sınır 2 eşzamanlı çizim + 8 kuyruk ve 200 satırdır. Çok sayıda kullanıcıda ayrı bir işçiye taşınmalı.
- Kimlik tabloları (`auth_*`) RLS dışında; uygulama rolü tüm kullanıcı satırlarını okuyabilir (Better Auth gereği). Kiracı verisi değildir.

## Sır yönetimi

- Sırlar depoya, günlüğe, sohbete yazılmaz.
- Şirket anahtarları üretim sunucusundaki kök erişimli dizinde tutulur; kullanıldığı yerde okunur.
- Accrora kendi anahtarlarını kullanır; başka projenin canlı ödeme anahtarı kopyalanmaz.
- Üretim sırları sunucudaki `.env` dosyasında, yalnız sahibinin okuyabileceği izinle durur.
- Geliştirme/test/hazırlık sırları `~/accrora/secrets/` (dizin 700, dosyalar 600): `pg.env` (süper kullanıcı), `test.env` (rol parolaları, test oturum anahtarı), `staging.env` (yalnız uygulama rolü bağlantısı). Test konteynerine `--env-file` ile verilir; komut satırında görünmez.
- `smtp.env` (gerçek posta kutusu parolası): hiçbir test, CI koşusu veya servise verilmez, içeriği okunmaz/yazdırılmaz; testler yerel sahte SMTP sunucusu kullanır. Bağlanması kurucu onayı ister.
