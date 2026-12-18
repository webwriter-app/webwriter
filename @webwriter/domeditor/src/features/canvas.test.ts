// @vitest-environment happy-dom
import {clearPresentationState, hasPresentationState, setPresentationState, trackPresentationStyles} from "../presentation-state.js"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import * as Y from "yjs"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import {canvasClass, canvasStyles} from "../document-layout"
import {defaultDocumentTheme} from "../document-themes"
import editorStyleString from "../editor.css?raw"
import {selectionChangeEvent} from "../editor-bridge"
import {$} from "../utility"
import type {LayoutViewport, LayoutViewportContext} from "../layout-viewport"

let editor: DOMEditor
const initialHead = document.head.cloneNode(true) as HTMLHeadElement
const initialBodyAttributes = Array.from(document.body.attributes, attribute => [attribute.name, attribute.value] as const)

const restoreAttributes = (element: Element, attributes: readonly (readonly [string, string])[]) => {
  for(const attribute of Array.from(element.attributes)) element.removeAttribute(attribute.name)
  for(const [name, value] of attributes) element.setAttribute(name, value)
}

const settle = async () => {
  await new Promise<void>(resolve => queueMicrotask(resolve))
  await new Promise<void>(resolve => queueMicrotask(resolve))
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
}

const makeRect = (left: number, top: number, width: number, height: number) => ({
  x: left, y: top, left, top, right: left + width, bottom: top + height, width, height,
  toJSON: () => ({}),
} as DOMRect)

const mockGeometry = (element: Element, rect: DOMRect) => vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect)

beforeEach(() => {
  document.head.replaceChildren(...Array.from(initialHead.childNodes, node => node.cloneNode(true)))
  document.body.replaceChildren()
  restoreAttributes(document.body, initialBodyAttributes)
  editor = new DOMEditor()
})

afterEach(() => {
  editor.destroy()
  vi.restoreAllMocks()
  document.head.replaceChildren(...Array.from(initialHead.childNodes, node => node.cloneNode(true)))
  document.body.replaceChildren()
  restoreAttributes(document.body, initialBodyAttributes)
  clearPresentationState(document.documentElement, "canvas-active")
})

describe("canvas document layout", () => {
  it("uses a widget's viewport through the public controller and disposes it when the layout stops filling the page", async () => {
    editor.schema.extendWidgets([{tagName: "drawing-viewport", editingConfig: {content: "flow*", layout: {viewport: "infinite"}}}])
    const widget = document.createElement("drawing-viewport")
    const control = document.createElement("button")
    control.textContent = "Package viewport"
    widget.setAttribute("role", "document")
    const clientPoint = vi.fn(() => ({x: 41, y: 29}))
    const navigate = vi.fn(), handleEvent = vi.fn((event: Event) => event.type === "wheel"), setHand = vi.fn()
    const onAbort = vi.fn()
    const controller = {
      surface: widget, active: true, zoom: 2, clientPoint, navigate, handleEvent, setHand,
      refresh: vi.fn(), reveal: vi.fn(), panAtEdge: () => false,
      cancelGestures: vi.fn(),
    } satisfies LayoutViewport
    const mountViewport = vi.fn((context: LayoutViewportContext) => {
      expect(context.cameraSlot).toBe(editor.appendix.querySelector("slot:not([name])"))
      expect(context.edit!.allows("insert", widget)).toBe(true)
      expect(context.signal.aborted).toBe(false)
      context.signal.addEventListener("abort", onAbort, {once: true})
      context.addControl(control)
      return controller
    })
    Object.assign(widget, {layoutController: {surface: widget, mountViewport}})
    document.body.replaceChildren(widget)
    editor.features.canvas.refresh()
    expect(mountViewport).toHaveBeenCalledOnce()
    expect(editor.features.canvas.zoom).toBe(2)
    expect(editor.features.canvas.clientPoint(25, 30)).toEqual({x: 41, y: 29})
    expect(editor.appendix.contains(control)).toBe(true)
    expect(clientPoint).toHaveBeenCalledWith(25, 30)
    const wheel = new WheelEvent("wheel", {cancelable: true})
    expect(editor.features.canvas.handleWheel(wheel, true)).toBe(true)
    expect(handleEvent).toHaveBeenCalledExactlyOnceWith(wheel, {allowStart: true, respectScrollContainers: false})
    const midDrag = new PointerEvent("pointerdown", {button: 1, bubbles: true, composed: true})
    document.body.dispatchEvent(midDrag)
    expect(handleEvent).toHaveBeenLastCalledWith(midDrag)
    const cancelled = new PointerEvent("pointercancel", {bubbles: true, composed: true})
    document.body.dispatchEvent(cancelled)
    expect(handleEvent).toHaveBeenLastCalledWith(cancelled)
    editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    expect(navigate).toHaveBeenCalledWith("zoom-in")
    widget.removeAttribute("role")
    await settle()
    expect(editor.features.canvas.cameraActive).toBe(false)
    expect(editor.features.canvas.zoom).toBe(1)
    const first = mountViewport.mock.calls[0][0]
    expect(first.signal.aborted).toBe(true)
    expect(first.edit!.allows("insert", widget)).toBe(false)
    expect(onAbort).toHaveBeenCalledOnce()
    expect(editor.appendix.contains(control)).toBe(false)
    expect(hasPresentationState(document.documentElement, "canvas-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("Package viewport")
    widget.setAttribute("role", "document")
    await settle()
    expect(mountViewport).toHaveBeenCalledTimes(2)
    const second = mountViewport.mock.calls[1][0]
    expect(second.signal).not.toBe(first.signal)
    expect(second.signal.aborted).toBe(false)
    editor.features.canvas.disable()
    expect(second.signal.aborted).toBe(true)
    expect(onAbort).toHaveBeenCalledTimes(2)
  })

  it.each(["decline", "wrong surface", "throw"])("aborts a partial widget viewport mount on %s and restores the appendix", (failure) => {
    editor.schema.extendWidgets([{tagName: "drawing-viewport", editingConfig: {content: "flow*", layout: {viewport: "infinite"}}}])
    const widget = document.createElement("drawing-viewport")
    widget.setAttribute("role", "document")
    const control = document.createElement("button")
    const cleanup = vi.fn()
    const mountViewport = vi.fn((context: LayoutViewportContext) => {
      context.addControl(control)
      context.cameraSlot.style.setProperty("--partial-viewport", "1")
      context.setPanning(true)
      context.signal.addEventListener("abort", cleanup)
      if(failure === "throw") throw new Error("Mount failed")
      if(failure === "wrong surface") return {
        surface: document.body, active: true, zoom: 1,
        clientPoint: (x, y) => ({x, y}), reveal: vi.fn(), panAtEdge: () => false,
        navigate: vi.fn(), setHand: vi.fn(), handleEvent: () => false, cancelGestures: vi.fn(),
      } satisfies LayoutViewport
      return null
    })
    if(failure === "throw") vi.spyOn(console, "warn").mockImplementation(() => {})
    Object.assign(widget, {layoutController: {surface: widget, mountViewport}})
    const slot = editor.appendix.querySelector<HTMLSlotElement>("slot:not([name])")!
    slot.setAttribute("style", "--original-slot-style: 1")
    document.body.replaceChildren(widget)
    editor.features.canvas.refresh()
    expect(mountViewport).toHaveBeenCalledOnce()
    const context = mountViewport.mock.calls[0][0]
    expect(context.signal.aborted).toBe(true)
    expect(cleanup).toHaveBeenCalledOnce()
    expect(slot.style.getPropertyValue("--partial-viewport")).toBe("")
    expect(editor.appendix.contains(control)).toBe(false)
    expect(hasPresentationState(document.body, "canvas-panning")).toBe(false)
    context.addControl(control)
    expect(editor.appendix.contains(control)).toBe(false)
    widget.removeAttribute("role")
    editor.features.canvas.refresh()
    expect(slot.getAttribute("style")).toBe("--original-slot-style: 1")
  })

  it.each(["canvas", "slides"] as const)("preserves authored popover positioning through %s conversion", mode => {
    document.body.innerHTML = '<p><button popovertarget="details">Open</button></p><div id="details" popover style="position:fixed;inset:auto">Popup</div>'
    const popup = document.getElementById("details")!
    const style = popup.getAttribute("style")
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    expect(document.getElementById("details")).toBe(popup)
    expect(popup.getAttribute("style")).toBe(style)
    expect(editor.setDocumentLayout("document", mode)).toBe(true)
    expect(popup.getAttribute("style")).toBe(style)
  })

  it("repairs loose native text as a Canvas item before synchronizing", () => {
    document.body.innerHTML = "<p>Original</p>"
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    const original = document.body.firstElementChild
    const text = document.createTextNode("Loose text")
    document.body.append(text)
    editor.doc.syncFromDOM()

    expect(document.body.firstElementChild).toBe(original)
    expect(document.body.lastElementChild?.outerHTML).toBe("<p>Loose text</p>")
    expect(document.body.lastElementChild?.firstChild).toBe(text)
    expect(editor.doc.body.toString()).toContain("<p>Loose text</p>")
  })

  it.each((["canvas", "slides"] as const).flatMap(mode => ["command", "double-click", "paste"].map(operation => ({mode, operation}))))("starts new $mode items in front through $operation and undoes placement with insertion", async ({mode, operation}) => {
    document.body.innerHTML = '<p id="front" style="z-index:40">Front</p><!--keep--><custom-card style="z-index:7"><p>Private</p></custom-card>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const root = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    mockGeometry(root, makeRect(0, 0, 900, 700))
    const before = Array.from(root.children)
    const front = document.getElementById("front")!
    const original = before.map(element => element.outerHTML)
    await settle()
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    $.move(root, root.childNodes.length)
    if(operation === "command") editor.features.manipulation.actions.insert({type: "insert", html: '<custom-card><p>New</p><!--inside--></custom-card>'})
    else if(operation === "double-click") root.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, composed: true, cancelable: true, button: 0, clientX: 500, clientY: 300}))
    else {
      const data = new DataTransfer()
      data.setData("text/html", '<img alt="New image">')
      root.dispatchEvent(new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData: data}))
    }
    const added = Array.from(root.children).filter(element => !before.includes(element)) as HTMLElement[]
    expect(added).toHaveLength(1)
    expect(Number(getComputedStyle(added[0]).zIndex)).toBeGreaterThan(40)
    expect(before.map(element => element.outerHTML)).toEqual(original)
    const id = added[0].id, style = added[0].getAttribute("style")
    await settle()
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).toContain("z-index: 41")
    expect(editor.toHTML(true)).not.toMatch(/◆|transform-overlay/)
    editor.doc.undo()
    expect(added[0].isConnected).toBe(false)
    expect(document.getElementById("front")?.getAttribute("style")).toBe(front.getAttribute("style"))
    editor.doc.redo()
    const currentRoot = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    const restored = id ? document.getElementById(id)! : Array.from(currentRoot.children).find(element => element.getAttribute("style") === style)!
    expect(restored.getAttribute("style")).toBe(style)
  })

  it("saves current camera bounds as one shared, serializable starting view and replaces them on save", () => {
    document.body.innerHTML = '<!--keep--><test-widget><span>Keep</span></test-widget>'
    editor.features.canvas.convert("canvas")
    const canvas = editor.features.canvas
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    const origin = canvas.clientPoint(0, 0), zoom = canvas.zoom
    const widget = document.querySelector("test-widget")!, html = widget.outerHTML
    const button = editor.appendix.querySelector<HTMLButtonElement>('button[name="add-starting-view"]')!
    expect(button).not.toBeNull()
    button.click()
    const frame = document.querySelector<HTMLDivElement>(".ww-canvas-starting-view")!
    expect(editor.features.transformation.target).not.toBe(frame)
    expect(parseFloat(frame.style.left)).toBeCloseTo(origin.x)
    expect(parseFloat(frame.style.top)).toBeCloseTo(origin.y)
    expect(parseFloat(frame.style.width)).toBeCloseTo(window.innerWidth / zoom)
    expect(parseFloat(frame.style.height)).toBeCloseTo(window.innerHeight / zoom)
    expect(widget.outerHTML).toBe(html)
    expect(document.body.firstChild?.nodeType).toBe(Node.COMMENT_NODE)
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-out"})
    canvas.actions.saveCanvasStartingView({type: "saveCanvasStartingView"})
    expect(document.querySelectorAll(".ww-canvas-starting-view")).toHaveLength(1)
    expect(document.querySelector(".ww-canvas-starting-view")).toBe(frame)
    expect(parseFloat(frame.style.width)).toBeCloseTo(window.innerWidth / canvas.zoom)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).toContain("ww-canvas-starting-view")
    const saved = editor.toHTML(true)
    expect(saved).toContain("ww-canvas-starting-view")
    expect(saved).not.toMatch(/part="canvas-starting-view"|◆/)
  })

  it("moves and resizes the starting view with undo and cancels stale gestures", async () => {
    editor.options.loadCanvasSnapdom = () => vi.fn(async () => ({toPng: async () => ({src: "data:image/png,preview"})})) as unknown as typeof import("@zumer/snapdom").snapdom
    document.body.innerHTML = "<p>Keep</p>"
    const canvas = editor.features.canvas
    canvas.convert("canvas")
    const toggle = editor.appendix.querySelector<HTMLButtonElement>('[name="minimap-toggle"]')!
    editor.appendix.querySelector<HTMLButtonElement>('[name="add-starting-view"]')!.click()
    const frame = document.querySelector<HTMLDivElement>(".ww-canvas-starting-view")!
    Object.assign(frame.style, {left: "30px", top: "40px", width: "500px", height: "300px"})
    const slot = editor.appendix.querySelector("slot")!
    vi.spyOn(slot, "getBoundingClientRect").mockImplementation(() => {
      const [x, y] = [slot.style.left, slot.style.top].map(value => parseFloat(value) * canvas.zoom)
      return makeRect(x, y, 1280 * canvas.zoom, 720 * canvas.zoom)
    })
    vi.spyOn(frame, "getBoundingClientRect").mockImplementation(() => {
      const origin = slot.getBoundingClientRect()
      return makeRect(origin.left + parseFloat(frame.style.left) * canvas.zoom, origin.top + parseFloat(frame.style.top) * canvas.zoom,
        parseFloat(frame.style.width) * canvas.zoom, parseFloat(frame.style.height) * canvas.zoom)
    })
    editor.doc.syncFromDOM()
    toggle.click(); toggle.click()
    const outline = editor.appendix.querySelector<HTMLElement>('[part="canvas-minimap-starting-view"]')!
    const edge = outline.querySelector<HTMLButtonElement>("button")!
    await vi.waitFor(() => expect(outline.hidden).toBe(false))
    expect(editor.appendix.querySelector('[part="canvas-starting-view"]')).toBeNull()
    expect(getComputedStyle(frame).visibility).toBe("hidden")
    expect(editor.features.transformation.target).not.toBe(frame)
    const map = editor.appendix.querySelector<HTMLButtonElement>('[part="canvas-minimap"]')!
    const [, , width, height] = map.querySelector("svg")!.getAttribute("viewBox")!.split(" ").map(Number)
    mockGeometry(map, makeRect(0, 0, width / 10, height / 10))
    vi.spyOn(edge, "setPointerCapture").mockImplementation(() => {})
    const pointer = (type: string, clientX: number, clientY: number, handle: HTMLElement = edge) => handle.dispatchEvent(
      new PointerEvent(type, {pointerId: 1, isPrimary: true, clientX, clientY, bubbles: true, composed: true}),
    )
    const original = frame.getAttribute("style")
    const zoom = canvas.zoom
    const position = outline.style.left, widthBefore = outline.style.width
    pointer("pointerdown", 20, 20)
    pointer("pointermove", 22, 23)
    expect(canvas.clientPoint(window.innerWidth / 2, window.innerHeight / 2)).toEqual({x: expect.closeTo(300), y: expect.closeTo(220)})
    expect(canvas.zoom).toBe(zoom)
    expect(outline.style.left).not.toBe(position)
    expect(outline.style.width).toBe(widthBefore)
    expect(frame.getAttribute("style")).toBe(original)
    pointer("pointerup", 22, 23)
    expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height]).toEqual(["50px", "70px", "500px", "300px"])
    editor.doc.undo()
    expect(frame.getAttribute("style")).toBe(original)

    pointer("pointerdown", 20, 20)
    pointer("pointermove", 22, 23)
    pointer("pointercancel", 22, 23)
    expect(frame.getAttribute("style")).toBe(original)

    const corner = outline.querySelector<HTMLElement>('[data-corner="nw"]')!
    vi.spyOn(corner, "setPointerCapture").mockImplementation(() => {})
    map.click()
    expect(edge.getAttribute("aria-pressed")).toBe("false")
    edge.click()
    expect(edge.getAttribute("aria-pressed")).toBe("true")
    const cameraBeforeResize = slot.getAttribute("style")
    pointer("pointerdown", 20, 20, corner)
    pointer("pointermove", 27, 24, corner)
    expect(outline.style.width).not.toBe(widthBefore)
    expect(frame.getAttribute("style")).toBe(original)
    expect(slot.getAttribute("style")).toBe(cameraBeforeResize)
    pointer("pointerup", 27, 24, corner)
    expect([frame.style.left, frame.style.top, frame.style.width, frame.style.height]).toEqual(["100px", "80px", "430px", "260px"])
    editor.doc.undo()
    expect(frame.getAttribute("style")).toBe(original)

    pointer("pointerdown", 20, 20)
    pointer("pointermove", 22, 23)
    vi.spyOn(edge, "hasPointerCapture").mockReturnValue(true)
    const release = vi.spyOn(edge, "releasePointerCapture").mockImplementation(() => {})
    const replacement = frame.cloneNode() as HTMLDivElement
    replacement.style.left = "170px"
    frame.replaceWith(replacement)
    pointer("pointermove", 28, 29)
    pointer("pointerup", 28, 29)
    expect(release).toHaveBeenCalledWith(1)
    expect(replacement.style.left).toBe("170px")
    expect(frame.getAttribute("style")).toBe(original)
    canvas.disable()
    expect(outline.isConnected).toBe(false)
  })

  it("rejects saving the starting view outside Canvas or while editing is locked", () => {
    const save = () => editor.features.canvas.actions.saveCanvasStartingView({type: "saveCanvasStartingView"})
    expect(save()).toBe(false)
    editor.features.canvas.convert("canvas")
    vi.spyOn(editor, "isEditingLocked", "get").mockReturnValue(true)
    expect(save()).toBe(false)
    expect(document.querySelector(".ww-canvas-starting-view")).toBeNull()
  })

  it("groups starting-view navigation with add or delete, preserves bounds, and supports undo", async () => {
    document.body.innerHTML = "<p>Keep</p>"
    const canvas = editor.features.canvas
    canvas.convert("canvas")
    const controls = () => editor.appendix.querySelector<HTMLElement>('.◆canvas-starting-view-controls')!
    expect(controls().getAttribute("role")).toBe("group")
    const show = controls().querySelector<HTMLButtonElement>('[name="starting-view"]')!
    expect(show.disabled).toBe(true)
    const add = controls().querySelector<HTMLButtonElement>('[name="add-starting-view"]')!
    expect(add).toBe(controls().firstElementChild)
    expect(add.getAttribute("aria-label")).toBe("Add starting view")
    expect(add.querySelector("svg")).not.toBeNull()
    add.click()
    const frame = document.querySelector<HTMLDivElement>(".ww-canvas-starting-view")!
    expect(show.disabled).toBe(false)
    expect(editor.features.transformation.target).not.toBe(frame)
    Object.assign(frame.style, {left: "-300px", top: "80px", width: "500px", height: "400px"})
    const bounds = frame.getAttribute("style")
    $.move(document.body.firstElementChild!)
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-out"})
    show.click()
    expect(editor.features.transformation.target).not.toBe(frame)
    expect(frame.getAttribute("style")).toBe(bounds)
    const remove = controls().querySelector<HTMLButtonElement>('[name="delete-starting-view"]')!
    expect(remove.hidden).toBe(false)
    expect(remove.getAttribute("aria-label")).toBe("Delete starting view")
    remove.querySelector("path")!.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))
    expect(document.querySelector(".ww-canvas-starting-view")).toBeNull()
    expect(controls().querySelector('[name="add-starting-view"]')).toBe(add)
    expect(show.disabled).toBe(true)
    editor.doc.undo()
    await settle()
    expect(document.querySelector(".ww-canvas-starting-view")).not.toBeNull()
    expect(controls().querySelector('[name="delete-starting-view"]')).toBe(add)
    expect(show.disabled).toBe(false)
  })

  it("undoes saving bounds and follows remote starting-view changes without moving the local camera", async () => {
    document.body.innerHTML = "<p>Keep</p>"
    const canvas = editor.features.canvas
    canvas.convert("canvas")
    editor.doc.syncFromDOM()
    canvas.actions.saveCanvasStartingView({type: "saveCanvasStartingView"})
    editor.doc.undo()
    expect(document.querySelector(".ww-canvas-starting-view")).toBeNull()
    editor.doc.redo()
    expect(document.querySelector(".ww-canvas-starting-view")).not.toBeNull()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc), "initial-sync")
      const body = sharedDOMBody(remote)
      const index = body.toArray().findIndex(node => node instanceof Y.XmlElement && node.getAttribute("class") === "ww-canvas-starting-view")
      expect(index).toBeGreaterThanOrEqual(0)
      const bounds = body.get(index) as Y.XmlElement
      bounds.setAttribute("style", "position:absolute;left:-300px;top:80px;width:500px;height:400px")
      const slot = editor.appendix.querySelector("slot")!, camera = slot.getAttribute("style")
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-client")
      await settle()
      expect(document.querySelector<HTMLElement>(".ww-canvas-starting-view")!.style.left).toBe("-300px")
      expect(slot.getAttribute("style")).toBe(camera)
      body.delete(index, 1)
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-client")
      await settle()
      expect(document.querySelector(".ww-canvas-starting-view")).toBeNull()
      expect(editor.appendix.querySelector<HTMLElement>('[part="canvas-minimap-starting-view"]')!.hidden).toBe(true)
      expect(slot.getAttribute("style")).toBe(camera)
    }
    finally { remote.destroy() }
  })

  it("installs a CSP-compatible layout stylesheet and removes it on disable", () => {
    const layout = document.adoptedStyleSheets.find(sheet => Array.from(sheet.cssRules)
      .some(rule => (rule as CSSStyleRule).selectorText === "body.ww-canvas"))
    expect(layout).toBeDefined()
    expect(document.head.querySelector("style")).toBeNull()
    editor.features.canvas.disable()
    expect(document.adoptedStyleSheets).not.toContain(layout)
    editor.features.canvas.enable()
    expect(document.adoptedStyleSheets.some(sheet => Array.from(sheet.cssRules)
      .some(rule => (rule as CSSStyleRule).selectorText === "body.ww-canvas"))).toBe(true)
  })

  it("inherits native details backgrounds in editing and saved canvas layouts", () => {
    document.body.style.backgroundColor = "rgb(240, 248, 255)"
    document.body.innerHTML = '<details><summary>Closed</summary></details><figure style="background-color: rgb(232, 240, 254)"><details open><summary>Nested</summary><p>Content</p></details></figure><details style="background-color: pink"><summary>Authored</summary></details><details is="custom-details" style="background-color: rgb(255, 228, 225)"><summary>Widget</summary></details>'
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    const [closed, nested, authored, widget] = document.querySelectorAll("details")
    const check = () => {
      // Happy DOM does not resolve `inherit` inside the theme's @layer, so
      // verify the bundled rule alongside the concrete parent and author styles.
      expect(defaultDocumentTheme.source).toMatch(/details:not\(\[is\]\)\s*\{\s*background-color:\s*inherit\s*;?\s*\}/)
      expect(getComputedStyle(document.body).backgroundColor).toBe("rgb(240, 248, 255)")
      expect(getComputedStyle(nested.parentElement!).backgroundColor).toBe("rgb(232, 240, 254)")
      expect(closed.style.backgroundColor).toBe("")
      expect(nested.style.backgroundColor).toBe("")
      expect(getComputedStyle(authored).backgroundColor).toBe("pink")
      expect(getComputedStyle(widget).backgroundColor).toBe("rgb(255, 228, 225)")
    }
    check()
    editor.features.canvas.disable()
    check()
    expect(editor.setDocumentLayout("document", "canvas")).toBe(true)
    check()
    expect(editor.toHTML(true)).toContain('style="background-color: pink;"')
    expect(editor.toHTML(true)).toContain('is="custom-details" style="background-color: rgb(255, 228, 225);"')
  })

  it.each(["text", "root"])("keeps the canvas camera still when Backspace deletes %s", async kind => {
    document.body.innerHTML = "<p>Text</p><p>Neighbor</p>"
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    const paragraph = document.querySelector("p")!
    if(kind === "root") $.selectElement(paragraph)
    else $.selectRange(paragraph.firstChild!, 1, paragraph.firstChild!, 3)
    editor.features.selection.processSelection(false, {scrollIntoView: false})
    const reveal = vi.spyOn(editor.features.canvas, "reveal")
    paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))
    await settle()
    expect(reveal).not.toHaveBeenCalled()
    if(kind === "root") expect(paragraph.isConnected).toBe(false)
    else expect(paragraph.textContent).toBe("Tt")
  })

  it("cancels pending caret reveal for native backward deletion but still reveals typing", async () => {
    document.body.innerHTML = "<p>Text</p>"
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    const reveal = vi.spyOn(editor.features.canvas, "reveal")
    paragraph.dispatchEvent(new InputEvent("input", {inputType: "insertText", bubbles: true}))
    for(const type of ["beforeinput", "input"]) paragraph.dispatchEvent(new InputEvent(type, {inputType: "deleteContentBackward", bubbles: true, cancelable: true}))
    await settle()
    expect(reveal).not.toHaveBeenCalled()
    paragraph.dispatchEvent(new InputEvent("input", {inputType: "insertText", bubbles: true}))
    await settle()
    expect(reveal).toHaveBeenCalledOnce()
  })

  it.each([
    {html: "", selection: "background"},
    {html: "<p></p>", selection: "background"},
    {html: "<p><br></p>", selection: "background"}, {html: "<p><br></p>", selection: "paragraph"},
  ])("restores a text caret when converting an empty canvas ($html, $selection) to Document", async ({html, selection}) => {
    document.body.classList.add(canvasClass)
    document.body.innerHTML = html
    editor.doc.syncFromDOM()
    if(selection === "paragraph") editor.features.selection.selectElement(document.body.firstElementChild!)
    else {
      $.move(document.body, 0)
      editor.features.selection.processSelection()
    }

    expect(editor.setDocumentLayout("document", "canvas")).toBe(true)
    await settle()

    const paragraph = document.body.firstElementChild!
    expect(editor.toHTML(true)).toBe("<p></p>")
    expect($.anchor).toBe(paragraph)
    expect($.focus).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect($.focusOffset).toBe(0)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect($.isElementSelection).toBe(false)
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(paragraph, "empty-selected")).toBe(true)
    for(const marker of ["◆node-selection-active", "◆gap-caret-visible", "◆element-selected"]) {
      expect(document.body.classList.contains(marker)).toBe(false)
    }
  })

  it.each(["", "<p></p>", "<p><br></p>", "<h2></h2>", "<section><p>Content</p><!--keep--></section>"])("retains the document selection when converting Canvas to Document (%s)", async html => {
    document.body.classList.add(canvasClass)
    document.body.innerHTML = html
    editor.doc.syncFromDOM()
    editor.features.selection.actions.selectNode({type: "selectNode", path: []})

    expect(editor.setDocumentLayout("document", "canvas")).toBe(true)
    await settle()

    expect($.selectedElement).toBe(document.body)
    expect(hasPresentationState(document.body, "element-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    editor.postSelectionPath()
    expect(post.mock.calls.at(-1)![0].detail).toMatchObject({
      nodeSelected: true,
      path: [{path: [], name: "Document", icon: "Document"}],
    })
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("posts Canvas as the breadcrumb root and restores Document after conversion", () => {
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    for(const mode of ["canvas", "document"] as const) {
      expect(editor.features.canvas.convert(mode)).toBe(true)
      editor.postSelectionPath()
      const event = postMessage.mock.calls.at(-1)![0]
      expect(event.type).toBe(selectionChangeEvent)
      expect(event.detail.path[0]).toMatchObject({path: [], name: mode === "canvas" ? "Canvas" : "Document", icon: mode === "canvas" ? "Canvas" : "Document"})
    }
  })

  it("keeps a dotted canvas background while editing and in the saved layout", () => {
    const theme = document.createElement("style")
    theme.textContent = "* { background-repeat: no-repeat; }"
    document.head.append(theme)
    editor.features.canvas.convert("canvas")
    const style = document.createElement("style")
    style.textContent = editorStyleString
    document.head.append(style)
    const dots = editor.appendix.querySelector<HTMLCanvasElement>('canvas[part="canvas-background"]')!
    expect(dots).toBeInstanceOf(HTMLCanvasElement)
    expect(dots.getAttribute("aria-hidden")).toBe("true")

    editor.features.canvas.disable()
    expect(dots.isConnected).toBe(false)
    style.remove()
    expect(getComputedStyle(document.body).backgroundImage).toContain("radial-gradient")
    expect(getComputedStyle(document.body).backgroundSize).toBe("20px 20px")
    expect(getComputedStyle(document.body).backgroundRepeat).toBe("repeat")
    const saved = new DOMParser().parseFromString(editor.toHTML(), "text/html")
    expect(saved.head.querySelector('link[data-webwriter-layout-stylesheet="canvas"]')?.getAttribute("href")).toContain("/dist/canvas.css")
  })

  it("keeps the canvas grid over a themed background in the editor and exported layout", () => {
    const originalRootStyle = document.documentElement.getAttribute("style")
    try {
      editor.features.canvas.convert("canvas")
      $.selectElement(document.body)
      editor.features.manipulation.actions.setDocumentThemeStyles({type: "setDocumentThemeStyles", styles: {"background-color": "#f8faf4"}})
      expect(document.body.style.backgroundColor).toBe("#f8faf4")
      expect(editor.appendix.querySelector('canvas[part="canvas-background"]')).not.toBeNull()
      expect(getComputedStyle(document.body).isolation).toBe("isolate")
      editor.features.canvas.disable()
      expect(getComputedStyle(document.body).backgroundImage).toContain("radial-gradient")
      const saved = new DOMParser().parseFromString(editor.toHTML(), "text/html")
      expect(saved.head.querySelector('link[data-webwriter-layout-stylesheet="canvas"]')?.getAttribute("href")).toContain("/dist/canvas.css")
      expect(saved.body.style.backgroundColor).toBe("#f8faf4")
    }
    finally {
      if(originalRootStyle === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", originalRootStyle)
    }
  })

  it("keeps native text input inside positioned paragraphs without materializing a new element", () => {
    editor.features.canvas.actions.startCanvas({type: "startCanvas"})
    const paragraph = document.body.firstElementChild as HTMLElement
    for(const value of ["", "Existing text"]) {
      paragraph.textContent = value
      $.move(paragraph.firstChild ?? paragraph, 0)
      const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "x"})
      paragraph.dispatchEvent(input)
      expect(input.defaultPrevented).toBe(false)
      expect(document.body.firstElementChild).toBe(paragraph)
      expect(paragraph.querySelector("link")).toBeNull()
      expect(paragraph.textContent).toBe(value)
      expect(editor.features.manipulation.ensureTextBlock()).toBeNull()
    }
  })

  it("uses an arrow on the canvas background and native cursors on its items", () => {
    document.body.innerHTML = '<p>Canvas text</p><figure style="cursor: crosshair">Custom cursor</figure>'
    const style = document.createElement("style")
    style.textContent = editorStyleString
    document.head.append(style)
    editor.features.canvas.convert("canvas")

    expect(getComputedStyle(document.body).cursor).toBe("default")
    // Native-browser coverage checks the low-specificity item reset; Happy
    // DOM incorrectly lets the inherited BODY cursor override :where().
    expect(getComputedStyle(document.querySelector("figure")!).cursor).toBe("crosshair")
    const cursorRules = (cursor: string) => document.adoptedStyleSheets.flatMap(sheet =>
      Array.from(sheet.cssRules).flatMap(rule => "cssRules" in rule ? Array.from((rule as CSSGroupingRule).cssRules) : [rule])
    ).find(rule => rule instanceof CSSStyleRule && rule.style.cursor === cursor
      && rule.selectorText.startsWith("body:where(body):not(.ww-inactive-presentation)")) as CSSStyleRule
    setPresentationState(document.body, "canvas-hand")
    expect(cursorRules("grab").selectorText).toContain("body:where(body):not(.ww-inactive-presentation) *")
    setPresentationState(document.body, "canvas-panning")
    expect(cursorRules("grabbing").selectorText).toContain("body:where(body):not(.ww-inactive-presentation) *")
    editor.features.canvas.convert("document")
    expect(getComputedStyle(document.body).cursor).not.toBe("default")
  })

  it("suppresses the native item caret only while the canvas background is selected", () => {
    document.body.innerHTML = '<p>Canvas text</p>'
    editor.features.canvas.convert("canvas")
    const style = document.createElement("style")
    style.textContent = editorStyleString
    document.head.append(style)
    const untrack = trackPresentationStyles(document, style.sheet!)
    const paragraph = document.querySelector("p")!
    document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0}))
    document.body.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))

    expect(hasPresentationState(document.body, "empty-selected")).toBe(true)
    expect(editor.features.selection.emptyDocumentCaret).not.toBeNull()
    expect(getComputedStyle(document.body).caretColor).toBe("transparent")
    expect(getComputedStyle(paragraph).caretColor).toBe("transparent")

    $.move(paragraph.firstChild!, 2)
    editor.features.selection.processSelection()
    expect(hasPresentationState(document.body, "empty-selected")).toBe(false)
    expect(getComputedStyle(paragraph).caretColor).not.toBe("transparent")
    untrack()
  })

  it("does not use metadata elements as a text-block fallback at an inline gap", () => {
    document.body.innerHTML = '<p><img alt="Keep"></p>'
    editor.features.canvas.convert("canvas")
    const paragraph = document.body.firstElementChild!, image = paragraph.firstElementChild!
    $.selectGap(image, "before")
    expect(editor.features.manipulation.ensureTextBlock()).toBeNull()
    expect(paragraph.firstElementChild).toBe(image)
    expect(paragraph.childNodes.length).toBe(1)
  })
  it("starts in document mode without the old appendix template shortcuts", () => {
    const canvas = editor.features.canvas

    expect(canvas.getState()).toEqual({mode: "document", canConvert: true, zoom: 100})
    const start = editor.appendix.querySelector<HTMLButtonElement>('button[name="start"]')
    expect(start).toBeNull()
    expect(editor.appendix.querySelector<HTMLElement>("[part=canvas-controls]")!.hidden).toBe(true)
    expect(document.body.querySelector(".◆canvas-controls")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("canvas-controls")
  })

  it("only accepts the empty paragraph shortcut for a truly empty document", async () => {
    const canvas = editor.features.canvas
    const cases = [
      "<p></p>",
      "<p><br></p>",
      "<p>text</p>",
      "<p></p><p></p>",
      "<p></p><unknown-widget></unknown-widget>",
    ]

    for(const html of cases) {
      document.body.innerHTML = html
      await settle()
      if(html === "<p></p>" || html === "<p><br></p>") expect(canvas.emptyParagraph()).not.toBeNull()
      else expect(canvas.emptyParagraph()).toBeNull()
      expect(canvas.getState().mode).toBe("document")
    }
  })

  it("stops empty-paragraph discovery after two eligible items", () => {
    const canvas = editor.features.canvas
    // This checks a bounded DOM query, not reconciliation of a large edit.
    // Stop observers before mounting the large fixture so teardown does not
    // synchronize all 1000 paragraphs after the query has already completed.
    editor.destroy()
    document.body.innerHTML = Array.from({length: 1000}, (_, index) => `<p>${index}</p>`).join("")
    const getState = vi.spyOn(canvas, "getState")
    const matches = vi.spyOn(HTMLElement.prototype, "matches")

    expect(canvas.emptyParagraph()).toBeNull()
    expect(matches).toHaveBeenCalledTimes(2)
    expect(getState).not.toHaveBeenCalled()
  })

  it("recognizes an empty paragraph alongside bootstrap and metadata elements", () => {
    document.body.innerHTML = '<p></p><script class="◆editor-only" type="module"></script><style></style><link rel="stylesheet" href="/unused.css"><meta name="viewport"><template><p>Template content</p></template>'
    const paragraph = document.body.querySelector("p")!
    expect(editor.features.canvas.emptyParagraph()).toBe(paragraph)
    paragraph.textContent = "Authored content"
    expect(editor.features.canvas.emptyParagraph()).toBeNull()
  })

  it("treats custom elements and SVG as eligible layout items", () => {
    for(const html of ["<p></p><custom-card></custom-card>", '<p></p><svg><circle r="2"></circle></svg>']) {
      document.body.innerHTML = html
      expect(editor.features.canvas.emptyParagraph()).toBeNull()
    }
  })

  it("rechecks a stale startCanvas request against current DOM", () => {
    const canvas = editor.features.canvas
    document.body.firstElementChild!.textContent = "content added after the button was rendered"

    expect(canvas.actions.startCanvas({type: "startCanvas"})).toBe(false)
    expect(canvas.getState().mode).toBe("document")
    expect(document.body.classList.contains(canvasClass)).toBe(false)
  })

  it("preserves nodes, comments, custom elements, SVG, and nested layout while converting", () => {
    document.body.innerHTML = '<custom-card id="card" data-authored="yes"><p>Nested custom</p></custom-card><svg id="shape" viewBox="0 0 20 20"><g><path d="M0 0"></path></g></svg><figure id="layout" style="display:grid;grid-template-columns:1fr 1fr"><blockquote><p>Nested layout</p></blockquote></figure><!--keep-->'
    editor.doc.syncFromDOM()
    const figure = document.querySelector("figure")!
    const custom = document.querySelector("custom-card")!
    const nested = custom.querySelector("p")!
    const svg = document.querySelector("svg")!
    const path = svg.querySelector("path")!
    const nodes = Array.from(document.body.childNodes)
    mockGeometry(document.body, makeRect(10, 20, 800, 600))
    mockGeometry(custom, makeRect(40, 70, 200, 100))
    mockGeometry(svg, makeRect(300, 70, 40, 30))
    mockGeometry(figure, makeRect(40, 70, 500, 300))

    expect(editor.features.canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })).toBe(true)

    expect(Array.from(document.body.childNodes)).toEqual(nodes)
    expect(document.querySelector("figure")).toBe(figure)
    expect(document.querySelector("custom-card")).toBe(custom)
    expect(custom.querySelector("p")).toBe(nested)
    expect(document.querySelector("svg")).toBe(svg)
    expect(svg.querySelector("path")).toBe(path)
    expect(document.querySelector("#layout")?.getAttribute("style")).toContain("display: grid")
    expect(document.body.lastChild).toBe(nodes[3])
    expect(editor.features.canvas.getState().mode).toBe("canvas")
  })

  it("uses a geometry snapshot for deterministic placement", () => {
    document.body.innerHTML = '<figure id="one" style="width:200px;margin-left:5px;margin-top:7px;color:red">One</figure><svg id="two" width="40" height="30"></svg><!--keep-->'
    editor.doc.syncFromDOM()
    const one = document.querySelector<HTMLElement>("#one")!
    const two = document.querySelector<SVGSVGElement>("#two")!
    mockGeometry(document.body, makeRect(10, 20, 800, 600))
    mockGeometry(one, makeRect(40, 70, 200, 50))
    mockGeometry(two, makeRect(300, 180, 40, 30))

    expect(editor.features.canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })).toBe(true)
    expect(one.style.position).toBe("absolute")
    expect(one.style.left).toBe("25px")
    expect(one.style.top).toBe("43px")
    expect(one.style.width).toBe("200px")
    expect(one.style.color).toBe("red")
    expect(two.style.position).toBe("absolute")
    expect(two.style.left).toBe("290px")
    expect(two.style.top).toBe("160px")
  })

  it("rejects raw direct text and a custom document root", () => {
    document.body.innerHTML = "<p>content</p>raw text"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.getState().canConvert).toBe(false)
    expect(editor.features.canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })).toBe(false)
    expect(document.body.classList.contains(canvasClass)).toBe(false)

    document.body.innerHTML = '<document-widget role="document"><p>inside</p></document-widget>'
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.getState().canConvert).toBe(false)
    expect(editor.features.canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })).toBe(false)
  })

  it("makes expectedMode and editing locks safe no-ops", () => {
    const canvas = editor.features.canvas
    expect(canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "canvas",
    })).toBe(false)
    const owner = {}
    editor.lockEditing(owner)
    expect(canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })).toBe(false)
    editor.unlockEditing(owner)
    expect(canvas.getState().mode).toBe("document")
  })

  it("undoes and redoes conversion in both directions", async () => {
    document.body.innerHTML = "<p>Canvas content</p>"
    editor.doc.syncFromDOM()
    const canvas = editor.features.canvas
    expect(canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })).toBe(true)
    expect(canvas.getState().mode).toBe("canvas")

    editor.doc.undo()
    await settle()
    expect(canvas.getState().mode).toBe("document")
    expect(document.body.classList.contains(canvasClass)).toBe(false)
    editor.doc.redo()
    await settle()
    expect(canvas.getState().mode).toBe("canvas")

    expect(canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "document", expectedMode: "canvas",
    })).toBe(true)
    editor.doc.undo()
    await settle()
    expect(canvas.getState().mode).toBe("canvas")
    editor.doc.redo()
    await settle()
    expect(canvas.getState().mode).toBe("document")
  })

  it("serializes authored canvas class and placement while excluding the local camera", () => {
    document.body.innerHTML = '<p class="authored" style="color: red">Canvas content</p>'
    document.body.classList.add("authored-body")
    editor.doc.syncFromDOM()
    mockGeometry(document.body, makeRect(0, 0, 800, 600))
    mockGeometry(document.body.firstElementChild!, makeRect(20, 30, 200, 40))
    editor.features.canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })
    const html = editor.toHTML()
    expect(html).toContain(`class="authored-body ${canvasClass}"`)
    expect(html).toContain("position: absolute")
    expect(html).toContain("color: red")
    const parsed = new DOMParser().parseFromString(html, "text/html")
    expect(parsed.body.outerHTML).not.toContain("◆canvas")
    expect(parsed.body.outerHTML).not.toContain("canvas-controls")
    expect(hasPresentationState(parsed.documentElement, "canvas-active")).toBe(false)
    expect(parsed.querySelector("#webwriter-canvas-viewer")).not.toBeNull()
  })

  it("removes local canvas controls, styles, and markers on disable while retaining authored mode", () => {
    document.body.innerHTML = "<p>Canvas content</p>"
    editor.doc.syncFromDOM()
    editor.features.canvas.actions.setDocumentLayout({
      type: "setDocumentLayout", mode: "canvas", expectedMode: "document",
    })
    expect(editor.appendix.querySelector('[part="canvas-controls"]')).not.toBeNull()
    expect(hasPresentationState(document.documentElement, "canvas-active")).toBe(true)
    expect(document.head.querySelector(`style`)).not.toBeNull()

    const canvasSheet = (editor.features.canvas as any).stylesheet as CSSStyleSheet
    editor.features.canvas.disable()

    expect(document.body.classList.contains(canvasClass)).toBe(true)
    expect(editor.appendix.querySelector('[part="canvas-controls"]')).toBeNull()
    expect(hasPresentationState(document.documentElement, "canvas-active")).toBe(false)
    expect(editor.appendix.adoptedStyleSheets).not.toContain(canvasSheet)
    expect(Array.from(document.head.querySelectorAll("style")).some(style => style.textContent === canvasStyles)).toBe(true)
  })

  it("refreshes mode controls after direct and remote changes", async () => {
    const canvas = editor.features.canvas
    document.body.classList.add(canvasClass)
    await settle()
    expect(canvas.getState().mode).toBe("canvas")
    expect(editor.appendix.querySelector('button[name="zoom-in"]')).not.toBeNull()

    document.body.classList.remove(canvasClass)
    await settle()
    expect(canvas.getState().mode).toBe("document")
    expect(editor.appendix.querySelector<HTMLElement>("[part=canvas-controls]")!.hidden).toBe(true)

    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc), "initial-sync")
    sharedDOMBody(remote).setAttribute("class", canvasClass)
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-client")
    await settle()
    expect(canvas.getState().mode).toBe("canvas")
    expect(editor.appendix.querySelector('button[name="zoom-out"]')).not.toBeNull()
    remote.destroy()
  })

  it("supports local zoom and accessible icon controls in canvas mode", () => {
    const canvas = editor.features.canvas
    expect(canvas.actions.startCanvas({type: "startCanvas"})).toBe(true)
    const controls = editor.appendix.querySelector<HTMLElement>('[part="canvas-controls"]')!
    for(const control of [controls, ...controls.querySelectorAll("button, output")]) {
      expect(getComputedStyle(control).userSelect).toBe("none")
    }
    const minimap = controls.querySelector("[part=canvas-minimap]")!
    const reset = () => controls.querySelector<HTMLButtonElement>('[name="actual-size"]')!
    expect(reset().disabled).toBe(true)
    const observer = new MutationObserver(() => {})
    observer.observe(controls, {childList: true, subtree: true})
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    canvas.refresh()
    const removedNodes = observer.takeRecords().flatMap(record => Array.from(record.removedNodes))
    observer.disconnect()
    expect(removedNodes.some(node => node.contains(minimap))).toBe(false)
    expect(canvas.getState().zoom).toBe(120)
    expect(reset().disabled).toBe(false)
    reset().click()
    expect(canvas.getState().zoom).toBe(100)
    expect(reset().disabled).toBe(true)

    expect(controls.querySelector('button[name="text"]')).toBeNull()
    for(const [name, label] of [["hand", "Toggle hand tool (middle-drag also pans)"], ["zoom-out", "Zoom out"], ["zoom-in", "Zoom in"], ["actual-size", "Reset zoom to 100%"], ["fit-content", "Fit to view"]]) {
      const button = controls.querySelector<HTMLButtonElement>(`button[name="${name}"]`)!
      expect(button.getAttribute("aria-label")).toBe(label)
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
      const style = getComputedStyle(button)
      expect(style.display).toBe("inline-flex")
      expect(style.alignItems).toBe("center")
      expect(style.justifyContent).toBe("center")
      expect(style.paddingTop).toBe(style.paddingLeft)
    }
  })

  it.each(["p", "h2", "details", "table", "widget", "table-command", "media-command", "details-command", "list-command", "graphic-command"])("centers clicked %s insertion in the current panned and zoomed view", tag => {
    document.body.innerHTML = '<p>Existing content</p>'
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const canvas = editor.features.canvas, existing = document.body.firstElementChild as HTMLElement
    const slot = editor.appendix.querySelector("slot")!
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "actual-size"})
    canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    mockGeometry(slot, makeRect(-1700, -900, 0, 0))
    const camera = slot.getAttribute("style")
    Object.assign(existing.style, {left: "-5000px", top: "-4000px"})
    const original = existing.outerHTML
    $.move(existing.firstChild!, 3)
    function geometry(this: HTMLElement | SVGSVGElement) {
      if(this.parentElement !== document.body) return makeRect(window.innerWidth / 2, window.innerHeight / 2, 0, 0)
      const width = parseFloat(this.style.width) || 180, height = this.localName.includes("-") ? 460 : 84
      // Include offsets from authored margins and transforms as well as the camera.
      return makeRect(-1700 + ((parseFloat(this.style.left) || 0) + 19) * canvas.zoom,
        -900 + ((parseFloat(this.style.top) || 0) - 13) * canvas.zoom, width * canvas.zoom, height * canvas.zoom)
    }
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(geometry)
    vi.spyOn(SVGSVGElement.prototype, "getBoundingClientRect").mockImplementation(geometry)
    if(tag === "widget") {
      editor.schema.extendWidgets([{tagName: "centered-canvas-widget", editingConfig: {}}])
      editor.features.selection.withoutSelectionScroll(() => editor.features.selection.captureElement(existing))
      editor.features.manipulation.actions.insert({type: "insert", html: '<centered-canvas-widget style="width:540px"></centered-canvas-widget>'})
    }
    else if(tag === "table-command") editor.features.table.actions.insertTable({type: "insertTable", rows: 2, columns: 2})
    else if(tag === "media-command") editor.features.media.actions.insertMedia({type: "insertMedia", media: "picture"})
    else if(tag === "details-command") editor.features.list.actions.insertDetails({type: "insertDetails"})
    else if(tag === "list-command") editor.features.list.insertList("ul")
    else if(tag === "graphic-command") editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    else editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    const inserted = document.body.lastElementChild as HTMLElement
    expect(inserted).not.toBe(existing)
    expect(inserted.parentElement).toBe(document.body)
    expect(existing.outerHTML).toBe(original)
    const rect = inserted.getBoundingClientRect()
    expect(rect.left + rect.width / 2).toBeCloseTo(window.innerWidth / 2)
    expect(rect.top + rect.height / 2).toBeCloseTo(window.innerHeight / 2)
    expect(slot.getAttribute("style")).toBe(camera)
    if(tag === "widget") expect(inserted.style.width).toBe("540px")
    if(tag === "p") expect(inserted.style.width).toBe("")
  })

  it("centers click insertion without requiring a retained selection and undoes placement with insertion", () => {
    document.body.innerHTML = '<p>Keep</p>'
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    document.getSelection()!.removeAllRanges()
    editor.doc.syncFromDOM()
    const before = editor.toHTML(true)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "details"})
    const after = editor.toHTML(true)
    expect(document.body.querySelector("details")).not.toBeNull()
    editor.doc.undo(); expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo(); expect(editor.toHTML(true)).toBe(after)
  })

  it.each((["canvas", "slides"] as const).flatMap(mode => [
    {mode, html: '<details open><summary>Title</summary><!--keep--><p>Body</p></details>', target: "details"},
    {mode, html: '<table><tbody><tr><td><!--keep--><p>Body</p></td></tr></tbody></table>', target: "td"},
    {mode, html: '<nested-panel><!--keep--><nested-field slot="body"><p>Body</p></nested-field></nested-panel>', target: "nested-field"},
  ]))("keeps clicked element and snippet insertion in $target in $mode", ({mode, html, target}) => {
    editor.schema.extendWidgets([
      {tagName: "nested-panel", editingConfig: {content: "nested-field"}},
      {tagName: "nested-field", editingConfig: {group: "", content: "flow*"}},
    ])
    document.body.innerHTML = html
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const root = mode === "canvas" ? document.body : document.querySelector(".ww-slide")!
    const items = Array.from(root.children)
    const field = root.querySelector(target)!
    const paragraph = field.querySelector("p")!
    $.move(paragraph.firstChild!, 4)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "hr"})
    const rule = field.querySelector<HTMLElement>(":scope > hr")
    expect(rule?.style.position).toBe("")
    expect(Array.from(root.children)).toEqual(items)
    expect(root.innerHTML).toContain("<!--keep-->")
    expect(field.textContent).toContain("Body")

    if(target === "details") $.move(field, field.childNodes.length)
    else $.move(field.querySelector("p")!.firstChild!, 4)
    editor.features.manipulation.actions.insert({type: "insert", html: '<blockquote>Quote</blockquote>'})
    const quote = field.querySelector<HTMLElement>(":scope > blockquote")
    expect(quote?.style.position).toBe("")
    expect(Array.from(root.children)).toEqual(items)
    if(target === "nested-field") {
      $.selectElement(field)
      editor.features.manipulation.actions.insert({type: "insert", html: '<blockquote>Invalid replacement</blockquote>'})
      expect(field.isConnected).toBe(true)
      expect(root.textContent).not.toContain("Invalid replacement")
    }
  })

  it("only creates a paragraph when a double click is outside existing canvas items", () => {
    document.body.innerHTML = "<figure><p>Existing text</p></figure><custom-widget></custom-widget>"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const figure = document.querySelector("figure")!, widget = document.querySelector("custom-widget")!
    const slot = editor.appendix.querySelector("slot")!
    mockGeometry(figure, makeRect(20, 30, 200, 100))
    mockGeometry(widget, makeRect(300, 30, 100, 100))
    const doubleClick = (target: Element, x: number, y: number) => {
      const event = new MouseEvent("dblclick", {bubbles: true, cancelable: true, composed: true, button: 0, clientX: x, clientY: y})
      target.dispatchEvent(event)
      return event
    }

    expect(doubleClick(figure.querySelector("p")!, 40, 50).defaultPrevented).toBe(false)
    expect(doubleClick(document.body, 40, 50).defaultPrevented).toBe(false)
    expect(doubleClick(slot, 350, 50).defaultPrevented).toBe(false)
    expect(document.body.children.length).toBe(2)

    expect(doubleClick(document.body, 500, 300).defaultPrevented).toBe(true)
    expect(document.body.children.length).toBe(3)
    expect(document.body.lastElementChild?.localName).toBe("p")
  })

  it("pans locally and stops on cancellation without changing authored placement", () => {
    editor.features.canvas.actions.startCanvas({type: "startCanvas"})
    const slot = editor.appendix.querySelector("slot")!
    const authored = editor.toHTML()
    const initial = slot.getAttribute("style")
    const [x, y] = [slot.style.left, slot.style.top].map(parseFloat)
    document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 17, button: 1, clientX: 100, clientY: 100}))
    document.dispatchEvent(new PointerEvent("pointermove", {buttons: 4, bubbles: true, pointerId: 17, clientX: 250, clientY: 180}))
    expect(slot.getAttribute("style")).not.toBe(initial)
    expect([slot.style.left, slot.style.top].map(parseFloat)).toEqual([x + 150, y + 80])
    expect(editor.toHTML()).toBe(authored)
    document.dispatchEvent(new PointerEvent("pointercancel", {bubbles: true, pointerId: 18}))
    expect(hasPresentationState(document.body, "canvas-panning")).toBe(true)
    const panned = slot.getAttribute("style")
    document.dispatchEvent(new PointerEvent("pointermove", {buttons: 1, bubbles: true, pointerId: 17, clientX: 400, clientY: 300}))
    expect(slot.getAttribute("style")).toBe(panned)
    expect([slot.style.left, slot.style.top].map(parseFloat)).toEqual([x + 150, y + 80])
    expect(hasPresentationState(document.body, "canvas-panning")).toBe(false)
  })

  it("pinches around the moving midpoint and ends the touch selection drag", () => {
    document.body.innerHTML = "<p>Keep</p>"
    const canvas = editor.features.canvas
    expect(canvas.convert("canvas")).toBe(true)
    const slot = editor.appendix.querySelector("slot")!, paragraph = document.querySelector("p")!
    vi.spyOn(slot, "getBoundingClientRect").mockImplementation(() => {
      const [x, y] = [slot.style.left, slot.style.top].map(value => parseFloat(value) * canvas.zoom)
      return makeRect(x, y, 1280 * canvas.zoom, 720 * canvas.zoom)
    })
    const authored = editor.toHTML()
    const touch = (identifier: number, target: Element, clientX: number, clientY: number) => new Touch({identifier, target, clientX, clientY})
    const send = (type: string, target: Element, touches: Touch[], changedTouches: Touch[]) => {
      const event = new TouchEvent(type, {bubbles: true, composed: true, cancelable: true, touches, changedTouches})
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    const first = touch(1, slot, 200, 200), second = touch(2, paragraph, 300, 200)
    slot.dispatchEvent(new PointerEvent("pointerdown", {pointerType: "touch", isPrimary: true, pointerId: 11,
      bubbles: true, composed: true, cancelable: true, clientX: 200, clientY: 200}))
    expect(editor.features.selection.isInDragSelection).toBe(false)
    send("touchstart", slot, [first], [first])
    const zoom = canvas.zoom, anchor = canvas.clientPoint(250, 200)
    expect(send("touchstart", paragraph, [first, second], [second])).toBe(true)
    expect(editor.features.selection.isInDragSelection).toBe(false)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()

    const moved = touch(2, paragraph, 400, 200)
    expect(send("touchmove", paragraph, [first, moved], [moved])).toBe(true)
    expect(canvas.zoom).toBeCloseTo(zoom * 2)
    expect(canvas.clientPoint(300, 200)).toEqual({x: expect.closeTo(anchor.x), y: expect.closeTo(anchor.y)})
    expect(send("touchmove", paragraph, [first, second], [second])).toBe(true)
    expect(canvas.zoom).toBeCloseTo(zoom)
    const shiftedFirst = touch(1, slot, 220, 230), shiftedSecond = touch(2, paragraph, 320, 230)
    expect(send("touchmove", slot, [shiftedFirst, shiftedSecond], [shiftedFirst])).toBe(true)
    expect(canvas.clientPoint(270, 230)).toEqual({x: expect.closeTo(anchor.x), y: expect.closeTo(anchor.y)})
    expect(canvas.zoom).toBeCloseTo(zoom)
    expect(editor.toHTML()).toBe(authored)

    send("touchcancel", paragraph, [first], [second])
    expect(send("touchmove", paragraph, [first, moved], [moved])).toBe(false)
    expect(canvas.zoom).toBeCloseTo(zoom)
    expect(canvas.convert("document")).toBe(true)
    expect(send("touchstart", paragraph, [first, second], [second])).toBe(false)
  })

  it("pans over inactive media and widget controls without scrolling the page or the widget", async () => {
    document.body.innerHTML = '<figure><video controls></video></figure><pan-widget></pan-widget>'
    const widget = document.querySelector("pan-widget")!
    const surface = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(surface)
    const widgetWheel = vi.fn()
    surface.addEventListener("wheel", widgetWheel)
    const scrollBy = vi.spyOn(window, "scrollBy")
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    await settle()
    const slot = editor.appendix.querySelector("slot")!
    const media = editor.appendix.querySelector('[part~="media-interaction-shield"]')!
    expect(media).not.toBeNull()
    const wheel = (target: EventTarget) => {
      const event = new WheelEvent("wheel", {bubbles: true, composed: true, cancelable: true, deltaX: 40, deltaY: -20})
      target.dispatchEvent(event)
      return event
    }
    for(const target of [media, surface]) {
      const before = slot.getAttribute("style")
      expect(wheel(target).defaultPrevented).toBe(true)
      expect(slot.getAttribute("style")).not.toBe(before)
    }
    expect(widgetWheel).not.toHaveBeenCalled()
    expect(scrollBy).not.toHaveBeenCalled()

    window.dispatchEvent(new Event("blur"))
    editor.features.selection.captureElement(widget)
    const before = slot.getAttribute("style")
    expect(wheel(surface).defaultPrevented).toBe(false)
    expect(widgetWheel).toHaveBeenCalledOnce()
    expect(slot.getAttribute("style")).toBe(before)
  })

  it("grabs the canvas with Space and gives input back when Space is released", () => {
    document.body.innerHTML = '<input aria-label="Answer">'
    const input = document.querySelector("input")!
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const surface = editor.appendix.querySelector<HTMLElement>('[part="canvas-pan-surface"]')!
    const slot = editor.appendix.querySelector("slot")!
    $.selectElement(input)
    const space = (type: "keydown" | "keyup") => document.body.dispatchEvent(new KeyboardEvent(type, {key: " ", code: "Space", bubbles: true, cancelable: true}))
    space("keydown")
    expect(surface.hidden).toBe(false)
    const before = slot.getAttribute("style")
    const down = new PointerEvent("pointerdown", {pointerId: 21, button: 0, bubbles: true, composed: true, cancelable: true, clientX: 20})
    surface.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    surface.dispatchEvent(new PointerEvent("pointermove", {pointerId: 21, buttons: 1, bubbles: true, composed: true, clientX: 60}))
    expect(slot.getAttribute("style")).not.toBe(before)

    slot.dispatchEvent(new MouseEvent("dblclick", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 400, clientY: 400}))
    expect(document.body.children).toHaveLength(1)
    space("keyup")
    expect(surface.hidden).toBe(true)
    expect(hasPresentationState(document.body, "canvas-panning")).toBe(false)
  })

  it("updates camera overlays once per pan frame without reposting the selection path", async () => {
    editor.features.canvas.actions.startCanvas({type: "startCanvas"})
    await settle()
    const geometry = vi.spyOn(editor.features.transformation, "updateInfo")
    const layout = vi.spyOn(editor.features.layout, "refresh")
    const selectionPath = vi.spyOn(editor, "postSelectionPath")
    document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 18, button: 1, clientX: 100, clientY: 100}))
    document.dispatchEvent(new PointerEvent("pointermove", {buttons: 4, bubbles: true, pointerId: 18, clientX: 140, clientY: 120}))
    document.dispatchEvent(new PointerEvent("pointermove", {buttons: 4, bubbles: true, pointerId: 18, clientX: 170, clientY: 135}))
    expect(geometry).not.toHaveBeenCalled()
    expect(selectionPath).not.toHaveBeenCalled()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(geometry).toHaveBeenCalledTimes(1)
    expect(layout).not.toHaveBeenCalled()
    expect(selectionPath).not.toHaveBeenCalled()
    editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    expect(layout).toHaveBeenCalledTimes(1)
    document.dispatchEvent(new PointerEvent("pointercancel", {bubbles: true, pointerId: 18}))
  })

  it.each([
    ["BODY", () => document.body],
    ["HTML", () => document.documentElement],
    ["the default slot", () => editor.appendix.querySelector("slot")!],
  ] as const)("treats %s as blank canvas and clears the current target", (_name, target) => {
    document.body.innerHTML = "<p>content<img></p>"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})).toBe(true)
    const image = document.querySelector("img")!
    editor.features.selection.selectElement(image)
    editor.features.selection.captureElement(image)
    expect(editor.features.selection.captureSelectedElement).toBe(image)
    expect(hasPresentationState(image, "element-capture-selected")).toBe(true)
    expect(editor.features.selection.selectionCaret).not.toBeNull()

    const selectCoords = vi.spyOn($, "selectCoords")
    const event = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0, clientX: 300, clientY: 200})
    target().dispatchEvent(event)
    target().dispatchEvent(new PointerEvent("pointerup", {bubbles: true, composed: true, button: 0, clientX: 300, clientY: 200}))

    expect(event.defaultPrevented).toBe(true)
    expect(selectCoords).not.toHaveBeenCalled()
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(document.getSelection()?.isCollapsed).toBe(true)
    expect(document.getSelection()?.anchorNode).toBe(document.body)
    expect(document.getSelection()?.anchorOffset).toBe(0)
    expect(hasPresentationState(image, "element-capture-selected")).toBe(false)
  })

  it("removes a focused empty canvas paragraph when a blank canvas click clears selection", () => {
    document.body.innerHTML = "<p></p><p>filled</p>"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})).toBe(true)
    const empty = document.body.firstElementChild!
    $.move(empty)
    editor.features.selection.processSelection()

    document.body.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0, clientX: 500, clientY: 400}))
    document.body.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, composed: true, button: 0, clientX: 500, clientY: 400}))

    expect(empty.isConnected).toBe(false)
    expect(document.body.textContent).toBe("filled")
  })

  it("keeps authored descendants on the normal exact-hit selection path", () => {
    document.body.innerHTML = "<div><span>inside</span></div>"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})).toBe(true)
    const span = document.querySelector("span")!
    const selectCoords = vi.spyOn($, "selectCoords").mockReturnValue({node: span.firstChild!, offset: 2})
    const event = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, composed: true, button: 0, clientX: 20, clientY: 20})
    span.dispatchEvent(event)

    expect(selectCoords).toHaveBeenCalledWith(20, 20, false, span, editor.schema)
    expect(event.defaultPrevented).toBe(false)
  })

  it.each([
    ["body", () => document.body],
    ["camera slot", () => editor.appendix.querySelector("slot")!],
  ] as const)("drags text inside a canvas item when pointer events reach the %s", (_name, target) => {
    document.body.innerHTML = "<figure><p>Existing text</p></figure><figure><p>Other text</p></figure>"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const [figure, other] = Array.from(document.querySelectorAll("figure"))
    const text = figure.querySelector("p")!.firstChild!, otherText = other.querySelector("p")!.firstChild!
    mockGeometry(figure, makeRect(20, 30, 200, 100))
    mockGeometry(other, makeRect(300, 30, 200, 100))
    $.selectRange(document.body, 0)
    expect($.isEmptyDocumentSelection).toBe(true)
    const selectCoords = vi.spyOn($, "selectCoords").mockImplementation(() => {
      $.selectRange(text, 1)
      return {node: text, offset: 1}
    })
    const pointFromCoords = vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 5})

    const down = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0, pointerId: 7, clientX: 40, clientY: 50})
    target().dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(selectCoords).toHaveBeenCalled()
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: 7, clientX: 80, clientY: 50}))
    expect(document.getSelection()?.toString()).toBe("xist")
    pointFromCoords.mockReturnValue({node: otherText, offset: 5})
    document.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, buttons: 1, pointerId: 7, clientX: 350, clientY: 50}))
    expect(figure.contains(document.getSelection()?.focusNode ?? null)).toBe(true)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 7, clientX: 350, clientY: 50}))
    expect(document.body.children).toHaveLength(2)
  })

  it.each(["left", "right", "top", "bottom", "oversized"])("does not autoscroll for a canvas item at %s while the pointer is away from the edge", edge => {
    const canvas = editor.features.canvas
    canvas.actions.startCanvas({type: "startCanvas"})
    const slot = editor.appendix.querySelector("slot")!
    const initial = slot.getAttribute("style")
    const center = {x: window.innerWidth / 2, y: window.innerHeight / 2}
    const rect = edge === "oversized" ? makeRect(-100, -100, window.innerWidth + 200, window.innerHeight + 200)
      : makeRect(edge === "left" ? -10 : edge === "right" ? window.innerWidth - 50 : center.x - 50,
        edge === "top" ? -10 : edge === "bottom" ? window.innerHeight - 50 : center.y - 50, 100, 100)
    mockGeometry(document.body.firstElementChild!, rect)
    expect(canvas.panAtEdge(center)).toBe(false)
    expect(canvas.panAtEdge({x: 32, y: 32})).toBe(false)
    expect(canvas.panAtEdge({x: window.innerWidth - 32, y: window.innerHeight - 32})).toBe(false)
    expect(slot.getAttribute("style")).toBe(initial)
  })

  it.each(["left", "right", "top", "bottom"])("autoscrolls toward the %s edge only while the pointer is near it", edge => {
    const canvas = editor.features.canvas
    canvas.actions.startCanvas({type: "startCanvas"})
    const slot = editor.appendix.querySelector("slot")!
    const initial = {x: parseFloat(slot.style.left), y: parseFloat(slot.style.top)}
    const center = {x: window.innerWidth / 2, y: window.innerHeight / 2}
    mockGeometry(document.body.firstElementChild!, makeRect(center.x - 50, center.y - 50, 100, 100))
    const point = {x: edge === "left" ? 31 : edge === "right" ? window.innerWidth - 31 : center.x,
      y: edge === "top" ? 31 : edge === "bottom" ? window.innerHeight - 31 : center.y}
    expect(canvas.panAtEdge(point)).toBe(true)
    const after = {x: parseFloat(slot.style.left), y: parseFloat(slot.style.top)}
    expect(after.x - initial.x).toBeCloseTo(edge === "left" ? 1 / 3 : edge === "right" ? -1 / 3 : 0)
    expect(after.y - initial.y).toBeCloseTo(edge === "top" ? 1 / 3 : edge === "bottom" ? -1 / 3 : 0)
    const stopped = slot.getAttribute("style")
    expect(canvas.panAtEdge(center)).toBe(false)
    expect(slot.getAttribute("style")).toBe(stopped)
  })

  it("keeps spaces as text input and returns irregular canvas content to document flow", () => {
    editor.features.canvas.actions.startCanvas({type: "startCanvas"})
    const paragraph = document.body.firstElementChild!
    paragraph.textContent = "hello"
    $.move(paragraph.firstChild!, 2)
    const space = new KeyboardEvent("keydown", {bubbles: true, cancelable: true, key: " ", code: "Space"})
    paragraph.dispatchEvent(space)
    expect(space.defaultPrevented).toBe(false)
    document.body.append("text inserted directly by a widget")
    expect(editor.features.canvas.getState().canConvert).toBe(true)
    expect(editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "document", expectedMode: "canvas"})).toBe(true)
    expect(document.body.lastChild?.textContent).toBe("text inserted directly by a widget")
    expect(getComputedStyle(paragraph).position).not.toBe("absolute")
  })

  it.each(["canvas", "slides"] as const)("keeps paragraphs intrinsic and preserves explicit sizes in %s", mode => {
    document.body.innerHTML = '<p>Intrinsic</p><p style="width:180px;height:90px">Sized</p><p style="inline-size:210px">Logical</p>'
    const [intrinsic, sized, logical] = Array.from(document.body.children) as HTMLElement[]
    for(const item of [intrinsic, sized, logical]) mockGeometry(item, makeRect(10, 20, 400, 100))
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    expect(intrinsic.style.width).toBe("")
    expect(intrinsic.style.height).toBe("")
    expect(sized.style.width).toBe("180px")
    expect(sized.style.height).toBe("90px")
    expect(logical.style.width).toBe("")
    expect(logical.style.inlineSize).toBe("210px")
    $.move(intrinsic.firstChild!, 2)
    const continuation = document.createElement("p")
    editor.positioning.preservePlacement(() => intrinsic.after(continuation))
    expect(continuation.style.position).toBe("absolute")
    expect(continuation.style.width).toBe("")
    expect(continuation.style.height).toBe("")
    expect(intrinsic.style.height).toBe("")
  })

  it("withholds placement when a command also changes unrelated root siblings", () => {
    document.body.innerHTML = "<p>First</p><p>Last</p>"
    editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
    const first = document.body.firstElementChild!
    $.move(first.firstChild!, 2)
    const independent = document.createElement("p")
    independent.style.cssText = "position:absolute;left:-500px;top:20px"
    const initial = independent.getAttribute("style")
    editor.positioning.preservePlacement(() => {
      first.after(document.createElement("p"))
      document.body.append(independent)
    })
    expect(independent.getAttribute("style")).toBe(initial)
  })

  it("removes the previously focused empty canvas paragraph when focus leaves it", () => {
    document.body.innerHTML = "<p></p><p>filled</p>"
    editor.doc.syncFromDOM()
    expect(editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})).toBe(true)
    const empty = document.body.firstElementChild!, filled = document.body.lastElementChild!

    $.move(empty)
    editor.features.selection.processSelection()
    expect(empty.isConnected).toBe(true)
    $.move(document.body, document.body.childNodes.length)
    editor.features.selection.processSelection()

    expect(empty.isConnected).toBe(false)
    expect(filled.isConnected).toBe(true)
  })

  it("retains filled and current empty paragraphs, and keeps paragraphs selected by a drag range", () => {
    document.body.innerHTML = "<p></p><p>filled</p><p></p>"
    editor.doc.syncFromDOM()
    editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
    const [first, filled, last] = Array.from(document.body.children)

    $.move(first)
    editor.features.selection.processSelection()
    editor.features.selection.processSelection()
    $.move(filled.firstChild!, 2)
    editor.features.selection.processSelection()
    expect(filled.isConnected).toBe(true)

    $.move(last)
    editor.features.selection.processSelection()
    editor.features.selection.processSelection()
    expect(last.isConnected).toBe(true)

    const range = document.createRange()
    range.setStart(filled, 0)
    range.setEnd(last, last.childNodes.length)
    const selection = document.getSelection()!
    editor.features.selection.isInDragSelection = true
    selection.removeAllRanges()
    selection.addRange(range)
    editor.features.selection.processSelection(true)
    expect(last.isConnected).toBe(true)
    editor.features.selection.isInDragSelection = false
    editor.features.selection.processSelection()
  })

  it("only removes visited direct plain paragraphs and preserves irregular authored content", () => {
    document.body.innerHTML = "<p></p><figure><p></p></figure><!--keep--><unknown-widget></unknown-widget><p></p>"
    editor.doc.syncFromDOM()
    editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
    const direct = document.body.firstElementChild!
    const nested = document.querySelector("figure p")!
    const widget = document.querySelector("unknown-widget")!
    const unvisited = document.body.lastElementChild!

    $.move(direct)
    editor.features.selection.processSelection()
    $.move(document.body, document.body.childNodes.length)
    editor.features.selection.processSelection()

    expect(direct.isConnected).toBe(false)
    expect(nested.isConnected).toBe(true)
    expect(widget.isConnected).toBe(true)
    expect(Array.from(document.body.childNodes).some(node => node.nodeType === Node.COMMENT_NODE && node.textContent === "keep")).toBe(true)
    expect(unvisited.isConnected).toBe(true)
  })

  it.each(["<!--keep-->", "<unknown-widget></unknown-widget>", '<img alt="Keep">', "<br><br>", "<span></span>"])("retains paragraph content %s when focus leaves", content => {
    document.body.innerHTML = `<p>${content}</p><p>Other</p>`
    editor.features.canvas.convert("canvas")
    const paragraph = document.body.firstElementChild!
    $.move(paragraph)
    editor.features.selection.processSelection()
    $.move(document.body.lastElementChild!.firstChild!)
    editor.features.selection.processSelection()
    expect(paragraph.isConnected).toBe(true)
    expect(paragraph.innerHTML).toBe(content)
  })

  it("leaves an empty paragraph alone when it changes or disconnects before focus leaves", () => {
    document.body.innerHTML = "<p></p><p></p><p></p>"
    editor.doc.syncFromDOM()
    editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
    const [changed, reparented, disconnected] = Array.from(document.body.children)

    $.move(changed)
    editor.features.selection.processSelection()
    changed.textContent = "text added concurrently"
    $.move(document.body, document.body.childNodes.length)
    editor.features.selection.processSelection()
    expect(changed.isConnected).toBe(true)

    $.move(reparented)
    editor.features.selection.processSelection()
    const wrapper = document.createElement("div")
    document.body.append(wrapper)
    wrapper.append(reparented)
    $.move(document.body, document.body.childNodes.length)
    editor.features.selection.processSelection()
    expect(reparented.isConnected).toBe(true)

    $.move(disconnected)
    editor.features.selection.processSelection()
    disconnected.remove()
    $.move(document.body, document.body.childNodes.length)
    expect(() => editor.features.selection.processSelection()).not.toThrow()
  })

  it("leaves the canvas empty when its last paragraph loses focus", async () => {
    editor.features.canvas.actions.startCanvas({type: "startCanvas"})
    const paragraph = document.body.firstElementChild!
    $.move(paragraph)
    editor.features.selection.processSelection()
    $.move(document.body, document.body.childNodes.length)
    editor.features.selection.processSelection()
    await settle()
    expect(paragraph.isConnected).toBe(false)
    expect(document.body.childElementCount).toBe(0)
  })

  it("undoes and redoes empty paragraph cleanup", async () => {
    document.body.innerHTML = "<p></p><p>content</p>"
    editor.doc.syncFromDOM()
    editor.features.canvas.actions.setDocumentLayout({type: "setDocumentLayout", mode: "canvas", expectedMode: "document"})
    const empty = document.body.firstElementChild!
    $.move(empty)
    editor.features.selection.processSelection()
    $.move(document.body, document.body.childNodes.length)
    editor.features.selection.processSelection()
    expect(empty.isConnected).toBe(false)
    await settle()

    editor.doc.undo()
    await settle()
    expect(document.body.querySelectorAll("p").length).toBe(2)
    editor.doc.redo()
    await settle()
    expect(document.body.querySelectorAll("p").length).toBe(1)
  })
})
