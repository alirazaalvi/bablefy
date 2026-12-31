#!/usr/bin/env bash
# Builds no services. Run after building the Worker and the production Docker image from this checkout.
set -euo pipefail

output=${1:?Provide an evidence directory}
image=${2:?Provide the locally built runtime image}
mkdir -p "$output"
output=$(cd "$output" && pwd)
scratch=$(mktemp -d)
container=
cleanup() {
  if [[ -n "$container" ]]; then docker rm "$container" >/dev/null || true; fi
  rm -rf "$scratch"
}
trap cleanup EXIT

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
git rev-parse HEAD > "$output/source-commit.txt"
docker image inspect --format '{{.Id}}' "$image" > "$output/runtime-image-id.txt"
container=$(docker create --network none "$image")

git archive --format=tar --output="$scratch/source.tar" HEAD
mkdir -p "$scratch/container-notices"
for pair in 'LICENSE LICENSE.txt' 'NOTICE NOTICE.txt' 'THIRD_PARTY_NOTICES.txt THIRD_PARTY_NOTICES.txt'; do
  read -r original public_name <<< "$pair"
  tar -xOf "$scratch/source.tar" "$original" | cmp - "$original"
  cmp ".output/public/licenses/$public_name" "$original"
  docker cp "$container:/app/$original" "$scratch/container-notices/root-$public_name" >/dev/null
  cmp "$scratch/container-notices/root-$public_name" "$original"
  docker cp "$container:/app/.output/public/licenses/$public_name" "$scratch/container-notices/public-$public_name" >/dev/null
  cmp "$scratch/container-notices/public-$public_name" "$original"
done
shasum -a 256 LICENSE NOTICE THIRD_PARTY_NOTICES.txt > "$output/notice-sha256.txt"
printf '%s\n' "Source archive, Worker assets, and runtime image notices match."

for record in dependency-licenses.csv upstream-licenses.csv terms-review.csv; do
  docker cp "$container:/app/docs/releasing/$record" "$scratch/$record" >/dev/null
  cmp "$scratch/$record" "docs/releasing/$record"
done

run_image() {
  local entrypoint=$1
  shift
  docker run --rm --interactive --network none --read-only --cap-drop ALL --entrypoint "$entrypoint" "$image" "$@"
}
# Let dpkg-query expand its own field syntax.
# shellcheck disable=SC2016
run_image dpkg-query -W -f='${db:Status-Status}\t${binary:Package}\t${Version}\n' |
  awk -F '\t' '$1 == "installed" { print $2 "\t" $3 }' > "$output/debian-packages.tsv"
# Let the container shell expand the package name.
# shellcheck disable=SC2016
run_image sh -ec '
  while read -r package version; do
    name=${package%%:*}
    path="/usr/share/doc/$name/copyright"
    if test -r "$path"; then
      printf "%s\t%s\n" "$package" "$path"
    else
      printf "%s\t%s\n" "$package" "missing from image"
    fi
  done
' < "$output/debian-packages.tsv" > "$output/debian-copyright.tsv"
run_image sh -ec '
  if test -r /usr/local/LICENSE; then
    sha256sum /usr/local/LICENSE
  else
    printf "%s\n" "Node distribution license file not found at /usr/local/LICENSE"
  fi
' > "$output/node-license.txt"

# The ambiguous development tool is allowed in the lockfile but should not ship as a runtime package.
run_image find /app/.output -iname '*drizzle-kit*' -print > "$output/drizzle-kit-runtime-paths.txt"
if [[ -s "$output/drizzle-kit-runtime-paths.txt" ]]; then
  echo "Found a runtime path for drizzle-kit. Review the image before distribution." >&2
  exit 1
fi

mkdir -p "$scratch/packages"
for directory in cli sdk/js sdk/react sdk/angular sdk/vue; do
  archive=$(
    cd "$directory"
    npm pack --ignore-scripts --pack-destination "$scratch/packages" --json |
      node -e 'console.log(JSON.parse(require("node:fs").readFileSync(0, "utf8"))[0].filename)'
  )
  tar -xOf "$scratch/packages/$archive" package/LICENSE | cmp - "$directory/LICENSE"
  tar -tf "$scratch/packages/$archive" > "$output/$archive.files.txt"
done
printf '%s\n' "Verified exact license copies in five npm tarballs. No packages published."
