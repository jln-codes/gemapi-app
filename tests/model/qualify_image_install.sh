# Sourcé exclusivement depuis le clone et le cluster jetables de qualify_local_deploy.sh.
[ "$mode" = socket ]
: "${GEMAPI_TEST_REGISTRY_PORT:?}"
revision=$(git rev-parse HEAD)
registry="127.0.0.1:$GEMAPI_TEST_REGISTRY_PORT/jln-codes"
app="$registry/gemapi-app:sha-$revision"
database=gemapi_demo_montagny
installer() {
    # Le registre éphémère remplace uniquement le nom d’hôte du registre.
    PATH="${kit_path:-$PATH}" python3 -c 'import sys; sys.path.insert(0,"scripts"); import demo_images,install_demo
demo_images.REGISTRY=sys.argv.pop(1)
install_demo.main()' "$registry" "$@"
}
db_snapshot() {
    "${psqlq[@]}" -d postgres -c "SELECT oid FROM pg_database WHERE datname='$database'"
    "${psqlq[@]}" -d postgres -c "SELECT oid,rolpassword FROM pg_authid WHERE rolname='${database}_web'" | sha256sum
    "$bin/pg_dump" -h "$sock" -p "$dbport" -d "$database" --schema=gemapi --data-only |
        sed -E '/^\\(un)?restrict /d' | sha256sum
    sha256sum .env .gemapi-demo/{installation,local}.json
}
media_snapshot() {
    docker run --rm --entrypoint sh -v "$project"_media:/media:ro "$app" -ec \
        'cd /media && find . -type f -print0 | sort -z | xargs -0 sha256sum' | sha256sum
    docker volume inspect --format '{{.Name}} {{.CreatedAt}}' "${project}_media"
}
if [ "$configuration" = resume ]; then
    # Déclencher un échec BuildKit déterministe au stade basemap après le seed.
    echo 'COPY qualification-absent /missing' >> services/plan-ign-raster/Dockerfile
    if bash scripts/install-demo.sh --cluster 16/business --approve-local --web-port "$webport"; then exit 1; fi
    git restore -- services/plan-ign-raster/Dockerfile compose.yaml
    test -e .gemapi-demo/database-requested && test ! -e .gemapi-demo/installed
    project=$(python3 -c 'import json;print(json.load(open(".gemapi-demo/local.json"))["project"])')
    prior=$(db_snapshot; media_snapshot)
fi
if [ "$configuration" = kit ]; then
    source tests/model/qualify_kit.sh
    prepare_kit
    installer --cluster 16/business --approve-local --web-port "$webport" --recover-env "$clone/.env"
    test -s .gemapi-demo/source.env.backup
    cmp .gemapi-demo/source.env.backup "$clone/.env"
else
    # Les Dockerfiles sont indisponibles pendant le parcours distribué.
    mv Dockerfile "$scratch/app.Dockerfile"
    mv services/plan-ign-raster/Dockerfile "$scratch/basemap.Dockerfile"
    installer --ghcr --cluster 16/business --approve-local --web-port "$webport"
fi
project=$(python3 -c 'import json;print(json.load(open(".gemapi-demo/local.json"))["project"])')
if [ "$configuration" = resume ]; then
    [ "$prior" = "$(db_snapshot; media_snapshot)" ]
fi
test "$before" = "$(snapshot)"
test -e .gemapi-demo/installed
docker compose exec -T basemap node --input-type=module -e '
import {setTimeout} from "node:timers/promises";
for (let attempt = 0; attempt < 45; attempt++) {
    try {
        const response = await fetch("http://127.0.0.1:8788/health", {signal: AbortSignal.timeout(1000)});
        if (response.ok) process.exit(0);
    } catch {}
    await setTimeout(1000);
}
throw new Error("Le moteur cartographique ne répond pas sur /health après son démarrage.");
'
(cd "${GEMAPI_BROWSER_CHECKOUT:?}" && GEMAPI_E2E_URL="http://127.0.0.1:$webport" GEMAPI_TEST_DISTRIBUTION=1 \
    node_modules/.bin/playwright test gemapi-distribution.spec.js --reporter=line)
"${psqlq[@]}" -d "$database" -c "UPDATE gemapi.systemes SET designation='Qualification GHCR'"
docker compose exec -T app sh -c 'echo temoin > "$MEDIA_ROOT/qualification.txt"'
prior=$(db_snapshot; media_snapshot)
if [ "$configuration" = kit ]; then
    qualify_kit_update
else
    # Une seconde révision compatible (commit vide du clone jetable) teste un
    # véritable changement des deux digests ainsi que le retour arrière.
    git -c user.name=Qualification -c user.email=ci@example.invalid commit -q --allow-empty -m 'Qualification update'
    next=$(git rev-parse HEAD)
    for service in app basemap; do
        repo="$registry/gemapi-$service"
        printf 'FROM %s\nLABEL org.opencontainers.image.revision=%s\n' "$repo:sha-$revision" "$next" |
            docker build -t "$repo:sha-$next" -
        docker push "$repo:sha-$next"
        if [ "$service" = app ]; then
            cp .gemapi-demo/images.json "$scratch/before-partial.json"
            if installer --ghcr --start-local; then exit 1; fi
            cmp "$scratch/before-partial.json" .gemapi-demo/images.json
            test "$prior" = "$(db_snapshot; media_snapshot)"
        fi
    done
    for target in "$next" "$revision"; do
        git switch --detach "$target"
        installer --ghcr --start-local
        for service in app basemap; do
            container=$(docker compose ps -q "$service")
            test "$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "$target"
        done
        test "$prior" = "$(db_snapshot; media_snapshot)"
    done
fi
installer --reset-demo <<<"$database"
test "$("${psqlq[@]}" -d "$database" -c "SELECT count(*) FROM gemapi.systemes WHERE designation='Qualification GHCR'")" = 0
docker compose exec -T app sh -c 'test ! -e "$MEDIA_ROOT/qualification.txt"'
installer
client_pid
