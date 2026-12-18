import {useCallback,useEffect,useState} from 'react'
import {Icon} from './Icon'
import {useNetwork,useConnectorCheck} from './Network'
import type {Run} from './types'

const catalog = {
  codex:  {name:'Codex CLI',   icon:'terminal', detail:'Sign in with ChatGPT'},
  claude: {name:'Claude Code', icon:'terminal', detail:'Sign in with Claude'},
  vscode: {name:'VS Code',     icon:'code',     detail:'Code editor with extensions'},
  cursor: {name:'Cursor',      icon:'code',     detail:'Editor with built-in AI tools'},
  geany:  {name:'Geany',       icon:'edit',     detail:'Lightweight editor for offline work'}
}
export type AppId=keyof typeof catalog
type App={app:string,title:string,installed:boolean,installable:boolean,launchable?:boolean}
type Job={running:boolean,items:{app:string,status:'queued'|'installing'|'installed'|'failed',error?:string}[]}
type Props={run:Run,demo:boolean,recommended?:AppId[]}
const message=(err:unknown)=>err instanceof Error?err.message:String(err)

export function InstallNetwork({demo}:{demo:boolean}) {
  const {result,checking,probe}=useNetwork()
  useConnectorCheck(demo)

  if(result?.online) return <div className="install-online" role="status">
    <Icon name="check" size={16}/><strong>Network enabled</strong>
    {demo && <span>Keep the connector running.</span>}
  </div>
  return <div className="install-connect">
    {demo ? <>
      <p>Run this in <strong>your computer’s terminal</strong>, outside OrbitOS.</p>
      <code>npx orbitos-connect</code>
      <p>Follow the link in Chrome. Allow local network access if asked, then return here. Keep Terminal open.</p>
    </> : <p>{result===undefined?'Checking network access…':'Linux couldn’t reach Debian. Downloads may fail.'}</p>}
    <div className="install-check">
      {demo && <span role="status">{checking?'Checking internet…':result===null?'Check unavailable':'Waiting for network'}</span>}
      <button type="button" disabled={checking} onClick={()=>void probe(true)}>{checking?'Checking…':'Check again'}</button>
    </div>
  </div>
}

export function Apps({run,demo,recommended}:Props) {
  const {result}=useNetwork()
  const [apps,setApps]=useState<App[]>([])
  const [job,setJob]=useState<Job>()
  const [pending,setPending]=useState('load')
  const [error,setError]=useState('')
  const [notice,setNotice]=useState('')
  const reload=useCallback(async()=>{
    setPending('load')
    setError('')
    setNotice('')
    try {
      const [list,current]=await Promise.all([run('desktop.apps'),run('desktop.installStatus')])
      if (!Array.isArray(list)) throw Error('Linux didn’t return an app list.')
      setApps(list)
      setJob(current)
    } catch(err) {setError(message(err))}
    finally {setPending('')}
  },[run])
  useEffect(()=>{void reload()},[reload])

  // Installation is owned by Linux. Dismissing onboarding stops this watcher,
  // and opening System later reads the same job.
  useEffect(()=>{
    if (!job?.running) return
    let active=true
    let timer:number
    async function poll(){
      try {
        const next:Job=await run('desktop.installStatus')
        if (!active) return
        if (!next.running) {
          const list=await run('desktop.apps')
          if (!active) return
          setApps(list)
        }
        setJob(next)
        setError('')
        if (!next.running) return
      } catch(err) {
        if (!active) return
        setError('Can’t check progress. Retrying… '+message(err))
      }
      timer=window.setTimeout(poll,2200)
    }
    timer=window.setTimeout(poll,2200)
    return ()=>{active=false;clearTimeout(timer)}
  },[run,job?.running])

  const byId=new Map(apps.map(app=>[app.app,app]))
  const visible=recommended?recommended.flatMap(id=>byId.get(id)??[]):apps
  const eligible=visible.filter(a=>a.installable&&!a.installed).map(a=>a.app)
  const blocked=demo&&!result?.online
  const busy=!!pending||!!job?.running
  const statuses=job?.items??[]
  const installed=statuses.filter(item=>item.status==='installed').length
  const failed=statuses.filter(item=>item.status==='failed').length
  const current=statuses.find(item=>item.status==='installing')
  const retry=<button type="button" disabled={busy} onClick={reload}>Refresh list</button>

  async function install(id?:string) {
    if (busy||blocked||!eligible.length) return
    setPending(id??'all')
    setError('')
    setNotice('')
    try {
      const started:Job=id?await run('desktop.install',{app:id}):await run('desktop.installAll',{apps:eligible.join(',')})
      if (!Array.isArray(started?.items)) throw Error('Linux didn’t confirm the installation. Refresh the list to check.')
      setJob(started)
      if (!started.running) setApps(await run('desktop.apps'))
    } catch(err) {setError(message(err))}
    finally {setPending('')}
  }

  async function launch(app:App){
    setPending(app.app)
    setError('')
    setNotice('')
    try {
      const response=await run('desktop.launch',{app:app.app})
      if (!response?.started) throw Error('Linux did not confirm launch.')
      setNotice('Started '+app.title+'.')
    } catch(err) {setError(message(err))}
    finally {setPending('')}
  }

  function row(app:App) {
    const {installable,launchable}=app
    const info=catalog[app.app as AppId]
    const item=statuses.find(s=>s.app===app.app)
    // One app can finish before the rest of the batch. Once the queue ends
    // use the fresh inventory again, even if an app was removed externally.
    const installed=app.installed||(job?.running && item?.status==='installed')
    const agent=app.app==='codex'||app.app==='claude'
    const locked=installed&&(launchable===false||(agent&&blocked))
    const failure=!installed&&item?.status==='failed'
    const detail=failure?item.error||'Installation failed. Please retry.':
      agent&&blocked?'Connect to use this agent.':locked?'Refresh the list to check availability.':info?.detail
    const label=pending===app.app?'Starting…':locked?'Installed':installed?'Open':
      item?.status==='installing'?'Installing…':item?.status==='queued'?'Queued':failure?'Retry':installable?'Install':'Missing'
    const disabled=!!pending||(installed?locked:busy||blocked||!installable||!job)
    const click=()=>installed?launch(app):install(app.app)
    const icon=<Icon name={info?.icon??(app.app==='terminal'?'terminal':'collection')} size={18}/>
    if (!recommended) return <div key={app.app}>
      <button type="button" disabled={disabled} onClick={click}>
        {icon}<strong>{app.title}</strong><span>{label}</span><Icon name="right" size={15}/>
      </button>
      {(failure||locked)&&<p className={failure?'bad':''}>{detail}</p>}
    </div>
    return <div key={app.app} className="welcome-app" data-app={app.app}>
      {icon}
      <div><strong>{info.name}</strong><span className={failure?'bad':''}>{detail}</span></div>
      <button type="button" disabled={disabled} aria-label={label+' '+info.name} onClick={click}>{label}</button>
    </div>
  }

  return <section className="app-list" aria-label={recommended?'Suggested tools':'Linux applications'}>
    {!recommended&&<div className="between section"><h2>Linux applications</h2>{retry}</div>}
    {/* On the browser desktop, System already shows this above the agent choices. */}
    {(recommended||!demo)&&<InstallNetwork demo={demo}/>}
    {recommended&&<div className="welcome-summary">
      <h3>Suggested tools</h3>
      {error ? retry : eligible.length>1&&<button type="button" className="install-all"
        disabled={busy||blocked||!job} onClick={()=>install()}>
        <Icon name="download" size={15}/>{pending==='all'?'Starting…':'Install all'}
      </button>}
    </div>}
    {pending==='load' && <p role="status">Checking installed apps…</p>}
    {job&&statuses.length>0&&<div className="install-status" role="status">
      {job.running ? <>
        <span>{current?'Installing '+(byId.get(current.app)?.title??current.app):'Preparing apps…'}</span>
        <progress aria-label="Apps processed" value={installed+failed} max={statuses.length}/>
        <span>{installed+failed} of {statuses.length}</span>
      </> : <span>{installed} installed{failed?' · '+failed+' failed':''}</span>}
    </div>}
    {notice&&<p className="welcome-feedback" role="status">{notice}</p>}
    {error&&<p className="welcome-feedback bad" role="alert">{error}</p>}
    <div className={recommended?'welcome-apps':'rows'}>{visible.map(row)}</div>
    {recommended&&<p className="welcome-hint">{job?.running
      ? 'You can finish setup while Linux installs the apps. Check progress in System. '
      : 'Finish saves your choices. You can install apps later in System. '}
      {demo&&recommended.some(id=>id==='codex'||id==='claude')&&'Only sign in if you trust this site. Agent sign-in lasts until Linux shuts down.'}
    </p>}
    {!demo&&<p className="welcome-hint">Sign in to AI tools through their terminal prompts.</p>}
  </section>
}
