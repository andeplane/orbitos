// Includes the protocol checks, then exercises the real desktop and browser store.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { chromium } from 'playwright-core'
import { start } from './bridge.test.mjs'

test('an MCP edit appears in both document views and persists after disconnect', {timeout:60000}, async t => {
  const {call, link, status} = await start(t, true)
  const browser = await chromium.launch({headless:true, executablePath:process.env.BROWSER_PATH || undefined})
  try {
    const page = await browser.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const ready = () => page.waitForFunction(() => typeof window.orbit?.run === 'function', null, {timeout:18000})
    const desktop = (name,args={}) => page.evaluate(([name,args]) => window.orbit.run(name,args), [name,args])
    const paired = async expected => {
      for (let i = 0; i < 100; i++) {
        if ((await status()).connected === expected) return
        await pause(100)
      }
      assert.fail(expected ? 'Tab did not pair.' : 'Reload did not disconnect the paired tab.')
    }
    const mcp = async (name,args) => {
      const {result,error} = await call(name,args)
      assert.ifError(error)
      assert.ok(!result.isError, result.content[0].text)
      return JSON.parse(result.content[0].text)
    }

    const url = link()
    try { await page.goto(url.href) }
    catch { assert.fail('Could not load desktop from the local MCP host.') }
    await ready()
    await paired(true)
    assert.ok(!new URL(page.url()).hash, 'The launch fragment should be erased immediately.')
    assert.equal((await desktop('system.status')).storage,'IndexedDB')
    const refs = await mcp('orbit_object_backlinks',{id:'outlook'})
    assert.ok(['survey','plan'].every(id=>refs.some(object=>object.id===id)))

    const body = 'Observation moved by MCP to 22:30.'
    await mcp('orbit_object_update',{id:'outlook',body})
    for (const id of ['survey','plan']) {
      await desktop('ui.open',{id})
      await page.waitForFunction(text => document.querySelector('#view')?.innerText.includes(text), body, {timeout:5000})
    }
    await desktop('object.update',{id:'outlook',body:'Updated from the desktop.'})
    assert.equal((await mcp('orbit_object_get',{id:'outlook'})).body,'Updated from the desktop.')
    await page.reload()
    await ready()
    await paired(false)
    assert.equal((await desktop('object.get',{id:'outlook'})).body,'Updated from the desktop.')
    assert.equal((await call('orbit_object_list')).result.isError,true)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
})
