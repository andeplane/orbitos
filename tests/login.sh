#!/bin/sh
# Exercise only argument routing with stand-in executables. No provider requests.
set -eu
cd "$(dirname "$0")/.."
folder=$(mktemp -d)
clean_fixture() {
    unlink "$folder/.local/bin/codex"
    unlink "$folder/.local/bin/claude"
    rmdir "$folder/.local/bin" "$folder/.local" "$folder"
}
export HOME="$folder"
mkdir -p "$folder/.local/bin"
cat > "$folder/.local/bin/codex" <<'CHECK'
#!/bin/sh
test "$*" = 'login --device-auth'
CHECK
cat > "$folder/.local/bin/claude" <<'CHECK'
#!/bin/sh
test -z "$DISPLAY" && test "$BROWSER" = /bin/false && test "$*" = 'auth login'
CHECK
chmod 700 "$folder/.local/bin/"*
trap clean_fixture EXIT
export DISPLAY=:0
for app in claude codex; do
    script -qec "deploy/apps/orbit-login $app" /dev/null
done
if deploy/apps/orbit-login invalid; then exit 1; fi
if deploy/apps/orbit-login claude </dev/null; then exit 1; fi
echo "PASS Login routing and interactive guards"
