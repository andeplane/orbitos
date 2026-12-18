// In deploy/browser64 with npm ci, run CHROME=/path/to/chrome node screen.bench.mjs.
// Pass an optional earlier screen.js to compare both in one browser. This times
// the host's synchronous scan and canvas submission, not the guest CPU or GPU.
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const scripts = {'current.js':await readFile(new URL('screen.js', import.meta.url))}
if (process.argv[2]) scripts['before.js'] = await readFile(process.argv[2])
const browser = await chromium.launch(process.env.CHROME ? {executablePath:process.env.CHROME} : {channel:'chrome'})
try {
  const page = await browser.newPage({viewport:{width:1440,height:900}})
  await page.route('**/*', route => {
    const path = new URL(route.request().url()).pathname.slice(1)
    if (Object.hasOwn(scripts, path)) return route.fulfill({contentType:'text/javascript',body:scripts[path]})
    return route.fulfill({contentType:'text/html',body:'<!doctype html><body></body>',headers:{
      'Cross-Origin-Opener-Policy':'same-origin','Cross-Origin-Embedder-Policy':'require-corp'
    }})
  })
  await page.goto('http://127.0.0.1/')
  const bench = (width,height) => page.evaluate(async ({files,width,height}) => {
    const memory = new WebAssembly.Memory({initial:1,maximum:65536,shared:true})
    const pages = Math.ceil(width * height * Uint32Array.BYTES_PER_ELEMENT / 65536)
    const guest = new WebAssembly.Memory({initial:pages,maximum:65536,shared:true})
    const pixels = new Uint32Array(guest.buffer, 0, width * height)
    new Uint32Array(memory.buffer).set([0,1,width,height,width*4,0,32,1,0,0,0,0,0,0,0,0,1])
    const source = {memory,guest,at:0}
    // Drive the real renderer with a synthetic clock. Ignore display refresh
    // and keep the workload identical even when the worker is busy.
    window.requestAnimationFrame = () => 0
    const views = {}
    for (const file of files) {
      const {ScreenView} = await import('./' + file)
      views[file] = new ScreenView(() => source)
    }
    const results = []
    for (const [name,w,h] of [['idle',0,0],['caret',2,18],['panel',960,520],['full',width,height]]) {
      const samples = Object.fromEntries(files.map(file => [file,[]]))
      const start = Math.floor((height-h)/2)*width + Math.floor((width-w)/2)
      for (let pass=0; pass<4; pass++) {
        for (const file of files.reverse()) {
          const canvas = document.createElement('canvas')
          document.body.replaceChildren(canvas)
          const view = views[file]
          pixels.fill(0xff152841)
          view.attach(canvas)
          const origin = performance.now()
          for (let i=1; i<=40; i++) {
            const color = i%2 ? 0xff3264c8 : 0xff172638
            for (let y=0, index=start; y<h; y++,index+=width) pixels.fill(color,index,index+w)
            const before = performance.now()
            view.draw(origin + i*40)
            if (i>10) samples[file].push(performance.now()-before)
          }
          const [r,g,b,a] = canvas.getContext('2d').getImageData(width/2,height/2,1,1).data
          if (a!==255 || ((r<<16)|(g<<8)|b) !== (w ? 0x172638 : 0x152841)) throw Error('Incorrect pixel in '+name)
          view.detach()
        }
      }
      for (const [file,ms] of Object.entries(samples)) {
        ms.sort((a,b) => a-b)
        const mid = ms.length / 2
        results.push({name,file,frames:ms.length,medianMs:(ms[mid-1]+ms[mid])/2,p95Ms:ms[Math.ceil(ms.length*.95)-1]})
      }
    }
    return results
  },{files:Object.keys(scripts),width,height})
  for (const [width,height] of [[1200,750],[1440,900],[1920,1200],[2560,1600]]) {
    const results = await bench(width,height)
    console.log(`Chrome ${browser.version()} • ${width} × ${height} • host milliseconds per frame`)
    console.table(results.map(row => ({...row,medianMs:row.medianMs.toFixed(3),p95Ms:row.p95Ms.toFixed(3)})))
  }
} finally {
  await browser.close()
}
