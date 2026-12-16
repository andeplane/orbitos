// Clickable links in the local terminal. No clipboard access, URL persistence,
// automatic navigation, form inputs, callback proxy, or account credentials.
const codexLink = 'https://auth.openai.com/codex/device'
const claudePaths = new Set([
  'https://claude.com/cai/oauth/authorize',
  'https://claude.ai/oauth/authorize',
  'https://console.anthropic.com/oauth/authorize',
  'https://platform.claude.com/oauth/authorize'
])
const callbacks = new Set([
  'https://platform.claude.com/oauth/code/callback',
  'https://console.anthropic.com/oauth/code/callback',
  'https://claude.com/cai/oauth/code/callback',
  'https://claude.ai/oauth/code/callback'
])
export function destination(text) {
  if (text === codexLink) return 'OpenAI'
  if (!text || text.length>4096 || !/^[\x21-\x7e]+$/.test(text) || !claudePaths.has(text.split('?')[0])) return
  let url
  try { url = new URL(text) } catch { return }
  const q = url.searchParams
  if (url.username || url.password || url.hash || !claudePaths.has(url.origin+url.pathname)
      || new Set(q.keys()).size!==q.size || !callbacks.has(q.get('redirect_uri'))
      || q.get('response_type')!=='code' || q.get('code_challenge_method')!=='S256'
      || q.get('client_id')!=='9d1c250a-e61b-44d9-88ed-5944d1962f5e'
      || !/^[A-Za-z0-9_-]{43}$/.test(q.get('code_challenge')||'')
      || !/^[A-Za-z0-9_-]{20,128}$/.test(q.get('state')||'')) return
  const fields = ['client_id','code','scope','response_type','code_challenge_method','code_challenge','state','redirect_uri']
  if ([...q.keys()].every(key=>fields.includes(key))) return 'Anthropic'
}

// xterm asks for links on the line under the pointer. Include soft wraps so that
// a single long URL can be clicked on any row. Ignore unrelated terminal output.
export function terminalLinks(terminal, open) {
  return {provideLinks(row, callback) {
    const buffer = terminal.buffer.active
    let start = row - 1
    const limit = Math.ceil(4096/terminal.cols)+1
    while (start>0 && row-start<=limit && buffer.getLine(start)?.isWrapped) --start
    let line = ''
    for (let y=start; y<start+limit; y++) {
      const part = buffer.getLine(y)
      if (!part || (y>start && !part.isWrapped)) break
      line += part.translateToString(!buffer.getLine(y+1)?.isWrapped)
    }
    const pos = offset=>({x:offset%terminal.cols+1,y:start+Math.floor(offset/terminal.cols)+1})
    const links = []
    for (const match of line.matchAll(/https:\/\/[^\s<>"']+/g)) {
      const text = match[0]
      const provider = destination(text)
      if (!provider) continue
      const range = {start:pos(match.index),end:pos(match.index+text.length-1)}
      if (range.start.y>row || range.end.y<row) continue
      links.push({text,range,activate:event=>{
        if (!event.isTrusted || event.button!==0) return
        event.preventDefault()
        open(provider,text)
      }})
    }
    callback(links)
  }}
}

export function setupLogin({terminal,enabled}) {
  const button = document.getElementById('signin')
  if (!enabled) return ()=>{}
  const dialog = document.createElement('dialog')
  dialog.id = 'login'
  dialog.setAttribute('aria-labelledby','login-header')
  dialog.innerHTML = `
    <form method="dialog"><button aria-label="Close sign-in">×</button></form>
    <h2 id="login-header">Sign in from this browser</h2>
    <p>After setup, open Serial and sign in to Linux as <strong>orbit</strong>. Install the CLI first. Use only a request you started on this machine.</p>
    <h3>Claude Code</h3>
    <p>Run <code>orbit-login claude</code>. Click the long sign-in link in Serial to open it in a new tab. Return here and paste the code into Claude’s prompt.</p>
    <h3>Codex</h3>
    <p>Run <code>orbit-login codex</code>. Click the device link in Serial and enter the code on OpenAI’s page. Device sign-in must be enabled on your account.</p>
    <p>If a link isn’t recognized, select it in Serial and open it yourself after checking the address. Never send codes to the assistant.</p>
    <button type="button" class="primary">Open Serial</button>
    <a href="https://code.claude.com/docs/en/troubleshoot-install#oauth-login-fails-in-wsl2-ssh-or-containers" target="_blank" rel="noopener noreferrer">Claude help ↗</a>
  `
  document.getElementById('machine').append(dialog)
  const provider = terminal.registerLinkProvider(terminalLinks(terminal,(name,url)=>{
    const host = new URL(url).hostname
    if (confirm('Open '+host+' in a new tab? Continue only if you just started this '+name+' login in your own VM.'))
      window.open(url,'_blank','noopener,noreferrer')
  }))
  dialog.querySelector('.primary').onclick = ()=>{
    dialog.close()
    document.getElementById('console').click()
  }
  button.onclick = ()=>dialog.showModal()
  return ()=>{ provider.dispose(); dialog.remove(); button.onclick=null; button.disabled=true }
}
