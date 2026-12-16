#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { start } from './server.mjs'

const args = process.argv.slice(2)
if (args.length > 1 || args.some(a => a !== '--no-open')) {
  console.log('Usage: orbitos-connect [--no-open]\nRun on the computer that will open OrbitOS. Press Ctrl+C to stop sharing.')
  process.exit(args.length === 1 && ['--help','-h'].includes(args[0]) ? 0 : 1)
}

const helper = await start()
console.log('OrbitOS • Web access through this computer')
console.log('Open in desktop Chrome on this computer: ' + helper.url)
console.log('Allow local network access if prompted. Press Ctrl+C to disconnect.')
for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(name, () => helper.close())

if (!args.length) {
  const [app, ...flags] = process.platform === 'darwin' ? ['open', '-a', 'Google Chrome']
    : process.platform === 'win32' ? ['rundll32.exe','url.dll,FileProtocolHandler'] : ['xdg-open']
  const child = spawn(app, [...flags, helper.url], {stdio: 'ignore', windowsHide: true})
  child.once('close', code => {
    if (code !== 0) console.log('Copy the local link above into Chrome to open OrbitOS.')
  })
  child.once('error', () => {})
  child.unref()
}
