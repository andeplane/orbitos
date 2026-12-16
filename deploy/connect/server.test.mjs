import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { WebSocket } from 'ws'
import { start } from './server.mjs'

const origin = 'https://andeplane.github.io'
const direct = {'Sec-Fetch-Mode':'navigate','Sec-Fetch-Site':'none','Sec-Fetch-Dest':'document'}
const pairPath = 'orbitos/v1/pair'
async function local(t) {
  const helper = await start()
  t.after(()=>helper.close())
  return helper.url
}
function get(url,headers,method='GET') {
  return new Promise((resolve,reject)=>{
    http.request(url,{method,headers},res=>{
      let body=''
      res.on('data',chunk=>body+=chunk)
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}))
    }).on('error',reject).end()
  })
}
function refused(url,origin) {
  return new Promise((resolve,reject)=>{
    const ws = new WebSocket(url.replace('http:','ws:')+'orbitos/v1/','wisp-v2',{origin})
    ws.on('error',resolve)
    ws.on('open',()=>{ ws.terminate();reject(Error('unexpected connection')) })
  })
}
test('local pairing requires direct navigation, the Pages origin and a single-use code',async t=>{
  const url = await local(t)
  assert.equal(new URL(url).hostname,'127.0.0.1')
  assert.equal((await get(url,{})).status,403)
  assert.equal((await get(url,{...direct,Host:'example.com'})).status,403)
  assert.equal((await get(url,{...direct,'Sec-Fetch-Site':'cross-site'})).status,403)
  assert.equal((await get(url,{...direct,'Sec-Fetch-Dest':'iframe'})).status,403)
  await refused(url,origin)
  const launch = await get(url,direct)
  assert.equal(launch.status,302)
  const target = new URL(launch.headers.location)
  assert.equal(target.origin,origin)
  assert.equal(target.pathname,'/orbitos/')
  const [,code]=target.hash.split('.')
  assert.equal(launch.headers['cache-control'],'no-store')
  const pair = (overrides={})=>get(url+pairPath,{origin,'X-Orbit-Pair':code,...overrides},'POST')
  assert.equal((await pair({origin:'https://unrelated.example'})).status,403)
  assert.equal((await pair({'X-Orbit-Pair':'wrong'})).status,403)
  const check=await get(url+pairPath,{origin},'OPTIONS')
  assert.equal(check.status,204)
  assert.equal(check.headers['access-control-allow-origin'],origin)
  const answer=await pair()
  assert.equal(answer.status,200)
  assert.equal(answer.headers['cache-control'],'no-store')
  assert.match(JSON.parse(answer.body).password,/^[\w-]{43}$/)
  assert.notEqual(JSON.parse(answer.body).password,code)
  assert.equal((await pair()).status,403)
  await refused(url,'https://unrelated.example')
})
