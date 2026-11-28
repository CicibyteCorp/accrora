#!/usr/bin/env bash
# Üretim sunucusunda çalışır: Cloudflare Origin CA sertifikası alır.
# Özel anahtar sunucuda üretilir ve sunucudan çıkmaz. Anahtar veya token yazdırılmaz.
set -euo pipefail
umask 077

host="accrora.cicibyte.com"
dir="/www/server/panel/vhost/cert/$host"
token_file="/root/.secrets/cloudflare-full-api.token"

if [ -s "$dir/fullchain.pem" ]; then
  echo "sertifika zaten var: $dir/fullchain.pem"
  exit 0
fi

mkdir -p "$dir"
openssl ecparam -name prime256v1 -genkey -noout -out "$dir/privkey.pem"
openssl req -new -key "$dir/privkey.pem" -subj "/CN=$host" -out "$dir/request.csr"

TOKEN_FILE="$token_file" CERT_DIR="$dir" CERT_HOST="$host" python3 - <<'PY'
import json, os, sys, urllib.request, urllib.error

d, host = os.environ["CERT_DIR"], os.environ["CERT_HOST"]
token = open(os.environ["TOKEN_FILE"]).read().strip()
body = json.dumps({
    "hostnames": [host],
    "request_type": "origin-ecc",
    "requested_validity": 5475,
    "csr": open(f"{d}/request.csr").read(),
}).encode()
req = urllib.request.Request(
    "https://api.cloudflare.com/client/v4/certificates",
    data=body,
    headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
)
try:
    reply = json.load(urllib.request.urlopen(req, timeout=30))
except urllib.error.HTTPError as error:
    reply = json.loads(error.read() or b"{}")
if not reply.get("success"):
    print("Cloudflare reddetti:", reply.get("errors"))
    sys.exit(1)
open(f"{d}/fullchain.pem", "w").write(reply["result"]["certificate"])
print("sertifika alındı, bitiş:", reply["result"]["expires_on"])
PY
rm -f "$dir/request.csr"
