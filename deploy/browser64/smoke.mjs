import { chromium } from 'playwright-core'
import { serve } from './server.mjs'
import { resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

const [disk, seed, arch = 'amd64'] = process.argv.slice(2)
if (!disk || !seed || !['amd64', 'arm64'].includes(arch)) {
  throw new Error('npm run smoke -- /path/to/disk.qcow2 /path/to/seed.iso [amd64|arm64]')
}
const relayPath = process.env.ORBIT_SMOKE_RELAY
const directory = process.env.ORBIT_SMOKE_PRESET
const desktop = process.env.ORBIT_SMOKE_DESKTOP === '1'
if (desktop && !relayPath) throw new Error('Desktop checks require the official local tm-relay')
const {server, url} = await serve(0, {directory, arch, relay: Boolean(relayPath)})
let browser, relay, profile
try {
  if (relayPath) {
    relay = spawn(resolve(relayPath), ['--listen', '127.0.0.1:8765', '--allow-origin', url, '--quiet'], {stdio:'inherit'})
    await once(relay, 'spawn')
    await delay(500)
    if (relay.exitCode !== null) throw new Error('Local Tidemark relay failed to start')
  }
  // The default incognito context can have an OPFS quota below the desktop's size.
  profile = await mkdtemp(resolve(tmpdir(), 'orbit-smoke-'))
  browser = await chromium.launchPersistentContext(profile, {
    ...(process.env.CHROME ? {executablePath: process.env.CHROME} : {channel: 'chrome'}),
    headless: true, viewport: {width: 1280, height: 900}, timeout: 120000
  })
  const page = browser.pages()[0] ?? await browser.newPage()
  let diskError
  page.on('console', msg => {
    if (/QuotaExceededError/.test(msg.text())) diskError = msg.text()
    if (!msg.text().includes('engine:')) console.log(msg.type(), msg.text().slice(-500))
  })
  page.on('pageerror', err => console.error(err.message))
  page.on('response', r => { if (!r.ok()) console.error(r.status(), r.url()) })
  page.on('request', req => { if (!req.url().startsWith(url)) console.error('External request', req.url()) })
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 })
  console.log('Browser storage', await page.evaluate(() => navigator.storage.estimate()))
  await page.evaluate(() => {
    window.bootSerial = ''
    const write = window.Terminal.prototype.write
    const decoder = new TextDecoder()
    window.Terminal.prototype.write = function (data, ...args) {
      window.bootSerial += typeof data === 'string' ? data : decoder.decode(data, {stream: true})
      return write.call(this, data, ...args)
    }
  })
  if (!directory) {
    await page.selectOption('#arch', arch)
    await page.setInputFiles('#disk', resolve(disk))
    await page.setInputFiles('#seed', resolve(seed))
  }
  await page.click('#start', {timeout:60000})
  const deadline = Date.now() + (desktop ? 900000 : 600000)
  let passwordSet = false
  let lastProgress = ''
  for (;;) {
    await page.waitForTimeout(5000)
    const observed = await page.evaluate(() => ({
      state: document.getElementById('state').textContent,
      progress: document.getElementById('progress').textContent,
      error: document.getElementById('error').textContent,
      width: document.getElementById('screen').width,
      fillsTab: (() => {
        const screen = document.getElementById('screen')
        const box = screen.getBoundingClientRect()
        return box.x===0 && box.y===0 && box.width===innerWidth && box.height===innerHeight &&
          document.elementFromPoint(0,0)===screen &&
          document.elementFromPoint(innerWidth-1,innerHeight-1)===screen &&
          !document.getElementById('vm-controls').open
      })(),
      serial: window.bootSerial.slice(-190),
      https: window.bootSerial.match(/OrbitOS guest verified HTTPS (x86_64|aarch64) 200/)?.[0],
      failure: window.bootSerial.match(/OrbitOS HTTPS check failed [^\r\n]+/)?.[0]
    }))
    if (diskError) throw new Error(diskError)
    if (observed.progress !== lastProgress || !passwordSet || /Get:|Unpacking |Setting up /.test(observed.serial)) {
      console.log(observed)
      lastProgress = observed.progress
    }
    if (observed.error || ['error','stopped'].includes(observed.state)) throw new Error('Machine failed')
    if (!passwordSet && /Set password for orbit/.test(observed.progress) && observed.width >= 640) {
      if (!observed.fillsTab) throw new Error('Linux display does not cover the tab')
      if (relayPath && !observed.https?.includes(arch === 'amd64' ? 'x86_64' : 'aarch64')) throw new Error('No guest HTTPS confirmation')
      if (!desktop) break
      await page.screenshot({path: 'orbit-setup.png'})
      await page.focus('#screen')
      const password = randomBytes(12).toString('hex')
      for (let attempt = 0; attempt < 2; attempt++) {
        await page.keyboard.type(password, {delay: 90})
        await page.keyboard.press('Enter')
        await delay(2000)
      }
      passwordSet = true
      console.log('Submitted the temporary password to the guest console')
    }
    if (desktop && /Graphical login ready for orbit/.test(observed.progress)) {
      await page.screenshot({path: 'orbit-login.png'})
      console.log('PASS · Debian graphical login ready')
      break
    }
    if (desktop && /Setup failed/.test(observed.progress)) throw new Error('Desktop setup failed')
    if (Date.now() >= deadline) throw new Error('Timed out during the OrbitOS boot check')
  }
  console.log('PASS · Debian booted to the OrbitOS password prompt with a graphical display', relayPath ? 'and guest HTTPS' : 'offline')
} finally {
  if (relay && relay.exitCode === null) relay.kill('SIGTERM')
  await browser?.close()
  if (profile) await rm(profile, {recursive:true, force:true})
  server.closeAllConnections()
  server.close()
}
