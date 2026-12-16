#!/usr/bin/env bash
# Build on a Linux x86_64 machine with Docker. No host devices or privileged container.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
checkout=$(cd "${1:?Supply the OrbitOS project directory}" && pwd)
dest=${2:?Supply a new output directory}
mkdir "$dest"
dest=$(cd "$dest" && pwd)
test "$(uname -m)" = x86_64
mkdir "$dest/src"
cp "$src"/{assets.sh,dependencies,fetch.sh,prepare.sh,finish.sh,test.py} "$dest/src/"
cd "$dest/src"
bash assets.sh "$checkout"
df -h "$dest"
docker run --rm --tmpfs /guest:rw,exec,size=6g -v "$dest:/staging" \
    -w /staging/src debian:trixie-slim bash -euc '
    export DEBIAN_FRONTEND=noninteractive
    apt-get -qq update
    apt-get -qq install -y --no-install-recommends $(cat dependencies) qemu-system-x86
    bash fetch.sh
    bash prepare.sh
    # The staging root is temporary. finish.sh re-creates it from guest.tar.
    test -f /staging/guest.tar
    find /guest -mindepth 1 -delete
    bash finish.sh
    cd /staging
    (cd demo && sha256sum -c chunks.sha256)
    cat demo/disk-* | cmp - demo.qcow2.gz
    pigz -dc demo.qcow2.gz | cmp - demo.qcow2
    python3 -u src/test.py demo.qcow2 proof-demo
'
echo "Inspect $dest/proof-demo/ before distribution."
