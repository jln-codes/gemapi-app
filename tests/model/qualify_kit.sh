# Fonctions utilisées dans la recette distribuée avec registre et cluster jetables.
generate_kit() {
    local commit=$1 output=$2 service ref digest
    local -a pins=()
    for service in app basemap; do
        ref="$registry/gemapi-$service:sha-$commit"
        docker pull "$ref"
        digest=$(docker image inspect -f '{{index .RepoDigests 0}}' "$ref")
        pins+=("$digest")
    done
    (cd "$clone" && python3 - "$registry" "$commit" "${pins[@]}" "$output" <<'PY'
import runpy
import sys
sys.path.insert(0, "scripts")
import demo_images
demo_images.REGISTRY = sys.argv.pop(1)
runpy.run_path("scripts/build-demo-kit.py", run_name="__main__")
PY
    )
    (cd "$output" && sha256sum -c "gemapi-demo-$commit.tar.gz.sha256")
    tar -xf "$output/gemapi-demo-$commit.tar.gz" -C "$output"
}
prepare_kit() {
    local artifact digest
    mkdir -p "$scratch/kits" "$scratch/kit-bin"
    generate_kit "$revision" "$scratch/kits"
    kit="$scratch/kits/gemapi-demo-$revision"
    # Préparer uniquement les commandes Unix nécessaires au pilote.
    for command in python3 docker pg_lsclusters; do
        ln -s "$(command -v "$command")" "$scratch/kit-bin/$command"
    done
    kit_path="$scratch/kit-bin"
    ! PATH="$kit_path" command -v git
    cd "$kit"
    test ! -e .git && test ! -e Dockerfile && test ! -d webapp/frontend
    test ! -d tests && test ! -e .env && test ! -e .gemapi-demo
    # Le kit et le frontend de l’image portent le même couple ZIP/QGZ.
    for artifact in gemapi-app.zip prestations_demo.qgz; do
        digest=$(sha256sum "qgis/$artifact" | cut -d' ' -f1)
        docker run --rm --entrypoint python "$registry/gemapi-app:sha-$revision" -c \
          'from importlib.resources import files; import hashlib,sys
p=files("gemapi_webapp.frontend_assets") / "qgis" / sys.argv[1]
assert hashlib.sha256(p.read_bytes()).hexdigest() == sys.argv[2]' "$artifact" "$digest"
    done
    # Un kit altéré, tronqué ou lié à des images d'une autre révision
    # doit échouer avant la création de la base.
    mv docker/caddy/Caddyfile "$scratch/original-Caddyfile"
    if installer --cluster 16/business --approve-local --web-port "$webport"; then exit 1; fi
    mv "$scratch/original-Caddyfile" docker/caddy/Caddyfile
    cp gemapi-distribution.json "$scratch/manifest"
    sed -i "s/$revision/0000000000000000000000000000000000000000/" gemapi-distribution.json
    if installer --cluster 16/business --approve-local --web-port "$webport"; then exit 1; fi
    cp "$scratch/manifest" gemapi-distribution.json
    test ! -e .gemapi-demo/database-requested
}
qualify_kit_update() {
    # Mettre à jour un vrai fichier distribué et la révision des deux images.
    local next service repo staged proxy
    echo '# Révision suivante de qualification' >> "$clone/docker/caddy/Caddyfile"
    unlink "$clone/docs/GEMAPI-DISTRIBUTION.md"
    git -C "$clone" -c user.name=Qualification -c user.email=ci@example.invalid \
        commit -q -am 'Qualification kit update'
    next=$(git -C "$clone" rev-parse HEAD)
    for service in app basemap; do
        repo="$registry/gemapi-$service"
        printf 'FROM %s\nLABEL org.opencontainers.image.revision=%s\n' "$repo:sha-$revision" "$next" |
            docker build --provenance=false -t "$repo:sha-$next" -
        docker push "$repo:sha-$next"
    done
    mkdir "$scratch/update" "$scratch/previous"
    generate_kit "$next" "$scratch/update"
    generate_kit "$revision" "$scratch/previous"
    if [ -n "${GEMAPI_TEST_PUBLIC_KITS:-}" ]; then
        mkdir -p "$GEMAPI_TEST_PUBLIC_KITS"
        cp "$scratch/previous/gemapi-demo-$revision.tar.gz" "$GEMAPI_TEST_PUBLIC_KITS/first.tar.gz"
        cp "$scratch/update/gemapi-demo-$next.tar.gz" "$GEMAPI_TEST_PUBLIC_KITS/next.tar.gz"
    fi
    # Interruption après copie d’un fichier et retrait d’un fichier obsolète.
    export GEMAPI_TEST_NEXT_KIT="$scratch/update/gemapi-demo-$next"
    python3 - <<'PYTEST'
import json
from pathlib import Path
import os
import shutil
incoming = Path(os.environ["GEMAPI_TEST_NEXT_KIT"])
manifest = "gemapi-distribution.json"
Path(".gemapi-demo/kit-update.json").write_text(json.dumps({
    "previous": json.loads(Path(manifest).read_text()),
    "incoming": json.loads((incoming / manifest).read_text()),
}))
shutil.copyfile(incoming / "docker/caddy/Caddyfile", "docker/caddy/Caddyfile")
Path("docs/GEMAPI-DISTRIBUTION.md").unlink()
PYTEST
    if installer; then exit 1; fi
    docker compose stop
    printf 'témoin local\n' > docs/local.txt
    proxy=$(docker compose ps -aq caddy)
    for staged in "$scratch/update/gemapi-demo-$next" "$scratch/previous/gemapi-demo-$revision"; do
        (cd "$staged" && installer --update-kit "$kit")
        cmp "$staged/gemapi-distribution.json" gemapi-distribution.json || {
            diff -u "$staged/gemapi-distribution.json" gemapi-distribution.json
            exit 1
        }
        installer --start-local
        test "$proxy" != "$(docker compose ps -q caddy)"
        proxy=$(docker compose ps -q caddy)
        test "$prior" = "$(db_snapshot; media_snapshot)"
        test -f docs/local.txt && test ! -e .gemapi-demo/kit-update.json
        if [ "$staged" = "$GEMAPI_TEST_NEXT_KIT" ]; then
            test ! -e docs/GEMAPI-DISTRIBUTION.md
            (cd "$GEMAPI_BROWSER_CHECKOUT" && GEMAPI_E2E_URL="http://127.0.0.1:$webport" \
                GEMAPI_TEST_PREVIOUS_FRONTEND="$clone/webapp/frontend" \
                node_modules/.bin/playwright test gemapi-rename.spec.js --reporter=line)
        fi
        for service in app basemap; do
            container=$(docker compose ps -q "$service")
            test "$(docker inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "${staged##*gemapi-demo-}"
        done
    done
}
