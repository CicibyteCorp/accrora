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

**M0 tamamlandı.** Sıradaki: M1.

## M1 — Platform temeli

- [ ] pnpm çalışma alanı: `apps/api`, `apps/web`, `packages/core`, `packages/api-client`, `packages/i18n`
- [ ] PostgreSQL, sürümlü SQL migrasyonları
- [ ] Kayıt, e-posta doğrulama, oturum, MFA'ya hazır kimlik doğrulama
- [ ] Faturalama hesabı → organizasyon → üyelik → rol modeli
- [ ] Satır düzeyi güvenlik (RLS) ve **kiracılar arası erişim test paketi**
- [ ] Denetim kaydı altyapısı
- [ ] Web kabuğu, tasarım sistemi, TR/EN
- [ ] Hazırlık ortamı (yalnız Tailscale)

**Kabul:** Test kullanıcısı kayıt olur, organizasyon kurar, ekip arkadaşı davet eder; başka kiracının verisine hiçbir yoldan erişemez (otomatik test).

## M2 — Muhasebe çekirdeği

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
