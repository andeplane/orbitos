// Wisp 2.1 for the Tidemark guest network card. Each binary message holds
// one packet. See tidemarksh/tidemark 8f37e6c, crates/io/relay-proto/src/.
// The launcher owns the loopback listener and checks Host, Origin and path.
import { timingSafeEqual } from 'node:crypto'
import dgram from 'node:dgram'
import net from 'node:net'
import os from 'node:os'

const CONNECT = 1, DATA = 2, CONTINUE = 3, CLOSE = 4, INFO = 5
const TCP = 1, UDP = 2
const DATAGRAMS = 1, PASSWORD = 2, CONFIRM = 5
const END = 2, NETWORK_ERROR = 3, INVALID = 0x41, TIMEOUT = 0x43, REFUSED = 0x44
const BLOCKED = 0x48, THROTTLED = 0x49, AUTH_INVALID = 0xc0, AUTH_REQUIRED = 0xc2
const MAX_DATA = 16 * 1024, CREDITS = 16, MAX_TCP = 48, MAX_DNS = 64, MAX_QUEUED = 4 * 1024 * 1024
const RESOLVER = '1.1.1.1'
// Version, UDP, stream-open confirmation, password required.
const OFFER = Buffer.from([2, 1, DATAGRAMS, 0, 0, 0, 0, CONFIRM, 0, 0, 0, 0, PASSWORD, 1, 0, 0, 0, 1])
const WINDOW = Buffer.alloc(4)
WINDOW.writeUInt32LE(CREDITS)

// Exclude the entire IANA IPv4 special-purpose registry, multicast, and
// directly attached networks, including LANs using globally routed prefixes.
function blockedNetworks() {
  const list = new net.BlockList()
  for (const cidr of [
    '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
    '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24',
    '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24',
    '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4'
  ]) {
    const [ip, bits] = cidr.split('/')
    list.addSubnet(ip, Number(bits))
  }
  for (const nic of Object.values(os.networkInterfaces()).flat()) {
    if (nic?.family !== 'IPv4') continue
    const bits = Number(nic.cidr?.split('/')[1])
    if (Number.isInteger(bits) && bits > 0) list.addSubnet(nic.address, bits)
    else list.addAddress(nic.address)
  }
  return list
}

function authenticate(bytes, password) {
  if (bytes.length < 7 || bytes.length > 512 || bytes[0] !== INFO ||
      bytes.readUInt32LE(1) !== 0 || bytes[5] !== 2 || bytes[6] !== 1) return
  const fields = new Map()
  for (let offset = 7; offset < bytes.length;) {
    if (offset + 5 > bytes.length) return
    const id = bytes[offset]
    const length = bytes.readUInt32LE(offset + 1)
    offset += 5
    if (fields.has(id) || length > bytes.length - offset) return
    fields.set(id, bytes.subarray(offset, offset + length))
    offset += length
  }
  const auth = fields.get(PASSWORD)
  if (!auth) return
  const expected = Buffer.from('\x05orbit' + password)
  if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return false
  return { confirm: fields.has(CONFIRM), udp: fields.has(DATAGRAMS) }
}

// One standard Internet-class question, optionally with an EDNS OPT record.
// No responses, compressed question names, updates or additional destinations.
function dnsQuestion(bytes) {
  if (bytes.length < 17 || bytes.length > 4096 || bytes.readUInt16BE(2) & 0xfecf ||
      bytes.readUInt16BE(4) !== 1 || bytes.readUInt32BE(6) !== 0) return false
  let pos = 12
  while (bytes[pos]) {
    const length = bytes[pos++]
    if (length > 63) return false
    pos += length
  }
  if (pos > 266 || pos + 5 > bytes.length || bytes.readUInt16BE(pos + 3) !== 1) return false
  pos += 5
  const extra = bytes.readUInt16BE(10)
  if (extra === 0) return pos === bytes.length
  return extra === 1 && pos + 11 <= bytes.length && bytes[pos] === 0 &&
    bytes.readUInt16BE(pos + 1) === 41 && pos + 11 + bytes.readUInt16BE(pos + 9) === bytes.length
}

export function bridge(ws, password, share) {
  const streams = new Map()
  let session, blocked, stopped = false, dnsStreams = 0
  let second = Date.now(), connects = 0, questions = 0
  const handshake = setTimeout(() => stop(AUTH_REQUIRED), 5000)
  handshake.unref()

  function send(type, id, payload, written) {
    if (stopped || ws.readyState !== 1) return
    if (ws.bufferedAmount + payload.length + 5 > MAX_QUEUED) return stop()
    const frame = Buffer.allocUnsafe(5 + payload.length)
    frame[0] = type
    frame.writeUInt32LE(id, 1)
    payload.copy(frame, 5)
    try {
      ws.send(frame, { binary: true }, error => {
        if (error) stop()
        else if (!stopped) written?.()
      })
    } catch { stop() }
  }

  function finish(stream, reason) {
    if (streams.get(stream.id) !== stream) return
    streams.delete(stream.id)
    clearTimeout(stream.timer)
    if (stream.udp) {
      dnsStreams--
      try { stream.socket.close() } catch { /* Already closed while connecting. */ }
    } else stream.socket.destroy()
    if (reason) send(CLOSE, stream.id, Buffer.from([reason]))
  }

  function stop(reason) {
    if (stopped) return
    stopped = true
    clearTimeout(handshake)
    for (const stream of streams.values()) finish(stream)
    if (ws.readyState !== 1) return
    if (reason) {
      try { ws.send(Buffer.from([CLOSE, 0, 0, 0, 0, reason]), { binary: true }) } catch {}
    }
    ws.close(1008)
    const timer = setTimeout(() => ws.terminate(), 1000)
    timer.unref()
    ws.once('close', () => clearTimeout(timer))
  }

  function timeout(stream, ms, reason = TIMEOUT) {
    clearTimeout(stream.timer)
    stream.timer = setTimeout(() => finish(stream, reason), ms)
    stream.timer.unref()
  }

  function write(stream, payload) {
    // This is a private JSON stream. Reject web requests from a browser
    // inside the guest before even passing their headers to the handler.
    if (stream.firstFilePacket) {
      if (payload[0] !== 0x7b) return finish(stream, BLOCKED)
      stream.firstFilePacket = false
    }
    if (stream.udp) {
      if (++questions > 100 || stream.pending >= 8) return finish(stream, THROTTLED)
      if (!dnsQuestion(payload)) return finish(stream, BLOCKED)
      stream.pending++
      if (stream.waiting) stream.waiting.push(payload)
      else query(stream, payload)
      return
    }
    // The initial window applies even while connect() is in flight. One
    // extra window covers packets in transit when a new grant crosses them.
    if (stream.pending >= CREDITS * 2) return finish(stream, THROTTLED)
    stream.pending++
    stream.socket.write(payload, error => {
      if (streams.get(stream.id) !== stream) return
      if (error) return finish(stream, NETWORK_ERROR)
      stream.pending--
      if (++stream.consumed >= CREDITS / 2) {
        stream.consumed = 0
        send(CONTINUE, stream.id, WINDOW)
      }
    })
  }

  function query(stream, payload) {
    stream.unanswered++
    timeout(stream, 10000)
    stream.socket.send(payload, error => {
      stream.pending--
      if (error) finish(stream, NETWORK_ERROR)
    })
  }

  function open(id, bytes) {
    const reject = reason => send(CLOSE, id, Buffer.from([reason]))
    if (streams.has(id)) return stop(INVALID)
    if (bytes.length < 8 || bytes.length > 23) return reject(BLOCKED)
    const kind = bytes[5], port = bytes.readUInt16LE(6), host = bytes.toString('latin1', 8)
    // isIPv4 disallows leading zeroes, alternate bases, short forms and
    // hostnames. No hostname lookup occurs between validation and connect.
    // A single in-process virtual endpoint. It never opens an OS socket.
    const files = share && kind === TCP && host === '192.0.2.1' && port === 49152
    const udp = kind === UDP
    if (!files) {
      if (!net.isIPv4(host) || blocked.check(host)) return reject(BLOCKED)
      if (udp ? !session.udp || host !== RESOLVER || port !== 53
              : kind !== TCP || (port !== 80 && port !== 443)) return reject(BLOCKED)
    }

    // DNS uses a new source port for many queries. Never let idle lookups
    // consume the budget for HTTP sockets, or vice versa.
    if (udp ? dnsStreams >= MAX_DNS : ++connects > 100 || streams.size - dnsStreams >= MAX_TCP)
      return reject(THROTTLED)
    const socket = files ? share() : udp ? dgram.createSocket('udp4') : net.createConnection({ host, port, family: 4 })
    if (!socket) return reject(THROTTLED)
    if (udp) dnsStreams++
    const s = { id, socket, udp, firstFilePacket:files, unanswered: 0, pending: 0, consumed: 0, waiting: udp ? [] : null }
    streams.set(id, s)
    timeout(s, 15000)
    socket.on('error', error => finish(s, error.code === 'ECONNREFUSED' ? REFUSED : NETWORK_ERROR))
    socket.once('close', () => finish(s, END))
    socket.once('connect', () => {
      if (streams.get(id) !== s) return
      clearTimeout(s.timer)
      if (session.confirm) send(CONTINUE, id, WINDOW)
      if (udp && !stopped) {
        timeout(s, 10000)
        const pending = s.waiting
        s.waiting = null
        for (const payload of pending) query(s, payload)
      }
    })
    if (udp) {
      socket.on('message', bytes => {
        if (streams.get(id) !== s || bytes.length > 4096 || !s.unanswered) return
        // Briefly allow follow-up questions on the same source port.
        if (--s.unanswered === 0) timeout(s, 1000, END)
        send(DATA, id, bytes)
      })
      socket.connect(53, RESOLVER)
    } else {
      if (!files) {
        socket.setNoDelay(true)
        socket.setTimeout(120000, () => finish(s, TIMEOUT))
      }
      socket.on('data', bytes => {
        if (streams.get(id) !== s) return
        socket.pause()
        for (let pos = 0; pos < bytes.length && !stopped; pos += MAX_DATA) {
          const end = pos + MAX_DATA
          send(DATA, id, bytes.subarray(pos, end), end < bytes.length ? undefined : () => {
            if (streams.get(id) === s) socket.resume()
          })
        }
      })
    }
  }

  ws.on('error', () => stop())
  ws.once('close', () => stop())
  if (ws.protocol !== 'wisp-v2' || typeof password !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(password)) {
    return stop(AUTH_REQUIRED)
  }
  ws.on('message', (bytes, binary) => {
    if (stopped) return
    try {
      if (!binary || !Buffer.isBuffer(bytes) || bytes.length < 5 || bytes.length > MAX_DATA + 5) return stop(INVALID)
      if (!session) {
        session = authenticate(bytes, password)
        if (!session) return stop(session === false ? AUTH_INVALID : AUTH_REQUIRED)
        clearTimeout(handshake)
        blocked = blockedNetworks()
        send(CONTINUE, 0, WINDOW)
        return
      }
      const id = bytes.readUInt32LE(1)
      if (id === 0) return stop()
      if (Date.now() - second >= 1000) {
        second = Date.now()
        connects = questions = 0
      }
      if (bytes[0] === CONNECT) return open(id, bytes)
      const stream = streams.get(id)
      // A failed connect and the first client DATA can cross in flight.
      if (bytes[0] === CLOSE && bytes.length === 6) {
        if (stream) finish(stream)
      } else if (bytes[0] === DATA && bytes.length > 5) {
        if (stream) write(stream, bytes.subarray(5))
      } else stop(INVALID)
    } catch { stop(INVALID) }
  })
  send(INFO, 0, OFFER)
}
