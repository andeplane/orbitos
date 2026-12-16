import { V86 } from './vendor/libv86.mjs'

// Data crosses the in-memory virtio-9p share. The serial console carries
// only job numbers and completion events. JSON never becomes shell source.
const init = String.raw`#!/bin/sh
set -e
hostname orbit
mkdir -p /mnt/orbit
ln -s /mnt/orbit /orbit
cat > /bin/orbit <<'CLI'
#!/bin/sh
case "$1" in
  ''|-h|--help) echo "Usage: orbit COMMAND [JSON]"; exit 0 ;;
esac
req=/mnt/.request-$$
res=/mnt/.response-$$
trap 'rm -f "$req" "$res"' EXIT
printf '%s\n%s\n' "$1" "$2" > "$req" || exit 1
printf '\nORBIT_REQUEST %s\n' "$$" > /dev/ttyS0
while [ ! -f "$res" ]; do usleep 20000; done
{
  IFS= read -r code
  cat
} < "$res"
exit "$code"
CLI
chmod +x /bin/orbit
cd /orbit
set +e
printf '\nORBIT_READY\n'
while IFS= read -r n; do
  case "$n" in ''|*[!0-9]*) continue ;; esac
  (ulimit -f 4096; exec /bin/sh /mnt/.command) </dev/null >/mnt/.output 2>&1
  code=$?
  if [ -s /tmp/.orbit-pwd ]; then cd "$(cat /tmp/.orbit-pwd)" 2>/dev/null || cd /orbit; fi
  printf '\nORBIT_DONE %s %s\n' "$n" "$code"
done
`

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const maxSize = 2 * 1024 * 1024

async function bytes(name) {
  const url = globalThis.ORBIT_ASSETS?.[name] ?? new URL('./vendor/' + name, import.meta.url).href
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Cannot load Linux asset ${name} (HTTP ${response.status})`)
  return response.arrayBuffer()
}

function checkPath(path) {
  if (typeof path !== 'string' || !/^\/orbit\/[^/\0-\x1f]+$/u.test(path) ||
      /^\/orbit\/\.{1,2}$/.test(path) || encoder.encode(path.slice(7)).length > 255) {
    throw new Error('Use a filename directly under /orbit/')
  }
  return path
}

export async function boot({ onStatus, onOutput, onRequest, timeoutMs = 30000 } = {}) {
  onStatus?.('Loading Linux')
  const [bios, vga, kernel, cpu] = await Promise.all(
    ['seabios.bin', 'vgabios.bin', 'linux.bin', 'v86.wasm'].map(bytes)
  )
  let wasm
  try {
    wasm = await WebAssembly.compile(cpu)
  } catch (error) {
    if (!(error instanceof WebAssembly.CompileError)) throw error
    wasm = await WebAssembly.compile(await bytes('v86-fallback.wasm'))
  }
  onStatus?.('Booting Linux')
  const vm = new V86({
    wasm_fn: async imports => (await WebAssembly.instantiate(wasm, imports)).exports,
    bios: { buffer: bios }, vga_bios: { buffer: vga }, bzimage: { buffer: kernel },
    cmdline: 'tsc=reliable random.trust_cpu=on',
    filesystem: {}, memory_size: 128 * 1024 * 1024, autostart: true,
    disable_keyboard: true, disable_mouse: true, disable_speaker: true,
  })

  let stopped, job, seq = 0, inRequest = 0
  let tail = Promise.resolve()
  function check() {
    if (stopped) throw stopped
  }
  function stop(reason = new Error('Linux has stopped')) {
    if (stopped) return
    stopped = reason
    clearTimeout(bootTimer)
    clearTimeout(job?.timer)
    job?.reject(reason)
    failBoot(reason)
    onStatus?.('Stopped')
    return vm.destroy()
  }

  // v86.create_file always allocates a fresh inode. On repeated writes,
  // update the existing inode so an open guest file sees the new contents.
  async function write(path, text) {
    check()
    const data = encoder.encode(text)
    if (data.byteLength > maxSize) throw new Error('Linux transfer exceeds 2 MiB')
    const fs = vm.fs9p
    const { id } = fs.SearchPath(path)
    if (id === -1) {
      await vm.create_file(path, data)
    } else {
      if ((fs.GetInode(id).mode & 0xf000) !== 0x8000) throw new Error('Expected a regular file')
      await fs.ChangeSize(id, data.length)
      await fs.Write(id, 0, data.length, data)
    }
  }
  async function read(path) {
    check()
    const fs = vm.fs9p
    const { id } = fs.SearchPath(path)
    if (id === -1) throw new Error(`Missing Linux file: ${path}`)
    const inode = fs.GetInode(id)
    if ((inode.mode & 0xf000) !== 0x8000) throw new Error('Expected a regular file')
    if (inode.size > maxSize) throw new Error('Linux transfer exceeds 2 MiB')
    return decoder.decode(await vm.read_file(path))
  }

  async function request(pid) {
    inRequest++
    let reply
    try {
      const input = await read('/.request-' + pid)
      const newline = input.indexOf('\n')
      const name = input.slice(0, newline)
      if (!/^[a-z][a-z0-9._-]*$/i.test(name)) throw new Error('Invalid command name')
      const args = JSON.parse(input.slice(newline + 1).trim() || '{}')
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Expected a JSON object')
      if (!onRequest) throw new Error('Orbit is disconnected')
      const result = await onRequest({ name, args })
      reply = '0\n' + JSON.stringify(result ?? null) + '\n'
      if (encoder.encode(reply).length > maxSize) throw new Error('Reply exceeds 2 MiB')
    } catch (error) {
      reply = '1\n' + JSON.stringify({ error: String(error.message || error).slice(0, 2048) }) + '\n'
    } finally {
      inRequest--
    }
    if (!stopped) await write('/.response-' + pid, reply)
  }

  async function finish(n, code) {
    if (!job || job.n !== n) return
    const done = job
    job = undefined
    clearTimeout(done.timer)
    try {
      const output = await read('/.output')
      if (code) {
        throw Object.assign(new Error(output.trim() || `Linux exited with status ${code}`), { code, output })
      }
      done.resolve(output)
    } catch (error) {
      done.reject(error)
    }
  }

  function run(command) {
    if (inRequest) return Promise.reject(new Error('Cannot run another shell command from orbit'))
    const pending = tail.then(async () => {
      check()
      if (typeof command !== 'string' || command.includes('\0')) throw new Error('Invalid shell command')
      await write('/.command', "trap 'pwd > /tmp/.orbit-pwd' EXIT\n" + command + '\n')
      check()
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => stop(new Error('Linux command timed out. Restart the VM.')), timeoutMs)
        job = { n: ++seq, resolve, reject, timer }
        vm.serial0_send(seq + '\n')
      })
    })
    tail = pending.catch(() => {})
    return pending
  }

  let ready, failBoot, initSent = false, line = ''
  const booted = new Promise((resolve, reject) => {
    ready = resolve
    failBoot = reject
  })
  const bootTimer = setTimeout(() => stop(new Error('Linux boot timed out')), 45000)
  vm.add_listener('serial0-output-byte', byte => {
    if (stopped || byte === 13) return
    if (byte !== 10) {
      if (line.length < 2048) line += String.fromCharCode(byte)
      if (!initSent && line.endsWith('~% ')) {
        initSent = true
        write('/.init', init).then(() => vm.serial0_send('stty -echo; exec /bin/sh /mnt/.init\n')).catch(stop)
      }
      return
    }
    const message = line
    line = ''
    const req = /^ORBIT_REQUEST (\d+)$/.exec(message)
    const done = /^ORBIT_DONE (\d+) (\d+)$/.exec(message)
    if (message === 'ORBIT_READY') {
      clearTimeout(bootTimer)
      onStatus?.('Ready')
      ready()
    } else if (req) {
      request(req[1]).catch(stop)
    } else if (done) {
      finish(Number(done[1]), Number(done[2]))
    } else if (message && !message.includes('exec /bin/sh /mnt/.init')) {
      onOutput?.(message + '\n')
    }
  })
  await booted
  return {
    run, stop: () => stop(),
    writeFile: async (path, text) => write(checkPath(path), text),
    readFile: async path => read(checkPath(path)),
  }
}
