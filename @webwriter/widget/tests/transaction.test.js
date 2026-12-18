import {test} from "node:test"
import assert from "node:assert/strict"
import {mount, settled} from "./dom.js"

const {transaction, transactionOpen} = await import("../transaction.js")

function record() {
  const seen = []
  const listener = event => {
    const {signal} = event.detail
    assert.equal(signal.aborted, false)
    seen.push("start")
    signal.addEventListener("abort", () => seen.push("end"), {once: true})
  }
  document.addEventListener("ww-transaction", listener)
  return {seen, stop: () => document.removeEventListener("ww-transaction", listener)}
}

test("a change is wrapped in one bubbling, composed lifetime", () => {
  const {host, remove} = mount()
  const {seen, stop} = record()
  try {
    const events = []
    host.addEventListener("ww-transaction", event => events.push(event))
    const result = transaction(host, () => {
      assert.equal(transactionOpen(host), true)
      seen.push("change")
      return 42
    })
    assert.equal(result, 42)
    assert.equal(transactionOpen(host), false)
    assert.deepEqual(seen, ["start", "change", "end"])
    assert.equal(events.length, 1)
    assert.equal(events[0].detail.signal.aborted, true)
    assert.equal(events[0].bubbles && events[0].composed, true)
  }
  finally { stop(); remove() }
})

test("nested calls for one host send only one lifetime, and a throw still ends it", () => {
  const {host, remove} = mount()
  const {seen, stop} = record()
  try {
    transaction(host, () => transaction(host, () => seen.push("inner")))
    assert.deepEqual(seen, ["start", "inner", "end"])
    seen.length = 0
    assert.throws(() => transaction(host, () => { throw new Error("failed") }), /failed/)
    assert.deepEqual(seen, ["start", "end"])
    assert.equal(transactionOpen(host), false)
  }
  finally { stop(); remove() }
})

test("a promise keeps the transaction open until it settles", async () => {
  const {host, remove} = mount()
  const {seen, stop} = record()
  try {
    let finish
    const done = transaction(host, () => new Promise(resolve => (finish = resolve)))
    assert.deepEqual(seen, ["start"])
    assert.equal(transactionOpen(host), true)
    finish("value")
    assert.equal(await done, "value")
    assert.deepEqual(seen, ["start", "end"])
    assert.equal(transactionOpen(host), false)
    await assert.rejects(transaction(host, () => Promise.reject(new Error("later"))), /later/)
    assert.equal(transactionOpen(host), false)
  }
  finally { stop(); remove() }
})

test("a detached host ends the original signal even after the event path is gone", async () => {
  const {host, outer, remove} = mount("<section>")
  const {seen, stop} = record()
  try {
    let finish
    const done = transaction(host, () => new Promise(resolve => (finish = resolve)))
    host.remove()
    await settled()
    assert.equal(transactionOpen(host), false)
    assert.deepEqual(seen, ["start", "end"])
    finish()
    await done
    assert.deepEqual(seen, ["start", "end"])
    assert.equal(outer.isConnected, true)
  }
  finally { stop(); remove() }
})

test("an outer change waits for a nested promise and survives a synchronous move", async () => {
  const {host, outer, remove} = mount()
  const {seen, stop} = record()
  try {
    let finish, nested
    transaction(host, () => {
      nested = transaction(host, () => new Promise(resolve => (finish = resolve)))
      host.remove()
      outer.append(host)
    })
    await settled()
    assert.equal(transactionOpen(host), true)
    assert.deepEqual(seen, ["start"])
    finish()
    await nested
    assert.deepEqual(seen, ["start", "end"])
  }
  finally { stop(); remove() }
})

test("removal before returning a promise closes the lifetime exactly once", async () => {
  const {host, remove} = mount()
  const {seen, stop} = record()
  try {
    let finish
    const pending = transaction(host, () => {
      host.remove()
      return new Promise(resolve => (finish = resolve))
    })
    await settled()
    assert.equal(transactionOpen(host), false)
    assert.deepEqual(seen, ["start", "end"])
    finish()
    await pending
    assert.deepEqual(seen, ["start", "end"])
  }
  finally { stop(); remove() }
})

test("the lifetime follows a move into another shadow root until removal", async () => {
  const {outer, host, remove} = mount()
  const first = outer.appendChild(document.createElement("div")).attachShadow({mode: "open"})
  const second = outer.appendChild(document.createElement("div")).attachShadow({mode: "open"})
  first.append(host)
  const {seen, stop} = record()
  try {
    let finish
    const pending = transaction(host, () => new Promise(resolve => (finish = resolve)))
    second.append(host)
    await settled()
    assert.equal(transactionOpen(host), true)
    host.remove()
    await settled()
    assert.equal(transactionOpen(host), false)
    finish()
    await pending
    assert.deepEqual(seen, ["start", "end"])
  }
  finally { stop(); remove() }
})
