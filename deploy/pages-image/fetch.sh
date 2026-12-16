#!/bin/bash
set -euo pipefail
cd /staging
url=https://cloud.debian.org/images/cloud/trixie/20261209-2687
qcow=debian-13-generic-amd64-20261209-2687.qcow2
curl -q -fsSL --retry 3 "$url/SHA512SUMS" | grep -E " ( |\\*)?(\"?\\./)?$qcow$" >deb.sha512
grep -q "^57c43b80ddfa1d097bbc97d4cade1b13e6804bbd292e529354a5abe492e43a4f9b215f38ec6229cd517621caa2970fba7905a3df5b7869de26faa42e5ad77795 " deb.sha512
cat deb.sha512
if [[ ! -f "$qcow" ]]; then curl -q -fsSL --retry 3 "$url/$qcow" -o "$qcow.part"; mv "$qcow.part" "$qcow"; fi
sha512sum -c deb.sha512
qemu-img convert -O raw "$qcow" debian.raw
sfdisk -d debian.raw
sfdisk -J debian.raw > partitions.json
start=$(python3 -c 'import json;print(json.load(open("partitions.json"))["partitiontable"]["partitions"][0]["start"])')
dd if=debian.raw of=debian-root.img bs=1M skip="$((start/2048))" iflag=fullblock status=none conv=sparse
blkid debian-root.img
debugfs -R 'cat etc/fstab' debian-root.img
debugfs -R 'cat etc/apt/sources.list.d/debian.sources' debian-root.img
debugfs -R 'cat boot/grub/grub.cfg' debian-root.img 2>/dev/null | grep -E 'linux|search|initrd' | head -15 || :
