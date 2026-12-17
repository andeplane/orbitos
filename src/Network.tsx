import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import {Icon} from './Icon'
import type {Run} from './types'

type Result = {online:boolean,checkedAt:number}
type Connection = {result?:Result|null,checking:boolean,probe:(refresh?:boolean)=>Promise<void>}
const NetworkContext = createContext<Connection|null>(null)

export function useNetwork(){
  const connection=useContext(NetworkContext)
  if(!connection)throw Error('Missing desktop network service')
  return connection
}

// The menu and installer use the same Linux HTTPS probe. A host connection
// or a successful connector launch alone is insufficient evidence.
export function NetworkProvider({run,children}:{run:Run,children:ReactNode}){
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
  return <NetworkContext.Provider value={{result,checking,probe}}>{children}</NetworkContext.Provider>
}

export function useConnectorCheck(enabled:boolean){
  const {result,probe}=useNetwork()
  useEffect(()=>{
    // Poll more often while waiting for the computer's connector. The Linux
    // service caches its last check for ten seconds.
    if (!enabled || result?.online) return
    void probe()
    const timer=setInterval(()=>void probe(),11000)
    return ()=>clearInterval(timer)
  },[enabled,result?.online,probe])

}

export function Network({demo,canShare}:{demo:boolean,canShare:boolean}){
  const [visible,setVisible]=useState(false)
  const {result,checking,probe}=useNetwork()
  useConnectorCheck(demo&&visible)
  const label=result===undefined?'Checking internet…':result===null?'Check unavailable':
    result.online?'Connected to internet':'Offline'
  const compact=result===undefined?'Checking…':result===null?'Unknown':result.online?'Online':'Offline'
  const help=result?.online===false?(demo?'Complete setup':'How to fix'):''
  const icon=result?.online?<Icon name="check" size={16}/>:<svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true" viewBox="0 0 20 20">
    <circle cx="10" cy="10" r="8"/>
    <path d={result===undefined?'M10 5v5l3 2':'M10 6v5m0 3h.01'}/>
  </svg>
  return <>
    <button id="internet-toggle" popoverTarget="internet-panel" aria-controls="internet-panel"
      data-state={result?.online?'online':result===undefined?'checking':'warning'}
      title={label} aria-label={help?label+' · '+help:label}>
      {icon}<span aria-live="polite"><span className="internet-label">{label}</span><span className="internet-short">{compact}</span></span>
      {help&&<span className="internet-help">{help}</span>}
    </button>
    <section id="internet-panel" className="setup-panel" popover="auto" aria-labelledby="internet-heading"
      onToggle={e=>{
        const open=e.currentTarget.matches(':popover-open')
        setVisible(open)
        if(open)void probe()
      }}>
      <div className="between">
        <h2 id="internet-heading">{label}</h2>
        <button popoverTarget="internet-panel" popoverTargetAction="hide" aria-label="Close internet details"><Icon name="close" size={16}/></button>
      </div>
      {result===null?<p>OrbitOS couldn’t run the check. Try again when the desktop service is available.</p>:
        result?.online?<p>Linux reached Debian over HTTPS.{demo&&' Keep the connector running on your computer.'}</p>:
        result&&<>{demo?<>
          <p>Connect to download apps or try ChatGPT in Firefox. You can keep working offline.</p>
          <ol>
            <li>Run this in <strong>your computer’s terminal</strong>, outside OrbitOS, with Node.js 22 or newer.
              <code>npx orbitos-connect</code></li>
            <li>Open the link in the same Chrome profile. Allow local network access if asked, then come back here. Keep Terminal open.</li>
          </ol>
          <details>
            <summary>Still offline?</summary>
            <p>Check your computer’s connection and try again. If Linux still can’t reach Debian, save your work. Press <strong>Ctrl+Alt+M</strong> (Control+Option+M on Mac), choose <strong>Shut down</strong> and reopen the connector link.</p>
          </details>
        </>:<p>Linux couldn’t reach Debian. Check your connection. If you’re using a virtual machine, make sure its network adapter is connected.</p>}</>}
      {demo&&canShare&&<button className="setup-link" onClick={()=>document.getElementById('folders-toggle')?.click()}>
        Shared folders <Icon name="right" size={14}/>
      </button>}
      <div className="between internet-footer">
        <span>{result&&'Last check '+new Date(result.checkedAt).toLocaleTimeString('en-GB')}</span>
        <button disabled={checking} onClick={()=>void probe(true)}>{checking?'Checking…':'Check again'}</button>
      </div>
    </section>
  </>
}
