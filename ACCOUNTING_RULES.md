# Muhasebe kuralları

Bu kurallar değişmezdir; her birinin testi olmalıdır. "Çekirdek" sütunu `packages/core` içinde uygulananları gösterir.
"Veritabanı" sütunundaki M2 kuralları `apps/api/drizzle/0004_ledger.sql` ve `0005_ledger_rules.sql` ile zorlanır; testleri
`apps/api/test/ledger-db.test.ts` (adları kural numarasıyla başlar), eşzamanlılık `ledger-concurrency.test.ts`, API `ledger-api.test.ts`.

| # | Kural | Çekirdek | Veritabanı |
|---|---|---|---|
| A1 | Tutarlar en küçük para biriminde tam sayıdır (`bigint`); kayan nokta kullanılmaz | M0 | M2 |
| A2 | Her para birimi kendi ondalık basamak sayısını taşır (USD 2, JPY 0, KWD 3) | M0 | M2 |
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

A14 bir varsayımdır ve muhasebe incelemesinde doğrulanmalıdır.

Normal bakiye: varlık ve gider borç; borç, özkaynak ve gelir alacak. Ters (contra) hesapta tersidir; veritabanında
`account.normal_balance` türden ve `is_contra`dan hesaplanan sütundur.

Veritabanında ek olarak (M2): kayıt organizasyonun ana para biriminde olmalı (K6, bileşik yabancı anahtar); satır yalnız aynı
kiracının hesabına ve kaydına bağlanır; dönem kârı (`current_earnings`) hesabına kayıt atılmaz (A14'ün veritabanı tarafı);
açılış bakiyesi yalnız bilanço hesaplarına yazılır; onay zorunluysa kaydı oluşturan, gönderen veya düzenleyen onaylayamaz (K35);
geçmişi olan hesabın türü ve alt türü değişmez; arşivli hesaba yalnız orijinalin aynası olan ters kayıt yazılabilir (K36);
saklanan tutar işaretli 64 bit en küçük birimdir, kayıt tarihi 1900–2200 aralığındadır (K37).
