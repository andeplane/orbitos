#!/bin/bash
set -euo pipefail
src=${1:?Pass the OrbitOS source folder}
mkdir -p assets/{web/linux,tools,bin}
for name in app.mjs core.mjs runtime.mjs bridge.mjs icons.mjs storage.mjs seed.mjs style.css index.html mark.svg fjord.svg LICENSE.dependencies LICENSE.react; do
    install -m0644 "$src/web/$name" "assets/web/$name"
done
echo "export async function boot(){throw Error('Native edition')}" >assets/web/linux/guest.js
for name in view.mjs view-channel.mjs native.mjs; do
    install -m0644 "$src/tools/$name" "assets/tools/$name"
done
for name in orbit orbit-install orbit-assist orbit-screenshot orbit-shortcuts; do
    install -m0755 "$src/deploy/apps/$name" "assets/bin/$name"
done
install -m0755 "$src/deploy/full/desktop" assets/bin/orbit-desktop
install -m0644 "$src/deploy/full/orbit.desktop" assets/orbit.desktop

install -m0644 "$src/deploy/apps/orbit-assist.desktop" assets/orbit-assist.desktop
