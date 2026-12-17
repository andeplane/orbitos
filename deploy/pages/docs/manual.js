// Navigation, anchors and code samples also work without this enhancement.
const menu = document.querySelector('.menu')
document.addEventListener('click', event => {
  if (!menu.contains(event.target) || event.target.closest('a')) menu.open = false
})
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && menu.open) {
    menu.open = false
    menu.querySelector('summary').focus()
  }
})
menu.addEventListener('focusout', event => {
  if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false
})

async function copy(code) {
  try {
    await navigator.clipboard.writeText(code.textContent)
    return true
  } catch {
    // Leave the exact code selected for a manual copy if both APIs are unavailable.
    const range = document.createRange()
    range.selectNodeContents(code)
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    try {
      if (document.execCommand('copy')) {
        selection.removeAllRanges()
        return true
      }
    } catch { /* Selection remains available. */ }
    return false
  }
}

for (const code of document.querySelectorAll('article pre > code')) {
  const pre = code.parentElement
  const box = document.createElement('div')
  box.className = 'snippet'
  const button = document.createElement('button')
  button.type = 'button'
  button.textContent = 'Copy'
  button.setAttribute('aria-live', 'polite')
  pre.replaceWith(box)
  box.append(pre, button)
  let reset
  button.addEventListener('click', async () => {
    const copied = await copy(code)
    button.textContent = copied ? 'Copied' : 'Selected'
    button.title = copied ? '' : 'Copy the selected text with Ctrl+C or ⌘C'
    clearTimeout(reset)
    reset = setTimeout(() => {
      button.textContent = 'Copy'
      button.title = ''
    }, 2400)
  })
}

const outline = document.querySelector('.outline')
const sections = Array.from(outline.querySelectorAll('a'), link => ({
  link, heading: document.getElementById(decodeURIComponent(link.hash.slice(1))),
}))
const bar = document.querySelector('header')
let current
let queued = false
function highlight() {
  queued = false
  if (!outline.clientWidth) return
  const top = bar.offsetHeight + 55
  let active
  for (const { heading, link } of sections) {
    if (heading.getBoundingClientRect().top > top) break
    active = link
  }
  if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
    active = sections[sections.length - 1].link
  }
  if (active === current) return
  current?.removeAttribute('aria-current')
  current = active
  if (!current) return
  current.setAttribute('aria-current', 'location')
  // Scroll only the outline when a short window hides its current entry.
  if (current.offsetTop < outline.scrollTop) outline.scrollTop = current.offsetTop
  const bottom = current.offsetTop + current.offsetHeight
  if (bottom > outline.scrollTop + outline.clientHeight) outline.scrollTop = bottom - outline.clientHeight
}
function scheduleHighlight() {
  if (!queued) requestAnimationFrame(highlight)
  queued = true
}
window.addEventListener('scroll', scheduleHighlight, { passive: true })
window.addEventListener('resize', scheduleHighlight)
highlight()
