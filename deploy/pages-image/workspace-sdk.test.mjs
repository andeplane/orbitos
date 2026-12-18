// Exercise the installed Tidemark SDK's actual disk selection and the Pages
// backup codec without starting a browser VM or reading the full base disk.
import assert from 'node:assert/strict'
import {readFile, open} from 'node:fs/promises'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {gunzipSync, constants} from 'node:zlib'
import {exportDisk, restoreDisk} from '../pages/vault.mjs'

const [sdk, base, overlay] = process.argv.slice(2)
if (!overlay) throw Error('Pass the SDK directory, base.qcow2.gz and workspace.qcow2.gz.')
const {makeMachine} = await import(pathToFileURL(resolve(sdk, 'packages/sdk/src/machine.js')))
const input = await open(base)
const prefix = Buffer.alloc(65536)
try {
  await input.read(prefix)
} finally {
  await input.close()
}
const baseHeader = gunzipSync(prefix,{finishFlush:constants.Z_SYNC_FLUSH}).subarray(0,32)
const data = gunzipSync(await readFile(overlay))
const name = Number(data.readBigUInt64BE(8))
assert.equal(data.subarray(name,name+data.readUInt32BE(16)).toString(), 'image-0')

function fileHandle(data) {
  let blob = new Blob([data])
  return {kind:'file', getFile:async()=>blob, createWritable: async()=>{
    const chunks = []
    return {write: async bytes=>chunks.push(bytes), close: async()=>{blob = new Blob(chunks)}}
  }}
}
class Directory extends Map {
  async getDirectoryHandle(name, options) {
    if (!this.has(name)) {
      if (!options?.create) throw new DOMException('Missing', 'NotFoundError')
      this.set(name, new Directory())
    }
    return this.get(name)
  }
  async getFileHandle(name, options) {
    if (!this.has(name)) {
      assert.ok(options?.create)
      this.set(name, fileHandle(''))
    }
    return this.get(name)
  }
  async removeEntry(name) { this.delete(name) }
}

const root = new Directory()
Object.defineProperty(navigator,'storage',{value:{getDirectory:async()=>root}})
const backup = fileHandle('')
globalThis.showSaveFilePicker = async()=>backup
const record = {version:1, arch:'amd64', name:'Pages smoke test', uuid:crypto.randomUUID(),
  directory:'orbit-pages-'+crypto.randomUUID(), workspace:true, hostfs:true, desktop:7, release:'a'.repeat(64),
  other:{desktop:2,directory:'orbit-pages-'+crypto.randomUUID(),other:{directory:'orbit-pages-'+crypto.randomUUID()}}}
const source = await root.getDirectoryHandle(record.directory,{create:true})
source.set('base.qcow2',fileHandle(baseHeader))
// Exercise the old backup metadata with the small header fixture alone.
for (const desktop of [undefined,2,3,4,5]) {
  await exportDisk({...record,desktop})
  const old = await restoreDisk(await backup.getFile())
  assert.equal(old.desktop,desktop)
  assert.equal(old.other,undefined)
  assert.notEqual(old.directory,record.directory)
}
source.set('disk.qcow2',fileHandle(data))
source.set('uefi.fd',fileHandle('vars'))
await exportDisk(record)
const restored = await restoreDisk(await backup.getFile())
assert.notEqual(restored.directory,record.directory)
assert.equal(restored.uuid,record.uuid)
assert.equal(restored.desktop,7)
assert.equal(restored.release,record.release)
assert.equal(restored.hostfs,true)
assert.equal(restored.other,undefined)

for (const {uuid,directory} of [record,restored]) {
  const files = root.get(directory)
  const at = path=>({kind:'opfs',path:directory+'/'+path})
  const get = file=>files.get(file.path.split('/').pop()).getFile()
  const bytes = async (file,n)=>new Uint8Array(await (await get(file)).slice(0,n).arrayBuffer())
  assert.deepEqual(Buffer.from(await bytes(at('disk.qcow2'))),data)
  const platform = {
    paths:false, scratch:(_,name)=>at(name), bytes:readFile, head:bytes,
    exists:async file=>files.has(file.path.split('/').pop()),
    size:async file=>(await get(file)).size,
  }
  const vm = await makeMachine(platform,{
    assets:resolve(sdk,'modules')+'/', kind:'x86_64-q35', firmware:'uefi', screen:'virtio',
    net:null, uuid, memoryMib:2048, cpus:2, varsAt:at('uefi.fd'),
    disks:[{image:at('base.qcow2'),at:at('disk.qcow2'),sizeGib:40}],
  })
  const {disks,below} = await vm.running.options.places(vm.config).drives()
  assert.deepEqual(disks,[{file:at('disk.qcow2'),bytes:40*1024**3}])
  assert.deepEqual(below,[{file:at('base.qcow2'),name:'image-0',bytes:40*1024**3}])
}
console.log('SDK selected the starter overlay and its 40 GiB backing disk before and after a Pages vault round trip.')
