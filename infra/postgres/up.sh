#!/usr/bin/env bash
# Accrora'nın geliştirme/test PostgreSQL konteynerini kurar veya çalıştırır (doku).
# Port dışarı açılmaz: yalnız `accrora-net` docker ağındaki konteynerler erişir.
# Süper kullanıcı parolası ~/accrora/secrets/pg.env içindedir (depoya girmez, ekrana yazılmaz).
# Veri `accrora-pg-data` biriminde durur; bu betik hiçbir şey silmez.
set -euo pipefail

image=postgres:18.7-alpine
name=accrora-pg
net=accrora-net
volume=accrora-pg-data
env_file="$HOME/accrora/secrets/pg.env"

[ -f "$env_file" ] || { echo "$env_file yok" >&2; exit 1; }

docker network inspect "$net" >/dev/null 2>&1 || docker network create "$net" >/dev/null
docker volume inspect "$volume" >/dev/null 2>&1 || docker volume create "$volume" >/dev/null

if docker container inspect "$name" >/dev/null 2>&1; then
  docker start "$name" >/dev/null
else
  docker run -d --name "$name" \
    --network "$net" \
    --cpus 2 --memory 1g \
    --restart unless-stopped \
    --env-file "$env_file" \
    -v "$volume":/var/lib/postgresql \
    "$image" >/dev/null
fi

for _ in $(seq 1 30); do
  if docker exec "$name" pg_isready -U postgres -q; then echo "$name hazır"; exit 0; fi
  sleep 1
done
echo "$name 30 sn içinde hazır olmadı" >&2
exit 1
