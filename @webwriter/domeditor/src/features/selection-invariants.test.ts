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

describe("selection invariants", () => {
  it.each(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote"])("keeps the start of an empty canvas %s in text mode after Enter", tag => {
    document.body.innerHTML = `<${tag} style="position:absolute;width:240px"></${tag}>`
    document.body.classList.add("ww-canvas")
    const root = document.body.firstElementChild!
    $.move(root)
    root.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    expect(root.innerHTML).toBe("<br><br>")
    const authored = editor.toHTML(true)
    for(const offset of [0, 1, 2]) {
      $.move(root, offset)
      feature.processSelection()
      expect($.anchor).toBe(root)
      expect($.anchorOffset).toBe(offset)
      expect($.isGapSelection).toBe(false)
      expect(hasPresentationState(root, "text-selected")).toBe(true)
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    }
    expect(editor.toHTML(true)).toBe(authored)
  })

  const originalHitTest = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
  const originalElementHitTest = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
  beforeEach(() => {
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, writable: true, value: () => null})
  })
  afterEach(() => {
    document.dispatchEvent(new MouseEvent("pointercancel", {bubbles: true}))
    vi.restoreAllMocks()
    if(originalHitTest) Object.defineProperty(document, "caretPositionFromPoint", originalHitTest)
    else Reflect.deleteProperty(document, "caretPositionFromPoint")
    if(originalElementHitTest) Object.defineProperty(document, "elementsFromPoint", originalElementHitTest)
    else Reflect.deleteProperty(document, "elementsFromPoint")
  })

  function pointer(target: EventTarget, type: string, x: number, y: number, options: MouseEventInit = {}) {
    const event = new MouseEvent(type, {bubbles: true, composed: true, cancelable: true,
      buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0, clientX: x, clientY: y, ...options})
    target.dispatchEvent(event)
    return event
  }

  function hitTest() {
    return vi.spyOn(document, "caretPositionFromPoint").mockImplementation((x, y) => {
      const text = document.querySelector("p")!.firstChild!
      return {offsetNode: text, offset: y < 20 ? 0 : Math.min(5, Math.floor(x / 10))} as unknown as CaretPosition
    })
  }

  function textDocument() {
    document.body.innerHTML = "<p>hello</p><second-widget></second-widget><p>world</p>"
    const paragraph = document.querySelector("p")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 60, 20))
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 60, 20))
    return paragraph
  }

  it("allows a click in the open popup to place a caret in its own flow", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note">toggle</button><span id="note" popover>Popup text</span></span> after</p>'
    const button = document.querySelector("button")!, content = document.querySelector<HTMLElement>("[popover]")!
    const text = content.firstChild!
    $.selectElement(button)
    editor.features.dialog.refresh()
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 60, 120, 35))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: text, offset: 3} as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [content]})
    pointer(content, "pointerdown", 50, 75)
    pointer(content, "pointerup", 50, 75)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(3)
    expect($.flowRoot).toBe(content)
  })

  it.each([["before", "nested"], ["after", "nested"], ["before", "external"], ["after", "external"]] as const)(
    "confines a drag from popup content toward the document %s it (%s)", (direction, structure) => {
    document.body.innerHTML = structure === "nested"
      ? '<p>Before <span class="ww-popup"><button popovertarget="note">toggle</button><span id="note" popover></span></span> after</p>'
      : '<p>Before <span class="ww-popup"><button popovertarget="note">toggle</button></span> after</p><div class="ww-popup-content" id="note" popover></div><p>Later</p>'
    const paragraph = document.body.firstElementChild!, content = document.querySelector<HTMLElement>("[popover]")!
    content.append(Object.assign(document.createElement("p"), {textContent: "First"}),
      Object.assign(document.createElement("p"), {textContent: "Second"}))
    const [first, second] = Array.from(content.querySelectorAll("p"))
    const start = (direction === "before" ? second : first).firstChild!
    const inside = (direction === "before" ? first : second).firstChild!
    const outside = direction === "before" ? paragraph.firstChild!
      : structure === "external" ? document.body.lastElementChild!.firstChild! : paragraph.lastChild!
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 60, 130, 60))
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(25, 65, 120, 20))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(25, 90, 120, 20))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((_x, y) => ({
      offsetNode: y < 60 || y > 120 ? outside : y < 88 ? first.firstChild! : second.firstChild!, offset: 2,
    }) as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true,
      value: (_x: number, y: number) => y < 60 || y > 120 ? [paragraph] : [y < 88 ? first : second, content, paragraph]})
    $.move(start, 2)
    editor.features.dialog.refresh()
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
    const startY = direction === "before" ? 100 : 75
    const insideY = direction === "before" ? 75 : 100
    const outsideY = direction === "before" ? 25 : 150
    const down = pointer(content, "pointerdown", 40, startY, {shiftKey: structure === "external"})
    expect(down.defaultPrevented).toBe(true)
    expect(pointer(content, "mousedown", 40, startY).defaultPrevented).toBe(true)
    pointer(content, "pointermove", 70, insideY)
    expect($.anchor).toBe(start)
    expect($.focus).toBe(inside)
    document.getSelection()!.setBaseAndExtent(start, 2, outside, 2)
    document.dispatchEvent(new Event("selectionchange"))
    expect($.anchor).toBe(start)
    expect($.focus).toBe(inside)
    for(const y of [outsideY, startY, direction === "before" ? 150 : 25, insideY]) {
      pointer(document.body, "pointermove", 70, y)
      expect($.anchor).toBe(start)
      expect(content.contains($.focus)).toBe(true)
      editor.features.dialog.refresh()
      expect(hasPresentationState(content, "popup-visible")).toBe(true)
    }
    pointer(document.body, "pointerup", 70, outsideY)
    editor.features.dialog.refresh()
    expect(content.contains($.focus)).toBe(true)
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it.each([["before", 18, 0], ["after", 46, 1]] as const)("clicks the paragraph gap %s an external popup", (placement, y, offset) => {
    const popup = '<span class="ww-popup"><button popovertarget="note">toggle</button></span>'
    document.body.innerHTML = `<p>${placement === "before" ? `${popup} after` : `Before ${popup}`}</p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>`
    const paragraph = document.querySelector("p")!, toggle = document.querySelector("button")!, content = document.querySelector<HTMLElement>(".ww-popup-content")!
    const popupText = content.querySelector("p")!.firstChild!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 20, 240, 25))
    vi.spyOn(toggle, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 22, 60, 20))
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 48, 140, 40))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: popupText, offset: 1} as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [content, paragraph]})
    pointer(content, "pointerdown", 110, y)
    pointer(content, "pointerup", 110, y)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(offset)
    expect($.isGapSelection).toBe(true)
    expect(hasPresentationState(paragraph, `gap-${placement}-selected`)).toBe(true)
    if(placement === "after") {
      pointer(content, "pointerdown", 110, 60)
      pointer(content, "pointerup", 110, 60)
      expect($.anchor).toBe(popupText)
      expect($.flowRoot).toBe(content)
    }
  })

  it.each(["neighbor text", "body"])("clicks the gap below a popup paragraph when native hit testing returns %s", nativeTarget => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note">toggle</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>'
    const paragraph = document.querySelector("p")!, toggle = document.querySelector("button")!, content = document.querySelector<HTMLElement>(".ww-popup-content")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 20, 240, 25))
    vi.spyOn(toggle, "getBoundingClientRect").mockReturnValue(new DOMRect(140, 22, 60, 20))
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(140, 48, 140, 40))
    const node = nativeTarget === "body" ? document.body : paragraph.firstChild!
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: node, offset: nativeTarget === "body" ? 1 : 7, getClientRect: () => new DOMRect()} as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    $.move(toggle.firstChild!, 2)
    editor.features.dialog.refresh()
    pointer(document.body, "pointerdown", 500, 200)
    pointer(document.body, "pointerup", 500, 200)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
    expect($.isGapSelection).toBe(true)
    expect(hasPresentationState(paragraph, "gap-after-selected")).toBe(true)
    expect(hasPresentationState(content, "popup-visible")).toBe(false)
  })

  it.each([["direct", "ltr"], ["nested", "ltr"], ["direct", "rtl"]] as const)("clicks before and after a popup-only paragraph (%s, %s)", (structure, direction) => {
    const popup = '<span class="ww-popup"><button popovertarget="note">toggle</button><span id="note" popover>Popup text</span></span>'
    document.body.innerHTML = `<p> <!-- keep -->${structure === "nested" ? `<em>${popup}</em>` : popup} </p><p>Other</p>`
    const paragraph = document.querySelector("p")!, toggle = paragraph.querySelector("button")!, content = paragraph.querySelector<HTMLElement>("[popover]")!
    paragraph.style.direction = direction
    const toggleText = toggle.firstChild!, popupText = content.firstChild!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 15, 240, 30))
    vi.spyOn(toggle, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20, 80, 20))
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 45, 120, 40))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation(x => ({offsetNode: x < 100 ? toggleText : popupText, offset: 1}) as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [paragraph]})
    const start = direction === "rtl" ? paragraph.childNodes.length : 0
    const end = direction === "rtl" ? 0 : paragraph.childNodes.length
    for(const [x, y, offset] of [[90, 30, start], [190, 30, end], [110, 17, start], [170, 43, end]] as const) {
      const down = pointer(paragraph, "pointerdown", x, y)
      pointer(paragraph, "pointerup", x, y)
      expect(down.defaultPrevented).toBe(true)
      expect($.anchor).toBe(paragraph)
      expect($.anchorOffset).toBe(offset)
      expect($.isTextSelection).toBe(true)
      expect($.isGapSelection).toBe(false)
      const left = x < 140
      expect(hasPresentationState(toggle.closest(".ww-popup"), `popup-caret-outside-${left ? "left" : "right"}`)).toBe(true)
      editor.features.dialog.refresh()
      expect(hasPresentationState(content, "popup-visible")).toBe(false)
    }
    $.selectElement(toggle)
    editor.features.dialog.refresh()
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [content, paragraph]})
    const popupPoint = $.pointFromCoords(190, 55, content, editor.schema)
    expect(popupPoint?.node === popupText).toBe(true)
    expect(popupPoint?.offset).toBe(1)
    pointer(content, "pointerdown", 190, 55)
    pointer(content, "pointerup", 190, 55)
    expect($.anchor === popupText).toBe(true)
    expect($.flowRoot).toBe(content)
  })

  it("keeps a drag started in document text out of an overlapping popup", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note">toggle</button><span id="note" popover>Popup text</span></span> after</p>'
    const paragraph = document.querySelector("p")!, wrapper = document.querySelector<HTMLElement>(".ww-popup")!
    const content = wrapper.querySelector<HTMLElement>("[popover]")!, before = paragraph.firstChild!, popupText = content.firstChild!
    $.move(before, 1)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 220, 25))
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 20, 65, 25))
    vi.spyOn(content, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 35, 130, 40))
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 55, 25))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation(x => ({offsetNode: x < 40 ? before : popupText, offset: 1}) as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: (x: number) => x < 40 ? [paragraph] : [content, paragraph]})
    pointer(paragraph, "pointerdown", 10, 30)
    pointer(content, "pointermove", 100, 45)
    expect($.anchor).toBe(before)
    expect(content.contains($.focus)).toBe(false)
    pointer(content, "pointerup", 100, 45)
    expect(content.contains($.focus)).toBe(false)
  })

  it.each(["<table><tbody><tr><td>hello world</td></tr></tbody></table>", "<p>hello world</p>"])(
    "holds toolbox selection updates until a drag finishes in %s", markup => {
      document.body.innerHTML = markup
      const target = document.querySelector("td, p")!, text = target.firstChild!
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 100, 20))
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 100, 20))
      vi.spyOn(document, "caretPositionFromPoint").mockImplementation(x => ({offsetNode: text, offset: x < 50 ? 1 : 7}) as unknown as CaretPosition)
      $.move(text, 1)
      const post = vi.spyOn(editor, "postHostMessage")
      pointer(target, "pointerdown", 20, 30)
      pointer(target, "pointermove", 80, 30)
      document.dispatchEvent(new Event("selectionchange"))
      expect(feature.isInDragSelection).toBe(true)
      const toolboxMessages = () => post.mock.calls.filter(([message]) => [selectionChangeEvent,
        "dom-editor-mark-state-change", "dom-editor-comment-state-change"].includes((message as {type: string}).type))
      expect(toolboxMessages()).toHaveLength(0)
      pointer(target, "pointerup", 80, 30)
      const update = toolboxMessages().find(([message]) => (message as {type: string}).type === selectionChangeEvent)?.[0]
      expect(update).toBeDefined()
      expect(document.getSelection()!.toString()).toBe("ello w")
    },
  )

  it("shows an image in the live range while dragging from the only empty paragraph", () => {
    document.body.innerHTML = "<p></p><img>"
    const paragraph = document.querySelector("p")!, image = document.querySelector("img")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 100, 30))
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 50, 100, 100))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: paragraph, offset: 0} as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: (_x: number, y: number) => [y < 50 ? paragraph : image]})
    $.move(paragraph, 0)

    pointer(paragraph, "pointerdown", 20, 20)
    pointer(document.body, "pointermove", 20, 125)

    expect(feature.isInDragSelection).toBe(true)
    expect($.anchor).toBe(paragraph)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(2)
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(true)
    expect(editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')).toHaveLength(1)
    expect(hasPresentationState(paragraph, "empty-selected")).toBe(false)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
    pointer(document.body, "pointerup", 20, 125)
    expect(feature.isInDragSelection).toBe(false)
  })

  it.each([
    ["before", "img"], ["after", "img"], ["after", "svg"], ["after", "video"], ["after", "audio"], ["after", "iframe"],
  ] as const)("keeps %s-origin %s in the drag range while the pointer stays inside it", (origin, tag) => {
    const html = tag === "img" ? "<img>" : tag === "svg" ? '<svg><rect width="100" height="100"/></svg>' : `<${tag}></${tag}>`
    document.body.innerHTML = origin === "before" ? `<p></p>${html}` : `${html}<p></p>`
    const paragraph = document.querySelector("p")!, media = document.querySelector(tag)!
    const startY = origin === "before" ? 20 : 190
    const mediaOffset = origin === "before" ? 2 : 0
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(10, startY - 10, 100, 30))
    vi.spyOn(media, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 50, 100, 100))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: paragraph, offset: 0} as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true,
      value: (_x: number, y: number) => [y >= 50 && y <= 150 ? media : paragraph]})
    $.move(paragraph, 0)
    pointer(paragraph, "pointerdown", 20, startY)

    for(const y of [140, 110, 60, 110, 140]) {
      pointer(document.body, "pointermove", 20, y)
      expect(feature.isInDragSelection).toBe(true)
      expect($.anchor).toBe(paragraph)
      expect($.focus).toBe(document.body)
      expect($.focusOffset).toBe(mediaOffset)
      expect(hasPresentationState(media, "atomic-range-selected")).toBe(true)
      expect(editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')).toHaveLength(1)
      expect(editor.features.transformation.target).toBeNull()
    }
    pointer(document.body, "pointermove", 20, startY)
    expect($.focus).toBe(paragraph)
    expect(hasPresentationState(media, "atomic-range-selected")).toBe(false)
    expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
    pointer(document.body, "pointerup", 20, startY)
  })

  it("hides empty image source controls as soon as a drag starts", () => {
    document.body.innerHTML = "<p></p><img>"
    const paragraph = document.querySelector("p")!, image = document.querySelector("img")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 100, 30))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: paragraph, offset: 0} as unknown as CaretPosition)
    $.move(paragraph, 0)
    const placeholder = editor.features.media.placeholder
    placeholder.showFor(image)
    expect(placeholder.element).toHaveAttribute("data-open")

    pointer(paragraph, "pointerdown", 20, 20)

    expect(feature.isInDragSelection).toBe(true)
    expect(placeholder.target).toBeNull()
    expect(placeholder.element).not.toHaveAttribute("data-open")
    pointer(document.body, "pointerup", 20, 20)
  })

  describe("breadcrumb selection toggle", () => {
    it("selects a whole element and returns to a caret on the next toggle", () => {
      document.body.innerHTML = "<blockquote><!--keep--><p><em>Text</em></p><p>Next</p></blockquote>"
      const element = document.querySelector("p")!
      $.move(element.querySelector("em")!.firstChild!, 1)
      const action = {type: "toggleNodeSelection" as const, path: [0, 1], targetId: elementAttributeTargetId(element)}

      feature.actions.toggleNodeSelection(action)
      expect($.selectedElement).toBe(element)
      feature.actions.toggleNodeSelection(action)
      expect($.selectedElement).toBeUndefined()
      expect(document.getSelection()?.isCollapsed).toBe(true)
      expect(element.contains($.anchor)).toBe(true)
    })

    it("ignores a stale element identity at a reused path", () => {
      document.body.innerHTML = "<p>Original</p>"
      const original = document.querySelector("p")!
      const targetId = elementAttributeTargetId(original)
      const replacement = document.createElement("p")
      replacement.textContent = "Replacement"
      original.replaceWith(replacement)
      $.move(replacement.firstChild!, 1)

      feature.actions.toggleNodeSelection({type: "toggleNodeSelection", path: [0], targetId})
      expect($.selectedElement).toBeUndefined()
      expect($.anchor).toBe(replacement.firstChild)
    })
  })

  describe("touch uses shared pointer selection", () => {
    it.each(["<picture><img></picture>", "<video controls></video>", "<figure><picture><img></picture><figcaption>Label</figcaption></figure>"])("keeps margin taps around %s as gap selections", html => {
      document.body.innerHTML = `<blockquote><p>Before</p><!--keep-->${html}<p>After</p></blockquote>`
      editor.doc.syncFromDOM()
      const section = document.querySelector("blockquote")!, media = section.querySelector("picture, video")!
      const target = media.closest("figure") ?? media
      const origin = media.querySelector("img") ?? media
      const index = Array.from(section.childNodes).indexOf(target)
      vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 100))
      vi.spyOn(media, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 100))
      vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: media, offset: 0} as unknown as CaretPosition)
      const authored = document.body.innerHTML

      for(const [y, offset] of [[90, index], [210, index + 1]]) {
        // Touch targeting can retain the nearby media even in its margin.
        touch(origin, "pointerdown", 50, y)
        touch(origin, "pointerup", 50, y)
        // Safari's touchend default runs after pointerup has placed the gap.
        document.getSelection()!.collapse(media, 0)
        document.dispatchEvent(new Event("selectionchange"))
        origin.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, clientX: 50, clientY: y}))
        expect($.anchor).toBe(section)
        expect($.anchorOffset).toBe(offset)
        expect($.focusOffset).toBe(offset)
        expect($.isGapSelection).toBe(true)
        expect(feature.captureSelectedElement).toBeNull()
        expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
      }

      expect(document.body.innerHTML).toBe(authored)
      touch(origin, "pointerdown", 50, 150)
      touch(origin, "pointerup", 50, 150)
      origin.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, clientX: 50, clientY: 150}))
      expect(feature.captureSelectedElement).toBe(media)
    })

    it("accepts a later gesture's selection after a tap between atomic blocks", () => {
      document.body.innerHTML = "<picture><img></picture><video controls></video><p>After</p>"
      editor.doc.syncFromDOM()
      const picture = document.querySelector("picture")!, video = document.querySelector("video")!
      const img = picture.querySelector("img")!
      vi.spyOn(picture, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 100))
      vi.spyOn(video, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 220, 200, 100))
      vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: picture, offset: 0} as unknown as CaretPosition)

      touch(img, "pointerdown", 50, 210)
      touch(img, "pointerup", 50, 210)
      expect($.isGapSelection).toBe(true)
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "Shift", bubbles: true}))
      document.getSelection()!.collapse(picture, 0)
      document.dispatchEvent(new Event("selectionchange"))

      expect($.selectedElement).toBe(picture)
    })

    it("routes iframe-targeted taps through caret selection and leaves swipes alone", () => {
      const paragraph = textDocument(), text = paragraph.firstChild!
      hitTest()
      vi.spyOn(document, "elementFromPoint").mockReturnValue(paragraph)
      const relay = (event: "pointerdown" | "pointermove" | "pointerup" | "pointercancel", x = 20) =>
        replayHostPointer({event, x, y: 30, pointerId: 7, buttons: event === "pointerup" ? 0 : 1})
      expect(relay("pointerdown")).toBe(true)
      relay("pointerup")
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(2)
      expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(true)
      relay("pointerdown")
      relay("pointermove", 40)
      expect($.anchorOffset).toBe(2)
      expect($.focusOffset).toBe(2)
      relay("pointercancel", 40)
      expect(feature.isInDragSelection).toBe(false)
      expect(editor.toHTML(true)).not.toContain("◆")
      expect(replayHostPointer({event: "pointerdown", x: NaN, y: 30, pointerId: 7})).toBe(false)
    })

    function touch(target: EventTarget, type: string, x = 20, y = 30, pointerId = 7) {
      const event = new PointerEvent(type, {bubbles: true, composed: true, cancelable: true,
        button: 0, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
        pointerType: "touch", isPrimary: pointerId === 7, pointerId, clientX: x, clientY: y})
      target.dispatchEvent(event)
      return event
    }

    function touchStart(target: EventTarget) {
      const event = new Event("touchstart", {bubbles: true, composed: true, cancelable: true})
      Object.defineProperty(event, "touches", {value: [{identifier: 7}]})
      target.dispatchEvent(event)
      return event
    }

    it("requests the text keyboard on a text tap and leaves drags, cancellations and object selection alone", () => {
      editor.setTouchKeyboardPreference(true)
      const paragraph = textDocument()
      hitTest()
      const post = vi.spyOn(editor, "postHostMessage")
      const request = {type: "editor-text-entry", pointerType: "touch"}
      touch(paragraph, "pointerdown")
      expect(post).not.toHaveBeenCalledWith(request)
      touch(paragraph, "pointerup")
      expect(post).toHaveBeenCalledWith(request)
      post.mockClear()
      touch(paragraph, "pointerdown")
      touch(paragraph, "pointermove", 80)
      touch(paragraph, "pointerup", 80)
      touch(paragraph, "pointerdown")
      touch(paragraph, "pointercancel")
      const divider = document.body.appendChild(document.createElement("hr"))
      touch(divider, "pointerdown")
      touch(divider, "pointerup")
      expect(post).not.toHaveBeenCalledWith(request)
    })

    it("places a caret on tap without compatibility mouse events", () => {
      const paragraph = textDocument(), text = paragraph.firstChild!
      hitTest()
      $.move(text, 0)
      expect(touch(paragraph, "pointerdown").defaultPrevented).toBe(true)
      expect(touchStart(paragraph).defaultPrevented).toBe(false)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(0)
      expect(feature.isInDragSelection).toBe(false)
      // A browser focus action must not replace the shared hit-test result.
      $.move(text, 0)
      touch(paragraph, "pointerup")
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(2)
      expect($.isEmpty).toBe(true)
      expect(feature.isInDragSelection).toBe(false)
      expect(touchStart(paragraph).defaultPrevented).toBe(false)
      for(let tap = 0; tap < 2; tap++) {
        touch(paragraph, "pointerdown", 30 + tap * 10)
        touch(paragraph, "pointerup", 30 + tap * 10)
        document.dispatchEvent(new Event("selectionchange"))
        expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-text")
        expect(feature.selectionCaret!.getAttribute("part")).not.toContain("selection-caret-hidden")
        expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(true)
      }
      pointer(paragraph, "pointerdown", 20, 30)
      pointer(paragraph, "pointerup", 20, 30)
      expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(false)
      expect(feature.selectionCaret!.getAttribute("part")).toContain("selection-caret-hidden")
      touch(paragraph, "pointerdown")
      touch(paragraph, "pointerup")
      feature.disable()
      expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(false)
      expect(feature.selectionCaret).toBeNull()
    })

    it.each(["pointerup", "pointercancel", "lostpointercapture"])("preserves selection while swiping irregular inline DOM and ending on %s", ending => {
      document.body.innerHTML = '<section><p><b>hello</b><!--keep--><i>world</i></p></section>'
      const paragraph = document.querySelector("p")!, before = paragraph.querySelector("b")!.firstChild!, after = paragraph.querySelector("i")!.firstChild!
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 100, 20))
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 100, 20))
      vi.spyOn(document, "caretPositionFromPoint").mockImplementation(x => ({offsetNode: x < 50 ? before : after, offset: 2}) as unknown as CaretPosition)
      $.move(before, 1)
      const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
      touch(paragraph, "pointerdown")
      expect(touchStart(paragraph).defaultPrevented).toBe(false)
      expect(touch(paragraph, "pointermove", 80).defaultPrevented).toBe(false)
      expect($.anchor).toBe(before)
      expect($.anchorOffset).toBe(1)
      expect($.focus).toBe(before)
      expect($.focusOffset).toBe(1)
      expect(feature.isInDragSelection).toBe(false)
      expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(false)
      touch(paragraph, ending, 80)
      expect(feature.isInDragSelection).toBe(false)
      expect($.anchorOffset).toBe(1)
      expect($.focusOffset).toBe(1)
      expect(scroll).not.toHaveBeenCalled()
      expect(document.body).not.toHaveClass("◆selection-dragging")
      expect(editor.toHTML(true)).not.toContain("◆")
    })

    it("cancels a pending tap when a second finger joins", () => {
      const paragraph = textDocument(), text = paragraph.firstChild!
      hitTest()
      $.move(text, 1)
      touch(paragraph, "pointerdown")
      touch(paragraph, "pointerdown", 40, 30, 8)
      touch(paragraph, "pointerup", 40, 30, 8)
      touch(paragraph, "pointermove", 40)
      touch(paragraph, "pointerup", 40)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(1)
      expect($.focusOffset).toBe(1)
    })

    it.each([[20, 90], [80, 30], [80, 90]])("keeps the existing range when a swipe moves to %s,%s and returns", (x, y) => {
      const paragraph = textDocument(), text = paragraph.firstChild!
      hitTest()
      $.selectRange(text, 1, text, 4)
      const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})

      touch(paragraph, "pointerdown")
      touch(paragraph, "pointermove", x, y)
      touch(paragraph, "pointermove")
      touch(paragraph, "pointerup")

      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(1)
      expect($.focus).toBe(text)
      expect($.focusOffset).toBe(4)
      expect(scroll).not.toHaveBeenCalled()
    })

    it("allows small finger movement during a tap", () => {
      const paragraph = textDocument(), text = paragraph.firstChild!
      hitTest()
      $.move(text, 0)

      touch(paragraph, "pointerdown")
      touch(paragraph, "pointermove", 23, 33)
      touch(paragraph, "pointerup", 23, 33)

      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(2)
      expect($.focusOffset).toBe(2)
    })

    it.each(["pointercancel", "lostpointercapture", "scroll", "contextmenu", "Escape", "blur", "disable", "replacement"])("discards a pending tap on %s", ending => {
      const paragraph = textDocument(), text = paragraph.firstChild!
      hitTest()
      $.move(text, 1)
      touch(paragraph, "pointerdown")
      if(ending === "disable") feature.disable()
      else if(ending === "replacement") paragraph.replaceWith(document.createElement("p"))
      else if(ending === "blur") window.dispatchEvent(new Event("blur"))
      else if(ending === "Escape") document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
      else if(ending === "scroll") document.dispatchEvent(new Event("scroll"))
      else if(ending === "contextmenu") paragraph.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true}))
      else touch(paragraph, ending)
      const process = vi.spyOn(feature, "processSelection")

      touch(document.body, "pointerup")

      expect(process).not.toHaveBeenCalled()
      expect(feature.isInDragSelection).toBe(false)
    })

    it("leaves widget shadow controls and appendix buttons native", () => {
      const paragraph = textDocument()
      hitTest()
      $.move(paragraph.firstChild!, 1)
      const widget = document.querySelector("second-widget")!, control = document.createElement("button")
      widget.attachShadow({mode: "open"}).append(control)
      expect(touch(control, "pointerdown").defaultPrevented).toBe(false)
      expect(touchStart(control).defaultPrevented).toBe(false)
      expect(feature.captureSelectedWidget).toBeNull()
      expect(touch(control, "pointerup").defaultPrevented).toBe(false)
      const click = new MouseEvent("click", {bubbles: true, composed: true, cancelable: true})
      control.dispatchEvent(click)
      expect(click.defaultPrevented).toBe(false)
      expect(feature.captureSelectedWidget).toBe(widget)
      const button = document.createElement("button")
      editor.addAppendix(button)
      expect(touch(button, "pointerdown").defaultPrevented).toBe(false)
      expect(touchStart(button).defaultPrevented).toBe(false)
      expect(feature.isInDragSelection).toBe(false)
    })
  })

  describe.each(["canvas", "slides"] as const)("root-bounded text dragging in %s", mode => {
    afterEach(() => { document.body.className = "" })

    function roots(reverse = false, rotated = false) {
      if(mode === "canvas") {
        document.body.className = "ww-canvas"
        document.body.innerHTML = '<blockquote><!--keep--><p>hello</p></blockquote><blockquote><p>neighbor</p></blockquote>'
      }
      else {
        document.body.className = "ww-slides"
        document.body.innerHTML = '<div class="ww-slides-viewport"><section class="ww-slide"><blockquote><!--keep--><p>hello</p></blockquote></section><section class="ww-slide"><blockquote><p>neighbor</p></blockquote></section></div>'
        editor.features.slides.ensureContent()
      }
      const [root, neighbor] = Array.from(document.querySelectorAll("blockquote"))
      if(reverse) root.before(neighbor)
      Object.assign(root.style, {position: "absolute", left: "100px", top: "100px", width: "100px", height: "40px"})
      root.style.setProperty("rotate", rotated ? "90deg" : "0deg")
      const rect = rotated ? new DOMRect(130, 70, 40, 100) : new DOMRect(100, 100, 100, 40)
      for(const element of [root, ...root.querySelectorAll("*")]) vi.spyOn(element, "getBoundingClientRect").mockReturnValue(rect)
      vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(rect)
      const text = root.querySelector("p")!.firstChild!, foreign = neighbor.querySelector("p")!.firstChild!
      const hit = vi.spyOn(document, "caretPositionFromPoint").mockImplementation((x, y) => {
        const inside = x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
        const coordinate = rotated ? y : x, start = rotated ? 70 : 100
        return {offsetNode: inside ? text : foreign, offset: inside ? coordinate < start + 20 ? 0 : coordinate > start + 80 ? 5 : 2 : 3} as unknown as CaretPosition
      })
      return {root, neighbor, text, foreign, hit}
    }

    it.each([[false, false], [true, false], [false, true], [true, true]])("clamps to the rendered root regardless of DOM order (reversed=%s, rotated=%s)", (reverse, rotated) => {
      const {root, neighbor, text} = roots(reverse, rotated)
      pointer(root.querySelector("p")!, "pointerdown", 150, 120)
      pointer(neighbor, "pointermove", rotated ? 150 : 300, rotated ? 300 : 120)
      expect($.anchor).toBe(text); expect($.anchorOffset).toBe(2)
      expect($.focus).toBe(text); expect($.focusOffset).toBe(5)
      pointer(neighbor, "pointermove", rotated ? 150 : 50, rotated ? 0 : 120)
      expect($.anchor).toBe(text); expect($.anchorOffset).toBe(2)
      expect($.focus).toBe(text); expect($.focusOffset).toBe(0)
      pointer(root, "pointermove", 150, 120)
      expect($.isEmpty).toBe(true)
      pointer(root, "pointerup", 150, 120)
      expect(feature.isInDragSelection).toBe(false)
    })

    it.each(["overlapping root", "blank space"])("uses only the starting root when native hit testing finds %s", hitKind => {
      const {root, neighbor, text, foreign, hit} = roots(true)
      pointer(root.querySelector("p")!, "pointerdown", 150, 120)
      hit.mockReturnValue(hitKind === "blank space" ? null : {offsetNode: foreign, offset: 3} as unknown as CaretPosition)
      pointer(neighbor, "pointermove", 300, 120)
      expect($.anchor).toBe(text)
      expect(root.contains($.focus)).toBe(true)
      expect(neighbor.contains($.focus)).toBe(false)
      document.getSelection()!.setBaseAndExtent(text, 2, foreign, 3)
      document.dispatchEvent(new Event("selectionchange"))
      expect($.anchor).toBe(text)
      expect(root.contains($.focus)).toBe(true)
    })

    it("ends safely when the starting root is replaced during the drag", () => {
      const {root, neighbor} = roots()
      pointer(root.querySelector("p")!, "pointerdown", 150, 120)
      root.replaceWith(document.createElement("article"))
      expect(() => pointer(neighbor, "pointermove", 300, 120)).not.toThrow()
      expect(feature.isInDragSelection).toBe(false)
      expect(document.body).not.toHaveClass("◆selection-dragging")
    })

    it("starts a fresh text selection when Shift-clicking another root", () => {
      const {root, neighbor, text, foreign} = roots()
      $.move(text, 2)
      pointer(neighbor.querySelector("p")!, "pointerdown", 250, 120, {shiftKey: true})
      expect($.anchor).toBe(foreign)
      expect($.focus).toBe(foreign)
      expect(root.contains($.anchor)).toBe(false)
      pointer(neighbor, "pointerup", 250, 120)
    })

    it("can select across positioned descendants within the same root", () => {
      const {root, text, hit} = roots()
      root.querySelector("p")!.style.position = "absolute"
      const tail = document.createElement("p")
      tail.textContent = "last"
      root.append(tail)
      pointer(root.querySelector("p")!, "pointerdown", 150, 120)
      hit.mockReturnValue({offsetNode: tail.firstChild!, offset: 3} as unknown as CaretPosition)
      pointer(tail, "pointermove", 190, 120)
      expect($.anchor).toBe(text)
      expect($.focus).toBe(tail.firstChild)
      pointer(tail, "pointerup", 190, 120)
      expect($.anchor).toBe(text)
      expect($.focus).toBe(tail.firstChild)
    })

    it("resolves positioned descendants when an overlapping root masks native hit testing", () => {
      const {root, neighbor, text, foreign, hit} = roots()
      root.querySelector("p")!.style.position = "absolute"
      pointer(root.querySelector("p")!, "pointerdown", 150, 120)
      hit.mockReturnValue({offsetNode: foreign, offset: 3} as unknown as CaretPosition)
      pointer(neighbor, "pointermove", 300, 120)
      expect($.anchor).toBe(text)
      expect($.focus).toBe(text)
      expect($.focusOffset).toBe(5)
    })
  })

  it.each(["ul", "ol", "dl", "menu"])("clicks the outer gaps of a %s with text, parent, or missing native hits", tag => {
    document.body.innerHTML = `<blockquote>Before<!--keep--><${tag}><${tag === "dl" ? "dt" : "li"}>Item</${tag === "dl" ? "dt" : "li"}></${tag}>After</blockquote>`
    const list = document.querySelector(tag)!, item = list.firstElementChild!
    const parent = list.parentElement!, index = Array.from(parent.childNodes).indexOf(list)
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 180, 80))
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 100, 160, 80))
    for(const hit of ["text", "parent", "missing"] as const) {
      for(const placement of ["before", "after"] as const) {
        vi.spyOn(document, "caretPositionFromPoint").mockReturnValue(hit === "missing" ? null : {
          offsetNode: hit === "parent" ? parent : item.firstChild!,
          offset: hit === "parent" ? index : placement === "before" ? 0 : 4,
        } as unknown as CaretPosition)
        const target = hit === "text" ? item : parent
        // A missing caret is only recoverable from the actual pointer target.
        const origin = hit === "missing" ? list : target
        const y = placement === "before" ? 95 : 185
        expect(pointer(origin, "pointerdown", 50, y).defaultPrevented).toBe(true)
        pointer(origin, "pointerup", 50, y)
        expect($.isGapSelection).toBe(true)
        expect($.anchor).toBe(parent)
        expect($.anchorOffset).toBe(index + (placement === "after" ? 1 : 0))
        expect(hasPresentationState(list, `gap-${placement}-selected`)).toBe(true)
        expect(hasPresentationState(item, "gap-before-selected") || hasPresentationState(item, "gap-after-selected")).toBe(false)
      }
    }
  }, 30_000)

  it("leaves list text and the space between its items to native editing", () => {
    document.body.innerHTML = '<ul><li>First</li><li>Last</li></ul>'
    const list = document.querySelector("ul")!, item = list.firstElementChild!
    vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 180, 80))
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 100, 160, 30))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: item.firstChild!, offset: 2} as unknown as CaretPosition)
    expect(pointer(item, "pointerdown", 70, 115).defaultPrevented).toBe(false)
    pointer(item, "pointerup", 70, 115)
    expect($.listGap).toBeNull()
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: list, offset: 1} as unknown as CaretPosition)
    pointer(list, "pointerdown", 70, 140)
    pointer(list, "pointerup", 70, 140)
    expect($.listGap).toBeNull()
    expect($.anchor).toBe(list)
  })

  it.each(["before", "after"] as const)("clicks the gap %s a divider using native parent hit testing", placement => {
    document.body.innerHTML = '<blockquote>before<!--break--><hr>after</blockquote>'
    const divider = document.querySelector("hr")!
    const parent = divider.parentElement!
    const index = Array.from(parent.childNodes).indexOf(divider)
    vi.spyOn(divider, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 200, 11))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: parent, offset: index} as unknown as CaretPosition)
    const y = placement === "before" ? 95 : 116

    expect(pointer(parent, "pointerdown", 50, y).defaultPrevented).toBe(true)
    pointer(parent, "pointerup", 50, y)
    expect($.isGapSelection).toBe(true)
    expect($.anchor).toBe(parent)
    expect($.anchorOffset).toBe(index + (placement === "after" ? 1 : 0))
    expect(hasPresentationState(divider, `gap-${placement}-selected`)).toBe(true)
  })

  it("restores a visible caret when an active frame has no native range", () => {
    textDocument()
    document.getSelection()!.removeAllRanges()
    window.dispatchEvent(new Event("focus"))
    expect(document.getSelection()!.rangeCount).toBe(1)
    expect(feature.selectionCaret).not.toHaveAttribute("visibility")
  })

  it("leaves cross-block highlighting to the browser without changing its endpoints", () => {
    const paragraph = textDocument()
    const last = document.querySelectorAll("p")[1].firstChild!
    $.selectRange(last, 3, paragraph.firstChild!, 1)
    feature.processSelection()
    expect($.anchor).toBe(last)
    expect($.focusOffset).toBe(1)
    expect(feature.selectionCaret?.getAttribute("part") ?? "selection-caret-hidden").toContain("selection-caret-hidden")
    expect(hasPresentationState(document.body, "node-selection-active") || hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })

  it("extends a text drag both ways and restores the exact text point", () => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    pointer(paragraph, "pointermove", 50, 25)
    expect($.anchorOffset).toBe(2)
    expect($.focusOffset).toBe(5)
    pointer(paragraph, "pointermove", 0, 25)
    expect($.anchorOffset).toBe(2)
    expect($.focusOffset).toBe(0)
    pointer(paragraph, "pointermove", 20, 25)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(2)
    expect($.isEmpty).toBe(true)
  })

  it.each(["pointerup", "pointercancel", "lostpointercapture"])("preserves hover while holding and moving a captured pointer until %s", ending => {
    const paragraph = textDocument()
    hitTest()
    const section = document.createElement("blockquote")
    paragraph.replaceWith(section)
    section.append(paragraph)
    pointer(paragraph, "pointerdown", 20, 25)
    expect(hasPresentationState(paragraph, "pointer-hovered")).toBe(true)
    expect(hasPresentationState(section, "pointer-hovered")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆pointer-hovered")
    const widget = document.querySelector("second-widget")!
    vi.spyOn(document, "elementFromPoint").mockReturnValue(widget)
    pointer(document.body, "pointermove", 21, 25)
    expect(hasPresentationState(widget, "pointer-hovered")).toBe(true)
    expect(hasPresentationState(paragraph, "pointer-hovered")).toBe(false)
    expect(hasPresentationState(section, "pointer-hovered")).toBe(false)
    // Cleanup also reaches elements removed by another editing source.
    widget.remove()
    pointer(document.body, ending, 21, 25)
    expect(hasPresentationState(widget, "pointer-hovered")).toBe(false)
    expect((presentationStateElements(document, "pointer-hovered")[0] ?? null)).toBeNull()
  })

  it.each(["blur", "disable"])("clears captured hover on %s", ending => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    expect(hasPresentationState(paragraph, "pointer-hovered")).toBe(true)
    if(ending === "blur") window.dispatchEvent(new Event("blur"))
    else feature.disable()
    expect(hasPresentationState(paragraph, "pointer-hovered")).toBe(false)
  })

  it.each(["left", "right"] as const)("keeps the %s float cutout while extending a captured text selection", async side => {
    document.body.innerHTML = '<blockquote></blockquote><p>hello<mark>world</mark></p><p>world</p>'
    const float = document.querySelector("blockquote")! as HTMLElement
    const paragraph = document.querySelector("p")! as HTMLElement
    const mark = paragraph.querySelector("mark")!
    const next = document.querySelectorAll("p")[1] as HTMLElement
    float.style.float = side
    vi.spyOn(float, "getBoundingClientRect").mockReturnValue(new DOMRect(side === "left" ? 0 : 60, 0, 40, 50))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 80))
    vi.spyOn(next, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 90, 100, 80))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((x) => ({offsetNode: paragraph.firstChild!, offset: Math.min(5, Math.floor(x / 10))} as unknown as CaretPosition))
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(paragraph)
    const caret = feature.hoverCaret!

    paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 17, button: 0, clientX: 20, clientY: 25}))
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).not.toBeNull()

    paragraph.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, pointerId: 17, buttons: 1, relatedTarget: document.body}))
    document.body.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, pointerId: 17, buttons: 1}))
    document.body.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, pointerId: 17, buttons: 1, clientX: 21, clientY: 25}))
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).not.toBeNull()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).not.toBeNull()

    hit.mockReturnValue(mark)
    document.body.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, pointerId: 17, buttons: 1, clientX: 30, clientY: 25}))
    expect(hasPresentationState(mark, "pointer-hovered")).toBe(true)
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    hit.mockReturnValue(next)
    document.body.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, pointerId: 17, buttons: 1, clientX: 30, clientY: 100}))
    expect(hasPresentationState(next, "pointer-hovered")).toBe(true)
    expect(caret.getAttribute("part")).not.toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).toBeNull()

    document.body.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 17}))
    expect((presentationStateElements(document.body, "pointer-hovered")[0] ?? null)).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["pointerup", "pointercancel", "disable"] as const)("clears float hover after a captured drag ends by %s", ending => {
    document.body.innerHTML = '<blockquote></blockquote><p>hello</p>'
    const float = document.querySelector("blockquote")! as HTMLElement
    const paragraph = document.querySelector("p")! as HTMLElement
    float.style.float = "left"
    vi.spyOn(float, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 40, 50))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 80))
    hitTest()
    vi.spyOn(document, "elementFromPoint").mockReturnValue(paragraph)
    const caret = feature.hoverCaret!
    paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 18, button: 0, clientX: 20, clientY: 25}))
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    document.body.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, pointerId: 18, buttons: 1, clientX: 21, clientY: 25}))
    if(ending === "disable") feature.disable()
    else document.body.dispatchEvent(new PointerEvent(ending, {bubbles: true, pointerId: 18}))
    expect(hasPresentationState(paragraph, "pointer-hovered")).toBe(false)
    expect((presentationStateElements(document, "pointer-hovered")[0] ?? null)).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["pointerup", "pointercancel", "pointermove", "contextmenu"])("captures paragraph drags on the body and releases on %s", ending => {
    const paragraph = textDocument()
    const last = document.querySelectorAll("p")[1]
    const hit = hitTest()
    const capture = vi.fn()
    const release = vi.fn()
    vi.spyOn(document.body, "setPointerCapture").mockImplementation(capture)
    vi.spyOn(document.body, "hasPointerCapture").mockReturnValue(true)
    vi.spyOn(document.body, "releasePointerCapture").mockImplementation(release)
    const paragraphCapture = vi.spyOn(paragraph, "setPointerCapture")
    paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 7, clientX: 20, clientY: 25}))
    expect(capture).toHaveBeenCalledWith(7)
    expect(paragraphCapture).not.toHaveBeenCalled()
    hit.mockReturnValue({offsetNode: last.firstChild!, offset: 3} as unknown as CaretPosition)
    document.body.dispatchEvent(new PointerEvent("pointermove", {buttons: 1, bubbles: true, pointerId: 7, clientX: 30, clientY: 25}))
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(last.firstChild)
    expect($.focusOffset).toBe(3)
    document.body.dispatchEvent(new PointerEvent(ending, {bubbles: true, pointerId: 7}))
    expect(release).toHaveBeenCalledWith(7)
    expect(feature.isInDragSelection).toBe(false)
    expect(document.body).not.toHaveClass("◆selection-dragging")
  })

  it("allows native text clicks to focus the editing host and establish the caret", () => {
    const paragraph = textDocument()
    hitTest()
    const down = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, clientX: 20, clientY: 25})
    paragraph.dispatchEvent(down)
    const mouse = new MouseEvent("mousedown", {bubbles: true, cancelable: true})
    paragraph.dispatchEvent(mouse)
    const start = new Event("selectstart", {bubbles: true, cancelable: true})
    paragraph.dispatchEvent(start)
    expect(down.defaultPrevented).toBe(false)
    expect(mouse.defaultPrevented).toBe(false)
    expect(start.defaultPrevented).toBe(false)
    expect(hasPresentationState(document.body, "gap-caret-visible") || hasPresentationState(document.body, "node-selection-active")).toBe(false)
    pointer(paragraph, "pointermove", 40, 25)
    const dragStart = new Event("selectstart", {bubbles: true, cancelable: true})
    paragraph.dispatchEvent(dragStart)
    expect(dragStart.defaultPrevented).toBe(true)
  })

  it.each([2, 3])("ignores a repeated click of detail %s in blank space", detail => {
    const paragraph = textDocument()
    hitTest()
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 20, 50, 20)] as unknown as DOMRectList)
    $.move(paragraph.firstChild!, 5)
    const move = vi.spyOn($, "moveBy")
    const extend = vi.spyOn($, "extendBy")
    for(const [x, y] of [[20, 80], [100, 25]]) {
      expect(pointer(document.body, "mousedown", x, y, {detail}).defaultPrevented).toBe(true)
      pointer(document.body, "click", x, y, {detail})
      expect($.anchor).toBe(paragraph.firstChild)
      expect($.anchorOffset).toBe(5)
      expect($.isEmpty).toBe(true)
    }
    expect(move).not.toHaveBeenCalled()
    expect(extend).not.toHaveBeenCalled()
  })

  it("preserves the browser's double click selection on text", () => {
    const paragraph = textDocument()
    hitTest()
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 20, 50, 20)] as unknown as DOMRectList)
    $.selectRange(paragraph.firstChild!, 0, paragraph.firstChild!, 5)
    const move = vi.spyOn($, "moveBy").mockImplementation(() => {})
    const extend = vi.spyOn($, "extendBy").mockImplementation(() => {})
    expect(pointer(paragraph, "mousedown", 20, 25, {detail: 2}).defaultPrevented).toBe(false)
    pointer(paragraph, "click", 20, 25, {detail: 2})
    expect(document.getSelection()!.toString()).toBe("hello")
    expect(move).not.toHaveBeenCalled()
    expect(extend).not.toHaveBeenCalled()
  })

  it.each([2, 3])("extends canvas click %s by whole words or paragraphs in both directions", detail => {
    document.body.classList.add("ww-canvas")
    document.body.innerHTML = '<p style="position:absolute"><b>al</b>fa <i>bra</i>vo charlie</p><p style="position:absolute">elsewhere</p>'
    const paragraph = document.querySelector("p")!
    const middle = paragraph.querySelector("i")!.firstChild!
    const first = paragraph.querySelector("b")!.firstChild!
    const last = paragraph.lastChild!
    const rect = new DOMRect(0, 20, 200, 20)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList)
    const point = vi.spyOn(document, "caretPositionFromPoint")
      .mockReturnValue({offsetNode: middle, offset: 1, getClientRect: () => rect})
    const hit = vi.spyOn($, "pointFromCoords")
    hit.mockReturnValue({node: middle, offset: 1})
    paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 7,
      pointerType: "mouse", clientX: 20, clientY: 25}))
    expect(pointer(paragraph, "mousedown", 20, 25, {detail}).defaultPrevented).toBe(true)
    const selection = document.getSelection()!
    expect(selection.toString()).toBe(detail === 2 ? "bravo" : "alfa bravo charlie")
    for(const [node, offset, expected] of [[first, 1, "alfa bravo"], [last, 6, "bravo charlie"]] as const) {
      point.mockReturnValue({offsetNode: node, offset, getClientRect: () => rect})
      hit.mockReturnValue({node, offset})
      paragraph.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, pointerId: 7,
        pointerType: "mouse", buttons: 1, clientX: 100, clientY: 28}))
      expect(selection.toString()).toBe(detail === 2 ? expected : "alfa bravo charlie")
    }
    paragraph.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 7}))
    expect(selection.toString()).toBe(detail === 2 ? "bravo charlie" : "alfa bravo charlie")
    expect(paragraph.innerHTML).toBe("<b>al</b>fa <i>bra</i>vo charlie")
  })

  it.each(["first", "last"])("stops canvas word selection at a nested hard break from the %s line", side => {
    document.body.classList.add("ww-canvas")
    document.body.innerHTML = '<p style="position:absolute"><b>al</b>fa<span><br></span><i>be</i>ta</p>'
    const paragraph = document.querySelector("p")!
    const first = paragraph.querySelector("b")!.firstChild!, last = paragraph.querySelector("i")!.firstChild!
    const origin = side === "first" ? first : last, destination = side === "first" ? last : first
    const rect = new DOMRect(0, 20, 200, 40)
    const authored = paragraph.innerHTML
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList)
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: origin, offset: 1, getClientRect: () => rect})
    const hit = vi.spyOn($, "pointFromCoords").mockReturnValue({node: origin, offset: 1})
    paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 7,
      pointerType: "mouse", clientX: 20, clientY: 25}))
    pointer(paragraph, "mousedown", 20, 25, {detail: 2})
    expect(document.getSelection()!.toString()).toBe(side === "first" ? "alfa" : "beta")
    hit.mockReturnValue({node: destination, offset: 1})
    paragraph.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, cancelable: true, pointerId: 7,
      pointerType: "mouse", buttons: 1, clientX: 100, clientY: 45}))
    expect(document.getSelection()!.toString()).toBe("alfabeta")
    expect($.anchor).toBe(side === "first" ? first : paragraph.lastChild)
    paragraph.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 7}))
    expect(paragraph.innerHTML).toBe(authored)
  })

  it.each([2, 3])("leaves click %s drags native in both directions and preserves them on release", async detail => {
    document.body.innerHTML = '<section><!--keep--><p>one <b>two</b> three</p><p>four five</p></section>'
    const paragraph = document.querySelector("p")!, text = paragraph.querySelector("b")!.firstChild!
    const first = paragraph.firstChild!, last = paragraph.nextElementSibling!.firstChild!
    const authored = editor.toHTML(true)
    const rect = new DOMRect(0, 20, 200, 20)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: text, offset: 1, getClientRect: () => rect})
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([rect] as unknown as DOMRectList)
    vi.spyOn(document.body, "hasPointerCapture").mockReturnValue(true)
    const release = vi.spyOn(document.body, "releasePointerCapture")
    for(const backward of [false, true]) {
      paragraph.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, pointerId: 7,
        pointerType: "mouse", clientX: 20, clientY: 25}))
      expect(feature.isInDragSelection).toBe(true)
      expect(pointer(paragraph, "mousedown", 20, 25, {detail}).defaultPrevented).toBe(false)
      expect(feature.isInDragSelection).toBe(false)
      expect(release).toHaveBeenCalledWith(7)
      // Model native defaults. The editor's hit test still returns a point
      // inside "two"; it must not replace the browser's whole-word/block range.
      const anchor = backward ? last : first, focus = backward ? first : last
      const anchorOffset = backward ? last.textContent!.length : 0
      const focusOffset = backward ? 0 : last.textContent!.length
      document.getSelection()!.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
      await Promise.resolve()
      const move = new PointerEvent("pointermove", {bubbles: true, cancelable: true, pointerId: 7,
        pointerType: "mouse", buttons: 1, clientX: 80, clientY: 60})
      paragraph.dispatchEvent(move)
      const start = new Event("selectstart", {bubbles: true, cancelable: true})
      paragraph.dispatchEvent(start)
      expect(move.defaultPrevented).toBe(false)
      expect(start.defaultPrevented).toBe(false)
      paragraph.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 7}))
      pointer(paragraph, "click", 80, 60, {detail})
      expect($.anchor).toBe(anchor); expect($.anchorOffset).toBe(anchorOffset)
      expect($.focus).toBe(focus); expect($.focusOffset).toBe(focusOffset)
      expect(document.body).not.toHaveClass("◆selection-dragging")
      expect((presentationStateElements(document, "pointer-hovered")[0] ?? null)).toBeNull()
      expect(editor.toHTML(true)).toBe(authored)
    }
  })

  it.each([3, 4])("preserves the native paragraph selection after a click of detail %s", detail => {
    document.body.innerHTML = '<section><!--keep--><p>Hello world!</p>\n<p><b>Te</b>st!</p>\n<p>After</p></section>'
    const paragraph = document.querySelectorAll("p")[1]
    const text = paragraph.querySelector("b")!.firstChild!
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: text, offset: 1, getClientRect: () => new DOMRect(0, 20, 50, 20)})
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([new DOMRect(0, 20, 50, 20)] as unknown as DOMRectList)
    const move = vi.spyOn($, "moveBy")
    const extend = vi.spyOn($, "extendBy")
    // Native triple-click selection may include the trailing paragraph break.
    for(const endAtNextParagraph of [false, true]) {
      const end = endAtNextParagraph ? paragraph.nextElementSibling!.firstChild! : paragraph.lastChild!
      const offset = endAtNextParagraph ? 0 : end.textContent!.length
      $.selectRange(text, 0, end, offset)
      const selectedText = document.getSelection()!.toString()
      expect(pointer(paragraph, "mousedown", 20, 25, {detail}).defaultPrevented).toBe(false)
      pointer(paragraph, "click", 20, 25, {detail})
      expect(document.getSelection()!.toString()).toBe(selectedText)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(0)
      expect($.focus).toBe(end)
      expect($.focusOffset).toBe(offset)
    }
    expect(move).not.toHaveBeenCalled()
    expect(extend).not.toHaveBeenCalled()
  })

  it("leaves double clicks in native form controls to the browser", () => {
    const paragraph = textDocument()
    const input = document.createElement("input")
    input.value = "editable text"
    paragraph.append(input)
    expect(pointer(input, "mousedown", 100, 25, {detail: 2}).defaultPrevented).toBe(false)
  })

  it("restores the browser's native click point when its hit test has different affinity", async () => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    paragraph.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, cancelable: true}))
    // Model the native mouse default choosing the other side of an inline or
    // bidi boundary after pointerdown's coordinate estimate.
    $.selectRange(paragraph.firstChild!, 3)
    await Promise.resolve()
    pointer(paragraph, "pointermove", 50, 25)
    expect($.anchorOffset).toBe(3)
    pointer(paragraph, "pointermove", 20, 25)
    expect($.anchorOffset).toBe(3)
    expect($.focusOffset).toBe(3)
  })

  it("allows a native text click when coordinate hit testing returns no point", () => {
    const paragraph = textDocument()
    vi.spyOn($, "pointFromCoords").mockReturnValue(undefined)
    $.selectGap(paragraph, "before")
    const down = pointer(paragraph, "pointerdown", 20, 25)
    const mouse = new MouseEvent("mousedown", {bubbles: true, cancelable: true})
    paragraph.dispatchEvent(mouse)
    expect(down.defaultPrevented).toBe(false)
    expect(mouse.defaultPrevented).toBe(false)
  })

  it("preserves an internal details gap through native focus changes", () => {
    document.body.innerHTML = '<p>Before</p><details open><summary>Summary</summary><p>Body</p></details>'
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    const paragraph = details.querySelector("p")!
    vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 150))
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 110, 180, 20))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 160, 160, 20))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: document.body, offset: 1} as unknown as CaretPosition)
    const down = pointer(details, "pointerdown", 80, 150)
    expect(down.defaultPrevented).toBe(true)
    expect($.anchor).toBe(details)
    expect($.anchorOffset).toBe(1)
    // Native focus can replace even a prevented click below the summary.
    $.selectRange(document.body.firstChild!.firstChild!, 0)
    pointer(details, "pointerup", 80, 150)
    expect($.anchor).toBe(details)
    expect($.anchorOffset).toBe(1)
    expect($.isGapSelection).toBe(true)
    expect(hasPresentationState(summary, "gap-after-selected")).toBe(true)
    expect(editor.schema.findValidTypesToInsert()).toContain("p")
    details.dispatchEvent(new KeyboardEvent("keydown", {key: "x", bubbles: true, cancelable: true}))
    expect(details.children).toHaveLength(3)
    expect($.anchor).toBe(details.children[1])
  })

  it.each(['<video controls></video>', '<figure><video controls></video></figure>', '<test-widget></test-widget>'])("clicks below a closed summary without revealing hidden content: %s", content => {
    document.body.innerHTML = `<blockquote><p>Before</p><!--keep--><details><summary>Summary</summary>${content}</details></blockquote>`
    const section = document.querySelector("blockquote")!
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    const hidden = details.lastElementChild!
    const authored = editor.toHTML(true)
    vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 60))
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 110, 180, 20))
    vi.spyOn(hidden, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 130, 180, 200))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: hidden, offset: 0} as unknown as CaretPosition)
    expect(pointer(details, "pointerdown", 80, 145).defaultPrevented).toBe(true)
    // A native focus action must not replace the corrected outer gap.
    $.move(summary.firstChild!, 0)
    pointer(details, "pointerup", 80, 145)
    document.dispatchEvent(new Event("selectionchange"))
    expect($.anchor).toBe(section)
    expect($.anchorOffset).toBe(3)
    expect($.detailsGap).toEqual({element: details, placement: "after"})
    expect(details.open).toBe(false)
    expect($.selectedElement).toBeUndefined()
    expect(hasPresentationState(details, "gap-after-selected")).toBe(true)
    expect(editor.toHTML(true)).toBe(authored)
    feature.disable()
    expect(hasPresentationState(details, "gap-after-selected")).toBe(false)
  })

  it("keeps the corrected empty paragraph position when clicking the details indentation", () => {
    document.body.innerHTML = '<details open><summary>Summary</summary><p></p></details>'
    const details = document.querySelector("details")!
    const paragraph = details.querySelector("p")!
    vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 150))
    vi.spyOn(details.querySelector("summary")!, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 110, 180, 20))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 160, 160, 20))
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: document.body, offset: 0} as unknown as CaretPosition)
    expect(pointer(details, "pointerdown", 30, 170).defaultPrevented).toBe(true)
    $.selectRange(document.body, 0)
    pointer(details, "pointerup", 30, 170)
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(paragraph, "empty-selected")).toBe(true)
  })

  it("does not restore a prevented gap click after pointer cancellation", () => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 0, 10)
    $.selectRange(paragraph.firstChild!, 3)
    pointer(paragraph, "pointercancel", 0, 10)
    pointer(paragraph, "pointerup", 0, 10)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(3)
  })

  it("projects a drag over nested SVG text to the outer graphic boundary", () => {
    const paragraph = textDocument()
    document.body.insertAdjacentHTML("beforeend", '<svg><svg><text>graphic label</text></svg></svg>')
    const graphic = document.querySelector("svg")!
    const label = graphic.querySelector("text")!
    const hit = hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    hit.mockReturnValue({offsetNode: label.firstChild!, offset: 3} as unknown as CaretPosition)
    vi.spyOn(graphic, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50, 100, 40))
    pointer(label, "pointermove", 50, 80)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(4)
    pointer(paragraph, "pointermove", 20, 25)
    expect($.isEmpty).toBe(true)
    expect($.anchorOffset).toBe(2)
  })

  it("preserves a text selection inside SVG without changing its contents", () => {
    document.body.innerHTML = '<p>hello</p><svg><svg><text>label</text></svg></svg>'
    const graphic = document.querySelector("svg")!
    const text = graphic.querySelector("text")!.firstChild!
    $.selectRange(text, 2)
    feature.processSelection()
    expect($.selectedElement).toBeUndefined()
    expect(graphic.textContent).toBe("label")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(2)
  })

  it("restores a gap after extending into text and back to its original position", () => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 0, 10)
    expect($.isGapSelection).toBe(true)
    pointer(paragraph, "pointermove", 40, 25)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(paragraph.firstChild)
    pointer(paragraph, "pointermove", 0, 10)
    expect($.isGapSelection).toBe(true)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(paragraph, "gap-before-selected")).toBe(true)
  })

  it("extends a text selection into a gap instead of ignoring the pointer", () => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 30, 25)
    pointer(paragraph, "pointermove", 0, 10)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(3)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(0)
  })

  it("preserves the anchor and backward direction while crossing a one-element range", () => {
    const paragraph = textDocument()
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((_x, y) => ({offsetNode: document.body, offset: y > 50 ? 2 : 1}) as unknown as CaretPosition)
    pointer(paragraph, "pointerdown", 0, 60)
    pointer(paragraph, "pointermove", 0, 45)
    expect($.anchorOffset).toBe(2)
    expect($.focusOffset).toBe(1)
    expect(feature.selectionCaret?.getAttribute("part") ?? "selection-caret-hidden").toContain("selection-caret-hidden")
    pointer(paragraph, "pointermove", 0, 60)
    expect($.isGapSelection).toBe(true)
    expect($.anchorOffset).toBe(2)
  })

  it("shift-drag preserves the existing anchor and restores its initial range", () => {
    const paragraph = textDocument()
    hitTest()
    $.selectRange(paragraph.firstChild!, 1)
    pointer(paragraph, "pointerdown", 30, 25, {shiftKey: true})
    pointer(paragraph, "pointermove", 50, 25)
    expect($.anchorOffset).toBe(1)
    pointer(paragraph, "pointermove", 30, 25)
    expect($.anchorOffset).toBe(1)
    expect($.focusOffset).toBe(3)
  })

  it.each(["open", "closed"] as const)("includes a %s widget only after dragging across its far edge", mode => {
    const paragraph = textDocument()
    const widget = document.querySelector("second-widget")!
    const shadow = widget.attachShadow({mode})
    const surface = document.createElement("span")
    surface.textContent = "private widget text"
    shadow.append(surface)
    const hit = hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    hit.mockReturnValue({offsetNode: surface.firstChild!, offset: 4} as unknown as CaretPosition)
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50, 100, 40))
    pointer(surface, "pointermove", 50, 80)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(1)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    pointer(surface, "pointermove", 50, 91)
    expect($.focusOffset).toBe(2)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    pointer(surface, "pointermove", 50, 80)
    expect($.focusOffset).toBe(1)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    pointer(surface, "pointerup", 50, 80)
    expect(feature.isInDragSelection).toBe(false)
    expect(document.body).not.toHaveClass("◆selection-dragging")
  })

  it.each([false, true])("keeps a bottom-gap drag outside the widget at its top and side margins (contentful: %s)", contentful => {
    if(contentful) editor.schema.extendWidgets([{tagName: "margin-drag-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<p>Before</p><margin-drag-widget><p>Authored content</p></margin-drag-widget>'
    const widget = document.querySelector("margin-drag-widget")!
    widget.attachShadow({mode: "open"}).innerHTML = '<div>Private controls</div><slot></slot>'
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 200, 200))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((_x, y) => ({offsetNode: document.body, offset: y > 300 ? 2 : 0}) as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})

    pointer(document.body, "pointerdown", 110, 315)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(2)
    for(const [x, y] of [[200, 100], [50, 200], [350, 200]]) {
      pointer(document.body, "pointermove", x, y)
      expect($.isEmpty).toBe(true)
      expect($.anchorOffset).toBe(2)
      expect($.focusOffset).toBe(2)
      expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    }
    pointer(document.body, "pointermove", 200, 99)
    expect($.isBackwards).toBe(true)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    pointer(document.body, "pointermove", 50, 200)
    pointer(document.body, "pointerup", 50, 200)
    expect($.isGapSelection).toBe(true)
    expect($.anchorOffset).toBe(2)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
  })

  it.each(["selectionchange", "pointerup"])("retains the gap anchor when native %s collapses a drag into widget text", phase => {
    editor.schema.extendWidgets([{tagName: "gap-range-widget", editingConfig: {content: "flow*", isolating: false}}])
    document.body.innerHTML = '<p>Before</p><gap-range-widget><h2>Title</h2><p>Last paragraph</p></gap-range-widget>'
    const widget = document.querySelector("gap-range-widget")!, paragraph = widget.querySelector("p")!, text = paragraph.firstChild!
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 200, 200))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 200, 160, 80))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((_x, y) => (y > 300
      ? {offsetNode: document.body, offset: 2} : {offsetNode: text, offset: 2}) as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    $.selectGap(widget, "after")
    feature.processSelection()
    pointer(document.body, "pointerdown", 110, 315)
    pointer(document.body, "pointermove", 180, 250)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(text)
    expect($.focusOffset).toBe(2)

    document.getSelection()!.setPosition(text, text.textContent!.length)
    if(phase === "selectionchange") document.dispatchEvent(new Event("selectionchange"))
    else pointer(document.body, "pointerup", 180, 250)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(text)
    expect($.focusOffset).toBe(2)
    expect(document.getSelection()!.isCollapsed).toBe(false)
    if(phase === "selectionchange") pointer(document.body, "pointerup", 180, 250)
  })

  it("does not reveal the top of a long widget while dragging or on release", () => {
    editor.schema.extendWidgets([{tagName: "scroll-range-widget", editingConfig: {content: "flow*", isolating: false}}])
    document.body.innerHTML = '<scroll-range-widget><h2>Title</h2><p>Last paragraph</p></scroll-range-widget>'
    const widget = document.querySelector("scroll-range-widget")!, paragraph = widget.querySelector("p")!, text = paragraph.firstChild!
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(100, -1000, 300, 1400))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 200, 250, 100))
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, -1000, 200, 1400))
    vi.spyOn(document, "caretPositionFromPoint").mockImplementation((_x, y) => (y > 400
      ? {offsetNode: document.body, offset: 1} : {offsetNode: text, offset: 4}) as unknown as CaretPosition)
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    $.selectGap(widget, "after")
    feature.processSelection(undefined, {scrollIntoView: false})
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    const reveal = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    pointer(document.body, "pointerdown", 120, 415)
    pointer(document.body, "pointermove", 180, 250)
    pointer(document.body, "pointerup", 180, 250)
    expect($.anchor).toBe(document.body)
    expect($.focus).toBe(text)
    expect(document.getSelection()!.isCollapsed).toBe(false)
    expect(scroll).not.toHaveBeenCalled()
    expect(reveal).not.toHaveBeenCalled()
  })

  it.each(["pointerup", "pointercancel"])("scrolls a drag only near the pointer edge and stops on %s", end => {
    const paragraph = textDocument()
    hitTest()
    const frames = new Map<number, FrameRequestCallback>()
    let id = 0, scrollY = 100
    const descriptor = Object.getOwnPropertyDescriptor(window, "scrollY")
    Object.defineProperty(window, "scrollY", {configurable: true, get: () => scrollY})
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(callback => {frames.set(++id, callback); return id})
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(key => {frames.delete(key)})
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(options => {scrollY += (options as ScrollToOptions).top ?? 0})
    try {
      pointer(paragraph, "pointerdown", 20, 25)
      pointer(document.body, "pointermove", 50, 100)
      expect(scroll).not.toHaveBeenCalled()
      pointer(document.body, "pointermove", 50, 20)
      const tick = () => {
        const callbacks = Array.from(frames)
        frames.clear()
        callbacks.forEach(([, callback]) => callback(0))
      }
      tick()
      expect(scroll).toHaveBeenCalledWith({left: 0, top: -6, behavior: "instant"})
      scroll.mockClear()
      pointer(document.body, "pointermove", 50, 100)
      tick()
      expect(scroll).not.toHaveBeenCalled()
      pointer(document.body, "pointermove", 50, 20)
      pointer(document.body, end, 50, 20)
      scroll.mockClear()
      tick()
      expect(scroll).not.toHaveBeenCalled()
    }
    finally {
      if(descriptor) Object.defineProperty(window, "scrollY", descriptor)
      else Reflect.deleteProperty(window, "scrollY")
    }
  })

  it("cleans selection markers from a remotely removed selected element", async () => {
    const paragraph = textDocument()
    $.selectElement(paragraph)
    feature.processSelection()
    paragraph.remove()
    editor.doc.doc.transact(() => {})
    await Promise.resolve()
    expect(paragraph).not.toHaveAttribute("class")
    expect(feature.selectionCaret).not.toHaveAttribute("visibility")
  })

  it("keeps selection visuals out of serialized HTML", () => {
    const paragraph = textDocument()
    const authored = editor.toHTML(true)
    hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    pointer(paragraph, "pointermove", 40, 25)
    expect(editor.toHTML(true)).toBe(authored)
    expect(document.querySelector(".◆selection-caret")).toBeNull()
    expect(editor.appendix.querySelector("slot")).not.toBeNull()
  })

  it("safely continues after the original text endpoint is replaced", () => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    paragraph.replaceChildren(document.createTextNode("fresh"))
    expect(() => pointer(paragraph, "pointermove", 40, 25)).not.toThrow()
    expect($.anchor?.isConnected).toBe(true)
    expect($.focus?.isConnected).toBe(true)
  })

  it.each(["pointercancel", "lostpointercapture"])("cleans drag state on %s", type => {
    const paragraph = textDocument()
    hitTest()
    pointer(paragraph, "pointerdown", 20, 25)
    pointer(paragraph, type, 20, 25)
    expect(feature.isInDragSelection).toBe(false)
    expect(feature.dragAnchor).toBeNull()
    expect(document.body).not.toHaveClass("◆selection-dragging")
  })
})
