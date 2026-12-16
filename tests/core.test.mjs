import assert from 'node:assert/strict'
import test from 'node:test'
import { createCore } from '../web/core.mjs'
import { openStore } from '../web/storage.mjs'

function workspace() {
  return createCore({
    version: 1,
    objects: [
      { id: 'spec', type: 'record', title: 'Gear', fields: { diameter: 12, finished: false } },
      { id: 'guide', type: 'document', title: 'Assembly', refs: ['spec'] },
      { id: 'price', type: 'table', title: 'Estimate', refs: ['spec'], rows: [{ units: 2, cost: 5 }] },
      { id: 'task1', type: 'task', title: 'Review', refs: ['guide', 'price'] },
    ],
  })
}

test('discovery matches the JSON command interface for both clients', () => {
  const core = createCore()
  assert.equal(core.state.revision, 0)
  assert.equal(core.commands.length, new Set(core.commands.map(c => c.name)).size)
  for (const command of core.commands) {
    assert.equal(command.schema.type, 'object')
    assert.equal(typeof command.mutates, 'boolean')
    assert.ok(command.description.length)
    assert.ok(!command.mutates || command.schema.properties.expectedRevision)
  }
  const item = core.run('object.create', { type: 'note', title: 'Hello' })
  assert.match(item.id, /^note-[a-f0-9]+$/)
  assert.equal(core.run('object.get', { id: item.id }).body, '')
  assert.throws(() => core.run('object.unknown'), /Unknown command/)
})

test('one edit updates both live references, persists, and remains independently searchable', () => {
  const { run } = workspace()
  assert.deepEqual(run('object.backlinks', { id: 'spec' }).map(o => o.id), ['guide', 'price'])
  run('object.update', { id: 'spec', fields: { diameter: 17 }, expectedRevision: 0 })
  const restored = createCore(JSON.parse(JSON.stringify(run('snapshot.export'))))
  for (const id of ['guide', 'price']) {
    const resolved = restored.run('object.resolve', { id })
    assert.equal(resolved.linked[0].fields.diameter, 17)
  }
  assert.equal(restored.run('object.list', { search: 'ASSEMBLY' })[0].id, 'guide')
  assert.equal(restored.run('object.list', { type: 'record', search: '17' })[0].id, 'spec')
  assert.equal(restored.run('object.list', { search: 'units' })[0].id, 'price')
  assert.equal(restored.run('object.list', { status: 'todo' })[0].id, 'task1')
  assert.equal(restored.state.revision, 1)
})

test('bounded expansion handles cycles, diamonds and depth limits', () => {
  const { run } = workspace()
  run('object.link', { id: 'spec', target: 'task1' })
  const graph = run('object.resolve', { id: 'task1', depth: 8 })
  assert.equal(graph.linked[0].linked[0].linked[0].repeated, true)
  assert.equal(graph.linked[1].linked[0].repeated, true)
  assert.doesNotThrow(() => JSON.stringify(graph))
  const shallow = run('object.resolve', { id: 'task1', depth: 0 })
  assert.deepEqual(shallow.linked, [])
  assert.equal(shallow.truncated, true)
  assert.throws(() => run('object.resolve', { id: 'task1', depth: 9 }))
})

test('deleting a referenced object fails atomically until all incoming links are removed', () => {
  const core = workspace()
  const before = core.state
  const { run } = core
  assert.throws(() => run('object.delete', { id: 'spec' }), /guide, price/)
  assert.throws(() => run('object.update', { id: 'spec', refs: ['missing'] }), /Missing reference/)
  assert.throws(() => run('object.link', { id: 'spec', target: 'spec' }))
  assert.throws(() => run('object.create', { id: 'spec', type: 'note', title: 'Collision' }), /Duplicate/)
  run('object.link', { id: 'guide', target: 'spec' })
  assert.equal(core.state, before)
  run('object.unlink', { id: 'guide', target: 'spec' })
  run('object.unlink', { id: 'price', target: 'spec' })
  assert.deepEqual(run('object.delete', { id: 'spec' }), { id: 'spec', deleted: true })
  assert.throws(() => run('object.get', { id: 'spec' }), /Unknown object/)
})

test('stale edits, malformed requests and unsafe keys never change state', () => {
  const core = workspace()
  core.run('object.update', { id: 'guide', title: 'New', expectedRevision: 0 })
  const before = core.state
  for (const patch of [
    { title: 'Stale', expectedRevision: 0 }, { title: '   ' }, { unknown: true }, { fields: { n: Infinity } },
    { refs: ['price', 'price'] }, { fields: { n: null } }, { status: 'done' }, { rows: [] },
    { fields: JSON.parse('{"__proto__":1}') }, { body: undefined }, { type: 'task' },
  ]) {
    assert.throws(() => core.run('object.update', { id: 'guide', ...patch }))
    assert.equal(core.state, before)
  }
  assert.throws(() => core.run('object.update', null))
  assert.throws(() => core.run('object.update', { id: 'task1', cursor: 2 }))
  assert.throws(() => core.run('object.update', { id: 'task1', steps: ['object.get'] }))
  const results = Array.from({ length: 60 }).reduce(value => [value], 1)
  assert.throws(() => core.run('object.update', { id: 'task1', results }), /64 levels/)
  assert.equal(core.state, before)
})

test('typed table data, task plans and progress survive reload without sharing mutable input', () => {
  const core = workspace()
  const rows = [{ units: 4, cost: 12, status: 'In stock', done: true, shipping: null }]
  core.run('object.update', { id: 'price', rows })
  const steps = [{ name: 'object.get', args: { id: 'price' } }]
  core.run('object.update', { id: 'task1', status: 'running', steps })
  core.run('object.update', { id: 'task1', cursor: 1, results: [rows], status: 'done' })
  rows[0].units = 9
  steps[0].args.id = 'changed'
  const exported = core.run('snapshot.export')
  const restored = createCore(exported)
  exported.objects.length = 0
  const task = restored.run('object.get', { id: 'task1' })
  assert.equal(task.status, 'done')
  assert.equal(task.steps[0].args.id, 'price')
  assert.equal(task.results[0][0].units, 4)
  assert.equal(restored.run('object.get', { id: 'price' }).rows[0].units, 4)
  assert.throws(() => { task.results.length = 0 }, TypeError)
  assert.deepEqual(core.state, restored.state)
})

test('undo restores changed fields, deletion order and links across reloads, preserving audit history', () => {
  const core = workspace()
  const before = core.state
  core.run('object.create', { id: 'new', type: 'document', title: 'Temporary' })
  core.run('object.link', { id: 'guide', target: 'new' })
  core.run('object.update', { id: 'spec', fields: { diameter: 18 } })
  core.run('object.delete', { id: 'task1' })
  const restored = createCore(JSON.parse(JSON.stringify(core.state)))
  for (const id of ['task1', 'spec', 'guide', 'new']) {
    assert.equal(restored.run('history.undo').id, id)
  }
  assert.throws(() => restored.run('history.undo'), /Nothing to undo/)
  assert.deepEqual(restored.state.objects, before.objects)
  assert.equal(restored.state.revision, 8)
  assert.deepEqual(restored.run('history.list', { limit: 2 }).map(item => item.revision), [8, 7])
})

test('snapshot import validates before replacing a workspace and starts a fresh undo stack', () => {
  const core = workspace()
  const before = core.state
  for (const snapshot of [
    {}, { version: 2, objects: [] }, { version: 1, objects: [before.objects[1]] },
    { ...before, objects: [before.objects[0], before.objects[0]] },
    { ...before, history: [{ revision: 1 }] },
    { ...before, objects: [{ id: 'empty', title: ' ', type: 'note' }] },
  ]) {
    assert.throws(() => core.run('snapshot.import', { snapshot }))
    assert.equal(core.state, before)
  }
  const other = createCore()
  other.run('object.create', { id: 'a', type: 'note', title: 'Saved' })
  const result = core.run('snapshot.import', { snapshot: other.state, expectedRevision: 0 })
  assert.equal(result.revision, 2)
  assert.equal(result.history[0].name, 'snapshot.import')
  assert.deepEqual(result.objects, other.state.objects)
  assert.throws(() => core.run('history.undo'), /Nothing to undo/)
})

test('history never duplicates entire tables for a title-only edit', () => {
  const core = workspace()
  core.run('object.update', { id: 'price', rows: [{ data: 'x'.repeat(600_000) }] })
  for (let i = 0; i < 110; i++) core.run('object.update', { id: 'price', title: String(i) })
  assert.equal(core.state.history.length, 100)
  assert.equal(core.state.undo.length, 100)
  assert.ok(JSON.stringify(core.state.undo).length < 20_000)
  core.run('object.update', { id: 'price', rows: [] })
  assert.equal(core.state.undo.length, 0)
})

function stubGlobal(t, key, value) {
  const original = Object.getOwnPropertyDescriptor(globalThis, key)
  Object.defineProperty(globalThis, key, { value, configurable: true })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, key, original)
    else delete globalThis[key]
  })
}

test('volatile storage snapshots are independent and reject stale saves', async t => {
  stubGlobal(t, 'indexedDB', undefined)
  stubGlobal(t, 'localStorage', undefined)
  const store = await openStore({ version: 1, objects: [] })
  assert.equal(store.mode, 'Memory')
  const core = createCore(store.snapshot)
  core.run('object.create', { id: 'a', type: 'note', title: 'Saved' })
  await store.save(core.state, 0)
  store.snapshot.objects.length = 0
  const view = await store.load()
  view.objects.length = 0
  assert.deepEqual(await store.load(), core.state)
  await assert.rejects(store.save(core.state, 0), { name: 'ConflictError' })
  await assert.rejects(store.save({ ...core.state, objects: [] }, 1), /advance/)
})

async function testConcurrentWriters(mode) {
  const [one, two] = await Promise.all([openStore(workspace().state), openStore(createCore().state)])
  assert.equal(one.mode, mode)
  assert.deepEqual(one.snapshot, two.snapshot)
  const edits = [one, two].map((store, i) => {
    const core = createCore(store.snapshot)
    core.run('object.create', { id: 'my-note', type: 'note', title: 'Writer ' + i })
    return store.save(core.state, 0)
  })
  const attempts = await Promise.allSettled(edits)
  const winner = attempts.findIndex(result => result.status === 'fulfilled')
  assert.notEqual(winner, -1)
  assert.equal(attempts[1 - winner].reason.name, 'ConflictError')
  const saved = await one.load()
  assert.equal(saved.revision, 1)
  assert.equal(saved.objects.at(-1).title, 'Writer ' + winner)
  assert.deepEqual(saved, await two.load())
  assert.deepEqual(saved, (await openStore(createCore().state)).snapshot)
}

test('localStorage uses a shared lock across workspace instances and preserves corrupt data', async t => {
  const values = new Map()
  let pending = Promise.resolve()
  const locks = { request: (key, action) => {
    const done = pending.then(action)
    pending = done.catch(() => {})
    return done
  } }
  stubGlobal(t, 'indexedDB', { open() { throw new DOMException('Disabled', 'SecurityError') } })
  stubGlobal(t, 'localStorage', {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  })
  stubGlobal(t, 'navigator', { locks })
  await testConcurrentWriters('localStorage')
  const key = values.keys().next().value
  values.set(key, 'broken')
  await assert.rejects(openStore(createCore().state), SyntaxError)
  assert.equal(values.get(key), 'broken')
})

// Optionally run with node --import fake-indexeddb/auto --test tests/core.test.mjs.
if (globalThis.indexedDB) {
  test('IndexedDB seeds once and commits only one competing edit', () => testConcurrentWriters('IndexedDB'))
}
