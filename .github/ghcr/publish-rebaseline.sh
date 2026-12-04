#!/usr/bin/env bash
set -euo pipefail
test "$GITHUB_REF" = refs/heads/development
test "$GITHUB_REPOSITORY" = jln-codes/gemapi-app
[[ "$GITHUB_SHA" =~ ^[0-9a-f]{40}$ ]]
[[ "$GITHUB_RUN_ID" =~ ^[0-9]+$ ]]
[[ "$GITHUB_RUN_ATTEMPT" =~ ^[0-9]+$ ]]
tag="rebaseline-01-$GITHUB_SHA-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
digest() {
    docker buildx imagetools inspect "$1" --format '{{json .Manifest}}' | jq -er .digest
}
declare -A previous
# Précontrôler les deux images et les deux nouveaux tags avant toute écriture.
for service in app basemap; do
    repo="ghcr.io/jln-codes/gemapi-$service"
    image="gemapi-$service:sha-$GITHUB_SHA"
    docker image inspect "$image" | jq -e --arg sha "$GITHUB_SHA" '
        .[0] | .Os == "linux" and .Architecture == "amd64"
        and .Config.Labels["org.opencontainers.image.revision"] == $sha
        and .Config.Labels["org.opencontainers.image.source"] == "https://github.com/jln-codes/gemapi-app"' >/dev/null
    previous[$service]=$(digest "$repo:latest")
    [[ "${previous[$service]}" =~ ^sha256:[0-9a-f]{64}$ ]]
    error="$DOCKER_CONFIG/$service.error"
    if docker buildx imagetools inspect "$repo:$tag" >/dev/null 2>"$error"; then
        echo "Le tag de recette existe déjà : $repo:$tag" >&2
        exit 1
    elif ! grep -Eiq 'manifest unknown|name unknown|: not found' "$error"; then
        echo "Impossible de vérifier l'absence du tag de recette : $repo:$tag" >&2
        exit 1
    fi
done
printf 'image\ttag\tdigest\tlatest_before\tlatest_after\n' > "$RUNNER_TEMP/ghcr-rebaseline.tsv"
for service in app basemap; do
    repo="ghcr.io/jln-codes/gemapi-$service"
    image="gemapi-$service:sha-$GITHUB_SHA"
    docker tag "$image" "$repo:$tag"
    docker push "$repo:$tag"
    published=$(digest "$repo:$tag")
    [[ "$published" =~ ^sha256:[0-9a-f]{64}$ ]]
    manifest=$(docker buildx imagetools inspect --raw "$repo@$published")
    # Le magasin containerd identifie l'image par son manifeste, le magasin classique par sa configuration.
    local_id=$(docker image inspect --format '{{.Id}}' "$image")
    config_digest=$(jq -er '.config.digest' <<<"$manifest")
    [[ "$config_digest" =~ ^sha256:[0-9a-f]{64}$ ]]
    [[ "$local_id" == "$published" || "$local_id" == "$config_digest" ]]
    after=$(digest "$repo:latest")
    test "$after" = "${previous[$service]}"
    printf '%s\t%s\t%s\t%s\t%s\n' "$repo" "$tag" "$published" "${previous[$service]}" "$after" >> "$RUNNER_TEMP/ghcr-rebaseline.tsv"
done
