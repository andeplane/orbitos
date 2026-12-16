#!/usr/bin/env python3
"""Launch the Debian machine locally, stopping its two child services on exit."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent.parent
LOADER = ROOT / "deploy/browser64"
RELAY = ROOT / "deploy/relay/start.sh"
BASE = "https://cloud.debian.org/images/cloud/trixie/latest/"


def sha(path):
    digest = hashlib.sha512()
    with path.open("rb") as data:
        while block := data.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def prepare_disk(folder, arch):
    file = "debian-13-generic-" + arch + ".qcow2"
    disk = folder / file
    identity = folder / (file + ".sha512")
    if identity.exists() and disk.is_file():
        if sha(disk) != identity.read_text().strip():
            sys.exit("Cached base disk changed. Check it or choose a new cache directory.")
        return
    print("Checking Debian's SHA-512 list...", flush=True)
    with urlopen(BASE + "SHA512SUMS", timeout=60) as reply:
        match = re.search(r"^([a-f0-9]{128})\s+\*?" + re.escape(file) + "$", reply.read().decode(), re.M)
    if not match:
        sys.exit("Debian has not published a checksum for " + file)
    expected = match.group(1)
    if not disk.exists():
        if shutil.disk_usage(folder).free < 3 * (1024 ** 3):
            sys.exit("Allow at least 3 GiB for the initial download, browser data and build cache.")
        print("Downloading a Debian 13 base disk. The first boot also downloads desktop packages.", flush=True)
        with tempfile.TemporaryDirectory(dir=folder) as tmp:
            partial = Path(tmp) / file
            subprocess.run(["curl", "--disable", "--proto", "=https", "--proto-redir", "=https",
                            "--location", "--fail", "--retry", "4", "--output", str(partial), BASE + file], check=True)
            if sha(partial) != expected:
                sys.exit("Debian image digest mismatch. Retry once the mirror has updated.")
            partial.rename(disk)
    elif sha(disk) != expected:
        sys.exit("The supplied disk does not match Debian's current checksum. Pick a fresh cache directory.")
    identity.write_text(expected + "\n")


def free(port):
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            sys.exit(f"Local port {port} is already in use. Check your other OrbitOS sessions.")


def wait_ready(child, port):
    for _ in range(150):
        if child.poll() is not None:
            raise RuntimeError("Service stopped during startup")
        with socket.socket() as s:
            if s.connect_ex(("127.0.0.1", port)) == 0:
                return
        time.sleep(.1)
    raise RuntimeError("Startup timeout on local port " + str(port))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--arch", choices=["amd64", "arm64"], default="amd64")
    parser.add_argument("--cache", type=Path, default=ROOT.parent / "OrbitOS Media")
    parser.add_argument("--prepare-only", action="store_true")
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--check", action="store_true", help="Check local services and exit without opening a browser.")
    options = parser.parse_args()
    folder = options.cache.expanduser().resolve() / options.arch
    if ROOT == folder or ROOT in folder.parents:
        sys.exit("Keep the media cache outside the project directory.")
    folder.mkdir(parents=True, exist_ok=True)
    port = 8871 if options.arch == "amd64" else 8872
    address = f"http://127.0.0.1:{port}"
    environment = dict(os.environ, PORT=str(port), ORBIT_BROWSER_ARCH=options.arch,
                       ORBIT_BROWSER_DIR=str(folder), ORBIT_BROWSER_RELAY="1")
    environment.setdefault("ORBIT_RELAY_DIR", str(folder / "relay"))
    for tool in ["curl", "node", "npm", "hdiutil" if sys.platform == "darwin" else "xorriso"]:
        if not shutil.which(tool):
            sys.exit("Missing required program " + tool)
    if int(subprocess.check_output(["node", "-p", "process.versions.node.split('.')[0]"])) < 22:
        sys.exit("Install Node.js 22 or newer.")
    if not options.prepare_only:
        free(port)
        free(8765)
    print("Preparing the browser VM and its loopback-only internet relay.", flush=True)
    subprocess.run(["sh", str(RELAY), "--build-only"], env=environment, check=True)
    marker = LOADER / "node_modules/.orbit-digest"
    packages = sha(LOADER / "package-lock.json")
    if not marker.exists() or marker.read_text() != packages:
        subprocess.run(["npm", "ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"],
                       cwd=LOADER, check=True)
        marker.write_text(packages)
    prepare_disk(folder, options.arch)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        subprocess.run([sys.executable, "-B", str(ROOT / "deploy/full/build.py"), "--seed-only", tmp], check=True)
        (Path(tmp) / "seed.iso").replace(folder / "seed.iso")
    if options.prepare_only:
        print("Prepared", folder)
        return
    children = []
    try:
        for command, listen in [(["sh", str(RELAY)], 8765), (["node", "server.mjs"], port)]:
            children.append(subprocess.Popen(command, cwd=LOADER, env=environment))
            wait_ready(children[-1], listen)
        with urlopen(address + "/machine.json", timeout=5) as res:
            print("Browser media", res.read().decode()[:300])
        print("Open", address, "in desktop Chrome. Keep this window open while using the machine.", flush=True)
        print("Shut down Debian from inside the guest before closing the browser or using Ctrl+C.", flush=True)
        if options.check:
            return
        if not options.no_open and sys.platform == "darwin":
            subprocess.run(["open", "-a", "Google Chrome", address], check=False)
        while all(proc.poll() is None for proc in children):
            time.sleep(.75)
        raise RuntimeError("An OrbitOS service stopped. Check its output above.")
    finally:
        for proc in reversed(children):
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        main()
    except KeyboardInterrupt:
        print("Services stopped.")
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
