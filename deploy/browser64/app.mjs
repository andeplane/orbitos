import { setupFullscreen, fitGuestDisplay } from './fullscreen.js'
import { setupAssistant } from './assist.js'
import { typeLine } from './keyboard.js'
import { setupLogin } from './login.mjs'

const el = id => document.getElementById(id)
const key = 'orbit.v1'
const saved = JSON.parse(localStorage.getItem(key) || 'null')
let vm
let terminal
let release
let detach = []
let config

async function setup() {
  config = await (await fetch('/machine.json')).json()
  if (config.relay) el('relay').value = 'ws://127.0.0.1:8765/'
  el('files').hidden = el('files').disabled = Boolean(saved || config.preset)
  if (saved) {
    el('intro').textContent = 'Continue with ' + saved.name + ' (' + saved.arch + ') and its existing browser disk.'
    el('start').textContent = 'Continue machine'
  } else if (config.preset) {
    el('intro').textContent = 'Ready to start Debian 13 (' + config.arch + ') with the OrbitOS setup CD. This browser keeps your virtual disk.'
  }
  if (!crossOriginIsolated || !navigator.storage?.getDirectory || !navigator.locks || !window.Terminal) {
    throw new Error('Use an up-to-date desktop Chrome browser with site storage enabled at the printed local URL.')
  }
  el('start').disabled = false
  el('state').textContent = 'Ready'
}

function network() {
  const value = el('relay').value.trim()
  if (!value) return null
  const url = new URL(value)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'wss:' && !(loopback && url.protocol === 'ws:')) || url.username || url.password) {
    throw new Error('Use a trusted wss:// relay, or ws:// on loopback, without embedded credentials.')
  }
  return { relay: url.href }
}

async function prepare() {
  if (saved) return saved
  const storage = await navigator.storage.estimate()
  if (storage.quota - storage.usage < 6 * 2 ** 30) {
    throw new Error('Allow at least 6 GiB of browser storage for the desktop. Use a regular profile with sufficient free space.')
  }
  el('state').textContent = 'Copying disk'
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('orbit', { create: true })
  for (const [name, field] of [['base.qcow2', 'disk'], ['seed.iso', 'seed']]) {
    let input
    if (config.preset) {
      const response = await fetch('/media/' + field)
      if (!response.ok) throw new Error('Missing ' + field + ' in the configured media folder.')
      input = response.body
    } else input = el(field).files[0].stream()
    const handle = await dir.getFileHandle(name, { create: true })
    await input.pipeTo(await handle.createWritable())
    const copy = await handle.getFile()
    if (field === 'disk') {
      const head = new DataView(await copy.slice(0, 32).arrayBuffer())
      if (head.byteLength < 32 || head.getUint32(0) !== 0x514649fb || head.getBigUint64(8) !== 0n) {
        throw new Error('Choose a standalone QCOW2 image, such as a Debian 13 generic cloud disk.')
      }
    } else if (await copy.slice(32769, 32774).text() !== 'CD001') throw new Error('Select the generated seed.iso file.')
  }
  const record = {
    uuid: crypto.randomUUID(),
    name: config.preset ? config.diskName : el('disk').files[0].name,
    arch: config.preset ? config.arch : el('arch').value
  }
  localStorage.setItem(key, JSON.stringify(record))
  return record
}

function display(serial) {
  el('screen').hidden = serial
  el('serial').hidden = !serial
  el('display').setAttribute('aria-pressed', String(!serial))
  el('console').setAttribute('aria-pressed', String(serial))
  if (serial) terminal.focus()
  else el('screen').focus()
}

function setupControls() {
  const menu = el('vm-controls')
  const machine = el('machine')
  const events = new AbortController()
  const signal = events.signal
  const close = () => {
    menu.close()
    if (el('screen').hidden) terminal?.focus()
    else el('screen').focus({preventScroll:true})
  }
  function toggle() {
    if (menu.open) return close()
    if (el('login')?.open) return
    if (document.pointerLockElement) document.exitPointerLock()
    if (el('assist-panel') && !el('assist-panel').hidden) el('assist-close').click()
    menu.showModal()
  }
  el('controls-toggle').addEventListener('click', toggle, {signal})
  window.addEventListener('keydown', event => {
    if (event.isComposing || el('login')?.open) return
    const shortcut = event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && event.code === 'KeyM'
    if (!shortcut && !(menu.open && event.key === 'Escape')) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) toggle()
  }, {capture:true, signal})
  machine.addEventListener('touchstart', event => {
    if (event.touches.length !== 3 || el('login')?.open) return
    event.preventDefault()
    event.stopImmediatePropagation()
    toggle()
  }, {capture:true, passive:false, signal})
  menu.addEventListener('cancel', event => { event.preventDefault(); close() }, {signal})
  // Restore guest focus before another dialog, the assistant, or fullscreen
  // claims this same user gesture. Never synthesize a second button press.
  menu.addEventListener('click', event => {
    if (!menu.open) return
    if (event.target.closest('button:enabled')) return close()
    if (event.target !== menu) return
    const box = menu.getBoundingClientRect()
    if (event.clientX < box.left || event.clientX > box.right ||
        event.clientY < box.top || event.clientY > box.bottom) close()
  }, {capture:true, signal})
  return () => {
    events.abort()
    if (menu.open) menu.close()
  }
}

function disconnect() {
  el('network').textContent = ''
  const old = vm
  vm = null
  for (const remove of detach.splice(0)) remove()
  terminal?.dispose()
  terminal = null
  old?.dispose()
  release?.()
  release = null
  if (document.fullscreenElement === el('machine')) document.exitFullscreen().catch(() => {})
  if (!el('machine').hidden) {
    el('machine').hidden = true
    document.body.classList.remove('running')
    el('stopped').hidden = false
    el('stopped').before(el('error'))
    el('reload').focus()
  }
}

function report(error) {
  disconnect()
  el('state').textContent = 'Stopped'
  el('error').textContent = error.message + ' Reload to retry.'
  console.error(error)
}

async function boot() {
  if (JSON.stringify(saved) !== (localStorage.getItem(key) ?? 'null')) throw new Error('Machine changed in another tab.')
  const net = network()
  const { createMachine, opfs } = await import('/sdk/packages/sdk/src/index.js')
  const { uuid, arch } = await prepare()
  el('state').textContent = 'Preparing'
  vm = await createMachine({
    uuid, kind: arch === 'amd64' ? 'x86_64-q35' : 'aarch64-virt',
    assets: new URL('/sdk/modules/', location.href).href,
    memoryMib: 2048, cpus: 2, screen: 'virtio', firmware: 'uefi',
    varsAt: opfs('orbit/uefi.fd'),
    disks: [{ image: opfs('orbit/base.qcow2'), at: opfs('orbit/disk.qcow2'), sizeGib: 40 }],
    cds: [opfs('orbit/seed.iso')], net
  })
  el('configure').hidden = true
  document.body.classList.add('running')
  el('vm-controls').append(el('error'))
  el('machine').hidden = false
  el('network').textContent = net ? 'Connecting to relay' : 'Offline'
  el('progress').textContent = 'Click the display to type. Serial shows the boot log.'
  terminal = new window.Terminal({ rows: 28, cols: 100, fontSize: 13, theme: { background: '#080e17' } })
  terminal.open(el('serial'))
  const decoder = new TextDecoder()
  let tail = '', installing = true
  detach.push(setupControls())
  detach.push(vm.attachScreen(el('screen')), vm.attachTerminal(terminal),
    vm.on('console', bytes => {
      if (!installing) return
      tail = (tail + decoder.decode(bytes, {stream:true})).slice(-4096)
      const lines = [...tail.matchAll(/OrbitOS Desktop +([^\r\n]+)/g)]
      if (lines.length) {
        const step = lines.at(-1)[1]
        el('progress').textContent = step
        if (step.includes('Graphical login ready')) { installing = false; tail = '' }
      }
    }),
    vm.on('relay', link => {
      el('network').textContent = !net || !link || link.state === 'unset' ? 'Offline' : 'Relay ' + link.state
    }),
    vm.on('state', state => {
      el('state').textContent = state
      if (['stopped', 'error'].includes(state)) {
        el('progress').textContent = 'Machine ' + state + '. Reload this page to start it again.'
        queueMicrotask(disconnect)
      }
    }),
    vm.on('log', line => {
      if (/QuotaExceededError/.test(line)) el('error').textContent = 'The browser refused a disk write. Shut down and free disk space before restarting.'

    }))
  const canvas = el('screen')
  detach.push(fitGuestDisplay(canvas, vm))
  detach.push(setupFullscreen(el('machine'),el('full')))
  detach.push(setupAssistant({
    canvas,
    onType: line => typeLine(canvas, line),
    screenshot: () => vm.screenshot(),
    onError: error => { el('progress').textContent = error.message || String(error) }
  }))
  const hint = el('assistant-root').querySelector('.assist-hint')
  if (hint) hint.textContent = 'Codex and Claude need working installations and an internet connection. Terminal typing uses the US keyboard layout.'
  el('signin').disabled = !net
  detach.push(setupLogin({terminal, enabled: !!net}))
  display(false)
  await vm.start()
}

el('configure').addEventListener('submit', event => {
  event.preventDefault()
  el('start').disabled = true
  navigator.locks.request(key, { ifAvailable: true }, async lock => {
    if (!lock) throw new Error('The browser disk is in use in another tab.')
    const done = new Promise(resolve => { release = resolve })
    await boot()
    await done
  }).catch(report)
})
el('display').onclick = () => display(false)
el('console').onclick = () => display(true)
el('reload').onclick = () => location.reload()
el('shutdown').onclick = () => vm?.shutdown().catch(error => {
  el('error').textContent = error.message
  if (vm && !el('vm-controls').open && !el('login')?.open) el('vm-controls').showModal()
})
el('stop').onclick = () => {
  if (confirm('Cut power to this machine? Unsaved work may be lost.')) vm?.stop()
}
addEventListener('beforeunload', event => {
  if (vm) { event.preventDefault(); event.returnValue = '' }
})
setup().catch(report)
