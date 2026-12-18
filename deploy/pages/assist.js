// Host controls only. A draft lives in this tab until cleared or the VM stops.
// Recognition is opt-in for one utterance. It never invokes the guest keyboard.
export function setupAssistant({ canvas, onType, onError, screenshot }) {
  const byId = id => document.getElementById(id)
  const root = byId('assistant-root')
  const toggle = byId('assistant') || document.createElement('button')
  const capture = byId('capture') || document.createElement('button')
  const voice = byId('voice') || document.createElement('button')
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition
  const controller = new AbortController()
  const listen = (element, event, fn, options = {}) =>
    element.addEventListener(event, fn, { ...options, signal: controller.signal })
  const urls = new Map()
  let active = null, typing = false, noticeTimer, previousFocus
  root.hidden = false
  root.innerHTML = `
    <aside id="assist-panel" aria-labelledby="assist-heading" hidden>
      <div class="assist-line">
        <h2 id="assist-heading">Terminal assistant</h2>
        <button type="button" id="assist-close" aria-label="Close assistant" title="Close (Esc)">×</button>
      </div>
      <p>Open a Linux terminal and click its prompt. Choose a command below or write your own.</p>
      <div class="assist-commands" role="group" aria-label="Fill in a command">
        <button type="button" data-command="orbit-assist codex">codex</button>
        <button type="button" data-command="orbit-assist claude">claude</button>
        <button type="button" data-command="orbit system.describe">orbit system.describe</button>
      </div>
      <p class="assist-hint">Connect to the internet, then sign in with ChatGPT for Codex or your Claude account for Claude Code. Sign-in lasts until Linux shuts down.</p>
      <div class="assist-line">
        <label for="assist-text">Terminal input</label>
        <button id="assist-clear" type="button">Clear</button>
      </div>
      <textarea id="assist-text" rows="3" spellcheck="false" autocapitalize="off" autocomplete="off"
        aria-describedby="assist-review" placeholder="Type or dictate one line…"></textarea>
      <div class="assist-line">
        <button type="button" id="assist-dictate" aria-expanded="false" aria-controls="assist-voice">Dictate</button>
        <kbd>Ctrl + Shift + Space</kbd>
      </div>
      <div id="assist-voice" hidden>
        <p id="assist-consent">Your browser may send microphone audio to its speech service. Allow one dictation only if you agree. You can review and edit the result.</p>
        <div id="assist-transcript" aria-live="polite"></div>
        <div class="assist-actions">
          <button id="assist-allow" type="button" aria-describedby="assist-consent">Allow one dictation</button>
          <button id="assist-stop" type="button" hidden>Stop</button>
          <button id="assist-cancel" type="button">Cancel</button>
        </div>
      </div>
      <p id="assist-review" class="assist-hint">Review the text first. Press Enter yourself inside Linux to run it. Keep passwords and keys out of this panel.</p>
      <label class="assist-check">
        <input id="assist-focused" type="checkbox">
        <span>I focused the intended terminal prompt in Linux.</span>
      </label>
      <button id="assist-type" type="button" disabled>Type in terminal</button>
      <div id="assist-message" role="status"></div>
      <div class="assist-line assist-shortcuts"><span>Toggle assistant</span><kbd>Ctrl + Shift + A</kbd></div>
    </aside>
    <div id="assist-notice" role="status" hidden></div>`

  const panel = byId('assist-panel')
  const draft = byId('assist-text')
  const check = byId('assist-focused')
  const send = byId('assist-type')
  const clear = byId('assist-clear')
  const microphone = byId('assist-dictate')
  const details = byId('assist-voice')
  const consent = byId('assist-consent')
  const transcript = byId('assist-transcript')
  const allow = byId('assist-allow')
  const stop = byId('assist-stop')
  const cancel = byId('assist-cancel')
  const message = byId('assist-message')
  const notice = byId('assist-notice')
  const commands = panel.querySelectorAll('[data-command]')
  toggle.setAttribute('aria-controls', panel.id)
  toggle.setAttribute('aria-expanded', 'false')
  toggle.setAttribute('aria-keyshortcuts', 'Control+Shift+A')
  toggle.title = 'Toggle terminal assistant (Ctrl + Shift + A)'
  voice.setAttribute('aria-controls', details.id)
  voice.setAttribute('aria-keyshortcuts', 'Control+Shift+Space')
  voice.title = 'Open voice input (Ctrl + Shift + Space)'
  capture.title = 'Download a PNG of the Linux desktop'

  function flash(text) {
    notice.textContent = text
    notice.hidden = false
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => { notice.hidden = true }, 4000)
  }
  function report(error) {
    if (controller.signal.aborted) return
    const reason = error?.message || String(error)
    if (panel.hidden) flash(reason)
    else message.textContent = reason
    onError?.(error)
  }
  function position() {
    const bar = toggle.closest('nav') || toggle
    const top = Math.max(8, Math.min(bar.getBoundingClientRect().bottom + 4, window.innerHeight - 220))
    root.style.setProperty('--assist-top', top + 'px')
  }
  function refresh() {
    const locked = typing || !!active
    draft.readOnly = locked
    allow.disabled = locked
    clear.disabled = locked || !draft.value
    check.disabled = locked
    send.disabled = locked || !check.checked || !draft.value.trim()
    send.textContent = typing ? 'Typing…' : 'Type in terminal'
    for (const button of commands) button.disabled = locked
    microphone.disabled = typing
    voice.disabled = typing
    voice.setAttribute('aria-pressed', String(!!active))
    for (const button of [voice, microphone]) button.setAttribute('aria-expanded', String(!details.hidden))
    allow.hidden = !Recognition || !!active
    consent.hidden = !Recognition || !!active
    stop.hidden = !active
    stop.disabled = !!active?.stopping
    cancel.textContent = Recognition ? 'Cancel' : 'Close'
  }
  function open() {
    if (panel.hidden) previousFocus = document.activeElement
    position()
    panel.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
    draft.focus({ preventScroll: true })
  }
  function close(restoreFocus = true) {
    cancelVoice()
    panel.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    check.checked = false
    refresh()
    if (restoreFocus) (previousFocus?.isConnected ? previousFocus : toggle).focus({ preventScroll: true })
  }
  function edited() {
    // No CR, LF, tab, escape sequences or other control keys can reach onType.
    const cleaned = draft.value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')
    if (cleaned !== draft.value) draft.value = cleaned
    check.checked = false
    message.textContent = ''
    refresh()
  }

  function endVoice() {
    const session = active
    active = null
    if (session) {
      clearTimeout(session.timer)
      const recognition = session.recognition
      recognition.onresult = recognition.onerror = recognition.onend = recognition.onstart = null
      try { recognition.abort() } catch { /* Already stopped. */ }
    }
    transcript.textContent = ''
    details.hidden = true
    refresh()
  }
  function cancelVoice() {
    if (active) message.textContent = 'Dictation cancelled. Your draft is unchanged.'
    endVoice()
  }
  function showVoice() {
    if (typing) return
    open()
    if (active) { stop.focus(); return }
    details.hidden = false
    check.checked = false
    message.textContent = ''
    transcript.textContent = Recognition ? '' : 'Speech recognition is unavailable in this browser. Type your text above.'
    refresh()
    if (Recognition) allow.focus()
    else draft.focus()
  }
  function stopVoice() {
    if (!active || active.stopping) return
    const session = active
    session.stopping = true
    clearTimeout(session.timer)
    session.timer = setTimeout(() => {
      if (active !== session) return
      endVoice()
      message.textContent = 'No speech result arrived. Type your text or try again.'
    }, 8000)
    refresh()
    try { session.recognition.stop() }
    catch { cancelVoice() }
  }
  function dictate() {
    if (!Recognition || active || typing || panel.hidden || details.hidden) return
    try {
      const recognition = new Recognition()
      const session = active = { recognition, stopping: false, result: '' }
      recognition.lang = navigator.language || 'en-US'
      recognition.continuous = false
      recognition.interimResults = true
      recognition.maxAlternatives = 1
      recognition.onstart = () => {
        if (session === active) transcript.textContent = 'Listening…'
      }
      recognition.onresult = event => {
        if (session !== active) return
        const results = Array.from(event.results)
        session.result = results.filter(item => item.isFinal).map(item => item[0].transcript).join(' ').trim()
        transcript.textContent = results.map(item => item[0].transcript).join(' ')
      }
      recognition.onend = () => {
        if (session !== active) return
        endVoice()
        if (session.result) {
          draft.value += (draft.value && !/\s$/.test(draft.value) ? ' ' : '') + session.result
          edited()
          message.textContent = 'Check the transcription before typing it into Linux.'
        } else message.textContent = 'No speech recognized. Type your text or try again.'
        draft.focus()
      }
      recognition.onerror = event => {
        if (session !== active) return
        endVoice()
        const errors = {
          'not-allowed': 'Microphone access was denied.',
          'service-not-allowed': 'Speech recognition is blocked.',
          'audio-capture': 'No microphone is available.',
          network: 'The browser speech service is unreachable.',
          'no-speech': 'No speech was detected.',
        }
        message.textContent = (errors[event.error] || 'Dictation stopped.') + ' You can still type above.'
        draft.focus()
      }
      transcript.textContent = 'Waiting for microphone permission…'
      refresh()
      cancel.focus()
      session.timer = setTimeout(stopVoice, 30000)
      recognition.start()
    } catch {
      endVoice()
      message.textContent = 'This browser could not start dictation. Type your text above.'
      draft.focus()
    }
  }

  listen(toggle, 'click', () => panel.hidden ? open() : close())
  listen(byId('assist-close'), 'click', () => close())
  listen(voice, 'click', showVoice)
  listen(microphone, 'click', showVoice)
  listen(allow, 'click', dictate)
  listen(stop, 'click', stopVoice)
  listen(cancel, 'click', () => { cancelVoice(); draft.focus() })
  listen(draft, 'input', edited)
  listen(check, 'change', refresh)
  listen(canvas, 'pointerdown', () => { check.checked = false; refresh() })
  listen(clear, 'click', () => { draft.value = ''; edited(); draft.focus() })
  for (const button of commands) listen(button, 'click', () => {
    draft.value = button.dataset.command
    edited()
    draft.focus()
  })
  listen(send, 'click', async () => {
    if (active || typing || !check.checked || !draft.value.trim()) return
    const line = draft.value
    edited()
    if (draft.value !== line) {
      message.textContent = 'Only one line can be typed. Review the updated text.'
      return
    }
    typing = true
    refresh()
    try {
      if (canvas.hidden) throw Error('Switch to Desktop and focus the terminal first.')
      canvas.focus({ preventScroll: true })
      if (document.activeElement !== canvas) throw Error('Click the Linux desktop to focus it and try again.')
      await onType(line)
      if (controller.signal.aborted) return
      draft.value = ''
      close(false)
      flash('Text typed. Check it in Linux before pressing Enter.')
    } catch (error) { report(error) }
    finally {
      typing = false
      if (!controller.signal.aborted) refresh()
    }
  })

  listen(capture, 'click', async () => {
    if (capture.disabled) return
    capture.disabled = true
    try {
      if (canvas.hidden || !canvas.width || !canvas.height) throw Error('Show the desktop to capture a screenshot.')
      const blob = await screenshot()
      {
        if (controller.signal.aborted) return
        capture.disabled = false
        if (!blob) { report(Error('Could not capture the desktop.')); return }
        const url = URL.createObjectURL(blob)
        const link = document.createElement('a')
        link.download = 'OrbitOS-' + new Date().toISOString().replaceAll(':', '-') + '.png'
        link.href = url
        link.click()
        urls.set(url, setTimeout(() => { URL.revokeObjectURL(url); urls.delete(url) }, 30000))
        flash('Desktop PNG download requested.')
      }
    } catch (error) {
      capture.disabled = false
      report(error)
    }
  })
  listen(window, 'keydown', event => {
    if (event.isComposing || document.querySelector('dialog[open]') || canvas.closest('[inert]')) return
    if (event.ctrlKey && event.altKey && !event.metaKey && !event.shiftKey && event.code === 'KeyS') {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!event.repeat) capture.click()
      return
    }
    const combo = event.ctrlKey && event.shiftKey && !event.metaKey && !event.altKey
    const assistantKey = combo && (event.code === 'KeyA' || event.key.toLowerCase() === 'a')
    const voiceKey = combo && (event.code === 'Space' || event.key === ' ')
    const escape = !panel.hidden && event.key === 'Escape' && root.contains(event.target)
    if (!assistantKey && !voiceKey && !escape) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.repeat) return
    if (voiceKey) showVoice()
    else if (escape && !details.hidden) { cancelVoice(); draft.focus() }
    else if (panel.hidden) open()
    else close()
  }, { capture: true })
  listen(document, 'visibilitychange', () => {
    if (document.hidden && active) cancelVoice()
  })
  listen(window, 'resize', position)
  listen(window, 'scroll', position, { passive: true })
  listen(document, 'fullscreenchange', position)
  refresh()

  return () => {
    controller.abort()
    endVoice()
    clearTimeout(noticeTimer)
    for (const [url, timer] of urls) { clearTimeout(timer); URL.revokeObjectURL(url) }
    urls.clear()
    draft.value = ''
    toggle.setAttribute('aria-expanded', 'false')
    capture.disabled = voice.disabled = false
    root.replaceChildren()
    root.style.removeProperty('--assist-top')
  }
}
