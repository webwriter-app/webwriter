import {hasPresentationState, setPresentationState} from "../src/presentation-state.js"
import * as Y from "yjs"
import {DOMEditor} from "../src/domeditor"
import {sharedDOMBody} from "../src/domdoc"
import {defaultDocumentTheme} from "../src/document-themes"
import {filterLiveSessionDocument, writeDistributionConfig} from "../src/distribution-dom"
import {$, isOnApple} from "../src/utility"
import {checkCaptureGesture, endings, glyph, privateCellSelection, textDragFixture} from "./selection-gestures"

type Check = {name: string, error?: string}
const checks: Check[] = []
const params = new URLSearchParams(location.search)
const filter = params.get("filter")
const check = async (name: string, run: () => void | Promise<void>) => {
  if(filter && !name.includes(filter)) return
  if(params.has("run")) void fetch("/__native-progress", {method: "POST", body: name})
  try { await run(); checks.push({name}) }
  catch(error) { checks.push({name, error: String(error)}) }
}
const assert = (condition: unknown, message: string) => { if(!condition) throw new Error(message) }
const editor = new DOMEditor()
const selectionDetails = () => {
  const selection = document.getSelection()!
  return `${selection.anchorNode?.nodeName}:${selection.anchorOffset} through ${selection.focusNode?.nodeName}:${selection.focusOffset} (${document.activeElement?.localName}, ${editor.features.selection.captureSelectedElement?.localName ?? "no capture"})`
}
// Selection changes are dispatched as tasks. A WKWebView can suspend
// animation frames while obscured, even while it continues editing.
const nextTask = () => new Promise<void>(resolve => setTimeout(resolve, 0))

// Geometry checks need a real paint opportunity. Report a suspended view at
// the affected step instead of hanging until the entire browser run expires.
function layoutFrame(step: string) {
  return new Promise<void>((resolve, reject) => {
    const frame = requestAnimationFrame(() => { clearTimeout(timeout); resolve() })
    const timeout = setTimeout(() => {
      cancelAnimationFrame(frame)
      reject(new Error(`No animation frame for ${step} (visibility: ${document.visibilityState})`))
    }, 10000)
  })
}

await check("native Range and Selection", () => {
  const text = document.querySelector("#baseline")!.firstChild!
  const range = document.createRange()
  range.setStart(text, 1)
  range.setEnd(text, 2)
  const selection = document.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
  assert(selection.toString() === "t", `unexpected selection: ${selection}`)
})

await check("designMode editing", () => {
  const text = document.querySelector("#baseline")!.firstChild!
  document.getSelection()!.setBaseAndExtent(text, 1, text, 2)
  assert(document.designMode === "on", `expected designMode on, got ${document.designMode}`)
  assert(document.execCommand("insertText", false, "!") , "insertText was rejected")
  assert(document.querySelector("#baseline")!.textContent === "S!art", "native editing did not change the selected text")
})

await check("native selection survives an unrelated DOM edit", () => {
  const paragraph = document.createElement("p")
  paragraph.textContent = "Hello"
  const unrelated = document.createElement("aside")
  document.body.append(paragraph, unrelated)
  const text = paragraph.firstChild!, selection = document.getSelection()!
  const previous = selection.rangeCount ? selection.getRangeAt(0).cloneRange() : undefined
  try {
    selection.setBaseAndExtent(text, 1, text, 4)
    unrelated.append(document.createElement("span"))
    assert(selection.anchorNode === text && selection.anchorOffset === 1
      && selection.focusNode === text && selection.focusOffset === 4,
    "an unrelated DOM edit moved the native selection")
    assert(document.execCommand("insertText", false, "i"), "native replacement was rejected")
    assert(paragraph.textContent === "Hio", `native replacement changed the wrong text: ${paragraph.textContent}`)
    assert(selection.isCollapsed && paragraph.contains(selection.anchorNode), "caret left the edited paragraph")
  }
  finally {
    paragraph.remove()
    unrelated.remove()
    selection.removeAllRanges()
    if(previous) selection.addRange(previous)
  }
})

await check("atomic widget editability survives serialization", () => {
  const widget = document.createElement("smoke-widget")
  widget.setAttribute("contenteditable", "false")
  widget.textContent = "Atomic"
  document.body.append(widget)
  editor.doc.syncFromDOM()
  assert(editor.doc.body.toString().includes('contenteditable="false"'), "Yjs mirror lost contenteditable=false")
  assert(editor.toHTML(true).includes('<smoke-widget contenteditable="false">Atomic</smoke-widget>'), "serialized widget lost its atomic editability")
})

await check("shadow appendix stays out of authored serialization", () => {
  const artifact = document.createElement("span")
  artifact.id = "smoke-appendix-artifact"
  artifact.textContent = "Editor UI"
  editor.appendix.append(artifact)
  assert(editor.appendix.contains(artifact), "fixture was not added to the appendix")
  assert(!editor.toHTML().includes("smoke-appendix-artifact"), "appendix artifact leaked into serialized document")
})

await check("Yjs remote updates and local undo", () => {
  const remote = new Y.Doc()
  try {
    const original = document.querySelector("#baseline")!.textContent
    editor.doc.syncFromDOM()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc), "initial-sync")
    const body = sharedDOMBody(remote)
    const paragraph = body.firstChild as Y.XmlElement
    // Generic section wrappers (including aside) are unwrapped on receipt.
    // Use a supported block so we can check both structure and text after undo.
    const block = new Y.XmlElement("p")
    block.setAttribute("id", "remote")
    block.insert(0, [new Y.XmlText("Remote")])
    body.insert(body.length, [block])
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-client")
    const remoteVisible = () => document.body.querySelector("p#remote")?.textContent === "Remote"
    assert(editor.toHTML(true).includes("Remote") && remoteVisible(), "remote Yjs update did not reach the live document")
    editor.doc.stopCapturing()
    document.querySelector("#baseline")!.textContent = "Local"
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.doc.undo()
    assert(document.querySelector("#baseline")!.textContent === original, "local undo did not restore the state before the local edit")
    assert(remoteVisible(), "undo removed remote content")
    assert(paragraph.length > 0, "remote document was not initialized")
  }
  finally { remote.destroy() }
})

await check("SVG and MathML namespaces survive serialization", () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect")
  rect.setAttribute("width", "12")
  svg.append(rect)
  const math = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
  const mi = document.createElementNS("http://www.w3.org/1998/Math/MathML", "mi")
  mi.textContent = "x"
  math.append(mi)
  document.body.append(svg, math)
  const parsed = new DOMParser().parseFromString(editor.toHTML(), "text/html")
  assert(parsed.querySelector("svg")?.namespaceURI === "http://www.w3.org/2000/svg", "SVG namespace changed")
  assert(parsed.querySelector("math")?.namespaceURI === "http://www.w3.org/1998/Math/MathML", "MathML namespace changed")
})

await check("widget controls retain their selection across cancelled gestures and fresh focus", () => {
  const widget = document.createElement("answer-widget")
  document.body.replaceChildren(widget)
  for(const ending of endings) for(const optOut of [false, true]) {
    checkCaptureGesture(editor, widget, {ending, optOut, backwards: true, nested: true, refresh: true})
  }
})

function pointer(target: Element, type: string, device: "mouse" | "pen" | "touch", at: ReturnType<typeof glyph>) {
  const event = new PointerEvent(type, {bubbles: true, cancelable: true, composed: true, isPrimary: true,
    pointerType: device, pointerId: device === "mouse" ? 1 : device === "pen" ? 2 : 3,
    button: type === "pointermove" ? -1 : 0, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0, ...at})
  target.dispatchEvent(event)
  return event
}

await check("drag selection follows a stationary pointer through nested scrolling and reverses before typing", async () => {
  const {scroller, rows, original, before, expectFocus} = textDragFixture(editor)
  await layoutFrame("text drag layout")
  const forward = glyph(rows[3].firstChild!, 6)
  pointer(rows[2], "pointerdown", "mouse", glyph(rows[2].firstChild!, 3))
  try {
    pointer(document.body, "pointermove", "mouse", forward)
    expectFocus(3, 6)
    const transfer = new DragEvent("dragstart", {bubbles: true, cancelable: true})
    rows[2].firstChild!.dispatchEvent(transfer)
    assert(transfer.defaultPrevented, "a held press started moving the newly selected text")
    pointer(document.body, "pointerup", "pen", forward)
    assert(editor.features.selection.isInDragSelection, "a different pointer ended the drag")
    scroller.scrollTop = rows[4].getBoundingClientRect().top - rows[3].getBoundingClientRect().top
    await layoutFrame("scroll beneath the pointer")
    await layoutFrame("scrolled drag selection")
    expectFocus(4, 6)
    const reverse = glyph(rows[1].firstChild!, 2)
    pointer(document.body, "pointermove", "mouse", reverse)
    expectFocus(1, 2)
    pointer(document.body, "pointerup", "mouse", reverse)
  }
  finally {
    if(editor.features.selection.isInDragSelection) pointer(document.body, "pointercancel", "mouse", forward)
  }
  await nextTask()
  expectFocus(1, 2)
  assert(scroller.innerHTML === original && !editor.features.selection.isInDragSelection, "drag left active state or changed content")
  const edit = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "X"})
  document.body.dispatchEvent(edit)
  assert(edit.defaultPrevented && scroller.textContent === before.replace("avo textCha", "X"),
    `reversed selection replaced the wrong text: ${scroller.textContent}`)
})

await check("Escape keeps a text selection without starting a transfer on the next held move", async () => {
  document.body.innerHTML = "<p>Drop here</p><p>Start here</p><p>End here</p>"
  editor.doc.syncFromDOM()
  const [outside, from, to] = document.querySelectorAll("p")
  const original = document.body.innerHTML
  await layoutFrame("Escape drag targets")
  const end = glyph(to.firstChild!, 3), late = glyph(outside.firstChild!, 1)
  pointer(from, "pointerdown", "mouse", glyph(from.firstChild!, 2))
  const transfer = () => from.dispatchEvent(new DragEvent("dragstart", {bubbles: true, cancelable: true}))
  try {
    pointer(document.body, "pointermove", "mouse", end)
    const escape = new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true})
    document.body.dispatchEvent(escape)
    assert(escape.defaultPrevented && !editor.features.selection.isInDragSelection, "Escape did not cancel the text drag")
    pointer(document.body, "lostpointercapture", "mouse", end)
    pointer(outside, "pointermove", "mouse", late)
    assert(!transfer(), "the cancelled drag could still drop a copy on release")
    from.draggable = true
    try { assert(transfer(), "the cancelled drag blocked an intentional element transfer") }
    finally { from.removeAttribute("draggable") }
    await layoutFrame("held pointer after Escape")
    await layoutFrame("late native selection")
    // WebKit can extend the live range to the held pointer without a
    // new pointermove, well after the last move has been painted.
    document.getSelection()!.setBaseAndExtent(from.firstChild!, 2, outside.firstChild!, 1)
  }
  finally { pointer(outside, "pointerup", "mouse", late) }
  await nextTask()
  const selection = document.getSelection()!
  assert(selection.anchorNode === from.firstChild && selection.anchorOffset === 2
    && selection.focusNode === to.firstChild && selection.focusOffset === 3 && original === document.body.innerHTML,
    `a cancelled drag changed the selection or document: ${selectionDetails()}`)
  assert(transfer(), "a later transfer was suppressed after button release")
})

await check("typing after Escape uses the selection from before an unreported native move", async () => {
  const {rows, expectFocus, expectEdit} = textDragFixture(editor)
  await layoutFrame("Escape edit targets")
  const end = glyph(rows[3].firstChild!, 6), late = glyph(rows[1].firstChild!, 2)
  pointer(rows[2], "pointerdown", "mouse", glyph(rows[2].firstChild!, 3))
  try {
    pointer(document.body, "pointermove", "mouse", end)
    expectFocus(3, 6)
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    pointer(rows[1], "pointermove", "mouse", late)
    // Simulate the default action synchronously, before selectionchange
    // can report the browser's new caret. A soft keyboard can omit keydown.
    document.getSelection()!.collapse(rows[1].firstChild, 2)
    const edit = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "X"})
    document.body.dispatchEvent(edit)
    assert(edit.defaultPrevented, "typing ignored the selection before Escape")
  }
  finally { pointer(document.body, "pointerup", "mouse", late) }
  await layoutFrame("typing after Escape")
  expectEdit()
})

await check("a backward text selection preserves the private paragraph through replacement and undo", async () => {
  document.body.innerHTML = "<p>Hidden</p><p>Visible</p>"
  const [first, second] = document.querySelectorAll("p")
  writeDistributionConfig(first, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
  editor.doc.syncFromDOM()
  editor.doc.stopCapturing()
  const selection = document.getSelection()!
  selection.setBaseAndExtent(second.firstChild!, 3, first.firstChild!, 0)
  editor.doc.updateLocalSelection()
  const checkReader = (text: string) => {
    const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    assert(filterLiveSessionDocument(live) && live.body.textContent === text, "unexpected text in the live copy")
  }
  document.body.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "X"}))
  editor.doc.syncFromDOM()
  await nextTask()
  assert(first.textContent === "X" && second.textContent === "ible" && first.contains(selection.anchorNode),
    `typing moved outside the private paragraph at ${selectionDetails()}`)
  checkReader("ible")
  editor.doc.undo()
  checkReader("Visible")
  editor.doc.redo()
  checkReader("ible")
})

await check("cut and soft keyboard edits keep a styled selection inside its private paragraph", async () => {
  for(const action of ["cut", "deleteContentForward", "deleteContentBackward", "insertReplacementText"]) {
    document.body.innerHTML = '<p>Keep<span style="color: red">Remove</span></p><p>After</p>'
    const [left, right] = document.querySelectorAll("p")
    writeDistributionConfig(left, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
    editor.doc.syncFromDOM()
    // Edit before an observer has had a chance to move the policy to the end.
    left.append(" this")
    const selection = document.getSelection()!
    selection.setBaseAndExtent(left.firstElementChild!.firstChild!, 0, right.firstChild!, 2)
    const typing = action === "insertReplacementText"
    const event = action === "cut" ? new ClipboardEvent("cut", {bubbles: true, cancelable: true, clipboardData: new DataTransfer()})
      : new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: action, data: typing ? "X" : null})
    document.body.dispatchEvent(event)
    assert(event.defaultPrevented, `${action} left the edit to the browser`)
    if(event instanceof ClipboardEvent) {
      const text = event.clipboardData?.getData("text/plain").replace(/\s/g, "")
      assert(text === "RemovethisAf", `cut copied "${text}"`)
    }
    editor.doc.syncFromDOM()
    await nextTask()
    assert(left.textContent === (typing ? "KeepX" : "Keep") && right.textContent === "ter"
      && selection.isCollapsed && left.contains(selection.anchorNode), `${action} moved outside the selection at ${selectionDetails()}`)
    const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
    assert(filterLiveSessionDocument(live) && live.body.textContent === "ter", `${action} changed the live copy's visibility`)
  }
})

await check("typing into a reversed cell selection keeps a private header out of the learner copy", async () => {
  const replay = privateCellSelection(editor)
  await nextTask()
  const input = new InputEvent("beforeinput", {inputType: "insertText", data: "秘密", bubbles: true, cancelable: true})
  document.body.dispatchEvent(input)
  assert(input.defaultPrevented, "typing ignored the rectangle")
  replay.check("秘密")
  replay.history("秘密")
})

await check("promoting a private row keeps its selection and the next edit private", async () => {
  document.body.innerHTML = "<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr></tbody><tbody><tr><td>E</td><td>F</td></tr></tbody></table>"
  const grid = document.querySelector("table")!, table = editor.features.table
  writeDistributionConfig(grid.tBodies[0], {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
  editor.doc.syncFromDOM()
  const [first, second] = grid.rows[0].cells
  assert(table.selectCells(second, first), "could not select the private row")
  assert(table.actions.toggleTableHeader({type: "toggleTableHeader"}), "could not create the header")
  await nextTask()
  assert(grid.tHead?.textContent === "AB" && table.selectedCells.length === 2
    && table.selectionFocusCell === grid.tHead.rows[0].cells[0], "the reversed selection did not follow the new header")
  const input = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
  document.body.dispatchEvent(input)
  editor.doc.syncFromDOM()
  assert(input.defaultPrevented && grid.textContent === "XBCDEF", "typing missed the new header")
  const live = new DOMParser().parseFromString(editor.toHTML(true), "text/html")
  filterLiveSessionDocument(live)
  assert(live.body.textContent === "EF", "the promoted header or the remaining private body became visible")
})

await check("table selection survives an interrupted touch pan and yields to the next tap", async () => {
  // Keep the focused cell in view. Adding side margins to a full-width table
  // starts a smooth horizontal reveal that continues into the next check.
  document.body.innerHTML = '<table style="margin:48px auto;font:20px monospace"><tbody><tr><td>Alpha</td><td>Bravo</td></tr></tbody></table>'
  editor.doc.syncFromDOM()
  const [first, second] = document.querySelectorAll("td"), table = editor.features.table
  assert(table.selectCells(first, second), "could not select both cells")
  const start = glyph(first.firstChild!, 1), end = glyph(second.firstChild!, 2)
  pointer(first, "pointerdown", "touch", start)
  assert(table.selectedCells.length === 2, "touch press cleared the rectangle")
  const move = pointer(first, "pointermove", "touch", end)
  assert(!move.defaultPrevented && table.selectedCells.length === 2, "pan was interpreted as a drag")
  pointer(first, "pointercancel", "touch", end)
  await nextTask()
  assert(table.selectedCells.length === 2 && hasPresentationState(first, "table-cell-selected")
    && hasPresentationState(second, "table-cell-selected"), "cancelled pan lost the rectangle")
  pointer(second, "pointerdown", "touch", end)
  pointer(second, "pointerup", "touch", end)
  await nextTask()
  const selection = document.getSelection()!
  assert(!table.hasCellSelection && !hasPresentationState(document.body, "table-cell-selection")
    && selection.isCollapsed && selection.anchorNode === second.firstChild && selection.anchorOffset === 2,
    `tap did not place a text caret at ${selectionDetails()}`)
  assert(document.execCommand("insertText", false, "!") && first.textContent === "Alpha" && second.textContent === "Br!avo",
    "typing after a cancelled pan changed the wrong cell")
})

await check("cell selection follows scrolling from text to a rectangle and stops on Escape", async () => {
  const scroller = document.createElement("details")
  scroller.open = true
  scroller.style.cssText = "height:240px;overflow:auto;margin:48px"
  scroller.innerHTML = "<summary>Scrollable answers</summary><table><tbody>"
    + '<tr><td style="height:44px">Answer</td><td>Response</td></tr>'.repeat(8) + "</tbody></table>"
  document.body.replaceChildren(scroller)
  editor.doc.syncFromDOM()
  await layoutFrame("initial row positions")
  const rows = scroller.querySelector("table")!.rows, origin = rows[1].cells[0]
  const feature = editor.features.table, selection = document.getSelection()!
  const start = glyph(origin.firstChild!, 2), end = glyph(origin.firstChild!, 5)
  const down = (detail: number) => {
    pointer(origin, "pointerdown", "mouse", start)
    const event = new MouseEvent("mousedown", {...start, bubbles: true, cancelable: true, button: 0, buttons: 1, detail})
    origin.dispatchEvent(event)
    return event.defaultPrevented
  }
  const scroll = async (count: number) => {
    scroller.scrollTop = rows[count].getBoundingClientRect().top - rows[0].getBoundingClientRect().top
    await layoutFrame("scroll beneath cell selection")
    await layoutFrame("refresh cell selection")
  }
  try {
    assert(down(1), "native mouse selection can overwrite the rectangle")
    pointer(document.body, "pointermove", "mouse", end)
    assert(selection.toString() === "swe", `incorrect starting text at ${selectionDetails()}`)
    await scroll(1)
    assert(feature.selectedCells.length === 2 && feature.selectionFocusCell === rows[2].cells[0], "scroll missed the next row")
    await scroll(0)
    assert(!feature.hasCellSelection && selection.toString() === "swe",
      `returning to the first cell lost the text range at ${selectionDetails()}: ${JSON.stringify({
        text: selection.toString(), cells: feature.selectedCells.length, dragging: editor.features.selection.isInDragSelection,
        end, origin: origin.getBoundingClientRect(), scroll: scroller.scrollTop, page: [scrollX, scrollY], viewport: [innerWidth, innerHeight],
      })}`)
    pointer(document.body, "pointermove", "mouse", glyph(rows[2].cells[1].firstChild!, 3))
    assert(feature.selectedCells.length === 4, "failed to extend into the next column")
    await scroll(1)
    const last = rows[3].cells[1]
    assert(feature.selectedCells.length === 6 && feature.selectionFocusCell === last, "rectangle did not grow on scroll")
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    pointer(document.body, "pointermove", "mouse", end)
    pointer(document.body, "pointerup", "mouse", end)
    assert(!feature.hasCellSelection && !editor.features.selection.isInDragSelection && selection.isCollapsed
      && selection.anchorNode === last, `a late move revived the rectangle at ${selectionDetails()}`)
    await scroll(0)
    assert(!down(2), "the table drag handler suppressed native double-click selection")
    pointer(origin, "pointerup", "mouse", start)
  }
  finally {
    if(editor.features.selection.isInDragSelection) pointer(document.body, "pointercancel", "mouse", start)
  }
})

await check("table selection controls only receive hits inside their scroller", async () => {
  const scroller = document.createElement("details")
  scroller.open = true
  scroller.style.cssText = "height:200px;overflow:auto;margin:80px 48px;padding:0 32px"
  scroller.innerHTML = "<summary>Scrollable table</summary><table><tbody>"
    + '<tr><td style="height:44px">First</td><td>Second</td></tr>'.repeat(10) + "</tbody></table>"
  document.body.replaceChildren(scroller)
  editor.doc.syncFromDOM()
  const table = scroller.querySelector("table")!
  assert(editor.features.table.selectCells(table.rows[0].cells[0], table.rows[1].cells[1]), "could not select first four cells")
  const original = scroller.innerHTML
  await nextTask()
  await layoutFrame("table controls")
  await layoutFrame("table controls after selectionchange")
  const gaps = editor.appendix.querySelectorAll<HTMLButtonElement>('.◆table-gaps button[data-axis="row"]')
  assert(gaps.length === 11, `missing row controls (${gaps.length}, ${selectionDetails()})`)
  const checkHit = (button: HTMLButtonElement, visible: boolean) => {
    const box = button.getBoundingClientRect(), port = scroller.getBoundingClientRect()
    const x = box.left + box.width / 2, y = box.top + box.height / 2
    assert(box.width > 0 && x > port.left && x < port.right && y > 0 && y < window.innerHeight
      && (y > port.top && y < port.bottom) === visible, `invalid scroll fixture at ${x},${y} in ${port.top}..${port.bottom}`)
    const target = editor.appendix.elementFromPoint(x, y)
    assert((target === button || button.contains(target)) === visible,
      `row control at ${x},${y} should be ${visible ? "reachable" : "clipped"}`)
    assert(button.inert !== visible, "offscreen controls must leave the tab order")
    if(!visible) {
      button.focus({preventScroll: true})
      assert(editor.appendix.activeElement !== button, "a clipped row control took focus")
    }
  }
  checkHit(gaps[1], true)
  checkHit(gaps[4], false)
  scroller.scrollTop = table.rows[3].getBoundingClientRect().top - table.rows[0].getBoundingClientRect().top
  await layoutFrame("table scroll")
  await layoutFrame("table control clipping")
  checkHit(gaps[1], false)
  checkHit(gaps[4], true)
  assert(scroller.innerHTML === original && editor.features.table.selectedCells.length === 4,
    "scrolling changed the table or its selection")
})

await check("reversing a Shift-arrow selection around an image restores the original caret", async () => {
  const quote = document.createElement("blockquote")
  quote.innerHTML = '<p><b>Before</b></p><!--keep--><img alt="Example" style="display:block;width:96px;height:40px"><!--keep--><p><b>After</b></p>'
  document.body.replaceChildren(quote)
  editor.doc.syncFromDOM()
  const selection = document.getSelection()!
  const before = quote.firstElementChild!.firstChild!.firstChild!, after = quote.lastElementChild!.firstChild!.firstChild!
  const image = quote.querySelector("img")!
  const press = (key: string) => {
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, shiftKey: true})
    document.dispatchEvent(event)
    assert(event.defaultPrevented, `editor did not handle Shift+${key} at ${selectionDetails()}`)
  }
  for(const [node, offset, right] of [[quote, 1, true], [before, 6, true], [quote, 4, false], [after, 0, false]] as const) {
    selection.collapse(node, offset)
    editor.features.selection.processSelection()
    press(right ? "ArrowRight" : "ArrowLeft")
    assert(selection.getRangeAt(0).intersectsNode(image), "extension missed the image")
    await nextTask()
    const overlay = editor.appendix.querySelector('[part~="atomic-selection-overlay"]')?.getBoundingClientRect()
    const target = image.getBoundingClientRect()
    assert(overlay && target.width > 0 && (["left", "top", "width", "height"] as const).every(k => Math.abs(overlay[k] - target[k]) < 2),
      `image highlight missed the selected image: ${JSON.stringify({overlay, target})}`)
    press(right ? "ArrowLeft" : "ArrowRight")
    await nextTask()
    assert(selection.isCollapsed && selection.anchorNode === node && selection.anchorOffset === offset,
      `reverse left a range at ${selectionDetails()}`)
    assert(!editor.appendix.querySelector('[part~="atomic-selection-overlay"]'), "image still highlighted after return")
  }
  $.selectGap(image, "before")
  editor.features.selection.processSelection(false, {scrollIntoView: false})
  const gap = editor.features.selection.gapCaret?.getBoundingClientRect(), target = image.getBoundingClientRect()
  assert(gap && Math.abs(gap.top - target.top) < 2, `gap caret missed the image: ${JSON.stringify({gap, target})}`)
})

await check("repeated Select All keeps the selection inside the same named slot", async () => {
  editor.schema.extendWidgets([{tagName: "smoke-card", editingConfig: {content: "flow*", editableSlots: ["front", "back"]}}])
  const card = document.createElement("smoke-card")
  card.innerHTML = '<p slot="front">A</p><p slot="back">B</p><p slot="front">C</p><p slot="front">D</p>'
  card.attachShadow({mode: "open"}).innerHTML = '<slot name="front"></slot><slot name="back"></slot>'
  document.body.replaceChildren(card)
  editor.doc.syncFromDOM()
  const selection = document.getSelection()!
  selection.collapse(card.lastChild!.firstChild!, 0)
  for(let i = 0; i < 2; i++) {
    const event = new KeyboardEvent("keydown", {key: "a", ctrlKey: !isOnApple(), metaKey: isOnApple(), bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    await nextTask()
    assert(event.defaultPrevented && selection.anchorNode === card && selection.focusNode === card
      && selection.anchorOffset === 2 && selection.focusOffset === 4,
      `Select All #${i + 1} left the last run of the front slot at ${selectionDetails()}, handled=${event.defaultPrevented}`)
  }
})

await check("reversing a text selection releases the selected quote before typing", async () => {
  const quote = document.createElement("blockquote")
  quote.innerHTML = "<p>First</p><p>Second</p>"
  document.body.replaceChildren(quote)
  editor.doc.syncFromDOM()
  const text = quote.firstChild!.firstChild!, selection = document.getSelection()!
  selection.setBaseAndExtent(text, 1, text, 4)
  assert(editor.features.selection.selectSectionElement(quote), "could not select the quote")
  await nextTask()
  assert(editor.features.selection.selectedSectionElement === quote, "a queued event cleared the quote selection")
  selection.setBaseAndExtent(text, 4, text, 1)
  assert(!editor.features.selection.selectedSectionElement, "a command before selectionchange would still target the quote")
  await nextTask()
  assert(!editor.features.selection.selectedSectionElement, "reversing a range left the quote selected")
  assert(selection.anchorOffset === 4 && selection.focusOffset === 1, "selection lost its direction")
  assert(document.execCommand("insertText", false, "oo"), "native replacement was rejected")
  assert(quote.isConnected && quote.firstChild?.textContent === "Foot" && quote.lastChild?.textContent === "Second",
    "typing replaced more than the selected text")
})

await check("popup word selection spans formatting without taking the next object", async () => {
  document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Note</button></span></p>'
    + '<div class="ww-popup-content" id="note" popover="auto"><p>Vor<br><b>S</b><!--keep--><i>traße</i><img alt="Map">Danach</p></div>'
  editor.doc.syncFromDOM()
  const popup = document.querySelector("#note")!, bold = popup.querySelector("b")!, image = popup.querySelector("img")!
  const selection = document.getSelection()!
  selection.collapse(bold.firstChild!, 0)
  editor.features.selection.processSelection()
  editor.features.dialog.refresh()
  bold.dispatchEvent(new MouseEvent("dblclick", {button: 0, detail: 2, bubbles: true}))
  await nextTask()
  assert(selection.toString() === "Straße" && !selection.getRangeAt(0).intersectsNode(image),
    `unexpected popup word "${selection}" at ${selectionDetails()}`)
  const edit = new InputEvent("beforeinput", {inputType: "insertText", data: "Weg", bubbles: true, cancelable: true})
  if(bold.dispatchEvent(edit)) assert(document.execCommand("insertText", false, "Weg"), "native replacement was rejected")
  assert(popup.textContent === "VorWegDanach"
    && popup.contains(image) && popup.querySelector("br"), "replacement changed the break or adjacent image")
})

await check("a merged table selection survives clearing and yields to a new text range", async () => {
  document.body.innerHTML = '<blockquote><table id="grid"><tbody><tr><td>A</td><td rowspan="2">B</td><td>Keep</td></tr><tr><td>C</td><td>D</td></tr><tr><td>E</td><td>F</td><td>G</td></tr></tbody></table></blockquote>'
  editor.doc.syncFromDOM()
  const [a, b, keep, c] = Array.from(document.querySelectorAll("td"))
  const table = editor.features.table
  assert(table.selectCells(a, b), "could not select the merged cells")
  await nextTask()
  const quote = document.querySelector("blockquote")!
  assert(editor.features.selection.selectSectionElement(quote), "could not target the enclosing quote")
  assert(!table.deleteSelection() && a.textContent === "A", "the old cells still accepted Delete")
  assert(table.selectCells(a, b), "could not reselect the cells at the same caret")
  await nextTask()
  assert(!editor.features.selection.selectedSectionElement && !hasPresentationState(quote, "element-selected"),
    "returning to the same rectangle left the quote selected")
  assert(table.deleteSelection(), `the rectangle disappeared before clearing at ${selectionDetails()}`)
  await nextTask()
  assert(table.selectedCells.length === 3 && [a, b, c].every(cell => table.selectedCells.includes(cell)
    && !cell.textContent && hasPresentationState(cell, "table-cell-selected")), "clearing changed the highlighted rectangle")
  const text = keep.firstChild!
  document.getSelection()!.setBaseAndExtent(text, 3, text, 1)
  assert(!table.deleteSelection(), "a stale rectangle consumed a text command")
  await nextTask()
  assert(!table.hasCellSelection && !hasPresentationState(document.body, "table-cell-selection"), "stale table highlight")
  assert(document.execCommand("insertText", false, "i") && keep.textContent === "Kip", "typing targeted the old rectangle")
})

await check("peer edits preserve the original canvas selection in single and multi-range browsers", async () => {
  const peer = new Y.Doc()
  try {
    document.body.classList.add("ww-canvas")
    document.body.innerHTML = "<p>A</p><p>B</p><p>C</p>"
    editor.doc.syncFromDOM()
    const [a, , c] = Array.from(document.body.children)
    $.selectElements([a, c])
    const saved = editor.doc.snapshot().selection
    assert(saved?.ranges?.length === 2, "snapshot lost a selected item")
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(editor.doc.doc))
    const body = sharedDOMBody(peer)
    const neighbor = new Y.XmlElement("p")
    neighbor.insert(0, [new Y.XmlText("New")])
    body.insert(1, [neighbor])
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(peer), "remote-client")
    await nextTask()
    assert($.selectedElements.length === 2 && $.selectedElements[0] === a && $.selectedElements[1] === c
      && $.copy().textContent === "AC", "peer insertion changed the items targeted by copy")
    body.delete(0, 1)
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(peer), "remote-client")
    editor.doc.restoreSelection(saved)
    await nextTask()
    assert($.selectedElements.length === 1 && $.selectedElements[0] === c && $.copy().textContent === "C",
      "restoring after deletion retargeted the missing item")
    assert(document.body.textContent === "NewBC", "selection restoration changed the shared content")
  }
  finally {
    peer.destroy()
    $.clearLayoutRanges()
    document.body.classList.remove("ww-canvas")
  }
})

await check("a pending clipboard command cannot switch to an identical secondary canvas selection", async () => {
  const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard")
  let requests = 0
  try {
    // Keep these commands inside the fixture, including on a desktop with
    // real clipboard permission. The selection and ranges are browser-owned.
    Object.defineProperty(navigator, "clipboard", {configurable: true, value: {
      async read() { requests++; return [new ClipboardItem({"text/plain": "Z"})] },
      async write() { requests++ },
    }})
    document.body.classList.add("ww-canvas")
    document.body.innerHTML = "<p>A</p><p>Gap</p><p>B</p><p>B</p>"
    editor.doc.syncFromDOM()
    const [a, gap, b, identical] = Array.from(document.body.children)
    for(const command of ["cut", "paste"] as const) {
      $.selectElements([a, b])
      const before = editor.toHTML(true)
      const pending = editor.features.manipulation[command]()
      $.selectElements([a, identical])
      assert(!await pending, `${command} accepted a different item with the same markup`)
      await nextTask()
      assert(editor.toHTML(true) === before && $.selectedElements[1] === identical, `${command} changed a later selection`)
    }
    const cut = editor.features.manipulation.cut()
    gap.textContent = "Still here"
    const accepted = await cut
    assert(accepted && requests === 3 && !a.isConnected && !identical.isConnected
      && b.isConnected && gap.textContent === "Still here",
      `Cut after an unrelated edit: ${JSON.stringify({requests, accepted, item: typeof ClipboardItem, text: document.body.textContent,
        primary: a.isConnected, original: b.isConnected, secondary: identical.isConnected, selection: selectionDetails()})}`)
  }
  finally {
    if(clipboard) Object.defineProperty(navigator, "clipboard", clipboard)
    else Reflect.deleteProperty(navigator, "clipboard")
    $.clearLayoutRanges()
    document.body.classList.remove("ww-canvas")
  }
})

await check("document template serialization", () => {
  document.body.replaceChildren()
  const template = document.createElement("smoke-template")
  template.setAttribute("role", "document")
  template.innerHTML = "<p>Template content</p>"
  document.body.append(template)
  editor.doc.syncFromDOM()
  const parsed = new DOMParser().parseFromString(editor.toHTML(), "text/html")
  assert(parsed.body.firstElementChild?.localName === "smoke-template", "document template root was not serialized")
  assert(parsed.body.firstElementChild?.getAttribute("role") === "document", "document template role was lost")
  assert(parsed.body.textContent?.includes("Template content"), "template contents were lost")
})

await check("package migrations run in an opaque sandbox", async () => {
  const run = editor.features.migration.runner
  const source = `document.addEventListener("migrate", event => {
    let isolated = "no"
    try { parent.document.body } catch { isolated = "yes" }
    event.target.setAttribute("version", event.detail.version)
    event.target.setAttribute("isolated", isolated)
  })`
  const results = await run({packageName: "@smoke/quiz", version: "2.0.0", source, tagNames: ["smoke-quiz"],
    items: ['<smoke-quiz answer="1"></smoke-quiz>', "<smoke-quiz></smoke-quiz>"]}, 5000)
  assert(JSON.stringify(results) === JSON.stringify([
    '<smoke-quiz answer="1" version="2.0.0" isolated="yes"></smoke-quiz>',
    '<smoke-quiz version="2.0.0" isolated="yes"></smoke-quiz>',
  ]), `unexpected migration results: ${JSON.stringify(results)}`)
  const failure = await run({packageName: "@smoke/quiz", version: "2.0.0", source: "throw new Error('broken')", tagNames: ["smoke-quiz"], items: []}, 5000)
    .then(() => "resolved", error => String(error))
  assert(failure.includes("broken"), `a failing migration was not reported: ${failure}`)
  const stalled = await run({packageName: "@smoke/quiz", version: "2.0.0", source: "await new Promise(() => {})", tagNames: ["smoke-quiz"], items: []}, 300)
    .then(() => "resolved", error => String(error))
  assert(stalled.includes("timed out"), `a stalled migration did not time out: ${stalled}`)
  assert(!editor.appendix.querySelector("iframe"), "migration frames were not removed")
})

await check("package tests run in a separate frame", async () => {
  const result = await editor.features.dependency.runPackageTest(new URL("./package-test-fixture.js", location.href).href, undefined, 5000)
  assert(result.status === "failed", `unexpected test status: ${JSON.stringify(result)}`)
  assert(result.tests.map(test => test.passed).join() === "true,false", `unexpected test cases: ${JSON.stringify(result.tests)}`)
  assert(!editor.appendix.querySelector("iframe"), "the test frame was not removed")
  const missing = await editor.features.dependency.runPackageTest(new URL("./missing-test-fixture.js", location.href).href, undefined, 5000)
  assert(missing.status === "error", `a missing test module was not reported: ${JSON.stringify(missing)}`)
})

await check("native widget grouping dialog and processing instruction roundtrip", async () => {
  const [{WidgetGroupingDialog}, {defaultGroupingRules}, {writeWidgetGrouping, readWidgetGrouping}] = await Promise.all([
    import("../src/components/widget-grouping-dialog"), import("../src/widget-grouping.js"), import("../src/widget-grouping-dom"),
  ])
  const rules = {...defaultGroupingRules("browser"), method: "manual" as const,
    manualGroups: [{id: "manual", name: "Partners", members: ["ada"]}]}
  const dialog = new WidgetGroupingDialog()
  editor.appendix.append(dialog)
  try {
    const decision = dialog.show(rules, async () => ({canManage: true,
      participants: [{id: "ada", firstName: "Ada"}, {id: "lin", firstName: "Lin"}], groups: [], groupings: []}))
    await new Promise(requestAnimationFrame)
    await dialog.updateComplete
    assert(dialog.shadowRoot!.querySelector("dialog")!.open, "native grouping dialog did not open")
    const members = dialog.shadowRoot!.querySelector<HTMLSelectElement>("select[multiple]")!
    assert(members.selectedOptions.length === 1 && members.selectedOptions[0].value === "ada", "saved manual members were not preset")
    dialog.shadowRoot!.querySelector<HTMLButtonElement>("button.primary")!.click()
    const saved = await decision
    assert(saved?.manualGroups[0].members[0] === "ada", "native form submission did not save grouping")
    editor.schema.extendWidgets([{tagName: "smoke-sharing", editingConfig: {sharedData: true}}])
    const widget = document.createElement("smoke-sharing")
    document.body.append(widget)
    writeWidgetGrouping(widget, saved!)
    assert(widget.lastChild!.nodeType === Node.PROCESSING_INSTRUCTION_NODE, "grouping is not a native processing instruction")
    const exported = editor.toHTML(true)
    assert(exported.includes("<?ww-grouping "), "native instruction was lost from HTML export")
    const imported = editor.parseHTMLFragment(exported).fragment.querySelector("smoke-sharing")!
    assert(readWidgetGrouping(imported)?.manualGroups[0].name === "Partners", "grouping was not hydrated on HTML import")
  }
  finally { dialog.remove() }
})

await check("typing after deleting the initial paragraph stays in a paragraph", async () => {
  for(const mode of ["keyboard", "native", "body-text"]) {
    document.body.innerHTML = "<p></p>"
    const selection = document.getSelection()!
    if(mode === "native") {
      selection.setBaseAndExtent(document.body, 0, document.body, 1)
      assert(document.execCommand("delete"), "native deletion failed")
    }
    else {
      selection.setPosition(document.body.firstElementChild!, 0)
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))
    }
    await new Promise(requestAnimationFrame)
    if(mode === "body-text") {
      const text = document.createTextNode("")
      document.body.prepend(text)
      selection.setPosition(text, 0)
    }
    assert(document.execCommand("insertText", false, "typed"), "native text insertion failed")
    assert(!Array.from(document.body.childNodes).some(node => node instanceof Text && node.data.trim()), `typing escaped the paragraph (${mode}): ${editor.toHTML(true)}`)
    assert(document.body.firstElementChild?.textContent === "typed", "typed content was lost")
    assert(document.body.firstElementChild!.contains(selection.anchorNode), "caret escaped the typed paragraph")
    assert(selection.anchorOffset === 5, "text repair moved the caret")
  }
})

// Firefox suppresses iframe navigation while the smoke page is in designMode.
editor.destroy()
await check("editor page starts with a visible document", async () => {
  const frame = document.createElement("iframe")
  frame.src = "/editor/"
  frame.style.width = "1906px"
  frame.style.height = "800px"
  frame.style.maxWidth = "none"
  document.body.append(frame)
  try {
    const deadline = Date.now() + 15000
    let host: any
    const hasParagraph = () => Array.from(host?.documentReplica?.body?.children ?? host?.editorDocument?.body?.children ?? []).some((node: any) => node.localName === "p")
    while(Date.now() < deadline) {
      host = frame.contentDocument?.querySelector("dom-editor")
      if(hasParagraph() && !host.documentFramePending) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert(hasParagraph(), `editor document stayed empty: ${JSON.stringify({
      page: frame.contentDocument?.body?.innerHTML?.slice(0, 300),
      frameStarted: host?.frameStarted,
      shellRevision: host?.editorShellRevision,
      initializedRevision: host?.editorInitializedRevision,
      framePending: host?.documentFramePending,
      body: host?.documentReplica?.body?.textContent ?? host?.editorDocument?.body?.innerHTML,
      error: host?.fileError,
    })}`)
  }
  finally { frame.remove() }
})

await check("editor frame loads widgets with a native import map", async () => {
  const frame = document.createElement("iframe")
  frame.src = "/editor/"
  const packageName = "import-map-smoke-fixture"
  const tagName = "import-map-smoke-widget"
  const moduleURL = (source: string) => `data:text/javascript,${encodeURIComponent(source)}`
  const script = moduleURL(`import {Widget} from "smoke-widget-base"; customElements.define("${tagName}", Widget);`)
  const pkg = {name: packageName, version: "1.0.0", label: "Fixture", authors: [], keywords: [], links: {},
    scripts: [script], styles: [], members: [{id: "widget", packageName, packageVersion: "1.0.0", exportName: "./widget",
      kind: "widget", label: "Widget", insertable: true, tagName, scriptUrl: script}]}
  const importMap = {imports: {"smoke-widget-base": moduleURL("export class Widget extends HTMLElement {}")}}
  document.body.append(frame)
  try {
    const deadline = Date.now() + 15000
    let host: any
    while(Date.now() < deadline) {
      host = frame.contentDocument?.querySelector("dom-editor")
      if(host?.frameStarted) break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    assert(host?.frameStarted, "the editor frame did not start")
    await host.layoutPackagesReady
    await host.waitForEditorWindow()
    host.packageImportMap = importMap
    host.packageImportMapPackageSetKey = host.packageSetKey([pkg])
    await host.reloadEditor([pkg])
    const result = await host.requestFrameControl("registered-tags", {tags: [tagName]})
    assert(result.tags?.includes(tagName), "the editor frame did not register the widget")
  }
  finally { frame.remove() }
})

await check("empty document starts at its paragraph", () => {
  document.body.replaceChildren()
  const fresh = new DOMEditor()
  try {
    const paragraph = document.body.firstElementChild
    const selection = document.getSelection()
    assert(paragraph?.localName === "p", `initial paragraph missing: ${document.body.innerHTML}`)
    assert(fresh.toHTML(true) === "<p></p>", `unexpected initial document: ${fresh.toHTML(true)}`)
    assert(selection?.anchorNode === paragraph, `selection starts at ${selection?.anchorNode?.nodeName}`)
    assert(paragraph!.getBoundingClientRect().height > 0, "initial paragraph has no visible box")
  }
  finally { fresh.destroy() }
})
await check("document frames align with text through selection and scrolling", async () => {
  document.body.innerHTML = '<details open style="height:140px;overflow:auto"><summary>Nested content</summary><p>Frame alignment</p><p>Hover alignment</p><p style="height:300px">Below</p></details>'
  const theme = document.createElement("style")
  theme.textContent = defaultDocumentTheme.source
  document.head.append(theme)
  const fresh = new DOMEditor()
  try {
    const paragraph = document.querySelector("details p") as HTMLElement
    await layoutFrame("initial paragraph layout")
    fresh.features.transformation.startTransform(paragraph)
    const frame = fresh.features.transformation.overlay
    for(const gutter of ["stable both-edges", "auto"]) {
      document.documentElement.style.scrollbarGutter = gutter
      fresh.features.transformation.updateInfo()
      const target = paragraph.getBoundingClientRect(), actual = frame.getBoundingClientRect()
      const textRange = document.createRange()
      textRange.setStart(paragraph.firstChild!, 0)
      textRange.setEnd(paragraph.firstChild!, 1)
      const text = textRange.getBoundingClientRect()
      assert(Math.abs(target.left - actual.left) < 2 && Math.abs(target.right - actual.right) < 2
        && text.left >= actual.left - 2,
        `frame offset: ${JSON.stringify({target: target.toJSON(), actual: actual.toJSON(), text: text.toJSON(), gutter,
          anchor: getComputedStyle(paragraph).getPropertyValue("anchor-name"), control: getComputedStyle(frame).getPropertyValue("position-anchor"),
          supports: CSS.supports("width", "anchor-size(width)"), display: getComputedStyle(frame).display})}`)
    }
    fresh.features.selection.selectElement(paragraph)
    const selectionFrame = fresh.features.selection.selectionCaret
    assert(selectionFrame, "selected paragraph has no selection frame")
    const target = paragraph.getBoundingClientRect(), selected = selectionFrame!.getBoundingClientRect()
    assert(Math.abs(target.left - selected.left) < 2,
      `selection frame offset: ${JSON.stringify({target: target.toJSON(), selected: selected.toJSON()})}`)
    paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, composed: true}))
    const hoverFrame = fresh.features.selection.hoverCaret
    assert(hoverFrame && getComputedStyle(hoverFrame).display === "none", "selected paragraph has a duplicate hover outline")
    const neighbor = paragraph.nextElementSibling!
    setPresentationState(neighbor, "element-hovered")
    neighbor.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, composed: true}))
    await layoutFrame("hover outline")
    const neighborBox = neighbor.getBoundingClientRect()
    const hovered = hoverFrame!.getBoundingClientRect()
    assert(Math.abs(neighborBox.left - hovered.left) < 2 && Math.abs(neighborBox.top - hovered.top) < 2,
      `hover frame offset: ${JSON.stringify({target: neighborBox.toJSON(), hovered: hovered.toJSON()})}`)
    const scroller = paragraph.parentElement!
    scroller.scrollTop = 16
    await layoutFrame("nested scroll")
    await layoutFrame("outline refresh after scrolling")
    const moved = paragraph.getBoundingClientRect()
    assert(Math.abs(target.top - moved.top - 16) < 2, "the test paragraph did not scroll")
    for(const [outline, box] of [[frame, moved], [selectionFrame!, moved], [hoverFrame!, neighbor.getBoundingClientRect()]] as const) {
      const rect = outline.getBoundingClientRect()
      assert((["left", "top", "width", "height"] as const).every(k => Math.abs(rect[k] - box[k]) < 2),
        `outline did not follow the scrolled paragraph: ${JSON.stringify({part: outline.getAttribute("part"), rect, box,
          visibility: document.visibilityState, focused: document.hasFocus(), selected: $.selectedElement?.localName})}`)
    }
  }
  finally { fresh.destroy(); theme.remove(); document.documentElement.style.removeProperty("scrollbar-gutter") }
})
await check("permission controls follow the selection and fit either viewport edge", async () => {
  document.body.innerHTML = "<p>Permissions target</p>"
  const theme = document.createElement("style")
  theme.textContent = defaultDocumentTheme.source
  document.head.append(theme)
  const fresh = new DOMEditor()
  try {
    const paragraph = document.querySelector("p")!
    paragraph.style.cssText = "position:fixed;top:80px;left:120px;right:120px;width:auto;min-width:0;max-width:none;margin:0"
    await layoutFrame("permissions target")
    fresh.features.selection.selectElement(paragraph)
    await layoutFrame("permissions toggle")
    const toggle = fresh.appendix.querySelector<HTMLButtonElement>('[part~="transform-overlay-permissions"]')!
    assert(toggle?.parentElement === fresh.features.transformation.overlay,
      `missing permissions toggle for ${$.selectedElement?.localName} with transform target ${fresh.features.transformation.target?.localName}`)
    const target = paragraph.getBoundingClientRect(), actual = toggle.getBoundingClientRect()
    assert(Math.abs(actual.left + actual.width / 2 - target.left) < 2
      && Math.abs(actual.top + actual.height / 2 - (target.top - 3)) < 2, "permissions toggle left the top-left corner")
    toggle.click()
    const panel = fresh.appendix.querySelector<HTMLElement>('[part~="distribution-permission-buttons"]')!
    const checkPlacement = async (left: number, right: number, side: "left" | "right" | "below" | "above", columns: number, top = 80) => {
      Object.assign(paragraph.style, {left: left + "px", right: right + "px", top: top + "px"})
      // Let the mutation observer queue the measured fallback before this frame.
      await Promise.resolve()
      await layoutFrame("permissions placement")
      const item = paragraph.getBoundingClientRect(), box = panel.getBoundingClientRect()
      assert(box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight,
        `permissions extend outside the viewport: ${JSON.stringify({item, box, innerWidth, innerHeight})}`)
      const placed = {left: box.right <= item.left, right: box.left >= item.right, below: box.top >= item.bottom, above: box.bottom <= item.top}
      assert(placed[side], `expected permissions ${side} of the element: ${JSON.stringify({item, box})}`)
      const buttons = Array.from(panel.shadowRoot!.querySelectorAll(".permissions > button"))
      const rects = buttons.map(button => button.getBoundingClientRect())
      assert(rects.length === 6 && buttons[0].matches(".grouping") && new Set(rects.map(rect => rect.left)).size === columns,
        `expected permissions and grouping in ${columns} columns`)
      assert(rects.slice(1).every(rect => rect.top > rects[0].top), "grouping must be the top hexagon")
      if((side === "left" || side === "right") && top === 80) {
        const hexagonTop = rects[0].top + (columns === 2 ? 0 : 1)
        assert(Math.abs(hexagonTop - (item.top - 3)) < 1, "the grouping hexagon must align with the dotted frame")
        if(side === "left") {
          const lock = toggle.getBoundingClientRect()
          assert(Math.abs(item.left - rects[0].right - (columns === 2 ? 7 : 9)) < 1,
            "the grouping hexagon should sit close to the lock")
          assert(fresh.appendix.elementFromPoint(lock.left + 2, lock.top + 14)?.closest("button") === toggle,
            "the transparent corner of the grouping button blocks the lock")
        }
      }
      if(columns === 2) {
        for(let index = 0; index < rects.length; index += 2) {
          const right = rects[index], left = rects[index + 1]
          assert(left.left < right.left && left.right > right.left && Math.abs(left.top - right.top - right.height / 2) < 1,
            "the right permission column must sit half a hexagon above the left")
        }
      }
      for(const [index, rect] of rects.entries()) {
        const hit = panel.shadowRoot!.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        assert(hit?.closest("button") === buttons[index], `permission button ${index} is obstructed`)
      }
    }
    await checkPlacement(120, 120, "left", 2)
    await checkPlacement(56, 8, "left", 2)
    await checkPlacement(8, 120, "right", 2)
    await checkPlacement(8, 44, "right", 1)
    await checkPlacement(44, 8, "left", 1)
    await checkPlacement(8, 8, "below", 2)
    await checkPlacement(8, 8, "above", 2, innerHeight - 52)
    await checkPlacement(8, 44, "right", 1, innerHeight - 52)
    await checkPlacement(120, 120, "left", 2)
    fresh.features.selection.isInDragSelection = true
    fresh.features.selection.processSelection()
    assert(!toggle.isConnected && !panel.isConnected, "permission controls remain visible during a drag selection")
    fresh.features.selection.isInDragSelection = false
    fresh.features.selection.processSelection()
    assert(toggle.parentElement === fresh.features.transformation.overlay, "permissions toggle did not return with the frame")
  }
  finally { fresh.destroy(); theme.remove() }
})
await check("reader Edit matches the author toolbox for every built-in element", async () => {
  const {checkReaderBuiltins} = await import("./reader-editing")
  await checkReaderBuiltins()
})
await check("reader Edit places the Marks button at the caret after a line break", async () => {
  const {checkReaderMarksPosition} = await import("./reader-editing")
  await checkReaderMarksPosition()
})
await check("reader Edit preserves styles and private regions when reopened offline", async () => {
  const {checkReaderReopen} = await import("./reader-editing")
  await checkReaderReopen()
})
document.documentElement.dataset.nativeSmokeStatus = checks.length && checks.every(item => !item.error) ? "passed" : "failed"
if(params.has("run")) {
  await fetch("/__native-result", {
    method: "POST",
    headers: {"content-type": "application/json"},
    body: JSON.stringify({checks}),
  })
}
