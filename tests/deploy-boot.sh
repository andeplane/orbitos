#!/bin/sh
# Linux smoke test with Debian's QEMU, EFI firmware, xorriso and Python 3.
# Use only on an isolated test worker. Writes a disposable virtual disk.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d)
pid=
cleanup() {
    if [ -n "$pid" ]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" || true
    fi
    rm -rf "$work"
}
trap cleanup EXIT

arch=${1:-amd64}
vm="$work/OrbitOS-$arch.vmwarevm"
case "$arch" in
    amd64)
        firmware=/usr/share/OVMF/OVMF_CODE_4M.fd
        vars=/usr/share/OVMF/OVMF_VARS_4M.fd
        set -- qemu-system-x86_64 -machine q35,accel=tcg -cpu max -cdrom "$vm/seed.iso"
        ;;
    arm64)
        firmware=/usr/share/AAVMF/AAVMF_CODE.fd
        vars=/usr/share/AAVMF/AAVMF_VARS.fd
        set -- qemu-system-aarch64 -machine virt,accel=tcg -cpu cortex-a72 \
            -device ich9-ahci,id=sata \
            -drive "if=none,id=cd,media=cdrom,file=$vm/seed.iso" \
            -device ide-cd,bus=sata.0,drive=cd
        ;;
    *) echo "Expected amd64 or arm64" >&2; exit 2 ;;
esac
df -h "$work"
cp "$vars" "$work/vars.fd"
python3 -B deploy/vmware.py --arch "$arch" "$work"
"$@" -m 1024 -smp 2 \
    -display none -serial "file:$work/serial.log" -no-reboot \
    -drive "if=pflash,format=raw,readonly=on,file=$firmware" \
    -drive if=pflash,format=raw,file="$work/vars.fd" \
    -drive "if=none,format=vmdk,id=disk,file=$vm/Orbit.vmdk" \
    -device nvme,drive=disk,serial=orbit \
    -netdev user,id=n0,restrict=on,hostfwd=tcp:127.0.0.1:18453-:8080 \
    -device vmxnet3,netdev=n0,romfile= &
pid=$!
touch "$work/serial.log"
start=$(date +%s)
while kill -0 "$pid" 2>/dev/null && [ "$(date +%s)" -lt "$((start + 300))" ]; do
    if { grep -q 'OrbitOS   http://' "$work/serial.log" || [ "$(date +%s)" -gt "$((start + 120))" ]; } &&
        timeout 30 python3 -B tests/deploy.py --url http://127.0.0.1:18453 2>"$work/http.log"; then
        tail -n 10 "$work/serial.log"
        exit 0
    fi
    sleep 2
done
tail -n 100 "$work/serial.log"
if [ -f "$work/http.log" ]; then cat "$work/http.log"; fi
exit 1
