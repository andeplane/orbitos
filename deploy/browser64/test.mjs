import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { serve } from './server.mjs'

let app
before(async () => { app = await serve(0) })
after(() => {
  app.server.closeAllConnections()
  app.server.close()
})

test('Only the loopback address serves an isolated document', async () => {
  assert.equal(app.server.address().address, '127.0.0.1')
  const response = await fetch(app.url)
  assert.equal(response.headers.get('cross-origin-opener-policy'), 'same-origin')
  assert.equal(response.headers.get('cross-origin-embedder-policy'), 'require-corp')
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin')
  assert.equal(response.headers.get('x-frame-options'), 'DENY')
  const html = await response.text()
  assert.match(html, /Start a 64-bit machine/)
  assert.match(html, /Ctrl \+ Alt \+ M/)
  assert.match(html, /<dialog id="vm-controls" aria-labelledby="controls-title">[\s\S]*id="signin"[\s\S]*id="progress"[\s\S]*<\/dialog>/)
  const badHostStatus = await new Promise((resolve, reject) => {
    request(app.url, { headers: { host: 'example.com' } }, result => {
      result.resume()
      resolve(result.statusCode)
    }).on('error', reject).end()
  })
  assert.equal(badHostStatus, 403)
})

test('No arbitrary local files or uploads', async () => {
  for (const path of ['/seed.iso', '/package.json', '/server.mjs', '/sdk/modules/%2e%2e/%2e%2e/.env', '/sdk/packages/.git/HEAD']) {
    assert.equal((await fetch(app.url + path)).status, 404, path)
  }
  assert.equal((await fetch(app.url, {method:'POST'})).status, 405)
})

test('Firmware runtime and both full-machine families are installed locally', async () => {
  for (const script of ['/app.mjs', '/login.mjs', '/fullscreen.js', '/assist.js', '/keyboard.js', '/xterm.js', '/sdk/packages/sdk/src/index.js']) {
    const res = await fetch(app.url + script, {method:'HEAD'})
    assert.equal(res.headers.get('content-type'), 'text/javascript', script)
  }
  const base = app.url + '/sdk/modules/'
  const kinds = await (await fetch(base + 'machines.json')).json()
  for (const kind of ['x86_64-q35', 'aarch64-virt']) {
    assert(kinds.includes(kind))
    const wasm = await fetch(base + kind + '/tidemark.wasm', {method:'HEAD'})
    assert.equal(wasm.headers.get('content-type'), 'application/wasm')
    assert(Number(wasm.headers.get('content-length')) > 100000)
  }
})
