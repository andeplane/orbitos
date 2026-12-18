#!/bin/sh
# Run on a Linux worker with Docker. The X server, home directory, dbus
# session and provider stand-ins live only inside the disposable container.
set -eu
cd "$(dirname "$0")/.."
docker run --rm -i --tmpfs /home:rw,exec,size=128m --tmpfs /tmp:rw,exec,size=128m \
    -v "$PWD/deploy/apps:/source:ro" debian:trixie-slim sh -eu <<'TEST'
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install --no-install-recommends -y -qq xfce4-settings xfce4-terminal xfwm4 \
    dbus-x11 xvfb xauth xdotool desktop-file-utils python3-pexpect >/dev/null
install -m 755 /source/orbit-assist /source/orbit-screenshot /source/orbit-shortcuts /source/orbit-install /usr/local/bin
desktop-file-validate /source/orbit-assist.desktop
useradd -m tester
cd /home/tester
runuser -u tester -- xvfb-run -a -s '-screen 0 900x600x24' dbus-run-session -- bash -eu <<'SESSION'
export XDG_CURRENT_DESKTOP=XFCE
export PATH="$HOME/.local/bin:$PATH"
xfwm4 --compositor=off >/tmp/wm.log 2>&1 &
xfsettingsd --no-daemon >/tmp/settings.log 2>&1 &
sleep 2
query() { xfconf-query -c xfce4-keyboard-shortcuts "$@"; }
must_fail() {
    if "$@"; then
        echo "Unexpected success: $*" >&2
        exit 1
    fi
}
query -l -v | grep -i override || true
query -n -t string -p '/commands/custom/<Super><Shift>c' -s 'keep-this-binding'
orbit-shortcuts --login
test "$(query -p '/commands/custom/<Super><Shift>c')" = keep-this-binding
must_fail query -p '/commands/custom/<Shift><Super>c' 2>/dev/null
query -r -p '/commands/custom/<Shift><Super>o'
orbit-shortcuts --login
must_fail query -p '/commands/custom/<Shift><Super>o' 2>/dev/null
test ! -d "$HOME/Orbit/Screenshots"
orbit-shortcuts | grep -q 'Super+Shift+C.*already assigned'
xdotool key Super_L+Shift_L+s
sleep 2
test "$(find "$HOME/Orbit/Screenshots" -name '*.png' | wc -l)" = 1
orbit-screenshot 'Editor preview'
python3 - <<'PY'
from pathlib import Path
import struct
directory = Path.home() / "Orbit/Screenshots"
files = list(directory.glob("*.png"))
assert len(files) == 2 and any("Editor-preview" in p.name for p in files)
for path in files:
    assert path.stat().st_mode & 0o777 == 0o600
    png = path.read_bytes()
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert struct.unpack(">II", png[16:24]) == (900, 600)
PY
must_fail orbit-screenshot '../outside'
must_fail env DISPLAY=other:1 orbit-screenshot
mv "$HOME/Orbit/Screenshots" "$HOME/Orbit/previous"
ln -s /tmp "$HOME/Orbit/Screenshots"
must_fail orbit-screenshot 'link'
mkdir -p "$HOME/.local/bin"
cat > "$HOME/.local/bin/orbit-install" <<'STUB'
#!/bin/sh
echo "$1" > "$HOME/approved"
cat > "$HOME/.local/bin/$1" <<'APP'
#!/bin/sh
echo "$PWD" > "$HOME/started"
APP
chmod +x "$HOME/.local/bin/$1"
STUB
chmod +x "$HOME/.local/bin/orbit-install"
python3 - <<'PY'
import pexpect
from pathlib import Path
home = Path.home()
for answer in ['n', 'y']:
    run = pexpect.spawn('orbit-assist', ['claude'], encoding='utf8', timeout=8)
    run.expect_exact('Install for this account and start now?')
    assert not (home / 'approved').exists()
    run.sendline(answer)
    run.expect(pexpect.EOF)
    if answer == 'n':
        assert not (home / 'started').exists()
assert (home / 'approved').read_text().strip() == 'claude'
assert (home / 'started').read_text().strip() == str(home / 'Orbit')
(home / 'started').unlink()
PY
xdotool key Super_L+Shift_L+l
sleep 2
test "$(cat "$HOME/started")" = "$HOME/Orbit"
SESSION
touch /etc/orbitos-demo
runuser -u tester -- /usr/local/bin/orbit-install status
if runuser -u tester -- /usr/local/bin/orbit-install invalid; then exit 1; fi
runuser -u tester -- python3 - <<'PY'
import os
from pathlib import Path
import pexpect
home = Path.home()
(home / 'started').unlink()
runtime = home / 'runtime'
runtime.mkdir(mode=0o700)
os.environ["XDG_RUNTIME_DIR"] = str(runtime)
run = pexpect.spawn('/usr/local/bin/orbit-assist', ['claude'], encoding='utf8', timeout=8)
run.expect_exact('Sign in inside Linux')
run.expect(pexpect.EOF)
assert (runtime / 'orbit-claude/started').read_text().strip() == str(home / 'Orbit')
assert not (home / 'started').exists()
PY
echo "Passed Xfce keys, local PNG, installation consent and Pages temporary home checks"
TEST
