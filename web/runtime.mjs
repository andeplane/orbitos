import {createCore} from './core.mjs'

const str = {type:'string'}
const withID = {id:str}
const guestAllowed = new Set([
  'object.list','object.get','object.resolve','object.create','object.update','object.backlinks',
  'object.link','object.unlink','history.list','system.status','system.describe'
])
const steps = new Set([...guestAllowed].filter(n=> n !== 'system.describe').concat(['linux.info','linux.capture','linux.export']))
const shellSteps = new Set(['linux.run','linux.import'])
const info = 'uname -a; id; cat /proc/uptime'

export function createSystem({store,boot,notify=()=>{},directory='/orbit'}) {
  const file=id=>directory+'/'+id+'.txt'
  let core = createCore(store.snapshot)
  const handlers = new Map()
  const commands = [...core.commands]
  const active = new Map()
  let tail = Promise.resolve()
  let linux = 'starting', failure = '', guest, starting
  const read = (name,args)=>core.run(name,args)
  let mirrorQueue = Promise.resolve()
  function mirror() {
    if (linux!=='ready') return
    // A disposable projection for grep, awk etc. The guest edits objects via
    // the CLI, so a partially written guest file can never corrupt the store.
    mirrorQueue=mirrorQueue.then(async()=>{
      if (linux!=='ready') return
      let lines=core.state.objects.map(o=>JSON.stringify(o)).join('\n')+'\n'
      if(new TextEncoder().encode(lines).length>2*1024*1024)
        lines='{"error":"Projection exceeds 2 MiB. Use orbit object.get with an ID."}\n'
      await guest.writeFile('/orbit/objects.jsonl',lines)
    }).catch(e=>notify('mirror.failed',e.message))
    return mirrorQueue
  }
  function register(name,description,properties,required,handler,mutates=true) {
    if (commands.some(c=>c.name===name)) throw Error('Duplicate action '+name)
    const schema = {type:'object',properties,required,additionalProperties:false}
    commands.push({name,description,schema,mutates})
    handlers.set(name,{handler,schema})
  }
  function serialize(fn) {
    const result = tail.then(fn)
    tail = result.catch(()=>{})
    return result
  }
  // Publish each change only after the browser has committed it. A failed save
  // leaves the live workspace unchanged. Never hold this lock during a guest call.
  async function commit(name,args) {
    const before = core.state
    const next = createCore(before)
    const result = next.run(name,args)
    if (next.state.revision !== before.revision) {
      try { await store.save(next.state,before.revision) }
      catch (e) {
        if (e.name==='ConflictError') {
          core = createCore(await store.load())
          await mirror()
          notify('reload')
        }
        throw e
      }
      core = next
      await mirror()
      notify(name,result)
    }
    return result
  }
  function run(name,args={}) {
    return dispatch(name,structuredClone(args))
  }
  async function dispatch(name,args) {
    if (handlers.has(name)) {
      const {schema,handler} = handlers.get(name)
      if (!args || typeof args!=='object' || Array.isArray(args)) throw Error('Expected an argument object')
      for (const key of schema.required) if (!Object.hasOwn(args,key)) throw Error('Missing '+key)
      for (const [key,val] of Object.entries(args)) {
        const rule=schema.properties[key]
        if (!Object.hasOwn(schema.properties,key) || typeof val!==rule.type || (rule.enum&&!rule.enum.includes(val)))
          throw Error('Invalid argument '+key)
      }
      return handler(args)
    }
    const cmd = core.commands.find(c=>c.name===name)
    if (!cmd?.mutates) return read(name,args)
    return serialize(()=>{
      if(active.size && (['snapshot.import','history.undo'].includes(name) || active.has(args.id)))
        throw Error('Pause the running task before editing it, importing or undoing.')
      return commit(name,args)
    })
  }

  function start(){
    if (starting && linux!=='failed') return starting
    linux = 'starting'
    failure = ''
    starting = Promise.resolve().then(()=>boot({
      onOutput:()=>{},onStatus:status=>{
        if(status==='Stopped'){
          linux='failed'
          failure='Linux stopped. Run linux.boot to restart.'
          notify('linux.failed')
        }
      },
      onRequest:({name,args={}})=>{
        if (!guestAllowed.has(name)) throw Error('Unavailable through guest CLI. Use orbit system.describe.')
        if(name==='system.describe') return commands.filter(c=>guestAllowed.has(c.name)).map(c=>c.name)
        return run(name,args)
      }
    })).then(async vm=>{
      guest=vm
      linux='ready'
      await mirror()
      notify('linux.ready')
      return vm
    }).catch(e=>{
      linux='failed'
      failure=String(e.message||e)
      notify('linux.failed')
      throw e
    })
    starting.catch(()=>{})
    return starting
  }
  register('system.status','Read Linux, storage and task state.',{},[],()=>({
    linux,failure,storage:store.mode,revision:core.state.revision,activeTasks:[...active.keys()],
    taskCommands:[...steps,...shellSteps],requiresShellGrant:[...shellSteps]}),false)
  register('system.describe','Discover commands, input schemas and effects.',{name:str},[],({name})=>{
    if(!name) return structuredClone(commands)
    const meta=commands.find(c=>c.name===name)
    if (!meta) throw Error('Unknown command '+name)
    return structuredClone(meta)
  },false)
  register('system.refresh','Read the latest saved workspace from this browser.',{},[],()=>serialize(async()=>{
    core=createCore(await store.load())
    await mirror()
    notify('reload')
    return core.state.revision
  }))
  register('linux.boot','Start Linux or retry a failed boot.',{},[],async()=>{ await start(); return linux })
  register('linux.run','Run a noninteractive command in this Linux session.',{command:str},['command'],
    async({command})=>(await start()).run(command))
  register('linux.info','Read kernel, user and uptime from the guest.',{},[],
    async()=>(await start()).run(info),false)
  register('linux.capture','Write Linux details to a note body.',withID,['id'],async({id})=>{
    const obj=read('object.get',{id})
    if(obj.type!=='note') throw Error('Choose a note to store Linux details')
    const revision=core.state.revision
    const body=await run('linux.info')
    return run('object.update',{id,body,expectedRevision:revision})
  })
  register('linux.export','Copy the object body to '+directory+'/<id>.txt.',withID,['id'],async({id})=>{
    const {body}=read('object.get',{id})
    await (await start()).writeFile(file(id),body)
    return file(id)
  })
  register('linux.import','Read '+directory+'/<id>.txt back into the object body.',withID,['id'],async({id})=>{
    read('object.get',{id})
    const revision=core.state.revision
    const body=await (await start()).readFile(file(id))
    return run('object.update',{id,body,expectedRevision:revision})
  })
  register('task.pause','Pause a task after the current step.',withID,['id'],({id})=>{
    const entry=active.get(id)
    if(!entry) throw Error('Task is not running in this tab')
    entry.pause=true
    return {id,pausing:true}
  })
  register('task.run','Run a command plan. Use restart to repeat. Use allowShell only after reviewing Linux commands and imports.',
    {...withID,restart:{type:'boolean'},allowShell:{type:'boolean'}},['id'],
    async({id,restart=false,allowShell=false})=>{
      const task=()=>read('object.get',{id})
      const first=task()
      if(first.type!=='task'||!first.steps.length) throw Error('Add at least one step to this task')
      if(active.has(id)) throw Error('This task is already active')
      if(first.cursor>=first.steps.length&&!restart) throw Error('Use restart to run a finished task again')
      const entry={pause:false}
      active.set(id,entry)
      const update=patch=>serialize(()=>commit('object.update',{id,...patch}))
      try {
        await update({status:'running',...(restart?{cursor:0,results:[]}:{})})
        while(task().cursor < task().steps.length) {
          if(entry.pause) return await update({status:'todo'})
          const {steps:plan,cursor,results}=task()
          const {name,args}=plan[cursor]
          let result
          try {
            if(!steps.has(name)&&!(allowShell&&shellSteps.has(name))) throw Error('Task step unavailable: '+name+(shellSteps.has(name)?'. Review this task and set allowShell to true.':''))
            const value=await run(name,args)
            const json=JSON.stringify(value)
            result={name,value:json.length>16000?json.slice(0,16000)+'…':value}
          } catch(e) {
            await update({status:'blocked',results:[...results.slice(0,cursor),{name,error:e.message}]})
            throw e
          }
          await update({results:[...results.slice(0,cursor),result],cursor:cursor+1,
            status:cursor+1===plan.length?'done':'running'})
          if(cursor+1<plan.length) await new Promise(resolve=>setTimeout(resolve,25))
        }
        return task()
      } finally {
        active.delete(id)
        notify('task.stopped',id)
      }
    })
  return {run,read,start,register,commands,get state(){return core.state},
    get status(){return {linux,failure,active:[...active.keys()],storage:store.mode}},
    stop(){guest?.stop()}}
}
