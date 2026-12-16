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
export function fitGuestDisplay(canvas, guest) {
  const viewport = canvas.parentElement
  let timer
  function resize() {
    const {clientWidth:w, clientHeight:h} = viewport
    if (!w || !h) return
    // Cap emulator work on large monitors. Keep a usable desktop on small ones.
    const scale = Math.min(1920/w, 1200/h, Math.max(1, 960/w, 640/h))
    guest.requestScreenSize(Math.round(w*scale/8)*8, Math.round(h*scale))
  }
  const observer = new ResizeObserver(() => {
    clearTimeout(timer)
    timer = setTimeout(resize, 160)
  })
  observer.observe(viewport)
  resize()
  return () => {
    observer.disconnect()
    clearTimeout(timer)
  }
}
