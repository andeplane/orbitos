// .orbitvm v1 is a streaming container. ORBITVM1, uint32 big-endian JSON
// length, UTF-8 manifest, SHA-256(manifest), then file chunks in manifest
// order. Every chunk is followed by SHA-256(previous hash || SHA-256(chunk)).
// Checksums detect corruption, not who created a backup. The caller holds the
// stopped machine's Web Lock and publishes a restored record only on success.
const encoder = new TextEncoder()
const magic = encoder.encode('ORBITVM1')
const headerSize = magic.length + 4
const chunkSize = 4 * 1024 ** 2
const digestSize = 32
const maxManifest = 256 * 1024
const maxFiles = 512
const maxDepth = 12
const maxBytes = 256 * 1024 ** 3
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const prefix = 'orbit-pages-'
const control = /[\u0000-\u001f\u007f]/u

function requireValid(condition, message) {
  if (!condition) throw new Error(message)
}

function metadata(record) {
  requireValid(record?.version === 1 && record.arch === 'amd64', 'Unsupported OrbitOS machine version or architecture.')
  const { uuid, directory, name, version, arch } = record
  requireValid(typeof uuid === 'string' && uuidPattern.test(uuid), 'Invalid machine UUID.')
  requireValid(typeof directory === 'string' && directory.startsWith(prefix) &&
    uuidPattern.test(directory.slice(prefix.length)), 'Invalid machine directory.')
  requireValid(typeof name === 'string' && name.trim() && name.length <= 255 && !control.test(name),
    'Invalid machine name.')
  // Never import application preferences, credentials or an arbitrary URL.
  return { uuid, directory, name, version, arch, ...(record.hostfs===true ? {hostfs:true,workspace:true} : {}),
    ...(Number.isSafeInteger(record.desktop) && record.desktop>=2 ? {desktop:record.desktop} : {}),
    ...(typeof record.release==='string' && /^[a-f0-9]{64}$/.test(record.release) ? {release:record.release} : {}) }
}

function validSegment(name) {
  return name && name !== '.' && name !== '..' && !control.test(name) &&
    !name.includes('/') && !name.includes('\\') && encoder.encode(name).length <= 255
}

function inspect(files) {
  requireValid(Array.isArray(files) && files.length > 0 && files.length <= maxFiles, 'Invalid backup file count.')
  const names = new Set()
  let total = 0, chunks = 0
  for (const file of files) {
    requireValid(typeof file?.path === 'string' && file.path.length <= 1024, 'Invalid backup path.')
    const segments = file.path.split('/')
    requireValid(segments.length <= maxDepth && segments.every(validSegment), 'Unsafe backup path.')
    requireValid(!names.has(file.path), 'Duplicate backup file.')
    names.add(file.path)
    requireValid(Number.isSafeInteger(file.size) && file.size >= 0 && file.size <= maxBytes - total,
      'Invalid or excessive disk length.')
    total += file.size
    chunks += Math.ceil(file.size / chunkSize)
  }
  for (const path of names) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      requireValid(!names.has(parts.slice(0, i).join('/')), 'Conflicting backup paths.')
    }
  }
  requireValid(files.some(file => file.path === 'base.qcow2' && file.size >= 32),
    'The machine needs a standalone base.qcow2 disk.')
  return { total, chunks }
}

async function collect(directory, files, parts = []) {
  for await (const [name, handle] of directory.entries()) {
    requireValid(validSegment(name) && parts.length < maxDepth, 'Invalid machine file path.')
    const next = [...parts, name]
    if (handle.kind === 'directory') await collect(handle, files, next)
    else {
      requireValid(files.length < maxFiles, 'Too many files in this machine.')
      const file = await handle.getFile()
      files.push({ path: next.join('/'), size: file.size, file })
    }
  }
}

async function read(file, offset, length) {
  const bytes = new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())
  requireValid(bytes.length === length, 'Unexpected end of file. The backup or source disk is incomplete.')
  return bytes
}

function same(bytes, other) {
  return bytes.length === other.length && bytes.every((value, index) => value === other[index])
}

async function hash(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
}

async function chain(previous, bytes) {
  const pair = new Uint8Array(2 * digestSize)
  pair.set(previous)
  pair.set(await hash(bytes), digestSize)
  return hash(pair)
}

function checkImage(path, bytes) {
  if (path !== 'base.qcow2') return
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  requireValid(header.getUint32(0) === 0x514649fb && header.getBigUint64(8) === 0n,
    'The base disk must be a standalone QCOW2 image.')
}

async function writeFile(handle, fill) {
  const stream = await handle.createWritable()
  try {
    await fill(stream)
    await stream.close()
  } catch (error) {
    try { await stream.abort() } catch { /* Failed streams may already be closed. */ }
    throw error
  }
}

export async function exportDisk(record, onProgress = () => {}) {
  const machine = metadata(record)
  requireValid(typeof globalThis.showSaveFilePicker === 'function', 'Use a desktop browser with file saving enabled.')
  // Open the picker synchronously with the click, before any OPFS operations.
  const destination = await globalThis.showSaveFilePicker({
    suggestedName: 'OrbitOS-' + machine.uuid.slice(0, 8) + '.orbitvm',
    types: [{ description: 'OrbitOS machine backup', accept: { 'application/octet-stream': ['.orbitvm'] } }],
  })
  const root = await navigator.storage.getDirectory()
  const directory = await root.getDirectoryHandle(machine.directory)
  const files = []
  await collect(directory, files)
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const { total } = inspect(files)
  const manifest = encoder.encode(JSON.stringify({
    machine,
    files: files.map(({ path, size }) => ({ path, size })),
  }))
  requireValid(manifest.length <= maxManifest, 'Machine file list is too large.')
  const header = new Uint8Array(headerSize)
  header.set(magic)
  new DataView(header.buffer).setUint32(magic.length, manifest.length)
  let previous = await hash(manifest)
  let done = 0
  onProgress(0, total)
  await writeFile(destination, async stream => {
    await stream.write(header)
    await stream.write(manifest)
    await stream.write(previous)
    for (const { file, path, size } of files) {
      for (let offset = 0; offset < size; offset += chunkSize) {
        const bytes = await read(file, offset, Math.min(chunkSize, size - offset))
        if (offset === 0) checkImage(path, bytes)
        previous = await chain(previous, bytes)
        await stream.write(bytes)
        await stream.write(previous)
        done += bytes.length
        if (done < total) onProgress(done, total)
      }
    }
  })
  onProgress(total, total)
}

export async function freshDirectory(root) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const name = prefix + crypto.randomUUID()
    try {
      await root.getDirectoryHandle(name)
    } catch (error) {
      if (error.name === 'TypeMismatchError') continue
      if (error.name !== 'NotFoundError') throw error
      return { name, directory: await root.getDirectoryHandle(name, { create: true }) }
    }
  }
  throw new Error('Could not allocate an unused machine directory.')
}

async function restoreFile(directory, path) {
  const parts = path.split('/')
  const name = parts.pop()
  for (const part of parts) directory = await directory.getDirectoryHandle(part, { create: true })
  return directory.getFileHandle(name, { create: true })
}

export async function restoreDisk(file, onProgress = () => {}) {
  requireValid(file instanceof Blob && Number.isSafeInteger(file.size) && file.size >= headerSize,
    'Choose an OrbitOS machine backup.')
  const header = await read(file, 0, headerSize)
  requireValid(same(header.subarray(0, magic.length), magic), 'Not an OrbitOS v1 machine backup.')
  const length = new DataView(header.buffer).getUint32(magic.length)
  requireValid(length > 0 && length <= maxManifest && headerSize + length + digestSize <= file.size,
    'Invalid backup manifest length.')
  const manifest = await read(file, headerSize, length)
  let previous = await hash(manifest)
  requireValid(same(previous, await read(file, headerSize + length, digestSize)), 'Backup manifest checksum failed.')
  const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifest))
  const machine = metadata(parsed?.machine)
  const files = parsed.files
  const { total, chunks } = inspect(files)
  let offset = headerSize + length + digestSize
  requireValid(file.size === offset + total + chunks * digestSize, 'Backup length does not match the file list.')

  const root = await navigator.storage.getDirectory()
  onProgress(0, total)
  const { name, directory } = await freshDirectory(root)
  let done = 0
  try {
    for (const { path, size } of files) {
      const handle = await restoreFile(directory, path)
      await writeFile(handle, async stream => {
        for (let start = 0; start < size; start += chunkSize) {
          const count = Math.min(chunkSize, size - start)
          const frame = await read(file, offset, count + digestSize)
          const bytes = frame.subarray(0, count)
          previous = await chain(previous, bytes)
          requireValid(same(previous, frame.subarray(count)), 'Disk checksum failed. The backup is damaged.')
          if (start === 0) checkImage(path, bytes)
          await stream.write(bytes)
          offset += frame.length
          done += count
          if (done < total) onProgress(done, total)
        }
      })
      requireValid((await handle.getFile()).size === size, 'Restored file length does not match the backup.')
    }
    onProgress(total, total)
    return { ...machine, directory: name }
  } catch (error) {
    // Only the freshly allocated directory is eligible for cleanup.
    try { await root.removeEntry(name, { recursive: true }) }
    catch (cleanup) {
      if (cleanup.name !== 'NotFoundError') {
        throw new AggregateError([error, cleanup], 'Restore failed and could not remove incomplete directory ' + name)
      }
    }
    throw error
  }
}
