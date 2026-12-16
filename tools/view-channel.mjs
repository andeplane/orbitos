import {randomUUID} from 'node:crypto'

// The private Linux socket can drive the visible Orbit window. One paired
// window owns the stream at a time. Never retry an interrupted UI action.
export function createViewChannel() {
  let active
  const pending = new Map()
  const isView = name => typeof name === 'string' && /^(ui|ide)\.[a-z]+$/.test(name)
  function close() {
    if (!active) return
    const {res, timer} = active
    active = undefined
    clearInterval(timer)
    res.end()
    for (const {fail} of pending.values()) fail(Error('Desktop disconnected. Check the result before retrying.'))
  }
  function connect(res, commands) {
    if (!Array.isArray(commands) || commands.length > 64 ||
        !commands.every(c => isView(c?.name) && typeof c.description === 'string' && c.schema)) {
      throw Error('Invalid desktop command list')
    }
    close()
    res.writeHead(200, {'Content-Type':'application/x-ndjson','Cache-Control':'no-store'})
    const timer = setInterval(() => res.write('\n'), 15000)
    active = {res, commands, timer}
    res.once('close', () => { if (active?.res === res) close() })
    res.write('\n')
  }
  function complete({id, error, value}) {
    const call = pending.get(id)
    if (!call) return false
    if (error) call.fail(Error(String(error)))
    else call.finish(value ?? null)
    return true
  }
  async function dispatch(run, name, args = {}) {
    const commands = active?.commands ?? []
    if (name === 'system.describe' && !args?.name) return [...await run(name, args), ...commands]
    if (name === 'system.describe' && isView(args?.name)) {
      const command = commands.find(c => c.name === args.name)
      if (command) return command
    }
    if (!isView(name)) return run(name, args)
    if (!active) throw Error('Open the OrbitOS desktop first with orbit desktop.open')
    if (!commands.some(c => c.name === name)) throw Error('Unknown desktop command')
    if (pending.size >= 8 || active.res.writableNeedDrain) throw Error('The desktop is busy')
    const id = randomUUID()
    return new Promise((resolve,reject) => {
      const cleanup = () => { clearTimeout(timer); pending.delete(id) }
      const finish = result => { cleanup(); resolve(result) }
      const fail = error => { cleanup(); reject(error) }
      const timer = setTimeout(() => fail(Error('Desktop response timed out. Check the result before retrying.')), 45000)
      pending.set(id, {finish, fail})
      try { active.res.write(JSON.stringify({id, name, args}) + '\n') }
      catch (error) { fail(error) }
    })
  }
  return {connect, complete, dispatch, close}
}
