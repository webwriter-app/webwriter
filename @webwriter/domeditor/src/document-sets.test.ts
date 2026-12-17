import {afterEach, describe, expect, it, vi} from "vitest"
import {IDBFactory} from "fake-indexeddb"
import {BackendClient, type BackendSession} from "./backend-client"
import {createHostedRoom, documentSetReference, readDocumentSet, RoomReports, roomStorage} from "./document-sets"
import {formatJoinCode, newJoinCode, openInvitation, sealInvitation} from "./live-invitation"
import {groupProgress, liveItemKey, locateItem, pauseGroup, setSequence, startGroup} from "./set-progress"

const base = "https://cloud.test/prefix/api"
const service: BackendSession = {
  kind: "webwriter-cloud-service", version: 1, authentication: "bearer",
  user: {id: "teacher", name: "Teacher"}, apiBaseUrl: base, adminUrl: "https://cloud.test/admin",
  collaborationUrl: "wss://cloud.test", capabilities: ["document-sets", "session-reports"],
}
const item = {key: "sheet", title: "Worksheet", documentUrl: base + "/documents/sheet", writable: false}
const group = {id: "first", title: "Discussion", notes: "Ask a question", durationSec: 120, items: [item]}
const manifest = {id: "playlist:123", title: "Topic", groups: [group], returnUrl: "https://cloud.test/return"}

afterEach(() => vi.unstubAllGlobals())

describe("document sets", () => {
  it("keeps an empty step, resumes a repeated item in the right group and stops before the pool", async () => {
    const set = readDocumentSet({...manifest, groups: [
      group, {...group, id: "discussion", items: []}, {...group, id: "review"},
      {...group, id: "other", kind: "pool"},
    ]}, base)
    const room = await createHostedRoom(item.key)
    expect(setSequence(set).map(entry => entry.item.key)).toEqual(["sheet", "/group/discussion", "sheet", "sheet"])
    startGroup(room, "first", 1000)
    pauseGroup(room, true, 11000)
    expect(groupProgress(set, 0, room, 30000)).toMatchObject({seconds: 110, total: 3, previous: -1, next: 1})
    pauseGroup(room, false, 41000)
    startGroup(room, "first", 50000)
    expect(groupProgress(set, 0, room, 51000).seconds).toBe(100)
    expect(groupProgress(set, 0, room, 999000).seconds).toBe(0)
    startGroup(room, "review", 200000)
    expect(locateItem(set, room)).toBe(2)
    expect(groupProgress(set, 2, room, 200000)).toMatchObject({seconds: 120, previous: 1, next: -1})
    expect(liveItemKey(item.key, "v1")).not.toBe(liveItemKey(item.key, "v2"))
  })

  it("uses the provider's TURN endpoint only when offered, omitting unrelated secrets", async () => {
    const server = {urls: ["turn:relay.test:3478"], username: "temporary", credential: "short-lived"}
    const expiresAt = Date.now() + 600000
    const fetch = vi.fn(async () => Response.json({iceServers: [server], expiresAt, token: "private"}))
    expect(await new BackendClient(service, fetch).getTurnCredentials()).toBeUndefined()
    expect(fetch).not.toHaveBeenCalled()
    const client = new BackendClient({...service, capabilities: ["turn-credentials"]}, fetch, "token")
    expect(await client.getTurnCredentials()).toEqual({iceServers: [server], expiresAt})
    expect(fetch).toHaveBeenCalledWith(base + "/turn-credentials", expect.objectContaining({
      headers: expect.objectContaining({Authorization: "Bearer token"}), redirect: "error", cache: "no-store",
    }))
  })

  it("updates a versioned item even when the source is read-only and validates the copy", async () => {
    const file = {id: "sheet", version: "original", writable: false, title: item.title,
      content: "old", format: "html" as const, createdAt: "", updatedAt: ""}
    const changes = {content: "<p>Updated</p>", format: "html" as const}
    const result = {item: {...item, writable: true, documentUrl: base + "/documents/mine"},
      draftUrl: "https://cloud.test/my-draft", version: "edited"}
    const fetch = vi.fn(async () => Response.json(result))
    const client = new BackendClient({...service, capabilities: ["document-set-edits"]}, fetch, "token")
    const saved = await client.saveSetItem(manifest.id, item.key, file, changes)
    expect(fetch).toHaveBeenCalledWith(base + "/document-sets/playlist%3A123/items/sheet", expect.objectContaining({
      method: "PUT", body: JSON.stringify({documentId: file.id, baseVersion: file.version, ...changes}),
    }))
    expect(saved).toMatchObject({item: {key: item.key, documentId: "mine"}, version: "edited", draftUrl: result.draftUrl})
    fetch.mockResolvedValueOnce(Response.json({...result, draftUrl: "https://other.test/"}))
    await expect(client.saveSetItem(manifest.id, item.key, file, changes)).rejects.toThrow("Invalid return")
    fetch.mockResolvedValueOnce(Response.json({message: "Conflict"}, {status: 409}))
    await expect(client.saveSetItem(manifest.id, item.key, file, changes)).rejects.toThrow("Conflict")
  })

  it("extracts the exact service from a launch and reads only its own document IDs", async () => {
    const link = base + "/document-sets/playlist%3A123"
    expect(documentSetReference(link)).toEqual({apiBaseUrl: base, id: manifest.id})
    const fetch = vi.fn(async () => Response.json(manifest))
    const client = new BackendClient(service, fetch, "token")
    expect((await client.getDocumentSet(manifest.id)).groups[0]).toEqual({...group, kind: "step",
      items: [{key: "sheet", title: "Worksheet", documentId: "sheet", writable: false}]})
    expect(fetch).toHaveBeenCalledWith(link, expect.objectContaining({credentials: "omit", redirect: "error",
      headers: expect.objectContaining({Authorization: "Bearer token"})}))
    for(const url of ["https://other.test/documents/x", base + "/providers/x", base + "/documents/a%2Fb"]) {
      expect(() => readDocumentSet({...manifest, groups: [{...group, items: [{...item, documentUrl: url}]}]}, base)).toThrow()
    }
    expect(() => readDocumentSet({...manifest, returnUrl: "https://other.test"}, base)).toThrow()
    expect(() => documentSetReference("http://insecure.example/api/document-sets/x")).toThrow()
    expect(() => documentSetReference(base + "/document-sets/%2F")).toThrow()
  })

  it("opens the relay's sealed invitation with a grouped code, rejecting other codes", async () => {
    const code = newJoinCode()
    expect(code).toMatch(/^[A-Z2-9]{16}$/)
    const invitation = {id: crypto.randomUUID(), hostPublicKey: "a".repeat(87), secret: "b".repeat(32)}
    const ticket = await sealInvitation(code, invitation)
    expect(JSON.stringify(ticket)).not.toContain(code)
    expect(JSON.stringify(ticket)).not.toContain(invitation.secret)
    const lookup = vi.fn(async () => ticket.ciphertext)
    await expect(openInvitation(formatJoinCode(code).toLowerCase(), lookup)).resolves.toEqual(invitation)
    expect(lookup).toHaveBeenCalledWith(ticket.lookup)
    await expect(openInvitation(newJoinCode(), lookup)).rejects.toThrow()
  })

  it("resumes only for the same provider account and removes the host key on end", async () => {
    vi.stubGlobal("indexedDB", new IDBFactory())
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({id: "1"}))
    const client = new BackendClient(service, fetch as unknown as typeof globalThis.fetch, "token")
    const set = readDocumentSet(manifest, base)
    const room = await createHostedRoom(item.key)
    const id = room.webwriterSessionId
    await roomStorage(client, set, id, room)
    expect((await roomStorage(client, set, id))?.identity.publicKey).toBe(room.identity.publicKey)
    const other = new BackendClient({...service, user: {id: "someone", name: "Someone"}})
    expect(await roomStorage(other, set, id)).toBeUndefined()
    const reports = new RoomReports(client, set, room)
    const fail = vi.fn()
    void reports.update({status: "live", participantCount: 1}, fail)
    void reports.update({status: "live", participantCount: 1}, fail)
    void reports.update({status: "paused", participantCount: 1}, fail)
    await reports.update({status: "ended", participantCount: 1, endedAt: new Date().toISOString()}, fail)
    expect(fail).not.toHaveBeenCalled()
    expect(fetch.mock.calls.map(([,init]) => init.method)).toEqual(["POST", "PATCH", "PATCH", "PATCH"])
    expect(fetch.mock.calls[0][0]).toBe(base + "/document-sets/playlist%3A123/sessions")
    expect(fetch.mock.calls[1][0]).toBe(fetch.mock.calls[0][0] + "/" + id)
    expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toEqual({joinCode: room.joinCode, startedAt: room.startedAt, webwriterSessionId: id})
    expect(JSON.stringify(fetch.mock.calls)).not.toContain(room.identity.secret)
    expect(await roomStorage(client, set, id)).toBeUndefined()
  })

  it("leaves a rejected launch unregistered and never patches the occupied room", async () => {
    const fetch = vi.fn(async () => Response.json({message: "Already running"}, {status: 409}))
    const client = new BackendClient(service, fetch)
    const reports = new RoomReports(client, readDocumentSet(manifest, base), await createHostedRoom(item.key))
    const failed = vi.fn()
    await reports.update({status: "live", participantCount: 0}, failed)
    expect(failed).toHaveBeenCalledWith(new Error("Already running"))
    expect(reports.registered).toBe(false)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it("skips reports without the capability", async () => {
    const fetch = vi.fn()
    const client = new BackendClient({...service, capabilities: ["document-sets"]}, fetch)
    await client.reportRoomStart("id", await createHostedRoom(item.key))
    await client.reportRoom("id", "room", {status: "paused", participantCount: 1})
    expect(fetch).not.toHaveBeenCalled()
  })
})
