// Native-only entry point. The desktop module finishes pairing before
// this module advertises commands on the user's private control socket.
import './app.mjs'

const key = sessionStorage.getItem('orbit-linux')
const {commands, run} = window.orbit
const views = commands.filter(c => /^(ui|ide)\./.test(c.name) && c.name !== 'ui.disconnect')
const exposed = new Set(views.map(c => c.name))

function post(path, data) {
  return fetch(path, {method:'POST', redirect:'error', credentials:'omit',
    headers:{Authorization:'Bearer '+key, 'Content-Type':'application/json'},
    body:JSON.stringify(data)})
}

async function handle({id,name,args}) {
  let reply
  try {
    if (!exposed.has(name)) throw Error('Unknown desktop command')
    // A CLI operation may have just created the object, even in a hidden tab.
    await run('system.refresh')
    reply = {id, value:await run(name,args)}
  } catch (error) { reply = {id, error:error.message} }
  const response = await post('/view-result',reply)
  await response.text()
}

async function listen() {
  while (true) {
    try {
      const stream = await post('/view',{commands:views})
      if (!stream.ok) return
      const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader()
      let rest = ''
      for (;;) {
        const {value,done} = await reader.read()
        if (done) return
        const lines = (rest + value).split('\n')
        rest = lines.pop()
        for (const line of lines) if (line) await handle(JSON.parse(line))
      }
    } catch {
      // Reconnect after a network interruption without repeating any action.
      await new Promise(resolve => setTimeout(resolve,2500))
    }
  }
}
if (key) void listen()
