#!/usr/bin/env bash
# Üretim sırlarını bir kez üretir (DECISIONS K76). Değerler openssl rand ile doğrudan dosyaya yazılır;
# ekrana, günlüğe yazılmaz. Dosyalar varsa dokunulmaz (parola değişimi ayrı ve elle yapılır).
#   ~/accrora/secrets/prod-db.env  (600) PostgreSQL süper kullanıcısı + rol parolaları: yalnız pg ve migrate
#   ~/accrora/secrets/prod.env     (600) yalnız uygulama rolü bağlantısı + oturum anahtarı: yalnız API
set -euo pipefail
umask 077
secrets="$HOME/accrora/secrets"
db="$secrets/prod-db.env"
app="$secrets/prod.env"
[ -d "$secrets" ] || { echo "$secrets yok" >&2; exit 1; }
if [ -f "$db" ] && [ -f "$app" ]; then echo "prod sırları zaten var"; exit 0; fi
if [ -f "$db" ] || [ -f "$app" ]; then echo "prod-db.env ve prod.env birlikte olmalı; biri eksik, elle inceleyin" >&2; exit 1; fi
pg="$(openssl rand -hex 32)"
owner="$(openssl rand -hex 32)"
appw="$(openssl rand -hex 32)"
{
  printf 'POSTGRES_PASSWORD=%s\n' "$pg"
  printf 'DATABASE_ADMIN_URL=postgres://postgres:%s@accrora-prod-pg:5432/postgres\n' "$pg"
  printf 'ACCRORA_OWNER_PASSWORD=%s\n' "$owner"
  printf 'ACCRORA_APP_PASSWORD=%s\n' "$appw"
} > "$db.tmp"
{
  printf 'DATABASE_URL=postgres://accrora_app:%s@accrora-prod-pg:5432/accrora_prod\n' "$appw"
  printf 'BETTER_AUTH_SECRET=%s\n' "$(openssl rand -hex 32)"
} > "$app.tmp"
unset pg owner appw
chmod 600 "$db.tmp" "$app.tmp"
mv "$db.tmp" "$db"
mv "$app.tmp" "$app"
echo "prod sırları üretildi: $(basename "$db"), $(basename "$app") (600)"
