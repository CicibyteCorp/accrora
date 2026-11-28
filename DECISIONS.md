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

## Açık kararlar

- Yedeğin ikinci konumu: üretim `doku`'ya geçtiği için yedek aynı makinede kalamaz (`dl380`/PBS çevrimdışıydı)

- `accrora.com` / `accrora.app` satın alınması (ücretli; kurucu yapar)
- Apple Developer hesabı ve macOS derleme yolu (M7)
- Gerçek veri için ayrı üretim sunucusu (M8)
- Plan adları ve fiyatlar
