// @vitest-environment node
import {IDBFactory, IDBObjectStore} from "fake-indexeddb"
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import * as Y from "yjs"
import {openIndexedDatabase, transactionDone} from "./indexed-db"
import {propertyOptions} from "./property.test-utils"
import {WidgetDataStorage, type StoredWidgetDataConnection} from "./widget-data-storage"

const value = ({doc}: StoredWidgetDataConnection) => doc.getMap<Y.Map<string>>("data").get("value")!
const edit = fc.record({
  tab: fc.constantFrom(0, 1),
  scope: fc.constantFrom(0, 1),
  slot: fc.nat(2),
  text: fc.option(fc.string({unit: "binary", maxLength: 20})),
  flush: fc.boolean(),
})

async function checkCheckpoint(factory: IDBFactory, scope: string) {
  const db = await openIndexedDatabase(factory, "webwriter-widget-data", 1, () => {})
  try {
    const tx = db.transaction(["updates", "checkpoints"])
    const checkpoint = tx.objectStore("checkpoints").get(scope)
    const remaining = tx.objectStore("updates").index("scope").count(scope)
    await transactionDone(tx, "Cannot inspect widget checkpoint")
    expect(checkpoint.result).toBeInstanceOf(Uint8Array)
    expect(remaining.result).toBe(0)
  }
  finally { db.close() }
}

it("elects one default per scope and atomically retries an interrupted cross-tab compaction", async () => {
  // Keep the storage queue under test control. IndexedDB still runs its real
  // asynchronous requests and transaction completion callbacks via setImmediate.
  vi.useFakeTimers({toFake: ["setTimeout", "clearTimeout"]})
  try {
    await fc.assert(fc.asyncProperty(fc.boolean(), fc.constantFrom(0, 1), fc.array(edit, {minLength: 1, maxLength: 10}),
      async (reverse, hot, edits) => {
        const factory = new IDBFactory()
        const keys = ["quiz:a", "quiz:ab"]
        const initialized: string[][] = [[], []]
        const tabs = (reverse ? [2, 1] : [1, 2]).map(id => {
          const store = new WidgetDataStorage(factory)
          const connections = keys.map((key, scope) => {
            const connection = store.connect(key, doc => {
              const seed = key + "-" + id
              initialized[scope].push(seed)
              doc.clientID = 10 + id
              doc.getMap("data").set("value", new Y.Map([["seed", seed]]))
            })
            connection.doc.clientID = id
            return connection
          })
          return {store, connections}
        })
        const put = IDBObjectStore.prototype.put
        const checkpoints = vi.spyOn(IDBObjectStore.prototype, "put")
        try {
          await Promise.all(tabs.flatMap(tab => tab.connections.map(connection => connection.ready)))
          for(const seeds of initialized) expect(seeds).toHaveLength(1)
          const model: Record<string, string>[] = initialized.map(([seed]) => ({seed}))
          for(const tab of tabs) expect(tab.connections.map(c => value(c).toJSON())).toEqual(model)
          const reopen = async () => {
            const reader = new WidgetDataStorage(factory)
            const initialize = vi.fn()
            try {
              const connections = keys.map(key => reader.connect(key, initialize))
              await reader.flush()
              expect(initialize).not.toHaveBeenCalled()
              expect(connections.map(c => value(c).toJSON())).toEqual(model)
            }
            finally { reader.destroy() }
          }

          // Each writer owns its slots. The oracle is independent of Yjs's
          // tie-breaking, while both tabs write the same shared widget maps.
          for(const {tab, scope, slot, text, flush} of edits) {
            const field = tab + "-" + slot
            const data = value(tabs[tab].connections[scope])
            if(text === null) { data.delete(field); delete model[scope][field] }
            else { data.set(field, text); model[scope][field] = text }
            if(flush) await tabs[tab].store.flush()
          }
          await Promise.all(tabs.map(tab => tab.store.flush()))
          await reopen()

          const [writer, other] = tabs
          const status: string[] = []
          writer.connections[hot].observePersistence(({state}) => status.push(state))
          // Cross the 1 MiB threshold with a superseded value so the actual
          // checkpoint stays small. Abort *after* its put request succeeds.
          value(writer.connections[hot]).set("draft", "x".repeat(1024 * 1024))
          for(const connection of writer.connections) value(connection).set("draft", "final")
          const duringCheckpoint = (edit: (tx: IDBTransaction) => void) => {
            checkpoints.mockImplementationOnce(function(this: IDBObjectStore, ...args) {
              const request = put.apply(this, args)
              request.onsuccess = () => edit(this.transaction)
              return request
            })
          }
          duringCheckpoint(tx => {
            value(writer.connections[hot]).set("inFlight", "queued")
            tx.abort()
          })
          await expect(writer.store.flush()).rejects.toThrow("aborted")
          expect(status).toEqual(["saved", "pending", "error"])
          await reopen()

          // A stale local snapshot must not overwrite edits committed in a
          // different tab between the interrupted transaction and its retry.
          value(other.connections[hot]).set("concurrent", "late")
          await other.store.flush()
          model[hot].concurrent = "late"
          // A successful batch may only remove the prefix it captured.
          // This edit needs its own transaction before flush() can resolve.
          duringCheckpoint(() => value(writer.connections[1 - hot]).set("duringCommit", "keep"))
          await writer.store.flush()
          model[1 - hot].duringCommit = "keep"
          model[hot].inFlight = "queued"
          for(const scope of model) scope.draft = "final"
          expect(status.at(-1)).toBe("saved")
          await checkCheckpoint(factory, keys[hot])
          await reopen()
          // A delta from the old tab still references the compacted Yjs items.
          value(other.connections[hot]).set("concurrent", "after")
          await other.store.flush()
          model[hot].concurrent = "after"
          await reopen()
        }
        finally {
          checkpoints.mockRestore()
          for(const tab of tabs) tab.store.destroy()
        }
      }), propertyOptions(12))
  }
  finally { vi.useRealTimers() }
})
