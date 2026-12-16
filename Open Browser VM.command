#!/bin/bash
# Copy the verified Apple Silicon kit once, then use this source tree for new guest installs.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
root=$PWD
source_file="OrbitOS-Browser-Mac-arm64.tar.gz"
archive="${ORBIT_KIT:-$root/../Media/$source_file}"
digest="080301c968b7013305fdd31904a4b147ee56090410178f26f4efe8a2ee1d0868"
runtime="${ORBIT_RUNTIME:-$root/../OrbitOS Browser Runtime}"
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" != 1 ]; then
  echo "The prepared kit is for Apple Silicon. Run Start OrbitOS.command to build for another CPU."
  exit 1
fi
for tool in python3 node npm hdiutil; do
  command -v "$tool" >/dev/null || { echo "Missing $tool. Install Python 3 and Node.js 22+ with npm."; exit 1; }
done
node -e 'if (+process.versions.node.split(".")[0] < 22) { console.error("Requires Node.js 22+."); process.exit(1) }'
if [ ! -e "$runtime" ]; then
  if [ ! -f "$archive" ]; then
    echo "No browser kit at $archive. Check the LaCie share or run Start OrbitOS.command to prepare from source."
    exit 1
  fi
  echo "Preparing OrbitOS. Copying the 507 MiB browser kit to this Mac once…"
  stage=$(mktemp -d "$runtime.tmp.XXXXXX")
  trap 'if [ -d "$stage" ]; then echo "Partial setup kept at $stage"; fi' EXIT
  cp "$archive" "$stage/kit.tar.gz"
  (
    cd "$stage"
    echo "$digest  kit.tar.gz" | shasum -a 256 -c -
    tar -xzf kit.tar.gz
    test -x 'OrbitOS Media/amd64/relay/bin/tm-relay'
    test -f 'OrbitOS/deploy/browser64/node_modules/.orbit-digest'
    unlink kit.tar.gz
    printf '%s\n' "$digest" > .kit-identity
  )
  test ! -e "$runtime" || { echo 'Another copy has already prepared this kit. Retry.'; exit 1; }
  mv "$stage" "$runtime"
  trap - EXIT
fi
if [ ! -f "$runtime/.kit-identity" ] || [ "$(cat "$runtime/.kit-identity")" != "$digest" ]; then
  echo "Unrecognized runtime at $runtime. Move it aside before trying again."
  exit 1
fi
# Keep the prepared SDK and helper. All code and seed files come from this release.
COPYFILE_DISABLE=1 tar --exclude=node_modules --exclude=__pycache__ --exclude=.DS_Store -cf - \
  deploy tools web package.json 'Start OrbitOS.command' | tar -xf - -C "$runtime/OrbitOS"
exec /bin/sh "$runtime/OrbitOS/Start OrbitOS.command" "$@"
