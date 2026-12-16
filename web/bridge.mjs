// Both endpoints check the same permissions. A new desktop command stays private
// until it has an explicit entry here, even if its registry says it's read-only.
const readable = new Set(['object.list', 'object.get', 'object.resolve', 'object.backlinks', 'history.list'])
const writable = new Set(['object.create', 'object.update', 'object.link', 'object.unlink'])
const fields = new Set(['id', 'type', 'title', 'body', 'refs', 'fields', 'rows', 'target', 'expectedRevision'])

export function bridgeCommands(commands, write) {
  return commands.flatMap(command => {
    const {name, mutates, schema} = command
    if (readable.has(name) && mutates === false) return [command]
    if (!write || !writable.has(name) || mutates !== true) return []
    const properties = Object.fromEntries(Object.entries(schema.properties).filter(([key]) => fields.has(key)))
    const description = name === 'object.update'
      ? 'Edit an object. Fields, refs and rows replace the corresponding values in full.'
      : command.description
    return [{...command, description, schema: {...schema, properties}}]
  })
}

export function checkCall(command, args) {
  if (!command) throw new Error('Command unavailable in this session.')
  if (!args || typeof args !== 'object' || Array.isArray(args) ||
      Object.keys(args).some(key => !Object.hasOwn(command.schema.properties, key))) {
    throw new Error('Arguments outside the allowed command schema.')
  }
}

// Only tabs opened with an explicit one-time link connect. No browser storage,
// model provider, token in a request URL, or communication with external hosts.
export function connectBridge({run, commands, onStatus = () => {}}) {
  const {location, history} = window
  const match = /^#orbit-pair=(\d{13}\.[\w-]{43})$/.exec(location.hash)
  if (!match) return () => {}
  history.replaceState(history.state, '', location.pathname + location.search)
  if (location.protocol !== 'http:' || location.hostname !== '127.0.0.1') return () => {}

  const controller = new AbortController()
  let session, write = false
  async function request(path, token, body = {}) {
    const closing = path === 'close'
    const response = await fetch(location.origin + '/_orbit/' + path, {
      method: 'POST', redirect: 'error', credentials: 'omit', referrerPolicy: 'same-origin',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: JSON.stringify(body), signal: closing ? undefined : controller.signal, keepalive: closing,
    })
    if (!response.ok) throw new Error('Session unavailable.')
    return response.json()
  }

  function disconnect() {
    if (controller.signal.aborted) return
    controller.abort()
    window.removeEventListener('pagehide', disconnect)
    if (session) void request('close', session).catch(() => {})
    onStatus('disconnected', {write})
  }

  async function listen() {
    const pair = await request('pair', match[1])
    session = pair.session
    write = pair.write === true
    if (controller.signal.aborted) return
    const allowed = bridgeCommands(typeof commands === 'function' ? commands() : commands, write)
    onStatus('connected', {write})
    while (!controller.signal.aborted) {
      const {id, name, args} = await request('poll', session)
      if (!id || controller.signal.aborted) continue
      const reply = {id}
      try {
        checkCall(allowed.find(command => command.name === name), args)
        reply.value = await run(name, args)
      } catch (error) {
        reply.error = String(error.message || error)
      }
      await request('reply', session, reply)
    }
  }
  window.addEventListener('pagehide', disconnect)
  void listen().catch(disconnect)
  return disconnect
}
