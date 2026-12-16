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
- [x] SMTP bağdaştırıcısı (dal `m1-email-reset`, 2026-11-28): STARTTLS zorunlu, sertifika doğrulaması, zaman aşımları, sırsız hata/günlük, ortamdan seçim (kısmi ayar ve production'da ayarsız başlamaz) — K24; yerel sahte SMTP sunucusuyla test edildi
- [ ] Gerçek e-posta gönderimi: SMTP'nin hazırlık/üretime bağlanması ve gerçek bir deneme e-postası **kurucu onayı bekliyor** (K24). `smtp.env` hiçbir servise bağlı değil
- [x] Faturalama hesabı → organizasyon → üyelik → rol modeli; davet (tek kullanımlık, özetlenmiş belirteç), rol değiştirme, üye çıkarma, son sahip koruması
- [x] Satır düzeyi güvenlik (RLS) ve **kiracılar arası erişim test paketi** (veritabanı + API; testler uygulamadan önce yazıldı)
- [x] Denetim kaydı altyapısı (yalnız eklenir; kimlik ve kiracı olayları)
- [x] Web kabuğu TR/EN: kayıt, giriş (2FA adımı), organizasyonlar, ekip/davet, davet kabulü, denetim kaydı; temel tasarım değişkenleri (açık/koyu)
- [x] Hazırlık ortamı (yalnız Tailscale, `infra/staging/up.sh`, `100.83.19.28:8062`) — 2026-11-28 kuruldu, denendi ve durduruldu; sürekli açık değil
- [x] Tarayıcı uçtan uca testi (Playwright) — M3'te eklendi (gider + fiş akışı; davet akışının tarayıcı testi yok)
- [x] MFA açma/kapama arayüzü (QR, yedek kodlar), oturum listesi ve iptali, parola değiştirme — TR/EN, Playwright (dal `web-launch`, K75)
- [ ] Ayrıcalıklı kullanıcılar için MFA zorunluluğu
- [x] **Üretim engeli kapandı — vekil arkasında tek hız sınırı kovası** (dal `web-launch`, K70, K71): API yalnız kenar vekiline (`TRUST_PROXY`, yalnız IP/CIDR) güvenir; CF-Connecting-IP yalnız kenar vekilinde ve yalnız tünel ağından; IP ve hesap başına kalıcı sınırlar (0017). K50 kalıntı riski de kapandı: tek adres her e-posta türü havuzunun en çok üçte birini besleyebilir (testli)
- [x] Parola sıfırlama (dal `m1-email-reset`): aynı yanıt ve en az 300 ms, 30 dk tek kullanımlık belirteç (bağlantı parçasında), tüm oturumları kapatır, 2FA atlanamaz, kardeş alt alan reddedilir, yönlendirme yalnız `PUBLIC_WEB_URL`; web TR/EN ekranları — K51, K52
- [x] E-posta içerikleri TR/EN (doğrulama, davet, sıfırlama): düz metin + kaçışlı HTML, kullanıcı metninde başlık enjeksiyonu/sahte bağlantı/HTML yok — K53
- [x] Gönderim sınırları (alıcı, gönderen, organizasyon, genel; eşzamanlılıkta kilitli) ve gönderim hatasında tutarlılık: doğrulamayı ve daveti yeniden gönderme (migrasyon `0011`, `0012`) — K50, K54
- [ ] Davet akışının tarayıcı testi (yeniden gönder düğmesi dahil) yok; API testleri var
- [x] İnceleme düzeltmeleri (2026-11-28, migrasyon `0002`, `0003`): eşzamanlı son sahip koruması (kiracı kilidi), süresi dolmuş davetin yeniden daveti engellememesi, kullanıcı başına tek faturalama hesabı ve eşzamanlı ilk kurulum (kullanıcı kilidi), yalnız çekirdeğin tanıdığı para birimleri (sözleşme + CHECK), kiracı bağlamında başka kiracının kendi üyelik satırlarının görünmemesi

**Kabul:** Test kullanıcısı kayıt olur, organizasyon kurar, ekip arkadaşı davet eder; başka kiracının verisine hiçbir yoldan erişemez (otomatik test).
Durum (2026-11-28): **API düzeyinde otomatik testle sağlandı** (`apps/api/test/tenant-isolation.test.ts` "acceptance flow" + her kiracı uç noktasının üye olmayana 404 dönmesi; `rls.test.ts` veritabanı düzeyi). Açık kalan: gerçek e-posta teslimi ve tarayıcı testi.

Son test koşusu (2026-11-28, düzeltmelerden sonra): core 35, i18n 5, api-client 6, web 1, api 72 — hepsi geçti; `next build` başarılı; duman testi geçti.

## M2 — Muhasebe çekirdeği

Dal: `m2-accounting-core` — kurucu onayıyla 2026-11-28'de `main`'e birleştirildi (bağımsız doğrulama `ba8990a` üzerinde). Doğrulama: `ACCRORA_SMOKE=1 ACCRORA_NET=accrora-net bash scripts/remote-test.sh`.

M1'den devreden:

- [x] Son sahip koruması `READ COMMITTED`, `REPEATABLE READ` ve `SERIALIZABLE`'da (tetikleyici organizasyon satırını günceller; sıkı yalıtımda ikinci işlem 40001 alır). Aynı yöntemle eşzamanlı ilk faturalama hesabı da
- [x] Kiracı bağlamı varken `organization_select` yalnız o kiracıyı gösterir; bağlam yokken kullanıcının listesi

Muhasebe işleri:

- [x] Hesap planı: tür, alt tür (çekirdekten), normal bakiye (hesaplanan sütun), ters hesap, kod; şablonlar (`packages/core` `chartTemplates`, TR/EN) yalnız açık onayla uygulanır; arşivleme; geçmişi olan hesap silinemez, türü değişmez
- [x] Yevmiye motoru: taslak → onaya gönder → onay (isteğe bağlı, yazar kendi kaydını onaylayamaz) → kesinleşmiş; ters kayıt `packages/core` `reverseEntry` ile, kaynak bağlantısı korunur, bir kayıt bir kez ters çevrilir
- [x] Idempotency (kiracı başına benzersiz anahtar, aynı içerik → aynı kayıt, farklı içerik → 409, eşzamanlı istek tek kayıt)
- [x] Dönem kilidi (kilit tarihi), gerekçeli ve veritabanınca denetim kaydına yazılan yeniden açma; açılış bakiyeleri (yalnız bilanço hesapları)
- [x] Veritabanında değiştirilemezlik (tablo sahibine karşı da; TRUNCATE yok), ertelenmiş kısıt tetikleyicisiyle denge ve en az iki satır, bileşik yabancı anahtarlar, kiracı başına boşluksuz kayıt numarası
- [x] RLS ve kiracılar arası testler: `account`, `journal_entry`, `journal_line`, `ledger_settings` (+ `currency` başvuru tablosu)
- [x] Defter ekranları TR/EN: hesap planı, hesap dökümü, yevmiye listesi/formu/ayrıntısı, defter ayarları
- [x] Bağımsız doğrulama düzeltmeleri (2026-11-28, migrasyon `0006`, `0007`): geçmişli hesapta alt tür kilidi; dört göz (oluşturan, gönderen, düzenleyen onaylayamaz — K35); int64 tutar sınırı (400) ve 64 biti aşan toplamların doğru gösterimi; tarih aralığı 1900–2200 (400); ters kayıtta idempotency yeniden oynatma; arşivli hesapta aynalık şartıyla ters kayıt (K36)
- [x] Alt türlerin arayüzde çevirisi — M3'te yapıldı
- [x] Taslak düzenleme ekranı — M3'te yapıldı
- [x] Tarayıcı uçtan uca testi (Playwright) — M3'te eklendi

**Kabul:** ACCOUNTING_RULES.md'deki her kuralın otomatik testi var ve geçiyor.
Durum (2026-11-28): M2 sütunundaki A1, A2, A5–A13 için veritabanı testleri geçiyor; her kural için zorlama geçici olarak geri alınınca ilgili test başarısız oluyor (mutasyon denetimi). A14 ve A15 M3'tedir.

Son test koşusu (2026-11-28, doğrulama düzeltmelerinden sonra): core 43, i18n 5, api-client 8, web 5, api 168 — hepsi geçti; `next build` başarılı; duman testi geçti.

M1'den süren açık maddeler: gerçek e-posta gönderimi (SMTP hazır, bağlama onayı bekliyor), **vekil arkasında tek hız sınırı kovası (üretim engeli)**, MFA arayüzü. Parola sıfırlama `main`'de.

## M3 — Günlük defter tutma (ilk kullanılabilir sürüm)

Dal: `m3-bookkeeping` — **web parçası** kurucu onayıyla 2026-11-28'de `main`'e birleştirildi (bağımsız doğrulama `66dec25` üzerinde). M3, masaüstü ve mobil uygulamalar bitmeden kapanmaz. Doğrulama: `ACCRORA_SMOKE=1 ACCRORA_NET=accrora-net bash scripts/remote-test.sh` ve `ACCRORA_E2E=1 ACCRORA_NET=accrora-net bash scripts/remote-test.sh` (Playwright, aynı tek sınırlı konteyner).

İlk parça (web) — 2026-11-28:

- [x] Müşteri ve tedarikçi kayıtları (silinmez, arşivlenir)
- [x] Gider ve nakit gelir kaydı: taslak → gönder → onay (isteğe bağlı, dört göz) → kesinleşmiş; yalnız defter motoru üzerinden (K38); kaynak bağlantısı, idempotency, iptal = ters kayıt; olası mükerrer gösterilir, engellenmez (K39)
- [x] Fiş eki: içerikten tür, 10 MiB, özel depo (700/600, web kökü dışında), sunucu adı, her indirmede üyelik ve bütünlük denetimi, güvenli başlıklar (K40); zararlı yazılım stratejisi K41
- [x] Raporlar yalnız defterden: mizan, defter-i kebir, gelir tablosu, bilanço; A14 (hesaplanan kâr, mali yıl başlangıcı) ve A15 (dengesizlik hatası) testli; **bakiyesi olan arşivli hesaplar raporda görünür (K36)**; CSV dışa aktarma formül enjeksiyonuna karşı korumalı, büyük toplamlar tam (K42, K43)
- [x] M2'den: yevmiye taslak düzenleme ekranı, alt tür çevirileri (TR/EN)
- [x] Playwright uçtan uca (masaüstü 1280 px + mobil Pixel 7): kayıt → organizasyon → gider + fiş → defter → rapor → dışa aktarma
- [x] Bağımsız doğrulama düzeltmeleri (2026-11-28, migrasyon `0010`): /v1 köken ve içerik türü denetimi (K45, M1'den beri açıktı); belge iptalinin tersi yasak (K46); yeni belge yalnız kendi taslak kaydına, bağlantı alanları değişmez (K47); CSV satır başı formülleri; yükleme yetkisi gövdeden önce, belge başına 20 ek / 50 MiB (K48); test posta kutusu açık bayrakla (K49)
- [x] `__Host-` oturum çerezi öneki (https kökte; dal `web-launch`, K73)
- [ ] Mobil/masaüstü için çerezsiz belirteç yolu (M7) — K45
- [x] Zararlı yazılım taraması: yerel `accrora-clamav`, INSTREAM, karantina, ulaşılamazsa yükleme reddi (dal `web-launch`, K41, K74)
- [ ] PDF rapor çıktısı, karşılaştırmalı dönemler, gider kırılımı, nakit özeti (PROJECT.md §6'nın kalanı)
- [x] `/v1` köken ve oturum kancaları eşleşen rotaya (`request.routeOptions.url`) bakıyor; yüzde kodlu yollar (`/%76%31/...`) iki kancayla da kapsanıyor (dal `m1-email-reset`, `origin.test.ts`, K52)
- [ ] Masaüstü kabuğu (Tauri) — Windows ve Linux (bu parçada yok)
- [ ] Mobil uygulama (Expo): giriş, gider ekleme, fiş fotoğrafı — Android (bu parçada yok)

**Kabul:** Uçtan uca test: kayıt → organizasyon → gider + fiş → defter → rapor → dışa aktarma (web ve mobil genişlik).
Durum (2026-11-28): web için **otomatik testle sağlandı** (`apps/e2e/tests/bookkeeping.spec.ts`, masaüstü ve mobil projeleri geçti). Masaüstü ve mobil uygulamalar sonraki parça.

Son test koşusu (2026-11-28, doğrulama düzeltmelerinden sonra): core 43, i18n 6, api-client 8, web 5, api 239 — hepsi geçti; `next build` başarılı; duman testi geçti; Playwright 2/2.

### E-posta ve parola sıfırlama (dal `m1-email-reset`)

Kurucu onayıyla 2026-11-29'da `main`'e birleştirildi (bağımsız doğrulama `74f0c6b` üzerinde: 365 test, duman testi, Playwright 4/4, 22 kötüye kullanım denemesi). Açık: davet akışının tarayıcı testi yok; gönderim süreç içinde yapılır, süreç kesilirse e-posta kaybolur.

SMTP bağdaştırıcısı, parola sıfırlama, e-posta içerikleri, gönderim sınırları, yeniden gönderme yolları, `/v1` kancalarında `routeOptions.url`. Migrasyon `0011_mail_delivery`, `0012_mail_rules`, `0013_mail_pools` (yeni tablo ve iki fonksiyon, 0013 `app.reserve_mail`'i yeniden tanımlar; mevcut veri değişmez). Mutasyon denetimi: 27 + 8 zorlamanın her biri geri alınınca ilgili test başarısız oldu.

Son test koşusu (2026-11-29, ikinci inceleme düzeltmelerinden sonra, `c857a00`): core 43, i18n 6, api-client 8, web 5, api 303 — hepsi geçti; `next build` başarılı; duman testi geçti; Playwright 4/4 (gider akışı + parola sıfırlama, masaüstü ve mobil), API/web günlüklerinde belirteç yok. Hazırlık veritabanı (`accrora_staging`) 0013'e yükseltildi: 11 → 14 migrasyon, mevcut satırlar değişmedi; hazırlık konteyneri durdurulmuş kalıyor.

İnceleme düzeltmeleri (2026-11-29, migrasyon `0013`): genel sınır tür başına havuz, alıcı sınırı kimlik/davet kovalarına ayrıldı (K50); başarılı sıfırlama ve parola değişimi bekleyen sıfırlama bağlantılarını geçersiz kılar, paralel iki belirteçten en çok biri başarılı (K51); istek günlüğünde belirteç maskesi (K54, `main`'de de vardı). Yeni 8 mutasyonun hepsi yakalandı. İkinci inceleme (2026-11-29): parola kilidi belirteci Better Auth kuralıyla çözer ve çözülemezse reddeder; günlük maskesi önekten bağımsız; 5 mutasyon daha yakalandı.

Kurucu onayı bekleyen: gerçek bir deneme e-postası; SMTP'nin hazırlık veya üretime bağlanması (`smtp.env` hiçbir servise verilmedi); `mail_delivery` saklama süresi.

## M4 — Fatura ve borçlar

Dal: `m4-invoicing` (2026-11-29 `main`'e birleştirildi: kurucunun gece yetkisiyle, bağımsız doğrulama `9fdc068` üzerinde — 439 test, duman testi, Playwright 6/6, 23 denemenin 22'si). Migrasyon `0014_invoicing` (tablolar), `0015_invoicing_rules` (kurallar, RLS, yetkiler); 0000–0013 değişmedi. Kurallar A16–A23, kararlar K55–K64.

- [x] Satış faturası: gelir satırları, vade, müşteri, koşullar, notlar; durum hesaplanır (taslak, onay, kesildi, kısmen ödendi, ödendi, dekontla kapandı, iptal; vadesi geçti saklanmaz); numara yalnız kesmede, boşluksuz ve eşzamanlılıkta tekrarsız (`INV-000001`); kesilen fatura tablo sahibine karşı da değişmez
- [x] Alacak dekontu: faturaya bağlı, ayrı seri (`CN-000001`), kısmi ters kayıt; açık bakiyeyi aşamaz (K56)
- [x] Tahsilat ve tedarikçi ödemesi (yalnız kayıt, para hareketi yok): kısmi serbest, fazlası reddedilir; iptal = ters kayıt + iptal kaydı, faturanın durumunu geri getirir, iptal kesin
- [x] Tedarikçi faturası: gider/varlık satırları, vade, koşullar, ekler (M3 altyapısı ve sınırları), ödeme takibi; aynı tedarikçi + aynı numara olası mükerrer olarak gösterilir, engellenmez
- [x] Tek muhasebe yolu (K38): fatura alacak borç / gelir alacak, tahsilat banka borç / alacak alacak; borç tarafı aynası; **gelir iki kez yazılmaz (kabul testi)**; dönem kilidi, dört göz, idempotency, kaynak bağı; bağlı kayıt genel yevmiyeden ters çevrilmez ve kaynak bağı sökülmez (veritabanı + onay bekleyen yol)
- [x] Vergi: otomatik hesap yok, elle satır, hesabı kullanıcı seçer (K57)
- [x] Alacak/borç yaşlandırma yalnız defterden; "defterle fark" satırı her zaman (ekran, JSON, CSV); CSV K43, büyük toplamlar tam
- [x] PDF fatura: sunucuda pdfkit, tarayıcı yok, gömülü Noto Sans (OFL), uzak kaynak yok, metin temizlenir/kesilir, eşzamanlılık sınırı, indirmede üyelik ve güvenli başlıklar, yasal geçerlilik iddiası yok; organizasyon fatura bilgileri ayarlanabilir
- [x] Tek para birimi (K6); yeni tablolarda RLS ve kiracılar arası testler (gerçek kimliklerle); görüntüleyici yazamaz; denetim kaydı; /v1 köken testi yeni rotaları kendiliğinden kapsar
- [x] Web TR/EN: satış faturaları, tedarikçi faturaları, fatura ayrıntısı (kes, PDF, tahsilat, dekont, iptal, ek), yaşlandırma, fatura bilgileri; Playwright masaüstü + mobil: fatura → PDF → kısmi tahsilat → yaşlandırma; tedarikçi faturası → ek → ödeme
- [ ] Bir ödemenin birden çok faturaya dağıtılması, ön ödeme, fazla ödeme, müşteriye para iadesi
- [ ] Ondalık miktar (saat, kg) — açık yuvarlama kuralı gerekir (K64)
- [ ] Taslak faturayı silme/atma yolu yok (geçmiş korunur; silme kurucu onayı ister, K55)
- [ ] PDF çizimi süreç içinde; çok kullanıcıda ayrı işçiye taşınmalı (SECURITY açık risk)
- [x] Reddedilen iptal yeniden gönderilirken yeni tarih ve gerekçe yok sayılıyordu: artık 409 `void_resubmit_changes_not_allowed`, arayüzde yeniden gönderme düğmesi ve çevrili hata (dal `web-launch`, K72; önce başarısız test `cfb4397`, 3/12)

- [x] İnceleme düzeltmeleri (2026-11-29, migrasyon `0016`; önce başarısız testler ayrı commit `06f8fdc`, 9/9 başarısız): kesim anı satıcı/alıcı bilgileri faturada sabit (A24, K67); iptal / iptal bekliyor PDF damgası (K66); bağlı kayıt yalnız belgeden üretilir, genel yevmiyeden düzenleme ve silme 409, reddedilen iptal yeniden gönderilir (A25, K68; M3 belgeleri de); iptal tarihi uygulanan kayıtlardan önce olamaz (A26, K69). PDF'e yasal not eklenmez (K65)

**Kabul:** Fatura + tahsilat geliri iki kez yazmaz (test). Durum (2026-11-29): **otomatik testle sağlandı** (`invoicing-api.test.ts` "issue → partial receipt → final receipt", `invoicing-db.test.ts` A18).

Mutasyon denetimi (2026-11-29, `~/accrora/ci/mut`, tek konteyner): 33 zorlamanın 33'ü geri alınınca ilgili test başarısız oldu (ilk koşuda yakalanmayan M33 — API'deki satır taşma denetimi, veritabanı da 400 verdiği için — test sıkılaştırılarak yakalandı). Ayrıca denenmeyen savunma katmanları: numara atamasında `pg_trigger_depth()` koşulu ve kesinleştirmedeki fatura satırı kilidi; ikisi de tüm kesinleştirmeleri sıraya sokan `ledger_settings` kilidi nedeniyle ayrı bir testle ayırt edilemez.

İnceleme düzeltmelerinden sonra (2026-11-29, `c3268d4`): core 43, i18n 6, api-client 8, web 5, api 377 — hepsi geçti; duman testi geçti; Playwright 6/6; günlüklerde belirteç yok. Düzeltme mutasyonları: 12 mutasyonun 10'u yakalandı; yakalanmayan 2'si (genel yevmiye PATCH ve DELETE için API ön denetimi) veritabanı da aynı 409'u verdiği için gözlenemez savunma katmanıdır — API ile veritabanı birlikte geri alınınca test düşüyor. Hazırlık veritabanı 0016'ya yükseltildi (16 → 17 migrasyon, mevcut satırlar değişmedi).

Önceki koşu (2026-11-29): core 43, i18n 6, api-client 8, web 5, api 368 — hepsi geçti; `next build` başarılı; duman testi geçti (`4b3c8ac`); Playwright 6/6 (gider akışı, fatura akışı, parola sıfırlama; masaüstü ve mobil), API/web günlüklerinde belirteç yok. Hazırlık veritabanı (`accrora_staging`) 0013'ten 0015'e yükseltildi (14 → 16 migrasyon, mevcut satırlar değişmedi, yeni tablolarda RLS açık); hazırlık konteyneri durdurulmuş kalıyor.

## Yayın hazırlığı — üretim engelleri (dal `web-launch`)

Dal: `web-launch` (2026-11-29, `main` = `f328f3a` üzerine; 2026-11-29 `main`'e birleştirildi: kurucunun gece yetkisiyle, bağımsız doğrulama `1a270fe` üzerinde — api 430, duman testi, Playwright 12/12, 13 saldırı denemesinin 12'si; kalan: iki adımlı doğrulamada çok sayıda bekleyen girişle paralel denemede 23 kod denetleniyor, sıralı sınır 10, SECURITY'de düşük risk). Migrasyon `0017_rate_limits` (yeni tablo ve fonksiyon `app` şemasında; 0000–0016 değişmedi). Kararlar K70–K77, K41 güncellendi.

- [x] Vekil arkasında istemci adresi ve IP/hesap başına sınırlar, K50 kalıntı riski (K70, K71) — önce başarısız `2b726eb` (10/17)
- [x] Üretimde `__Host-` çerezleri; API ve web güvenlik başlıkları, nonce'lu sıkı CSP, HSTS yalnız https (K73) — önce başarısız `31d23f3` (10/11)
- [x] ClamAV taraması, karantina, kapalı kalma (K41, K74) — önce başarısız `135504d` (8/8)
- [x] 2FA aç/kapat (QR, yedek kodlar), oturum listesi/iptal, parola değiştirme ekranları TR/EN + API (K75) — önce başarısız `c15eeaa` (8/9), Playwright `494f072` (7/12)
- [x] Kayıt, doğrulama yeniden gönderme, parola sıfırlama ve davet ekranlarında TR/EN spam klasörü notu — önce başarısız `45006e7` (2/2)
- [x] Reddedilen iptalin farklı tarih/gerekçeyle yeniden gönderilmesi 409 (K72) — önce başarısız `cfb4397` (3/12)
- [x] Üretim yığını `infra/prod` doku'da ayakta (K76): `accrora-prod-pg`, `accrora-prod-migrate` (çıkış 0), `accrora-prod-api`, `accrora-prod-web`, `accrora-prod-edge`, `accrora-clamav`; imaj `accrora-prod-app:895261e24737`; kenar vekili `127.0.0.1:8070` ve `accrora-prod-tunnel` ağında `accrora-prod-edge:8080` (`10.231.12.2`)
- [x] Şifreli günlük yedek (`accrora-backup.timer`, 03:40) ve geri yükleme tatbikatı (K77)
- [x] Cloudflare Tunnel `accrora` (konteyner `accrora-prod-cloudflared`, `10.231.12.8`, compose dışında) ve DNS (`accrora.cicibyte.com` → tünel, 2026-11-29, kurucunun yayın talimatı). Geri dönüş: DNS kaydını bekleme sayfasının A kaydına (`187.126.19.251`, proxied) çevirmek
- [ ] Gerçek bir deneme e-postası (kurucu onayı; bu dalda e-posta gönderilmedi)
- [ ] Yedeğin ikinci makineye kopyası, saklama süresi; ayrıcalıklı kullanıcıya 2FA zorunluluğu

- [x] Hız sınırı inceleme bulguları (bağımsız doğrulama `b831120`; önce başarısız test `77bbaaf`, 6/8; migrasyon `0018_rate_limit_release`, 0017 değişmedi): IPv6 /64 kovası, eşlenmiş IPv4 ve yazım farkları aynı kova, Fastify genel sınırı aynı anahtarla (K78); giriş hakkı parola denetiminden önce atomik, başarıda geri verilir; hesap + ağ (/24, /64) sıkı sınırı, hesap geneli tavan, sıfırlama kilidi kaldırır (K79). 2FA paralel deneme notu SECURITY'de. Üretim yeniden dağıtılmadı (koordinatör). Sonra: api 430/430, web 11, core 43, i18n 6, api-client 8; duman testi geçti; Playwright 12/12. Mutasyon: 11 zorlamanın 9'u yakalandı; yakalanmayan N10 (`rate_limit_release`'te `hits > 0` koşulu: geri verme hep önceki bir ayırmadan sonra gelir, ayrıca `hits >= 0` CHECK'i var — gözlenemez savunma) ve N11 (Fastify `keyGenerator`: @fastify/rate-limit 11.3 varsayılanı da IPv6'yı /64'e indirger — eşdeğer)

Doğrulama (2026-11-29, doku, tek sınırlı konteyner, `REMOTE_DIR=accrora/ci/launch`):
`ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/launch bash scripts/remote-test.sh` → core 43, i18n 6, api-client 8, web 11, api 422 — hepsi geçti; tip denetimi ve `next build` başarılı; duman testi geçti (yeni: sayfa CSP nonce'u her `<script>`'te, API CSP); Playwright 12/12 (masaüstü + mobil: gider, fatura, parola sıfırlama, CSP, spam notu, 2FA/oturumlar/parola); API/web günlüklerinde belirteç yok. Uçtan uca koşu artık sahte clamd üzerinden gerçek INSTREAM protokolüyle ve proje başına ayrı istemci adresiyle (`TRUST_PROXY=127.0.0.1`, `X-Forwarded-For`) yürür.

Üretim denemeleri (kenar vekili üzerinden, 2026-11-29): `/api/v1/health` 200 (CSP `default-src 'none'`, `frame-ancestors 'none'`, HSTS, DENY, nosniff, no-referrer), `/en/sign-in` 200 (nonce'lu CSP, her `<script>` nonce'lu, HSTS, upgrade-insecure-requests), `/healthz` 200. İstemci adresi API günlüğünde: 127.0.0.1:8070'ten sahte `X-Forwarded-For`/`CF-Connecting-IP` → `10.231.10.1` (yok sayıldı); ana makineden `10.231.12.2:8080`'e sahte CF → `10.231.12.1` (yok sayıldı); tünel ağındaki deneme konteynerinden (`10.231.12.9`) CF `198.51.100.78` → `198.51.100.78` (sahte XFF atıldı); ön ağdan doğrudan API'ye sahte XFF → bağlantı adresi. Gerçek clamd: ham EICAR → `Eicar-Test-Signature`, temiz PDF → temiz; PDF başlığından sonra gömülü EICAR'ı ClamAV EICAR imzası tanımadı (imza dosya başı ister; yükleme zaten yalnız PDF/PNG/JPEG/WebP başlığıyla kabul edilir). freshclam ağdan güncelledi (daily 28191 → 28195). Bellek: clamav ≈ 950 MiB / 1536, api ≈ 115 MiB, web ≈ 54 MiB, pg ≈ 28 MiB, edge ≈ 3 MiB.

Yedek ve tatbikat (2026-11-29): `~/accrora/prod/backup.sh` gerçek alıcı anahtarıyla iki yedek aldı (`~/accrora/backups/prod/20261128T233646Z`, `…233706Z`, ikincisi systemd birimiyle), şifreli paket ECDH alıcı anahtarına; açık anahtar dosyası yokken çıkış 2, yedek yok. Tatbikat (`ACCRORA_DRILL_SYNTHETIC=5 bash infra/prod/restore-drill.sh`, atılacak anahtar): üretim 27 tablo / 24 satır geri yüklenen ile eşit, canlıyla eşit; 5 sentetik dosya SHA-256 eşit; üretimde ek kaydı 0 (karşılaştırılacak ek yok). Hazırlık veritabanıyla ikinci tatbikat: 26 tablo / 28 satır eşit. Geçici konteyner ve `~/accrora/ci/restore-drill` silindi.

Hazırlık veritabanı (`accrora_staging`) 0017'ye yükseltildi: 17 → 18 migrasyon, mevcut satırlar değişmedi (yalnız yeni, boş `app.rate_limit_bucket`); hazırlık konteyneri durdurulmuş kalıyor. `infra/staging/up.sh` artık karantina dizini verir ve `accrora-clamav` varsa onu `accrora-net`'e bağlar (yoksa yüklemeler 503).

Mutasyon denetimi (2026-11-29, `~/accrora/ci/mut`, tek konteyner, sonra silindi): 37 zorlamanın 36'sı ilk koşuda yakalandı; M14 (pencere bitince sayacın sıfırlanması) yakalanmadı → kısa pencereli test eklendi, yeniden koşuda yakalandı. M16 (https çerezinde `Secure` kapatma) yakalanamaz: better-call `__Host-` adlı çereze `Secure`'u kendisi zorlar (eşdeğer mutant). Mutasyonsuz kontrol koşusu geçti.

## Tanıtım sitesi (dal `site`)

Dal: `site` (2026-11-29, `web-launch` `b831120` üzerine; 2026-11-29 `main`'e birleştirildi: kurucunun gece yetkisiyle, bağımsız doğrulama `51f7fd5` üzerinde — api 432, web 26, duman testi, site kontrolü 1039/1039, Playwright 21 geçti 1 atlandı). Migrasyon yok. Kararlar K80–K85. Yasal metinler ve yayın kararı: kurucunun gece planı onayı (koordinatör iletti).

- [x] `apps/web` içinde TR/EN tanıtım sayfaları: ana sayfa, özellikler, hakkında, iletişim (yalnız `mailto:`/`tel:`, form yok), gizlilik politikası v1 (KVKK + GDPR temel bilgileri, veri sorumlusu, amaç/hukuki sebep tablosu, bugünkü saklama süreleri ve tanımlanmamış olanlar, Cloudflare, kendi sunucumuz ve posta sunucumuz, dış yapay zekâ yok, haklar), kullanım koşulları v1, çerez bildirimi (K80)
- [x] Özellikler sayfası yalnız kodda doğrulanmış 17 özellik; her biri için kanıt dosyası testte okunur (K81)
- [x] Üst menü (site + hesap), alt bilgide ürün/yasal bağlantılar ve şirket bilgileri, aynı sayfada dil değiştirme, kayıt ekranında koşullar ve gizlilik bağlantısı; giriş yapmış kullanıcının uygulama bağlantıları değişmedi
- [x] Erişilebilirlik: anlamsal bölgeler, "içeriğe geç" bağlantısı, görünür odak, mobilde yatay taşma yok; axe-core WCAG 2.1 A/AA 0 ihlal (masaüstü + mobil, 8 sayfa × 2 dil)
- [x] SEO: başlık, açıklama, canonical, hreflang `tr`/`en`/`x-default`, çalışma anında `robots.txt` ve `sitemap.xml`; dizinleme yalnız `PUBLIC_WEB_URL=https://accrora.cicibyte.com` iken ve yalnız tanıtım sayfalarında, başka her ortam `noindex, nofollow` (K82)
- [x] Yalnız kesinlikle gerekli kimlik çerezleri (`session_token`, `two_factor`), çerez onayı penceresi yok; tanıtım sayfaları çerez koymaz (Playwright gerçek çerezlerle) (K83)
- [x] Cloudflare e-posta gizlemesine karşı sayfa ve API yanıtlarında `Cache-Control: no-transform`; bölge ayarına dokunulmadı (K84)
- [x] Gizlilik ve hakkında: posta sunucusunu biz işletiyoruz, Hostinger'dan kiralanan KVM sanal sunucuda barındırılıyor; Hostinger işleyenler listesinde ve yurt dışı aktarımında (TR/EN) — önce başarısız `081fbe6` (14 testin 1'i)
- [x] Üst menünün hesap bölümü oturuma göre (K85): oturumsuz yalnız giriş/kayıt, oturumlu organizasyonlar/güvenlik/çıkış — önce başarısız `cbd6fb4` (Playwright 21 testin 4'ü)
- [ ] Yasal metinlerin avukat incelemesi; saklama süreleri (denetim kaydı, hız sınırı sayaçları, e-posta kaydı, yedekler) ve uygulama içi hesap/organizasyon silme yolu
- [ ] Üretime alma: inceleme oturumunun onayıyla (koordinatör başlatır)

Önce başarısız testler `0e5481f`: web `site.test.ts` 13/13, api `no-transform.test.ts` 2/2, site duman testi 1011 denetimin 321'i, Playwright `site.spec.ts` 7/7 (1 atlandı).

Doğrulama (2026-11-29, doku, tek sınırlı konteyner, `REMOTE_DIR=accrora/ci/site`, `12db611`):
`ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/site bash scripts/remote-test.sh` → core 43, i18n 6, api-client 8, web 24, api 424 — hepsi geçti; tip denetimi ve `next build` başarılı; duman testi geçti; site duman testi 1039/1039 (iki web süreci: üretim dışı ve `PUBLIC_WEB_URL=https://accrora.cicibyte.com`); Playwright 19 geçti, 1 atlandı (klavye testi yalnız masaüstü); axe 0 ihlal; günlüklerde belirteç yok.

`origin/web-launch` (`1a270fe`, 0018) birleştirildikten sonra (`1b64664`) aynı komut: core 43, i18n 6, api-client 8, web 24, api 432 — hepsi geçti; duman testi geçti; site duman testi 1039/1039; Playwright 19 geçti, 1 atlandı; axe 0 ihlal; günlüklerde belirteç yok. Üretime alma yapılmadı (koordinatörün onayı bekleniyor).

İki düzeltmeden sonra (2026-11-29): core 43, i18n 6, api-client 8, web 26, api 432 — hepsi geçti; duman testi geçti; site duman testi 1039/1039; Playwright 21 geçti, 1 atlandı; axe 0 ihlal; günlüklerde belirteç yok.

Mutasyon denetimi (2026-11-29, `~/accrora/ci/mut-site`, tek konteyner, sonra silindi; `~/accrora/ci/mut` başka oturumda kullanımda olduğu için ayrı dizin): 22 mutasyonun 21'i testlerle yakalandı (birim 8, site duman testi 9, Playwright 5 — dizinleme başlığı/meta/robots.txt, derleme anı site haritası, yasaklı ifade, doğrulanmamış özellik, eksik özellik, alt bilgi bağlantısı, kayıt ekranı bağlantısı, web ve API `no-transform`, dil değiştirici, atlama bağlantısı, odak çerçevesi, düşük kontrast, çerez önbelleği, iletişim formu, `lang`); 1'i (`x-default` hreflang'in kaldırılması) tip denetiminde/derlemede durdu. Mutasyonsuz kontrol koşusu geçti.

## Uygulama ekranlarında görsel düzeltmeler (dal `app-v2-fix`)

Kararlar K106–K109. Migrasyon yok; API'de yalnız denetim işlem kodunun tipi listeye bağlandı (davranış aynı).

- [x] Tutarlar dile göre: TR 1.500,00, EN 1,500.00; metin tabanlı biçimlendirici, büyük değerler birebir; giriş/CSV/API ham (K106)
- [x] Denetim kaydında TR/EN işlem adları; API'nin yazdığı her kodun çevirisi var; bilinmeyen kod ham (K107)
- [x] "İşlem" başlığındaki bozuk büyük harf ve başlık/sütun hizası; rapor bölüm başlıkları sola (K108)
- [x] Türkçe harflerin tek yazı tipiyle çizilmesi: yazı tipi yığınında `system-ui` sona ("İşlem"in kök nedeni, K108)
- [x] Tedarikçi faturası ayrıntısı ve yeni tedarikçi faturası menüde "Tedarikçi faturaları"nı işaretler; rota değişmedi (K109)

## Uygulama ekranlarında Zümrüt tasarımı (dal `app-v2`)

Dal: `app-v2` (2026-11-29, `site-v2` `ff1b129` üzerine; `origin/main` `84c1b25` birleştirildi). Migrasyon, API değişikliği, yeni bağımlılık yok. Kararlar K99–K104.

- [x] Organizasyonlar ve altındaki her ekran, hesap güvenliği ve davet kabulü `.za` yerleşiminde: koyu zümrüt üst çubuk ve yan menü, açık zemin, tutarlı form ve tablo düzeni (K99)
- [x] Simgeli yan menü, etkin sayfa `aria-current`; ≤ 900 px'te klavye ve ekran okuyucuyla açılıp kapanan "Menü" (K100)
- [x] Gerçek API durumlarından renkli durum etiketleri (K101); yalnız API verisinden özet kartları, veri yokken kart yok ve boş durum ekranı (K102)
- [x] Geniş tablolar kendi kabında kayar, 375 px'te sayfa yatay kaymaz; koyu temada açık renk düzenine sabit, azaltılmış hareket, karşıtlık belirteçlerden (K103)
- [x] Alt bilgi ayırıcısı geniş ekranda kabın tamamı kadar (site ve uygulama; K104) — `site-v2` listesindeki "küçük görsel kusur" maddesi bununla kapanır
- [x] İki satır içi `style={{…}}` kaldırıldı (organizasyon listesi ve genel bakış)

Önce başarısız testler `d86280b`: web birim 25 testin 14'ü başarısız; Playwright 82 testin 7'si başarısız, 24'ü koşmadı (seri dosyalarda ilk hatadan sonra), 3 atlandı.

Doğrulama (`ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/appv2 bash scripts/remote-test.sh`, son koşu `665ce1b` üzerinde): core 47, i18n 6, api-client 8, web 69, api 471 — hepsi geçti; tip denetimi ve `next build` başarılı; duman testi geçti; site duman testi 1444/1444; Playwright 77 geçti, 5 atlandı (masaüstüne özgü klavye/1920 px testleri mobilde); axe uygulama ekranlarında 44 sayfada masaüstü/mobil × açık/koyu 0 ihlal, site sayfalarında 0 ihlal; günlüklerde belirteç yok. Ekran görüntüleri `~/accrora/ci/appv2-shots/`.

Mutasyon denetimi (2026-11-29, `~/accrora/ci/mut-appv2`, tek konteyner, sonra silindi): 16 mutasyonun 16'sı yakalandı (birim 11: durum tonu, genel bakışın etkin işareti, açık kalemsiz kart, düğme degradesi karşıtlığı, azaltılmış hareket, satır içi stil, site ayırıcısı, boş kart listesi, kapsamsız seçici, koyu tema değişkeni, yan menü etiketinde düz düşük karşıtlıklı renk; Playwright 5: sayfa değişince menünün kapanması, tablo kabının kayması/sayfa taşması, genel bakış kartının API'ye eşitliği, uygulama alt bilgi ayırıcısı, fatura listesinde gerçek durum). Yan menü etiketi mutasyonu ilk turda axe'tan kaçtı (axe degrade zeminli metni ölçmez); `app.css`'teki her yazı renginin ölçülen belirteçten gelmesini isteyen birim testi eklendi, sonra yakalandı. Mutasyonsuz kontrol koşuları geçti.

## Zümrüt vitrin tasarımı (dal `site-v2`)

Dal: `site-v2` (2026-11-29, `m1-google-signin` `01cbe05` üzerine; `origin/main` `c78ab6c` ve `8b8c7d1` birleştirildi). Migrasyon yok. Kararlar K94–K98.

- [x] Ana sayfa, özellikler, hakkında, iletişim TR/EN "Zümrüt" tasarımıyla (koyu zümrüt kahraman, örnek ürün penceresi, renkli kutucuklar, akış, dört göz ve rapor anlatımı, güvenlik, "Açık olalım", SSS, çağrı bandı) (K94)
- [x] Yasal sayfalar aynı üst çubuk, alt bilgi ve renk diliyle; geniş ekranda yapışkan içindekiler
- [x] Giriş, kayıt ve parola sayfaları iki sütunlu kart; Google düğmesi en üstte ve yalnız açıkken (K96)
- [x] Uygulama ekranları `(app)` grubunda eski yerleşimle; stiller yalnız `.zm` altında
- [x] Koyu temada açık renk düzenine sabit (K95); azaltılmış hareket; karşıtlık belirteçlerden ölçülür, degradenin en kötü noktası dahil (K97)
- [x] Giriş yöntemleri listesi genel hız sınırından ayrı, web'de 60 sn önbellek ve son iyi değer (K98)
- [x] 2026-11-29 bağımsız doğrulama `ff1b129` üzerinde (commit iletisindeki "henüz doğrulanmadı" notu bununla geçersiz): core 47, i18n 6, api-client 8, web 54, api 471, site duman 1400/1400, Playwright 56 geçti 2 atlandı; masaüstü/mobil ve açık/koyu temada axe ihlali, konsol/CSP hatası, yatay taşma ve dış istek yok; yasal metinler değişmedi. Kurucu ekran görüntülerini görüp yayını onayladı
- [ ] Mutasyon denetimi yapılmadı
- [x] Küçük görsel kusur: alt bilgideki ayırıcı çizgi geniş ekranda sağda kısa kalıyordu — `app-v2`de düzeltildi (K104)

Önce başarısız testler `39931ae` (web `site-design.test.ts`, `providers-cache.test.ts`, yeni yollara göre `site.test.ts`/`google.test.ts`; API `google-signin.test.ts` iki yeni test; duman testi tasarım denetimleri; Playwright `site-design.spec.ts` ve `google.spec.ts` yerleşim testi): başarısız sayısı ölçülmedi (koşu izni yok).

## Google ile kayıt / giriş (dal `m1-google-signin`)

Dal: `m1-google-signin` (2026-11-29, `site` `461b3fb` üzerine; sonra `origin/site` `51f7fd5` ve `origin/main` `4fe919d` birleştirildi; 2026-11-29 `main`'e birleştirildi: bağımsız doğrulama `01cbe05` üzerinde — api 469, web 36, core 47, duman testi, Playwright 33 geçti 1 atlandı, 13 saldırı denemesi ve tarayıcıda yönlendirme denemesi geçti). Migrasyon `0019_google_accounts` (tekil `(provider_id, account_id)` dizini + sosyal hesapta belirteç yasağı CHECK). Kararlar K86–K93. Testler yalnız sahte OIDC sağlayıcısıyla (`apps/api/test/helpers/fake-oidc.ts`, E2E `scripts/e2e/fake-oidc.mjs`); gerçek Google'a istek yok, `~/accrora/secrets/google.env` okunmadı ve hiçbir yere bağlanmadı.

- [x] Açma/kapama: iki değişken birlikte açar, biri eksikse sunucu başlamaz, ikisi de yoksa uçlar 404 ve düğme yok; `GET /v1/auth/providers` (K86)
- [x] Kendi Google sağlayıcımız: yalnız `openid email profile`, PKCE S256, state, nonce, id_token JWKS/iss/aud/azp/exp/iat/nonce denetimi; Google belirteçleri ve fotoğraf saklanmaz (K87)
- [x] Yalnız doğrulanmış e-posta, küçük harf, ASCII dışı/benzer harfli adres reddi, ad temizliği; doğrulanmamış parola hesabına bağlama reddi (ön ele geçirme), doğrulanmış hesaba aynı adresle örtük bağlama, bağlı hesap `sub` ile (K88)
- [x] 2FA atlanamaz: geri dönüşte oturum silinir, ikinci adım kurulur (K89)
- [x] Çift geri dönüş / sıfırlamayla yarış: state kilidi, kullanıcı parola kilidi (K90)
- [x] Yalnız Google ile giren hesap: sıfırlama parola belirler, yanıt ve ileti herkese aynı (K91)
- [x] Sınırlar (K78 kovası), kapalı bağlama/belirteç uçları, `%`/`//` yolları, geri dönüş parametre listesi, günlükte code/state maskeli, denetim kayıtları (K92)
- [x] Web TR/EN: marka kurallarına uygun düğme (yerel "G" SVG), tam sayfa yönlendirme, hata durumları (iptal, doğrulanmamış, bağlama reddi), davetten gelen kayıt; gizlilik politikasında Google bölümü ve çerez bildiriminde `state` çerezi yalnız Google açıkken (K93, koordinatör eki)
- [x] Alt bilgide "Inc.." çift noktası düzeltildi (TR/EN; koordinatör eki)
- [x] 2026-11-29 kurucu onayıyla Google onay ekranı yayımlandı (External, In production) ve `google.env` yalnız üretim API'sine bağlandı. Kayıtlı yönlendirme adresleri: `https://accrora.cicibyte.com/api/auth/callback/google`, `http://127.0.0.1:8060/api/auth/callback/google`, `http://localhost:8060/api/auth/callback/google`
- [ ] Gerçek Google hesabıyla kayıt ve giriş denemesi (henüz yapılmadı)
- [ ] Hazırlık/üretimde 0019 migrasyonu: inceleme oturumunun yayınıyla (migrate konteyneri uygular; mevcut satırlar yalnız `credential`, çakışma beklenmez)

Önce başarısız testler `15267b5`: API `google-signin.test.ts` 25 testin 23'ü, web `google.test.ts` + `site.test.ts` çerez testi 20 testin 8'i, Playwright `google.spec.ts` 10 testin 10'u (masaüstü + mobil). Alt bilgi `9b92c23`: web `site.test.ts` 16 testin 1'i.

Doğrulama (2026-11-29, doku, tek sınırlı konteyner, `REMOTE_DIR=accrora/ci/google`):
`ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/google bash scripts/remote-test.sh` → core 43, i18n 6, api-client 8, web 34, api 459 (son hâl, `6977d69` sonrası) — hepsi geçti; tip denetimi ve `next build` başarılı; duman testi geçti (Google kapalıyken sağlayıcı listesi, 404 uçlar, düğme yok); site duman testi 1039/1039; Playwright 33 geçti, 1 atlandı (Google 10/10; bir ara koşuda Next.js yol duyurucusunun da `role=alert` olması yüzünden hata durumu testi kararsız çıktı, bulucu `p.error[role=alert]` yapıldı); API/web günlüklerinde belirteç, code veya state yok.

Mutasyon denetimi (2026-11-29, `~/accrora/ci/mut-google`, tek konteyner, sonra silindi): 21 mutasyonun 20'si yakalandı — email_verified denetimi, yerel doğrulama şartı (ön ele geçirme), 2FA zorlaması, belirteç boşaltma, ek kapsam, gövde beyaz listesi, state kilidi, oturumda parola kilidi, günlük maskesi, nonce/aud/imza denetimi, geri dönüş parametre listesi, sosyal sınır, kısmi ayar, ASCII adres, `/link-social` kapalı, iptal hata metni, yasal metin süzgeci, alt bilgi çift noktası. Kaçan 1: kimlik yolunda `%`/`//` kuralı — Fastify/Better Auth bu yolları zaten eşlemediği için kural bugün gözlenebilir bir fark yaratmıyor (savunma derinliği olarak kaldı). State kilidi ve parametre listesi ilk turda kaçtı; testler sıkılaştırıldı (kilit elle tutulunca `concurrent_change`, bilinmeyen/çift parametre kesin 400), ikinci turda yakalandı.

## Acil düzeltme: açık yönlendirme (dal `fix-redirect`)

Dal: `fix-redirect` (2026-11-29, `main` `4fe919d` üzerine; 2026-11-29 `main`'e birleştirildi ve yayınlandı: bağımsız doğrulama `6e7b968` üzerinde — api 438, duman testi, Playwright 21 geçti 1 atlandı, 200.000 rastgele değer ve 4.539 istekte site dışına çıkan yok). Migrasyon yok. Canlı bulgu: `GET /api/auth/verify-email?token=invalid&callbackURL=%2Fen%2F..%2F%2Fexample.com%2Fx` → `Location: //example.com/x` (`%2e%2e`, `%252e%252e` aynı); K52 denetimi Better Auth'un yol normalleştirmesinden önce çalışıyordu.

- [x] Tek kural `@accrora/core` `safeRedirectPath`: her yönlendirme alanı, gövde ve sorgu; aynı köken, `/tr/` veya `/en/` öneki; nokta bölümü (her kodlamada, en çok 4 çözüm), `//`, ters bölü, `%2f`, denetim karakteri, `@` reddi; geçersiz → 400 (K52 güncellendi)
- [x] `callbackURL` verilmeyen kayıt/doğrulama yeniden gönderme isteğine `/<dil>/sign-in?verified=1`; eski bağlantılardaki `callbackURL=/` `/<dil>/` olur
- [ ] Web `next` yolunun aynı kurala bağlanması: tarayıcı tarafında açık yok (inceleme doğruladı); `m1-google-signin`de savunma derinliği olarak

Önce başarısız testler `9d1ffd5`: API `redirect-attacks.test.ts` 6 testin 5'i, core `redirect.test.ts` 1/1 (dosya yüklenemedi), web `redirect.test.ts` 2/2 (koordinatör kararıyla web kısmı bu daldan çıkarıldı, test dosyası düzeltme commit'inde silindi).

Doğrulama (2026-11-29, doku, tek sınırlı konteyner, `REMOTE_DIR=accrora/ci/fixredir`): `ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/fixredir bash scripts/remote-test.sh` → core 47, i18n 6, api-client 8, web 26, api 438 — hepsi geçti; tip denetimi, `next build`, duman testi ve site duman testi 1039/1039 geçti; Playwright 21 geçti, 1 atlandı; günlüklerde belirteç yok.

## Platform yönetim paneli (dal `platform-admin`)

Dal: `platform-admin` (2026-11-29, `app-v2` `4aab1b4` üzerine). Kurucu onayı: şirket hesabı ve şahsi hesap platform yöneticisi; iki adresle sınırlı, organizasyon ve kullanıcı listeleri, durum ve sağlık, müşteri defterine erişim yok, 2FA zorunlu. Kararlar K110–K113, migrasyon `0020_platform_admin`.

- [x] Yönetici listesi yalnız `ACCRORA_PLATFORM_ADMINS`; boşsa rotalar yok (404) ve menüde bölüm yok (K110)
- [x] Erişim: liste + doğrulanmış e-posta + açık 2FA + girişte ikinci adımı geçmiş oturum (`app.session_second_factor`); başka herkese eksik rotayla aynı 404; listedeki ama eksik koşullu yöneticiye açıklama ekranı (yalnız Google hesabına "önce parola") (K110)
- [x] `/tr|en/platform/organizations`, `/users`, `/health`: Zümrüt yerleşimi, ayrı "Platform" menü bölümü, arama ve sayfalama, yalnız okunur (K111)
- [x] Dar SECURITY DEFINER fonksiyonları, mali alan yok; erişim kaydı aynı işlemde `app.platform_audit_log`'a; köken/kardeş alt alan adı reddi; yöneticiye hesap ve IP başına hız sınırı (K111, K112)
- [x] `infra/prod/compose.yaml`: api'ye `platform.env` (`required: false`) ve `ACCRORA_RELEASE` (yalnız depoda; dosya ve yeniden kurulum koordinatörde)
- [x] İnceleme bulgusu (orta): e-postayla tanımlı listede önceden kayıtla adres ele geçirme → yöneticiler hesap kimliğiyle, `ACCRORA_PLATFORM_ADMIN_IDS` (K113)
- [ ] Üretimde açmak: kurucu hesapların kendisine ait olduğunu doğrular; koordinatör `~/accrora/secrets/platform.env` dosyasına `ACCRORA_PLATFORM_ADMIN_IDS` yazar ve yığını yeniden kurar

Önce başarısız testler `b17d35e`: API 25 testin 20'si başarısız (5'i 404 beklediği için uygulamasız da geçer); web birim 5 testin 5'i başarısız. Playwright önce-başarısız koşusu yapılmadı.

Doğrulama (`ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/padmin bash scripts/remote-test.sh`, `origin/main` `5af318d` birleştirildikten sonra): core 47, i18n 6, api-client 8, web 75, api 496 — hepsi geçti; tip denetimi, `next build`, duman testi ve site duman testi (1444) geçti. Playwright ilk koşuda 79/81 (platform testinde giriş yönlendirmesini bekleme yarışı, testte düzeltildi), `6ff2cbc` üzerinde `ACCRORA_E2E_ONLY=1` ile 81/81; platform ekranlarında axe masaüstü 0, mobil 0 ihlal; günlükte belirteç yok. Mutasyon denetimi için eklenen test sonrası platform dosyası 26/26.

Mutasyon denetimi (2026-11-29, `~/accrora/ci/mut-padmin`, tek konteyner, sonra silindi): 14 mutasyonun 13'ü yakalandı (2FA oturum denetimini kaldırma, e-posta doğrulamasını kaldırma, 404 yerine 403, organizasyon fonksiyonuna tutar alanı, denetim kaydını atlama, köken denetimi, kardeş alt alan adı denetimi, hesap hız sınırı, veritabanı kapısında 2FA kanıtı, listeyi küçük harfe çevirmeme, menüyü herkese gösterme, web'in tüm başlıkları iletmesi, kurulum dalını işaretleme + veritabanında doğrulanmamış 2FA kaydını kabul). Yaşayan 1: yalnız uygulamadaki "kurulum dalı" denetimini kaldırmak — veritabanı kurulum anında 2FA kaydı henüz doğrulanmadığı için kanıtı zaten yazmıyor (iki bağımsız engel; ikisi birlikte kaldırılınca test yakalıyor).

## Kayıt sertleştirme (dal `signup-hardening`)

- [x] Doğrulama bağlantısı tek başına doğrulamaz: web parola sayfası, kayıtta seçilen parola, yanlış parola giriş kovalarını tüketir, belirteç 1 saat ve tek kullanımlık, GET tüketmez (K114)
- [x] Eski bağlantılar aynı parola sayfasına yönlenir; tamamlanan parola sıfırlama e-postayı doğrular ve oturumları kapatır
- [x] Doğrulama e-postasında (TR/EN) "Bu hesabı siz açmadıysanız onaylamayın." uyarısı
- [x] Google ile kayıt etkilenmez (testli)
- [ ] `main`'e birleştirme (kurucu onayı)

## Sıradaki işler (kurucu onaylı sıra, K115)

1. **signup-hardening** (yukarıda)
2. **Destek**
3. **Veri dışa aktarma:** yapıldı (dal `export`, K121–K123, migrasyon `0022_export`, biçim `docs/export-format.md`). Şirket başına tek ZIP (CSV, tam JSON, ekler, manifest); sahibi indirir, muhasebeci yalnız sahibin izniyle; her istek, indirme ve izin değişikliği denetim kaydında. Kalan: içe aktarma ve Drive yedeği bu biçimi okuyacak; bilet çoklu API sürecinde veritabanına taşınmalı.
4. **Kullanıcının Google Drive yedeği:** isteğe bağlı; "Şimdi yedekle" + günlük/haftalık zamanlama; bağlantı istenince kesilir. Yalnız `drive.file` kapsamı, girişten ayrı (giriş `openid email profile` kalır). Yenileme belirteci şifreli. İlk sürüm indirilebilir kopya; tek tıkla geri yükleme sonra. Gizlilik metni yayından önce kurucuya gösterilir. Kapsamın Google Cloud'a eklenmesi kurucunun adımı.
5. **G1**
6. **İçe aktarma** (G5 hesap planı CSV'si dahil): önce CSV/Excel + sütun eşleme sihirbazı, sonra şablonlar (QuickBooks, Xero, Paraşüt, Logo — araştırmaya dayalı, doğrulanmamış).
   - **Faz 1 (dal `import-core`, K134–K139, migrasyon `0024_import`):** CSV çekirdeği yapıldı: yükle → sütun eşleme → önizleme (hatalı satır numarası + neden) → onay → hep ya da hiç uygulama → geri alma; hesap planı ve kişiler; tekrar engeli (SHA-256 + organizasyon); yalnız sahip/yönetici; tarama yolu; 24 saatlik önizleme verisi (**K137 saklama kararı kurucu onayı bekliyor**). Giriş: defter ayarlarında "Veri içe aktar" kartı. Kalan: .xlsx, açılış bakiyeleri, geçmiş faturalar, şablonlar, TR/EN sayı-tarih ayrıştırma (bu türlerle gelecek), gizlilik metninde içe aktarma cümlesi (kurucu kararı).
   - Sıra: hesap planı → kişiler → açılış bakiyeleri → geçmiş faturalar/makbuzlar.
   - Önizleme, hatalı satır listesi, borç = alacak, hep ya da hiç, tekrar içe aktarma engeli, ters kayıtla geri alma.
   - Çok dövizli geçmiş G4'ten sonra; doğrudan API bağlantıları daha sonra.
7. Sonra: rehberler (dal `guides`, K141–K146; aşağıda), G2, G3, G4, ülke paketleri (tr, us), M5.

Forum: ertelendi.

## Destek ve geri bildirim (dal `support`)

Dal: `support` (2026-11-29, `platform-admin` `b5ee456` üzerine). Kurucu onayı: kullanıcılar uyarı, bildirim, hata, düzeltme, istek ve öneri iletebilmeli; talep (ticket) sistemi ve kullanıcıyla diyalog. Kararlar K116–K120 (geçici numaralar), migrasyon `0021_support`.

- [x] Her oturumlu sayfada yan menüde "Destek ve geri bildirim" ve üst çubukta görünür bağlantı (okunmamış sayısıyla) (K116, K118)
- [x] Talep: tür (hata, uyarı, düzeltme, istek, öneri, soru), başlık, açıklama, isteğe bağlı ekler; otomatik bağlam yalnız yol, sürüm, dil, tarayıcı; organizasyon yalnız üyeyse (K116)
- [x] İki yönlü yazışma, durumlar ve geçişler, kullanıcı yanıtıyla incelemeye dönüş, iç notlar (veritabanı fonksiyonu düzeyinde gizli), silme yok (K117)
- [x] E-posta yalnız bağlantı (`support` türü, ayrı alıcı kovası), yöneticilere yalnız liste doluysa; okunmamış rozeti (K118)
- [x] `/platform/support` kuyruğu: süzgeç, yanıt, iç not, durum; K110 kapısı; her erişim platform denetim kaydına (K119)
- [x] Hız sınırları (kullanıcı + adres), ekler mevcut tarama/boyut yolundan, talep başına 10 dosya/25 MiB (K120)
- [x] "Bu kural yanlış mı?" bağlantısı: `/<dil>/support/new?type=correction&ref=rule:<kimlik>` (sıkı desen) (K116)
- [x] Gizlilik metni (TR/EN): destek verisi, amaç, kimin gördüğü, saklama süresinin henüz belirlenmediği
- [x] Ülke paketlerinde "Bu kural yanlış mı?" bağlantısının kullanılması (TR paketi, dal `country-tr`, K193)
- [ ] Saklama süresi (kurucu kararı); kullanıcının kendi talebini kapatması (gerekirse)

## Android uygulaması (dal `mobile-app`)

Kapsam ve dışarıda kalanlar: DECISIONS K153–K155, `docs/mobile.md`, `apps/mobile/store/play-listing.md`.

- [x] Yerel istemci girişi (K153): bağımsız kod incelemesi 2026-12-07, kritik/yüksek/orta bulgu yok
- [x] Expo uygulaması (TR/EN, açık/koyu): giriş, genel bakış, belgeler ve faturalar, defter, raporlar, ekip, şirket, güvenlik, destek
- [x] Sunucuda emülatör denemesi (örnek veri, Türkçe): giriş, yevmiye kesinleştirme, bilanço, CSV ve PDF paylaşma, fiş fotoğrafı, çevrimdışı uyarısı, oturum iptali, büyük yazı, küçük ekran
- [x] Mağaza görselleri ve metin taslağı (yayımlanmadı)
- [ ] Bileşen testleri ve resmi erişilebilirlik denetimi (TalkBack) yapılmadı; İngilizce arayüz emülatörde gezilmedi
- [ ] Figma tasarım dosyası oluşturulmadı
- [x] K153 doğrulandı ve yayına alınıyor (2026-12-07, kurucu onayı)
- [ ] Gerçek telefonda deneme
- [x] İmzalı AAB (`accrora-1.aab`, targetSdk 36, yükleme anahtarı `~/accrora/secrets/android/`)
- [x] Play Console (2026-12-07, kurucu onayıyla): gizlilik adresi, reklam, resmi kurum, finans, sağlık, reklam kimliği, kategori İş, iletişim; TR/EN mağaza girişi **taslak**; veri güvenliği **taslak**
- [x] Hesap silme sayfası `/tr/account-deletion`, `/en/account-deletion` (kurucu onaylı metin; 2026-12-07: web 125, api 707, site duman 4224, Playwright 139 geçti / 5 atlandı)
- [x] Play Console (2026-12-07, kurucu onayıyla): mağaza girişi kaydedildi, içerik derecelendirme (IARC), tacir beyanı + koşullar adresi, üretimde 178 ülke/bölge, sürüm notu; veri güvenliği yanıtları girildi (**taslak**, hedef kitle bekliyor)
- [x] AAB yüklendi (kurucu), sürüm notları TR/EN, üretim sürümü kaydedildi (2026-12-07); yayın özetinde 11 değişiklik bekliyor
- [x] İnceleyici demo hesabı (`scripts/mobile/demo-account.ps1`; parola depoda ve günlükte yok), oturum açma bilgileri, hedef kitle 18+, veri güvenliği kaydedildi
- [x] 2026-12-07: 13 değişiklik Google incelemesine gönderildi (üretim, 1.0.0, 178 ülke/bölge)
- [x] **Google Play'de yayında** (son yayınlanma 2026-12-07; 2026-12-08 Play Console'da doğrulandı: üretim kanalı etkin, sürüm 1 (1.0.0), mağaza sayfası açılıyor)
- [ ] Play'in sürüm önerileri: uçtan uca ekranda desteği sonlandırılmış API kullanımı, R8 optimizasyonu
- [x] Mobilde Google ile giriş (K209, dal `mobile-google`, sürüm 1.0.1): sunucu ucu, Credential Manager modülü, giriş/kayıt ekranında düğme; Google Cloud'da üç Android istemcisi
- [x] 2026-12-08 koşu (`3a3c02c7` + duman düzeltmesi `99fb9c1`): core 102, i18n 6, api-client 9, web 136, api 867 — hepsi geçti; duman, site duman 4396, Playwright 171 geçti; günlüklerde belirteç yok; mobil 25 birim testi. Bağımsız inceleme (koordinasyon oturumu) geçti
- [x] Sunucu kuruldu (2026-12-08, main `9d62e3b`, migrasyon yok): canlıda `googleNative: true`, yerel nonce ucu çalışıyor, tarayıcıdan 404, sahte belirteç 401
- [x] Play servis hesabı `accrora-play-publisher` (yalnız Accrora, anahtar yalnız sunucuda) ve `scripts/mobile/play-upload.mjs`
- [x] 1.0.1 (versionCode 2, `accrora-2.aab`, googleid 1.1.1) sunucudan Play'e yüklendi, üretim kanalı tam kullanıma sunma, **Google incelemesinde** (2026-12-08)
- [ ] 1.0.1 telefonda Google ile giriş denemesi (Play'den kurulumdan sonra; emülatörde Google hesabıyla denenemedi)
- [ ] Gizlilik politikasına mobil cümleleri (kurucu onayı)

Son koşu (2026-12-07): core 63, i18n 6, api-client 9, web 118, api 694 — hepsi geçti; tip denetimi ve `next build` başarılı; mobil 24/24. 

Yayın öncesi koşu (2026-12-07, `0a75120`, `origin/main` `9c9c763` birleşik): core 63, i18n 6, api-client 9, web 124, api 707 — hepsi geçti; tip denetimi, `next build`, duman testi ve site duman testi (4056) geçti; Playwright 139 geçti, 5 atlandı; günlüklerde belirteç yok; mobil 24/24.

## Sahiplik devri (dal `ownership-transfer`, K171)

- [x] Tek sahip kuralı veritabanında (migrasyon `0032`), `app.transfer_ownership`, `POST /v1/organizations/:id/ownership-transfer` (parola + 2FA yeniden doğrulama, denetim kaydı, iki tarafa bilgi e-postası), bearer yolu
- [x] Web: ekip sayfasında onaylı devir penceresi (TR/EN, axe, 375 px)
- [ ] Kurucu sorusu: yalnız Google ile giren sahip için yeniden doğrulama yolu (şimdilik engelli, önce parola belirlenir)
- [ ] Üretime almadan önce: iki sahipli organizasyon var mı denetimi (0032 öyleyse durur)

## M5 — Banka aktarımı ve mutabakat (dal `m5-bank`, K201–K208, A46–A50, migrasyon `0036_bank_reconciliation`)

- [x] CSV sihirbazı içe aktarma çekirdeğinin `bank_statement` türü: hesap seçimi (etkin kasa/banka veya kredi kartı, hesap para birimi), sütun eşleme (tarih, açıklama, tutar ya da giriş/çıkış, bakiye, referans), TR/EN sayı ve tarih biçimi (belirsizse sorulur), önizleme (satır numarası + neden), hep ya da hiç, geri alma (satırlar `undone`, silinmez)
- [x] Mükerrer: SHA-256 tekrar engeli, referans tekilliği (atlanır ve gösterilir), tarih + tutar + açıklama olası mükerreri için satır başına karar (K203)
- [x] Ekstre satırı defter kaydı değil; öneri (aynı hesap, tutar eşit, ±7 gün) + kullanıcı onaylı eşleşme (1:1, 1:n, n:1), eşleşmeyen satırdan belge yoluyla kayıt (dört göz uyumlu)
- [x] Mutabakat farkı (ekstre kapanışı − defter bakiyesi, açıklanamayan fark), hesap başına kilit (eşleşmeler, satırlar ve bu hesaba kesinleştirme kilitli tarihe kadar değişmez), kilit açma yalnız sahip/yönetici + gerekçe + denetim kaydı
- [x] Web TR/EN (defter ayarlarında giriş kartı), dışa aktarmada dört tablo (yalnız sahip)
- [x] Doğrulama (2026-12-07): önce başarısız API+çekirdek 24 (16 başarısız + 8 iptal; yeni banka dosyaları), Playwright banka 4/4 başarısız; uygulamadan sonra core 102, i18n 6, api-client 9, web 136, api 848 geçti; tip denetimi ve `next build`, duman ve site duman (4396) geçti; Playwright 171 geçti / 5 atlandı (banka 4/4); 5 mutasyonun 5'i yakalandı (sessiz mükerrer, kilitli eşleşmenin kaldırılması, ondalık ayırıcının ters seçilmesi, RLS kiracı koşulunun kalkması, belirsiz biçimin tahmin edilmesi)
- [ ] Kurucu soruları: muhasebeci rolü, gizlilik metninde ekstre satırlarının kalıcılığı, mutabakat raporu CSV/PDF
- [ ] `main`'e birleştirme (kurucu onayı)

## M6 — SaaS katmanı

- [ ] Planlar ve haklar (yapılandırmadan), deneme süresi
- [ ] Stripe **test modu**: ödeme sayfası, müşteri portalı, imzalı ve idempotent webhook
- [ ] Veri dışa aktarma, silme talebi
- [ ] Platform yönetim paneli, izleme, hata takibi
- [x] Şifreli günlük yedek (alıcının açık anahtarı, gpg) ve **geri yükleme tatbikatı** (dal `web-launch`, K77)
- [ ] Yedeğin ikinci makineye kopyalanması ve saklama süresi (kurucu kararı)

## M7 — İstemcilerin tamamlanması

- [ ] Mobil ve masaüstünde temel akışların tamamı
- [ ] Android: Google Play (mevcut şirket hesabı)
- [ ] iOS ve macOS: Apple Developer hesabı ve macOS derleme ortamı gerekir (**kurucu kararı**; ağda Mac yok)
- [ ] Masaüstü kod imzalama ve otomatik güncelleme

## M8 — Yayın kapısı

PROJECT.md §13 "Public launch gate" ve §18'deki 16 kabul koşulunun tamamı. Ek olarak:

- [ ] Gerçek müşteri verisinden önce üretim sunucusu kararı (ayrı sunucu)
- [ ] Bağımsız güvenlik ve muhasebe incelemesi
- [ ] Gizlilik/koşul metinleri onayı (v1 yayında, dal `site`; avukat incelemesi yok), ad için resmî marka taraması

## M9 — Genişleme

- [ ] Çoklu para birimi ve kur farkı
- [ ] Yinelenen işlemler, ayarlanabilir onay akışları, muhasebeci portalı
- [ ] Türkiye paketi (Tek Düzen Hesap Planı, KDV, e-belge) — uzman doğrulamasıyla
- [ ] Banka bağlantısı sağlayıcısı, API ve webhook'lar

## M10 — Yapay zekâ (en son)

- [ ] Kategori ve tedarikçi önerisi, fiş okuma (OCR)
- [ ] Rapor açıklamaları, anomali ve mükerrer uyarısı
- [ ] PROJECT.md §7 korumalarının tamamı; müşteri verisini dış modele göndermek **kurucu onayı** ister

## Zümrüt uygulama ekranları — yayın (2026-11-29)

- [x] Bağımsız doğrulama `4aab1b4`: core 47, i18n 6, api-client 8, web 69, api 471, duman, site 1444/1444, Playwright 77 geçti 5 atlandı; sunucu davranışı, yetki ve migrasyon değişmedi. Kurucu ekran görüntülerini görüp yayını onayladı
- [ ] TR'de tutar biçimi (1.500,00), denetim kaydında ham işlem kodları yerine çevrilmiş adlar, "İşlem" başlığı ve rapor bölüm başlığı hizası (`app-v2-fix`)
- [ ] Tedarikçi faturası ayrıntısı yan menüde "Satış faturaları"nı işaretliyor

## Uygulama görünüm düzeltmeleri — yayın (2026-11-29)

- [x] Bağımsız doğrulama `16eeefb`: core 47, web 78, api 471, duman, site 1444/1444, Playwright 83 geçti 5 atlandı; tutar biçimi metin tabanlı, API davranışı değişmedi. Kurucu ekran görüntülerini görüp yayını onayladı
- [ ] Mutasyon denetimi yapılmadı
- [ ] Tanıtım sitesi (`site.css`) aynı `system-ui` yazı tipi yığınını kullanıyor; değiştirilmedi


## Platform yönetim paneli — yayın (2026-11-29)

- [x] Bağımsız doğrulama `a315835`: güvenlik sondası 7/7, Playwright 87 geçti 5 atlandı. Tam testler ve duman yayın derlemesinde koşar. Kurucu yayını onayladı
- Yöneticiler: kurucunun şirket ve şahsi hesabı (hesap kimliğiyle, `~/accrora/secrets/platform.env`)
- [ ] Mutasyon denetimi bağımsız doğrulamada tekrarlanmadı (kodlayan oturum: 17 mutasyon, 16 yakalandı)
- [ ] Düşük öncelik: aynı doğrulama kodu geçerlilik penceresi içinde ikinci bir oturumda da kabul ediliyor

## Gizlilik metni — Drive cümlesi kaldırıldı (2026-11-29)

- [x] Kurucu onayıyla TR ve EN metninden Google Drive yedeği cümleleri kaldırıldı; test önce başarısız görüldü
- [ ] Sunucu dışı yedek yok: "yedek" sunucusu çevrimdışı, tam sunucu yedeği hata veriyor

## Kayıt güvenliği — yayın (2026-11-30)

- [x] Bağımsız doğrulama `5eb63db`: güvenlik sondası 3/3, Playwright 91 geçti 5 atlandı. Tam testler ve duman yayın derlemesinde koşar. Kurucu ekran görüntülerini görüp yayını onayladı
- [ ] Mutasyon denetimi bağımsız doğrulamada tekrarlanmadı (kodlayan oturum: 4/4 yakalandı)
- [ ] Başkasının önceden açtığı adresle yeniden kayıt yeni e-posta göndermiyor; adres sahibi parola sıfırlamayla alıyor
- [ ] `site.css` hâlâ `system-ui` yazı tipini başa koyuyor; site menüsünde Türkçe harfler başka yazı tipinden çiziliyor

## Destek talepleri — yayın (2026-11-30)

- [x] Bağımsız doğrulama `b30db16`: güvenlik sondası 4/4, Playwright 93 geçti 5 atlandı. Tam testler ve duman yayın derlemesinde koşar. Kurucu gizlilik metnini görüp yayını onayladı
- [ ] Mutasyon denetimi bağımsız doğrulamada tekrarlanmadı (kodlayan oturum `b13c371` üzerinde: 6/6 yakalandı)
- [ ] Destek kayıtlarının saklama süresi belirlenmedi; silme istekleri e-postayla gelir ve elle karşılanır
- [ ] Destek gizlilik metni hukukçu incelemesinden geçmedi

## Veri dışa aktarma — yayın (2026-11-30)

- [x] Bağımsız doğrulama `722befb`: saldırı sondası 7/7, tam testler (API 587, web 93) ve Playwright 95 geçti 5 atlandı. Tam testler ve duman yayın derlemesinde yeniden koşar. Kurucu ekran görüntülerini görüp yayını onayladı
- [ ] Gerçek hesapla canlıda ve kenar vekili üzerinden büyük indirme henüz denenmedi
- [ ] Arşiv `attachment.storage_key` ve `organization.billing_account_id` iç alanlarını da içeriyor
- [ ] Çok yavaş indiren istemci iki eşzamanlı yuvadan birini en çok 30 dakika tutabilir
- [x] Defter ayarlarında "onay iste" kutusunun masaüstü yerleşimi bozuk (dışa aktarmadan önce de vardı) — düzeltildi ve yayında (`248237f`; Playwright 103 geçti 5 atlandı; muhasebeci izni ve destek iç not kutusunun görünümü ayrıca doğrulanmadı)

## G1 — Küresel temel (dal `g1-global`, 2026-12-03; birleştirilmedi)

Kapsam K125–K133: ISO 4217 etkin listesi + basamaklar (çekirdek = `currency` tablosu = organizasyon kısıtı), ISO 3166-1 ülke, IANA saat dilimi (API + veritabanı), BCP 47 dil (tr/en), ülkeye göre statik öneriler, tek yerde metin tabanlı biçimlendirme (`packages/core/src/format.ts`), denetim zamanları organizasyon saat diliminde, `GET/PATCH /v1/organizations/:id/settings`, ana para birimi kilidi (API 409 + tetikleyici), ülke paketi kancası (null) ve "doğrulanmadı" notu, migrasyon 0023. Ülkeye özgü muhasebe/vergi kuralı yok.

- Önce başarısız testler `0d7c059`: core 2 başarısız (global.test.ts dosyası, para listesi), API 2 (global-settings.test.ts dosyası — 22 test, içe aktarma hatası; 0022'den yükseltme), web 5/5.
- Tam koşu (`ACCRORA_SMOKE=1 ACCRORA_E2E=1 ACCRORA_NET=accrora-net REMOTE_DIR=accrora/ci/g1`) `50ecc10`: core 62, i18n 6, api-client 8, web 98, api 608 — hepsi geçti; tip denetimi ve `next build` başarılı; duman testi ve site duman testi 1444/1444 geçti; Playwright 111 geçti, 5 atlandı (yeni `global.spec.ts` dahil).
- Ekran görüntüleri: `~/accrora/ci/g1-shots/` (kurulum ve ayarlar, TR masaüstü, EN mobil).
- Yapılmadı: ülke paketleri, çoklu para işlemleri (G4), tr/en dışı dil ve ayırıcılar.

## Küresel temel (G1) — yayın (2026-12-03)

- [x] Bağımsız doğrulama `20949c5`: 5 sonda (basamaklar JPY 0, USD 2, KWD 3, CLF 4; saat dilimi listeleri; denetim kaydı; kiracı yalıtımı) ve 24 yarış denemesi (para birimi değişimi ile eşzamanlı belge): tutarsızlık yok; tam testler (core 62, web 98, API 608) ve Playwright 111 geçti 5 atlandı. Kurucunun kalıcı izniyle yayınlandı
- [ ] Gerçek hesapla canlıda kayıt ve ayar ekranı denenmedi
- [ ] Para birimi değişimiyle yarışan belge `invalid_reference` (400) ile reddediliyor; ileti kullanıcıya yanıltıcı olabilir (tutarlılık ve kilit sağlam)
- [ ] Kapsam dışı: ülke paketi, çoklu para (G4), tr/en dışında dil

## İçe aktarma çekirdeği (CSV, hesap planı ve kişiler) — yayın (2026-12-03)

- [x] Bağımsız doğrulama `a2d5cc0`: 9 sonda (60 paralel okuma 135 ms'de 200 — havuz-işlem-içi hatası düzeltildi; çift uygulama, yarış, formül koruması, Windows-1254, bozuk dosya, geri alma, süre dolumu, kiracı yalıtımı) ve tam testler (core 62, web 99, API 626) ile Playwright 115 geçti 5 atlandı. Önizleme saklama 24 saat ve gizlilik cümleleri kurucu onaylı (K137); kalıcı izinle yayınlandı
- [ ] İkinci aşama: açılış bakiyeleri, geçmiş fatura/makbuz, Excel, QuickBooks/Xero/Paraşüt/Logo şablonları (araştırmaya dayalı, doğrulanmamış etiketli), çoklu para geçmişi (G4 sonrası)
- [ ] Gerçek hesapla canlıda içe aktarma ekranı denenmedi
- [x] platform.spec mobil TOTP ve export-review testi aralıklı kararsız — kök neden düzeltildi (dal `flaky-tests`, aşağıdaki "Kararsız testler" bölümü)

## Rehberler (dal `guides`, 2026-12-03; birleştirilmedi)

- [x] Uygulamanın yan menüsünde "Yardım": Rehberler, Destek talebi (`/support/new`), Web sitesi; sitenin üst menüsünde "Rehberler" (K144)
- [x] 13 modül rehberi TR/EN, yalnız bugün çalışan özellikler; ekran etiketleri katalogdan, rotalar ve kod kanıtı testli (K142, K145)
- [x] Herkese açık `/<dil>/guides` ve `/<dil>/guides/<kimlik>`, üretimde dizinlenir (hreflang, site haritası, robots.txt) (K143)
- [x] "Bu rehber yanlış/eksik mi? Bildir" → `support/new?type=correction&ref=guide:<kimlik>`; destek referansı `guide:` kabul eder, migrasyon `0025_support_guide_ref` (K141)
- [ ] `main`'e birleştirme (kurucu onayı; migrasyon içerir)
- [ ] Forum: ertelendi (K115)

## Kararsız testler — kök neden düzeltildi (dal `flaky-tests`, 2026-12-07; birleştirilmedi)

- [x] `import.test.ts` saklama testi ve `export-review.test.ts` kapanışta "terminating connection due to administrator command": pg-pool `end()` bağlantılar sunucuda kapanmadan döner; test veritabanı `drop ... with (force)` yarım kapanmış bağlantıyı sonlandırınca istemci 57P01 yayar, dinleyicisiz havuz hatası süreci düşürür. `endPool` (src/db/client.ts) her bağlantının kapanışını bekler (uygulama ve test havuzları). İçe aktarmanın saatlik boşaltma zamanlayıcısı `preClose`'da durur ve süren boşaltma beklenir; dışa aktarmada süren indirmeler `preClose`'da kesilip işlemleri beklenir, sonra havuzlar kapanır. Test gevşetilmedi
- [x] `platform-admin.test.ts` 2FA ve `platform.spec` mobil TOTP (INVALID_CODE): kod 30 sn adımının sonunda üretilip sonraki adımda doğrulanıyordu. Test yardımcısı `freshTotp` (API ve e2e) adımın sonuna 3 sn'den az kaldıysa sonraki adımı bekler; tüm TOTP kopyaları buna bağlandı; sunucunun doğrulama penceresi değişmedi. Sahte saatli deterministik test `apps/api/test/totp-helper.test.ts`
- [x] Doğrulama (2026-12-07, doku, tek sınırlı konteyner, `REMOTE_DIR=accrora/ci/flaky`): `import`, `export-review`, `platform-admin`, `totp-helper` dosyaları 5 kez art arda: 5/5 yeşil (her koşu 59/59, "administrator command" ve INVALID_CODE yok). Tam koşu (SMOKE+E2E): core 63, i18n 6, api-client 9, web 117, API 665 geçti; duman testi geçti; site duman 4056/4056; Playwright 131 geçti, 5 atlandı; günlüklerde belirteç yok

## Rehberler (13 rehber, TR/EN) — yayın (2026-12-03)

- [x] Bağımsız doğrulama `a6b72a4`: referans uç durumları (guide:/rule:, 19 durum) ve veritabanı CHECK'i, kötü adres sondaları (404), site haritası, ham yer tutucu yok; tam testler (core 63, web 106, API 627) geçti; kurucu herkese açık yayını onayladı (2026-12-03). Migrasyon 0025 yalnız CHECK genişletir
- [ ] Bozuk yüzde kodlu adres (`%E0%A4%A`) sitenin her sayfasında 500 (canlıda 520) veriyor; rehbere özgü değil, küçük iş
- [ ] Rehber metinlerinin ürünle doğruluğu her özellik değişiminde yeniden gözden geçirilmeli (K142 test denetler)

## Profesyonelleştirme paketi, parça A+B (şirket profili, saat dilimi, şirket listesi, genel bakış, logo) — yayın (2026-12-07)

- [x] Bağımsız doğrulama `d4d27eb`: 7 sonda (genel bakış 60 paralel istek 471 ms, rol ve kiracı yalıtımı; logo: parçalı büyük gövde 413, 10 paralel yükleme tek görünür logo ve yetim dosya yok, polyglot inert, SVG/HTML/PDF/GIF reddi; adres saldırı girdileri 400; saat dilimi doğrulaması; 41 şirketli liste 6 ms), Playwright 131 geçti 5 atlandı, birim testleri geçti. API'de iki ayrı koşuda iki ayrı alakasız kararsız test düştü (import saklama testi bağlantı kapanışı; platform-admin TOTP penceresi), her biri diğer koşuda geçti. Kurucunun kalıcı izniyle yayınlandı
- [x] Şirket adresi (0026), logo (0027, yazılım düzeyinde kaldırma: dosya silinmez), aranabilir saat dilimi (ülke ve eyalete göre öneri), kartlı şirket listesi ve "Yeni şirket" penceresi, tek özet uçlu genel bakış
- [x] Logo veri dışa aktarımında (K152, dal `logo-export`): görünür logo `logo/<ad>.<uzantı>` + `manifest.logo`, eklerle aynı yeniden tarama; kaldırılan logo girmez; biçim sürümü 1. Gizlilik metninde "şirket logosu (yüklenirse)" (2026-12-06). API 663/664 (tek düşen: bilinen kararsız import saklama testi, bağlantı kapanışı), duman geçti, Playwright 131 geçti 5 atlandı; 2 mutasyon öldürüldü
- [ ] Parça C (davet kabul sayfası, hoş geldin) henüz yok (dal `pro-polish-c-wip`)
- [ ] Logo kaldırmada dosyanın fiziksel silinmesi kurucu kararı (veri silme)
- [x] Kararsız testler: import.test.ts saklama testi (bağlantı kapanışı), platform-admin 2FA (TOTP pencere sınırı), export-review, platform.spec mobil TOTP; kök neden düzeltildi (dal `flaky-tests`)

## Logo: dışa aktarma ve gizlilik cümlesi — yayın (2026-12-07)

- [x] Bağımsız doğrulama `a6c8be8`: ZIP girdi adları düşmanca şirket adlarıyla (`../../etc/passwd`, ters eğik çizgi, sürücü harfi, bidi, çok uzun, boş) güvenli; logo baytları manifest özetiyle aynı; logosuz, kaldırılmış ve değiştirilmiş durumlar doğru; tam testler (web 118, API 663) ve Playwright 131 geçti. Gizlilik metnine logo cümlesi kurucu onaylı (TR birebir; EN'de mevcut "display" kelimesi korundu). Kalıcı izinle yayınlandı

## Kararsız testlerin kök neden düzeltmesi — yayın (2026-12-07)

- [x] Bağımsız doğrulama `a8fcf0b`: havuz kapanışı bağlantılar kapanana dek bekler, kapanışta içe aktarma temizliği ve dışa aktarma indirmeleri düzenli durur; TOTP testleri adım sınırında beklemeli. Hiçbir test gevşetilmedi. Sondalar (içe aktarma 9, logo dışa aktarma 2, genel bakış/logo 7) ve tam koşu (web 118, API 671, Playwright 131) geçti

## Davet kabul sayfası (profesyonelleştirme parça C) — yayın (2026-12-07)

- [x] Bağımsız doğrulama `22dca47` + yalnız metin farkı `09364bf`: önizleme e-posta/şirket kimliği sızdırmaz; yanlış hesap kabul edemez; köken ve sorgu dizesi reddi; değiştirilmiş çerez reddi; iptal edilmiş davet yalnız durum; 60 denemeden sonra 429; tam koşu (API 684, web 123, Playwright 139). Çerez bildirimi metni (accrora_invite) kurucu onaylı; migrasyon 0028 (yalnız işlev)
- [ ] Gerçek hesapla canlıda davet akışı denenmedi
## G2 — Muhasebeci ve mali müşavir (dal `g2-accountants-v2`, main `9c9c763` üzerine; birleştirilmedi)

K156–K163, migrasyon `0029_accountants`. Kullanıcı türü (kayıtta / ilk açılışta / ayarlarda; yetki vermez), müşteri paneli
(`/clients`: üyelikler, rol, onayınızı bekleyen, son etkinlik), muhasebeci/mali müşavir rehberi (`/directory`, açık rızayla yayın,
yayından kaldırma, süzgeçler, "Bilgiler doğrulanmamıştır", "Bildir" → `directory:` referansı), bozuk yüzde kodlu adres 400.
Açık sorular: profil silme (K161), sahiplik devri önerisi (K162), rehber girişlerinin arama motorunda görünmesi (K159),
gizlilik metni taslağı (yayımlanmadı, kurucu onayı bekliyor).
Rehber denetimi (K164–K167, migrasyon `0030_directory_lock`): platform yöneticisi talepteki `directory:` referansından profili
açar, gerekçeyle "Yayından kaldır + kilitle" / "Kilidi aç" (denetim kaydı); kilitliyken sahip yeniden yayımlayamaz (API 409 +
veritabanı CHECK; kilit sütunları uygulama rolüne kapalı); sahip "Kilitlendi" durumunu görür, gerekçeyi görmez. Silme yok.
Kurucu onayı (2026-12-07, K170): sahip kendi profilini siler (K168, migrasyon `0031_directory_delete`, içeriksiz denetim kaydı);
kilit kullanıcıya bağlı ayrı kayıtta, silip yeniden açmak kilidi aşmaz (K169); gizlilik politikasına rehber bölümü eklendi
(onaylı iki değişiklikle); iletişim bilgileri arama motorlarına açılmaz. Sahiplik devri önerisi (K162) uygulanmadı.


## G2 muhasebeci ve mali müşavir — yayın (2026-12-07)

- [x] Bağımsız doğrulama `9a291cc`: yayımlanmamış profil görünmez; başkasının profili değiştirilemez/silinemez; herkese açık liste hesap kimliği sızdırmaz; bozuk girdi 400; üyelik bitince müşteri paneli kaydı düşer; yönetici kilidi silip yeniden açmayla aşılamaz; tam koşu (API 742, web 132, Playwright 147/5 atlandı). Gizlilik bölümü, profil silme ve dizinlememe kurucu onaylı (K170); migrasyon 0029–0031
- [ ] Gerçek hesapla canlıda rehber ve yönetici kilidi denenmedi
- [ ] Sahiplik devri (K162) kurucuya sorulacak

## Sahiplik devri — yayın (2026-12-07)

- [x] Bağımsız doğrulama `ebcd7a1`: sahip daveti ve rol değişikliğiyle sahip atama yok; başka kiracı/üye/oturumsuz reddedilir; 2FA kod tahmini sınırlanır; devir ile üye silme yarışında tek sahip kalır; tam koşu (API 757, web 132, Playwright 151/5 atlandı). Migrasyon 0032; kurulum öncesi canlıda iki sahipli organizasyon yoktu
- [ ] Gerçek hesapla canlıda devir denenmedi
- [ ] Yalnız Google ile giren sahip önce parola belirlemek zorunda (kurucuya soruldu)
## G3 — Vergi oranları (dal `g3-tax`, main `24a344f` üzerine; birleştirilmedi)

Kurucu onaylı kapsam (güvencelerle). Kararlar K172–K178, kurallar A27–A32, migrasyon `0033_tax_rates`
(K171 ve 0032 paralel sahiplik devri dalına ayrıldı).

- [x] Şirket başına vergi oranları: ad, tür (KDV/GST/satış vergisi/diğer), kesin ondalık oran, vergi hesabı, geçerlilik başlangıcı; sürümlü ve tarihli, sürüm yalnız eklenir, oran silinmez (arşiv) (K172, K175, K177)
- [x] Fatura, tedarikçi faturası, alacak dekontu ve gelir/gider belgesinde oran seçimi; vergi satır başına hesaplanır, görünür ve değiştirilebilir; elle vergi satırı (K57) sürer; kayıt tek yoldan (K38) (K176)
- [x] Yuvarlama tek yerde (`packages/core/src/tax.ts`): satır başına, yarım yukarı, para birimi basamağına göre; dahil fiyat yalnız gelir/gider belgesinde (K173, K174)
- [x] Vergi özeti (raporlarda "Vergi özeti" sekmesi): oran ve dönem başına tahsil edilen/ödenen, yalnız defterden, defterle fark her zaman; CSV (K43) (K178)
- [x] Ülke kuralı ve hazır oran yok; not "Oranları siz tanımlarsınız; doğruluğunu mali müşavirinizle denetleyin"
- [x] RLS, roller (yalnız sahip/yönetici yazar), denetim kaydı, köken; dışa aktarmada `tax_rate`, `tax_rate_version`
- [x] Doğrulama: önce-başarısız commit `8d9e2e7` (API+core 14/14 başarısız: 12 eşzamanlılık + 2 dosya yüklenemedi; Playwright 4/4 başarısız). Tam koşu (SMOKE+E2E, main `2bcc22f` birleştirildikten sonra): core 71, i18n 6, api-client 8+1=9, web 132, api 786 — hepsi geçti; duman ve site duman (4396) geçti; Playwright 155 geçti, 5 atlandı; axe 0, 375 px yatay kaydırma yok. Mutasyon 4/4 yakalandı (yarım çifte, tarihsiz sürüm seçimi, arşiv koruması yok, ters kaydın asıl kaynağı yok)
- [ ] Kurucu kararı bekleyenler: muhasebeci rolünün oran yönetmesi; site/rehber/kullanım metinlerindeki "vergi otomatik hesaplanmaz" cümlelerinin güncellenmesi (taslak raporda)
- [ ] `main`'e birleştirme (kurucu onayı)

## G4 — Çoklu para birimi (dal `g4-multicurrency`, `g3-tax` `a5276d0` üzerine; birleştirilmedi)

Kararlar K179–K186, kurallar A33–A37, migrasyon `0034_multi_currency`. Defter ana para biriminde kalır (K6); tek kayıt yolu
(K38, A25) değişmez. Dış kur servisi ve otomatik kur yok.

- [x] Belge para birimi: satış faturası, dekont, tedarikçi faturası, tahsilat/ödeme, gelir/gider belgesi; elle girilen kur (kesin ondalık metin), belgeye sabitlenir (K180, K185)
- [x] Çevrim tek yerde (`packages/core/src/fx.ts`): satır başına, yarım yukarı (sıfırdan uzağa, G3 ile aynı); veritabanı yalnız sınırı denetler (K181)
- [x] Gerçekleşen kur farkı: tahsilat/ödemede ve dekontta; kısmi uygulama payını, kapanış kalanını taşır, kontrol hesabı ana para biriminde sıfıra iner; fark kur farkı hesabına (K182, K183)
- [x] Hesap para birimi (kasa/banka, kredi kartı), hesap defterinde yabancı bakiye (K184)
- [x] Gerçekleşmemiş kur farkı: raporlarda "Kur farkı" sekmesi, girilen kurla, kayda alınmaz (K186)
- [x] Arayüz TR/EN: fatura/belge formunda para birimi ve kur, ana para birimi karşılığı; ödeme günü kuru ve kur farkı; defter ayarlarında kur farkı hesabı; hesap formunda para birimi
- [x] Doğrulama: önce-başarısız commit `c45ab0e` (API 15/15 ve çekirdek fx dosyası 1/1 başarısız — dosya yüklenemedi; Playwright 4/4 başarısız). Tam koşu (SMOKE+E2E, `a1e01b6`): core 78, i18n 6, api-client 9, web 132, api 801 — hepsi geçti; duman ve site duman (4396) geçti; Playwright 159 geçti, 5 atlandı; axe 0, 375 px yatay kaydırma yok. Mutasyon 5/5 yakalandı (yarım çifte yuvarlama, ödemede faturayı yeniden çevirme, kapanışta kalan yok, kur farkı satırının işareti, eskimiş taşıma denetimi yok)
- [ ] Kurucu kararı bekleyenler: yabancı para hesabının açılış bakiyesi (elle yevmiyede yabancı para satırı); dönem sonu yeniden değerleme kaydı; site SSS/"bugün olmayanlar" metni ve rehber (taslak raporda)
- [ ] `main`'e birleştirme (kurucu onayı; önce G3)

## G3 vergi ve G4 çoklu para birimi — yayın (2026-12-07)

- [x] Bağımsız doğrulama `a5276d0`, `e1f52c3`: kesinleşmiş belgenin vergi/kur alanları uygulama rolüyle değiştirilemez; düzensiz kısmi tahsilatlar alacak hesabını tam sıfırlar; tam koşu (API 801, web 132, Playwright 159/5 atlandı). Migrasyon 0033–0034
- [x] Vergi ve para birimi cümleleri kurucu onayıyla site, rehber ve kullanım koşullarında güncellendi
- [x] Ana tutarı 1 en küçük birimin altında kalan kısım kapanamıyor: kalanı taşıyan kısmi uygulama reddedilir (dal `country-tr`, K194, A42)
- [ ] Gerçek hesapla canlıda vergi ve döviz akışı denenmedi
- [ ] Kurucuya açık sorular: muhasebecinin oran yönetmesi; döviz hesabı açılış bakiyesi; dönem sonu yeniden değerleme; ayrı kur kazancı/kaybı hesabı; döviz rehberi

## Türkiye ülke paketi (dal `country-tr`, `g4-multicurrency` `e1f52c3` üzerine, `main` `a4cce56` birleştirildi; dal `main`'e birleştirilmedi)

Kararlar K187–K193, kurallar A38–A41, migrasyon `0035_country_pack`. Paket öneridir: kaynaksız kural yok, sessiz sürüm geçişi
yok, mevcut kayıt değişmez. e-Fatura, e-Defter, beyanname ve GİB'e veri gönderimi kapsam dışı.

- [x] Çekirdek: paket biçimi ve doğrulayıcı (`packages/core/src/country-pack.ts`; her öğe resmî `.gov.tr` kaynağına bağlı, tarihli, kontrol tarihli); API açılışta doğrular (K191)
- [x] TR paketi `2026.12.1` (`packages/core/src/country-packs/tr.ts`): THP'den seçilmiş 73 hesap, KDV %20/%10/%1 (yürürlük tarihli) ve bilgi için eski %18/%8, TRY önerisi; kaynağı bulunamayanlar ekranda listelenir (K187)
- [x] Açık kabul (`app.set_country_pack`, yalnız en yeni sürüm, iyimser denetim, denetim kaydı) ve benimseme (yeni hesap / yeni oran; aynı kodlu hesap ve mevcut oranlar değişmez) (K188, K189)
- [x] Yeni sürüm değişiklik listesiyle önerilir, kendiliğinden uygulanmaz (K190); benimseme kaydı yalnız eklenir, dışa aktarılır (K192)
- [x] Arayüz TR/EN: `/<dil>/organizations/<id>/country-pack`, defter ayarlarında giriş kartı, organizasyon ayarlarında paket notu; her öğede kaynak ve "Bu kural yanlış mı?" (K193)
- [x] Doğrulama: önce-başarısız commit `9afc204` (çekirdek ve API test dosyaları yüklenemedi: 2/2 dosya, 6 + 15 test; web 3/3; Playwright 4/4 başarısız). K194 önce-başarısız `59fbd3f`: 3/12 başarısız (çekirdek 1, API 2). Tam koşu (SMOKE+E2E, `74b6037`, `main` `a4cce56` birleştirilmiş): core 85, i18n 6, api-client 9, web 135, api 820 — hepsi geçti; tip denetimi ve `next build` başarılı; duman ve site duman (4396) geçti; Playwright 163 geçti, 5 atlandı; axe 0, 375 px yatay kaydırma yok. Mutasyon 6/6 yakalandı (sessiz sürüm geçişi, kaynaksız öğe kabulü, mevcut hesabı ezme, mevcut orana sürüm ekleme, K194 denetimi yok, veritabanında sürüm denetimi yok). Ekran görüntüleri `~/accrora/ci/country-tr-shots/`
- [ ] Kurucu kararı bekleyenler: uyarı metni taslakları (`pack.notice`, `org.countryPack.active`), hesap alt kümesi ve tür eşlemesi, 7/A–7/B, eski ve yeni oranın tek oranın sürümleri olarak benimsenmesi, rehber ve site metinleri
- [ ] Mali müşavir denetimi (paket içeriği) ve 2023 sonrası KDV kararlarının taranması
- [x] G4 bulgusu (dal `country-tr`, K194, A42): kalan ana tutarın tamamını taşıyan kısmi uygulama 409 `fx_settlement_leaves_remainder` ile reddedilir (JPY @0.001 senaryosu)
- [ ] `main`'e birleştirme (kurucu onayı)

## ABD ülke paketi (dal `country-us`, `country-tr` `aad6f4b` üzerine; dal `main`'e birleştirilmedi)

Kararlar K195–K200, kurallar A43–A45, migrasyon yok (0035 altyapısı yeterli). Aynı altyapı (K187–K193): kaynaksız kural yok,
sessiz sürüm geçişi yok, mevcut kayıt değişmez. Yerel oranlar, nexus, muafiyet, beyanname ve eyalet sistemlerine veri gönderimi kapsam dışı.

- [x] US paketi `2026.12.1` (`packages/core/src/country-packs/us.ts`): oranı ve yürürlük tarihi resmî `.gov` kaynakta okunan 12 eyaletin genel satış vergisi oranı (AR, CA, ME, MD, NJ, NY, NC, OH, SC, SD, TX, WY), satış vergisi olmayan 3 eyalet bilgi öğesi (DE, MT, OR), Schedule C (Form 1040) 2026 satırlarından 28 kategori ("IRS form satırlarına göre kategori önerisi"), USD önerisi (31 U.S.C. 5101); kaynağı/tarihi bulunamayanlar ekranda listelenir (K195–K197)
- [x] Altyapı eklemeleri: bilgi öğesi (`info`, benimsenmez), pakete özgü ekran metinleri (`labels`) ve kapsam notları (`scopeNotes`, ekranın başında; ABD: yerel oranlar kapsam dışı), doğrulayıcıda uyumluluk iddiası ve "kaynaktan önce geçerli öğe" reddi (K199, K200)
- [x] Doğrulama: önce-başarısız commit `158a186` (çekirdek tip denetimi ve US test dosyası yüklenemedi; API US dosyası yüklenemedi, TR 15/15; web 1/4; Playwright 4/4 başarısız). Tam koşu (SMOKE+E2E, `e212131`): core 94, i18n 6, api-client 9, web 136, api 825 — hepsi geçti; tip denetimi ve `next build` başarılı; duman ve site duman (4396) geçti; Playwright 167 geçti, 5 atlandı; axe 0, 375 px yatay kaydırma yok. Mutasyon 6/6 yakalandı (kaynaktan önce geçerli öğe denetimi yok, bilgi öğesi benimsenir, uyumluluk iddiası denetimi yok, kapsam notları API'de boş, TX oranı değişti, yerel oran kapsam metni düştü). Ekran görüntüleri `~/accrora/ci/country-us-shots/`
- [ ] Kurucu kararı bekleyenler: ABD uyarı ve başlık taslakları (`us.ts` `labels`, `scopeNotes`), yürürlük tarihi bulunamayan 18 eyaletin durumu, Kaliforniya %7,25 / %6, TPT/GET/GRT, Schedule C dışındaki formlar
- [ ] Vergi danışmanı (CPA) denetimi (paket içeriği)
- [ ] `main`'e birleştirme (kurucu onayı)

## Ülke paketleri (tr, us) ve M5 banka mutabakatı — yayın (2026-12-08)

- [x] Bağımsız doğrulama `aad6f4b`, `0965153`, `1ea6f6d`: eşzamanlı benimseme, aktarım ve eşleştirme kayıt çoğaltmaz; kilitli dönem değişmez; son tam koşu (API 848, web 136, Playwright 171/5 atlandı). Migrasyon 0035–0036
- [x] Paket metinleri, gizlilik cümlesi ve rehber cümlesi kurucu onayıyla yayımlandı
- [ ] Paket içerikleri mali müşavir / vergi danışmanı denetiminden geçmedi; yasal kaynaklar bağımsız denetlenmedi
- [ ] TR: 2023-07 sonrası KDV kararı değişiklikleri taranamadı. US: 12 eyalet; diğerleri ve yerel oranlar yok
- [ ] Banka mutabakatı rehberi ve özellik listesi güncellenmedi
- [ ] Gerçek hesapla canlıda ülke paketi ve banka akışı denenmedi

## S1 — Şirket yönetimi: CiciByte ilk müşteri (K210, dal `cicibyte-dogfood`)

Kurucunun ABD şirketi CiciByte Technology, Inc. (Delaware C Corp, USD, takvim yılı, %100 yabancı sahipli) Accrora'da tutulur; eksik kalan her alan bu bölümdeki özelliğin önceliğini belirler. Boşluk analizi 2026-12-15 (kod taraması): kurumsal ve uyum özelliklerinin hiçbiri yok; defter, USD ana para birimi, raporlar, banka CSV mutabakatı, muhasebeci rolü ve dışa aktarma var. ABD paketi yalnız şahıs işletmesi (Schedule C) için.

Kurucunun seçtiği ilk dört özellik (2026-12-15, hepsi):
- [x] Şirket profili (K211, migrasyon 0037): tür, kuruluş yeri (US-DE), kuruluş tarihi, sicil no, vergi kimliği (ABD'de EIN biçimi), %25+ yabancı sahiplik, registered agent adı/adresi/yenileme. "Şirket ve uyum" sayfası (yan menü)
- [x] Uyum takvimi (K211, A51–A54): kurallardan hesaplanır — ABD C Corp: Form 1120 (4. ayın 15'i, hafta sonu/federal+DC tatili kaydırması, 7004 uzatma tarihi), Form 5472 (yabancı sahiplikte), Delaware franchise vergisi raporu (1 Mart); registered agent yenilemesi; kullanıcı öğeleri (tek sefer/yıllık); tamamlandı/uygulanmaz/yeniden aç, denetim kaydı; resmî kaynak bağlantıları ve CPA uyarısı. Beyan göndermez (PROJECT.md §2). E-posta/mobil hatırlatma hatırlatma motoruna kaldı. Diğer türler (LLC, S Corp) ve TR kuralları sonra
- [ ] Belge kasası: kayıtlardan bağımsız şirket belgeleri, kategori ve son kullanma tarihi; mevcut ek güvenliği (tarama, bütünlük, sınırlar K40/K48) aynen
- [ ] Ortaklık tablosu: yetkili/çıkarılmış hisse, nominal değer, sertifika, vesting (cliff, aylık, hızlandırma), 83(b) tarihi ve takip no; ileride SAFE
- [x] Delaware Franchise Tax hesaplayıcı (K212, A55; kaydetmez, ortaklık tablosu gelince ondan doldurulabilir): Authorized Shares ve Assumed Par Value Capital yöntemlerini yan yana gösterir (CiciByte örneği: ~85.165 USD'ye karşı asgari 400 USD)
- Uyarı (K212): ABD paketi 2026.12.2 içeriği (form grupları, bilgi notları, DE brüt hasılat düzeltmesi) ve Delaware franchise hesaplayıcısı muhasebeci veya vergi danışmanınca gözden geçirilmedi; koordinasyon oturumu yasal kaynakları bağımsız doğrulamadı. Kaynaklar bu oturumda resmî sayfalardan okundu. Metinler TASLAK.
- [ ] Sanal adres / posta hizmeti sağlayıcı alanı (sağlayıcı, adres, plan, yenileme tarihi, ücret) ve posta kutusu taramalarının belge kasasına bağlanması (CiciByte: Stable Grow, 2 taranmış posta — karşılama mektubu, IRS EIN bildirimi). Uyum takviminde hatırlatma günü alanı yok; hatırlatma motoruyla gelecek.
- CiciByte canlı kayıtları (2026-12-16, kurucu onayıyla): #2 Stripe Atlas ücreti 500 (6210 / 2500), #3 Stable yıllık 588 (6400 / 2500, tek seferde gider: 12 aylık hizmet; CPA §195 başlangıç gideri sınıflamasını teyit edecek); Due to shareholder 1.088. Takvim: Stable yenileme 2027-10-11, yıllık. Makbuzlar belge kasası gelince eklenecek.
- [ ] İlişkili taraf: kişi/kurum ilişkili taraf işareti, ilgili kayıtların etiketlenmesi, yıl sonu Form 5472 dökümü (raporlanabilir işlemler)

- [ ] Hatırlatma motoru (Stripe Atlas oturumundan iletilen kurucu isteği, 2026-12-15): vergi/beyan, fatura vadeleri, yenilemeler, vesting, aylık mutabakat; 30/14/7/3/1 gün önce + gecikme; e-posta ve mobil bildirim, bildirim merkezi, gönderim günlüğü ve yeniden deneme; "tamamlandı" + kanıt dosyası; son tarih kurumun, bildirim kullanıcının saat diliminde. Uyum takviminin devamı; öncelik kurucuyla

- [x] ABD paketi düzeltmeleri — paket 2026.12.2 (K212, A55–A56; 2026-12-16, kaynaklar yeniden okundu): şirket türüne göre form grupları (C Corp: Form 1120 sayfa 1 + Schedule L; bireysel: Schedule C), %21, Schedule K soru 7, 5472 cezası, Delaware franchise/yıllık rapor notları, Delaware brüt hasılat düzeltmesi, Franchise Tax hesaplayıcı (Şirket ve uyum sayfası). Yok: 1120-S, 1065, eyalet kurumlar vergisi. İlk istek:
  - Form, şirket türüne göre seçilmeli (Schedule C / 1120 / 1120-S / 1065). C Corp'a Form 1120 satırları önerilmeli; hesaplanan satırlar (3, 11, 27–31) önerilmemeli.
  - Bilanço hesapları için Form 1120 Schedule L satırları kullanılmalı; "bilanço için resmî kaynak yok" ifadesi kaldırılmalı.
  - %21 kurumlar vergisi bilgisi ve Schedule K soru 7 eklenmeli.
  - Delaware gross receipts vergisi yalnız Delaware'de faaliyet gösteren şirketlere uygulanmalı.
- [ ] Ayarlar: son tarihler ve bildirimler için iki ayrı saat dilimi; sermaye yapısı (ortaklık tablosuyla).
- [ ] Satış vergisi: SaaS'ın eyalette vergilenip vergilenmediği (kaynağıyla) ve ekonomik nexus takibi.
- [ ] Türkiye paketi genişletmesi (Tek Düzen Hesap Planı, KDV oranları, kurumlar vergisi, vergi takvimi). Her öğe resmî metinden yürürlük tarihiyle doğrulanmalı.
- [ ] Çapraz ülke uyarıları: ortağın yaşadığı ülke şirketin ülkesinden farklıysa KVK md. 3 ve 7, çifte vergilendirme anlaşması ve SMMM'ye dışa aktarma.

- [ ] S1 inceleme notları (koordinasyon, 2026-12-15; canlı 48650f8, engelleyici yok): (1) profil PUT oku-değiştir-yaz yapıyor; eşzamanlı iki güncellemede biri ötekini sessizce ezebilir, sürüm/If-Match ile korunmalı; (2) kiracı başına kullanıcı takvim öğesine üst sınır (ör. 200); (3) PATCH ile dueDate/recurrence değişince eski anahtara bağlı durum kayıtları yetim kalır; taşıma ya da bilinçli karar olarak DECISIONS'a yazılmalı.
- [x] S1 canlıya kuruldu 2026-12-15 (48650f869cf9): doku'da birim testleri, duman + 4396 site denetimi, Playwright 171 geçti / 5 atlandı; migrate 0, API hata satırı 0. CiciByte profili 2026-12-16'da canlıda girildi (C Corp, US-DE, 2026-10-12, 10801201, EIN, yabancı sahiplik, Legalinc, agent yenileme 2027-10-12) ve kendi öğe: Stripe Atlas kredisi bitişi 2027-10-13. Takvim: Delaware 2027-03-01, Form 1120/5472 2027-04-15 (uzatma 2027-10-15; CP575A ile aynı), agent 2027-10-12.
- [ ] Şirket sayfası oturum kapalıyken girişe yönlendirmiyor, "Bir hata oluştu" gösteriyor (API 401); diğer sayfalardaki 401 davranışıyla eşitlenmeli.

Sonra (öncelik sırası kurucuyla belirlenecek): nakit olmayan kredi bakiyeleri (Stripe kredisi), Stripe/banka entegrasyonu (M9), kuruluş gideri ve ortaktan borç sihirbazı, çift ülke vergi notları ve SMMM dışa aktarma, muhasebeci portalı (M9).

Veri girişi (kurucunun 2026-12-15 onayıyla, var olan şirket hesabına):
- [x] Şirket profili (2026-12-15): adres 2810 N Church St STE 91955, Wilmington DE 19802; fatura profilinde yasal ad, adres, EIN, telefon. Ülke US, USD, hesap yılı Ocak zaten doğruydu
- [x] Hesap planı (2026-12-15): "Teknoloji girişimi" şablonu + 1010 Stripe Business account (OUSD), 1011 Stripe Payments balance, 2500 Due to shareholder, 3000 Common stock (share_capital), 6210 Organization and startup costs (defterde gider; vergide IRC 248 CPA'ya). Kart •••• 1249 ayrı hesap değil (1010'dan harcar). Wise ve ana banka açılınca eklenecek
- [ ] Stripe kredisi notu: Accrora'da şirket notu/kredi bakiyesi alanı yok; uyum takvimi ve nakit olmayan kredi özelliği gelince girilecek (2.500 USD, bitiş 2027-10-13)
- [ ] 500 USD Atlas ücreti: **bekliyor** (kimin ödediği doğrulanacak)
- [x] Sermaye kaydı (kurucu onayı 2026-12-15): yevmiye no 1, 2026-10-12, 1700 Intangible assets - contributed IP 90 / 3000 Common stock 90, kesinleşti; bilanço dengede (varlık 90 = özkaynak 90)
