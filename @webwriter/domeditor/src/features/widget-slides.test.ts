// @vitest-environment happy-dom
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import type {LayoutWidget} from "../widget-options"
import {DOMEditor} from "../domeditor"
import {hasPresentationState} from "../presentation-state.js"
import {$} from "../utility"
import {ribbonData, transferEvent} from "./manipulation.test-utils"
import {mathElement} from "../math"

let editor: DOMEditor
const settle = () => new Promise(resolve => requestAnimationFrame(resolve))

class ExampleDeck extends HTMLElement implements LayoutWidget {
  current?: HTMLElement
  readonly layoutController = this.#createLayoutController()
  #createLayoutController() {
    const host = this
    return {
      get state() {
        return host.getAttribute("view") === "slides" ? {defaultAttributes: ["view"], surfaceDefaultAttributes: ["preview"]} : null
      },
      get surface() {
        return this.state ? host.current ?? host.querySelector<HTMLElement>(":scope > example-panel") : null
      },
    }
  }
}
customElements.define("example-deck", ExampleDeck)

class ExampleCanvas extends HTMLElement implements LayoutWidget {
  readonly layoutController = {surface: this}
}
customElements.define("example-canvas", ExampleCanvas)

function deck() {
  editor.schema.extendWidgets([
    {tagName: "example-deck", editingConfig: {content: "example-panel+"}},
    {tagName: "example-panel", editingConfig: {content: "p | flow*", resize: "none", derivedAttributes: ["preview"]}},
  ])
  document.body.innerHTML = '<!--keep--><example-deck view="slides"><example-panel><p>First</p></example-panel><!--between--><example-panel><p>Second</p></example-panel></example-deck>'
  const host = document.querySelector("example-deck")!
  const [first, second] = Array.from(host.children) as HTMLElement[]
  for(const element of [host, first, second]) element.attachShadow({mode: "open"}).innerHTML = "<slot></slot>"
  const pages = Object.assign(host as ExampleDeck, {current: first})
  editor.features.selection.captureElement(host)
  expect(editor.features.template.setFillViewport(true)).toBe(true)
  return {pages, first, second}
}

beforeEach(() => {
  document.body.replaceChildren()
  editor = new DOMEditor()
})
afterEach(() => {
  editor.destroy()
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe("embedded free positioning", () => {
  function blocks() {
    editor.schema.extendWidgets([
      {tagName: "example-canvas", editingConfig: {content: "flow*", layout: {viewport: "infinite"}}},
      {tagName: "example-deck", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "p | flow*"}},
    ])
    document.body.innerHTML = '<p>Before</p><example-canvas></example-canvas><example-deck view="slides"><example-panel></example-panel><example-panel></example-panel></example-deck><p>After</p>'
    const [before, canvas, deck, after] = Array.from(document.body.children) as HTMLElement[]
    const [slide, next] = Array.from(deck.children) as HTMLElement[]
    for(const element of [canvas, deck, slide, next]) element.attachShadow({mode: "open"}).innerHTML = "<slot></slot>"
    $.move(before.firstChild!, 1)
    return {before, canvas, deck, slide, next, after}
  }

  it.each(["canvas", "slide"] as const)("captures the %s block on a click and edits its content on double click", name => {
    const all = blocks()
    const block = all[name], host = name === "slide" ? all.deck : all.canvas
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 640, 360))
    const init = {bubbles: true, cancelable: true, pointerId: 5, button: 0, clientX: 180, clientY: 130}
    block.dispatchEvent(new PointerEvent("pointerdown", init))
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    document.body.dispatchEvent(new PointerEvent("pointerup", init))
    expect(editor.features.selection.captureSelectedElement).toBe(host)
    expect(hasPresentationState(host, "element-capture-selected")).toBe(true)
    expect(editor.features.canvas.cameraActive).toBe(false)
    block.dispatchEvent(new PointerEvent("pointerdown", init))
    block.dispatchEvent(new MouseEvent("mousedown", init))
    document.body.dispatchEvent(new PointerEvent("pointermove", {...init, buttons: 1, clientX: 181}))
    expect(editor.features.selection.captureSelectedElement).toBe(host)
    expect(hasPresentationState(host, "element-capture-selected")).toBe(true)
    expect(editor.features.selection.isInDragSelection).toBe(false)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    document.body.dispatchEvent(new PointerEvent("pointerup", init))
    expect(editor.features.selection.captureSelectedElement).toBe(host)
    document.body.dispatchEvent(new MouseEvent("dblclick", init))
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(block.querySelector("p")?.style.position).toBe("absolute")
    expect(all.after.textContent).toBe("After")
  })

  it("only promotes a self-hosted block to a node selection, protecting pages and full-page surfaces", () => {
    const {canvas, slide} = blocks()
    const selection = editor.features.selection
    selection.captureElement(canvas)
    expect(hasPresentationState(canvas, "surface-capture")).toBe(true)
    selection.selectElement(canvas)
    expect($.selectedElement).toBe(canvas)
    expect(hasPresentationState(canvas, "surface-capture")).toBe(false)
    selection.selectElement(slide)
    expect($.selectedElement).toBe(canvas)

    document.body.replaceChildren(canvas)
    canvas.setAttribute("role", "document")
    selection.captureElement(canvas)
    selection.selectElement(canvas)
    expect(selection.captureSelectedElement).toBe(canvas)
    expect($.selectedElement).toBeUndefined()
  })

  it.each([
    ["canvas", false], ["canvas", true], ["slide", false], ["slide", true],
  ] as const)("starts a box drag inside a %s and releases it (captured: %s)", (name, captured) => {
    const all = blocks()
    const block = all[name]
    block.innerHTML = "<p>A</p><p>B</p>"
    expect(editor.features.canvas.editingRoot).toBeNull()
    vi.spyOn(block, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 640, 360))
    for(const item of Array.from(block.children)) vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(140, 90, 40, 20))
    const pointer = (type: string, x: number) => (type === "pointerdown" ? block : document.body).dispatchEvent(
      new PointerEvent(type, {bubbles: true, cancelable: true, pointerId: 5, button: 0, buttons: type === "pointerup" ? 0 : 1, clientX: x, clientY: x - 50}))
    const host = name === "slide" ? all.deck : all.canvas
    if(captured) {
      editor.features.selection.captureElement(host)
      pointer("pointerdown", 104)
      pointer("pointermove", 220)
      pointer("pointercancel", 104)
      expect(editor.features.selection.captureSelectedElement).toBe(host)
    }
    const anchor = $.anchor
    pointer("pointerdown", 104)
    pointer("pointermove", 220)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(2)
    pointer("pointermove", 124)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    pointer("pointerup", 124)
    expect($.anchor).toBe(anchor)
    expect(editor.features.selection.captureSelectedElement).toBe(captured ? host : null)
    pointer("pointerdown", 104)
    expect(editor.features.selection.captureSelectedElement).toBe(captured ? host : null)
    pointer("pointermove", 220)
    expect(editor.features.selection.captureSelectedElement).toBe(captured ? host : null)
    expect(hasPresentationState(document.body, "box-selecting")).toBe(true)
    expect(editor.features.canvas.cameraRoot).toBeNull()
    pointer("pointerup", 220)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(hasPresentationState(document.body, "box-selecting")).toBe(false)
    expect($.selectedElements).toEqual(Array.from(block.children))
    pointer("pointerdown", 104)
    pointer("pointermove", 124)
    pointer("pointerup", 124)
    expect($.selectedElements).toEqual(Array.from(block.children))
    $.move(all.after.firstChild!, 2)
    expect(editor.features.canvas.editingRoot).toBeNull()
    expect(editor.features.slides.active).toBe(false)
    expect(all.before.textContent).toBe("Before")
  })

  it("uses the hit block for insertion, including a scaled slide when the caret is in a canvas", () => {
    const {canvas, slide, next, before} = blocks()
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 20, 640, 300))
    canvas.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, cancelable: true, clientX: 120, clientY: 100}))
    const text = canvas.querySelector("p")!
    expect(text?.style.position).toBe("absolute")
    text.textContent = "Canvas"
    $.move(text.firstChild!, 1)
    expect(editor.features.canvas.editingRoot).toBe(canvas)
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 400, 640, 360))
    Object.defineProperty(slide, "offsetWidth", {value: 1280})
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return new DOMRect(100 + parseFloat(this.style.left || "0") / 2, 400 + parseFloat(this.style.top || "0") / 2, 40, 20)
    })
    const data = ribbonData("details")
    for(const type of ["dragover", "drop"]) {
      const event = transferEvent(type, data, {clientX: 300, clientY: 500})
      slide.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    const item = slide.querySelector("details")!
    expect(item?.style.position).toBe("absolute")
    expect(item.style.left).toBe("360px")
    expect(item.style.top).toBe("180px")
    expect(next.children).toHaveLength(0)
    expect(canvas.textContent).toBe("Canvas")
    expect(before.textContent).toBe("Before")
  })
})

describe("full-page widget slides", () => {
  it("undoes a deletion in one step after a delayed preview and keeps redo across another refresh", async () => {
    const {first, second} = deck()
    first.innerHTML = "<p>A</p><p>B</p>"
    editor.doc.syncFromDOM()
    const end = editor.doc.beginUndoGroup()
    first.replaceChildren()
    end()
    first.setAttribute("preview", "empty")
    second.setAttribute("preview", "other")
    await settle()
    expect(editor.doc.body.toString()).toContain('preview="empty"')
    expect(editor.toHTML(true)).toContain('preview="other"')
    editor.doc.undo()
    expect(first.textContent).toBe("AB")
    first.setAttribute("preview", "restored")
    await settle()
    expect(editor.doc.canRedo).toBe(true)
    editor.doc.redo()
    expect(first.textContent).toBe("")
    first.removeAttribute("preview")
    editor.doc.undo() // flush a queued refresh before MutationObserver delivery
    expect(first.textContent).toBe("AB")
  })

  it("keeps an authored change batched with a preview and the same attribute on another widget undoable", () => {
    const {pages, first} = deck()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    first.setAttribute("preview", "new")
    first.setAttribute("label", "My slide")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    pages.setAttribute("preview", "authored")
    editor.doc.undo()
    expect(pages.hasAttribute("preview")).toBe(false)
    expect(first.getAttribute("label")).toBe("My slide")
    editor.doc.undo()
    expect(first.hasAttribute("label")).toBe(false)
  })

  it.each(["page", "margin"])("box-selects nonadjacent items from the %s and clears them on a background click", async origin => {
    const {pages, first, second} = deck()
    first.innerHTML = "<p>A</p><!--keep--><p>B</p><p>C</p>"
    const [a, b, c] = Array.from(first.children)
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 640, 360))
    Object.defineProperty(first, "offsetWidth", {value: 1280})
    for(const [item, x] of [[a, 30], [b, 320], [c, 100], [second.firstElementChild!, 130]] as const) {
      ;(item as HTMLElement).style.position = "absolute"
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(x, 30, 40, 40))
    }
    const pointer = (target: Element, type: string, value: number) => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
      pointerId: 7, clientX: value, clientY: value,
    }))
    pointer(origin === "page" ? first : pages, "pointerdown", origin === "page" ? 15 : 0)
    pointer(document.body, "pointermove", 180)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(2)
    pointer(document.body, "pointerup", 180)
    await settle()
    expect($.isMultiElementSelection).toBe(true)
    expect($.selectedElements).toEqual([a, c])
    expect(editor.doc.awareness.getLocalState()?.selection.ranges).toHaveLength(2)
    expect($.copy().textContent).toBe("AC")
    expect(editor.features.transformation.setSpatialGrouping("group")).toBe(true)
    expect(editor.features.transformation.groupSelectionPeers(a)).toEqual([a, c])
    expect(b.hasAttribute("data-ww-group")).toBe(false)
    expect(editor.appendix.querySelectorAll('[part~="multi-selection-overlay"]')).toHaveLength(2)
    pointer(first, "pointerdown", 200)
    pointer(document.body, "pointerup", 200)
    expect($.selectedElements).toEqual([])
    expect(editor.features.transformation.target).toBeNull()
    expect(editor.appendix.querySelector('[part~="multi-selection-overlay"]')).toBeNull()
    expect(editor.toHTML(true)).not.toMatch(/selection-box|multi-selection-overlay|editing-surface/)
  })

  it("rechecks the active surface for retained ranges and excludes the slide from hover", async () => {
    const {pages, first, second} = deck()
    const {selection} = editor.features
    first.append(document.createElement("p"))
    $.selectElements(first.children)
    expect($.isMultiElementSelection).toBe(true)
    first.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(editor.appendix.querySelector('[part~="hover-caret-native"]')).toBeNull()
    selection.actions.hoverNode({type: "hoverNode", path: [1, 0]})
    selection.showStyleTargetHover(first)
    expect(hasPresentationState(first, "element-hovered")).toBe(false)
    expect(hasPresentationState(first, "style-target-hovered")).toBe(false)
    await settle()
    expect(hasPresentationState(first, "editing-surface")).toBe(true)
    pages.current = second
    expect($.isMultiElementSelection).toBe(false)
    $.move(second)
    document.dispatchEvent(new Event("selectionchange"))
    await settle()
    expect(hasPresentationState(first, "editing-surface")).toBe(false)
    expect(hasPresentationState(second, "editing-surface")).toBe(true)
    $.selectElements([first.firstElementChild!, second.firstElementChild!])
    expect($.isMultiElementSelection).toBe(false)
    pages.removeAttribute("role")
    await settle(); await settle()
    expect(hasPresentationState(second, "editing-surface")).toBe(false)
  })

  it("positions items directly in a full-page widget that exposes itself", async () => {
    editor.schema.extendWidgets([{tagName: "example-canvas", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<example-canvas role="document"></example-canvas>'
    const host = document.body.firstElementChild!
    host.attachShadow({mode: "open"}).append(document.createElement("slot"))
    const {canvas, slides, manipulation, layout} = editor.features
    expect(canvas.editingRoot).toBe(host)
    expect(slides.isSurface(host)).toBe(true)
    expect(editor.getDocumentLayoutState().canStartWidgetLayout).toBe(true)
    $.move(host, 0)
    manipulation.actions.insertElement({type: "insertElement", tag: "details"})
    await settle()
    const item = host.querySelector<HTMLElement>(":scope > details")!
    expect(item?.style.position).toBe("absolute")
    expect(layout.getPlacementState(item)).toBeDefined()
    expect(editor.getDocumentLayoutState().canStartWidgetLayout).toBe(false)
    const peer = host.appendChild(document.createElement("p"))
    $.selectElements([item, peer])
    expect($.selectedElements).toEqual([item, peer])
    host.setAttribute("contenteditable", "false")
    expect(canvas.editingRoot).toBeNull()
    expect($.isMultiElementSelection).toBe(false)
    host.removeAttribute("contenteditable")
    host.removeAttribute("role")
    expect(canvas.editingRoot).toBe(host)
    expect(canvas.cameraRoot).toBeNull()
  })

  function infiniteCanvas() {
    editor.schema.extendWidgets([{tagName: "example-canvas", editingConfig: {content: "flow*", layout: {viewport: "infinite"}}}])
    expect(editor.features.template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost: null,
      target: {host: "example-canvas", html: "<example-canvas></example-canvas>"}})).toBe(true)
    const host = document.querySelector("example-canvas")!
    host.attachShadow({mode: "open"}).append(document.createElement("slot"))
    editor.features.canvas.refresh()
    return host
  }

  const prompt = () => editor.appendix.querySelector('[part~="empty-surface-hint"]')

  it("reads hints, snap spacing and cleanup from the live host, even on a later page", () => {
    const {pages, second} = deck()
    pages.current = second
    second.replaceChildren()
    const options = {emptyHint: "Drop a shape", grid: {spacing: 8, visible: "never"}, resizeHeight: true}
    Object.defineProperty(pages.layoutController, "surfaceOptions", {get: () => options, configurable: true})
    editor.positioning.updateEmptyHint(second)
    expect(prompt()?.textContent).toBe("Drop a shape")
    expect(editor.positioning.grid(second)).toEqual(options.grid)
    expect(editor.positioning.resizeHeight(second)).toBe(true)
    const p = second.appendChild(document.createElement("p"))
    editor.positioning.syncSelection(p)
    editor.positioning.syncSelection(null)
    expect(p.isConnected).toBe(true)
    options.grid.spacing = Infinity
    expect(editor.positioning.grid(second).spacing).toBe(20)
    Object.defineProperty(pages.layoutController, "surfaceOptions", {get() { throw new Error("upgrading") }})
    editor.positioning.updateEmptyHint(second)
    expect(prompt()).toBeNull()
    expect(editor.positioning.resizeHeight(second)).toBe(false)
    editor.positioning.syncSelection(p)
    editor.positioning.syncSelection(null)
    expect(p.isConnected).toBe(true)
    expect(editor.toHTML(true)).not.toContain("Drop a shape")
  })

  it("only hints on the empty first slide and keeps the hint out of the document", async () => {
    const {pages, first, second} = deck()
    first.replaceChildren()
    second.replaceChildren()
    await settle(); await settle()
    expect(prompt()?.textContent).toBe("Double click / long tap to insert text, or drop content anywhere")
    expect(editor.toHTML(true)).not.toContain("long tap")
    pages.current = second
    $.move(second)
    document.dispatchEvent(new Event("selectionchange"))
    await settle(); await settle()
    expect(prompt()).toBeNull()
    pages.current = first
    first.append(document.createElement("img"))
    await settle(); await settle()
    expect(prompt()).toBeNull()
  })

  it("shows a canvas hint until a stationary long tap inserts text", async () => {
    const host = infiniteCanvas()
    await settle(); await settle()
    expect(prompt()?.textContent).toContain("Double click / long tap")
    const touch = (type: string, time: number, x = 70) => {
      const event = new PointerEvent(type, {bubbles: true, cancelable: true, pointerType: "touch", isPrimary: true,
        pointerId: 7, button: 0, clientX: x, clientY: 66})
      Object.defineProperty(event, "timeStamp", {value: time})
      host.dispatchEvent(event)
    }
    touch("pointerdown", 10); touch("pointerup", 100)
    touch("pointerdown", 200); touch("pointerup", 800, 110)
    touch("pointerdown", 900); touch("pointercancel", 1500)
    expect(host.children).toHaveLength(0)
    touch("pointerdown", 1600); touch("pointerup", 2300)
    expect(host.children).toHaveLength(1)
    expect($.anchor).toBe(host.firstElementChild)
    await settle(); await settle()
    expect(prompt()).toBeNull()
    host.replaceChildren()
    await settle(); await settle()
    expect(prompt()).not.toBeNull()
  })

  it("respects a page's hover opt-out without suppressing its children", () => {
    editor.schema.extendWidgets([
      {tagName: "example-deck", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "flow*"}},
    ])
    document.body.innerHTML = "<example-deck><example-panel><p>Text</p></example-panel></example-deck>"
    const page = document.querySelector<HTMLElement>("example-panel")!
    page.style.setProperty("--ww-hover-outline", "none")
    const {selection} = editor.features
    page.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(editor.appendix.querySelector('[part~="hover-caret-native"]')).toBeNull()
    selection.actions.hoverNode({type: "hoverNode", path: [0, 0]})
    expect(hasPresentationState(page, "element-hovered")).toBe(false)
    selection.showStyleTargetHover(page)
    expect(hasPresentationState(page, "style-target-hovered")).toBe(false)
    selection.actions.hoverNode({type: "hoverNode", path: [0, 0, 0]})
    expect(hasPresentationState(page.firstElementChild!, "element-hovered")).toBe(true)
    page.style.removeProperty("--ww-hover-outline")
    selection.actions.hoverNode({type: "hoverNode", path: [0, 0]})
    expect(hasPresentationState(page, "element-hovered")).toBe(true)
  })

  it("keeps the initial and clicked canvas background free of text input", () => {
    const host = infiniteCanvas()
    const input = () => new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "x"})
    const checkBackground = () => {
      expect($.anchor).toBe(host)
      expect(hasPresentationState(host, "empty-selected")).toBe(true)
      for(const key of ["x", "Enter", "Delete", "Backspace"]) {
        expect(host.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))).toBe(false)
      }
      expect(host.dispatchEvent(input())).toBe(false)
      expect(host.dispatchEvent(new Event("compositionstart", {bubbles: true, cancelable: true}))).toBe(false)
    }
    checkBackground()
    expect(host.childNodes).toHaveLength(0)
    host.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: 80, clientY: 72}))
    const paragraph = host.querySelector("p")!
    expect($.anchor).toBe(paragraph)
    expect(host.dispatchEvent(input())).toBe(true)
    paragraph.textContent = "Keep"
    for(const type of ["pointerdown", "pointerup"]) {
      host.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, button: 0, clientX: 300, clientY: 240}))
    }
    checkBackground()
    expect(host.textContent).toBe("Keep")
    expect(host.childNodes).toHaveLength(1)
  })

  it("pans from the canvas widget background with the middle button", () => {
    const host = infiniteCanvas()
    const slot = editor.appendix.querySelector("slot")!
    const [x, y] = [slot.style.left, slot.style.top].map(parseFloat)
    const pointer = {bubbles: true, cancelable: true, pointerId: 7}
    host.dispatchEvent(new PointerEvent("pointerdown", {...pointer, button: 1, clientX: 50, clientY: 60}))
    host.dispatchEvent(new PointerEvent("pointermove", {...pointer, buttons: 4, clientX: 120, clientY: 100}))
    expect([slot.style.left, slot.style.top].map(parseFloat)).toEqual([x + 70, y + 40])
    host.dispatchEvent(new PointerEvent("pointerup", {...pointer, button: 1}))
    expect(hasPresentationState(document.body, "canvas-panning")).toBe(false)
    expect($.anchor).toBe(host)
    expect(host.childNodes).toHaveLength(0)
  })

  it("shares the camera with an infinite host and releases it on return to flow", () => {
    const {canvas, slides, template} = editor.features
    const slot = editor.appendix.querySelector("slot")!
    const style = slot.getAttribute("style")
    const host = infiniteCanvas()
    expect(canvas.cameraRoot).toBe(host)
    expect(hasPresentationState(document.documentElement, "canvas-active")).toBe(true)
    expect(editor.getDocumentLayoutState()).toMatchObject({widgetHost: "example-canvas", canStartWidgetLayout: true})
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    expect(slides.zoom).toBeGreaterThan(1)
    vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 240, 1280, 720))
    document.body.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: 120, clientY: 72}))
    const item = host.querySelector("p")!
    expect(parseFloat(item.style.left)).toBeCloseTo(-180 / canvas.zoom)
    expect(parseFloat(item.style.top)).toBeCloseTo(-168 / canvas.zoom)
    item.textContent = "Preserve"
    expect(canvas.actions.saveCanvasStartingView({type: "saveCanvasStartingView"})).toBe(true)
    expect(host.querySelector(":scope > .ww-canvas-starting-view")).toBeTruthy()
    expect(document.body.children).toHaveLength(1)
    expect(canvas.actions.deleteCanvasStartingView({type: "deleteCanvasStartingView"})).toBe(true)
    expect(template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost: "example-canvas", target: null})).toBe(true)
    canvas.refresh()
    expect(canvas.cameraRoot).toBeNull()
    expect(host.textContent).toBe("Preserve")
    expect(slot.getAttribute("style")).toBe(style)
    expect(hasPresentationState(document.documentElement, "canvas-active")).toBe(false)
  })

  it("only replaces a widget that exposes itself when it has no content or authored settings", () => {
    editor.schema.extendWidgets([{tagName: "example-canvas", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<example-canvas role="document" title="keep"></example-canvas>'
    const host = document.body.firstElementChild!
    expect(editor.getDocumentLayoutState().canStartWidgetLayout).toBe(false)
    host.removeAttribute("title")
    host.append(document.createComment("keep"))
    expect(editor.getDocumentLayoutState().canStartWidgetLayout).toBe(false)
    host.replaceChildren()
    expect(editor.features.template.actions.setWidgetLayout({
      type: "setWidgetLayout", expectedHost: "example-canvas", target: null,
    })).toBe(true)
    expect(host.isConnected).toBe(false)
  })

  it("keeps initial layout choices out of undo and starts with the first real edit", () => {
    editor.schema.extendWidgets([
      {tagName: "example-canvas", editingConfig: {content: "flow*"}},
      {tagName: "example-tabs", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "flow*"}},
    ])
    const template = editor.features.template
    const canvas = {host: "example-canvas", html: "<example-canvas></example-canvas>"}
    const tabs = {host: "example-tabs", html: "<example-tabs><example-panel><p>Starter</p></example-panel></example-tabs>"}
    for(const target of [tabs, null, canvas, tabs]) {
      const expectedHost = editor.getDocumentLayoutState().widgetHost ?? null
      const result = template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost, initialSnapshot: template.layoutSnapshot(), target})
      expect(result === template.layoutSnapshot()).toBe(true)
      expect(editor.doc.canUndo).toBe(false)
    }
    const paragraph = document.querySelector("example-panel > p")!
    paragraph.textContent = "First edit"
    editor.doc.flushDOMChanges()
    expect(editor.doc.canUndo).toBe(true)
    editor.doc.undo()
    expect(document.querySelector("example-panel > p")!.textContent).toBe("Starter")
    expect(editor.doc.canUndo).toBe(false)
    editor.doc.redo()
    expect(document.querySelector("example-panel > p")!.textContent).toBe("First edit")
  })

  it("replaces an untouched starter snippet but rejects stale content and metadata", () => {
    editor.schema.extendWidgets([
      {tagName: "example-tabs", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "flow*", derivedAttributes: ["preview"]}},
    ])
    const template = editor.features.template
    const target = {host: "example-tabs", html: "<example-tabs><example-panel><p>Choose</p></example-panel></example-tabs>"}
    const initialSnapshot = template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost: null,
      initialSnapshot: template.layoutSnapshot(), target})
    if(typeof initialSnapshot !== "string") throw new Error("Missing initial layout")
    expect(editor.doc.canUndo).toBe(false)
    expect(editor.doc.body.toString()).toContain("Choose")
    const panel = document.querySelector("example-panel")!
    const reset = () => template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost: target.host, initialSnapshot, target: null})
    panel.setAttribute("preview", "generated later")
    expect(template.layoutSnapshot()).toBe(initialSnapshot)
    panel.firstElementChild!.textContent = "Concurrent edit"
    expect(reset()).toBe(false)
    expect(panel.textContent).toBe("Concurrent edit")
    panel.firstElementChild!.textContent = "Choose"
    document.body.setAttribute("lang", "fr")
    expect(reset()).toBe(false)
    document.body.removeAttribute("lang")
    expect(typeof reset()).toBe("string")
    expect(document.body.innerHTML).toBe("<p></p>")
  })

  it("distinguishes flow layouts on one host and protects edited pages and stale choices", () => {
    editor.schema.extendWidgets([
      {tagName: "example-tabs", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "flow*"}},
    ])
    const host = "example-tabs"
    const tabs = {host, html: "<example-tabs><example-panel></example-panel></example-tabs>"}
    const scenario = {host, variant: "choices", html: '<example-tabs view="choices"><example-panel>Start</example-panel></example-tabs>'}
    const change = editor.features.template.actions.setWidgetLayout
    document.body.innerHTML = tabs.html
    const widget = document.body.firstElementChild!
    Object.assign(widget, {layoutController: {get state() { return {defaultChild: widget.firstElementChild} }}})
    expect(change({type: "setWidgetLayout", expectedHost: null, target: scenario})).toBe(false)
    expect(change({type: "setWidgetLayout", expectedHost: null, target: tabs})).toBe(true)
    expect(editor.features.widget.editingSurface).toBeNull()
    const page = widget.firstElementChild!
    page.append("Authored")
    expect(change({type: "setWidgetLayout", expectedHost: host, target: scenario})).toBe(false)
    page.replaceChildren()
    expect(change({type: "setWidgetLayout", expectedHost: host, target: scenario})).toBe(true)
    const current = document.body.firstElementChild!
    Object.assign(current, {layoutController: {state: {variant: "choices"}}})
    expect(editor.getDocumentLayoutState()).toMatchObject({widgetVariant: "choices", canStartWidgetLayout: false})
    expect(change({type: "setWidgetLayout", expectedHost: host, target: null})).toBe(false)
    expect(change({type: "setWidgetLayout", expectedHost: host, expectedVariant: "choices", target: null})).toBe(true)
    expect(current.textContent).toBe("Start")
  })

  it("switches empty package layouts in one undo step and preserves an edited deck", () => {
    editor.schema.extendWidgets([
      {tagName: "example-deck", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "flow*"}},
      {tagName: "test-board", editingConfig: {content: "flow*"}},
    ])
    const pages = {host: "example-deck", html: '<example-deck view="slides"> <example-panel></example-panel> </example-deck>'}
    const board = {host: "test-board", html: "<test-board></test-board>"}
    const change = (expectedHost: string | null, target: typeof pages | null) =>
      editor.features.template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost, target})
    document.body.innerHTML = "<p><br></p>"
    expect(change(null, pages)).toBe(true)
    const panel = document.querySelector("example-panel")!
    panel.setAttribute("preview", "generated")
    panel.setAttribute("label", "Authored")
    expect(change(pages.host, board)).toBe(false)
    panel.removeAttribute("label")
    expect(editor.getDocumentLayoutState()).toMatchObject({widgetHost: pages.host, canStartWidgetLayout: true})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(change(pages.host, board)).toBe(true)
    expect(document.body.firstElementChild?.localName).toBe(board.host)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    const host = document.querySelector("example-deck")!
    expect(host.getAttribute("role")).toBe("document")
    host.firstElementChild!.innerHTML = "<p>Remote edit</p>"
    expect(change(pages.host, board)).toBe(false)
    expect(change(pages.host, null)).toBe(true)
    expect(host.hasAttribute("role")).toBe(false)
    expect(change(null, pages)).toBe(true)
    expect(document.body.firstElementChild).toBe(host)
    expect(host.textContent).toContain("Remote edit")
    host.setAttribute("view", "list")
    expect(editor.getDocumentLayoutState().widgetHost).toBeUndefined()
    expect(change(pages.host, null)).toBe(false)
  })

  it("preserves authored settings and rejects unavailable layout declarations", () => {
    editor.schema.extendWidgets([
      {tagName: "example-deck", editingConfig: {content: "example-panel+"}},
      {tagName: "example-panel", editingConfig: {content: "flow*"}},
    ])
    document.body.innerHTML = '<example-deck role="document" view="slides"><example-panel id="keep"></example-panel></example-deck>'
    const host = document.body.firstElementChild!
    expect(editor.getDocumentLayoutState().canStartWidgetLayout).toBe(false)
    host.firstElementChild!.removeAttribute("id")
    host.append(document.createComment("keep"))
    expect(editor.getDocumentLayoutState().canStartWidgetLayout).toBe(false)
    Object.defineProperty(host, "layoutController", {configurable: true, value: {state: {defaultAttributes: "view"}}})
    expect(editor.getDocumentLayoutState().widgetHost).toBeUndefined()
    Object.defineProperty(host, "layoutController", {get() { throw new Error("upgrading") }})
    expect(editor.getDocumentLayoutState().widgetHost).toBeUndefined()
    expect(editor.features.template.actions.setWidgetLayout({type: "setWidgetLayout", expectedHost: "example-deck", target: null})).toBe(false)
    expect(host.isConnected).toBe(true)
  })

  it("rejects a stale layout request, mismatched hosts and extra authored nodes", () => {
    editor.schema.extendWidgets([{tagName: "test-board", editingConfig: {content: "flow*"}}])
    const change = (html: string) => editor.features.template.actions.setWidgetLayout({
      type: "setWidgetLayout", expectedHost: null, target: {host: "test-board", html},
    })
    expect(change("<unknown-widget></unknown-widget>")).toBe(false)
    expect(change("<test-board></test-board><p>extra</p>")).toBe(false)
    document.body.innerHTML = "<!--keep--><p></p>"
    expect(change("<test-board></test-board>")).toBe(false)
    expect(document.body.innerHTML).toBe("<!--keep--><p></p>")
    document.body.innerHTML = "<p>Edited while loading</p>"
    expect(change("<test-board></test-board>")).toBe(false)
    expect(document.body.textContent).toBe("Edited while loading")
    document.body.innerHTML = '<p></p><iframe data-snapdom-internal aria-hidden="true"></iframe>'
    const probe = document.body.lastElementChild
    expect(change("<test-board></test-board>")).toBe(true)
    expect(probe?.isConnected).toBe(true)
    expect(editor.getDocumentLayoutState().widgetHost).toBe("test-board")
  })

  it("captures the full-page breadcrumb root without selecting its rendered contents", () => {
    const {pages, first} = deck()
    const {selection, manipulation} = editor.features
    selection.actions.selectNode({type: "selectNode", path: [1, 0, 0]})
    expect(selection.captureSelectedElement).toBeNull()
    selection.actions.selectNode({type: "selectNode", path: [1]})
    expect(selection.captureSelectedElement).toBe(pages)
    expect(document.getSelection()?.isCollapsed).toBe(true)
    const style = manipulation.actions.getStyleState({type: "getStyleState", topLevel: true})
    expect(style.target).toMatchObject({documentRoot: true, fillViewport: true, canFillViewport: true})
    manipulation.actions.setStyle({type: "setStyle", styles: {"--ww-theme-accent-2": "#123456"}, topLevel: true})
    expect(document.documentElement.style.getPropertyValue("--ww-theme-accent-2")).toBe("#123456")
    expect(pages.hasAttribute("style")).toBe(false)
    expect(first.hasAttribute("style")).toBe(false)
    document.documentElement.style.removeProperty("--ww-theme-accent-2")
  })

  it("uses the current page for insertion without constructing a second deck", async () => {
    const {pages, first, second} = deck()
    const {canvas, manipulation, slides, layout} = editor.features
    expect(canvas.editingRoot).toBe(first)
    $.move(first.firstElementChild!.firstChild!, 2)
    pages.current = second
    expect(slides.allowsSelection()).toBe(false)
    expect(canvas.editingRoot).toBe(second)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    manipulation.actions.insertElement({type: "insertElement", tag: "details"})
    await settle()
    const item = second.querySelector<HTMLElement>(":scope > details")!
    expect(item?.style.position).toBe("absolute")
    expect(layout.getPlacementState(item)).toBeDefined()
    expect(first.textContent).toBe("First")
    expect(first.childElementCount).toBe(1)
    expect(slides.actions.addSlide({type: "addSlide"})).toBe(false)
    expect(editor.getDocumentLayoutState().mode).toBe("document")
    expect(editor.appendix.querySelector<HTMLElement>("[part=slide-zoom-controls]")!.hidden).toBe(true)
    const html = editor.toHTML(true)
    expect(html).toContain("<!--between-->")
    expect(editor.toHTML(false)).not.toContain("100cqi")
    expect(html).not.toMatch(/ww-slides-viewport|ww-slides-navigation|◆|layoutController/)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).toContain("absolute")
    editor.doc.undo()
    expect(document.querySelector("details")).toBeNull()
    editor.doc.redo()
    expect(document.querySelector<HTMLElement>("example-panel > details")?.style.position).toBe("absolute")
  })

  it("centers a ribbon drop under the pointer on the scaled active surface", () => {
    const {pages, first, second} = deck()
    $.move(first.firstElementChild!.firstChild!, 2)
    pages.current = second
    second.replaceChildren()
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 640, 360))
    Object.defineProperty(second, "offsetWidth", {value: 1280})
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return new DOMRect(100 + parseFloat(this.style.left || "0") / 2, 50 + parseFloat(this.style.top || "0") / 2, 40, 20)
    })
    const data = ribbonData("p")
    for(const type of ["dragover", "drop"]) {
      const event = transferEvent(type, data, {clientX: 300, clientY: 150})
      second.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    const item = second.firstElementChild as HTMLElement
    expect(item?.localName).toBe("p")
    expect(item.style.left).toBe("360px")
    expect(item.style.top).toBe("180px")
    expect(first.textContent).toBe("First")
    expect(first.childElementCount).toBe(1)
  })

  it("keeps private widget controls and other pages out of ribbon drops", () => {
    const {pages, first, second} = deck()
    for(const target of [first.shadowRoot!, pages.shadowRoot!, second]) {
      const control = target.appendChild(document.createElement("button"))
      const event = transferEvent("drop", ribbonData("p"))
      control.dispatchEvent(event)
      expect(first.childElementCount).toBe(1)
      if(target !== second) expect(event.defaultPrevented).toBe(false)
    }
    expect(second.querySelectorAll("p")).toHaveLength(1)
  })

  it.each(["p", "h2", "ul", "ol", "math"])("removes a blank dropped %s only after leaving it", tag => {
    const {first} = deck()
    const filled = first.firstElementChild!
    $.move(filled.firstChild!)
    first.dispatchEvent(transferEvent("drop", ribbonData(tag), {clientX: 150, clientY: 100}))
    const box = first.lastElementChild!
    expect(box).not.toBe(filled)
    expect(box.contains($.anchor)).toBe(true)
    if(tag === "math") {
      expect(box.querySelector("math")).not.toBeNull()
      expect(editor.features.math.activeMath).toBe(box.querySelector("math"))
      expect(editor.features.math.execute("display:block")).toBe(true)
    }
    editor.features.selection.processSelection()
    expect(box.isConnected).toBe(true)
    $.move(filled.firstChild!)
    editor.features.selection.processSelection()
    expect(box.isConnected).toBe(false)
    expect(first.textContent).toBe("First")
  })

  it("retains a formula filled after the drop and leaves private widget formulas alone", () => {
    const {first} = deck()
    const filled = first.firstElementChild!
    first.dispatchEvent(transferEvent("drop", ribbonData("math")))
    const math = first.querySelector("math")!
    expect(editor.features.math.execute("display:block")).toBe(true)
    const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "x"})
    first.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    $.move(filled.firstChild!)
    editor.features.selection.processSelection()
    expect(math.isConnected).toBe(true)
    expect(math.querySelector("mi")?.textContent).toBe("x")
    const nested = first.appendChild(document.createElement("private-widget"))
    nested.append(math)
    $.move(math.firstElementChild!)
    expect(editor.features.math.activeMath).toBeNull()
  })

  it("discards empty lists, headings and block formulas across a page change", () => {
    const {first, second, pages} = deck()
    first.innerHTML = '<dl><dt> </dt><dd><br></dd></dl><h3><b><br></b></h3>'
    const [list, heading] = Array.from(first.children)
    const math = first.appendChild(mathElement("math", mathElement("mrow")))
    math.setAttribute("display", "block")
    for(const box of [list, heading, math]) {
      $.move(box.firstElementChild!)
      editor.features.selection.processSelection()
      expect(box.isConnected).toBe(true)
    }
    pages.current = second
    $.move(second.firstElementChild!.firstChild!)
    editor.features.selection.processSelection()
    expect(first.innerHTML).toBe("")
  })

  it("retains live authored content, moved boxes, and empty items it did not edit", () => {
    const {first, second} = deck()
    first.innerHTML = '<p></p><h1></h1><p><!--keep--></p><ul><li><img></li></ul><p><math display="block"><mfrac><mrow/><mrow/></mfrac></math></p><p><unknown-widget></unknown-widget></p><p></p>'
    const [unvisited, heading, ...remaining] = Array.from(first.children)
    $.move(heading)
    editor.features.selection.processSelection()
    heading.textContent = "Concurrent edit"
    for(const box of remaining) {
      $.move(box)
      editor.features.selection.processSelection()
    }
    const moved = second.appendChild(remaining.at(-1)!)
    $.move(first, 0)
    editor.features.selection.processSelection()
    expect(first.children).toHaveLength(6)
    expect(first.firstElementChild).toBe(unvisited)
    expect(heading.textContent).toBe("Concurrent edit")
    expect(moved.isConnected).toBe(true)
  })

  it("maps a double-click through page scaling and scroll, and leaves inactive pages alone", () => {
    const {first, second} = deck()
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 640, 360))
    Object.defineProperty(first, "offsetWidth", {value: 1280})
    first.scrollTop = 20
    const click = () => new MouseEvent("dblclick", {bubbles: true, cancelable: true, clientX: 300, clientY: 150})
    second.dispatchEvent(click())
    first.dispatchEvent(click())
    expect(second.childElementCount).toBe(1)
    expect(first.childElementCount).toBe(2)
    const paragraph = first.lastElementChild as HTMLElement
    expect(paragraph.style.left).toBe("400px")
    expect(paragraph.style.top).toBe("220px")
    expect($.anchor).toBe(paragraph)
  })

  it("scopes layers and groups to active siblings and rechecks placement after a page switch", () => {
    const {pages, first, second} = deck()
    const {layout, transformation} = editor.features
    const a = first.firstElementChild!, b = document.createElement("p"), other = second.firstElementChild!
    first.append(b)
    expect(layout.getPlacementState(a)).toEqual({canMoveUp: true, canMoveDown: false})
    expect(layout.placeElement(a, "front")).toBe(true)
    expect(layout.getPlacementState(other)).toBeUndefined()
    expect(transformation.groupingState([a, b])?.canGroup).toBe(true)
    expect(transformation.groupingState([a, other])).toBeUndefined()
    $.move(first, first.childNodes.length)
    const inserted = document.createElement("p")
    editor.positioning.preservePlacement(() => {
      first.append(inserted)
      pages.current = second
    })
    expect(inserted.hasAttribute("style")).toBe(false)
    expect(transformation.groupingState([a, b])).toBeUndefined()
    expect(layout.placeElement(a, "back")).toBe(false)
  })

  it("drops spatial editing when switching views, leaving Fill page, or replacing the page", () => {
    const {pages, first, second} = deck()
    const {canvas, slides} = editor.features
    const range = document.createRange()
    range.setStart(first, 0)
    range.setEnd(second, 0)
    expect(slides.allowsSelection(range)).toBe(false)
    pages.setAttribute("view", "list")
    expect(canvas.editingRoot).toBeNull()
    pages.setAttribute("view", "slides")
    first.replaceWith(first.cloneNode(true))
    expect(canvas.editingRoot).toBeNull()
    pages.current = second
    expect(canvas.editingRoot).toBe(second)
    editor.features.template.setTemplate("body")
    expect(canvas.editingRoot).toBeNull()
  })

  it("ignores thumbnail measurements but preserves ordinary authored frames", () => {
    const {first} = deck()
    const frame = document.createElement("iframe")
    frame.setAttribute("data-snapdom-internal", "")
    frame.setAttribute("aria-hidden", "true")
    const sandbox = document.createElement("div")
    sandbox.setAttribute("data-snapdom-internal", "")
    sandbox.setAttribute("aria-hidden", "true")
    sandbox.setAttribute("data-snapdom-sandbox", "true")
    sandbox.textContent = "probe"
    document.body.append(frame, sandbox)
    expect(editor.features.canvas.editingRoot).toBe(first)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("data-snapdom-internal")
    expect(editor.toHTML(true)).not.toContain("data-snapdom-internal")
    const authored = document.createElement("iframe")
    authored.setAttribute("aria-hidden", "true")
    document.body.append(authored)
    expect(editor.features.canvas.editingRoot).toBeNull()
    expect(editor.toHTML(true)).toContain("<iframe")
  })

  it("accepts a live controller surface only from a sole contentful document widget", () => {
    editor.schema.extendWidgets([
      {tagName: "my-deck", editingConfig: {content: "my-slide+"}},
      {tagName: "my-slide", editingConfig: {content: "flow*"}},
    ])
    document.body.innerHTML = '<my-deck role="document"><my-slide><my-slide></my-slide></my-slide><opaque-card></opaque-card></my-deck>'
    const host = document.body.firstElementChild!, surface = host.firstElementChild!
    const deck = Object.assign(host, {layoutController: {surface}})
    const {canvas} = editor.features
    expect(canvas.editingRoot).toBe(surface)
    document.body.append("Outside")
    expect(canvas.editingRoot).toBeNull()
    document.body.lastChild!.remove()
    deck.layoutController.surface = surface.firstElementChild!
    expect(canvas.editingRoot).toBeNull()
    deck.layoutController.surface = document.createElement("my-slide")
    host.attachShadow({mode: "open"}).append(deck.layoutController.surface)
    expect(canvas.editingRoot).toBeNull()
    deck.layoutController.surface = host.lastElementChild!
    expect(canvas.editingRoot).toBeNull()
    Object.defineProperty(deck.layoutController, "surface", {get() { throw new Error("upgrading") }})
    expect(canvas.editingRoot).toBeNull()
  })
})
