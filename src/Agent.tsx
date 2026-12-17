import {useCallback,useEffect,useRef,useState} from 'react'
import {Icon} from './Icon'
import type {Run} from './types'

const clients={codex:'Codex',claude:'Claude Code'}
type Client=keyof typeof clients
type Status={
  provider:Client|null
  state:'private-only'|'unconfigured'|'missing'|'signed-in'|'signed-out'|'unknown'
}
const labels={
  'private-only':'Private desktop required',
  unconfigured:'Choose an agent',
  missing:'Installation needed',
  'signed-in':'Signed in',
  'signed-out':'Sign-in needed',
  unknown:'Couldn’t check sign-in'
}

export function AgentSetup({run,demo}:{run:Run,demo:boolean}) {
  const [status,setStatus]=useState<Status>()
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  const active=useRef(false)
  const check=useCallback(async(choice?:Client|'none')=>{
    if(active.current)return
    active.current=true
    setBusy(true)
    setError('')
    setMessage('')
    try{
      if(choice)await run('desktop.configureAgent',{provider:choice})
      setStatus(await run('desktop.agentStatus'))
      if(choice==='none')setMessage('Choice cleared. Sign out separately in the client.')
    }catch{
      setStatus(undefined)
      setError(choice?'Couldn’t confirm your selection. Check again.':'Couldn’t check the agent. Try again.')
    }finally{
      active.current=false
      setBusy(false)
    }
  },[run])
  useEffect(()=>{
    void check()
    const refresh=()=>{if(!document.hidden)void check()}
    if(!demo)window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[demo,check])
  const provider=status?.provider
  const signedIn=!demo&&status?.state==='signed-in'
  async function open() {
    if(demo||!provider||active.current)return
    active.current=true
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const result=await run('desktop.connectAgent',{provider})
      if(!result?.started)throw Error()
      setMessage('Continue in Terminal. Come back to check your sign-in.')
    } catch {
      setError('Couldn’t open Orbit Assist. Check that it’s installed and try again.')
    } finally {
      active.current=false
      setBusy(false)
    }
  }
  return <section className="agent-setup" aria-label="Agent settings">
    <p>Pick the agent for <strong>Assist</strong>. It can use the orbit CLI to read notes, edit files and run tasks.</p>
    <div className="agent-choices">
      {(['codex','claude'] as const).map(id=>
        <button type="button" key={id} aria-pressed={provider===id} aria-label={clients[id]}
          disabled={busy} onClick={()=>void check(id)}>
          <Icon name="terminal"/><span><strong>{clients[id]}</strong>
            {id==='codex'?'Sign in with ChatGPT':'Sign in with Claude'}
          </span>
          {provider===id&&<Icon name="check"/>}
        </button>)}
    </div>
    <div className="agent-actions">
      <strong role="status" className={signedIn?'verified':''}>
        {signedIn&&!busy&&<Icon name="check" size={16}/>}
        {busy?'Checking…':status?labels[status.state]:'Status unavailable'}
      </strong>
      {!demo&&provider&&<button className="primary" type="button" disabled={busy} onClick={open}>Open {clients[provider]}</button>}
      {(!status||(!demo&&provider))&&<button type="button" disabled={busy} onClick={()=>void check()}>Check again</button>}
      {provider&&<button type="button" disabled={busy} onClick={()=>void check('none')}>Forget choice</button>}
    </div>
    {error&&<p className="bad" role="alert">{error}</p>}
    {message&&<p role="status">{message}</p>}
    {demo?<p className="tour-host">This shared demo saves only your choice here. For sign-in, press <kbd>Ctrl+Alt+M</kbd> (Control+Option+M on Mac) and choose <strong>Set up a private agent</strong>. Choose {provider?clients[provider]:'a client'} again on that desktop.</p>:
      <p className="welcome-hint">{signedIn?'Your client reports a saved login.':'Confirm installation if asked and sign in directly in the client.'} The agent starts in <code>~/Orbit</code> with your Linux account’s file access. Review its permission prompts.</p>}
  </section>
}
