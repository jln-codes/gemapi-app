#!/usr/bin/env bash
set -euo pipefail
test "$GITHUB_REF" = refs/heads/main
test "$GITHUB_REPOSITORY" = jln-codes/gemapi-app
check_tip() {
    test "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" = "$GITHUB_SHA"
}
check_tip
if [ -z "$VERSION" ]; then
    mapfile -t versions < <(git tag --points-at HEAD | sed -n 's/^app-//p' | grep -Ex 'v[0-9]+\.[0-9]+\.[0-9]+')
    if (( ${#versions[@]} > 1 )); then echo 'Plusieurs tags applicatifs : sélectionner une version.' >&2; exit 1; fi
    VERSION=${versions[0]:-}
fi
if [ -n "$VERSION" ]; then
    [[ "$VERSION" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
    test "$(git rev-parse "refs/tags/app-$VERSION^{commit}")" = "$GITHUB_SHA"
fi
printf '%s' "$GH_TOKEN" | docker login ghcr.io -u "$GITHUB_ACTOR" --password-stdin
# Précontrôler tous les tags fixes avant la première écriture. Un second
# build du même Git SHA peut avoir des dépendances ou un digest différents.
missing=$(mktemp)
for service in app basemap; do
    image="gemapi-$service:sha-$GITHUB_SHA"
    id=$(docker image inspect --format '{{.Id}}' "$image")
    for tag in "sha-$GITHUB_SHA" ${VERSION:+"$VERSION"}; do
        ref="ghcr.io/jln-codes/gemapi-$service:$tag"
        err=$(mktemp)
        if manifest=$(docker buildx imagetools inspect --raw "$ref" 2>"$err"); then
            test "$(jq -r '.config.digest' <<<"$manifest")" = "$id" || {
                echo "Le tag $ref désigne déjà une construction différente." >&2; exit 1;
            }
        elif grep -Eiq 'manifest unknown|name unknown|: not found' "$err"; then
            echo "$ref" >> "$missing"
        else
            cat "$err" >&2; exit 1
        fi
    done
done
# Publier d’abord les deux tags SHA, vérifier les manifests, puis les alias.
for tag in "sha-$GITHUB_SHA" ${VERSION:+"$VERSION"} latest; do
    check_tip
    for service in app basemap; do
        image="gemapi-$service:sha-$GITHUB_SHA"
        ref="ghcr.io/jln-codes/gemapi-$service:$tag"
        if [ "$tag" = latest ] || grep -Fxq "$ref" "$missing"; then
            docker tag "$image" "$ref"
            docker push "$ref"
        fi
        manifest=$(docker buildx imagetools inspect --raw "$ref")
        test "$(jq -r '.config.digest' <<<"$manifest")" = "$(docker image inspect --format '{{.Id}}' "$image")"
    done
done

for service in app basemap; do
    ref="ghcr.io/jln-codes/gemapi-$service"
    digest=$(docker buildx imagetools inspect "$ref:sha-$GITHUB_SHA" --format '{{json .Manifest}}' | jq -er .digest)
    [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]]
    echo "$service=$ref@$digest" >> "$GITHUB_OUTPUT"
done
