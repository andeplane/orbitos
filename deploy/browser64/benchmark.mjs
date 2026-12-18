// Opt-in end-to-end test. Downloads a full machine in a disposable profile.
// Measure the same keyboard action through Chromium, the VM and guest Firefox.
import {chromium} from 'playwright-core'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'

const out = process.env.ORBIT_PROOF
const compare = process.env.ORBIT_COMPARE_DISPLAYS==='1'
if (out) await mkdir(out,{recursive:true})
// An empty path asks Playwright for its own temporary on-disk profile.
const browser = await chromium.launchPersistentContext('',{
  ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'}),
  deviceScaleFactor:compare ? 2 : 1,
  viewport:{width:1920,height:1080},headless:true
})
const page = browser.pages()[0] || await browser.newPage()
const capture = name => out && page.screenshot({path:join(out,name+'.png')})
const start = performance.now()
const ms = () => Math.round(performance.now()-start)
const log = data => console.log(JSON.stringify({ms:ms(),...data}))
try {
  // Leave automatic sizing alone in a normal run. For comparisons, start
  // fast and preserve the sharp preference through the second boot.
  if(compare)await page.addInitScript(()=>{
    if(!localStorage.getItem('orbitos.display'))localStorage.setItem('orbitos.display','fast')
  })
  await page.goto('https://andeplane.github.io/orbitos/',{waitUntil:'domcontentloaded',timeout:80000})
  await page.waitForFunction(()=>crossOriginIsolated)
  let state, label, downloaded=false, milestone=0
  while(ms()<1200000) {
    const p = await page.evaluate(()=>({
      stage: document.querySelector('#state')?.textContent,
      label:document.querySelector('#status')?.textContent,
      error:document.querySelector('#error')?.textContent,
      percent:document.querySelector('#progress')?.position,
      ready:document.body.classList.contains('running')
    }))
    if(p.error)throw Error(p.error)
    if(state!==p.stage || p.ready || (p.stage==='Running' && label!==p.label)) {
      log(p)
      state=p.stage
      label=p.label
      if(state==='Running'&&!p.ready)await capture(label==='Opening OrbitOS'?'workspace':'boot')
    }
    if(p.stage==='Downloading' && p.percent>=milestone) {
      log({percent:Math.floor(p.percent*100)})
      milestone+=.1
    }
    if(!downloaded && p.stage==='Downloading' && p.percent>.2) {
      await capture('download')
      downloaded=true
    }
    if(p.ready)break
    await page.waitForTimeout(500)
  }
  const screen = page.locator('#screen')
  await screen.focus()
  // A timeout can reveal Firefox before it displays the workspace. Wait for
  // the accent-colored Next button in the bottom right of the first-run tour.
  await page.waitForFunction(()=>{
    const c=document.querySelector('#screen')
    const px=c.getContext('2d').getImageData(c.width*.52,c.height*.51,c.width*.24,c.height*.45).data
    let count=0
    for(let i=0;i<px.length;i+=4)
      if(Math.abs(px[i]-88)<5&&Math.abs(px[i+1]-73)<5&&Math.abs(px[i+2]-200)<5)count++
    return count>750
  },null,{timeout:300000,polling:1100})
  log({welcome:true})
  await page.waitForTimeout(6000)
  await capture('welcome')
  log(await screen.evaluate(c=>({width:c.width,height:c.height,desktop:JSON.parse(localStorage.getItem('orbitos.pages.v1')).desktop})))
  // Only Welcome dims the workspace. Check the white document margin and
  // the dark OrbitOS toolbar to avoid mistaking a blank Firefox page for it.
  const waitForDesktop = () => page.waitForFunction(()=>{
    const c=document.querySelector('#screen')
    const ctx=c.getContext('2d')
    // Both windows have a maximum width. Stay outside the centered 580px
    // tour but inside the document, allowing for a few lines of text.
    const data=ctx.getImageData(c.width/2+316,c.height*.4,6,96).data
    let light=0
    for(let i=0;i<data.length;i+=4)if(data[i]>215)light++
    if(light<data.length/4*.7)return false
    // Network controls make the toolbar translucent over the wallpaper.
    // Sample the left inset, clear of labels, on either toolbar background.
    const top=ctx.getImageData(5,0,1,c.height*.4).data
    let run=0
    for(let i=0;i<top.length;i+=4) {
      const r=top[i],g=top[i+1],b=top[i+2]
      run=r<60&&g<60&&b>50&&b<100&&b>r+18 ? run+1 : 0
      if(run>=12)return true
    }
    return false
  },null,{timeout:60000})
  // Sample a narrow strip in the gap between the title and detail of the
  // selected row. The palette leaves the surrounding desktop unchanged.
  const waitForPalette = open => page.waitForFunction(open=>{
    const c=document.querySelector('#screen')
    const data=c.getContext('2d').getImageData(c.width*.5+32,c.height*.1,1,c.height*.45).data
    let run=0
    for(let i=0;i<data.length;i+=4){
      const accent=Math.abs(data[i]-88)<5&&Math.abs(data[i+1]-73)<5&&Math.abs(data[i+2]-200)<5
      run=accent?run+1:0
      if(run>=24)return open
    }
    return !open
  },open,{timeout:40000})
  await page.keyboard.press('Escape')
  await waitForDesktop()
  await page.waitForTimeout(3000)
  await capture('desktop')
  await measure()
  if(process.env.ORBIT_COMPARE_DISPLAYS==='1') {
    const width=await screen.evaluate(c=>c.width)
    await page.keyboard.press('Control+Alt+m')
    await page.locator('#quality').selectOption('sharp')
    // Linux can keep its boot resolution throughout the Xfce session.
    await shutdown()
    await page.locator('#start').click()
    await page.waitForFunction(w=>document.body.classList.contains('running')&&
      document.querySelector('#screen').width>w,width,{timeout:480000})
    log({reboot:true})
    await screen.focus()
    await page.waitForTimeout(6000)
    await waitForDesktop()
    await capture('sharper')
    await measure()
  }

  async function measure() {
    await screen.focus()
    await waitForPalette(false)
    const {width,height}=await screen.evaluate(c=>({width:c.width,height:c.height}))
    const samples = {F3:[],Escape:[]}
    for (let i=0;i<7;i++) {
      for (const key of ['F3','Escape']) {
        const before=ms()
        await page.keyboard.press(key)
        await waitForPalette(key==='F3')
        const latency=ms()-before
        log({key,iteration:i,latency})
        if(i>0)samples[key].push(latency)
        if(i===0&&key==='F3')await capture('palette-'+width)
        await page.waitForTimeout(1200)
      }
    }
    for(const [key,times] of Object.entries(samples)) {
      times.sort((a,b)=>a-b)
      log({key,width,height,samples:times.length,medianMs:(times[2]+times[3])/2})
    }
  }
} catch(error) {
  await capture('failure')
  throw error
} finally {
  try {
    if(await page.locator('body.running').count()){
      if(!await page.locator('#power').isVisible())await page.keyboard.press('Control+Alt+m')
      await shutdown()
    }
  } finally { await browser.close() }
}

async function shutdown() {
  await page.locator('#shutdown').click({timeout:5000})
  await page.waitForFunction(()=>document.querySelector('#state').textContent==='Powered off',null,{timeout:180000})
  log({shutdown:true})
}
