import {createContext,useCallback,useContext,useEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import {Icon} from './Icon'
import type {Run} from './types'

type Folder={name:string,path:string,writable:boolean}
type Shares={folders?:Folder[]|null,scan:()=>Promise<void>,run:Run}
const FolderContext=createContext<Shares|null>(null)

// Both navigation surfaces use one Linux mount scan. The connector may
// provide internet without any folders, or files without working HTTPS.
export function FolderProvider({run,children}:{run:Run,children:ReactNode}){
  const [folders,setFolders]=useState<Folder[]|null>()
  const busy=useRef(false)
  const scan=useCallback(async()=>{
    if(busy.current||document.hidden)return
    busy.current=true
    try{
      const result=await run('mounts.list')
      if(!Array.isArray(result))throw Error()
      setFolders(prev=>JSON.stringify(prev)===JSON.stringify(result)?prev:result)
    }catch{setFolders(null)}
    finally{busy.current=false}
  },[run])
  useEffect(()=>{
    void scan()
    const timer=setInterval(scan,20000)
    document.addEventListener('visibilitychange',scan)
    window.addEventListener('focus',scan)
    return ()=>{
      clearInterval(timer)
      document.removeEventListener('visibilitychange',scan)
      window.removeEventListener('focus',scan)
    }
  },[scan])
  return <FolderContext.Provider value={{folders,scan,run}}>{children}</FolderContext.Provider>
}

function FolderIcon(){
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 6a2 2 0 0 1 2-2h5l3 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20"/>
  </svg>
}

export function HostFolders({open}:{open:(name:string)=>void}){
  const folders=useContext(FolderContext)?.folders
  if(!folders?.length)return null
  return <>
    <div className="rail-heading">My Computer</div>
    <nav aria-label="My Computer">
      {folders.map(({name,path,writable})=><button key={name} title={path} onClick={()=>open(name)}>
        <FolderIcon/><span>{name}</span><small style={{flexShrink:0}}>{writable?'Read/write':'Read only'}</small>
      </button>)}
    </nav>
  </>
}

function Instructions(){
  return <>
    <p>Share only non-sensitive folders. Apps and agents in this session can read them.</p>
    <ol>
      <li>Save your work. Press <strong>Ctrl+Alt+M</strong> (Control+Option+M on Mac) and choose <strong>Shut down</strong>.</li>
      <li>In your computer’s terminal, stop any running connector with <strong>Ctrl+C</strong>. From a project with docs and src folders, run
        <code>npx orbitos-connect --mount docs=./docs --mount src=./src</code>
        Both folders are read-only. Replace the names and paths with yours.</li>
      <li>Open the link in the same Chrome profile. Keep Terminal open. Find the folders in <strong>My Computer</strong> or <strong>/mnt/host</strong>.</li>
    </ol>
    <p className="setup-requirements">Requires macOS or Linux, Node.js 22+ and Python 3.9+.</p>
  </>
}

export function FolderMenu({demo}:{demo:boolean}){
  const {folders,scan,run}=useContext(FolderContext)!
  const [opening,setOpening]=useState('')
  const [error,setError]=useState('')
  const count=folders?.length??0
  const label=count?count+(count===1?' folder':' folders'):demo?'Share folders':'Folders'
  async function open(name:string){
    setOpening(name)
    setError('')
    try{
      await run('mounts.open',{name})
      document.getElementById('folders-panel')?.hidePopover()
    }catch{
      setError('Couldn’t open '+name+'. Check that the folder is still shared.')
      void scan()
    }finally{setOpening('')}
  }
  return <>
    <button id="folders-toggle" popoverTarget="folders-panel" aria-controls="folders-panel"
      title="Shared folders on your computer" aria-label={label}>
      <FolderIcon/><span>{label}</span>
    </button>
    <section id="folders-panel" className="setup-panel" popover="auto" aria-labelledby="folders-heading"
      onToggle={e=>{if(e.currentTarget.matches(':popover-open')){setError('');void scan()}}}>
      <div className="between">
        <h2 id="folders-heading">Shared folders</h2>
        <button popoverTarget="folders-panel" popoverTargetAction="hide" aria-label="Close folder details"><Icon name="close" size={16}/></button>
      </div>
      {folders===undefined?<p role="status">Checking for folders…</p>:folders===null?
        <p role="status">Can’t check folders. Reopen this menu to try again.</p>:count?
        <div className="mount-list">
          {folders.map(({name,path,writable})=><button key={name} disabled={!!opening} onClick={()=>void open(name)}>
            <FolderIcon/><span><strong>{name}</strong><small>{path}</small></span>
            <span>{opening===name?'Opening…':writable?'Read/write':'Read only'}</span><Icon name="right" size={14}/>
          </button>)}
        </div>:<p>No folders mounted. {demo&&'You can share folders when you start OrbitOS.'}</p>}
      {error&&<p className="bad" role="alert">{error}</p>}
      {demo&&(count?<details><summary>Change shared folders</summary><Instructions/></details>:<Instructions/>)}
    </section>
  </>
}
