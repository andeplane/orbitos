import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { connectBridge } from '../web/bridge.mjs'
import { createCore } from '../web/core.mjs'

export async function start(t, write = false) {
  const sock = createServer().listen(0, '127.0.0.1')
  await once(sock, 'listening')
  const port = sock.address().port
  await new Promise(resolve => sock.close(resolve))
  const args = [fileURLToPath(new URL('../tools/mcp.mjs', import.meta.url)), '--port', String(port)]
  const server = spawn(process.execPath, write ? [...args, '--write'] : args)
  t.after(async () => {
    if (server.exitCode !== null) return
    server.stdin.end()
    await once(server, 'exit')
  })
  const [ready] = await once(server.stderr, 'data')
  assert.match(ready.toString(), /OrbitOS ready/)
  assert.doesNotMatch(ready.toString(), /#orbit-pair=/)
  const replies = new Map()
  let sequence = 0
  createInterface({input: server.stdout}).on('line', line => {
    const response = JSON.parse(line)
    replies.get(response.id)(response)
    replies.delete(response.id)
  })
  const rpc = (method, params = {}) => new Promise(resolve => {
    const id = sequence++
    replies.set(id, resolve)
    server.stdin.write(JSON.stringify({jsonrpc: '2.0', method, id, params}) + '\n')
  })
  const call = (name, input) => rpc('tools/call', {name, arguments: input})
  const status = async () => JSON.parse((await call('orbit_status')).result.content[0].text)
  const link = () => new URL(execFileSync(process.execPath, [...args, '--pair'], {
    encoding: 'utf8', stdio: ['ignore','pipe','pipe'],
  }).trim())
  return {rpc, call, status, link}
}

test('MCP defaults to explicit read tools and requires an authenticated, same-origin tab', {timeout: 15000}, async t => {
  const {rpc, call, status, link} = await start(t)
  const init = await rpc('initialize', {protocolVersion:'2025-11-25', clientInfo:{name:'test',version:'1'}, capabilities:{}})
  assert.equal(init.id, 0)
  assert.equal(init.result.protocolVersion, '2025-11-25')
  const discover = await rpc('server/discover', {_meta: {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {},
  }})
  assert.equal(discover.result.resultType, 'complete')
  const tools = (await rpc('tools/list')).result.tools
  assert.deepEqual(tools.map(c => c.name).sort(), [
    'orbit_history_list', 'orbit_object_backlinks', 'orbit_object_get', 'orbit_object_list', 'orbit_object_resolve', 'orbit_status',
  ])
  assert.ok(tools.every(c => c.annotations.readOnlyHint))
  assert.equal((await call('orbit_object_update', {id:'test',title:'Demo'})).error.code, -32602)
  assert.equal((await call('orbit_object_list')).result.isError, true)
  assert.equal((await status()).connected, false)

  const url = link()
  const {origin} = url
  assert.equal(url.search, '')
  assert.equal((await fetch(origin + '/bridge.mjs')).headers.get('content-type'), 'text/javascript')
  assert.equal((await fetch(origin + '/tools/mcp.mjs')).status, 404)
  assert.equal((await fetch(origin + '/%2e%2e%2ftools%2fmcp.mjs')).status, 404)
  const post = (path, key, from = origin) => fetch(origin + '/_orbit/' + path, {
    method:'POST', headers:{Authorization:'Bearer ' + key, Origin:from, 'Content-Type':'application/json'}, body:'{}',
  })
  const proof = url.hash.split('=')[1]
  assert.equal((await post('pair', proof, 'https://unrelated.example')).status, 403)
  assert.equal((await post('pair', proof.slice(0, -1))).status, 403)
  const paired = await post('pair', proof)
  assert.equal(paired.status, 200)
  const {session, write} = await paired.json()
  assert.equal(write, false)
  assert.equal((await status()).connected, true)
  assert.equal((await post('pair', proof)).status, 403)
  assert.equal((await post('poll', proof)).status, 403)
  const inFlight = call('orbit_object_list')
  const delivery = await (await post('poll', session)).json()
  assert.equal(delivery.name, 'object.list')
  assert.equal((await post('close', session)).status, 200)
  assert.equal((await inFlight).result.isError, true)
  assert.equal((await status()).connected, false)
})

test('paired MCP client and browser module share the object dispatcher, fenced writes and disconnect', {timeout: 15000}, async t => {
  const {rpc, call, status, link} = await start(t, true)
  const location = link()
  const history = { replaceState(_, __, next) { location.href = new URL(next, location).href } }
  const previous = {fetch:globalThis.fetch, window:globalThis.window}
  const fetch = (path, options) => previous.fetch(path, {...options, headers:{...options.headers, Origin:location.origin}})
  const win = Object.assign(new EventTarget(), {location, history})
  Object.assign(globalThis, {window:win, fetch})
  t.after(() => Object.assign(globalThis, previous))
  const core = createCore({version:1,objects:[]})
  const updates = []
  const stop = connectBridge({...core, onStatus:(s, flags) => updates.push([s,flags.write])})
  assert.equal(location.hash, '')
  for (let i = 0; i < 100 && !updates.length; ++i) await pause(10)
  assert.deepEqual(updates, [['connected',true]])
  const tools = (await rpc('tools/list')).result.tools
  const editable = tools.find(tool => tool.name === 'orbit_object_update').inputSchema.properties
  for (const key of ['steps','cursor','results','status']) assert.equal(Object.hasOwn(editable, key), false)
  for (const name of ['task_run','linux_exec','snapshot_import','object_delete','history_undo','ui_open']) {
    assert.equal((await call('orbit_' + name)).error.code, -32602)
  }
  const task = {type:'task', id:'example', title:'Track observations'}
  assert.equal((await call('orbit_object_create', {...task,steps:[]})).result.isError, true)
  assert.equal(core.state.revision, 0)
  const read = async (name, args) => JSON.parse((await call('orbit_object_' + name, args)).result.content[0].text)
  assert.equal((await read('create', task)).id, task.id)
  const doc = {id:'log', type:'document', title:'Log', refs:[task.id]}
  await read('create', doc)
  assert.equal((await call('orbit_object_update', {id:task.id, title:'Stale', expectedRevision:0})).result.isError, true)
  await read('update', {id:task.id, title:'Updated title', expectedRevision:2})
  const [resolved, incoming] = await Promise.all([read('resolve',{id:'log'}),read('backlinks',{id:task.id})])
  assert.equal(resolved.linked[0].title,'Updated title')
  assert.equal(incoming[0].id,doc.id)
  assert.equal(core.state.revision, 3)
  win.dispatchEvent(new Event('pagehide'))
  stop()
  assert.deepEqual(updates.at(-1), ['disconnected',true])
  for (let i = 0; i < 100 && (await status()).connected; ++i) await pause(10)
  assert.equal((await status()).connected,false)
})
