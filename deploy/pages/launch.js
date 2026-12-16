import {setupAssistant} from './assist.js'
import {typeLine} from './keyboard.js'
const $ = id => document.getElementById(id)
const key = 'orbitos.pages.v1'
const uid = () => crypto.randomUUID()
const local = () => JSON.parse(localStorage.getItem(key) || 'null')
const size = n => Math.round(n / 1048576) + ' MiB'
const state = msg => $('state').textContent = msg
const status = msg => $('status').textContent = msg
let active = false, vm, manifest, ready = false
let current = null
function check(record) {
  if (record && (!/^orbit-pages-[a-f0-9-]{36}$/.test(record.directory) ||
      record.arch !== 'amd64' || record.version !== 1)) throw Error('Unrecognized disk metadata. No disk was opened.')
  return record
}
function progress(done,total) {
  $('progress').hidden = false
  $('progress').value = done / total
  status(size(done) + ' of ' + size(total) + ' · ' + Math.floor(100*done/total) + '%')
}
function report(e) {
  if (e?.name === 'AbortError') return
  $('error').hidden = false
  $('error').textContent = e.message || String(e)
  state('Check setup')
}
function paint() {
  current = check(local())
  $('start').disabled = active || !ready || (!current && !manifest)
  $('save').disabled = active || !current || !window.showSaveFilePicker
  $('restore').disabled = $('pick').disabled = active || !!current
  $('remove').disabled = active || !current
  $('start').textContent = current ? 'Continue machine' : 'Start machine'
  $('size').textContent = current ? 'Saved in this browser' : manifest ? size(manifest.bytes)+' initial download' : 'Choose a disk below'
  $('headline').textContent = current ? current.name : 'Your Linux desktop'
  $('usage').textContent = current ? 'Export a backup while the VM is stopped. Backups contain the entire machine, including any passwords and documents. Restore into an empty workspace.' : 'Start a new machine or restore a trusted .orbitvm backup here.'
  if (!window.showSaveFilePicker) $('usage').textContent += ' Use desktop Chrome to export backups.'
  if (!active) {
    $('progress').hidden = true
    if (ready) {
      state(current ? 'Powered off' : 'Ready')
      status(current ? 'Reopen the virtual disk in this browser profile.' :
        manifest ? 'Use desktop Chrome with at least 6 GiB free. Allow a few minutes on first boot.' :
        'Choose OrbitOS.qcow2.gz below. The first hosted image is being prepared.')
    }
  }
}
async function setup() {
  if (!navigator.serviceWorker || !navigator.storage?.getDirectory || !navigator.locks || !window.Terminal)
    throw Error('Use a current desktop Chrome browser with site storage enabled.')
  await navigator.serviceWorker.register('./isolate.js', {scope:'./',updateViaCache:'none'})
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
  const response = await fetch('./disk.json',{cache:'no-store'})
  if (response.ok) manifest = await response.json()
  if (!manifest && !local()) {
    $('pick').closest('details').open = true
    $('size').textContent = 'Choose a disk below'
  }
  ready = true
  paint()
}
async function locked(fn) {
  if (active) return
  $('error').hidden = true
  const expected = current?.directory
  try {
    active = true
    paint()
    await navigator.locks.request(key, {ifAvailable:true}, async lock => {
      if (!lock) throw Error('The virtual disk is open in another tab. Shut it down there first.')
      if (expected !== check(local())?.directory) throw Error('The selected disk changed. Reload before trying again.')
      await fn()
    })
  } catch (error) { report(error) }
  finally {
    active = false
    $('configure').hidden = false
    $('machine').hidden = true
    document.body.classList.remove('running')
    paint()
  }
}
async function download(output) {
  let offset = 0
  const parts = manifest.parts
  const stream = new ReadableStream({
    async pull(controller) {
      if (!parts[offset]) { controller.close(); return }
      const {path,sha256,bytes} = parts[offset]
      if (!/^disk-[0-9]+$/.test(path)) throw Error('Invalid disk filename')
      for (let retry=0; retry<3; retry++) {
        try {
          const response = await fetch('./media/'+path, {cache:retry?'reload':'default'})
          if (!response.ok) throw Error('Download returned HTTP '+response.status)
          const data = await response.arrayBuffer()
          const digest = await crypto.subtle.digest('SHA-256', data)
          if (data.byteLength !== bytes || Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('') !== sha256)
            throw Error('Disk checksum did not match')
          controller.enqueue(new Uint8Array(data))
          offset++
          progress(parts.slice(0,offset).reduce((n,p)=>n+p.bytes,0),manifest.bytes)
          return
        } catch (error) {
          if (retry===2) throw Error('Could not verify segment '+(offset+1)+'. '+error.message)
          await new Promise(resolve=>setTimeout(resolve,800))
        }
      }
    }
  })
  await stream.pipeThrough(new DecompressionStream('gzip')).pipeTo(output)
}
async function install(file) {
  const estimate = await navigator.storage.estimate()
  if (estimate.quota - estimate.usage < 6 * 2 ** 30) throw Error('Allow at least 6 GiB of browser storage. Use a normal profile, not an incognito window.')
  const root = await navigator.storage.getDirectory()
  const directory = 'orbit-pages-'+uid()
  const dir = await root.getDirectoryHandle(directory,{create:true})
  try {
    const handle = await dir.getFileHandle('base.qcow2',{create:true})
    const output = await handle.createWritable()
    if (!file) {
      state('Installing Debian')
      await download(output)
    } else {
      state('Copying disk')
      let done=0
      let input = file.stream().pipeThrough(new TransformStream({
        transform(chunk,controller) { controller.enqueue(chunk); progress(done+=chunk.length,file.size) }
      }))
      if (/\.gz$/i.test(file.name)) input=input.pipeThrough(new DecompressionStream('gzip'))
      await input.pipeTo(output)
    }
    const disk = await handle.getFile()
    const data = new DataView(await disk.slice(0,32).arrayBuffer())
    if (data.byteLength<32 || data.getUint32(0)!==0x514649fb || data.getBigUint64(8)!==0n)
      throw Error('Select a standalone QCOW2 disk without a backing file.')
    const record = {uuid:uid(),name:file?.name || 'OrbitOS Desktop',directory,arch:'amd64',version:1}
    localStorage.setItem(key,JSON.stringify(record))
    return record
  } catch (error) {
    await root.removeEntry(directory,{recursive:true}).catch(()=>{})
    throw error
  }
}
function show(serial) {
  $('screen').hidden = serial
  $('serial').hidden = !serial
  $('display').setAttribute('aria-pressed',String(!serial))
  $('console').setAttribute('aria-pressed',String(serial))
}
function network() {
  const input = $('relay').value.trim()
  if (!input) return null
  let url
  try { url = new URL(input) } catch { throw Error('Enter a valid secure WebSocket URL for your relay.') }
  if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash)
    throw Error('Use a trusted wss:// relay without credentials, query or fragment.')
  return {relay:url.href}
}
async function launch() {
  const net = network()
  $('network').textContent = net ? 'Connecting relay' : 'Guest offline'
  const {createMachine,opfs} = await import('./sdk/packages/sdk/src/index.js')
  const record = current || await install()
  const at = name => opfs(record.directory+'/'+name)
  state('Booting')
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(record.directory)
  await dir.getFileHandle('base.qcow2')
  const guest = vm = await createMachine({
    net, uuid:record.uuid, kind:'x86_64-q35', firmware:'uefi',
    assets:new URL('./sdk/modules/',location.href).href, memoryMib:2048, cpus:2, screen:'virtio',
    varsAt:at('uefi.fd'), disks:[{image:at('base.qcow2'),at:at('disk.qcow2'),sizeGib:40}]
  })
  $('relay').value=''
  $('configure').hidden=true
  $('machine').hidden=false
  document.body.classList.add('running')
  const terminal = new window.Terminal({rows:28,cols:100,fontSize:13,theme:{background:'#080e17'}})
  const signal = Promise.withResolvers()
  const detach = []
  try {
    terminal.open($('serial'))
    detach.push(guest.attachScreen($('screen')),guest.attachTerminal(terminal),
      guest.on('relay', link => {
        $('network').textContent = net && link && link.state !== 'unset' ? 'Relay ' + link.state : 'Guest offline'
      }),
      guest.on('state', value => {
        state(value[0].toUpperCase()+value.slice(1))
        if (value==='stopped') signal.resolve()
        if (value==='error') signal.reject(Error('Machine stopped unexpectedly. Reopen the saved disk to retry.'))
      }),
      guest.on('log', line=>{ if (/QuotaExceededError/.test(line)) report(Error('Disk full. Shut down the guest and make room on the host.')) }))
    $('display').onclick=()=>{show(false);$('screen').focus()}
    $('console').onclick=()=>{show(true);terminal.focus()}
    $('display').click()
    detach.push(setupAssistant({canvas:$('screen'),onType:line=>typeLine($('screen'),line),
      screenshot:()=>guest.screenshot(),onError:e=>{$('tip').textContent=e.message||String(e)}}))
    await Promise.all([guest.start(),signal.promise])
  } finally {
    vm=null
    for (const remove of detach) remove()
    terminal.dispose()
    await guest.dispose()
    $('serial').replaceChildren()
    if (document.fullscreenElement) await document.exitFullscreen()
  }
}
$('start').onclick=()=>locked(launch)
$('full').disabled=!document.fullscreenEnabled
$('full').onclick=async()=>{
  try {
    if(document.fullscreenElement) await document.exitFullscreen()
    else await $('machine').requestFullscreen()
  } catch { $('tip').textContent='Full screen is unavailable in this browser.' }
}
document.addEventListener('fullscreenchange',()=>{ $('full').textContent=document.fullscreenElement?'Exit full screen':'Full screen' })
$('shutdown').onclick=()=>vm?.shutdown().catch(report)
$('stop').onclick=()=>{ if (confirm('Cut power to the VM? Unsaved changes may be lost.')) vm?.stop() }
$('save').onclick=()=>locked(async()=>{
  state('Exporting')
  const {exportDisk}=await import('./vault.mjs')
  await exportDisk(current,progress)
})
$('restore').onclick=()=>$('incoming').click()
$('pick').onclick=()=>$('base').click()
for (const input of ['incoming','base']) $(input).onchange=event=>{
  const file=event.target.files[0]
  event.target.value=''
  if (!file || current) return
  locked(async()=>{
    if (input==='base') { await install(file); return }
    state('Restoring')
    const {restoreDisk}=await import('./vault.mjs')
    const record=await restoreDisk(file,progress)
    localStorage.setItem(key,JSON.stringify(record))
  })
}
$('remove').onclick=()=>locked(async()=>{
  if (!confirm('Permanently delete this OrbitOS disk from this browser profile? All its files will be lost.')) return
  await (await navigator.storage.getDirectory()).removeEntry(current.directory,{recursive:true})
  localStorage.removeItem(key)
})
window.addEventListener('beforeunload',e=>{ if(active){e.preventDefault(); e.returnValue=''} })
window.addEventListener('storage',e=>{if(!active && e.key===key) paint()})
setup().catch(report)
