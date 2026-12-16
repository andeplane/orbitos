#!/usr/bin/env python3
"""Create a Debian 13 Live x86-64 desktop without mounting or booting the input image."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ISO = "debian-live-13.8.0-amd64-xfce.iso"
NODE = "node-v24.24.0-linux-x64.tar.xz"
DEBS = {
    "geany-common_2.0-2_all.deb": "5088e9d504b48e086f87678910b7e745fa972908c9c890e494b9c56fbff5e1a3",
    "geany_2.0-2_amd64.deb": "b7c666d69b62a3061496244b5a307d6ffc76d4d3013fa0d7a78bf2159ce3f50e",
}
ISO_HASH = "99e40aa5a1602454f28042a1199852e90c283182f29ba3736cb4f3f0fe174dae"
NODE_HASH = "e18f625c59096773a08eabc889e41a9b44a265478ca3ad36441b66f8216dde17"
SOURCES = [
    ("https://cdimage.debian.org/debian-cd/current-live/amd64/iso-hybrid/",
     "https://cdimage.debian.org/mirror/cdimage/archive/13.8.0-live/amd64/iso-hybrid/"),
    ("https://nodejs.org/dist/v24.24.0/",),
    ("https://deb.debian.org/debian/pool/main/g/geany/",),
]


def digest(path, algo="sha256"):
    h = hashlib.new(algo)
    with path.open("rb") as f:
        for block in iter(lambda: f.read(4 * 1024**2), b""):
            h.update(block)
    return h.hexdigest()


def fetch(cache, name, expected, mirrors):
    dest = cache / name
    if dest.exists():
        print("Checking cached", name, flush=True)
        if digest(dest) != expected:
            raise SystemExit(f"Bad checksum for {dest}. Remove this cached file and retry.")
        return dest
    for mirror in mirrors:
        with tempfile.NamedTemporaryFile(dir=cache, delete=False) as f:
            tmp = Path(f.name)
        try:
            print("Downloading", mirror + name, flush=True)
            for _ in range(4):
                result = subprocess.call(["curl", "-q", "-fsSL", "--proto", "=https", "--retry", "3",
                                          "--connect-timeout", "20", "--continue-at", "-",
                                          "-o", tmp, mirror + name])
                if result not in (18, 28, 56, 92):
                    break
            if result:
                continue
            if digest(tmp) != expected:
                raise SystemExit(f"Bad checksum for {name} from {mirror}")
            tmp.replace(dest)
            return dest
        finally:
            tmp.unlink(missing_ok=True)
    raise SystemExit(f"Could not fetch {name}. Supply it in {cache} with SHA-256 {expected}.")


def install(src, dest, mode=0o644):
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)
    dest.chmod(mode)


def put(path, body):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(body, encoding="utf-8")
    path.chmod(0o644)


def stage(layer, cache):
    orbit = layer / "opt/orbit"
    local = layer / "usr/local/bin"
    for name in ("index.html", "style.css", "app.mjs", "runtime.mjs"):
        if not (ROOT / "web" / name).is_file():
            raise SystemExit(f"Build the desktop first. Missing web/{name}.")
    for file in (ROOT / "web").rglob("*"):
        if file.name == ".DS_Store" or file.name.startswith("._"):
            continue
        if file.is_symlink():
            raise SystemExit(f"Unexpected link in web assets: {file}")
        if file.is_file():
            install(file, orbit / file.relative_to(ROOT))
    for file in (ROOT / "tools").glob("*.mjs"):
        install(file, orbit / "tools" / file.name)
    if not (orbit / "tools/native.mjs").is_file():
        raise SystemExit("Missing native service")
    install(ROOT / "deploy/apps/orbit-assist.desktop", layer / "usr/local/share/applications/orbit-assist.desktop")
    for name in ("orbit", "orbit-install", "orbit-assist", "orbit-screenshot", "orbit-shortcuts"):
        install(ROOT / "deploy/apps" / name, local / name, 0o755)
    install(HERE / "orbit-desktop", local / "orbit-desktop", 0o755)
    install(ROOT / "tests/live-check", local / "orbit-live-check", 0o755)
    for folder in ("etc/xdg/autostart", "usr/local/share/applications"):
        install(HERE / "orbit.desktop", layer / folder / "orbit.desktop")
    put(layer / "etc/skel/.config/xfce4/helpers.rc",
        "WebBrowser=firefox\nTerminalEmulator=xfce4-terminal\n")
    put(layer / "usr/lib/firefox-esr/distribution/policies.json",
        '{"policies":{"OverrideFirstRunPage":"","OverridePostUpdatePage":"",'
        '"DisableTelemetry":true,"DontCheckDefaultBrowser":true}}\n')
    # Mask static launcher entries. Debian Live may regenerate a desktop shortcut at login.
    for folder in ("etc/skel/Desktop", "usr/share/applications"):
        put(layer / folder / "install-debian.desktop", "[Desktop Entry]\nType=Application\nHidden=true\n")
    for name in DEBS:
        install(cache / name, orbit / "debs" / name)
    # Let dpkg own Geany's files and run its usual triggers in the guest's writable RAM layer.
    systemd = layer / "etc/systemd/system"
    unit = "orbit-live-packages.service"
    install(HERE / unit, systemd / unit)
    wants = systemd / "multi-user.target.wants"
    wants.mkdir()
    (wants / unit).symlink_to("../" + unit)
    node = layer / "opt/node"
    node.mkdir()
    subprocess.run(["tar", "-xJf", cache / NODE, "--strip-components=1", "-C", node], check=True)
    for name in ("node", "npm", "npx"):
        (local / name).symlink_to("/opt/node/bin/" + name)
    (local / "nodejs").symlink_to("/opt/node/bin/node")


def remaster(iso, work, layer, output):
    squash = work / "orbit.squashfs"
    subprocess.run(["mksquashfs", layer, squash, "-all-root", "-no-xattrs", "-noappend",
                    "-comp", "gzip", "-processors", "4", "-no-progress"], check=True)
    modules = work / "filesystem.module"
    put(modules, "filesystem.squashfs\norbit.squashfs\n")
    replacements = {
        "/live/orbit.squashfs": squash,
        "/live/filesystem.module": modules,
        "/isolinux/isolinux.cfg": HERE / "isolinux.cfg",
        "/boot/grub/grub.cfg": HERE / "grub.cfg",
    }
    # Keep the original file checksums for the base and regenerate entries we change.
    read = ["xorriso", "-osirrox", "on", "-indev", iso]
    for algo in ("md5", "sha256"):
        manifest = f"/{algo}sum.txt"
        read.extend(["-extract", manifest, work / manifest[1:]])
    subprocess.run(read, check=True)
    for algo in ("md5", "sha256"):
        path = work / (algo + "sum.txt")
        path.chmod(0o644)
        lines = []
        for row in path.read_text().splitlines():
            if not row.strip() or row.startswith("#"):
                continue
            filename = "/" + row.split(None, 1)[1].lstrip("*./")
            if filename not in replacements and filename not in (
                "/isolinux/boot.cat", "/isolinux/isolinux.bin", "/md5sum.txt", "/sha256sum.txt"
            ):
                lines.append(row)
        lines.extend(f"{digest(asset, algo)}  .{name}" for name, asset in replacements.items()
                     if name not in ("/md5sum.txt", "/sha256sum.txt"))
        put(path, "\n".join(lines) + "\n")
        replacements["/" + path.name] = path

    out = work / "OrbitOS.iso"
    write = ["xorriso", "-abort_on", "FAILURE", "-indev", iso, "-outdev", out, "-overwrite", "on"]
    for name, asset in replacements.items():
        write.extend(["-map", asset, name])
    subprocess.run([*write, "-boot_image", "any", "replay", "-commit", "-end"], check=True)
    report = subprocess.check_output(["xorriso", "-indev", out, "-report_el_torito", "plain"],
                                     text=True)
    if not all(label in report for label in ("BIOS", "UEFI")):
        raise SystemExit("Missing boot catalog entries")
    print(report)
    checksum = digest(out)
    out.replace(output)
    put(Path(str(output) + ".sha256"), f"{checksum}  {output.name}\n")
    print(f"{checksum}  {output}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--cache", type=Path, help="Directory for pinned, verified upstream files")
    args = parser.parse_args()
    os.umask(0o022)
    if args.output.is_symlink():
        parser.error("The output must be a fresh regular file")
    output = args.output.resolve()
    cache = (args.cache or output.parent / "orbit-live-cache").resolve()
    if (output.suffix != ".iso" or output.name == ISO or output.exists()
            or os.path.lexists(str(output) + ".sha256")):
        parser.error("Use a fresh output filename ending in .iso")
    cache.mkdir(exist_ok=True, parents=True)
    output.parent.mkdir(exist_ok=True, parents=True)
    for command in ("curl", "tar", "xorriso", "mksquashfs"):
        if not shutil.which(command):
            parser.error(f"Missing {command}")
    iso = fetch(cache, ISO, ISO_HASH, SOURCES[0])
    fetch(cache, NODE, NODE_HASH, SOURCES[1])
    for name, sha in DEBS.items():
        fetch(cache, name, sha, SOURCES[2])
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".orbit-live-") as tmp:
        work = Path(tmp)
        stage(work / "layer", cache)
        remaster(iso, work, work / "layer", output)


if __name__ == "__main__":
    main()
