# Muhasebe kuralları

Bu kurallar değişmezdir; her birinin testi olmalıdır. "Çekirdek" sütunu `packages/core` içinde uygulananları gösterir.
"Veritabanı" sütunundaki M2 kuralları `apps/api/drizzle/0004_ledger.sql` ve `0005_ledger_rules.sql` ile zorlanır; testleri
`apps/api/test/ledger-db.test.ts` (adları kural numarasıyla başlar), eşzamanlılık `ledger-concurrency.test.ts`, API `ledger-api.test.ts`.

| # | Kural | Çekirdek | Veritabanı |
|---|---|---|---|
| A1 | Tutarlar en küçük para biriminde tam sayıdır (`bigint`); kayan nokta kullanılmaz | M0 | M2 |
| A2 | Her para birimi kendi ondalık basamak sayısını taşır (USD 2, JPY 0, KWD 3; ISO 4217 etkin listesi, K125) | M0 | M2 |
| A3 | Farklı para birimleri toplanamaz | M0 | — |
| A4 | Yuvarlama açıkça ve tek yerde yapılır; paylaştırmada tek kuruş kaybolmaz | M0 | — |
| A5 | Yevmiye kaydında en az iki satır vardır | M0 | M2 |
| A6 | İşaret kuralı: borç pozitif, alacak negatif; sıfır tutarlı satır yoktur | M0 | M2 |
| A7 | Ana para birimindeki satır toplamı **tam olarak sıfırdır**. Tolerans yoktur; kur yuvarlama farkı ayrı bir satıra yazılır | M0 | M2 |
| A8 | Kesinleşmiş kayıt değiştirilemez ve silinemez; düzeltme ters kayıtla yapılır | M0 (ters kayıt) | M2 |
| A9 | Kayıt atomiktir: tüm satırlar veya hiçbiri | — | M2 |
| A10 | Kilitli döneme kayıt atılamaz; yeniden açma denetim kaydı bırakır | — | M2 |
| A11 | Aynı idempotency anahtarı ikinci kayıt üretmez | — | M2 |
| A12 | Geçmişi olan hesap silinemez, arşivlenir | — | M2 |
| A13 | Kaynak belge bağlantısı korunur | — | M2 (M3: gelir/gider belgesi kaynağı, belge-kayıt uyuşması zorunlu) |
| A14 | Dönem kârı hesaplanan değerdir, ona kayıt atılmaz. Geçmiş yılların kârı raporda dağıtılmamış kârlara eklenir; kapanış fişi MVP'de gerekmez | — | M3 (rapor: `reports.test.ts`) |
| A15 | Raporlar yalnız defterden üretilir; bilanço dengede değilse hata gösterilir | — | M3 (`reports.test.ts`) |
| A16 | Satış faturası ve alacak dekontu numarası yalnız kesinleştirmede (kesme) verilir; organizasyon ve seri başına boşluksuz, eşzamanlılıkta tekrarsızdır; taslağın numarası yoktur; numarayı kimse elle veremez | — | M4 |
| A17 | Kesilmiş fatura (satış, dekont, tedarikçi) ve satırları değiştirilemez ve silinemez (tablo sahibi dahil); onaya gönderilen taslak da donar; düzeltme iptal veya alacak dekontuyla yapılır | — | M4 |
| A18 | Faturanın muhasebe etkisi yalnız bağlı yevmiye kaydıdır (K38): satış alacak borç / gelir ve vergi satırları alacak; tahsilat kasa-banka borç / alacak alacak; tedarikçi faturası gider-varlık borç / borç alacak; ödeme borç borç / kasa-banka alacak. **Gelir (gider) iki kez yazılmaz.** Kayıt satırları belgeyle birebir aynıdır; bu kaynak türüyle belgesiz kayıt kesinleşmez; dönem kilidi, dört göz, idempotency ve kaynak bağı (A13) aynen geçerlidir | — | M4 |
| A19 | Bir faturaya uygulanan tahsilat/ödeme ve dekont toplamı fatura tutarını aşamaz (eşzamanlı işlemlerde de); kısmi ödeme serbesttir; taslak veya iptal edilmiş faturaya ve fatura tarihinden önceye uygulanamaz | — | M4 |
| A20 | Faturaya veya ödemeye bağlı kayıt genel yevmiyeden ters çevrilemez, kaynak bağı sökülemez; iptal ters kayıt + iptal kaydıyla yapılır ve kesindir (tersi alınamaz); tahsilatı veya dekontu olan fatura iptal edilemez | — | M4 |
| A21 | Fatura durumu ve vadesinin geçmesi hesaplanır, saklanmaz; ödeme iptali faturanın açık bakiyesini ve durumunu geri getirir; hiçbir belge kaydı silinmez | — | M4 |
| A22 | Alacak/borç yaşlandırma yalnız defterden üretilir; kontrol hesaplarının defter bakiyesiyle fark her zaman ayrı satırda gösterilir, gizlenmez | — | M4 (rapor) |
| A23 | Elle girilen vergi satırı kullanıcının seçtiği hesaba yazılan ayrı satırdır (kasa/banka, alacak, borç, kredi kartı, özkaynak olamaz); uyumluluk iddiası yoktur | — | M4 |
| A27 | Vergi tek kuralla hesaplanır (`packages/core/src/tax.ts`): satır başına, yarım yukarı, belgenin para biriminin en küçük biriminde; oran 0–100 arası en çok 4 basamaklı kesin ondalık; kayan nokta yok. Vergi hesabı yalnız vergi borcu/vergi varlığı hesabıdır | G3 | G3 (0033) |
| A28 | Vergi oranı sürümlü ve tarihlidir; sürüm yalnız eklenir, değişmez ve silinmez; oran silinmez, arşivlenir. Belge satırı kaydedildiği sürüme sabitlenir; yeni sürüm kesinleşmiş (ve taslak) belgeyi değiştirmez, eşzamanlılıkta da | — | G3 (0033) |
| A29 | Oranlı vergi her zaman görünürdür: hesaplanan tutar, oran ve matrah belgede ayrı vergi satırı olarak gösterilir; hiçbir vergi sessizce uygulanmaz | — | G3 |
| A30 | Kullanıcı vergi tutarını değiştirebilir; hesaplanan tutar saklanır ve fark "elle değiştirildi" olarak görünür; elle vergi satırı (A23) yanında çalışır | — | G3 (0033) |
| A31 | Vergili belgenin muhasebe etkisi tek yoldan (K38, A18): net gelir/gidere, vergi oranın vergi hesabına, brüt alacak/borç veya kasa/bankaya; satırları veritabanı belgeden üretir | — | G3 (0033) |
| A32 | Vergi özeti yalnız defterden üretilir (A15): oran ve dönem başına tahsil edilen / ödenen; vergi hesaplarının defter hareketi ve defterle fark her zaman gösterilir | — | G3 (rapor) |
| A33 | Belge kendi para biriminde olabilir, defter ana para biriminde kalır. Kur elle girilen kesin ondalıktır (1 belge birimi = kur × ana birim); ana para birimindeki belgede kur yoktur. Ana tutar tek kuralla çekirdekte hesaplanır (`packages/core/src/fx.ts`): satır başına, yarım yukarı (sıfırdan uzağa); veritabanı saklanan ana tutarın çevrimden en çok yarım birim uzak olduğunu denetler | G4 | G4 (0034) |
| A34 | Yabancı para faturasına uygulanan tahsilat/ödeme/dekont, faturadan ana tutar taşır: kısmi uygulama payı kadar, açık bakiyeyi kapatan kalanın tamamını; kapanmış faturanın kontrol hesabı ana para biriminde tam sıfırdır. Taşınan ile uygulamanın kendi ana tutarı arasındaki fark ayrı kur farkı satırıdır (A7) | G4 | G4 (0034) |
| A35 | Gerçekleşen kur farkı yalnız defter ayarlarında seçilen kur farkı hesabına (diğer gelir veya diğer gider) yazılır; hesap yoksa farklı kurlu uygulama reddedilir | — | G4 (0034) |
| A36 | Kur belgeye sabitlenir: taslakta değişebilir ve görünür biçimde yeniden çevrilir; kesinleşmiş belgenin kuru ve ana tutarları değişmez (tablo sahibi dahil); sonraki uygulamalar ve raporlar belgeyi yeniden çevirmez | — | G4 (0034) |
| A37 | Para birimli hesaba (yalnız kasa/banka ve kredi kartı) yalnız o para biriminde satır yazılır; ters kayıt işlem para birimi ve tutarıyla da aynadır. Gerçekleşmemiş kur farkı yalnız rapordur, kayda alınmaz | — | G4 (0034, rapor) |
| A38 | Ülke paketinin her öğesi resmî kaynağa bağlıdır (resmî alan adında https adresi, başlık, yayın bilgisi, yürürlük ve kontrol tarihi); kaynaksız, tarihsiz veya bozuk öğeli paketle API başlamaz. Kaynağı bulunamayan öğe pakete girmez, sürümün "bulunamadı" listesindedir | — | Ülke paketi (çekirdek doğrulayıcı) |
| A39 | Paket sürümlüdür; şirket yalnız açıkça kabul ettiği sürümü görür ve onunla benimser. Yeni sürüm kendiliğinden uygulanmaz: değişiklik listesiyle önerilir, kabul yalnız sahip/yönetici ile ve iyimser denetimle (`app.set_country_pack`); uygulama rolü paket sütunlarını yazamaz | — | Ülke paketi (0035) |
| A40 | Paket öğesi tarihli öneridir (geçerlilik başlangıcı ve bitişi). Benimseme şirketin kendi kaydını oluşturur: hesap aynı kodlu hesap varsa atlanır ve mevcut hesap değişmez; vergi oranı her zaman yeni bir orandır (öğenin yürürlük tarihli sürümüyle), mevcut oranlara sürüm eklenmez. Geçerliliği bitmiş öğe benimsenmez | — | Ülke paketi (API) |
| A41 | Benimseme kaydı (`country_pack_adoption`) yalnız eklenir, şirketin o an kabul ettiği sürümden olmalıdır (veritabanı denetler) ve kaynak adresini taşır; dışa aktarılır | — | Ülke paketi (0035) |
| A42 | Yabancı para faturasına kısmi uygulama (tutar < açık bakiye) faturanın ana para birimindeki kalanının tamamını taşıyamaz: işlem para biriminde kapanamayacak bakiye bırakacağından reddedilir; kalan tek seferde uygulanır (K194) | G4 | G4 (API, `fx.ts strandsForeignBalance`) |
| A43 | ABD paketinde satış vergisi önerisi yalnız eyalet düzeyindeki genel orandır ve yalnız oranı ve yürürlük tarihi resmî `.gov` kaynakta okunabilen eyalet için; yerel oranlar kapsam dışıdır ve ekranda yazılıdır. Öğe, kaynağının yürürlük tarihinden önce geçerli olamaz | — | ABD paketi (çekirdek doğrulayıcı) |
| A44 | Resmî zorunlu hesap planı olmayan ülkede hesap öğesi yalnız resmî bir form satırına dayanan kategori önerisidir ve böyle etiketlenir (ABD: Schedule C satırları, irs.gov) | — | ABD paketi |
| A45 | Paket metinleri uyumluluk iddiası taşımaz; bilgi öğesi (`info`) benimsenmez, kayıt oluşturmaz | — | ABD paketi (doğrulayıcı, API) |
| A46 | Banka ekstresi satırı defter kaydı değildir: aktarım hiçbir yevmiye kaydı oluşturmaz; satır yalnız eklenir, değişmez, silinmez; içe aktarmanın geri alınması satırı `undone` yapar (kalır). Satırdan kayıt yalnız kullanıcı onayıyla ve belge yolundan (K38) | — | M5 (0036) |
| A47 | Eşleşme: bir ekstre satırı ↔ bir veya daha çok kesinleşmiş defter satırı (ya da tersi; çoktan çoğa yok), aynı hesap; iki tarafın toplamı **hesap para biriminde** eşittir (para birimli hesapta defter satırının işlem tutarı, K184). Etkin eşleşmede her satır bir kez; eşleşme silinmez, kaldırılır | — | M5 (0036, ertelenmiş kısıt) |
| A48 | Ekstre tutarı kayan nokta olmadan, biçime göre (1.234,56 / 1,234.56) en küçük birime çevrilir; kesir basamağı para biriminin basamağını aşamaz (fazlası yalnız sıfırsa); biçim belirsizse sorulur, tahmin edilmez | M5 | — |
| A49 | Mutabakat farkı = ekstre kapanış bakiyesi (S) − defter bakiyesi (L). Açıklanamayan fark = S − L − U_s + U_l + U_ön − O (U_s: bankada olup tarihe kadar defterle eşleşmeyen ekstre satırları; U_l: ilk ekstre satırından sonra defterde olup bankaya düşmemiş satırlar; U_ön: ilk ekstre satırından önceki eşleşmemiş defter satırları; O: ekstre açılış bakiyesi). O bilinmiyorsa hesaplanmaz | M5 | — |
| A50 | Mutabakat kilidi hesap başına kilit tarihidir (K29 modeli): kilitli tarihe kadar ekstre tarafında eşleşme oluşturulamaz/kaldırılamaz, ekstre satırı eklenemez/geri alınamaz, bu hesaba satırı olan kayıt kesinleşemez. Kilit için açıklanamayan fark 0 ve tarihe kadarki her ekstre satırı eşleşmiş olmalı. Yalnız son kilit, gerekçeyle açılır; kilit kaydı silinmez | — | M5 (0036) |
| A51 | Uyum takvimi son tarihleri kurallardan hesaplanır, saklanmaz (K211). ABD C Corp: Form 1120 vergi yılı sonundan sonraki 4. ayın 15'i (30 Haziran'da biten ve 2026'dan önce başlayan yılda 3. ay, uzatma 7 ay); Form 7004 uzatması 6 ay; tarih hafta sonu veya resmî tatile (federal tatiller ve DC Emancipation Day, gözlenen günleriyle) düşerse sonraki iş günü. Form 5472 yabancı sahiplikte 1120 ile aynı tarih. Delaware franchise vergisi raporu her yıl 1 Mart, kuruluşun ertesi yılından; kaydırılmaz. Registered agent yenilemesi girilen tarihten yıllık (29 Şubat → 28 Şubat) | — | S1 (0037) |
| A52 | Kuruluştan önce biten vergi yılı için son tarih üretilmez; kuralı olmayan tür veya ülke için tahmin üretilmez, neden söylenir. Her kural öğesi resmî kaynak adresi (irs.gov, delaware.gov) ve iki dilli not taşır. Takvim beyan hazırlamaz, göndermez, tutar hesaplamaz | — | S1 (0037) |
| A53 | Şirket profili: ABD şirketinde vergi kimliği EIN `NN-NNNNNNN` (dokuz rakam biçimlenir), kuruluş yeri şirketin ülkesinde ve bilinen eyalet; yazma yalnız sahip/yönetici (API ve RLS); denetim kaydına değer değil alan adları | — | S1 (0037) |
| A54 | Öğe durumu (açık, tamamlandı, uygulanmaz) yalnız takvimde gerçekten bulunan öğeye yazılır; tamamlandıysa tarih zorunlu (veritabanı kısıtı); yeniden açılabilir, silinmez; kullanıcı öğesi arşivlenir, silinmez. Yazma sahip/yönetici/muhasebeci (API ve RLS); her değişiklik denetim kaydına. "Gecikmiş" = açık ve son tarih şirketin saat dilimindeki bugünden önce | — | S1 (0037) |
| A55 | Delaware franchise vergisi tahmini (K212) iki yöntemle hesaplanır ve düşük olan gösterilir: Authorized Shares (≤5.000 hisse 175; ≤10.000 250; sonraki her 10.000 veya kesri +85) ve Assumed Par Value Capital (varsayılan nominal = toplam brüt varlık / çıkarılmış hisse, 6 basamak, yarısı yukarı; nominali bundan düşük hisseler varsayılan nominalle, diğerleri kendi nominaliyle; 1.000.000 USD'yi aşan sermaye sonraki milyona yuvarlanıp milyon başına 400, altı oransal; en az 400). İkisinde de en çok 200.000. Kesin ondalık (kayan nokta yok); geçersiz girdi nedeniyle reddedilir; nominalsiz hissede ikinci yöntem yok. Kaydedilmez, gönderilmez | — | S1 |
| A56 | ABD paketi 2026.12.2 hesap önerileri şirket türüne göre form gruplarıdır: C Corp → Form 1120 (2025) sayfa 1 gelir/gider satırları (hesaplanan 1c, 3, 11, 25, 27–31 ve ödeme satırları yok) ve Schedule L bilanço satırları (toplam 15, 28 yok; 2b, 10b, 11b, 13b, 27 ters hesap); bireysel işletme → Schedule C. Her hesap öğesi tam olarak bir gruba girer (doğrulayıcı). Eski sürümü kabul etmiş şirket sessizce taşınmaz (K190) | — | S1 |
| A24 | Kesilmiş satış faturası ve dekontun satıcı ve alıcı bilgileri kesim anında belgeye sabitlenir; sonradan profil veya kişi değişse de belge (PDF) değişmez | — | M4 (0016) |
| A25 | Belgeye (fatura, ödeme, iptal, M3 belgesi) bağlı kaydın başlığı ve satırları yalnız belgeden üretilir; genel yevmiyeden düzenlenemez ve silinemez | — | M4 (0016) |
| A26 | Fatura iptali, faturaya uygulanmış kayıtların ve onların iptallerinin en son tarihinden önce olamaz | — | M4 (0016) |

A14 bir varsayımdır ve muhasebe incelemesinde doğrulanmalıdır.

İçe aktarmanın geri alınması (K136) A12'ye uyar: içe aktarılan hesap yalnız hiç kullanılmadıysa silinir, satırı veya bağı varsa
arşivlenir; test `import.test.ts` "undo: …".

M4 kuralları `apps/api/drizzle/0015_invoicing_rules.sql` ve `0016_review_fixes_m4.sql` ile zorlanır. Testler (adları kural numarasıyla başlar):

| Kural | Test |
|---|---|
| A16 | `invoicing-db.test.ts` "A16 …" (iki test), `invoicing-concurrency.test.ts` "issuing two invoices at once" ve "issuing while the period is being locked" (RC, RR, SERIALIZABLE), `invoicing-api.test.ts` kabul testi |
| A17 | `invoicing-db.test.ts` "A17 …" (dört test: tablo sahibi dahil donma, onaydan sonra düzenleme, kimlik ve kaynak alanları, kesinleşmiş kayda bağlama), `invoicing-api.test.ts` "with approval required" |
| A18 | `invoicing-api.test.ts` "issue → partial receipt → final receipt" (**kabul: gelir bir kez**), `invoicing-db.test.ts` "A18 …" (sekiz test: satış ve borç tarafı, satır uyuşmazlığı, sahte kaynak, hesap türleri, dönem kilidi ve dört göz, RLS), "an invoice or payment entry cannot be … edited there" |
| A19 | `invoicing-db.test.ts` "A19 …" (dört test), `invoicing-concurrency.test.ts` "two receipts …" ve "a credit note and a receipt at once", `invoicing-api.test.ts` "over-allocation is refused", "a credit note … cannot exceed" |
| A20 | `invoicing-db.test.ts` "A20 …" (dört test, onay bekleyen yol dahil), `invoicing-concurrency.test.ts` "voiding the same payment twice", "voiding an invoice while a receipt is posted", `invoicing-api.test.ts` "cannot be reversed from the general journal" |
| A21 | `invoicing-db.test.ts` "A21 …", `invoicing-api.test.ts` "overdue is computed", "voiding a payment restores the state" |
| A22 | `invoicing-api.test.ts` "A22 …" (elle hesaplanmış kovalar, defterle fark satırı, CSV) |
| A23 | `invoicing-db.test.ts` "A23 …", `invoicing-api.test.ts` kabul testi (vergi satırı) |
| A24 | `invoicing-review.test.ts` "1) …" (PDF metni çıkarılarak; tablo sahibine karşı donma) |
| A25 | `invoicing-review.test.ts` "3) …" ve "4) …", `invoicing-db.test.ts` "A18 lines must mirror …", `bookkeeping-api.test.ts` "a document entry cannot be edited or deleted through the journal API", `bookkeeping-db.test.ts` |
| A26 | `invoicing-review.test.ts` "5) …" (satış ve tedarikçi; API ve doğrudan veritabanı yolu; yaşlandırma hiçbir tarihte negatif değil) |
| K66 (damga) | `invoicing-review.test.ts` "2) …" (İPTAL EDİLDİ / VOID PENDING / VOID, PDF metni çıkarılarak) |

Normal bakiye: varlık ve gider borç; borç, özkaynak ve gelir alacak. Ters (contra) hesapta tersidir; veritabanında
`account.normal_balance` türden ve `is_contra`dan hesaplanan sütundur.

Veritabanında ek olarak (M2): kayıt organizasyonun ana para biriminde olmalı (K6, bileşik yabancı anahtar); satır yalnız aynı
kiracının hesabına ve kaydına bağlanır; dönem kârı (`current_earnings`) hesabına kayıt atılmaz (A14'ün veritabanı tarafı);
açılış bakiyesi yalnız bilanço hesaplarına yazılır; onay zorunluysa kaydı oluşturan, gönderen veya düzenleyen onaylayamaz (K35);
geçmişi olan hesabın türü ve alt türü değişmez; arşivli hesaba yalnız orijinalin aynası olan ters kayıt yazılabilir (K36);
saklanan tutar işaretli 64 bit en küçük birimdir, kayıt tarihi 1900–2200 aralığındadır (K37).

G3 kuralları `apps/api/drizzle/0033_tax_rates.sql` ile zorlanır. Testler (adları kural numarasıyla başlar):

| Kural | Test |
|---|---|
| A27 | `packages/core/test/tax.test.ts` (elle hesaplanmış USD/TRY/JPY/KWD, satır başına, dahil fiyat, büyük tutar, oran biçimi), `tax-api.test.ts` "A27 …" (kesin ondalık, vergi hesabı türü, roller) |
| A28 | `tax-api.test.ts` "A28 …" (yeni sürüm sonrası kesinleşmiş ve taslak belge, sürüm sırası, değişmezlik tablo sahibine karşı, arşiv), `tax-concurrency.test.ts` (iki gerçek bağlantı; RC, RR, SER: kesinleştirme sırasında sürüm, aynı tarihe iki sürüm, arşiv ile satır yazımı) |
| A29–A31 | `tax-api.test.ts` "A29–A31 …" (satır başına görünür vergi ve kayıt bölünmesi, geçersiz kılma, elle satır yanında, tedarikçi faturası, dahil/hariç belge, JPY ve KWD) |
| A32 | `tax-api.test.ts` "A32 …" (iptal, dönem dışı, taslak, elle satır; mizanla eşitlik; CSV K43) |

G4 kuralları `apps/api/drizzle/0034_multi_currency.sql` ile zorlanır. Testler (adları kural numarasıyla başlar):

| Kural | Test |
|---|---|
| A33 | `packages/core/test/fx.test.ts` (elle hesaplanmış USD/TRY/JPY/KWD, yarım yukarı ve negatif, kur biçimi), `fx-api.test.ts` "A33 …" (satır başına çevrim, kur doğrulaması, veritabanı sınır denetimi, gelir/gider belgesi) |
| A34 | `fx.test.ts` "A34 …", `fx-api.test.ts` "A34 …" (kazanç, kayıp, kısmi + kapanış, dekont, iptal aynası, eskimiş taşıma 409 ve yeniden gönderme) |
| A35 | `fx-api.test.ts` "A35 …" ve "without an exchange difference account …" |
| A36 | `fx-api.test.ts` "A36 …" (taslakta yeniden çevrim, kesinleşmiş belge tablo sahibine karşı) |
| A37 | `fx-api.test.ts` "A37 …" (para birimli hesap, elle yevmiye reddi, değişmez para birimi; gerçekleşmemiş kur farkı raporu kayıt atmaz) |

Ülke paketi kuralları `packages/core/src/country-pack.ts` (doğrulayıcı) ve `apps/api/drizzle/0035_country_pack.sql` ile zorlanır:

| Kural | Test |
|---|---|
| A38 | `packages/core/test/country-pack.test.ts` "A38 …" (yayındaki paketler geçerli; kaynaksız öğe, bilinmeyen kaynak, resmî olmayan/benzer alan adı, http, başlıksız, tarihsiz, gelecekte kontrol, yinelenen kimlik, kayan oran, bozuk alt tür reddedilir), `country-pack.test.ts` "K191 …" (kaynaksız öğeli paketle API başlamaz) |
| A39 | `country-pack.test.ts` (çekirdek) "A39 …", API "K188 …" ve "K190 …" (sürüm 1'deki şirket sürüm 1'i görür, sürüm 2 ile benimseme 409, açık kabul, çakışma, uygulama rolü ve yetkisiz çağrı reddi) |
| A40 | çekirdek "A40 …", API "K189 …" (aynı kodlu hesap atlanır ve değişmez, mevcut orana sürüm eklenmez, oran öğenin yürürlük tarihiyle) |
| A41 | API "K189 …" (değişmez kayıt, kabul edilmemiş sürümle kayıt reddi, dışa aktarma, kiracı yalıtımı) |
| A42 | `packages/core/test/fx.test.ts` "K194 …", `fx-remainder.test.ts` (JPY @0.001: kalanı taşıyan kısmi tahsilat ve dekont 409, tam tahsilat kapanır, olağan kısmi tahsilat sürer) |
| A43 | `packages/core/test/country-pack-us.test.ts` "A43 …" (yalnız .gov kaynak, eyalet başına tek oran, yerel oran kapsam notu, öğe kaynaktan önce geçerli olamaz, tarihsiz eyalet öneri değil), API `country-pack-us.test.ts` "K195 …", "K196–K198 …" |
| A44 | `country-pack-us.test.ts` (çekirdek) "A44 …" (her hesap öğesi IRS form satırı notu ve irs.gov kaynağı taşır; resmî hesap planı yokluğu listelenir), API "IRS form line category accounts …" |
| A45 | çekirdek "A45 …" (iki paketin bütün metinlerinde iddia yok; doğrulayıcı iddialı etiket/kapsam notunu, boş metni, metinsiz bilgi öğesini reddeder), API "information items … are not adoptable" |

Banka mutabakatı kuralları (M5) `packages/core/src/bank.ts` ve `apps/api/drizzle/0036_bank_reconciliation.sql` ile zorlanır:

| Kural | Test |
|---|---|
| A46 | `apps/api/test/bank.test.ts` "statement lines are not ledger entries …", "split match … refuses unequal totals too" (sahip rolüyle bile güncelleme/silme reddi), "an import with matched lines cannot be undone …" |
| A47 | `bank.test.ts` "a match needs equal totals …", "split match …", "the statement is in the account currency …" |
| A48 | `packages/core/test/bank.test.ts` (TR/EN biçim, yanlış ayırıcı reddi, işaretler, algılama), API "an ambiguous date or number format is asked, never guessed …" |
| A49 | çekirdek "reconciliation difference, worked by hand", API "difference = statement closing − ledger balance …" |
| A50 | `bank.test.ts` "lock: …", "inside a locked reconciliation …" (API ve veritabanı), "unlock: …" |
| A51 | `packages/core/test/compliance.test.ts` "A51 …" (2027 tatilleri elle, 2023-04-18 ve 2028-04-18 kaydırması, Haziran istisnası, Nisan mali yılı → 2028-01-18, Delaware 1 Mart, 29 Şubat); API "A54 a Delaware C corp …" |
| A52 | çekirdek "A52 …" (kuruluş öncesi yok, desteklenmeyen tür/ülke, kaynak ve sıra, pencere sınırı); API "unsupported company …" |
| A53 | çekirdek "A53 EIN …"; API "A53 company profile" (rol, biçim, eyalet, denetim kaydında değer yok, kiracı yalıtımı, RLS) |
| A54 | API "status: …", "custom items: …", "database: …" (takvimde olmayan anahtar 404, tarih kısıtı, silme yetkisi yok, RLS) |
| A55 | `packages/core/test/franchise-tax.test.ts` "A55 …" (sayfa örnekleri 335, 1.015, 1.600; CiciByte 85.165 / 400; tavan, taban, geçersiz girdi); E2E `company-us.spec.ts` |
| A56 | `packages/core/test/country-pack-us.test.ts` "A56 …"; API `country-pack-us.test.ts` "K212 …" (gruplar, şirket türü, benimseme, eski sürümde kalma ve güncelleme farkı); E2E `company-us.spec.ts` |

Elle hesaplanmış örnek (A49): ekstre açılışı O = 1.000,00. Defter: açılış 1.000,00 (31.10, ilk ekstre satırından önce,
eşleşmemiş → U_ön = 1.000,00), tahsilat 500,00 (03.11, 04.11'deki ekstre satırıyla eşleşti), çek −200,00 (28.11, bankaya
düşmedi → U_l = −200,00). Ekstre: +500,00 (eşleşti), masraf −15,00 (30.11, defterde yok → U_s = −15,00), kapanış
S = 1.485,00. Defter bakiyesi L = 1.300,00; fark S − L = 185,00; açıklanamayan = 185,00 − (−15,00) + (−200,00) + 1.000,00 −
1.000,00 = 0,00. Masraf satırından kayıt oluşturulup eşleşince L = 1.285,00, fark 200,00 (yalnız çek), açıklanamayan 0,00 ve
tarihe kadar eşleşmemiş ekstre satırı kalmadığı için kilit açılır. Aynı masraf iki kez aktarılırsa (U_s = −30,00) açıklanamayan
fark 15,00 kalır: mükerrer satır mutabakatta görünür.

