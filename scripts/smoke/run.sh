#!/usr/bin/env bash
# Uçtan uca duman testi: geçici bir test veritabanı kurar, API ve web'i (next start) aynı
# konteynerde başlatır ve web'in /api yeniden yazımı üzerinden temel akışları dener.
# Yalnız scripts/remote-test.sh içinden (ACCRORA_SMOKE=1) çalışır; sonunda geçici veritabanını kaldırır.
set -euo pipefail
cd /work/apps/api
node --input-type=module -e "
const { bootstrapCluster, createDatabase } = await import('./src/db/bootstrap.ts');
const { runMigrations } = await import('./src/db/migrate.ts');
const fs = await import('node:fs');
const a = process.env.DATABASE_ADMIN_URL;
await bootstrapCluster(a, { ownerPassword: process.env.ACCRORA_OWNER_PASSWORD, appPassword: process.env.ACCRORA_APP_PASSWORD });
await createDatabase(a, 'accrora_test_smoke');
const u = new URL(a); u.username='accrora_owner'; u.password=process.env.ACCRORA_OWNER_PASSWORD; u.pathname='/accrora_test_smoke';
await runMigrations(u.toString());
const v = new URL(a); v.username='accrora_app'; v.password=process.env.ACCRORA_APP_PASSWORD; v.pathname='/accrora_test_smoke';
fs.writeFileSync('/tmp/app.url', v.toString());
"
export DATABASE_URL=$(cat /tmp/app.url) PUBLIC_WEB_URL=http://127.0.0.1:8060 TRUST_PROXY=127.0.0.1 ACCRORA_ATTACHMENTS_DIR=/tmp/accrora-smoke-attachments ACCRORA_QUARANTINE_DIR=/tmp/accrora-smoke-quarantine
node src/server.ts > /tmp/api.log 2>&1 &
cd /work/apps/web && node_modules/.bin/next start -p 8060 -H 127.0.0.1 > /tmp/web.log 2>&1 &
# Üretim kipindeki ikinci web süreci (yalnız dizinleme ve SEO denetimi için; API'ye gitmez): K80.
(cd /work/apps/web && PUBLIC_WEB_URL=https://accrora.cicibyte.com exec node_modules/.bin/next start -p 8064 -H 127.0.0.1) > /tmp/web-prod.log 2>&1 &
node /work/scripts/smoke/check.mjs
node /work/scripts/smoke/site-check.mjs
echo "client IPs seen by API:"; grep -o '"remoteAddress":"[^"]*"' /tmp/api.log | sort | uniq -c | head -3
echo "error-level log lines: $(grep -c '"level":50' /tmp/api.log || true)"
node --input-type=module -e "
const { dropDatabase } = await import('/work/apps/api/src/db/bootstrap.ts');
await dropDatabase(process.env.DATABASE_ADMIN_URL, 'accrora_test_smoke');
"
