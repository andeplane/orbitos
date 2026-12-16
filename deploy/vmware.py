"""Build a Debian 13 VMware appliance with a self-contained OrbitOS seed ISO."""

import argparse
import hashlib
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import subprocess
import tarfile
import tempfile
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
DEBIAN = "https://cloud.debian.org/images/cloud/trixie/latest/"
GUEST_OS = {"arm64": "arm-debian13-64", "amd64": "debian13-64"}
MIB = 1 << 20


def download(arch, archive):
    name = f"debian-13-generic-{arch}.tar.xz"
    with urlopen(DEBIAN + "SHA512SUMS", timeout=60) as response:
        sums = response.read().decode()
    match = re.search(r"^([0-9a-f]{128})\s+\*?" + re.escape(name) + r"$", sums, re.M)
    if not match:
        raise RuntimeError(f"No Debian SHA-512 digest for {name}")
    print(f"Downloading {DEBIAN}{name}", flush=True)
    digest = hashlib.sha512()
    with urlopen(DEBIAN + name, timeout=120) as response, archive.open("xb") as data:
        while block := response.read(MIB):
            digest.update(block)
            data.write(block)
    if digest.hexdigest() != match[1]:
        raise RuntimeError("Debian SHA-512 mismatch. Retry after the mirror updates.")
    return f"{match[1]}  {name}\n"


def unpack(archive, disk):
    # Accept only a disk payload. Ignore the archive's paths and ownership.
    with tarfile.open(archive, "r|xz") as source:
        for entry in source:
            if entry.isfile() and entry.name.endswith(".raw"):
                if entry.size % 512 or entry.size < MIB:
                    raise RuntimeError("Invalid raw disk length")
                if shutil.disk_usage(disk.parent).free < entry.size + 128 * MIB:
                    raise RuntimeError("Not enough space for the Debian virtual disk")
                zero = bytes(MIB)
                with source.extractfile(entry) as data, disk.open("xb") as out:
                    while block := data.read(MIB):
                        if block == zero:
                            out.seek(MIB, os.SEEK_CUR)
                        else:
                            out.write(block)
                    if out.tell() != entry.size:
                        raise RuntimeError("Incomplete Debian image")
                    out.truncate()
                return entry.size // 512
    raise RuntimeError("Debian archive contained no raw disk")


def write_descriptors(folder, arch, sectors):
    (folder / "Orbit.vmdk").write_text(f"""# Disk DescriptorFile
version=1
encoding="UTF-8"
CID={secrets.token_hex(4)}
parentCID=ffffffff
createType="monolithicFlat"

# Extent description
RW {sectors} FLAT "Orbit-flat.vmdk" 0

# The Disk Data Base
#DDB
ddb.adapterType = "lsilogic"
ddb.geometry.cylinders = "{max(1, sectors // (255 * 63))}"
ddb.geometry.heads = "255"
ddb.geometry.sectors = "63"
ddb.virtualHWVersion = "20"
""")
    (folder / "Orbit.vmx").write_text(f""".encoding = "UTF-8"
config.version = "8"
virtualHW.version = "20"
displayName = "OrbitOS ({arch})"
guestOS = "{GUEST_OS[arch]}"
firmware = "efi"
numvcpus = "2"
memsize = "1024"
pciBridge0.present = "TRUE"
pciBridge4.present = "TRUE"
pciBridge4.virtualDev = "pcieRootPort"
pciBridge4.functions = "8"
nvme0.present = "TRUE"
nvme0:0.present = "TRUE"
nvme0:0.fileName = "Orbit.vmdk"
sata0.present = "TRUE"
sata0:0.present = "TRUE"
sata0:0.fileName = "seed.iso"
sata0:0.deviceType = "cdrom-image"
sata0:0.startConnected = "TRUE"
ethernet0.present = "TRUE"
ethernet0.connectionType = "nat"
ethernet0.virtualDev = "vmxnet3"
ethernet0.addressType = "generated"
""")


def write_seed(source):
    source.mkdir()
    (source / "meta-data").write_text(
        f"instance-id: orbit-{secrets.token_hex(8)}\nlocal-hostname: orbit\n"
    )
    shutil.copyfile(ROOT / "deploy/user-data", source / "user-data")
    with tarfile.open(source / "orbit.tgz", "w:gz", compresslevel=1) as payload:
        for path in [ROOT / "deploy/serve.py", ROOT / "deploy/orbit.service",
                     *sorted((ROOT / "web").rglob("*"))]:
            if path.is_symlink():
                raise RuntimeError(f"Unexpected symlink {path}")
            if path.is_file() and not path.name.startswith((".DS_Store", "._")):
                payload.add(path, arcname=path.relative_to(ROOT))


def build_iso(source, dest):
    if shutil.which("hdiutil"):
        command = ["hdiutil", "makehybrid", "-iso", "-joliet", "-default-volume-name",
                   "CIDATA", "-o", str(dest), str(source)]
    elif shutil.which("xorriso"):
        command = ["xorriso", "-as", "mkisofs", "-V", "CIDATA", "-r", "-J",
                   "-o", str(dest), str(source)]
    else:
        raise RuntimeError("Requires hdiutil on macOS or xorriso on Linux")
    subprocess.run(command, check=True)
    if not dest.is_file():
        raise RuntimeError("Failed to create seed.iso")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    native = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "amd64"
    parser.add_argument("--arch", choices=GUEST_OS, default=native)
    parser.add_argument("output", type=Path, help="Parent folder outside the source tree")
    args = parser.parse_args()
    parent = args.output.expanduser().resolve()
    if ROOT == parent or ROOT in parent.parents:
        parser.error("Choose an output directory outside the project")
    parent.mkdir(parents=True, exist_ok=True)
    final = parent / f"OrbitOS-{args.arch}.vmwarevm"
    if final.exists():
        parser.error(f"Already exists: {final}. Choose a fresh folder.")
    for item in ["index.html", "app.mjs", "style.css", "core.mjs", "linux/guest.js",
                 "linux/vendor/v86.wasm", "linux/vendor/linux.bin"]:
        if not (ROOT / "web" / item).is_file():
            parser.error(f"Missing web/{item}")
    with tempfile.TemporaryDirectory(dir=parent) as tmp:
        work = Path(tmp)
        bundle = work / final.name
        bundle.mkdir()
        write_seed(work / "cidata")
        build_iso(work / "cidata", bundle / "seed.iso")
        archive = work / "debian.tar.xz"
        checked = download(args.arch, archive)
        (bundle / "SHA512SUMS").write_text(checked)
        sectors = unpack(archive, bundle / "Orbit-flat.vmdk")
        write_descriptors(bundle, args.arch, sectors)
        bundle.rename(final)
    print(f"Open {final / 'Orbit.vmx'} in VMware, then visit the console URL.")


if __name__ == "__main__":
    main()
