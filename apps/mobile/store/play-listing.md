# Google Play — hazırlık dosyası (TASLAK, yayımlanmadı)

Mağaza metni, gizlilik/hesap silme metinleri ve beyanlar **kurucu onayı ister** (PROJECT.md §19). Hesap: CiciByte Technology, Inc. (kurumsal). Uygulama Play Console'da oluşturuldu (2026-12-07); mağaza girişi taslak olarak girildi, **incelemeye hiçbir şey gönderilmedi**.

## Uygulama oluşturma (hesap sahibi yapar)

Ad `Accrora` · varsayılan dil Türkçe (tr-TR), ek en-US · Uygulama · Ücretsiz · geliştirici programı ve ABD ihracat beyanlarını kabul. Paket adı ilk AAB yüklemesiyle `com.cicibyte.accrora` olarak sabitlenir.

## Mağaza metni

**Kısa açıklama (tr, ≤80):** Defter, fatura ve raporlar: şirketinizin muhasebesi cebinizde.

**Kısa açıklama (en, ≤80):** Ledger, invoices and reports: your company’s books in your pocket.

**Tam açıklama (tr):**
Accrora, küçük işletmeler ve muhasebecileri için çift taraflı kayıt tutan bir muhasebe uygulamasıdır. Mobil uygulama, web'deki Accrora hesabınızla aynı verilerle çalışır.

• Genel bakış: gelir, gider, açık alacak ve borçlar, kasa ve banka
• Hesap planı, yevmiye kayıtları ve ters kayıt
• Gelir-gider belgeleri; fiş fotoğrafı ekleme
• Satış ve tedarikçi faturaları, tahsilat ve ödeme, PDF paylaşma
• Mizan, gelir tablosu, bilanço, büyük defter ve yaşlandırma raporları
• Ekip rolleri, iki adımlı doğrulama, ekran kilidiyle uygulama kilidi
• Türkçe ve İngilizce; her şirket kendi para biriminde

Kayıtlar yalnız internet bağlantısıyla ve sunucu onayladığında oluşur. Accrora ülkeye özgü vergi veya yasal uyumluluk beyan etmez; yükümlülüklerinizi danışmanınızla doğrulayın.

**Full description (en):**
Accrora is double-entry accounting for small businesses and their accountants. The mobile app works with the same data as your Accrora account on the web.

• Overview: income, expenses, open receivables and payables, cash and bank
• Chart of accounts, journal entries and reversals
• Income and expense records with receipt photos
• Sales invoices and bills, collections and payments, PDF sharing
• Trial balance, income statement, balance sheet, general ledger and aging
• Team roles, two-step verification, app lock with your screen lock
• English and Turkish; each company keeps its own currency

Records are created only while online, once the server confirms them. Accrora does not claim country-specific tax or legal compliance; confirm your obligations with an adviser.

**Sürüm notu / release notes:** İlk sürüm. / First release.

## Görseller

`icon-512.png`, `feature-graphic-1024x500.png` (`scripts/make-assets.mjs`). Telefon ekran görüntüleri `screenshots/` altında (1080×1920, Türkçe, emülatör, örnek veri). İngilizce ekran görüntüsü yok.

## Sınıflandırma

Kategori: İşletme (Business) · İletişim: info@cicibyte.com, https://accrora.cicibyte.com · Hedef kitle: 18+ · Reklam: **yok** · İçerik derecelendirme anketi: "Yardımcı/üretkenlik"; şiddet, cinsellik, kumar, kullanıcılar arası açık içerik paylaşımı yok · Haber/sağlık/devlet uygulaması değil · Finansal özellikler beyanı: muhasebe yazılımı; ödeme, kredi, yatırım, kripto, para transferi **yok**.

## Veri güvenliği (uygulamanın gerçek davranışı)

Toplanan, aktarımda şifreli (HTTPS), satılmayan, reklam/analiz için kullanılmayan:

| Play türü | Ne | Amaç | Zorunlu |
|---|---|---|---|
| Ad, e-posta adresi | hesap | hesap yönetimi, uygulama işlevi | evet |
| Adres, telefon | şirket ve fatura bilgileri (girilirse) | uygulama işlevi | hayır |
| Diğer finansal bilgiler | muhasebe kayıtları, faturalar | uygulama işlevi | evet |
| Fotoğraflar | fiş ekleri, şirket logosu | uygulama işlevi | hayır |
| Dosya ve belgeler | ek dosyalar | uygulama işlevi | hayır |
| Diğer kullanıcı içeriği | destek talepleri | geliştirici iletişimi | hayır |
| Kullanıcı kimliği | hesap kimliği | hesap yönetimi, güvenlik | evet |

Sunucu IP adresi ve istemci bilgisini güvenlik ve denetim için tutar. Uygulamada analiz, reklam, çökme raporlama veya üçüncü taraf izleme SDK'sı yoktur. Derlenen APK'daki izinler: kamera (kullanıcıdan istenir); internet, ağ ve Wi-Fi durumu, biyometri/parmak izi, titreşim (normal izinler). "Veriler silinebilir mi": hesap silme isteği alınır (aşağıdaki açık iş).

## İnceleme erişimi (App access)

Giriş zorunlu. İnceleyici için üretimde örnek verili, iki adımlı doğrulaması kapalı ayrı bir deneme hesabı açılmalı; kimlik bilgisi **yalnız Play Console alanına** girilir, depoya ve sohbete yazılmaz.

## Yayından önce açık işler (kurucu)

1. **Hesap silme sayfası:** Play, hesap açılabilen uygulamada herkese açık bir silme isteği adresi ister. Şu an yalnız gizlilik politikasında e-posta yolu var; uygulama içinde destek talebi açılabiliyor. Önerilen sayfa metni: "Accrora hesabınızı silmek için uygulamada Diğer → Güvenlik → Hesap silme isteği'ni kullanın veya hesabınızın e-posta adresinden info@cicibyte.com'a yazın. 30 gün içinde yanıtlarız. Kesinleşmiş muhasebe kayıtları saklanır." Silme/saklama kuralının kendisi de karara bağlanmalı.
2. **Gizlilik politikasına mobil cümleleri:** "Mobil uygulama oturum anahtarını cihazın güvenli deposunda tutar; kamera yalnız siz fiş fotoğrafı çektiğinizde kullanılır; uygulamada reklam, analiz veya izleme aracı yoktur."
3. Mağaza metinlerinin onayı.
4. K153'ü içeren API'nin üretime alınması (olmadan uygulama giriş yapamaz).
