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
| Çerez HttpOnly, SameSite=Lax; https kökte `__Host-` önekli, Secure, Path=/, alan adı yok (K73) | Uygulandı (`__Host-`: `web-launch`) | `auth.test.ts`, `production-headers.test.ts` |
| Köken (CSRF) denetimi: yabancı Origin reddedilir | Uygulandı (kimlik rotaları M1, çerezsiz kimlik istekleri dahil `m1-email-reset`/K52; **/v1 durum değiştiren tüm rotalar M3 doğrulamasından sonra**, K45; yüzde kodlu `/v1` yolları `routeOptions.url` ile) | `auth.test.ts`, `origin.test.ts`, `password-reset.test.ts`, duman testi |
| Hız sınırı: giriş/kayıt 5/dk, 2FA 5/dk (Better Auth, veritabanında); /v1 300/dk; IP (IPv6 /64) ve hesap başına saatlik/günlük kalıcı sınırlar; giriş hakkı parola denetiminden önce atomik ayrılır, hesap + ağ ve hesap geneli tavan (K71, K78, K79; 0017, 0018) | Uygulandı | `auth.test.ts`, `auth-limits.test.ts`, `limits-review.test.ts` (60 paralel yanlış parola); sahte `X-Forwarded-For`/`CF-Connecting-IP` sınırı aşamaz (`client-ip.test.ts`) |
| Vekil arkasında gerçek istemci adresi: API yalnız kenar vekiline güvenir, CF-Connecting-IP yalnız kenar vekilinde ve yalnız tünel ağından (K70) | Uygulandı (`web-launch`) | `client-ip.test.ts`; üretimde 127.0.0.1, ana makine, ön ağ ve tünel ağından denendi (ROADMAP) |
| Güvenlik başlıkları: API sıkı CSP (`default-src 'none'`, `frame-ancestors 'none'`), DENY, nosniff, no-referrer; web nonce'lu CSP (`strict-dynamic`, satır içi betik/eval yok), HSTS yalnız https (K73) | Uygulandı (`web-launch`) | `production-headers.test.ts`, `apps/web/test/csp.test.ts`, Playwright `security.spec.ts`, duman testi |
| Oturum listesi belirteç göstermez; ham belirteçli Better Auth oturum uçları kapalı; oturum kimliğiyle iptal yalnız kendi oturumunda (K75) | Uygulandı (`web-launch`) | `sessions.test.ts`, Playwright |
| MFA (TOTP + yedek kod) | Hazır, isteğe bağlı; açma/kapama arayüzü (K75) | `auth.test.ts` "multi-factor", `sessions.test.ts`, Playwright; ayrıcalıklı kullanıcıya zorunlu tutma henüz yok |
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
| Zararlı yazılım taraması: her yükleme depoya yazılmadan önce yerel clamd (INSTREAM, iç ağ); zararlı → karantina + 422; tarayıcı yoksa yükleme reddi (K41, K74) | Uygulandı (`web-launch`) | `malware.test.ts` (sahte clamd, EICAR), Playwright (sahte clamd üzerinden yükleme); üretim clamd'si ham EICAR'ı tanıdı |
| Şifreli yedek: yalnız alıcının açık anahtarına, gizli anahtar makinede yok; geri yükleme tatbikatı (K77) | Uygulandı (`web-launch`) | `infra/prod/restore-drill.sh` |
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
| Tanıtım sitesi: aynı nonce'lu CSP, dış köken yok (yazı tipi/betik/analiz yok), e-posta gönderen form yok; dizinleme yalnız üretim kökünde (K82); yalnız zorunlu kimlik çerezleri (K83); sayfa ve API yanıtlarında `Cache-Control: no-transform` — Cloudflare e-posta gizleme nonce'suz betik ekleyemez (K84) | Uygulandı (`site`) | `apps/web/test/site.test.ts`, `apps/api/test/no-transform.test.ts`, `scripts/smoke/site-check.mjs`, `apps/e2e/tests/site.spec.ts` |
| Zümrüt site tasarımı: satır içi stil/betik/olay özniteliği yok (CSP ve nonce değişmedi), dış köken/yazı tipi yok, stiller `.zm` kapsamında; giriş yöntemleri listesi genel hız sınırından ayrı (600/dk) ve web'de 60 sn önbellekli, hata/429'da son iyi değer (K94–K98) | Uygulandı (`site-v2`, doğrulama bekliyor) | `apps/web/test/site-design.test.ts`, `providers-cache.test.ts`, `google-signin.test.ts` "providers still answers…", `scripts/smoke/site-check.mjs`, Playwright `site-design.spec.ts` |
| Zümrüt uygulama ekranları: satır içi stil/betik/olay özniteliği yok (iki eski `style={{…}}` kaldırıldı), CSP ve nonce değişmedi, dış köken/yazı tipi/`url()` yok, simgeler yerel satır içi SVG; stiller `.za` kapsamında; yan menü yalnız oturum çerezinin varlığına bakar, çerez koymaz (K85); özet kartları yalnız mevcut uçlardan okur, yeni API alanı yok; yetki ve API değişmedi (K99–K103) | Uygulandı (`app-v2`, doğrulama bekliyor) | `apps/web/test/app-design.test.ts`, `scripts/smoke/site-check.mjs` (uygulama denetimleri), Playwright `app-design.spec.ts` |
| Google ile giriş: yalnız iki değişken birlikte açar, kısmi ayar sunucuyu durdurur; sahte sağlayıcı adresi production'da reddedilir (K86) | Uygulandı (`m1-google-signin`) | `google-signin.test.ts` "enablement" |
| Google: sabit kapsam (openid email profile), PKCE S256, state (veritabanı + imzalı çerez), nonce; id_token imza/iss/aud/azp/exp/iat/nonce denetimi; sağlayıcı belirteçleri saklanmaz (kanca + 0019 CHECK); bir Google hesabı tek kullanıcıya (0019 tekil dizin) (K87) | Uygulandı | `google-signin.test.ts` "authorization request", "forged, foreign, expired…", "no stored Google tokens", "the database refuses…" (0019) |
| Google: yalnız doğrulanmış e-posta; ASCII dışı/benzer harfli adres reddi; ad temizliği; doğrulanmamış parola hesabına bağlama reddi (ön ele geçirme); bağlama yalnız iki tarafta doğrulanmış aynı adresle; bağlı hesap `sub` ile (K88) | Uygulandı | `google-signin.test.ts` "linking and account pre-hijacking", "the name is cleaned…" |
| Google girişinde 2FA atlanamaz: oturum silinir, ikinci adım kurulur; geri dönüşün yeniden çağrılması oturum vermez (K89) | Uygulandı | `google-signin.test.ts` "two-factor…", Playwright `google.spec.ts` |
| Google: aynı state ile çift geri dönüş en çok bir oturum; geri dönüş ile parola sıfırlama aynı kullanıcı kilidini paylaşır; iki kilit tek bağlantıda, havuz beklemesi ve belirteç değişimi süre sınırlı (K90) | Uygulandı | `google-signin.test.ts` "double callback… two real connections", "while a password reset… runs" |
| Google: sosyal uçlarda IP sınırı (K78 kovası), bağlama/belirteç uçları kapalı, `%`/`//` yollar 404, geri dönüş parametre listesi, günlükte code/state maskeli, denetim kayıtları (K92) | Uygulandı | `google-signin.test.ts` "rate limited…", "closed…", "percent-encoded…", "never reach the logs"; E2E günlük taraması |
| Açık yönlendirme: her yönlendirme alanı (gövde ve sorgu) tek kuralla; nokta bölümü (her kodlamada), //, ters bölü, %2f, denetim karakteri, @, başka köken ve /tr/ /en/ dışı yol 400; sorgu değeri Better Auth'un gördüğü çözülmüş hâliyle denetlenir (K52, 2026-11-29 canlı bulgu düzeltmesi). Web `next` yolları da aynı kod (`m1-google-signin`, savunma derinliği) | Uygulandı (`fix-redirect`) | `packages/core/test/redirect.test.ts` (ortak vektör tablosu), `apps/api/test/redirect-attacks.test.ts` (verify-email, reset-password, sign-up, resend-verification, sign-in, sıfırlama isteği; gövde/sorgu/ham) |
| Destek talepleri (K116–K120, dal `support`): kullanıcı yalnız kendi talebini görür (başkasının kimliği 404, uygulama rolüyle doğrudan çağrıda da), iç notlar veritabanı fonksiyonu düzeyinde kullanıcıya hiç dönmez; otomatik bağlam yalnız yol, sürüm, dil, tarayıcı (sıkı şema + CHECK, defter verisi yok); talep/mesaj/olay/ek silinemez (tablo sahibine karşı da); e-postada yalnız bağlantı, ayrı destek alıcı kovası; kuyruk K110 kapısıyla (başkasına 404, yazmada Origin zorunlu, kapı gövdeden önce), her erişim aynı işlemde platform denetim kaydına; ekler mevcut tarama ve boyut yolundan, talep başına 10 dosya/25 MiB; talep ve yanıtta kullanıcı ve adres (IPv6 /64) başına hız sınırı | Uygulandı (`support`, doğrulama bekliyor) | `apps/api/test/support.test.ts` (iki gerçek bağlantıyla eşzamanlılık dahil), `packages/core/test/support.test.ts`, `apps/web/test/support.test.ts`, Playwright `support.spec.ts` |
| Yerel istemci yolu (K153): tarayıcıdan kullanılamaz, yalnız imzalı belirteç, web'e belirteç sızmaz, 2FA'dan önce belirteç yok, kiracı yalıtımı ve içerik türü denetimi aynı | Uygulandı; bağımsız kod incelemesi 2026-12-07 (kritik/yüksek/orta bulgu yok) | `apps/api/test/native-auth.test.ts` |

K153 bilinen sınırı: belirteç web oturum çereziyle aynı imzalı değerdir. Cihazdan çalınan belirteç bir betikle çerez olarak kullanılırsa web yüzeyinin tamamına (platform yöneticisiyse panele de) erişir; "yerel istemcide panel yok" kuralı bir güvenlik sınırı değildir. Ayrıca köken/başlık denetiminde reddedilen istekler genel hız sınırına sayılmaz (web 403 davranışıyla aynı).

Açık riskler:
- Google ile giriş yalnız sahte OIDC sağlayıcısıyla test edildi; gerçek Google hesabıyla uçtan uca deneme henüz yapılmadı. 2026-11-29: onay ekranı yayımlandı, `~/accrora/secrets/google.env` yalnız üretim API'sine bağlandı (test ve CI'ya bağlanmaz).
- Google: doğrulanmamış parola hesabı olan gerçek adres sahibi Google ile doğrudan giremez; önce e-postayı doğrulamalı veya parolayı sıfırlamalı (K88, bilinçli seçim).
- Google: JWKS önbelleği süreç içinde (1 sa); Google anahtar döndürünce bilinmeyen kid en çok dakikada bir yeniden çekilir.
- Tanıtım sitesi: yasal metinler (gizlilik, koşullar, çerez) v1, avukat incelemesinden geçmedi; gizlilik politikası denetim kaydı, hız sınırı sayaçları, e-posta kaydı ve yedekler için saklama süresi olmadığını açıkça söyler. Cloudflare e-posta gizleme bölgede açık kalır; `no-transform` başlığı kaldırılırsa sayfaya CSP'nin engelleyeceği betik eklenebilir (test korur).
- ~~Üretim engeli — istemci IP'si vekil arkasında~~: kapandı (K70, K71, K78). Kalan: cloudflared tünel ağına başka bir aralıktan bağlanırsa tüm istekler kenar vekili ağ geçidinden görünür (tek kova, güvenli taraf).
- Hesap kilitleme (K79): tek ağdan yapılan saldırı yalnız o ağı kilitler; ≥ 10 farklı ağdan (/24, /64) saldırı hesap geneli tavanı doldurup hesabı 15 dk herkese kapatabilir. Kurtarma: parola sıfırlama kilidi kaldırır.
- 2FA kodu paralel denenebilir: aynı kullanıcı için birçok bekleyen giriş (her biri parolayı doğru bilmeyi gerektirir) açılırsa, Better Auth her bekleyen girişte kodu ayrı denetler (bağımsız doğrulamada 22 kod denendi). Saldırgan zaten parolayı bilmek zorundadır ve IP başına 5/dk sınırı vardır; düşük risk, kütüphane davranışı. Hesap başına 2FA deneme sayacı eklenmedi (iki adımlı çerezden kullanıcıyı çözmeyi gerektirir; ileride).
- Gerçek e-posta gönderimi bağlı değil: SMTP bağdaştırıcısı hazır, hazırlık/üretime bağlanması ve deneme e-postası kurucu onayı bekliyor (K24). Bağlanınca BillionMail'in sertifikası sistem köklerince doğrulanabilmeli (özel CA desteği yok).
- E-posta gönderimi süreç içi arka planda: süreç gönderim sırasında durursa e-posta kaybolur (kullanıcı yeniden ister). `mail_delivery` satırları silinmez; saklama süresi kurucu kararı (K50).
- Sınırlar tutucu: bir alıcı saatte en çok 3 e-posta alır (doğrulama + yeniden gönderme + sıfırlama dahil); meşru kullanıcı sınıra takılırsa bir saat bekler.
- ClamAV imza güncellemesi sırasında (eşzamanlı yeniden yükleme bellek için kapalı) yüklemeler bekler veya 503 alır; clamd düşerse yükleme durur. EICAR deneme dizesi dosyanın başında değilse (ör. PDF içine gömülü) ClamAV'ın EICAR imzası onu tanımaz — bu ClamAV'ın EICAR kuralıdır; gerçek imzalar dosya içeriğinin tamamında aranır.
- Yedekler şimdilik yalnız doku'da (`~/accrora/backups/prod`); ikinci makineye kopya ve saklama süresi kurucu kararı. Silinmedikleri için disk büyür.
- Üretim yığını başka bir ürünle (Doku) aynı makinede; ayrı ağlar ve kaynak sınırları var, ayrı sunucu kararı M8'de.
- M4: SECURITY DEFINER tetikleyicileri satırı RLS'ten önce okur; başka kiracının fatura kimliğini bilen biri yazma denemesinde RLS hatası yerine kural hatası (`invoice_immutable`) görebilir (varlık sızıntısı yalnız kimlik biliniyorsa, yazma yine reddedilir; API bu yola hiç ulaşmaz — üyelik denetimi 404 döner).
- M4: PDF çizimi süreç içinde ve senkron yürür; sınır 2 eşzamanlı çizim + 8 kuyruk ve 200 satırdır. Çok sayıda kullanıcıda ayrı bir işçiye taşınmalı.
- Kimlik tabloları (`auth_*`) RLS dışında; uygulama rolü tüm kullanıcı satırlarını okuyabilir (Better Auth gereği). Kiracı verisi değildir.

- Platform paneli (K110–K113, dal `platform-admin`): yöneticiler yalnız `ACCRORA_PLATFORM_ADMIN_IDS` hesap kimlikleri (üretimde `platform.env`, yalnız API; e-postayla yetkilendirme yok, önceden kayıtla adres ele geçirmeye karşı, K113); erişim liste + doğrulanmış e-posta + açık 2FA + girişte ikinci adımı geçmiş oturum ister; listede olmayan herkese eksik rotayla aynı 404. Veri yalnız dar SECURITY DEFINER fonksiyonlarından, yalnız üst veri; her erişim aynı işlemde yalnız eklenen `app.platform_audit_log`'a yazılır. Kalan risk: listedeki yöneticinin 2FA'sız çalınmış oturumu yönetici olduğunu öğrenir (veri görmez); listede olmayanların platform isteklerinde genel hız sınırı yok (her istek yalnız oturum okur).

- TOTP kodu kendi geçerlilik penceresinde (30 sn adım, Better Auth'un ±1 adım toleransı) ikinci bir oturum için yeniden kabul edilir (Better Auth 1.7.28 davranışı; son kullanılan adım saklanmıyor). Parolayı ve o anki kodu birlikte gören biri (omuz üstünden, oltalama vekili) aynı dakika içinde ikinci bir oturum açabilir. Düzeltme kütüphanenin doğrulama adımına müdahale gerektirdiği (kodun hangi adımla eşleştiğini kendimiz hesaplamak, sırrı çözmek) için bu dalda yapılmadı; kullanıcı başına son adımı saklayıp yeniden kullanımı reddetmek ileride kütüphane kancasıyla veya sürüm yükseltmesiyle eklenecek.

- Destek talepleri (K116–K120): saklama süresi tanımlı değil, talepler ve ekler süresiz tutulur (gizlilik metni bunu açıkça söyler; kurucu kararı). Kullanıcı açıklamaya kendi isteğiyle mali bilgi yazabilir veya ekleyebilir; destek ekibi bunu görür. Yönetici listesi yalnız API'de; veritabanı fonksiyonları yalnız 2FA'lı oturum kanıtını ister (K110 ile aynı model). Bildirimler birleştirilmez (destek alıcı kovası 10/saat ile sınırlı).

- Banka mutabakatı (M5, K201–K208): ekstre CSV'si içe aktarma çekirdeğinin yolundan geçer (oturum/rol/içerik türü gövdeden önce, octet-stream, metin denetimi, ClamAV, hız sınırı, ham dosya saklanmaz, önizleme 24 saat). Yetki `bank.manage` = sahip/yönetici, RLS dört tabloda aynı; başka kiracının satır/eşleşme/mutabakat kimliği 404. Ekstre satırı ve eşleşme silinmez (sahip rolüyle bile tetikleyici reddeder); kilit açma gerekçeli ve denetim kaydında. Açıklama hücreleri yalnız metin olarak çizilir (formül yorumlanmaz). Tanımlayıcı haklı iki fonksiyon (`app.bank_reconciled_through`, kesinleştirme koruması) yalnız oturumun kiracısındaki hesabın kilit tarihini okur (başka kiracının kimliğiyle çağrı boş döner).

## Sır yönetimi

- Sırlar depoya, günlüğe, sohbete yazılmaz.
- Şirket anahtarları üretim sunucusundaki kök erişimli dizinde tutulur; kullanıldığı yerde okunur.
- Accrora kendi anahtarlarını kullanır; başka projenin canlı ödeme anahtarı kopyalanmaz.
- Üretim sırları sunucudaki `.env` dosyasında, yalnız sahibinin okuyabileceği izinle durur.
- Geliştirme/test/hazırlık sırları `~/accrora/secrets/` (dizin 700, dosyalar 600): `pg.env` (süper kullanıcı), `test.env` (rol parolaları, test oturum anahtarı), `staging.env` (yalnız uygulama rolü bağlantısı). Test konteynerine `--env-file` ile verilir; komut satırında görünmez.
- `smtp.env` (gerçek posta kutusu parolası): hiçbir test veya CI koşusuna verilmez, içeriği okunmaz/yazdırılmaz; testler yerel sahte SMTP sunucusu kullanır. 2026-11-29'da (kurucunun gece planı onayıyla) **yalnız `accrora-prod-api` konteynerine** `env_file` ile verildi (K76); deneme e-postası gönderilmedi.
- Üretim: `prod-db.env` (süper kullanıcı ve rol parolaları; yalnız `accrora-prod-pg` ve `accrora-prod-migrate`) ve `prod.env` (uygulama rolü bağlantısı + oturum anahtarı; yalnız API), 600, `infra/prod/init-secrets.sh` ile `openssl rand`'dan doğrudan dosyaya. `backup-recipient.asc` yalnız açık anahtardır.

## Sunucu dışı yedek (2026-11-29)

- 2026-11-29: sunucu yedeğinin Google Drive'a kopyalanması durduruldu (kurucu: "Drive yedek kısmını atla"); tamamlanmış kopya yok,
  yarım kalan şifreli depo Drive'da duruyor (silinmedi). Gizlilik metnindeki Drive cümleleri kaldırıldı.
  Accrora yedekleri günlük alınıyor ama yalnız `doku` diskinde; sunucu dışı yedek şu an çalışmıyor.
