import {useLayoutEffect, useRef, useState} from 'react'
import {seed} from '../web/seed.mjs'
import {Icon} from './Icon'
import {InstallNetwork} from './Apps'
import {useNetwork} from './Network'
import type {Run} from './types'

export const tourSteps = ['sky','network','chatgpt'] as const
export type TourStep = typeof tourSteps[number]
type Props = {
  run:Run, demo:boolean, hasNotes:boolean, onClose:()=>void, personalize:()=>void,
  step:TourStep, go:(step:TourStep)=>void, hour:string, choose:(hour:string)=>void
}

// Use only the bundled example. The user's copy of this table may now contain private data.
const readings = seed.objects.find(item=>item.id==='sky')!.rows!
const titles = {sky:'Welcome to OrbitOS',network:'Connect OrbitOS',chatgpt:'Try ChatGPT'}

function Sky({hour,choose,demo}:Pick<Props,'hour'|'choose'|'demo'>) {
  const row=readings.find(r=>r.Time===hour)!
  return <>
    <p>{demo?'This Linux desktop runs in your browser. ':''}Pick an hour from the sample aurora forecast to build a photography question for ChatGPT.</p>
    <div className="tour-legend"><strong>Cloud cover</strong><span>Tromsø · Local time</span></div>
    <div className="tour-readings" role="group" aria-label="Choose an observation time">
      {readings.map(r=><button type="button" key={r.Time} aria-pressed={r.Time===hour}
        aria-label={r.Time+', '+r['Cloud cover']+'% cloud cover'} onClick={()=>choose(r.Time)}>
        <span>{r['Cloud cover']}%</span>
        <i style={{height:r['Cloud cover']+'px'}}/>
        <span>{r.Time}</span>
      </button>)}
    </div>
    <p className="tour-reading" aria-live="polite">At <strong>{hour}</strong>, clouds cover <strong>{row['Cloud cover']}%</strong> of the sky. The aurora activity index (Kp) is <strong>{row['Kp index']}</strong>.</p>
  </>
}

function AgentSetup({run,demo,onClose}:Pick<Props,'run'|'demo'|'onClose'>) {
  const [pending,setPending]=useState('')
  const [error,setError]=useState('')
  async function connect(provider:'codex'|'claude') {
    if(demo||pending)return
    setPending(provider)
    setError('')
    try{
      const result=await run('desktop.connectAgent',{provider})
      if(!result?.started)throw Error()
      onClose()
    }catch{
      setError('Couldn’t open Orbit Assist. Check that it’s installed on this desktop, then try again.')
      setPending('')
    }
  }
  return <>
    <p>Ask Codex or Claude Code to read your notes, edit a file or work through a task in OrbitOS.</p>
    {demo ? <>
      <p className="tour-host"><strong>Use a private desktop for sign-in</strong>
        This demo shares browser storage with other projects. Connecting the internet doesn’t make it private.</p>
      <p>Press <kbd>Ctrl+Alt+M</kbd> (Control+Option+M on Mac) and choose <strong>Set up a private agent</strong>. The guide opens in your regular browser.</p>
      <p className="welcome-hint">Your private desktop starts with its own disk. This one stays here.</p>
    </> : <>
      <p>Choose your <strong>Assist</strong> shortcut. In Terminal, confirm installation if needed and sign in directly with the app. If you’re already signed in, it can use that session.</p>
      <div className="agent-choices">
        <button type="button" disabled={!!pending} onClick={()=>connect('codex')}>
          <Icon name="terminal"/><span><strong>{pending==='codex'?'Opening Codex…':'Open Codex'}</strong>Sign in with ChatGPT</span><Icon name="right"/>
        </button>
        <button type="button" disabled={!!pending} onClick={()=>connect('claude')}>
          <Icon name="terminal"/><span><strong>{pending==='claude'?'Opening Claude Code…':'Open Claude Code'}</strong>Sign in inside Claude Code</span><Icon name="right"/>
        </button>
      </div>
      <p className="welcome-hint">The agent starts in <code>~/Orbit</code> and can access files available to your Linux account. Review its permission requests.</p>
      {error&&<p className="bad" role="alert">{error}</p>}
    </>}
    <p className="tour-host"><strong>Try asking</strong>Use the orbit CLI to summarize my open tasks without changing anything.</p>
  </>
}

function Chat({hour,run,demo,go}:Pick<Props,'hour'|'run'|'demo'|'go'>) {
  const {result}=useNetwork()
  const [opening,setOpening]=useState(false)
  const [feedback,setFeedback]=useState('')
  const [copied,setCopied]=useState(false)
  const text=useRef<HTMLParagraphElement>(null)
  const row=readings.find(r=>r.Time===hour)!
  const question=`I’m photographing the northern lights in Tromsø at ${hour}. With ${row['Cloud cover']}% cloud cover and Kp ${row['Kp index']}, what should I pack and which camera settings should I try?`

  async function copy(){
    try{
      await navigator.clipboard.writeText(question)
      setCopied(true)
      setFeedback('Paste in Firefox with Ctrl+V. You decide when to send it.')
    }catch{
      if(text.current) window.getSelection()?.selectAllChildren(text.current)
      setFeedback('Press Ctrl+C to copy the question inside OrbitOS.')
    }
  }
  async function open(){
    if(opening||!result?.online)return
    setOpening(true)
    try{
      const response=await run('desktop.chatgpt')
      if(!response?.started)throw Error()
      setFeedback('Firefox is starting. Close its ChatGPT window to return here.')
    }catch{
      setFeedback('Couldn’t start Firefox. Try again or visit chatgpt.com in your own browser.')
    }finally{setOpening(false)}
  }

  return <>
    <p>Here’s a question for your night in Tromsø. You choose what to send.</p>
    <p className="tour-question" ref={text}>{question}</p>
    {result?.online ? <>
      <div className="controls">
        <button type="button" onClick={copy}>{copied&&<Icon name="check" size={16}/>}Copy for Firefox</button>
        <button type="button" className="primary" disabled={opening} onClick={open}>
          {opening?'Opening…':'Open ChatGPT'} <Icon name="right" size={15}/>
        </button>
      </div>
      <p className="welcome-hint">Opens chatgpt.com in a private Firefox window inside OrbitOS.{demo&&' Stay signed out on this shared demo.'}</p>
    </> : <button type="button" className="welcome-solo" onClick={()=>go('network')}>
      Connect to use Firefox in OrbitOS <Icon name="right" size={15}/>
    </button>}
    {feedback&&<p role="status" className="welcome-feedback">{feedback}</p>}
    {demo&&<p className="tour-host"><strong>Use your own account</strong>
      Press <kbd>Ctrl+Alt+M</kbd> (Control+Option+M on Mac) and choose <strong>Open ChatGPT in this browser</strong>. This works even when OrbitOS is offline.</p>}
  </>
}

export function Tour({step,go,hour,choose,run,demo,hasNotes,onClose,personalize}:Props){
  const {result}=useNetwork()
  const heading=useRef<HTMLHeadingElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const [error,setError]=useState('')
  const [agent,setAgent]=useState(false)
  const first=step==='sky', last=step==='chatgpt'
  useLayoutEffect(()=>{
    if(scroll.current)scroll.current.scrollTop=0
    heading.current?.focus({preventScroll:true})
    setError('')
  },[step,agent])

  async function next(){
    if(agent)return setAgent(false)
    if(first)return go('network')
    if(!last)return go('chatgpt')
    if(hasNotes){
      try{await run('ui.open',{id:'survey'})}
      catch{setError('Field notes are unavailable. Choose Skip all to return to your workspace.');return}
    }
    onClose()
  }
  const label=first?'Next':last?(hasNotes?'Open field notes':'Go to desktop'):result?.online?'Continue':'Skip for now'
  return <form className="welcome tour" aria-labelledby="welcome-title" onSubmit={e=>{e.preventDefault();void next()}}>
    <div className="welcome-scroll" ref={scroll}>
      {first&&!agent&&<div className="welcome-sky"><Icon name="orbit" size={42}/>OrbitOS</div>}
      <div className="welcome-content">
        <h2 ref={heading} id="welcome-title" tabIndex={-1}>{agent?'Connect an agent':titles[step]}</h2>
        {agent?<AgentSetup run={run} demo={demo} onClose={onClose}/>:<>
        {(first||last)&&<button className="welcome-solo" type="button" onClick={()=>setAgent(true)}>
          <Icon name="terminal" size={16}/>Connect an agent<Icon name="right" size={15}/>
        </button>}
        {first&&<Sky demo={demo} hour={hour} choose={choose}/>}
        {step==='network'&&<>
          <p>Internet access lets you open ChatGPT in Firefox and install apps. You can explore your notes and run Linux tasks offline.</p>
          <div className="app-list"><InstallNetwork demo={demo}/></div>
          {demo&&<p className="welcome-hint">{result?.online
            ? 'Press Ctrl+C in Terminal to disconnect. Your desktop stays open.'
            : 'Requires Node.js 22 or later. The command shares no folders. To copy it on your computer, press Ctrl+Alt+M and open How to fix.'}</p>}
          {demo&&!result?.online&&<p className="tour-host"><strong>Prefer to skip this step?</strong>
            You can still use ChatGPT in your regular browser. Connect OrbitOS later from the network menu in the desktop bar.</p>}
        </>}
        {last&&<Chat run={run} demo={demo} go={go} hour={hour}/>}
        {error&&<p className="bad" role="alert">{error}</p>}
        </>}
      </div>
    </div>
    {agent?<footer>
      <button type="button" onClick={()=>setAgent(false)}><Icon name="left" size={15}/>Back</button>
      <button type="button" className="welcome-skip" onClick={onClose}>Go to desktop</button>
    </footer>:<footer>
      {!first&&<button type="button" onClick={()=>go(last?'network':'sky')}><Icon name="left" size={15}/>Back</button>}
      <span className="welcome-progress">Tour {tourSteps.indexOf(step)+1} of {tourSteps.length}</span>
      <button type="button" className="welcome-skip" onClick={onClose}>Skip all</button>
      {step!=='network'&&<button type="button" onClick={personalize}>Personalize</button>}
      <button type="submit" className={last&&result?.online?'tour-secondary':'primary'}>{label}</button>
    </footer>}
  </form>
}
