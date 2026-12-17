import {createCore} from '../web/core.mjs'
import type {Command,Run} from './types'

export const isLinuxSession=location.hostname==='127.0.0.1' &&
  (location.hash.startsWith('#orbit-native=')||!!sessionStorage.getItem('orbit-linux'))

export async function bindLinux(draw:()=>void){
  const invite=location.hash.slice('#orbit-native='.length)
  if(invite)history.replaceState({},'',location.pathname)
  const send=async(path:string,auth:string,body:object)=>{
    const resp=await fetch(path,{method:'POST',credentials:'omit',redirect:'error',
      referrerPolicy:'same-origin',headers:{'Content-Type':'application/json','Authorization':'Bearer '+auth},
      signal:(body as {name?:string}).name==='desktop.network'?AbortSignal.timeout(12000):undefined,
      body:JSON.stringify(body)})
    const reply=await resp.json()
    if(!resp.ok||reply.error)throw Error(reply.error||'Desktop service unavailable')
    return reply.value
  }
  const key=invite?await send('/pair',invite,{}):sessionStorage.getItem('orbit-linux')
  sessionStorage.setItem('orbit-linux',key)
  const remote:Run=(name,args={})=>send('/command',key,{name,args})
  const commands:Command[]=(await remote('system.describe')).filter((c:Command)=>c.name!=='desktop.open')
  const local=new Map<string,(a:any)=>unknown>()
  let core=createCore(await remote('snapshot.export'))
  let status=await remote('system.status')
  let refreshing=false
  async function refresh(force=false){
    if(refreshing&&!force)return
    refreshing=true
    try{
      const current=await remote('system.status')
      let changed=current.revision>core.state.revision
      if(changed){
        const value=await remote('snapshot.export')
        if(value.revision>core.state.revision)core=createCore(value)
      }
      changed ||= status.failure!==current.failure||String(current.activeTasks)!==String(status.activeTasks)
      status=current
      if(changed||force)draw()
    }catch(e:any){
      if(status.linux!=='failed'){status={...status,linux:'failed',failure:e.message};draw()}
      if(force)throw e
    }finally{refreshing=false}
  }
  function register(name:string,description:string,properties:Record<string,any>,required:string[],fn:(a:any)=>unknown,mutates=true){
    local.set(name,fn)
    commands.push({name,description,schema:{properties,required},mutates})
  }
  const run:Run=async(name,args={})=>{
    const meta=commands.find(c=>c.name===name)
    if(!meta)throw Error('Unknown command '+name)
    if(name==='system.describe'){
      const value=args.name?commands.find(c=>c.name===args.name):commands
      if(!value)throw Error('Unknown command')
      return structuredClone(value)
    }
    if(local.has(name)){
      const {properties,required}=meta.schema
      if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Expected an argument object')
      for(const k of required)if(!Object.hasOwn(args,k))throw Error('Missing '+k)
      for(const [k,v] of Object.entries(args)){
        const p=properties[k]
        if(!Object.hasOwn(properties,k)||typeof v!==p.type||(p.enum&&!p.enum.includes(v)))throw Error('Invalid '+k)
      }
      return local.get(name)!(structuredClone(args))
    }
    try{return await remote(name,args)}
    finally{if(meta.mutates)await refresh(true)}
  }
  // Avoid repeated service requests while an emulated desktop sits idle.
  // Mutations refresh immediately, with faster checks for active tasks.
  let lastCheck=performance.now()
  setInterval(()=>{
    if(document.hidden||refreshing)return
    if(document.documentElement.classList.contains('browser-vm') && !status.activeTasks?.length && performance.now()-lastCheck<4900)return
    lastCheck=performance.now()
    void refresh()
  },1250)
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh()})
  return {register,commands,run,read:(name:string,args?:object)=>core.run(name,args),
    start:()=>refresh(),get state(){return core.state},
    get status(){return {...status,active:status.activeTasks}}}
}
