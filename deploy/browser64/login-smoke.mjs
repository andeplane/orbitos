// Run with CHROME=/path/to/chromium node login-smoke.mjs. No real VM, provider,
// account data, clipboard, browser profile, saved URL, or screen capture is used.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { serve } from './server.mjs'

// Stub only the VM. The launcher still creates xterm and uses its real sign-in
// button, Serial view, setupLogin callback and xterm link provider.
const fakeMachine = `
  export const opfs = () => null
  export function createMachine() {
    window.guestSizeRequests = []
    return {
      attachScreen: () => () => {},
      requestScreenSize(...size) { window.guestSizeRequests.push(size) },
      attachTerminal(terminal) {
        window.testTerminal = terminal
        return () => { delete window.testTerminal }
      },
      on: () => () => {},
      start() {},
      dispose() {}
    }
  }
`

const {server, url} = await serve(0, {relay:true})
let browser, stage = 'launch'
try {
  browser = await chromium.launch({
    headless:true,
    ...(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'})
  })
  const context = await browser.newContext({viewport:{width:1280,height:900}, serviceWorkers:'block'})
  let external = false, failure = false
  await context.route('**/*', route => {
    const address = new URL(route.request().url())
    if (address.origin !== url) {
      external = true
      return route.abort()
    }
    if (address.pathname === '/sdk/packages/sdk/src/index.js')
      return route.fulfill({contentType:'text/javascript',body:fakeMachine})
    return route.continue()
  })
  await context.routeWebSocket('**/*', socket => { external = true; socket.close() })
  const page = await context.newPage()
  page.setDefaultTimeout(7000)
  page.on('pageerror', () => { failure = true })
  await page.addInitScript(() => {
    localStorage.setItem('orbit.v1', JSON.stringify({uuid:'fixture',arch:'amd64',name:'Synthetic guest'}))
    const codex = 'https://auth.openai.com/codex/device'
    const claude = 'https://claude.ai/oauth/authorize?' + new URLSearchParams({
      client_id:'9d1c250a-e61b-44d9-88ed-5944d1962f5e', response_type:'code',
      code_challenge_method:'S256', code_challenge:'A'.repeat(43),
      state:'A'.repeat(32), redirect_uri:'https://claude.ai/oauth/code/callback'
    })
    let prompts = 0, opens = 0, valid = true, accept = false, expected
    window.confirm = message => {
      ++prompts
      valid &&= Boolean(expected && message.includes(new URL(expected).hostname))
      return accept
    }
    window.open = (target,tab,flags) => {
      ++opens
      valid &&= target === expected && tab === '_blank' && flags === 'noopener,noreferrer'
      return null
    }
    // Only these synthetic strings reach xterm. Send positions and boolean
    // assertions to the test process, never the text of a link or prompt.
    window.addFixtures = async () => {
      const terminal = window.testTerminal
      const rows = []
      for (const text of [
        codex, claude, codex + '?unexpected=1', claude + '&state=' + 'A'.repeat(32),
        'https://example.invalid/not-a-provider'
      ]) {
        rows.push(terminal.buffer.active.cursorY)
        await new Promise(done => terminal.write(text + '\r\n',done))
      }
      return rows
    }
    window.prepareClick = (which,yes) => {
      prompts = opens = 0
      accept = yes
      expected = [codex,claude][which]
    }
    window.matches = (prompted,opened) => valid && prompts === Number(prompted) && opens === Number(opened)
  })
  stage = 'start mock machine'
  await page.goto(url)
  assert.equal(await page.locator('#configure').isVisible(),true)
  await page.locator('#start').click()
  const menu = page.locator('#vm-controls')
  async function controls() {
    await page.keyboard.press('Control+Alt+KeyM')
    await menu.waitFor({state:'visible'})
    assert.equal(await page.evaluate(()=>document.activeElement.id),'dismiss')
  }
  async function onlyGuest() {
    await page.waitForFunction(()=>{
      const canvas = document.getElementById('screen')
      const box = canvas.getBoundingClientRect()
      const hidden = selector => !document.querySelector(selector).getClientRects().length
      return box.left===0 && box.top===0 && box.width===innerWidth && box.height===innerHeight &&
        getComputedStyle(canvas).objectFit==='fill' &&
        [ 'body > header', '#configure', '#vm-controls', '#progress', '#assist-panel', '#serial' ].every(hidden) &&
        !document.querySelector('#controls-toggle').offsetWidth &&
        [[0,0], [innerWidth-1,innerHeight-1], [innerWidth/2,innerHeight/2]].every(([x,y])=>
          document.elementFromPoint(x,y)===canvas)
    })
  }
  stage = 'Edge-to-edge guest after resizing'
  for (const [width,height,guestW,guestH] of [[1280,900,1280,800],[844,390,800,600],[1280,900,1024,768]]) {
    await page.setViewportSize({width,height})
    await page.evaluate(([w,h])=>{
      const canvas=document.getElementById('screen')
      canvas.width=w
      canvas.height=h
    },[guestW,guestH])
    await onlyGuest()
  }
  stage = 'Guest resolution request'
  await page.waitForFunction(()=>window.guestSizeRequests.length>0)
  stage = 'Keyboard and touch access to machine controls'
  await controls()
  await page.keyboard.press('Escape')
  await onlyGuest()
  assert.equal(await page.evaluate(()=>document.activeElement.id),'screen')
  await page.evaluate(()=>{
    const target = document.getElementById('screen')
    const touches = [1,2,3].map(identifier=>new Touch({target,identifier,clientX:identifier*20,clientY:20}))
    target.dispatchEvent(new TouchEvent('touchstart',{bubbles:true,cancelable:true,touches}))
  })
  await menu.waitFor({state:'visible'})
  await page.locator('#dismiss').click()
  await onlyGuest()
  stage = 'Assistant from machine controls'
  await controls()
  await page.locator('#assistant').click()
  await page.locator('#assist-text').waitFor({state:'visible'})
  assert.equal(await menu.isVisible(),false)
  await page.keyboard.press('Escape')
  await onlyGuest()
  stage = 'Fullscreen denial fallback'
  await page.evaluate(()=>{
    document.getElementById('machine').requestFullscreen=async()=>{throw Error('Unavailable')}
  })
  await controls()
  await page.locator('#full').click()
  await page.locator('#machine.expanded').waitFor({state:'visible'})
  await onlyGuest()
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('#full').getAttribute('aria-pressed'),'false')
  stage = 'Sign in to Serial'
  await controls()
  await page.getByRole('button',{name:'Sign in',exact:true}).click()
  await page.getByRole('button',{name:'Open Serial',exact:true}).click()
  await page.locator('#serial .xterm-screen').waitFor({state:'visible'})
  assert.equal(await page.locator('#console').getAttribute('aria-pressed'),'true')
  assert.equal(await page.locator('#login').isVisible(),false)
  const rows = await page.evaluate(() => window.addFixtures())
  assert.ok(rows[2] > rows[1]+1)
  const rect = await page.locator('#serial .xterm-screen').boundingBox()
  const {cols,lines} = await page.evaluate(() => ({cols:window.testTerminal.cols, lines:window.testTerminal.rows}))
  async function check(which,offset,accept,prompted) {
    stage = 'synthetic terminal case ' + which + ', line ' + offset + ', accept ' + accept
    await page.evaluate(([index,yes]) => window.prepareClick(index,yes),[which,accept])
    const x = rect.x + rect.width * 9.5 / cols
    const y = rect.y + rect.height * (rows[which]+offset+.5) / lines
    await page.mouse.move(x,y+rect.height/2)
    await page.mouse.move(x,y)
    if (prompted) {
      stage += ' hover'
      await page.waitForSelector('#serial .xterm-cursor-pointer')
    }
    stage += ' click'
    await page.mouse.click(x,y)
    assert.equal(await page.evaluate(([asked,opened]) => window.matches(asked,opened),
      [prompted,prompted && accept]),true)
  }
  await check(0,0,false,true)
  await check(0,0,true,true)
  await check(1,1,true,true)
  await check(2,0,true,false)
  await check(3,1,true,false)
  await check(4,0,true,false)
  stage = 'Return to guest from Serial'
  await controls()
  await page.locator('#display').click()
  await onlyGuest()
  stage = 'local-only browser'
  assert.equal(external || failure,false)
  assert.equal(context.pages().length,1)
  assert.equal(page.url(),url + '/')
  console.log('PASS Edge-to-edge guest, keyboard and touch controls, assistant, expanded view, sign-in and Serial links, loopback only')
} catch {
  // Playwright diagnostics can include page content. Report only the test stage.
  console.error('FAIL ' + stage)
  process.exitCode = 1
} finally {
  await browser?.close()
  server.closeAllConnections()
  server.close()
}
