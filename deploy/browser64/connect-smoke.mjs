// Run the real SDK handshake against the loopback helper, before a disk download.
import { chromium } from 'playwright-core'
import { start } from '../connect/server.mjs'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'
import assert from 'node:assert/strict'

const helper = await start()
let browser
try {
  browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'})
  const context = await browser.newContext()
  const base = 'https://andeplane.github.io/orbitos/'
  const page = await context.newPage()
  let checked = false
  // The pinned Playwright predates Chrome's local network permission name.
  const cdp = await context.newCDPSession(page)
  const {targetInfo:{browserContextId}} = await cdp.send('Target.getTargetInfo')
  for (const name of ['local-network-access','loopback-network','local-network']) {
    await cdp.send('Browser.setPermission',{permission:{name},setting:'granted',origin:new URL(base).origin,browserContextId})
      .catch(()=>{}) // Older versions have no separate loopback prompt.
  }
  // Serve our candidate HTML/JS and actual Tidemark runtime at the Pages origin.
  await context.route(base+'**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/orbitos/'.length) || 'index.html'
    const headers = {'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'}
    if (path === 'disk.json') {
      checked = true
      return route.fulfill({status:404,headers})
    }
    const type = {'.css':'text/css','.js':'text/javascript','.mjs':'text/javascript','.html':'text/html',
      '.svg':'image/svg+xml','.json':'application/json','.wasm':'application/wasm'}[extname(path)]
    const body = await readFile(new URL('../../site/'+path,import.meta.url)).catch(()=>null)
    return body ? route.fulfill({headers,contentType:type,body}) : route.fulfill({status:404,headers})
  })
  // The isolation headers above replace only the Pages service worker.
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'serviceWorker',{value:{register:async()=>{},ready:Promise.resolve()}})
  })
  page.on('pageerror',e=>console.log('Browser error', e.message))
  // Playwright's routing of a redirect chain only covers the initial URL.
  // Resolve the local redirect once before navigating to the candidate build.
  const link = await context.request.get(helper.url, {maxRedirects:0, headers:{
    'Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document','Sec-Fetch-Site':'none'
  }})
  assert.equal(link.status(),302)
  page.on('console',m=>{if(m.type()==='error') console.log(m.text().split('#')[0].slice(0,170))})
  await page.goto(link.headers().location)
  await page.locator('#error:not([hidden])').waitFor({timeout:30000})
  console.log('Reached',await page.locator('#error').textContent(), 'disk request',checked)
  assert(await page.evaluate(base=>location.href===base,base),'Pairing URL was not cleared')
  assert.equal(await page.locator('#error').textContent(),'OrbitOS could not reach the download. Check your connection and try again.')
  assert(checked)
  assert.equal(await page.evaluate(()=>[...Object.keys(sessionStorage),...Object.keys(localStorage)].length),0)
  console.log('PASS localhost navigation, one-use browser pairing, SDK Wisp authentication and clean URL before download')
} finally {
  await browser?.close()
  helper.close()
}
