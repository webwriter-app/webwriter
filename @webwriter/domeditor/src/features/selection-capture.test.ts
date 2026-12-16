// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import '@testing-library/jest-dom/vitest'
import * as Y from "yjs"

import { DOMEditor } from "../domeditor"
import { SelectionFeature, nativeCaretHosts } from "./selection"
import { $, pathFromNode, widgetHostForShadowInteraction, widgetSlotContentFromCoords } from "../utility"
import {hasPresentationState, presentationStateElements, setPresentationState, setPresentationStates} from "../presentation-state.js"
import { replayHostPointer, selectionChangeEvent } from "../editor-bridge"
import {elementAttributeState, elementAttributeTargetId} from "../element-attributes"
import {sharedDOMBody} from "../domdoc"
import {hasAnchorTarget} from "../anchor-positioning.test-utils"
import {openFrameLinksInNewTabs} from "../frame-links"
import {
  createSelectionHarness,
  middleClick,
  pointerClick,
  press,
} from "./selection.test-utils"

const {setup, teardown, appendToBody, el, renderTextRects} = createSelectionHarness(vi)

let editor: DOMEditor
let feature: SelectionFeature

beforeEach(() => {
  ({editor, feature} = setup())
})

afterEach(() => teardown())

describe.each(["Backward", "Forward"] as const)("captured element deletion (%s)", direction => {
  const key = direction === "Backward" ? "Backspace" : "Delete"
  it.each(["img", "picture", "audio", "video", "iframe", "embed", "object", "interactive-widget", "p", "svg"])("blocks deletion of captured %s until node-selected", tag => {
    const quote = el("blockquote")
    quote.innerHTML = `<!--keep--><p>Before</p><${tag}></${tag}><p>After</p>`
    const media = quote.children[1]
    if(tag === "picture") media.append(document.createElement("img"))
    const authored = editor.toHTML(true)
    feature.captureElement(media)
    const events = [
      new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}),
      ...["deleteContent", "deleteWord", "deleteSoftLine", "deleteHardLine"].map(inputType =>
        new InputEvent("beforeinput", {inputType: `${inputType}${direction}`, bubbles: true, cancelable: true})),
      new InputEvent("beforeinput", {inputType: "deleteByCut", bubbles: true, cancelable: true}),
    ]
    for(const event of events) {
      document.body.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(feature.captureSelectedElement).toBe(media)
      expect(editor.toHTML(true)).toBe(authored)
    }
    feature.selectElement(media)
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
    expect(media.isConnected).toBe(false)
    expect(quote.querySelectorAll("p")).toHaveLength(2)
    expect(quote.firstChild?.nodeType).toBe(Node.COMMENT_NODE)
  })

  it("preserves native deletion in media form controls", () => {
    const media = el("object")
    const input = document.createElement("input")
    media.append(input)
    feature.captureElement(media)
    for(const event of [
      new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}),
      new InputEvent("beforeinput", {inputType: `deleteContent${direction}`, bubbles: true, cancelable: true}),
    ]) {
      input.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedElement).toBe(media)
    }
  })

  it("does not block deletion input after the captured media is replaced", () => {
    const media = el("img")
    feature.captureElement(media)
    const paragraph = document.createElement("p")
    paragraph.textContent = "text"
    media.replaceWith(paragraph)
    $.move(paragraph.firstChild!, 4)
    const event = new InputEvent("beforeinput", {inputType: `deleteContent${direction}`, bubbles: true, cancelable: true})
    paragraph.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.captureSelectedElement).toBeNull()
  })

  it.each(["object", "interactive-widget"])("allows deletion inside captured %s content", tag => {
    const captured = el(tag)
    captured.textContent = "editable"
    feature.captureElement(captured)
    $.selectRange(captured.firstChild!, 1, captured.firstChild!, 3)
    for(const event of [
      new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}),
      new InputEvent("beforeinput", {inputType: `deleteContent${direction}`, bubbles: true, cancelable: true}),
    ]) {
      captured.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedElement).toBe(captured)
    }
  })

  it.each(["object", "interactive-widget"])("protects the document when a %s selection extends outside capture", tag => {
    const captured = el(tag, "inside")
    const paragraph = el("p", "outside")
    feature.captureElement(captured)
    $.selectRange(captured.firstChild!, 1, paragraph.firstChild!, 3)
    const authored = editor.toHTML(true)
    for(const event of [
      new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}),
      new InputEvent("beforeinput", {inputType: `deleteContent${direction}`, bubbles: true, cancelable: true}),
    ]) {
      document.body.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(editor.toHTML(true)).toBe(authored)
    }
  })
})

describe("captured element insertion", () => {
  const insertionEvents = () => [
    new KeyboardEvent("keydown", {key: "x", bubbles: true, composed: true, cancelable: true}),
    new KeyboardEvent("keydown", {key: "Enter", bubbles: true, composed: true, cancelable: true}),
    new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, composed: true, cancelable: true}),
    ...["insertText", "insertReplacementText", "insertCompositionText", "insertParagraph", "insertLineBreak"].map(inputType =>
      new InputEvent("beforeinput", {inputType, data: "x", bubbles: true, composed: true, cancelable: true})),
  ]

  it.each(["img", "picture", "audio", "video", "iframe", "embed", "object", "interactive-widget", "p", "svg"])("protects captured %s from typing and Enter", tag => {
    const section = el("section")
    section.innerHTML = `<!--keep--><p>Before</p><${tag}></${tag}><p>After</p>`
    const captured = section.children[1]
    if(tag === "picture") captured.append(document.createElement("img"))
    feature.captureElement(captured)
    const authored = editor.toHTML(true)
    for(const event of insertionEvents()) {
      document.body.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(feature.captureSelectedElement).toBe(captured)
      expect(editor.toHTML(true)).toBe(authored)
    }
  })

  it.each(["object", "interactive-widget"])("preserves typing and Enter inside captured %s content", tag => {
    const captured = el(tag, "inside")
    feature.captureElement(captured)
    $.move(captured.firstChild!, 3)
    for(const event of insertionEvents()) {
      captured.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedElement).toBe(captured)
    }
  })

  it.each(["object", "interactive-widget"])("preserves typing and Enter in a captured %s form control", tag => {
    const captured = el(tag)
    const input = document.createElement("textarea")
    captured.append(input)
    feature.captureElement(captured)
    input.focus()
    for(const event of insertionEvents()) {
      input.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedElement).toBe(captured)
    }
  })

  it.each(["open", "closed"] as const)("preserves typing and Enter in captured %s widget shadow controls", mode => {
    const captured = el("interactive-widget")
    const input = document.createElement("textarea")
    captured.attachShadow({mode}).append(input)
    feature.captureElement(captured)
    input.focus()
    for(const event of insertionEvents()) {
      input.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedElement).toBe(captured)
    }
  })

  it("preserves modified keyboard shortcuts during capture", () => {
    feature.captureElement(el("img"))
    for(const modifiers of [{ctrlKey: true}, {metaKey: true}]) {
      const event = new KeyboardEvent("keydown", {key: "a", ...modifiers, bubbles: true, cancelable: true})
      document.body.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(false)
    }
  })
})

describe("capture outline selection", () => {
  it.each(["picture", "interactive-widget", "svg"])("includes captions around captured %s content and follows live figure geometry", tag => {
    const figure = el("figure")
    figure.innerHTML = `<${tag}>${tag === "picture" ? '<img alt="Content">' : ""}</${tag}><!--keep--><figcaption>Caption below</figcaption>`
    const content = figure.firstElementChild!
    const caption = figure.lastElementChild!
    const figureRect = vi.spyOn(figure, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 60, 320, 240))
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 60, 320, 200))
    const authored = editor.toHTML(true)
    try {
      feature.captureElement(content)
      const caret = feature.selectionCaret!
      expect(feature.captureSelectedElement).toBe(content)
      expect(hasPresentationState(content, "element-capture-selected")).toBe(true)
      expect(caret?.getAttribute("part")).toContain("selection-caret-capture")
      expect(caret.style.left).toBe("")
      expect(caret.style.top).toBe("")
      expect(caret.style.width).toBe("")
      expect(caret.style.height).toBe("")
      expect(hasAnchorTarget(figure)).toBe(true)
      expect(editor.features.transformation.target).toBe(figure)
      expect(editor.features.transformation.overlay.style.height).toBe("")

      figure.prepend(caption)
      figureRect.mockReturnValue(new DOMRect(40, 20, 320, 280))
      editor.features.transformation.updateInfo()
      expect(caret.style.top).toBe("")
      expect(caret.style.height).toBe("")
      expect(hasAnchorTarget(figure)).toBe(true)
      expect(feature.captureSelectedElement).toBe(content)

      document.body.append(content)
      editor.features.transformation.updateInfo()
      expect(caret.style.top).toBe("")
      expect(caret.style.height).toBe("")
      expect(hasAnchorTarget(content)).toBe(true)
      expect(editor.features.transformation.target).toBe(content)
      figure.prepend(content)
      figure.append(caption)
      expect(editor.toHTML(true)).toBe(authored)
      expect(editor.toHTML(true)).not.toContain("selection-caret")
      feature.selectElement(el("p", "Next"))
      expect(hasPresentationState(content, "element-capture-selected") || hasPresentationState(content, "element-selected")).toBe(false)
    }
    finally { vi.restoreAllMocks() }
  })

  it.each(["top", "right", "bottom", "left"])("selects the captured element through its %s edge", side => {
    const widget = el("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    button.focus()
    feature.captureElement(widget)
    const edge = feature.selectionCaret!.querySelector(`[part~="selection-capture-edge-${side}"]`)!
    const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})

    edge.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widget)
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-node")
    expect(feature.isInDragSelection).toBe(false)
    expect(document.body.querySelector(".◆capture-edge")).toBeNull()
  })

  it.each(["p", "table", "img", "video", "input", "svg", "math"])("exits capture on every edge of a %s without forwarding the click", tag => {
    const namespace = tag === "svg" ? "http://www.w3.org/2000/svg" : tag === "math" ? "http://www.w3.org/1998/Math/MathML" : "http://www.w3.org/1999/xhtml"
    const element = document.createElementNS(namespace, tag)
    if(tag === "math") { element.setAttribute("display", "block"); element.innerHTML = "<mi>x</mi>" }
    if(tag === "svg") element.innerHTML = '<rect width="100" height="50"/>'
    appendToBody(element)
    for(const side of ["top", "right", "bottom", "left"]) {
      feature.captureElement(element)
      expect(feature.captureSelectedElement).toBe(element)
      const edge = feature.selectionCaret!.querySelector(`[part~="selection-capture-edge-${side}"]`)!
      const forwarded = vi.fn()
      edge.addEventListener("pointerdown", forwarded, {once: true})
      edge.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0}))
      feature.processSelection()
      expect(forwarded).not.toHaveBeenCalled()
      expect(feature.captureSelectedElement).toBeNull()
      expect($.selectedElement).toBe(element)
    }
  })

  it.each(["selection-capture-edge-left", "transform-overlay-edge-left"])("middle-clicking %s selects its widget and releases capture", part => {
    const widget = el("interactive-widget")
    feature.captureElement(widget)
    const edge = editor.appendix.querySelector(`[part~="${part}"]`)!
    const {down, up, click} = middleClick(edge)
    expect([down, up, click].every(event => event.defaultPrevented)).toBe(true)
    expect(feature.isCaptureSelection).toBe(false)
    expect($.selectedElement).toBe(widget)
  })

  it("ignores an outline whose captured element was removed", () => {
    const widget = el("interactive-widget")
    feature.captureElement(widget)
    const edge = feature.selectionCaret!.querySelector(".◆capture-edge")!
    widget.remove()
    const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})
    edge.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
  })

  it.each(["svg", "math"])("selects a captured %s through its outline", tag => {
    const element = document.createElementNS(tag === "svg" ? "http://www.w3.org/2000/svg" : "http://www.w3.org/1998/Math/MathML", tag)
    if(tag === "math") element.setAttribute("display", "block")
    appendToBody(element)
    feature.captureElement(element)
    expect(feature.captureSelectedElement).toBe(element)
    feature.selectionCaret!.querySelector(".◆capture-edge")!.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    expect($.selectedElement).toBe(element)
    expect(feature.isCaptureSelection).toBe(false)
  })
})

describe.each(["document", "canvas", "slides"] as const)("widget capture parity in %s", mode => {
  afterEach(() => { document.body.className = "" })

  it.each(["open", "closed"] as const)("captures %s content, preserves widget input, and leaves capture through its frame", kind => {
    const widget = el("interactive-capture-widget")
    const button = document.createElement("button")
    button.textContent = "Widget control"
    widget.attachShadow({mode: kind}).append(button)
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    feature.selectElement(widget)
    const event = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0})
    pointerClick(button, event)
    button.focus()
    expect(feature.captureSelectedElement).toBe(widget)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
    const key = new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, composed: true, cancelable: true})
    button.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
    expect(widget.isConnected).toBe(true)
    const wheel = new WheelEvent("wheel", {bubbles: true, composed: true, cancelable: true, deltaY: 30})
    button.dispatchEvent(wheel)
    expect(wheel.defaultPrevented).toBe(false)
    expect(feature.captureSelectedElement).toBe(widget)
    if(mode !== "document") expect(editor.features.transformation.overlay.getAttribute("part")?.split(/\s+/)).toContain("transform-overlay-capture-selected")
    const edge = feature.selectionCaret!.querySelector(".◆capture-edge")!
    edge.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0}))
    expect(feature.captureSelectedElement).toBeNull()
    expect($.selectedElement).toBe(widget)
    expect(editor.features.transformation.overlay.getAttribute("part")?.split(/\s+/)).not.toContain("transform-overlay-capture-selected")
    expect(editor.toHTML(true)).not.toContain("◆")
  })
})

describe("canvas and slide box selection", () => {
  it.each(["canvas", "slides"] as const)("previews one %s root without changing selection until release", mode => {
    document.body.className = `ww-${mode}`
    document.body.innerHTML = mode === "canvas" ? "<p>Content</p>"
      : '<div class="ww-slides-viewport"><section class="ww-slide"><p>Content</p></section></div>'
    const item = document.querySelector("p")!, root = item.parentElement!
    rect(item, 20, 20, 60, 60)
    $.selectRange(item.firstChild!, 1, item.firstChild!, 3)
    feature.processSelection()
    const before = document.getSelection()!.getRangeAt(0).cloneRange()
    const selectElements = vi.spyOn($, "selectElements")
    pointer("pointerdown", 0, 0, root)
    for(const [x, count] of [[80, 1], [40, 0], [80, 1]]) {
      pointer("pointermove", x, 80, root)
      document.dispatchEvent(new Event("selectionchange"))
      feature.processSelection()
      expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(count)
      expect(selectElements).not.toHaveBeenCalled()
      expect(hasPresentationState(item, "element-selected")).toBe(false)
      const current = document.getSelection()!.getRangeAt(0)
      expect(current.startContainer).toBe(before.startContainer)
      expect(current.startOffset).toBe(before.startOffset)
      expect(current.endOffset).toBe(before.endOffset)
      expect(editor.toHTML(true)).not.toContain("box-selection-preview")
    }
    pointer("pointerup", 80, 80, root)
    expect(selectElements).toHaveBeenCalledExactlyOnceWith([item])
    expect(hasPresentationState(item, "element-selected")).toBe(true)
    expect(editor.features.transformation.target).toBe(item)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    selectElements.mockRestore()
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("keeps the %s box anchored during pan and zoom with a stationary pointer", async mode => {
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    document.body.className = `ww-${mode}`
    document.body.innerHTML = mode === "canvas" ? "<p>Content</p>"
      : '<div class="ww-slides-viewport"><section class="ww-slide"><p>Content</p></section></div>'
    const item = document.querySelector("p")!, root = item.parentElement!
    const {canvas, slides} = editor.features
    await nextFrame()
    if(mode === "canvas") canvas.refresh()
    const navigate = (operation: "actual-size" | "zoom-in") => mode === "canvas"
      ? canvas.actions.navigateCanvas({type: "navigateCanvas", operation})
      : slides.actions.navigateSlides({type: "navigateSlides", operation})
    navigate("actual-size")
    let left = 20, top = 20
    const zoom = () => mode === "canvas" ? canvas.zoom : slides.zoom
    const surface = mode === "canvas" ? editor.appendix.querySelector("slot:not([name])")! : root
    vi.spyOn(surface, "getBoundingClientRect").mockImplementation(() => new DOMRect(left, top, 1280 * zoom(), 720 * zoom()))
    vi.spyOn(item, "getBoundingClientRect").mockImplementation(() =>
      new DOMRect(left + 195 * zoom(), top + 80 * zoom(), 20 * zoom(), 20 * zoom()))
    const previews = () => editor.appendix.querySelectorAll('[part~="box-selection-preview"]')

    pointer("pointerdown", 40, 40, root)
    pointer("pointermove", 150, 150, root)
    const overlay = editor.appendix.querySelector<HTMLElement>('[part="selection-box"]')!
    expect(overlay.style.left).toBe("40px")
    expect(previews()).toHaveLength(0)

    left = -100; top = -20
    const scrollTarget = mode === "canvas" ? document : root.parentElement!
    scrollTarget.dispatchEvent(new Event("scroll"))
    await nextFrame()
    expect(overlay.style.left).toBe("-80px")
    expect(overlay.style.top).toBe("0px")
    expect(overlay.style.width).toBe("230px")
    expect(previews()).toHaveLength(1)

    navigate("zoom-in")
    await nextFrame()
    expect(overlay.style.left).toBe("-76px")
    expect(overlay.style.top).toBe("4px")
    expect(overlay.style.height).toBe("146px")
    expect(previews()).toHaveLength(0)

    pointer("pointerup", 170, 150, root)
    expect($.selectedElements).toEqual([item])
    expect(overlay.isConnected).toBe(false)
    expect(previews()).toHaveLength(0)
  })

  it.each(["pointerup", "pointercancel"])("pans the canvas box faster near the edge until %s", ending => {
    document.body.className = "ww-canvas"
    document.body.innerHTML = "<p>Offscreen item</p>"
    editor.features.canvas.refresh()
    const root = document.body, item = root.querySelector("p")!
    const slot = editor.appendix.querySelector<HTMLSlotElement>("slot:not([name])")!
    const camera = () => ({x: parseFloat(slot.style.left), y: parseFloat(slot.style.top)})
    const initial = camera()
    const width = window.innerWidth, height = window.innerHeight
    vi.spyOn(slot, "getBoundingClientRect").mockImplementation(() => new DOMRect(camera().x, camera().y, width, height))
    vi.spyOn(item, "getBoundingClientRect").mockImplementation(() =>
      new DOMRect(width + 10 + camera().x - initial.x, height + 10 + camera().y - initial.y, 12, 12))
    const previews = () => editor.appendix.querySelectorAll('[part~="box-selection-preview"]')
    const frames = new Map<number, FrameRequestCallback>()
    let frameId = 0
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => {
      frames.set(++frameId, callback)
      return frameId
    })
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id) })
    const tick = () => {
      for(const [id, callback] of [...frames]) if(frames.delete(id)) callback(0)
    }

    pointer("pointerdown", width - 31, height - 31, root)
    tick()
    expect(camera().x).toBe(initial.x)
    pointer("pointermove", width / 2, height / 2, root)
    tick()
    expect(camera().x).toBe(initial.x)

    pointer("pointermove", width - 31, height - 31, root)
    tick()
    const slow = initial.x - camera().x
    expect(slow).toBeGreaterThan(0)
    expect(initial.y - camera().y).toBeCloseTo(slow)
    expect(previews()).toHaveLength(0)

    pointer("pointermove", width - 2, height - 2, root)
    tick()
    const fast = initial.x - slow - camera().x
    expect(fast).toBeGreaterThan(slow)
    tick()
    tick()
    expect(previews()).toHaveLength(1)
    const box = editor.appendix.querySelector<HTMLElement>('[part="selection-box"]')!
    expect(parseFloat(box.style.left)).toBeCloseTo(width - 31 + camera().x - initial.x)
    expect(parseFloat(box.style.left) + parseFloat(box.style.width)).toBeCloseTo(width - 2)

    pointer("pointermove", width / 2, height / 2, root)
    const centered = slot.getAttribute("style")
    tick()
    expect(slot.getAttribute("style")).toBe(centered)
    pointer("pointermove", width - 2, height - 2, root)
    tick()
    pointer(ending, width - 2, height - 2, root)
    expect($.selectedElements).toEqual(ending === "pointerup" ? [item] : [])
    const released = slot.getAttribute("style")
    tick()
    expect(slot.getAttribute("style")).toBe(released)
    expect(box.isConnected).toBe(false)
  })

  it.each(["pointercancel", "lostpointercapture", "Escape", "blur", "disable"])("discards previews on %s and retains the prior selection", ending => {
    document.body.className = "ww-canvas"
    document.body.innerHTML = "<p>Content</p>"
    const item = document.querySelector("p")!
    rect(item, 20, 20, 60, 60)
    $.selectRange(item.firstChild!, 1, item.firstChild!, 3)
    feature.processSelection()
    pointer("pointerdown", 0, 0, document.body)
    pointer("pointermove", 80, 80, document.body)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(1)
    if(ending === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    else if(ending === "blur") window.dispatchEvent(new Event("blur"))
    else if(ending === "disable") feature.disable()
    else pointer(ending, 80, 80, document.body)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    expect(document.getSelection()!.toString()).toBe("on")
    expect(feature.isInDragSelection).toBe(false)
    document.body.className = ""
  })

  function mockNativeRanges() {
    const selection = document.getSelection()!
    let ranges: Range[] = []
    const native = new Proxy(selection, {
      get(target, property) {
        if(property === "rangeCount") return ranges.length
        if(property === "isCollapsed") return ranges.length === 0 || ranges.every(range => range.collapsed)
        if(property === "anchorNode") return ranges[0]?.startContainer ?? null
        if(property === "anchorOffset") return ranges[0]?.startOffset ?? 0
        if(property === "focusNode") return ranges.at(-1)?.endContainer ?? null
        if(property === "focusOffset") return ranges.at(-1)?.endOffset ?? 0
        if(property === "removeAllRanges") return () => { ranges = [] }
        if(property === "addRange") return (range: Range) => { ranges.push(range) }
        if(property === "getRangeAt") return (index: number) => ranges[index]
        if(property === "setBaseAndExtent") return (anchor: Node, anchorOffset: number, focus: Node, focusOffset: number) => {
          const range = document.createRange()
          range.setStart(anchor, anchorOffset)
          range.setEnd(focus, focusOffset)
          ranges = [range]
        }
        if(property === "setPosition") return (node: Node, offset = 0) => {
          const range = document.createRange()
          range.setStart(node, offset)
          range.collapse(true)
          ranges = [range]
        }
        const value = Reflect.get(target, property, target)
        return typeof value === "function" ? value.bind(target) : value
      },
    })
    vi.spyOn(document, "getSelection").mockReturnValue(native)
    return () => ranges
  }

  function rect(element: Element, left: number, top: number, right: number, bottom: number) {
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(left, top, right - left, bottom - top))
  }

  function pointer(type: string, x: number, y: number, target: Element) {
    const event = new PointerEvent(type, {bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1,
      pointerId: 1, clientX: x, clientY: y})
    target.dispatchEvent(event)
    return event
  }

  it.each([
    {mode: "canvas", tag: "custom-box"}, {mode: "slides", tag: "custom-box"},
    {mode: "canvas", tag: "svg"}, {mode: "slides", tag: "svg"},
  ])("requires the entire rotated $tag shape to fit in a $mode box", ({mode, tag}) => {
    document.body.className = `ww-${mode}`
    document.body.innerHTML = mode === "canvas" ? "" : '<div class="ww-slides-viewport"><section class="ww-slide"></section></div>'
    const root = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    const item = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : document.createElement(tag)
    item.style.cssText = "position:absolute;width:100px;height:20px;rotate:45deg"
    root.append(item)
    const extent = 60 / Math.sqrt(2)
    rect(item, 150 - extent, 150 - extent, 150 + extent, 150 + extent)
    const ranges = mockNativeRanges()
    const selected = () => ranges().filter(range => !range.collapsed).map(range => range.startContainer.childNodes[range.startOffset])

    // Covers the unrotated box, but misses the rotated top and bottom corners.
    pointer("pointerdown", 100, 135, root)
    pointer("pointermove", 200, 165, root)
    expect(selected()).toEqual([])
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    pointer("pointerup", 200, 165, root)

    // Covers the rotated box even though the unrotated width would not fit.
    pointer("pointerdown", 195, 195, root)
    pointer("pointermove", 105, 105, root)
    expect(selected()).toEqual([])
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(1)
    pointer("pointerup", 105, 105, root)
    expect(selected()).toEqual([item])

    // Touching the extreme rotated corners still counts as full coverage.
    feature.beginBoxSelection(new PointerEvent("pointerdown", {button: 0, pointerId: 1, clientX: 150 - extent, clientY: 150 - extent}))
    expect(hasPresentationState(item, "element-selected")).toBe(false)
    expect(editor.features.transformation.target).toBeNull()
    pointer("pointermove", 150 + extent, 150 + extent, root)
    expect(selected()).toEqual([item])
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(1)

    // Re-read the live rotation during the same drag.
    item.style.setProperty("rotate", "0deg")
    vi.mocked(item.getBoundingClientRect).mockReturnValue(new DOMRect(100, 140, 100, 20))
    pointer("pointermove", 150 + extent, 150 + extent, root)
    expect(selected()).toEqual([item])
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    pointer("pointerup", 150 + extent, 150 + extent, root)
    expect(selected()).toEqual([])
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    document.body.className = ""
  })

  it("selects fully enclosed canvas items on a reverse drag and clears the box on pointerup", () => {
    document.body.className = "ww-canvas"
    document.body.innerHTML = '<p>first</p><custom-box>middle</custom-box><p>partial</p><p>outside</p>'
    const [first, widget, partial, outside] = Array.from(document.body.children)
    rect(first, 20, 20, 60, 60)
    rect(widget, 70, 20, 110, 60)
    rect(partial, 35, 70, 90, 130)
    rect(outside, 115, 20, 150, 60)
    const ranges = mockNativeRanges()

    pointer("pointerdown", 112, 120, document.body)
    pointer("pointermove", 10, 10, document.body)

    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeTruthy()
    expect(ranges()).toHaveLength(0)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(2)
    expect(hasPresentationState(first, "element-selected")).toBe(false)
    expect(hasPresentationState(widget, "element-selected")).toBe(false)
    expect(hasPresentationState(partial, "element-selected")).toBe(false)
    expect(hasPresentationState(outside, "element-selected")).toBe(false)

    pointer("pointerup", 10, 10, document.body)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    expect(ranges()).toHaveLength(2)
    expect(ranges().map(range => range.startContainer.childNodes[range.startOffset])).toEqual([first, widget])
  })

  it("starts from a slide and reevaluates its direct content while ignoring navigation and appendix UI", () => {
    document.body.className = "ww-slides"
    document.body.innerHTML = '<div class="ww-slides-viewport"><section class="ww-slide"><p>inside</p><p>changed</p><nav class="ww-slide-directions"><a>next</a></nav></section></div><nav class="ww-slides-navigation"><a>slide</a></nav>'
    const slide = document.querySelector<HTMLElement>(".ww-slide")!
    const inside = slide.querySelector("p")!
    const changed = slide.querySelectorAll("p")[1]
    const directions = slide.querySelector(".ww-slide-directions")!
    rect(inside, 20, 20, 60, 60)
    rect(changed, 70, 20, 110, 60)
    rect(directions, 20, 70, 100, 100)
    const ranges = mockNativeRanges()

    pointer("pointerdown", 0, 0, slide)
    const overlay = editor.appendix.querySelector<HTMLElement>('[part="selection-box"]')!
    expect(overlay).toBeTruthy()
    expect(overlay.getRootNode()).toBe(editor.appendix)
    expect(overlay.popover).toBe("manual")
    changed.remove()
    const added = document.createElement("p")
    slide.append(added)
    rect(added, 70, 70, 100, 100)
    pointer("pointermove", 120, 120, slide)

    expect(ranges()).toHaveLength(0)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(2)
    expect(hasPresentationState(inside, "element-selected")).toBe(false)
    expect(hasPresentationState(added, "element-selected")).toBe(false)
    expect(hasPresentationState(directions, "element-selected")).toBe(false)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBe(overlay)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(0)
    expect(ranges().every(range => range.collapsed)).toBe(true)
  })

  it("removes the temporary box and dragging marker on pointercancel and feature disable", () => {
    document.body.className = "ww-canvas"
    document.body.innerHTML = "<p>item</p>"
    feature.beginBoxSelection(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 0, clientY: 0}))
    pointer("pointercancel", 0, 0, document.body)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(document.body).not.toHaveClass("◆selection-dragging")
    expect(feature.isInDragSelection).toBe(false)

    feature.beginBoxSelection(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 2, clientX: 0, clientY: 0}))
    feature.disable()
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(document.body).not.toHaveClass("◆selection-dragging")
    expect(feature.isInDragSelection).toBe(false)
  })

  it("keeps disjoint canvas selections on single-range browsers through pointerup and passive refresh", () => {
    document.body.className = "ww-canvas"
    document.body.innerHTML = "<p>first</p><p>outside</p><p>last</p>"
    const [first, outside, last] = Array.from(document.body.children)
    rect(first, 20, 20, 50, 50)
    rect(outside, 70, 20, 100, 50)
    rect(last, 20, 70, 50, 100)

    feature.beginBoxSelection(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: 60, clientY: 110}))
    pointer("pointermove", 10, 10, document.body)
    pointer("pointerup", 10, 10, document.body)
    feature.processSelection(undefined, {scrollIntoView: false})

    expect(document.getSelection()!.rangeCount).toBe(1)
    expect($.ranges).toHaveLength(2)
    expect($.selectedElements).toEqual([first, last])
    expect(hasPresentationState(first, "element-selected")).toBe(true)
    expect(hasPresentationState(last, "element-selected")).toBe(true)
    expect(hasPresentationState(outside, "element-selected")).toBe(false)
    expect(editor.appendix.querySelectorAll('[part~="multi-selection-overlay"]')).toHaveLength(2)

    feature.selectElement(first)
    expect($.ranges).toHaveLength(1)
    expect($.selectedElement).toBe(first)
    expect(hasPresentationState(first, "element-selected")).toBe(true)
    expect(hasPresentationState(last, "element-selected")).toBe(false)
    expect(editor.appendix.querySelectorAll('[part~="multi-selection-overlay"]')).toHaveLength(0)
  })
})

describe("empty text range highlighting", () => {
  const mount = () => {
    editor.schema.extendWidgets([{tagName: "empty-highlight-widget", editingConfig: {content: "h2 flow+"}}])
    document.body.innerHTML = '<empty-highlight-widget><h2 slot="title"></h2><!--keep--><p>First</p><p><br></p><p>Last</p></empty-highlight-widget>'
    const widget = document.querySelector("empty-highlight-widget")!
    widget.attachShadow({mode: "open"}).innerHTML = '<div><slot name="title"></slot><slot></slot></div>'
    const [first, empty, last] = Array.from(widget.querySelectorAll("p"))
    return {widget, heading: widget.querySelector("h2")!, first, empty, last}
  }
  const overlays = () => editor.appendix.querySelectorAll('[part~="empty-text-selection-overlay"]')

  it.each([false, true])("highlights empty endpoints and intervening empty blocks (backward: %s)", backward => {
    const {widget, heading, empty, last} = mount()
    const original = widget.innerHTML
    if(backward) $.selectRange(last.firstChild!, 2, heading, 0)
    else $.selectRange(heading, 0, last.firstChild!, 2)
    feature.processSelection()
    expect(overlays()).toHaveLength(2)
    expect(hasPresentationState(heading, "empty-range-selected")).toBe(true)
    expect(hasPresentationState(empty, "empty-range-selected")).toBe(true)
    expect(hasAnchorTarget(heading) && hasAnchorTarget(empty)).toBe(true)
    expect(widget.innerHTML).toBe(original)
    expect(editor.toHTML(true)).not.toMatch(/empty-text-selection-overlay|empty-range-selected|◆/)
    $.move(last.firstChild!, 2)
    feature.processSelection()
    expect(overlays()).toHaveLength(0)
    expect(hasPresentationState(heading, "empty-range-selected") || hasPresentationState(empty, "empty-range-selected")).toBe(false)
  })

  it("excludes an untouched empty boundary and rechecks content after remote edits", () => {
    const {widget, heading, first, empty, last} = mount()
    $.selectRange(first.firstChild!, 0, widget, Array.from(widget.childNodes).indexOf(empty))
    feature.processSelection()
    expect(overlays()).toHaveLength(0)
    $.selectRange(heading, 0, last.firstChild!, 2)
    feature.processSelection()
    expect(overlays()).toHaveLength(2)
    empty.textContent = "Remote text"
    feature.processSelection()
    expect(overlays()).toHaveLength(1)
    expect(hasPresentationState(empty, "empty-range-selected")).toBe(false)
    editor.destroy()
    expect(overlays()).toHaveLength(0)
    expect(hasAnchorTarget(heading)).toBe(false)
  })
})

describe("isolating widget selections", () => {
  const select = (anchor: Node, anchorOffset: number, focus: Node, focusOffset: number) => {
    // Happy DOM emits selectionchange before setBaseAndExtent has assigned
    // the range direction. Observe the completed write, as browsers do.
    $.isSettingRanges = true
    try { document.getSelection()!.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset) }
    finally { $.isSettingRanges = false }
  }
  function pages(isolating = true) {
    editor.schema.extendWidgets([
      {tagName: "selection-pages", editingConfig: {content: "selection-page+", isolating}},
      {tagName: "selection-page", editingConfig: {content: "flow*", isolating}},
    ])
    document.body.innerHTML = '<p>Before pages</p><selection-pages><!--keep--><selection-page><h2>First title</h2><p>First body</p></selection-page><selection-page><p>Second body</p></selection-page></selection-pages><p>After pages</p>'
    const widget = document.querySelector("selection-pages")!
    const [first, second] = Array.from(widget.children)
    return {widget, first, second, start: first.querySelector("h2")!.firstChild!, end: first.querySelector("p")!.firstChild!,
      other: second.querySelector("p")!.firstChild!, before: document.body.firstElementChild!.firstChild!, after: document.body.lastElementChild!.firstChild!}
  }

  it.each([false, true])("keeps a page-to-page range inside its anchor page (backwards: %s)", backwards => {
    const {first, second, start, other} = pages()
    const anchor = backwards ? other : start, focus = backwards ? start : other, scope = backwards ? second : first
    select(anchor, 2, focus, 4)
    document.dispatchEvent(new Event("selectionchange"))
    expect($.anchor === anchor).toBe(true)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(scope)
    expect($.focusOffset).toBe(backwards ? 0 : scope.childNodes.length)
    expect(feature.isCaptureSelection).toBe(false)
  })

  it.each([false, true])("stops an outside partial range at the Pages boundary (backwards: %s)", backwards => {
    const {widget, start, before, after} = pages()
    const anchor = backwards ? after : before
    select(anchor, 2, start, 4)
    feature.processSelection()
    expect($.anchor === anchor).toBe(true)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(Array.from(document.body.childNodes).indexOf(widget) + (backwards ? 1 : 0))
  })

  it.each([false, true])("keeps a range starting inside a page from reaching document text (backwards: %s)", backwards => {
    const {first, start, before, after} = pages()
    select(start, 2, backwards ? before : after, 4)
    feature.processSelection()
    expect($.anchor === start).toBe(true)
    expect($.focus).toBe(first)
    expect($.focusOffset).toBe(backwards ? 0 : first.childNodes.length)
  })

  it.each([false, true])("allows an outside range to enclose the complete Pages widget (backwards: %s)", backwards => {
    const {widget, before, after} = pages()
    const anchor = backwards ? after : before, focus = backwards ? before : after
    select(anchor, 2, focus, 4)
    feature.processSelection(true)
    expect($.anchor === anchor).toBe(true)
    expect($.focus).toBe(focus)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    feature.selectElement(widget)
    expect($.selectedElement).toBe(widget)
  })

  it.each([false, true])("uses boundary offsets to preserve direction at ancestor gaps (backwards: %s)", backwards => {
    const {widget, first, start} = pages()
    select(start, 2, widget, backwards ? 0 : widget.childNodes.length)
    feature.processSelection()
    expect($.anchor === start).toBe(true)
    expect($.focus).toBe(first)
    expect($.focusOffset).toBe(backwards ? 0 : first.childNodes.length)
    const index = Array.from(document.body.childNodes).indexOf(widget) + (backwards ? 1 : 0)
    select(document.body, index, start, 2)
    feature.processSelection()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(index)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(index)
  })

  it("allows ranges between blocks inside one page and confines Select all to that page", () => {
    const {first, start, end} = pages()
    select(start, 2, end, 4)
    feature.processSelection()
    expect($.anchor === start).toBe(true)
    expect($.focus).toBe(end)
    document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true}))
    expect($.anchor).toBe(first)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(first)
    expect($.focusOffset).toBe(first.childNodes.length)
  })

  it("allows partial crossings when isolating is false, while nested isolated content keeps its own boundary", () => {
    const {first, start, other, before} = pages(false)
    select(before, 2, start, 4)
    feature.processSelection()
    expect($.anchor).toBe(before)
    expect($.focus).toBe(start)
    select(start, 2, other, 4)
    feature.processSelection()
    expect($.focus).toBe(other)
    editor.schema.extendWidgets([{tagName: "selection-page", editingConfig: {content: "flow*", isolating: true}}])
    feature.processSelection()
    expect($.focus).toBe(first)
    expect($.focusOffset).toBe(first.childNodes.length)
  })

  it("revalidates replaced endpoints and leaves authored content untouched", () => {
    const {widget, first, start, other} = pages()
    const authored = editor.toHTML(true)
    select(start, 2, other, 4)
    feature.processSelection()
    expect(editor.toHTML(true)).toBe(authored)
    const replacement = first.cloneNode(true) as Element
    first.replaceWith(replacement)
    const text = replacement.querySelector("h2")!.firstChild!
    select(text, 1, other, 3)
    feature.processSelection()
    expect($.anchor).toBe(text)
    expect($.focus).toBe(replacement)
    expect(widget.contains($.focus)).toBe(true)
    expect(editor.toHTML(true)).toBe(authored)
  })
})

describe("contentful widgets", () => {
  const originalHitTest = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
  beforeEach(() => {
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, writable: true, value: () => null})
    editor.schema.extendWidgets([
      {tagName: "timeline-widget", editingConfig: {content: "timeline-item*"}},
      {tagName: "timeline-item", editingConfig: {content: "flow*", isolating: false}},
    ])
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if(originalHitTest) Object.defineProperty(document, "caretPositionFromPoint", originalHitTest)
    else Reflect.deleteProperty(document, "caretPositionFromPoint")
  })

  function timeline(slotted = false) {
    document.body.innerHTML = '<timeline-widget><timeline-item><!--keep--><div><p><b>hello</b> world</p></div></timeline-item></timeline-widget>'
    const widget = document.querySelector<HTMLElement>("timeline-widget")!
    const item = document.querySelector("timeline-item")!
    if(slotted) {
      widget.attachShadow({mode: "open"}).append(document.createElement("slot"))
      item.attachShadow({mode: "open"}).append(document.createElement("slot"))
    }
    return {widget, item, paragraph: document.querySelector("p")!}
  }

  it.each([
    [0, 3, []], [3, 0, []], [1, 2, []], [2, 1, []], [-1, 3, []],
    [0, 3, [0]], [3, 0, [0]], [0, 3, [3]], [3, 0, [3]], [1, 2, [1, 2]],
  ] as [number, number, number[]][])("drags from authored boundary %i to %i across slots (empty containers: %j)", (start, end, empty) => {
    document.body.innerHTML = '<timeline-widget><timeline-item><h2 slot="title">First title</h2><p>First body</p></timeline-item><timeline-item><h2 slot="title">Second title</h2><p>Second body</p></timeline-item></timeline-widget>'
    const widget = document.querySelector("timeline-widget")!
    widget.attachShadow({mode: "open"}).innerHTML = '<slot></slot>'
    for(const item of widget.children) item.attachShadow({mode: "open"}).innerHTML = '<slot name="title"></slot><slot></slot><button>Private</button>'
    const blocks = Array.from(widget.querySelectorAll("h2, p"))
    for(const index of empty) {
      blocks[index].replaceChildren()
      if(start === 3 && index === 3) blocks[index].append(document.createElement("br"))
      if(start === 0 && index === 0) blocks[index].append(document.createTextNode(" \n"))
    }
    const texts: Node[] = blocks.map((block, index) => empty.includes(index) ? block : block.firstChild!)
    const rects = blocks.map((_block, index) => new DOMRect(10, 20 + index * 40, 200, 30))
    blocks.forEach((block, index) => vi.spyOn(block, "getBoundingClientRect").mockReturnValue(rects[index]))
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
      const index = texts.indexOf(this.startContainer)
      return (index < 0 ? [] : [rects[index]]) as unknown as DOMRectList
    })
    const at = (y: number) => Math.max(0, Math.min(3, Math.floor((y - 20) / 40)))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((_x, y) => ({offsetNode: texts[at(y)], offset: 2, getClientRect: () => rects[at(y)]}))
    vi.spyOn(document, "elementFromPoint").mockImplementation((_x, y) => blocks[at(y)])
    const pointer = (type: string, index: number, target: Element) => target.dispatchEvent(new PointerEvent(type, {
      pointerId: 14, pointerType: "mouse", button: 0, buttons: type === "pointerup" ? 0 : 1,
      clientX: 20, clientY: rects[index].top + 10, bubbles: true, composed: true, cancelable: true,
    }))
    const input = document.createElement("input")
    widget.shadowRoot!.append(input)
    if(start === 0) input.focus()
    if(start < 0) blocks[0].dispatchEvent(new PointerEvent("pointerdown", {
      pointerId: 14, pointerType: "mouse", button: 0, buttons: 1, clientX: 20, clientY: 15,
      bubbles: true, composed: true, cancelable: true,
    }))
    else pointer("pointerdown", start, blocks[start])
    expect(document.activeElement).not.toBe(widget)
    pointer("pointermove", end, document.body)
    pointer("pointerup", end, document.body)
    expect($.anchor).toBe(start < 0 ? blocks[0].parentElement : texts[start])
    expect($.anchorOffset).toBe(start < 0 || empty.includes(start) ? 0 : 2)
    expect($.focus).toBe(texts[end])
    expect($.focusOffset).toBe(empty.includes(end) ? 0 : 2)
    expect(document.getSelection()!.isCollapsed).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    expect(document.getSelection()!.toString()).not.toContain("Private")
    expect(widget.querySelectorAll('h2[slot="title"]')).toHaveLength(2)
  })

  it.each([false, true])("selects an authored mark and its paragraph inside the widget (slotted: %s)", slotted => {
    const {widget, paragraph} = timeline(slotted)
    for(const selected of [document.body, widget]) {
      $.selectElement(selected)
      feature.processSelection()
      const mark = paragraph.querySelector("b")!
      middleClick(mark)
      expect($.selectedElement).toBe(mark)
      middleClick(mark)
      expect($.selectedElement).toBe(paragraph)
      expect(hasPresentationState(paragraph, "element-selected")).toBe(true)
      expect(hasPresentationState(widget, "element-selected") || hasPresentationState(widget, "element-capture-selected")).toBe(false)
      expect(feature.isCaptureSelection).toBe(false)
    }
  })

  it.each([false, true])("keeps native drag endpoints in slotted authored text (backward: %s)", backward => {
    const {widget, paragraph} = timeline(true)
    const text = paragraph.querySelector("b")!.firstChild!
    const rect = new DOMRect(0, 0, 200, 40)
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(rect)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    const caret = vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: text, offset: 1, getClientRect: () => rect})
    const capture = vi.spyOn(document.body, "setPointerCapture")
    $.selectElement(widget)
    feature.processSelection()
    expect(editor.appendix.querySelector('[part="node-drag-surface"]')).toBeNull()
    caret.mockClear()

    const pointerdown = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, pointerId: 12, pointerType: "mouse", clientX: 10, clientY: 10})
    paragraph.dispatchEvent(pointerdown)
    expect(pointerdown.defaultPrevented).toBe(false)
    expect($.selectedElement).toBe(widget)
    expect(caret).toHaveBeenCalledOnce()
    // When character geometry is unavailable, native mousedown places the
    // caret and remains authoritative for the browser-managed drag.
    document.getSelection()!.setPosition(text, 1)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect(capture).not.toHaveBeenCalled()

    // The browser extends the range through the flattened slot tree. A
    // document-level hit test may instead return the outer widget boundary.
    document.getSelection()!.setBaseAndExtent(text, backward ? 4 : 1, text, backward ? 1 : 4)
    caret.mockReturnValue({offsetNode: widget, offset: 0, getClientRect: () => rect})
    paragraph.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, composed: true, buttons: 1, pointerId: 12, clientX: 30, clientY: 10}))
    const selectstart = new Event("selectstart", {bubbles: true, cancelable: true})
    paragraph.dispatchEvent(selectstart)
    expect(selectstart.defaultPrevented).toBe(false)
    paragraph.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, composed: true, pointerId: 12, clientX: 30, clientY: 10}))
    expect(document.getSelection()!.toString()).toBe("ell")
    expect($.anchorOffset).toBe(backward ? 4 : 1)
    expect($.focusOffset).toBe(backward ? 1 : 4)
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(widget, "element-selected") || hasPresentationState(widget, "element-capture-selected")).toBe(false)
    caret.mockRestore()
  })

  it("allows a native widget drag to intentionally extend into preceding title text", () => {
    const {widget, paragraph} = timeline(true)
    const title = document.createElement("h3")
    title.textContent = "Title"
    paragraph.before(title)
    const text = paragraph.querySelector("b")!.firstChild!
    const rect = new DOMRect(0, 20, 200, 40)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: text, offset: 2, getClientRect: () => rect})
    paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, pointerId: 13, clientX: 20, clientY: 30}))
    document.getSelection()!.setBaseAndExtent(text, 2, title.firstChild!, 1)
    title.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, composed: true, buttons: 1, pointerId: 13, clientX: 20, clientY: 5}))
    title.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, composed: true, pointerId: 13, clientX: 20, clientY: 5}))
    expect($.anchor).toBe(text)
    expect($.focus).toBe(title.firstChild)
    expect(hasPresentationState(widget, "element-selected")).toBe(false)
    expect(document.body).not.toHaveClass("◆selection-dragging")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["host", "open", "closed"] as const)("cycles through the widget from a %s surface without entering capture", mode => {
    const {widget} = timeline()
    const target = mode === "host" ? widget : document.createElement("button")
    if(mode !== "host") widget.attachShadow({mode}).append(target)
    for(const selected of [widget, widget, widget]) {
      middleClick(target)
      expect($.selectedElement).toBe(selected)
      expect(hasPresentationState(selected, "element-selected")).toBe(true)
      expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
      expect(feature.isCaptureSelection).toBe(false)
    }
  })

  it.each(["open", "closed"] as const)("captures %s shadow controls without interfering with native input", mode => {
    const {widget, paragraph} = timeline()
    const control = document.createElement("input")
    widget.attachShadow({mode}).append(control)
    $.selectElement(paragraph)
    feature.processSelection()
    const input = new InputEvent("beforeinput", {bubbles: true, composed: true, cancelable: true, inputType: "insertParagraph"})
    const received = vi.fn()
    control.addEventListener("beforeinput", received)
    pointerClick(control, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    control.focus()
    control.dispatchEvent(input)
    feature.processSelection()
    expect(received).toHaveBeenCalledOnce()
    expect(input.defaultPrevented).toBe(false)
    expect(paragraph.innerHTML).toBe("<b>hello</b> world")
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(hasPresentationState(paragraph, "element-selected")).toBe(false)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })

  it.each(["open", "closed"] as const)("selects authored media on the first pointerdown after %s shadow focus", async mode => {
    const {widget, item, paragraph} = timeline()
    const control = document.createElement("button")
    control.textContent = "Timeline"
    widget.attachShadow({mode}).append(control, document.createElement("slot"))
    item.attachShadow({mode: "open"}).append(document.createElement("slot"))
    const picture = document.createElement("picture")
    const image = document.createElement("img")
    picture.append(image)
    paragraph.after(picture)
    const authored = editor.toHTML(true)

    control.focus()
    expect(feature.captureSelectedElement).toBe(widget)
    pointerClick(image, new PointerEvent("pointerdown", {
      bubbles: true, composed: true, cancelable: true, pointerId: 1, pointerType: "mouse",
    }))
    expect(feature.captureSelectedElement).toBe(picture)
    expect($.selectedElement).toBe(picture)
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.captureSelectedElement).toBe(picture)
    expect(hasPresentationState(picture, "element-capture-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)

    control.blur()
    await Promise.resolve()
    feature.processSelection()
    expect(feature.captureSelectedElement).toBe(picture)
    expect($.selectedElement).toBe(picture)
    expect(editor.toHTML(true)).toBe(authored)

    control.focus()
    expect(feature.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(picture, "element-capture-selected")).toBe(false)
  })

  it.each(["open", "closed"] as const)("replaces a gap with capture while a %s nested shadow input is focused", async mode => {
    const {widget, paragraph} = timeline()
    const shell = document.createElement("date-field")
    const input = document.createElement("input")
    const root = widget.attachShadow({mode})
    root.append(shell)
    shell.attachShadow({mode: "open"}).append(input)
    input.value = "2000"
    $.selectGap(widget, "before")
    feature.processSelection()
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
    const authored = editor.toHTML(true)
    const selection = document.getSelection()!
    const anchor = selection.anchorNode, offset = selection.anchorOffset
    input.focus()
    input.setSelectionRange(1, 3)
    document.dispatchEvent(new Event("selectionchange"))
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(hasPresentationState(widget, "gap-before-selected")).toBe(false)
    expect(input.selectionStart).toBe(1)
    expect(input.selectionEnd).toBe(3)
    expect(selection.anchorNode).toBe(anchor)
    expect(selection.anchorOffset).toBe(offset)
    expect(editor.toHTML(true)).toBe(authored)
    input.blur()
    $.move(paragraph.querySelector("b")!.firstChild!, 2)
    await Promise.resolve()
    document.dispatchEvent(new Event("selectionchange"))
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })

  it.each([false, true])("keeps focused light-DOM selections and styling on the inner paragraph (slotted: %s)", slotted => {
    const {widget, paragraph} = timeline(slotted)
    widget.tabIndex = 0
    widget.focus()
    $.selectRange(paragraph.firstChild!.firstChild!, 1)
    document.dispatchEvent(new Event("selectionchange"))
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    editor.features.manipulation.setStyle({color: "red"})
    expect(feature.isCaptureSelection).toBe(false)
    expect(paragraph).toHaveStyle({color: "red"})
    expect(widget).not.toHaveAttribute("style")
    expect($.anchor).toBe(paragraph.firstChild!.firstChild)
  })

  it("leaves retargeted closed-shadow pointer and keyboard events to the widget", () => {
    const {widget, paragraph} = timeline()
    $.selectElement(paragraph)
    feature.processSelection()
    // Closed roots expose only the host to document listeners in browsers.
    const pointer = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})
    pointerClick(widget, pointer)
    expect(pointer.defaultPrevented).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
    const key = new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, composed: true, cancelable: true})
    widget.dispatchEvent(key)
    expect(key.defaultPrevented).toBe(false)
    expect(paragraph.isConnected).toBe(true)
    expect(feature.captureSelectedWidget).toBe(widget)
  })

  it("lets a contentful widget scroll without capture", () => {
    const {widget} = timeline()
    const scroller = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(scroller)
    const onWheel = vi.fn()
    const onScroll = vi.fn()
    scroller.addEventListener("wheel", onWheel)
    scroller.addEventListener("scroll", onScroll)
    const wheel = new WheelEvent("wheel", {deltaY: 100, bubbles: true, composed: true, cancelable: true})
    scroller.dispatchEvent(wheel)
    scroller.dispatchEvent(new Event("scroll", {bubbles: false}))
    expect(wheel.defaultPrevented).toBe(false)
    expect(onWheel).toHaveBeenCalledOnce()
    expect(onScroll).toHaveBeenCalledOnce()
    expect(feature.isCaptureSelection).toBe(false)
  })

  it("transfers capture when focus moves to a contentful widget shadow control", () => {
    const {widget} = timeline()
    const opaque = document.createElement("opaque-widget")
    document.body.append(opaque)
    feature.captureElement(opaque)
    expect(hasPresentationState(opaque, "element-capture-selected")).toBe(true)
    const control = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(control)
    control.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(opaque, "element-capture-selected")).toBe(false)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })

  it.each(["open", "closed"] as const)("does not reveal the outer selection while a %s shadow control is active", async mode => {
    const {widget} = timeline()
    const control = document.createElement("input")
    widget.attachShadow({mode}).append(control)
    $.selectElement(widget)
    feature.processSelection()
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    const nativeRect = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect")
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(10, window.innerHeight + 40, 0, 20),
    })
    try {
      pointerClick(control, new MouseEvent("pointerdown", {bubbles: true, composed: true}))
      control.focus({preventScroll: true})
      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(scrollBy).not.toHaveBeenCalled()

      // Native controls can project their selection to a gap beside the host.
      document.getSelection()!.collapse(document.body, 0)
      document.dispatchEvent(new Event("selectionchange"))
      control.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
      feature.processSelection()
      widget.append(document.createComment("widget mutation"))
      editor.doc.syncFromDOM()
      await Promise.resolve()
      expect(scrollIntoView).not.toHaveBeenCalled()
      expect(scrollBy).not.toHaveBeenCalled()
      expect(feature.captureSelectedWidget).toBe(widget)

    }
    finally {
      if(nativeRect) Object.defineProperty(Range.prototype, "getBoundingClientRect", nativeRect)
      else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
    }
  })

  it("does not scroll when a contentful shadow interaction takes capture", () => {
    const {widget} = timeline()
    const control = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(control)
    const opaque = document.createElement("opaque-widget")
    document.body.append(opaque)
    feature.captureElement(opaque)
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    pointerClick(control, new MouseEvent("pointerdown", {bubbles: true, composed: true}))
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(hasPresentationState(opaque, "element-capture-selected")).toBe(false)
  })

  it("leaves middle drags inside a widget viewport to its pan controller", () => {
    const {widget} = timeline()
    const viewport = document.createElement("div")
    viewport.dataset.wwViewport = "canvas"
    const surface = viewport.attachShadow({mode: "open"}).appendChild(document.createElement("div"))
    widget.attachShadow({mode: "open"}).append(viewport)
    const pan = vi.fn()
    viewport.addEventListener("pointerdown", pan)
    const {down, click} = middleClick(surface)
    expect(pan).toHaveBeenCalledOnce()
    expect(down.defaultPrevented).toBe(false)
    expect(click.defaultPrevented).toBe(false)
    expect($.selectedElement).not.toBe(widget)
  })

  it("middle-click selects a contentful widget from its shadow DOM without scrolling", () => {
    const {widget} = timeline()
    const control = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(control)
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    middleClick(control)
    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it("cleans up nested selection markers without adding artifacts to serialized content", () => {
    const {widget, paragraph} = timeline(true)
    $.selectElement(paragraph)
    feature.processSelection()
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    feature.disable()
    expect(widget.querySelector('[class*="selected"]')).toBeNull()
    expect(hasPresentationState(document.body, "gap-caret-visible") || hasPresentationState(document.body, "node-selection-active")).toBe(false)
    // Widget editing remains enabled independently of selection presentation.
    expect(widget.querySelector("timeline-item")?.getAttribute("contenteditable")).toBe("")
  })
})
