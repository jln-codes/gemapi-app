#!/bin/bash
# Exécution exclusivement dans la VM dédiée de qualify_public_vm.sh.
set -euo pipefail
test "$(cat /var/lib/cloud/data/instance-id)" = gemapi-https-test
root=/opt/gemapi-app
origin=https://gemapi.dev
database=gemapi_demo_montagny
fingerprint() {
    sha256sum .env .gemapi-demo/{local,installation}.json
    sudo -u postgres pg_dump --data-only --schema=gemapi "$database" |
        sed -E '/^\\(un)?restrict /d' | sha256sum
    sudo -u postgres psql -XAt -c "SELECT oid,rolpassword FROM pg_authid WHERE rolname='${database}_web'" | sha256sum
    docker compose exec -T app sh -ec 'cd "$MEDIA_ROOT"; find . -type f -print0 | sort -z | xargs -0 sha256sum' | sha256sum
    docker compose exec -T caddy sh -ec 'cd /data/caddy/certificates; find . -type f | sort | xargs sha256sum' | sha256sum
    openssl s_client -connect 127.0.0.1:443 -servername gemapi.dev </dev/null 2>/dev/null | openssl x509 -fingerprint -sha256 -noout
}
check() {
    curl -fsS --noproxy '*' --retry 30 --retry-connrefused --retry-all-errors --retry-delay 2 "$origin/api/health" >/dev/null
    curl -sS --noproxy '*' -I http://gemapi.dev/ | tr -d '\r' | grep -Fxi 'Location: https://gemapi.dev/'
    test "$(curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' -H 'Host: www.gemapi.dev' http://127.0.0.1/)" = 404
    for svc in app basemap caddy; do
        container=$(docker compose ps -q "$svc")
        test "$(docker inspect -f '{{.HostConfig.RestartPolicy.Name}}' "$container")" = unless-stopped
        if [ "$svc" != caddy ]; then test -z "$(docker port "$container")"; fi
    done
    test "$(curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' -X POST -H 'Origin: https://wrong.invalid' -H 'X-Gemapi-CSRF: 1' "$origin/api/auth/demo")" = 403
    test "$(curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' "$origin/internal")" = 404
    test "$(curl -sS --noproxy '*' -o /dev/null -w '%{http_code}' "$origin/basemap/internal/health")" = 404
    test -z "$(ss -ltnH '( sport = :5432 )' | awk '$4 !~ /^(127\.0\.0\.1|\[::1\]):/ {print $4}')"
    cmp -s "$HOME/before" <(fingerprint)
}
if [ "$1" = check ]; then cd "$root"; check; exit; fi

sudo mkdir -p "$root"
sudo chown "$(id -un):$(id -gn)" "$root"
cd "$root"
tar -xzf "$HOME/first.tar.gz" --strip-components=1
for kit in first next; do
    mkdir "$HOME/$kit"
    tar -xzf "$HOME/$kit.tar.gz" --strip-components=1 -C "$HOME/$kit"
done
test ! -e .git && test ! -e Dockerfile
echo '127.0.0.1 gemapi.dev' | sudo tee -a /etc/hosts >/dev/null
sudo mkdir -p /etc/systemd/system/docker.service.d
printf '[Unit]\nWants=postgresql@16-main.service\nAfter=postgresql@16-main.service\n' |
    sudo tee /etc/systemd/system/docker.service.d/gemapi-postgres.conf >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now docker postgresql
umask 077
cp .env.example .env
sed -i 's/^MISTRAL_API_KEY=$/MISTRAL_API_KEY=synthetic-vm/;s/^AUTH_IDLE_SECONDS=.*/AUTH_IDLE_SECONDS=3600/' .env
registry="127.0.0.1:$2/jln-codes"
# Le kit fait les contrôles normaux avec le seul registre de cette recette.
installer() {
    python3 - "$registry" "$@" <<'PY'

from pathlib import Path
import subprocess
import sys
import time
sys.path.insert(0, "scripts")
import install_demo
install_demo.demo_images.REGISTRY = sys.argv.pop(1)
verify_http = install_demo.verify_http
def verify_with_guest_ca(*args):
    ca = Path.home() / "guest-test-root.crt"
    if not ca.exists():
        for _ in range(60):
            result = subprocess.run(["docker", "compose", "exec", "-T", "caddy", "cat",
                                     "/data/caddy/pki/authorities/local/root.crt"], capture_output=True)
            if result.returncode == 0:
                ca.write_bytes(result.stdout)
                break
            time.sleep(1)
        subprocess.run(["sudo", "install", "-m644", ca,
                        "/usr/local/share/ca-certificates/gemapi-guest.crt"], check=True)
        subprocess.run(["sudo", "update-ca-certificates"], check=True)
    return verify_http(*args)
install_demo.verify_http = verify_with_guest_ca
install_demo.main()
PY
}
installer --cluster 16/main --approve-local --public-origin "$origin"
docker compose exec -T app python -c 'import os; assert os.environ["MISTRAL_API_KEY"] == "synthetic-vm" and os.environ["AUTH_IDLE_SECONDS"] == "3600"'
sudo -u postgres psql -X -v ON_ERROR_STOP=1 -d "$database" -c "UPDATE gemapi.systemes SET designation='Témoin HTTPS'"
docker compose exec -T app sh -c 'echo temoin > "$MEDIA_ROOT/qualification.txt"'
fingerprint > "$HOME/before"
check
for kit in next first; do
    (cd "$HOME/$kit" && installer --update-kit "$root")
    installer
    cmp -s gemapi-distribution.json "$HOME/$kit/gemapi-distribution.json"
    check
done
