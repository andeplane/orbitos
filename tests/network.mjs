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
const commands = ['system.describe','snapshot.export','system.status','desktop.platform','desktop.network','mounts.list','mounts.open']
  .map(name=>({name,description:name,mutates:false,schema:{properties:{},required:[]}}))
const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME||process.env.BROWSER_PATH})
try {
  const page = await browser.newPage({viewport:{width:1280,height:720},serviceWorkers:'block'})
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  page.setDefaultTimeout(8000)
  let opened
  let demo = true, mode = 'offline', retries = 0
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
      if (name === 'mounts.list') return send([
        {name:'reference',path:'/mnt/host/reference',writable:false},
        {name:'project',path:'/mnt/host/project',writable:true}
      ])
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
  async function inspect(label,guide) {
    await retry.waitFor()
    if (guide !== undefined) assert.equal(hint.test(await panel.innerText()),guide,label)
    await page.evaluate(()=>document.fonts.ready.then(()=>true))
    if (proof) await page.screenshot({path:join(proof,'network-'+label+'.png'),animations:'disabled'})
    const overflow = await page.evaluate(()=>['html','#bar','#internet-toggle','#internet-panel'].filter(selector=>{
      const el = document.querySelector(selector)
      const r = el.getBoundingClientRect()
      return r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1 ||
        el.scrollWidth > el.clientWidth+1
    }))
    assert.deepEqual(overflow,[],label+' layout overflow')
  }

  await page.goto(origin+'/#orbit-native=synthetic')
  await toggle.filter({hasText:/offline/i}).waitFor()
  assert.match(await toggle.innerText(),/how to fix/i)
  const folders=page.getByRole('navigation',{name:'My Computer'})
  await folders.getByRole('button',{name:/reference.*Read only/}).waitFor()
  await folders.getByRole('button',{name:/project.*Read\/write/}).click()
  assert.deepEqual(opened,{name:'project'})
  if(proof)await page.screenshot({path:join(proof,'folders.png')})
  const sizes = [[1280,720],[800,600],[375,660]]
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
  assert.doesNotMatch(await toggle.innerText(),/how to fix/i)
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
  assert.deepEqual(errors,[])
  console.log('PASS native network indicator, retry, dismissal, responsive layout and demo-only setup')
} finally {
  await browser.close()
}
