import type {DOMEditor} from "../src/domeditor"
import {filterLiveSessionDocument, writeDistributionConfig} from "../src/distribution-dom"

export function glyph(text: Node, offset: number) {
  const range = document.createRange()
  range.setStart(text, offset)
  range.setEnd(text, offset + 1)
  const rect = range.getBoundingClientRect()
  if(!(rect.width > 0 && rect.height > 0)) throw new Error("Missing text hit target")
  return {clientX: rect.left + 1, clientY: rect.top + rect.height / 2}
}

export function textDragFixture(editor: DOMEditor) {
  const scroller = document.createElement("details")
  scroller.open = true
  scroller.style.cssText = "height:228px;overflow:auto;margin:48px;font:20px/42px monospace"
  scroller.innerHTML = "<summary>Text selection</summary>" + ["Alpha", "Bravo", "Charm", "Delta", "Early", "Flame", "Grace"]
    .map(word => `<p style="font:20px/42px monospace;margin:0;padding:0">${word} text</p>`).join("")
  document.body.replaceChildren(scroller)
  editor.doc.syncFromDOM()
  const rows = scroller.querySelectorAll("p"), selection = document.getSelection()!
  const expectFocus = (index: number, offset: number) => {
    if(selection.anchorNode !== rows[2].firstChild || selection.anchorOffset !== 3
      || selection.focusNode !== rows[index].firstChild || selection.focusOffset !== offset) {
      const row = Array.from(rows).findIndex(p => p.contains(selection.focusNode))
      throw new Error(`Expected 2:3 to ${index}:${offset}, got ${selection.anchorOffset} to ${row}:${selection.focusOffset} "${selection}"`)
    }
  }
  const before = scroller.textContent!
  const expectEdit = () => {
    // The inserted character can occupy its own text node. Check both the
    // surviving paragraph and the logical caret, independent of node splits.
    const [left, right] = before.split("rm textDelta ")
    const prefix = document.createRange()
    prefix.selectNodeContents(scroller)
    if(selection.anchorNode && scroller.contains(selection.anchorNode)) prefix.setEnd(selection.anchorNode, selection.anchorOffset)
    if(!selection.isCollapsed || prefix.toString() !== left + "X" || scroller.textContent !== left + "X" + right
      || rows[2].textContent !== "ChaXtext" || rows[3].isConnected || !rows[2].contains(selection.anchorNode)) {
      throw new Error(`Unexpected edit after Escape: ${scroller.textContent} (before caret: "${prefix}")`)
    }
  }
  return {scroller, rows, original: scroller.innerHTML, before, expectFocus, expectEdit}
}

/** The Chromium smoke runner sends trusted input after the other checks
 * have destroyed their editors. Keep the same glyph targets and oracle. */
export async function mouseSelectionReplay() {
  const {DOMEditor} = await import("../src/domeditor")
  document.body.replaceChildren()
  const editor = new DOMEditor()
  const {scroller, rows, original, expectFocus, expectEdit} = textDragFixture(editor)
  document.body.focus({preventScroll: true})
  document.getSelection()!.collapse(rows[0].firstChild, 1)
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  await frame()
  return {
    points: [glyph(rows[2].firstChild!, 3), glyph(rows[3].firstChild!, 6), glyph(rows[1].firstChild!, 2)],
    async check(dragging: boolean) {
      await frame()
      expectFocus(3, 6)
      if(editor.features.selection.isInDragSelection !== dragging || scroller.innerHTML !== original) {
        throw new Error("Held press changed the document or lost drag ownership")
      }
    },
    async checkEdit() {
      await frame()
      expectEdit()
    },
    destroy() { editor.destroy() },
  }
}

export function privateCellSelection(editor: DOMEditor) {
  document.body.innerHTML = "<table><tbody><tr><th><strong>First</strong></th><td>Other</td></tr></tbody></table>"
  const first = document.querySelector("th")!, second = document.querySelector("td")!
  writeDistributionConfig(first, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
  editor.doc.syncFromDOM()
  editor.doc.stopCapturing()
  document.body.focus({preventScroll: true})
  if(!editor.features.table.selectCells(second, first)) throw new Error("Missing reverse cell selection")
  const check = (expected: string, caret = true) => {
    editor.doc.syncFromDOM()
    const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    filterLiveSessionDocument(live)
    if(document.querySelector("th")?.textContent !== expected || document.querySelector("td")?.textContent !== "Other"
      || live.body.textContent !== "Other") throw new Error(`Wrong cell edit or visibility for "${expected}": ${live.body.innerHTML}`)
    if(!caret) return
    const selection = document.getSelection()!
    const prefix = document.createRange()
    prefix.selectNodeContents(first)
    if(selection.anchorNode && first.contains(selection.anchorNode)) prefix.setEnd(selection.anchorNode, selection.anchorOffset)
    if(!selection.isCollapsed || !first.contains(selection.anchorNode) || prefix.toString() !== expected
      || editor.features.table.hasCellSelection) throw new Error(`Caret left the edited header for "${expected}"`)
  }
  const history = (expected: string) => {
    editor.doc.undo()
    check("First", false)
    editor.doc.redo()
    check(expected, false)
  }
  return {check, history}
}

export async function compositionReplay() {
  const {DOMEditor} = await import("../src/domeditor")
  document.body.replaceChildren()
  const editor = new DOMEditor()
  const {check, history} = privateCellSelection(editor)
  return {check, history, destroy() { editor.destroy() }}
}

export const endings = ["click", "cancel", "move", "drag", "outside", "second-touch"] as const
export type Gesture = {ending: typeof endings[number], backwards: boolean, nested: boolean, optOut: boolean, refresh: boolean}

/** Drive the same focus and click contract in Vitest and a live editing frame.
 * The browser may deliver selectionchange before the click or after it. */
export function checkCaptureGesture(editor: DOMEditor, widget: HTMLElement, gesture: Gesture) {
  const {ending, backwards, nested, optOut, refresh} = gesture
  const doc = widget.ownerDocument, view = doc.defaultView!
  const selection = editor.features.selection
  const root = widget.shadowRoot ?? widget.attachShadow({mode: "open"})
  const controls = doc.createElement("div")
  if(optOut) controls.dataset.wwCaptureSelection = "false"
  const field = doc.createElement("input"), next = doc.createElement("input")
  field.setAttribute("aria-label", "Answer")
  next.setAttribute("aria-label", "Second answer")
  field.value = "A😀 test"
  if(nested) {
    const component = doc.createElement("nested-controls")
    controls.append(component)
    component.attachShadow({mode: "open"}).append(field)
  }
  else controls.append(field)
  root.replaceChildren(controls, next, doc.createElement("slot"))
  const init = {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: 7,
    clientX: 10, clientY: 10, isPrimary: true, pointerType: ending === "second-touch" ? "touch" : "mouse"}
  const pointer = (kind: string, extra: PointerEventInit = {}) =>
    field.dispatchEvent(new view.PointerEvent(kind, {...init, ...extra}))
  const direction = backwards ? "backward" : "forward"
  const check = (phase: string, expected: boolean) => {
    if(refresh) doc.dispatchEvent(new view.Event("selectionchange"))
    selection.processSelection(false, {scrollIntoView: false})
    if(selection.captureSelectedWidget !== (expected ? widget : null)) {
      throw new Error(`${phase} expected capture=${expected} for ${JSON.stringify(gesture)}`)
    }
    if((field.getRootNode() as ShadowRoot).activeElement !== field || field.selectionStart !== 1
      || field.selectionEnd !== 5 || field.selectionDirection !== direction) {
      throw new Error(`${phase} changed the widget input's focus or directed selection`)
    }
  }

  selection.selectElement(widget)
  pointer("pointerdown", {buttons: 1})
  field.focus()
  field.setSelectionRange(1, 5, direction)
  check("press", false)
  if(ending === "cancel") pointer("pointercancel")
  if(ending === "move") pointer("pointermove", {buttons: 1, clientX: 40})
  if(ending === "drag") field.dispatchEvent(new view.Event("dragstart", init))
  if(ending === "second-touch") pointer("pointerdown", {isPrimary: false, pointerId: 8, buttons: 1})
  if(ending !== "cancel") pointer("pointerup")
  if(ending === "drag") field.dispatchEvent(new view.Event("dragend", init))
  check("release", false)
  // Even a trailing synthetic click cannot turn a cancelled drag into capture.
  const target = ending === "outside" ? doc.body : field
  target.dispatchEvent(new view.MouseEvent("click", init))
  check("click", ending === "click" && !optOut)
  const edit = new view.InputEvent("beforeinput", {...init, inputType: "deleteContentBackward"})
  field.dispatchEvent(edit)
  if(edit.defaultPrevented) throw new Error("Editor consumed a private input edit")
  check("private input", ending === "click" && !optOut)

  // A later independent focus must work even when no new pointerdown occurs.
  field.blur()
  next.focus()
  selection.processSelection(false, {scrollIntoView: false})
  if(root.activeElement !== next || selection.captureSelectedWidget !== widget) {
    throw new Error(`Fresh programmatic focus blocked after ${ending}`)
  }
  next.blur()
}
