// @vitest-environment happy-dom
import {IDBFactory, IDBKeyRange, IDBObjectStore} from "fake-indexeddb"
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import * as Y from "yjs"
import {LiveSession, type LiveSessionFeedback, type LiveSessionStep} from "./live-session"
import {acceptLearnerUpdate} from "./live-session-permissions.js"
import {deleteRecoveredSession, listRecoveredSessions, LiveSessionRecovery, readRecoveredSession} from "./live-session-recovery"
import {parseLiveSessionReplay, serializeLiveSessionReplay} from "./live-session-replay"
import {propertyOptions} from "./property.test-utils"

const text = fc.string({unit: "binary", maxLength: 20})
const action = fc.record({
  learner: fc.constantFrom("ada" as const, "lin" as const),
  answer: text,
  feedback: fc.option(text),
  reconnect: fc.boolean(),
  retry: fc.boolean(),
  flush: fc.constantFrom("later", "queue", "wait"),
})

// Fail after IndexedDB has executed the puts but before it commits them.
// A failed final batch must leave both the old sequence and old data readable.
async function interruptFinish(journal: LiveSessionRecovery) {
  const put = IDBObjectStore.prototype.put
  const spy = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function(this: IDBObjectStore, ...args) {
    const request = put.apply(this, args)
    if(this.name === "sessions") request.addEventListener("success", () => this.transaction.abort())
    return request
  })
  try { await journal.finish() }
  finally { spy.mockRestore() }
}

it("recovers the active document with its own submissions after switching back", async () => {
  vi.stubGlobal("indexedDB", new IDBFactory())
  vi.stubGlobal("IDBKeyRange", IDBKeyRange)
  vi.stubGlobal("navigator", {})
  const host = new LiveSession({id: "multi-recovery", role: "host", documentKey: "a", baseHTML: "<p>First</p>"})
  const learner = new LiveSession({id: host.id, role: "learner"})
  const journal = new LiveSessionRecovery(host, Date.now(), "Set", error => { throw error })
  try {
    const first = learner.publish({kind: "submission", answers: [["choice", "One"]]})
    await journal.flush()
    host.switchDocument({key: "b", baseHTML: "<p>Second</p>"})
    learner.publish({kind: "submission", answers: [["choice", "Two"]]})
    host.switchDocument({key: "a", baseHTML: "<p>First</p>"})
    await journal.finish()
    const [record] = await listRecoveredSessions()
    const recovered = await readRecoveredSession(record)
    expect(recovered.baseHTML).toContain("First")
    expect(recovered.steps).toEqual([first])
  }
  finally {
    await journal.finish()
    host.destroy()
    learner.destroy()
    vi.unstubAllGlobals()
  }
})

it("recovers each committed submission and private reply once across reconnects, retries and aborted writes", async () => {
  await fc.assert(fc.asyncProperty(text, fc.array(action, {minLength: 1, maxLength: 8}), fc.boolean(), async (initial, actions, abort) => {
    vi.stubGlobal("indexedDB", new IDBFactory())
    vi.stubGlobal("IDBKeyRange", IDBKeyRange)
    vi.stubGlobal("navigator", {}) // Exercise the heartbeat fallback without Web Locks.
    let time = 1000
    const clock = vi.spyOn(Date, "now").mockImplementation(() => time)
    const id = "journal"
    const join = (name: string) => new LiveSession({id, role: "learner", learner: {id: name, name, color: "#123"}})
    const peers = {ada: join("ada"), lin: join("lin")}
    const submissions: LiveSessionStep[] = [], replies: LiveSessionFeedback[] = []
    const submit = (learner: keyof typeof peers, value: string) => {
      const step = peers[learner].publish({kind: "submission", answers: [["choice", value]]})
      submissions.push({id: step.id, time, learner, kind: "submission", answers: [["choice", value]]})
    }
    // The host can bootstrap from work a learner authored before connecting.
    submit("ada", initial)
    const host = new LiveSession({id, role: "host", baseHTML: "<p>Lesson</p>"})
    const errors: Error[] = []
    const journal = new LiveSessionRecovery(host, time, "Recovery", error => errors.push(error))
    try {
      for(const {learner, answer, feedback, reconnect, retry, flush} of actions) {
        time++
        if(reconnect) {
          peers[learner].destroy()
          peers[learner] = join(learner)
        }
        submit(learner, answer)
        if(retry) {
          const history = Y.encodeStateAsUpdate(peers[learner].doc)
          expect(acceptLearnerUpdate(host.doc, history, learner)).toBe(true)
          Y.applyUpdate(host.doc, history)
        }
        if(feedback !== null) {
          const before = Y.encodeStateAsUpdate(host.doc)
          const reply = host.sendFeedback(learner, "Reply " + feedback)
          expect(reply).not.toBeNull()
          replies.push(reply!)
          expect(Y.encodeStateAsUpdate(host.doc)).toEqual(before)
        }
        // Independent clients can interleave differently in Y.Array.
        expect(host.steps).toHaveLength(submissions.length)
        expect(host.steps).toEqual(expect.arrayContaining(submissions))
        for(const name of ["ada", "lin"] as const) {
          expect(peers[name].steps.every(step => step.learner === name)).toBe(true)
          expect(peers[name].feedback).toEqual(replies.filter(message => message.participant === name))
        }
        if(flush === "queue") void journal.flush()
        if(flush === "wait") await journal.flush()
      }

      await Promise.resolve() // LiveSession batches change notifications in a microtask.
      await journal.flush()
      expect(errors).toEqual([])
      expect(await listRecoveredSessions()).toEqual([])
      // Simulate heartbeat expiry without running the writer's timers.
      time += 16000
      const [prefix] = await listRecoveredSessions()
      expect(prefix).toMatchObject({id, finished: false})
      const committed = host.steps
      submit("lin", "after last commit")
      const partial = await readRecoveredSession(prefix)
      expect(partial.steps).toEqual(committed)
      expect(partial.feedback).toEqual(replies)
      if(abort) await interruptFinish(journal)
      else await journal.finish()
      expect(errors).toHaveLength(abort ? 1 : 0)
      const [record] = await listRecoveredSessions()
      if(abort) expect(record).toEqual(prefix)
      else expect(record).toMatchObject({id, finished: true, sequence: prefix.sequence + 1})
      const replay = await readRecoveredSession(record)
      const expected = abort ? committed : submissions
      expect(replay.steps).toHaveLength(expected.length)
      expect(replay.steps).toEqual(expect.arrayContaining(expected))
      expect(replay.feedback).toEqual(replies)
      expect(parseLiveSessionReplay(serializeLiveSessionReplay(replay))).toEqual(replay)
      expect((await readRecoveredSession(prefix)).steps).toEqual(committed)
      await deleteRecoveredSession(id)
      expect(await listRecoveredSessions()).toEqual([])
      await expect(readRecoveredSession(record)).rejects.toThrow("incomplete")
    }
    finally {
      await journal.finish()
      host.destroy()
      peers.ada.destroy()
      peers.lin.destroy()
      clock.mockRestore()
      vi.unstubAllGlobals()
    }
  }), propertyOptions(20))
})
