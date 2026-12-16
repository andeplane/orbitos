#!/usr/bin/env python3
"""Generate a disposable copy of the normal setup CD with an HTTPS boot probe."""
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "full"))
import build  # noqa: E402

probe = """
python3 - <<'ORBIT_CHECK' >/dev/console 2>&1
import platform
import time
import urllib.request

for attempt in range(4):
    try:
        with urllib.request.urlopen("https://deb.debian.org/debian/dists/trixie/InRelease", timeout=20) as response:
            line = response.readline(128).strip()
            if response.status != 200 or line != b"-----BEGIN PGP SIGNED MESSAGE-----":
                raise RuntimeError("Unexpected release metadata")
        print("OrbitOS guest verified HTTPS", platform.machine(), response.status, flush=True)
        break
    except Exception as error:
        print("OrbitOS HTTPS check failed", error, flush=True)
        time.sleep(3)
ORBIT_CHECK
"""

if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 -B probe_seed.py /path/to/test-directory")
    output = Path(sys.argv[1]).resolve()
    output.mkdir(parents=True, exist_ok=True)
    target = output / "seed.iso"
    if target.exists():
        raise SystemExit("Choose an empty directory for the disposable test seed")
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        work = Path(tmp)
        source = work / "cidata"
        build.make_seed(source, work / "standard.iso")
        user_data = source / "user-data"
        original = user_data.read_text()
        point = "systemctl start --no-block orbit-setup.service"
        if point not in original:
            raise SystemExit("Installer changed, update test injection point")
        user_data.write_text(original.replace(point, probe + point))
        build.vmware.build_iso(source, target)
    print(target)
