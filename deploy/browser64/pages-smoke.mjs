// Run after deploy/pages/build.py --launcher-only. The SDK, disk and clipboard are fixtures.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir, readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {join} from 'node:path'
import {gzipSync} from 'node:zlib'
import {chromium} from 'playwright-core'

const site = new URL('../../site/', import.meta.url)
const proof = process.env.ORBIT_PROOF
if (proof) await mkdir(proof,{recursive:true})

// Cross multiple write batches and leave a partial tail. Verify the actual
// OPFS file, including both sides of each boundary and the final byte.
const diskBytes = Buffer.alloc(2 * 1024 * 1024 + 47)
diskBytes.writeUInt32BE(0x514649fb)
for(let i=32;i<diskBytes.length;i++)diskBytes[i]=i%251
const disk = gzipSync(diskBytes)
const part = {path:'disk-000', bytes:disk.length, sha256:createHash('sha256').update(disk).digest('hex')}
const layer = gzipSync('sample workspace')
const workspace = {bytes:layer.length,sha256:createHash('sha256').update(layer).digest('hex')}
let downloads = 0, layers = 0, desktop = 5
const transfer=Promise.withResolvers()
const sdk = `
export const opfs = path => path
export function createMachine({uuid}) {
  const handlers = new Map()
  const emit = (name,data) => handlers.get(name)?.(data)
  window.fixture = {uuid, serial:text => emit('console',new TextEncoder().encode(text))}
  return {
    on(name,fn) { handlers.set(name,fn); return () => handlers.delete(name) },
    attachScreen(canvas) { canvas.width=1280; canvas.height=720; return () => {} },
    requestScreenSize() {},
    async start() { emit('state','running'); window.fixture.serial('Linux version fixture') },
    async shutdown() { emit('state','stopped') },
    dispose() {}
  }
}`
const server = createServer(async (req,res) => {
  const file = req.url.split('?')[0].slice(1) || 'index.html'
  const send = (type,data) => res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}).end(data)
  if (file === 'disk.json') return send('application/json',JSON.stringify({...part,parts:[part],workspace,desktop,hostfs:1}))
  if (file === 'media/workspace-'+workspace.sha256+'.gz') {
    layers++
    return send('application/octet-stream',layer)
  }
  if (file === 'media/'+part.path) {
    downloads++
    const split=Math.floor(disk.length/2)
    res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'})
    res.write(disk.subarray(0,split))
    await transfer.promise
    return res.end(disk.subarray(split))
  }
  if (file === 'sdk/packages/sdk/src/index.js') return send('text/javascript',sdk)
  const type = {html:'text/html',js:'text/javascript',mjs:'text/javascript',css:'text/css',svg:'image/svg+xml'}[file.split('.').at(-1)]
  if (type && /^[\w.-]+$/.test(file)) {
    const data = await readFile(new URL(file,site)).catch(()=>null)
    if (data) return send(type,data)
  }
  res.writeHead(404).end()
})
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve))
let browser
try {
  browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'})
  const page = await browser.newPage({viewport:{width:1360,height:900}})
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(12000)
  // Keep real OPFS writes, checksum validation and isolation service worker.
  await page.addInitScript(() => {
    navigator.storage.estimate = async () => ({quota:8*2**30,usage:0})
    // Never touch the worker's real clipboard.
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if (window.clipboardDenied) throw new Error('Denied')
      window.copied = text
    }}})
  })
  await page.goto('http://127.0.0.1:'+server.address().port+'/')
  const preview = page.locator('#preview')
  const select = id => preview.locator('[data-feature="'+id+'"]').click()
  const graph = preview.locator('.graph b')
  await page.waitForFunction(()=>document.querySelector('#progress')?.position>0)
  assert.equal(await page.locator('#status').textContent(),'Downloading Linux')
  assert.match(await page.locator('#amount').textContent(),/^4\d%$|^50%$/)
  assert.match(await page.locator('#intro').textContent(),/Welcome to OrbitOS/)
  assert.equal(await page.locator('#detail').textContent(),`${Math.round(Math.floor(disk.length/2)/1024)} KiB of ${Math.round(disk.length/1024)} KiB`)
  if(proof)await page.screenshot({path:join(proof,'download.png')})
  transfer.resolve()
  await graph.last().waitFor()
  const step=page.locator('[aria-current="step"]')
  assert.equal(await step.textContent(),'Linux')
  await page.evaluate(()=>window.fixture.serial('systemd[1]: starting'))
  assert.equal(await step.textContent(),'Desktop')
  await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
  assert.equal(await page.evaluate(()=>crossOriginIsolated),true)
  const links = page.locator('#configure .boot-links')
  for (const [name,href] of [['Get started','./docs/start/'],['Run it yourself','./docs/run/'],['GitHub','https://github.com/andeplane/orbitos']]) {
    const link = links.getByRole('link',{name,exact:true})
    assert.equal(await link.isVisible(),true,name)
    assert.equal(await link.getAttribute('href'),href)
    assert.equal(await link.getAttribute('target'),'_blank')
    assert.match(await link.getAttribute('rel'),/\bnoopener\b/)
  }
  const record = () => page.evaluate(()=>JSON.parse(localStorage.getItem('orbitos.pages.v1')))
  const first = await page.evaluate(()=>window.fixture.uuid)
  assert.equal((await record()).desktop,5)
  assert.equal((await record()).hostfs,true)
  const hash = await page.evaluate(async()=>{
    const {directory} = JSON.parse(localStorage.getItem('orbitos.pages.v1'))
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory)
    const file = await (await dir.getFileHandle('base.qcow2')).getFile()
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())))
  })
  assert.deepEqual(hash,[...createHash('sha256').update(diskBytes).digest()])
  const installed = () => page.evaluate(async () => {
    const {directory} = JSON.parse(localStorage.getItem('orbitos.pages.v1'))
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(directory)
    const file = await (await dir.getFileHandle('disk.qcow2')).getFile()
    return file.text()
  })
  assert.equal(await installed(),'sample workspace')
  const readings = await graph.allTextContents()
  assert.deepEqual(readings,['68%','54%','42%','26%','18%','24%','12%'])
  for (const [name,width,height] of [['desktop',1360,900],['mobile',390,844],['landscape',844,390]]) {
    await page.setViewportSize({width,height})
    await page.emulateMedia({reducedMotion:name==='desktop'?'no-preference':'reduce'})
    await page.evaluate(async()=>{await document.fonts.ready; window.scrollTo(0,0)})
    if (proof) await page.screenshot({path:join(proof,'preview-'+name+'.png'),animations:'disabled'})
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),name+' horizontal overflow')
  }
  await page.setViewportSize({width:1360,height:900})
  if (await page.locator('#immersive').isVisible()) {
    await page.locator('#immersive').click()
    await page.waitForFunction(()=>!!document.fullscreenElement)
    assert.equal(await preview.isVisible(),true)
    await page.evaluate(()=>document.exitFullscreen())
  }
  await preview.locator('[data-mode=table]').click()
  const cloud = preview.locator('tr').filter({hasText:'Cloud cover'})
  await cloud.waitFor()
  assert.deepEqual(await cloud.locator('td').allTextContents(),readings)
  if (proof) await page.screenshot({path:join(proof,'table.png')})
  await select('notes')
  await preview.getByLabel('Best visibility').selectOption('21:00')
  await page.waitForFunction(()=>document.querySelector('.linked strong')?.textContent==='21:00')
  assert.deepEqual(await preview.locator('.linked strong').allTextContents(),['21:00','21:00'])
  if (proof) await page.screenshot({path:join(proof,'notes.png')})
  await select('tasks')
  await preview.locator('.run').click()
  await preview.locator('.steps li.complete').nth(1).waitFor()
  assert.deepEqual(await preview.locator('.steps strong').allTextContents(),['7 readings','2 documents'])
  if (proof) await page.screenshot({path:join(proof,'tasks.png')})
  console.log('PASS chart and table, shared note, two real task results')

  const power = () => page.keyboard.press('Control+Alt+m')
  const menu = page.locator('#power')
  await power()
  assert.equal(await menu.isVisible(),false)
  await page.evaluate(()=>window.fixture.serial('Started lightdm.service'))
  assert.equal(await page.locator('#machine').evaluate(node=>node.inert),true)
  assert.equal(await step.textContent(),'Workspace')
  await page.evaluate(()=>{window.fixture.serial('ORBIT_DESKTOP_');window.fixture.serial('READY_V1')})
  await page.waitForSelector('body.running #machine:not([inert])')
  assert.equal(await preview.locator('*').count(),0)
  assert.equal(await page.evaluate(()=>document.activeElement.id),'screen')
  assert.deepEqual(await page.locator('#screen').boundingBox(),{x:0,y:0,width:1360,height:900})
  const supportsFull = await page.evaluate(()=>document.fullscreenEnabled)
  const full = page.locator('#desktop-full')
  assert.equal(await page.locator('#machine button:visible').count(),Number(supportsFull))
  assert.equal(await full.isVisible(),supportsFull)
  if (supportsFull) {
    for (const button of [full,menu.locator('#full')]) {
      for (const active of [true,false]) {
        if (button !== full) await power()
        await button.click()
        await page.waitForFunction(active=>
          !!document.fullscreenElement===active && document.activeElement.id==='screen' &&
          document.getElementById('desktop-full').getAttribute('aria-pressed')===String(active),active)
        const label = active ? 'Exit full screen' : 'Full screen'
        assert.equal(await full.getAttribute('aria-label'),label)
        assert.equal(await menu.locator('#full').textContent(),label)
        assert.equal(await menu.isVisible(),false)
      }
    }
  }
  await power()
  await menu.waitFor()
  await page.keyboard.press('Escape')
  await menu.waitFor({state:'hidden'})
  await power()
  assert.equal(await page.locator('#app-full').isVisible(),false)
  await page.locator('#shutdown').click()
  await page.locator('#start').waitFor()
  const change = page.locator('#switch-desktop')
  assert.equal(await change.isVisible(),false)
  await page.locator('#storage > summary').click()
  await page.locator('#storage .connector summary').click()
  await page.locator('#storage [data-copy-connector]').click()
  assert.equal(await page.evaluate(()=>window.copied),'npx orbitos-connect')
  await page.locator('#storage > summary').click()
  await page.evaluate(() => {
    const key = 'orbitos.pages.v1'
    const saved = JSON.parse(localStorage.getItem(key))
    delete saved.workspace // simulate an installation created before the ready marker
    delete saved.desktop
    localStorage.setItem(key, JSON.stringify(saved))
  })
  await page.locator('#start').click()
  await graph.last().waitFor()
  await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
  assert.equal(await page.evaluate(()=>window.fixture.uuid),first)
  assert.equal(await page.locator('#upgrade-note').isVisible(),true)
  assert.match(await page.locator('#intro').textContent(),/Welcome to OrbitOS/)
  if(proof)await page.screenshot({path:join(proof,'boot-update.png')})
  assert.equal(downloads,1)
  assert.equal(layers,1)
  assert.equal(await installed(),'sample workspace')
  await page.locator('#reveal').click()
  await page.waitForSelector('body.running #machine:not([inert])')
  await power()
  await menu.getByRole('button',{name:'Cancel'}).click()
  await page.locator('#quick-setup').click()
  assert.equal(await menu.locator('#network-help').evaluate(d=>d.open),true)
  await menu.locator('#folder-help summary').click()
  await menu.getByRole('button',{name:'Copy folder command'}).click()
  assert.equal(await page.evaluate(()=>window.copied),'npx orbitos-connect --mount docs=./docs --mount src=./src')
  await menu.getByRole('button',{name:'Cancel'}).click()
  await power()
  const help = menu.locator('#network-help')
  assert.equal(await menu.locator('#network').textContent(),'Internet off')
  const guide = menu.getByRole('link',{name:/Set up a private agent/})
  assert.equal(await guide.getAttribute('href'),'./docs/run/#agent')
  assert.equal(await guide.getAttribute('target'),'_blank')
  const chat = menu.getByRole('link',{name:'Open ChatGPT in this browser',exact:true})
  assert.equal(await chat.isVisible(),true)
  for (const [name,value] of Object.entries({id:'open-chatgpt',href:'https://chatgpt.com/',target:'_blank',
      rel:'noopener noreferrer',referrerpolicy:'no-referrer'}))
    assert.equal(await chat.getAttribute(name),value)
  await help.locator('summary').press('Enter')
  assert.match(await help.innerText(),/No folders are shared by default/)
  assert.match(await help.innerText(),/Allow local network access/)
  await page.evaluate(()=>{ window.copied = '' })
  const copy = help.getByRole('button',{name:'Copy connector command'})
  await copy.click()
  assert.equal(await page.evaluate(()=>window.copied),'npx orbitos-connect')
  assert.equal(await menu.isVisible(),true)
  if (proof) await page.screenshot({path:join(proof,'power-internet-help.png')})
  await page.evaluate(()=>{ window.clipboardDenied = true })
  await copy.click()
  assert.equal(await page.evaluate(()=>window.getSelection().toString()),'npx orbitos-connect')
  assert.equal(await menu.isVisible(),true)
  await help.locator('summary').click()
  console.log('PASS saved disk connection help, copy and manual selection fallback')
  await page.evaluate(()=>{
    window.forwarded=[]
    const canvas=document.getElementById('screen')
    for (const type of ['keydown','keyup']) canvas.addEventListener(type,e=>window.forwarded.push(e.code))
  })
  await page.locator('#app-full').click()
  assert.deepEqual(await page.evaluate(()=>window.forwarded),['F11','F11'])
  await power()
  await page.locator('#shutdown').click()
  await page.locator('#start').click()
  await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
  await page.evaluate(()=>{
    const canvas = document.getElementById('screen')
    const c = canvas.getContext('2d')
    c.fillStyle='#453976'
    c.fillRect(0,0,canvas.width,canvas.height)
    c.fillStyle='#fff'
    c.fillRect(180,160,920,400)
  })
  await page.waitForSelector('body.running #machine:not([inert])')
  console.log('PASS ready marker, full-tab canvas, keyboard power menu and saved disk reopening')

  // A legacy disk has private changes that must survive the update, both
  // directions of switching and deletion of the new disk. Only this fresh
  // browser context and the disposable OPFS fixture are used.
  const old = await page.evaluate(async()=>{
    const key = 'orbitos.pages.v1'
    const saved = JSON.parse(localStorage.getItem(key))
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(saved.directory)
    const writer = await (await dir.getFileHandle('disk.qcow2')).createWritable()
    await writer.write('saved legacy work')
    await writer.close()
    return saved
  })
  const shutdown = async()=>{
    await power()
    await menu.locator('#shutdown').click()
    await change.waitFor()
    assert.equal(await page.locator('#state').textContent(),'Powered off')
  }
  await shutdown()
  if (proof) await page.screenshot({path:join(proof,'switch-desktop.png')})
  page.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss())
  const switchDesktop = async(version)=>{
    const button = version ? page.getByRole('button',{name:'Switch to desktop v'+version,exact:true}) : change
    await button.click()
    await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
    const saved = await record()
    assert.equal(await page.evaluate(()=>window.fixture.uuid),saved.uuid)
    assert.equal(await full.evaluate(node=>node.classList.contains('legacy')),(saved.desktop??1)<2)
    await page.locator('#reveal').click()
    await page.waitForSelector('body.running #machine:not([inert])')
    await shutdown()
    return saved
  }
  const {other,...updated} = await switchDesktop()
  assert.equal(updated.desktop,5)
  assert.notEqual(updated.uuid,first)
  assert.notEqual(updated.directory,old.directory)
  assert.deepEqual(other,old)
  assert.equal(await installed(),'sample workspace')
  assert.deepEqual(await switchDesktop(),{...old,other:updated})
  assert.equal(await installed(),'saved legacy work')
  assert.deepEqual(await switchDesktop(),{...updated,other:old})
  assert.deepEqual([downloads,layers],[2,2])

  // Simulate returning with a v2 desktop and an earlier disk already saved.
  // #settings allows an explicit new install without auto-booting either one.
  const v2 = {...updated,desktop:2}
  const pair = {...v2,other:old}
  await page.evaluate(async saved=>{
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(saved.directory)
    const writer = await (await dir.getFileHandle('disk.qcow2')).createWritable()
    await writer.write('saved v2 work')
    await writer.close()
    localStorage.setItem('orbitos.pages.v1',JSON.stringify(saved))
    location.hash = 'settings'
  },pair)
  await page.reload()
  await change.waitFor()
  assert.equal(await change.textContent(),'Try updated desktop')
  assert.equal(await page.locator('#state').textContent(),'Powered off')
  assert.deepEqual(await record(),pair)
  if (proof) await page.screenshot({path:join(proof,'upgrade-existing-pair.png')})
  desktop = 2 // A stale manifest cannot replace any saved disk.
  await change.click()
  await page.locator('#error').waitFor()
  assert.deepEqual(await record(),pair)
  assert.equal(await installed(),'saved v2 work')
  desktop = 5
  const {other:preserved,...v5} = await switchDesktop()
  assert.equal(v5.desktop,5)
  assert.deepEqual(preserved,pair)
  assert.equal(new Set([v5.directory,v2.directory,old.directory]).size,3)
  assert.equal(await installed(),'sample workspace')
  assert.equal((await switchDesktop(1)).uuid,old.uuid)
  assert.equal(await installed(),'saved legacy work')
  assert.equal((await switchDesktop(2)).uuid,v2.uuid)
  assert.equal(await installed(),'saved v2 work')
  assert.deepEqual(await switchDesktop(5),{...v5,other:pair})
  assert.deepEqual([downloads,layers],[3,3])
  if (proof) await page.screenshot({path:join(proof,'three-desktops.png')})
  await page.locator('#storage[open] #remove').waitFor()
  await page.locator('#remove').click()
  await page.waitForFunction(uuid=>JSON.parse(localStorage.getItem('orbitos.pages.v1'))?.uuid===uuid,v2.uuid)
  assert.deepEqual(await record(),pair)
  assert.equal(await installed(),'saved v2 work')
  assert.equal(await page.evaluate(async directory=>{
    const root = await navigator.storage.getDirectory()
    try { await root.getDirectoryHandle(directory); return false }
    catch (error) { return error.name==='NotFoundError' }
  },v5.directory),true)
  assert.equal((await switchDesktop(1)).uuid,old.uuid)
  assert.equal(await installed(),'saved legacy work')
  assert.deepEqual(errors,[])
  console.log('PASS opt-in v5 upgrade, switching among three disks and retaining both old desktops on deletion')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
