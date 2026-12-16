#!/usr/bin/env node
// Local owner interface for Orbit. The guest sees the same memory-backed
// /orbit projection as in the desktop, never a path on the host filesystem.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { parseArgs } from 'node:util'
import { createCore } from '../web/core.mjs'
import { createSystem } from '../web/runtime.mjs'
import { seed } from '../web/seed.mjs'

const usage = `node tools/headless.mjs --workspace FILE.json COMMAND [JSON|-]
node tools/headless.mjs --workspace FILE.json --stdio

New files start with the example workspace. A dash reads JSON from stdin.
Use system.describe to list commands. In --stdio mode, send one JSON object
per line with name, optional args and optional request id. EOF stops Linux.`

// Reserve stdout for the JSON protocol, including during emulator startup.
console.log = console.error
function emit(value) {
  return new Promise((done, fail) => {
    process.stdout.write(JSON.stringify(value) + '\n', err => err ? fail(err) : done())
  })
}

async function bootLinux(options) {
  const { boot } = await import('../web/linux/guest.js')
  const urls = {}
  try {
    for (const name of ['seabios.bin', 'vgabios.bin', 'linux.bin', 'v86.wasm', 'v86-fallback.wasm']) {
      const data = await readFile(new URL('../web/linux/vendor/' + name, import.meta.url))
      urls[name] = URL.createObjectURL(new Blob([data]))
    }
    globalThis.ORBIT_ASSETS = urls
    return await boot(options)
  } finally {
    delete globalThis.ORBIT_ASSETS
    for (const url of Object.values(urls)) URL.revokeObjectURL(url)
  }
}

function fileStore(path) {
  const lock = path + '.lock'
  const load = () => JSON.parse(readFileSync(path, 'utf8'))

  // Hold the lock for the revision check and atomic replacement only. A
  // second worker is never allowed to publish work based on stale state.
  function publish(snapshot, previousRevision) {
    try { mkdirSync(lock, { mode: 0o700 }) }
    catch (err) {
      if (err.code === 'EEXIST') throw new Error('Workspace is locked. Check ' + lock)
      throw err
    }
    try {
      let current
      try { current = load() }
      catch (err) { if (err.code !== 'ENOENT') throw err }
      if (previousRevision === undefined && current !== undefined) return current
      if (previousRevision !== undefined && (!current || (current.revision ?? 0) !== previousRevision ||
          snapshot.revision <= previousRevision)) {
        const err = new Error('Revision conflict. Refresh and retry.')
        err.name = 'ConflictError'
        throw err
      }
      const tmp = path + '.' + randomUUID() + '.tmp'
      try {
        writeFileSync(tmp, JSON.stringify(snapshot) + '\n', {
          mode: 0o600, flag: 'wx', flush: true,
        })
        renameSync(tmp, path)
      } catch (err) {
        if (err.code !== 'EEXIST') {
          try { unlinkSync(tmp) } catch {}
        }
        throw err
      }
      return snapshot
    } finally {
      rmdirSync(lock)
    }
  }

  let snapshot
  try { snapshot = load() }
  catch (err) {
    if (err.code !== 'ENOENT') throw err
    snapshot = publish(createCore(seed).state)
  }
  return { mode: 'JSON file', snapshot, load, save: publish }
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    workspace: { type: 'string' }, stdio: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
  } })
  if (values.help) return process.stdout.write(usage + '\n')
  if (!values.workspace || (values.stdio ? positionals.length : ![1, 2].includes(positionals.length))) {
    throw new Error(usage)
  }
  const system = createSystem({
    store: fileStore(resolve(values.workspace)), boot: bootLinux,
    notify: (event, message) => { if (event === 'mirror.failed') console.error(event, message) },
  })
  async function run(name, args) {
    if (typeof name !== 'string' || !name) throw new Error('Expected command name')
    if (name === 'system.status' && system.status.linux === 'starting') {
      await system.start().catch(() => {}) // system.status includes the boot error
    }
    return system.run(name, args)
  }
  try {
    if (!values.stdio) {
      const [name, input = '{}'] = positionals
      let args = JSON.parse(input === '-' ? readFileSync(0, 'utf8') : input)
      if (name === 'snapshot.import' && args?.version !== undefined) args = { snapshot: args }
      await emit(await run(name, args))
      return
    }
    for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
      if (!line.trim()) continue
      let id, reply
      try {
        const request = JSON.parse(line)
        id = request?.id
        reply = { id, value: await run(request?.name, request?.args) }
      } catch (err) { reply = { id, error: err.message } }
      await emit(reply)
    }
  } finally {
    system.stop()
  }
}

main().catch(err => {
  console.error(JSON.stringify({ error: err.message }))
  process.exitCode = 1
})
