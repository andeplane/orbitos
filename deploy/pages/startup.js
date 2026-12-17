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
  let output = '', desktopSince = 0, painted = 0, timer, closed = false, slow = false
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
    // A loaded host can still be in the kernel after three minutes. Leave
    // the preview usable and the manual reveal available through a slow boot.
    if (!slow && !desktopSince && now-start > 120000) {
      slow = true
      status('Linux is still starting. You can explore the examples while it loads.')
    }
    if (now-start > 600000 || (desktopSince && now-desktopSince > (hasMarker ? 240000 : 90000))) return reveal()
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
    off: ['Internet off', 'How to fix', 'Run the command in Terminal on this computer. Keep this tab open.'],
    connecting: ['Connecting to helper…', 'Help', 'Keep Terminal open while Linux checks the connection.'],
    connected: ['Connector connected', 'Details', 'Keep Terminal open. If websites won’t load, check this computer’s connection.'],
    lost: ['Connector disconnected', 'How to fix', 'Restart the connector and follow its link. If needed, shut down and reopen the link.']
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
  const button = $('desktop-full')
  const canvas = $('screen')
  function size(){
    button.style.setProperty('--bar',Math.min(52,Math.max(29,37*canvas.clientHeight/(canvas.height||900)))+'px')
    button.style.setProperty('--slot',Math.min(68,Math.max(32,42*canvas.clientWidth/(canvas.width||1440)))+'px')
  }
  new ResizeObserver(size).observe(canvas)
  new MutationObserver(size).observe(canvas,{attributeFilter:['width','height']})
  const update = () => {
    $('immersive').hidden = !document.fullscreenEnabled || !!document.fullscreenElement
    button.hidden = $('full').hidden = !document.fullscreenEnabled
    $('full').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'
    button.title = $('full').textContent
    button.setAttribute('aria-label',button.title)
    button.setAttribute('aria-pressed',String(!!document.fullscreenElement))
  }
  async function toggle() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch {
      update()
      if (!button.hidden) button.title = 'Full screen was blocked. Try your browser’s full screen control.'
    } finally {
      if (!$('machine').hidden && !$('machine').inert) canvas.focus({preventScroll:true})
    }
  }
  document.addEventListener('fullscreenchange',update)
  button.onclick = $('immersive').onclick = $('full').onclick = toggle
  update()
}
