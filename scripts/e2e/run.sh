#!/usr/bin/env bash
# Uçtan uca test: geçici test veritabanı kurar, API ve web'i başlatır, Playwright'ı (masaüstü + mobil) çalıştırır.
# Yalnız scripts/remote-test.sh içinden (ACCRORA_E2E=1, Playwright imajında, tek sınırlı konteyner) çalışır.
set -euo pipefail
db=accrora_test_e2e_$$
export ACCRORA_MAIL_OUTBOX_DIR=/tmp/accrora-e2e-outbox ACCRORA_ATTACHMENTS_DIR=/tmp/accrora-e2e-attachments ACCRORA_QUARANTINE_DIR=/tmp/accrora-e2e-quarantine
# Zararlı yazılım taraması gerçek protokolle: sahte clamd (EICAR → FOUND), API ClamdScanner ile bağlanır (K74).
node /work/scripts/e2e/fake-clamd.mjs 3311 &
cd /work/apps/api
ACCRORA_DB_NAME=$db node src/db/setup.ts
app_url=$(node -e "const u=new URL(process.env.DATABASE_ADMIN_URL);u.username='accrora_app';u.password=process.env.ACCRORA_APP_PASSWORD;u.pathname='/$db';process.stdout.write(u.toString())")
# TRUST_PROXY=127.0.0.1: web'in /api yeniden yazımı vekildir; Playwright projeleri ayrı X-Forwarded-For gönderir
# (gerçek kurulumdaki kenar vekili gibi), böylece her proje kendi hız sınırı kovasındadır (K70).
NODE_ENV=test ACCRORA_TEST_MAILBOX=1 TRUST_PROXY=127.0.0.1 CLAMD_HOST=127.0.0.1 CLAMD_PORT=3311 DATABASE_URL="$app_url" PUBLIC_WEB_URL=http://127.0.0.1:8060 node src/server.ts > /tmp/e2e-api.log 2>&1 &
(cd /work/apps/web && node_modules/.bin/next start -p 8060 -H 127.0.0.1 > /tmp/e2e-web.log 2>&1) &
for _ in $(seq 1 60); do
  if node -e "fetch('http://127.0.0.1:8060/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"; then break; fi
  sleep 1
done
status=0
(cd /work/apps/e2e && node_modules/.bin/playwright test) || status=$?
if [ "$status" -ne 0 ]; then echo "--- api log (son satırlar)"; tail -n 30 /tmp/e2e-api.log; fi
# Günlükte belirteç olmamalı (doğrulama bağlantısı web /api yeniden yazımı üzerinden API'ye gider; davet ve
# sıfırlama belirteçleri yalnız gövdede veya parçada taşınır).
leaks=$( { grep -E -c 'token=[A-Za-z0-9_.%-]{8,}' /tmp/e2e-api.log /tmp/e2e-web.log || true; } | awk -F: '{ n += $NF } END { print n + 0 }')
if [ "$leaks" -ne 0 ]; then
  echo "E2E FAIL: $leaks log lines with a token"; status=1
else
  echo "log check: no tokens in api/web logs ($(grep -c 'incoming request' /tmp/e2e-api.log) api request lines)"
fi
node --input-type=module -e "
const { dropDatabase } = await import('/work/apps/api/src/db/bootstrap.ts');
await dropDatabase(process.env.DATABASE_ADMIN_URL, '$db');
"
exit "$status"
