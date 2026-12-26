#!/usr/bin/env bash
# Names the images of a commit that passed CI: built ones (digest files in $1, one per image) get `nightly` and
# `sha-<commit>`; unaffected ones are identical to the current `nightly` and only get the sha tag, so every commit that
# passed has a complete set. Every source is resolved before the first tag moves.
# Environment: MATRIX (plan-cd.py), REPOSITORY (ghcr.io/<owner>/<repo>), GITHUB_SHA, GITHUB_STEP_SUMMARY.
set -euo pipefail
digests=$1
plan=$(jq -r '.[] | "\(.service)\(.variant.suffix) \(.build) \(.digest // "")"' <<< "$MATRIX")
sources=()
while read -r name build reused_digest; do
  image="${REPOSITORY,,}_$name"
  tag_nightly=false
  if [ -n "$reused_digest" ]; then
    digest=$reused_digest
    tag_nightly=true
  elif [ "$build" = true ]; then
    digest=$(cat "$digests/$name")
    tag_nightly=true
  elif ! digest=$(docker buildx imagetools inspect "$image:nightly" --format '{{.Manifest.Digest}}'); then
    echo "::error::No nightly image for $image yet; run CD manually with target=all or its service."
    exit 1
  fi
  if ! [[ "$digest" =~ ^sha256:[0-9a-f]{64}$ ]] || ! docker buildx imagetools inspect "$image@$digest" >/dev/null; then
    echo "::error::$image has no usable digest ('$digest')."
    exit 1
  fi
  sources+=("$image $digest $tag_nightly")
done <<< "$plan"
for source in "${sources[@]}"; do
  read -r image digest tag_nightly <<< "$source"
  tags=(--tag "$image:sha-$GITHUB_SHA")
  if [ "$tag_nightly" = true ]; then tags+=(--tag "$image:nightly"); fi
  docker buildx imagetools create "${tags[@]}" "$image@$digest"
  printf 'Tagged `%s@%s` as `sha-%s`%s\n\n' "$image" "$digest" "$GITHUB_SHA" \
    "$([ "$tag_nightly" = true ] && echo ' and `nightly`' || echo ' (unchanged)')" >> "$GITHUB_STEP_SUMMARY"
done
