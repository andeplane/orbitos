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

// The VM converts pointer positions using the element's whole client rect.
// Keep letterboxing outside that rect, including at non-default browser zoom.
export function fitGuestDisplay(canvas) {
  const viewport = canvas.parentElement
  const resize = () => {
    if (!canvas.width || !canvas.height || !viewport.clientWidth || !viewport.clientHeight) return
    const scale = Math.min(viewport.clientWidth / canvas.width, viewport.clientHeight / canvas.height)
    canvas.style.width = (canvas.width * scale) + 'px'
    canvas.style.height = (canvas.height * scale) + 'px'
  }
  const bounds = new ResizeObserver(resize)
  const pixels = new MutationObserver(resize)
  bounds.observe(viewport)
  pixels.observe(canvas,{attributes:true,attributeFilter:['width','height','hidden']})
  resize()
  return () => {
    bounds.disconnect()
    pixels.disconnect()
    canvas.style.removeProperty('width')
    canvas.style.removeProperty('height')
  }
}
