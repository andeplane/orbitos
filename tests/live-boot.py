#!/usr/bin/env python3
"""Boot the exact ISO with no VM disks, capture the screen and check the logged-in desktop."""
import argparse
import json
from pathlib import Path
import socket
import subprocess
import tempfile
import time


def capture(control, path):
    control.write(b'{"execute":"screendump","arguments":{"filename":"'
                  + str(path).encode() + b'","format":"png"}}\n')
    while True:
        result = json.loads(control.readline())
        if "return" in result:
            return
        if "error" in result:
            raise SystemExit(result)


def run():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("iso", type=Path)
    parser.add_argument("results", type=Path)
    parser.add_argument("--online", action="store_true", help="Check DNS and HTTPS to deb.debian.org")
    parser.add_argument("--timeout", default=600, type=int)
    parser.add_argument("--efi", type=Path, help="An x86-64 OVMF combined firmware file")
    args = parser.parse_args()
    iso = args.iso.resolve(strict=True)
    results = args.results.resolve()
    results.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="orbit-qmp-") as tmp:
        qmp = Path(tmp) / "qmp"
        product = "OrbitTestOnline" if args.online else "OrbitTestOffline"
        cmd = [
            "qemu-system-x86_64", "-no-reboot", "-display", "none", "-m", "4096",
            "-smp", "4", "-cpu", "max", "-accel", "tcg,thread=multi", "-boot", "d",
            "-cdrom", str(iso), "-serial", "file:guest.log", "-qmp", f"unix:{qmp},server=on,wait=off",
            "-nic", "user,model=virtio-net-pci" if args.online else "none",
            "-smbios", f"type=1,product={product}",
        ]
        if args.efi:
            cmd.extend(["-bios", str(args.efi.resolve(strict=True))])
        start = time.monotonic()
        print("Booting", iso, "on", product, flush=True)
        proc = subprocess.Popen(cmd, cwd=results)
        try:
            while not qmp.exists() and proc.poll() is None and time.monotonic() - start < 30:
                time.sleep(.2)
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as sock:
                sock.settimeout(20)
                sock.connect(str(qmp))
                with sock.makefile("rwb", buffering=0) as monitor:
                    json.loads(monitor.readline())
                    monitor.write(b'{"execute":"qmp_capabilities"}\n')
                    json.loads(monitor.readline())
                    last = ""
                    while time.monotonic() - start < args.timeout and proc.poll() is None:
                        time.sleep(10)
                        elapsed = int(time.monotonic() - start)
                        capture(monitor, "screen.png")
                        log = (results / "guest.log").read_text(errors="replace")
                        print(f"{elapsed}s", log[len(last):].strip(), flush=True)
                        last = log
                        if "ORBIT_CHECK_FAILED" in log:
                            raise SystemExit("Guest self-check failed")
                        if "ORBIT_CHECK_DONE" in log:
                            if "ORBIT_CHECK_DESKTOP_OK" not in log or (
                                args.online and "ORBIT_CHECK_HTTPS_OK" not in log
                            ):
                                raise SystemExit("Incomplete guest diagnostics")
                            # Allow first-run browser rendering on emulated CPUs.
                            time.sleep(100)
                            capture(monitor, "screen.png")
                            print("Desktop check passed. Inspect", results / "screen.png", flush=True)
                            return
                    raise SystemExit(f"No completion marker. Inspect {results}")
        finally:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


if __name__ == "__main__":
    run()
