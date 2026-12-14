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

describe("graphic editing (continued)", () => {
  it.each(["commit", "cancel", "replace", "remote"])("edits a polygon vertex safely on %s, with undo and redo", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "pentagon"})
    const shape = graphic.querySelector("path")!, original = shape.getAttribute("d")!
    const comment = document.createComment("keep")
    graphic.append(comment)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="path-point-0"]')!
    const x = parseFloat(handle.style.left), y = parseFloat(handle.style.top)
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: x, clientY: y}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, altKey: true, clientX: x + 23, clientY: y + 11}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(shape).toHaveAttribute("d", original)
    if(outcome === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    if(outcome === "replace") shape.replaceWith(shape.cloneNode(true))
    const remote = "M 30 30 L 300 30 L 300 300 Z"
    if(outcome === "remote") shape.setAttribute("d", remote)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    await mutationsDelivered()
    expect(graphic.lastChild).toBe(comment)
    expect(editor.appendix.querySelector('.◆graphic-preview')).toBeNull()
    expect(presentationStateElements(document, "graphic-preview-source")).toHaveLength(0)
    if(outcome === "commit") {
      const edited = shape.getAttribute("d")!
      expect(edited).not.toBe(original)
      expect(graphicPathGeometry(shape)!.points).toHaveLength(5)
      editor.doc.undo()
      expect(shape).toHaveAttribute("d", original)
      expect(readGraphicPreset(shape)?.type).toBe("pentagon")
      editor.doc.redo()
      expect(shape).toHaveAttribute("d", edited)
    }
    else expect(graphic.querySelector("path")).toHaveAttribute("d", outcome === "remote" ? remote : original)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("recognizes serialized standalone shapes while preserving unfamiliar or expanded SVG content", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const copy = graphic.cloneNode(true) as SVGSVGElement
    clearEditorMarkerClasses(copy)
    copy.insertAdjacentHTML("afterbegin", '<title>Shape</title><!--keep--><defs><marker id="tip"/></defs>')
    document.body.append(copy)
    clickShape(copy.querySelector("rect")!)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(standaloneGraphicShape(copy)).toBe(copy.querySelector("rect"))
    copy.insertAdjacentHTML("beforeend", '<g transform="translate(3 4)"><path d="M0 0 L10 10"/></g>')
    const content = copy.innerHTML
    clickShape(copy)
    expect(standaloneGraphicShape(copy)).toBeNull()
    expect(editor.features.selection.captureSelectedElement).toBe(copy)
    expect(copy.innerHTML).toBe(content)
    editor.features.graphic.disable()
    expect(hasPresentationState(copy, "graphic-grid-visible")).toBe(false)
    expect(editor.appendix.querySelector('.◆graphic-overlay')).toBeNull()
  })

  it("restores a standalone node selection after native focus clears its range", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    editor.features.selection.selectElement(document.querySelector("svg")!)
    const graphic = document.querySelector("svg")!
    document.getSelection()!.removeAllRanges()
    editor.features.selection.processSelection()
    expect($.selectedElement).toBe(graphic)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    $.move(document.body, 0)
    editor.features.selection.processSelection()
    expect($.selectedElement).toBeUndefined()
    expect(hasPresentationState(graphic, "element-selected")).toBe(false)
  })

  it("expands the element to fit an edited radius beyond the original viewport in one undo step", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "ellipse"})
    const graphic = document.querySelector("svg")!
    editor.features.selection.selectElement(graphic)
    const ellipse = graphic.querySelector("ellipse")!
    Object.defineProperty(graphic, "getScreenCTM", {
      configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    })
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const handle = editor.appendix.querySelector('[data-graphic-handle="radius-x"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: 920, clientY: 450}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 1100, clientY: 450}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    await mutationsDelivered()
    expect(ellipse).toHaveAttribute("rx", "300")
    expect(graphic).toHaveAttribute("viewBox", "498 328 604 244")
    expect(graphic.style.width).toBe("604px")
    expect(graphic.style.height).toBe("244px")
    expect($.selectedElement).toBe(graphic)
    editor.features.history.actions.undo({type: "undo"})
    expect(ellipse).toHaveAttribute("rx", "120")
    expect(graphic).toHaveAttribute("viewBox", "678 328 244 244")
    expect(graphic.style.width).toBe("244px")
    editor.features.history.actions.redo({type: "redo"})
    expect(ellipse).toHaveAttribute("rx", "300")
    expect(graphic.getAttribute("style")).toContain("width: 604px")
  })

  it.each(insertionOptions)("preserves the rendered form and size of an added $label", option => {
    const createGraphic = (xScale: number, yScale: number) => {
      const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
      graphic.setAttribute("viewBox", "0 0 1600 900")
      Object.defineProperty(graphic, "getScreenCTM", {
        configurable: true,
        value: () => ({a: xScale, b: 0, c: 0, d: yScale, e: 0, f: 0}),
      })
      document.body.append(graphic)
      editor.features.selection.captureElement(graphic)
      return graphic
    }
    const baselineGraphic = createGraphic(1, 1)
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: option.type})
    const baseline = editor.features.graphic.getState()!.parameters!
    const transformedGraphic = createGraphic(1, 0.5)
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: option.type})
    const transformed = editor.features.graphic.getState()!.parameters!
    const baselineShape = graphicShapeRoots(baselineGraphic)[0]
    const transformedShape = graphicShapeRoots(transformedGraphic)[0]

    expect(Number(transformed.width)).toBeCloseTo(Number(baseline.width), 2)
    if(option.type === "text-box") {
      // Content-sized text retains its chosen font metrics in SVG coordinates.
      expect(Number(transformed.height)).toBeCloseTo(Number(baseline.height), 2)
      expect(baselineShape.querySelector("text")).toHaveAttribute("font-size", "48")
      expect(transformedShape.querySelector("text")).toHaveAttribute("font-size", "48")
    }
    else expect(Number(transformed.height) * 0.5).toBeCloseTo(Number(baseline.height), 2)
    if(option.type !== "image") expect(baselineShape.localName === "g" ? baselineShape.firstElementChild : baselineShape).toHaveAttribute("vector-effect", "non-scaling-stroke")
    if(option.type !== "image") expect(transformedShape.localName === "g" ? transformedShape.firstElementChild : transformedShape).toHaveAttribute("vector-effect", "non-scaling-stroke")
  })

  it("centers shapes at their natural size in differently sized viewBoxes", () => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "100 50 800 400")
    Object.defineProperty(graphic, "getScreenCTM", {
      configurable: true,
      value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}),
    })
    document.body.append(graphic)
    editor.features.selection.captureElement(graphic)

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})

    expect(editor.features.graphic.getState()?.parameters).toMatchObject({
      x: "380", y: "130", width: "240", height: "240",
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    expect(editor.features.graphic.getState()?.parameters).toMatchObject({x: "380", y: "130"})
  })

  it.each(["ellipse", "line-both-arrows", "rounded-rectangle", "text-box"] as const)("previews held %s in the appendix and places it at each click with undo/redo", async shape => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "100 50 800 400")
    graphic.innerHTML = '<!--keep--><g aria-label="Existing content"><path d="M0 0L10 10"/></g>'
    const existing = graphic.lastElementChild!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 0, b: 2, c: -2, d: 0, e: 1000, f: 100})})
    document.body.append(graphic)
    editor.features.selection.captureElement(graphic)
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    const original = graphic.innerHTML
    editor.features.graphic.actions.setGraphicShapePreview({type: "setGraphicShapePreview", shape, code: "KeyQ", paint: {fill: "#60a5fa", stroke: "#334155", opacity: ".7"}})
    expect(editor.appendix.querySelector(".◆graphic-insertion-preview")).toBeNull()
    const pointer = {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: 80}
    graphic.dispatchEvent(new PointerEvent("pointermove", {...pointer, clientX: 600, clientY: 700}))
    const preview = editor.appendix.querySelector<SVGSVGElement>(".◆graphic-insertion-preview")!
    expect(preview).not.toBeNull()
    expect(Number(preview.style.opacity)).toBe(.4)
    expect(graphic.innerHTML).toBe(original)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    graphic.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: 600, clientY: 700}))
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    const first = editor.features.graphic.selectedShape!
    expect(graphic.contains(first)).toBe(true)
    const parameters = editor.features.graphic.getState()!.parameters!
    expect(Number(parameters.x) + Number(parameters.width) / 2).toBeCloseTo(300)
    expect(Number(parameters.y) + Number(parameters.height) / 2).toBeCloseTo(200)
    expect(editor.appendix.querySelector(".◆graphic-insertion-preview")).toBe(preview)
    graphic.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: 500, clientY: 800}))
    document.dispatchEvent(new PointerEvent("pointerup", pointer))
    await mutationsDelivered()
    const second = editor.features.graphic.selectedShape!
    expect(second).not.toBe(first)
    expect(Number(editor.features.graphic.getState()!.parameters!.x) + Number(editor.features.graphic.getState()!.parameters!.width) / 2).toBeCloseTo(350)
    editor.doc.undo()
    expect(second.isConnected).toBe(false)
    expect(first.isConnected).toBe(true)
    editor.doc.redo()
    expect(graphic.contains(existing)).toBe(true)
    expect([...graphic.childNodes].find(node => node.nodeType === Node.COMMENT_NODE)?.nextSibling).toBe(existing)
    document.dispatchEvent(new KeyboardEvent("keyup", {key: "q", code: "KeyQ", bubbles: true}))
    expect(editor.appendix.querySelector(".◆graphic-insertion-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("◆")
  })

  it.each(["release", "escape", "cancel", "blur", "removed", "replaced", "uncaptured", "locked", "mode", "disabled"])("cleans a held shape preview on %s", async ending => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 200, clientY: 100}))
    editor.features.graphic.actions.setGraphicShapePreview({type: "setGraphicShapePreview", shape: "ellipse", code: "KeyQ"})
    expect(editor.appendix.querySelector(".◆graphic-insertion-preview")).not.toBeNull()
    const original = graphic.innerHTML
    if(ending === "release") document.dispatchEvent(new KeyboardEvent("keyup", {key: "q", code: "KeyQ", bubbles: true}))
    else if(ending === "escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", code: "Escape", bubbles: true}))
    else if(ending === "cancel") graphic.dispatchEvent(new PointerEvent("pointercancel", {bubbles: true}))
    else if(ending === "blur") window.dispatchEvent(new Event("blur"))
    else if(ending === "removed") graphic.remove()
    else if(ending === "replaced") graphic.replaceWith(graphic.cloneNode(true))
    else if(ending === "uncaptured") editor.features.selection.selectElement(graphic)
    else if(ending === "locked") editor.lockEditing("test")
    else if(ending === "mode") editor.features.graphic.actions.setGraphicMode({type: "setGraphicMode", mode: "draw"})
    else editor.features.graphic.disable()
    editor.features.graphic.refresh()
    await mutationsDelivered()
    expect(editor.appendix.querySelector(".◆graphic-insertion-preview")).toBeNull()
    expect(graphic.innerHTML).toBe(original)
  })

  it("hides held shape previews outside the current viewport and ignores widgets and native controls", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "0 0 800 400")
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    editor.features.graphic.actions.setGraphicShapePreview({type: "setGraphicShapePreview", shape: "ellipse", code: "KeyQ"})
    const move = (target: Element, x = 200) => target.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, composed: true, clientX: x, clientY: 100}))
    move(graphic)
    const preview = editor.appendix.querySelector(".◆graphic-insertion-preview")!
    expect(preview).not.toHaveAttribute("display", "none")
    move(graphic, 900)
    expect(preview).toHaveAttribute("display", "none")
    const widget = document.createElement("test-widget"), input = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(input)
    document.body.append(widget)
    move(input)
    expect(preview).toHaveAttribute("display", "none")
    input.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: 200, clientY: 100}))
    expect(graphic.querySelector("ellipse")).toBeNull()
    editor.features.selection.captureElement(graphic)
    editor.features.graphic.actions.setGraphicShapePreview({type: "setGraphicShapePreview", shape: "ellipse", code: "KeyQ"})
    move(graphic)
    expect(editor.appendix.querySelector(".◆graphic-insertion-preview")).not.toHaveAttribute("display", "none")
    document.dispatchEvent(new KeyboardEvent("keyup", {key: "q", code: "KeyQ", bubbles: true}))
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, clientX: 200, clientY: 100}))
    expect(graphic.querySelector("ellipse")).toBeNull()
  })

  it("centers inserted shapes on the current pointer using the live SVG transform, with undo and redo", async () => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "100 50 800 400")
    graphic.innerHTML = '<!--keep--><g aria-label="Existing content"><path d="M0 0L10 10"/></g>'
    const existing = graphic.lastElementChild!
    let matrix = {a: 0, b: 2, c: -2, d: 0, e: 1000, f: 100}
    Object.defineProperty(graphic, "getScreenCTM", {value: () => matrix})
    document.body.append(graphic)
    editor.features.selection.captureElement(graphic)
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 700, clientY: 700}))
    // Recompute coordinates when executing, even if collaboration moved the graphic.
    matrix = {...matrix, e: 1100}
    await mutationsDelivered()
    editor.doc.stopCapturing()
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const center = () => {
      const p = editor.features.graphic.getState()!.parameters!
      return {x: Number(p.x) + Number(p.width) / 2, y: Number(p.y) + Number(p.height) / 2}
    }
    expect(center()).toEqual({x: 300, y: 200})
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(graphic.children[0]).toBe(existing)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.children).toHaveLength(1)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.children).toHaveLength(2)
    expect(graphic.lastElementChild!.getAttribute("x")).toBe("240")
    expect(editor.doc.body.toString()).not.toContain("◆")
  })

  it.each(["outside", "left document", "blurred", "covered", "widget", "cancelled"])("falls back to the graphic center when the pointer is %s", state => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "0 0 800 400")
    document.body.append(graphic)
    editor.features.selection.captureElement(graphic)
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: state === "outside" ? 900 : 200, clientY: 100}))
    if(state === "left document") graphic.dispatchEvent(new PointerEvent("pointerout", {bubbles: true}))
    else if(state === "blurred") window.dispatchEvent(new Event("blur"))
    else if(state === "covered") vi.mocked(document.elementFromPoint).mockReturnValue(document.body)
    else if(state === "cancelled") graphic.dispatchEvent(new PointerEvent("pointercancel", {bubbles: true}))
    else if(state === "widget") {
      const widget = document.createElement("test-widget")
      const input = document.createElement("input")
      widget.attachShadow({mode: "open"}).append(input)
      document.body.append(widget)
      input.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, composed: true, clientX: 200, clientY: 100}))
    }
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    expect(editor.features.graphic.getState()?.parameters).toMatchObject({x: "280", y: "80"})
  })

  it("uniformly reduces a natural shape only when the rendered graphic is too small", () => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "0 0 1600 900")
    Object.defineProperty(graphic, "getScreenCTM", {
      configurable: true,
      value: () => ({a: 0.1, b: 0, c: 0, d: 0.1, e: 0, f: 0}),
    })
    document.body.append(graphic)
    editor.features.selection.captureElement(graphic)

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const parameters = editor.features.graphic.getState()!.parameters!
    const renderedWidth = Number(parameters.width) * 0.1
    const renderedHeight = Number(parameters.height) * 0.1

    expect(renderedWidth).toBeLessThan(240)
    expect(renderedHeight).toBeLessThan(240)
    expect(renderedWidth / renderedHeight).toBeCloseTo(1)
    expect(Number(parameters.x)).toBeGreaterThanOrEqual(0)
    expect(Number(parameters.y)).toBeGreaterThanOrEqual(0)
    expect(Number(parameters.x) + Number(parameters.width)).toBeLessThanOrEqual(1600)
    expect(Number(parameters.y) + Number(parameters.height)).toBeLessThanOrEqual(900)
  })

  it("inserts every closed shape without flattening its natural form", () => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "0 0 1600 900")
    document.body.append(graphic)
    editor.features.selection.captureElement(graphic)

    graphicShapeOptions.filter(option => option.category !== "Lines").forEach(option => {
      graphic.replaceChildren()
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: option.type})
      const parameters = editor.features.graphic.getState()!.parameters!
      const ratio = Number(parameters.width) / Number(parameters.height)
      expect(ratio, `${option.label} should retain its natural form`).toBeGreaterThanOrEqual(0.85)
      expect(ratio, `${option.label} should retain its natural form`).toBeLessThanOrEqual(1.2)
    })
  })

  it("does not add a shape to a merely node-selected graphic", () => {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "0 0 1600 900")
    document.body.append(graphic)
    $.selectElement(graphic)
    editor.features.selection.processSelection()

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})

    expect(graphic.children).toHaveLength(0)
    expect(editor.features.graphic.getState()).toEqual({
      active: true,
      capture: false,
      mode: "select",
      selectionCount: 0,
      options: {grid: true, snap: true, guides: true},
    })
  })

  it("moves shapes directly and exposes shape-specific appendix affordances", () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    Object.defineProperty(rectangle, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(400, 250, 800, 400),
    })

    rectangle.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 400,
      clientY: 250,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 500,
      clientY: 300,
    }))

    expect(rectangle).toHaveAttribute("x", "680")
    expect(rectangle).toHaveAttribute("y", "330")
    expect(hasPresentationState(rectangle, "graphic-preview-source")).toBe(true)
    expect(editor.appendix.querySelector(".◆graphic-preview")).not.toBeNull()

    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "780")
    expect(rectangle).toHaveAttribute("y", "380")
    expect(hasPresentationState(rectangle, "graphic-preview-source")).toBe(false)
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    const overlay = editor.appendix.querySelector<HTMLElement>(".◆graphic-overlay")!
    expect(overlay.getRootNode()).toBe(editor.appendix)
    expect(overlay.querySelector('[data-graphic-handle="rotate"]')).not.toBeNull()
    expect(overlay.querySelector('[data-graphic-handle="roundness"]')).not.toBeNull()
    expect(document.body.querySelector("[data-graphic-handle]")).toBeNull()
  })

  it("edits geometry and paint parameters without serializing selection chrome", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    rectangle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "640"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "corner-radius", value: "48"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "fill", value: "#ef4444"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "30"})

    expect(rectangle).toHaveAttribute("width", "640")
    expect(rectangle).toHaveAttribute("rx", "48")
    expect(rectangle).toHaveAttribute("fill", "#ef4444")
    expect(rectangle.getAttribute("transform")).toMatch(/^rotate\(30 /)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.toHTML(true)).toContain('width="640"')
    expect(editor.toHTML(true)).not.toContain("data-graphic-handle")
  })

  it.each(["horizontal", "vertical", "diagonal"])("changes a %s line's paint without rewriting its viewport or geometry", async direction => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "line"})
    const graphic = document.querySelector("svg")!
    const line = graphic.querySelector("line")!
    // Other DOM sources can resize or rotate a line without fitting its SVG.
    if(direction === "vertical") line.setAttribute("x2", line.getAttribute("x1")!)
    if(direction !== "horizontal") line.setAttribute("y2", "700")
    line.setAttribute("transform", "rotate(30 800 450)")
    graphic.style.width = "600px"
    graphic.style.height = "200px"
    const viewport = graphic.getAttribute("viewBox")
    const styles = graphic.getAttribute("style")
    const geometry = line.outerHTML
    const stroke = line.getAttribute("stroke")
    await mutationsDelivered()

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "stroke", value: "#ef4444"})
    await mutationsDelivered()
    expect(line).toHaveAttribute("stroke", "#ef4444")
    expect(graphic).toHaveAttribute("viewBox", viewport)
    expect(graphic.getAttribute("style")).toBe(styles)
    expect(editor.features.graphic.selectedShape).toBe(line)
    expect(editor.doc.body.toString()).toContain('stroke="#ef4444"')
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(editor.toHTML(true)).not.toContain("◆")

    editor.features.history.actions.undo({type: "undo"})
    expect(line.outerHTML).toBe(geometry)
    expect(line).toHaveAttribute("stroke", stroke)
    editor.features.history.actions.redo({type: "redo"})
    expect(line).toHaveAttribute("stroke", "#ef4444")
    for(const [name, value] of [["fill", "none"], ["opacity", "0.5"]]) {
      editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name, value})
      expect(line).toHaveAttribute(name, value)
      expect(graphic).toHaveAttribute("viewBox", viewport)
      expect(graphic.getAttribute("style")).toBe(styles)
    }
  })

  it("stores multiline shape labels as native SVG text and keeps them centered", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    clickShape(rectangle)
    const rectangleGeometry = ["x", "y", "width", "height", "rx", "ry", "fill", "stroke", "stroke-width"].map(name => rectangle.getAttribute(name))

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "Release\nplan"})

    const group = graphic.querySelector("g")!
    const text = group.querySelector("text")!
    expect(group.firstElementChild).toBe(rectangle)
    expect(editor.features.graphic.selectedShape).toBe(group)
    expect(editor.features.graphic.getState()).toMatchObject({
      shape: "rectangle",
      parameters: {label: "Release\nplan", "font-size": "48", "text-color": "#0f172a"},
    })
    expect(text.textContent).toBe("Release\nplan")
    expect(text.querySelectorAll("tspan")).toHaveLength(0)
    expect(text.getAttribute("x")!.trim().split(/\s+/)).toHaveLength("Release\nplan".length)
    expect(new Set(text.getAttribute("y")!.trim().split(/\s+/)).size).toBeGreaterThan(1)
    expect(["x", "y", "width", "height", "rx", "ry", "fill", "stroke", "stroke-width"].map(name => rectangle.getAttribute(name))).toEqual(rectangleGeometry)
    expect(parseFloat(text.style.inlineSize)).toBeCloseTo(Number(rectangle.getAttribute("width")) - 16)
    expect(getComputedStyle(text).pointerEvents).toBe("auto")
    expect(getComputedStyle(text).cursor).toBe("text")
    expect(text.textContent).toBe("Release\nplan")
    expect(text.querySelectorAll("tspan")).toHaveLength(0)

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "720"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "30"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "fill", value: "#dbeafe"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "font-size", value: "56"})

    expect(text.textContent).toBe("Release\nplan")
    expect(text.getAttribute("x")!.trim().split(/\s+/)).toHaveLength("Release\nplan".length)
    expect(text).toHaveAttribute("font-size", "56")
    expect(text.style.inlineSize).toBe("704px")
    expect(group.getAttribute("transform")).toMatch(/^rotate\(30 /)
    expect(rectangle).not.toHaveAttribute("transform")
    expect(rectangle).toHaveAttribute("fill", "#dbeafe")
    expect(group).not.toHaveAttribute("fill")
    clickShape(text)
    expect(editor.features.graphic.selectedShape).toBe(group)
    expect(editor.toHTML(true)).toContain("<text")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("edits rich labels in the SVG with only an input proxy and caret in the appendix", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "diamond"})
    const polygon = document.querySelector("polygon")!
    polygon.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, button: 0}))
    const proxy = editor.appendix.querySelector<HTMLTextAreaElement>(".◆graphic-label-input")!
    expect(proxy).not.toBeNull()
    expect(proxy.style.opacity).toBe("0")
    expect(document.body.querySelector("textarea")).toBeNull()
    editor.features.mark.toggleMark("b")
    proxy.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "Decision", cancelable: true}))
    const group = document.querySelector("svg > g")!
    expect(group.querySelector("text")).toHaveTextContent("Decision")
    expect(group.querySelector("tspan")!.getAttribute("style")).toContain("font-weight: bold")
    expect(editor.features.mark.getState().marks).toContain("b")
    proxy.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    expect(group.querySelector("text")).toHaveTextContent("Decision")
    expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("opens the selected shape label editor with Enter and retains graphic capture on Escape", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    clickShape(rectangle)

    const enter = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"})
    document.dispatchEvent(enter)

    expect(enter.defaultPrevented).toBe(true)
    expect(editor.appendix.querySelector(".◆graphic-label-input")).not.toBeNull()

    editor.appendix.querySelector(".◆graphic-label-input")!.dispatchEvent(
      new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Escape"}),
    )

    expect(editor.appendix.querySelector(".◆graphic-label-input")).toBeNull()
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(graphic, "element-capture-selected")).toBe(true)
  })

  it("owns text and navigation input while capture-selected", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    const events = [
      new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "a"}),
      new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Enter"}),
      new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "ArrowRight"}),
      new InputEvent("beforeinput", {
        bubbles: true,
        cancelable: true,
        data: "a",
        inputType: "insertText",
      }),
      new Event("paste", {bubbles: true, cancelable: true}),
    ]

    events.forEach(event => document.dispatchEvent(event))

    events.forEach(event => expect(event.defaultPrevented).toBe(true))
    expect(document.body.children).toHaveLength(1)
    expect(graphic).toBe(document.body.firstElementChild)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(graphic, "element-capture-selected")).toBe(true)
  })

  it("moves labeled shapes and their text together through the preview path", () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "Move me"})
    const group = graphic.querySelector("g")!
    const rectangle = group.querySelector("rect")!
    const text = group.querySelector("text")!
    const originalX=text.getAttribute("x")!.split(/\s+/).map(Number)
    const originalY=text.getAttribute("y")!.split(/\s+/).map(Number)

    group.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, clientX: 620, clientY: 360}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 720, clientY: 410}))
    expect(editor.appendix.querySelector(".◆graphic-preview g text")).toHaveTextContent("Move me")
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "780")
    expect(rectangle).toHaveAttribute("y", "380")
    text.getAttribute("x")!.split(/\s+/).map(Number).forEach((value,index) => expect(value).toBeCloseTo(originalX[index]+100,3))
    text.getAttribute("y")!.split(/\s+/).map(Number).forEach((value,index) => expect(value).toBeCloseTo(originalY[index]+50,3))
  })

  it("undoes and redoes a native label wrapper as one edit", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    clickShape(graphic.querySelector("rect")!)
    await mutationsDelivered()
    editor.doc.stopCapturing()

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "Milestone"})
    await mutationsDelivered()
    expect(graphic.querySelector("g > text")).toHaveTextContent("Milestone")

    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("g")).toBeNull()
    expect(graphic.querySelector("rect")).not.toBeNull()
    editor.features.history.actions.redo({type: "redo"})
    expect(graphic.querySelector("g > text")).toHaveTextContent("Milestone")
  })

  it.each([0, 90])("adjusts all five star indentations with a single POI at rotation %s, including zero and reload", async rotation => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "star"})
    let shape = graphic.querySelector("polygon")!
    const read = (element: Element) => element.getAttribute("points")!.split(" ").map(pair => {
      const [x, y] = pair.split(",").map(Number)
      return {x, y}
    })
    const originalPoints = read(shape)
    const center = originalPoints.reduce((sum, point) => ({x: sum.x + point.x / 10, y: sum.y + point.y / 10}), {x: 0, y: 0})
    const bounds = boundsForPoints(originalPoints)
    const pivot = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    if(rotation) shape.setAttribute("transform", `rotate(${rotation} ${pivot.x} ${pivot.y})`)
    editor.features.graphic.refresh()
    const toClient = (point: {x: number, y: number}) => rotation ? {x: pivot.x - (point.y - pivot.y), y: pivot.y + (point.x - pivot.x)} : point
    for(const radius of [0, .3]) {
      const handles = editor.appendix.querySelectorAll<HTMLElement>('.◆graphic-specific-handles [data-graphic-handle]')
      expect(handles).toHaveLength(1)
      const handle = handles[0]
      expect(handle.getAttribute("data-graphic-handle")).toBe("inner-radius")
      const points = read(shape), start = toClient(points[1])
      expect(parseFloat(handle.style.left)).toBeCloseTo(start.x, 2)
      expect(parseFloat(handle.style.top)).toBeCloseTo(start.y, 2)
      const rx = Math.abs((points[2].x - center.x) / Math.cos(-Math.PI / 10))
      const ry = Math.abs(points[0].y - center.y)
      const target = toClient({x: center.x + rx * radius * Math.sin(Math.PI / 5), y: center.y - ry * radius * Math.cos(Math.PI / 5)})
      await mutationsDelivered()
      editor.doc.stopCapturing()
      const original = shape.getAttribute("points")!
      const pointer = {bubbles: true, composed: true, button: 0, pointerId: 81, altKey: true, shiftKey: true, ctrlKey: true}
      handle.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: start.x, clientY: start.y}))
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: target.x, clientY: target.y}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      expect(shape).toHaveAttribute("points", original)
      const preview = read(editor.appendix.querySelector('.◆graphic-preview polygon')!)
      preview.forEach((point, index) => {
        if(index % 2 === 0) expect(point).toEqual(points[index])
        else {
          const angle = (-90 + index * 36) * Math.PI / 180
          expect(point.x).toBeCloseTo(center.x + rx * radius * Math.cos(angle), 2)
          expect(point.y).toBeCloseTo(center.y + ry * radius * Math.sin(angle), 2)
        }
      })
      document.dispatchEvent(new PointerEvent("pointerup", pointer))
      await mutationsDelivered()
      expect(Number(editor.features.graphic.getState()!.parameters!["inner-radius"])).toBeCloseTo(radius * 100, 2)
      const edited = shape.getAttribute("points")!
      editor.doc.undo()
      expect(shape).toHaveAttribute("points", original)
      editor.doc.redo()
      expect(shape).toHaveAttribute("points", edited)
      expect(editor.toHTML(true)).not.toContain("◆")
      const replacement = shape.cloneNode(true) as SVGPolygonElement
      clearEditorMarkerClasses(replacement)
      shape.replaceWith(replacement)
      shape = replacement
      clickShape(shape)
      expect(editor.appendix.querySelectorAll('.◆graphic-specific-handles [data-graphic-handle]')).toHaveLength(1)
    }
  })

  it("exposes native geometry parameters and vertex handles for richer shapes", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "hexagon"})
    const hexagon = graphic.querySelectorAll("polygon")[0]
    expect(editor.features.graphic.getState()).toMatchObject({shape: "hexagon", parameters: {inset: "60"}})
    expect(editor.appendix.querySelectorAll('[data-graphic-handle^="vertex-"]')).toHaveLength(6)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "inset", value: "60"})
    expect(hexagon.getAttribute("points")!.split(" ")[0]).toBe("740,330")

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "star"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "inner-radius", value: "30"})
    expect(editor.features.graphic.getState()).toMatchObject({shape: "star", parameters: {"inner-radius": "30"}})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "inner-radius", value: "0"})
    expect(editor.features.graphic.getState()).toMatchObject({shape: "star", parameters: {"inner-radius": "0"}})
    const star = graphic.querySelectorAll("polygon")[1]
    const vertices = star.getAttribute("points")!.split(" ")
    expect(new Set(vertices.filter((_, index) => index % 2))).toHaveProperty("size", 1)
    expect(editor.appendix.querySelectorAll('[data-graphic-handle^="vertex-"]')).toHaveLength(0)
    expect(editor.appendix.querySelectorAll('[data-graphic-handle="inner-radius"]')).toHaveLength(1)

    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "arrow"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "head-size", value: "50"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "tail-width", value: "30"})
    expect(editor.features.graphic.getState()).toMatchObject({
      shape: "arrow",
      parameters: {"head-size": "50", "tail-width": "30"},
    })
    expect([...editor.appendix.querySelectorAll<HTMLElement>('[data-graphic-handle^="arrow-"]')].map(handle => handle.dataset.graphicHandle)).toEqual([
      "arrow-shaft", "arrow-head-start", "arrow-head-width",
    ])
  })

  it("resizes and rotates with appendix handles", () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })

    rectangle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, clientX: 400, clientY: 250}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    const overlay = editor.appendix.querySelector<HTMLElement>(".◆graphic-overlay")!
    const southeast = overlay.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-se"]')!
    southeast.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 1200,
      clientY: 650,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 1400, clientY: 750}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("width", "720")
    expect(rectangle).toHaveAttribute("height", "420")

    const rotate = overlay.querySelector<HTMLButtonElement>('[data-graphic-handle="rotate"]')!
    rotate.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 1040,
      clientY: 306,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 1274, clientY: 540}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle.getAttribute("transform")).toMatch(/^rotate\(90 /)
  })

  it.each([
    {handle: "arrow-shaft", delta: {x: 0, y: -40}, moved: [0, 1, 5, 6]},
    {handle: "arrow-head-start", delta: {x: -35, y: 0}, moved: [1, 2, 4, 5]},
    {handle: "arrow-head-width", delta: {x: 0, y: 40}, moved: [2, 4]},
  ])("edits native arrow geometry independently with $handle", async ({handle, delta, moved}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "arrow"})
    const shape = graphic.querySelector("polygon")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    clickShape(shape)
    editor.features.graphic.refresh()
    const parse = () => shape.getAttribute("points")!.split(/\s+/).map(pair => pair.split(",").map(Number))
    const before = parse(), handleElement = editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="${handle}"]`)!
    expect(handleElement, `${graphicShapeType(shape)} ${shape.getAttribute("points")}`).not.toBeNull()
    const start = {x: parseFloat(handleElement.style.left), y: parseFloat(handleElement.style.top)}
    if(handle === "arrow-head-start") expect(start.y).toBeCloseTo(before[1][1])
    handleElement.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 71, clientX: start.x, clientY: start.y}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 71, clientX: start.x + delta.x, clientY: start.y + delta.y}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const preview = editor.appendix.querySelector(".◆graphic-preview polygon")!
    const previewPoints = preview.getAttribute("points")!.split(/\s+/).map(pair => pair.split(",").map(Number))
    expect(shape.getAttribute("points")).toEqual(before.map(point => point.join(",")).join(" "))
    previewPoints.forEach((point, index) => {
      if(!moved.includes(index)) expect(point).toEqual(before[index])
    })
    if(handle !== "arrow-head-start") expect(previewPoints[0][1] + previewPoints[6][1]).toBeCloseTo(previewPoints[2][1] + previewPoints[4][1])
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 71}))
    await mutationsDelivered()
    const committed = shape.getAttribute("points")!
    expect(committed).toEqual(previewPoints.map(point => point.join(",")).join(" "))
    editor.doc.undo()
    expect(shape.getAttribute("points")).toEqual(before.map(point => point.join(",")).join(" "))
    editor.doc.redo()
    expect(shape.getAttribute("points")).toEqual(committed)
  })

  it("widens and narrows native arrow shaft symmetrically while the head-width control preserves a minimum shaft thickness", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "arrow"})
    const shape = graphic.querySelector("polygon")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    clickShape(shape)
    const points = () => shape.getAttribute("points")!.split(/\s+/).map(pair => pair.split(",").map(Number))
    const drag = async (name: string, dx: number, dy: number) => {
      editor.features.graphic.refresh()
      const handle = editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="${name}"]`)!
      const x = parseFloat(handle.style.left), y = parseFloat(handle.style.top)
      handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 72, clientX: x, clientY: y}))
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 72, clientX: x + dx, clientY: y + dy}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const result = editor.appendix.querySelector(".◆graphic-preview polygon")!.getAttribute("points")!
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 72}))
      await mutationsDelivered()
      return result.split(/\s+/).map(pair => pair.split(",").map(Number))
    }
    const initial = points(), initialHalf = (initial[6][1] - initial[0][1]) / 2
    const wide = await drag("arrow-shaft", 0, -25)
    expect((wide[6][1] - wide[0][1]) / 2).toBeGreaterThan(initialHalf)
    expect(wide[0][1] + wide[6][1]).toBeCloseTo(initial[0][1] + initial[6][1])
    const narrow = await drag("arrow-shaft", 0, 20)
    expect((narrow[6][1] - narrow[0][1]) / 2).toBeLessThan((wide[6][1] - wide[0][1]) / 2)
    const headNarrow = await drag("arrow-head-width", 0, 100)
    expect((headNarrow[4][1] - headNarrow[2][1]) / 2).toBeCloseTo((narrow[6][1] - narrow[0][1]) / 2)
    expect(editor.appendix.querySelector('[data-graphic-handle="arrow-shaft"]')).not.toBeNull()
  })

  it.each([
    {type:"square-rectangle",handle:"path-point-0"},
    {type:"hexagon",handle:"vertex-0"},
    {type:"line",handle:"line-start"},
    {type:"bezier",handle:"path-point-1"},
  ] as const)("keeps unedited $type points fixed when its POI crosses rotated bounds", async ({type,handle: name}) => {
    editor.features.graphic.actions.insertGraphic({type:"insertGraphic"})
    const graphic=document.querySelector("svg")!
    Object.defineProperty(graphic,"getScreenCTM",{value:()=>({a:1,b:0,c:0,d:1,e:0,f:0})})
    editor.features.graphic.actions.addGraphicShape({type:"addGraphicShape",shape:type})
    const shape=editor.features.graphic.selectedShape!
    editor.features.graphic.actions.setGraphicParameter({type:"setGraphicParameter",name:"rotation",value:"35"})
    const screenPoints=(element:Element)=>{
      const preset=readGraphicPreset(element)
      const frame=preset?.type==="square-rectangle" ? preset.bounds : null
      const points=(frame ? [{x:frame.x,y:frame.y},{x:frame.x+frame.width,y:frame.y},{x:frame.x+frame.width,y:frame.y+frame.height},{x:frame.x,y:frame.y+frame.height}] : graphicPathGeometry(element)?.points) ?? (element.localName==="line"
        ? [1,2].map(i=>({x:Number(element.getAttribute(`x${i}`)),y:Number(element.getAttribute(`y${i}`))}))
        : element.getAttribute("points")!.split(/\s+/).map(pair=>{const [x,y]=pair.split(",").map(Number);return {x,y}}))
      const [angle,cx,cy]=element.getAttribute("transform")!.match(/[-+]?\d*\.?\d+/g)!.map(Number)
      const radians=angle*Math.PI/180
      return points.map(({x,y})=>({x:cx+(x-cx)*Math.cos(radians)-(y-cy)*Math.sin(radians),y:cy+(x-cx)*Math.sin(radians)+(y-cy)*Math.cos(radians)}))
    }
    editor.doc.flushDOMChanges()
    const before=screenPoints(shape),original=shape.outerHTML,pointIndex=name==="path-point-1" ? 1 : 0
    const handle=editor.appendix.querySelector<HTMLElement>(`[data-graphic-handle="${name}"]`)!
    const start={x:parseFloat(handle.style.left),y:parseFloat(handle.style.top)}
    const pointer={bubbles:true,composed:true,button:0,pointerId:83}
    handle.dispatchEvent(new PointerEvent("pointerdown",{...pointer,clientX:start.x,clientY:start.y}))
    for(const [dx,dy] of [[-200,-150],[-240,-180]]) {
      document.dispatchEvent(new PointerEvent("pointermove",{...pointer,buttons:1,altKey:true,clientX:start.x+dx,clientY:start.y+dy}))
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()))
      const preview=editor.appendix.querySelector<SVGGraphicsElement>(".◆graphic-preview > :not(defs)")!
      const actual=screenPoints(preview)
      actual.forEach((point,index)=>{
        expect(point.x).toBeCloseTo(index===pointIndex ? start.x+dx : before[index].x,1)
        expect(point.y).toBeCloseTo(index===pointIndex ? start.y+dy : before[index].y,1)
      })
      expect(shape.outerHTML).toBe(original)
    }
    document.dispatchEvent(new PointerEvent("pointerup",pointer))
    const committed=screenPoints(shape)
    committed.forEach((point,index)=>{
      if(index===pointIndex) return
      expect(point.x).toBeCloseTo(before[index].x,1)
      expect(point.y).toBeCloseTo(before[index].y,1)
    })
    await mutationsDelivered()
    editor.doc.undo()
    expect(screenPoints(graphic.firstElementChild!)).toEqual(before)
    editor.doc.redo()
    expect(screenPoints(graphic.firstElementChild!)).toEqual(committed)
  })

  it.each(["cancel", "replace"] as const)("keeps arrow POI edits in local coordinates when rotated 35 degrees and cleans up on %s", async outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "arrow"})
    const shape = graphic.querySelector("polygon")!
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    const raw = shape.getAttribute("points")!.split(/\s+/).map(pair => pair.split(",").map(Number))
    const bounds = boundsForPoints(raw.map(([x, y]) => ({x, y})))
    const center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
    shape.setAttribute("transform", `rotate(35 ${center.x} ${center.y})`)
    clickShape(shape)
    editor.features.graphic.refresh()
    const button = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="arrow-shaft"]')!
    const start = {x: parseFloat(button.style.left), y: parseFloat(button.style.top)}
    const angle = 35 * Math.PI / 180
    button.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 73, clientX: start.x, clientY: start.y}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 73, clientX: start.x + 20 * Math.sin(angle), clientY: start.y - 20 * Math.cos(angle)}))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const preview = editor.appendix.querySelector(".◆graphic-preview polygon")!
    const edited = preview.getAttribute("points")!.split(/\s+/).map(pair => pair.split(",").map(Number))
    expect((edited[6][1] - edited[0][1])).toBeGreaterThan(raw[6][1] - raw[0][1])
    expect(edited[0][1] + edited[6][1]).toBeCloseTo(raw[0][1] + raw[6][1])
    expect(shape.getAttribute("points")).toEqual(raw.map(point => point.join(",")).join(" "))
    if(outcome === "cancel") document.dispatchEvent(new PointerEvent("pointercancel", {bubbles: true, pointerId: 73}))
    else {
      const replacement = shape.cloneNode(true) as Element
      replacement.removeAttribute("class")
      shape.replaceWith(replacement)
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 73}))
    }
    await mutationsDelivered()
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(shape.getAttribute("points")).toEqual(raw.map(point => point.join(",")).join(" "))
  })

  it.each([
    {handle: "move", start: [800, 450], moves: [[810, 470], [830, 490]]},
    {handle: "resize-se", start: [920, 570], moves: [[940, 590], [960, 610]]},
    {handle: "rotate", start: [800, 306], moves: [[944, 450], [800, 594]]},
  ])("keeps an SVG $handle gesture separate from adjacent edits in undo and redo", ({handle, start, moves}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    clickShape(rectangle)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    rectangle.setAttribute("data-before", "keep")
    const before = editor.toHTML(true)
    const control = handle === "move" ? rectangle
      : editor.appendix.querySelector(`[data-graphic-handle="${handle}"]`)!
    control.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, composed: true, button: 0, clientX: start[0], clientY: start[1],
    }))
    for(const [clientX, clientY] of moves) {
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX, clientY}))
      editor.doc.syncFromDOM()
      expect(editor.toHTML(true)).toBe(before)
    }
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    const after = editor.toHTML(true)
    expect(after).not.toBe(before)
    rectangle.setAttribute("data-after", "later")
    editor.doc.syncFromDOM()

    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(after)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.undo()
    expect(rectangle).not.toHaveAttribute("data-before")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
    editor.doc.redo()
    expect(rectangle).toHaveAttribute("data-after", "later")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.doc.body.toString()).not.toContain("◆")
  })

  it.each([
    {label: "snaps to 5° when Snap is on", snap: true, altKey: false, expected: 15},
    {label: "does not snap when Snap is off", snap: false, altKey: false, expected: 13},
    {label: "temporarily bypasses Snap with Alt", snap: true, altKey: true, expected: 13},
  ])("$label while rotating one shape", ({snap, altKey, expected}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    if(!snap) editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    clickShape(rectangle)

    const center = {x: 800, y: 450}
    const radius = 144
    const radians = (-90 + 13) * Math.PI / 180
    const rotate = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="rotate"]')!
    rotate.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: center.x,
      clientY: center.y - radius,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: center.x + Math.cos(radians) * radius,
      clientY: center.y + Math.sin(radians) * radius,
      altKey,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("transform", `rotate(${expected} 800 450)`)
  })

  it.each(["pointerup", "pointercancel", "lostpointercapture"].flatMap(outcome =>
    [false, true].map(rootOmitsViewport => ({outcome, rootOmitsViewport})),
  ))("maps rotation previews through the graphic viewport (root omits viewport: $rootOmitsViewport) and cleans up on $outcome", async ({outcome, rootOmitsViewport}) => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const rectangle = graphic.querySelector("rect")!
    const local = new DOMMatrix().scale(.5)
    const viewport = new DOMMatrix().translate(17, -11).scale(1.4)
    let outer = new DOMMatrix().translate(300, 120).rotate(30).scale(1.1, .9)
    Object.defineProperties(graphic, {
      getCTM: {value: () => local},
      getScreenCTM: {value: () => outer.multiply(viewport).multiply(local)},
      clientWidth: {value: 800},
      clientHeight: {value: 450},
      currentScale: {value: 1.4},
      currentTranslate: {value: {x: 17, y: -11}},
    })
    clickShape(rectangle)
    await mutationsDelivered()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    const screen = graphic.getScreenCTM()!
    const start = screen.transformPoint({x: 800, y: 306})
    const end = screen.transformPoint({x: 944, y: 450})
    const rotate = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="rotate"]')!
    rotate.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, composed: true, button: 0, clientX: start.x, clientY: start.y,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true, buttons: 1, clientX: end.x, clientY: end.y,
    }))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const preview = editor.appendix.querySelector<SVGSVGElement>(".◆graphic-preview")!
    const previewLocal = viewport.multiply(local)
    Object.defineProperties(preview, {
      getCTM: {value: () => rootOmitsViewport ? new DOMMatrix() : previewLocal},
      getScreenCTM: {value: () => DOMMatrix.fromMatrix(
        preview.style.transform ? new DOMMatrix(preview.style.transform) : new DOMMatrix(),
      ).multiply(previewLocal)},
    })
    const createElementNS = document.createElementNS.bind(document)
    const measurements: SVGGElement[] = []
    const create = vi.spyOn(document, "createElementNS").mockImplementation((namespace, name, options) => {
      const element = createElementNS(namespace, name, options)
      if(namespace === "http://www.w3.org/2000/svg" && name === "g") {
        Object.defineProperty(element, "getCTM", {value: () => previewLocal})
        measurements.push(element as SVGGElement)
      }
      return element
    })
    onTestFinished(() => create.mockRestore())
    editor.features.graphic.refresh()
    expect(measurements.length).toBeGreaterThan(0)
    expect(measurements.every(element => !element.isConnected)).toBe(true)
    expect(preview.querySelector("rect")).toHaveAttribute("transform", "rotate(90 800 450)")
    expect(preview.style.width).toBe("800px")
    expect(preview.style.height).toBe("450px")
    const expectTransform = () => {
      const matrix = new DOMMatrix(preview.style.transform)
      for(const key of ["a", "b", "c", "d", "e", "f"] as const) expect(matrix[key]).toBeCloseTo(outer[key], 4)
    }
    expectTransform()
    outer = new DOMMatrix().translate(40, 60).multiply(outer)
    document.dispatchEvent(new Event("scroll"))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expectTransform()
    editor.doc.syncFromDOM()
    expect(editor.toHTML(true)).toBe(before)
    document.dispatchEvent(new PointerEvent(outcome, {bubbles: true, button: 0}))
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(presentationStateElements(document, "graphic-preview-source")).toHaveLength(0)
    expect((presentationStateElements(document, "graphic-manipulating")[0] ?? null)).toBeNull()
    expect(editor.doc.body.toString()).not.toContain("◆")
    if(outcome !== "pointerup") expect(editor.toHTML(true)).toBe(before)
    else {
      expect(rectangle).toHaveAttribute("transform", "rotate(90 800 450)")
      await mutationsDelivered()
      const after = editor.toHTML(true)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(before)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(after)
    }
  })

  it("resizes a rotated shape in its local axes", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "90"})
    rectangle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    const outline = editor.appendix.querySelector<SVGPolygonElement>(".◆graphic-selection-outline")!
    const fixedNorthwest = outline.getAttribute("points")!.split(" ")[0]
    const southeast = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-se"]')!
    southeast.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 710,
      clientY: 630,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 660,
      clientY: 680,
      altKey: true,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "615")
    expect(rectangle).toHaveAttribute("y", "375")
    expect(rectangle).toHaveAttribute("width", "350")
    expect(rectangle).toHaveAttribute("height", "260")
    expect(rectangle.getAttribute("transform")).toMatch(/^rotate\(90 /)
    expect(outline.getAttribute("points")!.split(" ")[0]).toBe(fixedNorthwest)
  })

  it("keeps the opposite edge fixed while resizing a rotated shape", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "90"})

    const west = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-w"]')!
    const east = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-e"]')!
    const fixedEast = {left: east.style.left, top: east.style.top}
    west.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 800,
      clientY: 270,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 800,
      clientY: 220,
      altKey: true,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "625")
    expect(rectangle).toHaveAttribute("y", "275")
    expect(rectangle).toHaveAttribute("width", "350")
    expect(rectangle).toHaveAttribute("height", "240")
    expect({left: east.style.left, top: east.style.top}).toEqual(fixedEast)
  })

  it("switches a crossed corner and snaps its new moving edges on release before the preview frame", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    const northwest = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-nw"]')!
    const southeast = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-se"]')!
    const originalWidth = rectangle.getAttribute("width")

    northwest.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 620,
      clientY: 360,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 1053,
      clientY: 597,
    }))
    expect(rectangle.getAttribute("width")).toBe(originalWidth)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "920")
    expect(rectangle).toHaveAttribute("y", "570")
    expect(rectangle).toHaveAttribute("width", "136")
    expect(rectangle).toHaveAttribute("height", "30")
    expect({left: northwest.style.left, top: northwest.style.top}).toEqual({left: "920px", top: "570px"})
    expect({left: southeast.style.left, top: southeast.style.top}).toEqual({left: "1056px", top: "600px"})
  })

  it("switches crossed corners around the fixed anchor of a rotated shape", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "90"})
    const outline = editor.appendix.querySelector<SVGPolygonElement>(".◆graphic-selection-outline")!
    const fixedSoutheast = outline.getAttribute("points")!.split(" ")[2]
    const northwest = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-nw"]')!

    northwest.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 890,
      clientY: 270,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 660,
      clientY: 680,
      altKey: true,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "615")
    expect(rectangle).toHaveAttribute("y", "615")
    expect(rectangle).toHaveAttribute("width", "110")
    expect(rectangle).toHaveAttribute("height", "20")
    const corners = outline.getAttribute("points")!.split(" ")
    expect(corners[0]).toBe(fixedSoutheast)
    expect(corners[2]).toBe("660,680")
  })

  it("shows endpoint and vertex affordances for lines and polygons", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "line"})
    let graphic = document.querySelector("svg")!
    graphic.querySelector("line")!.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    let overlay = editor.appendix.querySelector<HTMLElement>(".◆graphic-overlay")!
    expect(overlay.querySelector('[data-graphic-handle="line-start"]')).not.toBeNull()
    expect(overlay.querySelector('[data-graphic-handle="line-end"]')).not.toBeNull()

    editor.features.selection.captureElement(graphic)
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "polygon"})
    overlay = editor.appendix.querySelector<HTMLElement>(".◆graphic-overlay")!
    expect(overlay.querySelectorAll('[data-graphic-handle^="vertex-"]')).toHaveLength(5)
  })

  it("keeps a mirrored text box anchored over repeated resize frames", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "text-box"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "Wrapped label"})
    const shape = editor.features.graphic.selectedShape!
    const geometry = shape.querySelector("path")!
    writeGraphicPreset(geometry, readGraphicPreset(geometry)!, {x: 100, y: 100, width: 200, height: 80})
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.refresh()
    const initial = readGraphicPreset(geometry)!.bounds
    const fixed = initial.x + initial.width, centerY = initial.y + initial.height / 2
    const west = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="resize-w"]')!
    west.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 179, clientX: initial.x, clientY: centerY}))
    for(const width of [100, 150, 100]) {
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 179, clientX: fixed + width, clientY: centerY}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const preview = editor.appendix.querySelector(".◆graphic-preview path")!
      const bounds = readGraphicPreset(preview)!.bounds
      expect(bounds.x + bounds.width / 2).toBeCloseTo(fixed + width / 2)
    }
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 179}))
    const committed = readGraphicPreset(geometry)!.bounds
    expect(committed.x + committed.width / 2).toBeCloseTo(fixed + 50)
    expect(shape.querySelector("text")).toHaveTextContent("Wrapped label")
  })

  it("retains a reflected polygon arrow's controls when its dimensions and arrowhead are edited", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "arrow"})
    const arrow = document.querySelector("polygon")!
    arrow.setAttribute("points", "100,130 160,130 160,100 200,150 160,200 160,170 100,170")
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    clickShape(arrow)
    const east = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="resize-e"]')!
    east.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 180, clientX: 200, clientY: 150}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 180, clientX: 50, clientY: 150}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 180}))
    expect(editor.appendix.querySelectorAll('[data-graphic-handle^="arrow-"]')).toHaveLength(3)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "head-size", value: "60"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "80"})
    const points = arrow.getAttribute("points")!.split(" ").map(point => point.split(",").map(Number))
    expect(points[3][0]).toBe(50)
    expect(points[0][0]).toBe(130)
    expect(editor.features.graphic.getState()?.parameters?.["head-size"]).toBe("60")
    const start = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="arrow-head-start"]')!
    start.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 181, clientX: points[1][0], clientY: 150}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 181, clientX: 90, clientY: 150}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 181}))
    expect(editor.features.graphic.getState()?.parameters?.["head-size"]).toBe("50")
  })

  it("mirrors image content across crossed edges and retains its reflection when moving and rotating", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<image x="100" y="80" width="100" height="60" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22/%3E"/>'
    const image = graphic.querySelector("image")!
    const href = image.getAttribute("href")
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    clickShape(image)
    const handle = editor.appendix.querySelector<HTMLElement>('[data-graphic-handle="resize-se"]')!
    handle.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, pointerId: 181, clientX: 200, clientY: 140}))
    for(const [x, y] of [[50, 30], [40, 20]]) {
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 181, clientX: x, clientY: y}))
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
      const preview = editor.appendix.querySelector(".◆graphic-preview image")!
      expect(preview.getAttribute("transform")).toBe(`matrix(-1 0 0 -1 ${x + 100} ${y + 80})`)
      expect(image.getAttribute("transform")).toBeNull()
    }
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 181}))
    expect(image).toHaveAttribute("x", "40")
    expect(image).toHaveAttribute("y", "20")
    expect(image).toHaveAttribute("width", "60")
    expect(image).toHaveAttribute("height", "60")
    expect(image).toHaveAttribute("transform", "matrix(-1 0 0 -1 140 100)")
    image.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, pointerId: 182, clientX: 50, clientY: 30}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, pointerId: 182, clientX: 70, clientY: 40}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 182}))
    expect(image).toHaveAttribute("transform", "matrix(-1 0 0 -1 180 120)")
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "30"})
    expect(image).toHaveAttribute("transform", "rotate(30 90 60) matrix(-1 0 0 -1 180 120)")
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "120"})
    expect(image).toHaveAttribute("transform", "rotate(30 120 60) matrix(-1 0 0 -1 240 120)")
    expect(image.getAttribute("href")).toBe(href)
  })

  it("moves a horizontal line without changing its endpoints' axis", () => {
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "snap"})
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "line"})
    const graphic = document.querySelector("svg")!
    const line = graphic.querySelector("line")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })

    line.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, clientX: 350, clientY: 450}))
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: 400, clientY: 475}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(line).toHaveAttribute("x1", "690")
    expect(line).toHaveAttribute("x2", "1010")
    expect(line).toHaveAttribute("y1", "475")
    expect(line).toHaveAttribute("y2", "475")
  })

  it("does not move a selected shape until the drag threshold is crossed", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const rectangle = document.querySelector("rect")!

    rectangle.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 620,
      clientY: 360,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 622,
      clientY: 361,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(rectangle).toHaveAttribute("x", "680")
    expect(rectangle).toHaveAttribute("y", "330")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
  })

  it("adds and removes shapes from a shared selection with Shift-click", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})
    const rectangle = graphic.querySelector("rect")!
    const ellipse = graphic.querySelector("ellipse")!

    clickShape(rectangle)
    clickShape(ellipse, true)

    expect(editor.features.graphic.selectedShapes).toEqual([rectangle, ellipse])
    expect(hasPresentationState(rectangle, "graphic-shape-selected")).toBe(true)
    expect(hasPresentationState(ellipse, "graphic-shape-selected")).toBe(true)
    expect(editor.features.graphic.getState()).toMatchObject({
      active: true,
      capture: true,
      selectionCount: 2,
      parameters: {fill: "#ffffff"},
    })
    expect(editor.features.graphic.getState()).not.toHaveProperty("shape")
    expect(editor.appendix.querySelectorAll(".◆graphic-individual-outline")).toHaveLength(2)

    clickShape(ellipse, true)

    expect(editor.features.graphic.selectedShapes).toEqual([rectangle])
    expect(hasPresentationState(ellipse, "graphic-shape-selected")).toBe(false)
    expect(editor.features.graphic.getState()).toMatchObject({selectionCount: 1, shape: "rectangle"})
  })

  it("marquee-selects intersecting shapes and keeps the marquee in the appendix", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    for(let index = 0; index < 3; index++) {
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    }
    const rectangles = Array.from(graphic.querySelectorAll("rect"))
    ;[[100, 100], [300, 150], [700, 500]].forEach(([x, y], index) => {
      rectangles[index].setAttribute("x", String(x))
      rectangles[index].setAttribute("y", String(y))
      rectangles[index].setAttribute("width", "100")
      rectangles[index].setAttribute("height", "100")
    })

    graphic.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 50,
      clientY: 50,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 450,
      clientY: 350,
    }))

    expect(editor.features.graphic.selectedShapes).toEqual(rectangles.slice(0, 2))
    const marquee = editor.appendix.querySelector<SVGRectElement>(".◆graphic-marquee")!
    expect(marquee).not.toHaveAttribute("hidden")
    expect(marquee).not.toHaveAttribute("display")
    expect(marquee).toHaveAttribute("x", "50")
    expect(editor.appendix.querySelector(".◆graphic-selection-outline")).toHaveStyle({display: "none"})
    expect(editor.appendix.querySelectorAll(".◆graphic-handle:not([hidden])")).toHaveLength(0)
    expect(document.body.querySelector(".◆graphic-marquee")).toBeNull()

    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(marquee).toHaveAttribute("hidden")
    expect(marquee).toHaveAttribute("display", "none")
    expect(editor.appendix.querySelector(".◆graphic-selection-outline")).not.toHaveStyle({display: "none"})
    expect(editor.appendix.querySelectorAll(".◆graphic-handle:not([hidden])")).toHaveLength(9)
    expect(editor.features.graphic.getState()).toMatchObject({selectionCount: 2})
    expect(editor.toHTML(true)).not.toContain("◆graphic-marquee")
  })

  it.each(["rectangle", "rounded-rectangle", "square-rectangle", "line", "bezier"] as const)("restores normal %s POIs when a marquee selects only that shape", type => {
    editor.features.graphic.actions.insertGraphic({type:"insertGraphic"})
    const graphic=document.querySelector("svg")!
    Object.defineProperty(graphic,"getScreenCTM",{value:()=>({a:1,b:0,c:0,d:1,e:0,f:0})})
    editor.features.graphic.actions.addGraphicShape({type:"addGraphicShape",shape:type})
    for(const [name,value] of [["x","100"],["y","100"],["width","200"],["height","120"]]) {
      editor.features.graphic.actions.setGraphicParameter({type:"setGraphicParameter",name,value})
    }
    const shape=editor.features.graphic.selectedShape!
    const controls=()=>[...editor.appendix.querySelectorAll<HTMLElement>(".◆graphic-specific-handles .◆graphic-handle")]
    graphic.prepend(document.createComment("preserve authored sibling"))
    const original=editor.toHTML(true)
    const initial=controls().map(handle=>({name:handle.dataset.graphicHandle,left:handle.style.left,top:handle.style.top}))
    expect(initial.length).toBeGreaterThan(0)
    document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))
    expect(editor.features.graphic.selectedShapes).toHaveLength(0)
    const pointer={bubbles:true,button:0,pointerId:46}
    graphic.dispatchEvent(new PointerEvent("pointerdown",{...pointer,clientX:50,clientY:50}))
    document.dispatchEvent(new PointerEvent("pointermove",{...pointer,buttons:1,clientX:350,clientY:250}))
    expect(controls().every(handle=>handle.hidden)).toBe(true)
    document.dispatchEvent(new PointerEvent("pointerup",pointer))
    expect(editor.features.graphic.selectedShape).toBe(shape)
    expect(editor.features.graphic.selectedShapes).toEqual([shape])
    expect(controls().every(handle=>!handle.hidden)).toBe(true)
    expect(controls().map(handle=>({name:handle.dataset.graphicHandle,left:handle.style.left,top:handle.style.top}))).toEqual(initial)
    expect(editor.features.graphic.textEditingRange).toBeNull()
    expect(editor.appendix.querySelector('[part="graphic-text-caret"]')).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.toHTML(true)).toBe(original)
  })

  it.each(["commit", "cancel"])("hides connection ports throughout a marquee and restores them on %s", outcome => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const rectangle = graphic.querySelector("rect")!
    rectangle.setAttribute("x", "100")
    rectangle.setAttribute("y", "100")
    rectangle.setAttribute("width", "100")
    rectangle.setAttribute("height", "100")
    clickShape(rectangle)
    expect(editor.appendix.querySelectorAll("[data-graphic-port]")).toHaveLength(4)
    expect(editor.appendix.querySelector('[data-graphic-handle="roundness"]')).not.toHaveAttribute("hidden")

    const pointer = {bubbles: true, button: 0, pointerId: 42, shiftKey: outcome === "cancel"}
    graphic.dispatchEvent(new PointerEvent("pointerdown", {...pointer, clientX: 50, clientY: 50}))
    for(const [x, y] of [[70, 70], [250, 250], [70, 70], [250, 250]]) {
      document.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 1, clientX: x, clientY: y}))
      expect(editor.appendix.querySelector(".◆graphic-marquee")).not.toHaveAttribute("hidden")
      expect(editor.appendix.querySelectorAll("[data-graphic-port]")).toHaveLength(0)
    }
    if(outcome === "cancel") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    else document.dispatchEvent(new PointerEvent("pointerup", {...pointer, clientX: 250, clientY: 250}))

    expect(editor.features.graphic.selectedShapes).toEqual([rectangle])
    expect(editor.appendix.querySelector(".◆graphic-marquee")).toHaveAttribute("hidden")
    expect(editor.appendix.querySelectorAll("[data-graphic-port]")).toHaveLength(4)
    expect(editor.appendix.querySelector('[data-graphic-handle="roundness"]')).not.toHaveAttribute("hidden")
    expect(document.body.querySelector("[data-graphic-port]")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("data-graphic-port")
  })

  it("restores the base selection when an additive marquee is cancelled", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    for(let index = 0; index < 3; index++) {
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    }
    const rectangles = Array.from(graphic.querySelectorAll("rect"))
    ;[[100, 100], [300, 100], [700, 500]].forEach(([x, y], index) => {
      rectangles[index].setAttribute("x", String(x))
      rectangles[index].setAttribute("y", String(y))
      rectangles[index].setAttribute("width", "100")
      rectangles[index].setAttribute("height", "100")
    })
    clickShape(rectangles[2])

    graphic.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerId: 4,
      shiftKey: true,
      clientX: 50,
      clientY: 50,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      pointerId: 4,
      shiftKey: true,
      clientX: 500,
      clientY: 300,
    }))
    expect(editor.features.graphic.selectedShapes).toHaveLength(3)
    expect(editor.features.graphic.selectedShapes).toEqual(expect.arrayContaining(rectangles))

    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))

    expect(editor.features.graphic.selectedShapes).toEqual([rectangles[2]])
    expect(editor.appendix.querySelector(".◆graphic-marquee")).toHaveAttribute("hidden")
    expect(editor.features.graphic.getState()).toMatchObject({selectionCount: 1})
  })

  it("moves a multi-selection through one preview and one undo step", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    let graphicRect = new DOMRect(0, 0, 1600, 900)
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => graphicRect,
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const [first, second] = Array.from(graphic.querySelectorAll("rect"))
    first.setAttribute("x", "100")
    first.setAttribute("y", "100")
    first.setAttribute("width", "100")
    first.setAttribute("height", "100")
    second.setAttribute("x", "300")
    second.setAttribute("y", "100")
    second.setAttribute("width", "100")
    second.setAttribute("height", "100")
    await mutationsDelivered()
    clickShape(first)
    clickShape(second, true)

    first.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 150,
      clientY: 125,
      altKey: true,
    }))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

    expect(first).toHaveAttribute("x", "100")
    expect(second).toHaveAttribute("x", "300")
    expect(hasPresentationState(first, "graphic-preview-source")).toBe(true)
    expect(hasPresentationState(second, "graphic-preview-source")).toBe(true)
    const preview = editor.appendix.querySelector<SVGSVGElement>(".◆graphic-preview")!
    expect(Array.from(preview.querySelectorAll("rect"), shape => [shape.getAttribute("x"), shape.getAttribute("y")])).toEqual([
      ["150", "125"], ["350", "125"],
    ])

    graphicRect = new DOMRect(40, 60, 1600, 900)
    document.dispatchEvent(new Event("scroll"))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(preview.style.left).toBe("40px")
    expect(preview.style.top).toBe("60px")

    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(first).toHaveAttribute("x", "150")
    expect(second).toHaveAttribute("x", "350")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(Array.from(graphic.querySelectorAll("rect"), shape => shape.getAttribute("x"))).toEqual(["100", "300"])
  })

  it("resizes and rotates a multi-selection around its shared frame", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const [first, second] = Array.from(graphic.querySelectorAll("rect"))
    ;[first, second].forEach((shape, index) => {
      shape.setAttribute("x", String(100 + index * 200))
      shape.setAttribute("y", "100")
      shape.setAttribute("width", "100")
      shape.setAttribute("height", "100")
    })
    clickShape(first)
    clickShape(second, true)

    const southeast = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="resize-se"]')!
    southeast.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 400,
      clientY: 200,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 700,
      clientY: 300,
      altKey: true,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect([first.getAttribute("x"), first.getAttribute("width")]).toEqual(["100", "200"])
    expect([second.getAttribute("x"), second.getAttribute("width")]).toEqual(["500", "200"])

    // Restore a simple horizontal frame so the group rotation has exact centers.
    ;[first, second].forEach((shape, index) => {
      shape.setAttribute("x", String(100 + index * 200))
      shape.setAttribute("y", "100")
      shape.setAttribute("width", "100")
      shape.setAttribute("height", "100")
    })
    editor.features.graphic.refresh()
    const rotate = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="rotate"]')!
    rotate.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: 250,
      clientY: 50,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 350,
      clientY: 150,
      shiftKey: true,
      altKey: true,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect([first.getAttribute("x"), first.getAttribute("y")]).toEqual(["200", "0"])
    expect([second.getAttribute("x"), second.getAttribute("y")]).toEqual(["200", "200"])
    expect(first.getAttribute("transform")).toMatch(/^rotate\(90 /)
    expect(second.getAttribute("transform")).toMatch(/^rotate\(90 /)
  })

  it("snaps a multi-selection rotation to 5°", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const [first, second] = Array.from(graphic.querySelectorAll("rect"))
    ;[first, second].forEach((shape, index) => {
      shape.setAttribute("x", String(100 + index * 200))
      shape.setAttribute("y", "100")
      shape.setAttribute("width", "100")
      shape.setAttribute("height", "100")
    })
    clickShape(first)
    clickShape(second, true)

    const center = {x: 250, y: 150}
    const radius = 100
    const radians = (-90 + 13) * Math.PI / 180
    const rotate = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="rotate"]')!
    rotate.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      clientX: center.x,
      clientY: center.y - radius,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: center.x + Math.cos(radians) * radius,
      clientY: center.y + Math.sin(radians) * radius,
    }))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(first.getAttribute("transform")).toMatch(/^rotate\(15 /)
    expect(second.getAttribute("transform")).toMatch(/^rotate\(15 /)
  })

  it("aligns, distributes, and reorders selected shapes as grouped commands", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    for(let index = 0; index < 3; index++) {
      editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    }
    const rectangles = Array.from(graphic.querySelectorAll("rect"))
    ;[[0, 60], [300, 10], [900, 110]].forEach(([x, y], index) => {
      rectangles[index].setAttribute("x", String(x))
      rectangles[index].setAttribute("y", String(y))
      rectangles[index].setAttribute("width", "100")
      rectangles[index].setAttribute("height", "100")
    })
    clickShape(rectangles[0])
    clickShape(rectangles[1], true)
    clickShape(rectangles[2], true)

    editor.features.graphic.actions.arrangeGraphicShapes({type: "arrangeGraphicShapes", operation: "align-top"})
    expect(rectangles.map(shape => shape.getAttribute("y"))).toEqual(["10", "10", "10"])

    editor.features.graphic.actions.arrangeGraphicShapes({type: "arrangeGraphicShapes", operation: "distribute-horizontal"})
    expect(rectangles.map(shape => shape.getAttribute("x"))).toEqual(["0", "450", "900"])

    clickShape(rectangles[2], true)
    editor.features.graphic.actions.arrangeGraphicShapes({type: "arrangeGraphicShapes", operation: "bring-front"})
    expect(Array.from(graphic.querySelectorAll("rect"))).toEqual([rectangles[2], rectangles[0], rectangles[1]])
    expect(editor.toHTML(true)).not.toContain("◆graphic-shape-selected")
  })

  it("snaps a preview to sibling alignment and commits once on release", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const [moving, target] = Array.from(graphic.querySelectorAll("rect"))
    moving.setAttribute("x", "100")
    moving.setAttribute("y", "100")
    moving.setAttribute("width", "200")
    moving.setAttribute("height", "100")
    target.setAttribute("x", "500")
    target.setAttribute("y", "300")
    target.setAttribute("width", "200")
    target.setAttribute("height", "100")

    moving.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    }))
    expect(moving.isConnected).toBe(true)
    expect(editor.features.graphic.selectedShapes).toEqual([moving])
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 497,
      clientY: 100,
    }))

    expect(moving).toHaveAttribute("x", "100")
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const preview = editor.appendix.querySelector<SVGSVGElement>(".◆graphic-preview")!
    expect(preview.querySelector("rect")).toHaveAttribute("x", "500")
    const guide = editor.appendix.querySelector<SVGLineElement>('.◆graphic-guide[data-axis="x"]')!
    expect(guide).not.toHaveAttribute("hidden")
    expect(guide).not.toHaveAttribute("display")
    expect(guide.dataset.kind).toBe("object")
    expect(guide.getAttribute("part")).toContain("graphic-guide-object")

    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "guides"})
    expect(guide).toHaveAttribute("hidden")
    expect(guide).toHaveAttribute("display", "none")
    expect(editor.features.graphic.getState()?.options?.guides).toBe(false)

    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(moving).toHaveAttribute("x", "500")
    expect(editor.appendix.querySelector(".◆graphic-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("draws and reconnects an orthogonal connector through appendix connection ports", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const [first, second] = Array.from(graphic.querySelectorAll("rect"))
    ;[
      [first, 100, 100],
      [second, 500, 300],
    ].forEach(([shape, x, y]) => {
      ;(shape as SVGRectElement).setAttribute("x", String(x))
      ;(shape as SVGRectElement).setAttribute("y", String(y))
      ;(shape as SVGRectElement).setAttribute("width", "100")
      ;(shape as SVGRectElement).setAttribute("height", "100")
    })
    clickShape(first)

    const ports = editor.appendix.querySelectorAll<HTMLButtonElement>("[data-graphic-port]")
    expect(ports).toHaveLength(4)
    const east = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-port="e"]')!
    east.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      pointerId: 3,
      clientX: 214,
      clientY: 150,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      pointerId: 3,
      clientX: 500,
      clientY: 350,
    }))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

    expect(graphic.querySelector("polyline")).toBeNull()
    expect(editor.appendix.querySelector(".◆graphic-preview polyline")).toHaveAttribute(
      "points",
      "200,150 350,150 350,350 500,350",
    )
    expect(editor.appendix.querySelector(".◆graphic-port-target")).toHaveAttribute("cx", "500")
    expect(editor.appendix.querySelector(".◆graphic-port-target")).toHaveAttribute("cy", "350")

    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 3}))

    const connector = graphic.querySelector("polyline")!
    expect(connector).toHaveAttribute("points", "200,150 350,150 350,350 500,350")
    expect(editor.features.graphic.getState()).toMatchObject({shape: "connector", selectionCount: 1})
    expect(editor.appendix.querySelectorAll("[data-graphic-port]")).toHaveLength(0)
    const end = editor.appendix.querySelector<HTMLButtonElement>('[data-graphic-handle="connector-end"]')!
    end.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      composed: true,
      button: 0,
      pointerId: 4,
      clientX: 500,
      clientY: 350,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      pointerId: 4,
      clientX: 550,
      clientY: 300,
    }))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 4}))

    expect(connector).toHaveAttribute("points", "200,150 375,150 375,300 550,300")
    expect(editor.toHTML(true)).not.toContain("data-graphic")
  })

  it.each(["connector", "line-start-arrow", "line-end-arrow", "line-both-arrows"] as const)("keeps inferred %s endpoints attached while shapes move and resize", type => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: type})
    const [first, second] = Array.from(graphic.querySelectorAll("rect"))
    const connector = graphic.querySelector("polyline")!
    const arrows = [connector.getAttribute("marker-start"), connector.getAttribute("marker-end")]
    first.setAttribute("x", "100")
    first.setAttribute("y", "100")
    first.setAttribute("width", "100")
    first.setAttribute("height", "100")
    second.setAttribute("x", "500")
    second.setAttribute("y", "300")
    second.setAttribute("width", "100")
    second.setAttribute("height", "100")
    connector.setAttribute("points", "200,150 350,150 350,350 500,350")

    clickShape(first)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "label", value: "Source"})
    const labeledSource = first.parentElement as unknown as SVGGElement
    expect(labeledSource.localName).toBe("g")
    expect(editor.features.graphic.selectedShape).toBe(labeledSource)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: "150"})
    expect(connector).toHaveAttribute("points", "250,150 375,150 375,350 500,350")
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "90"})
    expect(connector).toHaveAttribute("points", "200,200 350,200 350,350 500,350")
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "rotation", value: "0"})
    expect(connector).toHaveAttribute("points", "250,150 375,150 375,350 500,350")

    clickShape(second)
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "width", value: "200"})
    expect(connector).toHaveAttribute("points", "250,150 375,150 375,350 500,350")
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: "600"})
    expect(connector).toHaveAttribute("points", "250,150 425,150 425,350 600,350")
    expect([connector.getAttribute("marker-start"), connector.getAttribute("marker-end")]).toEqual(arrows)
  })

  it("previews and commits attached connectors with a shape in one undo step", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 1600, 900),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "connector"})
    const [first, second] = Array.from(graphic.querySelectorAll("rect"))
    const connector = graphic.querySelector("polyline")!
    ;[
      [first, 100, 100],
      [second, 500, 300],
    ].forEach(([shape, x, y]) => {
      ;(shape as SVGRectElement).setAttribute("x", String(x))
      ;(shape as SVGRectElement).setAttribute("y", String(y))
      ;(shape as SVGRectElement).setAttribute("width", "100")
      ;(shape as SVGRectElement).setAttribute("height", "100")
    })
    connector.setAttribute("points", "200,150 350,150 350,350 500,350")
    await mutationsDelivered()
    clickShape(first)

    first.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      clientX: 100,
      clientY: 100,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      clientX: 150,
      clientY: 100,
      altKey: true,
    }))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

    expect(first).toHaveAttribute("x", "100")
    expect(connector).toHaveAttribute("points", "200,150 350,150 350,350 500,350")
    expect(hasPresentationState(connector, "graphic-preview-source")).toBe(true)
    expect(editor.appendix.querySelector(".◆graphic-preview polyline")).toHaveAttribute(
      "points",
      "250,150 375,150 375,350 500,350",
    )

    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    expect(first).toHaveAttribute("x", "150")
    expect(connector).toHaveAttribute("points", "250,150 375,150 375,350 500,350")
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(first).toHaveAttribute("x", "100")
    expect(connector).toHaveAttribute("points", "200,150 350,150 350,350 500,350")
  })

  it.each(["keyboard", "command"])("removes connectors attached to a shape deleted by %s", async method => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "connector"})
    const rectangle = graphic.querySelector("rect")!
    const connector = graphic.querySelector("polyline")!
    rectangle.setAttribute("x", "100")
    rectangle.setAttribute("y", "100")
    rectangle.setAttribute("width", "100")
    rectangle.setAttribute("height", "100")
    connector.setAttribute("points", "200,150 300,150")
    clickShape(rectangle)
    await mutationsDelivered()
    expect(editor.features.graphic.getState()?.canDeleteSelection).toBe(true)

    if(method === "keyboard") {
      const deletion = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: "Delete"})
      document.dispatchEvent(deletion)
      expect(deletion.defaultPrevented).toBe(true)
    }
    else {
      expect(editor.features.graphic.actions.deleteGraphicShapes({type: "deleteGraphicShapes"})).toBe(true)
    }
    await mutationsDelivered()

    expect(graphic.isConnected).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(rectangle.isConnected).toBe(false)
    expect(connector.isConnected).toBe(false)
    expect(document.querySelector("rect")).toBeNull()
    expect(document.querySelector("polyline")).toBeNull()
    expect(editor.features.graphic.getState()?.canDeleteSelection).toBeUndefined()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("rect")).not.toBeNull()
    expect(graphic.querySelector("polyline")).not.toBeNull()
  })

  it("deletes multiple selected shapes through the command and restores them in one undo", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})
    clickShape(graphic.querySelector("rect")!, true)
    expect(editor.features.graphic.getState()).toMatchObject({selectionCount: 2, canDeleteSelection: true})
    await mutationsDelivered()

    expect(editor.features.graphic.actions.deleteGraphicShapes({type: "deleteGraphicShapes"})).toBe(true)
    expect(graphicShapeRoots(graphic)).toHaveLength(0)
    await mutationsDelivered()

    editor.features.history.actions.undo({type: "undo"})
    expect(graphicShapeRoots(graphic)).toHaveLength(2)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphicShapeRoots(graphic)).toHaveLength(0)
  })

  it.each(["editing is locked", "the selected shape is replaced"])("rejects the delete command if %s", reason => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    const shape = editor.features.graphic.selectedShape!
    if(reason === "editing is locked") editor.lockEditing(editor, {keepEditingMode: true})
    else shape.replaceWith(shape.cloneNode(true))

    expect(editor.features.graphic.getState()?.canDeleteSelection).toBeUndefined()
    expect(editor.features.graphic.actions.deleteGraphicShapes({type: "deleteGraphicShapes"})).toBe(false)
    expect(graphicShapeRoots(graphic)).toHaveLength(1)
  })

  it.each([
    {source: '<line x1="20" y1="30" x2="90" y2="40"></line>', tag: "polyline", attribute: "points", geometry: "20,30 90,40", routing: "straight"},
    {source: '<path d="M 20 30 L 60 90 L 90 40"></path>', tag: "path", attribute: "d", geometry: "M 20 30 L 60 90 L 90 40", routing: "segmented"},
    {source: '<path d="M 20 30 C 35 5 55 75 60 90 C 65 105 85 65 90 40"></path>', tag: "path", attribute: "d", geometry: "M 20 30 C 35 5 55 75 60 90 C 65 105 85 65 90 40", routing: "curved"},
  ])("converts $routing geometry in place with native attributes and undo", async ({source, tag, attribute, geometry, routing}) => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = `<g><!-- Authored group -->${source}<title>Link</title></g>`
    const group = graphic.querySelector("g")!
    const original = group.firstElementChild!
    original.setAttribute("transform", "rotate(15 20 30)")
    original.setAttribute("aria-label", "Connection to the next step")
    original.setAttribute("stroke", "purple")
    original.setAttribute("fill", "none")
    original.append(document.createComment("Authored child"))
    const originalType = graphicShapeType(group)
    await mutationsDelivered()
    clickShape(original)
    expect(feature.getState()?.canConvertToConnector).toBe(true)

    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "convert-to-connector", value: "true"})

    const connector = group.firstElementChild!
    expect(feature.selectedShape).toBe(group)
    expect(feature.getState()).toMatchObject({shape: "connector", parameters: {routing}})
    expect(feature.getState()?.canConvertToConnector).toBeUndefined()
    expect(connector.localName).toBe(tag)
    expect(connector).toHaveAttribute(attribute, geometry)
    expect(connector).toHaveAttribute("transform", "rotate(15 20 30)")
    expect(connector).toHaveAttribute("aria-label", "Connection to the next step")
    expect(connector).toHaveAttribute("stroke", "purple")
    expect(connector.firstChild?.nodeValue).toBe("Authored child")
    expect(group.querySelector("title")?.textContent).toBe("Link")
    expect(editor.appendix.querySelector('[data-graphic-handle="connector-end"]')).not.toBeNull()
    const serialized = new DOMParser().parseFromString(await feature.actions.serializeGraphic({type: "serializeGraphic"}) ?? "", "image/svg+xml")
    expect(graphicShapeType(serialized.querySelector("g"))).toBe("connector")
    expect(editor.toHTML(true)).not.toContain("◆graphic-shape-selected")

    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphicShapeType(graphic.querySelector("g"))).toBe(originalType)
    editor.features.history.actions.redo({type: "redo"})
    expect(graphicShapeType(graphic.querySelector("g"))).toBe("connector")
  })

  it.each([
    "M 20 30 Q 20 30 45 30 L 70 30",
    "M 20 30 L 60 90 L 90 40 Z",
    "M 20 30 C 35 5 55 75 60 90 Z",
  ])("leaves freehand and closed paths ineligible for conversion (%s)", path => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = `<path fill="none" d="${path}"/>`
    const shape = graphic.querySelector("path")!
    clickShape(shape)
    expect(feature.selectedShape).toBe(shape)
    expect(feature.getState()?.canConvertToConnector).toBeUndefined()
    const original = shape.outerHTML
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "convert-to-connector", value: "true"})
    expect(shape.outerHTML).toBe(original)
  })

  it("edits curved connector tangents, snaps the end, and follows the attached shape", async () => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(0, 0, 1600, 900)})
    feature.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    const target = graphic.querySelector("rect")!
    for(const [name, value] of Object.entries({x: "500", y: "300", width: "100", height: "100"})) target.setAttribute(name, value)
    feature.actions.addGraphicShape({type: "addGraphicShape", shape: "curved-connector", paint: {fill: "red"}})
    const connector = graphic.querySelector("path")!
    expect(feature.getState()).toMatchObject({shape: "connector", parameters: {routing: "curved", fill: "none"}})
    connector.setAttribute("d", "M 200 150 C 300 150 400 350 470 350")
    clickShape(connector)
    const move = (handle: string, from: [number, number], to: [number, number], altKey = false) => {
      const button = editor.appendix.querySelector(`[data-graphic-handle="${handle}"]`)!
      button.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, button: 0, clientX: from[0], clientY: from[1]}))
      document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, buttons: 1, clientX: to[0], clientY: to[1], altKey}))
    }
    const release = () => document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
    move("path-point-1", [300, 150], [320, 180], true)
    release()
    expect(connector).toHaveAttribute("d", "M 200 150 C 320 180 400 350 470 350")
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-arrow", value: "true"})
    const marker = connector.getAttribute("marker-end")
    expect(marker).toMatch(/^url\(#graphic-arrow-\d+\)$/)
    move("connector-end", [470, 350], [496, 351])
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    const preview = editor.appendix.querySelector(".◆graphic-preview")!
    expect(preview.querySelector(".◆graphic-preview-arrowhead")?.getAttribute("transform")).toContain("translate(500 350) rotate(0)")
    expect(connector).toHaveAttribute("d", "M 200 150 C 320 180 400 350 470 350")
    release()
    expect(connector).toHaveAttribute("d", "M 200 150 C 320 180 430 350 500 350")
    expect(connector).toHaveAttribute("marker-end", marker)
    await mutationsDelivered()

    clickShape(target)
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: "550"})
    expect(connector).toHaveAttribute("d", "M 200 150 C 320 180 480 350 550 350")
    expect(connector).toHaveAttribute("marker-end", marker)
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(connector).toHaveAttribute("d", "M 200 150 C 320 180 430 350 500 350")
    expect(target).toHaveAttribute("x", "500")
  })

  it("switches connector routing and adds native SVG arrow markers", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "connector"})
    const graphic = document.querySelector("svg")!
    const connector = graphic.querySelector("polyline")!
    connector.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "routing", value: "straight"})
    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-arrow", value: "true"})

    expect(connector.getAttribute("points")!.trim().split(/\s+/)).toHaveLength(2)
    expect(connector.getAttribute("marker-end")).toMatch(/^url\(#graphic-arrow-\d+\)$/)
    expect(graphic.querySelector("defs marker path")).toHaveAttribute("d", "M 0 0 L 10 5 L 0 10 z")
    expect(graphic.querySelector("defs marker path")).toHaveAttribute("fill", "context-stroke")
    expect(editor.features.graphic.getState()).toMatchObject({
      shape: "connector",
      parameters: {routing: "straight", "start-arrow": "false", "end-arrow": "true"},
    })
    expect(editor.toHTML(true)).not.toContain("◆")

    editor.features.graphic.actions.setGraphicParameter({type: "setGraphicParameter", name: "end-arrow", value: "false"})
    expect(connector).not.toHaveAttribute("marker-end")
    expect(graphic.querySelector("defs")).toBeNull()
  })

  it("retains connector endpoints and arrow markers when changing to curved routing and back", () => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic", shape: "line-both-arrows"})
    const graphic = document.querySelector("svg")!
    const line = graphic.querySelector("polyline")!
    line.setAttribute("points", "100,100 300,220")
    const arrows = [line.getAttribute("marker-start"), line.getAttribute("marker-end")]
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "routing", value: "curved"})
    const curve = feature.selectedShape!
    expect(curve.localName).toBe("path")
    expect(curve).toHaveAttribute("d", "M 100 100 C 260 100 140 220 300 220")
    expect([curve.getAttribute("marker-start"), curve.getAttribute("marker-end")]).toEqual(arrows)
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "routing", value: "straight"})
    const straight = feature.selectedShape!
    expect(straight.localName).toBe("polyline")
    expect(straight).toHaveAttribute("points", "100,100 300,220")
    expect([straight.getAttribute("marker-start"), straight.getAttribute("marker-end")]).toEqual(arrows)
  })

  it("keeps a converted line attached at its transformed endpoint", () => {
    const feature = editor.features.graphic
    feature.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<rect x="150" y="350" width="100" height="100"/><line x1="200" y1="150" x2="400" y2="150" transform="rotate(90 200 150)"/>'
    clickShape(graphic.querySelector("line")!)
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "convert-to-connector", value: "true"})
    const connector = graphic.querySelector("polyline")!
    clickShape(graphic.querySelector("rect")!)
    feature.actions.setGraphicParameter({type: "setGraphicParameter", name: "x", value: "200"})
    expect(connector).toHaveAttribute("points", "200,150 400,100")
    expect(connector).toHaveAttribute("transform", "rotate(90 200 150)")
  })

  it("derives a layer list from live shape roots and safely manages each layer", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "ellipse"})
    const rectangle = graphic.querySelector("rect")!
    const ellipse = graphic.querySelector("ellipse")!
    await mutationsDelivered()

    expect(editor.features.graphic.getState()?.layers).toEqual([
      {index: 0, label: "Rectangle 1", type: "rectangle", selected: false, primary: false, visible: true, locked: false},
      {index: 1, label: "Ellipse 2", type: "ellipse", selected: true, primary: true, visible: true, locked: false},
    ])

    editor.features.graphic.actions.manageGraphicLayer({type: "manageGraphicLayer", operation: "toggle-lock", index: 1})
    expect(hasPresentationState(ellipse, "graphic-shape-locked")).toBe(true)
    expect(editor.features.graphic.selectedShapes).toHaveLength(0)
    expect(editor.features.graphic.getState()?.layers?.[1]).toMatchObject({locked: true, selected: false})
    expect(editor.toHTML(true)).not.toContain("graphic-shape-locked")

    editor.features.graphic.actions.manageGraphicLayer({type: "manageGraphicLayer", operation: "toggle-lock", index: 1})
    editor.features.graphic.actions.manageGraphicLayer({type: "manageGraphicLayer", operation: "select", index: 1})
    expect(editor.features.graphic.selectedShape).toBe(ellipse)

    editor.features.graphic.actions.manageGraphicLayer({type: "manageGraphicLayer", operation: "toggle-visibility", index: 0})
    expect(rectangle).toHaveAttribute("visibility", "hidden")
    expect(editor.features.graphic.getState()?.layers?.[0].visible).toBe(false)
    await mutationsDelivered()

    editor.features.graphic.actions.manageGraphicLayer({type: "manageGraphicLayer", operation: "send-back", index: 1})
    expect(graphicShapeRoots(graphic)).toEqual([ellipse, rectangle])
    expect(editor.features.graphic.getState()?.layers?.map(layer => layer.type)).toEqual(["ellipse", "rectangle"])
    expect(editor.toHTML(true)).toContain('visibility="hidden"')

    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphicShapeRoots(graphic).map(shape => shape.localName)).toEqual(["rect", "ellipse"])
    await mutationsDelivered()
    editor.features.history.actions.undo({type: "undo"})
    expect(graphic.querySelector("rect")).not.toHaveAttribute("visibility")
    editor.features.history.actions.redo({type: "redo"})
    await mutationsDelivered()
    editor.features.history.actions.redo({type: "redo"})
    await mutationsDelivered()
    expect(graphicShapeRoots(graphic).map(shape => shape.localName)).toEqual(["ellipse", "rect"])
    expect(graphic.querySelector("rect")).toHaveAttribute("visibility", "hidden")
  })

  it("zooms, fits, and pans a captured graphic without authoring viewport state", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    Object.defineProperty(graphic, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(100, 100, 800, 450),
    })
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))
    editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})

    editor.features.graphic.actions.navigateGraphic({type: "navigateGraphic", operation: "zoom-in"})
    expect(editor.features.graphic.getState()?.viewport).toEqual({zoom: 120})
    expect(hasPresentationState(graphic, "graphic-viewport-active")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("graphic-viewport-active")

    const wheel = new WheelEvent("wheel", {
      bubbles: true,
      composed: true,
      cancelable: true,
      deltaY: -100,
    })
    Object.defineProperties(wheel, {
      ctrlKey: {value: true},
      clientX: {value: 500},
      clientY: {value: 325},
    })
    graphic.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(true)
    expect(editor.features.graphic.getState()!.viewport!.zoom).toBeGreaterThan(120)

    editor.features.graphic.actions.navigateGraphic({type: "navigateGraphic", operation: "actual-size"})
    expect(editor.features.graphic.getState()?.viewport).toBeUndefined()
    expect(hasPresentationState(graphic, "graphic-viewport-active")).toBe(false)

    document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: " ", code: "Space"}))
    expect(hasPresentationState(document.body, "graphic-pan-ready")).toBe(true)
    graphic.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true,
      button: 0,
      pointerId: 8,
      clientX: 300,
      clientY: 250,
    }))
    document.dispatchEvent(new PointerEvent("pointermove", {
      bubbles: true,
      buttons: 1,
      pointerId: 8,
      clientX: 360,
      clientY: 285,
    }))
    expect(hasPresentationState(document.body, "graphic-panning")).toBe(true)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, pointerId: 8}))
    document.dispatchEvent(new KeyboardEvent("keyup", {bubbles: true, key: " ", code: "Space"}))
    expect(editor.features.graphic.getState()?.viewport).toEqual({zoom: 100})
    expect(hasPresentationState(document.body, "graphic-pan-ready") || hasPresentationState(document.body, "graphic-panning")).toBe(false)

    editor.features.graphic.actions.navigateGraphic({type: "navigateGraphic", operation: "fit-content"})
    expect(editor.features.graphic.getState()!.viewport!.zoom).toBeGreaterThan(100)
    editor.features.graphic.actions.navigateGraphic({type: "navigateGraphic", operation: "actual-size"})
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("toggles editor-only grid presentation without serializing it", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0}))

    expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(true)
    editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "grid"})

    expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(false)
    expect(editor.features.graphic.getState()?.options?.grid).toBe(false)
    expect(editor.toHTML(true)).not.toContain("graphic-grid-visible")
  })

  it("fades captured overflow without changing authored filters, content or selection", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.style.cssText = "width:600px;height:300px;filter:grayscale(0.5);overflow:hidden"
    graphic.innerHTML = '<!--keep--><g transform="rotate(15)"><rect x="-120" y="-40" width="300" height="200" fill="red"/></g><foreignObject><custom-widget xmlns="http://www.w3.org/1999/xhtml"/></foreignObject>'
    const content = graphic.innerHTML, authoredStyle = graphic.getAttribute("style")
    const shape = graphic.querySelector("rect")!
    clickShape(shape)
    const sheet = document.adoptedStyleSheets.find(sheet => Array.from(sheet.cssRules).some(rule => (rule as CSSStyleRule).style?.filter?.includes("#overflow")))!
    const rule = () => sheet.cssRules[0] as CSSStyleRule
    expect(rule().style.filter).toMatch(/^grayscale\(0.5\) url\(/)
    const source = decodeURIComponent(rule().style.filter.match(/data:image\/svg\+xml,([^"#]+)/)![1])
    const filter = new DOMParser().parseFromString(source, "image/svg+xml")
    expect(filter.querySelector('feFlood[result="outside"]')).toHaveAttribute("flood-opacity", "0.35")
    expect(filter.querySelector('feFlood[result="inside"]')).toHaveAttribute("width", "600")
    expect(filter.querySelector('feFlood[result="inside"]')).toHaveAttribute("height", "300")
    expect(editor.features.graphic.selectedShape).toBe(shape.parentElement)
    const clean = graphic.cloneNode(true) as SVGSVGElement
    clearEditorMarkerClasses(clean)
    expect(clean.innerHTML).toBe(content)
    expect(graphic.getAttribute("style")).toBe(authoredStyle)
    await mutationsDelivered()
    expect(editor.doc.domToYxmlNode(graphic)!.toString()).not.toContain("graphic-overflow-visible")
    expect(hasPresentationState(graphic, "graphic-overflow-visible")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("#overflow")
    expect(await editor.features.graphic.actions.serializeGraphic({type: "serializeGraphic"})).not.toContain("◆")
    editor.features.graphic.disable()
    expect(document.adoptedStyleSheets).not.toContain(sheet)
    expect(hasPresentationState(graphic, "graphic-overflow-visible")).toBe(false)
    expect(graphic.getAttribute("style")).toBe(authoredStyle)
  })

  it("keeps insertion preview fading at the visible viewport when its SVG dimensions and zoom differ", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "0 0 1600 800")
    graphic.style.cssText = "width:800px;height:400px;filter:grayscale(0.5)"
    Object.defineProperty(graphic, "clientWidth", {value: 800})
    Object.defineProperty(graphic, "clientHeight", {value: 400})
    Object.defineProperty(graphic, "getBoundingClientRect", {value: () => new DOMRect(30, 40, 800, 400)})
    let matrix = {a: .5, b: 0, c: 0, d: .5, e: 30, f: 40}
    Object.defineProperty(graphic, "getScreenCTM", {value: () => matrix})
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    graphic.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 430, clientY: 240}))
    const authored = graphic.innerHTML, style = graphic.getAttribute("style")
    editor.features.graphic.actions.setGraphicShapePreview({type: "setGraphicShapePreview", shape: "rectangle", code: "KeyQ"})
    const preview = editor.appendix.querySelector<SVGSVGElement>(".◆graphic-insertion-preview")!
    Object.defineProperty(preview, "getScreenCTM", {value: () => matrix})
    Object.defineProperty(preview, "getBoundingClientRect", {value: () => new DOMRect(matrix.e, matrix.f, 1600 * matrix.a, 800 * matrix.d)})
    const inside = () => {
      expect(preview.style.filter).toMatch(/^grayscale\(0.5\) url\(/)
      const source = decodeURIComponent(preview.style.filter.match(/data:image\/svg\+xml,([^"#]+)/)![1])
      const flood = new DOMParser().parseFromString(source, "image/svg+xml").querySelector('feFlood[result="inside"]')!
      const values = ["x", "y", "width", "height"].map(name => Number(flood.getAttribute(name)))
      return {x: values[0], y: values[1], width: values[2], height: values[3]}
    }
    editor.features.graphic.refresh()
    expect(inside()).toEqual({x: 0, y: 0, width: 1600, height: 800})
    editor.features.graphic.actions.navigateGraphic({type: "navigateGraphic", operation: "set-zoom", zoom: 150})
    matrix = {a: .75, b: 0, c: 0, d: .75, e: -170, f: -60}
    editor.features.graphic.refresh()
    const mask = inside()
    expect(mask.x * matrix.a + matrix.e).toBeCloseTo(30)
    expect(mask.y * matrix.d + matrix.f).toBeCloseTo(40)
    expect((mask.x + mask.width) * matrix.a + matrix.e).toBeCloseTo(830)
    expect((mask.y + mask.height) * matrix.d + matrix.f).toBeCloseTo(440)
    expect(graphic.innerHTML).toBe(authored)
    expect(graphic.getAttribute("style")).toBe(style)
    expect(editor.toHTML(true)).not.toContain("#overflow")
    editor.features.graphic.disable()
    expect(preview.isConnected).toBe(false)
  })

  it("refreshes overflow boundaries after direct edits and cleans replaced graphics", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.style.cssText = "width:600px;height:300px"
    clickShape(graphic)
    const sheet = document.adoptedStyleSheets.find(sheet => Array.from(sheet.cssRules).some(rule => (rule as CSSStyleRule).style?.filter?.includes("#overflow")))!
    const before = sheet.cssRules[0].cssText
    graphic.style.width = "800px"
    await mutationsDelivered()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(sheet.cssRules[0].cssText).not.toBe(before)
    const replacement = graphic.cloneNode(true) as SVGSVGElement
    graphic.replaceWith(replacement)
    await mutationsDelivered()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(document.adoptedStyleSheets).not.toContain(sheet)
    expect(hasPresentationState(graphic, "graphic-overflow-visible")).toBe(false)
    expect(hasPresentationState(replacement, "graphic-overflow-visible")).toBe(false)
  })

  it.each([false, true])("repeats the grid despite a theme background reset (with shapes: %s)", withShapes => {
    const theme = new CSSStyleSheet()
    theme.replaceSync("* { background-repeat: no-repeat; }")
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, theme]
    try {
      editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
      const graphic = document.querySelector("svg")!
      if(withShapes) editor.features.graphic.actions.addGraphicShape({type: "addGraphicShape", shape: "rectangle"})
      editor.doc.flushDOMChanges()
      flushPresentationStyles(document)

      expect(getComputedStyle(graphic).backgroundImage).toContain("linear-gradient")
      expect(getComputedStyle(graphic).backgroundRepeat).toBe("repeat")

      editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "grid"})
      expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(false)

      editor.features.graphic.actions.toggleGraphicOption({type: "toggleGraphicOption", name: "grid"})
      expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(true)
      expect(editor.toHTML(true)).not.toContain("graphic-grid-visible")

      editor.features.graphic.disable()
      expect(hasPresentationState(graphic, "graphic-grid-visible")).toBe(false)
    }
    finally {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== theme)
    }
  })
})
