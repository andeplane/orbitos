import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { shareFolders } from './mounts.mjs'
import { bridge } from './wisp.mjs'

const site = 'https://andeplane.github.io/orbitos/'
const origin = new URL(site).origin
const secret = () => randomBytes(32).toString('base64url')

// The local URL can be printed and reopened. It never identifies a Wisp session.
// Issue a single-use pairing code only for direct, top-level browser navigation.
export async function start({mounts=[]}={}) {
  const share = shareFolders(mounts)
  const launchPath = share ? '/'+secret() : '/'
  let code, expires, password, host
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 65536, perMessageDeflate: false })
  const server = createServer({ requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
    const h = req.headers
    const end = status => res.writeHead(status).end()
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'")
    if (h.host !== host) return end(403)
    if (req.url === launchPath && req.method === 'GET') {
      if (h['sec-fetch-mode'] !== 'navigate' || h['sec-fetch-dest'] !== 'document' ||
          h['sec-fetch-site'] !== 'none' || h.origin) return end(403)
      code = secret()
      expires = Date.now() + 120000
      res.setHeader('Location', site + (share?'#mount=':'#connect=') + server.address().port + '.' + code)
      return end(302)
    }
    if (req.url !== '/orbitos/v1/pair' || h.origin !== origin) return end(403)
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Access-Control-Allow-Methods', 'POST')
    res.setHeader('Access-Control-Allow-Headers', 'X-Orbit-Pair')
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
    if (req.method === 'OPTIONS') return end(204)
    if (req.method !== 'POST' || !code || code !== h['x-orbit-pair'] || Date.now() >= expires) return end(403)
    code = undefined
    if (sockets.clients.size) return end(409)
    password = secret()
    res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({password}))
  })
  server.maxConnections = 16
  server.on('upgrade', (req, socket, head) => {
    const h = req.headers
    if (!password || h.host !== host || h.origin !== origin || req.url !== '/orbitos/v1/' ||
        h['sec-websocket-protocol'] !== 'wisp-v2' || sockets.clients.size >= 3) {
      socket.destroy()
      return
    }
    sockets.handleUpgrade(req, socket, head, ws => bridge(ws, password, share))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  host = '127.0.0.1:' + server.address().port
  return {
    url: 'http://' + host + launchPath,
    close() {
      for (const ws of sockets.clients) ws.terminate()
      sockets.close()
      server.close()
      server.closeAllConnections()
    }
  }
}
