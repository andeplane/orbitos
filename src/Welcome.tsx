import {useEffect, useLayoutEffect, useRef, useState} from 'react'
import {Icon} from './Icon'
import {Apps, type AppId} from './Apps'
import {Tour, type TourStep} from './Tour'
import type {Run} from './types'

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

type Props = {run:Run,onClose:()=>void,demo:boolean}

export function Welcome({initial='sky',hasNotes,...props}:Props & {initial?:TourStep,hasNotes:boolean}) {
  const [tour,setTour] = useState<TourStep>(initial)
  const [setup,setSetup] = useState(false)
  const [hour,setHour] = useState('23:00')
  return setup
    ? <Personalize {...props} onBack={()=>setSetup(false)}/>
    : <Tour {...props} step={tour} go={setTour} hour={hour} choose={setHour}
        hasNotes={hasNotes} personalize={()=>setSetup(true)}/>
}

function Personalize({run,onClose,demo,onBack}:Props & {onBack:()=>void}) {
  const [step, setStep] = useState(0)
  const [profile, setProfile] = useState<Profile>(empty)
  const [otherRole, setOtherRole] = useState(false)
  const [otherVendor, setOtherVendor] = useState(false)
  const [other, setOther] = useState('')
  const [none, setNone] = useState(false)
  const [pending, setPending] = useState('')
  const [error, setError] = useState('')
  const heading = useRef<HTMLHeadingElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const touched = useRef(false)
  const {company,role,goal,providers} = profile
  const known = split(providers)
  const selected = split([providers,otherVendor ? other : ''].join(','))
  const suggestions = rolesFor(company)
  const final = step===4

  useEffect(() => {
    let active = true
    async function load(){
      const platform = await run('desktop.platform')
      if (!active) return
      if (!touched.current && platform.profile) {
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
    }
    load().catch(err=>{if(active)setError(message(err))})
    return ()=>{ active=false }
  }, [run])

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
          {demo && <p className="welcome-hint">Use sample details. Keep credentials and private work out of this shared demo.</p>}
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
          <Apps run={run} demo={demo} recommended={recommendations(goal,selected)}/>
          {selected.some(v=>v!=='OpenAI' && v!=='Anthropic') && <p className="welcome-hint">Only OpenAI and Anthropic have built-in CLI installers here.</p>}
        </>}
        {error && <p className="welcome-feedback bad" role="alert">{error}</p>}
      </div>
    </div>
    <footer>
      <button type="button" disabled={!!pending} onClick={()=>step>0?go(step-1):onBack()}>
        <Icon name="left" size={15}/>Back</button>
      <span className="welcome-progress" aria-label={'Step '+(step+1)+' of 5'}>{step+1} of 5</span>
      <button type="button" disabled={!!pending} className="welcome-skip" onClick={onClose}>Skip all</button>
      {!final && <button type="button" disabled={!!pending} onClick={skip}>Skip</button>}
      <button type="submit" disabled={!!pending} className="primary">{final ? pending==='save'?'Saving…':'Finish' : 'Continue'}</button>
    </footer>
  </form>
}
