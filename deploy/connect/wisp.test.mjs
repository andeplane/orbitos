import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'
import net from 'node:net'
import dgram from 'node:dgram'
import os from 'node:os'
import { bridge } from './wisp.mjs'

// These are byte-level fixtures for Tidemark relay-proto v2.1. Mock every
// socket factory so the tests never connect to any real destination.
const password = Buffer.alloc(32, 9).toString('base64url')
const info = Buffer.from([5, 0, 0, 0, 0, 2, 1, 1, 0, 0, 0, 0, 5, 0, 0, 0, 0])
const credentials = Buffer.concat([Buffer.from([2, 49, 0, 0, 0, 5]), Buffer.from('orbit' + password)])
const login = Buffer.concat([info, credentials])
const grant = id => packet(3, id, [16, 0, 0, 0])
function packet(kind, id, body) {
  const header = Buffer.alloc(5)
  header[0] = kind
  header.writeUInt32LE(id, 1)
  return Buffer.concat([header, Buffer.from(body)])
}
function connect(id, host, port, protocol = 1) {
  return packet(1, id, [protocol, port & 255, port >> 8, ...Buffer.from(host)])
}

function fixture(t, protocol = 'wisp-v2') {
  const outbound = []
  t.mock.method(os, 'networkInterfaces', () => ({
    local: [{ family: 'IPv4', address: '12.34.5.6', cidr: '12.34.5.6/24' }]
  }))
  function create(options) {
    const socket = Object.assign(new EventEmitter(), {
      options, writes: [], paused: false, closed: false,
      connect(port, host) { this.peer = { port, host } },
      send(data, callback) { this.writes.push({ data, callback }) },
      write(data, callback) { this.writes.push({ data, callback }) },
      destroy() { this.closed = true },
      close() { this.closed = true },
      setNoDelay() {},
      setTimeout(ms, callback) { this.expire = callback },
      pause() { this.paused = true },
      resume() { this.paused = false }
    })
    outbound.push(socket)
    return socket
  }
  t.mock.method(net, 'createConnection', create)
  t.mock.method(dgram, 'createSocket', create)
  const ws = Object.assign(new EventEmitter(), {
    protocol, readyState: 1, bufferedAmount: 0, frames: [],
    send(bytes, options, callback) {
      assert.equal(options.binary, true)
      this.frames.push(bytes)
      if (this.hold) this.pending = callback
      else callback?.()
    },
    close() { this.readyState = 3; this.emit('close') },
    terminate() { this.close() },
    feed(bytes, binary = true) { this.emit('message', bytes, binary) },
    last() { return this.frames.at(-1) }
  })
  t.after(() => ws.close())
  bridge(ws, password)
  return { ws, outbound }
}

test('server speaks Wisp v2.1, requires password and grants credit only after client INFO', t => {
  const { ws, outbound } = fixture(t)
  assert.deepEqual(ws.frames, [Buffer.concat([info, Buffer.from([2, 1, 0, 0, 0, 1])])])
  ws.feed(login)
  assert.deepEqual(ws.last(), grant(0))
  assert.equal(outbound.length, 0)
})

test('requires the wisp-v2 subprotocol', t => {
  const { ws } = fixture(t, '')
  assert.equal(ws.readyState, 3)
  assert.equal(ws.last()[0], 4)
})

test('an idle connection cannot wait indefinitely for authentication', t => {
  let deadline
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    if (ms === 5000) deadline = callback
    return { unref() {} }
  })
  const { ws, outbound } = fixture(t)
  deadline()
  ws.feed(login)
  assert.equal(ws.readyState, 3)
  assert.deepEqual(ws.last(), packet(4, 0, [0xc2]))
  assert.equal(outbound.length, 0)
})

const invalidPassword = Buffer.from(login)
invalidPassword[invalidPassword.length - 1] ^= 1
const invalidUser = Buffer.from(login)
invalidUser[info.length + 6] ^= 1
for (const [name, bytes, binary = true] of [
  ['no password', info], ['wrong password', invalidPassword], ['wrong user', invalidUser],
  ['duplicate credentials', Buffer.concat([login, credentials])],
  ['truncated extension', login.subarray(0, -1)], ['text frame', login, false],
  ['v1', grant(0)], ['premature connection', connect(1, '1.1.1.1', 443)]
]) {
  test('refuses ' + name + ' before opening sockets', t => {
    const { ws, outbound } = fixture(t)
    ws.feed(bytes, binary)
    ws.feed(login)
    ws.feed(connect(1, '1.1.1.1', 443))
    assert.equal(ws.readyState, 3)
    assert.equal(ws.last()[0], 4)
    assert.equal(ws.last().readUInt32LE(1), 0)
    assert.equal(outbound.length, 0)
  })
}

test('blocks special addresses, attached LANs, hostnames, noncanonical input, and disallowed ports', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  let id = 0
  const denied = (host, port = 443, protocol = 1) => {
    ws.feed(connect(++id, host, port, protocol))
    assert.deepEqual(ws.last(), packet(4, id, [0x48]), host)
    assert.equal(outbound.length, 0)
  }
  for (const host of [
    '0.1.2.3','10.4.3.2','100.64.0.1','100.127.255.255','127.1.2.3','169.254.169.254',
    '172.16.1.3','172.31.7.8','192.168.4.2','192.0.0.1','192.0.2.1','192.88.99.2',
    '198.18.0.1','198.19.255.255','198.51.100.1','203.0.113.5','224.0.0.1',
    '239.255.255.255','240.0.0.1','255.255.255.255','12.34.5.7','12.34.5.6',
    'localhost','example.org','::1','::ffff:1.1.1.1','1.1.1','01.1.1.1','1.1.1.1.',
    '1.1.1.1\n','1.1.1.1\0','1.1.1.1 ','0x01010101','16843009',''
  ]) denied(host)
  for (const port of [0, 22, 25, 53, 8080, 65535]) denied('1.1.1.1', port)
  denied('1.1.1.1', 443, 2)
  denied('8.8.8.8', 53, 2)
  denied('1.1.1.1', 80, 3)
  assert.equal(ws.readyState, 1)
})

test('TCP grants credit after writes, pauses reads on backpressure, and cleans up', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  const id = 0x11223344
  ws.feed(connect(id, '1.1.1.1', 443))
  const tcp = outbound[0]
  assert.deepEqual(tcp.options, { host: '1.1.1.1', port: 443, family: 4 })
  tcp.emit('connect')
  assert.deepEqual(ws.last(), grant(id))
  const before = ws.frames.length
  for (let i = 0; i < 8; i++) ws.feed(packet(2, id, [i]))
  assert.equal(ws.frames.length, before)
  for (const { callback } of tcp.writes) callback()
  assert.equal(ws.frames.length, before + 1)
  assert.deepEqual(ws.last(), grant(id))
  ws.hold = true
  tcp.emit('data', Buffer.alloc(16385, 7))
  assert.equal(ws.frames.at(-2).length, 16389)
  assert.deepEqual(ws.last(), packet(2, id, [7]))
  assert.equal(tcp.paused, true)
  ws.pending()
  assert.equal(tcp.paused, false)
  ws.feed(packet(4, id, [2]))
  assert(tcp.closed)
  ws.feed(connect(id, '1.1.1.1', 80))
  tcp.emit('close')
  assert.equal(outbound[1].closed, false)
  ws.close()
  assert(outbound[1].closed)
})

test('DNS accepts a single standard question and only uses a connected socket to the fixed resolver', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  ws.feed(connect(3, '1.1.1.1', 53, 2))
  const udp = outbound[0]
  assert.equal(udp.options, 'udp4')
  assert.deepEqual(udp.peer, { port: 53, host: '1.1.1.1' })
  const query = Buffer.from('aac101000001000000000001076578616d706c65036f7267000001000100002904d0000000000000', 'hex')
  ws.feed(packet(2, 3, query))
  assert.equal(udp.writes.length, 0)
  udp.emit('connect')
  assert.deepEqual(ws.last(), grant(3))
  assert.deepEqual(udp.writes[0].data, query)
  udp.writes[0].callback()
  const reply = Buffer.from(query)
  reply[2] |= 128
  udp.emit('message', reply)
  assert.deepEqual(ws.last(), packet(2, 3, reply))
  ws.feed(packet(2, 3, reply))
  assert(udp.closed)
  assert.equal(udp.writes.length, 1)
  assert.deepEqual(ws.last(), packet(4, 3, [0x48]))
})

test('too many pending writes close only the congested stream', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  ws.feed(connect(1, '1.1.1.1', 80))
  for (let i = 0; i < 33; i++) ws.feed(packet(2, 1, [42]))
  assert(outbound[0].closed)
  assert.deepEqual(ws.last(), packet(4, 1, [0x49]))
  assert.equal(ws.readyState, 1)
})

test('stream cap, timeouts and WebSocket errors release the connections', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  for (let id = 1; id <= 49; id++) ws.feed(connect(id, '1.1.1.1', 443))
  assert.equal(outbound.length, 48)
  assert.deepEqual(ws.last(), packet(4, 49, [0x49]))
  outbound[0].expire()
  assert.deepEqual(ws.last(), packet(4, 1, [0x43]))
  ws.emit('error', new Error('test'))
  assert(outbound.every(socket => socket.closed))
})

test('oversized frame ends the session and closes all streams', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  ws.feed(connect(1, '1.1.1.1', 53, 2))
  ws.feed(packet(2, 1, Buffer.alloc(16385)))
  assert.equal(ws.readyState, 3)
  assert(outbound[0].closed)
})

test('a stalled WebSocket cannot accumulate unbounded replies', t => {
  const { ws, outbound } = fixture(t)
  ws.feed(login)
  ws.feed(connect(2, '1.1.1.1', 443))
  const socket = outbound[0]
  socket.emit('connect')
  ws.bufferedAmount = 4 * 1024 * 1024
  socket.emit('data', Buffer.from('x'))
  assert.equal(ws.readyState, 3)
  assert(socket.closed)
})

test('a startup burst of completed DNS queries cannot starve HTTPS or later lookups', t => {
  t.mock.timers.enable({apis:['setTimeout']})
  const {ws, outbound} = fixture(t)
  ws.feed(login)
  const query = Buffer.from('aac101000001000000000001076578616d706c65036f7267000001000100002904d0000000000000','hex')
  const response = Buffer.from(query)
  response[2] |= 128
  for (let id=1; id<=64; id++) {
    ws.feed(connect(id,'1.1.1.1',53,2))
    const udp=outbound.at(-1)
    udp.emit('connect')
    ws.feed(packet(2,id,query))
    udp.writes[0].callback()
    udp.emit('message',response)
    assert.deepEqual(ws.last(),packet(2,id,response))
  }
  ws.feed(connect(65,'1.1.1.1',53,2))
  assert.deepEqual(ws.last(),packet(4,65,[0x49]))
  ws.feed(connect(66,'1.1.1.1',443))
  const tcp=outbound.at(-1)
  tcp.emit('connect')
  assert.deepEqual(ws.last(),grant(66))
  t.mock.timers.tick(1100)
  assert(outbound.slice(0,64).every(s=>s.closed))
  assert.equal(tcp.closed,false)
  ws.feed(connect(67,'1.1.1.1',53,2))
  outbound.at(-1).emit('connect')
  assert.deepEqual(ws.last(),grant(67))
  ws.close()
})
