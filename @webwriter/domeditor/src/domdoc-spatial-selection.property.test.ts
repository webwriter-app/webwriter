// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import * as Y from "yjs"
import {applyAwarenessUpdate, encodeAwarenessUpdate} from "y-protocols/awareness"
import {SharedDOMDoc} from "./domdoc"
import {propertyOptions} from "./property.test-utils"
import {$} from "./utility"

function open(root: HTMLElement, clientID: number, update?: Uint8Array | number[]) {
  const ydoc = new Y.Doc()
  ydoc.clientID = clientID
  if(update) Y.applyUpdate(ydoc, new Uint8Array(update))
  return new SharedDOMDoc(undefined, undefined, [], ["◆"], {root, ydoc})
}

function reset() {
  $.clearLayoutRanges()
  document.getSelection()!.removeAllRanges()
  document.body.replaceChildren()
  document.body.removeAttribute("class")
  document.documentElement.removeAttribute("id")
}

const action = fc.record({
  change: fc.constantFrom("after", "before", "replace", "remove"),
  index: fc.integer({min: 0, max: 5}),
  reload: fc.boolean(),
})
const surface = (root: HTMLElement) => root.querySelector("section") ?? root
const items = () => Array.from(surface(document.body).children, element => element.id)

it.each(["replace primary", "remove both"])("restores a surviving primary or a caret after a single remote transaction (%s)", change => {
  document.body.className = "ww-canvas"
  document.body.innerHTML = '<p id="a">A</p><p id="b">B</p><p id="c">C</p>'
  const local = open(document.body, 1)
  const peer = open(document.implementation.createHTMLDocument("").body, 2, Y.encodeStateAsUpdate(local.doc))
  try {
    $.selectElements([document.getElementById("a")!, document.getElementById("c")!])
    const saved = local.snapshot().selection
    const [a, , c] = Array.from(peer.root.children)
    const replace = change === "replace primary"
    if(replace) a.replaceWith(a.cloneNode(true))
    else { a.remove(); c.remove() }
    peer.flushDOMChanges()
    Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(peer.doc))
    const check = () => {
      const selection = document.getSelection()!
      expect(selection.rangeCount).toBe(1)
      expect(selection.isCollapsed).toBe(!replace)
      expect($.selectedElements.map(element => element.id)).toEqual(replace ? ["c"] : [])
      for(const points of [selection, local.domSelection, local.domSelectionForClient(local.awareness.clientID)]) {
        expect(points?.anchorNode === document.body && points.focusNode === document.body).toBe(true)
        expect([points?.anchorOffset, points?.focusOffset]).toEqual(replace ? [2, 3] : [0, 0])
      }
    }
    check()
    $.selectDocumentStart()
    local.restoreSelection(saved)
    check()
    $.delete()
    local.flushDOMChanges()
    expect(items()).toEqual(replace ? ["a", "b"] : ["b"])
  }
  finally { local.destroy(); peer.destroy(); reset() }
})

it("keeps surviving ranges when a peer removes the parent of the primary range", () => {
  document.body.className = "ww-canvas"
  document.body.innerHTML = '<div><p id="a">A</p></div><div><p id="b">B</p><p id="c">C</p></div>'
  const local = open(document.body, 1)
  const peer = open(document.implementation.createHTMLDocument("").body, 2, Y.encodeStateAsUpdate(local.doc))
  try {
    $.selectElements([document.getElementById("a")!, document.getElementById("c")!])
    const saved = local.snapshot().selection!
    const survivor = document.getElementById("c")!
    survivor.title = "local"
    local.flushDOMChanges()
    peer.root.children[0].remove()
    peer.flushDOMChanges()
    Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(peer.doc))
    const check = () => {
      expect($.selectedElements).toEqual([survivor])
      expect(local.domSelection?.anchorNode).toBe(survivor.parentNode)
      expect(local.domSelectionForClient(local.awareness.clientID)?.focusOffset).toBe(2)
    }
    check()
    const text = document.getElementById("b")!.firstChild!
    const other = saved.ranges!.slice(1)
    const item = {client: 999, clock: 0}
    const unknown = {anchor: {...saved.anchor as object, item}, focus: {...saved.focus as object, item}}
    for(const invalid of [
      {...saved, anchor: {}, focus: {}},
      {...saved, ranges: other},
      {...unknown, ranges: [unknown, ...other]},
    ]) {
      document.getSelection()!.collapse(text, 1)
      local.restoreSelection(invalid)
      expect(local.domSelection).toBeNull()
      expect(document.getSelection()!.anchorNode).toBe(text)
      expect(document.getSelection()!.anchorOffset).toBe(1)
    }
    local.restoreSelection(saved)
    check()
    for(const step of ["undo", "redo"] as const) {
      document.getSelection()!.collapse(text, 1)
      local.updateLocalSelection()
      local[step]()
      expect(survivor.title).toBe(step === "undo" ? "" : "local")
      check()
    }
    document.body.removeAttribute("class")
    local.flushDOMChanges()
    document.getSelection()!.collapse(text, 1)
    local.restoreSelection(saved)
    expect(document.getSelection()!.anchorNode === text).toBe(true)
    expect(document.getSelection()!.anchorOffset).toBe(1)
  }
  finally { local.destroy(); peer.destroy(); reset() }
})

it.each([false, true])("anchors a selection made directly in Yjs to the same element on both sides (backward: %s)", backwards => {
  document.body.innerHTML = "<p>A</p><p>B</p>"
  const local = open(document.body, 1)
  const peer = open(document.implementation.createHTMLDocument("").body, 2, Y.encodeStateAsUpdate(local.doc))
  try {
    const [anchor, focus] = backwards ? [1, 0] : [0, 1]
    local.setSelection(local.body, anchor, local.body, focus)
    applyAwarenessUpdate(peer.awareness, encodeAwarenessUpdate(local.awareness, [local.awareness.clientID]), "remote")
    const a = peer.root.firstElementChild!
    a.after(peer.root.ownerDocument.createElement("hr"))
    a.before(peer.root.ownerDocument.createElement("hr"))
    peer.flushDOMChanges()
    const remote = peer.domSelectionForClient(local.awareness.clientID)
    expect([remote?.anchorOffset, remote?.focusOffset]).toEqual([anchor + 1, focus + 1])
    Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(peer.doc))
    local.writeSelection()
    expect([$.anchorOffset, $.focusOffset]).toEqual([anchor + 1, focus + 1])
    expect($.copy().textContent).toBe("A")
  }
  finally { local.destroy(); peer.destroy(); reset() }
})

it("keeps ignored editor siblings out of an exact selection", () => {
  document.body.className = "ww-canvas"
  document.body.innerHTML = '<p id="a">A</p><span data-webwriter-editor-only></span><p id="b">B</p><p id="c">C</p>'
  const local = open(document.body, 1)
  try {
    $.selectElements([document.getElementById("a")!, document.getElementById("c")!])
    const snapshot = local.snapshot()
    $.selectDocumentStart()
    local.restoreSelection(snapshot.selection)
    expect($.selectedElements.map(node => node.id)).toEqual(["a", "c"])
    local.readDomMutation({type: "selection", anchorNode: document.body, anchorOffset: 1, focusNode: document.body})
    $.selectDocumentStart()
    local.writeSelection()
    expect($.selectedElements.map(node => node.id)).toEqual(["a"])
    expect(document.getSelection()!.anchorOffset).toBe(1)
    expect(document.getSelection()!.focusOffset).toBe(0)
  }
  finally { local.destroy(); reset() }
})

it("keeps single, adjacent and disjoint layout selections on their original items across collaboration, reload and history", () => {
  fc.assert(fc.property(fc.boolean(), fc.boolean(), fc.subarray(["a", "b", "c", "d", "e"], {minLength: 1}),
    fc.array(action, {minLength: 1, maxLength: 4}), (slides, backwards, chosen, steps) => {
      document.body.className = slides ? "ww-slides" : "ww-canvas"
      const order = ["a", "b", "c", "d", "e"]
      const markup = order.map(id => `<p id="${id}">${id}</p>`).join("")
      document.body.innerHTML = slides ? `<div class="ww-slides-viewport"><section>${markup}</section></div>` : markup
      let local = open(document.body, 1)
      const peer = open(document.implementation.createHTMLDocument("").body, 2, Y.encodeStateAsUpdate(local.doc))
      const selection = document.getSelection()!
      const selected = () => chosen.filter(id => order.includes(id))
      const check = () => {
        expect(items()).toEqual(order)
        const ids = selected()
        expect($.selectedElements.map(element => element.id)).toEqual(ids)
        if(!ids.length) {
          expect(selection.rangeCount).toBe(1)
          expect(selection.isCollapsed).toBe(true)
          expect(selection.anchorNode === surface(document.body)).toBe(true)
          return
        }
        const index = order.indexOf(ids[0])
        const offsets = backwards && ids[0] === chosen[0] ? [index + 1, index] : [index, index + 1]
        const container = surface(document.body)
        for(const points of [selection, local.domSelection]) {
          expect(points?.anchorNode === container && points.focusNode === container).toBe(true)
          expect([points?.anchorOffset, points?.focusOffset]).toEqual(offsets)
        }
        expect($.ranges.map(range => [range.startOffset, range.endOffset])).toEqual(ids.map(id => {
          const i = order.indexOf(id)
          return [i, i + 1]
        }))
        expect($.copy().textContent).toBe(ids.join(""))
      }
      try {
        $.selectElements(chosen.map(id => document.getElementById(id)!))
        if(backwards) {
          const {startContainer, startOffset, endContainer, endOffset} = $.range
          selection.setBaseAndExtent(endContainer, endOffset, startContainer, startOffset)
        }
        local.updateLocalSelection()
        check()
        for(const [i, {change, index, reload}] of steps.entries()) {
          if(reload) {
            const snapshot = local.snapshot()
            local.destroy()
            reset()
            local = open(document.body, i + 3, snapshot.update)
            local.restoreSelection(snapshot.selection)
            check()
          }
          // Resolve the previous awareness packet on the already edited peer.
          const id = local.awareness.clientID
          const packet = encodeAwarenessUpdate(local.awareness, [id])
          const primary = selected()[0]
          const at = index % order.length, target = surface(peer.root).children[at]
          const node = peer.root.ownerDocument.createElement("p")
          node.id = node.textContent = `remote-${i}`
          if(change === "remove") { target.remove(); order.splice(at, 1) }
          else if(change === "replace") { target.replaceWith(node); order[at] = node.id }
          else {
            target[change](node)
            order.splice(change === "before" ? at : at + 1, 0, node.id)
          }
          peer.flushDOMChanges()
          applyAwarenessUpdate(peer.awareness, packet, "remote")
          const points = peer.domSelectionForClient(id)
          if(order.includes(primary)) {
            const start = order.indexOf(primary)
            const offsets = backwards && primary === chosen[0] ? [start + 1, start] : [start, start + 1]
            expect(points?.anchorNode === surface(peer.root) && points.focusNode === surface(peer.root)).toBe(true)
            expect([points?.anchorOffset, points?.focusOffset]).toEqual(offsets)
          }
          else {
            expect(points?.anchorNode === surface(peer.root) && points.focusNode === surface(peer.root)).toBe(true)
            expect(points?.anchorOffset).toBe(points?.focusOffset)
          }
          Y.applyUpdate(local.doc, Y.encodeStateAsUpdate(peer.doc))
          check()
        }
        const remaining = order.filter(id => !chosen.includes(id))
        $.delete()
        local.flushDOMChanges()
        expect(items()).toEqual(remaining)
        if(selected().length) {
          local.undo()
          check()
          local.redo()
          expect(items()).toEqual(remaining)
        }
      }
      finally { local.destroy(); peer.destroy(); reset() }
    }), {...propertyOptions(40), examples: [
      [false, false, ["a", "c"], [{change: "after", index: 0, reload: false}]],
      [false, true, ["a", "b", "c"], [{change: "after", index: 0, reload: true}, {change: "remove", index: 0, reload: true}]],
      [true, true, ["a", "c"], [{change: "replace", index: 1, reload: true}]],
      [false, true, ["a"], [{change: "replace", index: 0, reload: true}]],
      [true, true, ["a", "c"], [{change: "remove", index: 0, reload: false}, {change: "after", index: 1, reload: true}]],
      [false, false, ["e"], [{change: "before", index: 4, reload: false}, {change: "after", index: 5, reload: true}]],
    ]})
})
