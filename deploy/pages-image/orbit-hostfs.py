#!/usr/bin/python3 -I
"""Single-user live shares for the OrbitOS x86-64 guest. Linux FUSE 7.31.

The host checks each operation against the current grants. No file contents or
directory listings are kept here. Only kernel lookup references survive between
requests. This protocol has no links, ownership changes, xattrs or file locking
on the host. Never replay an operation after a transport error.
"""
import base64
import ctypes
import errno
import json
import os
import pwd
import re
import socket
import stat
from struct import Struct, pack, unpack_from
import sys
import time


MOUNT = b"/mnt/host"
ENDPOINT = ("192.0.2.1", 49152)
LIMIT = 512 * 1024
BLOCK = 65536
ALIAS = re.compile(r"[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}")
IN = Struct("<IIQQIIIHH")
ROOT = dict(name="", dir=True, writable=False, size=0, mtime=0)
# include/uapi/linux/fuse.h. No async readahead, writeback or cached opens.
LOOKUP, FORGET, GETATTR, SETATTR = 1, 2, 3, 4
MKNOD, MKDIR, UNLINK, RMDIR, RENAME = 8, 9, 10, 11, 12
OPEN, READ, WRITE, STATFS, RELEASE, FSYNC, FLUSH = 14, 15, 16, 17, 18, 20, 25
INIT, OPENDIR, READDIR, RELEASEDIR, FSYNCDIR = 26, 27, 28, 29, 30
ACCESS, CREATE, DESTROY, BATCH_FORGET, RENAME2 = 34, 35, 38, 42, 45


def require(ok, code=errno.EIO):
    if not ok:
        raise OSError(code, os.strerror(code))


class Bridge:
    """Serialized NDJSON with one outstanding request and a total deadline."""

    def __init__(self):
        self.sock = None
        self.retry = 0
        self.generation = 0

    def __call__(self, op, path, **fields):
        wire = (json.dumps(dict(op=op, path=path, **fields), ensure_ascii=False) + "\n").encode()
        require(len(wire) <= LIMIT, errno.E2BIG)
        require(time.monotonic() >= self.retry, errno.ENOTCONN)
        deadline = time.monotonic() + 2

        def remaining():
            seconds = deadline - time.monotonic()
            require(seconds > 0, errno.ETIMEDOUT)
            return seconds

        try:
            if self.sock is None:
                self.sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                self.sock.settimeout(remaining())
                self.sock.connect(ENDPOINT)
                self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            self.sock.settimeout(remaining())
            self.sock.sendall(wire)
            line = bytearray()
            while not line.endswith(b"\n"):
                self.sock.settimeout(remaining())
                chunk = self.sock.recv(min(LIMIT - len(line), BLOCK))
                require(chunk, errno.ENOTCONN)
                line.extend(chunk)
            require(line.count(b"\n") == 1)
            result = json.loads(line.decode())
            require(isinstance(result, dict))
        except (OSError, ValueError, RecursionError):
            if self.sock is not None:
                self.sock.close()
                self.sock = None
                self.generation += 1
            self.retry = time.monotonic() + 0.5
            raise OSError(errno.ENOTCONN, "Host file service unavailable") from None
        if "error" in result:
            code = getattr(errno, str(result["error"]), None)
            require(False, code if type(code) is int and code in errno.errorcode else errno.EIO)
        return result


def child(parent, name):
    require(name and name not in (".", "..") and "/" not in name and "\0" not in name,
            errno.EINVAL)
    require(len(name.encode()) <= 255, errno.ENAMETOOLONG)
    if parent == "/":
        require(ALIAS.fullmatch(name), errno.ENOENT)
    path = parent.rstrip("/") + "/" + name
    require(len(path.encode()) < 4096, errno.ENAMETOOLONG)
    return path


def check_entry(entry, path):
    require(entry["name"] == path.rsplit("/", 1)[1])
    require(type(entry["dir"]) is bool and type(entry["writable"]) is bool)
    require(type(entry["size"]) is int and 0 <= entry["size"] < 2**63)
    require(type(entry["mtime"]) in (int, float) and -2**62 < entry["mtime"] < 2**62)
    if path.count("/") == 1:
        require(entry["dir"])
    return entry


class HostFS:
    def __init__(self, bridge, uid, gid):
        self.remote, self.uid, self.gid = bridge, uid, gid
        self.next_id = 2
        self.reset()

    def reset(self):
        # Reconnecting can point the same alias at a different host folder.
        # Old open descriptors must never start reading or writing that folder.
        self.generation = self.remote.generation
        self.nodes = {1: "/"}
        self.ids = {"/": 1}
        self.refs = {}

    def forget(self, node, count):
        if node in self.refs:
            self.refs[node] -= count
            if self.refs[node] <= 0:
                del self.refs[node]
                self.ids.pop(self.nodes.pop(node), None)

    def move(self, source, target=None):
        # A replaced or unlinked open inode must never access its replacement.
        for path, node in list(self.ids.items()):
            if path == source or path.startswith(source + "/"):
                del self.ids[path]
                if target is None:
                    self.nodes.pop(node)
                    self.refs.pop(node)
                else:
                    new = target + path[len(source):]
                    self.nodes[node] = new
                    self.ids[new] = node

    def info(self, path):
        if path == "/":
            return ROOT
        return check_entry(self.remote("stat", path)["entry"], path)

    def attr(self, node, entry):
        size = entry["size"]
        seconds, ns = divmod(int(entry["mtime"] * 1_000_000_000), 1_000_000_000)
        mode = (stat.S_IFDIR | 0o500) if entry["dir"] else (stat.S_IFREG | 0o400)
        if entry["writable"]:
            mode |= 0o200
        return pack("<QQQqqq10I", node, size, (size + 511) // 512,
                    seconds, seconds, seconds, ns, ns, ns, mode,
                    2 if entry["dir"] else 1, self.uid, self.gid, 0, 4096, 0)

    def lookup(self, path, entry):
        node = self.ids.get(path)
        if node is None:
            node = self.next_id
            self.next_id += 1
            self.ids[path] = node
            self.nodes[node] = path
        self.refs[node] = self.refs.get(node, 0) + 1
        # Unique inode numbers, generation one, entry and attribute TTL zero.
        return pack("<QQ24x", node, 1) + self.attr(node, entry)

    def directory(self, path, offset, size):
        try:
            entries = self.remote("list", path)["entries"]
        except OSError as error:
            if path != "/" or error.errno not in (errno.ENOTCONN, errno.EACCES, errno.ENOENT):
                raise
            entries = []
        parent = path.rsplit("/", 1)[0] or "/"
        items = [(path, ".", 4), (parent, "..", 4)]
        for entry in entries:
            name = entry["name"]
            full = child(path, name)
            check_entry(entry, full)
            items.append((full, name, 4 if entry["dir"] else 8))
        buf = bytearray()
        for index in range(offset, len(items)):
            full, name, kind = items[index]
            data = name.encode()
            record = pack("<QQII", self.ids.get(full, 2**64 - 1), index + 1, len(data), kind) + data
            record += bytes(-len(record) % 8)
            if len(buf) + len(record) > size:
                break
            buf.extend(record)
        return bytes(buf)

    def dispatch(self, op, node, body):
        if self.remote.generation != self.generation:
            self.reset()
        if op == INIT:
            major, minor, _, flags = unpack_from("<4I", body)
            require(major == 7 and minor >= 31, errno.EPROTO)
            return pack("<4IHHII36x", 7, 31, 0, flags & 32, 8, 6, BLOCK, 1)
        if op == FORGET:
            self.forget(node, unpack_from("<Q", body)[0])
            return None
        if op == BATCH_FORGET:
            for i in range(unpack_from("<I", body)[0]):
                self.forget(*unpack_from("<QQ", body, 8 + 16 * i))
            return None
        if op in (FLUSH, RELEASE, RELEASEDIR, FSYNC, FSYNCDIR, DESTROY):
            return b""
        if op == STATFS:
            # Host free space is not exposed by the share protocol.
            return pack("<40xIII28x", 4096, 255, 4096)
        require(node in self.nodes, errno.ESTALE)
        path = self.nodes[node]
        if op in (LOOKUP, MKDIR, CREATE, MKNOD, UNLINK, RMDIR):
            skip = {MKDIR: 8, CREATE: 16, MKNOD: 16}.get(op, 0)
            target = child(path, body[skip:].removesuffix(b"\0").decode())
            if op == LOOKUP:
                return self.lookup(target, self.info(target))
            require(node != 1, errno.EROFS)
            if op in (UNLINK, RMDIR):
                self.remote("unlink" if op == UNLINK else "rmdir", target)
                self.move(target)
                return b""
            if op == MKNOD:
                require(stat.S_ISREG(unpack_from("<I", body)[0]), errno.EPERM)
            reply = self.remote("mkdir" if op == MKDIR else "create", target)
            entry = check_entry(reply["entry"], target)
            require(entry["dir"] == (op == MKDIR))
            result = self.lookup(target, entry)
            if op == CREATE:
                result += pack("<QII", self.ids[target], 1, 0)
            return result
        if op in (RENAME, RENAME2):
            newdir = unpack_from("<Q", body)[0]
            require(newdir in self.nodes, errno.ESTALE)
            require(node != 1 and newdir != 1, errno.EROFS)
            if op == RENAME2:
                require(unpack_from("<I", body, 8)[0] == 0, errno.EINVAL)
            names = body[16 if op == RENAME2 else 8:].removesuffix(b"\0").split(b"\0")
            require(len(names) == 2, errno.EINVAL)
            source = child(path, names[0].decode())
            target = child(self.nodes[newdir], names[1].decode())
            require(source.split("/")[1] == target.split("/")[1], errno.EXDEV)
            if source != target:
                require(not target.startswith(source + "/"), errno.EINVAL)
                self.remote("rename", source, to=target)
                self.move(target)
                self.move(source, target)
            return b""
        if op in (GETATTR, SETATTR):
            if op == SETATTR:
                valid, size = unpack_from("<I12xQ", body)
                require(not valid & 7, errno.EPERM)  # no chmod, chown or chgrp
                require(valid & 8, errno.EOPNOTSUPP)
                require(path.count("/") > 1, errno.EROFS)
                entry = check_entry(self.remote("truncate", path, size=size)["entry"], path)
            else:
                entry = self.info(path)
            return bytes(16) + self.attr(node, entry)
        if op in (OPEN, OPENDIR, ACCESS):
            entry = self.info(path)
            flags = unpack_from("<I", body)[0]
            if op == ACCESS:
                require(not flags & os.W_OK or entry["writable"], errno.EACCES)
                require(not flags & os.X_OK or entry["dir"], errno.EACCES)
                return b""
            require(entry["dir"] == (op == OPENDIR), errno.EISDIR if op == OPEN else errno.ENOTDIR)
            require(not flags & os.O_ACCMODE or entry["writable"], errno.EROFS)
            # FOPEN_DIRECT_IO on every file prevents serving revoked shares
            # from the kernel page cache. Never set FOPEN_CACHE_DIR.
            return pack("<QII", node, 1 if op == OPEN else 0, 0)
        if op in (READ, WRITE, READDIR):
            handle, offset, size = unpack_from("<QQI", body)
            require(handle == node, errno.EBADF)
            if op == READDIR:
                return self.directory(path, offset, size)
            require(size <= BLOCK and path.count("/") > 1, errno.EINVAL)
            if op == READ:
                result = self.remote("read", path, offset=offset, size=size)
                data = base64.b64decode(result["data"], validate=True)
                require(len(data) <= size)
                return data
            require(len(body) == 40 + size, errno.EINVAL)
            data = base64.b64encode(body[40:]).decode()
            written = self.remote("write", path, offset=offset, data=data)["written"]
            require(type(written) is int and 0 <= written <= size)
            return pack("<II", written, 0)
        raise OSError(errno.ENOSYS, "Unsupported FUSE operation")


def serve(fd, fs):
    while True:
        try:
            message = os.read(fd, BLOCK + 4096)
        except OSError as error:
            if error.errno == errno.ENODEV:
                return
            if error.errno == errno.ENOENT:
                continue
            raise
        if not message:
            return
        length, op, unique, node, uid, _, _, _, _ = IN.unpack_from(message)
        try:
            require(length == len(message))
            if op not in (INIT, FORGET, BATCH_FORGET, RELEASE, RELEASEDIR, DESTROY):
                require(uid == fs.uid, errno.EACCES)
            result = fs.dispatch(op, node, message[IN.size:])
            if result is None:
                continue
            reply = pack("<IiQ", 16 + len(result), 0, unique) + result
        except OSError as error:
            reply = pack("<IiQ", 16, -(error.errno or errno.EIO), unique)
        except (ValueError, TypeError, KeyError, OverflowError, RecursionError):
            # Never echo a filename, file data or exception from the bridge.
            reply = pack("<IiQ", 16, -errno.EIO, unique)
        try:
            require(os.write(fd, reply) == len(reply))
        except OSError as error:
            if error.errno != errno.ENOENT:  # requester interrupted
                raise
        if op == DESTROY:
            return


def main():
    require(sys.platform == "linux" and os.uname().machine == "x86_64", errno.ENOTSUP)
    require(os.geteuid() == 0, errno.EPERM)
    account = pwd.getpwnam("orbit")
    uid, gid = account.pw_uid, account.pw_gid
    require(uid > 0 and gid > 0, errno.EPERM)
    for path in (b"/mnt", MOUNT):
        info = os.lstat(path)
        require(stat.S_ISDIR(info.st_mode) and info.st_uid == 0 and not info.st_mode & 0o022,
                errno.EPERM)
    require(not os.path.ismount(MOUNT) and not os.listdir(MOUNT), errno.EBUSY)
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(38, 1, 0, 0, 0):  # PR_SET_NO_NEW_PRIVS
        raise OSError(ctypes.get_errno(), "prctl failed")
    fd = os.open("/dev/fuse", os.O_RDWR | os.O_CLOEXEC)
    try:
        options = (f"fd={fd},rootmode=40500,user_id={uid},group_id={gid},"
                   f"default_permissions,max_read={BLOCK}").encode("ascii")
        flags = 2 | 4 | 8  # MS_NOSUID | MS_NODEV | MS_NOEXEC
        if libc.mount(b"orbit-hostfs", MOUNT, b"fuse", ctypes.c_ulong(flags), options):
            raise OSError(ctypes.get_errno(), "FUSE mount failed")
        os.setgroups([])
        os.setresgid(gid, gid, gid)
        os.setresuid(uid, uid, uid)
        require(os.getresuid() == (uid,) * 3 and os.getresgid() == (gid,) * 3
                and not os.getgroups(), errno.EPERM)
        # No socket exists until after the permanent drop.
        serve(fd, HostFS(Bridge(), uid, gid))
    finally:
        os.close(fd)


if __name__ == "__main__":
    main()
