// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import * as Y from "yjs"
import {checkCaptureGesture, endings} from "../tests/selection-gestures"
import {createSelectionHarness} from "./features/selection.test-utils"
import {hasPresentationState, presentationStateElements} from "./presentation-state.js"
import {editorTrace, propertyOptions} from "./property.test-utils"
import {$} from "./utility"

it("keeps widget focus independent of unfinished gestures and preserves the private input range", editorTrace, () => {
  const {setup, teardown, el} = createSelectionHarness(vi)
  const {editor} = setup()
  const gesture = fc.record({
    ending: fc.constantFrom(...endings), backwards: fc.boolean(), nested: fc.boolean(), optOut: fc.boolean(), refresh: fc.boolean(),
  })
  try {
    fc.assert(fc.property(gesture, attempt => {
      const widget = el("answer-widget")
      try { checkCaptureGesture(editor, widget, attempt) }
      finally { widget.remove() }
    }), {...propertyOptions(18), examples: [[{ending: "outside", backwards: false, nested: false, optOut: false, refresh: false}]]})
  }
  finally { teardown() }
})

it("recognizes a new control after cancellation even without focus events at the host", () => {
  const {setup, teardown, el} = createSelectionHarness(vi)
  const stop = (event: Event) => event.stopImmediatePropagation()
  window.addEventListener("focusin", stop, true)
  window.addEventListener("focusout", stop, true)
  try {
    const {editor} = setup()
    checkCaptureGesture(editor, el("answer-widget"), {
      ending: "cancel", nested: true, optOut: false, backwards: true, refresh: true,
    })
  }
  finally {
    window.removeEventListener("focusin", stop, true)
    window.removeEventListener("focusout", stop, true)
    teardown()
  }
})

it("releases a selected section when the user reverses the range before selectionchange", () => {
  const {setup, teardown, el} = createSelectionHarness(vi)
  const {feature} = setup()
  try {
    const quote = el("blockquote")
    quote.innerHTML = "<p>First</p><p>Second</p>"
    const text = quote.firstChild!.firstChild!, native = document.getSelection()!
    native.setBaseAndExtent(text, 1, text, 4)
    expect(feature.selectSectionElement(quote)).toBe(true)
    // Hold Happy DOM's synchronous notification until the next command has
    // read the target, as in browsers that queue the native selection event.
    $.isSettingRanges = true
    try { native.setBaseAndExtent(text, 4, text, 1) }
    finally { $.isSettingRanges = false }
    expect(feature.selectedSectionElement).toBeNull()
    document.dispatchEvent(new Event("selectionchange"))
    expect(hasPresentationState(quote, "element-selected")).toBe(false)
    expect(native.toString()).toBe("irs")
  }
  finally { teardown() }
})

it("keeps a single selection owner through every pair of modes, including repeated notifications", editorTrace, async () => {
  const {setup, teardown, el} = createSelectionHarness(vi)
  const {editor, feature} = setup()
  try {
    editor.schema.extendWidgets([{tagName: "focus-widget", editingConfig: {content: "flow*"}}])
    const quote = el("blockquote")
    quote.innerHTML = "<focus-widget><p>First</p><p>Second</p><table><tbody><tr><td>A</td><td>B</td></tr></tbody></table><p></p></focus-widget>"
    const widget = quote.firstElementChild!, first = widget.firstElementChild!, empty = widget.lastElementChild!
    const cells = Array.from(widget.querySelectorAll("td")), table = editor.features.table
    const text = first.firstChild!, native = document.getSelection()!
    editor.doc.syncFromDOM()
    const html = editor.toHTML(true), mirror = Y.encodeStateAsUpdate(editor.doc.doc)
    const modes = ["caret", "forward", "backward", "empty", "gap", "node", "capture", "section", "cells"] as const
    type Mode = typeof modes[number]
    const apply = (mode: Mode) => {
      if(mode === "capture") feature.captureElement(widget)
      else if(mode === "node") feature.selectElement(widget)
      else if(mode === "section") expect(feature.selectSectionElement(quote)).toBe(true)
      else if(mode === "cells") expect(table.selectCells(cells[0], cells[1])).toBe(true)
      else {
        if(mode === "empty") native.collapse(empty, 0)
        else if(mode === "gap") $.selectGap(first, "after")
        else native.setBaseAndExtent(text, mode === "backward" ? 4 : 1, text, mode === "forward" ? 4 : 1)
      }
    }

    const check = async (mode: Mode, trace: string) => {
      const owner = mode === "section" ? quote : mode === "capture" || mode === "node" ? widget : null
      const caret = mode === "gap" || mode === "capture" ? mode : owner ? "node" : null
      const markers = {
        "element-selected": owner,
        "element-capture-selected": mode === "capture" ? widget : null,
        "empty-selected": mode === "empty" ? empty : null,
        "gap-before-selected": null,
        "gap-after-selected": mode === "gap" ? first : null,
        "text-selected": ["caret", "forward", "backward"].includes(mode) ? first : null,
      }
      const endpoints = [native.anchorNode, native.anchorOffset, native.focusNode, native.focusOffset]
      expect(table.hasCellSelection, trace).toBe(mode === "cells")
      document.dispatchEvent(new Event("selectionchange"))
      await Promise.resolve() // Table markers are reconciled in a microtask.
      feature.processSelection(false, {scrollIntoView: false, refreshGraphic: false})
      expect(native.anchorNode === endpoints[0] && native.anchorOffset === endpoints[1]
        && native.focusNode === endpoints[2] && native.focusOffset === endpoints[3], trace).toBe(true)
      expect(feature.captureSelectedElement === markers["element-capture-selected"], trace).toBe(true)
      expect(feature.selectedSectionElement === (mode === "section" ? quote : null), trace).toBe(true)
      expect(hasPresentationState(document.body, "table-cell-selection"), trace).toBe(mode === "cells")
      const selectedCells = presentationStateElements(document, "table-cell-selected")
      expect(selectedCells.length, trace).toBe(mode === "cells" ? cells.length : 0)
      if(mode === "cells") expect(cells.every(cell => selectedCells.includes(cell)), trace).toBe(true)
      for(const [marker, target] of Object.entries(markers)) {
        const marked = presentationStateElements(document, marker)
        expect(marked.length, trace + " " + marker).toBe(target ? 1 : 0)
        if(target) expect(marked[0] === target, trace + " " + marker).toBe(true)
      }
      expect(hasPresentationState(document.body, "node-selection-active"), trace).toBe(Boolean(owner))
      expect(hasPresentationState(document.body, "gap-caret-visible"), trace).toBe(mode === "gap")
      const visible = editor.appendix.querySelectorAll('[part~="selection-caret"]:not([visibility="hidden"])')
      expect(visible.length, trace).toBe(caret ? 1 : 0)
      if(caret) expect(visible[0].getAttribute("part"), trace).toContain(`selection-caret-${caret}`)
    }
    for(const from of modes) for(const to of modes) {
      // Start each pair at a distinct caret. Replaying a section's unchanged
      // native endpoints is a delayed notification, not a new text choice.
      native.collapse(text, 0)
      feature.revealSelection()
      apply(from)
      await check(from, from)
      apply(to)
      await check(to, `${from} → ${to}`)
    }
    const caret = feature.selectionCaret!
    feature.disable()
    expect(presentationStateElements(document, "element-selected", "node-selection-active")).toHaveLength(0)
    expect(caret.isConnected).toBe(false)
    editor.doc.flushDOMChanges()
    expect(editor.toHTML(true)).toBe(html)
    expect(Y.encodeStateAsUpdate(editor.doc.doc)).toEqual(mirror)
  }
  finally { teardown() }
})
