// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import "@testing-library/jest-dom/vitest"

import editorStyles from "../editor.css?raw"
import {DOMEditor} from "../domeditor"
import {$, cloneWithoutEditorMarkers} from "../utility"
import {markStateChangeEvent, selectionChangeEvent} from "../editor-bridge"
import {MATH_NAMESPACE} from "../math"
import * as Y from "yjs"
import {createTransformationHarness, mutationsDelivered} from "./transformation.test-utils"

const {
  setup, teardown, append, flushAnimationFrame, movePointer, queuePointer,
  targetElement, mockRect, selectNode, captureNode, pointer, getEditor, getFeature,
} = createTransformationHarness(vi)

let editor: DOMEditor
let feature: DOMEditor["features"]["transformation"]

beforeEach(() => {
  ({editor, feature} = setup())
})

afterEach(() => {
  vi.restoreAllMocks()
  teardown()
})

describe("transform controls and geometry", () => {
  describe("unresolved CSS dimensions", () => {
    function unresolvedSize(target: HTMLElement, rect: {left: number, top: number, width: number, height: number}) {
      const computedStyle = getComputedStyle
      vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) => {
        const style = computedStyle(element, pseudo)
        if(element !== target) return style
        return new Proxy(style, {
          get(style, property) {
            if(property === "width") return "100%"
            if(property === "height") return "auto"
            const value = Reflect.get(style, property, style)
            return typeof value === "function" ? value.bind(style) : value
          },
        })
      })
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
        x: rect.left, y: rect.top, left: rect.left, top: rect.top,
        right: rect.left + rect.width, bottom: rect.top + rect.height,
        width: rect.width, height: rect.height, toJSON: () => ({}),
      } as DOMRect)
    }

    it("uses the rendered rect for unresolved percentage and auto sizes in controls", () => {
      const target = targetElement("demo-widget")
      target.style.width = "100%"
      target.style.height = "auto"
      target.textContent = "authored"
      unresolvedSize(target, {left: 20, top: 30, width: 2000, height: 96})

      captureNode(target)

      expect(feature.boxGeometry(target).styles.width).toBe("2000px")
      expect(feature.boxGeometry(target).styles.height).toBe("96px")
      expect(feature.overlay.style.width).toBe("")
      expect(feature.overlay.style.height).toBe("")
      expect(feature.overlay.getAttribute("part")).toContain("anchor-control-")
      expect(target.getAttribute("style")).toBe("width: 100%; height: auto;")
      expect(target.textContent).toBe("authored")
      expect(target.parentElement).toBe(document.body)
    })

    it("falls back to offset dimensions for a rect scaled by an ancestor", () => {
      const ancestor = document.createElement("blockquote")
      ancestor.style.transform = "scale(2)"
      const target = document.createElement("demo-widget")
      target.style.width = "100%"
      target.style.height = "auto"
      target.textContent = "authored"
      ancestor.append(target)
      document.body.append(ancestor)
      Object.defineProperties(target, {
        offsetWidth: {configurable: true, value: 2000},
        offsetHeight: {configurable: true, value: 96},
      })
      unresolvedSize(target, {left: 20, top: 30, width: 4000, height: 192})

      captureNode(target)

      expect(feature.overlay.style.width).toBe("2000px")
      expect(feature.overlay.style.height).toBe("96px")
      expect(target.getAttribute("style")).toBe("width: 100%; height: auto;")
      expect(target.textContent).toBe("authored")
      expect(target.parentElement).toBe(ancestor)
    })

    it("subtracts padding and borders from content-box CSS fallback without double counting", () => {
      const target = targetElement("demo-widget")
      target.style.cssText = "width: 100%; height: auto; box-sizing: content-box; padding: 5px; border: 2px solid"
      unresolvedSize(target, {left: 20, top: 30, width: 2000, height: 96})

      const geometry = feature.boxGeometry(target)

      expect(geometry.width).toBe(2000)
      expect(geometry.height).toBe(96)
      expect(target.getAttribute("style")).toContain("width: 100%")
    })

    it("preserves explicit zero pixel dimensions", () => {
      const target = targetElement("demo-widget")
      target.style.cssText = "width: 0px; height: 0px; box-sizing: content-box; padding: 5px; border: 2px solid"
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue({
        x: 20, y: 30, left: 20, top: 30, right: 34, bottom: 44,
        width: 14, height: 14, toJSON: () => ({}),
      } as DOMRect)

      const geometry = feature.boxGeometry(target)

      expect(geometry.width).toBe(14)
      expect(geometry.height).toBe(14)
      expect(target.getAttribute("style")).toContain("width: 0px")
    })
  })

  describe("selection controls around native floats", () => {
    const flowSpan = (name: string) => {
      const value = feature.overlay.style.getPropertyValue(`--selection-flow-${name}`)
      return Number.parseFloat(value)
    }

    const setup = (height: number, floatSide: "left" | "right" = "right") => {
      const float = document.createElement("blockquote")
      float.style.float = floatSide
      float.style.margin = "5px"
      document.body.append(float)
      const target = targetElement()
      mockRect(target, {left: 100, top: 100, width: 300, height})
      vi.spyOn(float, "getBoundingClientRect").mockReturnValue({
        x: floatSide === "right" ? 300 : 100, y: 100,
        left: floatSide === "right" ? 300 : 100, top: 100,
        right: floatSide === "right" ? 400 : 200, bottom: 180,
        width: 100, height: 80, toJSON: () => ({}),
      } as DOMRect)
      selectNode(target)
      return {float, target}
    }

    it("keeps both control rows in the remaining span beside a float", () => {
      setup(40)

      expect(flowSpan("top-right") - flowSpan("top-left")).toBe(195)
      expect(flowSpan("bottom-right") - flowSpan("bottom-left")).toBe(195)
    })

    it("widens the lower controls after a tall target flows below the float", () => {
      setup(120)

      expect(flowSpan("top-right") - flowSpan("top-left")).toBe(195)
      expect(flowSpan("bottom-right") - flowSpan("bottom-left")).toBe(300)
    })

    it.each(["left", "right"] as const)("keeps the controls apart when a %s float nearly fills the first line", side => {
      const {float} = setup(160, side)
      float.style.margin = "0 0 24px"
      const original = document.body.innerHTML
      for(const gap of [0, .03125, 4, 39, 59, 60, 75]) {
        const x = side === "left" ? 0 : gap
        vi.mocked(float.getBoundingClientRect).mockReturnValue(new DOMRect(100 + x, 100, 300 - gap, 80))
        feature.updateInfo()
        const left = flowSpan("buttons-left"), right = 300 - flowSpan("buttons-right")
        const top = flowSpan("buttons-top")
        expect(right - left).toBeGreaterThanOrEqual(60)
        if(gap < 60) {
          expect(top).toBeGreaterThanOrEqual(80)
          expect(top).toBeLessThan(104)
        }
        else {
          expect(top).toBeLessThan(0)
          if(side === "left") expect(left).toBeGreaterThanOrEqual(300 - gap)
          else expect(right).toBeLessThanOrEqual(gap)
        }
        expect(document.body.innerHTML).toBe(original)
      }
    })

    it("clears the flow spans when the float is removed and when the transform clears", () => {
      const {float} = setup(40)
      expect(feature.overlay.style.getPropertyValue("--selection-flow-top-left")).not.toBe("")

      float.remove()
      feature.updateInfo()
      expect(feature.overlay.style.getPropertyValue("--selection-flow-top-left")).toBe("")

      feature.clearTransform()
      for(const name of ["top-left", "top-right", "bottom-left", "bottom-right", "left", "right", "buttons-left", "buttons-right", "buttons-top"]) {
        expect(feature.overlay.style.getPropertyValue(`--selection-flow-${name}`)).toBe("")
      }
    })
  })

  it("releases transformed frame geometry when the controls are disabled", () => {
    const target = targetElement("demo-widget")
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px"})
    target.style.setProperty("rotate", "20deg")
    mockRect(target)
    captureNode(target)
    const caret = editor.features.selection.selectionCaret!
    expect(caret.style.transform).not.toBe("")
    feature.disable()
    expect(caret.style.transform).toBe("")
    expect(caret.style.getPropertyValue("position-anchor")).toBe("")
    expect(caret?.getAttribute("part")).toContain("selection-caret-capture")
    expect(hasPresentationState(target, "transform-target")).toBe(false)
  })

  it.each([
    {mode: "canvas", capture: false}, {mode: "canvas", capture: true},
    {mode: "slides", capture: false}, {mode: "slides", capture: true},
  ] as const)("rotates the $mode selection frame with its controls (capture: $capture)", ({mode, capture}) => {
    const target = targetElement(capture ? "demo-widget" : "p")
    document.body.replaceChildren(target)
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    if(mode === "slides") editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    Object.assign(target.style, {width: "160px", height: "80px", transformOrigin: "0 0"})
    target.style.setProperty("rotate", "30deg")
    expect(getComputedStyle(target).getPropertyValue("rotate")).toBe("30deg")
    expect(getComputedStyle(target).position).toBe("absolute")
    // A transformed bounding box is wider and taller than the local border box.
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 100, 178.56, 149.28))
    if(capture) captureNode(target)
    else selectNode(target)
    if(!capture) expect($.selectedElement).toBe(target)
    const caret = editor.features.selection.selectionCaret!
    const expectGeometry = () => {
      const overlay = feature.overlay
      const zoom = parseFloat(overlay.style.zoom) || 1
      expect(zoom).toBe(mode === "canvas" ? editor.features.canvas.zoom : 1)
      for(const property of ["left", "top", "width", "height", "transform"] as const) {
        expect(caret.style.getPropertyPriority(property)).toBe("important")
      }
      for(const [position, size] of [["left", "width"], ["top", "height"]] as const) {
        expect(caret.style[size]).toBe(overlay.style[size])
        const halfSize = parseFloat(caret.style[size]) / 2
        expect((parseFloat(overlay.style[position]) + halfSize) * zoom)
          .toBeCloseTo(parseFloat(caret.style[position]) + halfSize)
      }
      expect(caret.style.width).toBe("160px")
      expect(caret.style.height).toBe("80px")
      expect(caret.style.getPropertyValue("position-anchor")).toBe("auto")
      expect(caret.style.transformOrigin).toBe("center")
      const frame = new DOMMatrix(overlay.style.transform).scale(zoom)
      const outline = new DOMMatrix(caret.style.transform)
      for(const component of ["a", "b", "c", "d"] as const) expect(outline[component]).toBeCloseTo(frame[component])
      expect(outline.b).not.toBe(0)
    }
    expectGeometry()
    if(mode === "canvas") editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    else editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "zoom-in"})
    expectGeometry()
    target.style.setProperty("rotate", "90deg")
    feature.updateInfo()
    expectGeometry()
    expect(caret.getRootNode()).toBe(editor.appendix)
    expect(target.querySelector(".◆selection-caret")).toBeNull()
    const paragraph = document.createElement("p")
    paragraph.textContent = "Elsewhere"
    document.body.append(paragraph)
    const range = document.createRange()
    range.setStart(paragraph.firstChild!, 0); range.collapse(true)
    editor.features.selection.selectDropRange(range)
    expect(caret.style.transform).toBe("")
    expect(caret.style.transformOrigin).toBe("")
  })

  function expectAnchorAt(left: number, top: number) {
    const overlay = feature.overlay
    // Happy DOM cannot resolve anchor() or anchor-size(). The live target box
    // supplies that frame here; the native fixture checks the rendered frame.
    const geometry = overlay.style.width ? overlay.style : feature.boxGeometry(feature.target!).styles
    const matrix = new DOMMatrix(geometry.transform)
    const x = parseFloat(feature.anchor.style.left) - parseFloat(geometry.width) / 2
    const y = parseFloat(feature.anchor.style.top) - parseFloat(geometry.height) / 2
    expect(parseFloat(geometry.left) + parseFloat(geometry.width) / 2 + matrix.a * x + matrix.c * y).toBeCloseTo(left)
    expect(parseFloat(geometry.top) + parseFloat(geometry.height) / 2 + matrix.b * x + matrix.d * y).toBeCloseTo(top)
    const orientation = matrix.multiply(new DOMMatrix(feature.anchor.style.transform))
    expect(orientation.a).toBeCloseTo(1)
    expect(orientation.b).toBeCloseTo(0)
    expect(orientation.c).toBeCloseTo(0)
    expect(orientation.d).toBeCloseTo(1)
  }

  it.each(["absolute", "fixed"])("places the %s anchor at the positioning ancestor's top-left corner", position => {
    const ancestor = append(document.createElement("blockquote"))
    ancestor.style.cssText = "position: relative; display: block; transform: scale(2)"
    mockRect(ancestor, {left: 30, top: 40})
    const wrapper = ancestor.appendChild(document.createElement("span"))
    wrapper.style.display = "inline"
    const target = wrapper.appendChild(document.createElement("custom-widget"))
    target.style.position = position
    target.style.rotate = "90deg"
    mockRect(target)
    selectNode(target)

    expectAnchorAt(30, 40)
    expect(feature.anchor.getRootNode()).toBe(editor.appendix)
    expect(ancestor.querySelector("#◆transform-overlay-anchor")).toBeNull()
  })

  it("keeps legacy anchor and sticky controls hidden when positioning changes", () => {
    const target = targetElement()
    selectNode(target)

    for(const position of ["static", "relative", "absolute", "sticky", "fixed", "relative"]) {
      target.style.position = position
      feature.updateInfo()
      for(const name of ["anchor", "anchor-sticky"]) {
        const control = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${name}`)!
        expect(control.hidden).toBe(true)
        expect(control).toHaveAttribute("part", expect.stringContaining(`transform-overlay-${name}-hidden`))
      }
    }
  })

  it("updates the anchor when the positioning ancestor moves or is replaced", () => {
    const ancestor = append(document.createElement("blockquote"))
    ancestor.style.position = "relative"
    mockRect(ancestor, {left: 30, top: 40})
    const target = ancestor.appendChild(document.createElement("p"))
    target.style.position = "absolute"
    mockRect(target)
    selectNode(target)
    expectAnchorAt(30, 40)

    ancestor.style.top = "-20px"
    feature.updateInfo()
    expectAnchorAt(30, 20)

    const replacement = append(document.createElement("blockquote"))
    replacement.style.position = "relative"
    mockRect(replacement, {left: 70, top: 80})
    replacement.append(target)
    ancestor.remove()
    feature.updateInfo()
    expectAnchorAt(70, 80)
  })

  it.each(["absolute", "fixed"])("places a %s anchor at the viewport origin without a positioning ancestor", position => {
    vi.spyOn(window, "scrollX", "get").mockReturnValue(20)
    vi.spyOn(window, "scrollY", "get").mockReturnValue(40)
    const target = targetElement()
    target.style.position = position
    mockRect(target)
    selectNode(target)

    expectAnchorAt(position === "fixed" ? 0 : -20, position === "fixed" ? 0 : -40)
  })

  it("does not move a static target before the eight-pixel threshold", () => {
    const target = targetElement()
    target.setAttribute("data-unknown", "keep")
    const before = target.getAttribute("style")
    selectNode(target)
    mockRect(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 105, clientY: 106}))
    feature.handleMoveEnd()

    expect(target.getAttribute("style")).toBe(before)
    expect(target).toHaveAttribute("data-unknown", "keep")
  })

  it("detaches a static target into absolute positioning after the threshold", () => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    target.style.width = "100px"
    target.style.height = "50px"
    selectNode(target)
    mockRect(target)
    feature.handleMoveStart(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 120, clientY: 100}))

    expect(target.style.position).toBe("absolute")
    expect(target.style.width).toBe("100px")
    expect(target.style.height).toBe("50px")
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
  })

  it("constrains movement to one axis with Shift and keeps unsnapped coordinates with Alt", () => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 124, clientY: 132, shiftKey: true}))

    expect(target.style.left).toBe("0px")
    expect(target.style.top).toBe("40px")
    feature.handleMoveEnd()

    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 113, clientY: 100, altKey: true}))
    expect(target.style.left).toBe("13px")
    feature.handleMoveEnd()
  })

  it("keeps a paused drag in one undo item and restores exact states", async () => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const startingHTML = editor.toHTML(true)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 110, clientY: 100}))
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    await new Promise(resolve => setTimeout(resolve, 550))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 130, clientY: 100}))
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    feature.handleMoveEnd()
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const finalHTML = editor.toHTML(true)
    expect(finalHTML).not.toBe(startingHTML)

    editor.doc.undo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(startingHTML)
    editor.doc.redo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(finalHTML)
  })

  it.each(["release", "Escape", "pointercancel", "removed", "replaced", "disable"])("stops canvas edge scrolling on %s", async ending => {
    const target = targetElement("demo-widget")
    document.body.replaceChildren(target)
    editor.features.canvas.convert("canvas")
    mockRect(target)
    selectNode(target)
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrame = 0
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => {
      frames.set(++nextFrame, callback)
      return nextFrame
    })
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id) })
    const tick = () => {
      for(const [id, callback] of [...frames]) {
        if(!frames.delete(id)) continue
        callback(0)
      }
    }
    const pan = vi.spyOn(editor.features.canvas, "panAtEdge").mockReturnValue(true)
    const minimap = vi.spyOn(editor.features.canvas, "setMinimapRefreshPaused")
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 19, clientX: 150, clientY: 125}))
    expect(minimap).toHaveBeenLastCalledWith(true)
    movePointer(pointer("pointermove", {pointerId: 19, buttons: 1, clientX: 170, clientY: 125}))
    tick()
    expect(pan).toHaveBeenLastCalledWith({x: 170, y: 125})
    tick()
    expect(pan).toHaveBeenCalledTimes(2)

    if(ending === "release") document.dispatchEvent(pointer("pointerup", {pointerId: 19}))
    else if(ending === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
    else if(ending === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId: 19}))
    else if(ending === "removed") target.remove()
    else if(ending === "replaced") target.replaceWith(target.cloneNode(true))
    else feature.disable()
    await mutationsDelivered()
    tick()
    expect(pan).toHaveBeenCalledTimes(2)
    expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
    expect(minimap).toHaveBeenLastCalledWith(false)
  })

  it.each(["canvas", "slides"].flatMap(layout => ["move", "axis-locked move", "resize"].map(operation => ({layout, operation}))))(
    "continues a $layout $operation while edge panning with the pointer held still", ({layout, operation}) => {
      const target = targetElement("demo-widget")
      const {canvas, slides} = editor.features
      document.body.className = `ww-${layout}`
      if(layout === "slides") {
        const viewport = append(document.createElement("div"))
        viewport.className = "ww-slides-viewport"
        const slide = viewport.appendChild(document.createElement("section"))
        slide.className = "ww-slide"
        slide.append(target)
        editor.features.slides.ensureContent()
        flushAnimationFrame()
        slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
      }
      target.style.cssText = "position:absolute;left:0px;top:0px;width:100px;height:50px"
      mockRect(target)
      const unpannedRect = vi.mocked(target.getBoundingClientRect).getMockImplementation()!
      const shift = {x: 0, y: 0}
      vi.mocked(target.getBoundingClientRect).mockImplementation(() => {
        const rect = unpannedRect()
        return new DOMRect(rect.left + shift.x, rect.top + shift.y, rect.width, rect.height)
      })
      const pan = () => { shift.x -= 8; shift.y -= 4; return true }
      const panAtEdge = layout === "canvas" ? vi.spyOn(canvas, "panAtEdge").mockImplementation(pan)
        : vi.spyOn(slides, "panAtEdge").mockImplementation(pan)
      if(layout === "canvas") vi.spyOn(canvas, "clientPoint").mockImplementation((x, y) => ({x: x - shift.x, y: y - shift.y}))
      else vi.spyOn(editor.positioning, "clientPoint").mockImplementation((_slide, x, y) => ({x: x - shift.x, y: y - shift.y}))
      selectNode(target)

      const resizing = operation === "resize"
      const shiftKey = operation === "axis-locked move"
      const handle = feature.overlay.querySelector<HTMLElement>(resizing ? "#◆transform-overlay-scale-down-right" : ".◆transform-overlay-edge")!
      const initial = target.getBoundingClientRect()
      const x = resizing ? initial.right : initial.left, y = resizing ? initial.bottom : initial.top
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 19, clientX: x, clientY: y, altKey: true}))
      movePointer(pointer("pointermove", {pointerId: 19, buttons: 1, clientX: x + 30, clientY: y + 20, altKey: true, shiftKey}))
      flushAnimationFrame()
      flushAnimationFrame()
      expect(panAtEdge).toHaveBeenCalledTimes(2)
      const panned = target.getBoundingClientRect()
      if(resizing) {
        expect(panned.left).toBeCloseTo(initial.left + shift.x)
        expect(panned.top).toBeCloseTo(initial.top + shift.y)
        expect(panned.right).toBeCloseTo(initial.right + 30)
        expect(panned.bottom).toBeCloseTo(initial.bottom + 20)
      }
      else {
        expect(panned.left).toBeCloseTo(initial.left + 30)
        expect(panned.top).toBeCloseTo(initial.top + (shiftKey ? shift.y : 20))
      }
      document.dispatchEvent(pointer("pointerup", {pointerId: 19}))
      flushAnimationFrame()
      expect(panAtEdge).toHaveBeenCalledTimes(2)
    })

  it.each(["resize", "rotate"] as const)("groups a paused %s gesture into one exact undo item", async mode => {
    if(mode === "rotate") document.body.classList.add("ww-canvas")
    const target = targetElement("demo-widget")
    const sibling = targetElement("blockquote")
    sibling.setAttribute("data-neighbor", "keep")
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    mockRect(target)
    selectNode(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const startingHTML = editor.toHTML(true)
    if(mode === "resize") {
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 210, clientY: 160}))
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      await new Promise(resolve => setTimeout(resolve, 550))
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 230, clientY: 180}))
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    }
    else {
      feature.handleRotateStart(new MouseEvent("mousedown", {button: 0, clientX: 150, clientY: 100}))
      feature.handleRotateDrag(new MouseEvent("mousemove", {button: 0, clientX: 180, clientY: 110}))
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      await new Promise(resolve => setTimeout(resolve, 550))
      feature.handleRotateDrag(new MouseEvent("mousemove", {button: 0, clientX: 200, clientY: 125}))
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      feature.handleRotateEnd()
    }
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const finalHTML = editor.toHTML(true)
    expect(finalHTML).not.toBe(startingHTML)
    sibling.setAttribute("data-after", "later")
    editor.doc.syncFromDOM()

    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(finalHTML)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(startingHTML)
    expect(sibling).toHaveAttribute("data-neighbor", "keep")
    editor.doc.redo()
    await mutationsDelivered()
    expect(editor.toHTML(true)).toBe(finalHTML)
    editor.doc.redo()
    expect(sibling).toHaveAttribute("data-after", "later")
  })

  it.each(["canvas", "slides"].flatMap(mode => ["p", "demo-widget", "svg"].map(tag => ({mode, tag}))))("moves a $mode $tag without changing stacking and with one undo step", async ({mode, tag}) => {
    document.body.replaceChildren()
    const target = tag === "svg" ? append(document.createElementNS("http://www.w3.org/2000/svg", "svg")) : targetElement(tag)
    const sibling = targetElement("section")
    target.innerHTML = tag === "svg" ? '<g><circle r="5"/></g><!--keep-->' : '<unfamiliar-node>keep</unfamiliar-node><!--keep-->'
    const nested = target.firstElementChild as HTMLElement | SVGElement
    nested.style.cssText = "position: absolute; z-index: 77"
    document.body.className = `ww-${mode}`
    if(mode === "slides") {
      const viewport = document.createElement("div"), slide = document.createElement("section")
      viewport.className = "ww-slides-viewport"; slide.className = "ww-slide"
      viewport.append(slide); document.body.append(viewport); slide.append(target, sibling)
    }
    Object.assign(target.style, {position: "absolute", left: "20px", top: "30px", zIndex: "-2"})
    Object.assign(sibling.style, {position: "absolute", zIndex: "5"})
    mockRect(target)
    selectNode(target)
    await mutationsDelivered()
    const nodes = Array.from(document.body.childNodes)
    const content = target.innerHTML
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const startingHTML = editor.toHTML(true)
    const mover = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!
    const siblingStyle = sibling.getAttribute("style")
    const observer = new MutationObserver(() => {})
    observer.observe(target.parentElement!, {attributes: true, subtree: true, attributeFilter: ["style"]})

    mover.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 100}))
    expect(observer.takeRecords()).toEqual([])
    observer.disconnect()
    expect(target.style.zIndex).toBe("-2")
    expect(target.style.left).toBe("20px")
    expect(target.style.top).toBe("30px")
    document.dispatchEvent(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 120, clientY: 100}))
    flushAnimationFrame()
    expect(parseFloat(target.style.left)).toBeGreaterThan(20)
    expect(target.innerHTML).toBe(content)
    expect(Array.from(document.body.childNodes)).toEqual(nodes)
    document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 100, clientY: 100}))
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const finalHTML = editor.toHTML(true)
    expect(finalHTML).not.toBe(startingHTML)
    expect(target.style.zIndex).toBe("-2")
    expect(sibling.getAttribute("style")).toBe(siblingStyle)
    expect(finalHTML).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(startingHTML)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(finalHTML)
  })

  it.each(["canvas", "slides"].flatMap(mode => [
    {forward: true, edge: true, cycle: true, selected: 1, expected: [10, 101, 100]},
    {forward: false, edge: true, cycle: true, selected: 1, expected: [10, 9, 100]},
    {forward: true, edge: false, cycle: false, selected: 1, expected: [10, 100, 50]},
    {forward: false, edge: false, cycle: false, selected: 1, expected: [50, 10, 100]},
    {forward: true, edge: false, cycle: true, selected: 2, expected: [10, 50, 9]},
    {forward: false, edge: false, cycle: true, selected: 0, expected: [101, 50, 100]},
  ].map(scenario => ({mode, ...scenario}))))("scans once for $mode frame stacking (forward=$forward, edge=$edge, cycle=$cycle)", ({mode, forward, edge, cycle, selected, expected}) => {
    document.body.replaceChildren()
    document.body.className = `ww-${mode}`
    const items = [targetElement(), targetElement(), targetElement()]
    items.forEach((item, i) => Object.assign(item.style, {position: "absolute", zIndex: String([10, 50, 100][i])}))
    if(mode === "slides") {
      const viewport = document.createElement("div"), slide = document.createElement("section")
      viewport.className = "ww-slides-viewport"; slide.className = "ww-slide"
      viewport.append(slide); document.body.append(viewport); slide.append(...items)
    }
    vi.spyOn(editor.doc, "beginUndoGroup").mockReturnValue(() => {})
    vi.spyOn(feature, "updateInfo").mockImplementation(() => {})
    const read = vi.spyOn(globalThis, "getComputedStyle")
    feature.moveZ(items[selected], forward, edge, cycle)
    expect(read.mock.calls).toHaveLength(items.length)
    expect(new Set(read.mock.calls.map(([element]) => element))).toEqual(new Set(items))
    expect(items.map(item => Number(item.style.zIndex))).toEqual(expected)
  })

  it.each(["canvas", "slides"])("preserves explicit %s layers throughout dragging and subsequent move starts", mode => {
    document.body.replaceChildren()
    document.body.className = `ww-${mode}`
    const first = targetElement(), second = targetElement("blockquote")
    if(mode === "slides") {
      const viewport = document.createElement("div"), slide = document.createElement("section")
      viewport.className = "ww-slides-viewport"; slide.className = "ww-slide"
      viewport.append(slide); document.body.append(viewport); slide.append(first, second)
    }
    for(const target of [first, second]) {
      Object.assign(target.style, {position: "absolute", left: "0px", top: "0px"})
      mockRect(target)
    }
    first.style.zIndex = "1"
    second.style.zIndex = "2"
    selectNode(first)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {buttons: 1, clientX: 120, clientY: 100}))
    feature.handleMoveEnd()
    expect(first.style.zIndex).toBe("1")
    expect(second.style.zIndex).toBe("2")
    expect(first.style.left).toBe("20px")
    feature.moveZ(first, true, true)
    expect(first.style.zIndex).toBe("3")
    selectNode(second)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0}))
    expect(second.style.zIndex).toBe("2")
    expect(first.style.zIndex).toBe("3")
    feature.handleMoveEnd()
    const style = second.style.cssText
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0}))
    feature.handleMoveEnd()
    expect(second.style.cssText).toBe(style)
  })

  it.each((["canvas", "slides"] as const).flatMap(mode => ["p", "img", "demo-widget"].map(tag => ({mode, tag}))))("keeps a released $tag drag in $mode when capture loss arrives before pointerup", async ({mode, tag}) => {
    const target = targetElement(tag)
    target.id = "quick-drag"
    document.body.className = `ww-${mode}`
    if(mode === "slides") {
      const viewport = document.createElement("div"), slide = document.createElement("section")
      viewport.className = "ww-slides-viewport"; slide.className = "ww-slide"
      viewport.append(slide); document.body.append(viewport); slide.append(target)
      flushAnimationFrame()
      editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    }
    Object.assign(target.style, {position: "absolute", left: "0px", top: "0px"})
    mockRect(target)
    selectNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const initial = editor.toHTML(true)
    const handle = feature.overlay.querySelector<HTMLElement>(".◆transform-overlay-edge")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 17, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 17, buttons: 1, clientX: 400, clientY: 250}))
    expect(target.style.left).toBe("300px")
    expect(target.style.top).toBe("160px")
    handle.dispatchEvent(pointer("lostpointercapture", {pointerId: 17, buttons: 0, clientX: 400, clientY: 250}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 17, clientX: 400, clientY: 250}))
    expect(target.style.left).toBe("300px")
    expect(target.style.top).toBe("160px")
    expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const moved = editor.toHTML(true)
    expect(moved).not.toMatch(/◆|transform-overlay/)
    expect(editor.doc.body.toString()).not.toMatch(/◆|transform-overlay/)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(initial)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(moved)
  })

  it.each(["held", "pointercancel", "changed", "removed", "reparented", "other-pointer"])("handles %s during a quick move without committing an invalid gesture", scenario => {
    const target = targetElement("img")
    document.body.className = "ww-canvas"
    Object.assign(target.style, {position: "absolute", left: "0px", top: "0px"})
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>(".◆transform-overlay-edge")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 17, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 17, buttons: 1, clientX: 400, clientY: 250}))
    if(scenario === "changed") target.style.top = "777px"
    else if(scenario === "removed") target.remove()
    else if(scenario === "reparented") append(document.createElement("section")).append(target)
    handle.dispatchEvent(pointer(scenario === "pointercancel" ? "pointercancel" : "lostpointercapture", {
      pointerId: scenario === "other-pointer" ? 99 : 17, buttons: scenario === "held" ? 1 : 0,
    }))
    if(scenario === "other-pointer") {
      expect(target.style.left).toBe("300px")
      document.dispatchEvent(pointer("pointerup", {pointerId: 17}))
    }
    else {
      expect(target.style.left).toBe("0px")
      expect(target.style.top).toBe(scenario === "changed" ? "777px" : "0px")
    }
    expect(hasPresentationState(document.body, "transform-moving")).toBe(false)
  })

  it.each(["document", "slides", "nested-canvas", "right-button", "locked", "disconnected"])("does not automatically raise a move in %s", scenario => {
    const target = targetElement(), sibling = targetElement()
    Object.assign(target.style, {position: "absolute", zIndex: "1"})
    Object.assign(sibling.style, {position: "absolute", zIndex: "2"})
    if(scenario !== "document") document.body.classList.add(scenario === "slides" ? "ww-slides" : "ww-canvas")
    if(scenario === "nested-canvas") {
      const wrapper = append(document.createElement("section"))
      wrapper.append(target, sibling)
    }
    mockRect(target)
    selectNode(target)
    if(scenario === "locked") vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    if(scenario === "disconnected") target.remove()
    feature.handleMoveStart(new MouseEvent("mousedown", {button: scenario === "right-button" ? 2 : 0}))
    feature.handleMoveEnd()
    expect(target.style.zIndex).toBe("1")
    expect(sibling.style.zIndex).toBe("2")
  })

  it.each(["canvas", "slides"])("preserves %s stacking on cancellation and keeps a concurrent stacking change", mode => {
    document.body.replaceChildren()
    document.body.className = `ww-${mode}`
    const target = targetElement(), sibling = targetElement()
    if(mode === "slides") {
      const viewport = document.createElement("div"), slide = document.createElement("section")
      viewport.className = "ww-slides-viewport"; slide.className = "ww-slide"
      viewport.append(slide); document.body.append(viewport); slide.append(target, sibling)
    }
    Object.assign(target.style, {position: "absolute", zIndex: "1", left: "0px", top: "0px"})
    Object.assign(sibling.style, {position: "absolute", zIndex: "2"})
    mockRect(target)
    selectNode(target)
    const mover = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-mover")!
    mover.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 120, clientY: 100}))
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(target.style.zIndex).toBe("1")
    expect(sibling.style.zIndex).toBe("2")
    expect(target.style.left).toBe("0px")
    expect(hasPresentationState(document.body, "transform-moving")).toBe(false)

    mover.dispatchEvent(pointer("pointerdown", {pointerId: 4, clientX: 100, clientY: 100}))
    target.style.zIndex = "9"
    document.dispatchEvent(pointer("pointercancel", {pointerId: 4}))
    expect(target.style.zIndex).toBe("9")
  })

  it.each(["relative", "sticky", "fixed"] as const)("retains %s positioning while moving in canvas", position => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position, width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {button: 0, clientX: 120, clientY: 100}))
    feature.handleMoveEnd()

    expect(target.style.position).toBe(position)
  })

  it("retains zero offsets instead of falling back to resolved right and bottom offsets", () => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", left: "0px", top: "0px", right: "960px", bottom: "696px", width: "320px", height: "24px"})
    mockRect(target)
    selectNode(target)
    feature.handleMoveStart(new MouseEvent("mousedown", {button: 0, clientX: 100, clientY: 100}))
    feature.handleMoveDrag(new MouseEvent("mousemove", {buttons: 1, altKey: true, clientX: 124, clientY: 116}))
    feature.handleMoveEnd()
    expect(target.style.left).toBe("24px")
    expect(target.style.top).toBe("16px")
    expect(target.style.width).toBe("320px")
    expect(target.style.height).toBe("24px")
  })

  it("handles scale through composed appendix pointer events", () => {
    const target = targetElement("figure")
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!

    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 220, clientY: 150}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 220, clientY: 150}))

    expect(target.style.width).toBe("120px")
    expect(target.style.height).toBe("50px")
    expect(target.style.left).toBe("0px")
    expect(target.style.top).toBe("0px")
    expect(hasPresentationState(target, "transform-target")).toBe(true)
  })

  it("resizes a canvas picture's figure and cancels when its image is replaced", () => {
    document.body.innerHTML = '<figure style="width:200px"><picture style="width:200px;height:100px"><img style="width:200px;height:100px"></picture><!--keep--><figcaption>Keep caption</figcaption></figure>'
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    const figure = document.querySelector("figure")!, picture = figure.querySelector("picture")!, image = picture.querySelector("img")!
    mockRect(figure, {width: 200, height: 124})
    const original = [figure, picture, image].map(element => element.style.cssText)
    captureNode(figure)
    const handle = feature.overlay.querySelector<HTMLElement>('[data-resize-direction="down-right"]')!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 224}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 400, clientY: 274, shiftKey: true, altKey: true}))
    expect(figure.style.width).toBe("300px")
    expect(picture.style.width).toBe("200px")
    expect(image.style.width).toBe("200px")
    expect(figure.style.getPropertyValue("scale")).toBe("")

    const replacement = document.createElement("img")
    replacement.style.width = "175px"
    image.replaceWith(replacement)
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect([figure, picture, image].map(element => element.style.cssText)).toEqual(original)
    expect(picture.firstElementChild).toBe(replacement)
    expect(replacement.style.width).toBe("175px")
    expect(figure.querySelector("figcaption")?.textContent).toBe("Keep caption")
    expect(hasPresentationState(document.body, "transform-scaling-nwse")).toBe(false)
  })

  it("keeps the iframe transformation frame at the same size across website zoom levels", () => {
    document.body.innerHTML = '<blockquote style="scale: 1.5"><iframe title="Activity" style="width: 320px; height: 180px; box-sizing: border-box"></iframe></blockquote>'
    const target = document.querySelector("iframe")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 120, 480, 270))
    captureNode(target)
    expect(feature.target).toBe(target)
    const selectionType = {localName: "iframe", namespaceURI: target.namespaceURI}
    for(const zoom of ["50%", "200%", null]) {
      editor.features.manipulation.actions.setSelectedElementStyles({type: "setSelectedElementStyles", selectionType, styles: {zoom}})
      feature.updateInfo()
      expect(feature.overlay.style.width).toBe("320px")
      expect(feature.overlay.style.height).toBe("180px")
      expect(feature.overlay.style.transform).toBe("matrix(1.5, 0, 0, 1.5, 0, 0)")
    }
  })

  it("refreshes measured iframe frames and selection outlines after a non-bubbling scroll", () => {
    document.body.innerHTML = '<blockquote style="overflow: auto"><iframe title="Activity" style="width: 320px; height: 180px; zoom: 1.25"></iframe></blockquote>'
    const target = document.querySelector<HTMLIFrameElement>("iframe")!
    let rect = new DOMRect(100, 120, 400, 225)
    vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => rect)
    captureNode(target)

    const caret = editor.features.selection.selectionCaret!
    const overlay = feature.overlay
    expect(overlay.style.left).toBe("100px")
    expect(overlay.style.top).toBe("120px")
    expect(caret.style.left).toBe(overlay.style.left)
    expect(caret.style.top).toBe(overlay.style.top)
    flushAnimationFrame()

    rect = new DOMRect(60, 35, 400, 225)
    // Scroll events do not bubble; the document capture listener must refresh
    // measured geometry while the iframe remains selected and idle.
    target.parentElement!.dispatchEvent(new Event("scroll"))
    flushAnimationFrame()

    expect(overlay.style.left).toBe("60px")
    expect(overlay.style.top).toBe("35px")
    expect(caret.style.left).toBe("60px")
    expect(caret.style.top).toBe("35px")
  })

  it.each([30, -20])("resizes an iframe figure vertically by %s pixels, preserving its DOM and undo/redo", async dy => {
    document.body.innerHTML = '<figure><!--keep--><iframe title="Activity" height="180" src="about:blank"></iframe><figcaption>Keep caption</figcaption></figure>'
    const target = document.querySelector("iframe")!
    const figure = document.querySelector("figure")!
    mockRect(target, {width: 320, height: 180})
    mockRect(figure, {width: 320, height: 230})
    selectNode(target)
    expect(feature.target).toBe(figure)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(target).toHaveAttribute("sandbox", "allow-scripts")
    expect(editor.doc.body.toString()).toContain('sandbox="allow-scripts"')
    const original = editor.toHTML(true)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 420, clientY: 280}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 420, clientY: 280 + dy, altKey: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    await mutationsDelivered()
    editor.doc.syncFromDOM()

    expect(figure.style.height).toBe(`${230 + dy}px`)
    expect(target.style.height).toBe("")
    expect(target.style.position).toBe("")
    expect(target.getAttribute("height")).toBe("180")
    expect(target.getAttribute("title")).toBe("Activity")
    expect(target.parentElement!.innerHTML).toContain("<!--keep-->")
    expect(target.nextElementSibling!.textContent).toBe("Keep caption")
    const resized = editor.toHTML(true)
    expect(resized).not.toContain("◆")
    expect(editor.doc.body.toString()).toContain(`height: ${230 + dy}px`)
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(resized)
  })

  it("restores iframe height on cancellation while preserving concurrent changes", () => {
    const target = targetElement("iframe") as HTMLIFrameElement
    target.style.height = "180px"
    mockRect(target, {width: 320, height: 180})
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 420, clientY: 280}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 420, clientY: 310, altKey: true}))
    expect(target.style.height).toBe("210px")
    target.title = "Updated activity"
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(target.style.height).toBe("180px")
    expect(target.style.maxHeight).toBe("")
    expect(target.title).toBe("Updated activity")
    expect(hasPresentationState(document.body, "transform-scaling-nwse")).toBe(false)
  })

  it.each([
    {tag: "audio", captioned: false}, {tag: "audio", captioned: true},
    {tag: "video", captioned: false}, {tag: "video", captioned: true},
  ])("Shift-resizes a $tag player in layout (captioned=$captioned)", ({tag, captioned}) => {
    document.body.innerHTML = captioned
      ? `<figure style="max-height:120px"><${tag} controls></${tag}><!--keep--><figcaption>Keep caption</figcaption></figure>`
      : `<${tag} controls></${tag}>`
    const player = document.querySelector<HTMLMediaElement>(tag)!
    const target = captioned ? document.querySelector("figure")! : player
    const playerHeight = tag === "video" ? 100 : 54
    if(tag === "video") Object.defineProperties(player, {videoWidth: {value: 200}, videoHeight: {value: 100}})
    mockRect(player, {width: 200, height: playerHeight})
    if(captioned) mockRect(target, {width: 220, height: playerHeight + 32})
    if(captioned) captureNode(player)
    else selectNode(target)
    expect(feature.target).toBe(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 160, clientY: 130, shiftKey: true, altKey: true}))

    if(captioned) expect(parseFloat(target.style.width)).toBeLessThan(220)
    else {
      expect(parseFloat(player.style.width)).toBeLessThan(200)
      expect(parseFloat(player.style.width)).toBeGreaterThanOrEqual(tag === "video" ? 140 : 100)
      expect(player.style.height).toBe("auto")
      expect(player.style.getPropertyValue("aspect-ratio") || "").toMatch(tag === "video" ? /^auto 2(?: \/ 1)?$/ : /^$/)
    }
    expect(player.style.getPropertyValue("scale") || "").toBe("")
    expect(target.style.getPropertyValue("scale") || "").toBe("")
    if(captioned) {
      expect(target.style.maxHeight).toBe("none")
      expect(player.hasAttribute("style")).toBe(false)
      expect(target.querySelector("figcaption")?.textContent).toBe("Keep caption")
    }
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(player.hasAttribute("style")).toBe(false)
    expect(target.style.maxHeight).toBe(captioned ? "120px" : "")
  })

  it("resizes the wrapper of a mixed media figure without scaling its player", () => {
    document.body.innerHTML = '<figure><p>Leading content</p><!--keep--><audio controls></audio><figcaption>Caption</figcaption></figure>'
    const figure = document.querySelector("figure")!, player = figure.querySelector("audio")!
    const children = [...figure.childNodes]
    mockRect(figure, {width: 260, height: 150})
    selectNode(figure)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 160, clientY: 130, shiftKey: true, altKey: true}))

    expect(parseFloat(figure.style.width)).toBeLessThan(260)
    expect(figure.style.getPropertyValue("scale") || "").toBe("")
    expect(player.hasAttribute("style")).toBe(false)
    expect([...figure.childNodes]).toEqual(children)
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
  })

  it.each([false, true])("clamps the figure to its child's bounds and box chrome (captioned=%s)", captioned => {
    document.body.innerHTML = `<figure style="box-sizing:border-box; padding:10px; border:2px solid">
      <blockquote style="min-width:120px; max-width:260px; min-height:50px; max-height:140px; margin:4px; padding:3px; border:1px solid"></blockquote>
      ${captioned ? "<figcaption>Caption</figcaption>" : ""}</figure>`
    const figure = document.querySelector("figure")!, child = figure.firstElementChild as HTMLElement
    const original = child.getAttribute("style")
    const caption = figure.querySelector("figcaption")
    if(caption) mockRect(caption, {width: 200, height: 24})
    mockRect(figure, {width: 220, height: 120})
    captureNode(child)
    expect(feature.target).toBe(figure)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 220, clientY: 120}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 10, clientY: 10, shiftKey: true, altKey: true}))
    expect(figure.style.width).toBe("160px")
    expect(figure.style.height).toBe(`${90 + (captioned ? 24 : 0)}px`)
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 600, clientY: 600, shiftKey: true, altKey: true}))
    expect(figure.style.width).toBe("300px")
    expect(figure.style.height).toBe(`${180 + (captioned ? 24 : 0)}px`)
    expect(child.getAttribute("style")).toBe(original)
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
  })

  describe.each(["document", "canvas"])("%s Shift resizing", mode => {
    it.each(["p", "table", "iframe", "demo-widget"])("resizes %s in layout and preserves authored content and undo", async tag => {
      if(mode === "canvas") document.body.className = "ww-canvas"
      const target = targetElement(tag)
      target.innerHTML = tag === "table" ? '<tbody><tr><td>Cell<!--keep--></td></tr></tbody>' : 'Content<!--keep-->'
      if(tag === "demo-widget") target.attachShadow({mode: "open"}).innerHTML = '<button>Widget control</button>'
      target.style.cssText = "width:240px;height:100px"
      if(mode === "canvas") target.style.position = "absolute"
      mockRect(target)
      captureNode(target)
      expect(feature.target).toBe(target)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const original = editor.toHTML(true), content = target.innerHTML
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
      handle.hidden = false
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 340, clientY: 200}))
      const move = (shiftKey: boolean) => movePointer(pointer("pointermove", {pointerId: 3, clientX: 310, clientY: 185, altKey: true, shiftKey}))
      move(false)
      const resizedStyle = target.style.cssText
      move(true)
      expect(target.style.cssText).toBe(resizedStyle)
      expect(target.style.maxWidth).toBe("210px")
      expect(target.style.getPropertyValue("scale")).toBe("")
      move(false)
      expect(target.style.cssText).toBe(resizedStyle)
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
      expect(target.innerHTML).toBe(content)
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      const resized = editor.toHTML(true)
      expect(resized).not.toMatch(/◆|transform-overlay/)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(original)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(resized)
    })

    it("preserves an authored scale when Shift-resizing a widget", () => {
      if(mode === "canvas") document.body.className = "ww-canvas"
      const target = targetElement("demo-widget")
      target.style.cssText = "width:200px;height:100px;scale:1.5"
      mockRect(target)
      captureNode(target)
      const original = target.style.cssText
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
      handle.hidden = false
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 255, clientY: 170, altKey: true, shiftKey: true}))
      expect(target.style.maxWidth).toBe("170px")
      expect(target.style.maxHeight).toBe("80px")
      expect(target.style.getPropertyValue("scale")).toBe("1.5")
      document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
      expect(target.style.cssText).toBe(original)
    })
  })

  describe.each(["canvas", "slides"] as const)("%s resize minimums", mode => {
    function scene() {
      editor.setDocumentLayout(mode, "document")
      return mode === "canvas" ? document.body : document.querySelector<HTMLElement>("section.ww-slide")!
    }

    it.each([
      ["h2", "<h2>Section title</h2>", "96px"],
      ["table", "<table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table>", "192px"],
      ["demo-widget", '<demo-widget style="min-width: 52px"></demo-widget>', "52px"],
    ])("stops shrinking %s at its CSS minimum", (_tag, html, minimum) => {
      const root = scene()
      root.insertAdjacentHTML("beforeend", html)
      const target = root.lastElementChild as HTMLElement
      Object.assign(target.style, {position: "absolute", width: "240px", height: "100px"})
      mockRect(target, {width: 240, height: 100})
      captureNode(target)

      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right-right")!
      expect(handle.hidden).toBe(false)
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 340, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 101, clientY: 150, altKey: true}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

      expect(target.style.width).toBe(minimum)
      expect(target.style.maxWidth).toBe(minimum)
    })

    it("only gives direct native headings and tables default minimums", () => {
      const root = scene()
      root.insertAdjacentHTML("beforeend", `
        <h1 is="demo-heading">Widget</h1>
        <table is="demo-table"></table>
        <demo-widget></demo-widget>
        <div><h2>Nested</h2><table></table></div>
        <h6 style="min-width: 40px">Authored</h6>
      `)
      for(const element of root.querySelectorAll("[is], demo-widget, div > h2, div > table")) {
        expect(getComputedStyle(element).minWidth).toBe("")
      }
      expect(getComputedStyle(root.querySelector("h6")!).minWidth).toBe("40px")
    })
  })

  describe.each(["figure", "demo-widget"])("static %s resizing", tag => {
    it.each(["up-left", "up-right", "down-left", "down-right", "up-up", "right-right", "down-down", "left-left"])("keeps normal flow when dragging %s", direction => {
      const target = targetElement(tag)
      Object.assign(target.style, {width: "100px", height: "50px"})
      if(tag === "demo-widget") target.style.position = "static"
      mockRect(target)
      if(tag === "demo-widget") captureNode(target)
      else selectNode(target)
      const initialPosition = target.style.position
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!
      // Exercise resize geometry for directions hidden by the current document UI.
      handle.hidden = false
      const dx = direction.includes("left") ? 20 : direction.includes("right") ? -20 : 0
      const dy = direction.includes("up") ? 10 : direction.includes("down") ? -10 : 0

      for(const modifiers of [{}, {ctrlKey: true}, {metaKey: true}, {shiftKey: true}, {altKey: true}]) {
        handle.hidden = false
        handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
        movePointer(pointer("pointermove", {pointerId: 3, clientX: 200 + dx, clientY: 150 + dy, ...modifiers}))
        expect(target.style.position).toBe(initialPosition)
        for(const property of ["left", "top", "right", "bottom"]) expect(target.style.getPropertyValue(property)).toBe("")
        if(tag === "figure") {
          if(dx) expect(parseFloat(target.style.width)).toBeLessThan(100)
          else expect(target.style.width).toBe("100px")
          if(dy) expect(parseFloat(target.style.height)).toBeLessThan(50)
          else expect(target.style.height).toBe("50px")
          expect(target.style.getPropertyValue("scale") || "").toBe("")
        }
        else {
          if(dx) expect(parseFloat(target.style.maxWidth)).toBeLessThan(100)
          else expect(target.style.maxWidth).toBe("")
          if(dy) expect(parseFloat(target.style.maxHeight)).toBeLessThan(50)
          else expect(target.style.maxHeight).toBe("")
          expect(target.style.getPropertyValue("scale")).toBe("")
        }
        document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
        expect(target.style.position).toBe(initialPosition)
        expect(target.style.width).toBe("100px")
        expect(target.style.height).toBe("50px")
        expect(target.style.maxWidth).toBe("")
        expect(target.style.maxHeight).toBe("")
        expect(hasPresentationState(document.body, "transform-scaling-ew") || hasPresentationState(document.body, "transform-scaling-ns") || hasPresentationState(document.body, "transform-scaling-nwse") || hasPresentationState(document.body, "transform-scaling-nesw")).toBe(false)
      }
    })
  })

  describe.each([false, true])("edge resizing with capture selection %s", captured => {
    it.each([
      {edge: "right", x: 200, y: 115, dx: -20, dy: 13, width: "80px", height: "", left: "0px", top: "0px"},
      {edge: "left", x: 100, y: 115, dx: 20, dy: 13, width: "80px", height: "", left: "20px", top: "0px"},
      {edge: "up", x: 130, y: 100, dx: 13, dy: 20, width: "", height: "30px", left: "0px", top: "20px"},
      {edge: "down", x: 130, y: 150, dx: 13, dy: -20, width: "", height: "30px", left: "0px", top: "0px"},
    ])("resizes only the $edge axis without changing document insets", ({edge, x, y, dx, dy, width, height, left, top}) => {
      const target = targetElement(captured ? "demo-widget" : "figure")
      const child = target.appendChild(document.createElement(captured ? "unfamiliar-content" : "mark"))
      target.appendChild(document.createComment("keep"))
      target.setAttribute("data-authored", "keep")
      Object.assign(target.style, {position: "relative", width: "100px", height: "50px", left: "0px", top: "0px"})
      mockRect(target)
      if(captured) captureNode(target)
      else selectNode(target)
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${edge}-${edge}`)!
      // Exercise resize geometry for directions hidden by the current document UI.
      handle.hidden = false

      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: x, clientY: y}))
      movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: x + dx, clientY: y + dy}))
      expect(hasPresentationState(document.body, `transform-scaling-${dx === 13 ? "ns" : "ew"}`)).toBe(true)
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

      expect(target.style.maxWidth).toBe(captured ? width : "")
      expect(target.style.maxHeight).toBe(captured ? height : height ? "none" : "")
      expect(target.style.width).toBe(captured ? "100px" : width || "100px")
      expect(target.style.height).toBe(captured ? "50px" : height || "50px")
      expect(target.style.left).toBe("0px")
      expect(target.style.top).toBe("0px")
      expect(target.style.position).toBe("relative")
      expect(target.firstElementChild).toBe(child)
      expect(target.lastChild?.nodeType).toBe(Node.COMMENT_NODE)
      expect(target).toHaveAttribute("data-authored", "keep")
      expect(hasPresentationState(target, "element-selected")).toBe(true)
      expect(editor.features.selection.captureSelectedElement).toBe(captured ? target : null)
      expect(hasPresentationState(document.body, "transform-scaling-ew") || hasPresentationState(document.body, "transform-scaling-ns")).toBe(false)
      editor.doc.syncFromDOM()
      expect(editor.toHTML(true)).not.toContain("transform-overlay-edge")
      expect(editor.doc.body.toString()).not.toContain("transform-overlay-edge")
    })
  })

  it.each([
    {modifiers: {altKey: true}, width: "113px", left: "0px", scale: ""},
    {modifiers: {ctrlKey: true}, width: "130px", left: "0px", scale: ""},
    {modifiers: {shiftKey: true}, width: "110px", left: "0px", scale: ""},
  ])("preserves resize modifiers at edges: $modifiers", ({modifiers, width, left, scale}) => {
    const target = targetElement("blockquote")
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right-right")!
    // Exercise resize geometry for directions hidden by the current document UI.
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 115}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 213, clientY: 115, ...modifiers}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

    expect(target.style.maxWidth).toBe(width)
    expect(target.style.width).toBe("100px")
    expect(target.style.height).toBe("50px")
    // Document resizing never compensates by changing authored insets.
    expect(target.style.left).toBe(left)
    expect(target.style.getPropertyValue("scale")).toBe(scale)
  })

  it.each(["Escape", "pointercancel", "removed"])("cleans up an edge resize on %s", cancellation => {
    const target = targetElement()
    Object.assign(target.style, {position: "relative", width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right-right")!
    // Exercise resize geometry for directions hidden by the current document UI.
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 115}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 220, clientY: 115}))
    expect(target.style.maxWidth).toBe("120px")
    target.style.color = "red"
    if(cancellation === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(cancellation === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    else {
      target.remove()
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 230, clientY: 115}))
    }
    expect(target.style.width).toBe("100px")
    expect(target.style.maxWidth).toBe("")
    expect(target.style.color).toBe("red")
    expect(hasPresentationState(document.body, "transform-scaling-ew") || hasPresentationState(document.body, "transform-scaling-ns")).toBe(false)
  })

  it.each(["horizontal-tb", "vertical-rl", "vertical-lr", "sideways-rl"])("maps resize edges to physical maxima in %s", writingMode => {
    const target = targetElement("demo-widget")
    Object.assign(target.style, {writingMode, width: "100px", height: "50px"})
    mockRect(target)
    selectNode(target)
    const resize = (edge: string, dx: number, dy: number) => {
      const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${edge}-${edge}`)!
      // Exercise resize geometry for directions hidden by the current document UI.
      handle.hidden = false
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 200 + dx, clientY: 150 + dy}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    }
    resize("right", -20, 0)
    expect(target.style.maxWidth).toBe("80px")
    expect(target.style.maxHeight).toBe("")
    resize("down", 0, -20)
    expect(target.style.maxWidth).toBe("80px")
    expect(target.style.maxHeight).toBe("30px")
    expect(target.style.width).toBe("100px")
    expect(target.style.height).toBe("50px")
  })

  it("expands an existing maximum without fixing the widget's dimensions and groups undo/redo", async () => {
    const target = targetElement("demo-widget")
    target.contentEditable = "true"
    Object.assign(target.style, {maxWidth: "100px", maxHeight: "50px"})
    mockRect(target, {width: 300, height: 200})
    selectNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 210, clientY: 160}))
    await mutationsDelivered()
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 220, clientY: 170}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    await mutationsDelivered()

    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.maxHeight).toBe("70px")
    expect(target.style.width).toBe("")
    expect(target.style.height).toBe("")
    expect(target.getBoundingClientRect().width).toBe(120)
    expect(target.style.position).toBe("")
    expect(editor.toHTML(true)).toContain("max-width: 120px")
    expect(editor.doc.body.toString()).toContain("max-width: 120px")
    expect(editor.doc.body.toString()).not.toContain("position:")
    editor.doc.undo()
    await mutationsDelivered()
    // Happy DOM can cache .style after attribute replacement; assert authored DOM.
    expect(document.querySelector("demo-widget")!.getAttribute("style")).toContain("max-width: 100px")
    expect(document.querySelector("demo-widget")!.getAttribute("style")).toContain("max-height: 50px")
    editor.doc.redo()
    await mutationsDelivered()
    expect(document.querySelector("demo-widget")!.getAttribute("style")).toContain("max-width: 120px")
    expect(document.querySelector("demo-widget")!.getAttribute("style")).toContain("max-height: 70px")
    expect(document.querySelector("demo-widget")!.getAttribute("style")).not.toContain("position:")
  })

  it("resizes a float's preferred width and restores it on cancellation and undo", async () => {
    const target = targetElement("blockquote")
    target.style.width = "100px"
    editor.features.manipulation.setFloat(target, "far-right")
    mockRect(target)
    selectNode(target)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const initial = target.getAttribute("style")
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right-right")!
    // Exercise resize geometry for directions hidden by the current document UI.
    handle.hidden = false
    const drag = () => {
      handle.hidden = false
      handle.dispatchEvent(pointer("pointerdown", {pointerId:3, clientX:200, clientY:125}))
      movePointer(pointer("pointermove", {pointerId:3, clientX:240, clientY:125}))
    }
    drag()
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("140px")
    document.dispatchEvent(pointer("pointercancel", {pointerId:3}))
    expect(target.getAttribute("style")).toBe(initial)
    drag()
    document.dispatchEvent(pointer("pointerup", {pointerId:3}))
    await mutationsDelivered()
    const resized = target.getAttribute("style")
    expect(resized).toContain("--ww-float-size: 140px")
    editor.doc.undo()
    await mutationsDelivered()
    expect(document.querySelector("blockquote")!.getAttribute("style")).toBe(initial)
    editor.doc.redo()
    await mutationsDelivered()
    expect(document.querySelector("blockquote")!.getAttribute("style")).toBe(resized)
  })

  it("retains a concurrent maximum while restoring other gesture-owned properties", () => {
    const target = targetElement("demo-widget")
    Object.assign(target.style, {width: "100px", height: "50px", maxWidth: "100px"})
    target.style.setProperty("max-height", "50px", "important")
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 180, clientY: 130}))
    target.style.maxWidth = "90px"
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 170, clientY: 120}))

    expect(target.style.maxWidth).toBe("90px")
    expect(target.style.maxHeight).toBe("50px")
    expect(target.style.getPropertyPriority("max-height")).toBe("important")
    expect(hasPresentationState(document.body, "transform-scaling-nwse")).toBe(false)
  })

  it("constrains an SVG root without altering its authored dimensions or children", () => {
    const target = append(document.createElementNS("http://www.w3.org/2000/svg", "svg"))
    target.setAttribute("width", "100")
    target.setAttribute("height", "50")
    const child = target.appendChild(document.createElementNS(target.namespaceURI, "rect"))
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-right-right")!
    // Exercise resize geometry for directions hidden by the current document UI.
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 180, clientY: 150}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

    expect(target.style.maxWidth).toBe("80px")
    expect(target.style.maxHeight).toBe("")
    expect(target).toHaveAttribute("width", "100")
    expect(target).toHaveAttribute("height", "50")
    expect(target.firstElementChild).toBe(child)
  })

  it("resizes a standalone shape beyond its initial SVG dimensions", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const target = document.querySelector("svg")!
    mockRect(target, {width: 244, height: 244})
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 344, clientY: 344}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 464, clientY: 424}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.width).toBe("364px")
    expect(target.style.height).toBe("324px")
    expect(target).toHaveAttribute("preserveAspectRatio", "none")
    expect(target.querySelector("rect")).toHaveAttribute("width", "240")
    expect($.selectedElement).toBe(target)
  })

  it("disallows starting-view rotation both alone and in a multi-selection", () => {
    document.body.classList.add("ww-canvas")
    const frame = targetElement("div"), other = targetElement()
    frame.classList.add("ww-canvas-starting-view")
    for(const target of [frame, other]) {
      Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
      mockRect(target)
    }
    for(const elements of [[frame], [frame, other]]) {
      if(elements.length === 1) selectNode(frame)
      else { $.selectElements(elements); editor.features.selection.processSelection(undefined, {scrollIntoView: false}) }
      expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-rotator")!.hidden).toBe(true)
      const initial = elements.map(element => element.style.cssText)
      feature.handleRotateStart(new MouseEvent("mousedown", {button: 0, clientX: 150, clientY: 100}))
      feature.handleRotateDrag(new MouseEvent("mousemove", {button: 0, clientX: 200, clientY: 125}))
      feature.handleRotateEnd()
      expect(elements.map(element => element.style.cssText)).toEqual(initial)
    }
    selectNode(other)
    expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-rotator")!.hidden).toBe(false)
    expect(feature.overlay.getAttribute("part")).not.toContain("transform-overlay-starting-view")
  })

  it("rotates only an absolute target in canvas layout", async () => {
    document.body.classList.add("ww-canvas")
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    selectNode(target)
    mockRect(target)
    feature.handleRotateStart(new MouseEvent("mousedown", {button: 0, clientX: 150, clientY: 100}))
    feature.handleRotateDrag(new MouseEvent("mousemove", {button: 0, clientX: 200, clientY: 125}))
    await new Promise(requestAnimationFrame)
    const caret = editor.features.selection.selectionCaret!
    expect(caret.style.transform).toBe(feature.overlay.style.transform)
    expect(new DOMMatrix(caret.style.transform).b).toBeCloseTo(1)
    feature.handleRotateEnd()
    expect(target.style.getPropertyValue("rotate")).toBe("90deg")
    expect(caret.style.transform).toBe(feature.overlay.style.transform)

    target.style.position = "relative"
    feature.updateInfo()
    target.style.removeProperty("rotate")
    feature.handleRotateStart(new MouseEvent("mousedown", {button: 0, clientX: 150, clientY: 100}))
    feature.handleRotateDrag(new MouseEvent("mousemove", {button: 0, clientX: 200, clientY: 125}))
    expect(target.style.getPropertyValue("rotate")).toBe("")
  })

  it("coalesces ordinary rotation and skips geometry reads and writes within a snapped angle", async () => {
    document.body.classList.add("ww-canvas")
    const target = targetElement()
    Object.assign(target.style, {position: "absolute", width: "100px", height: "50px", left: "0px", top: "0px"})
    mockRect(target)
    selectNode(target)
    await mutationsDelivered()
    const {layout, canvas, selection} = editor.features
    const initial = target.style.cssText
    const minimap = vi.spyOn(canvas, "setMinimapRefreshPaused")
    feature.handleRotateStart(new MouseEvent("mousedown", {button: 0, clientX: 150, clientY: 100}))
    expect(minimap).toHaveBeenLastCalledWith(true)
    await mutationsDelivered()
    const refreshLayout = vi.spyOn(layout, "refresh")
    const refreshFigures = vi.spyOn(layout, "refreshFigureLayout")
    const update = vi.spyOn(feature, "updateInfo")
    const process = vi.spyOn(selection, "processSelection")
    const read = vi.mocked(target.getBoundingClientRect).mockClear()
    const observer = new MutationObserver(() => {})
    observer.observe(target, {attributes: true, attributeFilter: ["style"]})
    try {
      const drag = (x: number, y: number) => feature.handleRotateDrag(new MouseEvent("mousemove", {clientX: x, clientY: y}))
      drag(151, 99)
      expect(observer.takeRecords()).toHaveLength(0)
      expect(read).not.toHaveBeenCalled()
      drag(190, 125)
      expect(target.style.getPropertyValue("rotate")).toBe("90deg")
      expect(observer.takeRecords().length).toBeGreaterThan(0)
      read.mockClear()
      drag(191, 125)
      drag(192, 126)
      expect(observer.takeRecords()).toHaveLength(0)
      expect(read).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
      expect(refreshLayout).not.toHaveBeenCalled()
      expect(refreshFigures).toHaveBeenCalledTimes(1)
      expect(refreshFigures).toHaveBeenCalledWith(target)
      editor.doc.syncFromDOM()
      await mutationsDelivered()
      expect(process).not.toHaveBeenCalled()
      await new Promise(requestAnimationFrame)
      expect(update).toHaveBeenCalledOnce()
      expect(new DOMMatrix(feature.overlay.style.transform).b).toBeCloseTo(1)
      document.dispatchEvent(new KeyboardEvent("keydown", {bubbles: true, key: "Escape"}))
      expect(target.style.cssText).toBe(initial)
      expect(minimap).toHaveBeenLastCalledWith(false)
      expect(hasPresentationState(document.body, "transform-rotating")).toBe(false)
    }
    finally { observer.disconnect() }
  })
})
