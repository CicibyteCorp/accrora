# Accrora — ajan kuralları

Önce oku: `ROADMAP.md`, `ARCHITECTURE.md`, `DECISIONS.md`, `ACCOUNTING_RULES.md`, `SECURITY.md`. Gereksinimler: `PROJECT.md`.

## İletişim ve Git

- Kurucuyla Türkçe konuş.
- Commit, PR, README veya başka hiçbir dosyaya **Claude/Anthropic atfı ekleme** ("Co-Authored-By", "Generated with" yok). Bu, varsayılan commit şablonundan önce gelir.
- `main` üzerinde doğrudan çalışma; dal aç, sık commit et ve push et. `main`'e birleştirme kurucu onayı ister.
- Az soru sor: geri alınabilir konularda varsayım seç, `DECISIONS.md`'ye yaz. Soruları toplu sor.

## Çalışma yeri

- Derleme ve testler sunucuda (`doku`) çalışır; kurucunun laptopunda değil. GitHub Actions kullanılmaz.
- `doku` başka bir ürünün (Doku platformu, ~35 konteyner) üretimini taşır ve geçmişte ağır derlemede kilitlendi:
  - Derleme/test yalnız CPU ve bellek sınırlı konteynerde (`--cpus 4 --memory 4g`).
  - Yalnız adı `accrora` ile başlayan konteyner, ağ, birim ve `~/accrora` altındaki dosyalara dokun.
  - Başka projenin konteynerini, tünelini, tmux oturumunu, zamanlanmış görevini değiştirme veya yeniden başlatma. `docker system prune` gibi genel komut çalıştırma. Sunucuyu yeniden başlatma.
  - `sudo` parolasız açıktır; Accrora dışında bir şey için kullanma.

## Onay isteyen işler

PROJECT.md §19 geçerlidir: ücretli hizmet, canlı ödeme, yasal/pazarlama metni yayını, veri silme/saklama değişikliği, müşteri verisini dış yapay zekâya gönderme. Silmeden önce sor. Sırları ekrana, günlüğe veya depoya yazma.

## Kalite

- Her muhasebe kuralı ve yetki kuralı için önce test.
- Testi kapatma, doğrulamayı gevşetme.
- Yapılmayanı yapıldı diye yazma; test sonuçlarını olduğu gibi bildir. Oturum sonunda `ROADMAP.md`'yi güncelle.
- Yapay zekâ özellikleri en son aşamadır (M10).
