import {useCallback,useEffect,useRef,useState} from 'react'
import {InstallNetwork} from './Apps'
import {Icon} from './Icon'
import {useNetwork} from './Network'
import type {Run} from './types'

const clients={codex:'Codex',claude:'Claude Code'}
const accounts={codex:'ChatGPT',claude:'Claude'}
type Client=keyof typeof clients
type Status={
  provider:Client|null
  state:'unconfigured'|'missing'|'signed-in'|'signed-out'|'unknown'
}
const labels={
  unconfigured:'Choose an agent',
  missing:'Installation needed',
  'signed-in':'Signed in',
  'signed-out':'Sign-in needed',
  unknown:'Couldn’t check sign-in'
}
const progress={saving:'Saving…',checking:'Checking…'}

export function AgentSetup({run,demo}:{run:Run,demo:boolean}) {
  const {result}=useNetwork()
  const offline=demo&&!result?.online
  const [status,setStatus]=useState<Status>()
  const [pending,setPending]=useState<keyof typeof progress|''>('checking')
  const [opening,setOpening]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  // The client's login check can take seconds in emulated Linux. Let users
  // choose or open a client meanwhile, ignoring superseded status replies.
  const request=useRef(0)
  const check=useCallback(async(choice?:Client|'none')=>{
    const id=++request.current
    setPending(choice?'saving':'checking')
    setError('')
    setMessage('')
    try{
      if(choice){
        const {provider}=await run('desktop.configureAgent',{provider:choice})
        if(request.current!==id)return
        setStatus({provider,state:provider?'unknown':'unconfigured'})
        if(choice==='none'){
          setMessage('Choice cleared. Sign out separately in the client.')
          return
        }
        setPending('checking')
      }
      const next=await run('desktop.agentStatus')
      if(request.current===id)setStatus(next)
    }catch{
      if(request.current!==id)return
      setStatus(undefined)
      setError(choice?'Couldn’t confirm your selection. Try again.':'Couldn’t check the agent. Try again.')
    }finally{
      if(request.current===id)setPending('')
    }
  },[run])
  useEffect(()=>{void check()},[check])
  useEffect(()=>{
    if(pending||opening)return
    const refresh=()=>{if(!document.hidden)void check()}
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[pending,opening,check])
  const provider=status?.provider
  const signedIn=status?.state==='signed-in'
  const busy=pending==='saving'||opening
  async function open() {
    if(offline||!provider||busy)return
    setOpening(true)
    setError('')
    setMessage('')
    try {
      const result=await run('desktop.connectAgent',{provider})
      if(!result?.started)throw Error()
      setMessage(signedIn?'Continue in Terminal.':'Continue in Terminal. Return here and choose Check sign-in when you finish.')
    } catch {
      setError('Couldn’t open Orbit Assist. Check that it’s installed and try again.')
    } finally {
      setOpening(false)
    }
  }
  return <section className="agent-setup" aria-label="Agent settings">
    <p>Choose an agent for <strong>Assist</strong>. It can read notes, edit files and run tasks as your Linux user.</p>
    {demo&&<div className="app-list"><InstallNetwork demo/></div>}
    <div className="agent-choices">
      {(['codex','claude'] as const).map(id=>
        <button type="button" key={id} aria-pressed={provider===id} aria-label={clients[id]}
          disabled={busy} onClick={()=>void check(id)}>
          <Icon name="terminal"/><span><strong>{clients[id]}</strong>
            Sign in with {accounts[id]}
          </span>
          {provider===id&&<Icon name="check"/>}
        </button>)}
    </div>
    <div className="agent-actions">
      <strong role="status" className={signedIn&&!pending?'verified':''}>
        {signedIn&&!pending&&<Icon name="check" size={16}/>}
        {pending?progress[pending]:status?labels[status.state]:'Status unavailable'}
      </strong>
      {provider&&<button className="primary" type="button" disabled={busy||offline} onClick={open}>{opening?'Opening…':'Open '+clients[provider]}</button>}
      {(!status||provider)&&<button type="button" disabled={opening||!!pending} onClick={()=>void check()}>Check sign-in</button>}
      {provider&&<button type="button" disabled={busy} onClick={()=>void check('none')}>Forget choice</button>}
    </div>
    {error&&<p className="bad" role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
    {provider&&signedIn&&<p className="welcome-hint">
      After setup, try asking {clients[provider]} in Terminal <q>Use the orbit CLI to open Aurora field notes, show Sky readings as a table and find the hour with the least cloud cover.</q>
    </p>}
    {provider&&!signedIn&&!offline&&<p className="welcome-hint">
      Confirm installation if asked. In {clients[provider]}, sign in with {accounts[provider]} and follow the prompts in Firefox inside OrbitOS.
    </p>}
    {demo?<p className="welcome-hint">Only sign in if you trust this site. Agent sign-in is separate from your browser login and lasts until Linux shuts down.</p>:
      <p className="welcome-hint">The agent starts in <code>~/Orbit</code>. Review its permission prompts.</p>}
  </section>
}
