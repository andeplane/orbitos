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
type Profile = {company:string, role:string, goal:string, providers:string}
const fields = ['company','role','goal','providers'] as const
const empty:Profile = {company:'', role:'', goal:'', providers:''}
const vendors = ['OpenAI','Anthropic','xAI']
const titles = [
  'Which company do you work for?',
  'What’s your role?',
  'What do you want to work on?',
  'Which AI providers do you use?',
  'Your OrbitOS workspace'
]
const message = (err:unknown) => err instanceof Error ? err.message : String(err)
const split = (value:string) => [...new Set(value.split(',').map(v=>v.trim()).filter(Boolean))]

function rolesFor(company:string) {
  if (/cognite|industrial|energy|petroleum|manufactur/i.test(company))
    return ['Industrial data engineer','Reliability engineer','Solutions architect','Data scientist','Software developer','Product manager']
  if (/agribip|agri|farm|grower|harvest/i.test(company))
    return ['Farm manager','Agronomist','Field technician','Equipment operator','Operations planner','Software developer']
  return ['Software developer','Product manager','Designer','Researcher','Data analyst','Operations lead']
}

function examplesFor(role:string) {
  if (/farm|agronom|field tech|equipment|grower/i.test(role))
    return ['Plan this week’s field visits','Compare yields across fields','Schedule equipment maintenance']
  if (/reliability|industrial|solutions architect/i.test(role))
    return ['Review equipment downtime','Build a sensor data pipeline','Map assets to maintenance records']
  if (/developer|programmer|engineer|architect|agent/i.test(role))
    return ['Build an app prototype','Automate code reviews','Investigate a failing test']
  if (/product|design/i.test(role))
    return ['Turn customer feedback into a brief','Plan a product launch','Prototype a new workflow']
  if (/data|research|scientist|analyst/i.test(role))
    return ['Analyze a dataset','Compare research findings','Write a report with shared sources']
  return ['Plan my next project','Automate a weekly report','Organize notes and follow-up tasks']
}

function recommendations(goal:string, providers:string[]):AppId[] {
  const apps:AppId[] = []
  if (providers.includes('OpenAI')) apps.push('codex')
  if (providers.includes('Anthropic')) apps.push('claude')
  if (/code|build|app\b|test|debug|script|pipeline|prototype|automat|develop|analy[sz]|data/i.test(goal)) {
    apps.push('vscode')
    if (providers.length) apps.push('cursor')
  }
  apps.push('geany')
  return apps
}

export function Welcome({run,onClose}:{run:Run,onClose:()=>void}) {
  const [step, setStep] = useState(0)
  const [profile, setProfile] = useState<Profile>(empty)
  const [otherRole, setOtherRole] = useState(false)
  const [otherVendor, setOtherVendor] = useState(false)
  const [other, setOther] = useState('')
  const [none, setNone] = useState(false)
  const [inventory, setInventory] = useState<{apps:App[], demo:boolean}>()
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const touched = useRef(false)
  const [request, setRequest] = useState(0)
  const [loading, setLoading] = useState(true)
  const {company,role,goal,providers} = profile
  const known = split(providers)
  const selected = split([providers,otherVendor ? other : ''].join(','))
  const suggestions = rolesFor(company)
  const final = step===4

  useEffect(() => {
    let active = true
    setLoading(true)
    async function load(){
      const platform = await run('desktop.platform')
      if (!active) return
      if (!request && !touched.current && platform.profile) {
        const saved = {...empty}
        for (const key of fields) if (typeof platform.profile[key]==='string') saved[key]=platform.profile[key]
        const choices = split(saved.providers)
        const custom = choices.filter(v=>!vendors.includes(v)).join(', ')
        saved.providers = choices.filter(v=>vendors.includes(v)).join(',')
        setProfile(saved)
        setOtherRole(!!saved.role && !rolesFor(saved.company).includes(saved.role))
        setOtherVendor(!!custom)
        setOther(custom)
      }
      const apps = await run('desktop.apps')
      if (!Array.isArray(apps)) throw Error('Application list unavailable.')
      if (active) setInventory({demo:platform.demo===true, apps})
    }
    load().catch(err=>{
      if (active) { setInventory(undefined); setError(message(err)) }
    }).finally(()=>{ if (active) setLoading(false) })
    return ()=>{ active=false }
  }, [run, request])

  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0
    heading.current?.focus({preventScroll:true})
  }, [step])

  function edit(field:keyof Profile, value:string) {
    touched.current = true
    setProfile(previous => ({...previous,[field]:value}))
  }
  function go(target:number) {
    touched.current = true
    setError('')
    setNotice('')
    setStep(target)
  }
  function skip(){
    const field = fields[step]
    if (!field) return
    edit(field,'')
    if (field==='role') setOtherRole(false)
    if (field==='providers') { setOtherVendor(false); setOther(''); setNone(false) }
    go(step+1)
  }

  async function finish() {
    if (pending) return
    setPending('save')
    setError('')
    try {
      const response = await run('desktop.personalize',{
        company:company.trim(),role:role.trim(),goal:goal.trim(),providers:selected.join(',')
      })
      onClose()
      if (response?.documentId) await run('ui.open',{id:response.documentId})
    } catch (err) { setError(message(err)) }
    finally { setPending('') }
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
    } catch (err) { setError(message(err)) }
    finally { setPending('') }
  }

  function appRow(id:AppId) {
    const {name, detail, icon} = catalog[id]
    const app = inventory?.apps.find(entry => entry.app === id)
    const installed = !!app?.installed
    const blocked = inventory?.demo && (!installed || id==='codex' || id==='claude')
    const label = pending===id ? 'Starting…' : blocked ? 'Unavailable' : installed ? 'Open' : app?.installable ? 'Install…' : 'Unavailable'
    return <div key={id} className="welcome-app">
      <Icon name={icon} size={19}/>
      <div><strong>{name}</strong><span>{detail}</span></div>
      <button type="button" disabled={!!pending || loading || blocked || (!installed && !app?.installable)}
        aria-label={label+' '+name} onClick={() => start(id, installed)}>{label}</button>
    </div>
  }

  const customRole = otherRole || (!!role && !suggestions.includes(role))
  const summary = [company,role,selected.join(', ')].filter(Boolean).join('  ·  ')

  return <form className="welcome" aria-labelledby="welcome-title" onSubmit={event=>{
    event.preventDefault()
    if (final) void finish()
    else go(step+1)
  }}>
    <div className="welcome-scroll" ref={scroll}>
      {step===0 && <div className="welcome-sky"><Icon name="orbit" size={40}/>OrbitOS</div>}
      <div className="welcome-content">
        <h2 id="welcome-title" ref={heading} tabIndex={-1}>{titles[step]}</h2>
        {step===0 && <>
          <p>OrbitOS uses your answers to suggest a role, a first task and optional tools. Your answers stay in this workspace.</p>
          <label className="welcome-field">Company name
            <input autoComplete="off" value={company} maxLength={100} placeholder="Optional"
              onChange={e=>edit('company',e.target.value)}/>
          </label>
          <button type="button" className="welcome-solo" onClick={()=>{edit('company','Just me'); go(1)}}>Just me</button>
          {inventory?.demo && <p className="welcome-hint">Use sample details. Keep credentials and private work out of this shared demo.</p>}
        </>}
        {step===1 && <>
          <p>{company.trim() && company!=='Just me' ? 'A few ideas for '+company.trim()+'. ' : ''}Choose a role or enter your own.</p>
          <div className="welcome-grid" role="group" aria-label="Roles">
            {suggestions.map(choice=><button type="button" key={choice}
              aria-pressed={!customRole && role===choice}
              onClick={()=>{setOtherRole(false);edit('role',choice)}}>{choice}</button>)}
            <button type="button" aria-pressed={customRole}
              onClick={()=>{setOtherRole(true); if (!customRole) edit('role','')}}>Other</button>
          </div>
          {customRole && <input autoFocus className="welcome-text" aria-label="Other role" maxLength={100}
            placeholder="Your role" value={role} onChange={e=>edit('role',e.target.value)}/>}
        </>}
        {step===2 && <>
          <p>Describe a first task or choose an example to edit.</p>
          <textarea className="welcome-text" aria-label="First task" rows={3} maxLength={400}
            placeholder="What would you like to accomplish?" value={goal} onChange={e=>edit('goal',e.target.value)}/>
          <div className="welcome-examples" role="group" aria-label="Example goals">
            {examplesFor(role).map(example=><button key={example} type="button"
              aria-pressed={goal===example} onClick={()=>edit('goal',example)}>
              <Icon name={goal===example?'check':'plus'} size={16}/>{example}
            </button>)}
          </div>
        </>}
        {step===3 && <>
          <p>Select all that apply. You can explore OrbitOS without an account or API key.</p>
          <div className="welcome-grid" role="group" aria-label="AI providers">
            {vendors.map(v=><button key={v} type="button" aria-pressed={known.includes(v)} onClick={()=>{
              setNone(false)
              edit('providers',(known.includes(v)?known.filter(p=>p!==v):[...known,v]).join(','))
            }}><Icon name={known.includes(v)?'check':'plus'} size={16}/>{v}</button>)}
            <button type="button" aria-pressed={otherVendor} onClick={()=>{
              setNone(false)
              setOtherVendor(!otherVendor)
            }}><Icon name={otherVendor?'check':'plus'} size={16}/>Other</button>
            <button type="button" aria-pressed={none} onClick={()=>{
              setNone(true);setOtherVendor(false);edit('providers','')
            }}>None</button>
          </div>
          {otherVendor && <input autoFocus className="welcome-text" aria-label="Other AI provider"
            placeholder="Provider name only" autoComplete="off" maxLength={80}
            value={other} onChange={e=>setOther(e.target.value)}/>}
        </>}
        {final && <>
          {summary && <p className="welcome-profile">{summary}</p>}
          {goal.trim() && <p className="welcome-goal"><Icon name="task" size={18}/>{goal.trim()}</p>}
          <p className="welcome-hint">Finish saves your choices locally.{inventory?.demo === false && ' Apps are optional and install only when you choose them.'}</p>
          <div className="welcome-summary">
            <h3>Suggested tools</h3>
            <button type="button" disabled={!!pending || loading} onClick={()=>{
              setNotice(''); setError(''); setRequest(n=>n+1)
            }}>{loading ? 'Checking apps…' : 'Refresh list'}</button>
          </div>
          {inventory ? <>
            {recommendations(goal,selected).map(appRow)}
            <p className="welcome-hint">{inventory.demo
              ? 'App installers are disabled in this demo. Use the local launcher or a native VM to install coding tools and sign in.'
              : 'Downloads need internet access. Sign in to Codex CLI or Claude Code in the terminal after installation.'}</p>
            {!inventory.demo && selected.some(v=>v!=='OpenAI' && v!=='Anthropic') && <p className="welcome-hint">Only OpenAI and Anthropic have built-in CLI installers here.</p>}
          </> : !loading && <p>Refresh to check available apps. You can finish without installing anything.</p>}
        </>}
        {notice && <p className="welcome-feedback" role="status">{notice}</p>}
        {error && <p className="welcome-feedback bad" role="alert">{error}</p>}
      </div>
    </div>
    <footer>
      {step>0 && <button type="button" disabled={!!pending} onClick={()=>go(step-1)}>
        <Icon name="left" size={15}/>Back</button>}
      <span className="welcome-progress" aria-label={'Step '+(step+1)+' of 5'}>{step+1} of 5</span>
      <button type="button" disabled={!!pending} className="welcome-skip" onClick={onClose}>Skip all</button>
      {!final && <button type="button" disabled={!!pending} onClick={skip}>Skip</button>}
      <button type="submit" disabled={!!pending} className="primary">{final ? pending==='save'?'Saving…':'Finish' : 'Continue'}</button>
    </footer>
  </form>
}
