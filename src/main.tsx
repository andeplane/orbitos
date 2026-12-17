import {useRef,useEffect,useState,useLayoutEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {flushSync} from 'react-dom'
import {boot} from '../web/linux/guest.js'
import {seed} from '../web/seed.mjs'
import {createCore} from '../web/core.mjs'
import {openStore} from '../web/storage.mjs'
import {createSystem} from '../web/runtime.mjs'
import {connectBridge} from '../web/bridge.mjs'
import {Graph} from './Graph'
import {Icon} from './Icon'
import {Palette} from './Palette'
import {Editor} from './Editor'
import {Network,NetworkProvider} from './Network'
import {Apps} from './Apps'
import {Welcome} from './Welcome'
import {tourSteps,type TourStep} from './Tour'
import {IDE,findInIDE} from './IDE'
import {isLinuxSession as native,bindLinux} from './native'
import type {Item,Command,Run} from './types'

type Status={linux:string,failure:string,storage:string,active:string[]}
type HistoryEntry={revision:number,name:string,id?:string,summary:string,at:string}
type API={
  run:Run, read:(name:string,args?:object)=>any, start:()=>Promise<unknown>,
  register:(name:string,description:string,properties:object,required:string[],fn:(a:any)=>unknown,mutates?:boolean)=>void,
  commands:Command[], status:Status, state:{objects:Item[],revision:number,history:HistoryEntry[],undo:unknown[]}
}
const tabs={collection:'All objects',tasks:'Tasks',graph:'Object graph',history:'History',ide:'Code editor',terminal:'Terminal',settings:'System'}
type Tab=keyof typeof tabs
const labels={document:'Document',table:'Table',task:'Task',record:'Record',note:'Note'}
const statusText={todo:'To do',running:'Running',blocked:'Blocked',done:'Done'}
type Modal={kind:'welcome'|'create'|'edit'|'link'|'import'|'delete'|'palette',id?:string,initial?:string,type?:Item['type'],tour?:TourStep}
type Route={view:Tab,id?:string}
const mount=document.getElementById('root')!
const root=createRoot(mount)
async function connectSystem(){
  if(native)return await bindLinux(draw) as unknown as API
  const store=await openStore(createCore(seed as any).state)
  return createSystem({store,boot,notify:(event:string,value?:string)=>{
  if(event==='mirror.failed')flash(value || 'Guest projection failed')
  draw()
  }} as any) as unknown as API
}
const system=await connectSystem().catch(e=>{
  mount.textContent='Unable to open the workspace. '+e.message
  mount.style.cssText='color:white;padding:32px'
  throw e
})
const {run,register}=system
const list=()=>system.state.objects
const get=(id?:string)=>list().find(o=>o.id===id)
const byRef=(o:Item)=>o.refs.map(id=>get(id)!).filter(Boolean)
const platform=native?await run('desktop.platform'):null
if(platform?.demo)document.documentElement.classList.add('browser-vm')
let route:Route={view:'collection',id:get(platform?.profile?.documentId)?.id??list()[0]?.id}
const previous:Route[]=[]
let modal:Modal|undefined=platform?.firstRun?{kind:'welcome'}:undefined
let hidden=false,zoom=false,sidebar=innerWidth>760
let position:{x:number,y:number}|undefined
let toast='',timer:number
let bridge='',disconnect=()=>{}
let consoleText=(native?'Native Debian   /   Bash · Commands run as your Linux user':'Buildroot preview   /   BusyBox shell')+'\nTry uname -a or orbit system.describe\n\n'
let codeId:string|undefined,codeOutput='',codeBusy=false
let consoleBusy=false
const shellHistory:string[]=[]
const views=new Map<string,string>()
let filter=''
let query=''
const selected=()=>get(route.id)
function draw(){flushSync(()=>root.render(native?<NetworkProvider run={run}><Desktop/></NetworkProvider>:<Desktop/>))}
function flash(text:string){
  clearTimeout(timer)
  toast=text
  draw()
  timer=window.setTimeout(()=>{toast='';draw()},4000)
}
function action(name:string,args:Record<string,unknown>={}){
  return run(name,args).catch(e=>{flash(e.message);return undefined})
}
function popup(m?:Modal){
  if(native&&modal?.kind==='welcome'&&m?.kind!=='welcome')void action('desktop.welcome')
  modal=m;draw()
}
function go(next:Route,push=true){
  if(push&&JSON.stringify(route)!==JSON.stringify(next)){
    previous.push(route);if(previous.length>80)previous.shift()
  }
  route=next;hidden=false;filter='';query=''
  if(innerWidth<=760)sidebar=false
  draw()
  document.querySelector('#view')?.scrollTo(0,0)
  if(next.view==='terminal')document.getElementById('shell')?.focus()
  return route
}
const str={type:'string'}
const oneOf=(...values:string[])=>({...str,enum:values})
const source=(id:string)=>{
  const file=get(id)
  if(!file||!['document','note'].includes(file.type))throw Error('Select a note or document as source')
  return file
}
register('ide.open','Open a note or document in the code editor.',{id:str},['id'],({id})=>{
  source(id);codeId=id;codeOutput='';return go({view:'ide'})
})
register('ide.new','Create a source object and open it in the code editor.',
  {title:str,language:oneOf('sh','javascript','json','text')},['title'],async({title,language='sh'})=>{
    const item=await run('object.create',{type:'note',title,fields:{language}})
    await run('ide.open',{id:item.id});return item
  })
register('ide.save','Save a source object.',{id:str,body:str,expectedRevision:{type:'number'}},['id','body'],args=>{
  source(args.id);return run('object.update',args)
})
register('ide.run','Run the contents of a shell source as your current Linux user.',{id:str,body:str},['id'],async({id,body})=>{
  const file=source(id)
  if(file.fields.language!=='sh')throw Error('Only Shell sources can run')
  if(codeBusy)throw Error('Still running the previous script')
  codeBusy=true;codeOutput='Running…';draw()
  try{codeOutput=await run('linux.run',{command:body??file.body});return codeOutput}
  catch(e:any){codeOutput=e.message;throw e}
  finally{codeBusy=false;draw()}
})
register('ide.find','Find a literal string in the open editor.',{query:str},[],({query})=>findInIDE(query))
if(!native)register('ide.server','Open your local code-server container on port 8443.',{},[],()=>{
  window.open('http://127.0.0.1:8443/','_blank','noopener,noreferrer');return true
})
if(native)register('ui.welcome','Take the quick tour or personalize this workspace.',{},[],()=>{popup({kind:'welcome'});return true})
if(native)register('ui.tour','Show a lesson about sample readings, internet access or ChatGPT.',{step:oneOf(...tourSteps)},[],({step='sky'})=>{
  popup({kind:'welcome',tour:step});return true
})
if(native)register('ui.network','Show the internet status and connection help.',{},[],()=>{
  document.getElementById('internet-panel')?.showPopover()
  return true
})
register('ui.open','Open an object in the workspace.',{id:str},['id'],({id})=>{
  system.read('object.get',{id})
  return go({view:'collection',id})
})
register('ui.view','Open a workspace view or terminal.',{view:oneOf(...Object.keys(tabs))},['view'],({view})=>go({view}))
register('ui.back','Go to the previous view.',{},[],()=>go(previous.pop()||{view:'collection'},false))
register('ui.state','Read the current desktop, selection and window state.',{},[],()=>({
  ...route,hidden,zoom,sidebar,position,dialog:modal?.kind,filter,query,views:Object.fromEntries(views)
}),false)
register('ui.window','Close, reopen, zoom, move or toggle the sidebar.',
  {action:oneOf('close','minimize','show','zoom','sidebar','move'),x:{type:'number'},y:{type:'number'}},['action'],({action,x,y})=>{
  if(action==='move'){
    if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('Provide x and y in screen pixels')
    const w=document.getElementById('window')!
    position={x:Math.max(0,Math.min(innerWidth-w.offsetWidth,x)),y:Math.max(38,Math.min(innerHeight-80,y))}
  }
  if(action==='sidebar')sidebar=!sidebar
  if(action==='zoom'){zoom=!zoom;position=undefined}
  hidden=['minimize','close'].includes(action)
  if(action==='close'){zoom=false;position=undefined}
  draw()
  return {hidden,sidebar,zoom,position}
})
register('ui.table','Choose a table or chart view for an object.',{id:str,mode:oneOf('chart','table')},['id','mode'],({id,mode})=>{
  if(get(id)?.type!=='table')throw Error('Choose a table object')
  views.set(id,mode);draw();return mode
})
register('ui.filter','Filter the current object list by type, task status or text.',{filter:str,query:str},[],(args)=>{
  filter=args.filter??filter;query=args.query??query;draw();return {filter,query}
})
register('ui.dialog','Open a command, create, link, import, delete or edit dialog.',
  {kind:oneOf('palette','create','edit','link','delete','import','dismiss'),id:str,initial:str,type:oneOf(...Object.keys(labels))},['kind'],args=>{
    if(['edit','delete','link'].includes(args.kind))system.read('object.get',{id:args.id??route.id})
    popup(args.kind==='dismiss'?undefined:{id:route.id,...args});return args.kind
  })
register('ui.download','Download a JSON workspace snapshot.',{},[],()=>{
  const data=new Blob([JSON.stringify(system.state,null,2)],{type:'application/json'})
  const a=document.createElement('a');a.href=URL.createObjectURL(data)
  a.download='OrbitOS-r'+system.state.revision+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);return a.download
})
register('ui.disconnect','Disconnect the local agent bridge.',{},[],()=>{disconnect();return true})
register('ui.clear','Clear the terminal transcript.',{},[],()=>{consoleText='';draw();return true})
register('ui.shell','Run a Linux command and append the output to Terminal.',{command:str},['command'],async({command})=>{
  if(consoleBusy)throw Error('A shell command is still running')
  consoleBusy=true;consoleText+='orbit # '+command+'\n';shellHistory.push(command);draw()
  try{
    const result=await run('linux.run',{command})
    consoleText+=result+(result.endsWith('\n')?'':'\n')
    return result
  }catch(e:any){consoleText+=e.message+'\n';throw e}
  finally{consoleBusy=false;consoleText=consoleText.slice(-100000);draw();document.getElementById('shell')?.focus()}
})
const open=(id:string)=>void action('ui.open',{id})
const view=(view:Tab)=>void action('ui.view',{view})
const win=(actionName:string)=>void action('ui.window',{action:actionName})
const dialog=(m:Modal)=>void action('ui.dialog',m)
const close=()=>popup()
const palette=(initial?:string)=>dialog(initial?{kind:'palette',initial}:{kind:'palette'})
const newItem=(type:Item['type']='document')=>dialog({kind:'create',type})
function Clock(){
  const [now,set]=useState(new Date())
  useEffect(()=>{const t=setInterval(()=>set(new Date()),10000);return()=>clearInterval(t)},[])
  return <time>{new Intl.DateTimeFormat('en-GB',{weekday:'short',day:'numeric',month:'short'}).format(now)}&ensp;{now.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'})}</time>
}
function Topbar(){
  const {linux,storage}=system.status
  return <header id="bar">
    <button className="brand" onClick={()=>view('settings')}><Icon name="orbit" size={25}/>OrbitOS</button>
    <button className="menu" onClick={()=>view('collection')}>Workspace</button>
    <button className="menu" onClick={()=>palette()}>Commands</button>
    {native&&<button className="menu" onClick={()=>action('ui.welcome')}>Welcome</button>}
    {native&&<button className="menu" onClick={()=>platform.demo?action('ui.tour',{step:'chatgpt'}):action('desktop.assist')}>Assist</button>}
    <div className="grow"/>
    {storage==='Memory'&&<button onClick={()=>view('settings')}>Unsaved session</button>}
    {bridge&&<button onClick={()=>view('settings')}>MCP · {bridge}</button>}
    <button className={'kernel '+linux} onClick={()=>view(linux==='failed'?'settings':'terminal')}>{(!native||linux!=='ready')&&<i/>}{linux==='ready'?(native?'Debian 64-bit':'Linux preview'):linux==='starting'?'Booting Linux':'Linux stopped'}</button>
    {native&&<Network demo={platform.demo}/>}
    <button aria-label="Search commands" onClick={()=>palette()}><Icon name="search" size={17}/></button>
    <Clock/>
  </header>
}
function Launcher(){
  return <nav id="dock" aria-label="Launcher">
    {(['collection','tasks','graph','ide','terminal','command','settings'] as const).map(t=>{
      const label=t==='command'?'Command palette':t==='collection'?'Workspace':tabs[t]
      return <button key={t} data-label={label} aria-label={label} className={t+(!hidden&&route.view===t?' active':'')} onClick={()=>{
        if(t==='command')palette()
        else if(t==='collection'&&hidden)win('show')
        else view(t)
      }}><span className="tile"><Icon name={t==='ide'?'code':t} size={29}/></span></button>
    })}
  </nav>
}
type HostFolder={name:string,path:string,writable:boolean}
function HostFolders(){
  const [folders,setFolders]=useState<HostFolder[]>([])
  useEffect(()=>{
    let live=true, busy=false
    const update=async()=>{
      if(busy||document.hidden)return
      busy=true
      try{
        const result=await run('mounts.list')
        if(live)setFolders(result)
      }catch{if(live)setFolders([])}
      finally{busy=false}
    }
    void update()
    const timer=setInterval(update,20000)
    document.addEventListener('visibilitychange',update)
    window.addEventListener('focus',update)
    return ()=>{
      live=false
      clearInterval(timer)
      document.removeEventListener('visibilitychange',update)
      window.removeEventListener('focus',update)
    }
  },[])
  if(!folders.length)return null
  return <>
    <div className="rail-heading">My Computer</div>
    <nav aria-label="My Computer">
      {folders.map(({name,path,writable})=><button key={name} title={path} onClick={()=>action('mounts.open',{name})}>
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20"/>
        </svg>
        <span>{name}</span><small style={{flexShrink:0}}>{writable?'Read/write':'Read only'}</small>
      </button>)}
    </nav>
  </>
}
function Sidebar(){
  return <aside id="rail">
    <div className="lights" onPointerDown={drag} onDoubleClick={()=>win('zoom')}>
      {(['close','minimize','zoom'] as const).map((a,i)=><button key={a} title={a} aria-label={a} onClick={()=>win(a)}><Icon name={['close','min','max'][i]} size={9}/></button>)}
    </div>
    <div className="rail-tools">
      <button className="finder" onClick={()=>palette()}><Icon name="search" size={16}/>Search<kbd>F3</kbd></button>
      <nav aria-label="Workspace">
        {(['collection','tasks','graph','ide','history'] as Tab[]).map(t=><button key={t} className={!selected()&&route.view===t?'chosen':''} onClick={()=>view(t)}>
          <Icon name={t==='ide'?'code':t}/>{tabs[t]}{t==='tasks'&&<small>{list().filter(i=>i.type==='task'&&i.status!=='done').length}</small>}</button>)}
      </nav>
      {native&&system.commands.some(c=>c.name==='mounts.list')&&<HostFolders/>}
      <div className="rail-heading">Documents<button title="New document" onClick={()=>newItem()}><Icon name="plus" size={16}/></button></div>
      <nav aria-label="Documents">{list().filter(o=>o.type==='document').map(o=>
        <button key={o.id} data-open={o.id} className={route.id===o.id?'chosen':''} onClick={()=>open(o.id)}><Icon name="document" size={17}/><span>{o.title}</span></button>)}
      </nav>
    </div>
    <button className="create" onClick={()=>newItem(route.view==='tasks'?'task':'document')}><Icon name="plus" size={17}/>New object</button>
  </aside>
}
function drag(e:React.PointerEvent){
  if(zoom||innerWidth<=760||(e.target as HTMLElement).closest('button')||e.button!==0)return
  const rect=document.getElementById('window')!.getBoundingClientRect()
  const [dx,dy]=[e.clientX-rect.left,e.clientY-rect.top]
  // One command per display frame, even if the host queues many pointer events.
  let frame=0, latest:PointerEvent|undefined
  const flush=()=>{
    frame=0
    if(latest)void action('ui.window',{action:'move',x:latest.clientX-dx,y:latest.clientY-dy})
    latest=undefined
  }
  const move=(p:PointerEvent)=>{
    if(p.pointerId!==e.pointerId)return
    latest=p
    if(!frame)frame=requestAnimationFrame(flush)
  }
  const done=(p:PointerEvent)=>{
    if(p.pointerId!==e.pointerId)return
    window.removeEventListener('pointermove',move)
    window.removeEventListener('pointerup',done)
    window.removeEventListener('pointercancel',done)
    if(frame){cancelAnimationFrame(frame);flush()}
  }
  window.addEventListener('pointermove',move)
  window.addEventListener('pointerup',done)
  window.addEventListener('pointercancel',done)
}
function Toolbar({item}:{item?:Item}){
  return <div id="toolbar" onPointerDown={drag} onDoubleClick={e=>{if(!(e.target as Element).closest('button'))win('zoom')}}>
    <button title="Toggle sidebar" onClick={()=>win('sidebar')}><Icon name="sidebar"/></button>
    <button title="Back" disabled={!previous.length} onClick={()=>action('ui.back')}><Icon name="left"/></button>
    <div className="breadcrumb">{item?<><button onClick={()=>view('collection')}>{labels[item.type]}s</button><Icon name="right" size={13}/><strong>{item.title}</strong></>:<strong>{tabs[route.view]}</strong>}</div>
    <div className="grow"/>
    {native&&route.view==='terminal'&&<button onClick={()=>action('desktop.launch',{app:'terminal'})}>Open system terminal</button>}
    {route.view==='ide'&&<button title="Development tools" onClick={()=>view('settings')}><Icon name="settings" size={16}/>Tools</button>}
    {item&&<>
      <button data-edit={item.id} title="Edit object" onClick={()=>dialog({kind:'edit',id:item.id})}><Icon name="edit" size={16}/><span>Edit</span></button>
      <button title="Link an object" onClick={()=>dialog({kind:'link',id:item.id})}><Icon name="link" size={17}/><span>Link</span></button>
    </>}
    <button title="Open command palette" aria-label="Commands" onClick={()=>palette()}><Icon name="command"/></button>
    {!sidebar&&<button title="Hide window" onClick={()=>win('close')}><Icon name="close" size={17}/></button>}
  </div>
}

function DataView({item}:{item:Item}){
  const rows=item.rows||[]
  const keys=[...new Set(rows.flatMap(r=>Object.keys(r)))]
  const numeric=keys.filter(k=>rows.length>1&&rows.every(r=>typeof r[k]==='number'))
  const label=keys.find(k=>!numeric.includes(k))
  const chart=numeric.length&&(views.get(item.id)||'chart')==='chart'
  const series=numeric[0]
  const values=rows.map(r=>Number(r[series]))
  const low=Math.min(...values,0),high=Math.max(...values,1)
  const ceil=high<=100&&high>=60?100:high
  const x=(i:number)=>i*600/(rows.length-1)
  const y=(val:number)=>112-(val-low)/(ceil-low)*108
  let line=''
  if(chart)values.forEach((v,i)=>{
    const mid=x(i-.5)
    line+=i?` C${mid} ${y(values[i-1])} ${mid} ${y(v)} ${x(i)} ${y(v)}`:`M0 ${y(v)}`
  })
  return <div className="data">
    <div className="between data-heading">
      <span>{chart?series:'Table'} · {rows.length} rows</span>
      <span className="switches">{['chart','table'].map(mode=><button key={mode} title={mode==='chart'?'Chart view':'Table view'} disabled={mode==='chart'&&!numeric.length} className={mode===(chart?'chart':'table')?'selected':''} onClick={()=>action('ui.table',{id:item.id,mode})}><Icon name={mode} size={16}/></button>)}</span>
    </div>
    {chart?<div className="plot" role="img" aria-label={series+' '+values.join(', ')}>
      {[0,.5,1].map(f=><div key={f} className="rule" style={{top:(4+f*108)/112*100+'%'}}><span>{Number((ceil-(ceil-low)*f).toPrecision(3))}</span></div>)}
      <svg viewBox="0 0 600 112" preserveAspectRatio="none">
        <defs><linearGradient id={'fill-'+item.id} x2="0" y2="1"><stop stopColor="#7967ed" stopOpacity=".26"/><stop offset="1" stopColor="#9487fa" stopOpacity=".025"/></linearGradient></defs>
        <path d={line+' L600 112 L0 112Z'} fill={'url(#fill-'+item.id+')'}/><path d={line} stroke="#6851da" strokeWidth="2.5" fill="none" vectorEffect="non-scaling-stroke"/>
      </svg>
      {rows.map((r,i)=><div className="point" key={i} style={{left:x(i)/6+'%',top:y(values[i])/112*100+'%'}} title={String(values[i])}/>)}
      {rows.map((r,i)=>i%Math.ceil(rows.length/8)===0&&<span className="xlabel" key={i} style={{left:x(i)/6+'%'}}>{label?String(r[label]):i+1}</span>)}
    </div>:rows.length?<div className="sheet"><table><thead><tr>{keys.map(k=><th key={k}>{k}</th>)}</tr></thead><tbody>{rows.map((r,i)=><tr key={i}>{keys.map(k=><td key={k}>{String(r[k]??'')}</td>)}</tr>)}</tbody></table></div>:<p>Edit this table to add rows.</p>}
  </div>
}
function TaskButton({item}:{item:Item}){
  const active=system.status.active.includes(item.id)
  const restart=Boolean(item.steps?.length&&item.cursor===item.steps.length)
  const shell=item.steps?.some(s=>s.name==='linux.run'||s.name==='linux.import')
  if(shell&&!active&&item.id!==route.id)return <button className="primary" onClick={()=>open(item.id)}>Review task</button>
  return <button data-run={item.id} className="primary" disabled={!item.steps?.length} onClick={()=>action(active?'task.pause':'task.run',active?{id:item.id}:{id:item.id,restart,allowShell:!!shell})}>
    <Icon name={active?'pause':'play'} size={14}/>{active?'Pause':shell?'Run with shell':restart?'Run again':item.cursor?'Resume':'Run task'}</button>
}
function Fields({item}:{item:Item}){
  return Object.keys(item.fields).length?<dl>{Object.entries(item.fields).map(([k,v])=><div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>:null
}
function Links({item}:{item:Item}){
  const incoming=list().filter(o=>o.refs.includes(item.id))
  return <>
    <div className="section between"><h2>Linked objects <small>{item.refs.length}</small></h2>
      <button className="quiet" onClick={()=>dialog({kind:'link',id:item.id})}><Icon name="plus" size={15}/>Add link</button>
    </div>
    {byRef(item).map(o=><section className={'embed '+o.type} key={o.id}>
      <div className="between">
        <button className="ref" data-open={o.id} onClick={()=>open(o.id)}><Icon name={o.type}/>{o.title}<Icon name="right" size={14}/></button>
        <div className="actions">
          {o.type==='task'&&<TaskButton item={o}/>}
          <button title={'Edit '+o.title} onClick={()=>dialog({kind:'edit',id:o.id})}><Icon name="edit" size={15}/></button>
          <button title={'Unlink '+o.title} onClick={()=>action('object.unlink',{id:item.id,target:o.id})}><Icon name="close" size={15}/></button>
        </div>
      </div>
      {o.type==='table'?<DataView item={o}/>:<><p>{o.body}</p><Fields item={o}/></>}
    </section>)}
    {incoming.length>0&&<><h2 className="section">Referenced by</h2><Rows items={incoming}/></>}
  </>
}
function Details({item}:{item:Item}){
  const {id,type}=item
  return <div className="page">
    <h1>{item.title}</h1>
    <p className="prose">{item.body}</p>
    <Fields item={item}/>
    {type==='table'&&<DataView item={item}/>}
    {type==='task'&&<>
      <div className="section between"><h2>{system.status.active.includes(id)?'Running':item.status==='running'?'Interrupted':statusText[item.status!]} · {item.cursor} of {item.steps?.length} steps</h2>
      <TaskButton item={item}/></div>
      {item.steps?.some(s=>s.name==='linux.run'||s.name==='linux.import')&&<p>Review these steps first. Running them gives this task access to {native?'your Linux account':'the guest shell'} and workspace edits.</p>}
      {item.steps?.map((step,i)=><div className="step" key={i}>
        <h3>{i+1}. {step.name}</h3>
        <pre>{JSON.stringify(step.args,null,2)}</pre>
        {item.results?.[i]&&<pre className={item.results[i].error?'bad':'result'}>{item.results[i].error||format(item.results[i].value)}</pre>}
      </div>)}
      {!item.steps?.length&&<p>Edit this task to add a command plan.</p>}
    </>}
    <Links item={item}/>
    <footer><button title="Inspect object" onClick={()=>palette('object.get')}><Icon name="code" size={16}/>{id}</button>
      {['document','note'].includes(type)&&<button onClick={()=>action('ide.open',{id})}>Open in editor</button>}
      <button onClick={()=>action('linux.export',{id}).then(path=>path&&flash('Saved to '+path))}>Copy to Linux</button>
      <button title="Delete object" onClick={()=>dialog({kind:'delete',id})}><Icon name="trash" size={15}/></button>
    </footer>
  </div>
}
function format(v:unknown){return typeof v==='string'?v:JSON.stringify(v,null,2)}
function Rows({items}:{items:Item[]}){
  return <div className="rows">{items.map(o=>
    <button key={o.id} data-open={o.id} onClick={()=>open(o.id)}>
      <Icon name={o.type}/><strong>{o.title}</strong>
      <span>{o.status?statusText[o.status]:labels[o.type]}</span>
      <Icon name="right" size={15}/>
    </button>)}
    {items.length===0&&<p>No matching objects.</p>}
  </div>
}
function Browser({tasks}:{tasks:boolean}){
  const items=system.read('object.list',{search:query,...(tasks?{type:'task'}:{}),...(filter?{[tasks?'status':'type']:filter}:{})})
  return <div className="page">
    <div className="between"><h1>{tasks?'Tasks':'All objects'}</h1><button className="primary" onClick={()=>newItem(tasks?'task':'document')}><Icon name="plus" size={15}/>{tasks?'New task':'New object'}</button></div>
    <div className="filters"><input aria-label="Find objects" placeholder="Search objects…" value={query} onChange={e=>action('ui.filter',{query:e.target.value})}/>
      <select aria-label="Filter" value={filter} onChange={e=>action('ui.filter',{filter:e.target.value})}>
        <option value="">All {tasks?'states':'types'}</option>
        {Object.entries(tasks?statusText:labels).map(([k,v])=><option value={k} key={k}>{v}</option>)}
      </select>
    </div>
    <Rows items={items}/>
  </div>
}
function History(){
  return <div className="page"><div className="between"><h1>History</h1>
    <button className="primary" disabled={!system.state.undo.length} onClick={()=>action('history.undo')}><Icon name="undo" size={15}/>Undo</button></div>
    <div className="rows">{system.state.history.map(h=>
      <button key={h.revision} disabled={!get(h.id)} onClick={()=>open(h.id!)}><Icon name="history"/><strong>{h.summary}</strong><span>{new Date(h.at).toLocaleTimeString()}</span></button>)}</div>
    {!system.state.history.length&&<p>Your first edit will appear here.</p>}
  </div>
}
function NativeApps(){
  return <>
    <Apps key={modal?.kind==='welcome'?'covered':'visible'} run={run} demo={platform.demo}/>
    <div className="controls"><button onClick={()=>action('ui.welcome')}>Show welcome</button>
      <button onClick={()=>action('desktop.screenshot').then(result=>{if(result)flash('Saved '+result.path)})}>Save screenshot</button>
      {!platform.demo&&<button onClick={()=>action('desktop.assist')}>Open assistant</button>}</div>
  </>
}
function Settings(){
  const {storage,linux,failure}=system.status
  return <div className="page settings">
    <h1>OrbitOS</h1>
    <p>{native?'Native edition · 64-bit Debian':'Portable preview · 32-bit Buildroot on v86'}</p>
    {native?<NativeApps/>:<>
      <h2 className="section">Development tools</h2>
      <p>The built-in editor runs shell scripts in offline Linux. For network access, Codex and Claude Code, start the 64-bit developer container on your computer.</p>
      <pre className="dev-instruction">docker compose -f compose.dev.yaml up -d --build</pre>
      <div className="controls"><button className="primary" onClick={()=>view('ide')}>Code editor</button>
        <button onClick={()=>action('ide.server')}>Open local code-server</button></div>
    </>}
    <h2 className="section">Workspace</h2>
    <p>{list().length} objects · Revision {system.state.revision} · {native?'Saved on Linux':storage==='Memory'?'Temporary memory only. Export before closing.':storage+' in this browser'}</p>
    <div className="controls">
      <button className="primary" onClick={()=>action('ui.download')}><Icon name="download" size={15}/>Export JSON</button>
      <button onClick={()=>dialog({kind:'import'})}>Import snapshot</button>
      <button onClick={()=>action('system.refresh').then(v=>v!==undefined&&flash('Workspace refreshed'))}>Refresh</button>
    </div>
    <h2 className="section">Linux · {linux}</h2>
    <p>{failure||(native?'Your files are in ~/Orbit. The workspace runs while the native session is active.':'Buildroot runs locally with 128 MiB of RAM. Guest files reset on reload. Import any changes you want to keep.')}</p>
    <div className="controls"><button onClick={()=>view('terminal')}>Open terminal</button>{linux==='failed'&&<button onClick={()=>action('linux.boot')}>Restart Linux</button>}</div>
    <h2 className="section">Agent access</h2>
    <p>{native?'Use orbit system.describe from any Linux terminal to list available commands.':bridge?'Connected to a local MCP client · '+bridge:'No external agent connected. To pair one, start the local MCP server from the source package and open its pairing link.'}</p>
    <p>Press F3 to explore commands or call window.orbit.run from the page.</p>
    <div className="controls">
      <button onClick={()=>palette()}>Browse commands</button>
      {bridge&&<button onClick={()=>action('ui.disconnect')}>Disconnect</button>}
    </div>
  </div>
}
function Terminal(){
  const cursor=useRef(shellHistory.length)
  const code=useRef<HTMLPreElement>(null)
  useLayoutEffect(()=>{if(code.current)code.current.scrollTop=code.current.scrollHeight},[consoleText])
  return <div className="console" onClick={()=>{if(!window.getSelection()?.toString())document.getElementById('shell')?.focus()}}>
    <pre id="transcript" ref={code}>{consoleText}</pre>
    <form onSubmit={e=>{
      e.preventDefault()
      const field=document.querySelector<HTMLInputElement>('#shell')!
      const command=field.value.trim()
      if(!command)return
      field.value=''
      void action(command==='clear'?'ui.clear':'ui.shell',command==='clear'?{}:{command})
      cursor.current=shellHistory.length
    }}>
      <span>orbit #</span>
      <input id="shell" aria-label="Linux command" autoFocus placeholder={consoleBusy?'Running…':'Enter a Linux command'} spellCheck={false} autoComplete="off" disabled={consoleBusy} onKeyDown={e=>{
        if(['ArrowUp','ArrowDown'].includes(e.key)){
          e.preventDefault()
          cursor.current=Math.max(0,Math.min(shellHistory.length,cursor.current+(e.key==='ArrowUp'?-1:1)))
          e.currentTarget.value=shellHistory[cursor.current]||''
        }
      }}/><button title="Execute command" disabled={consoleBusy}><Icon name="play" size={15}/></button>
    </form>
  </div>
}
function Panel({spec}:{spec:Modal}){
  const ref=useRef<HTMLDialogElement>(null)
  useLayoutEffect(()=>{ref.current!.showModal()},[])
  return <dialog id="panel" ref={ref} onCancel={close} onClick={e=>{if(e.target===ref.current)close()}}>
    {spec.kind==='welcome'?<Welcome run={run} demo={platform.demo} initial={spec.tour} hasNotes={get('survey')?.type==='document'} onClose={close}/>:spec.kind==='palette'?<Palette current={selected()} objects={list()} commands={system.commands} initial={spec.initial} run={run} close={close}/>:
      <Editor mode={spec.kind} item={get(spec.id)} objects={list()} revision={system.state.revision} defaultType={spec.type} run={run} close={close}/>}
  </dialog>
}
function Desktop(){
  const item=selected()
  return <>
    <Topbar/>
    <main id="window" className={(zoom?'zoom ':'')+(sidebar?'hasRail':'')} hidden={hidden} style={position?{left:position.x,top:position.y}:undefined}>
      {sidebar&&<Sidebar/>}
      <section id="paper">
        <Toolbar item={item}/>
        <article id="view">
          {item?<Details item={item}/>:route.view==='terminal'?<Terminal/>:route.view==='ide'?
            <IDE native={native} objects={list()} run={run} currentId={codeId} output={codeOutput} busy={codeBusy} revision={system.state.revision}/>:
            route.view==='graph'?<Graph objects={list()} open={open}/>:route.view==='history'?<History/>:route.view==='settings'?<Settings/>:<Browser tasks={route.view==='tasks'}/>}
        </article>
      </section>
    </main>
    <Launcher/>
    {modal&&<Panel key={JSON.stringify(modal)} spec={modal}/>}
    {toast&&<div id="notice" role="status">{toast}</div>}
  </>
}
window.addEventListener('keydown',e=>{
  if(modal?.kind==='welcome')return
  if(e.key==='F3'||((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k')){
    e.preventDefault()
    if(!modal)palette()
    else if(modal.kind==='palette')close()
  }
  if(!modal&&e.altKey&&e.key==='ArrowLeft'){e.preventDefault();void action('ui.back')}
})
const compact=matchMedia('(max-width:760px)')
compact.addEventListener('change',e=>{sidebar=!e.matches;position=undefined;draw()})
window.addEventListener('resize',()=>{if(position){position=undefined;draw()}})
if(!native)disconnect=connectBridge({run,commands:system.commands,onStatus:(state:string,{write}:{write:boolean})=>{
  bridge=state==='connected'?(write?'read and edit':'read only'):''
  draw()
}} as any)
draw()
Object.defineProperty(window,'orbit',{value:Object.freeze({run,commands:structuredClone(system.commands)})})
system.start().catch((e:Error)=>flash(e.message))
