import {beginBoot, desktopHandoff, setupPower, fullscreen, setupConnectorHelp, connectorStatus} from './startup.js'
import {fitGuestDisplay} from './fullscreen.js'
import {setupAssistant} from './assist.js'
import {typeLine} from './keyboard.js'
import {deferredNet, listenForPairing, sendPairing} from './pairing.js'
const $ = id => document.getElementById(id)
const key = 'orbitos.pages.v1'
const cpuPreference = 'orbitos.cpus'
const allowedCpus = ['2', '4', '6']
const latest = 7
const version = disk => disk.desktop ?? 1
const uid = () => crypto.randomUUID()
const local = () => JSON.parse(localStorage.getItem(key) || 'null')
const size = n => n < 1024 ? n+' bytes' : n < 1048576 ? Math.round(n/1024)+' KiB' : Math.round(n / 1048576) + ' MiB'
const state = msg => $('state').textContent = msg
const status = msg => { if ($('status').textContent!==msg) $('status').textContent = msg }
let active = false, vm, manifest, ready = false
let current = null
// A v2 installation may already have an older disk in "other". Preserve the
// whole chain, in selection order. Only the first entry is opened or exported.
function disks(record) {
  const list = []
  for (let disk=record; disk!=null; disk=disk.other) list.push(disk)
  return list
}
function check(record) {
  const seen = new Set()
  for (const disk of disks(record)) {
    if (typeof disk.directory!=='string' || !/^orbit-pages-[a-f0-9-]{36}$/.test(disk.directory) ||
        disk.arch !== 'amd64' || disk.version !== 1 || seen.has(disk.directory) ||
        !Number.isSafeInteger(version(disk)) || version(disk)<1)
      throw Error('Unrecognized disk metadata. No disk was opened.')
    seen.add(disk.directory)
  }
  return record
}
function progress(done,total) {
  $('progress').hidden = false
  const fraction = total ? done/total : 0
  $('progress').value = fraction
  $('amount').textContent = Math.floor(100*fraction)+'%'
  $('detail').textContent = size(done)+' of '+size(total)
}
function preparing(label,detail='') {
  status(label)
  $('milestones').hidden = true
  $('amount').textContent = ''
  $('detail').textContent = detail
  $('progress').removeAttribute('value')
}
function report(e) {
  if (e?.name === 'AbortError') return
  $('error').hidden = false
  $('error').textContent = e.message || String(e)
  state('Check setup')
}
function savedDisks() {
  const others = disks(current).slice(1)
  $('update').hidden = !others.length
  $('saved-disks').replaceChildren(...others.map((disk,index)=>{
    const button = document.createElement('button')
    button.textContent = 'Open saved disk '+(index+2)
    button.setAttribute('aria-describedby','update-info')
    button.onclick = ()=>locked(selectDisk,disk.directory)
    return button
  }))
}
function paint() {
  current = check(local())
  $('start').disabled = active || !ready
  $('save').disabled = active || !current || !window.showSaveFilePicker
  $('restore').disabled = active || !!current
  $('remove').disabled = active || !current
  $('idle').hidden = active
  $('intro').hidden = !active
  $('configure').classList.toggle('idle',!active)
  savedDisks()
  $('start').textContent = current ? 'Start OrbitOS' : 'Try again'
  $('usage').textContent = current
    ? 'Backups include only the selected desktop. Export each disk before clearing site data.'
    : 'Restore a trusted OrbitOS backup or start a new desktop.'
  if (!window.showSaveFilePicker) $('usage').textContent += ' Use desktop Chrome to export backups.'
  if (!active) {
    $('progress').hidden = true
    state(current ? 'Powered off' : 'Stopped')
    preparing(!$('error').hidden ? 'Startup interrupted' : current ? 'Your desktop is saved in this browser.' : 'Ready to start')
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
async function locked(fn, target) {
  if (active) return
  $('error').hidden = true
  $('error').textContent = ''
  $('progress').hidden = false
  preparing('Starting OrbitOS…','Startup can take a few minutes.')
  const expected = current?.directory
  const preview = $('preview')
  const cycle = new AbortController()
  let transferred = false
  if (fn === launch || fn === selectDisk) {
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
      current = check(local())
      if (expected !== current?.directory) throw Error('The selected disk changed. Reload before trying again.')
      await fn(target)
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
// Chrome inflates the archive in small pieces. Group them before crossing
// into the browser's file service, keeping the final partial write as well.
function diskWrites() {
  let parts=[], bytes=0
  function flush(controller) {
    if (!bytes) return
    controller.enqueue(new Blob(parts))
    parts=[]
    bytes=0
  }
  return new TransformStream({
    transform(part,controller) {
      bytes+=part.byteLength
      parts.push(part)
      if (bytes>=1024*1024) flush(controller)
    },
    flush
  })
}
async function download(output) {
  const parts = manifest.parts
  const abort = new AbortController()
  const pending = []
  let offset = 0, sent = 0, loaded = 0, last = -Infinity
  // Count all in-flight reads, even if an earlier segment has not arrived.
  // Roll back discarded bytes on retry. Keep at most three segments in memory.
  function received(bytes) {
    if (abort.signal.aborted) return
    loaded += bytes
    const now = performance.now()
    if (now-last<100 && loaded<manifest.bytes && bytes>=0) return
    last = now
    progress(loaded,manifest.bytes)
    if (loaded===manifest.bytes) status('Verifying Linux')
    else status('Downloading Linux')
  }
  async function segment(index) {
    const {path,sha256,bytes} = parts[index]
    if (!/^disk-[0-9]+$/.test(path) || !Number.isSafeInteger(bytes) || bytes<=0 || bytes>32*1024**2)
      throw Error('Invalid disk segment')
    for (let retry=0; retry<3; retry++) {
      let read=0
      try {
        const response = await fetch('./media/'+path, {cache:retry?'reload':'default',signal:abort.signal})
        if (!response.ok) throw Error('HTTP '+response.status)
        const data = new Uint8Array(bytes)
        const reader = response.body.getReader()
        try {
          for (;;) {
            const {done,value} = await reader.read()
            if (done) break
            data.set(value,read)
            read += value.length
            received(value.length)
          }
        } finally { await reader.cancel().catch(()=>{}) }
        const digest = await crypto.subtle.digest('SHA-256', data)
        if (read !== bytes || Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('') !== sha256)
          throw Error('Disk checksum did not match')
        return data
      } catch (error) {
        if (abort.signal.aborted) throw error
        received(-read)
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
      if (offset===parts.length) preparing('Unpacking Linux','Saving your disk in this browser.')
    }
  })
  try { await stream.pipeThrough(new DecompressionStream('gzip')).pipeThrough(diskWrites()).pipeTo(output) }
  finally { abort.abort() }
}
async function checkRelease() {
  const response = await fetch('./disk.json',{cache:'no-store'})
  manifest = response.ok && await response.json()
  if (!manifest?.parts?.length) throw Error('OrbitOS could not reach the download. Check your connection and try again.')
  const valid = file => Number.isSafeInteger(file?.bytes) && file.bytes>0 && file.bytes<=32*1024**2 &&
    typeof file.sha256==='string' && /^[a-f0-9]{64}$/.test(file.sha256)
  if (manifest.desktop!==latest || manifest.hostfs!==1 || !valid(manifest.workspace) || !valid(manifest.update) ||
      current && version(current)>manifest.desktop)
    throw Error('The current desktop could not be verified. Reload this page to try again.')
}

function updated(record) {
  return {...record,workspace:true,hostfs:true,desktop:manifest.desktop,release:manifest.update.sha256}
}

async function install() {
  status('Downloading Linux')
  progress(0,manifest.bytes)

  const estimate = await navigator.storage.estimate()
  if (estimate.quota - estimate.usage < 6 * 2 ** 30) throw Error('Allow at least 6 GiB of browser storage. Use a normal profile, not an incognito window.')
  const root = await navigator.storage.getDirectory()
  const {freshDirectory} = await import('./vault.mjs')
  const {name:directory,directory:dir} = await freshDirectory(root)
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
    const workspace = await verifiedPackage('workspace',manifest.workspace)
    const file = await dir.getFileHandle('disk.qcow2',{create:true})
    await new Blob([workspace]).stream().pipeThrough(new DecompressionStream('gzip')).pipeTo(await file.createWritable())
    const record = updated({uuid:uid(),name:'OrbitOS Desktop',directory,arch:'amd64',version:1})
    localStorage.setItem(key,JSON.stringify(record))
    return record
  } catch (error) {
    await root.removeEntry(directory,{recursive:true}).catch(()=>{})
    throw error
  }
}
async function verifiedPackage(name, {sha256,bytes}) {
  preparing(name==='update' ? 'Updating OrbitOS' : 'Preparing your workspace',
    name==='update' ? 'Keeping your files and installed apps.' : 'Adding the OrbitOS apps.')
  const response = await fetch('./media/'+name+'-'+sha256+'.gz')
  if (!response.ok) throw Error('Desktop download interrupted. Try again.')
  const data = await response.arrayBuffer()
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  if (data.byteLength !== bytes || Array.from(hash,n=>n.toString(16).padStart(2,'0')).join('') !== sha256)
    throw Error('The desktop download could not be verified. Try again.')
  return data
}

// The second drive is temporary installation media, never a replacement
// for disk.qcow2. Tidemark reuses any existing overlay, so discard only
// our own scratch drive before every retry, including after a tab crash.
async function updateMedia(dir, at) {
  const data = await verifiedPackage('update',manifest.update)
  const image = new Uint8Array(Math.ceil(data.byteLength / 512) * 512)
  image.set(new Uint8Array(data))
  await removeMedia(dir)
  return {image,at:at('orbit-update.qcow2')}
}
async function removeMedia(dir) {
  try { await dir.removeEntry('orbit-update.qcow2') }
  catch(error) { if(error.name!=='NotFoundError') throw error }
}

// Debian's systemd reads the one-boot drop-in from an SMBIOS OEM string.
// It runs the verified package before graphical login, on OrbitOS only.
function updateCredentials() {
  const hook = "[Service]\nExecStartPre=/bin/sh -ec 'test -f /etc/orbitos-demo; tar xzf /dev/vdb -C /run; sh /run/orbit-update/apply'\n"
  return ['io.systemd.credential.binary:systemd.unit-dropin.lightdm.service='+btoa(hook)]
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
  if (pairing !== undefined || connection) status('Connecting through this computer…')
  const net = await network()
  if (net) {
    try { await testRelay({url:net.relay,user:net.user,password:net.password},assets) }
    catch { throw Error('Could not reach orbitos-connect. Restart the command and open its local link.') }
  }
  connectorStatus(net ? 'connecting' : 'off')
  await checkRelease()
  const record = current || await install()
  const upgrading = record.release!==manifest.update.sha256 || version(record)!==manifest.desktop
  const at = name => opfs(record.directory+'/'+name)
  state('Booting')
  preparing('Opening your disk','Startup can take a few minutes.')
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(record.directory)
  await dir.getFileHandle('base.qcow2')
  const drives = [{image:at('base.qcow2'),at:at('disk.qcow2'),sizeGib:40}]
  await dir.getFileHandle('disk.qcow2')
  if (upgrading) {
    drives.push(await updateMedia(dir,at))
  }
  const savedCpus = localStorage.getItem(cpuPreference)
  const cpus = allowedCpus.includes(savedCpus) ? savedCpus : '2'
  $('cpus').value = cpus
  const guest = vm = await createMachine({
    net:net ?? deferredNet, uuid:record.uuid, kind:'x86_64-q35', firmware:'uefi',
    assets, memoryMib:2048, cpus:Number(cpus), screen:'virtio',
    varsAt:at('uefi.fd'), disks:drives, smbiosStrings:upgrading ? updateCredentials() : []
  })
  $('machine').inert = true
  $('machine').hidden = false
  const signal = Promise.withResolvers()
  const detach = []
  try {
    const boot = beginBoot(upgrading)
    const update = upgrading && {
      complete() {
        if (local()?.directory!==record.directory) throw Error('The selected disk changed.')
        localStorage.setItem(key,JSON.stringify(updated(record)))
      },
      fail() { signal.reject(Error('OrbitOS could not finish updating. Retry or export your saved disk under Options.')) }
    }
    detach.push(boot.stop)
    detach.push(guest.attachScreen($('screen')), fitGuestDisplay($('screen'),guest,$('quality')),
      desktopHandoff(guest,boot,update), setupPower(),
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
    if (upgrading) await removeMedia(dir)
    if (document.fullscreenElement) await document.exitFullscreen()
  }
}
// Some earlier versions created multiple disks. Apply the same release
// check to every disk, including restored backups, before handing it over.
async function selectDisk(directory) {
  const saved = disks(current)
  const index = saved.findIndex(disk=>disk.directory===directory)
  if (index<1) throw Error('The selected disk changed. Choose again.')
  saved.unshift(...saved.splice(index,1))
  current = saved.reduceRight((other,disk)=>{
    const entry = {...disk}
    if (other) entry.other = other
    else delete entry.other
    return entry
  },null)
  localStorage.setItem(key,JSON.stringify(current))
  await launch()
}
$('cpus').onchange=event=>{
  const {value} = event.currentTarget
  if (allowedCpus.includes(value)) localStorage.setItem(cpuPreference,value)
}
$('start').onclick=()=>locked(launch)
$('shutdown').onclick=()=>vm?.shutdown().catch(report)
$('stop').onclick=()=>{ if (confirm('Cut power to the VM? Unsaved changes may be lost.')) vm?.stop() }
$('save').onclick=()=>locked(async()=>{
  state('Exporting')
  preparing('Exporting backup')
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
    preparing('Restoring backup')
    const {restoreDisk}=await import('./vault.mjs')
    const record=await restoreDisk(file,progress)
    localStorage.setItem(key,JSON.stringify(record))
  })
}
$('remove').onclick=()=>locked(async()=>{
  if (!confirm('Permanently delete the selected disk and all its files? Other saved disks will stay here.')) return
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
  $('configure').classList.add('idle')
  $('intro').hidden = true
  $('detail').textContent = ''
  $('progress').hidden = true
  status('OrbitOS could not start')
  $('idle').hidden = false
  $('storage').hidden = true
  $('start').textContent = 'Reload'
  $('start').onclick = () => location.reload()
})
