// Exercise the actual daemon and Python executable in a disposable Linux home.
// Run after building web/app.mjs. Pass --cli-only to omit the Chromium step.
import assert from 'node:assert/strict'
import {execFileSync, spawn, spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'

assert.ok(process.platform === 'linux' && process.getuid() > 0, 'Use an unprivileged Linux account')
const root = fileURLToPath(new URL('../', import.meta.url))
const home = mkdtempSync(join(tmpdir(), 'orbit-native-'))
const bin = join(home, 'bin')
const runtime = join(home, 'runtime')
const launcher = join(home, 'launch')
const tool = join(root, 'deploy/apps/orbit')
const options = {cwd:root, timeout:15000, encoding:'utf8', env:{
  HOME:home, XDG_RUNTIME_DIR:runtime, LANG:'C.UTF-8', PATH:bin + ':' + process.env.PATH,
}}
const cli = (name, args = {}, stdin = false) => JSON.parse(execFileSync(tool,
  [name, stdin ? '-' : JSON.stringify(args)], {...options, input:stdin ? JSON.stringify(args,null,2) : ''}))

let daemon, demoRuntime
async function stop() {
  if (!daemon || daemon.exitCode !== null || daemon.signalCode !== null) return
  const exit = once(daemon, 'exit')
  daemon.kill('SIGTERM')
  const timeout = setTimeout(() => daemon.kill('SIGKILL'), 3000)
  await exit
  clearTimeout(timeout)
}

async function start(open,preload) {
  const args = ['tools/native.mjs', ...(open ? [] : ['--no-open'])]
  if (preload) args.unshift('--import',preload)
  // A failed launcher can echo its arguments in Node's child-process diagnostics.
  // Restart tests intentionally remove a stub. Never look up an actual CLI.
  const env = open ? options.env : {...options.env,PATH:bin}
  daemon = spawn(process.execPath, args, {...options, env, timeout:0, stdio:'ignore'})
  const socket = join(options.env.XDG_RUNTIME_DIR || join(home,'.local/state'), 'orbitos/control.sock')
  for (let i = 0; i < 200; i++) {
    if (daemon.exitCode !== null) throw Error('Native service exited during startup')
    if (existsSync(socket) && (!open || existsSync(launcher))) {
      assert.equal(statSync(socket).mode & 0o077, 0)
      return
    }
    await delay(50)
  }
  throw Error('Timed out waiting for native service')
}

async function browserTest(invitation) {
  const {chromium} = await import('playwright-core')
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH || undefined})
  try {
    const page = await browser.newPage({viewport:{width:1360,height:900}})
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(10000)
    const run = (name,args = {}) => page.evaluate(([name,args]) => window.orbit.run(name,args),[name,args])
    const ready = () => page.waitForFunction(() => typeof window.orbit?.run === 'function')
    const visible = text => page.waitForFunction(text => document.querySelector('#view')?.innerText.includes(text), text)
    const capture = async name => {
      if (!process.env.ORBIT_CAPTURE_DIR) return
      await page.evaluate(() => document.fonts.ready.then(() => true))
      await page.screenshot({path:join(process.env.ORBIT_CAPTURE_DIR,name + '.png'), animations:'disabled'})
    }
    // Never pass the URL fragment to the test log, including on a navigation error.
    try { await page.goto(invitation.href) } catch { throw Error('Native desktop navigation failed') }
    await ready()
    assert.ok(!new URL(page.url()).hash, 'The desktop must remove the launch secret')
    assert.equal((await run('desktop.platform')).backend, 'native')
    assert.equal((await run('linux.run',{command:'uname -s'})).trim(), 'Linux')
    const apps = cli('desktop.apps')
    assert.deepEqual(await run('desktop.apps'), apps)
    assert.equal(await post(invitation.origin, '/pair', invitation.hash.split('=')[1]), 403)
    console.log('PASS Chromium paired with native Linux. Reusing the invitation was rejected.')
    await page.waitForSelector('#panel[open]')
    assert.equal((await run('ui.state')).dialog,'welcome')
    await capture('welcome')
    await page.keyboard.press('Escape')
    await page.waitForFunction(async()=>!(await window.orbit.run('desktop.platform')).firstRun)
    await visible('Aurora field notes')
    await capture('desktop')
    for (let i=0; i<50 && !cli('system.describe').some(c=>c.name==='ui.state'); i++) await delay(100)
    assert.equal(cli('system.describe',{name:'ui.view'}).name,'ui.view')
    assert.equal(cli('ui.state').id,'survey')
    cli('ui.table',{id:'sky',mode:'table'})
    await visible('Kp index')
    assert.equal(cli('ui.state').views.sky,'table')
    cli('ui.table',{id:'sky',mode:'chart'})
    cli('ui.open',{id:'plan'})
    await visible('Night shift brief')
    assert.equal(cli('ui.state').id,'plan')
    cli('ide.open',{id:'hello'})
    assert.match(cli('ide.run',{id:'hello'}),/Running on Linux/)
    assert.equal(cli('ui.state').view,'ide')
    const invalid=spawnSync(tool,['ui.view','{"view":"unknown"}'],options)
    assert.equal(invalid.status,1)
    assert.equal(cli('ui.state').view,'ide')
    console.log('PASS CLI discovered and drove live UI, switched chart to table, opened a document and ran the editor script.')

    await run('ui.view',{view:'settings'})
    await visible('Geany')
    for (const {title,installed,installable} of apps) {
      const row = page.locator('#view .rows button').filter({hasText:title})
      assert.equal(await row.isEnabled(), installed || installable)
      assert.ok((await row.innerText()).includes(installed ? 'Open' : installable ? 'Install' : 'Missing'))
    }
    await capture('system')
    await run('ui.view',{view:'terminal'})
    for (const command of ['uname -s', 'uname -m']) {
      const expected = cli('linux.run',{command}).trim()
      await page.locator('#shell').fill(command)
      await page.locator('#shell').press('Enter')
      await page.waitForFunction(result => document.querySelector('#transcript')?.innerText.trimEnd().endsWith(result), expected)
    }
    await capture('terminal')
    console.log('PASS Rendered app availability controls and native terminal match the Linux service.')

    await run('ide.open',{id:'hello'})
    await page.locator('#ide-run').click()
    await page.waitForFunction(() => document.querySelector('#ide-output')?.innerText.includes('Observation window'))
    assert.match(await page.locator('#ide-output').innerText(), /Running on Linux/)
    await capture('editor')
    console.log('PASS Rendered editor ran station.sh and read a workspace object through the CLI.')

    await run('ui.open',{id:'survey'})
    const first = 'CLI field observation · 23:40'
    cli('object.update', {id:'outlook',body:first}, true)
    await visible(first)
    await page.locator('[data-open="outlook"]').first().click()
    await page.locator('[data-edit="outlook"]').first().click()
    const second = 'Tromsø · saved through the desktop'
    await page.locator('#edit-body').fill(second)
    await page.locator('#save').click()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    assert.equal(cli('object.get',{id:'outlook'}).body, second)
    await run('ui.open',{id:'plan'})
    await visible(second)
    console.log('PASS CLI edit reached a rendered linked document. A desktop edit reached the CLI and second document.')

    await run('linux.export',{id:'outlook'})
    assert.equal((await run('linux.run',{command:'cat "$ORBIT_OBJECTS/outlook.txt"'})).trim(), second)
    await run('linux.run',{command:'printf "From the Linux shell" > "$ORBIT_OBJECTS/outlook.txt"'})
    await run('linux.import',{id:'outlook'})
    await visible('From the Linux shell')
    assert.equal(cli('object.get',{id:'outlook'}).body,'From the Linux shell')
    await page.reload()
    await ready()
    assert.equal((await run('object.get',{id:'outlook'})).body,'From the Linux shell')
    await run('ui.welcome')
    const click = label=>page.locator('form.welcome').getByRole('button',{name:label,exact:true}).click()
    await click('Personalize')
    await page.getByLabel('Company name').fill('Example Farm')
    await click('Continue')
    await page.getByText('Agronomist',{exact:true}).waitFor()
    assert.doesNotMatch(await page.locator('form.welcome').innerText(),/Code|Cursor/)
    await capture('roles')
    await click('Other')
    await page.getByLabel('Other role').fill('Field researcher')
    await click('Continue')
    await page.getByLabel('First task').fill('Review soil samples')
    await click('Continue')
    await click('Anthropic')
    await click('Continue')
    const suggestions = page.locator('form.welcome .welcome-app')
    await suggestions.getByText('Claude Code',{exact:true}).waitFor()
    assert.equal(await suggestions.getByText('Codex CLI',{exact:true}).count(), 0)
    await capture('recommendations')
    await click('Finish')
    await page.waitForFunction(()=>!document.querySelector('dialog[open]'))
    const {profile}=cli('desktop.platform')
    assert.equal(profile.role,'Field researcher')
    assert.equal(profile.providers,'Anthropic')
    await page.waitForFunction(async id=>(await window.orbit.run('ui.state')).id===id,profile.documentId)
    const [note,task]=cli('object.get',{id:profile.documentId}).refs
    assert.equal(cli('object.get',{id:task}).title,profile.goal)
    assert.deepEqual(cli('object.get',{id:task}).refs,[note])
    const {documentId,...answers}=profile
    assert.equal(cli('desktop.personalize',answers).documentId,documentId)
    await page.reload()
    await ready()
    assert.equal((await run('ui.state')).id,documentId)
    console.log('PASS Company-specific roles, custom role, independent provider, linked workspace and profile after reload.')
    assert.equal(errors.length, 0, 'Unexpected page error')
    console.log('PASS Desktop shell, native file export/import, reload and CLI agree.')
  } finally { await browser.close() }
}

async function post(origin, path, token, from = origin) {
  const response = await fetch(origin + path, {
    method:'POST', headers:{Origin:from, 'Content-Type':'application/json', Authorization:'Bearer ' + token},
    body:JSON.stringify({name:'system.status',args:{}}),
  })
  await response.text()
  return response.status
}

async function test() {
  mkdirSync(bin, {mode:0o700})
  mkdirSync(runtime, {mode:0o700})
  // No sign-in checks from the browser or the CLI can touch a real provider.
  const checked = join(home,'checked-agent')
  function stubAgent(provider,code) {
    writeFileSync(join(bin,provider),`#!/bin/sh
printf "%s %s\\n" "$PWD" "$*" > "$HOME/checked-agent"
echo "Private account details"
echo "Private diagnostics" >&2
exit ${code}
`,{mode:0o700})
  }
  stubAgent('codex',0)
  stubAgent('claude',1)
  symlinkSync(tool, join(bin,'orbit'))
  // Intercept only this process's desktop opener. No browser credentials are logged.
  writeFileSync(join(bin,'xdg-open'), '#!/bin/sh\numask 077\nprintf "%s" "$1" > "$HOME/key"\nmv "$HOME/key" "$HOME/launch"\n', {mode:0o700})
  await start(true)
  assert.equal(statSync(launcher).mode & 0o077, 0)
  const invitation = new URL(readFileSync(launcher, 'utf8'))
  rmSync(launcher)
  assert.equal(invitation.hostname,'127.0.0.1')
  assert.ok(invitation.hash.startsWith('#orbit-native='))
  assert.equal(await post(invitation.origin, '/command', 'unpaired'),403)
  assert.equal(await post(invitation.origin, '/pair', 'invalid'),403)
  assert.equal(await post(invitation.origin, '/view', 'invalid'),403)
  assert.equal(await post(invitation.origin, '/view-result', 'invalid'),403)
  assert.equal(await post(invitation.origin, '/pair', invitation.hash.split('=')[1], 'https://example.invalid'),403)
  console.log('PASS Private socket and launcher. Unpaired, invalid and cross-origin requests rejected.')

  const platform = cli('desktop.platform')
  assert.equal(platform.backend,'native')
  assert.equal(platform.files,join(home,'Orbit/objects'))
  assert.equal(cli('system.describe',{name:'desktop.agentStatus'}).mutates,false)
  assert.deepEqual(cli('desktop.agentStatus'),{provider:null,demo:false,installed:false,state:'unconfigured'})
  assert.equal(spawnSync(tool,['desktop.agentStatus','{"provider":"codex"}'],options).status,1)
  const chat = cli('system.describe',{name:'desktop.chatgpt'})
  assert.equal(chat.mutates,true)
  assert.deepEqual(chat.schema,{type:'object',properties:{},required:[],additionalProperties:false})
  const firefox = join(bin,'firefox-esr')
  const chatArgs = join(home,'firefox-args')
  writeFileSync(firefox, '#!/bin/sh\nprintf "%s\\n" "$#" "$@" > "$HOME/firefox.tmp"\nmv "$HOME/firefox.tmp" "$HOME/firefox-args"\n', {mode:0o700})
  for (const args of [{url:'https://example.invalid/'},{prompt:'private text'}]) {
    const rejected = spawnSync(tool,['desktop.chatgpt',JSON.stringify(args)],options)
    assert.equal(rejected.status,1)
    assert.match(rejected.stderr,/Invalid argument/)
  }
  assert.equal(existsSync(chatArgs),false)
  assert.deepEqual(cli('desktop.chatgpt'),{started:'firefox-esr'})
  for (let i=0;i<100&&!existsSync(chatArgs);i++) await delay(20)
  assert.equal(readFileSync(chatArgs,'utf8'),'2\n--private-window\nhttps://chatgpt.com/\n')
  rmSync(firefox)
  console.log('PASS ChatGPT launcher accepts no inputs and requests the fixed URL in a private window.')
  assert.equal(cli('system.describe',{name:'mounts.list'}).mutates,false)
  const openShare = cli('system.describe',{name:'mounts.open'})
  assert.equal(openShare.mutates,true)
  assert.deepEqual(openShare.schema.required,['name'])
  assert.equal(openShare.schema.properties.name.pattern,'^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$')
  // Keep an accidental launch away from the graphical session.
  const opened = join(home,'opened-share')
  writeFileSync(join(bin,'thunar'), '#!/bin/sh\nprintf "%s\\n" "$@" > "$HOME/opened-share"\n', {mode:0o700})
  const shares = cli('mounts.list')
  assert.ok(Array.isArray(shares))
  for (const {name,path,writable} of shares) {
    assert.match(name,/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/)
    assert.equal(path,'/mnt/host/'+name)
    assert.equal(typeof writable,'boolean')
  }
  const override = spawnSync(tool,['mounts.list','{"root":"/tmp"}'],options)
  assert.equal(override.status,1)
  assert.match(override.stderr,/Invalid argument root/)
  for (const name of ['', '../other','/tmp','.hidden','link/name','dir\nnext','a'.repeat(65)]) {
    const invalid = spawnSync(tool,['mounts.open',JSON.stringify({name})],options)
    assert.equal(invalid.status,1)
    assert.match(invalid.stderr,/Invalid share name/)
  }
  if (!readFileSync('/proc/self/mountinfo','utf8').split('\n').some(row=>
      row.split(' ')[4]==='/mnt/host' && row.includes(' - fuse'))) {
    assert.deepEqual(shares,[])
    const absent = spawnSync(tool,['mounts.open','{"name":"work"}'],options)
    assert.equal(absent.status,1)
    assert.match(absent.stderr,/Host share unavailable/)
  }
  assert.equal(existsSync(opened),false)
  if (shares.length) {
    assert.deepEqual(cli('mounts.open',{name:shares[0].name}),{started:'thunar'})
    for (let i=0;i<50&&!existsSync(opened);i++) await delay(20)
    assert.equal(readFileSync(opened,'utf8'),shares[0].path+'\n')
  }
  console.log('PASS Host share discovery, fixed root and name validation.', shares.length, 'share(s) available.')
  const probe = cli('system.describe',{name:'desktop.network'})
  assert.equal(probe.mutates,false)
  assert.deepEqual(probe.schema.properties,{refresh:{type:'boolean'}})
  const customTarget = spawnSync(tool,['desktop.network','{"url":"https://example.invalid/"}'],options)
  assert.equal(customTarget.status,1)
  assert.match(customTarget.stderr,/Invalid argument url/)
  const beforeProbe = Date.now()
  const network = cli('desktop.network')
  assert.deepEqual(Object.keys(network).sort(),['checkedAt','online'])
  assert.equal(typeof network.online,'boolean')
  assert.ok(Number.isSafeInteger(network.checkedAt) && network.checkedAt>=beforeProbe && network.checkedAt<=Date.now())
  assert.deepEqual(cli('desktop.network'),network)
  console.log('PASS Linux HTTPS check, fixed destination and cached result.')
  const machine = cli('linux.run',{command:'uname -m'}).trim()
  assert.match(machine,/^(x86_64|aarch64)$/)
  assert.equal(cli('system.status').linux,'ready')
  assert.equal(cli('system.status').storage,'Linux disk')
  const apps = JSON.parse(execFileSync(tool,['desktop.apps'],options))
  assert.ok(apps.some(app => app.app === 'geany'))
  for (const name of ['codex','claude','vscode','cursor']) {
    assert.ok(apps.some(app => app.app === name && app.installable && app.launchable))
  }
  const names = cli('system.describe').map(c => c.name)
  for (const name of ['desktop.launch','desktop.install','desktop.installAll','desktop.installStatus',
                      'linux.run','object.list','task.run']) assert.ok(names.includes(name))
  assert.equal(cli('system.describe',{name:'desktop.installStatus'}).mutates,false)
  assert.equal(cli('system.describe',{name:'desktop.installAll'}).mutates,true)
  const idle = {running:false,items:[]}
  assert.deepEqual(cli('desktop.installStatus'),idle)
  for(const args of [{apps:''},{apps:'claude,'},{apps:'codex,codex'},{apps:'vscode,unknown'},
                     {apps:'codex;echo bad'},{apps:['cursor']},{apps:'claude',url:'https://example.invalid'}]){
    const request = spawnSync(tool,['desktop.installAll',JSON.stringify(args)],options)
    assert.equal(request.status,1)
    assert.equal(request.stdout,'')
  }
  for(const app of ['all','terminal','--help','codex;echo bad','../../bin/claude']){
    assert.equal(spawnSync(tool,['desktop.install',JSON.stringify({app})],options).status,1)
  }
  assert.deepEqual(cli('desktop.installStatus'),idle)
  const bad = spawnSync(tool, ['object.list','[]'],options)
  assert.equal(bad.status,2)
  assert.equal(bad.stdout,'')
  const missing = spawnSync(tool,['object.get','{"id":"missing"}'],options)
  assert.equal(missing.status,1)
  assert.equal(missing.stdout,'')
  console.log('PASS Native CLI on Linux',machine,'and launch/installation discovery. No installs requested.')

  if (!process.argv.includes('--cli-only')) await browserTest(invitation)
  const body = 'Tromsø\n22:45'
  cli('object.update',{id:'outlook',body},true)
  cli('linux.export',{id:'outlook'})
  const file = join(platform.files,'outlook.txt')
  assert.equal(readFileSync(file,'utf8'),body)
  writeFileSync(file, 'From Debian')
  cli('linux.import',{id:'outlook'})
  assert.equal(cli('object.get',{id:'outlook'}).body,'From Debian')
  assert.ok(cli('object.list',{type:'task'}).some(item => item.id==='probe'))
  cli('task.run',{id:'probe'})
  assert.equal(cli('object.get',{id:'probe'}).status,'done')
  assert.match(cli('object.get',{id:'machine'}).body,/Linux/)
  console.log('PASS Unix CLI, stdin, UTF-8, native file exchange and real Linux task.')

  const agentArgs = join(home,'assist-args')
  const preference = join(home,'.local/share/orbitos/assist-provider')
  symlinkSync(join(root,'deploy/apps/orbit-assist'),join(home,'real-assist'))
  writeFileSync(join(bin,'orbit-assist'), `#!/bin/sh
if [ "$1" = --session-status ]; then exec "$HOME/real-assist" "$@"; fi
printf "%s\\n" "$@" > "$HOME/assist.tmp"
/bin/mv "$HOME/assist.tmp" "$HOME/assist-args"
`, {mode:0o700})
  async function checkAssist(command,args,provider) {
    assert.deepEqual(cli(command,args),{started:'orbit-assist'})
    for (let i=0;i<100&&!existsSync(agentArgs);i++) await delay(20)
    assert.equal(readFileSync(agentArgs,'utf8'),provider?'--window\n'+provider+'\n':'--window\n')
    rmSync(agentArgs)
  }
  rmSync(checked,{force:true})
  rmSync(preference,{force:true})
  for (const args of [{},{provider:'other'},{provider:['codex']},{provider:'codex',token:'invalid'}]) {
    assert.equal(spawnSync(tool,['desktop.connectAgent',JSON.stringify(args)],options).status,1)
    assert.equal(spawnSync(tool,['desktop.configureAgent',JSON.stringify(args)],options).status,1)
  }
  assert.ok(!existsSync(agentArgs) && !existsSync(preference))
  cli('desktop.personalize',{providers:'Anthropic'})
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'claude',demo:false,installed:true,state:'signed-out'})
  assert.equal(readFileSync(checked,'utf8'),'/ auth status\n')
  rmSync(checked)
  await checkAssist('desktop.assist',{},'claude')
  assert.deepEqual(cli('desktop.configureAgent',{provider:'none'}),{provider:null})
  assert.deepEqual(cli('desktop.agentStatus'),{provider:null,demo:false,installed:false,state:'unconfigured'})
  await checkAssist('desktop.assist',{},null)
  assert.deepEqual(cli('desktop.configureAgent',{provider:'codex'}),{provider:'codex'})
  assert.ok(!existsSync(agentArgs) && !existsSync(checked))
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'codex',demo:false,installed:true,state:'signed-in'})
  assert.equal(readFileSync(checked,'utf8'),'/ login status\n')
  stubAgent('claude',2)
  cli('desktop.configureAgent',{provider:'claude'})
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'claude',demo:false,installed:true,state:'unknown'})
  await checkAssist('desktop.connectAgent',{provider:'codex'},'codex')
  assert.equal(statSync(preference).mode & 0o777,0o600)
  assert.equal(readFileSync(preference,'utf8'),'codex\n')
  await checkAssist('desktop.assist',{provider:'claude'},'claude')
  await checkAssist('desktop.assist',{},'codex')
  assert.equal(cli('desktop.platform').profile.providers,'Anthropic')

  const final = cli('object.get',{id:'outlook'}).body
  await stop()
  delete options.env.XDG_RUNTIME_DIR
  rmSync(join(bin,'codex'))
  await start(false)
  assert.equal(cli('object.get',{id:'outlook'}).body,final)
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'codex',demo:false,installed:false,state:'missing'})
  await checkAssist('desktop.assist',{},'codex')
  console.log('PASS Assist remembers the chosen provider across restarts and preserves one-off overrides.')
  console.log('PASS Persistent workspace after restart on the fallback socket.')

  // Simulate the read-only image marker in this child only, without touching /etc.
  await stop()
  demoRuntime = mkdtempSync('/dev/shm/orbit-agent-')
  options.env.XDG_RUNTIME_DIR = demoRuntime
  rmSync(checked)
  const marker = join(home,'demo.mjs')
  writeFileSync(marker,`import fs from 'node:fs'
    import {syncBuiltinESMExports} from 'node:module'
    const exists=fs.existsSync
    fs.existsSync=path=>path==='/etc/orbitos-demo'||exists(path)
    syncBuiltinESMExports()`)
  await start(false,marker)
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'codex',demo:true,installed:false,state:'missing'})
  stubAgent('claude',1)
  assert.deepEqual(cli('desktop.configureAgent',{provider:'claude'}),{provider:'claude'})
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'claude',demo:true,installed:true,state:'signed-out'})
  assert.equal(readFileSync(join(demoRuntime,'orbit-claude/checked-agent'),'utf8'),'/ auth status\n')
  stubAgent('codex',0)
  await checkAssist('desktop.connectAgent',{provider:'codex'},'codex')
  await checkAssist('desktop.assist',{},'codex')
  await checkAssist('desktop.launch',{app:'claude'},'claude')
  assert.deepEqual(cli('desktop.agentStatus'),{provider:'codex',demo:true,installed:true,state:'signed-in'})
  assert.equal(readFileSync(join(demoRuntime,'orbit-codex/checked-agent'),'utf8'),'/ login status\n')
  assert.ok(!existsSync(agentArgs) && !existsSync(checked))
  console.log('PASS Pages routes Assist and CLI-only login status through per-provider temporary homes.')
}

try { await test() }
catch (error) {
  // Browser failures can embed navigation URLs in exception text.
  console.error(String(error.stack || error).replace(/#orbit-native=[^\s"']+/g,'#orbit-native=[redacted]'))
  process.exitCode = 1
} finally {
  await stop()
  if (demoRuntime) rmSync(demoRuntime,{force:true,recursive:true})
  rmSync(home,{force:true,recursive:true})
}
