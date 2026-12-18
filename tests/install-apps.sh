#!/bin/sh
# Networked smoke test. Debian desktop libraries, no sudo, browser or credentials.
set -eu
cd "$(dirname "$0")/.."
docker run --rm -i --security-opt no-new-privileges --tmpfs /home:rw,exec,size=3g \
    --mount "type=bind,src=$PWD/deploy/apps,dst=/source,readonly" \
    --mount "type=bind,src=$PWD/tools,dst=/opt/orbit/tools,readonly" \
    --mount "type=bind,src=$PWD/web,dst=/opt/orbit/web,readonly" \
    debian:trixie-slim sh -eu <<'TEST'
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y --no-install-recommends curl ca-certificates python3 nodejs procps desktop-file-utils \
    libgtk-3-0t64 libcups2t64 libasound2t64 libnspr4 libgbm1 libxkbfile1 libx11-xcb1 \
    libnotify4 libxshmfence1 libvulkan1 xdg-utils >/dev/null
install -m 755 /source/orbit-install /source/orbit-assist /source/orbit /usr/local/bin/
if orbit-install codex; then echo 'Installer accepted root' >&2; exit 1; fi
useradd --create-home --shell /bin/bash tester
touch /etc/orbitos-demo
cd /home/tester
runuser -u tester -- sh -eu <<'USER'
export PATH="$HOME/.local/bin:$PATH"
export XDG_RUNTIME_DIR="$HOME/runtime"
mkdir -m 700 "$XDG_RUNTIME_DIR"
orbit-install status
if orbit-install invalid 2>/dev/null; then exit 1; fi
python3 - <<'PY'
from pathlib import Path
import runpy
helper = runpy.run_path("/usr/local/bin/orbit-install")
try:
    helper["verify"](Path("/etc/os-release"), "0"*64)
except SystemExit as error:
    assert "checksum" in str(error)
else:
    raise AssertionError("Installer accepted an unverified package")
PY
node /opt/orbit/tools/native.mjs --no-open &
daemon=$!
trap 'kill "$daemon" 2>/dev/null || true' EXIT
node --input-type=module <<'JS'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
const run = (command,args={})=>JSON.parse(execFileSync('orbit',[command,JSON.stringify(args)],{encoding:'utf8'}))
for(let i=0;i<100&&!existsSync(process.env.XDG_RUNTIME_DIR+'/orbitos/control.sock');i++)await wait(100)
assert.equal(run('desktop.platform').demo,true)
const tools=run('desktop.apps').filter(app=>app.installable)
assert.equal(tools.length,4)
for(const tool of tools)assert.equal(tool.installed,false)
let batch=run('desktop.installAll')
assert.equal(batch.running,true)
assert.throws(()=>run('desktop.install',{app:'codex'}))
let previous=''
for(let i=0;i<1800&&batch.running;i++){
  const status=JSON.stringify(batch)
  if(status!==previous)console.log(status)
  previous=status
  await wait(1000)
  batch=run('desktop.installStatus')
}
console.log(batch)
assert.equal(batch.running,false)
assert.equal(batch.items.length,4)
assert.ok(batch.items.every(item=>item.status==='installed'))
for(const tool of run('desktop.apps').filter(app=>app.installable)){
  assert.equal(tool.installed,true)
  if(['codex','claude'].includes(tool.app)){
    assert.equal(tool.launchable,true)
    run('desktop.configureAgent',{provider:tool.app})
    assert.deepEqual(run('desktop.agentStatus'),{provider:tool.app,demo:true,installed:true,state:'signed-out'})
  }
}
assert.deepEqual(run('desktop.installAll',{apps:'codex,cursor'}),{running:false,items:[
  {app:'codex',status:'installed'},{app:'cursor',status:'installed'}]})
JS
orbit-install status
for app in codex claude code cursor; do
    test "$(command -v "$app")" = "$HOME/.local/bin/$app"
    timeout 60s "$app" --version
done
test -d "$XDG_RUNTIME_DIR/orbit-codex/.codex"
test -d "$XDG_RUNTIME_DIR/orbit-claude/.claude"
test ! -e "$HOME/.codex"
test ! -e "$HOME/.claude"
test ! -e "$HOME/.claude.json"
for editor in code cursor; do
    desktop-file-validate "$HOME/.local/share/applications/orbitos-$editor.desktop"
    if dpkg-query -W "$editor" 2>/dev/null; then exit 1; fi
done
test -z "$(find "$HOME/.local/lib/orbit-tools" -maxdepth 1 -name 'tmp*' -print)"
USER
TEST
