#!/usr/bin/env bash
set -euo pipefail
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
build_root=$(mktemp -d)
git archive "$GITHUB_SHA" | tar -xf - -C "$build_root"
cd "$build_root"
for service in app basemap; do
    context=.
    if [ "$service" = basemap ]; then context=services/plan-ign-raster; fi
    # Exporter le contexte réellement visible de COPY avec les mêmes exclusions.
    effective=$(mktemp -d)
    printf 'FROM scratch\nCOPY . /\n' | docker buildx build --file - --output "type=local,dest=$effective" "$context"
    python3 - "$effective" <<'PY'
from pathlib import Path
import sys
for p in Path(sys.argv[1]).rglob("*"):
    if (p.name in {".git", ".gemapi-demo", "audits", "node_modules", "__pycache__", "build", "dist"}
            or p.name.startswith(".env") or p.suffix in {".pem", ".key", ".log", ".pyc"}
            or p.name.endswith(".egg-info")):
        sys.exit(f"Chemin inattendu dans le contexte : {p.name}")
PY
    image="gemapi-$service:sha-$GITHUB_SHA"
    network_args=()
    if [ "$service" = basemap ]; then
        # APT conserve ses suites et son trousseau Ubuntu. Le relais du runner
        # transporte les mêmes archives signées via un miroir HTTPS disponible.
        mirror=
        for host in azure.archive.ubuntu.com mirrors.edge.kernel.org archive.ubuntu.com; do
            if [ "$(curl -sS --connect-timeout 4 --max-time 10 -w '%{http_code}' "https://$host/ubuntu/dists/noble-security/InRelease" -o /dev/null)" = 200 ]; then
                mirror=$host
                break
            fi
        done
        test -n "$mirror" || { echo "Aucun miroir Ubuntu HTTPS accessible" >&2; exit 1; }
        echo "GEMAPI_TEST_UBUNTU_MIRROR=$mirror" >> "$GITHUB_ENV"
        echo "Relais APT du runner vers https://$mirror/ubuntu/"
        cat > "$RUNNER_TEMP/apt-relay.conf" <<CONF
server {
    listen 80 default_server;
    server_name _;
    location / { return 403; }
}
server {
    listen 80;
    server_name archive.ubuntu.com security.ubuntu.com;
    location /ubuntu/ {
        proxy_set_header Host $mirror;
        proxy_ssl_server_name on;
        proxy_ssl_verify on;
        proxy_ssl_verify_depth 4;
        proxy_ssl_trusted_certificate /etc/ssl/certs/ca-certificates.crt;
        proxy_pass https://$mirror;
    }
    location / { return 403; }
}
CONF
        docker run -d --name apt-relay \
            -v "$RUNNER_TEMP/apt-relay.conf:/etc/nginx/conf.d/default.conf:ro" nginx:stable-alpine
        relay=$(docker inspect -f '{{.NetworkSettings.Networks.bridge.IPAddress}}' apt-relay)
        echo "GEMAPI_TEST_APT_RELAY=$relay" >> "$GITHUB_ENV"
        curl --retry 5 --retry-connrefused --noproxy "*" -fsS --resolve "archive.ubuntu.com:80:$relay" \
            http://archive.ubuntu.com/ubuntu/dists/noble/InRelease -o /dev/null
        network_args=(--add-host "archive.ubuntu.com:$relay" --add-host "security.ubuntu.com:$relay")
    fi
    docker build "${network_args[@]}" --provenance=false --platform linux/amd64 --tag "$image" \
      --label "org.opencontainers.image.title=gemapi-$service" \
      --label org.opencontainers.image.source=https://github.com/jln-codes/gemapi-app \
      --label "org.opencontainers.image.revision=$GITHUB_SHA" \
      --build-arg "GEMAPI_BUILD_REVISION=$GITHUB_SHA" "$context"
    docker run --rm --entrypoint sh "$image" -ec \
      'for dir in /app /srv/plan-ign-raster; do
          test ! -d "$dir" || test -z "$(find "$dir" \( -name node_modules -prune \) -o \( -name ".env*" -o -name ".git" -o -name ".gemapi-demo" -o -name audits \) -print)"
       done'
done
docker run --rm "gemapi-app:sha-$GITHUB_SHA" python -m pip check
docker run --rm "gemapi-app:sha-$GITHUB_SHA" python -c \
  'from osgeo import gdal; import gemapi, gemapi_webapp.app; assert gdal.VersionInfo()'
