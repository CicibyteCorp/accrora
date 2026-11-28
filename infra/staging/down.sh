#!/usr/bin/env bash
# Hazırlık konteynerini durdurur (--rm ile başlatıldığı için kaldırılır). Veritabanı ve dosyalar kalır.
set -euo pipefail
docker stop accrora-staging >/dev/null 2>&1 && echo "accrora-staging durduruldu" || echo "accrora-staging çalışmıyor"
