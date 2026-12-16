#!/usr/bin/env python3
"""Package a fresh, powered-off desktop as a portable compressed VMware bundle."""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tarfile
import tempfile

from build import ROOT


def checksum(path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bundle", type=Path, help="Fresh .vmwarevm directory created by build.py")
    parser.add_argument("output", type=Path, help="Destination directory")
    args = parser.parse_args()
    bundle, parent = args.bundle.resolve(), args.output.resolve()
    archive = parent / (bundle.name + ".tar.gz")
    manifest = parent / (archive.name + ".sha256")
    if parent == ROOT or ROOT in parent.parents or parent == bundle or bundle in parent.parents:
        parser.error("Choose a destination outside the project and the source bundle.")
    if archive.exists() or manifest.exists():
        parser.error("Archive already exists. Choose an empty destination.")
    files = {"Orbit.vmx", "seed.iso", "SHA512SUMS"}
    expected = files | {"Orbit.vmdk", "Orbit-flat.vmdk"}
    if {p.name for p in bundle.iterdir()} != expected or any(
        p.is_symlink() or not p.is_file() for p in bundle.iterdir()
    ):
        parser.error("Expected a fresh VM. Snapshots and powered-on disks are unsupported.")
    parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        portable = work / bundle.name
        portable.mkdir()
        for name in files:
            shutil.copyfile(bundle / name, portable / name)
        source, disk = bundle / "Orbit-flat.vmdk", portable / "Orbit.vmdk"
        # One sparse VMDK avoids expanding the original 40 GiB flat file on
        # filesystems and archive extractors that do not preserve sparse holes.
        # The output is scratch data on APFS. Avoid one physical sync per
        # VMDK grain. Explicitly flush, then compare before packaging it.
        subprocess.run(["qemu-img", "convert", "-t", "unsafe", "-f", "raw", "-O", "vmdk",
                        "-o", "subformat=monolithicSparse,adapter_type=lsilogic",
                        source, disk], check=True)
        with disk.open("r+b") as out:
            os.fsync(out.fileno())
        subprocess.run(["qemu-img", "compare", "-f", "raw", "-F", "vmdk", source, disk], check=True)
        package = work / archive.name
        with tarfile.open(package, "w:gz", compresslevel=2) as compressed:
            compressed.add(portable, arcname=bundle.name)
        digest = checksum(package)
        print(f"Copying {package.stat().st_size} bytes to {archive}", flush=True)
        with package.open("rb") as src, archive.open("xb") as dest:
            shutil.copyfileobj(src, dest, 1024 * 1024)
        if checksum(archive) != digest:
            raise RuntimeError("Archive checksum mismatch on the destination volume.")
        with manifest.open("x") as f:
            f.write(f"{digest}  {archive.name}\n")
        print(f"Verified {archive} SHA-256 {digest}")


if __name__ == "__main__":
    main()
