#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { options } from './mounts.mjs'
import { start } from './server.mjs'

const args = process.argv.slice(2)
if (args.length===1 && ['--help','-h'].includes(args[0])) {
  console.log('Usage: orbitos-connect [--no-open] [--mount [name=]folder] [--mount-rw [name=]folder]')
  console.log('Repeat --mount for read-only shares. --mount-rw lets apps and agents change files on this computer.')
  console.log('Example: npx orbitos-connect --mount docs=./reference --mount-rw project=./src')
  console.log('Use Python 3 on macOS or Linux for sharing. Press Ctrl+C to disconnect.')
  process.exit(0)
}

let config, helper
try {
  config = options(args)
  helper = await start(config)
} catch(error) {
  console.error('OrbitOS: '+error.message)
  process.exit(1)
}
if (config.mounts.length) {
  console.log('Linux apps and agents in this session can access the selected folders. Keep the local link private.')
  for (const m of config.mounts)
    console.log((m.writable?'Read and write':'Read only')+'  '+JSON.stringify(m.path)+' → /mnt/host/'+m.name)
}
console.log('OrbitOS • Web access through this computer')
console.log('Open in desktop Chrome on this computer: ' + helper.url)
console.log('Allow local network access if prompted. Press Ctrl+C to disconnect.')
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => helper.close())

if (!config.noOpen) {
  const [app, ...flags] = process.platform === 'darwin' ? ['open', '-a', 'Google Chrome']
    : process.platform === 'win32' ? ['rundll32.exe','url.dll,FileProtocolHandler'] : ['xdg-open']
  const child = spawn(app, [...flags, helper.url], {stdio: 'ignore', windowsHide: true})
  child.once('close', code => {
    if (code !== 0) console.log('Copy the local link above into Chrome to open OrbitOS.')
  })
  child.once('error', () => {})
  child.unref()
}
