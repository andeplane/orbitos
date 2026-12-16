"""Run python3 -B tests/hostfs-guest.py. No mounts or root access needed."""
import errno
import json
import os
from pathlib import Path
import runpy
import socket
from struct import pack, unpack_from
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest

DEPLOY = Path(__file__).resolve().parents[1] / "deploy"
fuse = SimpleNamespace(**runpy.run_path(str(DEPLOY / "pages-image/orbit-hostfs.py")))


def inode(reply):
    return unpack_from("<Q", reply)[0]


def io(node, offset=0, size=fuse.BLOCK):
    return pack("<QQI20x", node, offset, size)


class Guest(unittest.TestCase):
    def setUp(self):
        # The connector rejects symlinks, hidden path components and homes.
        tmp = tempfile.TemporaryDirectory(prefix="orbit-fuse-", dir=os.path.realpath("/tmp"))
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.writable = self.root / "editable"
        self.writable.mkdir()
        self.readonly = self.root / "reference"
        self.readonly.mkdir()
        (self.readonly / "note").write_text("first")
        host, guest = socket.socketpair()
        guest.settimeout(3)
        with host:
            proc = subprocess.Popen([sys.executable, "-I", "-u", DEPLOY / "connect/hostfs.py"],
                                    stdin=host, stdout=host)
        self.addCleanup(proc.wait, timeout=3)
        self.addCleanup(guest.close)
        grants = [dict(name="data", path=str(self.writable), writable=True),
                  dict(name="docs", path=str(self.readonly), writable=False)]
        guest.sendall((json.dumps(dict(mounts=grants)) + "\n").encode())
        with guest.makefile("rb") as reader:
            self.assertEqual(reader.readline(), b"{}\n")
        self.bridge = fuse.Bridge()
        self.bridge.sock = guest
        self.fs = fuse.HostFS(self.bridge, 1000, 1000)
        self.run_op = self.fs.dispatch

    def test_mount_and_revocation(self):
        init = self.run_op(fuse.INIT, 0, pack("<4I", 7, 41, 131072, 0xffffffff))
        self.assertEqual(len(init), 64)
        self.assertEqual(unpack_from("<I", init, 20)[0], 65536)
        self.assertEqual(fuse.IN.size, 40)
        root = self.run_op(fuse.READDIR, 1, io(1))
        self.assertIn(b"data", root)
        self.assertIn(b"docs", root)
        for name in (b"../\0", b".shadow\0", b"-root\0", b"a" * 65 + b"\0"):
            with self.assertRaises(OSError):
                self.run_op(fuse.LOOKUP, 1, name)
        docs = self.run_op(fuse.LOOKUP, 1, b"docs\0")
        self.assertEqual(len(docs), 128)
        self.assertEqual(unpack_from("<I", docs, 100)[0], 0o40500)
        self.assertEqual(docs[16:40], bytes(24))  # zero TTL
        with self.assertRaises(OSError) as denied:
            self.run_op(fuse.CREATE, inode(docs), bytes(16) + b"fail\0")
        self.assertEqual(denied.exception.errno, errno.EROFS)
        note = inode(self.run_op(fuse.LOOKUP, inode(docs), b"note\0"))
        self.assertEqual(self.run_op(fuse.OPEN, note, bytes(8)), pack("<QII", note, 1, 0))
        self.assertEqual(self.run_op(fuse.READ, note, io(note)), b"first")
        (self.readonly / "note").write_text("second")
        self.assertEqual(self.run_op(fuse.READ, note, io(note)), b"second")
        self.bridge.sock.shutdown(socket.SHUT_RDWR)
        with self.assertRaises(OSError):
            self.run_op(fuse.READ, note, io(note))
        self.assertEqual(self.run_op(fuse.READDIR, 1, io(1, offset=2)), b"")
        with self.assertRaises(OSError) as stale:
            self.run_op(fuse.READ, note, io(note))
        self.assertEqual(stale.exception.errno, errno.ESTALE)

    def test_writes_and_rename(self):
        data = self.run_op(fuse.LOOKUP, 1, b"data\0")
        self.assertEqual(unpack_from("<I", data, 100)[0], 0o40700)
        folder = inode(self.run_op(fuse.MKDIR, inode(data), bytes(8) + b"sub\0"))
        created = self.run_op(fuse.CREATE, folder, bytes(16) + b"temp\0")
        self.assertEqual(len(created), 144)
        node = inode(created)
        payload = bytes(range(256)) * 256
        self.assertEqual(self.run_op(fuse.WRITE, node, io(node) + payload), pack("<II", 65536, 0))
        self.assertEqual((self.writable / "sub/temp").read_bytes(), payload)
        self.assertEqual(self.run_op(fuse.READ, node, io(node, 11, 100)), payload[11:111])
        self.run_op(fuse.RENAME, folder, pack("<Q", inode(data)) + b"temp\0saved\0")
        self.run_op(fuse.SETATTR, node, pack("<I12xQ64x", 8, 4))
        self.assertEqual((self.writable / "saved").read_bytes(), payload[:4])
        self.run_op(fuse.UNLINK, inode(data), b"saved\0")
        self.run_op(fuse.RMDIR, inode(data), b"sub\0")
        self.assertEqual(list(self.writable.iterdir()), [])
        with self.assertRaises(OSError):
            self.run_op(fuse.READ, node, io(node))
        self.run_op(fuse.FORGET, node, pack("<Q", 1))


if __name__ == "__main__":
    unittest.main()
