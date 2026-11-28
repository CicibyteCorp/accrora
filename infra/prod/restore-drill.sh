#!/usr/bin/env bash
# Geri yükleme tatbikatı (DECISIONS K77). Gerçek alıcının gizli anahtarı bu makinede olmadığı için tatbikat
# ~/accrora/ci/restore-drill altında üretilen ATILACAK bir anahtar çiftiyle yapılır:
#   1) atılacak anahtar çifti → 2) backup.sh bu açık anahtarla üretimden yedek alır → 3) geçici, ağsız,
#   sınırlı bir PostgreSQL konteynerine (accrora-restore-drill) accrora_restore_drill olarak geri yüklenir →
#   4) her tablonun satır sayısı üretimle, her ek dosyasının SHA-256'sı veritabanındaki özetle karşılaştırılır →
#   5) geçici konteyner ve ~/accrora/ci/restore-drill silinir (yalnız tatbikat kopyaları). Üretime yazılmaz.
# Ek: ACCRORA_DRILL_SYNTHETIC=N → dosya yolunu N rastgele dosyayla da dener (üretimde henüz ek yoksa).
set -euo pipefail
[ "$(hostname)" = doku ] || { echo "yalnız doku üzerinde çalışır" >&2; exit 1; }
repo="$(cd "$(dirname "$0")/../.." && pwd -P)"
drill="$HOME/accrora/ci/restore-drill"
pg="${ACCRORA_BACKUP_PG:-accrora-prod-pg}"
db="${ACCRORA_BACKUP_DB:-accrora_prod}"
data="${ACCRORA_BACKUP_DATA:-$HOME/accrora/data/prod}"
synthetic="${ACCRORA_DRILL_SYNTHETIC:-0}"
box=accrora-restore-drill
case "$drill" in "$HOME"/accrora/ci/restore-drill) ;; *) exit 1 ;; esac

cleanup() {
  docker rm -f "$box" >/dev/null 2>&1 || true
  rm -rf -- "$drill"
}
trap cleanup EXIT
cleanup
umask 077
mkdir -p -- "$drill/gnupg" "$drill/out" "$drill/restore"
chmod 700 "$drill/gnupg"

# 1) Atılacak anahtar çifti (parolasız, yalnız bu tatbikat için).
gpg --batch --quiet --homedir "$drill/gnupg" --passphrase '' --quick-gen-key 'Accrora restore drill <drill@accrora.invalid>' ed25519 cert,sign 1d
fpr="$(gpg --batch --homedir "$drill/gnupg" --list-keys --with-colons | awk -F: '/^fpr/ {print $10; exit}')"
gpg --batch --quiet --homedir "$drill/gnupg" --passphrase '' --quick-add-key "$fpr" cv25519 encr 1d
gpg --batch --quiet --homedir "$drill/gnupg" --armor --export "$fpr" > "$drill/drill.pub.asc"

# Sentetik dosyalar (isteğe bağlı): kopya veri kökü, üretim dizinine yazılmaz.
src_data="$data"
files="attachments quarantine"
if [ "$synthetic" -gt 0 ]; then
  src_data="$drill/src"
  mkdir -p -- "$src_data/attachments/00000000-0000-4000-8000-000000000000" "$src_data/quarantine"
  for i in $(seq 1 "$synthetic"); do head -c $((1024 * i)) /dev/urandom > "$src_data/attachments/00000000-0000-4000-8000-000000000000/$(cat /proc/sys/kernel/random/uuid)"; done
  [ -d "$data/attachments" ] && cp -a -- "$data/attachments/." "$src_data/attachments/"
fi

# 2) Yedek (üretim betiği, tatbikat alıcısıyla).
ACCRORA_BACKUP_RECIPIENT="$drill/drill.pub.asc" ACCRORA_BACKUP_DIR="$drill/out" ACCRORA_BACKUP_PG="$pg" ACCRORA_BACKUP_DB="$db" \
  ACCRORA_BACKUP_DATA="$src_data" ACCRORA_BACKUP_FILES="$files" bash "$repo/infra/prod/backup.sh"
set_dir="$(find "$drill/out" -mindepth 1 -maxdepth 1 -type d -name '2*' | sort | tail -n1)"
(cd "$set_dir" && sha256sum -c --quiet SHA256SUMS) && echo "şifreli dosya özetleri: tamam"
# Şifreli dosya düz pg_dump değildir (açık anahtar olmadan okunamaz).
if head -c 5 "$set_dir/db.dump.gpg" | grep -q PGDMP; then echo "HATA: yedek şifresiz" >&2; exit 1; fi

# 3) Geçici veritabanı: ağsız, sınırlı, anonim birimli; tatbikat sonunda silinir.
docker run -d --name "$box" --network none --cpus 1 --memory 1g -e POSTGRES_PASSWORD="$(openssl rand -hex 16)" \
  postgres:18.7-alpine >/dev/null
for _ in $(seq 1 60); do docker exec "$box" pg_isready -U postgres -q 2>/dev/null && break; sleep 1; done
docker exec "$box" psql -U postgres -q -c "create role accrora_owner nologin" -c "create role accrora_app nologin" \
  -c "create database accrora_restore_drill owner accrora_owner"
gpg --batch --quiet --homedir "$drill/gnupg" --decrypt "$set_dir/db.dump.gpg" | docker exec -i "$box" pg_restore -U postgres -d accrora_restore_drill --exit-on-error
counts_sql="select table_schema || '.' || table_name,
  (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
  from information_schema.tables where table_type = 'BASE TABLE' and table_schema in ('public', 'app', 'drizzle') order by 1"
docker exec "$box" psql -U postgres -d accrora_restore_drill -Atq -F ' ' -c "$counts_sql" > "$drill/restored-counts.txt"
docker exec "$pg" psql -U postgres -d "$db" -Atq -F ' ' -c "$counts_sql" > "$drill/live-counts.txt"
tables="$(wc -l < "$drill/restored-counts.txt")"
rows="$(awk '{s += $2} END {print s + 0}' "$drill/restored-counts.txt")"
if cmp -s "$set_dir/row-counts.txt" "$drill/restored-counts.txt"; then echo "satır sayıları (yedek anı = geri yüklenen): $tables tablo, $rows satır, eşit"
else echo "HATA: satır sayıları farklı" >&2; diff "$set_dir/row-counts.txt" "$drill/restored-counts.txt" >&2 || true; exit 1; fi
cmp -s "$drill/live-counts.txt" "$drill/restored-counts.txt" && echo "canlı veritabanıyla da eşit" || echo "not: canlı veritabanı yedekten sonra değişti (yedek anı ile karşılaştırma geçerli)"

# 4) Dosyalar: çöz, aç, her ekin SHA-256'sını geri yüklenen veritabanındaki özetle karşılaştır.
if [ -f "$set_dir/files.tar.gpg" ]; then
  gpg --batch --quiet --homedir "$drill/gnupg" --decrypt "$set_dir/files.tar.gpg" | tar -C "$drill/restore" -xf -
fi
restored_files="$(find "$drill/restore" -type f | wc -l)"
expected_files="$(cat "$set_dir/file-count.txt")"
[ "$restored_files" -eq "$expected_files" ] || { echo "HATA: dosya sayısı $restored_files ≠ $expected_files" >&2; exit 1; }
src_sums="$(cd "$src_data" && find attachments quarantine -type f -exec sha256sum {} + 2>/dev/null | sort || true)"
dst_sums="$(cd "$drill/restore" && find attachments quarantine -type f -exec sha256sum {} + 2>/dev/null | sort || true)"
[ "$src_sums" = "$dst_sums" ] || { echo "HATA: dosya özetleri kaynakla uyuşmuyor" >&2; exit 1; }
echo "dosyalar: $restored_files dosya, kaynakla aynı SHA-256"
mismatch=0; checked=0
while read -r key sum; do
  [ -n "$key" ] || continue
  checked=$((checked + 1))
  actual="$(sha256sum "$drill/restore/attachments/$key" 2>/dev/null | cut -d' ' -f1 || true)"
  [ "$actual" = "$sum" ] || mismatch=$((mismatch + 1))
done < <(docker exec "$box" psql -U postgres -d accrora_restore_drill -Atq -F ' ' -c "select storage_key, sha256 from attachment order by 1")
[ "$mismatch" -eq 0 ] || { echo "HATA: $mismatch ek dosyası veritabanı özetiyle uyuşmuyor" >&2; exit 1; }
echo "ek kayıtları: $checked kayıt, dosya özeti veritabanıyla aynı"
echo "TATBİKAT BAŞARILI ($(date -u +%FT%TZ))"
