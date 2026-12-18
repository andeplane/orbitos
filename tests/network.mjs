// Build the React desktop first. All requests are fulfilled here, including
// the fake native service. No process, account, or network probe is required.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {createCore} from '../web/core.mjs'
import {seed} from '../web/seed.mjs'

const origin = 'http://127.0.0.1:8873'
const proof = process.env.ORBIT_PROOF
if (proof) await mkdir(proof,{recursive:true})
const snapshot = createCore(seed).state
const commands = ['system.describe','snapshot.export','system.status','desktop.platform','desktop.network','mounts.list','mounts.open',
  'desktop.agentStatus','desktop.configureAgent','desktop.connectAgent','desktop.apps','desktop.installStatus','desktop.launch','desktop.chatgpt','desktop.install','desktop.installAll','desktop.personalize','desktop.welcome']
  .map(name=>({name,description:name,mutates:false,schema:{properties:{},required:[]}}))
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME||process.env.BROWSER_PATH})
try {
  const page = await browser.newPage({viewport:{width:1280,height:720},serviceWorkers:'block'})
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  page.setDefaultTimeout(8000)
  let opened
  let mounts=[
    {name:'reference',path:'/mnt/host/reference',writable:false},
    {name:'project',path:'/mnt/host/project',writable:true}
  ]
  let demo = true, mode = 'offline', retries = 0
  const titles = {codex:'Codex CLI',claude:'Claude Code',vscode:'Visual Studio Code',cursor:'Cursor',geany:'Geany'}
  const installed = new Set(['geany'])
  const installs = [], launches = []
  let job = {running:false,items:[]}
  let saved
  const chats=[], agents=[]
  let preferred=null, authState='signed-out'
  let failAgent=false
  let pendingStatus
  let failChat=false
  function complete(failed) {
    job = {running:false,items:job.items.map(({app})=>{
      if(app===failed)return {app,status:'failed',error:'Package verification failed'}
      installed.add(app)
      return {app,status:'installed'}
    })}
  }
  await page.route('**/*',route=>{
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== origin) {
      errors.push('Unexpected external request')
      return route.abort()
    }
    const send = value=>route.fulfill({json:{value}})
    if (url.pathname === '/pair') return send('synthetic-session')
    if (url.pathname === '/command') {
      const {name,args} = request.postDataJSON()
      if (name === 'system.describe') return send(commands)
      if (name === 'snapshot.export') return send(snapshot)
      if (name === 'system.status') return send({linux:'ready',storage:'Linux disk',activeTasks:[],revision:snapshot.revision})
      if (name === 'desktop.platform') return send({backend:'native',arch:'x64',demo,firstRun:false})
      if (name === 'desktop.welcome') return send(true)
      if (name === 'desktop.personalize') {saved=args;return send({documentId:'survey'})}
      if (name === 'desktop.apps') return send(Object.entries(titles).map(([app,title])=>({
        app,title,installed:installed.has(app),installable:app!=='geany',
        launchable:true
      })))
      if (name === 'desktop.installStatus') return send(job)
      if (name === 'desktop.launch') {launches.push(args.app);return send({started:args.app})}
      if (name === 'desktop.agentStatus') {
        const reply={provider:preferred,demo,installed:!!preferred&&authState!=='missing',
          state:preferred?authState:'unconfigured'}
        if(!pendingStatus)return send(reply)
        const delay=pendingStatus
        pendingStatus=undefined
        return delay.then(()=>send(reply))
      }
      if (name === 'desktop.configureAgent') {
        preferred=args.provider==='none'?null:args.provider
        return send({provider:preferred})
      }
      if (name === 'desktop.connectAgent') {
        agents.push(args)
        return failAgent?route.fulfill({status:503,json:{error:'Launch failed'}}):send({started:'orbit-assist'})
      }
      if (name === 'desktop.chatgpt') {
        chats.push(args)
        return failChat?route.fulfill({status:503,json:{error:'Launch failed'}}):send({started:'firefox-esr'})
      }
      if (name === 'desktop.install'||name === 'desktop.installAll') {
        installs.push({name,args})
        const apps = name==='desktop.install' ? [args.app] : args.apps.split(',')
        job = {running:true,items:apps.map((app,i)=>({app,status:i?'queued':'installing'}))}
        return send(job)
      }
      if (name === 'mounts.list') return send(mounts)
      if (name === 'mounts.open') {opened=args;return send({started:'thunar'})}
      if (name === 'desktop.network') {
        if (args?.refresh === true) retries++
        if (mode === 'error') return route.fulfill({status:503,json:{error:'Network service unavailable'}})
        return send({online:mode === 'online',checkedAt:Date.now()})
      }
      errors.push('Unexpected command '+name)
      return route.fulfill({status:400,json:{error:'Unknown command'}})
    }
    const file = url.pathname.slice(1) || 'index.html'
    if (!/^[\w/-]+\.(html|css|svg|m?js)$/.test(file)) return route.fulfill({status:404})
    return route.fulfill({path:fileURLToPath(new URL('../web/'+file,import.meta.url))})
  })

  const toggle = page.locator('#internet-toggle')
  const panel = page.locator('#internet-panel')
  const retry = panel.getByRole('button',{name:/check again/i})
  const hint = /npx\s+orbitos-connect/
  const folderToggle = page.locator('#folders-toggle')
  const folderPanel = page.locator('#folders-panel')
  async function inspect(label,guide) {
    if (guide !== undefined) await retry.waitFor()
    if (guide !== undefined) assert.equal(hint.test(await panel.innerText()),guide,label)
    await page.evaluate(()=>document.fonts.ready.then(()=>true))
    if (proof) await page.screenshot({path:join(proof,'network-'+label+'.png'),animations:'disabled'})
    const overflow = await page.evaluate(()=>['html','#bar','#internet-toggle','#internet-panel','#folders-toggle','#folders-panel'].filter(selector=>{
      const el = document.querySelector(selector)
      const r = el.getBoundingClientRect()
      return r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1 ||
        el.scrollWidth > el.clientWidth+1
    }))
    assert.deepEqual(overflow,[],label+' layout overflow')
  }

  await page.goto(origin+'/#orbit-native=synthetic')
  await toggle.filter({hasText:/offline/i}).waitFor()
  assert.match(await toggle.innerText(),/complete setup/i)
  const folders=page.getByRole('navigation',{name:'My Computer'})
  await folders.getByRole('button',{name:/reference.*Read only/}).waitFor()
  await folders.getByRole('button',{name:/project.*Read\/write/}).click()
  assert.deepEqual(opened,{name:'project'})
  if(proof)await page.screenshot({path:join(proof,'folders.png')})
  const sizes = [[1280,720],[1200,675],[1000,750],[800,600],[375,660]]
  await folderToggle.filter({hasText:'2 folders'}).click()
  await folderPanel.getByRole('button',{name:/project.*Read\/write/}).waitFor()
  await inspect('mounted')
  await folderPanel.getByRole('button',{name:/reference.*Read only/}).click()
  await folderPanel.waitFor({state:'hidden'})
  assert.deepEqual(opened,{name:'reference'})
  mounts=[]
  await page.evaluate(()=>window.orbit.run('ui.folders'))
  await folderPanel.getByText(/No folders mounted/).waitFor()
  await folders.waitFor({state:'hidden'})
  assert.match(await folderToggle.innerText(),/Share folders/)
  assert.match(await folderPanel.innerText(),/--mount docs=.\/docs --mount src=.\/src/)
  assert.doesNotMatch(await folderPanel.innerText(),/--mount-rw/)
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    await inspect('folders-'+width)
  }
  await page.keyboard.press('Escape')
  await folderPanel.waitFor({state:'hidden'})
  await page.setViewportSize({width:1280,height:720})
  if(proof)await page.screenshot({path:join(proof,'setup-bar.png')})
  const windowFrame=page.locator('#window')
  const initialFrame=await windowFrame.boundingBox()
  await page.evaluate(()=>window.orbit.run('ui.window',{action:'move',x:24,y:58}))
  assert.equal((await windowFrame.boundingBox()).x,24)
  await page.evaluate(()=>window.orbit.run('ui.window',{action:'zoom'}))
  assert.equal((await windowFrame.boundingBox()).x,0)
  await page.evaluate(()=>window.orbit.run('ui.window',{action:'zoom'}))
  assert.deepEqual(await windowFrame.boundingBox(),initialFrame)
  await page.evaluate(()=>window.orbit.run('ui.network'))
  await panel.getByRole('button',{name:'Shared folders'}).click()
  await folderPanel.waitFor()
  await panel.waitFor({state:'hidden'})
  await page.keyboard.press('Escape')
  await folderPanel.waitFor({state:'hidden'})
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    await toggle.click()
    await inspect('offline-'+width,true)
    if (width===800) await page.mouse.click(2,height-2)
    else await page.keyboard.press('Escape')
    await panel.waitFor({state:'hidden'})
  }

  await page.setViewportSize({width:1280,height:720})
  await toggle.click()
  await retry.waitFor()
  const before = retries
  mode = 'online'
  await retry.click()
  await toggle.filter({hasText:/connected to internet/i}).waitFor()
  assert.equal(retries,before+1,'Check again must request one fresh desktop.network result')
  assert.doesNotMatch(await toggle.innerText(),/complete setup/i)
  if (!await panel.isVisible()) await toggle.click()
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    await inspect('online-'+width,false)
  }

  await page.setViewportSize({width:1280,height:720})
  demo = false
  mode = 'offline'
  await page.reload()
  await toggle.filter({hasText:/offline/i}).waitFor()
  await toggle.click()
  await inspect('private-linux',false)

  demo = true
  mode = 'error'
  await page.reload()
  await toggle.filter({hasText:/check unavailable/i}).waitFor()
  await toggle.click()
  await inspect('error')
  assert.doesNotMatch(await toggle.innerText(),/connected to internet/i)
  await page.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})

  const welcome = page.locator('form.welcome')
  const button = name=>welcome.getByRole('button',{name,exact:true})
  const app = id=>welcome.locator('[data-app="'+id+'"]')
  async function inspectTour(label){
    for(const [width,height] of sizes){
      await page.setViewportSize({width,height})
      const overflow=await welcome.evaluate(el=>[el,...el.querySelectorAll('.welcome-scroll, footer, .tour-readings button, .install-connect, .agent-choices, .agent-actions')]
        .filter(n=>n.scrollWidth>n.clientWidth+1||n.getBoundingClientRect().right>innerWidth+1)
        .map(n=>n.className||n.innerText))
      assert.deepEqual(overflow,[],label+' overflow at '+width)
      if(proof)await page.screenshot({path:join(proof,'tour-'+label+'-'+width+'.png'),animations:'disabled'})
    }
    await page.setViewportSize({width:1280,height:720})
  }
  await page.evaluate(()=>window.orbit.run('ui.welcome'))
  assert.match(await welcome.innerText(),/agentic operating system/i)
  await button('Connect an agent').click()
  await welcome.getByText('Choose an agent',{exact:true}).waitFor()
  assert.match(await welcome.innerText(),hint)
  assert.match(await welcome.innerText(),/Sign in with ChatGPT/)
  assert.match(await welcome.innerText(),/Sign in with Claude/)
  assert.match(await welcome.innerText(),/trust this site.*until Linux shuts down/)
  assert.equal(await button('Open Claude Code').count(),0)
  assert.equal(await welcome.getByRole('button',{name:/Open Codex/}).count(),0)
  await button('Codex').click()
  await welcome.getByText('Sign-in needed',{exact:true}).waitFor()
  assert.equal(await button('Open Codex').isEnabled(),false)
  assert.deepEqual(agents,[])
  assert.equal(await button('Codex').getAttribute('aria-pressed'),'true')
  assert.equal(preferred,'codex')
  await inspectTour('agent-demo')
  await button('Back').click()
  await button('Back').click()
  await button('21:00, 42% cloud cover').click()
  assert.match(await welcome.innerText(),/Kp\) is 4\.1/)
  await inspectTour('sky')
  await button('Next').click()
  await welcome.getByText('Check unavailable',{exact:true}).waitFor()
  assert.match(await welcome.innerText(),hint)
  await button('Skip for now').click()
  await button('Continue').click()
  assert.match(await welcome.innerText(),/21:00.*42%.*Kp 4\.1/)
  assert.match(await welcome.innerText(),/Open ChatGPT in this browser/)
  assert.equal(await button('Open ChatGPT').count(),0)
  await inspectTour('offline')
  await button('Back').click()
  await button('Back').click()
  await button('Back').click()
  assert.equal(await button('21:00, 42% cloud cover').getAttribute('aria-pressed'),'true')
  await button('Next').click()
  await button('Skip for now').click()
  await button('Continue').click()
  await button('Open field notes').click()
  await welcome.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(async()=>(await window.orbit.run('ui.state')).id),'survey')
  await page.evaluate(()=>window.orbit.run('ui.view',{view:'settings'}))
  const settings=page.getByRole('region',{name:'Agent settings'})
  await settings.getByText('Sign-in needed',{exact:true}).waitFor()
  assert.match(await settings.innerText(),hint)
  assert.equal(await settings.getByRole('button',{name:'Open Codex'}).isEnabled(),false)
  assert.equal(await settings.getByRole('button',{name:'Codex',exact:true}).getAttribute('aria-pressed'),'true')
  if(proof)await page.screenshot({path:join(proof,'agent-system.png'),animations:'disabled'})
  mode='online'
  await settings.getByRole('button',{name:'Check again'}).click()
  await settings.getByText('Network enabled',{exact:true}).waitFor()
  assert.equal(await settings.getByRole('button',{name:'Open Codex'}).isEnabled(),true)
  assert.deepEqual(agents,[],'A network change must not launch or sign in an agent')
  await settings.getByRole('button',{name:'Forget choice'}).click()
  await settings.getByText(/Choice cleared/).waitFor()
  assert.equal(preferred,null)
  mode='offline'
  await page.reload()
  await toggle.filter({hasText:/offline/i}).waitFor()
  await page.getByRole('button',{name:'Assist',exact:true}).click()
  await welcome.getByText('Choose an agent',{exact:true}).waitFor()
  await button('Continue').click()
  await button('Connect to use Firefox in OrbitOS').click()
  await button('Check again').click()
  await welcome.getByText('Waiting for network',{exact:true}).waitFor()
  await inspectTour('connect')
  assert.deepEqual(chats,[])
  mode='online'
  await welcome.getByText('Network enabled',{exact:true}).waitFor({timeout:24500})
  assert.doesNotMatch(await welcome.innerText(),hint)
  await inspectTour('enabled')
  await button('Continue').click()
  await welcome.getByText('Network enabled',{exact:true}).waitFor()
  assert.doesNotMatch(await welcome.innerText(),hint)
  authState='missing'
  await button('Codex').click()
  await welcome.getByText('Installation needed',{exact:true}).waitFor()
  assert.match(await welcome.innerText(),/sign in with ChatGPT.*Firefox inside OrbitOS/)
  assert.deepEqual(agents,[],'Selecting a client must not launch it')
  await inspectTour('agent-connected')
  await button('Open Codex').click()
  await welcome.getByText(/Continue in Terminal/).waitFor()
  assert.equal(await welcome.getByText('Signed in',{exact:true}).count(),0)
  authState='signed-in'
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await welcome.getByText('Signed in',{exact:true}).waitFor()
  // A slow login check for the previous agent must not block or undo a switch.
  const delayed=Promise.withResolvers()
  pendingStatus=delayed.promise
  const checkStarted=page.waitForRequest(r=>r.url()===origin+'/command'&&r.postDataJSON().name==='desktop.agentStatus')
  await button('Check sign-in').click()
  await checkStarted
  authState='signed-out'
  await button('Claude Code').click()
  await welcome.getByText('Sign-in needed',{exact:true}).waitFor()
  delayed.resolve()
  await button('Open Claude Code').click()
  await welcome.getByText(/Continue in Terminal/).waitFor()
  assert.deepEqual(agents,[{provider:'codex'},{provider:'claude'}])
  assert.equal(preferred,'claude')
  authState='signed-in'
  await button('Check sign-in').click()
  await welcome.getByText('Signed in',{exact:true}).waitFor()
  assert.equal(await button('Claude Code').getAttribute('aria-pressed'),'true')
  assert.match(await welcome.innerText(),/Use the orbit CLI to open Aurora field notes/)
  await inspectTour('agent-signed-in')
  await button('Continue').click()
  await inspectTour('chatgpt')
  assert.deepEqual(chats,[],'No website may open on its own')
  await button('Copy for Firefox').click()
  await welcome.getByRole('status').filter({hasText:/Ctrl\+[CV]/}).waitFor()
  failChat=true
  await button('Open ChatGPT').click()
  await welcome.getByText(/Couldn’t start Firefox/).waitFor()
  failChat=false
  await button('Open ChatGPT').click()
  await welcome.getByText(/Firefox is starting/).waitFor()
  assert.deepEqual(chats,[{},{}],'Only send the fixed launcher command, never the question')
  await button('Skip all').click()
  await welcome.waitFor({state:'hidden'})
  assert.equal(saved,undefined)
  assert.deepEqual(installs,[])
  await page.evaluate(()=>window.orbit.run('ui.view',{view:'settings'}))
  await settings.getByText('Signed in',{exact:true}).waitFor()
  assert.equal(await settings.getByRole('button',{name:'Claude Code',exact:true}).getAttribute('aria-pressed'),'true')
  await settings.getByRole('button',{name:'Forget choice'}).click()
  await settings.getByText('Choose an agent',{exact:true}).waitFor()
  assert.equal(preferred,null)
  authState='signed-out'
  agents.length=0
  demo=false
  mode='offline'
  await page.reload()
  await toggle.filter({hasText:/offline/i}).waitFor()
  await page.evaluate(()=>window.orbit.run('ui.tour',{step:'network'}))
  assert.doesNotMatch(await welcome.innerText(),hint)
  await button('Skip for now').click()
  assert.doesNotMatch(await welcome.innerText(),/Ctrl\+Alt\+M/)
  assert.deepEqual(agents,[])
  await button('Codex').click()
  await welcome.getByText('Sign-in needed',{exact:true}).waitFor()
  failAgent=true
  await button('Open Codex').click()
  await welcome.getByText(/Couldn’t open Orbit Assist/).waitFor()
  failAgent=false
  await button('Open Codex').click()
  await welcome.getByText(/Continue in Terminal/).waitFor()
  assert.equal(await welcome.getByText('Signed in',{exact:true}).count(),0)
  authState='signed-in'
  await button('Check sign-in').click()
  await welcome.getByText('Signed in',{exact:true}).waitFor()
  assert.equal(await button('Open Codex').evaluate(b=>getComputedStyle(b).color),'rgb(255, 255, 255)')
  await inspectTour('agent-private')
  authState='missing'
  await button('Claude Code').click()
  await welcome.getByText('Installation needed',{exact:true}).waitFor()
  await button('Open Claude Code').click()
  await welcome.getByText(/Continue in Terminal/).waitFor()
  assert.deepEqual(agents,[{provider:'codex'},{provider:'codex'},{provider:'claude'}])
  assert.deepEqual(installs,[])
  await button('Continue').click()
  await button('Personalize').click()
  await button('Back').click()
  await button('Open field notes').click()
  await welcome.waitFor({state:'hidden'})
  authState='unknown'
  await page.evaluate(()=>window.orbit.run('ui.view',{view:'settings'}))
  await settings.getByText('Couldn’t check sign-in',{exact:true}).waitFor()
  authState='signed-in'
  await settings.getByRole('button',{name:'Check sign-in'}).click()
  await settings.getByText('Signed in',{exact:true}).waitFor()
  assert.equal(await settings.getByRole('button',{name:'Claude Code',exact:true}).getAttribute('aria-pressed'),'true')
  if(proof)await page.screenshot({path:join(proof,'agent-system-private.png'),animations:'disabled'})
  await settings.getByRole('button',{name:'Forget choice'}).click()
  await settings.getByText('Choose an agent',{exact:true}).waitFor()
  assert.equal(preferred,null)
  demo=true
  mode='error'
  await page.reload()
  await toggle.filter({hasText:/check unavailable/i}).waitFor()
  console.log('PASS tour selection, offline exit, automatic connection, Firefox launch, Pages and private agent setup')
  async function showRecommendations() {
    await page.evaluate(()=>window.orbit.run('ui.welcome'))
    await button('Personalize').click()
    await button('Skip').click()
    await button('Software developer').click()
    await button('Continue').click()
    await button('Build an app prototype').click()
    await button('Continue').click()
    await button('OpenAI').click()
    await button('Anthropic').click()
    await button('Continue').click()
    await app('geany').waitFor()
  }
  async function recommendationsProof(label) {
    const overflow = await page.evaluate(()=>['#panel','.welcome','.welcome-scroll','.app-list','.welcome footer']
      .filter(selector=>{const el=document.querySelector(selector);return el.scrollWidth>el.clientWidth+1}))
    assert.deepEqual(overflow,[],label+' layout overflow')
    if(proof)await page.screenshot({path:join(proof,'recommendations-'+label+'.png'),animations:'disabled'})
  }
  await showRecommendations()
  await welcome.getByText('Check unavailable',{exact:true}).waitFor()
  assert.equal(await button('Install all').isEnabled(),false)
  await button('Skip all').click()
  await welcome.waitFor({state:'hidden'})
  assert.equal(saved,undefined)
  assert.deepEqual(installs,[])

  mode='offline'
  await page.reload()
  await toggle.filter({hasText:/offline/i}).waitFor()
  await showRecommendations()
  assert.match(await welcome.innerText(),hint)
  assert.match(await welcome.innerText(),/computer’s terminal/)
  assert.equal(await button('Install all').isEnabled(),false)
  assert.equal(await button('Install Codex CLI').isEnabled(),false)
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height})
    await recommendationsProof('offline-'+width)
  }
  await page.setViewportSize({width:1280,height:720})
  await button('Open Geany').click()
  await welcome.getByText('Started Geany.').waitFor()
  assert.deepEqual(launches,['geany'])
  mode='online'
  await button('Check again').click()
  await welcome.getByText('Network enabled',{exact:true}).waitFor()
  assert.match(await toggle.innerText(),/connected to internet/i)
  assert.doesNotMatch(await welcome.innerText(),hint)
  assert.deepEqual(installs,[],'A verified network must not start installers')
  await recommendationsProof('online')
  await button('Install Codex CLI').click()
  await app('codex').getByText('Installing…',{exact:true}).waitFor()
  assert.equal(await button('Install all').isEnabled(),false)
  assert.deepEqual(installs,[{name:'desktop.install',args:{app:'codex'}}])
  complete()
  await button('Open Codex CLI').click()
  await welcome.getByText('Started Codex CLI.').waitFor()
  assert.deepEqual(launches,['geany','codex'])
  await button('Install all').click()
  await app('claude').getByText('Installing…',{exact:true}).waitFor()
  await app('cursor').getByText('Queued',{exact:true}).waitFor()
  await recommendationsProof('installing')
  assert.deepEqual(installs[1],{name:'desktop.installAll',args:{apps:'claude,vscode,cursor'}})
  complete('cursor')
  await app('cursor').getByText('Package verification failed').waitFor()
  await button('Open VS Code').waitFor()
  await button('Open Claude Code').click()
  await welcome.getByText('Started Claude Code.').waitFor()
  await recommendationsProof('partial-failure')
  await button('Retry Cursor').click()
  await app('cursor').getByText('Installing…',{exact:true}).waitFor()
  assert.deepEqual(installs[2],{name:'desktop.install',args:{app:'cursor'}})
  await button('Finish').click()
  await welcome.waitFor({state:'hidden'})
  assert.equal(saved.providers,'OpenAI,Anthropic')
  await page.evaluate(()=>window.orbit.run('ui.view',{view:'settings'}))
  const cursor = page.locator('#view .rows button').filter({hasText:'Cursor'})
  await cursor.filter({hasText:'Installing…'}).waitFor()
  complete()
  await cursor.filter({hasText:'Open'}).waitFor()
  assert.equal(installs.length,3)
  assert.deepEqual(launches,['geany','codex','claude'])
  assert.deepEqual(errors,[])
  console.log('PASS network checks, setup skips, single and batch installs, retry and progress after Finish')
} finally {
  await browser.close()
}
