// Run from the project root with playwright-core and a Chromium browser.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const server = createServer(async (req, res) => {
  if (req.url === '/') return res.end('<!doctype html><title>Guest integration</title>')
  if (!/^\/web\/linux\/(guest\.js|vendor\/[\w.-]+\.(mjs|bin|wasm))$/.test(req.url)) {
    res.writeHead(404)
    return res.end()
  }
  try {
    const data = await readFile('.' + req.url)
    const type = req.url.endsWith('js') ? 'text/javascript' : 'application/octet-stream'
    res.writeHead(200, { 'Content-Type': type })
    res.end(data)
  } catch {
    res.writeHead(404)
    res.end()
  }
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
let browser
try {
  const origin = 'http://127.0.0.1:' + server.address().port
  browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH || undefined })
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', req => {
    if (new URL(req.url()).origin !== origin) errors.push('External request ' + req.url())
  })
  page.on('console', msg => console.log(msg.text()))
  await page.goto(origin)
  await page.evaluate(async () => {
    const { boot } = await import('/web/linux/guest.js')
    const start = performance.now()
    globalThis.guest = await boot({
      timeoutMs: 5000,
      onStatus: message => console.log(Math.round(performance.now() - start), message),
      onOutput: text => console.log(text.trim()),
      async onRequest({ name, args }) {
        if (name === 'test.error') throw new Error('Denied by host')
        if (name === 'test.reentrant') return guest.run('echo nested')
        if (name === 'test.read') return guest.readFile(args.path)
        return { name, args }
      },
    })
  })
  // Cut off even the static file server once the kernel is in memory.
  await page.context().setOffline(true)
  const run = command => page.evaluate(cmd => guest.run(cmd), command)
  const read = path => page.evaluate(p => guest.readFile(p), path)
  const write = (path, data) => page.evaluate(([p, d]) => guest.writeFile(p, d), [path, data])
  const kernel = (await run('uname -a')).trim()
  console.log(kernel)
  assert.match(kernel, /^Linux orbit 5\.6\.15 .* i686 GNU\/Linux$/)
  assert.equal(await run('id -u; pwd'), '0\n/orbit\n')
  assert.match(await run('busybox | head -1'), /BusyBox v1\.31\.1/)
  assert.match(await run('cat /proc/mounts'), /host9p \/mnt 9p /)
  assert.equal(await run('echo ok | tr a-z A-Z'), 'OK\n')
  assert.equal(await run('true'), '')
  assert.equal(await run('cd /tmp'), '')
  assert.equal(await run('pwd; cd /orbit'), '/tmp\n')
  await assert.rejects(run('echo bad >&2; exit 8'), /bad/)
  assert.deepEqual(await Promise.all([run('echo A'), run('echo B')]), ['A\n', 'B\n'])

  const path = '/orbit/note.txt'
  const text = "Ø 🌍\n'$(echo hello)'\n".repeat(512)
  await write(path, text)
  assert.equal(await run('cat note.txt'), text)
  await write(path, 'Kort')
  assert.equal(await run('cat note.txt; echo en >> note.txt'), 'Kort')
  assert.equal(await read(path), 'Korten\n')
  await write(path, '')
  assert.equal(await read(path), '')
  await assert.rejects(read('/orbit/../tmp/a'), /filename/)
  await assert.rejects(read('/orbit/no-file'), /Missing/)
  await assert.rejects(write('/tmp/a', ''), /filename/)

  assert.deepEqual(JSON.parse(await run('orbit object.list')), { name: 'object.list', args: {} })
  const args = { title: 'Jord 🌍', body: text.slice(0, 5) + '$(touch /tmp/unwanted)' }
  const result = await run(`orbit object.create '${JSON.stringify(args, null, 2)}'`)
  assert.deepEqual(JSON.parse(result), { name: 'object.create', args })
  assert.equal(await run('test ! -e /tmp/unwanted'), '')
  await write(path, text)
  assert.equal(JSON.parse(await run(`orbit test.read '{"path":"/orbit/note.txt"}'`)), text)
  await assert.rejects(run('orbit test.error'), /Denied by host/)
  await assert.rejects(run('orbit test.reentrant'), /another shell/)
  await assert.rejects(run("orbit object.list '[]'"), /JSON object/)
  await assert.rejects(run('sleep 20'), /timed out/)
  await assert.rejects(run('echo late'), /timed out/)
  assert.deepEqual(errors, [])
  console.log('Offline Linux, 9p, JSON bridge, error handling and timeout passed')
} finally {
  await browser?.close()
  server.close()
}
