"""Prepare matching starter and in-place update packages for browser desktops."""

import argparse
import errno
import gzip
import io
import tarfile
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory


HERE = Path(__file__).resolve().parent
SOURCE = HERE.parents[1]
BASE_GZIP = "c2f35fa0cf340c22e5998a2224c60c58496ca5d431625c7540c14a49fc44680d"
BASE_DISK = "8c561719cb790726052e548f662ef4e682ee42cbaffd9fea6602efbb9e6057ab"
DESKTOP = "/opt/orbit/tools/native.mjs"
VIEW = "/opt/orbit/tools/view.mjs"
APP = "/opt/orbit/web/app.mjs"
STYLE = "/opt/orbit/web/style.css"
INSTALLER = "/usr/local/bin/orbit-install"
ASSISTANT = "/usr/local/bin/orbit-assist"
UNIT = "/etc/systemd/system/workspace-ready"
FIXED_TIME = 1797429600
CLUSTER = 65536
SIZE = 40 * 1024**3


def run(*cmd, **kwargs):
    return subprocess.run(cmd, check=True, **kwargs)


def digest(path):
    h = sha256()
    with open(path, "rb") as f:
        for data in iter(lambda: f.read(4 * 1024**2), b""):
            h.update(data)
    return h.hexdigest()


def required(value, message):
    if not value:
        raise RuntimeError(message)


def extents(file, start, stop):
    """Walk only allocated parts of a sparse raw image on Linux."""
    offset = start
    while offset < stop:
        try:
            first = os.lseek(file.fileno(), offset, os.SEEK_DATA)
        except OSError as exc:
            if exc.errno == errno.ENXIO:
                return
            raise
        if first >= stop:
            return
        offset = min(stop, os.lseek(file.fileno(), first, os.SEEK_HOLE))
        yield first, offset


def extract_root():
    table = json.loads(subprocess.check_output(["sfdisk", "-J", "original.raw"]))["partitiontable"]
    root = next(p for p in table["partitions"] if p["node"].endswith("raw1"))
    offset, size = root["start"] * table["sectorsize"], root["size"] * table["sectorsize"]
    required(offset == 128 * 1024**2 and size == 83621888 * 512, "Unexpected partition layout")
    required(os.path.getsize("original.raw") == SIZE, "Expected a 40 GiB disk")
    with open("original.raw", "rb", buffering=0) as src, open("root.ext4", "xb") as dst:
        dst.truncate(size)
        for pos, end in extents(src, offset, offset + size):
            dst.seek(pos - offset)
            src.seek(pos)
            while pos < end:
                chunk = src.read(min(end - pos, 4 * 1024**2))
                required(chunk, "Short raw disk")
                dst.write(chunk)
                pos += len(chunk)
    return offset, size


def debugfs(*options):
    result = run("debugfs", *options, "root.ext4", capture_output=True)
    # debugfs can report an invalid subcommand while returning success.
    for line in result.stderr.decode().splitlines():
        required(not line or line.startswith("debugfs "), line)
    return result.stdout


def replace_once(body, old, new):
    required(body.count(old) == 1, f"Unexpected guest source near {old}")
    return body.replace(old, new)


def system_files():
    view = (SOURCE / "tools/view.mjs").read_text(encoding="utf-8")
    native = (SOURCE / "tools/native.mjs").read_text(encoding="utf-8")
    # Restrict kiosk mode to the initial OrbitOS window. A normal browser
    # launched later must not be redirected into the kiosk profile.
    native = replace_once(native, "let origin,grant,session",
                          "let origin,grant,session\nlet initialWindow=true")
    native = replace_once(native,
        "  return launch('xdg-open',[origin+'/#orbit-native='+grant.value]).catch(()=>{",
        """  const url=origin+'/#orbit-native='+grant.value
  const kiosk=initialWindow
  initialWindow=false
  const profile=join(runtime,'workspace-firefox')
  if(kiosk)mkdirSync(profile,{recursive:true,mode:0o700})
  const open=kiosk
    ? launch('/usr/bin/firefox-esr',['--no-remote','--profile',profile,'--kiosk',url])
    : launch('xdg-open',[url])
  return open.catch(()=>{""")
    # An authorized view is connected after initial render. Only the fixed
    # signal is printed to the serial console, never a token or a user value.
    view = replace_once(view, "if (key) void listen()", """if (key) {
  requestAnimationFrame(()=>requestAnimationFrame(()=>void listen()))
}""")
    native = replace_once(native, "    if(req.url==='/view')return view.connect(res,body.commands)",
        """    if(req.url==='/view'){
      view.connect(res,body.commands)
      try{writeFileSync(join(runtime,'desktop-ready'),'',{flag:'wx',mode:0o600})}
      catch(error){if(error.code!=='EEXIST')console.warn('Could not mark the display ready.')}
      return
    }""")
    app = (SOURCE / "web/app.mjs").read_bytes()
    style = (SOURCE / "web/style.css").read_bytes()
    required(style, "Missing desktop styles")
    required(app and b"This public demo is offline" not in app and
             b"This public demo has no guest internet access" not in app,
             "Rebuild web/app.mjs before preparing the Pages workspace")
    fsunit = "/etc/systemd/system/orbit-hostfs.service"
    return {fsunit: (HERE / "orbit-hostfs.service").read_bytes(),
             INSTALLER: (SOURCE / "deploy/apps/orbit-install").read_bytes(),
             ASSISTANT: (SOURCE / "deploy/apps/orbit-assist").read_bytes(),
             "/opt/orbit/tools/orbit-hostfs.py": (HERE / "orbit-hostfs.py").read_bytes(),
             "/etc/modules-load.d/orbit-hostfs.conf": b"fuse\n",
             DESKTOP: native.encode(), VIEW: view.encode(), APP: app, STYLE: style,
             UNIT + ".service": (HERE / "workspace-ready.service").read_bytes()}


def write_update(files, target):
    # Only system files from the starter. No disk blocks, home directories,
    # browser profiles or preferences are part of an update.
    payload = {"apply": (HERE / "workspace-update.sh").read_bytes()}
    payload.update({name.lstrip("/"): data for name, data in files.items()})
    with target.open("xb") as output, gzip.GzipFile(
            filename="", mode="wb", fileobj=output, mtime=0) as archive, tarfile.open(
            mode="w|", fileobj=archive, format=tarfile.USTAR_FORMAT) as tar:
        for name, data in sorted(payload.items()):
            item = tarfile.TarInfo("orbit-update/" + name)
            item.mode = 0o755 if "/" + name in (INSTALLER, ASSISTANT) else 0o644
            item.mtime = FIXED_TIME
            item.size = len(data)
            tar.addfile(item, io.BytesIO(data))
    with tarfile.open(target) as check:
        for name, data in payload.items():
            required(check.extractfile("orbit-update/" + name).read() == data, "Bad update payload")


def customize(files):
    for name, expected in {
        DESKTOP: "20b72ca2e9ad480a43b69f875f1ebb38a0b5ade3d5c5b45e606a1e6dc6287a80",
        VIEW: "52c7bcf2f61a1856e172288de6e9fda6e69b40664164b5a34163067dfe0c0dce",
        APP: "57404823340a4abefd0f5b1797a7996e1fbb9c74f3d9b18ead0ed4c8ca15a3d4",
        STYLE: "0765f03c081f605f16f138825be886d7738a42d6c19fde2af10d9683892781de",
    }.items():
        required(sha256(debugfs("-R", "cat " + name)).hexdigest() == expected, "Unexpected " + name)
    commands = [f"set_current_time @{FIXED_TIME}", "mkdir /mnt/host",
                "set_inode_field /mnt/host mode 040755",
                "set_inode_field /mnt/host uid 0", "set_inode_field /mnt/host gid 0",
                "symlink /home/orbit/Shared /mnt/host"]
    for n, (destination, content) in enumerate(files.items()):
        path = Path(f"guest-{n}")
        path.write_bytes(content)
        path.chmod(0o644)
        if destination in (DESKTOP, VIEW, APP, STYLE, INSTALLER, ASSISTANT):
            commands.append("rm " + destination)
        commands.append(f"write {path} {destination}")
        mode = "0100755" if destination in (INSTALLER, ASSISTANT) else "0100644"
        for field, value in (("uid", "0"), ("gid", "0"), ("mode", mode),
                             ("atime", "@" + str(FIXED_TIME)), ("ctime", "@" + str(FIXED_TIME)),
                             ("mtime", "@" + str(FIXED_TIME)), ("crtime", "@" + str(FIXED_TIME))):
            commands.append(f"set_inode_field {destination} {field} {value}")
    link = "/etc/systemd/system/multi-user.target.wants/workspace-ready.service"
    commands.append(f"symlink {link} ../workspace-ready.service")
    fslink = "/etc/systemd/system/multi-user.target.wants/orbit-hostfs.service"
    commands.append(f"symlink {fslink} ../orbit-hostfs.service")
    Path("commands").write_text("\n".join(commands) + "\n")
    debugfs("-w", "-f", "commands")
    for destination, content in files.items():
        required(debugfs("-R", "cat " + destination) == content, f"Readback failed for {destination}")
    required(b"../workspace-ready.service" in debugfs("-R", "stat " + link), "Missing service activation")
    required(b"../orbit-hostfs.service" in debugfs("-R", "stat " + fslink), "Missing folder service")
    required(b"/mnt/host" in debugfs("-R", "stat /home/orbit/Shared"), "Missing shared folder shortcut")
    run("e2fsck", "-fn", "root.ext4")


def make_overlay(offset, size):
    # "image-0" is Tidemark's name for its first OPFS disk's backing file.
    run("qemu-img", "create", "-f", "qcow2", "-F", "qcow2", "-b", "image-0",
        "-o", "compat=1.1,cluster_size=65536", "disk.qcow2")
    commands = ["qemu-io", "-f", "qcow2"]
    with open("original.raw", "r+b", buffering=0) as raw, open("root.ext4", "rb", buffering=0) as root:
        clusters = set()
        for image, start in ((raw, offset), (root, 0)):
            for a, b in extents(image, start, start + size):
                clusters.update(range((a - start) // CLUSTER, (b - start + CLUSTER - 1) // CLUSTER))
        changed = 0
        for i in sorted(clusters):
            at = i * CLUSTER
            before = os.pread(raw.fileno(), CLUSTER, at + offset)
            after = os.pread(root.fileno(), CLUSTER, at)
            if before == after:
                continue
            required(len(after) == CLUSTER and changed < 256, "Unexpected extent changes")
            changed += 1
            fragment = Path(f"delta-{i}")
            fragment.write_bytes(after)
            commands.extend(["-c", f"write -q -s {fragment} {at + offset} {CLUSTER}"])
            required(os.pwrite(raw.fileno(), after, at + offset) == CLUSTER, "Short write")
    required(changed > 0, "Empty overlay")
    print(f"Writing {changed} changed clusters", flush=True)
    run(*commands, "disk.qcow2")
    run("qemu-img", "check", "disk.qcow2")
    info = json.loads(subprocess.check_output(["qemu-img", "info", "--output=json", "disk.qcow2"]))
    required(info["backing-filename"] == "image-0" and info["virtual-size"] == SIZE, "Bad overlay")
    run("qemu-img", "compare", "-f", "qcow2", "-F", "raw", "disk.qcow2", "original.raw")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--overlay", action="store_true", required=True)
    p.add_argument("source", type=Path)
    p.add_argument("target", type=Path)
    args = p.parse_args()
    if os.path.lexists(args.target):
        p.error("Use a fresh, unused output filename")
    source = args.source.resolve(strict=True)
    target = args.target.absolute()
    required(digest(source) == BASE_GZIP, "Wrong base archive")
    os.environ.update(LC_ALL="C", TZ="UTC", E2FSPROGS_FAKE_TIME=str(FIXED_TIME))
    with TemporaryDirectory(prefix="orbit-workspace-") as tmp:
        os.chdir(tmp)
        required(shutil.disk_usage(tmp).free > 8 * 1024**3, "Need 8 GiB available scratch space")
        with open("image-0", "xb") as base:
            run("gzip", "-dc", source, stdout=base)
        required(digest("image-0") == BASE_DISK, "Unexpected base disk")
        run("qemu-img", "convert", "-f", "qcow2", "-O", "raw", "image-0", "original.raw")
        offset, size = extract_root()
        files = system_files()
        customize(files)
        write_update(files, target.with_name("update.tar.gz"))
        make_overlay(offset, size)
        with open("disk.qcow2.gz", "xb") as out:
            run("gzip", "-n", "-9", "-c", "disk.qcow2", stdout=out)
        with open("disk.qcow2.gz", "rb") as f, target.open("xb") as out:
            shutil.copyfileobj(f, out)
        print(f"{digest('disk.qcow2')}  disk.qcow2 ({Path('disk.qcow2').stat().st_size} bytes)")
        print(f"{digest(target)}  {target.name} ({target.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
