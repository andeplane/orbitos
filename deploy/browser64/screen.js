/*
 * OrbitOS adaptation of @tidemarksh/sdk 0.1.1, packages/io/display/src/view.js.
 * Changes: pace framebuffer reads, compare source pixels, upload dirty rectangles
 * and invalidate cached content on mode, canvas or context changes.
 *
 * MIT License
 *
 * Copyright 2026 The Tidemark Authors
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
 * documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
 * persons to whom the Software is furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
 * Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
 * WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
 * COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
 * OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

const littleEndian = new Uint8Array(Uint32Array.of(1).buffer)[0] === 1

// Decode legacy 15/16-bit modes and unaligned or 24-bit BGR rows.
function readPixel(data, offset, bpp) {
  const value = data.getUint16(offset, true)
  if (bpp >= 24) return value | (data.getUint8(offset + 2) << 16)
  const green = bpp === 16 ? 63 : 31
  const r = Math.round(((value >> (bpp - 5)) & 31) * 255 / 31)
  const g = Math.round(((value >> 5) & green) * 255 / green)
  const b = Math.round((value & 31) * 255 / 31)
  return (r << 16) | (g << 8) | b
}

// Compare eight BGRX pixels per branch, ignoring the unused high bytes.
function same8(source, s, previous, i) {
  return (((source[s] ^ previous[i]) | (source[s+1] ^ previous[i+1]) |
           (source[s+2] ^ previous[i+2]) | (source[s+3] ^ previous[i+3]) |
           (source[s+4] ^ previous[i+4]) | (source[s+5] ^ previous[i+5]) |
           (source[s+6] ^ previous[i+6]) | (source[s+7] ^ previous[i+7])) & 0xffffff) === 0
}

class Framebuffer {
  constructor(width, height) {
    this.image = new ImageData(width, height)
    this.rgba = new Uint32Array(this.image.data.buffer)
    // Keep a private copy so no guest damage flag or frame counter is needed.
    this.previous = new Uint32Array(width * height)
    this.firstPaint = true
  }

  paint(context, buffer, first, stride, bpp) {
    const {image, previous, rgba} = this
    const {width, height} = image
    // The desktop uses aligned BGRX. For legacy modes decode one row at a
    // time into the same format before scanning, skipping line padding.
    const packed = littleEndian && bpp === 32 && (first | stride) % 4 === 0
    const step = Math.ceil(bpp / 8)
    const length = (height - 1) * stride + width * step
    const pitch = packed ? stride / 4 : 0
    const source = packed ? new Uint32Array(buffer, first, length / 4) : new Uint32Array(width)
    const legacy = packed ? null : new DataView(buffer, first, length)
    let left = width, right = 0, top = height, bottom = 0
    for (let y = 0; y < height; y++) {
      const row = y * width, src = y * pitch
      if (legacy) {
        for (let x = 0, s = y * stride; x < width; x++, s += step) source[x] = readPixel(legacy, s, bpp)
      }
      // Skip unchanged spans from either side. Most frames change only a
      // few pixels, and large updates can convert without per-pixel branches.
      let start = 0, end = width
      if (!this.firstPaint) {
        while (start + 8 <= width && same8(source, src+start, previous, row+start)) start += 8
        while (start < width && (source[src+start] & 0xffffff) === previous[row+start]) start++
        if (start === width) continue
        while (end - 8 > start && same8(source, src+end-8, previous, row+end-8)) end -= 8
        while (end > start+1 && (source[src+end-1] & 0xffffff) === previous[row+end-1]) end--
      }
      for (let x = start; x < end; x++) {
        const rgb = source[src+x] & 0xffffff
        previous[row+x] = rgb
        rgba[row+x] = littleEndian
          ? 0xff000000 | ((rgb & 255) << 16) | (rgb & 0xff00) | (rgb >>> 16)
          : (rgb << 8) | 255
      }
      if (top === height) top = y
      bottom = y
      left = Math.min(left, start)
      right = Math.max(right, end)
    }
    this.firstPaint = false
    if (top < height) context.putImageData(image, 0, 0, left, top, right - left, bottom - top + 1)
  }
}

export class ScreenView {
  constructor(source) {
    this.source = source
  }

  invalidate = () => {
    this.buffer = undefined
    this.pictureShown = undefined
    this.blank = false
    this.lastPaint = -Infinity
  }

  attach(canvas) {
    this.detach()
    this.canvas = canvas
    this.context = canvas.getContext('2d')
    this.cursorKey = null
    canvas.addEventListener('contextrestored', this.invalidate)
    this.draw(performance.now())
  }

  detach() {
    if (this.canvas) {
      cancelAnimationFrame(this.frame)
      this.canvas.removeEventListener('contextrestored', this.invalidate)
      this.canvas = this.context = undefined
    }
    this.invalidate()
  }

  show(picture) {
    this.picture?.close()
    this.picture = picture
  }

  get absolutePointer() {
    const s = this.source()
    return !s || new Uint32Array(s.memory.buffer, s.at, 8)[7] !== 0
  }

  screenshot() {
    return new Promise((resolve, reject) => {
      if (!this.canvas) return reject(new Error('the screen is not shown'))
      this.canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('no picture')), 'image/png')
    })
  }

  draw = now => {
    const {canvas, context} = this
    if (!canvas) return
    this.frame = requestAnimationFrame(this.draw)
    if (!context || canvas.hidden || canvas.ownerDocument.hidden) return
    const source = this.source()
    if (!source) return
    const {memory, at} = source
    const words = new Uint32Array(memory.buffer, at, 17)
    this.showCursor(memory, words)

    // Keep keyboard, pointer and cursor events at native speed. Behind the
    // startup screen the handoff check still needs a recent image to sample.
    const interval = canvas.closest('[inert]') ? 200 : 1000 / 30
    if (now - this.lastPaint < interval - 1) return
    this.lastPaint = now

    const [, on, width, height, stride, low, bpp] = words
    if (on && words[14]) {
      const picture = this.picture
      if (!picture || picture === this.pictureShown) return
      this.buffer = undefined
      this.blank = false
      if (canvas.width !== picture.width) canvas.width = picture.width
      if (canvas.height !== picture.height) canvas.height = picture.height
      context.drawImage(picture, 0, 0)
      this.pictureShown = picture
      return
    }
    this.pictureShown = undefined
    if (!on || !width || !height) {
      if (!this.blank) {
        context.fillStyle = '#000'
        context.fillRect(0, 0, canvas.width, canvas.height)
        this.blank = true
        this.buffer = undefined
      }
      return
    }

    // The guest can switch modes while these shared words are being read.
    // Ignore a transient incomplete descriptor and sample again next frame.
    const first = low + words[15] * 2 ** 32
    const pixels = words[16] ? source.guest.buffer : memory.buffer
    const row = width * Math.ceil(bpp / 8)
    if (![15, 16, 24, 32].includes(bpp) || row > stride ||
        first + (height - 1) * stride + row > pixels.byteLength) return
    this.blank = false
    if (!this.buffer || canvas.width !== width || canvas.height !== height) {
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      this.buffer = new Framebuffer(width, height)
    }
    this.buffer.paint(context, pixels, first, stride, bpp)
  }

  // The CSS cursor moves with the host pointer. Only its shape, visibility
  // or hotspot requires a new image, independently of framebuffer changes.
  showCursor(memory, words) {
    const [shape, visible, hotX, hotY, image, own] = words.subarray(8, 14)
    const key = !own || !shape ? '' : !visible ? 'none' : [shape, hotX, hotY].join(':')
    if (key === this.cursorKey) return
    const {canvas} = this
    if (key === '' || key === 'none') {
      canvas.style.cursor = key
    } else {
      const side = 64
      if (image + side * side * 4 > memory.buffer.byteLength) return
      const src = new Uint8Array(memory.buffer, image, side * side * 4)
      const pixels = new ImageData(side, side)
      for (let i = 0; i < src.length; i += 4) {
        pixels.data[i] = src[i + 2]
        pixels.data[i + 1] = src[i + 1]
        pixels.data[i + 2] = src[i]
        pixels.data[i + 3] = src[i + 3]
      }
      const drawn = canvas.ownerDocument.createElement('canvas')
      drawn.width = drawn.height = side
      drawn.getContext('2d').putImageData(pixels, 0, 0)
      canvas.style.cursor = 'url(' + drawn.toDataURL() + ') ' + Math.min(hotX, 63) + ' ' + Math.min(hotY, 63) + ', default'
    }
    this.cursorKey = key
  }
}
