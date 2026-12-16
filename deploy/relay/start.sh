#!/bin/sh
# Start the unmodified Tidemark relay. It is only for the Orbit loader on this machine.
set -eu
umask 077
revision=8f37e6cdee650fa4740a7129f859e3368c5db840
cache=${ORBIT_RELAY_DIR:-"${XDG_CACHE_HOME:-$HOME/.cache}/orbit-relay/$revision"}
mkdir -p "$cache"
if ! test -x "$cache/bin/tm-relay"; then
    command -v cargo >/dev/null 2>&1 || { echo 'Install the stable Rust toolchain to build tm-relay.' >&2; exit 1; }
    cargo install --locked --git https://github.com/tidemarksh/tidemark --rev "$revision" --root "$cache" tm-relay
fi
if [ "${1:-}" = "--build-only" ]; then exit 0; fi
port=${PORT:-8871}
case "$port" in ''|*[!0-9]*) echo 'Invalid local web port.' >&2; exit 1;; esac
echo "Tidemark networking for the local OrbitOS page on port $port. Stop with Ctrl+C."
exec "$cache/bin/tm-relay" --listen 127.0.0.1:8765 --allow-origin "http://127.0.0.1:$port" --quiet
