// Run `node tools/standalone.mjs [output.html]` with Node 22 or later.
// The web sources stay usable as ES modules on the server. For file://, browsers
// block importing sibling files, so give the same module graph an inline import map.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { extname, posix, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const web = resolve(root, 'web')
const output = resolve(process.argv[2] || 'OrbitOS.html')
const vendor = 'linux/vendor/'
const types = {
  '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm',
  '.bin': 'application/octet-stream', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
}

function pathFrom(parent, specifier) {
  const path = posix.join(posix.dirname(parent), specifier)
  if (path.startsWith('../') || /[:\\]/.test(path) || specifier.startsWith('/')) {
    throw Error(`Expected a local web asset in ${parent}, got ${specifier}`)
  }
  return path
}
function dataURL(path) {
  const type = types[extname(path)]
  if (!type) throw Error(`Unknown asset type: ${path}`)
  return `data:${type};base64,${readFileSync(resolve(web, path), 'base64')}`
}
function stylesheet(path) {
  return readFileSync(resolve(web, path), 'utf8')
    .replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (original, quote, src) => {
      if (/^(data:|#)/.test(src)) return original
      return `url("${dataURL(pathFrom(path, src.trim()))}")`
    })
    .replace(/<\/style/gi, '<\\/style')
}

const imports = {}
function moduleId(path) {
  const id = 'orbit/' + path
  if (Object.hasOwn(imports, id)) return id
  imports[id] = null // A module may be part of a cycle.
  // Orbit uses literal relative module specifiers. Resolve them at build time
  // since data: URLs have no directory for the browser to resolve them against.
  const source = readFileSync(resolve(web, path), 'utf8')
    .replace(/(\bfrom\s*|\bimport\s*(?:\(\s*)?)(["'])(\.\.?\/[^'"\n]+)\2/g,
      (_, prefix, quote, src) => prefix + JSON.stringify(moduleId(pathFrom(path, src))))
  imports[id] = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64')
  return id
}

// Linux consumes file URLs, including the MIME type required for streaming WASM.
// Keep the bytes available across guest restarts for the lifetime of the page.
const files = {}
for (const name of readdirSync(resolve(web, vendor)).sort()) {
  const ext = extname(name)
  if (ext === '.bin' || ext === '.wasm') {
    files[name] = [types[ext], readFileSync(resolve(web, vendor, name), 'base64')]
  }
}
for (const name of ['linux.bin', 'seabios.bin', 'vgabios.bin', 'v86.wasm', 'v86-fallback.wasm']) {
  if (!files[name]) {
    const hint = name.endsWith('.bin') ? ' Run python3 tools/fetch-preview.py from the repository root first.' : ''
    throw Error(`Missing Linux boot asset: ${name}.${hint}`)
  }
}
function installAssets(files) {
  const urls = {}
  for (const [name, [type, base64]] of Object.entries(files)) {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    urls[name] = URL.createObjectURL(new Blob([bytes], { type }))
  }
  globalThis.ORBIT_ASSETS = Object.freeze(urls)
}

const notices = [
  ...readdirSync(root).filter(name => /^(LICENSE|NOTICE|COPYING|THIRD[_-]PARTY)\b/i.test(name)),
  ...readdirSync(web, { recursive: true })
    .filter(path => /^(LICENSE|NOTICE|COPYING|OFL|SOURCES?|README|THIRD[_-]PARTY)\b/i.test(path.split(sep).at(-1)))
    .map(path => 'web/' + path.split(sep).join('/')),
].sort().map(path => `${path}\n\n${readFileSync(resolve(root, path), 'utf8')}`).join('\n\n')

const entry = moduleId('app.mjs')
const inlineJSON = obj => JSON.stringify(obj).replaceAll('<', '\\u003c')
const bootstrap = `<template id="orbit-notices"><pre>${notices.replaceAll('&', '&amp;').replaceAll('<', '&lt;')}</pre></template>
<script type="importmap">${inlineJSON({ imports })}</script>
<script>(${installAssets})(${inlineJSON(files)})</script>
<script type="module">import ${JSON.stringify(entry)}</script>`

const moduleTag = /<script\b[^>]*\bsrc=["'](?:\.\/)?app\.mjs["'][^>]*>\s*<\/script>/i
const index = readFileSync(resolve(web, 'index.html'), 'utf8')
if (!moduleTag.test(index) || !/<\/head>/i.test(index)) throw Error('Expected a head and app.mjs in web/index.html')
const html = index
  .replace(/<link\b[^>]*\bhref=(["'])([^"']+)\1[^>]*>/gi, (tag, quote, src) => {
    if (src.startsWith('data:')) return tag
    const path = pathFrom('index.html', src)
    if (extname(path) === '.css') return `<style>${stylesheet(path)}</style>`
    return tag.replace(src, dataURL(path))
  })
  .replace(moduleTag, '')
  .replace(/<\/head>/i, () => bootstrap + '\n</head>')
writeFileSync(output, html)
console.log(`Wrote ${output} (${Buffer.byteLength(html)} bytes, ${Object.keys(imports).length} modules)`)
