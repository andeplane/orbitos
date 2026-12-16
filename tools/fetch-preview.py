#!/usr/bin/env python3
"""Fetch the three optional boot images for the i686 browser preview."""

from hashlib import sha256
from http.client import HTTPException
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from urllib.request import Request, urlopen


VENDOR = Path(__file__).resolve().parents[1] / "web" / "linux" / "vendor"
BIOS = "https://raw.githubusercontent.com/copy/v86/3d290f2fcdde31e41a70374fc87fc6ba19bc6849/bios"
IMAGES = {
    "linux.bin": (
        "https://i.copy.sh/buildroot-bzimage.bin", 5166352,
        "7befbaea31e249d9a518c4b95fa42b2a193d0e3de46250d617cbdeb866ee28b0",
    ),
    "seabios.bin": (
        f"{BIOS}/seabios.bin", 131072,
        "73e3f359102e3a9982c35fce98eb7cd08f18303ac7f1ba6ebfbe6cdc1c244d98",
    ),
    "vgabios.bin": (
        f"{BIOS}/vgabios.bin", 36352,
        "a4bc0d80cc3ca028c73dafa8fee396b8d054ce87ebd8abfbd31b06b437607880",
    ),
}


def fetch(path, url, size, expected):
    if path.is_file() and path.stat().st_size == size and sha256(path.read_bytes()).hexdigest() == expected:
        print(f"Verified {path.name} locally")
        return

    print(f"Fetching {path.name} from {url}", flush=True)
    request = Request(url, headers={"User-Agent": "OrbitOS-preview/1.0"})
    with urlopen(request, timeout=60) as response:
        data = response.read(size + 1)
    if len(data) != size or sha256(data).hexdigest() != expected:
        raise ValueError(f"download did not match the pinned size and SHA-256 for {path.name}")

    # The temporary file shares a filesystem with its target, even on a mounted checkout.
    with TemporaryDirectory(dir=path.parent, prefix=".preview-") as tmp:
        staged = Path(tmp) / path.name
        staged.write_bytes(data)
        staged.chmod(0o644)
        staged.replace(path)
    print(f"Verified and installed {path.name}")


def main():
    VENDOR.mkdir(parents=True, exist_ok=True)
    for name, (url, size, expected) in IMAGES.items():
        fetch(VENDOR / name, url, size, expected)


if __name__ == "__main__":
    try:
        main()
    except (HTTPException, OSError, ValueError) as error:
        sys.exit(f"Preview download failed: {error}")
