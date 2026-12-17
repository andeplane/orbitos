import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ScreenView } from './screen.js'
import { fitGuestDisplay } from '../pages/fullscreen.js'

// Tiny shared buffers use the same mode words as Tidemark 0.1.1. A fake
// animation clock lets us check uploads without loading a VM or browser.
function fixture(t) {
  let frame, inert = false
  globalThis.requestAnimationFrame = callback => { frame = callback; return 1 }
  globalThis.cancelAnimationFrame = () => { frame = null }
  globalThis.ImageData = class {
    constructor(width, height) {
      this.width = width
      this.height = height
      this.data = new Uint8ClampedArray(width * height * 4)
    }
  }
  const memory = {buffer:new SharedArrayBuffer(1024)}
  const guest = {buffer:new SharedArrayBuffer(1024)}
  const words = new Uint32Array(memory.buffer, 0, 17)
  // 4 x 3, 4 bytes of padding per line, backed by guest RAM.
  words.set([0, 1, 4, 3, 20, 128, 32, 1])
  words[16] = 1
  const pixels = new Uint8Array(guest.buffer, 128)
  const uploads = []
  const context = {
    putImageData(image, x, y, ...rect) { uploads.push({rect, data:[...image.data]}) },
    fillRect() { uploads.push('blank') },
    drawImage(picture) { uploads.push(picture) }
  }
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument:{hidden:false}, style:{}, getContext:()=>context,
    closest:()=>inert, toBlob:callback=>callback('png')
  })
  const view = new ScreenView(()=>({memory, guest, at:0}))
  t.after(()=>{
    view.detach()
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
    delete globalThis.ImageData
  })
  view.attach(canvas)
  const origin = performance.now() + 1000
  const tick = elapsed => frame(origin + elapsed)
  tick(0)
  return {canvas, view, words, pixels, memory, uploads, tick,
    cover:value=>{inert=value}, pending:()=>!!frame}
}

test('unchanged BGRX, padding and spare bytes never upload, edits use one dirty rectangle', t=>{
  const {uploads, tick, pixels, canvas, words, view} = fixture(t)
  assert.equal(uploads.length, 1)
  assert.deepEqual(uploads[0].rect, [0, 0, 4, 3])
  assert.deepEqual(uploads[0].data.slice(0, 4), [0, 0, 0, 255])
  pixels[3] = pixels[16] = 254
  tick(34)
  pixels.set([1, 2, 3], 28)
  words[7] = 0
  words[8] = words[13] = 1
  tick(50)
  assert.equal(view.absolutePointer, false)
  assert.equal(canvas.style.cursor, 'none')
  assert.equal(uploads.length, 1)
  tick(68)
  assert.deepEqual(uploads[1].rect, [2, 1, 1, 1])
  assert.deepEqual(uploads[1].data.slice(24, 28), [3, 2, 1, 255])
  pixels[12] = pixels[44] = 77
  tick(102)
  assert.deepEqual(uploads[2].rect, [1, 0, 3, 3])
})

test('handoff, hidden displays, blanking, context restoration and detach', async t=>{
  const {view, canvas, pixels, words, tick, uploads, cover, pending} = fixture(t)
  cover(true)
  pixels[0] = 1
  tick(150)
  assert.equal(uploads.length, 1)
  tick(200)
  assert.equal(uploads.length, 2)
  cover(false)
  pixels[0] = 2
  canvas.hidden = true
  tick(240)
  canvas.hidden = false
  canvas.ownerDocument.hidden = true
  tick(280)
  assert.equal(uploads.length, 2)
  canvas.ownerDocument.hidden = false
  tick(320)
  assert.equal(uploads[2].data[2], 2)
  canvas.dispatchEvent(new Event('contextrestored'))
  tick(321)
  assert.deepEqual(uploads[3].rect, [0, 0, 4, 3])
  words[1] = 0
  tick(380)
  tick(420)
  words[1] = 1
  tick(460)
  assert.equal(uploads[4], 'blank')
  assert.deepEqual(uploads[5].rect, [0, 0, 4, 3])
  assert.equal(await view.screenshot(), 'png')
  view.detach()
  assert.equal(pending(), false)
  await assert.rejects(view.screenshot(), /not shown/)
})

test('mode changes support VRAM, RGB555/565, unaligned BGR and VirGL', t=>{
  const {memory, view, tick, words, uploads} = fixture(t)
  words[16] = 0
  words.set([1, 1, 4, 129, 16], 2)
  const data = new Uint8Array(memory.buffer, 129)
  data.set([0xe0, 0x07])
  tick(40)
  assert.deepEqual(uploads.at(-1).data, [0, 255, 0, 255])
  words[6] = 15
  data.set([0x00, 0x7c])
  tick(80)
  assert.deepEqual(uploads.at(-1).data, [255, 0, 0, 255])
  words[6] = 24
  data.set([5, 4, 3])
  tick(120)
  assert.deepEqual(uploads.at(-1).data, [3, 4, 5, 255])
  words[6] = 32
  data[0] = 6
  tick(160)
  assert.deepEqual(uploads.at(-1).data, [3, 4, 6, 255])
  const picture = {width:1, height:1}
  words[14] = 1
  view.show(picture)
  tick(200)
  tick(240)
  assert.deepEqual(uploads.slice(5), [picture])
  words[14] = 0
  tick(280)
  assert.deepEqual(uploads.at(-1).data, [3, 4, 6, 255])
})

test('display requests cap actual guest size, debounce and skip duplicate modes', t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  let notify
  globalThis.ResizeObserver = class {
    constructor(callback) { notify = callback }
    observe() {}
    disconnect() { notify = null }
  }
  t.after(()=>{delete globalThis.ResizeObserver})
  const viewport = {clientWidth:2880, clientHeight:1800}
  const sizes = []
  const detach = fitGuestDisplay({parentElement:viewport}, {requestScreenSize:(...size)=>sizes.push(size)})
  notify()
  t.mock.timers.tick(200)
  assert.deepEqual(sizes, [[1440, 900]])
  viewport.clientWidth = 1280
  notify()
  viewport.clientHeight = 720
  notify()
  t.mock.timers.tick(200)
  assert.deepEqual(sizes, [[1440, 900], [1280, 720]])
  viewport.clientWidth = 1024
  notify()
  detach()
  t.mock.timers.tick(200)
  assert.equal(notify, null)
  assert.equal(sizes.length, 2)
})
