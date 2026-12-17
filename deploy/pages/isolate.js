// GitHub Pages cannot set per-project HTTP headers. Only wrap requests in
// this project's scope. Never cache responses or proxy other origins.
import {routePairing} from './pairing.js'

self.addEventListener('message', routePairing)
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('fetch', event => {
  const {request} = event
  if (!request.url.startsWith(self.registration.scope) || request.method !== 'GET') return
  event.respondWith((async () => {
    const boot = ['document','style','script'].includes(request.destination)
    let response = await fetch(request, boot ? {cache:'no-cache'} : {})
    // A single transient 503 for a module otherwise cancels the entire boot.
    if (boot && [502,503,504].includes(response.status)) {
      await new Promise(resolve=>setTimeout(resolve,500))
      response = await fetch(request,{cache:'reload'})
    }
    if (response.status === 0 || response.redirected) return response
    const headers = new Headers(response.headers)
    headers.set('Cross-Origin-Opener-Policy','same-origin')
    headers.set('Cross-Origin-Embedder-Policy','require-corp')
    headers.set('Cross-Origin-Resource-Policy','same-origin')
    headers.set('Referrer-Policy','no-referrer')
    if (request.url.endsWith('.mjs')) headers.set('Content-Type','text/javascript')
    if (request.url.endsWith('.wasm')) headers.set('Content-Type','application/wasm')
    return new Response(response.body,{status:response.status,statusText:response.statusText,headers})
  })())
})
