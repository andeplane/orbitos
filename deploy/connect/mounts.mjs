import {spawn, spawnSync} from 'node:child_process'
import {Duplex, Transform} from 'node:stream'
import {fileURLToPath} from 'node:url'
import {basename, parse, relative, sep} from 'node:path'
import {realpathSync, statSync} from 'node:fs'
import {homedir} from 'node:os'

const worker = ['-I','-u',fileURLToPath(new URL('./hostfs.py',import.meta.url))]
const alias = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/
const inside = (a,b) => {
  const path = relative(a,b)
  return path !== '..' && !path.startsWith('..'+sep)
}

export function options(args) {
  const mounts = []
  let noOpen = false, write = false
  for (let i=0; i<args.length; i++) {
    const arg = args[i]
    if (arg==='--no-open') { noOpen=true; continue }
    if (arg==='--write') { write=true; continue }
    if (arg!=='--mount' && arg!=='--mount-rw') throw Error('Unknown option. See orbitos-connect --help.')
    const spec = args[++i]
    if (!spec || spec.startsWith('-')) throw Error('Supply a directory after '+arg+'.')
    if (mounts.length>=16) throw Error('Share at most 16 folders.')
    const at = spec.indexOf('=')
    const source = at<0 ? spec : spec.slice(at+1)
    if (!source) throw Error('A mount needs a source folder.')
    const path = realpathSync.native(source)
    const name = at<0 ? basename(path) : spec.slice(0,at)
    if (!alias.test(name) || name.endsWith('.'))
      throw Error('Use --mount name=path with a short name containing letters, numbers, dots, dashes or underscores.')
    const st = statSync(path,{bigint:true})
    if (!st.isDirectory() || path===parse(path).root || inside(path,realpathSync.native(homedir())))
      throw Error('Choose a project folder, not a drive or home directory.')
    if (mounts.some(m=>m.name.toLowerCase()===name.toLowerCase()))
      throw Error('Duplicate mount name. Use --mount name=path to choose unique names.')
    if (mounts.some(m=>inside(m.path,path)||inside(path,m.path)))
      throw Error('Choose separate folders. Overlapping mounts can mix access permissions.')
    mounts.push({name,path,writable:arg==='--mount-rw',dev:String(st.dev),ino:String(st.ino)})
  }
  if (write) {
    if (mounts.length!==1) throw Error('Use --mount-rw for each writable folder when sharing multiple folders.')
    mounts[0].writable = true
  }
  return {noOpen,mounts}
}

// Run one isolated, descriptor-relative file handler per virtual TCP connection.
// The configuration is the first line on stdin, never taken from the network.
export function shareFolders(mounts) {
  if (!mounts.length) return
  if (!['darwin','linux'].includes(process.platform)) throw Error('Folder sharing requires macOS or Linux.')
  const input = JSON.stringify({mounts})+'\n'
  const check = spawnSync('python3',worker,{input,encoding:'utf8',timeout:5000})
  if (check.error?.code==='ENOENT') throw Error('Install Python 3 to share folders.')
  if (check.status!==0 || check.stdout.trim()!=='{}')
    throw Error('Cannot share these folders. Check permissions and use separate, non-sensitive project directories.')
  let active = 0, launches = []
  return () => {
    const now = performance.now()
    launches = launches.filter(t=>now-t<10000)
    if (active>=2 || launches.length>=5) return
    launches.push(now)
    const child = spawn('python3',worker,{stdio:['pipe','pipe','ignore']})
    active++
    // Strip the setup acknowledgment even if it is split or coalesced
    // with an early file reply. It is never part of the guest protocol.
    let ack = ''
    const replies = new Transform({
      transform(chunk,encoding,done) {
        if (ack===null) return done(null,chunk)
        const pos = chunk.indexOf(10)
        ack += chunk.subarray(0,pos<0?chunk.length:pos).toString()
        if (pos===-1 && ack.length<128) return done()
        if (pos<0 || ack!=='{}') return done(Error('Mount unavailable'))
        ack = null
        stream.emit('connect')
        done(null,chunk.subarray(pos+1))
      }
    })
    const stream = Duplex.from({readable:replies,writable:child.stdin})
    child.once('error',e=>stream.destroy(e))
    child.stdout.once('error',e=>stream.destroy(e))
    child.once('close',()=>{active--; stream.destroy()})
    stream.once('close',()=>{if (child.exitCode===null) child.kill()})
    child.stdout.pipe(replies)
    child.stdin.write(input)
    return stream
  }
}
