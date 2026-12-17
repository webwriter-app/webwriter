import type {BackendClient} from "./backend-client"
import {cloudServiceURL} from "./cloud-services"
import {createLiveHostIdentity} from "./live-peer"
import {newJoinCode} from "./live-invitation"
import {openIndexedDatabase, transactionDone} from "./indexed-db"

export type SetItem = {key: string, title: string, documentId: string, writable: boolean}
export type SetGroup = {id: string, kind?: "step" | "pool", title: string, durationSec?: number, notes?: string, items: SetItem[]}
export type DocumentSet = {id: string, title: string, returnUrl: string, draftUrl?: string, groups: SetGroup[]}
type ManifestItem = Omit<SetItem, "documentId"> & {documentUrl: string}
type Manifest = Omit<DocumentSet, "groups"> & {groups: (Omit<SetGroup, "items"> & {items: ManifestItem[]})[]}
export type RoomStart = {webwriterSessionId: string, joinCode: string, startedAt: string}
export type RoomReport = {participantCount: number, status: "live" | "paused" | "ended", endedAt?: string}

function segment(value: unknown): string {
  if(typeof value !== "string" || !value || value === "." || value === ".." || /[\\/?#\u0000-\u001f]/.test(value)) {
    throw new TypeError("Invalid document set identifier.")
  }
  return value
}

export function documentSetReference(link: string) {
  const url = new URL(link)
  const match = /^(.*)\/document-sets\/([^/]+)$/.exec(url.pathname)
  if(!match || url.search || url.hash) throw new TypeError("Invalid document set link.")
  url.pathname = match[1]
  return {apiBaseUrl: cloudServiceURL(url.href), id: segment(decodeURIComponent(match[2]))}
}

function providerLink(value: string, base: string) {
  const url = new URL(value)
  if(url.origin !== new URL(base).origin || url.username || url.password) throw new TypeError("Invalid return address.")
  return url.href
}

// Only use document IDs below the exact authenticated API.
function readItem(item: ManifestItem, base: string): SetItem {
  const url = new URL(item.documentUrl)
  const prefix = base + "/documents/"
  if(!url.href.startsWith(prefix) || url.hash || url.search || typeof item.title !== "string") throw new TypeError("Invalid document link.")
  const documentId = segment(decodeURIComponent(url.href.slice(prefix.length)))
  return {key: segment(item.key), documentId, title: item.title, writable: item.writable === true}
}

export function readSetEdit(value: unknown, base: string, key: string) {
  const result = value as {version: string, draftUrl: string, item: ManifestItem}
  const item = readItem(result.item, base)
  if(item.key !== key || !item.writable) throw new TypeError("Invalid saved document.")
  return {item, version: segment(result.version), draftUrl: providerLink(result.draftUrl, base)}
}

export function readDocumentSet(value: unknown, base: string): DocumentSet {
  const set = value as Manifest
  if(!set || !Array.isArray(set.groups) || typeof set.title !== "string" || typeof set.returnUrl !== "string") {
    throw new TypeError("Invalid document set.")
  }
  const returnUrl = providerLink(set.returnUrl, base)
  const draftUrl = set.draftUrl ? providerLink(set.draftUrl, base) : undefined
  const keys = new Map<string, string>()
  const groups = set.groups.map((group): SetGroup => {
    if(typeof group.title !== "string" || !Array.isArray(group.items)) throw new TypeError("Invalid document group.")
    const items = group.items.map(raw => {
      const item = readItem(raw, base)
      if(keys.has(item.key) && keys.get(item.key) !== item.documentId) throw new TypeError("Conflicting document keys.")
      keys.set(item.key, item.documentId)
      return item
    })
    return {id: segment(group.id), title: group.title, items,
      kind: group.kind === "pool" ? "pool" : "step",
      durationSec: Number.isFinite(group.durationSec) && group.durationSec! > 0 ? group.durationSec : undefined,
      notes: typeof group.notes === "string" ? group.notes : undefined}
  })
  return {id: segment(set.id), title: set.title, returnUrl, draftUrl, groups}
}

export type HostedRoom = RoomStart & {
  identity: Awaited<ReturnType<typeof createLiveHostIdentity>>
  documentKey: string
  groupId?: string
  groupStartedAt?: number
  groupPausedAt?: number
  autoAdvance?: boolean
  paused: boolean
}

export async function claimHost(id: string) {
  if(!navigator.locks) return () => {}
  return new Promise<() => void>((resolve, reject) => {
    void navigator.locks.request("webwriter-host:" + id, {ifAvailable: true}, lock => {
      if(!lock) {reject(new Error("This session is already running in another WebWriter tab.")); return}
      return new Promise<void>(release => resolve(release))
    }).catch(reject)
  })
}

export async function createHostedRoom(documentKey: string): Promise<HostedRoom> {
  return {webwriterSessionId: crypto.randomUUID(), startedAt: new Date().toISOString(), joinCode: newJoinCode(),
    identity: await createLiveHostIdentity(), documentKey, paused: false}
}

// Structured cloning preserves the CryptoKey. Only the same cloud account,
// document set and browser profile can resume. Never put host keys in URLs.
export async function roomStorage(client: BackendClient, set: DocumentSet, roomId: string, write?: HostedRoom | null): Promise<HostedRoom | undefined> {
  const db = await openIndexedDatabase(globalThis.indexedDB, "webwriter-hosted-rooms", 1, request => request.result.createObjectStore("rooms"))
  try {
    const tx = db.transaction("rooms", write === undefined ? "readonly" : "readwrite")
    const store = tx.objectStore("rooms")
    const key = [client.apiBaseUrl, client.session.user.id, set.id, roomId]
    const request = write === undefined ? store.get(key) : write === null ? store.delete(key) : store.put(write, key)
    await transactionDone(tx, "Could not access local room storage.")
    return write === undefined ? request.result as HostedRoom | undefined : undefined
  }
  finally { db.close() }
}

/** Serialize callbacks so that slow presence updates cannot overtake the end report. */
export class RoomReports {
  private sent = ""
  private started = false
  private pending = Promise.resolve()

  constructor(private client: BackendClient, private set: DocumentSet, private room: HostedRoom) {}

  get registered() { return this.started }

  update(report: RoomReport, onError: (error: unknown) => void) {
    const state = JSON.stringify(report)
    if(this.sent === state) return this.pending
    this.sent = state
    this.pending = this.pending.then(async () => {
      const {webwriterSessionId, startedAt, joinCode} = this.room
      if(!this.started) {
        await this.client.reportRoomStart(this.set.id, {webwriterSessionId, startedAt, joinCode})
        this.started = true
      }
      await this.client.reportRoom(this.set.id, webwriterSessionId, report)
      if(report.status === "ended") await roomStorage(this.client, this.set, webwriterSessionId, null)
    }).catch(error => { if(this.sent === state) this.sent = ""; onError(error) })
    return this.pending
  }
}
