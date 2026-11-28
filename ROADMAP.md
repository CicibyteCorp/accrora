# Accrora yol haritası

Takvim verilmedi: her kilometre taşı kabul koşulu sağlanınca kapanır. **Yapay zekâ en son aşamadır** (kurucu kararı, 2026-11-28).

İşaretler: `[x]` bitti ve doğrulandı · `[ ]` yapılmadı

## M0 — Hazırlık

- [x] Kaynak belge incelemesi
- [x] Ürün adı: Accrora
- [x] Teknoloji, sunucu ve pazar kararları
- [x] Proje belgeleri
- [x] Çekirdek paket: para aritmetiği ve yevmiye dengesi (34 test, tip denetimi doku'da geçti)
- [x] GitHub deposu (CicibyteCorp/accrora, gizli)
- [x] accrora.cicibyte.com bekleme sayfası (2026-11-28, dışarıdan HTTPS 200 doğrulandı)

**M0 tamamlandı.**

## M1 — Platform temeli

Dal: `m1-platform` — kurucu onayıyla 2026-11-28'de `main`'e birleştirildi (bağımsız doğrulama `2c759e7` üzerinde). Doğrulama: `ACCRORA_SMOKE=1 ACCRORA_NET=accrora-net bash scripts/remote-test.sh` (doku, sınırlı konteyner).

- [x] pnpm çalışma alanı: `apps/api`, `apps/web`, `packages/core`, `packages/api-client`, `packages/i18n` (sürümler sabit, ARCHITECTURE.md)
- [x] PostgreSQL 18.7 (`accrora-pg`, port dışa kapalı), Drizzle ile sürümlü SQL migrasyonları, şema-migrasyon kayma testi
- [x] Kayıt, e-posta doğrulama (zorunlu), oturum, oturum iptali, hız sınırı, köken denetimi, MFA'ya hazır (TOTP + yedek kod) — Better Auth (K20)
- [ ] Gerçek e-posta gönderimi (SMTP → BillionMail): kimlik bilgisi ve gönderim onayı bekliyor (K24). Şimdilik yalnız testlerde bellek içi kutu
- [x] Faturalama hesabı → organizasyon → üyelik → rol modeli; davet (tek kullanımlık, özetlenmiş belirteç), rol değiştirme, üye çıkarma, son sahip koruması
- [x] Satır düzeyi güvenlik (RLS) ve **kiracılar arası erişim test paketi** (veritabanı + API; testler uygulamadan önce yazıldı)
- [x] Denetim kaydı altyapısı (yalnız eklenir; kimlik ve kiracı olayları)
- [x] Web kabuğu TR/EN: kayıt, giriş (2FA adımı), organizasyonlar, ekip/davet, davet kabulü, denetim kaydı; temel tasarım değişkenleri (açık/koyu)
- [x] Hazırlık ortamı (yalnız Tailscale, `infra/staging/up.sh`, `100.83.19.28:8062`) — 2026-11-28 kuruldu, denendi ve durduruldu; sürekli açık değil
- [ ] Tarayıcı uçtan uca testi (Playwright); şimdilik HTTP düzeyinde duman testi var
- [ ] Ayrıcalıklı kullanıcılar için MFA zorunluluğu, MFA açma/kapama arayüzü, oturum listesi arayüzü
- [ ] **Üretim engeli — vekil arkasında tek hız sınırı kovası:** API, Next.js vekiline güvenmediği için tüm istemcileri tek adresten görür; bir saldırgan herkesin girişini kısıtlayabilir. Çözüm: `/api` Accrora tüneli düzeyinde API'ye yönlendirilir, yalnız `cf-connecting-ip` güvenilir (SECURITY.md açık riskler)
- [ ] Parola sıfırlama akışı yok (Better Auth `requestPasswordReset`/`resetPassword` uç noktaları açılmadı; e-posta gönderimine bağlı)
- [x] İnceleme düzeltmeleri (2026-11-28, migrasyon `0002`, `0003`): eşzamanlı son sahip koruması (kiracı kilidi), süresi dolmuş davetin yeniden daveti engellememesi, kullanıcı başına tek faturalama hesabı ve eşzamanlı ilk kurulum (kullanıcı kilidi), yalnız çekirdeğin tanıdığı para birimleri (sözleşme + CHECK), kiracı bağlamında başka kiracının kendi üyelik satırlarının görünmemesi

**Kabul:** Test kullanıcısı kayıt olur, organizasyon kurar, ekip arkadaşı davet eder; başka kiracının verisine hiçbir yoldan erişemez (otomatik test).
Durum (2026-11-28): **API düzeyinde otomatik testle sağlandı** (`apps/api/test/tenant-isolation.test.ts` "acceptance flow" + her kiracı uç noktasının üye olmayana 404 dönmesi; `rls.test.ts` veritabanı düzeyi). Açık kalan: gerçek e-posta teslimi ve tarayıcı testi.

Son test koşusu (2026-11-28, düzeltmelerden sonra): core 35, i18n 5, api-client 6, web 1, api 72 — hepsi geçti; `next build` başarılı; duman testi geçti.

## M2 — Muhasebe çekirdeği

İlk iş, M1 yeniden doğrulamasından kalan iki düşük önemli madde:

- [ ] Son sahip koruması `REPEATABLE READ` yalıtımında aşılıyor (iki eşzamanlı düşürme sahip bırakmıyor). Uygulama bugün bu düzeyi kullanmıyor; defter kodu daha sıkı yalıtım kullanmadan önce kapatılmalı (ör. tetikleyicide organizasyon satırını güncelleyerek serileştirme hatası doğurmak veya başka düzeyi reddetmek)
- [ ] Kiracı A bağlamında aynı kullanıcının B organizasyonu hâlâ görünüyor (`organization_select`). Başka kullanıcıya sızıntı yok; bağlam varsa `id = app.current_tenant_id()` koşulu eklenmeli

Muhasebe işleri:

- [ ] Hesap planı ve şablonlar, arşivleme kuralları
- [ ] Yevmiye motoru: taslak → onay (isteğe bağlı) → kesinleşmiş; ters kayıt
- [ ] Idempotency, dönem kilidi, açılış bakiyeleri
- [ ] Veritabanı düzeyinde değiştirilemezlik ve denge kısıtı
- [ ] Defter ekranları

**Kabul:** ACCOUNTING_RULES.md'deki her kuralın otomatik testi var ve geçiyor.

## M3 — Günlük defter tutma (ilk kullanılabilir sürüm)

- [ ] Gelir ve gider kaydı, müşteri/tedarikçi, fiş eki
- [ ] Mizan, defter-i kebir, gelir tablosu, bilanço; CSV dışa aktarma
- [ ] Masaüstü kabuğu (Tauri) — Windows ve Linux
- [ ] Mobil uygulama (Expo): giriş, gider ekleme, fiş fotoğrafı — Android

**Kabul:** Uçtan uca test: kayıt → organizasyon → gider + fiş → defter → rapor → dışa aktarma (web ve mobil genişlik).

## M4 — Fatura ve borçlar

- [ ] Satış faturası, sıra numarası, PDF, alacak dekontu
- [ ] Tedarikçi faturası, ödeme takibi (para hareketi yok)
- [ ] Alacak ve borç yaşlandırma

**Kabul:** Fatura + tahsilat geliri iki kez yazmaz (test).

## M5 — Banka aktarımı ve mutabakat

- [ ] CSV sihirbazı: eşleme, önizleme, mükerrer tespiti, geri alma
- [ ] Mutabakat, fark, kilitleme

## M6 — SaaS katmanı

- [ ] Planlar ve haklar (yapılandırmadan), deneme süresi
- [ ] Stripe **test modu**: ödeme sayfası, müşteri portalı, imzalı ve idempotent webhook
- [ ] Veri dışa aktarma, silme talebi
- [ ] Platform yönetim paneli, izleme, hata takibi
- [ ] Yedekleme ve **geri yükleme testi**

## M7 — İstemcilerin tamamlanması

- [ ] Mobil ve masaüstünde temel akışların tamamı
- [ ] Android: Google Play (mevcut şirket hesabı)
- [ ] iOS ve macOS: Apple Developer hesabı ve macOS derleme ortamı gerekir (**kurucu kararı**; ağda Mac yok)
- [ ] Masaüstü kod imzalama ve otomatik güncelleme

## M8 — Yayın kapısı

PROJECT.md §13 "Public launch gate" ve §18'deki 16 kabul koşulunun tamamı. Ek olarak:

- [ ] Gerçek müşteri verisinden önce üretim sunucusu kararı (ayrı sunucu)
- [ ] Bağımsız güvenlik ve muhasebe incelemesi
- [ ] Gizlilik/koşul metinleri onayı, ad için resmî marka taraması

## M9 — Genişleme

- [ ] Çoklu para birimi ve kur farkı
- [ ] Yinelenen işlemler, ayarlanabilir onay akışları, muhasebeci portalı
- [ ] Türkiye paketi (Tek Düzen Hesap Planı, KDV, e-belge) — uzman doğrulamasıyla
- [ ] Banka bağlantısı sağlayıcısı, API ve webhook'lar

## M10 — Yapay zekâ (en son)

- [ ] Kategori ve tedarikçi önerisi, fiş okuma (OCR)
- [ ] Rapor açıklamaları, anomali ve mükerrer uyarısı
- [ ] PROJECT.md §7 korumalarının tamamı; müşteri verisini dış modele göndermek **kurucu onayı** ister
