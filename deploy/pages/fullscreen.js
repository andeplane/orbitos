// A browser can decline Fullscreen even after advertising support.
// In that case, use all available tab space and leave the browser chrome intact.
export function setupFullscreen(machine, button) {
  const expanded = () => machine.classList.contains('expanded')
  const sync = () => {
    button.textContent = document.fullscreenElement === machine ? 'Exit full screen'
      : expanded() ? 'Exit expanded view' : document.fullscreenEnabled ? 'Full screen' : 'Expand'
    button.setAttribute('aria-pressed', String(expanded() || document.fullscreenElement === machine))
  }
  function collapse() {
    machine.classList.remove('expanded')
    sync()
  }
  function onKey(event) {
    if (event.key === 'Escape' && expanded() && !document.querySelector('dialog[open], #assist-panel:not([hidden])')) {
      event.preventDefault()
      event.stopImmediatePropagation()
      collapse()
    }
  }
  button.onclick = async () => {
    if (expanded()) return collapse()
    if (document.fullscreenElement === machine) {
      await document.exitFullscreen().catch(sync)
      return
    }
    try { await machine.requestFullscreen() }
    catch {
      if (machine.isConnected && !machine.hidden) machine.classList.add('expanded')
      sync()
    }
  }
  document.addEventListener('fullscreenchange', sync)
  window.addEventListener('keydown', onKey, true)
  sync()
  return () => {
    collapse()
    document.removeEventListener('fullscreenchange', sync)
    window.removeEventListener('keydown', onKey, true)
    button.onclick = null
  }
}

// Virtio advertises this mode to Linux. The canvas stays edge to edge while
// Linux switches modes. Tidemark maps each axis from its full bounding box.
export function fitGuestDisplay(canvas, guest, quality) {
  const viewport = canvas.parentElement
  let timer, lastWidth, lastHeight
  const preference = 'orbitos.display'
  if (quality) {
    const saved = localStorage.getItem(preference)
    quality.value = saved==='fast' || saved==='sharp' ? saved : 'auto'
  }
  function resize() {
    const {clientWidth:w, clientHeight:h} = viewport
    if (!w || !h) return
    // Linux draws its controls in guest pixels. Cap HiDPI scaling to keep
    // them legible and avoid emulating the entire physical Retina display.
    const mode = quality?.value ?? 'auto'
    const [maxW,maxH,maxScale] = mode==='fast' ? [1200,750,1]
      : mode==='sharp' ? [2560,1600,1.5] : [1920,1200,1.25]
    const density = Math.min(maxScale, globalThis.devicePixelRatio || 1)
    const scale = Math.min(maxW/w, maxH/h, Math.max(1, density, 960/w, 640/h))
    const width = Math.max(8, Math.round(w*scale/8)*8)
    const height = Math.max(1, Math.round(h*scale))
    if (width === lastWidth && height === lastHeight) return
    guest.requestScreenSize(width, height)
    lastWidth = width
    lastHeight = height
  }
  const observer = new ResizeObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(resize, 160)
  })
  observer.observe(viewport)
  function change() {
    resize()
    localStorage.setItem(preference, quality.value)
  }
  quality?.addEventListener('change', change)
  resize()
  return () => {
    quality?.removeEventListener('change', change)
    observer.disconnect()
    clearTimeout(timer)
  }
}
