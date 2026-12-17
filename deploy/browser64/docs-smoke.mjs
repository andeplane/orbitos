// Run after deploy/pages/build.py --launcher-only. Render generated files at
// the Pages project prefix without contacting GitHub or following external URLs.
import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'

const site = new URL('../../site/',import.meta.url)
const base = 'https://example.test/orbitos/'
const guides = ['','start','run','browser','objects','agents','docker','vmware']
const locations = guides.map(slug=>base+'docs/'+(slug ? slug+'/' : ''))
const proof = process.env.ORBIT_PROOF
if (proof) await mkdir(proof,{recursive:true})
const browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'})
try {
  const page = await browser.newPage({serviceWorkers:'block',reducedMotion:'reduce'})
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',async route=>{
    const url = route.request().url().split('?')[0]
    const file = url.slice(base.length)+(url.endsWith('/') ? 'index.html' : '')
    if (url.startsWith(base) && /^(?:[\w-]+\/)*[\w-]+\.(html|css|js|svg|webp|png)$/.test(file)) {
      try { return await route.fulfill({path:fileURLToPath(new URL(file,site))}) }
      catch { /* Missing assets fail the check below. */ }
    }
    errors.push('Unexpected or missing asset '+url)
    await route.abort()
  })

  const articles = new Map()
  for (const [index,url] of locations.entries()) {
    const slug = guides[index] || 'index'
    await page.setViewportSize({width:1360,height:900})
    await page.goto(url)
    const info = await page.evaluate(()=>({
      title:document.querySelector('article h1')?.textContent.trim(),
      launch:document.querySelector('a.launch')?.href,
      current:document.querySelector('.sidebar a[aria-current=page]')?.href,
      sidebar:[...document.querySelectorAll('.sidebar a')].map(a=>a.href),
      sections:[...document.querySelectorAll('article h2[id]')].map(h=>h.id),
      outline:[...document.querySelectorAll('.outline a')].map(a=>decodeURIComponent(a.hash.slice(1))),
      ids:[...document.querySelectorAll('[id]')].map(element=>element.id),
      links:[...document.links].filter(a=>a.origin===location.origin).map(a=>a.href)
    }))
    assert.ok(info.title,slug+' missing title')
    assert.equal(info.launch,base)
    assert.equal(info.current,url)
    assert.deepEqual(info.sidebar.sort(),[...locations].sort())
    assert.ok(info.sections.length>0)
    assert.deepEqual(info.outline,info.sections)
    articles.set(url,info)
    for (const [suffix,width,height] of [['',1360,900],['-mobile',390,844]]) {
      await page.setViewportSize({width,height})
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),slug+suffix+' overflow')
      if (proof) await page.screenshot({path:join(proof,'docs-'+slug+suffix+'.png'),animations:'disabled'})
    }
  }
  for (const [from,{links}] of articles) {
    for (const link of links) {
      const target = new URL(link)
      const id = decodeURIComponent(target.hash.slice(1))
      target.hash = ''
      if (target.href===base || target.href===base+'notices.html') continue
      const article = articles.get(target.href.replace(/index\.html$/,''))
      assert.ok(article && (!id || article.ids.includes(id)),from+' links to missing '+link)
    }
  }
  await page.locator('.menu summary').click()
  await page.locator('.menu nav').getByRole('link',{name:'Get started'}).click()
  await page.waitForURL(base+'docs/start/')
  assert.equal(await page.locator('article h1').isVisible(),true)
  assert.deepEqual(errors,[])
  console.log('PASS eight generated guides, desktop and mobile layouts, navigation and section links')
} finally {
  await browser.close()
}
