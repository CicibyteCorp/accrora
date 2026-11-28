# Güvenlik

Gereksinimlerin tamamı PROJECT.md §9'dadır. Bu belge uygulama durumunu izler. **Henüz hiçbiri uygulanmadı** (uygulama kodu yok).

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

## Sır yönetimi

- Sırlar depoya, günlüğe, sohbete yazılmaz.
- Şirket anahtarları üretim sunucusundaki kök erişimli dizinde tutulur; kullanıldığı yerde okunur.
- Accrora kendi anahtarlarını kullanır; başka projenin canlı ödeme anahtarı kopyalanmaz.
- Üretim sırları sunucudaki `.env` dosyasında, yalnız sahibinin okuyabileceği izinle durur.
