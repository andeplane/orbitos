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
function release(text) {
  const data = gzipSync(text)
  return {data,update:{bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}}
}
let published = release('OrbitOS update'), corrupt = false
let downloads = 0, layers = 0, manifests = 0, updates = 0, desktop = 7
const transfer=Promise.withResolvers()
const sdk = `
export const opfs = path => path
export function createMachine({uuid,disks,cpus}) {
  const handlers = new Map()
  const emit = (name,data) => { for (const fn of handlers.get(name) ?? []) fn(data) }
  window.fixture = {uuid, cpus, disk:disks[0].at, serial:text => emit('console',new TextEncoder().encode(text))}
  return {
    on(name,fn) {
      if (!handlers.has(name)) handlers.set(name,new Set())
      handlers.get(name).add(fn)
      return () => handlers.get(name).delete(fn)
    },
    attachScreen(canvas) { canvas.width=1280; canvas.height=720; return () => {} },
    requestScreenSize() {},
    async start() { emit('state','running'); window.fixture.serial('Linux version fixture') },
    async shutdown() { emit('state','stopped') },
    async stop() { emit('state','stopped') },
    dispose() {}
  }
}`
const server = createServer(async (req,res) => {
  const file = req.url.split('?')[0].slice(1) || 'index.html'
  const send = (type,data) => res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store'}).end(data)
  if (file === 'disk.json') {
    manifests++
    return send('application/json',JSON.stringify({...part,parts:[part],workspace,desktop,hostfs:1,update:published.update}))
  }
  if (file === 'media/update-'+published.update.sha256+'.gz') {
    updates++
    const data = Buffer.from(published.data)
    if (corrupt) data[4] ^= 1 // Same size and valid gzip, different SHA-256.
    return send('application/octet-stream',data)
  }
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
  await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
  const step=page.locator('[aria-current="step"]')
  assert.equal(await step.textContent(),'Linux')
  await page.evaluate(()=>window.fixture.serial('systemd[1]: starting'))
  assert.equal(await step.textContent(),'Desktop')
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
  const first = await record()
  assert.equal(first.uuid,await page.evaluate(()=>window.fixture.uuid))
  assert.equal(first.desktop,desktop)
  assert.equal(first.release,published.update.sha256)
  assert.equal(first.hostfs,true)
  assert.equal(await page.evaluate(()=>window.fixture.cpus),2)
  assert.deepEqual([manifests,updates],[1,0])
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
    if (name==='mobile') {
      await preview.getByRole('button',{name:'Run example'}).click()
      await preview.getByRole('button',{name:'Reset'}).waitFor()
      assert.ok(await preview.locator('td.best').first().evaluate(cell =>
        cell.getBoundingClientRect().right <= cell.closest('.readings').getBoundingClientRect().right + 1))
      await preview.getByRole('button',{name:'Reset'}).click()
      await graph.last().waitFor()
    }
  }
  await page.setViewportSize({width:1360,height:900})
  if (await page.locator('#immersive').isVisible()) {
    await page.locator('#immersive').click()
    await page.waitForFunction(()=>!!document.fullscreenElement)
    assert.equal(await preview.isVisible(),true)
    await page.evaluate(()=>document.exitFullscreen())
  }
  assert.match(await page.locator('h1').textContent(),/agentic OS/)
  await preview.getByRole('button',{name:'Run example'}).click()
  await preview.getByRole('status').filter({hasText:/01:00.*12%/}).waitFor()
  assert.deepEqual(await preview.locator('td.best').allTextContents(),['01:00','12%','5.4'])
  assert.match(await preview.locator('.command code').innerText(),/object\.get.*"sky".*\norbit ui\.table.*"mode":"table"/)
  if (proof) await page.screenshot({path:join(proof,'agent-example.png')})
  await preview.getByRole('button',{name:'Reset'}).click()
  await graph.last().waitFor()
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
  await page.keyboard.press('Control+Shift+a')
  for (const command of ['orbit-assist codex','orbit-assist claude']) {
    await page.locator('[data-command="'+command+'"]').click()
    assert.equal(await page.locator('#assist-text').inputValue(),command)
    assert.equal(await page.locator('#assist-type').isDisabled(),true)
  }
  await page.keyboard.press('Escape')
  await page.locator('#assist-panel').waitFor({state:'hidden'})
  const start = page.locator('#start')
  const change = page.locator('#update').getByRole('button',{name:'Open saved disk 2',exact:true})
  const shutdown = async()=>{
    await power()
    await menu.locator('#shutdown').click()
    await start.waitFor()
    assert.equal(await page.locator('#state').textContent(),'Powered off')
  }
  for (const [choice, previous] of [['4',2],['6',4],['2',6]]) {
    await power()
    const cpus = menu.getByLabel('Virtual CPUs on next boot')
    assert.equal(await cpus.inputValue(),String(previous))
    if (proof && choice==='4') await page.screenshot({path:join(proof,'power-cpus.png')})
    await cpus.selectOption(choice)
    assert.equal(await page.evaluate(()=>window.fixture.cpus),previous)
    await page.keyboard.press('Escape')
    await shutdown()
    if (choice==='6') {
      // Reload while powered off to exercise the stored preference.
      await page.reload()
      await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
    } else {
      await start.click()
    }
    await page.waitForFunction(choice=>window.fixture?.cpus===Number(choice),choice)
    await page.evaluate(()=>window.fixture.serial('ORBIT_DESKTOP_READY_V1'))
    await page.waitForSelector('body.running #machine:not([inert])')
    assert.equal((await record()).uuid,first.uuid)
    assert.equal(await installed(),'sample workspace')
  }
  await shutdown()
  assert.equal(await page.locator('#update').isVisible(),false)
  await page.locator('#storage > summary').click()
  await page.locator('#storage .connector summary').click()
  await page.locator('#storage [data-copy-connector]').click()
  assert.equal(await page.evaluate(()=>window.copied),'npx orbitos-connect')
  await page.locator('#storage > summary').click()

  // A saved disk predating the workspace marker and release metadata must
  // keep its UUID, its OPFS directory and the work inside the writable layer.
  const old = await page.evaluate(async () => {
    const key = 'orbitos.pages.v1'
    const saved = JSON.parse(localStorage.getItem(key))
    delete saved.workspace
    delete saved.desktop
    delete saved.hostfs
    delete saved.release
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(saved.directory)
    const writer = await (await dir.getFileHandle('disk.qcow2')).createWritable()
    await writer.write('saved legacy work')
    await writer.close()
    localStorage.setItem(key, JSON.stringify(saved))
    return saved
  })
  const boot = async (button=start)=>{
    const before = manifests
    await button.click()
    await page.waitForSelector('#machine[inert]:not([hidden])',{state:'attached'})
    assert.equal(manifests,before+1)
    const saved = await record()
    assert.deepEqual(await page.evaluate(()=>[window.fixture.uuid,window.fixture.disk]),
      [saved.uuid,saved.directory+'/disk.qcow2'])
    assert.equal(await full.evaluate(node=>node.classList.contains('legacy')),false)
  }
  const desktopReady = async()=>{
    await page.evaluate(()=>window.fixture.serial('ORBIT_DESKTOP_READY_V1'))
    await page.waitForSelector('body.running #machine:not([inert])')
  }
  const finishUpdate = async()=>{
    await page.evaluate(()=>{
      window.fixture.serial('ORBIT_UPDA')
      window.fixture.serial('TE_OK\n')
    })
    await page.waitForFunction(hash=>JSON.parse(localStorage.getItem('orbitos.pages.v1')).release===hash,
      published.update.sha256)
    const saved = await record()
    assert.equal(saved.desktop,desktop)
    assert.equal(saved.workspace,true)
    assert.equal(saved.hostfs,true)
    await desktopReady()
    return saved
  }
  const failedUpdate = async()=>{
    await page.locator('#error').waitFor()
    await start.waitFor()
    assert.equal(await page.locator('body.running').count(),0)
    assert.deepEqual(await record(),old)
    assert.equal(await installed(),'saved legacy work')
    assert.deepEqual([downloads,layers],[1,1])
  }
  desktop = 6
  await start.click()
  await failedUpdate()
  assert.equal(updates,0)
  desktop = 7
  corrupt = true
  await start.click()
  await failedUpdate()
  assert.ok(updates>0)
  corrupt = false
  await boot()
  assert.deepEqual(await record(),old)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#machine').evaluate(node=>node.inert),true)
  await page.evaluate(()=>window.fixture.serial('ORBIT_DESKTOP_READY_V1'))
  await failedUpdate()
  console.log('PASS stale manifest, corrupt update and missing guest confirmation preserve the saved disk')

  await boot()
  await graph.last().waitFor()
  assert.deepEqual(await record(),old)
  assert.match(await page.locator('#intro').textContent(),/Welcome to OrbitOS/)
  if(proof)await page.screenshot({path:join(proof,'boot-update.png')})
  assert.deepEqual(await finishUpdate(),first)
  assert.equal(await installed(),'saved legacy work')
  await power()
  await menu.locator('#folder-help summary').click()
  await menu.getByRole('button',{name:'Copy folder command'}).click()
  assert.equal(await page.evaluate(()=>window.copied),'npx orbitos-connect --mount docs=./docs --mount src=./src')
  await menu.getByRole('button',{name:'Cancel'}).click()
  await power()
  const help = menu.locator('#network-help')
  assert.equal(await menu.locator('#network').textContent(),'Internet off')
  const guide = menu.getByRole('link',{name:'Sign in with ChatGPT or Claude Code',exact:true})
  assert.equal(await guide.getAttribute('href'),'./docs/agents/')
  assert.equal(await guide.getAttribute('target'),'_blank')
  assert.match(await guide.getAttribute('rel'),/\bnoopener\b/)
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
  await menu.getByRole('button',{name:'Cancel'}).click()
  await shutdown()

  // A current disk rechecks the manifest, but needs no update download.
  const before = updates
  await boot()
  assert.equal(updates,before)
  await desktopReady()
  await shutdown()
  console.log('PASS in-place upgrade, ready marker, full-tab canvas and saved disk reopening')

  // A second release under the same desktop version must also update.
  published = release('OrbitOS patch')
  await boot()
  assert.equal(updates,before+1)
  assert.deepEqual(await record(),first)
  const patched = await finishUpdate()
  assert.deepEqual(patched,{...first,release:published.update.sha256})
  assert.equal(await installed(),'saved legacy work')
  await shutdown()

  // Recreate an existing chain of disks from earlier releases. Opening a
  // saved disk must also update it before the user can reach the desktop.
  const pair = await page.evaluate(async () => {
    const key = 'orbitos.pages.v1'
    const saved = JSON.parse(localStorage.getItem(key))
    const root = await navigator.storage.getDirectory()
    const src = await root.getDirectoryHandle(saved.directory)
    const base = await (await src.getFileHandle('base.qcow2')).getFile()
    const newDisk = async (desktop,text) => {
      const record = {...saved,desktop,uuid:crypto.randomUUID(),directory:'orbit-pages-'+crypto.randomUUID()}
      delete record.release
      const dir = await root.getDirectoryHandle(record.directory,{create:true})
      for (const [name,data] of [['base.qcow2',base],['disk.qcow2',text]]) {
        const writer = await (await dir.getFileHandle(name,{create:true})).createWritable()
        await writer.write(data)
        await writer.close()
      }
      return record
    }
    const second = await newDisk(2,'saved v2 work')
    const third = await newDisk(3,'saved v3 work')
    const pair = {...second,other:third}
    localStorage.setItem(key,JSON.stringify({...saved,other:pair}))
    location.hash = 'settings'
    return pair
  })
  await page.reload()
  await change.waitFor()
  assert.equal(await page.locator('#state').textContent(),'Powered off')
  assert.deepEqual(await record(),{...patched,other:pair})
  if (proof) await page.screenshot({path:join(proof,'saved-disks.png')})
  await boot(change)
  assert.deepEqual(await record(),{...pair,other:{...patched,other:pair.other}})
  const second = await finishUpdate()
  assert.deepEqual(second,{...pair,desktop,release:published.update.sha256,other:{...patched,other:pair.other}})
  assert.equal(await installed(),'saved v2 work')
  await shutdown()
  const last = page.locator('#update').getByRole('button',{name:'Open saved disk 3',exact:true})
  await boot(last)
  const third = await finishUpdate()
  assert.deepEqual(third,{...pair.other,desktop,release:published.update.sha256,other:{...second,other:patched}})
  assert.equal(await installed(),'saved v3 work')
  await shutdown()
  page.on('dialog',dialog=>dialog.type()==='confirm' ? dialog.accept() : dialog.dismiss())
  await page.locator('#storage[open] #remove').click()
  await page.waitForFunction(uuid=>JSON.parse(localStorage.getItem('orbitos.pages.v1'))?.uuid===uuid,second.uuid)
  assert.deepEqual(await record(),third.other)
  assert.equal(await installed(),'saved v2 work')
  assert.equal(await page.evaluate(async directory=>{
    const root = await navigator.storage.getDirectory()
    try { await root.getDirectoryHandle(directory); return false }
    catch (error) { return error.name==='NotFoundError' }
  },third.directory),true)
  await boot(change)
  const {other:remaining,...savedSecond} = third.other
  assert.deepEqual(await record(),{...remaining,other:savedSecond})
  assert.equal(await installed(),'saved legacy work')
  await desktopReady()
  await shutdown()
  assert.deepEqual([downloads,layers,updates],[1,1,before+3])
  assert.deepEqual(errors,[])
  console.log('PASS release hash updates, three saved disks, independent work and deletion')
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
