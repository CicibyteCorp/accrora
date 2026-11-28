# Karar kayıtları

"Onaylı": kurucu seçti. "Varsayım": geliştirici seçti, geri alınabilir, itiraz edilebilir.

| # | Tarih | Karar | Durum | Gerekçe / seçenekler |
|---|---|---|---|---|
| K1 | 2026-11-28 | Ürün adı **Accrora** | Onaylı | Calcora reddedildi: .com 2003'ten beri dolu, mağazalarda aynı adlı uygulamalar. Accrora için .com/.app RDAP'ta kayıtsız. Benzer tescil: ACCORA (tıbbi yatak). Resmî marka taraması yapılmadı |
| K2 | 2026-11-28 | Next.js + Tauri 2 + Expo, hepsi TypeScript | Onaylı | Diğer: Tauri her yerde; Flutter tek kod |
| K3 | 2026-11-28 | Üretim `cicibytetechnology`, geliştirme ve yedek `doku` | Onaylı | Diğer: her şey doku'da; yeni sunucu |
| K4 | 2026-11-28 | Ülkeden bağımsız çekirdek, TR+EN arayüz, Stripe; Türkiye paketi sonra | Onaylı | Diğer: önce Türkiye; önce ABD |
| K5 | 2026-11-28 | Yapay zekâ en son aşama (fiş okuma dahil) | Onaylı | Kurucu talimatı |
| K6 | 2026-11-28 | MVP'de organizasyon başına tek para birimi; veri modeli çoklu paraya hazır | Varsayım | PROJECT.md §2 MVP'ye koyuyor, §18 kabul koşullarında yok. M9'a alındı |
| K7 | 2026-11-28 | Faturalama hesabı organizasyonun üstünde | Varsayım | Planlar organizasyon sayısını sınırlıyor |
| K8 | 2026-11-28 | Para `bigint` en küçük birim; kur `NUMERIC` | Varsayım | PROJECT.md iki seçenek bırakmıştı |
| K9 | 2026-11-28 | PostgreSQL RLS zorunlu | Varsayım | "Mümkünse" yerine kesin kural |
| K10 | 2026-11-28 | Denge toleransı yok | Varsayım | ACCOUNTING_RULES A7 |
| K11 | 2026-11-28 | Depo `CicibyteCorp/accrora`, gizli | Varsayım | Şirket kuruluşu altında |
| K12 | 2026-11-28 | API ayrı Fastify servisi, Drizzle, Better Auth | Varsayım | Üç istemci tek API ister |
| K13 | 2026-11-28 | GitHub Actions yok; testler sunucuda | Onaylı (önceki projelerden süregelen talimat) | |
| K14 | 2026-11-28 | Üretim **`doku`** (K3'ün üretim kısmının yerini alır) | Onaylı (`doku` veya `doku2` serbest) | `doku` seçildi: 297 GB boş, 31 GB RAM. `doku2` diski %96 dolu ve emekliye ayrılıyor |
| K15 | 2026-11-28 | Geliştirme, `doku` üzerinde çalışan ajanla sürer | Onaylı | Laptopta iş yürütülmez |
| K16 | 2026-11-28 | TypeScript **6.0.3** (7.x değil) | Varsayım | npm `latest` 7.0.2 Go ile yeniden yazılmış derleyici; Next.js tip denetimi TypeScript'in JS API'sini kullanıyor. 7'ye geçiş Next.js desteği netleşince |
| K17 | 2026-11-28 | Sunucu kodu derleme adımı olmadan Node 24 tip ayıklamasıyla çalışır (`node src/server.ts`) | Varsayım | `packages/core` ile aynı düzen; yalnız silinebilir TS sözdizimi (`erasableSyntaxOnly`) |
| K18 | 2026-11-28 | pnpm 10.x'te kalındı (10.34.9) | Varsayım | npm `latest` 12.x; iki ana sürüm atlama kilit dosyası biçimini değiştirebilir, ayrı iş |
| K19 | 2026-11-28 | Web, API'ye `/api` yeniden yazımıyla aynı kökenden ulaşır | Varsayım | CORS ve üçüncü taraf çerezi gerekmez; mobil/masaüstü API'ye doğrudan gider |
| K20 | 2026-11-28 | Kimlik: **Better Auth 1.7.28** yalnız kimlik için (e-posta+parola, e-posta doğrulama, oturum, oturum iptali, hız sınırı, `twoFactor` eklentisiyle TOTP/yedek kod). Organizasyon/üyelik/rol/davet **Better Auth organization eklentisiyle değil**, kendi modülümüzle | Varsayım | Belgelerden doğrulandı (2026-11-28): `twoFactor` eklentisi TOTP, OTP, yedek kod; `listSessions`/`revokeSession`/`revokeOtherSessions`/`revokeSessions`; yerleşik hız sınırı (bellek/veritabanı). Organization eklentisi var ama faturalama hesabı gibi üst varlık yok, sorguları kiracı bağlamı (RLS) olmadan çalışır ve kendi rol/denetim akışını getirir. K7 ve K9 ile uyum için kendi tablolarımız |
| K21 | 2026-11-28 | Veritabanı rolleri: `accrora_owner` (tablo sahibi, yalnız migrasyon), `accrora_app` (uygulama; NOSUPERUSER, NOBYPASSRLS, tablo sahibi değil, sahibin üyesi değil). Kiracı bağlamı işlem içinde `set_config('app.user_id'/'app.tenant_id', …, true)`. Kiracısız işlemler (organizasyon kurma, davet kabulü) `SECURITY DEFINER` fonksiyonlarla, `search_path` sabit | Varsayım | K9'un uygulaması. Uygulama rolünün yetkileri sütun düzeyinde (ör. `organization.billing_account_id` değiştirilemez); denetim kaydı yalnız eklenir (sahibe karşı da tetikleyici) |
| K22 | 2026-11-28 | PostgreSQL **18.7** (`postgres:18.7-alpine`), konteyner `accrora-pg`, ağ `accrora-net`, port dışa açık değil | Varsayım | Güncel kararlı ana sürüm. Hazırlık ortamında yalnız gerekiyorsa 127.0.0.1/Tailscale'e bağlanır |
| K23 | 2026-11-28 | Migrasyonlar: şema `apps/api/src/db/schema.ts` (Drizzle) → `drizzle-kit generate` ile SQL; RLS/rol/fonksiyonlar elle yazılmış özel migrasyon (`0001_rls.sql`). Uygulama `src/db/migrate.ts` ile sahip rolle uygular | Varsayım | Her şema değişikliği gözden geçirilebilir SQL dosyasıdır (PROJECT.md §12) |
| K24 | 2026-11-28 | E-posta gönderimi henüz bağlı değil: testte bellek içi kutu, sunucuda gönderim kapalı (içerik günlüğe yazılmaz) | Varsayım | Gerçek e-posta göndermek kurucu onayı ister; SMTP (BillionMail) bağdaştırıcısı ve kimlik bilgisi bekliyor |
| K25 | 2026-11-28 | Hazırlık ortamı: tek konteyner `accrora-staging` (API 127.0.0.1:8061 + web), yalnız Tailscale adresine `100.83.19.28:8062`; veritabanı `accrora_staging`; `TRUST_PROXY` yok | Varsayım | 8060/8061 üretime ayrıldı. Elle başlatılır (`infra/staging/up.sh`), sürekli açık bırakılmadı |
| K26 | 2026-11-28 | `remote-test.sh` hedefi yalnız `~/accrora/ci/<ad>` (varsayılan `test`); ci kökü, depo ve sembolik bağ reddedilir | Varsayım | Betik hedefi her koşuda siler; hazırlık kopyası (`ci/staging`) test koşusundan etkilenmez |
| K27 | 2026-11-28 | Bir kullanıcı organizasyon kurarken sahip olduğu (en eski) faturalama hesabı kullanılır; eşzamanlı kurulumlar kullanıcıya özel işlem kilidiyle sıraya girer. Benzersiz kısıt konmadı | Varsayım | K7 ile uyum; ileride bir kullanıcının birden fazla faturalama hesabı (ör. muhasebeci) gerekebilir, kısıt bunu kapatırdı |
| K28 | 2026-11-28 | Desteklenen para birimleri tek kaynaktan: `packages/core` `supportedCurrencies`; API sözleşmesi ve veritabanı CHECK kısıtı bundan üretilir | Varsayım | Çekirdeğe para birimi eklemek yeni bir migrasyon gerektirir (kayma testi yakalar) |
| K29 | 2026-11-28 | Dönem kilidi **kilit tarihi** modeliyle (kiracı başına `locked_through`); ayrı mali dönem tablosu yok | Varsayım | Basit ve kesin: tarih ≤ kilit ise kesinleştirme yok. Geri alma gerekçe ister ve veritabanı tetikleyicisi denetim kaydı yazar. Mali yıl/dönem raporları M3'te |
| K30 | 2026-11-28 | Onay isteğe bağlı (`require_approval`); onaylayıcı sahip/yönetici ve kaydın yazarından farklı | Varsayım | Görevler ayrılığı. Onay zorunluyken ters kayıt da onaya düşer |
| K31 | 2026-11-28 | Denge ve en az iki satır yalnız **ertelenmiş kısıt tetikleyicisinde** (işlem sonu) denetlenir; kesinleştirme tetikleyicisi dönem kilidi, hesap durumu, ters kayıt aynası ve açılış kurallarını hemen denetler | Varsayım | API önce `packages/core` ile doğrular (iyi hata iletisi); veritabanı son sözdür. `SET CONSTRAINTS ALL IMMEDIATE` ile de çalışır (test) |
| K32 | 2026-11-28 | Kesinleştirme kiracının `ledger_settings` satırını günceller (kayıt numarası sayacı): kiracı içinde kesinleştirmeler sıraya girer, numaralar boşluksuzdur, kilit değişikliğiyle yarış olmaz | Varsayım | Küçük işletme hacminde darboğaz değil; gerekirse sayaç ayrılabilir |
| K33 | 2026-11-28 | Sıkı yalıtımda (RR/SERIALIZABLE) tutarlılık, tetikleyicilerin ortak bir satırı güncellemesiyle (serileştirme hatası) sağlanır; API 40001'i 409 `concurrent_change` olarak döner, yeniden deneme istemcide | Varsayım | Uygulama bugün READ COMMITTED kullanır |
| K34 | 2026-11-28 | Hesap planı şablonları ve alt tür listesi `packages/core`'da; veritabanı CHECK kısıtı aynı listeden üretilir (kayma testi) | Varsayım | Ülkeye özgü (Tek Düzen) şablonlar M9 |
| K35 | 2026-11-28 | **Dört göz:** onay zorunluyken onaylayan kişi kaydı oluşturan, onaya gönderen veya içeriğini (başlık ya da satır) değiştiren hiç kimse olamaz. Katkıda bulunanlar veritabanında `journal_entry.contributors` sütununda, kayıt ve satır tetikleyicilerince tutulur; uygulama bu sütunu yazamaz | Varsayım (inceleme bulgusu, K30'u sıkılaştırır) | **Tek yöneticili organizasyon:** onaylayabilecek tek kişi (sahip/yönetici) aynı zamanda yazar veya düzenleyense kayıt onaylanamaz. Böyle bir organizasyonda ya ikinci bir sahip/yönetici eklenir ya da onay zorunluluğu kapatılır (varsayılan kapalı). Veritabanı istisna tanımaz |
| K36 | 2026-11-28 | **Arşivli hesapta ters kayıt serbest.** Ters kayıt bir düzeltmedir; arşivleme düzeltmeyi engellemez. Satır tetikleyicisi arşivli hesabı yalnız `entry_type = 'reversal'` taslağında kabul eder; kesinleştirmede satırların orijinalin tam aynası olması zorlanır (taslak sonradan düzenlenip ayna olmaktan çıkarsa kesinleşmez). Arşivli hesaba normal kayıt yasak kalır | Onaylı (koordinatör/inceleme, 2026-11-28) | **Bilinçli sonuç:** ters kayıt arşivli bir hesapta bakiye oluşturabilir veya değiştirebilir. Raporlar bakiyesi olan arşivli hesapları göstermek zorundadır (ROADMAP M3) |
| K37 | 2026-11-28 | Sınırlar: saklanan tutar işaretli 64 bit en küçük birim (`parseMoney` `OUT_OF_RANGE`; sözleşmede tam kısım en çok 15 hane); toplam ve bakiyeler sınırsız (veritabanında `numeric` toplam, JS `bigint`, yanıtta sınırsız ondalık metin). Kayıt ve kilit tarihi 1900-01-01 – 2200-12-31 (çekirdek, sözleşme, CHECK). Aynı idempotency anahtarı ve aynı gövdeyle tekrarlanan istek ilk kaydın aynı gövdesini **200** ile döner (oluşturma 201'di); ters kayıtta özet, ters çevrilen kaydı da içerir | Varsayım | 15 hane, en çok basamaklı para birimiyle (KWD, 3) bile 64 bite sığar. 200, yeniden oynatmayı istemciye belli eder; gövde birebir aynıdır |

## Açık kararlar

- Yedeğin ikinci konumu: üretim `doku`'ya geçtiği için yedek aynı makinede kalamaz (`dl380`/PBS çevrimdışıydı)

- `accrora.com` / `accrora.app` satın alınması (ücretli; kurucu yapar)
- Apple Developer hesabı ve macOS derleme yolu (M7)
- Gerçek veri için ayrı üretim sunucusu (M8)
- Plan adları ve fiyatlar
- E-posta gönderimi: BillionMail SMTP kimlik bilgisi ve gönderen adresi (gerçek e-posta göndermek onay ister)
- Üretimde `/api` yönlendirmesi: Accrora'ya ait Cloudflare Tunnel ingress kuralıyla (yol tabanlı) — tünel/DNS kurucu onayı ister
