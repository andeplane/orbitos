import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {Icon} from './Icon'
import type {Run} from './types'

const catalog = {
  codex:  {name:'Codex CLI',   icon:'terminal', detail:'OpenAI agent in the terminal'},
  claude: {name:'Claude Code', icon:'terminal', detail:'Anthropic agent in the terminal'},
  vscode: {name:'VS Code',     icon:'code',     detail:'Code editor with extensions'},
  cursor: {name:'Cursor',      icon:'code',     detail:'Editor with built-in AI tools'},
  geany:  {name:'Geany',       icon:'edit',     detail:'Lightweight editor for offline work'}
}
type AppId = keyof typeof catalog
type App = {app:string, installed:boolean, installable:boolean}
type Role = {name:string, icon:string, suggestion:AppId[], heading:string}

const roles:Role[] = [
  {name:'Developer', icon:'code', suggestion:['vscode','cursor'], heading:'Tools for developers'},
  {name:'Agent builder', icon:'terminal', suggestion:['codex','claude'], heading:'Tools for agent builders'},
  {name:'Writer or researcher', icon:'document', suggestion:['geany','vscode'], heading:'Tools for writing and research'}
]
const ids = Object.keys(catalog) as AppId[]
const message = (err:unknown) => err instanceof Error ? err.message : String(err)

export function Welcome({run,onClose}:{run:Run,onClose:()=>void}) {
  const [role, setRole] = useState<Role>()
  const [inventory, setInventory] = useState<{apps:App[], demo:boolean}>()
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const [request, setRequest] = useState(0)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true
    setLoading(true)
    // Never offer an installer until both the platform and local inventory are known.
    Promise.all([run('desktop.platform'), run('desktop.apps')]).then(([platform, apps]) => {
      if (!active) return
      if (!platform || !Array.isArray(apps)) throw Error('Application list unavailable.')
      setInventory({demo:platform.demo===true, apps})
    }).catch(err => {
      if (!active) return
      setInventory(undefined)
      setError(message(err))
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [run, request])

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    heading.current?.focus({preventScroll:true})
  }, [role])

  function refresh(){
    setNotice('')
    setError('')
    setRequest(n => n+1)
  }

  async function explore(terminal:boolean) {
    setError('')
    setPending('explore')
    try {
      if (terminal) await run('ui.view',{view:'terminal'})
      else await run('ui.open',{id:'guide'})
      onClose()
      if (terminal) document.getElementById('shell')?.focus()
    } catch (err) {
      setError(message(err))
    } finally { setPending('') }
  }

  async function start(id:AppId, installed:boolean) {
    if (pending || !inventory || (!installed && inventory.demo)) return
    setNotice('')
    setError('')
    setPending(id)
    try {
      const result = await run(installed ? 'desktop.launch' : 'desktop.install', {app:id})
      if (!result?.started) throw Error('Linux did not confirm launch. Refresh and try again.')
      setNotice(installed
        ? 'Started '+catalog[id].name+'.'
        : 'Follow the '+catalog[id].name+' installer in Terminal. Refresh this list when it finishes.')
    } catch (err) {
      setError(message(err))
    } finally { setPending('') }
  }

  function appRow(id:AppId) {
    const {name, detail, icon} = catalog[id]
    const app = inventory?.apps.find(entry => entry.app === id)
    const installed = !!app?.installed
    const blocked = inventory?.demo && (!installed || id==='codex' || id==='claude')
    const label = pending===id ? 'Starting…' : blocked ? 'Offline' : installed ? 'Open' : app?.installable ? 'Install…' : 'Unavailable'
    return <div key={id} className="welcome-app">
      <Icon name={icon} size={19}/>
      <div><strong>{name}</strong><span>{detail}</span></div>
      <button type="button" disabled={!!pending || loading || blocked || (!installed && !app?.installable)}
        aria-label={label+' '+name} onClick={() => start(id, installed)}>{label}</button>
    </div>
  }

  return <section className="welcome" aria-labelledby="welcome-title">
    <div className="welcome-scroll" ref={scroll}>
      {!role && <div className="welcome-sky" aria-hidden="true"><Icon name="orbit" size={52}/></div>}
      <div className="welcome-content">
        <h2 id="welcome-title" ref={heading} tabIndex={-1}>{role?.heading ?? 'Welcome to OrbitOS'}</h2>
        {!role ? <>
          <p>Choose your role for app suggestions. You decide what to install.</p>
          <div className="welcome-roles" role="group" aria-label="Choose a role">
            {roles.map(choice => <button key={choice.name} type="button" disabled={!!pending}
              onClick={() => { if (inventory) setError(''); setRole(choice) }}>
              <Icon name={choice.icon} size={20}/>
              <span><strong>{choice.name}</strong><small>{choice.suggestion.map(id=>catalog[id].name).join(' · ')}</small></span>
              <Icon name="right" size={16}/>
            </button>)}
          </div>
          <div className="welcome-shortcuts">
            <button type="button" disabled={!!pending} onClick={() => explore(false)}><Icon name="document" size={17}/>Open sample guide</button>
            <button type="button" disabled={!!pending} onClick={() => explore(true)}><Icon name="terminal" size={17}/>Try Terminal</button>
          </div>
          {inventory?.demo && <p className="welcome-hint">This public demo runs offline. Keep passwords and API keys out of the demo.</p>}
        </> : <>
          {inventory && <p className="welcome-hint">{inventory.demo
            ? 'This public demo has no guest internet access. For downloads or online agents, use the local browser launcher or a native VM. You can use Geany offline.'
            : 'Downloads need internet access. After installation, open Codex CLI or Claude Code to sign in at its terminal prompt.'}</p>}
          <div className="welcome-summary">
            <h3>Recommended</h3>
            <button type="button" disabled={!!pending || loading} onClick={refresh}>{loading ? 'Checking apps…' : 'Refresh list'}</button>
          </div>
          {inventory && <>
            {role.suggestion.map(appRow)}
            <h3 className="welcome-more">Other tools</h3>
            {ids.filter(id=>!role.suggestion.includes(id)).map(appRow)}
          </>}
        </>}
        {notice && <p className="welcome-feedback" role="status">{notice}</p>}
        {error && <p className="welcome-feedback bad" role="alert">{error}</p>}
      </div>
    </div>
    <footer>
      {role && <button type="button" disabled={!!pending} onClick={() => { setRole(undefined); setNotice(''); if (inventory) setError('') }}>
        <Icon name="left" size={15}/>Back</button>}
      <button type="button" className={role ? 'primary' : 'welcome-skip'} onClick={onClose}>
        {role ? 'Finish' : 'Skip setup'}
      </button>
    </footer>
  </section>
}
