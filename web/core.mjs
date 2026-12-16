// Shared by the desktop and headless callers. No command evaluates user code.
const TYPES = ['document', 'note', 'record', 'table', 'task']
const STATUS = ['todo', 'running', 'blocked', 'done']
const HISTORY_SIZE = 100
const UNDO_BYTES = 512 * 1024
const MAX_REFERENCES = 256
const text = { type: 'string' }
const id = { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,128}$' }
const scalar = { type: ['string', 'boolean', 'number'] }
const integer = (maximum = Number.MAX_SAFE_INTEGER, minimum = 0) => ({ type: 'integer', minimum, maximum })
const array = items => ({ type: 'array', items })
const shape = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false })
const revision = { expectedRevision: { ...integer(), description: 'Only commit if the workspace revision matches.' } }
const step = shape({ name: { ...text, minLength: 1 }, args: { type: 'object' } }, ['name'])
const properties = {
  title: { ...text, pattern: '\\S' },
  body: text,
  refs: { ...array(id), uniqueItems: true, description: 'Ordered links to other objects by ID.' },
  fields: { type: 'object', additionalProperties: scalar },
  rows: array({ type: 'object', additionalProperties: { type: [...scalar.type, 'null'] } }),
  status: { enum: STATUS },
  steps: array(step),
  cursor: integer(),
  results: array({}),
}
const creation = { id, type: { enum: TYPES }, ...properties }
const stored = shape({ ...creation, createdAt: text, updatedAt: text }, ['id', 'type', 'title'])
const event = shape({ revision: integer(), name: text, id, summary: text, at: text },
  ['revision', 'name', 'summary', 'at'])
const inverse = shape({
  kind: { enum: ['remove', 'restore', 'patch'] }, id, index: integer(),
  old: stored, patch: shape({ ...properties, updatedAt: text }),
}, ['kind', 'id'])
const snapshotSchema = shape({
  version: { enum: [1] }, revision: integer(Number.MAX_SAFE_INTEGER - 1),
  objects: array(stored), history: array(event), undo: array(inverse),
}, ['version', 'objects'])

function check(ok, message) {
  if (!ok) throw new Error(message)
}

// Reject inputs that would be silently changed or dropped on persistence.
function checkJSON(value, depth = 0) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return
  check(depth < 64 && typeof value === 'object', 'Expected finite JSON data with at most 64 levels')
  if (Array.isArray(value)) {
    for (const item of value) checkJSON(item, depth + 1)
    return
  }
  check([null, Object.prototype].includes(Object.getPrototypeOf(value)), 'Expected a plain JSON object')
  for (const key of Object.keys(value)) {
    check(!['__proto__', 'constructor', 'prototype'].includes(key), 'Unsafe property name')
    checkJSON(value[key], depth + 1)
  }
}

// The discovery schemas also enforce input types. The graph adds checks that
// JSON Schema cannot express, such as ref integrity and valid task cursors.
function validate(schema, value, path = 'args') {
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  if (schema.type) {
    const choices = [schema.type].flat()
    check(choices.includes(kind) || (schema.type === 'integer' && Number.isSafeInteger(value)),
      `${path} must be ${choices.join(' or ')}`)
  }
  if (schema.enum) check(schema.enum.includes(value), `${path} must be one of ${schema.enum.join(', ')}`)
  if (schema.pattern) check(new RegExp(schema.pattern).test(value), `Invalid ${path}`)
  if (schema.minLength) check(value.length >= schema.minLength, `Empty ${path}`)
  if (schema.minimum !== undefined) check(value >= schema.minimum && value <= schema.maximum, `Invalid ${path}`)
  if (schema.items) {
    if (schema.uniqueItems) check(new Set(value).size === value.length, `Duplicate ID in ${path}`)
    value.forEach((item, i) => validate(schema.items, item, `${path}[${i}]`))
  }
  if (schema.type === 'object') {
    for (const key of schema.required ?? []) check(Object.hasOwn(value, key), `Missing ${path}.${key}`)
    for (const key of Object.keys(value)) {
      const rule = Object.hasOwn(schema.properties ?? {}, key) ? schema.properties[key] : schema.additionalProperties
      check(rule !== false, `Unknown field ${path}.${key}`)
      if (rule) validate(rule, value[key], `${path}.${key}`)
    }
  }
}

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const member of Object.values(value)) freeze(member)
    Object.freeze(value)
  }
  return value
}

function normalize(input, now) {
  const result = { body: '', refs: [], fields: {}, ...input }
  result.createdAt ||= now
  result.updatedAt ||= result.createdAt
  for (const key of ['createdAt', 'updatedAt']) {
    check(Number.isFinite(Date.parse(result[key])), `Invalid ${key} for ${input.id}`)
  }
  if (result.type === 'table') result.rows ??= []
  else check(!Object.hasOwn(input, 'rows'), 'Only tables have rows')
  if (result.type === 'task') {
    result.status ??= 'todo'
    result.steps = (result.steps ?? []).map(item => ({ args: {}, ...item }))
    result.results ??= []
    result.cursor ??= 0
    check(result.cursor <= result.steps.length, 'Task cursor exceeds step count')
    // Arbitrary task payloads must still fit inside args.snapshot.undo[i].old
    // after deletion. Otherwise a valid edit could make a backup unreadable.
    checkJSON(result, 4)
  } else {
    for (const key of ['status', 'steps', 'results', 'cursor']) {
      check(!Object.hasOwn(input, key), `Only tasks have ${key}`)
    }
  }
  return result
}

function graph(objects) {
  const index = new Map(objects.map(object => [object.id, object]))
  check(index.size === objects.length, 'Duplicate object ID')
  for (const object of objects) {
    for (const target of object.refs) {
      check(target !== object.id, 'An object cannot reference itself')
      check(index.has(target), `Missing reference ${target} in ${object.id}`)
    }
  }
  return index
}

function restore(raw) {
  checkJSON(raw)
  validate(snapshotSchema, raw, 'snapshot')
  const snapshot = structuredClone(raw)
  const now = new Date().toISOString()
  const objects = snapshot.objects.map(object => normalize(object, now))
  graph(objects)
  const revision = snapshot.revision ?? 0
  const history = (snapshot.history ?? []).slice(0, HISTORY_SIZE)
  history.forEach((item, i) => {
    check(item.revision <= revision && (!i || item.revision < history[i - 1].revision),
      'Invalid history revision order')
    check(Number.isFinite(Date.parse(item.at)), 'Invalid history timestamp')
  })
  return { version: 1, revision, objects, history, undo: (snapshot.undo ?? []).slice(-HISTORY_SIZE) }
}

function newId(type) {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  return type + '-' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

function withInverse(stack, item) {
  // Keep only the previous values of changed properties. An oversized change
  // forms an undo boundary so earlier edits cannot jump across it.
  const next = [...stack, item].slice(-HISTORY_SIZE)
  let bytes = 0
  for (let i = next.length - 1; i >= 0; i--) {
    bytes += new TextEncoder().encode(JSON.stringify(next[i])).byteLength
    if (bytes > UNDO_BYTES) return next.slice(i + 1)
  }
  return next
}

export function createCore(snapshot = { version: 1, objects: [] }) {
  let state = freeze(restore(snapshot))
  let index = graph(state.objects)
  const registry = new Map()
  function register(name, description, schema, handler, mutates = false) {
    registry.set(name, { name, description, schema, mutates, handler })
  }
  function get(key) {
    check(index.has(key), `Unknown object ${key}`)
    return index.get(key)
  }
  function backlinks(key) {
    get(key)
    return state.objects.filter(object => object.refs.includes(key))
  }
  function commit(name, summary, objects, undo, key, base = state) {
    const nextIndex = graph(objects)
    const revision = Math.max(base.revision, state.revision) + 1
    check(revision < Number.MAX_SAFE_INTEGER, 'Workspace revision exhausted')
    const entry = { revision, name, summary, at: new Date().toISOString() }
    if (key) entry.id = key
    const history = [entry, ...base.history].slice(0, HISTORY_SIZE)
    state = freeze({ version: 1, revision, objects, history, undo })
    index = nextIndex
    return entry
  }
  function edit(name, object, changes) {
    const patch = {}
    for (const [key, value] of Object.entries(changes)) {
      if (JSON.stringify(value) !== JSON.stringify(object[key])) patch[key] = object[key]
    }
    if (!Object.keys(patch).length) return object
    const updatedAt = new Date().toISOString()
    const next = normalize({ ...object, ...changes, updatedAt }, updatedAt)
    patch.updatedAt = object.updatedAt
    const undo = withInverse(state.undo, { kind: 'patch', id: object.id, patch })
    const objects = state.objects.map(item => item.id === object.id ? next : item)
    commit(name, `Updated ${next.title}`, objects, undo, next.id)
    return next
  }

  const byId = shape({ id }, ['id'])
  register('object.list', 'List objects or search by text, type and task status.',
    shape({ search: text, type: { enum: TYPES }, status: { enum: STATUS } }),
    ({ search = '', type, status }) => {
      const needle = search.trim().toLowerCase()
      return state.objects.filter(object => {
        if ((type && type !== object.type) || (status && status !== object.status)) return false
        return !needle || [object.id, object.title, object.body, JSON.stringify(object.fields),
          JSON.stringify(object.rows ?? [])].join('\n').toLowerCase().includes(needle)
      })
    })
  register('object.get', 'Read one object by its permanent ID.', byId, args => get(args.id))
  register('object.backlinks', 'Find objects that directly reference this object.', byId,
    args => backlinks(args.id))
  register('object.resolve', 'Expand live references into linked objects, stopping at repeated IDs and depth limits.',
    shape({ id, depth: integer(8) }, ['id']), ({ id, depth = 2 }) => {
      const seen = new Set()
      let budget = MAX_REFERENCES
      function walk(key, levels) {
        const object = get(key)
        if (seen.has(key)) return { id: key, title: object.title, type: object.type, repeated: true, linked: [] }
        seen.add(key)
        const linked = []
        for (const target of object.refs) {
          if (!levels || !budget) break
          budget--
          linked.push(walk(target, levels - 1))
        }
        return { ...object, linked, truncated: linked.length < object.refs.length }
      }
      return walk(id, depth)
    })
  register('object.create', 'Create a document, note, record, table or task. IDs are generated when omitted.',
    shape({ ...creation, ...revision }, ['type', 'title']), ({ expectedRevision, ...input }) => {
      const object = normalize({ ...input, id: input.id ?? newId(input.type) }, new Date().toISOString())
      const undo = withInverse(state.undo, { kind: 'remove', id: object.id })
      commit('object.create', `Created ${object.title}`, [...state.objects, object], undo, object.id)
      return object
    }, true)
  register('object.update', 'Update properties by ID. Pass full replacement values for fields, refs, rows and steps.',
    shape({ id, ...properties, ...revision }, ['id']), ({ id, expectedRevision, ...changes }) =>
      edit('object.update', get(id), changes), true)
  register('object.delete', 'Delete one object after all incoming references have been removed.',
    shape({ id, ...revision }, ['id']), ({ id }) => {
      const old = get(id)
      const incoming = backlinks(id)
      check(!incoming.length, `Still referenced by ${incoming.map(item => item.id).join(', ')}`)
      const undo = withInverse(state.undo, { kind: 'restore', id, old, index: state.objects.indexOf(old) })
      commit('object.delete', `Deleted ${old.title}`, state.objects.filter(item => item.id !== id), undo, id)
      return { id, deleted: true }
    }, true)
  const linkSchema = shape({ id, target: id, ...revision }, ['id', 'target'])
  register('object.link', 'Add a live reference from id to target.', linkSchema, ({ id, target }) => {
    const object = get(id)
    get(target)
    if (object.refs.includes(target)) return object
    return edit('object.link', object, { refs: [...object.refs, target] })
  }, true)
  register('object.unlink', 'Remove one reference without deleting the target.', linkSchema, ({ id, target }) => {
    const object = get(id)
    return edit('object.unlink', object, { refs: object.refs.filter(key => key !== target) })
  }, true)

  register('history.list', 'Read recent changes, newest first.', shape({ limit: integer(HISTORY_SIZE) }),
    ({ limit = HISTORY_SIZE }) => state.history.slice(0, limit))
  register('history.undo', 'Undo the most recent object edit. External actions are unaffected.',
    shape(revision), () => {
      const change = state.undo.at(-1)
      check(change, 'Nothing to undo')
      const objects = [...state.objects]
      const { kind, id } = change
      let title
      if (kind === 'restore') {
        check(change.old?.id === id && change.index <= objects.length, 'Invalid undo record')
        objects.splice(change.index, 0, normalize(change.old, new Date().toISOString()))
        title = change.old.title
      } else {
        const object = get(id)
        title = object.title
        const position = objects.indexOf(object)
        if (kind === 'remove') objects.splice(position, 1)
        else {
          check(change.patch, 'Invalid undo record')
          objects[position] = normalize({ ...object, ...change.patch }, object.updatedAt)
        }
      }
      return commit('history.undo', `Undid a change to ${title}`, objects, state.undo.slice(0, -1), id)
    }, true)
  register('snapshot.export', 'Export objects, references and history.', shape({}), () => structuredClone(state))
  register('snapshot.import', 'Replace this workspace with a validated snapshot. Starts a new undo stack.',
    shape({ snapshot: snapshotSchema, ...revision }, ['snapshot']), ({ snapshot }) => {
      const next = restore(snapshot)
      commit('snapshot.import', `Imported ${next.objects.length} objects`, next.objects, [], null, next)
      return state
    }, true)

  return {
    get state() { return state },
    commands: freeze(Array.from(registry.values(), ({ handler, ...metadata }) => metadata)),
    run(name, args = {}) {
      const command = registry.get(name)
      check(command, `Unknown command ${name}`)
      checkJSON(args)
      validate(command.schema, args)
      if (command.mutates && args.expectedRevision !== undefined) {
        check(state.revision === args.expectedRevision, `Revision conflict. Current revision is ${state.revision}`)
      }
      return command.handler(command.mutates ? structuredClone(args) : args)
    },
  }
}
