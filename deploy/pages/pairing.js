// The foreground tab redeems the single-use #connect code so Chrome can ask
// for local network access there. The service worker brokers an empty port.
// Credentials travel only on that port, then via Tidemark's private net port.
const diskLock = 'orbitos.pages.v1'
const request = 'orbitos.pair.v1'
const challenge = request + '.challenge'
const activate = request + '.activate'
const cancel = request + '.cancel'
const unavailable = 'Wait for your OrbitOS desktop to start, then reopen the local link from Terminal. Older tabs need one restart to enable live connection.'
const interrupted = 'Could not connect to the running desktop. Keep Terminal open and reopen the local link.'
const loopback = /^ws:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/orbitos\/v1\/$/

function valid(net) {
  const port = typeof net?.relay === 'string' && loopback.exec(net.relay)?.[1]
  return port >= 1024 && port <= 65535 && net.user === 'orbit' &&
    typeof net.password === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(net.password)
}

function receive(port, ms, message = interrupted) {
  return new Promise((resolve, reject) => {
    const finish = event => {
      clearTimeout(timer)
      port.onmessage = port.onmessageerror = null
      if (event?.type === 'message') resolve(event)
      else reject(Error(message))
    }
    const timer = setTimeout(finish, ms)
    port.onmessage = port.onmessageerror = finish
  })
}

// Service worker. Only top-level launcher windows in our own registration
// are eligible. Check lock ownership using a fresh per-window challenge.
// This also handles browsers whose Web Locks and Clients IDs differ.
function launcher(client) {
  if (client?.type !== 'window' || client.frameType !== 'top-level') return false
  const url = new URL(client.url)
  const path = url.origin + url.pathname
  return path === self.registration.scope || path === self.registration.scope + 'index.html'
}

async function proveOwner(client) {
  const nonce = crypto.randomUUID()
  const {port1, port2} = new MessageChannel()
  try {
    client.postMessage({type:challenge, nonce}, [port2])
    if ((await receive(port1, 4000)).data !== 'proof') throw Error(unavailable)
    const {held} = await navigator.locks.query()
    const holder = name => held.find(lock => lock.mode === 'exclusive' && lock.name === name)?.clientId
    const owner = holder(diskLock)
    if (!owner || holder(challenge + nonce) !== owner) throw Error(unavailable)
    return port1
  } catch (error) {
    port1.postMessage('denied')
    port1.close()
    throw error
  }
}

export function routePairing(event) {
  if (event.data?.type !== request || event.ports.length !== 1) return
  const [port] = event.ports
  event.waitUntil((async () => {
    try {
      if (event.origin !== self.location.origin || !launcher(event.source)) throw Error(unavailable)
      const pages = await self.clients.matchAll({type:'window'})
      const candidates = pages.filter(client => client.id !== event.source.id && launcher(client))
      const owner = await Promise.any(candidates.map(proveOwner))
      owner.postMessage('offer', [port])
      owner.close()
    } catch {
      port.postMessage('unavailable')
      port.close()
    }
  })())
}

// Connector tab, called only for a #connect link which could not acquire the
// disk lock. Never spend a code on a second boot, an old tab, or a busy VM.
export async function sendPairing(network) {
  const controller = navigator.serviceWorker.controller
  if (!controller || window.top !== window) throw Error(unavailable)
  const {port1, port2} = new MessageChannel()
  try {
    controller.postMessage({type:request}, [port2])
    const {data} = await receive(port1, 7000, unavailable)
    if (data === 'busy') throw Error('Your open OrbitOS desktop already has a connector. Stop the previous command in Terminal to switch connections.')
    if (data !== 'ready') throw Error(unavailable)
    const net = await network()
    if (!valid(net)) throw Error(interrupted)
    const {relay, user, password} = net
    port1.postMessage({relay, user, password})
    if ((await receive(port1, 20000)).data !== 'connected') throw Error(interrupted)
  } catch (error) {
    port1.postMessage('cancel')
    throw error
  } finally {
    port1.close()
  }
}

// Desktop tab. Only install while holding the disk lock for an unpaired VM.
// No background sockets, broadcasts, credentials in storage or disk changes.
export function listenForPairing(guest, linked, lost = () => {}) {
  let pending, connecting, attached = false, disposed = false
  const reply = status => {
    clearTimeout(connecting)
    connecting = undefined
    pending?.postMessage(status)
    pending?.close()
    pending = undefined
  }
  const disconnect = () => {
    if (!attached) return
    attached = false
    reply('failed')
    lost()
  }
  const off = guest.on('relay', link => {
    if (!attached) return
    if (link?.state === 'connected' && link.version === 2) reply('connected')
    if (link?.state === 'lost' || link?.state === 'refused') disconnect()
  })
  async function offer(port) {
    const portal = guest.running?.portal?.port
    if (disposed || !portal || attached || pending) {
      port.postMessage(attached || pending ? 'busy' : 'unavailable')
      port.close()
      return
    }
    pending = port
    try {
      port.postMessage('ready')
      const {data:net} = await receive(port, 100000)
      if (disposed || pending !== port || !valid(net)) throw Error(interrupted)
      attached = true
      linked(net)
      portal.postMessage({op:activate, net})
      connecting = setTimeout(() => {
        portal.postMessage({op:cancel})
        disconnect()
      }, 15000)
    } catch {
      if (pending === port) {
        if (attached) disconnect()
        else reply('failed')
      }
    }
  }
  const message = event => {
    if (event.source !== navigator.serviceWorker.controller || event.origin !== location.origin ||
        event.data?.type !== challenge || event.ports.length !== 1 ||
        !/^[a-f0-9-]{36}$/.test(event.data.nonce)) return
    const [port] = event.ports
    navigator.locks.request(challenge + event.data.nonce, {ifAvailable:true}, async lock => {
      if (!lock || disposed) return
      port.postMessage('proof')
      const response = await receive(port, 5500)
      if (response.data === 'offer' && response.ports.length === 1) void offer(response.ports[0])
    }).catch(() => {}).finally(() => port.close())
  }
  const channel = navigator.serviceWorker
  channel.addEventListener('message', message)
  return () => {
    disposed = true
    channel.removeEventListener('message', message)
    off()
    reply('failed')
  }
}

// Tidemark 0.1.1 sets the Wisp credentials once inside tm_gw_start at boot.
// Arm the existing virtual NIC with a placeholder. The network worker will
// replace it ONLY in the exact initial INFO response to orbitos-connect v2.1.
export const deferredNet = Object.freeze({relay:'orbitos:deferred', user:'orbit', password:'x'.repeat(43)})
const info = [5, 0, 0, 0, 0, 2, 1, 1, 0, 0, 0, 0, 5, 0, 0, 0, 0]
const greeting = [...info, 2, 1, 0, 0, 0, 1]
const encode = string => new TextEncoder().encode(string)
const login = [...info, 2, 49, 0, 0, 0, 5, ...encode('orbit' + deferredNet.password)]
const matches = (a, b) => a.length === b.length && b.every((byte, i) => a[i] === byte)
const slots = new WeakMap()

// The build changes one WebSocket constructor in the pinned SDK. Keep real
// cold-start connections (including mounts) on the unmodified socket path.
export function openConnector(url, portal) {
  if (url !== deferredNet.relay) return new WebSocket(url, ['wisp-v2'])
  let slot = slots.get(portal)
  if (!slot) {
    slot = {}
    slots.set(portal, slot)
    portal.addEventListener('message', event => {
      const {op, net} = event.data ?? {}
      if (op !== activate && op !== cancel) return
      event.stopImmediatePropagation()
      if (op === cancel) {
        slot.pending = undefined
        slot.socket?.close()
      } else if (valid(net) && !slot.socket) {
        // A fresh link can arrive during the SDK's brief reconnect delay.
        if (slot.connect) slot.connect(net)
        else slot.pending = net
      }
    }, {capture:true})
  }
  const adapter = {readyState:WebSocket.CONNECTING}
  slot.connect = ({relay, password}) => {
    slot.connect = slot.pending = undefined
    const socket = slot.socket = new WebSocket(relay, ['wisp-v2'])
    socket.binaryType = 'arraybuffer'
    let phase = 'greeting'
    adapter.send = bytes => {
      if (phase === 'ready') return socket.send(bytes)
      if (phase !== 'login' || !matches(bytes, login)) return socket.close()
      const auth = Uint8Array.from(login)
      auth.set(encode(password), auth.length - 43)
      password = undefined
      phase = 'accept'
      socket.send(auth)
    }
    socket.onmessage = event => {
      const bytes = new Uint8Array(event.data)
      if (phase === 'greeting') {
        if (socket.protocol !== 'wisp-v2' || !matches(bytes, greeting)) return socket.close()
        phase = 'login'
        adapter.readyState = WebSocket.OPEN
        adapter.onopen()
      } else if (phase === 'accept') {
        if (bytes.length !== 9 || !matches(bytes.subarray(0, 5), [3, 0, 0, 0, 0])) return socket.close()
        phase = 'ready'
      } else if (phase !== 'ready') return socket.close()
      adapter.onmessage(event)
    }
    socket.onclose = () => {
      slot.socket = undefined
      adapter.readyState = WebSocket.CLOSED
      adapter.onclose()
    }
  }
  if (slot.pending) slot.connect(slot.pending)
  return adapter
}
