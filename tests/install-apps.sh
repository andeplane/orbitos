#!/bin/sh
# Networked smoke test. Only the installer enters this disposable container.
set -eu
cd "$(dirname "$0")/.."
docker run --rm -i --tmpfs /home:rw,exec,size=3g --tmpfs /tmp:rw,exec,size=1g \
    --mount "type=bind,src=$PWD/deploy/apps/orbit-install,dst=/usr/local/bin/orbit-install,readonly" \
    debian:trixie-slim sh -eu <<'TEST'
export DEBIAN_FRONTEND=noninteractive
dpkg --print-architecture
if orbit-install codex; then echo 'Installer accepted root' >&2; exit 1; fi
apt-get update -qq
apt-get install -y --no-install-recommends curl ca-certificates sudo nodejs npm git gpg shellcheck >/dev/null
shellcheck /usr/local/bin/orbit-install
node --version
npm --version
useradd --create-home --shell /bin/bash tester
# Allow only the editor installation command in this short-lived test container.
echo 'tester ALL=(root) NOPASSWD: /usr/bin/apt-get --no-remove install /tmp/orbit-install.*/*.deb' >/etc/sudoers.d/orbit-test
chmod 0440 /etc/sudoers.d/orbit-test
printf 'APT::Install-Recommends "false";\n' >/etc/apt/apt.conf.d/99orbit-test
echo 'code code/add-microsoft-repo boolean false' | debconf-set-selections
cd /home/tester
runuser -u tester -- sh -eu <<'USER'
export PATH="$HOME/.local/bin:$PATH"
orbit-install status
if orbit-install invalid 2>/dev/null; then exit 1; fi
orbit-install codex
orbit-install claude
test "$(command -v codex)" = "$HOME/.local/bin/codex"
test "$(command -v claude)" = "$HOME/.local/bin/claude"
for editor in vscode cursor; do
    printf 'y\n' | orbit-install "$editor" >/tmp/install.log || { tail -n 60 /tmp/install.log; exit 1; }
    tail -n 4 /tmp/install.log
done
orbit-install status
failed=0
for app in code cursor; do
    dpkg-query -W "$app"
    # The desktop file can have a reverse-DNS name such as com.microsoft.VSCode.
    launcher=$(dpkg-query -L "$app" | awk '
        /^\/usr\/share\/applications\/.*\.desktop$/ && tolower($0) !~ /url.*handler/ { print; exit }
    ')
    printf 'Desktop file for %s is %s\n' "$app" "$launcher"
    if ! grep -q "^Exec=.*$app" "$launcher"; then
        echo "Missing desktop launcher for $app" >&2
        failed=1
    fi
    if ! timeout 30s "$app" --version; then
        echo "Version check failed for $app" >&2
        ldd "/usr/share/$app/$app" | grep 'not found' || :
        failed=1
    fi
done
test "$failed" -eq 0
test -z "$(find /tmp -maxdepth 1 -name 'orbit-install.*' -print)"
USER
TEST
