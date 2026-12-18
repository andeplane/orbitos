// Run after deploy/pages/build.py --launcher-only and npm ci in deploy/connect.
// Real SW, lock arbitration, SDK workers and Wisp server. Replace only the disk
// with a diskless UEFI boot and the CLI's Pages redirect with local test data.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import {extname} from 'node:path'
import {chromium} from 'playwright-core'
import {bridge} from '../connect/wisp.mjs'

const {WebSocketServer} = createRequire(new URL('../connect/package.json', import.meta.url))('ws')
const site = new URL('../../site/', import.meta.url)
const secret = () => randomBytes(32).toString('base64url')
const code = secret(), password = secret()
const sockets = new WebSocketServer({noServer:true, maxPayload:65536, perMessageDeflate:false})
const sdk = 'sdk/packages/sdk/src/index.js'
let origin, browser, requests = 0, machines = 0, redeemed = false
const server = createServer(async (req, res) => {
  const deny = () => res.writeHead(403).end()
  if ('http://' + req.headers.host !== origin) return deny()
  if (req.url === '/orbitos/v1/pair' && req.method === 'POST') {
    if (redeemed || req.headers.origin !== origin || req.headers['x-orbit-pair'] !== code) return deny()
    redeemed = true
    return res.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify({password}))
  }
  const page = new URL(req.url, origin)
  if (!page.pathname.startsWith('/orbitos/') || req.method !== 'GET') return deny()
  const file = page.pathname.slice('/orbitos/'.length) || 'index.html'
  if (!/^[\w.\/-]+$/.test(file) || file.includes('..')) return deny()
  const headers = {'Cache-Control':'no-store', 'Content-Type':({
    '.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript',
    '.json':'application/json','.svg':'image/svg+xml','.wasm':'application/wasm'
  })[extname(file)] || 'application/octet-stream'}
  if (file === 'disk.json') {
    const artifact = {sha256:'a'.repeat(64),bytes:1}
    return res.writeHead(200,headers).end(JSON.stringify({
      parts:[artifact],desktop:6,hostfs:1,workspace:artifact,update:artifact
    }))
  }
  if (file === sdk) {
    machines++
    return res.writeHead(200, headers).end(`
      import {createMachine as original} from './original.js'
      export * from './original.js'
      export async function createMachine(options) {
        window.guest = await original({...options, disks:[], cpus:1, memoryMib:256})
        return window.guest
      }
    `)
  }
  const path = file === 'sdk/packages/sdk/src/original.js' ? sdk : file
  const bytes = await readFile(new URL(path, site)).catch(() => null)
  if (bytes) return res.writeHead(200,headers).end(bytes)
  res.writeHead(404).end()
})
server.on('upgrade', (req, socket, head) => {
  requests++
  if (!redeemed || req.headers.origin !== origin || 'http://' + req.headers.host !== origin ||
      req.url !== '/orbitos/v1/' || req.headers['sec-websocket-protocol'] !== 'wisp-v2' ||
      requests !== 1) return socket.destroy()
  sockets.handleUpgrade(req,socket,head,ws => bridge(ws,password))
})
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
const port = server.address().port
origin = 'http://127.0.0.1:' + port
const base = origin + '/orbitos/'
try {
  browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'})
  const context = await browser.newContext()
  const desktop = await context.newPage()
  await desktop.goto(base + '#settings')
  await desktop.waitForSelector('#storage[open]',{state:'attached'})
  assert(await desktop.evaluate(() => crossOriginIsolated))
  // Simulate an up-to-date saved disk.
  await desktop.evaluate(async () => {
    const directory = 'orbit-pages-' + crypto.randomUUID()
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory,{create:true})
    await dir.getFileHandle('base.qcow2',{create:true})
    await dir.getFileHandle('disk.qcow2',{create:true})
    localStorage.setItem('orbitos.pages.v1',JSON.stringify({version:1,arch:'amd64',directory,uuid:crypto.randomUUID(),desktop:6,release:'a'.repeat(64)}))
  })
  await desktop.goto(base + '?test')
  await desktop.waitForFunction(() => window.guest?.state === 'running' && window.guest?.relay?.state === 'connecting')
  assert.equal(requests, 0)
  assert.equal(redeemed, false)
  const incoming = await context.newPage()
  await incoming.goto(base + '#connect=' + port + '.' + code).catch(() => { throw Error('Connector navigation failed') })
  await desktop.waitForFunction(() => window.guest.relay?.state === 'connected', null, {timeout:25000})
    .catch(async () => {
      const text = incoming.isClosed() ? '' : await incoming.locator('#error').textContent()
      throw Error('No live net worker connection. ' + text.replaceAll(code,'[redacted]').replaceAll(password,'[redacted]'))
    })
  assert.equal(await desktop.evaluate(() => window.guest.relay.version),2)
  assert.equal(machines, 1)
  assert.equal(requests, 1)
  assert(redeemed)
  for (const page of [desktop,incoming]) {
    if (page.isClosed()) continue
    assert(await page.evaluate(([code,password]) => {
      const visible = location.href + JSON.stringify(localStorage) + JSON.stringify(sessionStorage) + document.body.innerText
      return !location.hash && !visible.includes(code) && !visible.includes(password)
    }, [code,password]))
  }
  for (const socket of sockets.clients) socket.terminate()
  await desktop.waitForFunction(() => window.guest.relay?.state === 'lost' || window.guest.relay?.state === 'connecting')
  await desktop.evaluate(() => window.guest.stop())
  await desktop.waitForFunction(() => window.guest.state === 'stopped')
  console.log('PASS one existing VM, private live pairing, SDK Wisp v2, clean URL and storage, disconnect')
} finally {
  await browser?.close()
  for (const socket of sockets.clients) socket.terminate()
  sockets.close()
  server.close()
  server.closeAllConnections()
}
