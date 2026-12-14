// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {readCaptionEnumeration} from "../caption-enumeration"
import {attributionAttributes} from "../attribution.js"
import {documentThemeProperties} from "../document-theme-options"
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import "happy-dom"
import '@testing-library/jest-dom/vitest'

import * as Y from "yjs"
import { DOMEditor } from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import { $, cloneWithoutEditorMarkers, getInertDocument } from "../utility"
import {excludedMarkNames} from "../marks"
import {documentSectionNames} from "../document-sections"
import {mathElement} from "../math"
import {graphicShapeDragType} from "../graphic"
import {elementAttributeState} from "../element-attributes"
import {floatSideFromStyles} from "../element-styles"
import {isMediaType, mediaDefaultHTML} from "../media"
import {elementDragType, nodeDragType, insertionMenuItems, ribbonInsertionDragType} from "../components/insertion-menu"
import {replayHostDrag, selectionChangeEvent, type RibbonDropPosition, type SelectionChangeDetail} from "../editor-bridge"
import {
  createManipulationHarness,
  fragmentFromHTML,
  packageDrop,
  ribbonData,
  shapeData,
  transferEvent,
} from "./manipulation.test-utils"

const {
  setup, teardown, expectBodyToBe, expectClassFloat, expectFarFloat, expectNoFloat, beginDrag, dropAt,
} = createManipulationHarness(vi, expect, () => editor)

let editor: DOMEditor

beforeEach(async () => {
  editor = await setup()
})

afterEach(() => teardown())

describe("unified content transfer", () => {
  beforeEach(() => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
  })

  function ribbonData(tag: string) {
    const data = new DataTransfer()
    data.setData(elementDragType, tag)
    data.setData(`${elementDragType}-${tag}`, tag)
    data.setData("text/html", `<${tag}></${tag}>`)
    return data
  }

  function shapeData(shape = "rectangle") {
    const data = new DataTransfer()
    data.setData(graphicShapeDragType, JSON.stringify({shape, paint: {fill: "red", stroke: "blue", "stroke-width": "8"}}))
    return data
  }

  it.each(["document", "canvas", "slides"] as const)("rejects keyboard shape drops outside the captured graphic in %s", mode => {
    if(mode !== "document") editor.setDocumentLayout(mode, "document")
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!, original = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside target"
    document.body.append(paragraph)
    const captured = editor.features.selection.captureSelectedElement
    const data = shapeData("ellipse")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 400, clientY: 200}))
    expect(data.dropEffect).toBe("none")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 400, clientY: 200}))
    read.mockRestore()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(original)
    expect(document.querySelectorAll("svg")).toHaveLength(1)
    expect(paragraph).toHaveTextContent("outside target")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
  })

  it("rejects keyboard shape drops that would float into document flow", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!, paragraph = document.createElement("p")
    paragraph.textContent = "flow target"
    document.body.append(paragraph)
    const data = shapeData()
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 125, clientY: 50}))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 125, clientY: 50}))
    expect(document.querySelectorAll("svg")).toHaveLength(1)
    expect(graphic.querySelectorAll("rect")).toHaveLength(1)
    expect(paragraph).toHaveTextContent("flow target")
  })

  it.each(["{", "null", '{"shape":"unknown"}'])("rejects malformed document shape payload %s and clears previews", payload => {
    document.body.innerHTML = '<p>keep</p>'
    const target = document.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 1})
    const data = shapeData()
    target.dispatchEvent(transferEvent("dragover", data))
    data.setData(graphicShapeDragType, payload)
    target.dispatchEvent(transferEvent("drop", data))
    expectBodyToBe('<p>keep</p>')
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("accepts drops only while pointer remains inside the captured graphic viewport", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "0 0 400 300")
    editor.features.selection.captureElement(graphic)
    Object.defineProperty(graphic, "getBoundingClientRect", {configurable: true, value: () => new DOMRect(0, 0, 400, 300)})
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    const outside = document.createElement("p")
    outside.textContent = "outside"
    document.body.append(outside)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const captured = editor.features.selection.captureSelectedElement
    expect(captured).toBe(graphic)
    const data = shapeData("ellipse")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    outside.dispatchEvent(transferEvent("dragover", data, {clientX: 1100, clientY: 700}))
    expect(data.dropEffect).toBe("none")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
    const rect = graphic.querySelector("rect")!
    rect.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 150}))
    expect(data.dropEffect).toBe("copy")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
    outside.dispatchEvent(transferEvent("dragover", data, {clientX: 1100, clientY: 700}))
    expect(data.dropEffect).toBe("none")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(original)
    read.mockRestore()
    rect.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 150}))
    expect(graphic.querySelector("ellipse")).toHaveAttribute("fill", "red")
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.features.graphic.selectedShape).toBe(graphic.querySelector("ellipse"))
    editor.doc.syncFromDOM()
    const after = cloneWithoutEditorMarkers(graphic, true).innerHTML
    editor.doc.undo()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(original)
    editor.doc.redo()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(after)
  })

  it("rejects keyboard shape drops onto an unselected SVG without changing capture", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const selected = document.querySelector("svg")!
    editor.features.selection.captureElement(selected)
    const other = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    other.setAttribute("viewBox", "0 0 100 100")
    document.body.append(other)
    const captured = editor.features.selection.captureSelectedElement
    const data = shapeData("ellipse")
    other.dispatchEvent(transferEvent("dragover", data, {clientX: 20, clientY: 20}))
    expect(data.dropEffect).toBe("none")
    other.dispatchEvent(transferEvent("drop", data, {clientX: 20, clientY: 20}))
    expect(other.children).toHaveLength(0)
    expect(selected.querySelector("ellipse")).toBeNull()
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
  })

  it.each(insertionMenuItems.filter(item => item.tag).map(item => item.tag!))("rejects ribbon %s inside a graphic without changing authored content", tag => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    const original = graphic.lastChild
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
    editor.features.selection.captureElement(graphic)
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    const data = ribbonData(tag)
    const post = vi.spyOn(editor,"postHostMessage")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    graphic.dispatchEvent(transferEvent("dragover", data, {clientX: 500, clientY: 350}))
    read.mockRestore()
    expect(data.dropEffect).toBe("none")
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    const drop = transferEvent("drop", data, {clientX: 500, clientY: 350})
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(graphic.childNodes[1]).toBe(original)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(graphic.children).toHaveLength(1)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    expect(post.mock.calls.some(([message]) => (message as {type?:string}).type === "editor-ribbon-drop")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([
    "insert-graphic-shape:ellipse",
    "insert-math:frac",
    "list-style:ol:lower-alpha",
    "element:table",
  ])("rejects the ribbon action %s over a graphic", action => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, action)
    const over = transferEvent("dragover", data)
    graphic.dispatchEvent(over)
    expect(data.dropEffect).toBe("none")
    const drop = transferEvent("drop", data)
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(before)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
  })

  it.each([false, true])("rejects delayed ribbon widget insertion into graphic (target replaced: %s)", async replaced => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    editor.doc.syncFromDOM()
    const before = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const position: RibbonDropPosition = {anchor:Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(graphic,0)!),layout:"graphic",x:250,y:160}
    const post = vi.spyOn(editor, "postHostMessage")
    const overData = new DataTransfer()
    overData.setData(ribbonInsertionDragType, "package-member:demo")
    graphic.dispatchEvent(transferEvent("dragover", overData, {clientX:250,clientY:160}))
    expect(overData.dropEffect).toBe("none")
    const drop = transferEvent("drop", overData, {clientX:250,clientY:160})
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(post.mock.calls.some(([message]) => (message as {type?: string}).type === "editor-ribbon-drop")).toBe(false)
    if(replaced) {
      graphic.replaceWith(document.createElement("p"))
      editor.doc.syncFromDOM()
    }
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type:"insertRibbonDrop",html:'<demo-widget><p>Nested</p></demo-widget>',position})).toBe(false)
    expect(document.querySelector("demo-widget")).toBeNull()
    if(!replaced) expect(cloneWithoutEditorMarkers(graphic,true).innerHTML).toBe(before)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("rejects a delayed ribbon graphic target across a package reload", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    editor.doc.syncFromDOM()
    const position: RibbonDropPosition = {anchor:Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(graphic,0)!),layout:"graphic",x:250,y:160}
    const initialState = editor.doc.snapshot()
    editor.destroy()
    document.body.innerHTML = '<p></p>'
    editor = new DOMEditor({initialState})
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type:"insertRibbonDrop",html:"<p>Loaded content</p>",position})).toBe(false)
    expect(document.querySelector("svg foreignObject p")).toBeNull()
  })

  it("rejects a saved document ribbon anchor moved inside a graphic after reload", async () => {
    editor.features.graphic.actions.insertGraphic({type:"insertGraphic"})
    const graphic = document.querySelector("svg")!
    const anchor = document.createElement("p")
    anchor.textContent = "delayed target"
    document.body.append(anchor)
    editor.doc.syncFromDOM()
    const position: RibbonDropPosition = {
      anchor: Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(anchor.firstChild!,0)!),
      layout:"document",
    }
    const initialState = editor.doc.snapshot()
    editor.destroy()
    document.body.innerHTML = ""
    editor = new DOMEditor({initialState})
    const reloadedGraphic = document.querySelector("svg")!
    const reloadedAnchor = document.querySelector("p")!
    reloadedGraphic.append(reloadedAnchor)
    editor.doc.syncFromDOM()
    expect(await editor.features.manipulation.actions.insertRibbonDrop({
      type:"insertRibbonDrop", html:"<p>Loaded content</p>", position,
    })).toBe(false)
    expect(reloadedGraphic.querySelector("p")?.textContent).toBe("delayed target")
    expect(reloadedGraphic.querySelector("p + p")).toBeNull()
  })

  it.each(["drop", "dragend"])("rejects a keyboard shape %s on the document's shadow slot", eventType => {
    document.body.innerHTML = '<p>keep</p>'
    const paragraph = document.querySelector("p")!, slot = editor.appendix.querySelector("slot")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    vi.spyOn(document, "elementFromPoint").mockReturnValue(paragraph)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 2})
    const data = shapeData()
    slot.dispatchEvent(transferEvent("dragover", data, {clientX: 125, clientY: 50}))
    expect(data.dropEffect).toBe("none")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    const event = transferEvent(eventType, data, {clientX: 125, clientY: 50})
    slot.dispatchEvent(event)
    if(eventType === "drop") expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("svg")).toBeNull()
    expect(paragraph).toHaveTextContent("keep")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("ignores document shape drops while locked and inside widget shadow DOM", () => {
    editor.schema.extendWidgets([{tagName: "test-widget"}])
    document.body.innerHTML = '<p>keep</p><test-widget></test-widget>'
    const paragraph = document.querySelector("p")!, widget = document.querySelector("test-widget")!
    const shadow = widget.attachShadow({mode: "open"})
    const internal = shadow.appendChild(document.createElement("p"))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 1})
    const data = shapeData()
    editor.lockEditing("shape-test")
    paragraph.dispatchEvent(transferEvent("drop", data))
    editor.unlockEditing("shape-test")
    internal.dispatchEvent(transferEvent("drop", data))
    expect(document.querySelector("svg")).toBeNull()
    expect(shadow.querySelector("svg")).toBeNull()
    expect(paragraph).toHaveTextContent("keep")
  })

  it("drops a ribbon element at the same text caret as a widget insertion", () => {
    document.body.innerHTML = "<p>before</p><p>after</p>"
    const first = document.body.firstElementChild!
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: first.firstChild!, offset: 3})
    const data = ribbonData("h2")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 50, clientY: 10}))
    read.mockRestore()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    document.body.dispatchEvent(transferEvent("drop", data, {clientX: 50, clientY: 10}))
    expect(Array.from(document.body.children).map(child => child.localName)).toEqual(["p", "h2", "p", "p"])
    expect(Array.from(document.body.children).map(child => child.textContent)).toEqual(["bef", "", "ore", "after"])
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("replays host-relayed ribbon drags that the browser withholds from the cross-site frame", () => {
    // Happy DOM's DragEvent ignores dataTransfer, which browsers carry.
    vi.stubGlobal("DragEvent", class extends MouseEvent {
      dataTransfer: DataTransfer | null
      constructor(type: string, init: DragEventInit = {}) { super(type, init); this.dataTransfer = init.dataTransfer ?? null }
    })
    try {
      document.body.innerHTML = "<p>before</p><p>after</p>"
      const first = document.body.firstElementChild!
      vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20))
      vi.spyOn(document, "elementFromPoint").mockReturnValue(first)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: first.firstChild!, offset: 3})
      const data = {[elementDragType]: "h2", [`${elementDragType}-h2`]: "h2", "text/html": "<h2></h2>"}
      expect(replayHostDrag({event: "dragover", x: 50, y: 10, data})).toBe(true)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
      expect(replayHostDrag({event: "dragleave", x: 0, y: 0, data})).toBe(false)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      replayHostDrag({event: "dragover", x: 50, y: 10, data})
      expect(replayHostDrag({event: "drop", x: 50, y: 10, data})).toBe(true)
      expect(Array.from(document.body.children).map(child => child.localName)).toEqual(["p", "h2", "p", "p"])
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      expect(replayHostDrag({event: "drop", x: Number.NaN, y: 20, data})).toBe(false)
      expect(replayHostDrag({event: "click" as "drop", x: 50, y: 10, data})).toBe(false)
      expect(document.body.children).toHaveLength(4)
    }
    finally { vi.unstubAllGlobals() }
  })

  it("drops ribbon elements onto the selected element beneath its drag surface", () => {
    document.body.innerHTML = "<p>before</p><h2>selected</h2><p>after</p>"
    const selected = document.body.children[1]
    $.selectElement(selected)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    expect(surface).not.toBeNull()
    vi.spyOn(selected, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 100, 20))
    // Like native hit testing, the point resolves to the surface's host
    // position outside the document while the surface is hit-testable.
    // The native browser suite covers the real appendix hit testing.
    let beneath = false
    const hitTest = editor.hitTestBeneathAppendix.bind(editor)
    vi.spyOn(editor, "hitTestBeneathAppendix").mockImplementation(test => hitTest(() => {
      beneath = true
      try { return test() }
      finally { beneath = false }
    }))
    vi.spyOn($, "pointFromCoords").mockImplementation(() => surface.isConnected && !beneath
      ? undefined : {node: selected.firstChild!, offset: 2})
    const data = ribbonData("table")
    const over = transferEvent("dragover", data, {clientX: 50, clientY: 25})
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    // Float hover keeps the selection stable and only updates the appendix.
    expect(surface.isConnected).toBe(true)
    selected.dispatchEvent(transferEvent("drop", data, {clientX: 50, clientY: 25}))
    expect(document.body.querySelector("table")).not.toBeNull()
    expect(selected.isConnected).toBe(true)
  })

  it("uses the ribbon's prepared table content when dropped", () => {
    document.body.innerHTML = "<p>before</p><p>after</p>"
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 1})
    document.body.dispatchEvent(transferEvent("drop", ribbonData("table")))
    const table = document.body.children[1] as HTMLTableElement
    expect(table.localName).toBe("table")
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0].cells).toHaveLength(2)
  })

  it("centers ribbon elements at the canvas drop position", () => {
    document.body.innerHTML = '<p style="z-index:40">Existing</p>'
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const existing = document.body.firstElementChild as HTMLElement
    vi.spyOn(editor.features.canvas, "clientPoint").mockImplementation((x, y) => ({x: x - 100, y: y - 50}))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return new DOMRect(100 + parseFloat(this.style.left || "0"), 50 + parseFloat(this.style.top || "0"), 40, 20)
    })
    const data = ribbonData("p")
    document.body.dispatchEvent(transferEvent("drop", data, {clientX: 300, clientY: 150}))
    const item = document.body.lastElementChild as HTMLElement
    expect(item.localName).toBe("p")
    expect(item.style.position).toBe("absolute")
    expect(item.style.left).toBe("180px")
    expect(item.style.top).toBe("90px")
    expect(item.style.width).toBe("")
    expect(Number(item.style.zIndex)).toBeGreaterThan(40)
    expect(existing.style.zIndex).toBe("40")
  })

  it("accepts a ribbon drop on the canvas's blank shadow slot", () => {
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const slot = editor.appendix.querySelector<HTMLSlotElement>("slot:not([name])")!
    const data = ribbonData("p")
    const over = transferEvent("dragover", data, {clientX: 240, clientY: 180})
    slot.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    const original = document.body.firstElementChild
    slot.dispatchEvent(transferEvent("drop", data, {clientX: 240, clientY: 180}))
    expect(document.body.lastElementChild).not.toBe(original)
    expect(document.body.lastElementChild?.localName).toBe("p")
    expect((document.body.lastElementChild as HTMLElement).style.position).toBe("absolute")
  })

  it.each(["canvas", "slides"] as const)("drops a ribbon element at an authored cell position in %s", mode => {
    document.body.innerHTML = "<table><tbody><tr><td><p>Cell</p></td><td>Other</td></tr></tbody></table>"
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const table = document.querySelector("table")!, parent = table.parentElement!
    const items = Array.from(parent.children)
    const cell = table.rows[0].cells[0], paragraph = cell.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 2})
    const data = ribbonData("hr")
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 50, clientY: 10}))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 50, clientY: 10}))
    expect(cell.querySelector<HTMLElement>(":scope > hr")?.style.position).toBe("")
    expect(paragraph.textContent).toBe("Cell")
    expect(table.rows[0].cells[1].textContent).toBe("Other")
    expect(Array.from(parent.children)).toEqual(items)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("uses the rotated disclosure's painted box and local gap for ribbon dragover", () => {
    document.body.innerHTML = '<details open style="width:200px;height:120px;rotate:90deg">'
      + '<summary>Title</summary><p style="width:200px;height:20px">Before</p><p style="width:200px;height:20px">After</p></details>'
    const details = document.querySelector("details")!, [before, after] = details.querySelectorAll("p")
    document.body.className = "ww-canvas"
    const rects = [
      vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 100, 120, 200)),
      vi.spyOn(details.querySelector("summary")!, "getBoundingClientRect").mockReturnValue(new DOMRect(177, 100, 20, 200)),
      vi.spyOn(before, "getBoundingClientRect").mockReturnValue(new DOMRect(157, 100, 20, 200)),
      vi.spyOn(after, "getBoundingClientRect").mockReturnValue(new DOMRect(117, 100, 20, 200)),
    ]
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(details)
    const data = ribbonData("picture")
    try {
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 147, clientY: 165}))
      const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
      expect(marker.style.left).toBe("147px")
      expect(marker.style.top).toBe("100px")
      expect(marker.style.getPropertyValue("--drop-range-transform")).toContain("translateY(-50%)")

      hit.mockReturnValue(document.body)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: before.firstChild!, offset: 1})
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 147, clientY: 165}))
      expect(marker.isConnected).toBe(false)
    }
    finally { hit.mockRestore(); rects.forEach(rect => rect.mockRestore()) }
  })

  it.each(["document", "canvas", "slides"] as const)("captures ribbon drops on editor overlays in %s", mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    const surface = document.createElement("div")
    editor.addAppendix(surface)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: 0})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [surface, target]})
    const data = ribbonData("h1")
    const over = transferEvent("dragover", data)
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    surface.dispatchEvent(transferEvent("drop", data))
    expect(target.querySelectorAll("h1")).toHaveLength(1)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    surface.remove()
    Reflect.deleteProperty(document, "elementsFromPoint")
  })

  function packageDrop(action: string, target: Element, x = 200, y = 100) {
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, action)
    const post = vi.spyOn(editor, "postHostMessage")
    target.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))
    const message = post.mock.calls.find(([message]) => (message as {type?: string}).type === "editor-ribbon-drop")?.[0]
    return message as {action: string, position: RibbonDropPosition} | undefined
  }

  it("replays a deferred snippet drop at its live nested anchor in Slides", async () => {
    document.body.innerHTML = "<details open><summary>Title</summary><p>Body</p></details>"
    expect(editor.setDocumentLayout("slides", "document")).toBe(true)
    const details = document.querySelector("details")!, slide = details.parentElement!
    const items = Array.from(slide.children), paragraph = details.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 4})
    const message = packageDrop("user-snippet:nested", paragraph)
    expect(message?.position).toMatchObject({layout: "slides", nested: true})
    $.move(slide, slide.childNodes.length)
    const html = "<blockquote>Quote</blockquote>"
    const {actions} = editor.features.manipulation
    expect(await actions.insertRibbonDrop({type: "insertRibbonDrop", html, position: message!.position})).toBe(true)
    expect(details.querySelector<HTMLElement>(":scope > blockquote")?.style.position).toBe("")
    expect(Array.from(slide.children)).toEqual(items)
    expect(editor.setDocumentLayout("document", "slides")).toBe(true)
    expect(await actions.insertRibbonDrop({type: "insertRibbonDrop", html, position: message!.position})).toBe(false)
  })

  it("resolves a drop beside a sole selected image when there is no native caret", () => {
    document.body.innerHTML = "<picture><img></picture>"
    const image = document.querySelector("picture")!
    editor.features.selection.selectElement(image)
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 200, 100))
    const caretDescriptor = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => null})
    const descriptor = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    try {
      const data = ribbonData("h2")
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 300}))
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
      expect($.selectedElement).toBe(image)
      expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).not.toBeNull()
      document.body.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 300}))
      expect(Array.from(document.body.children).map(node => node.localName)).toEqual(["picture", "h2"])
      expect(image.isConnected).toBe(true)
      expect(document.querySelector("h2")!.contains($.anchor)).toBe(true)
    }
    finally {
      if(caretDescriptor) Object.defineProperty(document, "caretPositionFromPoint", caretDescriptor)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(descriptor) Object.defineProperty(document, "elementsFromPoint", descriptor)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it.each([elementDragType, ribbonInsertionDragType])("previews protected native ribbon drags on overlays using only %s", type => {
    document.body.innerHTML = "<p>content</p>"
    const paragraph = document.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 3})
    const surface = document.createElement("div")
    editor.addAppendix(surface)
    const data = new DataTransfer()
    data.setData(type, type === elementDragType ? "h1" : "element:h1")
    const hidden = vi.spyOn(data, "getData").mockReturnValue("")
    const over = transferEvent("dragover", data)
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    hidden.mockRestore()
    surface.dispatchEvent(transferEvent("drop", data))
    expect(document.querySelectorAll("h1")).toHaveLength(1)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it.each(["document", "canvas", "slides"] as const)("repeated native drags use the widget insertion channel in %s", mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    vi.spyOn($, "pointFromCoords").mockImplementation(() => ({node: target, offset: target.childNodes.length}))
    for(const tag of ["picture", "h2", "table", "details", "math"]) {
      const data = new DataTransfer()
      data.setData(ribbonInsertionDragType, `element:${tag}`)
      target.dispatchEvent(transferEvent("dragover", data))
      target.dispatchEvent(transferEvent("drop", data))
      expect(target.querySelector(tag)).not.toBeNull()
    }
    expect(editor.features.math.activeMath).toBe(target.querySelector("math"))
  })

  describe.each(["document", "canvas", "slides"] as const)("ribbon drop editing selection in %s", mode => {
    function drop(tag: string) {
      document.body.className = ""
      if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: target.childNodes.length})
      target.dispatchEvent(transferEvent("drop", ribbonData(tag), {clientX: 200, clientY: 100}))
      return target.lastElementChild!
    }

    it("uses the table command's first-cell selection", () => {
      const table = drop("table")
      expect(table.localName).toBe("table")
      expect(editor.features.table.hasCellSelection).toBe(true)
      expect(table.querySelector("td")!.contains($.anchor)).toBe(true)
      expect($.selectedElement).not.toBe(table)
    })

    it.each(["p", "h2", "details", "math"])("keeps the editing caret inside the dropped %s", tag => {
      const root = drop(tag)
      const content = tag === "details" ? root.querySelector("summary")! : tag === "math" ? root.querySelector("mrow")! : root
      expect(content.contains($.anchor)).toBe(true)
      expect($.range.collapsed).toBe(true)
      expect($.selectedElement).not.toBe(root)
    })

    it.each(["ul", "ol"])("places the caret in the first item of a dropped %s", tag => {
      const list = drop(tag)
      expect(list.localName).toBe(tag)
      expect(list.children).toHaveLength(1)
      expect(list.firstElementChild!.matches("li:empty")).toBe(true)
      expect($.anchor).toBe(list.firstElementChild)
      expect($.anchorOffset).toBe(0)
      expect(editor.features.list.getState().type).toBe(tag)
    })

    it("captures a blank graphic like click insertion", () => {
      const graphic = drop("svg")
      expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    })

    it.each(["picture", "iframe"] as const)("retains the click insertion selection for %s media", tag => {
      drop(tag)
      const media = document.querySelector(tag)!
      expect(media.localName).toBe(tag)
      const selected = $.selectedElement === media
      const captured = editor.features.selection.captureSelectedElement === media
      const collapsed = $.range.collapsed
      const parent = media.parentNode!
      const range = document.createRange()
      range.setStart(parent, parent.childNodes.length)
      range.collapse(true)
      editor.features.selection.selectDropRange(range)
      editor.features.media.actions.insertMedia({type: "insertMedia", media: tag})
      const inserted = parent.querySelectorAll(tag)
      expect(inserted).toHaveLength(2)
      const clicked = inserted[1]
      expect($.selectedElement === clicked).toBe(selected)
      expect(editor.features.selection.captureSelectedElement === clicked).toBe(captured)
      expect($.range.collapsed).toBe(collapsed)
    })
  })

  it.each(["document", "canvas", "slides"] as const)("inserts repeated prepared widget drops directly in %s", async mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    vi.spyOn($, "pointFromCoords").mockImplementation(() => ({node: target, offset: target.childNodes.length}))
    const post = vi.spyOn(editor, "postHostMessage")
    for(let index = 0; index < 3; index++) {
      const data = new DataTransfer()
      data.setData(ribbonInsertionDragType, "package:demo")
      data.setData("text/html", '<x-demo-widget><p>Content</p></x-demo-widget>')
      target.dispatchEvent(transferEvent("dragover", data))
      target.dispatchEvent(transferEvent("drop", data, {clientX: 200 + index * 100, clientY: 100}))
      await vi.waitFor(() => expect(target.querySelectorAll("x-demo-widget")).toHaveLength(index + 1))
      expect(editor.features.selection.captureSelectedElement).toBe(target.querySelectorAll("x-demo-widget")[index])
    }
    expect(post.mock.calls.some(([message]) => (message as {type?: string}).type === "editor-ribbon-drop")).toBe(false)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("previews a protected package drop without moving the selection and retains the committed drop point", async () => {
    document.body.innerHTML = '<p>before after</p><p>other</p>'
    const text = document.querySelector("p")!.firstChild!
    $.move(text, 1)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 7})
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "user-snippet:saved")
    const protectedData = vi.spyOn(data, "getData").mockReturnValue("")
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect(editor.appendix.querySelector('[part~="drop-range-caret"]')).not.toBeNull()
    protectedData.mockRestore()
    const message = packageDrop("user-snippet:saved", document.body)!
    $.move(document.querySelectorAll("p")[1].firstChild!, 0)
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<em>inserted</em>', position: message.position})).toBe(true)
    expect(document.querySelector("p")!.innerHTML).toBe('before <em>inserted</em>after')
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it.each(["canvas", "slides"] as const)("centers a saved snippet in %s and preserves nested content and explicit width", async mode => {
    document.body.className = ""
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 800, 600))
    vi.spyOn(editor.features.canvas, "clientPoint").mockImplementation((x, y) => ({x: (x - 100) / 2, y: (y - 50) / 2}))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      const scale = mode === "canvas" ? 2 : editor.features.slides.zoom
      return new DOMRect(100 + parseFloat(this.style.left || "0") * scale, 50 + parseFloat(this.style.top || "0") * scale, 80 * scale, 40 * scale)
    })
    const message = packageDrop("user-snippet:saved", target, 300, 150)!
    expect(message.position.layout).toBe(mode)
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<p style="width:80px"><b>Saved</b><!--keep--></p>', position: message.position})).toBe(true)
    const inserted = target.lastElementChild as HTMLElement
    expect(inserted.innerHTML, target.outerHTML).toBe('<b>Saved</b><!--keep-->')
    expect(inserted.style.width).toBe("80px")
    expect(inserted.style.left).toBe(mode === "canvas" ? "60px" : `${200 / editor.features.slides.zoom - 40}px`)
    expect(inserted.style.top).toBe(mode === "canvas" ? "30px" : `${100 / editor.features.slides.zoom - 20}px`)
    expect(inserted.parentElement).toBe(target)
  })

  it("does not route unknown ribbon actions or drops outside a slide", () => {
    expect(packageDrop("delete", document.body)).toBeUndefined()
    document.body.className = ""
    expect(editor.features.slides.convert("slides")).toBe(true)
    expect(packageDrop("package:demo", document.body)).toBeUndefined()
  })

  it("ignores an asynchronous drop whose target was replaced", async () => {
    document.body.innerHTML = '<p>before</p>'
    const text = document.querySelector("p")!.firstChild!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 2})
    const message = packageDrop("package-member:demo", document.body)!
    document.body.innerHTML = '<p>replacement</p>'
    editor.doc.syncFromDOM()
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<em>new</em>', position: message.position})).toBe(false)
    expect(document.querySelector("p")!.textContent).toBe("replacement")
  })

  it("retains the document drop position after a package reload restores the shared DOM", async () => {
    document.body.innerHTML = '<p>before after</p>'
    const text = document.querySelector("p")!.firstChild!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 7})
    const message = packageDrop("package:demo", document.body)!
    const initialState = editor.doc.snapshot()
    editor.destroy()
    document.body.innerHTML = '<p></p>'
    editor = new DOMEditor({initialState})
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<em>inserted </em>', position: message.position})).toBe(true)
    expect(document.querySelector("p")!.textContent).toBe("before inserted after")
  })

  it("undoes and redoes a positioned snippet drop as one authored change", async () => {
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const message = packageDrop("user-snippet:saved", document.body)!
    const before = editor.toHTML(true)
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<p style="width:80px">Saved</p>', position: message.position})).toBe(true)
    const after = editor.toHTML(true)
    expect(after).toContain("Saved")
    expect(after).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it.each(["document", "canvas", "slides"] as const)("drops graphic shapes, formula structures and styled lists in %s", mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    const point = vi.spyOn($, "pointFromCoords").mockImplementation(() => ({node: target, offset: target.childNodes.length}))
    for(const [action, selector] of [["insert-graphic-shape:rectangle", "svg"], ["insert-math:frac", "math mfrac"], ["list-style:ol:lower-alpha", "ol"]]) {
      const data = new DataTransfer()
      data.setData(ribbonInsertionDragType, action)
      target.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 100}))
      const inserted = target.querySelector(selector)
      expect(inserted, `${action}: ${target.innerHTML}`).not.toBeNull()
      if(mode === "document" && action.startsWith("insert-graphic")) expect((inserted as SVGSVGElement).style.position).toBe("")
      if(action.startsWith("insert-graphic-shape:")) {
        expect(editor.features.selection.captureSelectedElement).toBe(inserted)
        expect(editor.features.graphic.selectedShape).toBe(inserted!.querySelector("rect"))
      }
      if(action.startsWith("list-style:")) expect((inserted as HTMLElement).style.listStyleType).toBe("lower-alpha")
      if(mode !== "document") {
        let root = inserted!
        while(root.parentElement !== target) root = root.parentElement!
        expect((root as HTMLElement).style.position).toBe("absolute")
      }
    }
    point.mockRestore()
  })

  it("keeps a dropped formula in a positioned canvas text box", () => {
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    vi.spyOn(editor.features.canvas, "clientPoint").mockReturnValue({x: 100, y: 100})
    document.body.dispatchEvent(transferEvent("drop", ribbonData("math"), {clientX: 100, clientY: 100}))
    const box = document.body.lastElementChild as HTMLElement
    expect(box.localName).toBe("p")
    expect(box.style.position).toBe("absolute")
    expect(box.querySelector("math > mrow")?.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML")
  })

  it("centers ribbon elements within the slide under the drop", () => {
    document.body.removeAttribute("class")
    document.body.innerHTML = '<p style="z-index:40">Existing</p>'
    expect(editor.features.slides.convert("slides")).toBe(true)
    editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    const slide = document.querySelector<HTMLElement>("section.ww-slide")!
    const existing = slide.querySelector("p")!
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 800, 600))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return new DOMRect(100 + parseFloat(this.style.left || "0"), 100 + parseFloat(this.style.top || "0"), 40, 20)
    })
    const data = ribbonData("p")
    slide.dispatchEvent(transferEvent("drop", data, {clientX: 300, clientY: 250}))
    const item = Array.from(slide.children).find(child => child instanceof HTMLElement && child.style.left === "180px") as HTMLElement
    expect(item.localName).toBe("p")
    expect(item.style.left).toBe("180px")
    expect(item.style.top).toBe("140px")
    expect(Number(item.style.zIndex)).toBeGreaterThan(40)
    expect(existing.style.zIndex).toBe("40")
    const before = slide.children.length
    document.body.dispatchEvent(transferEvent("drop", ribbonData("p"), {clientX: 10, clientY: 10}))
    expect(slide.children).toHaveLength(before)
  })

  function beginDrag(element: Element) {
    $.selectElement(element)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    expect(surface).not.toBeNull()
    const data = new DataTransfer()
    surface.dispatchEvent(transferEvent("dragstart", data))
    return {data, surface}
  }

  it.each(["img", "picture", "audio", "video", "iframe", "embed", "object"])("replaces a %s on a direct media drop and supports undo and redo", tag => {
    const html = (label: string) => tag === "picture" ? `<picture><source srcset="${label}.webp"><img alt="${label}"></picture>`
      : tag === "img" || tag === "embed" ? `<${tag} src="${label}.test">` : `<${tag} src="${label}.test"><!--${label}--></${tag}>`
    document.body.innerHTML = `${html("source")}<figure id="kept-figure">${html("target")}<!--keep--><figcaption>Keep caption</figcaption></figure><p>After</p>`
    const source = document.body.firstElementChild!, figure = document.querySelector("figure")!, target = figure.firstElementChild!
    const caption = figure.querySelector("figcaption"), children = Array.from(source.childNodes)
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 240, 160))
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    const {data} = beginDrag(source)
    const hit = target.querySelector("img") ?? target
    expect(editor.features.manipulation.draggedElement).toBe(source)
    hit.dispatchEvent(transferEvent("dragover", data, {clientX: 220, clientY: 180}))
    const preview = editor.appendix.querySelector<HTMLElement>('[part~="media-drop-preview"]')!
    expect(preview.style.width).toBe("240px")
    expect(preview.style.height).toBe("160px")
    expect(preview.getRootNode()).toBe(editor.appendix)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    hit.dispatchEvent(transferEvent("drop", data, {clientX: 220, clientY: 180}))
    expect(figure.firstElementChild).toBe(source)
    expect(target.isConnected).toBe(false)
    expect(Array.from(source.childNodes)).toEqual(children)
    expect(figure.querySelector("figcaption")).toBe(caption)
    expect(figure.childNodes[1].nodeType).toBe(Node.COMMENT_NODE)
    expect(figure.id).toBe("kept-figure")
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).not.toMatch(/◆|media-drop-preview/)
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("media-drop-preview")
    editor.doc.undo(); expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo(); expect(editor.toHTML(true)).toBe(after)
  })

  it.each([false, true])("replaces pictures with images while retaining target placement (copy: %s)", copy => {
    document.body.innerHTML = '<img id="source" src="new.png"><p>Between</p><picture class="ww-float-right" style="--ww-float-size:180px"><img src="old.png"></picture>'
    const source = document.querySelector("img")!, target = document.querySelector("picture")!
    const {data} = beginDrag(source)
    target.firstElementChild!.dispatchEvent(transferEvent("drop", data, {ctrlKey: copy}))
    const result = document.body.lastElementChild!
    expect(result.localName).toBe("img")
    expect(result).toHaveAttribute("src", "new.png")
    expect(result).toHaveClass("ww-float-right")
    expect((result as HTMLElement).style.getPropertyValue("--ww-float-size")).toBe("180px")
    expect(result === source).toBe(!copy)
    if(!copy) expect(result.id).toBe("source")
    if(copy) expect(source.parentElement).toBe(document.body)
  })

  it("rechecks a remotely replaced media target at drop and cleans up cancelled previews", () => {
    document.body.innerHTML = '<video></video><audio></audio><p>Keep</p>'
    const source = document.querySelector("video")!, old = document.querySelector("audio")!
    const {data} = beginDrag(source)
    old.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).not.toBeNull()
    const current = document.createElement("audio")
    old.replaceWith(current)
    current.dispatchEvent(transferEvent("drop", data))
    expect(source.nextElementSibling?.localName).toBe("p")
    expect(document.querySelector("audio")).toBeNull()
    const next = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: source, offset: 0})
    source.dispatchEvent(transferEvent("dragover", next.data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    next.surface.dispatchEvent(transferEvent("dragend", next.data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("replaces media from sanitized external HTML and ribbon media", () => {
    document.body.innerHTML = '<picture><img alt="old"></picture><p>Keep</p>'
    const target = document.querySelector("picture")!, data = new DataTransfer()
    data.setData("text/html", '<picture><source srcset="new.webp"><img src="new.png" onerror="bad()"></picture>')
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 0})
    target.dispatchEvent(transferEvent("drop", data))
    expect(document.querySelectorAll("picture")).toHaveLength(1)
    expect(document.querySelector("img")).toHaveAttribute("src", "new.png")
    expect(document.querySelector("img")).not.toHaveAttribute("onerror")
    document.querySelector("picture")!.dispatchEvent(transferEvent("drop", ribbonData("video")))
    expect(document.querySelector("picture")).toBeNull()
    expect(document.querySelector("video")).not.toBeNull()
    expect(document.querySelector("p")).toHaveTextContent("Keep")
  })

  it("copies a captioned media unit with a fresh authored ID", () => {
    document.body.innerHTML = '<figure id="source-figure"><picture><img alt="source"></picture><figcaption>Source caption</figcaption></figure><picture><img alt="target"></picture>'
    const source = document.querySelector("figure")!, target = document.body.lastElementChild!
    const {data} = beginDrag(source)
    target.dispatchEvent(transferEvent("drop", data, {altKey: true}))
    const copy = document.body.lastElementChild!
    expect(copy.localName).toBe("figure")
    expect(copy.id).not.toBe(source.id)
    expect(document.querySelectorAll("#source-figure")).toHaveLength(1)
    expect(copy.querySelector("figcaption")).toHaveTextContent("Source caption")
    expect(copy.querySelector("img")).toHaveAttribute("alt", "source")
    expect(source.isConnected).toBe(true)
  })

  it("cleans up replacement previews on cancellation, mode changes and destruction", () => {
    document.body.innerHTML = '<picture><img></picture><picture><img></picture><p>Text</p>'
    const source = document.body.firstElementChild!, target = source.nextElementSibling!, paragraph = document.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 1})
    const {data, surface} = beginDrag(source)
    target.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).not.toBeNull()
    paragraph.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    target.dispatchEvent(transferEvent("dragover", data))
    surface.dispatchEvent(transferEvent("dragend", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    const next = beginDrag(source)
    target.dispatchEvent(transferEvent("dragover", next.data))
    editor.features.manipulation.disable()
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(source.isConnected && target.isConnected).toBe(true)
  })

  it("extends side targets from the element edges to the viewport with 8px spacing", () => {
    document.body.innerHTML = '<p>Anchor</p><video></video>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600))
    const anchor = document.querySelector("p")!, source = document.querySelector("video")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: anchor.firstChild!, offset: 1})
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 20, 200, 200))
    const {data} = beginDrag(source)
    for(const x of [292, 299, 300, 400, 499, 500, 507]) {
      expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:x, clientY:100}), source)).toBeNull()
      anchor.dispatchEvent(transferEvent("dragover", data, {clientX:x, clientY:100}))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
    for(const [x, side] of [[0, "left"], [100, "left"], [291, "left"], [508, "right"], [700, "right"], [799, "right"]] as const) {
      expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:x, clientY:100}), source)).toBe(anchor)
      expect(editor.features.manipulation.floatSide(anchor, x)).toBe(side)
    }
  })

  it.each((["canvas", "slides"] as const).flatMap(mode => [false, true].map(copy => ({mode, copy}))))("preserves a $mode item's layer on native move and raises only a new copy (copy: $copy)", ({mode, copy}) => {
    document.body.innerHTML = '<blockquote style="z-index:1">Background</blockquote><p style="z-index:40">Front</p>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const root = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    const source = root.querySelector("blockquote")!, front = root.querySelector("p")!
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600))
    $.selectElement(source)
    const data = new DataTransfer()
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: root, offset: root.childNodes.length})
    root.dispatchEvent(transferEvent("drop", data, {clientX: 300, clientY: 250, ctrlKey: copy}))
    const items = root.querySelectorAll("blockquote")
    expect(items).toHaveLength(copy ? 2 : 1)
    expect(source.style.zIndex).toBe("1")
    expect(front.style.zIndex).toBe("40")
    if(copy) expect(Number(items[1].style.zIndex)).toBeGreaterThan(40)
  })

  function widgetReorderFixture() {
    editor.schema.extendWidgets([
      {tagName: "transfer-timeline", editingConfig: {content: "transfer-event*"}},
      {tagName: "transfer-event", editingConfig: {group: "", content: "h2 flow+", propagateEvents: ["dragstart", "dragend"]}},
    ])
    document.body.innerHTML = '<transfer-timeline><transfer-event id="first" date="1900"><h2 slot="title">First</h2><p>One</p></transfer-event><transfer-event id="second" date="1800"><h2 slot="title">Second</h2><p>Two</p></transfer-event><transfer-event id="third" date="2000"><h2 slot="title">Third</h2><p>Three</p></transfer-event></transfer-timeline>'
    const parent = document.querySelector("transfer-timeline")!
    const events = Array.from(parent.children) as HTMLElement[]
    for(const [index, event] of events.entries()) {
      event.style.display = "contents"
      event.attachShadow({mode: "open"}).innerHTML = '<div><button type="button" draggable="true">Select event</button></div><div><slot name="title"></slot><slot></slot></div>'
      event.shadowRoot!.querySelector("button")!.draggable = true
      vi.spyOn(event, "getBoundingClientRect").mockReturnValue(new DOMRect())
      for(const box of event.shadowRoot!.children) {
        vi.spyOn(box, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20 + index * 100, 500, 80))
      }
    }
    const point = vi.spyOn($, "pointFromCoords")
    const begin = (source = events[0], frame = false) => {
      const data = new DataTransfer()
      if(frame) {
        editor.features.selection.captureElement(source)
        const mover = editor.features.transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
        expect(mover.draggable).toBe(true)
        mover.dispatchEvent(transferEvent("dragstart", data))
      }
      else {
        const handle = source.shadowRoot!.querySelector("button")!
        handle.focus()
        handle.dispatchEvent(transferEvent("dragstart", data))
      }
      expect(editor.features.manipulation.draggedElement).toBe(source)
      return data
    }
    return {parent, events, point, begin}
  }

  it.each(["edge", "frame"])("reorders contentful widget siblings from the %s using rendered gap previews and preserves dates", handle => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const source = events[0], target = events[2], content = source.innerHTML
    const data = begin(source, handle === "frame")
    point.mockReturnValue({node: target.querySelector("p")!.firstChild!, offset: 2})
    const before = parent.innerHTML
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 290}))
    expect(data.dropEffect).toBe("move")
    const preview = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
    expect(preview).not.toBeNull()
    expect(preview.style.top).toBe("300px")
    expect(parent.innerHTML).toBe(before)
    target.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 290}))
    expect(Array.from(parent.children)).toEqual([events[1], events[2], source])
    expect(source.innerHTML).toBe(content)
    expect(events.map(event => event.getAttribute("date"))).toEqual(["1900", "1800", "2000"])
    expect(source.getAttribute("style")).toBe("display: contents;")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
  })

  it("places widget drop previews between rendered sibling boxes when dragging upward", () => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const data = begin(events[2])
    point.mockReturnValue({node: events[1].querySelector("h2")!.firstChild!, offset: 1})
    events[1].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 125}))
    expect(editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!.style.top).toBe("110px")
    events[1].dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 125}))
    expect(Array.from(parent.children)).toEqual([events[0], events[2], events[1]])
  })

  it("accepts structural widgets by type while excluding them from flow containers", () => {
    const {parent, events} = widgetReorderFixture()
    const source = events[0]
    expect(editor.schema.canInsert(parent, source, parent.childNodes.length)).toBe(true)
    for(const container of [document.body, document.createElement("section"), document.createElement("p"), events[1]]) {
      expect(editor.schema.canInsert(container, source, container.childNodes.length)).toBe(false)
    }
  })

  it.each(["transfer-event*", "widget*"])("allows moving a structural widget into another container declaring %s", content => {
    const {parent, events, point, begin} = widgetReorderFixture()
    editor.schema.extendWidgets([{tagName: "transfer-destination", editingConfig: {content}}])
    const destination = document.createElement("transfer-destination")
    parent.after(destination)
    const source = events[0], date = source.getAttribute("date")
    const data = begin(source)
    point.mockReturnValue({node: destination, offset: 0})
    destination.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 350}))
    expect(data.dropEffect).toBe("move")
    destination.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 350}))
    expect(Array.from(destination.children)).toEqual([source])
    expect(Array.from(parent.children)).toEqual([events[1], events[2]])
    expect(source.getAttribute("date")).toBe(date)
    expect(editor.schema.isContentValid(destination)).toBe(true)
  })

  it("disables dragging and the Move affordance for an immovable widget without locking its content", () => {
    const {parent, events} = widgetReorderFixture()
    editor.schema.extendWidgets([{tagName: "transfer-event", editingConfig: {
      group: "", content: "h2 flow+", movable: false,
    }}])
    const source = events[0]
    editor.features.selection.captureElement(source)
    expect(editor.allows("move", source)).toBe(false)
    expect(editor.allowsSelection("move")).toBe(false)
    expect(editor.allows("edit", source.querySelector("p"))).toBe(true)
    expect(editor.allows("move", parent)).toBe(true)
    const mover = editor.features.transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
    expect(mover.hidden).toBe(true)
    expect(mover.draggable).toBe(false)
    const data = new DataTransfer()
    const start = transferEvent("dragstart", data)
    editor.features.manipulation.startNodeDrag(start as DragEvent, source)
    expect(start.defaultPrevented).toBe(true)
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
    expect(data.types).toHaveLength(0)
  })

  it.each(["gap", "text"])("rejects a structural widget drop outside its parent over a %s", placement => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside the timeline"
    parent.after(paragraph)
    const data = begin()
    point.mockReturnValue(placement === "text" ? {node: paragraph.firstChild!, offset: 2} : {node: document.body, offset: 1})
    const original = events.map(event => event.innerHTML)
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 400}))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 400}))
    expect(Array.from(parent.children)).toEqual(events)
    expect(events.map(event => event.innerHTML)).toEqual(original)
    expect(events[0].parentElement).toBe(parent)
  })

  it("rejects a no-op widget gap and keeps the original order on cancel", () => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const original = parent.innerHTML
    const data = begin()
    point.mockReturnValue({node: events[1].querySelector("p")!, offset: 0})
    events[1].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 125}))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    point.mockReturnValue({node: events[2].querySelector("p")!, offset: 0})
    events[2].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 290}))
    events[0].shadowRoot!.querySelector("button")!.dispatchEvent(transferEvent("dragend", data))
    expect(parent.innerHTML).toBe(original)
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
  })

  it.each(["h2", "p"])("rejects widget sibling gaps that move %s across a required title", tag => {
    const {events, point} = widgetReorderFixture()
    const source = events[0].querySelector(tag)!
    const {data} = beginDrag(source)
    point.mockReturnValue({node: events[0], offset: tag === "h2" ? 2 : 0})
    const original = events[0].innerHTML
    events[0].dispatchEvent(transferEvent("dragover", data))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    events[0].dispatchEvent(transferEvent("drop", data))
    expect(events[0].innerHTML).toBe(original)
  })

  it("keeps unforwarded private widget drag handles out of the editor", () => {
    const {events} = widgetReorderFixture()
    editor.schema.extendWidgets([{tagName: "transfer-event", editingConfig: {content: "h2 flow+"}}])
    const handle = events[0].shadowRoot!.querySelector("button")!
    handle.focus()
    const data = new DataTransfer()
    handle.dispatchEvent(transferEvent("dragstart", data))
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
    expect(data.getData(nodeDragType)).toBe("")
  })

  it("rechecks widget source identity on drop", () => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const data = begin()
    point.mockReturnValue({node: events[2].querySelector("p")!, offset: 0})
    events[2].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 290}))
    const replacement = events[0].cloneNode(true)
    events[0].replaceWith(replacement)
    const html = editor.toHTML(true)
    events[2].dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 290}))
    expect(editor.toHTML(true)).toBe(html)
    expect(parent.firstElementChild).toBe(replacement)
  })

  it.each([true, false])("moves live widget nodes with atomic-move support %s and supports undo/redo", atomic => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const move = vi.fn((node: Node, before: Node | null) => { parent.insertBefore(node, before) })
    Object.defineProperty(parent, "moveBefore", {value: atomic ? move : undefined})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const data = begin()
    point.mockReturnValue({node: events[2].querySelector("p")!, offset: 0})
    events[2].dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 290}))
    expect(parent.lastElementChild).toBe(events[0])
    expect(move.mock.calls.length).toBe(atomic ? 1 : 0)
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toBe(original)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("captures a dragged element after dragend from its current DOM, once, without moving it", () => {
    document.body.innerHTML = '<section><demo-widget class="authored ◆temporary"><!--keep--><span>before</span></demo-widget></section><p>Outside</p>'
    const source = document.querySelector("demo-widget")!
    $.selectElement(source)
    expect($.selectedElement).toBe(source)
    const data = new DataTransfer()
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    const token = data.getData(nodeDragType)
    expect(token).not.toBe("")
    const action = editor.features.manipulation.actions.getDraggedSnippet
    expect(action({type: "getDraggedSnippet", token: "foreign"})).toBeNull()
    editor.features.manipulation.endNodeDrag()
    source.querySelector("span")!.textContent = "current"
    const snippet = action({type: "getDraggedSnippet", token})!
    expect(snippet.html).toContain('<demo-widget class="authored"><!--keep--><span>current</span></demo-widget>')
    expect(snippet.html).not.toContain("◆")
    expect(source.isConnected).toBe(true)
    expect(action({type: "getDraggedSnippet", token})).toBeNull()
  })

  it.each(["replace", "disable"])("rejects a dragged snippet after %s", ending => {
    document.body.innerHTML = '<section><demo-widget>old</demo-widget></section><p>Outside</p>'
    const source = document.querySelector("demo-widget")!
    $.selectElement(source)
    const data = new DataTransfer()
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    expect(data.getData(nodeDragType)).not.toBe("")
    if(ending === "replace") source.replaceWith(source.cloneNode(true))
    else editor.features.manipulation.disable()
    expect(editor.features.manipulation.actions.getDraggedSnippet({type: "getDraggedSnippet", token: data.getData(nodeDragType)})).toBeNull()
  })

  function dropAt(data: DataTransfer, node: Node, offset: number, extra: Record<string, unknown> = {}) {
    vi.spyOn($, "pointFromCoords").mockReturnValue({node, offset})
    const event = transferEvent("drop", data, extra)
    document.body.dispatchEvent(event)
    return event
  }

  it.each(["move", "copy", "cancel"])("keeps the dragged widget in the breadcrumb until %s ends", ending => {
    document.body.innerHTML = '<blockquote><demo-widget>source<!--keep--></demo-widget></blockquote><blockquote><p>target</p></blockquote>'
    const source = document.querySelector("demo-widget")!, target = document.querySelector("blockquote:last-child")!
    const {data, surface} = beginDrag(source)
    const post = vi.spyOn(editor, "postHostMessage")
    const latest = () => post.mock.calls.filter(([message]) => (message as {type: string}).type === selectionChangeEvent)
      .at(-1)![0] as {detail: SelectionChangeDetail}
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: 1})
    target.dispatchEvent(transferEvent("dragover", data))
    editor.postSelectionPath()
    expect(latest().detail.path.at(-1)?.path).toEqual([0, 0])
    expect(latest().detail.gap).toBeUndefined()
    if(ending === "cancel") surface.dispatchEvent(transferEvent("dragend", data))
    else dropAt(data, target, 1, {ctrlKey: ending === "copy"})
    expect(editor.features.manipulation.draggedElement).toBeNull()
    expect(latest().detail.path.at(-1)?.path).toEqual(ending === "cancel" ? [0, 0] : [1, 1])
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("derives the dragged breadcrumb from the current DOM and releases disconnected sources", () => {
    document.body.innerHTML = '<blockquote><demo-widget>source</demo-widget></blockquote><blockquote><p>target</p></blockquote>'
    const source = document.querySelector("demo-widget")!, target = document.querySelector("blockquote:last-child")!
    beginDrag(source)
    const post = vi.spyOn(editor, "postHostMessage")
    const latest = () => post.mock.calls.filter(([message]) => (message as {type: string}).type === selectionChangeEvent)
      .at(-1)![0] as {detail: SelectionChangeDetail}
    target.append(source)
    $.move(target, 0)
    editor.postSelectionPath()
    expect(latest().detail.path.at(-1)?.path).toEqual([1, 1])
    source.remove()
    editor.postSelectionPath()
    expect(editor.features.manipulation.draggedElement).toBeNull()
    expect(latest().detail.path.at(-1)?.path).toEqual([])
    expect(latest().detail.path.at(-1)?.sections?.at(-1)?.path).toEqual([1])
    $.move(document.body, 2)
    editor.postSelectionPath()
    expect(latest().detail.gap).toEqual({parentPath: [], offset: 2})
  })

  it.each(["mover", "scale-up", "scale-right", "scale-down", "scale-left"].flatMap(handle =>
    [false, true].map(copy => ({handle, copy}))))("uses native element drag semantics from $handle (copy: $copy)", ({handle, copy}) => {
    document.body.innerHTML = '<blockquote><demo-widget draggable="false">before<!--keep--><b>content</b></demo-widget></blockquote><p>target</p>'
    const source = document.querySelector("demo-widget")!, quote = source.parentElement!
    const children = Array.from(source.childNodes)
    editor.features.selection.captureElement(source)
    const mover = editor.features.transformation.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${handle}`)!
    expect(mover.draggable).toBe(true)
    const down = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0})
    mover.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    const data = new DataTransfer()
    const start = transferEvent("dragstart", data)
    mover.dispatchEvent(start)
    expect(start.defaultPrevented).toBe(false)
    expect(data.effectAllowed).toBe("copyMove")
    expect(data.getData("application/x-webwriter-node")).not.toBe("")
    expect(data.getData("text/html")).not.toContain("◆")
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    const over = transferEvent("dragover", data, {ctrlKey: copy})
    document.body.dispatchEvent(over)
    expect(data.dropEffect).toBe(copy ? "copy" : "move")
    dropAt(data, document.body, 2, {ctrlKey: copy})
    const result = document.body.lastElementChild!
    expect(result.localName).toBe("demo-widget")
    expect(result.getAttribute("draggable")).toBe("false")
    if(copy) {
      expect(source.parentElement).toBe(quote)
      expect(result).not.toBe(source)
    }
    else {
      expect(result).toBe(source)
      expect(Array.from(source.childNodes)).toEqual(children)
    }
    mover.dispatchEvent(transferEvent("dragend", data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toMatch(/◆|transform-overlay|node-drag-surface/)
  })

  it.each([[80, "left"], [220, "right"], [500, "right"]] as const)("floats dragged content at x=%i with native CSS", (x, side) => {
    document.body.innerHTML = '<pre>source</pre><blockquote><p>nested</p></blockquote>'
    const source = document.querySelector("pre")!, target = document.querySelector("blockquote")!
    const nested = target.querySelector("p")!
    vi.spyOn(nested, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const {data} = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstElementChild!.firstChild!, offset: 2})
    target.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 50}))
    const preview = editor.appendix.querySelector("#◆float-drop-preview")
    expect(preview?.getAttribute("part")).toContain(`float-drop-preview-${side}`)
    target.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: 50}))
    expect(source.parentElement).toBe(target)
    expect(source.nextElementSibling).toBe(nested)
    expectClassFloat(source, side)
    expect(source.style.maxWidth).toBe("")
    expect(source.style.marginLeft).toBe("")
    expect(source.style.marginRight).toBe("")
    expect(source.style.getPropertyValue("--ww-float-spacing")).toBe("")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("rejects a dragged inline element's descendants before resolving the containing paragraph", () => {
    document.body.innerHTML = '<p><strong>source <span>nested</span></strong> rest</p>'
    const source = document.querySelector("strong")!
    const child = source.querySelector("span")!
    vi.spyOn(document.querySelector("p")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const event = new MouseEvent("mousemove", {clientX: 125, clientY: 50, bubbles: true})
    child.dispatchEvent(event)
    expect(editor.features.manipulation.floatDropTarget(event, source)).toBeNull()
  })

  it("keeps ribbon snippet drops on visible text at the native caret and leaves blank space eligible for floats", () => {
    document.body.innerHTML = '<p>before after</p><p>end</p>'
    const textNode = document.querySelector("p")!.firstChild!
    const source = document.createElement("div")
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "user-snippet:saved")
    const hitText = vi.spyOn($, "pointFromCoords").mockReturnValue({node: textNode, offset: 7})
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([new DOMRect(100, 40, 80, 18)] as unknown as DOMRectList)
    const prepare = vi.spyOn(editor.features.manipulation, "prepareFloatDropTargets")

    const overText = transferEvent("dragover", data, {clientX: 140, clientY: 49}) as MouseEvent
    expect(editor.features.manipulation.floatDropTarget(overText, source)).toBeNull()
    expect(prepare).not.toHaveBeenCalled()

    const inBlankSpace = transferEvent("dragover", data, {clientX: 80, clientY: 49}) as MouseEvent
    editor.features.manipulation.floatDropTarget(inBlankSpace, source)
    expect(hitText).toHaveBeenCalledTimes(2)
    expect(prepare).toHaveBeenCalledOnce()
  })

  it.each([
    ["the dragged element", "source"],
    ["a descendant", "nested"],
  ] as const)("does not float or preview a drop onto %s in either half", (_description, hitSelector) => {
    for(const x of [125, 175]) {
      document.body.innerHTML = '<blockquote style="color: red; float: left; margin: 8px; width: 80px"><p>source <strong>nested</strong></p></blockquote><p>end</p>'
      const source = document.querySelector("blockquote")!
      const hit = hitSelector === "source" ? source : source.querySelector("strong")!
      const originalStyle = source.getAttribute("style")
      const originalOrder = Array.from(document.body.childNodes)
      vi.spyOn(hit, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
      const {data} = beginDrag(source)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: hit, offset: hit === source ? 0 : 1})

      hit.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 50}))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
      hit.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: 50}))

      expect(source.getAttribute("style")).toBe(originalStyle)
      expect(Array.from(document.body.childNodes)).toEqual(originalOrder)
      expect(document.body.firstElementChild).toBe(source)
      expect(document.body.lastElementChild?.textContent).toBe("end")
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
  })

  it.each([[80, "left"], [220, "right"]] as const)("extends the %s margin target beyond the preview footprint", (x, side) => {
    document.body.innerHTML = '<video style="width:40px;min-width:0;height:60px"></video><p>target</p><p>displaced content</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 60))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    const {data} = beginDrag(source)
    const event = new MouseEvent("mousemove", {clientX:x, clientY:100})
    expect(editor.features.manipulation.floatDropTarget(event, source)).toBe(target)
    expect(editor.features.manipulation.floatSide(target, x)).toBe(side)
    editor.features.manipulation.showFloatDropPreview(target, side, "transfer", source)
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(parseFloat(preview.style.top)).toBe(50)
    expect(parseFloat(preview.style.height)).toBe(60)
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:150, clientY:100}), source)).toBeNull()
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:x, clientY:500}), source)).toBe(target)
    document.body.dispatchEvent(transferEvent("drop", data, {clientX:x, clientY:100}))
    expect(source.nextElementSibling).toBe(target)
    expectClassFloat(source, side)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(document.body.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("keeps native minimum widths in float previews without changing authored sizing", () => {
    document.body.innerHTML = '<video style="width:120px;min-width:175px;height:90px"></video><p>target</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 175, 90))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 300, 30))
    const authored = source.getAttribute("style")
    editor.features.manipulation.showFloatDropPreview(target, "left", "transfer", source)
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(parseFloat(preview.style.width)).toBe(175)
    expect(parseFloat(preview.style.height)).toBe(90)
    expect(source.getAttribute("style")).toBe(authored)
    editor.features.manipulation.clearFloatDropPreview("transfer")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("measures drop targets in many parents with one reused probe", () => {
    document.body.innerHTML = '<table><tbody>' + Array.from({length: 8}, (_, row) =>
      `<tr><td><p>cell ${row}a</p></td><td><p>cell ${row}b</p></td></tr>`).join("") + '</tbody></table><video controls style="width:40px;height:120px"></video>'
    const source = document.querySelector("video")!
    vi.spyOn(document.querySelector("table")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 400, 320))
    document.body.style.cssText = 'padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 900))
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 800, 40, 120))
    for(const [index, cell] of Array.from(document.querySelectorAll("td")).entries()) {
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 40))
      vi.spyOn(cell.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 30))
    }
    // Each element inserted into the appendix makes the style engine repeat
    // BODY's :has() tests over the document; count them.
    const inserted: Node[] = []
    const observer = new MutationObserver(records => records.forEach(record => inserted.push(...Array.from(record.addedNodes))))
    observer.observe(editor.appendix, {subtree: true, childList: true})
    editor.features.manipulation.prepareFloatDropTargets(source)
    inserted.push(...observer.takeRecords().flatMap(record => Array.from(record.addedNodes)))
    observer.disconnect()
    // Sixteen cells are sixteen parents with two sides each. Their shared
    // lengths are resolved once and one probe serves every parent.
    const probes = inserted.filter(node => node instanceof HTMLElement && node.parentElement?.parentNode !== editor.appendix && !node.id)
    expect(inserted.length).toBeLessThan(20)
    expect(probes.length).toBeLessThan(20)
    for(const paragraph of Array.from(document.querySelectorAll("td > p")).slice(0, 4)) {
      const rect = paragraph.getBoundingClientRect()
      const event = new MouseEvent("mousemove", {clientX: rect.right - 4, clientY: rect.top + 10})
      expect(editor.features.manipulation.floatDropTarget(event, source)).toBeNull()
    }
  })

  it("finds the document's other floats once while measuring many parents", () => {
    document.body.innerHTML = '<aside class="ww-float-right" style="width:120px">note</aside><table><tbody>' + Array.from({length: 8}, (_, row) =>
      `<tr><td><p>cell ${row}a</p></td><td><p>cell ${row}b</p></td></tr>`).join("") + '</tbody></table><video controls style="width:40px;height:120px"></video>'
    const source = document.querySelector("video")!
    vi.spyOn(document.querySelector("table")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 400, 320))
    document.body.style.cssText = 'padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 900))
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 800, 40, 120))
    for(const [index, cell] of Array.from(document.querySelectorAll("td")).entries()) {
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 40))
      vi.spyOn(cell.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 30))
    }
    const floatQueries = () => query.mock.calls.filter(([selector]) => String(selector).includes(".ww-float-left")).length
    const query = vi.spyOn(document.body, "querySelectorAll")
    editor.features.manipulation.prepareFloatDropTargets(source)
    expect(floatQueries()).toBe(1)
    const paragraph = document.querySelector("td > p")!, rect = paragraph.getBoundingClientRect()
    const event = new MouseEvent("mousemove", {clientX: rect.right - 4, clientY: rect.top + 10})
    expect(editor.features.manipulation.floatDropTarget(event, source)).toBeNull()
    expect(floatQueries()).toBe(1)

    // A float that appears later belongs to the next measurement, which the
    // drag schedules for every authored change.
    document.querySelector("aside")!.classList.replace("ww-float-right", "ww-float-left")
    editor.features.manipulation.prepareFloatDropTargets(source)
    expect(floatQueries()).toBe(2)
    // A single preview outside such a pass still reads the current floats.
    editor.features.manipulation.clearFloatDropTargets()
    editor.features.manipulation.showFloatDropPreview(paragraph, "left", "transfer", source)
    expect(floatQueries()).toBe(3)
    expect(document.body.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("shares a float drop with BODY's column tokens as one change and refreshes its selection once", async () => {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
    document.body.innerHTML = '<video style="width:40px;height:60px"></video><p>target</p><p>displaced content</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 60))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const {data} = beginDrag(source)
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX: 80, clientY: 100}), source)).toBe(target)
    await new Promise(resolve => setTimeout(resolve))
    let changes = 0, tokens: string | null = null
    const count = (transaction: {changed: Map<unknown, unknown>}) => { if(transaction.changed.size) changes++ }
    editor.doc.doc.on("afterTransaction", count)
    const process = vi.spyOn(editor.features.selection, "processSelection")
    try {
      document.body.dispatchEvent(transferEvent("drop", data, {clientX: 80, clientY: 100}))
      // The tokens are authored state: written with the drop, not by a later refresh.
      tokens = document.body.getAttribute("style")
      expect(document.body.style.getPropertyValue("--ww-left-column-default-width")).not.toBe("")
      expect(process).not.toHaveBeenCalled()
      await new Promise(resolve => setTimeout(resolve))
      await new Promise(resolve => setTimeout(resolve))
      expect(changes).toBe(1)
      expect(process).toHaveBeenCalledTimes(1)
    }
    finally { editor.doc.doc.off("afterTransaction", count) }
    expectClassFloat(source, "left")
    expect(source.nextElementSibling).toBe(target)
    expect($.selectedElement).toBe(source)
    expect(hasPresentationState(source, "element-selected")).toBe(true)

    editor.doc.undo()
    const restored = document.querySelector("video")!
    expect(restored).not.toHaveClass("ww-float-left")
    expect(restored.nextElementSibling).toBe(target)
    expect(document.body.style.getPropertyValue("--ww-left-column-default-width")).toBe("")
    editor.doc.redo()
    expect(document.querySelector("video")).toHaveClass("ww-float-left")
    expect(document.body.getAttribute("style")).toBe(tokens)
    expect(editor.toHTML(true)).not.toMatch(/◆|float-drop-preview|node-drag-surface/)
  })

  it("previews every successive paragraph in both drag directions without remeasurement", () => {
    document.body.innerHTML = '<p>first</p><p>second</p><p>third</p><video controls style="width:40px;height:120px"></video>'
    const source = document.querySelector("video")!, paragraphs = Array.from(document.querySelectorAll("p"))
    document.body.style.cssText = 'padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 500))
    const sourceRect = vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 120))
    for(const [index, paragraph] of paragraphs.entries()) vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, index * 40, 400, 30))
    editor.features.manipulation.prepareFloatDropTargets(source)
    sourceRect.mockClear()
    for(const index of [0, 1, 2, 1, 0]) {
      const x = 580, event = new MouseEvent("mousemove", {clientX:x, clientY:index * 40 + 10})
      const target = editor.features.manipulation.floatDropTarget(event, source)
      expect(target).toBe(paragraphs[index])
      editor.features.manipulation.showFloatDropPreview(target!, "right", "transfer", source)
      expect(parseFloat(editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!.style.top)).toBe(index * 40)
    }
    expect(sourceRect).not.toHaveBeenCalled()
  })

  it.each([false, true].flatMap(copy => ["before", "after"].map(edge => ({copy, edge}))))("returns floated content to a zero-margin flow gap from $edge (copy: $copy)", ({copy, edge}) => {
    document.body.innerHTML = '<picture style="width:80px;margin:9px;color:teal" class="ww-float-right"><!--keep--><img alt="source"></picture><blockquote><p>first</p><!--boundary--><p>second</p></blockquote>'
    const source = document.querySelector("picture")!, quote = document.querySelector("blockquote")!
    const [first, second] = Array.from(quote.children)
    const child = source.querySelector("img")!
    const comment = quote.childNodes[1]
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 80))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 130, 100, 80))
    const target = edge === "before" ? second : first
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 2})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const {data} = beginDrag(source)
    const point = {clientX: 150, clientY: edge === "before" ? 132 : 128, ctrlKey: copy}
    target.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).not.toBeNull()
    target.dispatchEvent(transferEvent("drop", data, point))
    const placed = quote.children[1] as HTMLElement
    expect(Array.from(quote.children).map(element => element.localName)).toEqual(["p", "picture", "p"])
    expect(placed).not.toHaveClass("ww-float-right")
    expect(placed.style.margin).toBe("9px")
    expect(placed.style.width).toBe("80px")
    expect(placed.style.color).toBe("teal")
    expect(placed === source).toBe(!copy)
    if(!copy) expect(placed.querySelector("img")).toBe(child)
    expect(quote.contains(comment)).toBe(true)
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toMatch(/◆|drop-range|float-drop-preview/)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

})
