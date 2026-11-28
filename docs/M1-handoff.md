# M1 devir belgesi — doku'da çalışacak ajan için

Tarih: 2026-11-28. Makine: `doku`. Dizin: `/home/cicibyte/accrora/repo`. Kurucuyla Türkçe konuş.

Önce `CLAUDE.md`, sonra `ROADMAP.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `ACCOUNTING_RULES.md`, `SECURITY.md`, `PROJECT.md`.

## Durum

M0 bitti: belgeler, `packages/core` (34 test geçiyor), `accrora.cicibyte.com` bekleme sayfası. Uygulama kodu yok.

## Görev: M1 (platform temeli)

`m1-platform` dalında çalış (uzakta `main` ile aynı noktada açılmış olabilir; önce `main`'i al).

1. pnpm çalışma alanı: `apps/api` (Fastify + Zod), `apps/web` (Next.js), `packages/api-client`, `packages/i18n`. Sürümleri güncel kararlı sürümlerden sabitle.
2. PostgreSQL (Accrora'ya ait konteyner), sürümlü SQL migrasyonları (Drizzle).
3. Kimlik: kayıt, e-posta doğrulama, oturum, oturum iptali, hız sınırı, MFA'ya hazır. Aday Better Auth; MFA, oturum iptali ve organizasyon desteğini belgelerinden doğrula, uymazsa kararını `DECISIONS.md`'ye yaz.
4. Faturalama hesabı → organizasyon → üyelik → rol; davet.
5. PostgreSQL RLS (uygulama rolü RLS'i atlayamaz ve tablo sahibi değildir) ve kiracılar arası erişim test paketi. Testleri önce yaz.
6. Denetim kaydı, web kabuğu, TR/EN.
7. Yalnız Tailscale'den erişilen hazırlık ortamı.

**Kabul:** Test kullanıcısı kayıt olur, organizasyon kurar, ekip arkadaşı davet eder; başka kiracının verisine erişemediği otomatik testle gösterilir.

## Ortam

- Derleme ve test: sınırlı konteyner (`--cpus 4 --memory 4g`), adlar `accrora` ile başlar.
- `scripts/remote-test.sh` laptop için `ssh doku` kullanır; burada `ssh` gerektirmeden de çalışacak şekilde uyarla.
- 2026-11-28'de 8060 ve 8061 portları boştu; 297 GB disk boştu.
- `pnpm` makinede kurulu değildi; konteyner içinde `corepack` kullanılıyor.

## Üretime alma (uygulama yayınlanabilir olunca)

`accrora.cicibyte.com` şu an `cicibytetechnology` üzerindeki nginx'te (Cloudflare `A` → 187.126.19.251, vekilli). Taşıma Accrora'ya ait **ayrı** bir Cloudflare Tunnel ile yapılır; `doku-cloudflared` değiştirilmez. Yalnız bu DNS kaydı değişir. Cloudflare kimlik bilgisine erişemiyorsan veya izin reddedilirse dolaşma yolu arama, kurucuya bildir. Eski sunucudaki dosyaları silmeden önce sor. Gerçek müşteri verisinden önce yedek ikinci bir makineye gitmelidir (açık karar; `dl380`/PBS 2026-11-28'de çevrimdışıydı).

## Oturum sonu

`ROADMAP.md`'yi güncelle ve rapor ver: yapılanlar, komutlar ve gerçek test sonuçları, yapılmayanlar, riskler, sıradaki adım.
