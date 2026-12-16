#!/bin/bash
# Finder entry point on macOS. The VM stays on the local filesystem.
set -euo pipefail
cd "$(dirname "$0")/../.."
case "$(/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null || true)" in
    1) arch=arm64 ;;
    *) arch=amd64 ;;
esac
if ! command -v python3 >/dev/null; then
    echo "Python 3.9 or newer is required. Install Python, then reopen this file." >&2
    exit 1
fi
target=$(mktemp -d "$PWD/../OrbitOS Desktop.XXXXXX")
python3 -B deploy/full/build.py --arch "$arch" "$target"
package="$target/OrbitOS-Desktop-$arch.vmwarevm"
if [[ -d "/Applications/VMware Fusion.app" || -d "$HOME/Applications/VMware Fusion.app" ]]; then
    open -a "VMware Fusion" "$package"
else
    open -R "$package"
    echo "Install VMware Fusion to open this desktop."
fi
