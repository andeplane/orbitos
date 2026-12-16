"""One authenticated connector stream. Only the first line specifies host paths."""
import base64
import binascii
import errno
import json
import os
import pwd
import re
import stat
import sys
import unicodedata
from contextlib import contextmanager

LINE = 512 * 1024
CHUNK = 65536
MAX_OFFSET = (1 << 53) - 1
DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
FILE = os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC | getattr(os, 'O_NOCTTY', 0)
ALIAS = re.compile(r'[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}')
MUTATIONS = {'write', 'create', 'mkdir', 'truncate', 'unlink', 'rmdir', 'rename'}
SECRET = re.compile(
    r'(?:^|[. _-])(?:secrets?|credentials?|passwords?|passwd|shadow|tokens?|keychains?|'
    r'private[ _-]?key|api[ _-]?key|access[ _-]?key|oauth|kubeconfig|id[ _-]?(?:rsa|ed25519|dsa|ecdsa))'
    r'(?:$|[. _-])|\.(?:pem|key|p12|pfx|ppk|jks|kdbx?|keychain-db|keystore|ovpn|gpg|asc)$'
)
RESERVED = {'ssh', 'gnupg', 'netrc', 'npmrc', 'pypirc', 'dockerconfigjson', 'kubernetes',
            'authorized_keys', 'known_hosts', 'login data', 'cookies', 'wallet.dat',
            'serviceaccount.json', 'service-account.json', 'auth.json', 'env', 'env.local'}
SYSTEM = ('/proc', '/sys', '/dev', '/etc', '/private/etc', '/run', '/root',
          '/boot', '/System', '/Library/Keychains', '/private/var/db', '/var/lib')


def require(ok, code=errno.EINVAL):
    if not ok:
        raise OSError(code, '')


def identity(info):
    return info.st_dev, info.st_ino


def number(value, maximum=MAX_OFFSET):
    require(type(value) is int and 0 <= value <= maximum)
    return value


def normalized(value):
    return unicodedata.normalize('NFC', value)


def check_name(name):
    require(isinstance(name, str) and name and len(name) <= 255)
    require(not any(unicodedata.category(c).startswith('C') for c in name), errno.EACCES)
    require(len(name.encode('utf-8')) <= 255, errno.ENAMETOOLONG)
    folded = unicodedata.normalize('NFKC', name).casefold()
    require(not folded.startswith('.') and not folded.endswith(('.', ' ')) and
            not any(c in folded for c in '/\\:') and folded == folded.strip() and
            folded not in RESERVED and not SECRET.search(folded), errno.EACCES)


def parts_of(path, host=False):
    require(isinstance(path, str) and path.startswith('/'))
    # One canonical virtual spelling even if the mounted volume returns
    # decomposed filenames. Host paths must retain their original spelling.
    require(host or path == normalized(path), errno.EACCES)
    require(len(path.encode('utf-8')) <= 4096, errno.ENAMETOOLONG)
    if path == '/':
        return []
    parts = path[1:].split('/')
    require(len(parts) <= 128, errno.ENAMETOOLONG)
    for part in parts:
        check_name(part)
    return parts


def check_item(info, device):
    require(info.st_dev == device, errno.EXDEV)
    require(not getattr(info, 'st_flags', 0) & getattr(stat, 'UF_HIDDEN', 0), errno.EACCES)
    require(stat.S_ISDIR(info.st_mode) or
            (stat.S_ISREG(info.st_mode) and info.st_nlink == 1), errno.EACCES)


def entry(name, info, writable):
    directory = stat.S_ISDIR(info.st_mode)
    return dict(name=normalized(name), dir=directory, size=0 if directory else info.st_size,
                mtime=info.st_mtime, writable=writable)


def named(parent, name, device, optional=False):
    # Mac volumes may ignore case, decomposition, or invisible characters.
    # Use only the spelling returned by the directory, and reject collisions.
    key = normalized(name)
    folded = key.casefold()
    candidate = None
    with os.scandir(parent) as scan:
        for item in scan:
            actual = normalized(item.name)
            if actual.casefold() == folded:
                require(candidate is None and actual == key, errno.EACCES)
                candidate = item.name
    if candidate is None:
        # An OS alias outside Unicode case folding must never select an
        # existing object as a purported new destination.
        try:
            os.stat(name, dir_fd=parent, follow_symlinks=False)
        except FileNotFoundError:
            require(optional, errno.ENOENT)
            return name, None
        raise OSError(errno.EACCES, '')
    check_name(candidate)
    info = os.stat(candidate, dir_fd=parent, follow_symlinks=False)
    check_item(info, device)
    return candidate, info


@contextmanager
def opened(parent, name, flags, device, expected=None):
    fd = os.open(name, flags, 0o600, dir_fd=parent)
    try:
        info = os.fstat(fd)
        check_item(info, device)
        if expected is not None:
            require(identity(info) == identity(expected), errno.ESTALE)
        yield fd
    finally:
        os.close(fd)


@contextmanager
def directory(mount, parts):
    # Keep a private file description per walk. Directory iteration on one
    # request must not affect the pinned root or a second walk during rename.
    current = os.open('.', DIR, dir_fd=mount.fd)
    try:
        for part in parts:
            name, info = named(current, part, mount.device)
            require(stat.S_ISDIR(info.st_mode), errno.ENOTDIR)
            child = os.open(name, DIR, dir_fd=current)
            os.close(current)
            current = child
            actual = os.fstat(child)
            check_item(actual, mount.device)
            require(identity(actual) == identity(info), errno.ESTALE)
        yield current
    finally:
        os.close(current)


class Mount:
    def __init__(self, spec):
        require(isinstance(spec, dict))
        self.name = spec.get('name')
        self.writable = spec.get('writable', False)
        require(type(self.writable) is bool and isinstance(self.name, str) and ALIAS.fullmatch(self.name))
        check_name(self.name)
        self.path = spec.get('path')
        parts = parts_of(self.path, host=True)
        lowered = self.path.casefold()
        require(parts and lowered not in ('/users', '/home', '/volumes', '/private', '/private/var',
                                         '/var', '/tmp', '/private/tmp', '/usr', '/library'), errno.EACCES)
        for special in SYSTEM:
            require(lowered != special.casefold() and not lowered.startswith(special.casefold() + '/'),
                    errno.EACCES)
        # Never grant the account's home directory, its ancestors, or a
        # filesystem root. Compare inode identities, including on macOS.
        protected = set()
        for home in {pwd.getpwuid(os.getuid()).pw_dir, os.path.expanduser('~')}:
            home = os.path.realpath(home)
            while True:
                try:
                    protected.add(identity(os.stat(home)))
                except FileNotFoundError:
                    pass
                if home == '/':
                    break
                home = os.path.dirname(home)
        self.ancestors = set()
        fd = os.open('/', DIR)
        try:
            for part in parts:
                parent = os.fstat(fd)
                self.ancestors.add(identity(parent))
                child = os.open(part, DIR, dir_fd=fd)
                os.close(fd)
                fd = child
            info = os.fstat(fd)
            self.key = identity(info)
            self.device = info.st_dev
            require(self.key not in protected and self.device == parent.st_dev, errno.EACCES)
            check_item(info, self.device)
            if 'dev' in spec or 'ino' in spec:
                require(all(isinstance(spec.get(k), str) and re.fullmatch('[0-9]{1,24}', spec[k])
                            for k in ('dev', 'ino')))
                require((spec['dev'], spec['ino']) == tuple(map(str, self.key)), errno.ESTALE)
            self.fd = fd
        except BaseException:
            os.close(fd)
            raise


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode('utf-8')


def listing(parent, mount):
    entries = {}
    count = 16
    with os.scandir(parent) as scan:
        for item in scan:
            try:
                check_name(item.name)
                info = os.stat(item.name, dir_fd=parent, follow_symlinks=False)
                check_item(info, mount.device)
            except (OSError, UnicodeError):
                continue
            key = normalized(item.name).casefold()
            if key in entries:
                entries[key] = None
                continue
            record = entry(item.name, info, mount.writable)
            count += len(encode(record)) + 1
            require(count < LINE, errno.EOVERFLOW)
            entries[key] = record
    return {'entries': [entries[k] for k in sorted(entries) if entries[k] is not None]}


class Shares:
    def __init__(self):
        self.mounts = {}
        self.root = dict(name='/', dir=True, size=0, mtime=0, writable=False)

    def configure(self, config):
        specs = config.get('mounts')
        require(isinstance(specs, list) and 1 <= len(specs) <= 16)
        for spec in specs:
            mount = Mount(spec)
            try:
                for other in self.mounts.values():
                    require(mount.name.casefold() != other.name.casefold() and mount.key != other.key and
                            other.key not in mount.ancestors and mount.key not in other.ancestors)
                self.mounts[mount.name] = mount
            except BaseException:
                os.close(mount.fd)
                raise
        return {}

    def close(self):
        for mount in self.mounts.values():
            os.close(mount.fd)

    def request(self, q):
        op = q.get('op')
        require(isinstance(op, str) and op in MUTATIONS | {'stat', 'list', 'read'})
        parts = parts_of(q.get('path'))
        if not parts:
            if op == 'stat':
                return {'entry': self.root}
            if op == 'list':
                return {'entries': [entry(m.name, os.fstat(m.fd), m.writable)
                                    for m in self.mounts.values()]}
            raise OSError(errno.EISDIR if op == 'read' else errno.EROFS, '')
        alias = parts.pop(0)
        mount = self.mounts.get(alias)
        require(mount is not None, errno.ENOENT)
        if op in MUTATIONS:
            require(mount.writable, errno.EROFS)
            require(parts, errno.EBUSY)
        if op == 'list':
            with directory(mount, parts) as fd:
                return listing(fd, mount)
        if not parts:
            require(op == 'stat', errno.EISDIR)
            return {'entry': entry(alias, os.fstat(mount.fd), mount.writable)}
        with directory(mount, parts[:-1]) as parent:
            name, info = named(parent, parts[-1], mount.device, op in ('create', 'mkdir'))
            if op == 'stat':
                return {'entry': entry(name, info, mount.writable)}
            if op in ('create', 'mkdir'):
                require(info is None, errno.EEXIST)
                if op == 'create':
                    with opened(parent, name, FILE | os.O_WRONLY | os.O_CREAT | os.O_EXCL, mount.device) as fd:
                        return {'entry': entry(name, os.fstat(fd), True)}
                os.mkdir(name, 0o700, dir_fd=parent)
                with opened(parent, name, DIR, mount.device) as fd:
                    return {'entry': entry(name, os.fstat(fd), True)}
            if op == 'rename':
                dest = parts_of(q.get('to'))
                require(dest and dest[0] == alias, errno.EXDEV)
                require(len(dest) > 1, errno.EBUSY)
                with directory(mount, dest[1:-1]) as target:
                    new, _ = named(target, dest[-1], mount.device, optional=True)
                    os.rename(name, new, src_dir_fd=parent, dst_dir_fd=target)
                return {}
            if op == 'rmdir':
                require(stat.S_ISDIR(info.st_mode), errno.ENOTDIR)
                os.rmdir(name, dir_fd=parent)
                return {}
            require(stat.S_ISREG(info.st_mode), errno.EISDIR)
            if op == 'unlink':
                os.unlink(name, dir_fd=parent)
                return {}
            # Never pass O_TRUNC to open. Validate the opened inode and its
            # link count again before changing any contents.
            with opened(parent, name, FILE | (os.O_RDONLY if op == 'read' else os.O_WRONLY),
                        mount.device, info) as fd:
                if op == 'truncate':
                    os.ftruncate(fd, number(q.get('size')))
                    return {'entry': entry(name, os.fstat(fd), True)}
                offset = number(q.get('offset'))
                if op == 'read':
                    data = os.pread(fd, number(q.get('size'), CHUNK), offset)
                    return {'data': base64.b64encode(data).decode('ascii')}
                raw = q.get('data')
                require(isinstance(raw, str) and len(raw) <= 4 * ((CHUNK + 2) // 3))
                data = base64.b64decode(raw, validate=True)
                require(len(data) <= CHUNK and offset + len(data) <= MAX_OFFSET and
                        base64.b64encode(data).decode('ascii') == raw)
                return {'written': os.pwrite(fd, data, offset)}


def unique(items):
    obj = dict(items)
    require(len(obj) == len(items))
    return obj


def serve():
    shares = Shares()
    configured = False
    try:
        while True:
            raw = sys.stdin.buffer.readline(LINE + 1)
            if not raw:
                return
            try:
                if len(raw) > LINE:
                    while raw and not raw.endswith(b'\n'):
                        raw = sys.stdin.buffer.readline(LINE + 1)
                    raise OSError(errno.E2BIG, '')
                require(raw.endswith(b'\n'))
                q = json.loads(raw.decode('utf-8'), object_pairs_hook=unique)
                require(isinstance(q, dict))
                result = shares.request(q) if configured else shares.configure(q)
                reply = encode(result)
                require(len(reply) < LINE, errno.EOVERFLOW)
                configured = True
            except OSError as error:
                reply = encode({'error': errno.errorcode.get(error.errno, 'EIO')})
            except (ValueError, TypeError, KeyError, OverflowError, RecursionError, binascii.Error):
                reply = b'{"error":"EINVAL"}'
            sys.stdout.buffer.write(reply + b'\n')
            sys.stdout.buffer.flush()
            if not configured:
                return
    finally:
        shares.close()


if __name__ == '__main__':
    try:
        serve()
    except BrokenPipeError:
        pass
