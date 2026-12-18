import {useLayoutEffect, useRef, useState} from 'react'
import {seed} from '../web/seed.mjs'
import {Icon} from './Icon'
import {InstallNetwork} from './Apps'
import {AgentSetup} from './Agent'
import {useNetwork} from './Network'
import type {Run} from './types'

export const tourSteps = ['sky','network','agent','chatgpt'] as const
export type TourStep = typeof tourSteps[number]
type Props = {
  run:Run, demo:boolean, hasNotes:boolean, onClose:()=>void, personalize:()=>void,
  step:TourStep, go:(step:TourStep)=>void, hour:string, choose:(hour:string)=>void
}

// Use only the bundled example. The user's copy of this table may now contain private data.
const readings = seed.objects.find(item=>item.id==='sky')!.rows!
const titles = {sky:'Welcome to OrbitOS',network:'Connect OrbitOS',agent:'Connect an agent',chatgpt:'Try ChatGPT'}

function Sky({hour,choose}:Pick<Props,'hour'|'choose'>) {
  const row=readings.find(r=>r.Time===hour)!
  return <>
    <p>Pick an hour to try a photography question in ChatGPT.</p>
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
      <p className="welcome-hint">Opens chatgpt.com in a private Firefox window inside OrbitOS. ChatGPT on the web is separate from your Codex sign-in.</p>
    </> : <button type="button" className="welcome-solo" onClick={()=>go('network')}>
      Connect to use Firefox in OrbitOS <Icon name="right" size={15}/>
    </button>}
    {feedback&&<p role="status" className="welcome-feedback">{feedback}</p>}
    {demo&&<p className="tour-host"><strong>Prefer your usual browser?</strong>
      Press <kbd>Ctrl+Alt+M</kbd> (Control+Option+M on Mac) and choose <strong>Open ChatGPT in this browser</strong>. This works even when OrbitOS is offline.</p>}
  </>
}

export function Tour({step,go,hour,choose,run,demo,hasNotes,onClose,personalize}:Props){
  const {result}=useNetwork()
  const heading=useRef<HTMLHeadingElement>(null)
  const scroll=useRef<HTMLDivElement>(null)
  const [error,setError]=useState('')
  const first=step==='sky', last=step==='chatgpt'
  useLayoutEffect(()=>{
    if(scroll.current)scroll.current.scrollTop=0
    heading.current?.focus({preventScroll:true})
    setError('')
  },[step])

  async function next(){
    if(!last)return go(tourSteps[tourSteps.indexOf(step)+1])
    if(hasNotes){
      try{await run('ui.open',{id:'survey'})}
      catch{setError('Field notes are unavailable. Choose Skip all to return to your workspace.');return}
    }
    onClose()
  }
  const label=first?'Next':last?(hasNotes?'Open field notes':'Go to desktop'):step==='agent'||result?.online?'Continue':'Skip for now'
  return <form className="welcome tour" aria-labelledby="welcome-title" onSubmit={e=>{e.preventDefault();void next()}}>
    <div className="welcome-scroll" ref={scroll}>
      {first&&<div className="welcome-sky"><Icon name="orbit" size={42}/>OrbitOS</div>}
      <div className="welcome-content">
        <h2 ref={heading} id="welcome-title" tabIndex={-1}>{titles[step]}</h2>
        {first&&<p>OrbitOS is an <strong>agentic operating system</strong> built on Debian Linux. Connect Codex or Claude Code to read notes, run tasks and control your workspace.</p>}
        {first&&<button className="welcome-solo" type="button" onClick={()=>go('agent')}>
          <Icon name="terminal" size={16}/>Connect an agent<Icon name="right" size={15}/>
        </button>}
        {first&&<Sky hour={hour} choose={choose}/>}
        {step==='network'&&<>
          <p>Connect to sign in to Codex or Claude Code, install apps and try ChatGPT in Firefox. You can explore notes and run Linux tasks offline.</p>
          <div className="app-list"><InstallNetwork demo={demo}/></div>
          {demo&&<p className="welcome-hint">{result?.online
            ? 'Press Ctrl+C in Terminal to disconnect. Your desktop stays open.'
            : 'Requires Node.js 22 or later. The command shares no folders. To copy it on your computer, press Ctrl+Alt+M and open How to fix.'}</p>}
          {demo&&!result?.online&&<p className="tour-host"><strong>Prefer to skip this step?</strong>
            You can still use ChatGPT in your regular browser. Connect OrbitOS later from the network menu in the desktop bar.</p>}
        </>}
        {step==='agent'&&<AgentSetup run={run} demo={demo}/>}
        {last&&<Chat run={run} demo={demo} go={go} hour={hour}/>}
        {error&&<p className="bad" role="alert">{error}</p>}
      </div>
    </div>
    <footer>
      {!first&&<button type="button" onClick={()=>go(tourSteps[tourSteps.indexOf(step)-1])}><Icon name="left" size={15}/>Back</button>}
      <span className="welcome-progress">Tour {tourSteps.indexOf(step)+1} of {tourSteps.length}</span>
      <button type="button" className="welcome-skip" onClick={onClose}>Skip all</button>
      {(first||last)&&<button type="button" onClick={personalize}>Personalize</button>}
      <button type="submit" className={last&&result?.online?'tour-secondary':'primary'}>{label}</button>
    </footer>
  </form>
}
