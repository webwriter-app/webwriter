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

const {setup, teardown, appendToBody, el, renderTextRects, clearInitialParagraph} = createSelectionHarness(vi)

let editor: DOMEditor
let feature: SelectionFeature

beforeEach(() => {
  ({editor, feature} = setup())
})

afterEach(() => teardown())

describe("processSelection()", () => {
  const atomicOverlays = () => editor.appendix.querySelectorAll<HTMLElement>('[part~="atomic-selection-overlay"]')

  it.each([false, true])("overlays a fully enclosed contentful widget once (backwards: %s)", backwards => {
    editor.schema.extendWidgets([{tagName: "range-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<p>Before</p><range-widget><!--keep--><h2>Title</h2><p>Body <test-widget></test-widget></p><range-widget><p></p></range-widget></range-widget><p>After</p>'
    const widget = document.querySelector("range-widget")!
    const states = new Set(["widget-owned"])
    Object.defineProperty(widget, "editorStates", {value: states})
    const before = document.body.firstElementChild!.firstChild!, after = document.body.lastElementChild!.firstChild!
    const authored = editor.toHTML(true)
    document.getSelection()!.setBaseAndExtent(backwards ? after : before, 2, backwards ? before : after, 2)
    const text = document.getSelection()!.toString()
    feature.processSelection(true)

    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    expect([...states]).toEqual(["widget-owned", "ww-atomic-range-selected"])
    expect(presentationStateElements(widget, "atomic-range-selected")).toHaveLength(0)
    expect(atomicOverlays()).toHaveLength(1)
    expect(document.getSelection()!.toString()).toBe(text)
    expect(feature.isCaptureSelection).toBe(false)
    expect(editor.toHTML(true)).toBe(authored)

    $.move(widget.querySelector("h2")!.firstChild!, 1)
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(0)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    expect([...states]).toEqual(["widget-owned"])
    expect(editor.toHTML(true)).toBe(authored)
  })

  it.each([false, true])("keeps partial contentful widget ranges native while overlaying enclosed children (backwards: %s)", backwards => {
    editor.schema.extendWidgets([{tagName: "range-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<range-widget><h2>Title</h2><range-widget><p></p><test-widget></test-widget></range-widget><p>After</p></range-widget>'
    const [outer, inner] = Array.from(document.querySelectorAll("range-widget"))
    const outerStates = new Set<string>(), innerStates = new Set<string>()
    Object.defineProperty(outer, "editorStates", {value: outerStates})
    Object.defineProperty(inner, "editorStates", {value: innerStates})
    const start = outer.querySelector("h2")!.firstChild!, end = outer.lastElementChild!.firstChild!
    document.getSelection()!.setBaseAndExtent(backwards ? end : start, 2, backwards ? start : end, 2)
    feature.processSelection(true)

    expect(hasPresentationState(outer, "atomic-range-selected")).toBe(false)
    expect(hasPresentationState(inner, "atomic-range-selected")).toBe(true)
    expect(outerStates.size).toBe(0)
    expect([...innerStates]).toEqual(["ww-atomic-range-selected"])
    expect(hasPresentationState(inner.querySelector("test-widget"), "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(1)
    expect(editor.appendix.querySelector('[part~="empty-text-selection-overlay"]')).toBeNull()

    $.selectRange(start, 1, start, 4)
    feature.processSelection()
    expect(document.getSelection()!.toString()).toBe("itl")
    expect(atomicOverlays()).toHaveLength(0)
    expect(hasPresentationState(inner, "atomic-range-selected")).toBe(false)
    expect(innerStates.size).toBe(0)
  })

  it("excludes contentful widgets merely touching a range boundary", () => {
    editor.schema.extendWidgets([{tagName: "range-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<range-widget><p>Before</p></range-widget><p>Middle</p><range-widget><p>After</p></range-widget>'
    $.selectRange(document.body, 1, document.body, 2)
    feature.processSelection(true)
    expect(atomicOverlays()).toHaveLength(0)

    const widget = document.querySelector("range-widget")!
    $.selectRange(widget, 0, widget, widget.childNodes.length)
    feature.processSelection(true)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(0)
  })

  it("measures a fully selected contents widget across shadow and slotted boxes", () => {
    editor.schema.extendWidgets([{tagName: "range-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<p>Before</p><range-widget style="display:contents"><p>Body</p></range-widget><p>After</p>'
    const widget = document.querySelector("range-widget")!
    widget.attachShadow({mode: "open"}).innerHTML = '<div>Private controls</div><slot style="display:contents"></slot>'
    const control = widget.shadowRoot!.querySelector("div")!, paragraph = widget.querySelector("p")!
    const controlRect = vi.spyOn(control, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20, 300, 30))
    const paragraphRect = vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 70, 280, 60))
    try {
      $.selectRange(document.body.firstElementChild!.firstChild!, 2, document.body.lastElementChild!.firstChild!, 2)
      feature.processSelection(true)
      expect(atomicOverlays()).toHaveLength(1)
      const overlay = atomicOverlays()[0]
      expect(overlay.style.left).toBe("100px")
      expect(overlay.style.top).toBe("20px")
      expect(overlay.style.width).toBe("300px")
      expect(overlay.style.height).toBe("110px")
      expect(hasAnchorTarget(widget)).toBe(false)

      $.move(paragraph.firstChild!, 0)
      feature.processSelection()
      expect(atomicOverlays()).toHaveLength(0)
    }
    finally { controlRect.mockRestore(); paragraphRect.mockRestore() }
  })

  it.each(["canvas", "slides"])("keeps element selection frames without atomic blue overlays in %s", mode => {
    document.body.classList.add(`ww-${mode}`)
    document.body.innerHTML = mode === "slides"
      ? '<div class="ww-slides-viewport"><section class="ww-slide"><test-widget id="item"><img></test-widget></section></div>'
      : '<test-widget id="item"><img></test-widget>'
    const item = document.querySelector("#item")!
    $.selectElement(item)
    feature.processSelection()
    expect(hasPresentationState(item, "element-selected")).toBe(true)
    expect(atomicOverlays()).toHaveLength(0)
    expect(editor.appendix.querySelector('[part~="selection-caret-node"]')).not.toBeNull()
  })

  it("overlays atomic hosts once in a mixed range without changing authored content", () => {
    document.body.innerHTML = '<p>before<img><span><test-widget><img></test-widget></span><input>after</p>'
    const paragraph = document.querySelector("p")!
    const authored = paragraph.innerHTML
    $.selectRange(paragraph.firstChild!, 2, paragraph.lastChild!, 3)
    feature.processSelection(true)

    expect(atomicOverlays()).toHaveLength(3)
    expect(editor.toHTML(true)).not.toContain("atomic-selection-overlay")
    expect(editor.toHTML(true)).not.toContain("◆atomic-range-selected")
    for(const overlay of atomicOverlays()) {
      expect(overlay.getRootNode()).toBe(editor.appendix)
      expect(overlay).toHaveAttribute("aria-hidden", "true")
    }
    $.move(paragraph.firstChild!, 0)
    feature.processSelection()
    expect(paragraph.innerHTML).toBe(authored)
  })

  it("overlays the atomic content inside a range of a long document and tests no block outside it", () => {
    const blocks = (from: number, to: number) => Array.from({length: to - from}, (_, index) => `<p class="far">Block ${from + index}</p>`).join("")
    document.body.innerHTML = `${blocks(0, 30)}<test-widget id="before"></test-widget><p id="start">start text</p>`
      + '<test-widget id="top"></test-widget><section><p>in a section <img id="inline"></p><div><test-widget id="nested"></test-widget></div></section>'
      + '<table><tbody><tr><td><test-widget id="cell"></test-widget></td><td>second</td></tr></tbody></table>'
      + `<details open><summary>Summary</summary><p id="end">end text<input id="after-end"></p></details><test-widget id="after"></test-widget>${blocks(30, 60)}`
    const authored = editor.toHTML(true)
    const start = document.querySelector("#start")!.firstChild!, end = document.querySelector("#end")!.firstChild!
    const far = new Set<Node>(document.querySelectorAll(".far"))
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    try {
      document.getSelection()!.setBaseAndExtent(start, 2, end, 3)
      feature.processSelection(true)
      expect(intersectsNode.mock.calls.some(([node]) => far.has(node))).toBe(false)
    }
    finally { intersectsNode.mockRestore() }

    const selected = (id: string) => hasPresentationState(document.getElementById(id), "atomic-range-selected")
    // The table is covered as a whole, so its cell's widget has no outline of its own.
    expect(["before", "top", "inline", "nested", "cell", "after-end", "after"].filter(selected)).toEqual(["top", "inline", "nested"])
    expect(hasPresentationState(document.querySelector("table"), "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(document.querySelector("details"), "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(4)

    // A backwards range over the same content is presented the same way.
    document.getSelection()!.setBaseAndExtent(end, 3, start, 2)
    feature.processSelection(true)
    expect(["before", "top", "inline", "nested", "cell", "after-end", "after"].filter(selected)).toEqual(["top", "inline", "nested"])
    expect(atomicOverlays()).toHaveLength(4)

    // A range that only partly covers the table reaches into its cells.
    const second = document.querySelectorAll("td")[1].firstChild!
    document.getSelection()!.setBaseAndExtent(start, 2, second, 3)
    feature.processSelection(true)
    expect(["before", "top", "inline", "nested", "cell", "after-end", "after"].filter(selected)).toEqual(["top", "inline", "nested", "cell"])
    expect(hasPresentationState(document.querySelector("table"), "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(4)

    $.move(start, 0)
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(0)
    expect(editor.toHTML(true)).toBe(authored)
    expect(authored).not.toMatch(/atomic-selection-overlay|◆/)
  })

  it.each([
    "<img>", '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
    "<video></video>", "<audio></audio>", "<iframe></iframe>", "<figure><img></figure>",
  ])("includes %s in a drag range from the only empty paragraph", html => {
    document.body.innerHTML = `<p></p>${html}`
    const paragraph = document.querySelector("p")!, atomic = document.body.lastElementChild!
    document.getSelection()!.setBaseAndExtent(paragraph, 0, document.body, document.body.childNodes.length)

    feature.processSelection(true)

    expect(document.getSelection()!.isCollapsed).toBe(false)
    expect(hasPresentationState(atomic.localName === "figure" ? atomic.querySelector("img") : atomic, "atomic-range-selected")).toBe(true)
    expect(atomicOverlays()).toHaveLength(1)
    expect(hasPresentationState(paragraph, "empty-selected")).toBe(false)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
    expect(editor.features.transformation.target).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["test-widget", "img", "video", "input", "select", "textarea", "button", "svg", "hr"])("overlays a selected %s and removes the overlay on collapse", tag => {
    const element = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : el(tag)
    if(tag === "svg") appendToBody(element)
    $.selectElement(element)
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(1)

    $.selectGap(element, "after")
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(0)
  })

  it("positions the native media selection overlay on cropped visible bounds", () => {
    const image = el("img") as HTMLImageElement
    image.src = "photo.png"
    image.style.setProperty("object-view-box", "inset(10% 20% 30% 40%)")
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(90, 30, 80, 60))
    $.selectElement(image)
    feature.processSelection()

    const overlay = atomicOverlays()[0]
    expect(overlay).toBeDefined()
    expect(overlay.getRootNode()).toBe(editor.appendix)
    expect(overlay.style.left).toBe("90px")
    expect(overlay.style.top).toBe("30px")
    expect(overlay.style.width).toBe("80px")
    expect(overlay.style.height).toBe("60px")
    expect(editor.toHTML(true)).not.toMatch(/atomic-selection-overlay|◆/)
  })

  it.each([false, true])("overlays an element-selected details and clears it on collapse (open: %s)", open => {
    document.body.innerHTML = `<details${open ? " open" : ""}><summary>Title</summary><p>Body<test-widget></test-widget></p></details>`
    const details = document.querySelector("details")!
    feature.selectElement(details)

    expect(hasPresentationState(details, "element-selected") && hasPresentationState(details, "atomic-range-selected")).toBe(true)
    expect(atomicOverlays()).toHaveLength(1)
    expect(atomicOverlays()[0].getRootNode()).toBe(editor.appendix)
    expect(editor.toHTML(true)).not.toContain("◆")
    $.move(details.querySelector("summary")!)
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(0)
  })

  it("covers a fully selected details element once, including nested widgets", () => {
    document.body.innerHTML = '<p>before</p><details open><summary>Heading</summary><p>Body <test-widget></test-widget></p></details><p>after</p>'
    const details = document.querySelector("details")!
    const before = document.body.firstElementChild!.firstChild!
    const after = document.body.lastElementChild!.firstChild!
    document.getSelection()!.setBaseAndExtent(before, before.textContent!.length, after, 0)
    feature.processSelection()

    expect(hasPresentationState(details, "atomic-range-selected")).toBe(true)
    expect((presentationStateElements(details, "atomic-range-selected")[0] ?? null)).toBeNull()
    expect(atomicOverlays()).toHaveLength(1)
  })

  it("keeps partial text selection inside details native", () => {
    document.body.innerHTML = '<details open><summary>Heading</summary><p>abcdef</p></details>'
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 1, text, 4)
    feature.processSelection()

    expect(hasPresentationState(document.querySelector("details"), "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(0)
    expect(document.getSelection()!.toString()).toBe("bcd")
  })

  it("excludes atomic elements merely touching a range edge in either direction", () => {
    document.body.innerHTML = '<p><img>text<input></p>'
    const paragraph = document.querySelector("p")!
    $.selectRange(paragraph, 1, paragraph, 2)
    feature.processSelection(true)
    expect(atomicOverlays()).toHaveLength(0)
    document.getSelection()!.setBaseAndExtent(paragraph, 2, paragraph, 0)
    feature.processSelection(true)
    expect(atomicOverlays()).toHaveLength(1)
  })

  it.each(["document", "board"] as const)("excludes an image at the native paragraph selection's end in %s", mode => {
    if(mode === "board") editor.setDocumentLayout("board", "document")
    const root = mode === "board" ? document.querySelector(".ww-board-card")! : document.body
    for(const html of ['<img>', '<picture><source srcset="image.png"><img></picture>', '<figure><picture><img></picture></figure>']) {
      root.innerHTML = `<blockquote><!--keep--><p>Hello <b>world</b>!</p>\n${html}<p>After</p></blockquote>`
      const paragraph = root.querySelector("p")!
      const text = paragraph.firstChild!
      const media = root.querySelector("picture, img")!
      const parent = media.parentNode!
      const index = Array.from(parent.childNodes).indexOf(media)
      const authored = editor.toHTML(true)
      const selection = document.getSelection()!
      for(const backward of [false, true]) {
        // Chromium can put the paragraph break at the following media's start.
        selection.setBaseAndExtent(backward ? media : text, 0, backward ? text : media, 0)
        document.dispatchEvent(new Event("selectionchange"))
        expect(selection.anchorNode).toBe(backward ? parent : text)
        expect(selection.anchorOffset).toBe(backward ? index : 0)
        expect(selection.focusNode).toBe(backward ? text : parent)
        expect(selection.focusOffset).toBe(backward ? 0 : index)
        expect(selection.toString().trim()).toBe("Hello world!")
        expect(hasPresentationState(media, "element-selected") || hasPresentationState(media, "element-capture-selected") || hasPresentationState(media, "atomic-range-selected")).toBe(false)
        expect(atomicOverlays()).toHaveLength(0)
        expect(feature.captureSelectedElement).toBeNull()
        expect(editor.toHTML(true)).toBe(authored)
      }
      // Crossing the whole node still selects the image, and collapsing clears it.
      selection.setBaseAndExtent(text, 0, parent, index + 1)
      feature.processSelection()
      expect(hasPresentationState(media, "atomic-range-selected")).toBe(true)
      $.move(text, 0)
      feature.processSelection()
      expect(hasPresentationState(media, "atomic-range-selected")).toBe(false)
      expect(atomicOverlays()).toHaveLength(0)
    }
  })

  it.each([false, true])("overlays a fully included table once in a mixed range (backward: %s)", backward => {
    document.body.innerHTML = '<p>before</p><table><tbody><tr><td><img><test-widget></test-widget></td></tr></tbody></table><p>after</p>'
    const before = document.body.firstElementChild!.firstChild!
    const after = document.body.lastElementChild!.firstChild!
    const table = document.querySelector("table")!
    document.getSelection()!.setBaseAndExtent(backward ? after : before, 2, backward ? before : after, 2)
    feature.processSelection()

    expect(hasPresentationState(table, "atomic-range-selected")).toBe(true)
    expect((presentationStateElements(table, "atomic-range-selected")[0] ?? null)).toBeNull()
    expect(atomicOverlays()).toHaveLength(1)
    expect(editor.toHTML(true)).not.toContain("◆atomic-range-selected")

    $.move(before, 0)
    feature.processSelection()
    expect(hasPresentationState(table, "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(0)
  })

  it("keeps partial table selections native while overlaying fully selected cell widgets", () => {
    document.body.innerHTML = '<table><tbody><tr><td>before<img>after</td><td>outside</td></tr></tbody></table>'
    const table = document.querySelector("table")!
    const cell = document.querySelector("td")!
    $.selectRange(cell.firstChild!, 2, cell.lastChild!, 2)
    feature.processSelection()

    expect(hasPresentationState(table, "atomic-range-selected")).toBe(false)
    expect(hasPresentationState(cell.querySelector("img"), "atomic-range-selected")).toBe(true)
    expect(atomicOverlays()).toHaveLength(1)

    $.selectRange(cell.firstChild!, 0, cell.firstChild!, 2)
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(0)
  })

  it("does not overlay captured controls or a widget's internal text selection", () => {
    const widget = el("test-widget", "content")
    $.selectRange(widget.firstChild!, 0, widget.firstChild!, 3)
    feature.processSelection(true)
    expect(atomicOverlays()).toHaveLength(0)
    feature.captureElement(widget)
    expect(atomicOverlays()).toHaveLength(0)
  })

  it("updates transformed overlay geometry and cleans up removed nodes and disabled selections", () => {
    const frames: FrameRequestCallback[] = []
    const request = vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    const cancel = vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {})
    try {
      const element = el("img")
      element.style.transform = "rotate(10deg)"
      const rect = vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 30, 40))
      $.selectElement(element)
      feature.processSelection()
      const overlay = atomicOverlays()[0]
      expect(overlay.style.left).toBe("10px")
      expect(overlay.style.height).toBe("40px")
      rect.mockReturnValue(new DOMRect(50, 60, 70, 80))
      frames.splice(0).forEach(frame => frame(0))
      expect(overlay.style.left).toBe("50px")
      expect(overlay.style.width).toBe("70px")
      element.remove()
      frames.splice(0).forEach(frame => frame(0))
      expect(atomicOverlays()).toHaveLength(0)
      appendToBody(element)
      $.selectElement(element)
      feature.processSelection()
      feature.disable()
      expect(atomicOverlays()).toHaveLength(0)
      expect(cancel).toHaveBeenCalled()
    }
    finally {
      request.mockRestore()
      cancel.mockRestore()
    }
  })

  const appliedKinds = () => [
    Boolean((presentationStateElements(document, "text-selected")[0] ?? null)),
    Boolean((presentationStateElements(document, "element-selected", "element-capture-selected")[0] ?? null)),
    Boolean((presentationStateElements(document, "gap-before-selected", "gap-after-selected")[0] ?? null)),
    Boolean((presentationStateElements(document, "empty-selected")[0] ?? null)),
    Boolean((presentationStateElements(document, "virtual-list-anchor", "virtual-list-selected")[0] ?? null)),
  ].filter(Boolean).length

  it("enforces one selection kind after an external selectionchange", async () => {
    document.body.innerHTML = "<p>text</p><interactive-widget></interactive-widget>"
    const paragraph = document.querySelector("p")!
    const widget = document.querySelector("interactive-widget")!
    $.selectGap(paragraph, "after")
    feature.processSelection()

    document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 1, paragraph.firstChild!, 3)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    expect(appliedKinds()).toBe(1)
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
    expect((presentationStateElements(document, "element-selected", "element-capture-selected", "gap-before-selected", "gap-after-selected", "empty-selected", "virtual-list-anchor", "virtual-list-selected")[0] ?? null)).toBeNull()

    document.getSelection()!.getRangeAt(0).selectNode(widget)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    expect(appliedKinds()).toBe(1)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect((presentationStateElements(document, "text-selected", "gap-before-selected", "gap-after-selected", "empty-selected", "virtual-list-anchor", "virtual-list-selected")[0] ?? null)).toBeNull()

    document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 0, paragraph.firstChild!, 2)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    expect(appliedKinds()).toBe(1)
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
  })

  it("marks a selected element", () => {
    const p = el("p", "hello")
    $.selectElement(p)
    feature.processSelection()
    expect(hasPresentationState(p, "element-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect(feature.selectionCaret).toBeInstanceOf(HTMLElement)
    expect(feature.selectionCaret?.getRootNode()).toBe(document.body.shadowRoot)
    expect(feature.selectionCaret).toHaveAttribute("aria-hidden", "true")
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-node")
    expect(feature.selectionCaret).not.toHaveAttribute("visibility")
  })
  it.each(["webwriter-demo", "video"])("uses the element selection marker for %s", tag => {
    const element = el(tag)
    $.selectElement(element)
    feature.processSelection()
    expect(hasPresentationState(element, "element-selected")).toBe(true)
    expect(hasPresentationState(element, "element-capture-selected")).toBe(false)
  })
  it("skips element markers during drag selection", () => {
    const p = el("p", "hello")
    $.selectElement(p)
    feature.processSelection()
    const post = vi.spyOn(editor, "postHostMessage")
    feature.isInDragSelection = true
    feature.processSelection()
    editor.postSelectionPath()
    expect(hasPresentationState(p, "element-selected")).toBe(false)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
    expect(editor.features.transformation.target).toBeNull()
    expect(post).not.toHaveBeenCalled()
    feature.isInDragSelection = false
    feature.processSelection()
    editor.postSelectionPath()
    const released = (post.mock.lastCall![0] as {detail: Record<string, unknown>}).detail
    expect(released.nodeSelected).toBe(true)
    expect(released.element).toBeDefined()
  })
  it("marks the container of a text selection", () => {
    const p = el("p", "hello")
    $.selectRange(p.firstChild!, 0, p.firstChild!, 3)
    feature.processSelection()
    expect(hasPresentationState(p, "text-selected")).toBe(true)
  })
  it("marks the container of a caret in text", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    feature.processSelection()
    expect(hasPresentationState(p, "text-selected")).toBe(true)
  })
  it("treats an exactly selected mark as text in its containing block", () => {
    document.body.innerHTML = "<p><b>hello</b></p>"
    const p = document.querySelector("p")!
    const bold = document.querySelector("b")!
    $.selectElement(bold)
    feature.processSelection()
    expect($.isElementSelection).toBe(false)
    expect(hasPresentationState(p, "text-selected")).toBe(true)
    expect(hasPresentationState(bold, "element-selected")).toBe(false)
  })
  it("marks an empty element containing the caret", () => {
    const p = el("p")
    $.move(p, 0)
    feature.processSelection()
    expect(hasPresentationState(p, "empty-selected")).toBe(true)
  })
  it("repaints an empty list placeholder during a canonical selection refresh", () => {
    const list = el("ul")
    $.move(list)

    feature.processSelection()

    const marker = editor.appendix.querySelector(".◆virtual-list-item")!
    expect(editor.features.list.isVirtualSelection).toBe(true)
    expect(hasPresentationState(list, "virtual-list-anchor") && hasPresentationState(list, "virtual-list-selected")).toBe(true)
    expect(marker.getAttribute("part")).not.toContain("virtual-list-item-hidden")
    expect(appliedKinds()).toBe(1)
  })
  it("marks the element before a gap and shows the gap caret", () => {
    const p1 = el("p", "a"); el("p", "b")
    $.selectGap(p1)
    feature.processSelection()
    expect(hasPresentationState(p1, "gap-after-selected")).toBe(true)
    expect(feature.gapCaret).not.toBeNull()
    expect(feature.gapCaret).toBe(feature.selectionCaret)
    expect(feature.gapCaret!.matches('[part~="gap-caret-gap-after-selected"]')).toBe(true)
    expect(feature.gapCaret!.getAttribute("part")).toContain("selection-caret-gap")
    expect(feature.gapCaret!.getAttribute("part")).toContain("gap-caret")
    expect(feature.gapCaret!.hasAttribute("visibility")).toBe(false)
  })
  it("includes live trailing margins in gap positions and clears their geometry", () => {
    const paragraph = el("p", "Content")
    paragraph.style.marginBottom = "36px"
    $.selectGap(paragraph)
    feature.processSelection()
    expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-block-offset")).toBe("36px")
    expect(editor.toHTML(true)).not.toContain("◆")

    paragraph.style.marginBottom = "72px"
    feature.processSelection()
    expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-block-offset")).toBe("72px")

    $.selectGap(paragraph, "before")
    feature.processSelection()
    expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-block-offset")).toBe("0px")
    expect(hasPresentationState(paragraph, "gap-after-selected")).toBe(false)

    $.move(paragraph)
    feature.processSelection()
    expect(feature.selectionCaret!.style.getPropertyValue("--gap-caret-block-offset")).toBe("")
    expect(hasPresentationState(paragraph, "gap-before-selected") || hasPresentationState(paragraph, "gap-after-selected")).toBe(false)
  })
  it("uses the rotated flow's content edge and trailing margin for a gap", () => {
    document.body.innerHTML = '<details open style="width:200px;height:120px;rotate:90deg">'
      + '<summary>Heading</summary><p style="width:200px;height:20px;margin-bottom:12px">Body</p></details>'
    const details = document.querySelector("details")!, paragraph = details.querySelector("p")!
    const parentRect = vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 100, 120, 200))
    const paragraphRect = vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(160, 100, 20, 200))
    try {
      $.selectGap(paragraph, "after")
      feature.processSelection()
      const style = feature.gapCaret!.style
      expect(style.getPropertyValue("--gap-caret-inline-position")).toBe("148px")
      expect(style.getPropertyValue("--gap-caret-block-position")).toBe("100px")
      expect(style.getPropertyValue("--gap-caret-block-offset")).toBe("0px")
      expect(new DOMMatrix(style.getPropertyValue("--gap-caret-transform")).b).toBeCloseTo(1)

      $.move(paragraph.firstChild!, 1)
      feature.processSelection()
      expect(style.getPropertyValue("--gap-caret-block-position")).toBe("")
      expect(style.getPropertyValue("--gap-caret-transform")).toBe("")
    }
    finally { parentRect.mockRestore(); paragraphRect.mockRestore() }
  })
  it("keeps resized block and widget gaps in the live content column", async () => {
    document.body.style.cssText = "--ww-float-width: 100px; --ww-prose-max: 720px; padding: 0 20px; border: 2px solid"
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 0, 1004, 500))
    for(const tag of ["p", "interactive-widget"]) {
      document.body.innerHTML = `<${tag} style="width: 200px; margin-inline: auto">Content</${tag}>`
      const element = document.body.firstElementChild!
      const bounds = vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(412, 50, 200, 100))
      for(const placement of ["before", "after"] as const) {
        $.selectGap(element, placement)
        feature.processSelection()
        expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
          .toBe("calc(32px + max(0px, (960px - 720px) / 2))")
      }
      bounds.mockReturnValue(new DOMRect(312, 50, 400, 100))
      element.setAttribute("style", "width: 400px; margin-inline: auto")
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
        .toBe("calc(32px + max(0px, (960px - 720px) / 2))")
      vi.mocked(document.body.getBoundingClientRect).mockReturnValue(new DOMRect(-90, 0, 1004, 500))
      document.dispatchEvent(new Event("scroll"))
      expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
        .toBe("calc(-68px + max(0px, (960px - 720px) / 2))")

      vi.mocked(document.body.getBoundingClientRect).mockReturnValue(new DOMRect(10, 0, 804, 500))
      window.dispatchEvent(new Event("resize"))
      expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
        .toBe("calc(32px + max(0px, (760px - 720px) / 2))")
      vi.mocked(document.body.getBoundingClientRect).mockReturnValue(new DOMRect(10, 0, 1004, 500))
      expect(editor.toHTML(true)).not.toContain("◆")
      $.selectElement(element)
      feature.processSelection()
      expect(feature.selectionCaret!.style.getPropertyValue("--gap-caret-inline-position")).toBe("")
    }
    document.body.style.cssText = ""
  })
  it("uses the padded content area of a nested gap's current parent", () => {
    document.body.innerHTML = '<blockquote><blockquote style="padding: 0 24px; border: 3px solid"><!--keep--><p style="width: 200px; margin-inline: auto">Text</p></blockquote></blockquote>'
    const paragraph = document.querySelector("p")!, parent = paragraph.parentElement!
    vi.spyOn(parent, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 500, 200))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(250, 30, 200, 50))
    $.selectGap(paragraph)
    feature.processSelection()
    expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
      .toBe("calc(127px + max(0px, (446px - 446px) / 2))")
    paragraph.remove()
    window.dispatchEvent(new Event("resize"))
    editor.destroy()
    expect(hasPresentationState(paragraph, "gap-after-selected")).toBe(false)
    expect(editor.appendix.querySelector(".◆selection-caret")).toBeNull()
  })
  it.each(["contents", "block"])("places slotted gaps in the rendered content column with a %s slot", async display => {
    document.body.innerHTML = '<timeline-event style="display: contents"><!--keep--><p>Text</p></timeline-event>'
    const widget = document.querySelector("timeline-event")!, paragraph = widget.querySelector("p")!
    const shadow = widget.attachShadow({mode: "open"})
    shadow.innerHTML = '<div style="display: grid"><div class="title" style="padding: 0 10px"><slot name="title" style="display: contents"></slot></div><div class="content" style="padding: 0 24px; border: 3px solid"><slot style="display: '+display+'"></slot></div></div>'
    const content = shadow.querySelector(".content")!, slot = shadow.querySelector("slot:not([name])")!
    // happy-dom does not implement Element.assignedSlot.
    Object.defineProperty(paragraph, "assignedSlot", {get: () => shadow.querySelector(paragraph.slot ? 'slot[name="title"]' : "slot:not([name])")})
    const contentBounds = vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 500, 200))
    vi.spyOn(shadow.querySelector(".title")!, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 0, 200, 100))
    vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(180, 30, 300, 100))
    const original = widget.innerHTML
    for(const placement of ["before", "after"] as const) {
      $.selectGap(paragraph, placement)
      feature.processSelection()
      expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
        .toBe(display === "contents" ? "calc(127px + max(0px, (446px - 446px) / 2))" : "calc(180px + max(0px, (300px - 300px) / 2))")
    }
    if(display === "contents") {
      contentBounds.mockReturnValue(new DOMRect(200, 0, 600, 200))
      window.dispatchEvent(new Event("resize"))
      expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
        .toBe("calc(227px + max(0px, (546px - 546px) / 2))")
      paragraph.slot = "title"
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
        .toBe("calc(410px + max(0px, (180px - 180px) / 2))")
      paragraph.removeAttribute("slot")
    }
    expect(widget.innerHTML).toBe(original)
    expect(editor.toHTML(true)).not.toContain("◆")
    $.move(paragraph.firstChild!)
    feature.processSelection()
    expect(feature.selectionCaret!.style.getPropertyValue("--gap-caret-inline-position")).toBe("")
  })

  it("skips contents ancestors for unslotted gap geometry", () => {
    document.body.innerHTML = '<blockquote style="padding: 0 20px"><blockquote style="display: contents"><p>Text</p></blockquote></blockquote>'
    vi.spyOn(document.querySelector("blockquote")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 500, 200))
    $.selectGap(document.querySelector("p")!)
    feature.processSelection()
    expect(feature.gapCaret!.style.getPropertyValue("--gap-caret-inline-position"))
      .toBe("calc(120px + max(0px, (460px - 460px) / 2))")
  })

  it("skips positioned siblings when presenting a gap", () => {
    document.body.innerHTML = '<p>before</p><interactive-widget style="position: absolute">overlay</interactive-widget><hr style="position: fixed"><p>after</p>'
    const before = document.querySelector("p")!
    const after = document.querySelectorAll("p")[1]
    $.selectGap(after, "before")
    feature.processSelection()

    expect(hasPresentationState(before, "gap-after-selected")).toBe(true)
    expect(hasPresentationState(document.querySelector("interactive-widget"), "gap-before-selected") || hasPresentationState(document.querySelector("interactive-widget"), "gap-after-selected")).toBe(false)
    expect(hasPresentationState(document.querySelector("hr"), "gap-before-selected") || hasPresentationState(document.querySelector("hr"), "gap-after-selected")).toBe(false)
  })
  it("keeps relative and sticky atomic siblings in keyboard navigation", () => {
    for(const position of ["relative", "sticky"]) {
      document.body.innerHTML = `<p>before</p><interactive-widget style="position: ${position}"></interactive-widget><p>after</p>`
      const widget = document.querySelector("interactive-widget")!
      const text = document.querySelector("p")!.firstChild!
      $.move(text, -1)
      const event = new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true})
      document.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expect($.selectedElement).toBe(widget)
    }
  })
  it.each(["position: absolute", "float: left", "float: right"])("skips %s atomic widgets and dividers during keyboard navigation", style => {
    document.body.innerHTML = `<p>before</p><interactive-widget style="${style}"></interactive-widget><hr style="position: fixed"><interactive-widget></interactive-widget><p>after</p>`
    const widgets = document.querySelectorAll("interactive-widget")
    const text = document.querySelector("p")!.firstChild!
    $.move(text, -1)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widgets[1])
    expect(hasPresentationState(document.querySelector("hr"), "atomic-range-selected")).toBe(false)
  })
  it("marks positioned subtrees as flow-excluded without marking their atomic contents", () => {
    document.body.innerHTML = '<p>before</p><interactive-widget style="position: absolute"></interactive-widget><hr style="position: fixed"><p>after</p>'
    const paragraphs = document.querySelectorAll("p")
    const widget = document.querySelector("interactive-widget")!
    const divider = document.querySelector("hr")!
    $.selectRange(paragraphs[0].firstChild!, 0, paragraphs[1].firstChild!, 1)
    feature.processSelection()

    expect(hasPresentationState(widget, "flow-excluded")).toBe(true)
    expect(hasPresentationState(divider, "flow-excluded")).toBe(true)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    expect(hasPresentationState(divider, "atomic-range-selected")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆flow-excluded")

    $.move(paragraphs[0].firstChild!, 0)
    feature.processSelection()
    expect(hasPresentationState(widget, "flow-excluded")).toBe(false)
    expect(hasPresentationState(divider, "flow-excluded")).toBe(false)
    editor.destroy()
    expect(hasPresentationState(widget, "flow-excluded")).toBe(false)
    expect(hasPresentationState(divider, "flow-excluded")).toBe(false)
  })
  it("keeps explicit positioned element selection available", () => {
    const widget = el("interactive-widget")
    widget.style.position = "absolute"
    $.selectElement(widget)
    feature.processSelection()

    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "flow-excluded")).toBe(false)
  })
  it("reuses one shadow caret for node and gap selections", () => {
    const p1 = el("p", "a"); el("p", "b")
    $.selectElement(p1)
    feature.processSelection()
    const caret = feature.selectionCaret

    $.selectGap(p1)
    feature.processSelection()

    expect(feature.selectionCaret).toBe(caret)
    expect(editor.appendix.querySelectorAll(".◆selection-caret")).toHaveLength(1)
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-node")
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-gap")
  })
  it("temporarily reuses the node caret for a transformation drop gap", () => {
    const p = el("p", "a")
    $.selectElement(p)
    feature.processSelection()
    const caret = feature.selectionCaret

    feature.showDropCaret("before")
    expect(feature.selectionCaret).toBe(caret)
    expect(caret?.getAttribute("part")).toContain("selection-caret-node")
    expect(caret?.getAttribute("part")).toContain("selection-caret-gap")
    expect(caret?.getAttribute("part")).toContain("gap-caret-drop-caret-before")

    feature.clearDropCaret()
    expect(caret?.getAttribute("part")).toContain("selection-caret-node")
    expect(caret?.getAttribute("part")).not.toContain("selection-caret-gap")
    expect(caret?.getAttribute("part")).not.toContain("selection-caret-hidden")
  })
  it("restores an underlying gap selection after clearing a drop caret", () => {
    const p = el("p", "a"); el("p", "b")
    $.selectGap(p)
    feature.processSelection()
    const caret = feature.selectionCaret

    feature.showDropCaret("before")
    feature.clearDropCaret()

    expect(hasPresentationState(p, "gap-after-selected")).toBe(true)
    expect(caret?.matches('[part~="selection-caret-gap"][part~="gap-caret-gap-after-selected"]')).toBe(true)
    expect(caret?.getAttribute("part")).toContain("selection-caret-gap")
    expect(caret?.getAttribute("part")).toContain("gap-caret")
    expect(caret?.getAttribute("part")).not.toContain("selection-caret-hidden")
    expect(caret).not.toHaveAttribute("visibility")
  })
  it("marks the element after a gap at the container start", () => {
    const p1 = el("p", "a"); el("p", "b")
    $.selectGap(p1, "before")
    feature.processSelection()
    expect(hasPresentationState(p1, "gap-before-selected")).toBe(true)
  })
  it("marks the first body element when whitespace precedes the gap", () => {
    document.body.innerHTML = "\n<p>a</p>"
    const p = document.body.firstElementChild!
    $.selectDocumentStart()
    feature.processSelection()
    expect(hasPresentationState(p, "gap-before-selected")).toBe(true)
    expect(feature.gapCaret!.getAttribute("visibility")).not.toBe("hidden")
  })
  it("keeps a gap anchored across formatting whitespace after selection refreshes", async () => {
    document.body.innerHTML = "<p>a</p>\n<p>b</p>"
    const [first, second] = Array.from(document.body.children)
    $.selectGap(second, "before")

    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(2)
    expect(hasPresentationState(first, "gap-after-selected")).toBe(true)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
    expect(feature.gapCaret).not.toHaveAttribute("visibility")
  })
  it("clears previous markers when the selection changes", () => {
    const p1 = el("p", "a"); const p2 = el("p", "b")
    $.selectRange(p1.firstChild!, 0, p1.firstChild!, 1)
    feature.processSelection()
    expect(hasPresentationState(p1, "text-selected")).toBe(true)
    $.selectElement(p2)
    feature.processSelection()
    expect(p1.hasAttribute("class")).toBe(false)
    expect(hasPresentationState(p2, "element-selected")).toBe(true)
  })
  it("retains an unchanged text marker while moving and editing the caret", () => {
    document.body.innerHTML = '<section><!--keep--><p class="authored">Before <em>text</em> after</p></section>'
    const paragraph = document.querySelector("p")!, text = document.querySelector("em")!.firstChild! as Text
    $.move(text, 1)
    feature.processSelection()
    const owner = paragraph
    const observer = new MutationObserver(() => {})
    observer.observe(document.body, {attributes: true, attributeOldValue: true, subtree: true})
    for(const offset of [2, 3]) {
      $.move(text, offset)
      feature.processSelection()
    }
    text.insertData(3, "x")
    feature.processSelection()
    expect(observer.takeRecords().filter(record => record.attributeName === "class")).toEqual([])
    observer.disconnect()
    expect(hasPresentationState(owner, "text-selected")).toBe(true)
    expect(paragraph).toHaveClass("authored")
    const replaced = document.createElement("p")
    replaced.textContent = "Concurrent replacement"
    paragraph.replaceWith(replaced)
    $.move(replaced.firstChild!, 2)
    feature.processSelection()
    expect(hasPresentationState(owner, "text-selected")).toBe(false)
    expect(hasPresentationState(replaced, "text-selected")).toBe(true)
    feature.disable()
    expect(replaced.hasAttribute("class")).toBe(false)
    expect(editor.toHTML()).not.toContain("◆text-selected")
  })

  it("cleans markers introduced by pending DOM edits without rescanning the document", () => {
    const target = el("p", "Current")
    const other = el("p", "Other")
    $.move(target.firstChild!, 1)
    feature.processSelection()
    const queries = vi.spyOn(document, "querySelectorAll")
    const inserted = document.createElement("div")
    inserted.innerHTML = '<p class="◆ ◆element-selected">Inserted marker</p>'
    document.body.append(inserted)
    feature.processSelection()
    expect(hasPresentationState(other, "text-selected")).toBe(false)
    expect(hasPresentationState(inserted.firstElementChild, "element-selected")).toBe(false)
    expect(hasPresentationState(target, "text-selected")).toBe(true)
    expect(queries.mock.calls.filter(([selector]) => selector.includes("◆gap-before-selected"))).toHaveLength(0)
    expect(editor.toHTML(true)).not.toContain("◆")
    queries.mockRestore()
  })

  it("clears pending and disconnected markers when disabled", () => {
    const target = el("p", "Current")
    $.move(target.firstChild!, 1)
    feature.processSelection()
    target.remove()
    const foreign = el("p", "Foreign")
    feature.disable()
    expect(hasPresentationState(target, "text-selected")).toBe(false)
    expect(hasPresentationState(foreign, "text-selected")).toBe(false)
    feature.enable()
  })
  it("hides the gap caret when leaving a gap selection", () => {
    const p1 = el("p", "a"); el("p", "b")
    $.selectGap(p1)
    feature.processSelection()
    $.move(p1.firstChild!, 0)
    feature.processSelection()
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-gap")
    expect(feature.selectionCaret?.getAttribute("part") ?? "selection-caret-hidden").toContain("selection-caret-hidden")
  })
  it("shows and clears an outline preview for a breadcrumb path", () => {
    const p = el("p", "hello")

    feature.actions.hoverNode({type: "hoverNode", path: [0]})

    expect(hasPresentationState(p, "element-hovered")).toBe(true)
    expect(feature.hoverCaret).toBeInstanceOf(HTMLElement)
    expect(feature.hoverCaret?.getRootNode()).toBe(document.body.shadowRoot)
    expect(feature.hoverCaret?.getAttribute("part")).toContain("hover-caret")
    expect(feature.hoverCaret?.getAttribute("part")).toContain("anchor-control-")
    expect(feature.hoverCaret).toHaveAttribute("aria-hidden", "true")

    feature.actions.hoverNode({type: "hoverNode", path: null})

    expect(hasPresentationState(p, "element-hovered")).toBe(false)
    expect(editor.appendix.querySelectorAll(".◆hover-caret")).toHaveLength(1)
    expect(feature.hoverCaret).toHaveAttribute("part", "hover-caret")
  })
  it("previews the drawer heading's live element without selecting it or its parent", () => {
    document.body.innerHTML = "<blockquote><p>First</p><p>Second</p></blockquote>"
    const quote = document.querySelector("blockquote")!
    const first = quote.firstElementChild!
    $.selectRange(first.firstChild!, 2)
    const hover = (element: Element, path: number[]) => feature.actions.hoverElementTypes({
      type: "hoverElementTypes", target: {selectionTypes: [{localName: element.localName, namespaceURI: element.namespaceURI, path}]},
    })
    hover(quote, [0])
    expect(hasPresentationState(quote, "style-target-hovered")).toBe(true)
    expect(hasPresentationState(quote, "toolbox-heading-hovered")).toBe(true)
    hover(first, [0, 0])
    expect(hasPresentationState(quote, "style-target-hovered")).toBe(false)
    expect(presentationStateElements(document, "toolbox-heading-hovered")).toEqual([first])
    expect(hasPresentationState(first, "style-target-hovered")).toBe(true)
    hover(first, [0, 1])
    expect(presentationStateElements(document, "style-target-hovered")).toHaveLength(0)
    hover(first, [0, 0])
    feature.actions.hoverElementTypes({type: "hoverElementTypes", target: null})
    expect(hasPresentationState(first, "style-target-hovered")).toBe(false)
    expect(presentationStateElements(document, "toolbox-heading-hovered")).toHaveLength(0)
    expect(document.getSelection()?.anchorNode).toBe(first.firstChild)
    expect(document.getSelection()?.anchorOffset).toBe(2)
  })
  it("shows the thin hover preview on the live style target", () => {
    const p = el("p", "hello")
    $.selectRange(p.firstChild!, 2)

    feature.actions.hoverElementTypes({type: "hoverElementTypes", target: {path: [0]}})
    expect(hasPresentationState(p, "toolbox-heading-hovered")).toBe(true)
    feature.actions.hoverStyleTarget({type: "hoverStyleTarget", hovered: true})

    expect(hasPresentationState(p, "style-target-hovered")).toBe(true)
    expect(hasPresentationState(p, "toolbox-heading-hovered")).toBe(false)
    expect(hasPresentationState(p, "element-hovered")).toBe(false)

    feature.actions.hoverStyleTarget({type: "hoverStyleTarget", hovered: false})

    expect(hasPresentationState(p, "style-target-hovered")).toBe(false)
  })
  it("previews the body as the style target without a selection", () => {
    clearInitialParagraph()
    document.getSelection()?.removeAllRanges()

    feature.actions.hoverStyleTarget({type: "hoverStyleTarget", hovered: true})

    expect(hasPresentationState(document.body, "style-target-hovered")).toBe(true)

    feature.actions.hoverStyleTarget({type: "hoverStyleTarget", hovered: false})

    expect(hasPresentationState(document.body, "style-target-hovered")).toBe(false)
  })
  it("promotes a table descendant hover preview to the table", () => {
    document.body.innerHTML = "<table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>"
    const table = document.querySelector("table")!
    const paragraph = document.querySelector("p")!

    feature.actions.hoverNode({type: "hoverNode", path: [0, 0, 0, 0, 0]})

    expect(hasPresentationState(table, "element-hovered")).toBe(true)
    expect(hasPresentationState(paragraph, "element-hovered")).toBe(false)
  })
  it("keeps an active empty-cell text position separate from the table hover", () => {
    document.body.innerHTML = "<table><tbody><tr><td></td></tr></tbody></table>"
    const table = document.querySelector("table")!
    const cell = document.querySelector("td")!
    $.move(cell, 0)
    feature.processSelection()

    feature.actions.hoverNode({type: "hoverNode", path: [0, 0, 0, 0]})

    expect(hasPresentationState(cell, "empty-selected")).toBe(true)
    expect(hasPresentationState(cell, "element-hovered")).toBe(false)
    expect(hasPresentationState(table, "element-hovered")).toBe(true)
  })
  it("clears a document hover without leaving a body marker", () => {
    feature.actions.hoverNode({type: "hoverNode", path: []})
    expect(hasPresentationState(document.body, "element-hovered")).toBe(true)
    expect(feature.hoverCaret?.getRootNode()).toBe(document.body.shadowRoot)

    feature.actions.hoverNode({type: "hoverNode", path: null})

    expect(hasPresentationState(document.body, "element-hovered")).toBe(false)
  })
  it("adds the dotted hover outline to an already selected element", () => {
    const p = el("p", "hello")
    $.selectElement(p)
    feature.processSelection()

    feature.actions.hoverNode({type: "hoverNode", path: [0]})

    expect(hasPresentationState(p, "element-selected")).toBe(true)
    expect(hasPresentationState(p, "element-hovered")).toBe(true)
  })
  it("keeps a breadcrumb hover preview when its element becomes selected", () => {
    const p = el("p", "hello")
    feature.actions.hoverNode({type: "hoverNode", path: [0]})
    expect(hasPresentationState(p, "element-hovered")).toBe(true)

    $.selectElement(p)
    feature.processSelection()

    expect(hasPresentationState(p, "element-selected")).toBe(true)
    expect(hasPresentationState(p, "element-hovered")).toBe(true)
  })

  it("selects an element from a BODY-relative breadcrumb path", () => {
    document.body.innerHTML = "<div><p>hello</p></div>"
    const paragraph = document.querySelector("p")!

    feature.actions.selectNode({type: "selectNode", path: [0, 0]})

    expect($.selectedElement).toBe(paragraph)
  })
  it("selects the live element represented by a toolbox heading and ignores stale paths", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const paragraph = document.querySelector("p")!
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    const selectionTypes = [{localName: "blockquote", namespaceURI: "http://www.w3.org/1999/xhtml", path: [0]}]
    feature.actions.selectElementTypes({type: "selectElementTypes", selectionTypes})
    expect(feature.selectedSectionElement).toBe(document.querySelector("blockquote"))
    feature.actions.selectElementTypes({type: "selectElementTypes", selectionTypes: [{...selectionTypes[0], path: [99]}]})
    expect(feature.selectedSectionElement).toBe(document.querySelector("blockquote"))
  })
  it("uses the shared node caret for the document breadcrumb", () => {
    el("p", "hello")

    feature.actions.selectNode({type: "selectNode", path: []})

    expect($.selectedElement).toBe(document.body)
    expect(hasPresentationState(document.body, "element-selected")).toBe(true)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-node")
  })
  it("addresses document-level attributes on the HTML element", () => {
    document.documentElement.setAttribute("lang", "de")
    try {
      feature.actions.selectNode({type: "selectNode", path: []})
      const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

      editor.postSelectionPath()

      const message = postMessage.mock.lastCall?.[0] as {detail: {element?: unknown}}
      expect(message.detail.element).toEqual(expect.objectContaining({
        path: null,
        localName: "html",
        name: "Document",
        attributes: expect.objectContaining({lang: "de"}),
      }))
      editor.features.manipulation.actions.setElementAttribute({
        ...elementAttributeState(document.documentElement, null),
        type: "setElementAttribute",
        path: null,
        localName: "html",
        namespaceURI: "http://www.w3.org/1999/xhtml",
        name: "dir",
        value: "rtl",
      })
      expect(document.documentElement).toHaveAttribute("dir", "rtl")
    }
    finally {
      document.documentElement.removeAttribute("lang")
      document.documentElement.removeAttribute("dir")
    }
  })
  it("treats a template as the document editing root", () => {
    document.body.innerHTML = '<demo-widget role="document"></demo-widget>'
    const template = document.body.firstElementChild!

    $.selectDocumentStart()
    feature.processSelection()

    expect($.anchor).toBe(template)
    expect(hasPresentationState(template, "empty-selected")).toBe(true)
    expect(hasPresentationState(template, "empty-root-selected")).toBe(true)
    expect(feature.emptyDocumentCaret).toBeInTheDocument()
  })
  it("marks only BODY and document roots as empty roots, and clears the mark when the caret leaves", () => {
    document.body.innerHTML = '<p>one</p><p></p><demo-widget role="document"></demo-widget>'
    const [paragraph, empty, root] = Array.from(document.body.children)

    $.move(empty, 0)
    feature.processSelection()
    expect(hasPresentationState(empty, "empty-selected")).toBe(true)
    expect(hasPresentationState(empty, "empty-root-selected")).toBe(false)

    $.move(root, 0)
    feature.processSelection()
    expect(hasPresentationState(root, "empty-selected")).toBe(true)
    expect(hasPresentationState(root, "empty-root-selected")).toBe(true)
    // Retained while the caret stays in the same empty root.
    feature.processSelection()
    expect(hasPresentationState(root, "empty-root-selected")).toBe(true)

    $.move(paragraph.firstChild!, 1)
    feature.processSelection()
    expect(hasPresentationState(root, "empty-selected")).toBe(false)
    expect(hasPresentationState(root, "empty-root-selected")).toBe(false)
    expect(empty.outerHTML).toBe("<p></p>")
    expect(root.outerHTML).toBe('<demo-widget role="document"></demo-widget>')
  })
  it("does not reinterpret a list template as an empty authored list", () => {
    document.body.innerHTML = '<ul is="list-widget" role="document"></ul>'
    const template = document.body.firstElementChild!

    $.selectDocumentStart()
    feature.processSelection()

    expect(hasPresentationState(template, "empty-selected")).toBe(true)
    expect(editor.features.list.isVirtualSelection).toBe(false)
    expect(feature.emptyDocumentCaret).toBeInTheDocument()
  })
  it("resolves a stale mark breadcrumb path to its containing block", () => {
    document.body.innerHTML = "<p><b>hello</b></p>"
    const paragraph = document.querySelector("p")!

    feature.actions.selectNode({type: "selectNode", path: [0, 0]})

    expect($.selectedElement).toBe(paragraph)
  })
})

describe("scrolling selections into view", () => {
  const options = {behavior: "smooth", block: "nearest", inline: "nearest"} as const

  it("retains SVG capture when revealing the same range and releases it for changed endpoints", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    feature.captureElement(graphic)
    feature.revealSelection()
    expect(feature.captureSelectedElement).toBe(graphic)

    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside"
    document.body.append(paragraph)
    $.move(paragraph.firstChild!, 2)
    feature.revealSelection()
    expect(feature.captureSelectedElement).toBeNull()
    expect($.anchor).toBe(paragraph.firstChild)

    feature.captureElement(graphic)
    const replacement = graphic.cloneNode(true) as SVGSVGElement
    graphic.replaceWith(replacement)
    $.selectElement(replacement, false)
    feature.revealSelection()
    expect(feature.captureSelectedElement).toBeNull()
    expect($.selectedElement).toBe(replacement)
  })

  function setDimension(element: Element, name: string, value: number) {
    Object.defineProperty(element, name, {configurable: true, value})
  }

  function setCaretRect(rect: DOMRect) {
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(rect)
  }

  it("explicitly reveals an unchanged caret again after manual scrolling", () => {
    const paragraph = el("p", "hello")
    setCaretRect(new DOMRect(10, window.innerHeight + 40, 0, 20))
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    try {
      $.move(paragraph.firstChild!, 2)
      feature.processSelection()
      feature.processSelection()
      expect(scroll).toHaveBeenCalledOnce()
      feature.revealSelection()
      expect(scroll).toHaveBeenCalledTimes(2)
    }
    finally { vi.restoreAllMocks() }
  })

  it.each(["ul", "p", "canvas-widget"])("does not reveal the selected canvas %s when middle-click wraps", tag => {
    document.body.className = "ww-canvas"
    const item = el(tag)
    item.innerHTML = tag === "ul" ? '<li>First<!--keep--></li><li>Second</li>' : 'Text<!--keep--><em>content</em>'
    item.style.cssText = "position:absolute;left:160px;top:100px;width:320px"
    const children = Array.from(item.childNodes), style = item.style.cssText
    const reveal = vi.spyOn(editor.features.canvas, "reveal").mockImplementation(() => {})
    try {
      for(let i = 0; i < 3; i++) {
        middleClick(item)
        expect($.selectedElement).toBe(item)
        reveal.mockClear()
        middleClick(item)
        expect($.selectedElement).toBe(item)
        feature.processSelection(undefined, {scrollIntoView: false})
        expect(reveal).not.toHaveBeenCalled()
        expect(item.style.cssText).toBe(style)
        expect(Array.from(item.childNodes)).toEqual(children)
        expect(item.className).not.toContain("◆element-selected")
      }
    }
    finally { reveal.mockRestore() }
  })

  it("still reveals a real canvas text caret after a BODY fallback selection", () => {
    document.body.className = "ww-canvas"
    const paragraph = el("p", "Text"), text = paragraph.firstChild!
    const reveal = vi.spyOn(editor.features.canvas, "reveal").mockImplementation(() => {})
    const caret = vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(-100, -100, 0, 20))
    try {
      $.selectRange(document.body, 0)
      feature.processSelection()
      expect(reveal).not.toHaveBeenCalled()
      $.selectRange(text, 2)
      feature.processSelection()
      expect(reveal).toHaveBeenCalledOnce()
      expect(reveal).toHaveBeenCalledWith(expect.objectContaining({left: -100, right: -99}))
    }
    finally { reveal.mockRestore(); caret.mockRestore() }
  })

  it("scrolls nested containers from the caret outward and reveals its predicted rect", () => {
    document.body.innerHTML = '<blockquote class="outer"><blockquote class="inner"><p>text</p></blockquote></blockquote>'
    const outer = document.querySelector<HTMLElement>(".outer")!
    const inner = document.querySelector<HTMLElement>(".inner")!
    const text = document.querySelector("p")!.firstChild!
    const windowHeight = Object.getOwnPropertyDescriptor(window, "innerHeight")
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    const innerScroll = vi.spyOn(inner, "scrollBy").mockImplementation(() => {})
    const outerScroll = vi.spyOn(outer, "scrollBy").mockImplementation(() => {})
    Object.defineProperty(window, "innerHeight", {configurable: true, value: 100})
    outer.style.overflow = "auto"
    inner.style.overflow = "auto"
    setDimension(outer, "clientWidth", 80)
    setDimension(outer, "clientHeight", 80)
    setDimension(outer, "scrollWidth", 200)
    setDimension(outer, "scrollHeight", 200)
    setDimension(outer, "clientLeft", 0)
    setDimension(outer, "clientTop", 0)
    setDimension(inner, "clientWidth", 50)
    setDimension(inner, "clientHeight", 50)
    setDimension(inner, "scrollWidth", 200)
    setDimension(inner, "scrollHeight", 200)
    setDimension(inner, "clientLeft", 0)
    setDimension(inner, "clientTop", 0)
    vi.spyOn(outer, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 50, 80, 80))
    vi.spyOn(inner, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 50, 50))
    setCaretRect(new DOMRect(180, 180, 0, 20))
    try {
      $.move(text, 2)
      feature.processSelection()

      expect(innerScroll).toHaveBeenCalledExactlyOnceWith({left: 31, top: 70, behavior: "smooth"})
      expect(outerScroll).toHaveBeenCalledExactlyOnceWith({left: 20, top: 20, behavior: "smooth"})
      // The viewport reveal uses the caret rect after both container scrolls.
      expect(windowScroll).toHaveBeenCalledExactlyOnceWith({left: 0, top: 30, behavior: "smooth"})
      expect(document.getSelection()?.focusNode).toBe(text)
      expect(document.getSelection()?.focusOffset).toBe(2)
    }
    finally {
      if(windowHeight) Object.defineProperty(window, "innerHeight", windowHeight)
      else Reflect.deleteProperty(window, "innerHeight")
      vi.restoreAllMocks()
    }
  })

  it("clamps scroll deltas to each container's remaining range", () => {
    document.body.innerHTML = '<blockquote class="scroller"><p>text</p></blockquote>'
    const scroller = document.querySelector<HTMLElement>(".scroller")!
    const text = document.querySelector("p")!.firstChild!
    const scroll = vi.spyOn(scroller, "scrollBy").mockImplementation(() => {})
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    scroller.style.overflow = "auto"
    setDimension(scroller, "clientWidth", 100)
    setDimension(scroller, "clientHeight", 100)
    setDimension(scroller, "scrollWidth", 200)
    setDimension(scroller, "scrollHeight", 200)
    setDimension(scroller, "scrollLeft", 95)
    setDimension(scroller, "scrollTop", 0)
    setDimension(scroller, "clientLeft", 0)
    setDimension(scroller, "clientTop", 0)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    setCaretRect(new DOMRect(200, 40, 0, 20))
    try {
      $.move(text, 1)
      feature.processSelection()

      // Horizontal movement would be 101px and is limited to the final 5px.
      expect(scroll).toHaveBeenCalledExactlyOnceWith({left: 5, top: 0, behavior: "smooth"})
      expect(windowScroll).not.toHaveBeenCalled()
    }
    finally { vi.restoreAllMocks() }
  })

  it.each([
    {scrollLeft: -20, caretLeft: -50, expectedLeft: -50, windowLeft: null, edge: "left"},
    {scrollLeft: -90, caretLeft: -50, expectedLeft: -10, windowLeft: -40, edge: "left limit"},
    {scrollLeft: -20, caretLeft: 150, expectedLeft: 20, windowLeft: null, edge: "right limit"},
  ])("uses RTL scrollLeft bounds at the $edge", ({scrollLeft, caretLeft, expectedLeft, windowLeft}) => {
    document.body.innerHTML = '<blockquote class="scroller" dir="rtl"><p>text</p></blockquote>'
    const scroller = document.querySelector<HTMLElement>(".scroller")!
    const text = document.querySelector("p")!.firstChild!
    const scroll = vi.spyOn(scroller, "scrollBy").mockImplementation(() => {})
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    scroller.style.cssText = "direction: rtl; overflow: auto"
    setDimension(scroller, "clientWidth", 100)
    setDimension(scroller, "clientHeight", 100)
    setDimension(scroller, "scrollWidth", 200)
    setDimension(scroller, "scrollHeight", 100)
    setDimension(scroller, "scrollLeft", scrollLeft)
    setDimension(scroller, "scrollTop", 0)
    setDimension(scroller, "clientLeft", 0)
    setDimension(scroller, "clientTop", 0)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    setCaretRect(new DOMRect(caretLeft, 40, 0, 20))
    try {
      $.move(text, 1)
      feature.processSelection()

      expect(scroll).toHaveBeenCalledExactlyOnceWith({left: expectedLeft, top: 0, behavior: "smooth"})
      if(windowLeft === null) expect(windowScroll).not.toHaveBeenCalled()
      else expect(windowScroll).toHaveBeenCalledExactlyOnceWith({left: windowLeft, top: 0, behavior: "smooth"})
    }
    finally { vi.restoreAllMocks() }
  })

  it("scrolls an oversized caret rect by the nearer edge", () => {
    document.body.innerHTML = '<blockquote class="scroller"><p>text</p></blockquote>'
    const scroller = document.querySelector<HTMLElement>(".scroller")!
    const text = document.querySelector("p")!.firstChild!
    const scroll = vi.spyOn(scroller, "scrollBy").mockImplementation(() => {})
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    scroller.style.overflow = "auto"
    setDimension(scroller, "clientWidth", 100)
    setDimension(scroller, "clientHeight", 100)
    setDimension(scroller, "scrollWidth", 300)
    setDimension(scroller, "scrollHeight", 100)
    setDimension(scroller, "scrollLeft", 100)
    setDimension(scroller, "scrollTop", 0)
    setDimension(scroller, "clientLeft", 0)
    setDimension(scroller, "clientTop", 0)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    // The range spans from 40px left of the viewport to 10px past its right edge.
    setCaretRect(new DOMRect(-40, 40, 150, 20))
    try {
      $.move(text, 1)
      feature.processSelection()

      expect(scroll).toHaveBeenCalledExactlyOnceWith({left: 10, top: 0, behavior: "smooth"})
      expect(windowScroll).toHaveBeenCalledExactlyOnceWith({left: -50, top: 0, behavior: "smooth"})
    }
    finally { vi.restoreAllMocks() }
  })

  it("chooses the leading edge when an oversized caret is equally far from both edges", () => {
    document.body.innerHTML = '<blockquote class="scroller"><p>text</p></blockquote>'
    const scroller = document.querySelector<HTMLElement>(".scroller")!
    const text = document.querySelector("p")!.firstChild!
    const scroll = vi.spyOn(scroller, "scrollBy").mockImplementation(() => {})
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    scroller.style.overflow = "auto"
    setDimension(scroller, "clientWidth", 100)
    setDimension(scroller, "clientHeight", 100)
    setDimension(scroller, "scrollWidth", 300)
    setDimension(scroller, "scrollHeight", 100)
    setDimension(scroller, "scrollLeft", 100)
    setDimension(scroller, "scrollTop", 0)
    setDimension(scroller, "clientLeft", 0)
    setDimension(scroller, "clientTop", 0)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    setCaretRect(new DOMRect(-50, 40, 150, 20))
    try {
      $.move(text, 1)
      feature.processSelection()

      expect(scroll).toHaveBeenCalledExactlyOnceWith({left: -50, top: 0, behavior: "smooth"})
      expect(windowScroll).not.toHaveBeenCalled()
      expect(document.getSelection()?.focusNode).toBe(text)
      expect(document.body.textContent).toBe("text")
    }
    finally { vi.restoreAllMocks() }
  })

  it.each([
    {scrollTop: 10, caretTop: -50, expectedTop: -10, edge: "top limit"},
    {scrollTop: 95, caretTop: 350, expectedTop: 5, edge: "bottom limit"},
  ])("clamps vertical scrolling at the $edge", ({scrollTop, caretTop, expectedTop}) => {
    document.body.innerHTML = '<blockquote class="scroller"><p>text</p></blockquote>'
    const scroller = document.querySelector<HTMLElement>(".scroller")!
    const text = document.querySelector("p")!.firstChild!
    const scroll = vi.spyOn(scroller, "scrollBy").mockImplementation(() => {})
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    const oldHeight = Object.getOwnPropertyDescriptor(window, "innerHeight")
    Object.defineProperty(window, "innerHeight", {configurable: true, value: 500})
    scroller.style.overflow = "auto"
    setDimension(scroller, "clientWidth", 100)
    setDimension(scroller, "clientHeight", 100)
    setDimension(scroller, "scrollWidth", 100)
    setDimension(scroller, "scrollHeight", 200)
    setDimension(scroller, "scrollLeft", 0)
    setDimension(scroller, "scrollTop", scrollTop)
    setDimension(scroller, "clientLeft", 0)
    setDimension(scroller, "clientTop", 0)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    setCaretRect(new DOMRect(20, caretTop, 0, 20))
    try {
      $.move(text, 1)
      feature.processSelection()

      expect(scroll).toHaveBeenCalledExactlyOnceWith({left: 0, top: expectedTop, behavior: "smooth"})
      if(expectedTop < 0) expect(windowScroll).toHaveBeenCalledExactlyOnceWith({left: 0, top: -60, behavior: "smooth"})
      else expect(windowScroll).not.toHaveBeenCalled()
      expect(document.getSelection()?.focusNode).toBe(text)
    }
    finally {
      if(oldHeight) Object.defineProperty(window, "innerHeight", oldHeight)
      else Reflect.deleteProperty(window, "innerHeight")
      vi.restoreAllMocks()
    }
  })

  it.each(["visible", "clip"] as const)("skips a horizontally overflowing ancestor with overflowX %s", overflowX => {
    document.body.innerHTML = '<blockquote class="scroller"><p>text</p></blockquote>'
    const scroller = document.querySelector<HTMLElement>(".scroller")!
    const text = document.querySelector("p")!.firstChild!
    const scroll = vi.spyOn(scroller, "scrollBy").mockImplementation(() => {})
    const windowScroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    const oldWidth = Object.getOwnPropertyDescriptor(window, "innerWidth")
    Object.defineProperty(window, "innerWidth", {configurable: true, value: 100})
    scroller.style.overflowX = overflowX
    setDimension(scroller, "clientWidth", 100)
    setDimension(scroller, "clientHeight", 100)
    setDimension(scroller, "scrollWidth", 300)
    setDimension(scroller, "scrollHeight", 100)
    setDimension(scroller, "clientLeft", 0)
    setDimension(scroller, "clientTop", 0)
    vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    setCaretRect(new DOMRect(150, 40, 0, 20))
    try {
      $.move(text, 1)
      feature.processSelection()

      expect(scroll).not.toHaveBeenCalled()
      expect(windowScroll).toHaveBeenCalledExactlyOnceWith({left: 51, top: 0, behavior: "smooth"})
      expect(document.getSelection()?.focusNode).toBe(text)
      expect(document.body.textContent).toBe("text")
    }
    finally {
      if(oldWidth) Object.defineProperty(window, "innerWidth", oldWidth)
      else Reflect.deleteProperty(window, "innerWidth")
      vi.restoreAllMocks()
    }
  })

  it.each([16, 24])("leaves 1.25rem above and below the caret with a %spx root font", fontSize => {
    const paragraph = el("p", "text")
    const previousStyle = document.documentElement.getAttribute("style")
    document.documentElement.style.fontSize = `${fontSize}px`
    const rect = vi.spyOn(Range.prototype, "getBoundingClientRect")
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    try {
      rect.mockReturnValue(new DOMRect(10, window.innerHeight - 20, 0, 20))
      $.move(paragraph.firstChild!, 1)
      feature.processSelection()
      expect(scrollBy).toHaveBeenLastCalledWith({left: 0, top: 1.25 * fontSize, behavior: "smooth"})
      rect.mockReturnValue(new DOMRect(10, 0, 0, 20))
      $.move(paragraph.firstChild!, 2)
      feature.processSelection()
      expect(scrollBy).toHaveBeenLastCalledWith({left: 0, top: -1.25 * fontSize, behavior: "smooth"})
    }
    finally {
      if(previousStyle === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", previousStyle)
      rect.mockRestore()
      scrollBy.mockRestore()
    }
  })

  it.each([false, true])("reveals the final caret after Enter (line break: %s)", shiftKey => {
    const paragraph = el("p", "last paragraph")
    $.move(paragraph.firstChild!, paragraph.textContent!.length)
    feature.processSelection()
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, window.innerHeight + 40, 0, 20))
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    try {
      paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey, bubbles: true, cancelable: true}))
      expect(shiftKey ? paragraph.querySelector("br") : paragraph.nextElementSibling).toBeTruthy()
      frames.splice(0).forEach(callback => callback(0))
      expect(scrollBy).toHaveBeenLastCalledWith({left: 0, top: 80, behavior: "smooth"})
    }
    finally { vi.restoreAllMocks() }
  })

  it("rechecks unchanged caret endpoints after native input, but not passive refreshes", () => {
    const paragraph = el("p", "text")
    $.move(paragraph.firstChild!, 2)
    feature.processSelection()
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(10, window.innerHeight + 40, 0, 20))
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    try {
      document.dispatchEvent(new Event("selectionchange"))
      feature.processSelection()
      expect(scrollBy).not.toHaveBeenCalled()
      paragraph.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", bubbles: true}))
      paragraph.dispatchEvent(new InputEvent("input", {inputType: "insertText", bubbles: true}))
      expect(frames).toHaveLength(1)
      frames.splice(0).forEach(callback => callback(0))
      expect(scrollBy).toHaveBeenCalledExactlyOnceWith({left: 0, top: 80, behavior: "smooth"})
    }
    finally { vi.restoreAllMocks() }
  })

  it("cancels a pending caret reveal when disabled", () => {
    const paragraph = el("p", "text")
    const request = vi.spyOn(window, "requestAnimationFrame").mockReturnValue(123)
    const cancel = vi.spyOn(window, "cancelAnimationFrame")
    try {
      paragraph.dispatchEvent(new InputEvent("input", {bubbles: true}))
      feature.disable()
      expect(cancel).toHaveBeenCalledWith(123)
    }
    finally {
      request.mockRestore()
      cancel.mockRestore()
    }
  })

  it("reveals selections instantly while UI motion is disabled and restores smooth scrolling", () => {
    document.body.innerHTML = "<p>first</p><p>second</p>"
    // Happy DOM does not expose inherited custom properties in computed styles.
    const style = document.createElement("style")
    style.textContent = "p { --ww-ui-transition: none; }"
    document.head.append(style)
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    try {
      feature.actions.selectNode({type: "selectNode", path: [0]})
      expect(scrollIntoView).toHaveBeenLastCalledWith({...options, behavior: "instant"})
      style.remove()
      feature.actions.selectNode({type: "selectNode", path: [1]})
      expect(scrollIntoView).toHaveBeenLastCalledWith(options)
    }
    finally {
      style.remove()
      scrollIntoView.mockRestore()
    }
  })

  it("reveals an element only when the selected element changes", () => {
    document.body.innerHTML = "<p>first</p><p>second</p>"
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    try {
      feature.actions.selectNode({type: "selectNode", path: [0]})
      expect(scrollIntoView).toHaveBeenCalledOnce()
      feature.processSelection()
      document.dispatchEvent(new Event("selectionchange"))
      feature.actions.selectNode({type: "selectNode", path: [0]})
      expect(scrollIntoView).toHaveBeenCalledOnce()
      feature.actions.selectNode({type: "selectNode", path: [1]})
      expect(scrollIntoView).toHaveBeenCalledTimes(2)
      expect(scrollIntoView.mock.instances.at(-1)).toBe(document.body.children[1])
    }
    finally { scrollIntoView.mockRestore() }
  })

  it.each(["open", "closed"] as const)("does not scroll an already selected widget on capture, %s shadow focus, or input", mode => {
    const widget = el("interactive-widget")
    const input = document.createElement("input")
    widget.attachShadow({mode}).append(input)
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    try {
      $.selectElement(widget)
      feature.processSelection()
      expect(scrollIntoView).toHaveBeenCalledOnce()
      pointerClick(input, new MouseEvent("pointerdown", {bubbles: true, composed: true}))
      input.focus({preventScroll: true})
      document.getSelection()!.collapse(document.body, 0)
      for(const type of ["keydown", "input", "change"]) input.dispatchEvent(new Event(type, {bubbles: true, composed: true}))
      feature.processSelection()
      expect(feature.captureSelectedWidget).toBe(widget)
      expect(scrollIntoView).toHaveBeenCalledOnce()
    }
    finally { scrollIntoView.mockRestore() }
  })

  it("does not let passive native selection changes trigger or re-arm widget scrolling", () => {
    const widget = el("interactive-widget")
    const control = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(control)
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    try {
      $.selectElement(widget)
      feature.processSelection()
      expect(scrollIntoView).toHaveBeenCalledOnce()
      scrollBy.mockClear()
      document.getSelection()!.collapse(document.body, 0)
      document.dispatchEvent(new Event("selectionchange"))
      pointerClick(control, new MouseEvent("pointerdown", {bubbles: true, composed: true}))
      expect(feature.captureSelectedWidget).toBe(widget)
      expect(scrollIntoView).toHaveBeenCalledOnce()
      expect(scrollBy).not.toHaveBeenCalled()
    }
    finally {
      scrollIntoView.mockRestore()
      scrollBy.mockRestore()
    }
  })

  it("reveals a changed caret but does not reveal refreshes or mutations before that caret", () => {
    const paragraph = el("p", "hello")
    const text = paragraph.firstChild as Text
    const nativeRect = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect")
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true, value: () => new DOMRect(10, window.innerHeight + 40, 0, 20),
    })
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    try {
      $.move(text, 2)
      feature.processSelection()
      expect(scrollBy).toHaveBeenCalledOnce()
      feature.processSelection()
      expect(scrollBy).toHaveBeenCalledOnce()
      text.insertData(0, "prefix")
      feature.processSelection()
      expect(scrollBy).toHaveBeenCalledOnce()
      $.move(text, 1)
      feature.processSelection()
      expect(scrollBy).toHaveBeenCalledTimes(2)
    }
    finally {
      if(nativeRect) Object.defineProperty(Range.prototype, "getBoundingClientRect", nativeRect)
      else Reflect.deleteProperty(Range.prototype, "getBoundingClientRect")
      scrollBy.mockRestore()
    }
  })

  it("smoothly reveals ordinary, capture, section, and cell element selections", () => {
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    try {
      const paragraph = el("p", "selected")
      $.selectElement(paragraph)
      feature.processSelection()
      expect(scrollIntoView).toHaveBeenLastCalledWith(options)
      expect(scrollIntoView.mock.instances.at(-1)).toBe(paragraph)

      document.body.innerHTML = "<interactive-widget></interactive-widget>"
      const widget = document.querySelector("interactive-widget")!
      feature.captureElement(widget)
      expect(scrollIntoView).toHaveBeenLastCalledWith(options)
      expect(scrollIntoView.mock.instances.at(-1)).toBe(widget)

      document.body.innerHTML = "<blockquote><p>inside</p></blockquote>"
      const quote = document.querySelector("blockquote")!
      feature.actions.selectSection({type: "selectSection", path: [0]})
      expect(scrollIntoView).toHaveBeenLastCalledWith(options)
      expect(scrollIntoView.mock.instances.at(-1)).toBe(quote)

      feature.clearSelectedSection()
      document.body.innerHTML = "<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>"
      const cells = Array.from(document.querySelectorAll<HTMLTableCellElement>("td"))
      editor.features.table.selectCells(cells[0], cells[1])
      expect(scrollIntoView).toHaveBeenLastCalledWith(options)
      expect(scrollIntoView.mock.instances.at(-1)).toBe(cells[1])
    }
    finally {
      scrollIntoView.mockRestore()
      editor.features.table.clearCellSelection(false)
    }
  })

  it("respects disabled UI motion when revealing a text caret", () => {
    const paragraph = el("p", "text")
    const rect = vi.spyOn(Range.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(10, window.innerHeight + 40, 0, 20))
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    paragraph.style.setProperty("--ww-ui-transition", "none")
    try {
      $.move(paragraph.firstChild!, 1)
      feature.processSelection()
      expect(scrollBy).toHaveBeenLastCalledWith({left: 0, top: 80, behavior: "instant"})
      paragraph.style.removeProperty("--ww-ui-transition")
      $.move(paragraph.firstChild!, 2)
      feature.processSelection()
      expect(scrollBy).toHaveBeenLastCalledWith({left: 0, top: 80, behavior: "smooth"})
    }
    finally { rect.mockRestore(); scrollBy.mockRestore() }
  })

  it("reveals the focus caret for text, empty, gap, and virtual-list selections", () => {
    const nativeRect = Range.prototype.getBoundingClientRect
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(10, window.innerHeight + 40, 0, 20),
    })
    const expectMinimalScroll = (select: () => void, behavior = "smooth") => {
      scrollBy.mockClear()
      select()
      feature.processSelection()
      expect(scrollBy).toHaveBeenCalledOnce()
      expect(scrollBy).toHaveBeenCalledWith({left: 0, top: 80, behavior})
    }

    try {
      document.body.innerHTML = "<p>text</p>"
      const text = document.querySelector("p")!.firstChild!
      expectMinimalScroll(() => $.selectRange(text, 0, text, 2))

      document.body.innerHTML = "<p></p>"
      expectMinimalScroll(() => $.move(document.querySelector("p")!, 0))

      document.body.innerHTML = "<p>a</p><p>b</p>"
      expectMinimalScroll(() => $.selectGap(document.querySelector("p")!, "after"))

      document.body.innerHTML = "<ul></ul>"
      expectMinimalScroll(() => $.move(document.querySelector("ul")!, 0))
    }
    finally {
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {configurable: true, value: nativeRect})
      scrollBy.mockRestore()
    }
  })
})

describe("disable()", () => {
  it("removes authored selection markers before stopping listeners", () => {
    const paragraph = el("p", "selected")
    $.selectElement(paragraph)
    feature.processSelection()
    expect(hasPresentationState(paragraph, "element-selected")).toBe(true)

    feature.disable()
    expect(hasPresentationState(paragraph, "element-selected")).toBe(false)
    expect(paragraph).not.toHaveClass("◆")
    feature.enable()
  })
})

describe("gapAnchor", () => {
  it("returns the gap-marked element, not the caret", () => {
    const p1 = el("p", "a"); el("p", "b")
    $.selectGap(p1)
    feature.processSelection()
    expect(SelectionFeature.gapAnchor).toBe(p1)
  })
  it("is null without a gap selection", () => {
    const p = el("p", "hello")
    $.selectElement(p)
    feature.processSelection()
    expect(SelectionFeature.gapAnchor).toBeNull()
  })
})

describe("enable()", () => {
  it("selects the document start", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 3)
    const fresh = new SelectionFeature(editor)
    fresh.enable()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    fresh.disable()
  })

  it("marks the schema-provided empty paragraph selection", () => {
    const fresh = new SelectionFeature(editor)
    fresh.enable()
    expect(hasPresentationState(document.body.firstElementChild, "empty-selected")).toBe(true)
    expect($.anchor).toBe(document.body.firstElementChild)
    expect(hasPresentationState(document.body, "empty-selected")).toBe(false)
    fresh.disable()
  })
})
