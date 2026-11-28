#!/usr/bin/env bash
# Accrora üretim yedeği (DECISIONS K77): veritabanı (pg_dump, özel biçim) ve ek/karantina dosyaları, ayrı ayrı
# GnuPG ile ALICININ AÇIK ANAHTARINA şifrelenir. Gizli anahtar bu makinede yoktur; açık anahtar dosyası yoksa
# yedek çalışmaz. Eski yedekler silinmez (saklama süresi kurucu kararı, PROJECT.md §19).
#
# Değişkenler (varsayılanlar üretim içindir; tatbikat bunları ~/accrora/ci altına çevirir):
#   ACCRORA_BACKUP_RECIPIENT  açık anahtar (ASCII zırhlı), varsayılan ~/accrora/secrets/backup-recipient.asc
#   ACCRORA_BACKUP_DIR        çıktı kökü, varsayılan ~/accrora/backups/prod
#   ACCRORA_BACKUP_PG         PostgreSQL konteyneri (accrora-prod-pg), ACCRORA_BACKUP_DB (accrora_prod)
#   ACCRORA_BACKUP_DATA       dosya kökü (~/accrora/data/prod), ACCRORA_BACKUP_FILES ("attachments quarantine")
set -euo pipefail
[ "$(hostname)" = doku ] || { echo "yalnız doku üzerinde çalışır" >&2; exit 1; }
recipient="${ACCRORA_BACKUP_RECIPIENT:-$HOME/accrora/secrets/backup-recipient.asc}"
out_root="${ACCRORA_BACKUP_DIR:-$HOME/accrora/backups/prod}"
pg="${ACCRORA_BACKUP_PG:-accrora-prod-pg}"
db="${ACCRORA_BACKUP_DB:-accrora_prod}"
data="${ACCRORA_BACKUP_DATA:-$HOME/accrora/data/prod}"
files="${ACCRORA_BACKUP_FILES:-attachments quarantine}"

case "$pg" in accrora*) ;; *) echo "ACCRORA_BACKUP_PG accrora ile başlamalı" >&2; exit 1 ;; esac
case "$db" in accrora_*) ;; *) echo "ACCRORA_BACKUP_DB accrora_ ile başlamalı" >&2; exit 1 ;; esac
case "$out_root/" in "$HOME"/accrora/*) ;; *) echo "ACCRORA_BACKUP_DIR ~/accrora altında olmalı" >&2; exit 1 ;; esac
if [ ! -s "$recipient" ]; then
  echo "yedek alıcısının açık anahtarı yok: $recipient — yedek alınmadı" >&2
  exit 2
fi

umask 077
mkdir -p -- "$out_root"
gnupg="$out_root/.gnupg"   # boş anahtarlık: alıcı dosyadan okunur, hiçbir anahtar içe aktarılmaz
mkdir -p -- "$gnupg" && chmod 700 "$gnupg"
encrypt() {
  gpg --batch --yes --no-tty --quiet --homedir "$gnupg" --trust-model always \
    --recipient-file "$recipient" --cipher-algo AES256 --encrypt --output "$1"
}

ts="$(date -u +%Y%m%dT%H%M%SZ)"
work="$out_root/$ts.partial"
mkdir -p -- "$work"

# 1) Veritabanı: konteyner içinde yerel soket (süper kullanıcı parolası betiğe gelmez).
docker exec "$pg" pg_dump -U postgres -d "$db" -Fc -Z 6 | encrypt "$work/db.dump.gpg"
# Satır sayıları (müşteri verisi değil; geri yükleme tatbikatında karşılaştırılır).
docker exec "$pg" psql -U postgres -d "$db" -Atq -F ' ' -c "
  select table_schema || '.' || table_name,
         (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
    from information_schema.tables
   where table_type = 'BASE TABLE' and table_schema in ('public', 'app', 'drizzle')
   order by 1" > "$work/row-counts.txt"

# 2) Dosyalar: tar (izinler korunur) → şifreli.
present=()
for f in $files; do [ -e "$data/$f" ] && present+=("$f"); done
if [ "${#present[@]}" -gt 0 ]; then
  tar -C "$data" -cf - -- "${present[@]}" | encrypt "$work/files.tar.gpg"
  (cd "$data" && find "${present[@]}" -type f -printf '.') | wc -c > "$work/file-count.txt"
else
  echo 0 > "$work/file-count.txt"
fi

# 3) Bütünlük listesi (şifreli dosyaların özeti) ve tamamlanma.
(cd "$work" && sha256sum -- *.gpg > SHA256SUMS)
mv -- "$work" "$out_root/$ts"
echo "yedek: $out_root/$ts ($(du -sh "$out_root/$ts" | cut -f1))"
