// @vitest-environment node
import {IDBFactory, IDBKeyRange, IDBObjectStore} from "fake-indexeddb"
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import {deleteDocumentRecovery, listDocumentBlobAssets, listDocumentRecoveries, readDocumentRecoverySnapshot,
  writeDocumentBlobAssets, writeDocumentRecovery, type DocumentBlobAsset} from "./document-recovery"
import {openIndexedDatabase, transactionDone} from "./indexed-db"
import {propertyOptions} from "./property.test-utils"

const operation = fc.record({
  action: fc.constantFrom("save", "save", "race", "delete", "interrupt", "external"),
  key: fc.nat(1), tab: fc.nat(1), time: fc.nat(10),
  media: fc.array(fc.constantFrom("A", "B", "C"), {maxLength: 4}),
})

// Equal bytes can have different owners, names, MIME types and URL aliases.
const assets = (media: string[]): DocumentBlobAsset[] => media.map((text, i) => ({
  url: "blob:local/" + i,
  blob: i % 2 ? new File([text], i + ".txt", {type: "text/plain", lastModified: i})
    : new Blob([text], {type: "application/octet-stream"}),
}))

async function contents(input: DocumentBlobAsset[]) {
  return Promise.all(input.map(async ({url, blob}) => ({
    url, text: await blob.text(), type: blob.type,
    file: blob instanceof File ? [blob.name, blob.lastModified] : null,
  })))
}

function draft(key: number, tab: number, updatedAt: number, media: string[]) {
  const id = key + "-" + tab
  const record = {id, documentKey: "doc:" + key, title: id + "/" + updatedAt, updatedAt}
  const html = record.title + media.map(text => `<img src="data:image/png;base64,${btoa(text)}">`).join("")
  return {record, media, html}
}

const save = ({record, html, media}: ReturnType<typeof draft>) => writeDocumentRecovery(record, {html, assets: assets(media)})

async function interruptDelete(id: string) {
  const controller = new AbortController()
  const remove = IDBObjectStore.prototype.delete
  const spy = vi.spyOn(IDBObjectStore.prototype, "delete").mockImplementationOnce(function(this: IDBObjectStore, key) {
    const request = remove.call(this, key)
    request.onsuccess = () => controller.abort()
    return request
  })
  try {
    await expect(deleteDocumentRecovery(id, controller.signal)).rejects.toThrow("Could not write document recovery")
    expect(controller.signal.aborted).toBe(true)
  }
  finally { spy.mockRestore() }
}

it("keeps the newest draft and exactly the media still owned after races, replacements and interrupted deletes", async () => {
  vi.stubGlobal("IDBKeyRange", IDBKeyRange)
  try {
    await fc.assert(fc.asyncProperty(fc.array(operation, {minLength: 3, maxLength: 10}), async steps => {
      vi.stubGlobal("indexedDB", new IDBFactory())
      const drafts = new Map<number, ReturnType<typeof draft>>()
      let external: string[] = []
      const check = async () => {
        const current = [...drafts.values()]
        const records = await listDocumentRecoveries()
        expect(records).toEqual(current.map(d => d.record).sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id)))
        for(const {record, html, media} of current) {
          const restored = await readDocumentRecoverySnapshot(record.id)
          expect(restored.html).toBe(html)
          expect(await contents(restored.assets)).toEqual(await contents(assets(media)))
        }
        const owners = await listDocumentBlobAssets("live:")
        expect(owners.map(o => o.owner)).toEqual(external.length ? ["live:1"] : [])
        expect(await contents(owners[0]?.assets ?? [])).toEqual(await contents(assets(external)))

        // Successful reads alone cannot distinguish deduplication from a leak.
        const inline = current.flatMap(d => d.media)
        const db = await openIndexedDatabase(indexedDB, "webwriter-document-recovery", 3, () => {})
        try {
          const stores = ["documents", "assets", "blobs", "blobOwners"]
          const tx = db.transaction(stores)
          const counts = stores.map(name => tx.objectStore(name).count())
          await transactionDone(tx, "Cannot inspect recovery storage")
          expect(counts.map(c => c.result)).toEqual([current.length, new Set(inline).size,
            new Set([...inline, ...external]).size, current.filter(d => d.media.length).length + Number(!!external.length)])
        }
        finally { db.close() }
      }

      for(const [index, {action, key, tab, media, time}] of steps.entries()) {
        const previous = drafts.get(key)
        const next = draft(key, tab, time, media)
        if(action === "save") {
          const result = await save(next)
          if(previous && previous.record.updatedAt > time) expect(result).toBeNull()
          else {
            const replacedIds = previous && previous.record.id !== next.record.id ? [previous.record.id] : []
            expect(result).toEqual({record: next.record, replacedIds})
            drafts.set(key, next)
          }
        }
        else if(action === "race") {
          // Both saves are newer than any prior write, regardless of completion order.
          const winner = draft(key, tab, 12 + index * 2, media)
          const loser = draft(key, 1 - tab, winner.record.updatedAt - 1, ["A", "B"])
          await Promise.all((time % 2 ? [winner, loser] : [loser, winner]).map(save))
          drafts.set(key, winner)
        }
        else if(action === "external") {
          external = media
          await writeDocumentBlobAssets("live:1", assets(external))
        }
        else if(action === "interrupt") await interruptDelete(previous?.record.id ?? next.record.id)
        else {
          await deleteDocumentRecovery(next.record.id)
          if(previous?.record.id === next.record.id) drafts.delete(key)
        }
        await check()
      }
      for(const {record} of drafts.values()) await deleteDocumentRecovery(record.id)
      drafts.clear()
      external = []
      await writeDocumentBlobAssets("live:1", [])
      await check()
    }), propertyOptions(24))
  }
  finally { vi.unstubAllGlobals() }
})
