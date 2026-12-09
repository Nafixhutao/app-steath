#!/usr/bin/env bash
# Build the component preview and publish it to the running Control Plane
# container, so it is reachable at https://console.nazxf.my.id/preview/.
#
#   ./publish.sh          build + upload
#   ./publish.sh --remove remove it from the container
#
# Nothing here touches resources/js, resources/css or git: the preview lives in
# .scratch/component-preview/ and is excluded via .git/info/exclude.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONTAINER="${CONTAINER:-stealth-control-plane-1}"
DEST="/app/public/preview"

if [[ "${1:-}" == "--remove" ]]; then
    sg docker -c "docker exec $CONTAINER rm -rf $DEST"
    echo "removed: $DEST"
    exit 0
fi

cd "$ROOT"
# Use the repo's own toolchain (`vp`), not `npx vite`: that would download a
# different Vite version from the registry instead of the one pinned here.
npm run preview:components:build

sg docker -c "docker exec $CONTAINER mkdir -p $DEST"
sg docker -c "docker cp .scratch/component-preview/dist/. $CONTAINER:$DEST/"

echo
echo "Preview: https://console.nazxf.my.id/preview/"
echo "Remove : ./publish.sh --remove"
