import {test} from "node:test"
import assert from "node:assert/strict"
import {settled} from "./dom.js"

const {widgetInternals, withWidgetRuntime, withStatePreservingMoves} = await import("../index.js")

test("native observation keeps framework callbacks separate from authored snapshot fields", () => {
  class Framework extends HTMLElement {
    static observedAttributes = ["framework-prop", "lang"]
    changes = []
    attributeChangedCallback(name, before, value) { this.changes.push([name, before, value]) }
  }
  class Label extends withWidgetRuntime(Framework) {
    static get observedAttributes() { return [...super.observedAttributes, "label"] }
  }
  customElements.define("test-native-label", Label)
  const host = document.createElement("test-native-label")
  document.body.append(host)
  try {
    const {getSnapshot, subscribe} = host.widgetRuntime
    const first = getSnapshot()
    assert.deepEqual(first.attributes, {label: null})
    const snapshots = []
    const stop = subscribe(() => snapshots.push(getSnapshot()))
    host.setAttribute("framework-prop", "framework")
    assert.equal(getSnapshot(), first)
    assert.equal(snapshots.length, 0)
    host.setAttribute("label", "A")
    assert.deepEqual(snapshots.map(snapshot => snapshot.attributes), [{label: "A"}])
    host.lang = "fr"
    assert.equal(getSnapshot().lang, "fr")
    assert.equal(getSnapshot().attributes, snapshots[0].attributes)
    assert.deepEqual(host.changes, [["framework-prop", null, "framework"], ["lang", null, "fr"]])
    stop()
    host.removeAttribute("label")
    assert.equal(snapshots.length, 2)
  }
  finally { host.remove() }
})

test("only opted-in moves refresh inherited context and chain the base callback", () => {
  class Base extends withWidgetRuntime(HTMLElement) {
    moves = []
    connectedMoveCallback() { this.moves.push(this.widgetRuntime.getSnapshot().lang) }
  }
  class Plot extends withStatePreservingMoves(Base) {}
  assert.equal("connectedMoveCallback" in withWidgetRuntime(HTMLElement).prototype, false)
  customElements.define("test-native-plot", Plot)
  const parent = document.createElement("section")
  const host = document.createElement("test-native-plot")
  parent.lang = "fr"
  parent.append(host)
  document.body.append(parent)
  try {
    const {getSnapshot, subscribe} = host.widgetRuntime
    const seen = []
    const stop = subscribe(() => seen.push(getSnapshot().lang))
    parent.lang = "de"
    host.connectedMoveCallback()
    assert.deepEqual(seen, ["de"])
    assert.deepEqual(host.moves, ["de"])
    stop()
  }
  finally { parent.remove() }
})

test("one attachment is shared for forms, states and accessibility, including an existing attachment", () => {
  const host = document.createElement("div")
  let attachments = 0
  host.attachInternals = () => ({attachment: ++attachments})
  const internals = widgetInternals(host)
  assert.equal(widgetInternals(host, internals), internals)
  assert.equal(widgetInternals(host), internals)
  assert.throws(() => widgetInternals(host, {}), TypeError)
  assert.equal(attachments, 1)
  const second = document.createElement("div")
  const existing = {states: new Set()}
  assert.equal(widgetInternals(second, existing), existing)
  assert.equal(widgetInternals(second), existing)
})

test("one local change publishes once, unrelated slotted content leaves the snapshot alone", async () => {
  class Counter extends withWidgetRuntime(HTMLElement) {}
  customElements.define("test-native-counter", Counter)
  const host = document.createElement("test-native-counter")
  host.innerHTML = '<script slot="data" type="application/json">{}</script>'
  document.body.append(host)
  try {
    const {getSnapshot, subscribe} = host.widgetRuntime
    const values = []
    const stop = subscribe(() => values.push(getSnapshot().data))
    host.widgetRuntime.data = '{"count":1}'
    assert.deepEqual(values, ['{"count":1}'])
    host.append(document.createElement("p"))
    await settled()
    assert.equal(values.length, 1)
    host.firstElementChild.textContent = '{"count":2}'
    await settled()
    assert.deepEqual(values, ['{"count":1}', '{"count":2}'])
    stop()
  }
  finally { host.remove() }
})
