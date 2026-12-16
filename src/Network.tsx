import {useCallback,useEffect,useRef,useState} from 'react'
import {Icon} from './Icon'
import type {Run} from './types'

type Result = {online:boolean,checkedAt:number}

export function Network({run,demo}:{run:Run,demo:boolean}){
  const [result,setResult]=useState<Result|null>()
  const [checking,setChecking]=useState(false)
  const busy=useRef(false)
  const last=useRef(-Infinity)
  const probe=useCallback(async(refresh=false)=>{
    if(busy.current||(!refresh&&(document.hidden||performance.now()-last.current<10000)))return
    busy.current=true
    setChecking(true)
    try{
      const data=await run('desktop.network',refresh?{refresh:true}:{})
      if(typeof data?.online!=='boolean'||!Number.isSafeInteger(data.checkedAt))throw Error()
      setResult(data)
    }catch{
      setResult(null)
    }finally{
      last.current=performance.now()
      busy.current=false
      setChecking(false)
    }
  },[run])
  useEffect(()=>{
    const check=()=>void probe()
    check()
    const timer=setInterval(check,45000)
    window.addEventListener('focus',check)
    document.addEventListener('visibilitychange',check)
    return ()=>{
      clearInterval(timer)
      window.removeEventListener('focus',check)
      document.removeEventListener('visibilitychange',check)
    }
  },[probe])

  const label=result===undefined?'Checking internet…':result===null?'Check unavailable':
    result.online?'Connected to internet':'Offline'
  const icon=result?.online?<Icon name="check" size={16}/>:<svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" viewBox="0 0 20 20">
    <circle cx="10" cy="10" r="8"/>
    <path d={result===undefined?'M10 5v5l3 2':'M10 6v5m0 3h.01'}/>
  </svg>
  return <>
    <button id="internet-toggle" popoverTarget="internet-panel" aria-controls="internet-panel"
      data-state={result?.online?'online':result===undefined?'checking':'warning'}
      title={label} aria-label={label+(result?.online===false?' · How to fix':'')}>
      {icon}<span aria-live="polite">{label}</span>
      {result?.online===false&&<span className="internet-help">How to fix</span>}
    </button>
    <section id="internet-panel" popover="auto" aria-labelledby="internet-heading"
      onToggle={e=>{if(e.currentTarget.matches(':popover-open'))void probe()}}>
      <div className="between">
        <h2 id="internet-heading">{label}</h2>
        <button popoverTarget="internet-panel" popoverTargetAction="hide" aria-label="Close internet details"><Icon name="close" size={16}/></button>
      </div>
      {result===null?<p>OrbitOS couldn’t run the check. Try again when the desktop service is available.</p>:
        result?.online?<p>Linux reached Debian over HTTPS.{demo&&' Keep the connector running on your computer.'}</p>:
        result&&<>
          <p>Linux couldn’t reach Debian. The site may be temporarily unavailable.</p>
          {demo?<ol>
            <li>Save your work. Press <strong>Ctrl+Alt+M</strong> (Control+Option+M on Mac) and select <strong>Shut down</strong>.</li>
            <li>Run this in Terminal on your computer, outside OrbitOS, with Node.js 22 or newer.
              <code>npx orbitos-connect</code></li>
            <li>Allow local network access in Chrome if asked. Leave Terminal open.</li>
          </ol>:<p>Check your network connection. If you’re using a virtual machine, make sure its network adapter is connected.</p>}
        </>}
      <div className="between internet-footer">
        <span>{result&&'Last check '+new Date(result.checkedAt).toLocaleTimeString('en-GB')}</span>
        <button disabled={checking} onClick={()=>void probe(true)}>{checking?'Checking…':'Check again'}</button>
      </div>
    </section>
  </>
}
