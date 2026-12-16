import assert from 'node:assert/strict'
import test from 'node:test'
import {once} from 'node:events'
import {join} from 'node:path'
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync} from 'node:fs'
import {WebSocket} from 'ws'
import {options} from './mounts.mjs'
import {start} from './server.mjs'

const origin = 'https://andeplane.github.io'
function dirs(t) {
  const base = mkdtempSync('/tmp/orbit-folders-')
  t.after(()=>rmSync(base,{recursive:true,force:true}))
  const a = join(base,'alpha'), b = join(base,'beta')
  mkdirSync(a);mkdirSync(b)
  return {base,a,b}
}

test('mounts require distinct folders, names and explicit per-folder write access',t=>{
  const {base,a,b}=dirs(t)
  assert.deepEqual(options([]),{noOpen:false,mounts:[]})
  for(const args of [
    ['--write'],['--mount','/'],['--mount','bad/name='+a],['--mount','../bad='+b],
    ['--mount',a,'--mount-rw','ALPHA='+b],['--mount',base,'--mount-rw',a],
    ['--mount',a,'--mount','copy='+a],['--mount',a,'--mount',b,'--write']
  ])assert.throws(()=>options(args))
  assert.equal(options(['--mount',b,'--write']).mounts[0].writable,true)
})

function packet(kind,id,body){
  const header=Buffer.alloc(5)
  header[0]=kind
  header.writeUInt32LE(id,1)
  return Buffer.concat([header,Buffer.from(body)])
}
async function client(t,config) {
  const helper=await start(config)
  t.after(()=>helper.close())
  const url=new URL(helper.url)
  const headers={'Sec-Fetch-Mode':'navigate','Sec-Fetch-Site':'none','Sec-Fetch-Dest':'document'}
  // fetch overrides Sec-Fetch-Mode. Use the same HTTP transport as server.test.mjs.
  const {get}=await import('node:http')
  const visit=target=>new Promise((yes,no)=>get(target,{headers},res=>{res.resume();yes(res)}).on('error',no))
  if(config.mounts.length)assert.equal((await visit(url.origin)).statusCode,403)
  const redirect=await visit(url)
  const hash=new URL(redirect.headers.location).hash
  assert.equal(hash.startsWith('#mount='),!!config.mounts.length)
  const paired=await fetch(url.origin+'/orbitos/v1/pair',{method:'POST',headers:{origin,'X-Orbit-Pair':hash.split('.')[1]}})
  const {password}=await paired.json()
  const ws=new WebSocket(url.origin.replace('http:','ws:')+'/orbitos/v1/','wisp-v2',{origin})
  t.after(()=>ws.terminate())
  const receive=async()=> (await once(ws,'message'))[0]
  assert.equal((await receive())[0],5)
  ws.send(packet(5,0,Buffer.concat([Buffer.from([2,1,5,0,0,0,0,2,49,0,0,0,5]),Buffer.from('orbit'+password)])))
  assert.equal((await receive())[0],3)
  ws.send(packet(1,1,[1,0,192,...Buffer.from('192.0.2.1')]))
  return {ws,receive}
}

test('virtual file service needs opt-in as well as relay authentication',{timeout:10000},async t=>{
  const {receive}=await client(t,options([]))
  assert.deepEqual(await receive(),packet(4,1,[0x48]))
})

test('real paired stream can write only to the selected writable share',{timeout:15000},async t=>{
  const {a,b}=dirs(t)
  writeFileSync(join(a,'note'),'alpha')
  const {ws,receive}=await client(t,options(['--mount',a,'--mount-rw','out='+b]))
  assert.equal((await receive())[0],3)
  async function request(op,path,fields={}){
    ws.send(packet(2,1,JSON.stringify({op,path,...fields})+'\n'))
    let raw=''
    while(!raw.endsWith('\n')){
      const reply=await receive()
      if (reply[0]===3)continue
      assert.equal(reply[0],2)
      raw+=reply.subarray(5)
    }
    return JSON.parse(raw)
  }
  const {entries}=await request('list','/')
  assert.deepEqual(entries.map(x=>[x.name,x.writable]),[['alpha',false],['out',true]])
  assert.equal((await request('read','/alpha/note',{offset:0,size:12})).data,Buffer.from('alpha').toString('base64'))
  assert.equal((await request('create','/alpha/new')).error,'EROFS')
  assert.equal(existsSync(join(a,'new')),false)
  assert.equal((await request('create','/out/new')).entry.writable,true)
  assert.equal((await request('write','/out/new',{offset:0,data:'b2s='})).written,2)
  assert.equal(readFileSync(join(b,'new'),'utf8'),'ok')
})

test('an ordinary web request cannot operate on mounted files',{timeout:10000},async t=>{
  const {b}=dirs(t)
  const {ws,receive}=await client(t,options(['--mount-rw',b]))
  assert.equal((await receive())[0],3)
  ws.send(packet(2,1,'GET / HTTP/1.1\r\n\r\n'))
  assert.deepEqual(await receive(),packet(4,1,[0x48]))
})
