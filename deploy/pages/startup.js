// The emulator enters "running" before firmware has even drawn its first frame.
// Keep the startup UI responsive and the underlying guest inert until handoff.
const $ = id => document.getElementById(id)

export function beginBoot() {
  const start = performance.now()
  const steps = Array.from($('milestones').querySelectorAll('li'))
  const names = ['Starting virtual machine', 'Starting Debian Linux', 'Starting desktop', 'Opening OrbitOS']
  let current = -1
  $('milestones').hidden = false
  $('progress').hidden = true
  function advance(index) {
    if (index<=current) return
    current = index
    $('status').textContent = names[index]
    if(index===3)$('detail').textContent = 'Firefox is opening your workspace inside Linux.'
    steps.forEach((item,i)=>{
      item.classList.toggle('done',i<index)
      if(i===index)item.setAttribute('aria-current','step')
      else item.removeAttribute('aria-current')
    })
  }
  function tick() {
    const seconds = Math.floor((performance.now()-start)/1000)
    $('amount').textContent = Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
  }
  advance(0)
  tick()
  $('detail').textContent = 'Startup can take a few minutes.'
  const timer = setInterval(tick,1000)
  return {advance,stop:()=>clearInterval(timer)}
}

export function desktopHandoff(guest, boot, hasMarker) {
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
    boot.stop()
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
    if (/Reached target graphical.target|Started lightdm.service|Started Light Display Manager|Graphical login ready/.test(output)) {
      desktopSince ||= performance.now()
      boot.advance(3)
      output = ''
    } else if (/systemd\[1\]|Reached target .*Basic System|Starting lightdm.service/.test(output)) {
      boot.advance(2)
      output = ''
    } else if (!desktopSince && output.includes('Linux version ')) {
      boot.advance(1)
      output = ''
    }
  })
  // Only sample legacy disks. Firefox's empty startup window can look
  // similar to the workspace, so prefer the ready signal when available.
  // Do not strand a user behind the splash if they customized the desktop.
  function check() {
    const now = performance.now()
    // A loaded host can still be in the kernel after three minutes. Leave
    // the preview usable and the manual reveal available through a slow boot.
    if (!slow && !desktopSince && now-start > 120000) {
      slow = true
      $('detail').textContent = 'Still starting. Check the Linux screen for details.'
    }
    if (now-start > 900000 || (desktopSince && now-desktopSince > (hasMarker ? 600000 : 420000))) return reveal()
    if (hasMarker || !context || document.hidden || screen.width < 640) return
    context.drawImage(screen, 0, 0, sample.width, sample.height)
    const pixels = context.getImageData(0, 0, sample.width, sample.height).data
    let paper = 0, violet = 0
    for (let i=0; i<pixels.length; i+=4) {
      const r = pixels[i], g = pixels[i+1], b = pixels[i+2]
      if (Math.min(r,g,b)>218) paper++
      if (b>85 && b>g+20 && b>r+12 && r>30) violet++
    }
    painted = paper>100 && violet>48 ? painted+1 : 0
    if (painted) boot.advance(3)
    if (painted >= 2) reveal()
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
    off: ['Internet off', 'How to fix', 'Use Node.js 22 or newer. No folders are shared by default.'],
    connecting: ['Connecting to helper…', 'Help', 'Keep Terminal open while Linux checks the connection.'],
    connected: ['Connector connected', 'Details', 'Keep Terminal open. If websites won’t load, check this computer’s connection.'],
    lost: ['Connector disconnected', 'How to fix', 'Restart the connector and follow its link. If needed, shut down and reopen the link.']
  })[state]
  $('network').textContent = label
  const shortcut = $('quick-setup')
  const text = state==='connected' ? 'Connector linked' : state==='connecting' ? 'Connecting…' : 'Complete setup'
  shortcut.querySelector('span').textContent = text
  shortcut.setAttribute('aria-label',text+' · Internet and shared folders')
  shortcut.dataset.link = state
  $('network-action').textContent = action
  $('network-tip').textContent = tip
}

export function setupConnectorHelp() {
  for (const section of document.querySelectorAll('details.connector')) {
    if(section.id!=='folder-help')section.append($('connector-steps').content.cloneNode(true))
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

export function setupPower(record) {
  const abort = new AbortController()
  const options = {capture:true,signal:abort.signal}
  const menu = $('power')
  // Existing installations use Firefox's normal window. Give these users
  // access to its F11 key even if the outer browser reserves it.
  $('app-full').hidden = !!record.workspace
  // Installed guests keep their own UI. Expose the setup actions on old disks too.
  $('quick-setup').hidden = record.desktop>=4
  $('mount-instructions').hidden = !record.hostfs
  $('mount-upgrade').hidden = !!record.hostfs
  $('quick-setup').addEventListener('click',()=>toggle(true),options)
  $('app-full').addEventListener('click', () => {
    for (const type of ['keydown','keyup'])
      $('screen').dispatchEvent(new KeyboardEvent(type,{code:'F11',key:'F11',cancelable:true}))
  },options)
  function toggle(showNetwork=false) {
    if (menu.open) return menu.close()
    // A previous close event may still be queued when the menu reopens.
    $('network-help').open = showNetwork
    $('folder-help').open = false
    if (!$('assist-panel')?.hidden) $('assist-close')?.click()
    menu.showModal()
    if ($('network-help').open) menu.scrollTop=0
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
    if (!menu.open) $('screen').focus()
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
    const machine = $('machine')
    machine.style.setProperty('--bar',Math.min(52,Math.max(29,37*canvas.clientHeight/(canvas.height||900)))+'px')
    machine.style.setProperty('--slot',Math.min(68,Math.max(32,42*canvas.clientWidth/(canvas.width||1440)))+'px')
    machine.classList.toggle('compact',canvas.width<1300)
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
