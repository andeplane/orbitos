"""Boot a disposable Desktop VM, enroll via keyboard and test the installed session."""
import argparse
from pathlib import Path
import secrets
import shutil
import socket
import string
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]


def parameters(arch, vm, work, monitor):
    iso = vm / "seed.iso"
    if arch == "amd64":
        firmware = "/usr/share/OVMF/OVMF"
        extra = "_4M"
        qemu = ["qemu-system-x86_64", "-machine", "q35,accel=tcg", "-cpu", "max",
                "-vga", "virtio", "-cdrom", str(iso)]
    else:
        firmware = "/usr/share/AAVMF/AAVMF"
        extra = ""
        qemu = ["qemu-system-aarch64", "-machine", "virt,accel=tcg", "-cpu", "cortex-a72",
                "-device", "virtio-gpu-pci", "-device", "qemu-xhci", "-device", "usb-kbd",
                "-device", "usb-tablet", "-device", "ich9-ahci,id=sata",
                "-drive", f"if=none,id=cd,media=cdrom,file={iso}",
                "-device", "ide-cd,bus=sata.0,drive=cd"]
    code = f"{firmware}_CODE{extra}.fd"
    variables = f"{firmware}_VARS{extra}.fd"
    if sys.platform == "darwin" and arch == "arm64":
        # The Homebrew QEMU distribution shares the EFI variable store
        # template between arm and aarch64.
        qemu[2], qemu[4] = "virt,accel=hvf", "host"
        code = "/opt/homebrew/share/qemu/edk2-aarch64-code.fd"
        variables = "/opt/homebrew/share/qemu/edk2-arm-vars.fd"
    shutil.copyfile(variables, work / "vars.fd")
    return qemu + [
        "-m", "4096", "-smp", "4", "-display", "none", "-no-reboot",
        "-monitor", f"unix:{monitor},server=on,wait=off", "-serial", "stdio",
        "-drive", f"if=pflash,format=raw,readonly=on,file={code}",
        "-drive", f"if=pflash,format=raw,file={work}/vars.fd",
        "-drive", f"if=none,format=vmdk,id=disk,file={vm}/Orbit.vmdk",
        "-device", "nvme,drive=disk,serial=orbit",
        "-netdev", "user,id=n0", "-device", "vmxnet3,netdev=n0,romfile=",
    ]


def verify(process, work, monitor_path, captures, views):
    log = work / "serial.log"
    password = "".join(secrets.choice(string.ascii_lowercase) for _ in range(18))
    start = time.monotonic()

    seen = 0

    def wait_for(marker, seconds):
        nonlocal seen
        until = time.monotonic() + seconds
        while time.monotonic() < until and process.poll() is None:
            text = log.read_text(errors="replace").replace(password, "[temporary]").replace("\r", "")
            if "Setup failed." in text:
                break
            for line in text[seen:].splitlines():
                if line.startswith(("OrbitOS Desktop", "Get:", "Unpacking ", "Setting up ")):
                    print(f"[{int(time.monotonic() - start)}s] {line}", flush=True)
            seen = len(text)
            if marker in text:
                return
            time.sleep(1)
        print(log.read_text(errors="replace").replace(password, "[temporary]")[-2500:], flush=True)
        raise RuntimeError(f"Failed waiting for {marker}")

    wait_for("Set password for orbit", 360)
    with socket.socket(socket.AF_UNIX) as monitor:
        monitor.connect(str(monitor_path))

        def type_line(value):
            for key in [*value, "ret"]:
                monitor.sendall(f"sendkey {key} 60\n".encode())
                time.sleep(0.15)
            time.sleep(2)

        time.sleep(2)
        type_line(password)
        type_line(password)
        wait_for("Downloading Debian package lists", 60)
        wait_for("Graphical login ready for orbit", 3000)
        time.sleep(10)
        type_line("orbit")
        type_line(password)

    # Check the actual graphical user session from the second, serial console.
    def serial(line):
        process.stdin.write((line + "\n").encode())
        process.stdin.flush()
        time.sleep(3)

    serial("")
    serial("orbit")
    serial(password)
    serial("id; node -v; npm -v; dpkg-query -W firefox-esr geany xfce4-terminal xfce4")
    serial("for i in $(seq 1 120); do if pgrep -x xfce4-session && test -S /run/user/$(id -u)/orbitos/control.sock && pgrep -f '^/usr/lib/firefox'; then echo DESKTOP-SESSION-$(id -un); break; fi; sleep 2; done")
    wait_for("DESKTOP-SESSION-orbit", 300)
    def capture(name):
        if not captures:
            return
        captures.mkdir(parents=True, exist_ok=True)
        path = monitor_path.parent / (name + ".ppm")
        with socket.socket(socket.AF_UNIX) as monitor:
            monitor.settimeout(10)
            monitor.connect(str(monitor_path))
            monitor.recv(1024)
            monitor.sendall(f"screendump {path}\n".encode())
            time.sleep(1)
        if sys.platform == "darwin":
            subprocess.run(["sips", "-s", "format", "png", path, "--out",
                            captures / (name + ".png")], check=True)
        else:
            shutil.copyfile(path, captures / path.name)

    serial("orbit desktop.platform")
    time.sleep(5)
    capture("orbit")
    if views:
        serial("for i in $(seq 1 50); do orbit ui.state 2>/dev/null && echo CONNECTED-VIEW-$(id -un) && break; sleep 2; done")
        wait_for("CONNECTED-VIEW-orbit", 120)
        serial("""orbit ui.table '{"id":"sky","mode":"table"}'""")
        serial("""orbit ui.state | python3 -c 'import sys, json; assert json.load(sys.stdin)["views"]["sky"] == "table"' && echo TABLE-SELECTED-$(id -un)""")
        wait_for("TABLE-SELECTED-orbit", 45)
        capture("cli-table")
        serial("""orbit ui.table '{"id":"sky","mode":"chart"}'""")
        print("Passed CLI control of the paired Firefox view.", flush=True)
    serial("""orbit desktop.launch '{"app":"geany"}'""")
    serial("for i in $(seq 1 30); do if pgrep -x geany; then echo IDE-RUNNING-$(id -un); break; fi; sleep 2; done")
    wait_for("IDE-RUNNING-orbit", 90)
    capture("geany")
    print("Passed graphical sign-in, Firefox process, native Orbit and Geany launch.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("arch", choices=["arm64", "amd64"])
    parser.add_argument("--archive", type=Path, help="Use a verified, fresh desktop archive")
    parser.add_argument("--screenshots", type=Path, help="Capture only the disposable guest framebuffer")
    parser.add_argument("--views", action="store_true", help="Require native CLI control of a paired Firefox tab")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory(dir="/tmp") as sockets:
        monitor = Path(sockets) / "qemu"
        work = Path(tmp)
        subprocess.run(["df", "-h", tmp], check=True)
        if shutil.disk_usage(tmp).free < 8 * 1024 ** 3:
            raise RuntimeError("Need 8 GiB of free space in the temporary directory")
        if args.archive:
            subprocess.run(["tar", "-xzf", args.archive.resolve(), "-C", tmp], check=True)
        else:
            subprocess.run([sys.executable, "-B", ROOT / "deploy/full/build.py",
                            "--arch", args.arch, tmp], check=True)
        vm = work / f"OrbitOS-Desktop-{args.arch}.vmwarevm"
        cmd = parameters(args.arch, vm, work, monitor)
        with (work / "serial.log").open("wb") as serial:
            process = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=serial)
            try:
                verify(process, work, monitor, args.screenshots, args.views)
            finally:
                # No persistent state. The archive is untouched. Some HVF
                # versions can hang indefinitely after receiving SIGTERM.
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=10)


if __name__ == "__main__":
    main()
