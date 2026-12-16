"""Check the actual bytes and module types served by any OrbitOS package."""

import argparse
from pathlib import Path
import subprocess
import sys
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


def verify(url):
    url = url.rstrip("/")
    web = ROOT / "web"
    types = {
        ".html": "text/html",
        ".css": "text/css",
        ".svg": "image/svg+xml",
        ".js": "text/javascript",
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
    }
    count = 0
    for file in sorted(web.rglob("*")):
        if not file.is_file() or file.name.startswith((".DS_Store", "._")):
            continue
        name = file.relative_to(web).as_posix()
        route = "" if name == "index.html" else quote(name)
        with urlopen(f"{url}/{route}", timeout=20) as response:
            if response.read() != file.read_bytes():
                raise ValueError(f"Unexpected bytes for {name}")
            if file.suffix in types and response.headers.get_content_type() != types[file.suffix]:
                raise ValueError(f"Bad content type for {name}")
            count += 1
    for path in ["/deploy/serve.py", "/.git/config", "/linux/", "/../compose.yaml"]:
        try:
            with urlopen(url + path, timeout=10):
                raise ValueError(f"Unexpected access to {path}")
        except HTTPError as exc:
            if exc.code != 404:
                raise
    print(f"Verified {count} assets and 4 access checks at {url}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", help="Already running server, container, or VM")
    args = parser.parse_args()
    for name in ("index.html", "app.mjs", "style.css", "core.mjs", "linux/guest.js",
                 "linux/vendor/v86.wasm", "linux/vendor/linux.bin"):
        if not (ROOT / "web" / name).is_file():
            parser.error(f"Missing web/{name}")
    if args.url:
        verify(args.url)
        return
    command = [sys.executable, "-B", str(ROOT / "deploy/serve.py"), "--port", "0"]
    with subprocess.Popen(command, stdout=subprocess.PIPE, text=True) as proc:
        try:
            verify(proc.stdout.readline().split()[-1])
        finally:
            proc.terminate()


if __name__ == "__main__":
    main()
