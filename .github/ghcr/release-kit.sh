#!/usr/bin/env bash
set -euo pipefail
test "$GITHUB_REF" = refs/heads/main
test "$GITHUB_REPOSITORY" = jln-codes/gemapi-app
test "$(gh api "repos/$GITHUB_REPOSITORY/git/ref/heads/main" --jq .object.sha)" = "$GITHUB_SHA"
tag="dist-$GITHUB_SHA"
archive="gemapi-demo-$GITHUB_SHA.tar.gz"
cd "$RUNNER_TEMP/kit"
sha256sum -c "$archive.sha256"
if existing=$(gh release view "$tag" -R "$GITHUB_REPOSITORY" --json isDraft --jq .isDraft); then
    # Une relance vérifie les artefacts publiés sans les écraser.
    previous=$(mktemp -d)
    gh release download "$tag" -R "$GITHUB_REPOSITORY" -D "$previous"
    cmp "$archive" "$previous/$archive"
    cmp "$archive.sha256" "$previous/$archive.sha256"
    test "$existing" = false
else
    gh release create "$tag" "$archive" "$archive.sha256" -R "$GITHUB_REPOSITORY" \
      --target "$GITHUB_SHA" --title "GEMAPI — distribution ${GITHUB_SHA:0:12}" \
      --notes "Démonstration linux/amd64. Révision Git $GITHUB_SHA. L’archive contient le guide et les digests OCI de la paire qualifiée." \
      --latest=false
fi
