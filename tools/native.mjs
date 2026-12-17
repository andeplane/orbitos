#!/usr/bin/env node
// Per-user Debian desktop service. Only the user's private Unix socket and
// an explicitly launched, paired browser tab have session authority.
import {randomBytes, timingSafeEqual} from 'node:crypto'
import {createServer as httpServer} from 'node:http'
import {request as httpsRequest} from 'node:https'
import {createServer as socketServer, createConnection} from 'node:net'
import {spawn,execFile} from 'node:child_process'
import {homedir,arch,release} from 'node:os'
import {fileURLToPath} from 'node:url'
import {join,basename,extname,resolve} from 'node:path'
import {promisify} from 'node:util'
import {mkdirSync,lstatSync,readFileSync,renameSync,writeFileSync,realpathSync,unlinkSync,chmodSync,existsSync,accessSync,constants} from 'node:fs'
import {readFile} from 'node:fs/promises'
import {createSystem} from '../web/runtime.mjs'
import {createCore} from '../web/core.mjs'
import {seed} from '../web/seed.mjs'
import {createViewChannel} from './view-channel.mjs'

if(process.platform!=='linux'||!['x64','arm64'].includes(arch())||process.getuid()===0)
  throw Error('Run OrbitOS as your regular user in 64-bit Linux.')
process.umask(0o077)
const noOpen=process.argv.includes('--no-open')
const home=homedir()
const runtime=join(process.env.XDG_RUNTIME_DIR||join(home,'.local/state'),'orbitos')
const state=join(process.env.XDG_DATA_HOME||join(home,'.local/share'),'orbitos')
const project=join(home,'Orbit')
const files=join(project,'objects')
const socket=join(runtime,'control.sock')
const db=join(state,'workspace.json')
const web=realpathSync(fileURLToPath(new URL('../web/',import.meta.url)))
const local=join(home,'.local/bin')
process.env.PATH=local+':'+process.env.PATH
for(const dir of [state,runtime,project,files,local]){
  mkdirSync(dir,{recursive:true,mode:0o700})
  const info=lstatSync(dir)
  if(!info.isDirectory()||info.uid!==process.getuid()||(info.mode&0o022))
    throw Error('Use a private user-owned directory for '+dir)
}
chmodSync(runtime,0o700)
function send(request){
  return new Promise((ok,fail)=>{
    const c=createConnection(socket)
    let data=''
    c.on('error',fail).on('connect',()=>c.write(JSON.stringify(request)+'\n'))
    c.on('data',buf=>{data+=buf}).on('end',()=>{try{ok(JSON.parse(data))}catch(e){fail(e)}})
  })
}
if(existsSync(socket)){
  try {
    const reply=await send({name:noOpen?'system.status':'desktop.open',args:{}})
    if(reply.error)throw Error(reply.error)
    process.exit(0)
  }catch(e){if(e.code!=='ECONNREFUSED'||!lstatSync(socket).isSocket())throw e;unlinkSync(socket)}
}
const token=()=>randomBytes(32).toString('base64url')
function atomic(path,body){
  const tmp=path+'.'+token()+'.tmp'
  writeFileSync(tmp,body,{flag:'wx',mode:0o600,flush:true})
  renameSync(tmp,path)
}
function load(){return JSON.parse(readFileSync(db,'utf8'))}
if(!existsSync(db))atomic(db,JSON.stringify(createCore(seed).state))
const store={mode:'Linux disk',snapshot:load(),load,save(value,before){
  if(load().revision!==before)throw Object.assign(Error('Workspace changed on disk. Retry.'),{name:'ConflictError'})
  atomic(db,JSON.stringify(value))
}}
const apps={
  terminal:['xfce4-terminal','Terminal'],geany:['geany','Geany'],files:['thunar','Files'],
  browser:['firefox-esr','Firefox'],vscode:['code','Visual Studio Code'],cursor:['cursor','Cursor'],
  codex:['codex','Codex CLI'],claude:['claude','Claude Code']
}
function executable(exe){
  for(const dir of process.env.PATH.split(':')){
    if(!dir.startsWith('/'))continue
    const path=join(dir,exe)
    try{accessSync(path,constants.X_OK);return path}catch{}
  }
}
const installed=exe=>!!executable(exe)
function launch(program,args=[]){
  return new Promise((yes,no)=>{
    const proc=spawn(program,args,{detached:true,stdio:'ignore',cwd:project})
    proc.once('error',no)
    proc.once('spawn',()=>{proc.unref();yes({started:program})})
  })
}
const exec=promisify(execFile)
let workdir=project
const boot=async()=>({
  async run(command){
    // Each shell entry is a separate child. Record its final working directory.
    const mark=token()
    try {
      const {stdout}=await exec('/bin/bash',['-c',
        'exec 2>&1\ntrap \'printf "\\n'+mark+'%s" "$PWD"\' EXIT\n'+command],
        {cwd:workdir,timeout:30000,maxBuffer:2*1024*1024,env:{...process.env,ORBIT_OBJECTS:files}})
      const at=stdout.lastIndexOf('\n'+mark)
      if(at<0)return stdout
      workdir=stdout.slice(at+mark.length+1)
      return stdout.slice(0,at)
    }catch(e){
      if(e.code==='ENOENT')workdir=project
      throw Error(e.killed?'Command timed out':e.stdout?.split('\n'+mark)[0]?.trim()||'Command exited with status '+e.code)
    }
  },
  writeFile(path,body){atomic(join(files,basename(path)),body)},
  readFile(path){
    const target=join(files,basename(path))
    const stat=lstatSync(target)
    if(!stat.isFile()||stat.size>2097152)throw Error('Choose a regular file up to 2 MiB')
    return readFileSync(target,'utf8')
  },stop(){}
})
const system=createSystem({store,boot,directory:files})
const {register,run}=system
const appSchema={app:{type:'string',enum:Object.keys(apps)}}
const demo=existsSync('/etc/orbitos-demo')
const welcomed=join(state,'welcome-v1')
const profileFile=join(state,'profile.json')
function currentProfile(){
  if(!existsSync(profileFile))return null
  try{return JSON.parse(readFileSync(profileFile,'utf8'))}catch{return null}
}
const limits={company:100,role:100,goal:400,providers:160}
const profileSchema=Object.fromEntries(Object.keys(limits).map(k=>[k,{type:'string'}]))
let saving=false
register('desktop.personalize','Set local preferences and open a linked workspace for the first task.',
  profileSchema,[],async args=>{
    if(saving)throw Error('Setup is being saved. Try again in a moment.')
    const profile={}
    for(const [key,limit] of Object.entries(limits)){
      const text=(args[key]||'').trim()
      if(text.length>limit)throw Error('Please shorten '+key)
      profile[key]=text
    }
    if(!Object.values(profile).some(Boolean))return {}
    saving=true
    try{
      const previous=currentProfile()
      const {company,role,goal,providers}=profile
      if(previous && ['company','role','goal'].every(k=>profile[k]===previous[k])
          && load().objects.some(o=>o.id===previous.documentId)){
        profile.documentId=previous.documentId
      }else{
        const name=company&&company!=='Just me'?company:role||'My'
        const note=await run('object.create',{type:'note',title:name+' working notes',
          body:goal?'Collect sources, decisions and open questions for “'+goal+'”.':'Collect sources, decisions and open questions here.'})
        const refs=[note.id]
        if(goal){
          const task=await run('object.create',{type:'task',title:goal,body:'Use the linked notes to plan your next step.',
            refs:[note.id],steps:[]})
          refs.push(task.id)
        }
        const doc=await run('object.create',{type:'document',title:name+' workspace',refs,
          body:[role,goal].filter(Boolean).join('\n\n')||'Keep your project notes and tasks together here.'})
        profile.documentId=doc.id
      }
      atomic(profileFile,JSON.stringify(profile))
      return {documentId:profile.documentId}
    }finally{saving=false}
  })
const installers=['codex','claude','vscode','cursor']
const localInstaller=fileURLToPath(new URL('../deploy/apps/orbit-install',import.meta.url))
const installer=existsSync(localInstaller)?localInstaller:'/usr/local/bin/orbit-install'
const canLaunch=app=>!demo||!['codex','claude'].includes(app)
const installation={running:false,items:[]}
const installStatus=()=>structuredClone(installation)
async function installQueue(){
  try{
    for(const item of installation.items){
      if(item.status==='installed')continue
      item.status='installing'
      try{
        // No interactive shell, sudo, inherited credentials, user-defined URLs or flags.
        await exec(installer,[item.app],{cwd:home,timeout:45*60*1000,maxBuffer:16384,
          env:{HOME:home,PATH:'/usr/bin:/bin',LANG:'C.UTF-8'}})
        if(!installed(apps[item.app][0]))throw Error('Missing launcher')
        item.status='installed'
      }catch(error){
        item.status='failed'
        // The helper reports short, fixed errors. Never forward arbitrary process output.
        const message=error.stderr?.trim().match(/^orbit-install: ([A-Za-z0-9 .,_()-]{1,180})$/)
        item.error=message?.[1]||(error.killed?'Install timed out. Retry when connected.':
          'Install failed. Check the Linux connection and free space, then retry.')
      }
    }
  }finally{installation.running=false}
}
function startInstall(names){
  if(installation.running)throw Error('An installation is already in progress.')
  if(!names.length||names.length>installers.length||new Set(names).size!==names.length||
      names.some(app=>!installers.includes(app)))throw Error('Choose one or more distinct supported apps.')
  installation.items=names.map(app=>({app,status:installed(apps[app][0])?'installed':'queued'}))
  installation.running=true
  void installQueue()
  return installStatus()
}
register('desktop.welcome','Record the welcome screen as completed.',{},[],()=>{
  atomic(welcomed,'done\n')
  return true
})
const agentFile=join(state,'assist-provider')
const providers=['codex','claude']
const agentSchema={provider:{type:'string',enum:providers}}
function selectedAgent(){
  if(existsSync(agentFile)){
    const saved=readFileSync(agentFile,'utf8').trim()
    // An explicit "none" overrides the onboarding profile, even on restart.
    return providers.includes(saved)?saved:null
  }
  const choices=(currentProfile()?.providers||'').split(',').filter(v=>['OpenAI','Anthropic'].includes(v))
  if(choices.length!==1)return null
  return choices[0]==='OpenAI'?'codex':'claude'
}
function saveAgent(provider){
  atomic(agentFile,provider+'\n')
  return {provider:provider==='none'?null:provider}
}
register('desktop.configureAgent','Choose a default assistant or clear the choice without launching it.',
  {provider:{type:'string',enum:[...providers,'none']}},['provider'],({provider})=>saveAgent(provider))
function loginState(program,provider){
  // Status output can contain account details. Inspect only the exit code,
  // outside the user's project and without an interactive terminal.
  return new Promise(resolve=>{
    const args=provider==='codex'?['login','status']:['auth','status']
    const proc=spawn(program,args,{cwd:'/',stdio:'ignore',timeout:6000,killSignal:'SIGKILL'})
    proc.once('error',()=>resolve('unknown'))
    proc.once('close',code=>resolve(code===0?'signed-in':code===1?'signed-out':'unknown'))
  })
}
register('desktop.agentStatus','Check the preferred assistant and its local CLI sign-in status.',
  {},[],async()=>{
    const provider=selectedAgent()
    const program=provider&&executable(provider)
    const result={provider,demo,installed:!!program}
    if(demo)return {...result,state:'private-only'}
    if(!provider)return {...result,state:'unconfigured'}
    if(!program)return {...result,state:'missing'}
    return {...result,state:await loginState(program,provider)}
  },false)
register('desktop.assist','Start an interactive coding assistant in Xfce Terminal.',
  agentSchema,[],({provider})=>{
    if(demo) throw Error('Coding assistants are disabled in this demo. Use the local launcher or a native VM.')
    provider??=selectedAgent()
    return launch('orbit-assist',provider?['--window',provider]:['--window'])
  })
register('desktop.connectAgent','Open the selected assistant and remember it for future Assist sessions.',
  agentSchema,['provider'],async({provider})=>{
    const result=await run('desktop.assist',{provider})
    // The client handles sign-in. Only the launcher preference belongs here.
    saveAgent(provider)
    return result
  })
register('desktop.screenshot','Save the visible Xfce screen in ~/Orbit/Screenshots. The PNG remains local.',{},[],async()=>{
  const {stdout}=await exec('orbit-screenshot',[],{timeout:20000})
  return {path:stdout.trim()}
})
register('desktop.apps','List native Linux applications and available installers.',{},[],()=>
  Object.entries(apps).map(([app,[exe,title]])=>({app,title,installed:installed(exe),
    installable:installers.includes(app),launchable:canLaunch(app)})),false)
register('desktop.launch','Launch a native Linux application.',appSchema,['app'],({app})=>{
  const [exe,title]=apps[app]
  if(!canLaunch(app))throw Error('Use a private VM to launch and sign in to coding assistants.')
  if(!installed(exe))throw Error('Install '+title+' first')
  if(['codex','claude'].includes(app))return launch('xfce4-terminal',['--execute',exe])
  return launch(exe,['files','vscode','cursor'].includes(app)?[project]:[])
})
// The Pages kiosk has its own --no-remote profile. Let Firefox open a private
// window outside it without forwarding any workspace data or browser grants.
register('desktop.chatgpt','Open ChatGPT in a new private Firefox window.',{},[],()=>
  launch('firefox-esr',['--private-window','https://chatgpt.com/']))
register('desktop.install','Install a verified app for this Linux account. Follow desktop.installStatus.',
  {app:{type:'string',enum:installers}},['app'],({app})=>startInstall([app]))
register('desktop.installAll','Install all missing apps, or a comma-separated selection, one at a time.',
  {apps:{type:'string',description:'Optional comma-separated list of codex,claude,vscode,cursor'}},[],
  ({apps})=>startInstall(apps===undefined?installers:apps.split(',',installers.length+1)))
register('desktop.installStatus','Read this session’s most recent installation and any per-app errors.',
  {},[],installStatus,false)
register('desktop.platform','Identify the running system and workspace paths.',{},[],()=>({
  arch:arch(),kernel:release(),project,files,backend:'native',demo,profile:currentProfile(),firstRun:!existsSync(welcomed)
}),false)
const mountRoot='/mnt/host'
const mountName=/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
async function hostMount(signal){
  const table=await readFile('/proc/self/mountinfo',{encoding:'utf8',signal})
  const rows=table.split('\n').filter(row=>row.split(' ')[4]===mountRoot)
  // A plain directory or an ambiguous stack of mounts is not a host share.
  if(rows.length===1 && /^fuse(?:\.[^ ]+)? /.test(rows[0].split(' - ')[1]))return rows[0]
}
async function scanMounts(signal){
  const before=await hostMount(signal)
  if(!before)return []
  // Keep potentially stalled FUSE calls out of the service's filesystem pool.
  // -P ignores symlinks. NUL separators preserve filenames containing newlines.
  const {stdout}=await exec('/usr/bin/find',['-P',mountRoot,'-mindepth','1','-maxdepth','1',
    '-type','d','-printf','%f\\000%m\\000'],{signal,killSignal:'SIGKILL',maxBuffer:512*1024,env:{LC_ALL:'C'}})
  if(await hostMount(signal)!==before)return []
  const entries=stdout.split('\0'),shares=[]
  for(let i=0;i+1<entries.length;i+=2){
    const name=entries[i],mode=entries[i+1]
    if(mountName.test(name)&&/^[0-7]{1,4}$/.test(mode))
      shares.push({name,path:join(mountRoot,name),writable:Boolean(parseInt(mode,8)&0o200)})
  }
  return shares.sort((a,b)=>a.name.localeCompare(b.name))
}
let scanning
function listMounts(){
  if(scanning)return scanning
  const signal=AbortSignal.timeout(3000)
  // Stop waiting even if the kernel has not yet reaped a blocked finder.
  const deadline=new Promise(resolve=>signal.addEventListener('abort',()=>resolve([]),{once:true}))
  scanning=Promise.race([scanMounts(signal),deadline]).catch(()=>[]).finally(()=>{scanning=undefined})
  return scanning
}
register('mounts.list','List available host shares with name, Linux path and owner write access.',
  {},[],listMounts,false)
register('mounts.open','Open a listed host share in Thunar by name.',
  {name:{type:'string',pattern:mountName.source}},['name'],async({name})=>{
    if(!mountName.test(name))throw Error('Invalid share name')
    const share=(await listMounts()).find(item=>item.name===name)
    if(!share)throw Error('Host share unavailable')
    return launch('thunar',[share.path])
  })
// Probe from Linux itself. One fixed HEAD request, no credentials or redirects.
// Abort covers name resolution and TLS as well as the HTTP response.
let checking, lastCheck, retryAt=0
function networkStatus({refresh=false}){
  if(checking)return checking
  if(!refresh&&lastCheck&&performance.now()<retryAt)return lastCheck
  checking=new Promise(resolve=>{
    const request=httpsRequest('https://deb.debian.org/debian/dists/trixie/InRelease',{
      method:'HEAD',family:4,agent:false,rejectUnauthorized:true,signal:AbortSignal.timeout(5000)
    },response=>{
      response.resume()
      resolve(response.statusCode===200)
    })
    request.once('error',()=>resolve(false))
    request.end()
  }).then(online=>{
    retryAt=performance.now()+10000
    lastCheck={online,checkedAt:Date.now()}
    return lastCheck
  }).finally(()=>{checking=undefined})
  return checking
}
register('desktop.network','Check whether Linux can reach Debian over HTTPS. Results are cached for ten seconds.',
  {refresh:{type:'boolean'}},[],networkStatus,false)
const view=createViewChannel()
let origin,grant,session
register('desktop.open','Open the native session in the default web browser.',{},[],()=>{
  // Firefox's first launch on an emulated machine can take several minutes.
  // A new launch invalidates the previous invitation immediately.
  grant={value:token(),expires:Date.now()+300000}
  return launch('xdg-open',[origin+'/#orbit-native='+grant.value]).catch(()=>{
    grant=null
    throw Error('Cannot open OrbitOS. Check xdg-open and your default browser.')
  })
})
const typed={'.html':'text/html','.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.svg':'image/svg+xml'}
function matches(a,b){
  return !!a&&!!b&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b))
}
const http=httpServer(async(req,res)=>{
  const end=(status,result)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(result))}
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Frame-Options','DENY')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','same-origin')
  res.setHeader('Content-Security-Policy',"default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if(!origin||'http://'+req.headers.host!==origin)return end(403,{error:'Invalid host'})
  try{
    if(req.method==='GET'){
      const file=req.url==='/'?'index.html':req.url.slice(1)
      if(!/^[a-zA-Z0-9._/-]+$/.test(file)||file.includes('..'))return end(404,{})
      if(file==='view.mjs'){
        const script=await readFile(new URL('./view.mjs',import.meta.url))
        res.writeHead(200,{'Content-Type':'text/javascript'});res.end(script);return
      }
      const path=realpathSync(resolve(web,file))
      const mime=typed[extname(path)]
      if(!mime||!path.startsWith(web+'/'))return end(404,{})
      const data=file==='index.html'
        ? (await readFile(path,'utf8')).replace('src="app.mjs"','src="view.mjs"')
        : await readFile(path)
      res.writeHead(200,{'Content-Type':mime});res.end(data);return
    }
    if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')
      return end(403,{error:'Use the local desktop'})
    const auth=req.headers.authorization?.slice(7)
    if(req.url==='/pair'&&grant&&Date.now()<grant.expires&&matches(auth,grant.value)){
      view.close();grant=null;session=token();return end(200,{value:session})
    }
    if(!['/command','/view','/view-result'].includes(req.url)||!matches(auth,session))return end(403,{error:'Reopen Orbit from the application menu.'})
    const chunks=[]
    let size=0
    for await(const chunk of req){
      if((size+=chunk.length)>16*1024*1024)return end(413,{error:'Request too large'})
      chunks.push(chunk)
    }
    if(!matches(auth,session))return end(403,{error:'Session changed'})
    const body=JSON.parse(Buffer.concat(chunks))
    if(req.url==='/view')return view.connect(res,body.commands)
    if(req.url==='/view-result')return end(200,{value:view.complete(body)})
    const {name,args}=body
    if(name==='desktop.open')throw Error('Use the local launcher to open a session')
    end(200,{value:await run(name,args)})
  }catch(e){if(!res.headersSent)end(e.code==='ENOENT'?404:400,{error:e.message})}
})
const server=socketServer(client=>{
  let text='',received=false
  client.setEncoding('utf8')
  client.on('error',()=>{})
  client.on('data',async chunk=>{
    if(received)return
    text+=chunk
    if(text.length>16777216)return client.destroy()
    if(!text.includes('\n'))return
    received=true
    try{
      const {name,args}=JSON.parse(text)
      const value=await view.dispatch(run,name,args)
      client.end(JSON.stringify({value})+'\n')
    }catch(e){client.end(JSON.stringify({error:e.message})+'\n')}
  })
})
await system.start()
await new Promise(resolve=>http.listen(0,'127.0.0.1',resolve))
origin='http://127.0.0.1:'+http.address().port
await new Promise(resolve=>server.listen(socket,resolve))
chmodSync(socket,0o600)
console.log('OrbitOS native service ready on '+socket)
for(const sig of ['SIGINT','SIGTERM'])process.on(sig,()=>{
  view.close();server.close();http.close();process.exit(0)
})
if(!noOpen)await run('desktop.open')
