// Run after tools/standalone.mjs. Requires playwright-core and Chromium.
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

const file = pathToFileURL(resolve(process.argv[2] || 'OrbitOS.html')).href
const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH || undefined })
try {
  const page = await browser.newPage({ offline: true })
  const errors = []
  page.on('pageerror', e => errors.push(e.message.slice(0, 300)))
  page.on('request', request => {
    const url = request.url()
    if (url !== file && !/^(data|blob):/.test(url)) errors.push(`External request ${url.slice(0, 160)}`)
  })
  await page.goto(file)
  await page.waitForFunction(() => typeof window.orbit?.run === 'function', null, { timeout: 10000 })
    .catch(e => { throw Error(errors.join('\n') || e.message) })
  const result = await page.evaluate(async () => {
    const output = await Promise.race([
      window.orbit.run('linux.run', { command: 'uname -s' }),
      new Promise((_, reject) => setTimeout(() => reject(Error('Linux boot timed out')), 60000)),
    ])
    const status = await window.orbit.run('system.status', {})
    const notices = document.getElementById('orbit-notices').content.textContent
    const licenses = ['LICENSE.seabios', 'LICENSE.linux', 'LICENSE.v86'].every(s => notices.includes(s))
    return { output, status, licenses }
  })
  assert.deepEqual(errors, [])
  assert.equal(result.licenses, true, 'Missing third-party notices')
  assert.equal(result.status.linux, 'ready')
  assert.equal(result.output.trim(), 'Linux')
  console.log('Offline file:// boot and Linux command passed', result)
} finally {
  await browser.close()
}
