// The emulator enters "running" before firmware has even drawn its first frame.
// Keep the startup UI responsive and the underlying guest inert until handoff.
const $ = id => document.getElementById(id)

export function desktopHandoff(guest, status, hasMarker) {
  const signal = new AbortController()
  const screen = $('screen')
  const machine = $('machine')
  const decoder = new TextDecoder()
  const sample = document.createElement('canvas')
  sample.width = 48
  sample.height = 32
  const context = sample.getContext('2d', {willReadFrequently:true})
  let output = '', desktopSince = 0, painted = 0, timer, closed = false
  const start = performance.now()

  function dispose() {
    if (closed) return
    closed = true
    off()
    signal.abort()
    clearInterval(timer)
    $('reveal').hidden = true
  }
  function reveal() {
    if (closed) return
    dispose()
    $('configure').hidden = true
    $('preview').replaceChildren()
    machine.inert = false
    document.body.classList.add('running')
    screen.focus({preventScroll:true})
  }
  const off = guest.on('console', bytes => {
    // Only match boot milestones. Never display, retain or forward the console.
    output = (output + decoder.decode(bytes,{stream:true})).slice(-1024).replace(/\x1b\[[\d;]*m/g,'')
    if (output.includes('ORBIT_DESKTOP_READY_V1')) return reveal()
    if (/Reached target graphical.target|Started lightdm.service/.test(output)) {
      desktopSince ||= performance.now()
      status('Opening your workspace…')
      output = ''
    } else if (!desktopSince && output.includes('Linux version ')) {
      status('Starting Debian Linux…')
      output = ''
    }
  })
  // Older disks lack this notification. If it is missing or late, look for
  // broad regions of the workspace wallpaper and its light paper surface.
  // Do not strand a user behind the splash if they customized the desktop.
  function check() {
    const now = performance.now()
    if (now-start > 180000 || (desktopSince && now-desktopSince > (hasMarker ? 120000 : 60000))) return reveal()
    if (!context || document.hidden || screen.width < 640) return
    context.drawImage(screen, 0, 0, sample.width, sample.height)
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data
    let paper = 0, violet = 0
    for (let i=0; i<pixels.length; i+=4) {
      const r = pixels[i], g = pixels[i+1], b = pixels[i+2]
      if (Math.min(r,g,b)>218) paper++
      if (b>85 && b>g+20 && b>r+12 && r>30) violet++
    }
    painted = paper>100 && violet>48 ? painted+1 : 0
    if (painted >= (hasMarker ? 4 : 2)) reveal()
  }
  $('reveal').hidden = false
  $('reveal').addEventListener('click',reveal,{signal:signal.signal})
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !document.fullscreenElement) {
      event.preventDefault()
      reveal()
    }
  },{signal:signal.signal})
  timer = setInterval(check, 750)
  return dispose
}

// The helper reports its link to this browser. Only Linux can confirm whether
// its own DNS and web requests work.
export function connectorStatus(state) {
  const [label, action, tip] = ({
    off: ['Internet off', 'How to fix', 'Copy the command, then choose Shut down below.'],
    connecting: ['Connecting to helper…', 'Help', 'Keep the connector running. If it cannot connect, choose Shut down below and try again.'],
    connected: ['Connector connected', 'Details', 'If websites won’t load, check this computer’s connection. To reconnect, first shut down OrbitOS.'],
    lost: ['Connector disconnected', 'How to fix', 'Save your work and choose Shut down below. Then restart the connector.']
  })[state]
  $('network').textContent = label
  $('network-action').textContent = action
  $('network-tip').textContent = tip
}

export function setupConnectorHelp() {
  for (const section of document.querySelectorAll('details.connector')) {
    section.append($('connector-steps').content.cloneNode(true))
    const code = section.querySelector('code')
    const result = section.querySelector('.copy-result')
    section.addEventListener('toggle', () => { result.textContent = '' })
    section.querySelector('[data-copy-connector]').onclick = async () => {
      try {
        await navigator.clipboard.writeText(code.textContent)
        result.textContent = 'Command copied.'
      } catch {
        if (!section.open) return
        code.focus()
        const range = document.createRange()
        range.selectNodeContents(code)
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        result.textContent = 'Command selected. Use Copy on your device.'
      }
    }
  }
}

export function setupPower(hasMarker) {
  const abort = new AbortController()
  const options = {capture:true,signal:abort.signal}
  const menu = $('power')
  // Existing installations use Firefox's normal window. Give these users
  // access to its F11 key even if the outer browser reserves it.
  $('app-full').hidden = !!hasMarker
  $('app-full').addEventListener('click', () => {
    for (const type of ['keydown','keyup'])
      $('screen').dispatchEvent(new KeyboardEvent(type,{code:'F11',key:'F11',cancelable:true}))
  },options)
  function toggle() {
    if (menu.open) return menu.close()
    if (!$('assist-panel')?.hidden) $('assist-close')?.click()
    menu.showModal()
  }
  window.addEventListener('keydown', event => {
    if ($('machine').inert || event.isComposing || !event.ctrlKey || !event.altKey ||
        event.shiftKey || event.metaKey || event.code !== 'KeyM') return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.repeat) toggle()
  },options)
  $('machine').addEventListener('touchstart',event=>{
    if (event.touches.length===3) {
      event.preventDefault()
      toggle()
    }
  },{...options,passive:false})
  menu.addEventListener('click',event=>{
    if (event.target.closest('[data-copy-connector]')) return
    if (event.target.closest('button') || event.target===menu) menu.close()
  },options)
  menu.addEventListener('close',()=>{
    $('network-help').open = false
    $('screen').focus()
  },options)
  return () => {
    abort.abort()
    menu.close()
  }
}

export function fullscreen() {
  const update = () => {
    $('immersive').hidden = !document.fullscreenEnabled || !!document.fullscreenElement
    $('full').hidden = !document.fullscreenEnabled
    $('full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'
  }
  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      // The desktop still occupies the full tab when fullscreen is unavailable.
      $('immersive').hidden = $('full').hidden = true
    }
  }
  document.addEventListener('fullscreenchange',update)
  $('immersive').onclick = $('full').onclick = toggle
  update()
}
