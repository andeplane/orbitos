#!/usr/bin/env python3
"""Build OrbitOS Desktop on Debian 13 for x86-64 or Apple Silicon."""
import argparse
import os
from pathlib import Path
import platform
import secrets
import sys
import tarfile
import tempfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import vmware  # noqa: E402

ROOT = vmware.ROOT
GIB = 1024 ** 3


def make_seed(source, iso):
    source.mkdir()
    (source / "meta-data").write_text(
        f"instance-id: orbit-desktop-{secrets.token_hex(8)}\nlocal-hostname: orbit\n"
    )
    (source / "user-data").write_bytes((HERE / "user-data").read_bytes())
    files = [HERE / name for name in ("setup.service", "setup", "desktop", "orbit.desktop")]
    files += [ROOT / "deploy/apps" / name for name in ("orbit", "orbit-install", "orbit-login", "orbit-assist", "orbit-screenshot", "orbit-shortcuts", "orbit-assist.desktop")]
    files += [ROOT / "package.json"]
    files += sorted((ROOT / "tools").glob("*.mjs"))
    files += sorted((ROOT / "web").rglob("*"))
    for required in ["tools/native.mjs", "web/app.mjs", "web/style.css", "web/index.html"]:
        if not (ROOT / required).is_file():
            raise FileNotFoundError(required)
    with tarfile.open(source / "orbit.tgz", "w:gz", compresslevel=1) as archive:
        for path in files:
            if path.is_symlink():
                raise ValueError(f"Unexpected symlink: {path}")
            if path.is_dir() or path.name.startswith((".DS_Store", "._")):
                continue
            if not path.is_file():
                raise FileNotFoundError(path)
            archive.add(path, arcname=path.relative_to(ROOT))
    vmware.build_iso(source, iso)


def write_vm(folder, arch, disk_gib):
    disk = folder / "Orbit-flat.vmdk"
    if disk.stat().st_size > disk_gib * GIB:
        raise ValueError("Requested disk is smaller than the Debian image")
    # Debian cloud-init grows the root partition to the sparse virtual disk.
    with disk.open("r+b") as out:
        out.truncate(disk_gib * GIB)
    vmware.write_descriptors(folder, arch, disk_gib * GIB // 512)
    vmx = folder / "Orbit.vmx"
    base = vmx.read_text().replace('displayName = "OrbitOS (', 'displayName = "OrbitOS Desktop (')
    base = base.replace('memsize = "1024"', 'memsize = "4096"')
    vmx.write_text(base + '''svga.present = "TRUE"
svga.autodetect = "TRUE"
mks.enable3d = "FALSE"
usb.present = "TRUE"
usb_xhci.present = "TRUE"
''')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    native = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "amd64"
    parser.add_argument("--arch", choices=vmware.GUEST_OS, default=native)
    parser.add_argument("--disk-gib", type=int, default=40, help="Sparse virtual disk, 20–256 GiB")
    parser.add_argument("--seed-only", action="store_true", help="Only create the NoCloud seed.iso")
    parser.add_argument("output", type=Path, help="Output folder outside the project")
    args = parser.parse_args()
    if not 20 <= args.disk_gib <= 256:
        parser.error("Choose a disk size from 20 to 256 GiB")
    parent = args.output.expanduser().resolve()
    if ROOT == parent or ROOT in parent.parents:
        parser.error("Choose a directory outside the project")
    parent.mkdir(parents=True, exist_ok=True)
    final = parent / ("seed.iso" if args.seed_only else f"OrbitOS-Desktop-{args.arch}.vmwarevm")
    if os.path.lexists(final):
        parser.error(f"Already exists: {final}. Choose a fresh folder.")
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        work = Path(tmp)
        bundle = work / "desktop"
        bundle.mkdir()
        make_seed(work / "cidata", bundle / "seed.iso")
        if args.seed_only:
            (bundle / "seed.iso").rename(final)
            print(f"NoCloud seed at {final}")
            return
        archive = work / "debian.tar.xz"
        checked = vmware.download(args.arch, archive)
        (bundle / "SHA512SUMS").write_text(checked)
        vmware.unpack(archive, bundle / "Orbit-flat.vmdk")
        write_vm(bundle, args.arch, args.disk_gib)
        bundle.rename(final)
    print(f"Open {final / 'Orbit.vmx'}. Keep the seed CD and NAT network connected.")
    print("Set the password for orbit in the VM console. Desktop packages download on first boot.")


if __name__ == "__main__":
    main()
