import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createSystem} from '../web/runtime.mjs'
import {createCore} from '../web/core.mjs'
import {seed} from '../web/seed.mjs'
import {openStore} from '../web/storage.mjs'

async function setup() {
  const store=await openStore(createCore(seed).state)
  const files=new Map()
  let call
  const system=createSystem({store,boot:async({onRequest})=>{
    call=onRequest
    return {
      run:async()=> 'Linux test fixture',
      writeFile:(p,v)=>files.set(p,v),readFile:p=>files.get(p)
    }
  }})
  await system.start()
  return {system,store,files,call}
}

test('change from a guest reaches both documents and survives reopening',async()=>{
  const {system,store,call}=await setup()
  await call({name:'object.update',args:{id:'outlook',body:'Fog'}})
  const reopened=createCore(await store.load())
  for (const id of ['plan','survey']) {
    assert.equal(reopened.run('object.resolve',{id}).linked.find(x=>x.id==='outlook').body,'Fog')
  }
  await system.run('history.undo')
  assert.notEqual(system.read('object.get',{id:'outlook'}).body,'Fog')
  assert.throws(()=>call({name:'linux.run'}),/Unavailable/)
})
test('task progress, interruption, explicit rerun and denied steps',async()=>{
  const {system}=await setup()
  const {run}=system
  const running=run('task.run',{id:'probe'})
  await assert.rejects(run('object.update',{id:'probe',title:'Blocked'}),/Pause/)
  await run('task.pause',{id:'probe'})
  const pending=await running
  assert.equal(pending.status,'todo')
  const done=await run('task.run',{id:'probe'})
  assert.equal(done.status,'done')
  assert.equal(done.results.length,2)
  assert.equal((await run('object.get',{id:'machine'})).body,'Linux test fixture')
  await assert.rejects(run('task.run',{id:'probe'}),/restart/)
  await run('task.run',{id:'probe',restart:true})
  const {id}=await run('object.create',{type:'task',title:'Invalid',steps:[{name:'linux.run',args:{command:'id'}}]})
  await assert.rejects(run('task.run',{id}),/unavailable/)
  const task=await run('object.get',{id})
  assert.equal(task.status,'blocked')
  assert.equal(task.cursor,0)
  assert.match(task.results[0].error,/unavailable/)
})
test('guest text import and export, stale revision and quota handling',async()=>{
  const {system,store,files}=await setup()
  const {run}=system
  const path=await run('linux.export',{id:'outlook'})
  assert.match(files.get(path),/visibility/)
  files.set(path,'Updated by Linux')
  await run('linux.import',{id:'outlook'})
  assert.equal((await run('object.get',{id:'outlook'})).body,'Updated by Linux')
  await assert.rejects(run('object.update',{id:'outlook',body:'Lost',expectedRevision:0}),/conflict/)
  store.save=async()=>{throw Error('Disk full')}
  await assert.rejects(run('object.update',{id:'outlook',body:'Lost'}),/Disk full/)
  assert.equal((await run('object.get',{id:'outlook'})).body,'Updated by Linux')
})
test('concurrent writes serialize and commands are discoverable',async()=>{
  const {system}=await setup()
  const {run}=system
  const [a,b]=await Promise.all([run('object.create',{type:'record',title:'a'}),run('object.create',{type:'note',title:'b'})])
  assert.notEqual(a.id,b.id)
  assert.equal((await run('system.status')).revision,2)
  assert.equal((await run('system.describe',{name:'task.run'})).schema.required[0],'id')
  assert.equal((await run('object.list')).length,seed.objects.length+2)
})
