# Accrora

İşletmeler için çok kiracılı ön muhasebe ve finans SaaS'ı. Web, masaüstü ve mobil istemciler aynı API'yi kullanır.

Sahibi: CiciByte Technology, Inc. · Durum: **erken geliştirme, henüz kullanıma açık değil**

## Belgeler

| Belge | İçerik |
|---|---|
| [PROJECT.md](PROJECT.md) | Ürün ve mühendislik gereksinimleri (kaynak belge) |
| [ROADMAP.md](ROADMAP.md) | Kilometre taşları ve kabul koşulları |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Teknoloji yığını, modüller, sunucu düzeni |
| [ACCOUNTING_RULES.md](ACCOUNTING_RULES.md) | Muhasebe motorunun değişmez kuralları |
| [SECURITY.md](SECURITY.md) | Güvenlik denetimleri ve tehdit listesi |
| [DECISIONS.md](DECISIONS.md) | Karar kayıtları |

PROJECT.md ile DECISIONS.md çelişirse, daha yeni tarihli karar geçerlidir.

## Test

Çekirdek paketin testleri bağımlılık kurmadan çalışır (Node 24+):

```
cd packages/core
node --test "test/*.test.ts"
```

Tip denetimi dahil tam doğrulama sunucuda yapılır (laptopta ağır iş çalıştırılmaz):

```
bash scripts/remote-test.sh
```
