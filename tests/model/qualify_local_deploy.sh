#!/bin/bash
set -euo pipefail
for key in ${!PG@}; do unset "$key"; done
cd "$(dirname "$0")/../.."
mode=${1:?socket ou tcp}
case "$mode" in socket|tcp) ;; *) exit 2 ;; esac
scratch=$(mktemp -d /tmp/gemapi02.XXXXXX)
clone="$scratch/clone"
bin=$(pg_config --bindir)
data="$scratch/data"
sock="$scratch/socket"
dbport=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
export PG_CLUSTER_CONF_ROOT="$scratch/etc"
mkdir -p "$PG_CLUSTER_CONF_ROOT/16" "$sock"
chmod 755 "$sock"
if [ "$mode" = tcp ]; then chmod 700 "$sock"; fi
git clone -q --no-hardlinks . "$clone"
# Inclure les sources de la candidate lors d’une recette avant commit.
cp scripts/{install-demo.sh,install_demo.py,proxy.py,local_postgres.py,demo_runtime.py,demo_env.py,demo_reset.py,demo_images.py,demo_distribution.py,demo_update.py} "$clone/scripts/"
cp .env.example "$clone/"
cp docker/compose.ghcr.yaml docker/compose.demo-*.yaml "$clone/docker/"
cp demo/data/import_demo.py "$clone/demo/data/"
cd "$clone"
"$bin/initdb" -D "$data" --auth-local=peer --auth-host=scram-sha-256 --encoding=UTF8 --no-locale >/dev/null
ln -s "$data" "$PG_CLUSTER_CONF_ROOT/16/business"
cat >> "$data/postgresql.conf" <<CONF
data_directory='$data'
unix_socket_directories='$sock'
port=$dbport
listen_addresses=''
CONF
cleanup(){
    status=$?
    if [ -e .gemapi-demo/local.json ]; then
        project=$(python3 -c 'import json; print(json.load(open(".gemapi-demo/local.json"))["project"])')
        docker compose -p "$project" -f compose.yaml --env-file /dev/null down -v --rmi local || status=1
    fi
    if [ -e .gemapi-demo/native/data/postmaster.pid ]; then "$bin/pg_ctl" -D .gemapi-demo/native/data -m fast -w stop; fi
    "$bin/pg_ctl" -D "$data" -m fast -w stop
    if [ "$status" -eq 0 ]; then rm -rf -- "$scratch"; fi
    echo "Recette $mode, statut $status"
    exit "$status"
}
"$bin/pg_ctl" -D "$data" -l "$scratch/pg.log" -w start
trap cleanup EXIT
psqlq=(psql -h "$sock" -p "$dbport" -XqAtw -v ON_ERROR_STOP=1)
"${psqlq[@]}" -d postgres -c 'CREATE DATABASE exploitation'
"${psqlq[@]}" -d exploitation -c "CREATE ROLE cartographe; CREATE TABLE public.temoin(id integer); INSERT INTO public.temoin VALUES (42); GRANT SELECT ON public.temoin TO cartographe"
snapshot() {
    "${psqlq[@]}" -d exploitation -c "SELECT id,has_table_privilege('cartographe','public.temoin','SELECT'),pg_postmaster_start_time() FROM public.temoin"
    sha256sum "$data/postgresql.conf" "$data/pg_ident.conf"
}
coproc CLIENT { "${psqlq[@]}" -d exploitation; }
client_pid() {
    echo 'SELECT pg_backend_pid();' >&"${CLIENT[1]}"
    read -r -t 10 -u "${CLIENT[0]}" pid
}
client_pid
initial_pid=$pid
before=$(snapshot)
hba=$(sha256sum "$data/pg_hba.conf")
configuration=${2:-absent}
if [ "$mode" = tcp ]; then configuration=${2:-providers}; fi
providers=(INFOCLIMAT_API_KEY MISTRAL_API_KEY ARPEGE_API_KEY AROME_API_KEY LEGIFRANCE_CLIENT_ID LEGIFRANCE_CLIENT_SECRET)
recovery=()
case "$configuration" in
    absent) ;;
    template) cp .env.example .env ;;
    providers|recover|repair|reset|ghcr|resume|kit)
        cp .env.example .env
        for key in "${providers[@]}"; do
            sed -i "s/^${key}=.*/${key}=synthetic-config-first-$key/" .env
        done
        if [ "$configuration" = recover ]; then
            sed -i 's/^AUTH_DEPLOYMENT=$/AUTH_DEPLOYMENT=demo/;s/^FIELD_DATA_EPOCH=$/FIELD_DATA_EPOCH=old-epoch/' .env
            echo 'GEMAPI_LOCAL_POSTGRES_PASSWORD=obsolete-synthetic' >> .env
            cp .env "$scratch/before.env"
            recovery=(--recover-env .env)
        fi ;;
    *) echo "Configuration attendue : absent, template, providers, repair, reset, recover, ghcr, resume ou kit" >&2; exit 2 ;;
esac
# Un port propre à la recette permet de qualifier plusieurs configurations en parallèle.
webport=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
# La copie de recette source utilise le même réseau de build que le runner.
if [ -n "${GEMAPI_TEST_APT_RELAY:-}" ] && [[ "$configuration" != ghcr && "$configuration" != kit ]]; then
    python3 - "$GEMAPI_TEST_APT_RELAY" <<'PYTHON'
import ipaddress, sys
from pathlib import Path
relay = ipaddress.IPv4Address(sys.argv[1])
compose = Path("compose.yaml")
text = compose.read_text()
line = "    build: ./services/plan-ign-raster"
assert text.count(line) == 1
compose.write_text(text.replace(line, f"""    build:
      context: ./services/plan-ign-raster
      extra_hosts:
        - archive.ubuntu.com={relay}
        - security.ubuntu.com={relay}"""))
PYTHON
fi
if [[ "$configuration" = ghcr || "$configuration" = resume || "$configuration" = kit ]]; then
    source tests/model/qualify_image_install.sh
    [ "$initial_pid" = "$pid" ]
    exit 0
fi
if [ "$mode" = socket ]; then
    bash scripts/install-demo.sh --web-port "$webport" "${recovery[@]}" <<<oui
else
    bash scripts/install-demo.sh --cluster 16/business --approve-local --web-port "$webport" "${recovery[@]}"
fi
python3 -c 'import json,sys; assert json.load(open(".gemapi-demo/local.json"))["transport"]==sys.argv[1]' "$mode"
[ "$before" = "$(snapshot)" ]
[ "$(stat -c %a .env)" = 600 ] && [ ! -e .env.demo ] || exit 1
# Comparer les données, le vérificateur de connexion, les UUID et les médias
# entre opérations sur la seule instance PostgreSQL jetable de cette recette.
installation_fingerprint() {
    "$bin/pg_dump" -h "$sock" -p "$dbport" -d gemapi_demo_montagny --schema=gemapi --data-only |
        sed -E '/^\\(un)?restrict /d' | sha256sum
    "${psqlq[@]}" -d postgres -c "SELECT oid,rolpassword FROM pg_authid WHERE rolname='gemapi_demo_montagny_web'" | sha256sum
    sha256sum .gemapi-demo/installation.json
    docker compose exec -T app python -c '
import hashlib, os
from pathlib import Path
root = Path(os.environ["MEDIA_ROOT"])
files = sorted(p for p in root.rglob("*") if p.is_file())
assert files
h = hashlib.sha256()
for p in files:
    h.update(str(p.relative_to(root)).encode() + b"\0" + hashlib.sha256(p.read_bytes()).digest())
print(h.hexdigest())'
}
if [ "$configuration" = repair ]; then
    [ "$mode" = socket ]
    original_installation=$(installation_fingerprint)
fi
bash scripts/install-demo.sh
if [ "$configuration" = repair ]; then
    [ "$original_installation" = "$(installation_fingerprint)" ]  # D
fi
if [ "$configuration" = recover ]; then
    cmp -s .gemapi-demo/source.env.backup "$scratch/before.env"
    [ "$(stat -c %a .gemapi-demo/source.env.backup)" = 600 ]
    if grep -Eq 'obsolete-synthetic|old-epoch' .env; then exit 1; fi
fi
if [[ "$configuration" =~ ^(providers|recover|repair)$ ]]; then
    # Comparer dans les conteneurs. Les sorties ne contiennent aucune valeur.
    docker compose exec -T app python -c '
import os,sys
assert all(os.environ[k] == "synthetic-config-first-" + k for k in sys.argv[1:])' "${providers[@]}"
    for service in basemap caddy; do
        docker compose exec -T "$service" sh -ec 'for k do ! printenv "$k" >/dev/null || exit 1; done' sh "${providers[@]}"
    done
    caddy_id=$(docker compose ps -q caddy)
    sed -i 's/^MISTRAL_API_KEY=.*/MISTRAL_API_KEY=synthetic-config-renewed/' .env
    bash scripts/install-demo.sh --start-local
    docker compose exec -T app python -c 'import os; assert os.environ["MISTRAL_API_KEY"] == "synthetic-config-renewed"'
    [ "$caddy_id" = "$(docker compose ps -q caddy)" ]
    bash scripts/install-demo.sh
fi
if [ "$configuration" = repair ]; then
    [ "$original_installation" = "$(installation_fingerprint)" ]  # C
    project=$(python3 -c 'import json; print(json.load(open(".gemapi-demo/local.json"))["project"])')
    docker compose rm --stop --force app basemap
    docker image rm "$project-app:latest" "$project-basemap:latest"
    bash scripts/install-demo.sh
    [ "$original_installation" = "$(installation_fingerprint)" ]  # E
fi
if [ "$configuration" = reset ]; then
    [ "$mode" = socket ]
    db=gemapi_demo_montagny
    before_media=$(installation_fingerprint | tail -1)
    role_before=$("${psqlq[@]}" -d postgres -c "SELECT oid,rolpassword FROM pg_authid WHERE rolname='${db}_web'" | sha256sum)
    cp .env "$scratch/before-reset.env"
    value_epoch() { python3 -c 'import json; print(json.load(open(".gemapi-demo/installation.json"))["epoch"])'; }
    epoch_before=$(value_epoch)
    marker=$("${psqlq[@]}" -d postgres -c "SELECT shobj_description(oid,'pg_database') FROM pg_database WHERE datname='$db'")
    # Modifier uniquement les ressources éphémères ; la mise à jour conserve ces témoins.
    "${psqlq[@]}" -d "$db" -c "UPDATE gemapi.systemes SET designation='Témoin de recette'"
    docker compose exec -T --user 10001 app sh -c 'echo temoin > "$MEDIA_ROOT/qualification.txt"'
    dirty=$(installation_fingerprint)
    docker compose build app basemap
    bash scripts/install-demo.sh --start-local
    [ "$dirty" = "$(installation_fingerprint)" ]
    if bash scripts/install-demo.sh --reset-demo <<<non; then exit 1; fi
    [ "$dirty" = "$(installation_fingerprint)" ] && [ ! -e .gemapi-demo/reset.json ] || exit 1
    "${psqlq[@]}" -d postgres -c "COMMENT ON DATABASE $db IS 'production-test'"
    if bash scripts/install-demo.sh --reset-demo <<<"$db"; then exit 1; fi
    [ "$dirty" = "$(installation_fingerprint)" ] && [ ! -e .gemapi-demo/reset.json ] || exit 1
    "${psqlq[@]}" -d postgres -c "COMMENT ON DATABASE $db IS '$marker'"
    images=$(docker compose images -q | sort)
    # Le conteneur peut encore exister après retrait de son tag local.
    project=$(python3 -c 'import json; print(json.load(open(".gemapi-demo/local.json"))["project"])')
    image=$(docker inspect -f '{{.Image}}' "$(docker compose ps -q app)")
    docker tag "$image" "$project-app:qualification"
    docker image rm "$project-app:latest"
    if bash scripts/install-demo.sh --reset-demo <<<"$db"; then exit 1; fi
    [ ! -e .gemapi-demo/reset.json ] && [ "$dirty" = "$(installation_fingerprint)" ] || exit 1
    docker tag "$image" "$project-app:latest"
    docker image rm "$project-app:qualification"
    # Une connexion QGIS ouverte bloque le reset, qui reste reprenable.
    coproc KEEP_DB { "${psqlq[@]}" -d "$db"; }
    echo 'SELECT 1;' >&"${KEEP_DB[1]}"
    read -r -t 10 -u "${KEEP_DB[0]}" witness
    if bash scripts/install-demo.sh --reset-demo <<<"$db"; then exit 1; fi
    [ -s .gemapi-demo/reset.json ] && [ "$(value_epoch)" = "$epoch_before" ] || exit 1
    if bash scripts/install-demo.sh --start-local; then exit 1; fi
    echo '\q' >&"${KEEP_DB[1]}"
    wait "$KEEP_DB_PID"
    bash scripts/install-demo.sh --reset-demo <<<"$db"
    [ "$epoch_before" != "$(value_epoch)" ] && [ ! -e .gemapi-demo/reset.json ] || exit 1
    [ "$role_before" = "$("${psqlq[@]}" -d postgres -c "SELECT oid,rolpassword FROM pg_authid WHERE rolname='${db}_web'" | sha256sum)" ]
    [ "$before_media" = "$(installation_fingerprint | tail -1)" ]
    [ "$images" = "$(docker compose images -q | sort)" ]
    cmp -s <(sed '/^FIELD_DATA_EPOCH=/d' "$scratch/before-reset.env") <(sed '/^FIELD_DATA_EPOCH=/d' .env)
    cmp -s "$scratch/before-reset.env" ".gemapi-demo/before-reset-$epoch_before.env.backup"
    [ "$("${psqlq[@]}" -d "$db" -c "SELECT count(*) FROM gemapi.systemes WHERE designation='Témoin de recette'")" = 0 ]
    [ "$("${psqlq[@]}" -d "$db" -c "SELECT count(*) FROM gemapi.prestations")" = 100 ]
    [ "$("${psqlq[@]}" -d "$db" -c "SHOW gemapi.demo_epoch")" = "$(value_epoch)" ]
    first_reset=$(value_epoch)
    docker compose build app basemap && bash scripts/install-demo.sh --reset-demo <<<"$db"
    [ "$first_reset" != "$(value_epoch)" ]
    [ "$before_media" = "$(installation_fingerprint | tail -1)" ]
    cmp -s <(sed '/^FIELD_DATA_EPOCH=/d' "$scratch/before-reset.env") <(sed '/^FIELD_DATA_EPOCH=/d' .env)
    bash scripts/install-demo.sh
fi
if [ "$mode" = socket ]; then
    cp "$data/pg_hba.conf" "$scratch/installed.hba"
    echo '# Modification tierce à préserver' >> "$data/pg_hba.conf"
    conflict=$(sha256sum "$data/pg_hba.conf")
    if bash scripts/install-demo.sh --rollback-local --approve-local; then exit 1; fi
    [ "$conflict" = "$(sha256sum "$data/pg_hba.conf")" ]
    cp "$scratch/installed.hba" "$data/pg_hba.conf"
fi
bash scripts/install-demo.sh --rollback-local --approve-local
[ "$before" = "$(snapshot)" ]
[ "$hba" = "$(sha256sum "$data/pg_hba.conf")" ]
client_pid
[ "$initial_pid" = "$pid" ]
echo '\q' >&"${CLIENT[1]}"
echo "Service tiers, droits, témoin et HBA restauré vérifiés."
