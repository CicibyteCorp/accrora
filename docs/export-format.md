# Accrora dışa aktarma biçimi (sürüm 1)

Kararlar: DECISIONS K121–K123, K152 (logo). Kod: `apps/api/src/export.ts`, `apps/api/src/zip.ts`. Testler: `apps/api/test/export.test.ts`.
Bu biçim ileride içe aktarma ve Google Drive yedeği tarafından okunacaktır; **sürüm 1 içinde yalnız geriye uyumlu
eklemeler** yapılır (yeni tablo listenin sonuna, yeni sütun tablonun sonuna, yeni manifest alanı). Sütun silme, yeniden
adlandırma, tür veya anlam değişikliği `formatVersion` artırır. Okuyucular bilmedikleri alanları ve tabloları yok saymalıdır.

## Arşiv

Tek ZIP, organizasyon başına. Dosya adı: `accrora-export-<org kimliğinin ilk 8 karakteri>-<YYYYMMDDTHHMMSSZ>.zip`.

| Yol | İçerik | Sıkıştırma |
|---|---|---|
| `csv/<tablo>.csv` | Tablo başına bir CSV, aşağıdaki sırayla | DEFLATE |
| `data.json` | Bütün tabloların tam JSON'u | DEFLATE |
| `attachments/<ek kimliği>-<temizlenmiş ad>` | Temiz taranmış belge/fatura ekleri, bayt bayt | STORE |
| `logo/<temizlenmiş organizasyon adı>.<png\|jpg\|webp>` | Görünür şirket logosu (varsa, temiz taranmışsa), bayt bayt (K152) | STORE |
| `manifest.json` | Üst veri ve her dosyanın SHA-256'sı; **son giriş** | STORE |

- ZIP: adlar UTF-8 (genel amaçlı bayrak 11), ZIP64 yok (arşiv < 4 GiB; sunucu sınırı `maxBytes`, varsayılan 2 GiB).
- Giriş adları: göreli, `/` ayraçlı; boş, `.` veya `..` bölümü, baştaki `/`, `\`, `:` ve denetim/yön karakteri yoktur.
  Logo adı ek adıyla aynı kuralla temizlenir (`safeEntryName`; boşsa `file`).
  Ek adı `<uuid>-<ad>`: ad Unicode NFC, `\ / : * ? " < > |` → `_`, baştaki nokta/boşluk atılır, en çok 120 karakter.

## Tablolar (sıra sözleşmedir)

`public.organization` (yalnız bu organizasyonun satırı), `public.membership`, `app.export_grant`, `public.ledger_settings`,
`public.account`, `public.contact`, `public.journal_entry`, `public.journal_line`, `public.ledger_document`,
`public.invoice_profile`, `public.invoice`, `public.invoice_line`, `public.payment`, `public.document_void`,
`public.attachment`, `public.audit_log`, `public.tax_rate`, `public.tax_rate_version` (G3, K178),
`public.country_pack_adoption` (ülke paketi, K192: benimsenen öğe, paket ve sürüm, hedef hesap/oran kimliği, kaynak adresi),
`public.bank_statement_line`, `public.bank_match`, `public.bank_match_item`, `public.bank_reconciliation` (M5, K207: ekstre
satırları, eşleşmeler ve mutabakat kilitleri; yalnız sahibin dışa aktarımında dolu, muhasebecininkinde 0 kayıt ve `manifest.omitted`).

- `public.account` ve `public.contact` 0024'ten beri `import_batch_id` sütununu taşır (içe aktarma partisi, K134; elle
  girilen kayıtta boş). `app.import_batch` dışa aktarılmaz (dosya özeti, sayılar ve kısa ömürlü önizleme verisi).
- Sütunlar veritabanındaki sırayla, adları veritabanı adlarıdır; türleri `manifest.tables[t].columns[].type`
  (PostgreSQL `format_type`). Satırlar birincil anahtara göre sıralıdır.
- `public.audit_log`: `ip_address` ve `user_agent` sütunları **yoktur**; yalnız sahibin dışa aktarımında doludur
  (muhasebecininkinde 0 kayıt ve `manifest.omitted["public.audit_log"] = "role"`).
- Dışa aktarılmayan kiracı tabloları ve gerekçesi: K122 (`EXCLUDED_TENANT_TABLES`).
- G4 (0034, K180) eklenen sütunlar tablonun sonundadır: `account.currency`; `invoice.exchange_rate`, `base_total_minor`,
  `settled_base_minor`, `fx_account_id`; `invoice_line.base_amount_minor`; `payment.exchange_rate`, `base_amount_minor`,
  `settled_base_minor`, `fx_account_id`; `ledger_document.exchange_rate`, `base_amount_minor`, `base_tax_minor`;
  `journal_line.tx_currency`, `tx_amount_minor`, `exchange_rate`. Kur kesin ondalık metindir (`numeric(22,10)`, ör.
  `"34.5000000000"`); `*_base_*` tutarları organizasyonun ana para birimindedir. Ana para birimindeki belgede bu sütunlar boştur.

## Değerler

- Her değer metin ya da `null`'dır (PostgreSQL `to_json(v) #>> '{}'`). Sayıya çevrilmez; kayıp olmaz.
- Tutarlar **en küçük para biriminde tam sayı metni**dir (`amount_minor`, ör. `"1234567890123456"` = 12.345.678.901.234,56
  USD); para birimi satırdaki `currency` sütunu veya organizasyonun `base_currency`'si. Ondalık basamak sayısı
  para biriminindir (`@accrora/core` `money.ts`). Borç pozitif, alacak negatif (`journal_line`).
- Zaman damgaları UTC, ISO 8601 (`2026-11-30T10:00:00.123+00:00`); tarihler `YYYY-MM-DD`; mantıksal `true`/`false`;
  `jsonb` sütunları JSON metni.

## CSV

RFC 4180: her alan çift tırnaklı, `"` → `""`, satır sonu CRLF, **UTF-8 BOM** (Excel Türkçe harfleri doğru gösterir).
İlk satır sütun adları. `null` boş alan olur (ayrım için `data.json` kullanın). Formül koruması (K43): metin hücresi
(baştaki boşluk/sekmeden sonra) `= + - @` ile başlıyorsa veya hücre sekme/CR/LF ile başlıyorsa başına `'` eklenir;
aynı kural hücre içindeki her satırın başına uygulanır. Sayı türündeki sütunlar (numeric, integer, bigint, smallint)
kaçışsız ve tam yazılır. **İçe aktarıcı** metin hücresindeki baştaki `'` kaçışını geri almamalı; asıl metin için `data.json`.

## data.json

```json
{"format":"accrora-export","formatVersion":1,"organizationId":"<uuid>",
 "tables":{"public.organization":[{"id":"…","display_name":"…"}],"public.membership":[…],…}}
```

Satırlar sütun adı → değer nesneleridir; CSV kaçışı uygulanmaz (ham metin).

## manifest.json

```json
{
  "format": "accrora-export", "formatVersion": 1,
  "createdAt": "2026-11-30T10:00:00.000Z",
  "organization": { "id": "<uuid>", "name": "…", "baseCurrency": "TRY" },
  "exportedBy": { "userId": "…", "role": "owner" },
  "snapshot": { "isolation": "repeatable read", "readOnly": true },
  "tables": { "public.account": { "file": "csv/account.csv", "records": 42, "columns": [{ "name": "id", "type": "uuid" }] } },
  "omitted": { "public.audit_log": "role" },
  "attachments": { "included": 3, "skipped": [{ "id": "…", "documentId": "…", "invoiceId": null, "displayName": "…", "reason": "quarantined" }] },
  "logo": { "id": "<uuid>", "path": "logo/Örnek A.Ş.png", "contentType": "image/png", "bytes": 2048, "sha256": "…" },
  "checks": { "journal": { "entries": 10, "lines": 24, "debitMinor": "…", "creditMinor": "…", "balanced": true } },
  "files": [{ "path": "csv/organization.csv", "bytes": 512, "sha256": "…" }]
}
```

- `files`: manifest dışındaki **her** dosya; `bytes` ve `sha256` sıkıştırılmamış içeriğin. Manifest kendi özetini taşımaz.
- `snapshot.isolation` veritabanının bildirdiği değerdir: bütün dosyalar tek bir REPEATABLE READ, READ ONLY işleminden okunur.
- `skipped[].reason`: `quarantined` (tarayıcı zararlı buldu), `unscanned` (tarayıcıya ulaşılamadı), `integrity`
  (dosyanın SHA-256'sı kayıttakinden farklı), `missing` (depoda dosya yok). Atlanan ekin kaydı `attachment` tablosunda kalır.
- `logo` (K152, sürüm 1'e geriye uyumlu ek; eski arşivlerde alan yoktur): görünür logo yoksa `null`. Varsa `id`,
  `contentType` (`image/png`, `image/jpeg`, `image/webp`), `bytes`, `sha256` (kayıttaki değerler) ve ya `path` (arşivdeki
  dosya; `files[]`'te de listelenir) ya da `skipped` (eklerle aynı nedenler: `quarantined`, `unscanned`, `integrity` —
  özet veya içerikten okunan tür kayıttakinden farklı —, `missing`). Logo eklerle aynı kuralla yeniden taranır.
  Kaldırılmış veya değiştirilmiş (yumuşak gizli) logolar arşive ve manifest'e **girmez**; `public.organization_logo`
  tablosu dışa aktarılmaz (K122 `EXCLUDED_TENANT_TABLES`). Logo boyut tahminine katılmaz (en çok 1 MiB; akış sınırı korur).
- `checks.journal`: aynı anlık görüntüde her kaydın satır toplamı 0 ve toplam borç = toplam alacak ise `balanced: true`.

## Doğrulama (okuyucu için)

1. `manifest.json`'u okuyun; `format`/`formatVersion`'ı denetleyin.
2. Her `files[]` girdisinin SHA-256'sını hesaplayıp karşılaştırın.
3. Her tablo için CSV satır sayısı (başlık hariç) ve `data.json` dizisi uzunluğu = `tables[t].records`.
4. `journal_line`: kayıt başına `amount_minor` toplamı 0.
