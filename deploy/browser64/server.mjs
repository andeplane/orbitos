import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { pathToFileURL } from 'node:url'

const sdkView = '/sdk/packages/io/display/src/view.js'
// Keep this guard in sync with the Pages build. The adapter uses the SDK's
// framebuffer layout and must be reviewed when Tidemark changes its reader.
const viewDigest = '8b0d14dbba3c2d7e40c198f5d11977c7ac2c6d0908925f40b13f9b997bbbf9a7'

const assets = new Map([
  ['/', 'index.html'],
  ['/app.mjs', 'app.mjs'],
  ['/login.mjs', 'login.mjs'],
  ['/fullscreen.js', '../pages/fullscreen.js'],
  ['/assist.js', '../pages/assist.js'],
  ['/assist.css', '../pages/assist.css'],
  ['/keyboard.js', '../pages/keyboard.js'],
  ['/style.css', 'style.css'],
  ['/xterm.js', 'node_modules/@xterm/xterm/lib/xterm.js'],
  ['/xterm.css', 'node_modules/@xterm/xterm/css/xterm.css']
])
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.wasm': 'application/wasm'
}

export function serve(port = 8871, { directory, arch = 'amd64', relay = false } = {}) {
  if (!['amd64', 'arm64'].includes(arch)) throw new Error('Choose amd64 or arm64')
  const original = new URL('node_modules/@tidemarksh' + sdkView, import.meta.url)
  if (createHash('sha256').update(readFileSync(original)).digest('hex') !== viewDigest)
    throw new Error('Review OrbitOS display adapter for changed Tidemark SDK')
  const diskName = 'debian-13-generic-' + arch + '.qcow2'
  const media = directory ? new Map([
    ['/media/disk', join(directory, diskName)],
    ['/media/seed', join(directory, 'seed.iso')]
  ]) : new Map()
  const server = createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-cache')
    const end = code => res.writeHead(code).end()
    if (req.headers.host !== '127.0.0.1:' + server.address().port) return end(403)
    if (!['GET','HEAD'].includes(req.method)) return end(405)
    const path = req.url.split('?')[0]
    if (path === '/machine.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ preset: Boolean(directory), arch, diskName, relay }))
    }
    if (media.has(path) && req.headers['sec-fetch-site'] !== 'same-origin') return end(403)
    let file = assets.get(path)
    if (/^\/sdk\/(modules|packages)\/[\w./-]+$/.test(path) &&
        !path.split('/').some(part => part.startsWith('.'))) {
      file = path === sdkView ? 'screen.js' : 'node_modules/@tidemarksh' + path
    }
    if (!file && !media.has(path)) return end(404)
    const url = media.has(path) ? pathToFileURL(media.get(path)) : new URL(file, import.meta.url)
    const info = await stat(url).catch(() => null)
    if (!info?.isFile()) return end(404)
    res.setHeader('Content-Type', mime[extname(file ?? '')] ?? 'application/octet-stream')
    res.setHeader('Content-Length', info.size)
    if (req.method === 'HEAD') return end(200)
    const stream = createReadStream(url)
    stream.on('error', () => res.destroy())
    res.on('close', () => stream.destroy())
    stream.pipe(res)
  })
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve({ server, url: 'http://127.0.0.1:' + server.address().port }))
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { url } = await serve(Number(process.env.PORT ?? 8871), {
    directory: process.env.ORBIT_BROWSER_DIR,
    arch: process.env.ORBIT_BROWSER_ARCH,
    relay: process.env.ORBIT_BROWSER_RELAY === '1'
  })
  console.log('Open ' + url + ' in a desktop browser. Ctrl+C stops the local file server.')
}
