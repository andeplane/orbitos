import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const worker = fileURLToPath(new URL('./hostfs.py', import.meta.url))
const posix = { skip: !['linux', 'darwin'].includes(process.platform) }
const b64 = data => Buffer.from(data).toString('base64')
const request = (op, path, fields = {}) => ({ op, path, ...fields })
const read = (path, size = 64, offset = 0) => request('read', path, { size, offset })
const write = (path, data, offset = 0) => request('write', path, { data: b64(data), offset })
const list = path => request('list', path)
const move = (path, to) => request('rename', path, { to })

function mount(name, path, writable = false) {
  const { dev, ino } = statSync(path, { bigint: true })
  return { name, path, writable, dev: String(dev), ino: String(ino) }
}

function run(mounts, ...requests) {
  const lines = [JSON.stringify({ mounts }), ...requests.map(q => typeof q === 'string' ? q : JSON.stringify(q))]
  const result = spawnSync('python3', ['-I', '-u', worker], {
    input: lines.join('\n') + '\n', timeout: 10000, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024
  })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  const output = result.stdout.trimEnd().split('\n').map(line => {
    assert(Buffer.byteLength(line) + 1 <= 512 * 1024)
    return JSON.parse(line)
  })
  assert.equal(output.length, lines.length)
  if (!requests.length) return output[0]
  assert.deepEqual(output.shift(), {})
  return output
}

function fixture(t) {
  // Resolve macOS /tmp before passing it through the no-symlink policy.
  const base = realpathSync(mkdtempSync('/tmp/orbitos-hostfs-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const a = join(base, 'alpha')
  const b = join(base, 'beta')
  mkdirSync(a)
  mkdirSync(b)
  writeFileSync(join(a, 'hello.txt'), 'Hello')
  writeFileSync(join(b, 'example.txt'), 'Read only')
  return { base, a, b, rw: mount('work', a, true), ro: mount('reference', b) }
}

test('only configured aliases appear, with the requested access and current file attributes', posix, t => {
  const { rw, ro, b } = fixture(t)
  const [root, stat, files, text, end, missing, protectedRoot] = run([rw, ro], list('/'),
    request('stat', '/work'), list('/reference'), read('/reference/example.txt', 4, 5),
    read('/work/hello.txt', 12, 10), read('/other/hello.txt'), request('rmdir', '/work'))
  assert.deepEqual(root.entries.map(e => [e.name, e.dir, e.writable]),
    [['work', true, true], ['reference', true, false]])
  assert.equal(stat.entry.name, 'work')
  assert.equal(stat.entry.dir, true)
  const [file] = files.entries
  assert.equal(file.name, 'example.txt')
  assert.equal(file.dir, false)
  assert.equal(file.size, 9)
  assert.equal(file.writable, false)
  assert(Math.abs(file.mtime - statSync(join(b, file.name)).mtimeMs / 1000) < 0.01)
  assert.deepEqual(text, { data: b64('only') })
  assert.deepEqual(end, { data: '' })
  assert.deepEqual(missing, { error: 'ENOENT' })
  assert(protectedRoot.error)
})

test('create, positional binary I/O, shrink, move and explicit empty-directory removal', posix, t => {
  const { a, rw } = fixture(t)
  const folder = '/work/notes'
  const file = folder + '/draft.bin'
  const bytes = Buffer.alloc(65536, 213)
  const replies = run([rw], request('mkdir', folder), request('create', file), write(file, bytes),
    read(file, bytes.length), request('create', file), request('truncate', file, { size: 5 }),
    write(file, 'abc', 1), read(file), request('rmdir', folder),
    move(file, '/work/approved.bin'), request('rmdir', folder), request('unlink', '/work/hello.txt'))
  assert.equal(replies[0].entry.dir, true)
  assert.equal(replies[1].entry.size, 0)
  assert.deepEqual(replies[2], { written: bytes.length })
  assert.deepEqual(replies[3], { data: b64(bytes) })
  assert.deepEqual(replies[4], { error: 'EEXIST' })
  assert.equal(replies[5].entry.size, 5)
  assert.deepEqual(replies[6], { written: 3 })
  const expected = Buffer.from([213, 97, 98, 99, 213])
  assert.deepEqual(replies[7], { data: b64(expected) })
  assert.equal(replies[8].error, 'ENOTEMPTY')
  assert.deepEqual(replies.slice(9), [{}, {}, {}])
  assert.deepEqual(readFileSync(join(a, 'approved.bin')), expected)
  assert(!existsSync(join(a, 'notes')))
  assert(!existsSync(join(a, 'hello.txt')))
})

test('read-only by default, including replacements, and never rename between roots', posix, t => {
  const { a, b, rw } = fixture(t)
  const from = '/reference/example.txt'
  const replies = run([{ name: 'reference', path: b }, rw],
    request('create', '/reference/new'), request('mkdir', '/reference/new'),
    request('truncate', from, { size: 0 }), write(from, 'change'), request('unlink', from),
    request('rmdir', '/reference/dir'), move(from, '/reference/moved'), move('/work/hello.txt', from))
  assert(replies.slice(0, -1).every(r => r.error === 'EROFS'))
  assert.equal(replies.at(-1).error, 'EXDEV')
  assert.equal(readFileSync(join(a, 'hello.txt'), 'utf8'), 'Hello')
  assert.equal(readFileSync(join(b, 'example.txt'), 'utf8'), 'Read only')
})

test('Unicode names have a single spelling on the guest across filesystem normalizations', posix, t => {
  const { a, rw } = fixture(t)
  const virtual = 'café.txt'
  writeFileSync(join(a, virtual.normalize('NFD')), 'hello')
  const [files, meta, body, alias] = run([rw], list('/work'), request('stat', '/work/' + virtual),
    read('/work/' + virtual), read('/work/' + virtual.normalize('NFD')))
  assert(files.entries.some(e => e.name === virtual))
  assert.equal(meta.entry.name, virtual)
  assert.equal(body.data, b64('hello'))
  assert(alias.error)
})

test('noncanonical paths, secret names, symlinks, hardlinks and special files stay inaccessible', posix, t => {
  const { rw, a, b, base } = fixture(t)
  const outside = join(b, 'example.txt')
  symlinkSync(outside, join(a, 'link'))
  symlinkSync(b, join(a, 'redirect'))
  linkSync(outside, join(a, 'other'))
  mkdirSync(join(a, '.ssh'))
  for (const name of ['.env', 'credentials.json', 'private.PEM', 'id_ed25519', 'token.txt', 'passwords.csv'])
    writeFileSync(join(a, name), 'hidden')
  const fifo = spawnSync('mkfifo', [join(a, 'pipe')])
  assert.equal(fifo.status, 0)
  const unsafe = ['../beta/example.txt', 'redirect/example.txt', 'redirect', 'link', 'other', 'pipe',
    '.ssh', '.env', 'credentials.json', 'CREDENTIALS.JSON', 'private.PEM', 'id_ed25519', 'token.txt',
    'passwords.csv', '/hello.txt', './hello.txt', 'hello.txt/', 'HELLO.TXT', 'hello.txt\0', 'a\\b', 'a:b']
  const [visible, ...blocked] = run([rw], list('/work'), ...unsafe.map(n => read('/work/' + n)),
    read('work/hello.txt'), read('/WORK/hello.txt'), list('/work/redirect'),
    request('create', '/work/redirect/new'), write('/work/other', 'oops'), write('/work/link', 'oops'),
    move('/work/hello.txt', '/work/redirect/new'), move('/work/hello.txt', '/work/credentials.json'),
    move('/work/hello.txt', '/work/link'), request('unlink', '/work/other'),
    request('truncate', '/work/link', { size: 0 }), request('create', '/work/.hidden'))
  assert.deepEqual(visible.entries.map(e => e.name), ['hello.txt'])
  assert(blocked.every(reply => reply.error))
  assert.equal(readFileSync(outside, 'utf8'), 'Read only')
  assert.equal(readFileSync(join(a, 'hello.txt'), 'utf8'), 'Hello')
  assert(!existsSync(join(b, 'new')))
  assert(!JSON.stringify(blocked).includes(base))
})

test('unsafe, overlapping, stale and ambiguous grants fail before serving requests', posix, t => {
  const { base, a, rw, ro } = fixture(t)
  const nested = join(a, 'child')
  mkdirSync(nested)
  const linked = join(base, 'link')
  symlinkSync(a, linked)
  const bad = [
    [{ name: 'bad', path: '/' }], [{ name: 'bad', path: realpathSync(homedir()) }],
    [{ name: '..', path: a }], [{ name: 'a/b', path: a }], [{ name: 'abc.', path: a }],
    [{ name: 'bad', path: linked }], [{ name: 'bad', path: join(linked, 'child') }],
    [{ ...rw, writable: 'true' }], [{ ...rw, dev: Number(rw.dev) }],
    [rw, { ...ro, name: 'WORK' }], [rw, { ...rw, name: 'second' }],
    [rw, mount('nested', nested)], [mount('nested', nested), rw], Array(17).fill(rw)
  ]
  for (const config of bad) assert(run(config).error)
  renameSync(a, join(base, 'old'))
  mkdirSync(a)
  assert.equal(run([rw]).error, 'ESTALE')
})

test('bad arguments and too-long frames are rejected without corrupting the next request', posix, t => {
  const { a, rw } = fixture(t)
  const path = '/work/hello.txt'
  const results = run([rw], read(path, 65537), read(path, -1), read(path, 2, true),
    request('write', path, { offset: 0, data: 'bad==' }), write(path, Buffer.alloc(65537)),
    request('truncate', path, { size: -1 }), request('copy', path), '{bad json',
    '{"op":"stat","op":"list","path":"/"}', 'x'.repeat(512 * 1024), read(path))
  assert.deepEqual(results.pop(), { data: b64('Hello') })
  assert.equal(results.pop().error, 'E2BIG')
  assert(results.every(r => r.error === 'EINVAL'))
  assert.equal(readFileSync(join(a, 'hello.txt'), 'utf8'), 'Hello')
})
