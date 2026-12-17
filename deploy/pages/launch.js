import {desktopHandoff, setupPower, fullscreen, setupConnectorHelp, connectorStatus} from './startup.js'
import {fitGuestDisplay} from './fullscreen.js'
import {setupAssistant} from './assist.js'
import {typeLine} from './keyboard.js'
import {deferredNet, listenForPairing, sendPairing} from './pairing.js'
const $ = id => document.getElementById(id)
const key = 'orbitos.pages.v1'
const uid = () => crypto.randomUUID()
const local = () => JSON.parse(localStorage.getItem(key) || 'null')
const size = n => Math.round(n / 1048576) + ' MiB'
const state = msg => $('state').textContent = msg
const status = msg => $('status').textContent = msg
let active = false, vm, manifest, ready = false
let current = null
const introduction = $('intro').textContent
function check(record) {
  if (record && (!/^orbit-pages-[a-f0-9-]{36}$/.test(record.directory) ||
      record.arch !== 'amd64' || record.version !== 1)) throw Error('Unrecognized disk metadata. No disk was opened.')
  if (record?.other) {
    if (record.other.other || record.other.directory===record.directory)
      throw Error('Invalid second disk. No disk was opened.')
    check(record.other)
  }
  return record
}
function progress(done,total,action='') {
  $('progress').hidden = false
  $('progress').value = done / total
  status(action + size(done) + ' of ' + size(total) + ' · ' + Math.floor(100*done/total) + '%')
}
function report(e) {
  if (e?.name === 'AbortError') return
  $('error').hidden = false
  $('error').textContent = e.message || String(e)
  state('Check setup')
}
function paint() {
  current = check(local())
  $('start').disabled = active || !ready
  $('save').disabled = active || !current || !window.showSaveFilePicker
  $('restore').disabled = active || !!current
  $('remove').disabled = active || !current
  $('idle').hidden = active
  $('intro').hidden = !active
  const upgrade = current && current.desktop !== 2
  $('intro').textContent = upgrade && !current.other
    ? 'Your saved desktop has an update. After shutdown, choose “Try updated desktop” to keep both versions.'
    : introduction
  $('update').hidden = $('switch-hint').hidden = !upgrade && !current?.other
  $('switch-desktop').textContent = current?.other
    ? upgrade ? 'Switch to updated desktop' : 'Switch to previous desktop'
    : 'Try updated desktop'
  $('update-info').textContent = current?.other
    ? 'Each desktop keeps its own files and apps. Switch back here after shutdown.'
    : 'Get live network setup and app installs on a separate disk. Your current desktop and files stay here.'
  $('start').textContent = current ? 'Start OrbitOS' : 'Try again'
  $('usage').textContent = current
    ? 'This browser keeps your work. Export a backup before clearing site data. Backups include everything on your disk.'
    : 'Restore a trusted OrbitOS backup or start a new desktop.'
  if (!window.showSaveFilePicker) $('usage').textContent += ' Use desktop Chrome to export backups.'
  if (!active) {
    $('progress').hidden = true
    state(current ? 'Powered off' : 'Stopped')
    status(!$('error').hidden ? 'Startup interrupted' : current ? 'Your desktop is saved in this browser.' : 'Ready to start')
  }
}
async function setup() {
  if (!navigator.serviceWorker || !navigator.storage?.getDirectory || !navigator.locks)
    throw Error('Use a current desktop Chrome browser with site storage enabled.')
  await navigator.serviceWorker.register('./isolate.js', {scope:'./',type:'module',updateViaCache:'none'})
  await navigator.serviceWorker.ready
  if (!crossOriginIsolated || !window.SharedArrayBuffer) {
    if (sessionStorage.getItem(key+'.reload')) throw Error('Isolation is unavailable. Open this URL directly in a new Chrome tab and allow service workers.')
    if (!navigator.serviceWorker.controller) await Promise.race([
      new Promise(resolve=>navigator.serviceWorker.addEventListener('controllerchange',resolve,{once:true})),
      new Promise(resolve=>setTimeout(resolve,1500))])
    sessionStorage.setItem(key+'.reload','1')
    location.reload()
    return
  }
  sessionStorage.removeItem(key+'.reload')
  // Keep the one-use code through the isolation reload, then remove it
  // before opening the disk. No pairing data is kept in browser storage.
  if (/^#(connect|mount)=/.test(location.hash)) {
    sharing = location.hash.startsWith('#mount=')
    pairing = location.hash.slice(location.hash.indexOf('=')+1)
    history.replaceState(null, '', location.pathname + location.search)
  }
  current = check(local())
  ready = true
  // Start immediately, including on a return visit. Powering off stays off.
  if (location.hash === '#settings') {
    paint()
    $('storage').open = true
  } else await locked(launch)
}
async function locked(fn) {
  if (active) return
  $('error').hidden = true
  $('error').textContent = ''
  $('progress').removeAttribute('value')
  $('progress').hidden = false
  status('Starting OrbitOS…')
  const expected = current?.directory
  const preview = $('preview')
  const cycle = new AbortController()
  let transferred = false
  if (fn === launch || fn === switchDesktop) {
    // The preview is optional. Never make a boot wait on its assets or actions.
    import('./preview.js').then(({showPreview})=>{
      if (!cycle.signal.aborted && !$('configure').hidden) showPreview(preview)
    }).catch(()=>{ preview.hidden = true })
  }
  try {
    active = true
    paint()
    await navigator.locks.request(key, {ifAvailable:true}, async lock => {
      if (!lock && fn===launch && pairing!==undefined && !sharing) {
        status('Connecting to your open desktop…')
        try {
          await sendPairing(network)
          transferred = true
        } finally { connection = undefined }
        return
      }
      if (!lock) throw Error('OrbitOS is running in another tab. Save your work there, then press Ctrl+Alt+M and choose Shut down before reopening this link.')
      if (expected !== check(local())?.directory) throw Error('The selected disk changed. Reload before trying again.')
      await fn()
    })
  } catch (error) { report(error) }
  finally {
    cycle.abort()
    preview.replaceChildren()
    preview.hidden = $('reveal').hidden = true
    active = false
    $('configure').hidden = false
    $('machine').hidden = true
    document.body.classList.remove('running')
    paint()
    if (transferred) {
      $('idle').hidden = true
      state('Connected')
      status('Connected to your open OrbitOS desktop. Return to that tab. You can close this one.')
    }
  }
}
async function download(output) {
  const parts = manifest.parts
  const abort = new AbortController()
  const pending = []
  let offset = 0, sent = 0, loaded = 0
  async function segment(index) {
    const {path,sha256,bytes} = parts[index]
    if (!/^disk-[0-9]+$/.test(path)) throw Error('Invalid disk filename')
    for (let retry=0; retry<3; retry++) {
      try {
        const response = await fetch('./media/'+path, {cache:retry?'reload':'default',signal:abort.signal})
        if (!response.ok) throw Error('HTTP '+response.status)
        const data = await response.arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-256', data)
        if (data.byteLength !== bytes || Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('') !== sha256)
          throw Error('Disk checksum did not match')
        return new Uint8Array(data)
      } catch (error) {
        if (abort.signal.aborted) throw error
        if (retry===2) throw Error('Could not download OrbitOS. '+error.message)
        await new Promise(resolve=>setTimeout(resolve,800))
      }
    }
  }
  // Fetch ahead, keeping the decompressor in order and memory bounded.
  const stream = new ReadableStream({
    async pull(controller) {
      if (offset === parts.length) { controller.close(); return }
      while (pending.length < 3 && sent < parts.length) {
        pending.push(segment(sent++).catch(error=>({error})))
      }
      const data = await pending.shift()
      if (data.error) throw data.error
      controller.enqueue(data)
      offset++
      loaded += data.byteLength
      progress(loaded,manifest.bytes,'Downloading Linux · ')
    }
  })
  try { await stream.pipeThrough(new DecompressionStream('gzip')).pipeTo(output) }
  finally { abort.abort() }
}
async function install(previous) {
  const response = await fetch('./disk.json',{cache:'no-store'})
  manifest = response.ok && await response.json()
  if (!manifest?.parts?.length) throw Error('OrbitOS could not reach the download. Check your connection and try again.')
  if (previous && (manifest.desktop!==2 || !manifest.workspace)) throw Error('The updated desktop could not be verified. Your saved disk is unchanged.')
  if (sharing && manifest.hostfs!==1) throw Error('This image has no folder support yet. Reopen the connector link after the site updates.')
  status('Downloading OrbitOS · '+size(manifest.bytes))

  const estimate = await navigator.storage.estimate()
  if (estimate.quota - estimate.usage < 6 * 2 ** 30) throw Error('Allow at least 6 GiB of browser storage. Use a normal profile, not an incognito window.')
  const root = await navigator.storage.getDirectory()
  const directory = 'orbit-pages-'+uid()
  const dir = await root.getDirectoryHandle(directory,{create:true})
  try {
    const handle = await dir.getFileHandle('base.qcow2',{create:true})
    const output = await handle.createWritable()
    state('Downloading')
    await download(output)
    const disk = await handle.getFile()
    const data = new DataView(await disk.slice(0,32).arrayBuffer())
    if (data.byteLength<32 || data.getUint32(0)!==0x514649fb || data.getBigUint64(8)!==0n)
      throw Error('The OrbitOS image could not be verified. Retry the download.')
    // Seed only a brand-new writable disk. Never reapply to saved work.
    if (manifest.workspace) {
      $('progress').removeAttribute('value')
      await workspace(dir, manifest.workspace)
    }
    const record = {uuid:uid(),name:'OrbitOS Desktop',directory,arch:'amd64',version:1,workspace:!!manifest.workspace,hostfs:manifest.hostfs===1}
    if (manifest.desktop===2 && manifest.workspace) record.desktop = 2
    if (previous) record.other = previous
    localStorage.setItem(key,JSON.stringify(record))
    return record
  } catch (error) {
    await root.removeEntry(directory,{recursive:true}).catch(()=>{})
    throw error
  }
}
async function workspace(dir, {sha256,bytes}) {
  status('Preparing your workspace…')
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw Error('Invalid workspace checksum.')
  const response = await fetch('./media/workspace-'+sha256+'.gz')
  if (!response.ok) throw Error('Workspace download interrupted. Try again.')
  const data = await response.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (data.byteLength !== bytes || Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('') !== sha256)
    throw Error('The workspace could not be verified. Try again.')
  const file = await dir.getFileHandle('disk.qcow2',{create:true})
  await new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip')).pipeTo(await file.createWritable())
}
let pairing, connection, sharing=false
async function network() {
  if (pairing === undefined || connection) return connection ?? null
  const match = /^(\d{4,5})\.([a-zA-Z0-9_-]{43})$/.exec(pairing)
  if (!match || +match[1] < 1024 || +match[1] > 65535) throw Error('Reopen the local link printed by orbitos-connect.')
  const host = '127.0.0.1:' + match[1]
  let response
  try {
    response = await fetch('http://' + host + '/orbitos/v1/pair', {
      method: 'POST', headers: {'X-Orbit-Pair':match[2]}, credentials:'omit',
      cache:'no-store', redirect:'error', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(90000)
    })
  } catch {
    throw Error('Allow local network access in Chrome and keep orbitos-connect running. Then try again.')
  }
  if (response.status === 409) throw Error('Shut down your other OrbitOS tab, then reopen the local link.')
  const password = response.ok && (await response.json()).password
  if (typeof password !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(password))
    throw Error('The connection request expired. Open the local link printed by orbitos-connect again.')
  pairing = undefined
  connection = {relay:'ws://' + host + '/orbitos/v1/',user:'orbit',password}
  return connection
}
async function launch() {
  const assets = new URL('./sdk/modules/',location.href).href
  const {createMachine,opfs,testRelay} = await import('./sdk/packages/sdk/src/index.js')
  if (sharing && current && !current.hostfs)
    throw Error('Your disk predates shared folders. Open the private link in a new Chrome profile for a separate desktop. Your existing disk is unchanged.')
  if (pairing !== undefined || connection) status('Connecting through this computer…')
  const net = await network()
  if (net) {
    try { await testRelay({url:net.relay,user:net.user,password:net.password},assets) }
    catch { throw Error('Could not reach orbitos-connect. Restart the command and open its local link.') }
  }
  connectorStatus(net ? 'connecting' : 'off')
  const record = current || await install()
  $('desktop-full').classList.toggle('legacy',record.desktop!==2)
  const at = name => opfs(record.directory+'/'+name)
  state('Booting')
  status('Starting your desktop…')
  $('progress').removeAttribute('value')
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(record.directory)
  await dir.getFileHandle('base.qcow2')
  const guest = vm = await createMachine({
    net:net ?? deferredNet, uuid:record.uuid, kind:'x86_64-q35', firmware:'uefi',
    assets, memoryMib:2048, cpus:2, screen:'virtio',
    varsAt:at('uefi.fd'), disks:[{image:at('base.qcow2'),at:at('disk.qcow2'),sizeGib:40}]
  })
  $('machine').inert = true
  $('machine').hidden = false
  const signal = Promise.withResolvers()
  const detach = []
  try {
    detach.push(guest.attachScreen($('screen')), fitGuestDisplay($('screen'),guest),
      desktopHandoff(guest,status,record.workspace), setupPower(record.workspace),
      guest.on('relay', link => {
        if (net || connection) connectorStatus(link?.state === 'connected' ? 'connected'
          : link?.state === 'connecting' ? 'connecting' : 'lost')
      }),
      guest.on('state', value => {
        state(value[0].toUpperCase()+value.slice(1))
        if (value==='stopped') signal.resolve()
        if (value==='error') signal.reject(Error('Machine stopped unexpectedly. Reopen the saved disk to retry.'))
      }),
      guest.on('log', line=>{ if (/QuotaExceededError/.test(line)) report(Error('Disk full. Shut down the guest and make room on the host.')) }))
    detach.push(setupAssistant({canvas:$('screen'),onType:line=>typeLine($('screen'),line),
      screenshot:()=>guest.screenshot()}))
    if (!net) detach.push(listenForPairing(guest,
      linked=>{connection=linked;connectorStatus('connecting')},
      ()=>{connection=undefined;connectorStatus('lost')}))
    await Promise.all([guest.start(),signal.promise])
  } finally {
    vm=null
    for (const remove of detach) remove()
    if (!net) connection = undefined
    await guest.dispose()
    if (document.fullscreenElement) await document.exitFullscreen()
  }
}
// Never reapply a starter overlay to a writable disk. Publish the new pair
// only once both images have been verified and fully written to storage.
async function switchDesktop() {
  const {other,...selected} = current
  if (other) {
    current = {...other,other:selected}
    localStorage.setItem(key,JSON.stringify(current))
  } else current = await install(selected)
  await launch()
}
$('switch-desktop').onclick=()=>locked(switchDesktop)
$('start').onclick=()=>locked(launch)
$('shutdown').onclick=()=>vm?.shutdown().catch(report)
$('stop').onclick=()=>{ if (confirm('Cut power to the VM? Unsaved changes may be lost.')) vm?.stop() }
$('save').onclick=()=>locked(async()=>{
  state('Exporting')
  const {exportDisk}=await import('./vault.mjs')
  await exportDisk(current,progress)
})
$('restore').onclick=()=>$('incoming').click()
$('incoming').onchange=event=>{
  const file=event.target.files[0]
  event.target.value=''
  if (!file || current) return
  locked(async()=>{
    state('Restoring')
    const {restoreDisk}=await import('./vault.mjs')
    const record=await restoreDisk(file,progress)
    localStorage.setItem(key,JSON.stringify(record))
  })
}
$('remove').onclick=()=>locked(async()=>{
  if (!confirm('Permanently delete this OrbitOS disk from this browser profile? All its files will be lost.')) return
  await (await navigator.storage.getDirectory()).removeEntry(current.directory,{recursive:true})
  if (current.other) localStorage.setItem(key,JSON.stringify(current.other))
  else localStorage.removeItem(key)
})
window.addEventListener('beforeunload',e=>{ if(active){e.preventDefault(); e.returnValue=''} })
window.addEventListener('storage',e=>{if(!active && e.key===key) paint()})
setupConnectorHelp()
fullscreen()
setup().catch(error=>{
  report(error)
  $('progress').hidden = true
  status('OrbitOS could not start')
  $('idle').hidden = false
  $('storage').hidden = true
  $('start').textContent = 'Reload'
  $('start').onclick = () => location.reload()
})
