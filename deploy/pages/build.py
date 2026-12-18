#!/usr/bin/env python3
"""Build the self-contained Pages site after npm ci in deploy/browser64."""

import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory
from manual import build_docs


PAGES = Path(__file__).resolve().parent
ROOT = PAGES.parents[1]
MODULES = ROOT / "deploy/browser64/node_modules"
RELEASE = "https://github.com/andeplane/orbitos/releases/download/v0.1.0/OrbitOS.qcow2.gz"
CHUNK = 32 * 1024 * 1024
ASSETS = (
    "index.html", "style.css", "launch.js", "preview.js", "startup.js", "isolate.js", "vault.mjs",
    "assist.css", "assist.js", "fullscreen.js", "keyboard.js", "notices.html", "pairing.js",
)


def package(name, version):
    folder = MODULES / name
    metadata = json.loads((folder / "package.json").read_text(encoding="utf-8"))
    if metadata.get("name") != name or metadata.get("version") != version:
        raise ValueError(f"Expected {name}@{version}. Run npm ci --prefix deploy/browser64")
    return folder


def copy_assets(site):
    sdk = package("@tidemarksh/sdk", "0.1.1")
    # Offer the CLI directly over HTTPS so a fresh install needs no registry account.
    connector = ROOT / "deploy/connect"
    packed = subprocess.check_output(
        ["npm", "pack", "--ignore-scripts", "--json", "--pack-destination", str(site.resolve())],
        cwd=connector, text=True)
    meta, = json.loads(packed)
    allowed = {"README.md", "package.json", "cli.mjs", "server.mjs", "wisp.mjs", "mounts.mjs", "hostfs.py"}
    if meta["name"] != "orbitos-connect" or {entry["path"] for entry in meta["files"]} != allowed:
        raise ValueError("Unexpected connector package contents")
    (site / meta["filename"]).rename(site / "connect.tgz")
    for name in ASSETS:
        shutil.copyfile(PAGES / name, site / name)
    for name in ("fjord.svg", "mark.svg", "core.mjs", "runtime.mjs", "seed.mjs", "icons.mjs"):
        shutil.copyfile(ROOT / "web" / name, site / name)
    # Preserve relative SDK imports and the original firmware and GPU notices.
    for directory in ("packages", "modules"):
        shutil.copytree(sdk / directory, site / "sdk" / directory)
    view = site / "sdk/packages/io/display/src/view.js"
    if sha256(view.read_bytes()).hexdigest() != "8b0d14dbba3c2d7e40c198f5d11977c7ac2c6d0908925f40b13f9b997bbbf9a7":
        raise ValueError("Review the display adapter for this version of Tidemark")
    shutil.copyfile(PAGES.parent / "browser64/screen.js", view)
    path = site / "sdk/packages/io/net/src/index.js"
    net = path.read_text()
    needle = 'new WebSocket(relay.url, ["wisp-v2"])'
    if net.count(needle) != 1:
        raise ValueError("Review live pairing for this version of Tidemark")
    path.write_text('import {openConnector} from "../../../../../pairing.js";\n' +
                    net.replace(needle, "openConnector(relay.url, portal)"))
    build_docs(site)
    shutil.copyfile(ROOT / "docs/images/recommendations.png", site / "docs/recommendations.png")
    notices = site / "licenses"
    notices.mkdir()
    for name in ("MIT", "APACHE"):
        shutil.copyfile(sdk / f"LICENSE-{name}", notices / f"tidemark-{name}.txt")
    for name in ("dependencies", "react"):
        shutil.copyfile(ROOT / "web" / f"LICENSE.{name}", notices / f"{name}.txt")
    for path in (
        "sdk/packages/sdk/src/index.js", "sdk/modules/x86_64-q35/machine.json",
        "sdk/modules/THIRD-PARTY-NOTICES.txt", "sdk/modules/x86_64-q35/firmware/NOTICE.txt",
    ):
        if not (site / path).is_file():
            raise FileNotFoundError(path)


def split_disk(archive, site, expected):
    # launch.js verifies each part, then decompresses the concatenation once.
    media = site / "media"
    media.mkdir()
    whole = sha256()
    parts = []
    with archive.open("rb") as source:
        while block := source.read(CHUNK):
            whole.update(block)
            name = f"disk-{len(parts):03d}"
            (media / name).write_bytes(block)
            parts.append({"path": name, "bytes": len(block), "sha256": sha256(block).hexdigest()})
    if not parts or whole.hexdigest() != expected:
        raise ValueError(f"Release disk SHA-256 mismatch. Expected {expected}, got {whole.hexdigest()}")
    # A small, writable starter layer launches OrbitOS full screen. The
    # published base and existing browser disks are never rewritten.
    starter = site.parent / "workspace.qcow2.gz"
    subprocess.run(["bash", str(PAGES.parent / "pages-image/workspace.sh"), "--overlay",
                    str(archive), str(starter)], check=True)
    subprocess.run(["node", str(PAGES.parent / "pages-image/workspace-sdk.test.mjs"),
                    str(MODULES / "@tidemarksh/sdk"), str(archive), str(starter)], check=True)
    def publish(path, name):
        digest = sha256(path.read_bytes()).hexdigest()
        info = {"sha256": digest, "bytes": path.stat().st_size}
        path.rename(media / f"{name}-{digest}.gz")
        return info

    manifest = {"bytes": sum(item["bytes"] for item in parts), "sha256": expected,
                "parts": parts, "workspace": publish(starter, "workspace"),
                "update": publish(site.parent / "update.tar.gz", "update"), "hostfs": 1, "desktop": 7}
    (site / "disk.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Verified {manifest['bytes']} bytes in {len(parts)} segments against {expected}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--launcher-only", action="store_true", help="Skip the Linux disk for launcher tests")
    parser.add_argument("--disk", type=Path, help="Use a local copy of the pinned .qcow2.gz release")
    parser.add_argument("--output", type=Path, default=ROOT / "site", help="New site directory")
    args = parser.parse_args()
    expected = (PAGES / "disk.sha256").read_text(encoding="ascii").strip().lower()
    if not re.fullmatch(r"[0-9a-f]{64}", expected):
        parser.error("deploy/pages/disk.sha256 must contain one SHA-256 digest")
    if args.output.exists():
        parser.error(f"Choose a new output directory. {args.output} already exists.")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=args.output.parent) as temp:
        site = Path(temp) / "site"
        site.mkdir()
        copy_assets(site)
        if args.launcher_only:
            (site / "disk.json").write_text("null\n", encoding="ascii")
            site.rename(args.output)
            print(f"Built launcher {args.output}")
            return
        archive = args.disk
        if archive is None:
            archive = Path(temp) / "OrbitOS.qcow2.gz"
            subprocess.run([
                "curl", "--disable", "--fail", "--location", "--silent", "--show-error",
                "--proto", "=https", "--proto-redir", "=https", "--retry", "3",
                "--output", str(archive), RELEASE,
            ], check=True)
        split_disk(archive, site, expected)
        site.rename(args.output)
    print(f"Built {args.output}")


if __name__ == "__main__":
    main()
