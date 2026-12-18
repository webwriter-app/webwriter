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
let floatStylesheet: HTMLStyleElement

beforeEach(() => {
  ({editor, feature, floatStylesheet} = setup())
})

afterEach(() => {
  vi.restoreAllMocks()
  teardown()
})

it("defines the theme tokens the editor stylesheet uses without fallbacks", () => {
  // Read the source because Happy DOM omits ::part rules from the CSSOM.
  const tokens = new Set(Array.from(editorStyles.matchAll(/var\(\s*(--sl-[\w-]+)\s*\)/g), match => match[1]))
  const rootStyles = getComputedStyle(document.documentElement)
  expect([...tokens].filter(token => !rootStyles.getPropertyValue(token).trim())).toEqual([])
})

it.each(["button", "[popover]"])("keeps a selected popup %s free of transform controls", selector => {
  document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Open</button><span id="note" popover>Content</span></span></p>'
  const part = document.querySelector(selector)!
  editor.features.selection.selectElement(part)
  expect($.selectedElement).toBe(part)
  expect(feature.target).toBeNull()
  expect(feature.overlay).toHaveAttribute("visibility", "hidden")
})

/** Happy-dom has no layout. Keep the rect tied to authored offsets so the
 * movement/resize code still exercises its geometry calculations. */

it("anchors ordinary flow frames and retains measured geometry during transformation", () => {
  const target = targetElement()
  mockRect(target)
  selectNode(target)
  feature.updateInfo()
  expect(feature.overlay.style.left).toBe("")
  expect(feature.overlay.style.top).toBe("")
  expect(feature.overlay.getAttribute("part")).toContain("anchor-control-")
  vi.mocked(target.getBoundingClientRect).mockReturnValue(new DOMRect(100, 10, 100, 50))
  document.dispatchEvent(new Event("scroll"))
  expect(feature.overlay.getAttribute("part")).toContain("transform-overlay-at-top")
  expect(feature.overlay.style.top).toBe("")
  target.style.setProperty("rotate", "12deg")
  feature.updateInfo()
  expect(feature.overlay.style.transform).toContain("matrix(")
  expect(feature.overlay.style.left).not.toBe("")
  target.style.removeProperty("rotate")
  feature.updateInfo()
  expect(feature.overlay.style.left).toBe("")
  const binding = feature.overlay.getAttribute("part")!.split(/\s+/).find(value => value.startsWith("anchor-control-"))!
  feature.clearTransform()
  expect(feature.overlay.getAttribute("part")).not.toContain(binding)
})

it.each(["left", "right"])("connects a %s float to the opposite edge of its live flow anchor", async side => {
  document.body.innerHTML = `<blockquote><p id="before">Before</p><blockquote style="float:${side}">Selected float</blockquote>
    <!-- Keep this comment --><blockquote class="ww-float-left">Another float</blockquote><p id="after">After</p></blockquote>`
  const target = document.querySelector<HTMLQuoteElement>("blockquote blockquote")!
  const before = document.querySelector<HTMLElement>("#before")!
  const after = document.querySelector<HTMLElement>("#after")!
  const floatLeft = side === "left" ? 40 : 710
  mockRect(target, {left: floatLeft, top: 250})
  mockRect(before, {left: 180, top: 75, width: 500})
  mockRect(after, {left: 200, top: 150, width: 480})
  selectNode(target)
  const line = feature.overlay.querySelector<SVGLineElement>('[part="transform-overlay-float-anchor"] line')!
  expect(line.style.display).toBe("")
  expect(Number(line.getAttribute("x2")) + floatLeft).toBe(side === "left" ? 680 : 200)
  expect(Number(line.getAttribute("y2")) + 250).toBe(150)
  expect(editor.toHTML(true)).not.toContain("transform-overlay-float-anchor")
  expect(editor.doc.body.toString()).not.toContain("transform-overlay-float-anchor")

  // An edit can move the float after the last flow block without reselecting it.
  after.after(target)
  await mutationsDelivered()
  expect(Number(line.getAttribute("x2")) + floatLeft).toBe(side === "left" ? 680 : 200)
  expect(Number(line.getAttribute("y2")) + 250).toBe(200)
  feature.clearTransform()
  expect(line.style.display).toBe("none")
})

it("refreshes a pinned float's anchor on scroll and hides it when the float collapses into flow", () => {
  document.body.innerHTML = '<blockquote class="ww-float-left" style="position:sticky">Float</blockquote><p>Prose</p>'
  const target = document.querySelector("blockquote")!
  const prose = document.querySelector("p")!
  mockRect(target, {left: 25, top: 16})
  mockRect(prose, {left: 150, top: 120, width: 500})
  selectNode(target)
  const line = feature.overlay.querySelector<SVGLineElement>('[part="transform-overlay-float-anchor"] line')!
  expect(Number(line.getAttribute("y2"))).toBe(104)
  vi.mocked(prose.getBoundingClientRect).mockReturnValue(new DOMRect(150, -20, 500, 50))
  document.dispatchEvent(new Event("scroll"))
  expect(Number(line.getAttribute("y2"))).toBe(-36)
  target.classList.add("ww-float-none")
  feature.updateInfo()
  expect(line.style.display).toBe("none")
})

it("switches an idle selection between anchored and masked outlines as a sticky float overlaps it", () => {
  document.body.innerHTML = '<blockquote style="float:left;position:sticky">Pinned</blockquote><p>Selected</p>'
  const pin = document.querySelector("blockquote")!
  const target = document.querySelector("p")!
  mockRect(target, {left: 0, top: 240, width: 400, height: 150})
  vi.spyOn(pin, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 16, 100, 120))
  selectNode(target)
  flushAnimationFrame()

  const caret = editor.features.selection.selectionCaret!
  const mask = () => caret.querySelector('[part~="selection-float-outline"] mask path')
  expect(caret).toHaveAttribute("part", expect.stringContaining("selection-caret-anchored"))
  expect(mask()).toBeNull()

  vi.mocked(target.getBoundingClientRect).mockReturnValue(new DOMRect(0, 40, 400, 150))
  document.dispatchEvent(new Event("scroll"))
  flushAnimationFrame()
  expect(mask()).not.toBeNull()
  expect(caret.style.top).toBe("40px")

  vi.mocked(target.getBoundingClientRect).mockReturnValue(new DOMRect(0, 240, 400, 150))
  document.dispatchEvent(new Event("scroll"))
  flushAnimationFrame()
  expect(mask()).toBeNull()
  expect(caret).toHaveAttribute("part", expect.stringContaining("selection-caret-anchored"))
  expect($.selectedElement).toBe(target)
})

it("finishes a stable text resize without reprocessing the unchanged node selection", () => {
  const target = targetElement()
  mockRect(target)
  selectNode(target)
  const selection = vi.spyOn(editor.features.selection, "processSelection")
  const handle = feature.overlay.querySelector<HTMLElement>('[data-transform-mode="scale"][data-resize-direction*="right"]')!
  const start = new MouseEvent("mousedown", {button: 0, clientX: 200, clientY: 125})
  Object.defineProperty(start, "composedPath", {value: () => [handle]})
  feature.handleScaleStart(start)
  feature.handleScaleDrag(new MouseEvent("mousemove", {button: 0, clientX: 220, clientY: 125}))
  feature.handleScaleEnd()
  expect(selection).not.toHaveBeenCalled()
  expect($.selectedElement).toBe(target)
  expect(feature.target).toBe(target)
  expect(hasPresentationState(target, "element-selected")).toBe(true)
})

it("hides transforms for a zero-area widget host and recovers when its live box returns", () => {
  const target = targetElement("self-positioned-widget")
  target.attachShadow({mode: "open"}).innerHTML = '<div style="position:absolute;width:200px;height:100px">Popup</div>'
  let rect = new DOMRect(31, 20, 0, 0)
  vi.spyOn(target, "getBoundingClientRect").mockImplementation(() => rect)
  feature.startTransform(target)
  expect(feature.target).toBe(target)
  expect(feature.overlay.getAttribute("visibility")).toBe("hidden")

  rect = new DOMRect(100, 100, 200, 100)
  feature.updateInfo()
  expect(feature.overlay.hasAttribute("visibility")).toBe(false)

  rect = new DOMRect(31, 20, 0, 0)
  feature.updateInfo()
  expect(feature.overlay.getAttribute("visibility")).toBe("hidden")
  expect(target.hasAttribute("style")).toBe(false)
})

it.each(["node", "capture"])("fits %s selection and affordances to a contents widget's rendered boxes", mode => {
  const container = targetElement("test-contents-container")
  const target = document.createElement("test-contents-widget")
  container.replaceChildren(target)
  target.style.display = "contents"
  target.style.width = "100%"
  target.innerHTML = "<p>Event details</p>"
  const root = target.attachShadow({mode: "open"})
  root.innerHTML = '<style>.ignored { display:none }</style><div>Dot</div><section style="display:contents"><slot style="display:contents"></slot></section><aside style="display:none">Hidden</aside>'
  const dot = root.querySelector("div")!, details = target.querySelector("p")!
  vi.spyOn(dot, "getBoundingClientRect").mockReturnValue(new DOMRect(600, 100, 20, 90))
  let detailsRect = new DOMRect(620, 100, 680, 90)
  vi.spyOn(details, "getBoundingClientRect").mockImplementation(() => detailsRect)
  vi.spyOn(root.querySelector("aside")!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 2000, 2000))
  const html = target.outerHTML
  if(mode === "capture") captureNode(target)
  else selectNode(target)
  feature.updateInfo()
  expect(feature.target).toBe(target)
  expect(feature.boxGeometry(target).rect).toEqual(new DOMRect(600, 100, 700, 90))
  expect(feature.overlay).not.toHaveAttribute("visibility")
  expect(feature.overlay.style.left).toBe("600px")
  expect(feature.overlay.style.width).toBe("700px")
  const caret = editor.features.selection.selectionCaret!
  expect(caret.style.left).toBe("600px")
  expect(caret.style.height).toBe("90px")
  expect(caret.getAttribute("part")).not.toContain("selection-caret-anchored")
  expect(feature.overlay.querySelector<HTMLElement>('[data-resize-direction="down-right"]')!.hidden).toBe(false)
  expect(feature.overlay.querySelector<HTMLElement>('[id="◆transform-overlay-delete"]')!.hidden).toBe(false)
  detailsRect = new DOMRect(620, 100, 680, 140)
  feature.updateInfo()
  expect(caret.style.height).toBe("140px")
  expect(target.outerHTML).toBe(html)
  editor.features.selection.selectDropRange(document.createRange())
  expect(caret.style.left).toBe("")
  expect(feature.overlay).toHaveAttribute("visibility", "hidden")
})

describe("widget resize rules", () => {
  it.each(["element", "capture"])("hides event resizing and ignores resize attempts for %s selection", kind => {
    editor.schema.extendWidgets([{tagName: "fixed-event", editingConfig: {content: "flow*", resize: "none"}}])
    const event = targetElement("fixed-event")
    mockRect(event, {width: 200, height: 100})
    if(kind === "capture") captureNode(event)
    else selectNode(event)
    const handles = Array.from(feature.overlay.querySelectorAll<HTMLElement>('.◆transform-overlay-scale'))
    expect(handles.length).toBeGreaterThan(0)
    expect(handles.every(handle => handle.hidden)).toBe(true)
    const original = event.getAttribute("style")
    const handle = feature.overlay.querySelector<HTMLElement>('#◆transform-overlay-scale-down-right')!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 100}))
    movePointer(pointer("pointermove", {pointerId: 3, buttons: 1, clientX: 300, clientY: 200}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3, clientX: 300, clientY: 200}))
    expect(event.getAttribute("style")).toBe(original)
  })
})

describe("text container resizing", () => {
  it("coalesces live resize geometry and still processes an unrelated shared change", async () => {
    const target = targetElement()
    const other = targetElement()
    mockRect(target)
    const frames = new Map<number, FrameRequestCallback>()
    let nextFrame = 0
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => {
      frames.set(++nextFrame, callback)
      return nextFrame
    })
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id) })
    const tick = () => {
      for(const [id, callback] of [...frames]) if(frames.delete(id)) callback(0)
    }
    selectNode(target)
    editor.doc.syncFromDOM()
    await mutationsDelivered()
    const handle = feature.overlay.querySelector<HTMLElement>(".◆transform-overlay-scale:not([hidden])")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 9, clientX: 200, clientY: 150}))
    expect(feature.stableSingleTransformTarget()).toBe(target)
    await mutationsDelivered()
    const refresh = vi.spyOn(feature, "updateInfo")
    const selection = vi.spyOn(editor.features.selection, "processSelection")
    const direction = handle.dataset.resizeDirection!.includes("right") ? -1 : 1
    for(const delta of [10, 20]) document.dispatchEvent(pointer("pointermove", {pointerId: 9, clientX: 200 + delta * direction, clientY: 150}))
    editor.doc.syncFromDOM()
    await mutationsDelivered()
    expect(selection).not.toHaveBeenCalled()
    expect(target.style.maxWidth).toBe("")
    expect(refresh).not.toHaveBeenCalled()
    tick()
    expect(target.style.maxWidth).toBe("80px")
    expect(refresh).toHaveBeenCalledOnce()
    expect(feature.overlay.style.width).toBe("")
    expect(editor.features.selection.selectionCaret).toHaveAttribute("part", expect.stringContaining("selection-caret-anchored"))
    tick()
    expect(refresh).toHaveBeenCalledTimes(2)
    tick()
    expect(refresh).toHaveBeenCalledTimes(2)

    other.setAttribute("title", "External edit")
    editor.doc.syncFromDOM()
    await mutationsDelivered()
    expect(selection).toHaveBeenCalled()
    document.dispatchEvent(pointer("pointercancel", {pointerId: 9}))
    expect(target.style.maxWidth).toBe("")
    expect(other.title).toBe("External edit")
  })

  describe("document layout", () => {
    it("gives resized popup content an explicit width so its bubble can grow", () => {
      document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Open</button></span></p><div class="ww-popup-content" id="note" popover="auto"><p>Short</p></div>'
      const target = document.querySelector<HTMLElement>(".ww-popup-content > p")!
      mockRect(target)
      captureNode(target)
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!

      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 125}))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 240, clientY: 125}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

      expect(target.style.width).toBe("140px")
      expect(target.style.maxWidth).toBe("140px")
      expect(document.querySelector(".ww-popup-content")?.parentElement).toBe(document.body)
    })

    it.each(["p", "h1", "h2", "h3", "h4", "h5", "h6"])("keeps the bottom-right handle horizontal for %s and lets height follow content", async tag => {
      const target = targetElement(tag)
      target.id = "text-container"
      target.innerHTML = 'Text <em>with formatting</em><!--keep--><unfamiliar-inline>and content</unfamiliar-inline>'
      const children = Array.from(target.childNodes)
      Object.assign(target.style, {width: "200px", height: "50px", minHeight: "40px", maxHeight: "60px"})
      mockRect(target, {width: 200})
      captureNode(target)
      const visible = Array.from(feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale:not([hidden])"), handle => handle.dataset.resizeDirection)
      expect(visible).toEqual(["down-right"])
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const initial = editor.toHTML(true)
      const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
      handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 125}))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 260, clientY: 300, shiftKey: true}))
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
      expect(target.style.maxWidth).toBe("160px")
      expect(target.style.height).toBe("auto")
      expect(target.style.minHeight).toBe("0px")
      expect(target.style.maxHeight).toBe("none")
      expect(target.style.getPropertyValue("scale")).toBe("")
      expect(Array.from(target.childNodes)).toEqual(children)
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      const resized = editor.toHTML(true)
      expect(resized).not.toContain("◆")
      expect(editor.doc.body.toString()).not.toContain("◆")
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(initial)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(resized)
    })
  })

  describe.each(["canvas", "slides"] as const)("%s layout", mode => {
    function freeformText(tag: string) {
      let target: HTMLElement | MathMLElement = targetElement(tag === "math" ? "p" : tag)
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      if(tag === "math") {
        const formula = document.createElementNS(MATH_NAMESPACE, "math")
        target.replaceWith(formula)
        target = formula
        target.setAttribute("display", "block")
        const identifier = document.createElementNS(MATH_NAMESPACE, "mi")
        identifier.textContent = "x"
        target.append(identifier)
      }
      else target.innerHTML = 'Text <em>with formatting</em><!--keep--><unfamiliar-inline>and content</unfamiliar-inline>'
      if(mode === "slides") editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
      Object.assign(target.style, {width: "200px", height: "100px", left: "0px", top: "0px"})
      mockRect(target)
      captureNode(target)
      return target
    }

    it.each(["p", "h1", "h2", "h3", "h4", "h5", "h6", "math"])("offers all corners and edge midpoints for %s", tag => {
      freeformText(tag)
      const handles = Array.from(feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale:not([hidden])"))
      expect(handles.map(handle => handle.dataset.resizeDirection).sort()).toEqual([
        "down-down", "down-left", "down-right", "left-left", "right-right", "up-left", "up-right", "up-up",
      ])
      for(const handle of handles) expect(handle.getAttribute("part")).not.toContain("transform-overlay-scale-text")
    })

    it.each(["up-left", "up-up", "up-right", "right-right", "down-right", "down-down", "down-left", "left-left"])("resizes text with %s while anchoring the opposite edge", async direction => {
      const target = freeformText("p"), children = Array.from(target.childNodes)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const initial = editor.toHTML(true), before = target.getBoundingClientRect()
      const x = direction.includes("left") ? -1 : direction.includes("right") ? 1 : 0
      const y = direction.includes("up") ? -1 : direction.includes("down") ? 1 : 0
      const drag = () => {
        feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!
          .dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 150}))
        movePointer(pointer("pointermove", {pointerId: 3, clientX: 200 + x * 40, clientY: 150 + y * 30}))
      }
      drag()
      document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
      expect(editor.toHTML(true)).toBe(initial)
      drag()
      document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
      const after = target.getBoundingClientRect()
      expect(after.width).toBe(200 + (x ? 40 : 0))
      expect(after.height).toBe(100 + (y ? 30 : 0))
      expect(x < 0 ? after.right : after.left).toBe(x < 0 ? before.right : before.left)
      expect(y < 0 ? after.bottom : after.top).toBe(y < 0 ? before.bottom : before.top)
      expect(Array.from(target.childNodes)).toEqual(children)
      expect(document.body.className).not.toContain("◆transform-scaling")
      await mutationsDelivered()
      editor.doc.syncFromDOM()
      const resized = editor.toHTML(true)
      expect(resized).not.toMatch(/◆|transform-overlay/)
      expect(editor.doc.body.toString()).not.toMatch(/◆|transform-overlay/)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(initial)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(resized)
    })
  })

  it.each(["Escape", "pointercancel", "removed"])("restores height constraints and cleans markers on %s", cancellation => {
    const target = targetElement("p")
    Object.assign(target.style, {height: "50px", minHeight: "40px", maxHeight: "60px"})
    const initial = target.style.cssText
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 125}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 180, clientY: 300}))
    expect(target.style.height).toBe("auto")
    target.title = "Concurrent edit"
    if(cancellation === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(cancellation === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    else {
      target.replaceWith(document.createElement("p"))
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 160, clientY: 300}))
    }
    expect(target.style.cssText).toBe(initial)
    expect(target.title).toBe("Concurrent edit")
    expect(document.body.className).not.toContain("◆transform-scaling")
  })

  it("ignores vertical drags and preserves customized built-in widget resizing", () => {
    const target = targetElement("h2")
    mockRect(target)
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 150, clientY: 150}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 150, clientY: 190}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.hasAttribute("style")).toBe(false)
    target.setAttribute("is", "heading-widget")
    feature.updateInfo()
    expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!.hidden).toBe(false)
    expect(handle.getAttribute("part")).not.toContain("transform-overlay-scale-text")
  })
})

describe("embedded canvas", () => {
  function block() {
    editor.schema.extendWidgets([{tagName: "drawing-block", editingConfig: {content: "flow*", resize: "both", layout: {viewport: "infinite"}}}])
    const host = append(document.createElement("drawing-block"))
    Object.defineProperty(host, "editingSurface", {get: () => host})
    host.attachShadow({mode: "open"}).innerHTML = "<slot></slot>"
    mockRect(host, {width: 500, height: 320})
    return host
  }

  it("deletes the captured block with its contents and restores both on undo", () => {
    const host = block()
    host.innerHTML = '<p style="position:absolute;left:40px;top:20px">Keep</p>'
    const after = targetElement("p")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    captureNode(host)
    feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!.click()
    expect(host.isConnected).toBe(false)
    expect(after.isConnected).toBe(true)
    expect(feature.target).toBeNull()
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("drawing-block > p")?.textContent).toBe("Keep")
  })

  it("resizes from the bottom edge without changing the width or moving items", () => {
    const host = block()
    host.innerHTML = '<p style="position:absolute;left:40px;top:20px">Keep</p>'
    const content = host.innerHTML
    captureNode(host)
    const edge = feature.overlay.querySelector<HTMLElement>('[part~="transform-overlay-edge-down"]')!
    expect(edge.draggable).toBe(false)
    edge.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 180, clientY: 420}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 240, clientY: 520}))
    expect(host.style.height).toBe("420px")
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 260, clientY: 300}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(host.style.height).toBe("200px")
    expect(host.style.maxWidth).toBe("")
    expect(host.innerHTML).toBe(content)
  })

  it("snaps on the permanent canvas grid without painting a second set of dots", () => {
    const host = block()
    const item = host.appendChild(document.createElement("div"))
    item.style.cssText = "position:absolute;left:20px;top:20px;width:40px;height:20px"
    mockRect(item, {left: 120, top: 120, width: 40, height: 20})
    selectNode(item)
    feature.handleMoveStart(pointer("pointerdown", {pointerId: 7, clientX: 130, clientY: 130}))
    movePointer(pointer("pointermove", {pointerId: 7, clientX: 152, clientY: 151}))
    const overlay = editor.appendix.querySelector('[part="transform-movement-overlay"]')
    expect(overlay).not.toBeNull()
    expect(overlay!.querySelector('[part="transform-grid"]')).toBeNull()
    expect(item.style.left).toBe("40px")
    document.dispatchEvent(pointer("pointerup", {pointerId: 7}))
  })
})

it("resizes a quiz inside a board card vertically without squeezing its question", async () => {
  expect(editor.setDocumentLayout("board", "document")).toBe(true)
  const card = document.querySelector<HTMLElement>(".ww-board-card")!
  const quiz = document.createElement("webwriter-quiz")
  quiz.innerHTML = "<webwriter-task><webwriter-task-prompt>Question</webwriter-task-prompt><!--keep--></webwriter-task>"
  card.append(quiz)
  mockRect(quiz, {width: 200, height: 100})
  captureNode(quiz)
  const visible = Array.from(feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale:not([hidden])"), handle => handle.dataset.resizeDirection)
  expect(visible).toEqual(["down-down"])
  const corner = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
  expect(corner.hidden).toBe(true)
  corner.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
  movePointer(pointer("pointermove", {pointerId: 3, clientX: 100, clientY: 240}))
  expect(quiz.hasAttribute("style")).toBe(false)

  const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-down")!
  handle.dispatchEvent(pointer("pointerdown", {pointerId: 4, clientX: 200, clientY: 200}))
  movePointer(pointer("pointermove", {pointerId: 4, clientX: 100, clientY: 240}))
  document.dispatchEvent(pointer("pointerup", {pointerId: 4}))
  expect(quiz.style.maxWidth).toBe("")
  expect(quiz.style.maxHeight).toBe("140px")
  expect(quiz.innerHTML).toContain("<!--keep-->")
  await mutationsDelivered()
  editor.doc.syncFromDOM()
  expect(editor.toHTML(true)).not.toContain("◆")
})

describe("block formula affordances", () => {
  function formula(display = "block") {
    document.body.innerHTML = "<p>After</p>"
    // Happy DOM's HTML parser does not enter the MathML namespace.
    const target = document.createElementNS(MATH_NAMESPACE, "math") as MathMLElement
    target.setAttribute("display", display)
    const fraction = document.createElementNS(MATH_NAMESPACE, "mfrac")
    const numerator = document.createElementNS(MATH_NAMESPACE, "mi")
    numerator.textContent = "x"
    const denominator = document.createElementNS(MATH_NAMESPACE, "mn")
    denominator.textContent = "2"
    fraction.append(numerator, denominator)
    target.append(document.createComment("keep"), fraction)
    document.body.prepend(target)
    return target
  }

  it.each([false, true])("shows standard block controls for capture=%s and preserves the formula through captioning", async captured => {
    const target = formula()
    const children = Array.from(target.childNodes)
    mockRect(target)
    captured ? captureNode(target) : selectNode(target)
    expect(feature.target).toBe(target)
    for(const name of ["mover", "caption", "delete"]) {
      expect(feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${name}`)!.hidden).toBe(false)
    }
    expect(feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!.draggable).toBe(true)
    const handles = Array.from(feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale:not([hidden])"))
    expect(handles.map(handle => handle.dataset.resizeDirection)).toEqual(["down-right"])
    expect(handles[0].getAttribute("part")).toContain("transform-overlay-scale-text")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-caption")!.click()
    expect(target.parentElement!.localName).toBe("figure")
    expect(target.nextElementSibling!.localName).toBe("figcaption")
    expect(Array.from(target.childNodes)).toEqual(children)
    expect(feature.target).toBe(target.parentElement)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(document.querySelector("figure")).toBeNull()
    editor.doc.redo()
    expect(document.querySelector("figure math")).toBeTruthy()
  })

  it("resizes only horizontally, ignoring Shift and vertical movement, and supports undo", async () => {
    const target = formula()
    Object.assign(target.style, {width: "200px", height: "50px", minHeight: "40px", maxHeight: "60px"})
    mockRect(target, {width: 200})
    selectNode(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const initial = editor.toHTML(true)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 125}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 300, clientY: 300}))
    expect(target.style.maxWidth).toBe("")
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 260, clientY: 300, shiftKey: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.maxWidth).toBe("160px")
    expect(target.style.height).toBe("auto")
    expect(target.style.minHeight).toBe("")
    expect(target.style.maxHeight).toBe("none")
    expect(target.style.getPropertyValue("scale")).toBe("")
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const resized = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(initial)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(resized)
  })

  it("deletes the formula using the block control", () => {
    const target = formula()
    captureNode(target)
    feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-delete")!.click()
    expect(target.isConnected).toBe(false)
    expect(document.querySelector("p")!.textContent).toBe("After")
    expect(feature.target).toBeNull()
    expect(target.className).not.toContain("◆transform-target")
  })

  it("excludes inline formulas and MathML descendants and clears controls after concurrent replacement", async () => {
    const target = formula()
    selectNode(target)
    target.replaceWith(document.createElement("p"))
    await mutationsDelivered()
    expect(feature.target).not.toBe(target)
    expect(target.className).not.toContain("◆transform-target")
    const inline = formula("inline")
    feature.syncSelection(inline)
    expect(feature.target).toBeNull()
    feature.startTransform(inline.querySelector("mi")!)
    expect(feature.target).toBeNull()
  })
})

it("uses an explicit image width when resized inside popup content", () => {
  document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Open</button></span></p><div class="ww-popup-content" id="note" popover="auto"><img alt="Image"></div>'
  const target = document.querySelector<HTMLImageElement>(".ww-popup-content > img")!
  Object.assign(target.style, {width: "100px", height: "50px"})
  mockRect(target)
  selectNode(target)
  const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!

  handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 200, clientY: 125}))
  movePointer(pointer("pointermove", {pointerId: 3, clientX: 240, clientY: 125}))
  document.dispatchEvent(pointer("pointerup", {pointerId: 3}))

  expect(target.style.width).toBe("140px")
  expect(target.style.maxWidth).toBe("140px")
})

describe.each(["img", "picture"])("%s stretching", tag => {
  function imageTarget() {
    const target = targetElement(tag)
    if(tag === "picture") target.innerHTML = '<source srcset="alternate.png"><!--keep--><img alt="Keep description">'
    const image = (tag === "picture" ? target.querySelector("img")! : target) as HTMLImageElement
    image.style.objectFit = "contain"
    Object.assign(target.style, {width: "200px", height: "100px"})
    mockRect(target, {width: 200, height: 100})
    selectNode(target)
    return {target, image}
  }

  it("stops proportional resizing at the CSS minimum width and grows again", () => {
    const {target} = imageTarget()
    target.style.minWidth = "120px"
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    const move = (clientX: number, clientY: number) => movePointer(pointer("pointermove",
      {pointerId: 3, clientX, clientY, shiftKey: true, altKey: true}))

    move(160, 175)
    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.maxHeight).toBe("60px")
    expect(target.style.aspectRatio).toBe("120 / 60")
    move(240, 170)
    expect(target.style.maxWidth).toBe("140px")
    expect(target.style.maxHeight).toBe("70px")
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.minWidth).toBe("120px")
  })

  it.each([{dx: 60, dy: -20}, {dx: -40, dy: 30}, {dx: 0, dy: 40}, {dx: 40, dy: 0}])("changes dimensions independently by $dx/$dy and preserves undo", async ({dx, dy}) => {
    const {target, image} = imageTarget()
    const children = Array.from(target.childNodes)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 300 + dx, clientY: 200 + dy, altKey: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.maxWidth).toBe(`${200 + dx}px`)
    expect(target.style.maxHeight).toBe(`${100 + dy}px`)
    expect(target.style.width).toBe("100%")
    expect(target.style.height).toBe("auto")
    expect(target.style.aspectRatio).toBe(`${200 + dx} / ${100 + dy}`)
    expect(image.style.objectFit).toBe("fill")
    if(tag === "picture") {
      expect(image.style.width).toBe("100%")
      expect(image.style.height).toBe("100%")
    }
    expect(Array.from(target.childNodes)).toEqual(children)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const resized = editor.toHTML(true)
    expect(resized).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(resized)
  })

  it.each([
    {direction: "down-right", dx: 60, dy: -20, width: 260, height: 130},
    {direction: "down-right", dx: -60, dy: -10, width: 140, height: 70},
    {direction: "down-right", dx: 0, dy: 40, width: 280, height: 140},
    {direction: "right-right", dx: 40, dy: 0, width: 240, height: 120},
    {direction: "down-down", dx: 0, dy: -20, width: 160, height: 80},
    {direction: "up-left", dx: -40, dy: 10, width: 240, height: 120},
  ])("keeps proportions with Shift at $direction ($dx/$dy) and preserves undo", async ({direction, dx, dy, width, height}) => {
    const {target} = imageTarget()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const handle = feature.overlay.querySelector<HTMLElement>(`#◆transform-overlay-scale-${direction}`)!
    // Exercise resize geometry for directions hidden by the current document UI.
    handle.hidden = false
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 300 + dx, clientY: 200 + dy, shiftKey: true, altKey: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.maxWidth).toBe(`${width}px`)
    expect(target.style.maxHeight).toBe(`${height}px`)
    expect(target.style.aspectRatio).toBe(`${width} / ${height}`)
    expect(target.style.getPropertyValue("scale")).toBe("")
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const resized = editor.toHTML(true)
    expect(resized).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(resized)
  })

  it("switches between proportional and free resizing during one gesture", () => {
    const {target} = imageTarget()
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    const move = (shiftKey: boolean) => movePointer(pointer("pointermove", {pointerId: 3, clientX: 360, clientY: 180, shiftKey, altKey: true}))
    move(false)
    expect(target.style.aspectRatio).toBe("260 / 80")
    move(true)
    expect(target.style.aspectRatio).toBe("260 / 130")
    move(false)
    expect(target.style.aspectRatio).toBe("260 / 80")
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(target.style.width).toBe("200px")
    expect(target.style.height).toBe("100px")
    expect(target.style.aspectRatio).toBe("")
  })

  it.each(["Escape", "pointercancel", "replace", "concurrent", "destroy"])("restores owned image styles on %s", cancellation => {
    const {target, image} = imageTarget()
    const original = target.style.cssText, imageOriginal = image.style.cssText
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 340, clientY: 180}))
    image.title = "Concurrent edit"
    if(cancellation === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(cancellation === "pointercancel") document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    else if(cancellation === "destroy") editor.destroy()
    else {
      if(cancellation === "replace") image.replaceWith(document.createElement("img"))
      else image.style.objectFit = "cover"
      movePointer(pointer("pointermove", {pointerId: 3, clientX: 350, clientY: 180}))
    }
    if(cancellation === "concurrent") {
      expect(image.style.objectFit).toBe("cover")
      image.style.objectFit = "contain"
    }
    expect(target.style.cssText).toBe(original)
    expect(image.style.cssText).toBe(imageOriginal)
    expect(image.title).toBe("Concurrent edit")
    expect(document.body.className).not.toContain("◆transform-scaling")
  })
})

describe("resize alignment", () => {
  it("clamps a floated widget to its stylesheet minimum width", () => {
    floatStylesheet.textContent += " demo-widget { min-width: 120px }"
    const target = targetElement("demo-widget")
    Object.assign(target.style, {width: "200px", height: "100px", float: "right"})
    mockRect(target, {width: 200, height: 100})
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-left")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 100, clientY: 200}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 270, clientY: 180, altKey: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("120px")
    expect(target.style.minWidth).toBe("")
  })

  it.each([
    {marginLeft: "0px", marginRight: "auto", float: "none", corner: "down-right", width: 230},
    {marginLeft: "20px", marginRight: "20px", float: "none", corner: "down-right", width: 230},
    {marginLeft: "auto", marginRight: "0px", float: "none", corner: "down-left", width: 230},
    {marginLeft: "auto", marginRight: "auto", float: "none", corner: "down-right", width: 260},
    {marginLeft: "auto", marginRight: "auto", float: "right", corner: "down-left", width: 230},
    {marginLeft: "auto", marginRight: "auto", float: "left", corner: "down-right", width: 230},
  ])("uses $corner for margins $marginLeft/$marginRight and float $float", ({marginLeft, marginRight, float, corner, width}) => {
    const target = targetElement("img")
    Object.assign(target.style, {width: "200px", height: "100px", marginLeft, marginRight, float})
    mockRect(target, {width: 200, height: 100})
    selectNode(target)
    const handles = Array.from(feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale:not([hidden])"))
    expect(handles.map(handle => handle.dataset.resizeDirection)).toEqual([corner])
    handles[0].dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: corner === "down-left" ? 270 : 330, clientY: 220, altKey: true}))
    document.dispatchEvent(pointer("pointerup", {pointerId: 3}))
    expect(target.style.maxWidth).toBe(`${width}px`)
    expect(target.style.maxHeight).toBe("120px")
    expect(target.style.marginLeft).toBe(marginLeft)
    expect(target.style.marginRight).toBe(marginRight)
    expect(target.style.position).toBe("")
  })

  it.each(["p", "demo-widget", "picture", "img"])("refreshes %s handles after placement changes", tag => {
    const target = targetElement(tag)
    mockRect(target)
    selectNode(target)
    for(const alignment of ["right", "center", "left"] as const) {
      editor.features.manipulation.setFloat(target, "none", alignment)
      feature.updateInfo()
      const handles = Array.from(feature.overlay.querySelectorAll<HTMLElement>(".◆transform-overlay-scale:not([hidden])"))
      expect(handles.map(handle => handle.dataset.resizeDirection)).toEqual([alignment === "right" ? "down-left" : "down-right"])
    }
    // Happy DOM matches the sticky float rule even without the sticky class.
    if(tag === "picture") target.style.position = "relative"
    target.classList.add("ww-float-right")
    feature.updateInfo()
    expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-left")!.hidden).toBe(false)
    target.classList.replace("ww-float-right", "ww-float-left")
    feature.updateInfo()
    expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!.hidden).toBe(false)
  })

  it("does not compound centered resizing with Ctrl/Cmd", () => {
    const target = targetElement("img")
    Object.assign(target.style, {width: "200px", height: "100px", margin: "auto"})
    mockRect(target, {width: 200, height: 100})
    selectNode(target)
    const handle = feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!
    handle.dispatchEvent(pointer("pointerdown", {pointerId: 3, clientX: 300, clientY: 200}))
    movePointer(pointer("pointermove", {pointerId: 3, clientX: 330, clientY: 220, ctrlKey: true, altKey: true}))
    expect(target.style.maxWidth).toBe("260px")
    expect(target.style.maxHeight).toBe("140px")
    document.dispatchEvent(pointer("pointercancel", {pointerId: 3}))
    expect(target.style.maxWidth).toBe("")
    expect(target.style.maxHeight).toBe("")
  })

  it("follows responsive float placement instead of the authored side", () => {
    const target = targetElement("img")
    target.classList.add("ww-float-left")
    target.style.setProperty("float", "right", "important")
    mockRect(target)
    selectNode(target)
    expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-left")!.hidden).toBe(false)
    target.style.setProperty("float", "none", "important")
    target.style.setProperty("--ww-responsive-float", "none")
    target.style.margin = "auto"
    feature.updateInfo()
    expect(feature.overlay.querySelector<HTMLElement>("#◆transform-overlay-scale-down-right")!.hidden).toBe(false)
  })
})

describe("caption affordance", () => {
  it("applies figure transforms to its content while keeping the caption upright through undo and redo", () => {
    document.body.innerHTML = '<figure><!--keep--><demo-widget title="Preserve"><unfamiliar-child></unfamiliar-child></demo-widget><figcaption><em>Upright</em></figcaption></figure>'
    const figure = document.querySelector<HTMLElement>("figure")!, content = figure.querySelector<HTMLElement>("demo-widget")!
    const caption = figure.querySelector("figcaption")!, nodes = Array.from(figure.childNodes)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    expect(editor.features.manipulation.setElementStyles(figure, {rotate: "30deg", "transform-origin": "0px 0px"})).toBe(true)
    expect(content.style.getPropertyValue("rotate")).toBe("30deg")
    expect(figure.style.getPropertyValue("rotate")).toBe("")
    expect(caption.getAttribute("style")).toBeNull()
    expect(Array.from(figure.childNodes)).toEqual(nodes)
    const state = editor.features.manipulation.getStyleState(["rotate"], figure, false)
    expect(state.inline.rotate.value).toBe("30deg")
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it.each(["pointercancel", "removed", "commit"])("rotates only figure content with the freeform handle and handles %s", outcome => {
    document.body.innerHTML = '<figure style="width: 200px; height: 140px"><demo-widget style="width: 200px; height: 100px"></demo-widget><figcaption>Upright</figcaption></figure>'
    const figure = document.querySelector<HTMLElement>("figure")!, content = figure.firstElementChild as HTMLElement
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    mockRect(figure, {width: 200, height: 140})
    mockRect(content, {width: 200, height: 100})
    captureNode(figure)
    feature.handleRotateStart(new MouseEvent("mousedown", {button: 0, clientX: 300, clientY: 150}))
    feature.handleRotateDrag(new MouseEvent("mousemove", {clientX: 200, clientY: 250}))
    expect(content.style.getPropertyValue("rotate")).toBe("90deg")
    expect(figure.style.getPropertyValue("rotate")).toBe("")
    if(outcome === "commit") feature.handleRotateEnd()
    else if(outcome === "pointercancel") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else { content.remove(); feature.handleRotateDrag(new MouseEvent("mousemove", {clientX: 100, clientY: 150})) }
    expect(content.style.getPropertyValue("rotate")).toBe(outcome === "commit" ? "90deg" : "")
    if(outcome === "commit") {
      feature.restore()
      expect(content.style.getPropertyValue("rotate")).toBe("")
      expect(content.style.width).toBe("200px")
    }
    expect(document.body.className).not.toContain("◆transform-rotating")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  const button = () => feature.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-caption")!

  it("requires Styling permission to add or reposition a caption", () => {
    document.body.innerHTML = "<figure><p>Content</p></figure>"
    const figure = document.querySelector("figure")!
    const allows = vi.spyOn(editor, "allows").mockImplementation(permission => permission !== "style")
    mockRect(figure, {width: 240, height: 40})
    captureNode(figure)
    expect(button().hidden).toBe(true)
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    expect(editor.features.manipulation.addFigureCaption("before")).toBe(false)
    expect(figure.querySelector("figcaption")).toBeNull()
    allows.mockReturnValue(true)
    expect(editor.features.manipulation.setCaption("below")).toBe(true)
    expect(figure.lastElementChild?.localName).toBe("figcaption")
  })

  it.each((["document", "canvas", "slides"] as const).flatMap(mode =>
    ["p", "caption-widget", "table"].flatMap(tag => [false, true].map(captured => ({mode, tag, captured})))))("adds a bottom-left caption to $tag in $mode and preserves capture=$captured selection", async ({mode, tag, captured}) => {
    const target = targetElement(tag)
    if(tag === "table") target.innerHTML = '<tbody><tr><td>Content</td></tr></tbody>'
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    mockRect(target)
    if(mode !== "document") {
      // Retire the initial freeform caret placeholder first. Happy DOM leaves
      // parent range offsets stale when that preceding paragraph is removed.
      $.move(target.firstChild ?? target, 0)
      editor.features.selection.processSelection(false, {scrollIntoView: false})
    }
    if(captured) captureNode(target)
    else {
      // Happy DOM delivers selectionchange synchronously while ranges are set.
      $.isSettingRanges = true
      try { $.selectElement(target) }
      finally { $.isSettingRanges = false }
      editor.features.selection.processSelection(false, {scrollIntoView: false})
    }
    expect(button().hidden).toBe(mode !== "document")
    expect(button().getAttribute("part")).toContain("transform-overlay-button")
    expect(button().getAttribute("aria-label")).toBe("Add caption")
    const addIcon = decodeURIComponent(button().style.getPropertyValue("--icon"))
    expect(addIcon).toContain('<path d="M9 10.143h6M12 7.143v6M6 16.857h12"/>')
    expect(addIcon).not.toContain("<rect")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    if(mode === "document") button().click()
    else editor.features.manipulation.actions.cycleCaption({type: "cycleCaption"})
    const caption = document.querySelector<HTMLElement>("figcaption, caption")!
    expect(caption.style.textAlign).toBe("left")
    expect(editor.features.manipulation.getCaptionPosition()).toBe("below")
    expect(editor.features.selection.captureSelectedElement).toBe(captured ? target : null)
    if(!captured) expect($.selectedElement).toBe(tag === "table" ? target : target.parentElement)
    expect(document.getSelection()!.anchorNode).not.toBe(caption)
    expect(button().hidden).toBe(mode !== "document")
    if(mode === "document") button().click()
    else editor.features.manipulation.actions.cycleCaption({type: "cycleCaption"})
    expect(caption.style.textAlign).toBe("center")
    expect(editor.features.selection.captureSelectedElement).toBe(captured ? target : null)
    expect(document.body.querySelector("#◆transform-overlay-caption")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(document.querySelector<HTMLElement>("figcaption, caption")!.style.textAlign).toBe("left")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it.each(["figure", "table"])("cycles bottom right, left and center from the current %s caption, preserving content and undo", tag => {
    document.body.innerHTML = tag === "figure"
      ? '<figure><!--keep--><figcaption style="text-align: center"><b>Label</b></figcaption><p>Content</p><custom-element></custom-element></figure>'
      : '<table><caption style="text-align: center"><b>Label</b></caption><tbody><tr><td>Content</td></tr></tbody></table>'
    const target = document.body.firstElementChild as HTMLElement
    const caption = target.querySelector<HTMLElement>("caption, figcaption")!
    const content = target.querySelector("p, tbody")
    mockRect(target)
    selectNode(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    for(const [position, alignment] of [["below", "right"], ["below", "left"], ["below", "center"]]) {
      button().click()
      expect(editor.features.manipulation.getCaptionPosition()).toBe(position)
      expect(editor.features.manipulation.getCaptionAlignment()).toBe(alignment)
      expect(button().getAttribute("aria-label")).toBe(`Caption ${position}, align ${alignment}: cycle position`)
      const icon = decodeURIComponent(button().style.getPropertyValue("--icon"))
      const x = alignment === "left" ? 6 : alignment === "center" ? 9 : 12
      const y = position === "above" ? 3 : 21
      expect(icon).toContain(`<line x1="${x}" x2="${x + 6}" y1="${y}" y2="${y}"/>`)
      expect(target.querySelector("caption, figcaption")).toBe(caption)
      expect(caption.innerHTML).toBe("<b>Label</b>")
      expect(target.querySelector("p, tbody")).toBe(content)
      expect(button().hidden).toBe(false)
      expect($.selectedElement).toBe(target)
    }
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.features.manipulation.getCaptionAlignment()).toBe("left")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("ignores a disconnected target and removes the control on disable", () => {
    const target = targetElement()
    mockRect(target)
    selectNode(target)
    const control = button()
    target.remove()
    control.click()
    expect(document.querySelector("figure")).toBeNull()
    feature.disable()
    expect(control.isConnected).toBe(false)
  })
})
