import test from 'node:test'
import assert from 'node:assert/strict'
import {deferredNet, openConnector, routePairing, listenForPairing, sendPairing} from '../pages/pairing.js'

const net = {relay:'ws://127.0.0.1:12345/orbitos/v1/', user:'orbit', password:'a'.repeat(43)}
const info = [5, 0, 0, 0, 0, 2, 1, 1, 0, 0, 0, 0, 5, 0, 0, 0, 0]
const offer = Uint8Array.from([...info, 2, 1, 0, 0, 0, 1])
const ack = Uint8Array.from([3, 0, 0, 0, 0, 16, 0, 0, 0])
const login = secret => Uint8Array.from([...info, 2, 49, 0, 0, 0, 5, ...Buffer.from('orbit' + secret)])

function replace(t, name, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, {value, configurable:true})
  t.after(() => original ? Object.defineProperty(globalThis, name, original) : delete globalThis[name])
}

function transport(t) {
  const portal = new EventTarget()
  const sockets = []
  class Socket {
    static CONNECTING = 0
    static OPEN = 1
    static CLOSED = 3
    protocol = 'wisp-v2'
    sent = []
    constructor(url, protocols) { Object.assign(this,{url, protocols}); sockets.push(this) }
    send(bytes) { this.sent.push(bytes) }
    feed(bytes) { this.onmessage({data:bytes.buffer}) }
    close() { this.closed = true; this.onclose() }
  }
  replace(t, 'WebSocket', Socket)
  const activate = value => portal.dispatchEvent(new MessageEvent('message', {
    data:{op:'orbitos.pair.v1.activate',net:value}
  }))
  const open = () => openConnector(deferredNet.relay, portal)
  return {portal, sockets, activate, open}
}

test('offline boot, malformed handoffs and noncanonical addresses open no sockets', t => {
  const {sockets, activate, open} = transport(t)
  const adapter = open()
  assert.equal(adapter.readyState, WebSocket.CONNECTING)
  for (const host of ['localhost:1234', '127.0.0.2:4567', '127.0.0.1:80', '127.0.0.1:70000',
                      '127.0.0.1:01234', '127.0.0.1:1234@elsewhere']) {
    activate({...net,relay:'ws://' + host + '/orbitos/v1/'})
  }
  activate({...net,user:'other'})
  activate({...net,password:''})
  activate({...net,relay:net.relay + '?port=1'})
  assert.equal(sockets.length, 0)
})

test('only the first Wisp 2.1 login carries the ephemeral credential, then data is unchanged', t => {
  const {sockets, activate, open} = transport(t)
  const adapter = open()
  const received = []
  adapter.onopen = () => assert.equal(adapter.readyState, WebSocket.OPEN)
  adapter.onmessage = event => {
    received.push(new Uint8Array(event.data))
    if (received.length === 1) adapter.send(login(deferredNet.password))
  }
  adapter.onclose = () => {}
  activate(net)
  activate(net)
  assert.equal(sockets.length, 1)
  const [ws] = sockets
  assert.equal(ws.url, net.relay)
  assert.deepEqual(ws.protocols, ['wisp-v2'])
  assert.equal(ws.sent.length, 0)
  ws.feed(offer)
  assert.deepEqual(ws.sent, [login(net.password)])
  ws.feed(ack)
  const payload = login(deferredNet.password)
  adapter.send(payload)
  ws.feed(payload)
  assert.deepEqual(ws.sent[1], payload)
  assert.deepEqual(received, [offer, ack, payload])
  ws.close()
  assert.equal(adapter.readyState, WebSocket.CLOSED)
  const next = open()
  assert.equal(sockets.length, 1, 'never retry old credentials automatically')
  activate({...net,password:'b'.repeat(43)})
  assert.equal(sockets.length, 2)
  assert.equal(next.readyState, WebSocket.CONNECTING)
})

for (const [name, greeting, frame] of [
  ['a v1 greeting', ack], ['missing password extension', Uint8Array.from(info)],
  ['altered login', offer, login('z'.repeat(43))], ['early data', offer, Uint8Array.of(2)]
]) test('no credential disclosure on ' + name, t => {
  const {sockets, activate, open} = transport(t)
  const adapter = open()
  adapter.onopen = adapter.onclose = () => {}
  adapter.onmessage = () => adapter.send(frame)
  activate(net)
  sockets[0].feed(greeting)
  assert.equal(sockets[0].closed, true)
  assert.equal(sockets[0].sent.length, 0)
})

test('cold connections still use a direct WebSocket', t => {
  const {portal, sockets} = transport(t)
  assert.equal(openConnector(net.relay,portal), sockets[0])
  assert.equal(sockets[0].url, net.relay)
})

// Real transferable MessagePorts. Deliberately give each browser window a
// different Client.id and Web Locks clientId to exercise the proof step.
function windows(t) {
  const origin = 'https://example.test'
  const url = origin + '/orbitos/'
  const source = {id:'new',type:'window',frameType:'top-level',url}
  const holder = {name:'orbitos.pages.v1',mode:'exclusive',clientId:'lock-owner'}
  const held = [holder]
  const locks = {
    query:async () => ({held}),
    async request(name, _, fn) {
      const lock = {name,mode:'exclusive',clientId:'lock-owner'}
      held.push(lock)
      try { await fn(lock) } finally { held.splice(held.indexOf(lock),1) }
    }
  }
  const messages = []
  const serviceWorker = new EventTarget()
  const controller = serviceWorker.controller = {
    postMessage(data, ports) {
      messages.push(data)
      routePairing({data, ports, origin, source, waitUntil:promise => promise.catch(assert.fail)})
    }
  }
  const target = {...source,id:'old',postMessage(data, ports) {
    messages.push(data)
    serviceWorker.dispatchEvent(Object.assign(new Event('message'),{data,ports,origin,source:controller}))
  }}
  const clients = {matchAll:async () => [source,target]}
  const win = {registration:{scope:url},location:{origin},clients}
  win.top = win
  for (const name of ['self','window']) replace(t, name, win)
  replace(t, 'location', win.location)
  replace(t, 'navigator', {serviceWorker,locks})
  let emit, redeemed = 0, linked, disconnected = 0
  const received = []
  const guest = {
    running:{portal:{port:{postMessage:message => {
      received.push(message)
      queueMicrotask(() => emit({state:'connected',version:2}))
    }}}},
    on(name,fn) { assert.equal(name,'relay'); emit = fn; return () => {} }
  }
  const stop = listenForPairing(guest, value => {linked=value}, () => disconnected++)
  t.after(stop)
  return {
    source, target, holder, received, messages, guest,
    send:() => sendPairing(async () => { redeemed++; return net }),
    redeemed:() => redeemed, linked:() => linked, drop:() => emit({state:'lost'}),
    disconnected:() => disconnected
  }
}

test('only a live owner gets the pairing, never the service worker, observers or a second VM', async t => {
  const app = windows(t)
  await app.send()
  assert.deepEqual(app.linked(), net)
  assert.deepEqual(app.received, [{op:'orbitos.pair.v1.activate',net}])
  assert(!JSON.stringify(app.messages).includes(net.password))
  await assert.rejects(app.send(), /already has a connector/)
  assert.equal(app.redeemed(), 1)
  app.drop()
  assert.equal(app.disconnected(), 1)
  await app.send()
  assert.equal(app.redeemed(), 2)
})

for (const [name, change] of [
  ['nested launcher', app => { app.source.frameType = 'nested' }],
  ['another same-origin app', app => { app.target.url = 'https://example.test/unrelated/' }],
  ['incorrect disk lock owner', app => { app.holder.clientId = 'another-window' }],
  ['an old or starting SDK', app => { app.guest.running = undefined }]
]) test(name + ' cannot consume the pairing code', async t => {
  const app = windows(t)
  change(app)
  await assert.rejects(app.send(), /Wait for your OrbitOS desktop/)
  assert.equal(app.redeemed(), 0)
  assert.equal(app.received.length, 0)
})
