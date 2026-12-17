import {openIndexedDatabase, recoveryTransaction, transactionDone} from "./indexed-db"
import {decodeLiveBytes, encodeLiveBytes} from "./live-peer"
import type {LiveSessionLearner, LiveSessionWidgetState} from "./live-session"

type Identity = Pick<LiveSessionLearner, "id" | "name" | "color">
type Credentials = {learner: Identity, publicKey: JsonWebKey, privateKey: JsonWebKey, expires: number}
export type LearnerWork = {
  controls: {path: number[], tag: string, type: string, name: string, id: string, value: string | boolean | number[]}[]
  widgets: LiveSessionWidgetState[]
  top: number
}
type SavedWork = LearnerWork & {time: number}

const lifetime = 24 * 60 * 60 * 1000
const encoder = new TextEncoder()
const keyType = {name: "ECDH", namedCurve: "P-256"}

// The invitation identifies the class. A separate random return secret in
// this learner's URL fragment unlocks only their own browser's entry.
async function storage(id: string, host: string, token: string) {
  const key = await crypto.subtle.importKey("raw", decodeLiveBytes(token), "AES-GCM", false, ["encrypt", "decrypt"])
  const bucket = encodeLiveBytes(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify([id, host, token])))))
  const seal = async (item: string, data: unknown) => {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const encrypted = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv,
      additionalData: encoder.encode(bucket + item)}, key, encoder.encode(JSON.stringify(data))))
    return encodeLiveBytes(iv) + encodeLiveBytes(encrypted)
  }
  const open = async <T>(item: string, sealed?: string): Promise<T | undefined> => {
    if(!sealed) return
    try {
      const plain = await crypto.subtle.decrypt({name: "AES-GCM", iv: decodeLiveBytes(sealed.slice(0, 16)),
        additionalData: encoder.encode(bucket + item)}, key, decodeLiveBytes(sealed.slice(16)))
      return JSON.parse(new TextDecoder().decode(plain))
    }
    catch { return }
  }
  const access = async (item: string | null, sealed?: string): Promise<string | undefined> => {
    // Keep an independent tab copy of the credentials so room recovery still
    // works when IndexedDB is disabled, full or cleared between visits.
    const tabKey = "webwriter-learner:" + bucket
    let fallback: string | undefined
    try {
      if(item === null) sessionStorage.removeItem(tabKey)
      else if(item === "") {
        if(sealed) sessionStorage.setItem(tabKey, sealed)
        else fallback = sessionStorage.getItem(tabKey) ?? undefined
      }
    }
    catch { /* Tab storage can be disabled. */ }
    let db: IDBDatabase | undefined
    try {
      db = await openIndexedDatabase(globalThis.indexedDB, "webwriter-learner-recovery", 1, request => {
        const store = request.result.createObjectStore("work")
        store.createIndex("expires", "expires")
      })
      const tx = recoveryTransaction(db, ["work"], "readwrite")
      const store = tx.objectStore("work")
      let row: {expires: number, sealed: string} | undefined
      if(item === null) store.delete(IDBKeyRange.bound([bucket], [bucket, []]))
      else if(sealed) store.put({sealed, expires: Date.now() + lifetime}, [bucket, item])
      else {
        const request = store.get([bucket, item])
        request.onsuccess = () => { row = request.result }
      }
      if(item === "") {
        const expired = store.index("expires").openCursor(IDBKeyRange.upperBound(Date.now()))
        expired.onsuccess = () => { const cursor = expired.result; if(cursor) { cursor.delete(); cursor.continue() } }
      }
      await transactionDone(tx, "Could not read or write local learner recovery")
      return row && row.expires > Date.now() ? row.sealed : fallback
    }
    catch { return fallback }
    finally { db?.close() }
  }
  return {seal, open, access}
}

export class LearnerRecovery {
  private pending = Promise.resolve()
  private queued = new Map<string, {snapshot: SavedWork, send: (sealed: string) => void}>()
  private ended = false
  private time = 0

  constructor(private store: Awaited<ReturnType<typeof storage>>) {}

  async read(item: string, room?: string): Promise<LearnerWork | undefined> {
    if(!item || this.ended) return
    await this.pending
    const local = await this.store.access(item)
    const copies = await Promise.all([room, local].map(async sealed => ({sealed, work: await this.store.open<SavedWork>(item, sealed)})))
    const latest = copies.filter(({work}) => work && work.time > Date.now() - lifetime)
      .sort((a, b) => b.work!.time - a.work!.time)[0]
    if(!latest?.work || this.ended) return
    this.time = Math.max(this.time, latest.work.time)
    if(latest.sealed !== local) await this.store.access(item, latest.sealed)
    return latest.work
  }

  save(item: string, work: LearnerWork, send: (sealed: string) => void) {
    if(!item || this.ended) return this.pending
    this.time = Math.max(Date.now(), this.time + 1)
    // Widget changes often emit input, change and a DOM mutation together.
    // Keep at most one waiting write per document while storage catches up.
    const queued = this.queued.has(item)
    this.queued.set(item, {snapshot: {...work, time: this.time}, send})
    if(queued) return this.pending
    this.pending = this.pending.then(async () => {
      const next = this.queued.get(item)!
      this.queued.delete(item)
      if(this.ended) return
      const sealed = await this.store.seal(item, next.snapshot)
      if(this.ended) return
      try { next.send(sealed) }
      catch { /* The browser copy is independent of the live transport. */ }
      await this.store.access(item, sealed)
    }).catch(() => { /* A failed backup must not interrupt the document. */ })
    return this.pending
  }

  async end() {
    this.ended = true
    await this.pending
    await this.store.access(null)
  }
}

export async function learnerReturn(id: string, host: string, fragment: string | null, fresh: () => Identity) {
  if(fragment && /^[a-zA-Z0-9_-]{43}$/.test(fragment)) {
    const store = await storage(id, host, fragment)
    const saved = await store.open<Credentials>("", await store.access(""))
    if(saved && saved.expires > Date.now()) {
      const learnerKeys = {
        privateKey: await crypto.subtle.importKey("jwk", saved.privateKey, keyType, false, ["deriveBits"]),
        publicKey: await crypto.subtle.importKey("jwk", saved.publicKey, keyType, true, []),
      }
      return {learner: saved.learner, learnerKeys, token: fragment, recovery: new LearnerRecovery(store)}
    }
  }
  // An arbitrary fragment supplied by someone else must never select the
  // encryption key for a new participant.
  const token = encodeLiveBytes(crypto.getRandomValues(new Uint8Array(32)))
  const store = await storage(id, host, token)
  const learner = fresh()
  const learnerKeys = await crypto.subtle.generateKey(keyType, true, ["deriveBits"])
  const identity: Credentials = {learner, expires: Date.now() + lifetime,
    privateKey: await crypto.subtle.exportKey("jwk", learnerKeys.privateKey),
    publicKey: await crypto.subtle.exportKey("jwk", learnerKeys.publicKey)}
  await store.access("", await store.seal("", identity))
  return {learner, learnerKeys, token, recovery: new LearnerRecovery(store)}
}
