// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, onTestFinished, vi} from "vitest"
import "@testing-library/jest-dom/vitest"
import * as Y from "yjs"
import {graphicPresetFillRule, graphicPresetPath, isGraphicPresetType, readGraphicPreset, writeGraphicPreset, graphicPresetHandles} from "../graphic-shapes"
import {DOMEditor} from "../domeditor"
import {shapeKeyboardInputEvent, markStateChangeEvent, selectionChangeEvent} from "../editor-bridge"
import {previewFrameHTML} from "../frame-document"
import {$, clearEditorMarkerClasses} from "../utility"
import {flushPresentationStyles, hasPresentationState, presentationStateElements, setPresentationState} from "../presentation-state.js"
import {
  graphicShapeDragType,
  SVG_NAMESPACE,
  graphicShapeForNode,
  graphicShapeOptions,
  graphicShapeRoots,
  graphicShapeType,
  graphicPathGeometry,
  boundsForPoints,
  standaloneGraphicShape,
} from "../graphic"
import {
  clickShape,
  imageDragEvent,
  insertionOptions,
  insertionPresets,
  mutationsDelivered,
  withNativePresetBounds,
} from "./graphic.test-utils"

let editor: DOMEditor

beforeEach(() => {
  document.body.replaceChildren()
  editor = new DOMEditor()
  $.move(document.body.firstElementChild!)
})

afterEach(() => editor.destroy())

it("edits standalone SVG text without inventing a shape or rebuilding positioned spans", () => {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg")
  const text = document.createElementNS(SVG_NAMESPACE, "text")
  const span = document.createElementNS(SVG_NAMESPACE, "tspan")
  text.setAttribute("x", "100")
  span.setAttribute("rotate", "20")
  span.textContent = "label"
  text.append(span)
  svg.append(text)
  document.body.append(svg)
  span.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  expect(proxy).not.toBeNull()
  editor.features.mark.toggleMark("b")
  expect(svg.firstElementChild).toBe(text)
  expect(text.firstElementChild).toBe(span)
  expect(span.getAttribute("rotate")).toBe("20")
  expect(editor.features.mark.getState().marks).toContain("b")
  editor.destroy()
  expect(hasPresentationState(text, "graphic-text-editing")).toBe(false)
  expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
})


it("cleans up the SVG text input and marker when a remote edit replaces the label", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "diamond"})
  document.querySelector("polygon")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const old = document.querySelector("text")!
  const replacement = document.createElementNS(SVG_NAMESPACE, "text")
  replacement.textContent = "remote"
  old.replaceWith(replacement)
  editor.features.graphic.refresh()
  expect(hasPresentationState(old, "graphic-text-editing")).toBe(false)
  expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
  expect(replacement.textContent).toBe("remote")
})


it("stops routing marks to a label when the document selection moves elsewhere", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "diamond"})
  document.querySelector("polygon")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const text = document.querySelector("text")!
  const paragraph = document.createElement("p")
  paragraph.textContent = "outside"
  document.body.append(paragraph)
  document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 0, paragraph.firstChild!, 7)
  editor.features.graphic.refresh()
  editor.features.mark.toggleMark("b")
  expect(paragraph.querySelector("b")?.textContent).toBe("outside")
  expect(text.querySelector("tspan")).toBeNull()
  expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
})


it.each([
  {matrix:{a:.5,b:0,c:0,d:.5,e:40,f:20},center:{x:190,y:95}},
  {matrix:{a:0,b:.5,c:-.5,d:0,e:200,f:10},center:{x:125,y:160}},
])("centers an empty label caret independently of glyph bearings ($matrix)", ({matrix,center}) => {
  const svg = document.createElementNS(SVG_NAMESPACE, "svg")
  svg.innerHTML = '<g><rect x="100" y="80" width="400" height="140"/><text x="300" y="150" font-size="48" dominant-baseline="middle"></text></g>'
  document.body.append(svg)
  const text = svg.querySelector("text")!
  Object.defineProperty(text, "getScreenCTM", {value: () => matrix})
  Object.defineProperty(svg.querySelector("rect")!, "getScreenCTM", {value: () => matrix})
  const measure = vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(function(this: Range) {
    const sample = this.startContainer.parentElement
    if(sample?.getRootNode() !== editor.appendix || sample.localName !== "text") return new DOMRect()
    expect(this.collapsed).toBe(true)
    expect(sample.getAttribute("x")).toBe("300")
    expect(sample.getAttribute("y")).toBe(text.getAttribute("y"))
    expect(sample.parentElement!.getAttribute("transform")).toBe(`matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})`)
    expect(text.childNodes).toHaveLength(0)
    return new DOMRect(214, 53, 22, 28)
  })
  try {
    svg.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
    const caret = editor.appendix.querySelector<HTMLElement>('[part="graphic-text-caret"]')!
    expect(parseFloat(caret.style.left)+.5).toBe(center.x)
    expect(parseFloat(caret.style.top)+14).toBe(center.y)
    expect(caret.style.height).toBe("28px")
    expect(editor.appendix.querySelector("svg text")).toBeNull()
    expect(text.childNodes).toHaveLength(0)
    expect(editor.features.graphic.textEditingRange?.collapsed).toBe(true)
    const proxy = editor.appendix.querySelector(".◆graphic-label-input")!
    proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "Label", cancelable: true}))
    expect(text.textContent).toBe("Label")
    expect(editor.toHTML(true)).not.toContain("graphic-text")
  }
  finally { measure.mockRestore() }
})

it("creates an editable centered label on double-clicking an unlabeled shape", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  const rect = document.querySelector("rect")!
  rect.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const text = rect.parentElement!.querySelector("text")!
  expect(text.textContent).toBe("")
  expect(Number(text.getAttribute("x"))).toBe(Number(rect.getAttribute("x")) + Number(rect.getAttribute("width")) / 2)
  expect(Number.isFinite(Number(text.getAttribute("y")))).toBe(true)
  expect(text.getAttribute("dominant-baseline")).toBe("alphabetic")
  expect(parseFloat(text.style.inlineSize)).toBe(Number(rect.getAttribute("width"))-16)
  const proxy = editor.appendix.querySelector(".◆graphic-label-input")!
  editor.features.mark.toggleMark("b")
  proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "New", cancelable: true}))
  expect(text.textContent).toBe("New")
  expect(editor.features.mark.getState().marks).toContain("b")
})

it.each([false, true])("commits native label input when cancelable beforeinput is absent (beforeinput: %s)", beforeinput => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  document.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  const text = document.querySelector("svg text")!
  editor.features.mark.toggleMark("b")
  if(beforeinput) proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "Label"}))
  proxy.value = "Label"
  proxy.dispatchEvent(new InputEvent("input", {inputType: "insertText", data: "Label"}))
  expect(text.textContent).toBe("Label")
  expect(proxy.value).toBe("")
  expect(editor.features.mark.getState().marks).toContain("b")
  proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "!", cancelable: true}))
  expect(text.textContent).toBe("Label!")
  expect(editor.toHTML(true)).not.toContain("graphic-label-input")
})

it("commits composed label text once after native input", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  document.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  const text = document.querySelector("svg text")!
  proxy.value = "é"
  proxy.dispatchEvent(new InputEvent("input", {inputType: "insertCompositionText", data: "é", isComposing: true}))
  expect(text.textContent).toBe("")
  proxy.dispatchEvent(Object.assign(new Event("compositionend"), {data: "é"}))
  proxy.dispatchEvent(new InputEvent("input", {inputType: "insertText", data: "é"}))
  expect(text.textContent).toBe("é")
  expect(proxy.value).toBe("")
})

it("leaves printable keydown events focused on the label proxy until beforeinput", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  const graphic = document.querySelector("svg")!
  graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  const selection = document.getSelection()!
  for(const key of ["a", "b", "é"]) {
    // Native shadow input focus projects its selection outside the SVG.
    selection.setBaseAndExtent(document.documentElement, 1, document.documentElement, 1)
    const setRange = vi.spyOn(selection, "setBaseAndExtent")
    const event = new KeyboardEvent("keydown", {key, altKey: key === "é", bubbles: true, cancelable: true})
    proxy.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(setRange).not.toHaveBeenCalled()
    expect(editor.features.graphic.isTextInputFocused).toBe(true)
    setRange.mockRestore()
    proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: key, cancelable: true}))
  }
  expect(graphic.querySelector("text")!.textContent).toBe("abé")
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
})

it("allows typing when native label focus is projected to the document", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  const graphic = document.querySelector("svg")!
  graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  for(const key of "Label") {
    proxy.blur()
    document.getSelection()!.setBaseAndExtent(document.documentElement, 1, document.documentElement, 1)
    const keydown = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
    document.body.dispatchEvent(keydown)
    expect(keydown.defaultPrevented).toBe(false)
    const input = new InputEvent("beforeinput", {inputType: "insertText", data: key, bubbles: true, cancelable: true})
    document.body.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expect(editor.features.graphic.isTextInputFocused).toBe(true)
  }
  expect(graphic.querySelector("text")!.textContent).toBe("Label")
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
})

it("retains graphic capture while editing a label and typing after native focus moves", async () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  const graphic = document.querySelector("svg")!
  graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  const text = graphic.querySelector("text")!
  const restoreInputCaret = vi.spyOn(proxy, "setSelectionRange")
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  proxy.blur()
  editor.features.selection.processSelection()
  expect(hasPresentationState(graphic, "element-capture-selected")).toBe(true)
  document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "First", cancelable: true}))
  await mutationsDelivered()
  expect(text.textContent).toBe("First")
  expect(restoreInputCaret).toHaveBeenCalledWith(0, 0)
  expect(editor.features.graphic.isTextInputFocused).toBe(true)
  expect(editor.appendix.querySelector<HTMLElement>('[part="graphic-text-caret"]')!.style.animation).toContain("blink")
  document.getSelection()!.removeAllRanges()
  proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: " second", cancelable: true}))
  expect(text.textContent).toBe("First second")
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
})

it.each(["shape", "outline", "resize-se", "rotate", "roundness", "port", "graphic-resize"])("selects the shape and exits label editing on its %s", surface => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  const graphic = document.querySelector("svg")!
  graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector(".◆graphic-label-input")!
  editor.features.mark.toggleMark("b")
  proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "Label", cancelable: true}))
  const shape = editor.features.graphic.selectedShape!, text = shape.querySelector("text")!
  const geometry = shape.querySelector("rect")!
  const target = surface === "shape" ? geometry
    : surface === "outline" ? editor.appendix.querySelector('[part="graphic-selection-outline"]')!
    : surface === "port" ? editor.appendix.querySelector('[data-graphic-port="n"]')!
    : surface === "graphic-resize" ? editor.features.transformation.overlay.querySelector('[data-transform-mode="scale"]')!
    : editor.appendix.querySelector(`[data-graphic-handle="${surface}"]`)!
  expect(target).not.toBeNull()
  const pointer = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: 7})
  if(surface === "shape") Object.defineProperty(pointer, "composedPath", {value: () => [geometry, shape, graphic, editor.appendix.querySelector("slot"), editor.appendix, document.body, document, window]})
  target.dispatchEvent(pointer)
  expect(editor.features.graphic.selectedShape).toBe(shape)
  expect(editor.features.graphic.textEditingRange).toBeNull()
  expect(editor.features.graphic.isTextInputFocused).toBe(false)
  expect(editor.appendix.querySelector('.◆graphic-label-input, [part="graphic-text-caret"]')).toBeNull()
  expect(hasPresentationState(text, "graphic-text-editing")).toBe(false)
  document.dispatchEvent(new PointerEvent("pointercancel", {bubbles: true, pointerId: 7}))
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  expect(text.textContent).toBe("Label")
  expect(editor.toHTML(true)).not.toContain("◆")
  const x = Number(geometry.getAttribute("x"))
  document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true}))
  expect(Number(geometry.getAttribute("x"))).toBe(x+1)
  expect(text.textContent).toBe("Label")
  const labelTarget = text.firstElementChild ?? text
  labelTarget.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 8}))
  document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 8}))
  expect(editor.features.graphic.textEditingRange).not.toBeNull()
  expect(editor.features.graphic.isTextInputFocused).toBe(true)
  expect(editor.appendix.querySelector('[part="graphic-text-caret"]')).not.toBeNull()
})

it("keeps canvas capture and mark availability stable when dismissing a shape label on the blank graphic", async () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
  const graphic = document.querySelector("svg")!, geometry = graphic.querySelector("rect")!
  geometry.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  const proxy = editor.appendix.querySelector(".◆graphic-label-input")!
  proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "Label", cancelable: true}))
  await mutationsDelivered()
  expect(editor.features.mark.getState()).toMatchObject({canMark: true, svgText: true})
  const post = vi.spyOn(editor, "postHostMessage")
  graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 89, clientX: 10, clientY: 10}))
  document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 89, clientX: 10, clientY: 10}))
  graphic.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true, button: 0, clientX: 10, clientY: 10}))
  await mutationsDelivered()
  document.dispatchEvent(new Event("selectionchange"))
  const messages = post.mock.calls.map(([message]) => message as {type: string, detail?: {canMark?: boolean, svgText?: boolean, graphic?: {capture: boolean}}})
  const marks = messages.filter(message => message.type === markStateChangeEvent)
  expect(marks.length).toBeGreaterThan(0)
  expect(marks.every(message => !message.detail?.canMark || message.detail.svgText)).toBe(true)
  expect(messages.filter(message => message.type === selectionChangeEvent).every(message => message.detail?.graphic?.capture)).toBe(true)
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  expect(editor.features.graphic.selectedShapes).toHaveLength(0)
  expect(editor.features.graphic.textEditingRange).toBeNull()
  expect(editor.features.mark.getState()).toMatchObject({canMark: false})
  expect(graphic.querySelector("text")).toHaveTextContent("Label")
  expect(editor.toHTML(true)).not.toContain("◆")
})

it("reopens a label on one click and preserves backwards Shift selection across proxy focus", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "text-box"})
  const graphic = document.querySelector("svg")!
  const text = graphic.querySelector("text")!
  text.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 1}))
  document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 1}))
  const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
  expect(proxy).not.toBeNull()
  const node = text.firstChild!
  document.getSelection()!.setBaseAndExtent(node, 4, node, 2)
  editor.features.graphic.rememberTextSelection()
  // Chromium projects an appendix input selection to BODY while it is focused.
  document.getSelection()!.setBaseAndExtent(document.body, 0, document.body, 0)
  proxy.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowLeft", shiftKey: true, bubbles: true, cancelable: true}))
  expect(document.getSelection()!.anchorOffset).toBe(4)
  expect(document.getSelection()!.focusOffset).toBe(1)
  expect(editor.features.graphic.textEditingRange?.toString()).toBe("ext")
  proxy.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowRight", shiftKey: true, bubbles: true, cancelable: true}))
  expect(editor.features.graphic.textEditingRange?.toString()).toBe("xt")
  proxy.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  expect(hasPresentationState(text, "graphic-text-editing")).toBe(false)
  expect(editor.toHTML(true)).not.toContain("◆")
})


it.each(["shape", "canvas"])("capture-selects an element-selected standalone graphic by clicking its %s", surface => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  editor.features.selection.selectElement(document.querySelector("svg")!)
  const graphic = document.querySelector("svg")!
  const shape = graphic.querySelector("rect")!
  expect($.selectedElement).toBe(graphic)
  expect(editor.features.selection.captureSelectedElement).toBeNull()
  clickShape(surface === "shape" ? shape : graphic)
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  expect(hasPresentationState(graphic, "element-capture-selected")).toBe(true)
  expect(editor.features.graphic.getState()?.capture).toBe(true)
  clickShape(shape)
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  expect(editor.features.graphic.selectedShape).toBe(shape)
  expect(editor.toHTML(true)).not.toContain("◆")
})

it.each(["document", "canvas", "slides"] as const)("capture-selects an element-selected drawing canvas on an interior click in %s", mode => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
  editor.features.selection.selectElement(graphic)
  expect(editor.features.selection.captureSelectedElement).toBeNull()
  const hit = vi.spyOn($, "pointFromCoords").mockReturnValue({node: graphic.parentNode!, offset: Array.from(graphic.parentNode!.childNodes).indexOf(graphic)})
  try {
    clickShape(graphic)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.features.selection.isInDragSelection).toBe(false)
    if(mode !== "document") {
      expect(editor.features.transformation.overlay.getAttribute("part")?.split(/\s+/)).toContain("transform-overlay-capture-selected")
      editor.features.selection.selectElement(graphic)
      expect(editor.features.transformation.overlay.getAttribute("part")?.split(/\s+/)).not.toContain("transform-overlay-capture-selected")
    }
  }
  finally { hit.mockRestore(); document.body.className = "" }
})

it("does not capture an element-selected graphic on a secondary click", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
  editor.features.selection.selectElement(document.querySelector("svg")!)
  document.querySelector("rect")!.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 2}))
  expect(editor.features.selection.captureSelectedElement).toBeNull()
})


it("leaves label editing and capture selection when its canvas edge is clicked", () => {
  const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
  graphic.innerHTML = '<g><rect width="100" height="50"/><text>Label</text></g>'
  document.body.append(graphic)
  graphic.querySelector("rect")!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
  expect(editor.features.selection.captureSelectedElement).toBe(graphic)
  expect(editor.features.graphic.isTextInputFocused).toBe(true)
  editor.features.selection.selectionCaret!.querySelector(".◆capture-edge")!
    .dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0}))
  expect(editor.features.selection.captureSelectedElement).toBeNull()
  expect($.selectedElement).toBe(graphic)
  expect(hasPresentationState(graphic, "element-capture-selected")).toBe(false)
  expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
})


it("keeps graphic grid tiles fixed when dimensions and the viewBox change", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  const tileSize = getComputedStyle(graphic).backgroundSize
  expect(tileSize).toContain("24px 24px")
  for(const [width, height, viewBox] of [["300px", "200px", "0 0 1600 900"], ["900px", "100px", "200 300 400 200"]]) {
    graphic.style.width = width
    graphic.style.height = height
    graphic.setAttribute("viewBox", viewBox)
    editor.features.graphic.refresh()
    expect(getComputedStyle(graphic).backgroundSize).toBe(tileSize)
  }
})

it("previews and commits a freehand stroke in SVG coordinates without touching existing content", async () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
  const sibling = graphic.lastElementChild!
  graphic.setAttribute("viewBox", "0 0 400 300")
  Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
  await mutationsDelivered()
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})

  graphic.dispatchEvent(new PointerEvent("pointerdown", {isPrimary: true, pointerType: "pen", bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: 120, clientY: 90}))
  expect(Array.from(graphic.querySelectorAll("path")).filter(path => graphicShapeType(path) === "freehand")).toHaveLength(0)
  const preview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
  expect(preview).toBeTruthy()
  expect(preview).toHaveAttribute("fill", "none")
  expect(preview).toHaveAttribute("stroke", "#334155")
  expect(preview).toHaveAttribute("stroke-width", "4")
  graphic.dispatchEvent(new PointerEvent("pointermove", {isPrimary: true, pointerType: "pen", bubbles: true, pointerId: 11, buttons: 1, clientX: 160, clientY: 110}))
  expect(Array.from(graphic.querySelectorAll("path")).filter(path => graphicShapeType(path) === "freehand")).toHaveLength(0)
  graphic.dispatchEvent(new PointerEvent("pointerup", {isPrimary: true, pointerType: "pen", bubbles: true, pointerId: 11, clientX: 180, clientY: 130}))

  const stroke = Array.from(graphic.querySelectorAll<SVGPathElement>("path")).find(path => graphicShapeType(path) === "freehand")!
  expect(stroke).toBeTruthy()
  expect(stroke.getAttribute("d")).toMatch(/^M\s*10\s*20/)
  expect(stroke.getAttribute("d")).toContain("40 40")
  expect(stroke.getAttribute("d")).toContain("30 30")
  expect(stroke).toHaveAttribute("fill", "none")
  expect(stroke).toHaveAttribute("stroke-linecap", "round")
  expect(stroke).toHaveAttribute("stroke-linejoin", "round")
  expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
  expect(graphic.children[0]).toBe(sibling)
  expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  await mutationsDelivered()
  expect(editor.doc.body.toString()).not.toContain("◆")
  expect(await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})).not.toContain("◆")
  editor.features.history.actions.undo({type: "undo"})
  expect(Array.from(graphic.querySelectorAll("path")).some(path => graphicShapeType(path) === "freehand")).toBe(false)
  expect(graphic.lastElementChild).toBe(sibling)
  editor.features.history.actions.redo({type: "redo"})
  expect(Array.from(graphic.querySelectorAll("path")).some(path => graphicShapeType(path) === "freehand")).toBe(true)
})

it("creates a freehand dot on tap and applies the selected drawing paint", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  editor.features.graphic.actions.setGraphicDrawPaint({type: "setGraphicDrawPaint", paint: {stroke: "rebeccapurple", "stroke-width": "7"}})
  graphic.dispatchEvent(new PointerEvent("pointerdown", {isPrimary: true, pointerType: "pen", bubbles: true, cancelable: true, button: 0, pointerId: 12, clientX: 32, clientY: 48}))
  graphic.dispatchEvent(new PointerEvent("pointerup", {isPrimary: true, pointerType: "pen", bubbles: true, pointerId: 12, clientX: 32, clientY: 48}))
  const stroke = Array.from(graphic.querySelectorAll<SVGPathElement>("path")).find(path => graphicShapeType(path) === "freehand")!
  expect(stroke.getAttribute("d")).toMatch(/^M\s*32\s*48/)
  expect(stroke).toHaveAttribute("stroke", "rebeccapurple")
  expect(stroke).toHaveAttribute("stroke-width", "7")
  expect(stroke).toHaveAttribute("fill", "none")
})

it("selects, moves, and resizes a finished freehand stroke", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  graphic.dispatchEvent(new PointerEvent("pointerdown", {isPrimary: true, pointerType: "pen", bubbles: true, cancelable: true, button: 0, pointerId: 15, clientX: 10, clientY: 10}))
  graphic.dispatchEvent(new PointerEvent("pointermove", {isPrimary: true, pointerType: "pen", bubbles: true, buttons: 1, pointerId: 15, clientX: 50, clientY: 50}))
  graphic.dispatchEvent(new PointerEvent("pointerup", {isPrimary: true, pointerType: "pen", bubbles: true, pointerId: 15, clientX: 70, clientY: 70}))
  const stroke = Array.from(graphic.querySelectorAll<SVGPathElement>("path")).find(path => graphicShapeType(path) === "freehand")!
  expect(stroke).toBeTruthy()
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
  clickShape(stroke)
  expect(editor.features.graphic.selectedShape).toBe(stroke)
  const overlay = editor.appendix.querySelector<HTMLElement>(".◆graphic-overlay")!
  expect(overlay.querySelector('[data-graphic-handle="resize-se"]')).not.toBeNull()
  const before = stroke.getAttribute("d")!
  editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: "20"})
  expect(stroke.getAttribute("d")).toMatch(/^M 20 10/)
  editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "120"})
  expect(stroke.getAttribute("d")).toMatch(/L 140 70$/)
  expect(stroke.getAttribute("d")).not.toBe(before)
  expect(stroke).toHaveAttribute("stroke-width", "4")
  expect(graphicShapeType(stroke)).toBe("freehand")
})

it("keeps the first freehand pointer active when a secondary pointer presses the canvas", () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  graphic.dispatchEvent(new PointerEvent("pointerdown", {isPrimary: true, pointerType: "pen", bubbles: true, cancelable: true, button: 0, pointerId: 21, clientX: 10, clientY: 15}))
  graphic.dispatchEvent(new PointerEvent("pointerdown", {isPrimary: true, pointerType: "pen", bubbles: true, cancelable: true, button: 0, pointerId: 22, clientX: 80, clientY: 85}))
  graphic.dispatchEvent(new PointerEvent("pointermove", {isPrimary: true, pointerType: "pen", bubbles: true, buttons: 1, pointerId: 21, clientX: 40, clientY: 45}))
  graphic.dispatchEvent(new PointerEvent("pointerup", {isPrimary: true, pointerType: "pen", bubbles: true, pointerId: 21, clientX: 50, clientY: 55}))
  const stroke = Array.from(graphic.querySelectorAll<SVGPathElement>("path")).find(path => graphicShapeType(path) === "freehand")!
  expect(stroke).toBeTruthy()
  expect(stroke.getAttribute("d")).toContain("40 45")
  expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
})

it("commits a released freehand stroke once when capture loss precedes pointerup", async () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  await mutationsDelivered()
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  const pointer = (type: string, x: number, y: number, buttons: number) => graphic.dispatchEvent(new PointerEvent(type, {
    bubbles: true, cancelable: true, isPrimary: true, pointerType: "mouse", pointerId: 29, button: 0, buttons, clientX: x, clientY: y,
  }))
  pointer("pointerdown", 10, 20, 1)
  pointer("pointermove", 30, 40, 1)
  expect(graphic.querySelector("path")).toBeNull()
  expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
  pointer("lostpointercapture", 60, 50, 0)
  const path = graphic.querySelector("path")!
  expect(path).toHaveAttribute("d", expect.stringMatching(/L 60 50$/))
  expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  pointer("pointerup", 60, 50, 0)
  expect(graphic.querySelectorAll("path")).toHaveLength(1)
  editor.doc.undo()
  expect(graphic.querySelector("path")).toBeNull()
  editor.doc.redo()
  expect(graphic.querySelectorAll("path")).toHaveLength(1)
})

it.each(["pointercancel", "lostpointercapture", "blur"])("cleans up a freehand preview on %s while drawing", eventName => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  graphic.dispatchEvent(new PointerEvent("pointerdown", {isPrimary: true, pointerType: "pen", bubbles: true, cancelable: true, button: 0, pointerId: 31, clientX: 10, clientY: 20}))
  graphic.dispatchEvent(new PointerEvent("pointermove", {isPrimary: true, pointerType: "pen", bubbles: true, buttons: 1, pointerId: 31, clientX: 30, clientY: 40}))
  expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
  const target: EventTarget = eventName === "blur" ? window : graphic
  target.dispatchEvent(eventName === "blur" ? new Event(eventName) : new PointerEvent(eventName, {
    isPrimary: true, pointerType: "pen", bubbles: true, pointerId: 31, buttons: eventName === "lostpointercapture" ? 1 : 0,
  }))
  graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 31, clientX: 50, clientY: 60}))
  expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  expect(Array.from(graphic.querySelectorAll("path")).some(path => graphicShapeType(path) === "freehand")).toBe(false)
  expect(graphic.querySelector("[class*='◆']")).toBeNull()
  expect(editor.features.graphic.getState()?.mode).toBe("draw")
})

it("uses coalesced pen samples and keeps consecutive strokes in separate undo items across remote changes", async () => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  await mutationsDelivered()
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  const pointer = (type: string, x: number, y: number) => new PointerEvent(type, {
    bubbles: true, cancelable: true, isPrimary: true, pointerType: "pen", button: 0, pointerId: 7, clientX: x, clientY: y,
  })
  graphic.dispatchEvent(pointer("pointerdown", 10, 10))
  const move = pointer("pointermove", 90, 90)
  Object.defineProperty(move, "getCoalescedEvents", {value: () => [pointer("pointermove", 20, 30), pointer("pointermove", 40, 10)]})
  graphic.dispatchEvent(move)
  // A remote change to the same live canvas must survive the local commit and undo.
  const sharedGraphic = editor.doc.body.toArray().find(node => node instanceof Y.XmlElement && node.nodeName === "svg") as Y.XmlElement
  editor.doc.doc.transact(() => sharedGraphic.setAttribute("aria-label", "Remote label"), "remote-client")
  graphic.dispatchEvent(pointer("pointerup", 50, 20))
  const first = graphic.querySelector("path")!
  expect(first.getAttribute("d")).toContain("20 30")
  expect(first.getAttribute("d")).toContain("40 10")
  expect(first.getAttribute("d")).not.toContain("90 90")
  expect(editor.features.graphic.getState()?.mode).toBe("draw")
  graphic.dispatchEvent(pointer("pointerdown", 60, 10))
  graphic.dispatchEvent(pointer("pointerup", 80, 20))
  expect(graphic.querySelectorAll("path")).toHaveLength(2)
  editor.doc.undo()
  expect(graphic.querySelectorAll("path")).toHaveLength(1)
  expect(graphic.querySelector("path")).toBe(first)
  editor.doc.undo()
  expect(graphic.querySelector("path")).toBeNull()
  expect(graphic).toHaveAttribute("aria-label", "Remote label")
  editor.doc.redo()
  editor.doc.redo()
  expect(graphic.querySelectorAll("path")).toHaveLength(2)
})

it.each(["select", "escape", "disable", "replace", "widget", "lock"])("discards a pending freehand stroke on %s", async ending => {
  editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
  const graphic = document.querySelector("svg")!
  editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
  graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, isPrimary: true, button: 0, pointerId: 41}))
  expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
  if(ending === "select") editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
  else if(ending === "escape") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
  else if(ending === "disable") editor.features.graphic.disable()
  else if(ending === "replace") graphic.replaceWith(graphic.cloneNode(true))
  else if(ending === "lock") editor.lockEditing("test")
  else {
    const widget = document.createElement("test-widget")
    graphic.replaceWith(widget)
    widget.append(graphic)
  }
  await mutationsDelivered()
  document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 41, clientX: 100, clientY: 100}))
  expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  expect(graphic.querySelector("path")).toBeNull()
  expect(hasPresentationState(graphic, "graphic-drawing")).toBe(false)
  expect(editor.features.graphic.getState()?.mode).not.toBe("draw")
})

describe("polyline and Bezier path drawing", () => {
  let pointerId = 100
  const pointClick = (graphic: SVGSVGElement, x: number, y: number, options: {altKey?: boolean, shiftKey?: boolean} = {}) => {
    const id = pointerId++
    graphic.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, isPrimary: true, pointerType: "mouse", button: 0, pointerId: id,
      clientX: x, clientY: y, ...options,
    }))
    graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, isPrimary: true, pointerType: "mouse", button: 0, pointerId: id, clientX: x, clientY: y}))
  }

  it("draws through an SVG transform, snaps to the grid, and supports Alt bypass and captured undo shortcuts", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "0 0 400 300")
    graphic.style.width = "800px"
    graphic.style.height = "600px"
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(100, 50, 800, 600)})
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
    await mutationsDelivered()
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})

    pointClick(graphic, 120, 90)
    expect(editor.appendix.querySelector(".◆graphic-preview path")).not.toBeNull()
    pointClick(graphic, 160, 110)
    pointClick(graphic, 180, 130, {altKey: true})
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))

    const path = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "polyline")!
    expect(graphicShapeType(path)).toBe("polyline")
    expect(path.getAttribute("d")).toBe("M 12 24 L 36 36 L 40 40")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    await mutationsDelivered()
    expect(editor.doc.body.toString()).not.toContain("◆")
    const serialized = await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})
    expect(serialized).toContain("<path")
    expect(serialized).not.toContain("◆")
    expect(serialized).not.toContain("data-graphic-handle")

    const originalPlatform = navigator.platform
    try {
      Object.defineProperty(navigator, "platform", {value: "MacIntel", configurable: true})
      const undo = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "z", metaKey: true})
      document.dispatchEvent(undo)
      expect(undo.defaultPrevented).toBe(true)
      expect([...graphic.querySelectorAll("path")].some(shape => graphicShapeType(shape) === "polyline")).toBe(false)
      const redo = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Z", metaKey: true, shiftKey: true})
      document.dispatchEvent(redo)
      expect(redo.defaultPrevented).toBe(true)
      expect([...graphic.querySelectorAll("path")].some(shape => graphicShapeType(shape) === "polyline")).toBe(true)
    }
    finally { Object.defineProperty(navigator, "platform", {value: originalPlatform, configurable: true}) }
  })

  it("uses Ctrl+Z and Ctrl+Y for a captured path on Windows and Linux", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    await mutationsDelivered()
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 0, 0)
    pointClick(graphic, 100, 100)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
    await mutationsDelivered()
    const originalPlatform = navigator.platform
    try {
      Object.defineProperty(navigator, "platform", {value: "Win32", configurable: true})
      const undo = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "z", ctrlKey: true})
      document.dispatchEvent(undo)
      expect(undo.defaultPrevented).toBe(true)
      expect([...graphic.querySelectorAll("path")].some(shape => graphicShapeType(shape) === "polyline")).toBe(false)
      const redo = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "y", ctrlKey: true})
      document.dispatchEvent(redo)
      expect(redo.defaultPrevented).toBe(true)
      expect([...graphic.querySelectorAll("path")].some(shape => graphicShapeType(shape) === "polyline")).toBe(true)
    }
    finally { Object.defineProperty(navigator, "platform", {value: originalPlatform, configurable: true}) }
  })

  it("closes a Lines path at its first vertex and finishes a Curves path on double-click", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 0, 0)
    pointClick(graphic, 50, 0)
    pointClick(graphic, 50, 50)
    pointClick(graphic, 0, 0)
    // This triangle also matches a Merge preset at its new apex endpoint.
    const closed = graphic.querySelector<SVGPathElement>("path")!
    expect(closed.getAttribute("d")).toMatch(/^M 0 0 L 48 0 L 48 48 Z$/)

    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "curves"})
    pointClick(graphic, 100, 100)
    pointClick(graphic, 200, 100)
    graphic.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, cancelable: true, button: 0}))
    const curve = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "bezier")!
    expect(curve).toBeTruthy()
    expect(curve.getAttribute("d")).toMatch(/^M\s*96\s*96\s*C/)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  })

  it("constrains a shifted Lines segment to a 45 degree direction", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 0, 0)
    pointClick(graphic, 80, 40, {shiftKey: true})
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
    const path = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "polyline")!
    expect(path.getAttribute("d")).toBe("M 0 0 L 72 72")
  })

  it("creates symmetric curve handles and supports selected path point edits as one undo step", async () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "curves"})
    const id = pointerId++
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerId: id, clientX: 50, clientY: 50}))
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, isPrimary: true, buttons: 1, pointerId: id, clientX: 100, clientY: 100}))
    graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, isPrimary: true, pointerId: id, clientX: 100, clientY: 100}))
    const middleId = pointerId++
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerId: middleId, clientX: 200, clientY: 50}))
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, isPrimary: true, buttons: 1, pointerId: middleId, clientX: 250, clientY: 100}))
    graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, isPrimary: true, pointerId: middleId, clientX: 250, clientY: 100}))
    pointClick(graphic, 350, 50)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))

    const curve = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "bezier")!
    const symmetricPath = "M 50 50 C 100 100 150 0 200 50 C 250 100 300 50 350 50"
    expect(curve.getAttribute("d")).toBe(symmetricPath)
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    clickShape(curve)
    const incomingHandle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-2"]')!
    const tangentId = pointerId++
    incomingHandle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: tangentId, clientX: 150, clientY: 0}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, altKey: true, pointerId: tangentId, clientX: 150, clientY: -50}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, altKey: true, pointerId: tangentId, clientX: 150, clientY: -50}))
    expect(curve.getAttribute("d")).toBe("M 50 50 C 100 100 150 -50 200 50 C 250 100 300 50 350 50")

    const firstAnchor = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-0"]')!
    expect(firstAnchor).toBeTruthy()
    const before = curve.getAttribute("d")!
    const dragId = pointerId++
    firstAnchor.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: dragId, clientX: 50, clientY: 50}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: dragId, clientX: 125, clientY: 50}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: dragId, clientX: 125, clientY: 50}))
    expect(curve.getAttribute("d")).not.toBe(before)
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(curve.getAttribute("d")).toBe(before)
    editor.features.history.actions.redo({type: "redo"})
    expect(curve.getAttribute("d")).not.toBe(before)
  })

  it("cleans a path preview and drawing markers when the captured graphic is replaced", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 10, 10)
    expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
    const replacement = graphic.cloneNode(true) as SVGSVGElement
    graphic.replaceWith(replacement)
    await mutationsDelivered()
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.appendix.querySelector(".◆graphic-path-controls")).toBeNull()
    expect(presentationStateElements(document, "graphic-drawing")).toHaveLength(0)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: pointerId - 1, clientX: 100, clientY: 100}))
    expect(replacement.querySelector("path")).toBeNull()
  })

  it.each([
    {mode: "select", platform: "Win32", modifier: "ctrl"},
    {mode: "draw", platform: "Win32", modifier: "ctrl"},
    {mode: "select", platform: "MacIntel", modifier: "meta"},
    {mode: "draw", platform: "MacIntel", modifier: "meta"},
  ] as const)("routes undo and redo while captured in $mode mode on $platform", async ({mode, platform, modifier}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    await mutationsDelivered()
    if(mode === "select") {
      editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
      pointClick(graphic, 0, 0)
      pointClick(graphic, 100, 100)
      document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
      editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    }
    else {
      editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
      const id = pointerId++
      graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, isPrimary: true, pointerType: "pen", button: 0, pointerId: id, clientX: 10, clientY: 10}))
      graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, isPrimary: true, pointerType: "pen", pointerId: id, clientX: 10, clientY: 10}))
    }
    await mutationsDelivered()
    const shapeType = mode === "select" ? "polyline" : "freehand"
    const hasShape = () => [...graphic.querySelectorAll<SVGPathElement>("path")].some(shape => graphicShapeType(shape) === shapeType)
    expect(hasShape()).toBe(true)

    const originalPlatform = navigator.platform
    try {
      Object.defineProperty(navigator, "platform", {value: platform, configurable: true})
      const undo = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "z", ctrlKey: modifier === "ctrl", metaKey: modifier === "meta"})
      document.dispatchEvent(undo)
      expect(undo.defaultPrevented).toBe(true)
      expect(hasShape()).toBe(false)
      const redo = new KeyboardEvent("keydown", {
        bubbles: true, cancelable: true, key: modifier === "ctrl" ? "y" : "Z",
        ctrlKey: modifier === "ctrl", metaKey: modifier === "meta", shiftKey: modifier === "meta",
      })
      document.dispatchEvent(redo)
      expect(redo.defaultPrevented).toBe(true)
      expect(hasShape()).toBe(true)
    }
    finally { Object.defineProperty(navigator, "platform", {value: originalPlatform, configurable: true}) }
  })

  it("moves a selected path point by one or fifty pixels with arrow keys", async () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    await mutationsDelivered()
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 100, 100)
    pointClick(graphic, 200, 100)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
    const path = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "polyline")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    clickShape(path)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-0"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: pointerId++, clientX: 100, clientY: 100}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: pointerId - 1, clientX: 100, clientY: 100}))

    const one = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight"})
    document.dispatchEvent(one)
    expect(one.defaultPrevented).toBe(true)
    expect(path.getAttribute("d")).toBe("M 101 100 L 200 100")
    const fifty = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight", shiftKey: true})
    document.dispatchEvent(fifty)
    expect(fifty.defaultPrevented).toBe(true)
    expect(path.getAttribute("d")).toBe("M 151 100 L 200 100")
  })

  it("moves the last draft vertex with arrows, removes it with Backspace, and cancels without inserting", () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 0, 0)
    pointClick(graphic, 100, 0)
    const one = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight"})
    document.dispatchEvent(one)
    expect(one.defaultPrevented).toBe(true)
    expect(editor.appendix.querySelector(".◆graphic-preview path")?.getAttribute("d")).toBe("M 0 0 L 101 0")
    const fifty = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight", shiftKey: true})
    document.dispatchEvent(fifty)
    expect(fifty.defaultPrevented).toBe(true)
    expect(editor.appendix.querySelector(".◆graphic-preview path")?.getAttribute("d")).toBe("M 0 0 L 151 0")
    const removeLast = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Backspace"})
    document.dispatchEvent(removeLast)
    expect(removeLast.defaultPrevented).toBe(true)
    expect(editor.appendix.querySelector(".◆graphic-preview path")?.getAttribute("d")).toBe("M 0 0 L 0 0")
    expect(graphic.querySelector("path")).toBeNull()
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Escape"}))
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.appendix.querySelector(".◆graphic-path-controls")).toBeNull()
    expect(graphic.querySelector("path")).toBeNull()
  })

  it("moves a closed curve's first anchor, closing endpoint, and adjacent controls together", () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "curves"})
    const first = pointerId++
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerId: first, clientX: 50, clientY: 50}))
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, isPrimary: true, buttons: 1, pointerId: first, clientX: 100, clientY: 100}))
    graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, isPrimary: true, pointerId: first, clientX: 100, clientY: 100}))
    pointClick(graphic, 200, 50)
    pointClick(graphic, 200, 200)
    pointClick(graphic, 50, 50)
    const path = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "bezier")!
    expect(path.getAttribute("d")).toMatch(/Z$/)
    const before = graphicPathGeometry(path)!
    expect(before.points[0]).toEqual({x: 50, y: 50})
    expect(before.points.at(-1)).toEqual(before.points[0])

    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    clickShape(path)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-0"]')!
    const id = pointerId++
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: id, clientX: 50, clientY: 50}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: id, clientX: 100, clientY: 50}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: id, clientX: 100, clientY: 50}))
    const after = graphicPathGeometry(path)!
    expect(after.points[0]).toEqual({x: 100, y: 50})
    expect(after.points.at(-1)).toEqual(after.points[0])
    expect(after.points[1]).toEqual({x: 150, y: 100})
    expect(after.points.at(-2)).toEqual({x: 50, y: 0})
  })

  it("keeps an external path edit when the original geometry changes during a handle drag", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    await mutationsDelivered()
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 100, 100)
    pointClick(graphic, 200, 100)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
    const path = [...graphic.querySelectorAll<SVGPathElement>("path")].find(shape => graphicShapeType(shape) === "polyline")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    clickShape(path)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-0"]')!
    const id = pointerId++
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: id, clientX: 100, clientY: 100}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: id, clientX: 150, clientY: 150}))
    expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
    const external = "M 10 20 L 30 40"
    path.setAttribute("d", external)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: id, clientX: 150, clientY: 150}))
    await mutationsDelivered()
    expect(path.getAttribute("d")).toBe(external)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it("keeps an imported curve's implicit closing edge when editing its first anchor", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<g><!--keep--><path d="M 50 50 C 100 0 150 100 200 50 Z" fill="none" stroke="black"/></g>'
    const path = graphic.querySelector<SVGPathElement>("path")!
    clickShape(path)
    expect(editor.appendix.querySelector('[data-graphic-handle="path-point-3"]')).not.toBeNull()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-0"]')!
    const id = pointerId++
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: id, clientX: 50, clientY: 50}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: id, clientX: 50, clientY: 50}))
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight"}))
    expect(path.getAttribute("d")).toBe("M 51 50 C 101 0 150 100 200 50 Z")
    expect(graphic.querySelector("g")!.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
  })

  it("uses the grid ahead of object edges and ignores secondary contacts between vertices", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<rect x="12" y="31" width="100" height="100"/>'
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})
    pointClick(graphic, 12, 31)
    const preview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(preview.getAttribute("d")).toBe("M 24 24 L 24 24")
    const secondary = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, isPrimary: false, pointerType: "touch", button: 0, pointerId: pointerId++, clientX: 200, clientY: 200})
    graphic.dispatchEvent(secondary)
    expect(secondary.defaultPrevented).toBe(true)
    expect(editor.features.graphic.getState()?.mode).toBe("lines")
    expect(preview.getAttribute("d")).toBe("M 24 24 L 24 24")
    pointClick(graphic, 100, 100)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
    expect(graphic.querySelector("path")!.getAttribute("d")).toBe("M 24 24 L 96 96")
    expect(graphic.querySelector("rect")).toHaveAttribute("x", "12")
  })

  it("snaps to fixed screen-grid intersections with a translated nonzero viewBox", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "100 200 400 300")
    graphic.style.width = "200px"
    graphic.style.height = "170px"
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 200, 170)})
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 0.5, b: 0, c: 0, d: 0.5, e: -50, f: -90})})
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})

    pointClick(graphic, 25, 25)
    const preview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(preview.getAttribute("d")).toBe("M 148 228 L 148 228")
  })

  it("maps a fixed screen grid through anisotropic SVG scaling", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "0 0 400 300")
    graphic.setAttribute("preserveAspectRatio", "none")
    graphic.style.width = "800px"
    graphic.style.height = "150px"
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 800, 150)})
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 0.5, e: 0, f: 0})})
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})

    pointClick(graphic, 73, 15.75)
    const preview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(preview.getAttribute("d")).toBe("M 36 48 L 36 48")
  })

  it("includes native SVG zoom and pan when choosing screen-grid intersections", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")! as SVGSVGElement & {currentScale: number, currentTranslate: DOMPoint}
    graphic.setAttribute("viewBox", "0 0 400 300")
    graphic.style.width = "400px"
    graphic.style.height = "300px"
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 400, 300)})
    Object.defineProperty(graphic, "currentScale", {value: 2, configurable: true})
    Object.defineProperty(graphic, "currentTranslate", {value: {x: 10, y: -10}, configurable: true})
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 10, f: -10})})
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "lines"})

    pointClick(graphic, 73, 15)
    const preview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(preview.getAttribute("d")).toBe("M 31 17 L 31 17")
  })

  it("moves on the viewport grid with Alt bypass and with the visible grid hidden", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("preserveAspectRatio", "none")
    graphic.style.width = "3200px"
    graphic.style.height = "900px"
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 3200, 900)})
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 2, b: 0, c: 0, d: 1, e: 10, f: 5})})
    const rectangle = graphic.querySelector<SVGRectElement>("rect")!
    rectangle.setAttribute("x", "100")
    rectangle.setAttribute("y", "100")
    rectangle.setAttribute("width", "100")
    rectangle.setAttribute("height", "100")
    clickShape(rectangle)
    const drag = (id: number, start: {x: number, y: number}, end: {x: number, y: number}, altKey = false) => {
      rectangle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, pointerId: id, clientX: start.x, clientY: start.y}))
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: id, clientX: end.x, clientY: end.y, altKey}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: id, clientX: end.x, clientY: end.y, altKey}))
    }

    drag(181, {x: 310, y: 155}, {x: 330, y: 167}, true)
    expect(rectangle).toHaveAttribute("x", "110")
    expect(rectangle).toHaveAttribute("y", "112")

    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "grid"})
    drag(182, {x: 330, y: 167}, {x: 336, y: 170})
    expect(rectangle).toHaveAttribute("x", "115")
    expect(rectangle).toHaveAttribute("y", "115")
    expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(false)
  })

  it("resizes a rectangle to viewport-grid intersections under anisotropic mapping", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("preserveAspectRatio", "none")
    graphic.style.width = "3200px"
    graphic.style.height = "900px"
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 3200, 900)})
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 2, b: 0, c: 0, d: 1, e: 10, f: 5})})
    const rectangle = graphic.querySelector<SVGRectElement>("rect")!
    rectangle.setAttribute("x", "100")
    rectangle.setAttribute("y", "100")
    rectangle.setAttribute("width", "100")
    rectangle.setAttribute("height", "100")
    clickShape(rectangle)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="resize-se"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 183, clientX: 410, clientY: 205}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 183, clientX: 426, clientY: 213}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 183, clientX: 426, clientY: 213}))

    expect(rectangle).toHaveAttribute("width", "111")
    expect(rectangle).toHaveAttribute("height", "111")
  })

  describe("aspect-locked resize snapping", () => {
    function fixture(siblings = "", scaleX = 1, scaleY = 1) {
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
      const graphic = document.querySelector("svg")!
      graphic.setAttribute("viewBox", "0 0 800 500")
      graphic.setAttribute("preserveAspectRatio", "none")
      graphic.style.width = `${800 * scaleX}px`
      graphic.style.height = `${500 * scaleY}px`
      Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 800 * scaleX, 500 * scaleY)})
      Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: scaleX, b: 0, c: 0, d: scaleY, e: 0, f: 0})})
      graphic.innerHTML = `<rect x="100" y="100" width="200" height="100"/>${siblings}`
      const shape = graphic.querySelector("rect")!
      clickShape(shape)
      return {graphic, shape}
    }
    const bounds = (shape: Element) => Object.fromEntries(["x", "y", "width", "height"].map(key => [key, Number(shape.getAttribute(key))]))
    async function drag(direction: string, point: {x: number, y: number}, modifiers: PointerEventInit = {}) {
      const handle = editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="resize-${direction}"]`)!
      const pointer = {bubbles: true, composed: true, button: 0, pointerId: 520, shiftKey: true, ...modifiers}
      handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top)}))
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: point.x, clientY: point.y}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      return {
        preview: editor.appendix.querySelector(".◆graphic-preview rect")!,
        finish: (type = "pointerup") => handle.dispatchEvent(new PointerEvent(type, {...pointer, clientX: point.x, clientY: point.y})),
      }
    }

    it.each([
      {targetX: 344, targetY: 220, expected: {x: 100, y: 100, width: 244, height: 122}, guide: "x"},
      {targetX: 345, targetY: 221, expected: {x: 100, y: 100, width: 242, height: 121}, guide: "y"},
      {targetX: 344, targetY: 222, expected: {x: 100, y: 100, width: 244, height: 122}, guide: "both"},
    ])("chooses the nearest compatible scale for conflicting sibling guides ($guide)", async ({targetX, targetY, expected, guide}) => {
      const {shape} = fixture(`<rect x="${targetX}" y="${targetY}" width="80" height="60"/>`)
      await mutationsDelivered()
      editor.doc.stopCapturing()
      const before = editor.toHTML(true)
      const interaction = await drag("se", {x: 343, y: 221.5})
      expect(bounds(interaction.preview)).toEqual(expected)
      expect(editor.toHTML(true)).toBe(before)
      for(const axis of ["x", "y"]) {
        const line = editor.appendix.querySelector(`[data-axis="${axis}"]`)!
        expect(line.getAttribute("display")).toBe(axis === guide || guide === "both" ? null : "none")
      }
      interaction.finish()
      expect(bounds(shape)).toEqual(expected)
      expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
      expect(presentationStateElements(document, "graphic-preview-source")).toHaveLength(0)
      await mutationsDelivered()
      const after = editor.toHTML(true)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(before)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(after)
    })

    it.each(["nw", "ne", "sw", "se"])("keeps the opposite corner fixed when %s snaps to the grid", async direction => {
      const {shape} = fixture()
      const west = direction.includes("w"), north = direction.includes("n")
      // X is 1px from a grid line; the independently nearest Y grid line is incompatible.
      const anchor = {x: west ? 300 : 100, y: north ? 200 : 100}
      const x = west ? 47 : 359, width = Math.abs(x - anchor.x)
      const point = {x, y: anchor.y + (north ? -1 : 1) * width / 2}
      const interaction = await drag(direction, point)
      const expectedWidth = Math.abs((west ? 48 : 360) - anchor.x)
      const expected = {x: west ? 48 : 100, y: north ? anchor.y - expectedWidth / 2 : 100, width: expectedWidth, height: expectedWidth / 2}
      expect(bounds(interaction.preview)).toEqual(expected)
      interaction.finish()
      expect(bounds(shape)).toEqual(expected)
    })

    it.each(["ctrlKey", "metaKey"])("keeps the center fixed with %s while snapping", async modifier => {
      const {shape} = fixture()
      const interaction = await drag("se", {x: 359, y: 229.5}, {[modifier]: true})
      expect(bounds(interaction.preview)).toEqual({x: 40, y: 70, width: 320, height: 160})
      interaction.finish()
      expect(bounds(shape)).toEqual({x: 40, y: 70, width: 320, height: 160})
    })

    it.each([{}, {altKey: true}, {ctrlKey: true}])("preserves the ratio and anchor across a crossed corner (%j)", async modifiers => {
      const {shape} = fixture()
      const centered = "ctrlKey" in modifiers
      const anchor = centered ? {x: 200, y: 150} : {x: 100, y: 100}
      const point = {x: 47, y: anchor.y - (anchor.x - 47) / 2}
      const interaction = await drag("se", point, modifiers)
      const next = bounds(interaction.preview)
      expect(next.width / next.height).toBeCloseTo(2, 5)
      expect(next.x + next.width * (centered ? .5 : 1)).toBeCloseTo(anchor.x, 5)
      expect(next.y + next.height * (centered ? .5 : 1)).toBeCloseTo(anchor.y, 5)
      interaction.finish()
      expect(bounds(shape)).toEqual(next)
    })

    it.each(["disabled", "alt", "cancel"])("preserves constrained geometry with snapping %s", async mode => {
      const {shape} = fixture('<rect x="344" y="220" width="80" height="60"/>')
      if(mode === "disabled") editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
      const interaction = await drag("se", {x: 343, y: 221.5}, {altKey: mode === "alt"})
      if(mode !== "cancel") expect(bounds(interaction.preview)).toEqual({x: 100, y: 100, width: 243, height: 121.5})
      interaction.finish(mode === "cancel" ? "pointercancel" : "pointerup")
      expect(bounds(shape)).toEqual(mode === "cancel" ? {x: 100, y: 100, width: 200, height: 100} : {x: 100, y: 100, width: 243, height: 121.5})
      expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    })

    it("rejects a snap whose coupled movement exceeds the screen threshold", async () => {
      const {shape} = fixture('<rect x="600" y="224" width="80" height="60"/>', 2, 1)
      // Y is only 2.5px away, but following it would move X by 10px on screen.
      const interaction = await drag("se", {x: 686, y: 221.5})
      expect(bounds(interaction.preview)).toEqual({x: 100, y: 100, width: 243, height: 121.5})
      interaction.finish()
      expect(bounds(shape)).toEqual({x: 100, y: 100, width: 243, height: 121.5})
    })

    it.each([[.5, .5], [2, 2], [2, 1]])("keeps the ratio when snapping at viewport scale %j", async (scaleX, scaleY) => {
      const {shape} = fixture('<rect x="344" y="220" width="80" height="60"/>', scaleX, scaleY)
      const interaction = await drag("se", {x: 343 * scaleX, y: 221.5 * scaleY})
      expect(bounds(interaction.preview)).toEqual({x: 100, y: 100, width: 244, height: 122})
      interaction.finish()
      expect(bounds(shape)).toEqual({x: 100, y: 100, width: 244, height: 122})
    })

    it("applies the minimum size through a common scale", async () => {
      const {shape} = fixture()
      const interaction = await drag("se", {x: 100, y: 100})
      expect(bounds(interaction.preview)).toEqual({x: 100, y: 100, width: 2, height: 1})
      interaction.finish()
      expect(bounds(shape)).toEqual({x: 100, y: 100, width: 2, height: 1})
    })

    it("snaps a rotated moving corner in graphic coordinates", async () => {
      const {shape} = fixture('<rect x="124" y="400" width="80" height="60"/>')
      shape.setAttribute("transform", "rotate(90 200 150)")
      clickShape(shape)
      // Local (343, 221.5) rotates to (128.5, 293); X=124 costs >6px, while Y=288 costs 5.59px.
      const interaction = await drag("se", {x: 128.5, y: 293})
      const next = bounds(interaction.preview)
      expect(next.width).toBe(238)
      expect(next.height).toBe(119)
      // Stabilization preserves the original NW corner at (250, 50).
      expect(next.x + (next.width + next.height) / 2).toBe(250)
      expect(next.y + (next.height - next.width) / 2).toBe(50)
      interaction.finish()
      expect(bounds(shape)).toEqual(next)
    })

    it("uses the same scale for a multi-selection frame", async () => {
      const {graphic, shape} = fixture('<rect x="220" y="160" width="80" height="40"/><rect x="344" y="220" width="80" height="60"/>')
      const second = graphic.querySelectorAll("rect")[1]
      clickShape(second, true)
      const interaction = await drag("se", {x: 343, y: 221.5})
      const previews = Array.from(editor.appendix.querySelectorAll(".◆graphic-preview rect")).map(bounds)
      expect(previews[0]).toEqual({x: 100, y: 100, width: 244, height: 122})
      expect(previews[1]).toEqual({x: 246.4, y: 173.2, width: 97.6, height: 48.8})
      interaction.finish()
      expect([bounds(shape), bounds(second)]).toEqual(previews)
    })
  })

  it("cancels a completed curve handle drag with Escape while its tab can remain open", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "curves"})
    pointClick(graphic, 50, 50)
    pointClick(graphic, 200, 100)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
    const path = graphic.querySelector("path")!
    const before = path.getAttribute("d")
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    clickShape(path)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-1"]')!
    const id = pointerId++
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: id, clientX: 100, clientY: 66.67}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: id, clientX: 100, clientY: 150}))
    expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Escape"}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: id, clientX: 100, clientY: 150}))
    expect(path.getAttribute("d")).toBe(before)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.features.graphic.getState()?.mode).toBe("select")
  })

  it.each(["draw", "lines", "curves"] as const)("uses the active %s brush as a centered dot cursor without authored artifacts", mode => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    const before = editor.toHTML(true)
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode, paint: {stroke: "#c03060", "stroke-width": "8", opacity: ".6"}})
    const sheet = document.adoptedStyleSheets.find(sheet => Array.from(sheet.cssRules).some(rule => rule.cssText.includes("data:image/svg+xml,") && rule.cssText.includes("crosshair")))!
    expect(sheet).toBeDefined()
    const checkDot = (width: number, color: string, opacity: string) => {
      const rule = sheet.cssRules[0].cssText
      expect(rule).toContain("crosshair")
      const source = decodeURIComponent(rule.match(/data:image\/svg\+xml,([^"\s]+)/)![1])
      const svg = new DOMParser().parseFromString(source, "image/svg+xml").documentElement
      const circle = svg.querySelector("circle")!
      const center = Math.ceil(width / 2 + 1)
      expect(circle).toHaveAttribute("r", String(width / 2))
      expect(circle).toHaveAttribute("cx", String(center))
      expect(circle).toHaveAttribute("cy", String(center))
      expect(circle).toHaveAttribute("fill", color)
      expect(circle).toHaveAttribute("opacity", opacity)
      expect(svg).toHaveAttribute("width", String(center * 2))
      expect(svg).toHaveAttribute("height", String(center * 2))
      expect(rule).toContain(`${center} ${center}, crosshair`)
    }
    checkDot(8, "#c03060", "0.6")
    for(const width of [.5, 100]) {
      editor.features.graphic.actions.setGraphicDrawPaint({type: "setGraphicDrawPaint", paint: {stroke: "rebeccapurple", "stroke-width": String(width), opacity: ".8"}})
      checkDot(width, "rebeccapurple", "0.8")
    }
    editor.features.graphic.actions.navigateGraphic({type: "navigateGraphic", operation: "zoom-in"})
    checkDot(100, "rebeccapurple", "0.8")
    expect(graphic.querySelector("circle")).toBeNull()
    expect(graphic.hasAttribute("style")).toBe(false)
    expect(editor.toHTML(true)).toBe(before)
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "select"})
    expect(document.adoptedStyleSheets).not.toContain(sheet)
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode})
    const replacement = document.adoptedStyleSheets.find(sheet => Array.from(sheet.cssRules).some(rule => rule.cssText.includes("data:image/svg+xml,") && rule.cssText.includes("crosshair")))!
    expect(replacement).toBeDefined()
    editor.features.graphic.disable()
    expect(document.adoptedStyleSheets).not.toContain(replacement)
    expect((presentationStateElements(document.body, "graphic-drawing")[0] ?? null)).toBeNull()
  })

  it.each(["draw", "lines", "curves"] as const)("keeps the %s brush active across completed shapes, shortcuts and undo", async mode => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><rect x="300" y="300" width="100" height="100"/>'
    const sibling = graphic.querySelector("rect")!
    await mutationsDelivered()
    const paint = {fill: "#ffffff", stroke: "#5b9bd5", "stroke-width": "8", opacity: "0.6"}
    editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode, paint})
    const focus = vi.spyOn(document.body, "focus"), post = vi.spyOn(editor, "postHostMessage")
    for(const offset of [0, 160]) {
      if(mode === "draw") {
        const id = pointerId++
        graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, isPrimary: true, button: 0, pointerId: id, clientX: 50 + offset, clientY: 50}))
        graphic.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, isPrimary: true, pointerId: id, clientX: 150 + offset, clientY: 100}))
      }
      else {
        pointClick(graphic, 50 + offset, 50)
        pointClick(graphic, 150 + offset, 100)
        document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}))
      }
      expect(editor.features.graphic.selectedShape).toBeNull()
      expect(editor.features.graphic.getState()).toMatchObject({mode, selectionCount: 0, capture: true})
      expect(hasPresentationState(graphic, "graphic-drawing")).toBe(true)
      expect(hasPresentationState(document.body, "graphic-drawing")).toBe(true)
      expect((presentationStateElements(graphic, "graphic-shape-selected")[0] ?? null)).toBeNull()
      expect(editor.appendix.querySelector<HTMLElement>(".◆graphic-overlay")?.hidden ?? true).toBe(true)
      expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
      expect(editor.appendix.querySelector(".◆graphic-path-controls")).toBeNull()
      await mutationsDelivered()
    }
    const paths = [...graphic.querySelectorAll("path")]
    expect(paths).toHaveLength(2)
    for(const path of paths) {
      expect(path).toHaveAttribute("stroke", paint.stroke)
      expect(path).toHaveAttribute("stroke-width", paint["stroke-width"])
      expect(path).toHaveAttribute("opacity", paint.opacity)
    }
    expect(focus).toHaveBeenCalledWith({preventScroll: true})
    const first = paths[0].getAttribute("d")!, second = paths[1].getAttribute("d")!
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight"}))
    expect(paths.map(path => path.getAttribute("d"))).toEqual([first, second])
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "1", code: "Digit1", altKey: true}))
    expect(post.mock.calls.some(([message]) => (message as {type: string}).type === shapeKeyboardInputEvent)).toBe(true)
    editor.doc.undo()
    expect([...graphic.querySelectorAll("path")].map(path => path.getAttribute("d"))).toEqual([first])
    editor.doc.redo()
    expect([...graphic.querySelectorAll("path")].map(path => path.getAttribute("d"))).toEqual([first, second])
    expect(editor.features.graphic.getState()).toMatchObject({mode, selectionCount: 0})
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(sibling.isConnected).toBe(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Escape"}))
    expect(editor.features.graphic.getState()?.mode).toBe("select")
    expect(hasPresentationState(graphic, "graphic-drawing")).toBe(false)
    expect(hasPresentationState(document.body, "graphic-drawing")).toBe(false)
    clickShape(sibling)
    expect(editor.features.graphic.selectedShape).toBe(sibling)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([
    {shape: "left-arrow", axis: "horizontal", handle: "e", crossed: {x: 50, y: 150}, stillCrossed: {x: 40, y: 150}, originalSide: {x: 120, y: 150}},
    {shape: "left-arrow", axis: "vertical", handle: "s", crossed: {x: 200, y: 50}, stillCrossed: {x: 200, y: 40}, originalSide: {x: 200, y: 130}},
    {shape: "left-arrow", axis: "both", handle: "se", crossed: {x: 50, y: 50}, stillCrossed: {x: 40, y: 40}, originalSide: {x: 120, y: 120}},
    {shape: "curved-right-arrow", axis: "horizontal", handle: "e", crossed: {x: 50, y: 150}, stillCrossed: {x: 40, y: 150}, originalSide: {x: 120, y: 150}},
    {shape: "curved-right-arrow", axis: "vertical", handle: "s", crossed: {x: 200, y: 50}, stillCrossed: {x: 200, y: 40}, originalSide: {x: 200, y: 130}},
    {shape: "curved-right-arrow", axis: "both", handle: "se", crossed: {x: 50, y: 50}, stillCrossed: {x: 40, y: 40}, originalSide: {x: 120, y: 120}},
  ] as const)("keeps $shape resize reflection stable across repeated $axis crossing, commit, undo, redo, and crossing back", async ({shape, axis, handle: edge, crossed, stillCrossed, originalSide}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape})
    const target = graphic.querySelector<SVGPathElement>("path")!
    const initial = readGraphicPreset(target)!
    writeGraphicPreset(target, initial, {x: 100, y: 100, width: 200, height: 100})
    editor.features.graphic.refresh()
    await mutationsDelivered()
    clickShape(target)
    const originalPath = target.getAttribute("d")!
    const id = pointerId++
    const resizeTo = async (position: {x: number, y: number}) => {
      document.dispatchEvent(new PointerEvent("pointermove", {
        bubbles: true, cancelable: true, buttons: 1, pointerId: id, clientX: position.x, clientY: position.y,
      }))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    }
    const begin = () => {
      const resizeHandle = editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="resize-${edge}"]`)!
      expect(resizeHandle).not.toBeNull()
      resizeHandle.dispatchEvent(new PointerEvent("pointerdown", {
        bubbles: true, composed: true, cancelable: true, button: 0, pointerId: id,
        clientX: parseFloat(resizeHandle.style.left), clientY: parseFloat(resizeHandle.style.top),
      }))
    }
    begin()
    await resizeTo(crossed)
    const expected = {horizontal: axis !== "vertical", vertical: axis !== "horizontal"}
    const firstPreview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(readGraphicPreset(firstPreview)).toMatchObject({type: shape, reflection: expected})
    expect(target.getAttribute("d")).toBe(originalPath)
    await resizeTo(stillCrossed)
    const repeatedPreview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(readGraphicPreset(repeatedPreview)?.reflection).toEqual(expected)
    expect(target.getAttribute("d")).toBe(originalPath)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: id, clientX: stillCrossed.x, clientY: stillCrossed.y}))
    await mutationsDelivered()
    expect(readGraphicPreset(target)?.reflection).toEqual(expected)
    const committedPath = target.getAttribute("d")!
    expect(committedPath).not.toBe(originalPath)
    editor.doc.undo()
    expect(target.getAttribute("d")).toBe(originalPath)
    editor.doc.redo()
    expect(target.getAttribute("d")).toBe(committedPath)

    const backId = pointerId++
    const reverseEdge = edge.replace("e", "w").replace("s", "n")
    const backHandle = editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="resize-${reverseEdge}"]`)!
    backHandle.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, composed: true, cancelable: true, button: 0, pointerId: backId,
      clientX: parseFloat(backHandle.style.left), clientY: parseFloat(backHandle.style.top),
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, cancelable: true, buttons: 1, pointerId: backId, clientX: originalSide.x, clientY: originalSide.y,
    }))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const backPreview = editor.appendix.querySelector<SVGPathElement>(".◆graphic-preview path")!
    expect(readGraphicPreset(backPreview)?.reflection ?? {horizontal: false, vertical: false}).toEqual({horizontal: false, vertical: false})
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: backId, clientX: originalSide.x, clientY: originalSide.y}))
    expect(readGraphicPreset(target)?.reflection ?? {horizontal: false, vertical: false}).toEqual({horizontal: false, vertical: false})
  })

  it("resizes a multi-selection across the opposite edge while reversing positions and reflecting both presets", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "left-arrow"})
    const firstShape = graphic.querySelector<SVGPathElement>("path")!
    writeGraphicPreset(firstShape, readGraphicPreset(firstShape)!, {x: 100, y: 100, width: 200, height: 100})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "curved-right-arrow"})
    const secondShape = [...graphic.querySelectorAll<SVGPathElement>("path")].at(-1)!
    writeGraphicPreset(secondShape, readGraphicPreset(secondShape)!, {x: 450, y: 100, width: 200, height: 100})
    editor.features.graphic.refresh()
    await mutationsDelivered()
    clickShape(firstShape)
    clickShape(secondShape, true)
    expect(editor.features.graphic.getState()?.selectionCount).toBe(2)
    const originalPaths = [firstShape.getAttribute("d"), secondShape.getAttribute("d")]
    const beforeCenters = [firstShape, secondShape].map(shape => {
      const {x, width} = readGraphicPreset(shape)!.bounds
      return x + width / 2
    })
    const id = pointerId++
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="resize-e"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, composed: true, cancelable: true, button: 0, pointerId: id,
      clientX: parseFloat(handle.style.left), clientY: parseFloat(handle.style.top),
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: id, clientX: 50, clientY: 200}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const previews = [...editor.appendix.querySelectorAll<SVGPathElement>(".◆graphic-preview path")]
    expect(previews).toHaveLength(2)
    previews.forEach(preview => expect(readGraphicPreset(preview)?.reflection).toMatchObject({horizontal: true}))
    expect([firstShape.getAttribute("d"), secondShape.getAttribute("d")]).toEqual(originalPaths)
    const previewCenters = previews.map(preview => {
      const {x, width} = readGraphicPreset(preview)!.bounds
      return x + width / 2
    })
    expect(previewCenters[0]).toBeGreaterThan(previewCenters[1])
    expect(beforeCenters[0]).toBeLessThan(beforeCenters[1])
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: id, clientX: 50, clientY: 200}))
    await mutationsDelivered()
    expect(readGraphicPreset(firstShape)?.reflection).toMatchObject({horizontal: true})
    expect(readGraphicPreset(secondShape)?.reflection).toMatchObject({horizontal: true})
    const afterCenters = [firstShape, secondShape].map(shape => {
      const {x, width} = readGraphicPreset(shape)!.bounds
      return x + width / 2
    })
    expect(afterCenters[0]).toBeGreaterThan(afterCenters[1])
  })

})
