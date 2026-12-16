// Each backend runs a synchronous read/modify/write callback while exclusively
// holding the workspace. Returning the current object is a read-only operation.
const DATABASE = 'orbit-os'
const STORE = 'workspaces'
const KEY = 'default'
const LOCAL_KEY = 'orbit-os:workspace:v1'

function indexedStore() {
  if (!globalThis.indexedDB) return null
  return new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      function transact(operation) {
        return new Promise((done, fail) => {
          const tx = db.transaction(STORE, 'readwrite')
          const objects = tx.objectStore(STORE)
          const read = objects.get(KEY)
          let next, failure
          // A successful put request can still fail at commit, e.g. on quota.
          tx.oncomplete = () => done(next)
          tx.onabort = () => fail(failure ?? tx.error ?? new Error('Storage transaction aborted'))
          read.onsuccess = () => {
            try {
              const current = read.result
              next = operation(current)
              if (next !== current) objects.put(next, KEY)
            } catch (error) {
              failure = error
              tx.abort()
            }
          }
        })
      }
      resolve({ mode: 'IndexedDB', transact, close: () => db.close() })
    }
  })
}

function localStore() {
  const storage = globalThis.localStorage
  const locks = globalThis.navigator?.locks
  // localStorage alone cannot atomically compare revisions across tabs.
  if (!storage || !locks) return null
  return {
    mode: 'localStorage',
    transact: operation => locks.request(LOCAL_KEY, () => {
      const raw = storage.getItem(LOCAL_KEY)
      const current = raw === null ? undefined : JSON.parse(raw)
      const next = operation(current)
      if (next !== current) storage.setItem(LOCAL_KEY, JSON.stringify(next))
      return next
    }),
  }
}

function memoryStore() {
  let value
  return {
    mode: 'Memory',
    async transact(operation) {
      value = operation(value)
      return value
    },
  }
}

export async function openStore(defaultSnapshot) {
  const seed = { revision: 0, ...structuredClone(defaultSnapshot) }
  let backend, snapshot
  for (const open of [indexedStore, localStore, memoryStore]) {
    try {
      backend = await open()
      if (!backend) continue
      snapshot = await backend.transact(current => current === undefined ? seed : current)
      break
    } catch (error) {
      backend?.close?.()
      // Never silently replace a corrupt or newer database with the sample.
      if (!['SecurityError', 'NotAllowedError', 'QuotaExceededError', 'InvalidStateError',
        'UnknownError'].includes(error.name)) throw error
    }
  }

  return {
    mode: backend.mode,
    get snapshot() { return structuredClone(snapshot) },
    async load() {
      snapshot = await backend.transact(current => current)
      if (!snapshot) throw new Error('Workspace removed. Reload the desktop.')
      return structuredClone(snapshot)
    },
    async save(value, previousRevision) {
      const next = structuredClone(value)
      snapshot = await backend.transact(current => {
        if (!current || !Number.isSafeInteger(previousRevision) || current.revision !== previousRevision) {
          const error = new Error('Revision conflict. Reload the workspace before editing.')
          error.name = 'ConflictError'
          throw error
        }
        if (next.revision === previousRevision && JSON.stringify(next) === JSON.stringify(current)) return current
        if (!Number.isSafeInteger(next.revision) || next.revision <= previousRevision) {
          throw new Error('A changed workspace must advance its revision')
        }
        return next
      })
    },
  }
}
