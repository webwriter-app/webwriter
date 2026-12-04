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

let editor: DOMEditor
let feature: SelectionFeature
let initialParagraph: Element | null = null

/** A capture click completes the native press; a press alone is not capture. */
function pointerClick(target: EventTarget, down: MouseEvent) {
  target.dispatchEvent(down)
  const init = {button: down.button, bubbles: true, composed: true, cancelable: true,
    clientX: down.clientX, clientY: down.clientY, pointerId: (down as PointerEvent).pointerId}
  target.dispatchEvent(down instanceof PointerEvent ? new PointerEvent("pointerup", init) : new MouseEvent("pointerup", init))
  target.dispatchEvent(new MouseEvent("click", init))
}

function middleClick(target: EventTarget, options: MouseEventInit = {}) {
  const init = {button: 1, bubbles: true, composed: true, cancelable: true, ...options}
  const down = new MouseEvent("mousedown", init)
  const up = new MouseEvent("mouseup", init)
  const click = new MouseEvent("auxclick", init)
  target.dispatchEvent(new PointerEvent("pointerdown", {...init, buttons: 4}))
  target.dispatchEvent(down)
  target.dispatchEvent(new PointerEvent("pointerup", init))
  target.dispatchEvent(up)
  target.dispatchEvent(click)
  return {down, up, click}
}

function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, ...init})
  document.dispatchEvent(event)
  return event
}

// Supply client rectangles for rendered text in Happy DOM.
function renderTextRects() {
  vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
    return (/[^ \t\n\r\f]/.test(this.startContainer.textContent ?? "") ? [new DOMRect(0, 0, 10, 10)] : []) as unknown as DOMRectList
  })
}

// Coordinate tests stub native hit testing. Real browser checks also cover
// native painting, pointer capture, and live Range adjustment after mutations.
beforeEach(() => {
  document.body.innerHTML = ""
  document.body.removeAttribute("class")
  document.body.removeAttribute("style")
  document.getSelection()?.removeAllRanges()
  editor = new DOMEditor()
  feature = editor.features.selection
  initialParagraph = document.body.firstElementChild
})

afterEach(() => {
  vi.restoreAllMocks()
  editor.destroy()
})

function appendToBody(...nodes: Node[]) {
  if(initialParagraph?.parentElement === document.body) {
    initialParagraph.replaceWith(...nodes)
    initialParagraph = null
  }
  else document.body.append(...nodes)
}

function el(tag = "p", text = "") {
  const element = document.createElement(tag)
  element.textContent = text
  appendToBody(element)
  return element
}

describe("fullscreen selection caret", () => {
  async function withFullscreenCaret(run: (context: {
    outer: HTMLElement, inner: HTMLElement, first: HTMLElement, divider: HTMLElement,
    fullscreen: (element: Element | null) => void,
    scope: () => HTMLDialogElement | null, modal: Set<HTMLDialogElement>,
  }) => void | Promise<void>) {
    document.body.innerHTML = '<blockquote id="fullscreen-outer"><blockquote id="fullscreen-inner"><p>First</p><hr><p>Second</p></blockquote></blockquote><p>Outside</p>'
    const outer = document.querySelector<HTMLElement>("#fullscreen-outer")!
    const inner = document.querySelector<HTMLElement>("#fullscreen-inner")!
    const first = inner.querySelector<HTMLElement>("p")!
    const divider = inner.querySelector<HTMLElement>("hr")!
    const previous = Object.getOwnPropertyDescriptor(document, "fullscreenElement")
    let fullscreenElement: Element | null = null
    Object.defineProperty(document, "fullscreenElement", {configurable: true, get: () => fullscreenElement})
    const modal = new Set<HTMLDialogElement>()
    const matches = HTMLDialogElement.prototype.matches
    const match = vi.spyOn(HTMLDialogElement.prototype, "matches").mockImplementation(function(this: HTMLDialogElement, selector) {
      return selector === ":modal" || selector === ":modal, :popover-open" ? modal.has(this) : matches.call(this, selector)
    })
    const show = vi.spyOn(HTMLDialogElement.prototype, "showModal").mockImplementation(function(this: HTMLDialogElement) {modal.add(this); this.open = true})
    const close = vi.spyOn(HTMLDialogElement.prototype, "close").mockImplementation(function(this: HTMLDialogElement) {modal.delete(this); this.open = false})
    const scope = () => editor.appendix.querySelector<HTMLDialogElement>("dialog.◆fullscreen-appendix")
    const fullscreen = (element: Element | null) => {
      fullscreenElement = element
      ;(element?.isConnected ? element : document).dispatchEvent(new Event("fullscreenchange", {bubbles: true, composed: true}))
    }
    try { await run({outer, inner, first, divider, fullscreen, scope, modal}) }
    finally {
      fullscreen(null)
      match.mockRestore()
      show.mockRestore()
      close.mockRestore()
      if(previous) Object.defineProperty(document, "fullscreenElement", previous)
      else Reflect.deleteProperty(document, "fullscreenElement")
    }
  }

  it.each([
    ["before", false], ["after", false], ["before", true], ["after", true],
  ] as const)("promotes a gap %s its target when selected during fullscreen=%s", async (placement, duringFullscreen) => {
    await withFullscreenCaret(({outer, divider, fullscreen, scope, modal}) => {
      if(duringFullscreen) fullscreen(outer)
      $.selectGap(divider, placement)
      feature.processSelection()
      const caret = feature.selectionCaret!
      if(!duringFullscreen) fullscreen(outer)
      expect(feature.selectionCaret).toBe(caret)
      expect(caret.getRootNode()).toBe(editor.appendix)
      expect(caret.hasAttribute("popover")).toBe(false)
      expect(scope()!.contains(caret)).toBe(true)
      expect(modal.has(scope()!)).toBe(true)
      expect(caret.getAttribute("part")).toContain("gap-caret")
      expect(caret.getAttribute("visibility")).not.toBe("hidden")
      expect(hasPresentationState(divider, `gap-${placement}-selected`)).toBe(true)
      fullscreen(null)
      expect(feature.selectionCaret).toBe(caret)
      expect(caret.hasAttribute("popover")).toBe(false)
      expect(scope()).toBeNull()
      expect(caret.getAttribute("visibility")).not.toBe("hidden")
    })
  })

  it("promotes the same caret again above nested fullscreen targets", async () => {
    await withFullscreenCaret(({outer, inner, divider, fullscreen, scope, modal}) => {
      $.selectGap(divider, "after")
      feature.processSelection()
      const caret = feature.selectionCaret!
      fullscreen(outer)
      const layer = scope()!
      const showed = vi.mocked(HTMLDialogElement.prototype.showModal).mock.calls.length
      fullscreen(inner)
      expect(feature.selectionCaret).toBe(caret)
      expect(scope()).toBe(layer)
      expect(layer.contains(caret)).toBe(true)
      expect(modal.has(layer)).toBe(true)
      expect(vi.mocked(HTMLDialogElement.prototype.showModal).mock.calls.length).toBeGreaterThan(showed)
      expect(caret.hasAttribute("popover")).toBe(false)
    })
  })

  it("cleans up top-layer presentation when returning from a gap to native text", async () => {
    await withFullscreenCaret(({outer, first, divider, fullscreen, scope, modal}) => {
      fullscreen(outer)
      $.selectGap(divider, "before")
      feature.processSelection()
      const caret = feature.selectionCaret!
      expect(scope()!.contains(caret)).toBe(true)
      expect(modal.has(scope()!)).toBe(true)
      $.move(first.firstChild!, 2)
      feature.processSelection()
      expect(feature.selectionCaret).toBe(caret)
      expect(caret.getAttribute("visibility")).toBe("hidden")
      expect(caret.hasAttribute("popover")).toBe(false)
      expect(modal.has(scope()!)).toBe(true)
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
      expect(hasPresentationState(divider, "gap-before-selected")).toBe(false)
    })
  })

  it("hides the caret safely when fullscreen content and selection endpoints are removed", async () => {
    await withFullscreenCaret(({outer, divider, fullscreen, scope, modal}) => {
      fullscreen(outer)
      $.selectGap(divider, "after")
      feature.processSelection()
      const caret = feature.selectionCaret!
      outer.remove()
      $.move(document.body.querySelector("p")!.firstChild!, 0)
      feature.processSelection()
      fullscreen(null)
      expect(caret.getAttribute("visibility")).toBe("hidden")
      expect(caret.hasAttribute("popover")).toBe(false)
      expect(scope()).toBeNull()
      expect(hasPresentationState(divider, "gap-after-selected")).toBe(false)
    })
  })

  it("closes and removes the promoted caret when the selection feature is disabled", async () => {
    await withFullscreenCaret(({outer, divider, fullscreen, scope, modal}) => {
      fullscreen(outer)
      $.selectGap(divider, "before")
      feature.processSelection()
      const caret = feature.selectionCaret!
      feature.disable()
      expect(caret.isConnected).toBe(false)
      expect(caret.hasAttribute("popover")).toBe(false)
      expect(scope()!.contains(caret)).toBe(false)
      fullscreen(outer)
      expect(feature.selectionCaret).toBeNull()
    })
  })

  it("keeps caret promotion out of authored attributes and shared or serialized HTML", async () => {
    await withFullscreenCaret(({outer, divider, fullscreen, scope, modal}) => {
      editor.doc.syncFromDOM()
      const shared = sharedDOMBody(editor.doc.doc).toString()
      const serialized = editor.toHTML(true)
      const authored = document.body.innerHTML
      fullscreen(outer)
      $.selectGap(divider, "before")
      feature.processSelection()
      const caret = feature.selectionCaret!
      expect(scope()!.contains(caret)).toBe(true)
      expect(modal.has(scope()!)).toBe(true)
      expect(document.body.innerHTML).toBe(authored)
      editor.doc.syncFromDOM()
      expect(sharedDOMBody(editor.doc.doc).toString()).toBe(shared)
      expect(editor.toHTML(true)).toBe(serialized)
      expect(document.body.querySelector("[popover]")).toBeNull()
    })
  })
})

describe("inline popup selection", () => {
  const mount = () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button type="button" popovertarget="note"><b>toggle</b></button><span id="note" popover="auto"><em>Popup text</em></span></span> after</p><p>Other</p>'
    const wrapper = document.querySelector(".ww-popup")!, toggle = wrapper.querySelector("button")!, content = wrapper.querySelector("[popover]")!
    return {wrapper, toggle, content, text: content.querySelector("em")!.firstChild!, before: document.querySelector("p")!.firstChild!, after: document.querySelector("p")!.lastChild!}
  }

  it.each(["button", "[popover]"])("node-selects %s through the breadcrumb path and middle-click cycle", selector => {
    const {toggle, content} = mount()
    const part = selector === "button" ? toggle : content
    const index = Array.from(part.parentNode!.childNodes).indexOf(part)
    feature.actions.selectNode({type: "selectNode", path: [0, 1, index]})
    expect($.selectedElement).toBe(part)
    $.move(document.querySelector("p")!.firstChild!, 0)
    const child = part.querySelector("b, em")!
    middleClick(child)
    expect($.selectedElement).toBe(child)
    middleClick(child)
    expect($.selectedElement).toBe(part)
  })

  it("anchors the node and capture outlines to a popup toggle with an authored anchor name", () => {
    const {toggle} = mount()
    toggle.style.setProperty("anchor-name", "--note")
    for(const select of [() => feature.selectElement(toggle), () => feature.captureElement(toggle)]) {
      select()
      expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-anchored")
      expect(hasAnchorTarget(toggle)).toBe(true)
      expect(toggle.style.getPropertyValue("anchor-name")).toBe("--note")
      expect(editor.features.transformation.target).toBeNull()
      expect(editor.toHTML(true)).not.toContain("◆anchor-target-")
    }
  })

  it.each(["toggle", "wrapper", "toggle text"])("moves Arrow Down from %s to the live popup content", target => {
    const {wrapper, toggle, content, text} = mount()
    if(target === "toggle text") $.move(toggle.querySelector("b")!.firstChild!, 2)
    else if(target === "wrapper") { $.move(wrapper, 0); feature.processSelection() }
    else $.selectElement(toggle)
    const event = new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("releases a captured popup toggle before entering its content", () => {
    const {toggle, text} = mount()
    feature.captureElement(toggle)
    const event = new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true})
    toggle.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(feature.captureSelectedElement).toBeNull()
    expect($.anchor).toBe(text)
  })

  it("returns from the start of popup content to its toggle with Arrow Up", () => {
    const {toggle, content, text} = mount()
    $.move(text, 0)
    editor.features.dialog.refresh()
    const event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it.each(["before", "between", "after"] as const)("shows a structural %s gap inside popup content", placement => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>First</p><p>Second</p></div>'
    const content = document.querySelector<HTMLElement>("[popover]")!
    const [first, second] = Array.from(content.querySelectorAll("p"))
    $.selectGap(placement === "after" ? second : first, placement === "before" ? "before" : "after")
    feature.processSelection()
    editor.features.dialog.refresh()
    expect($.anchor).toBe(content)
    expect($.isGapSelection).toBe(true)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("gap-caret")
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
    expect(hasPresentationState(placement === "after" ? second : first, `gap-${placement === "before" ? "before" : "after"}-selected`)).toBe(true)
  })

  it("returns from the top popup content gap to the toggle with Arrow Up", () => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>First</p><p>Second</p></div>'
    const toggle = document.querySelector("button")!, content = document.querySelector<HTMLElement>("[popover]")!
    content.prepend(document.createComment("keep"), document.createTextNode(" "))
    $.move(toggle.firstChild!, 3)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true}))
    $.selectGap(content.firstElementChild!, "before")
    feature.processSelection()
    expect($.isGapSelection).toBe(true)
    const up = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(up)
    expect(up.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggle.firstChild)
    expect($.anchorOffset).toBe(3)
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it.each(["caret", "node"] as const)("moves Arrow Down from the last popup content %s to its trailing gap", from => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>First</p><p>Last</p></div>'
    const content = document.querySelector<HTMLElement>("[popover]")!, last = content.lastElementChild!
    content.append(document.createTextNode(" "), document.createComment("keep"))
    if(from === "node") $.selectElement(last)
    else $.move(last.firstChild!, last.textContent!.length)
    feature.processSelection()
    const down = new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true})
    document.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect($.anchor).toBe(content)
    expect($.anchorOffset).toBe(Array.from(content.childNodes).indexOf(last) + 1)
    expect($.isGapSelection).toBe(true)
    expect(hasPresentationState(last, "gap-after-selected")).toBe(true)
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it("restores the toggle text offset after entering and leaving popup content", () => {
    const {toggle, content, text} = mount()
    const toggleText = toggle.querySelector("b")!.firstChild!
    $.move(toggleText, 4)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true}))
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
    const up = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(up)
    expect(up.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggleText)
    expect($.anchorOffset).toBe(4)
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it("node-selects an atomic first dialog element on Arrow Down", () => {
    const {toggle, content} = mount()
    content.innerHTML = "<test-widget></test-widget><p>Later</p>"
    $.move(toggle.querySelector("b")!.firstChild!, 2)
    const down = new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true})
    document.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(content.firstElementChild)
    const up = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(up)
    expect(up.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(2)
  })

  it("returns from a selected first content element and a restored empty popup paragraph", () => {
    const {toggle, content} = mount()
    content.innerHTML = "<p>First</p><p>Second</p>"
    $.selectElement(content.firstElementChild!)
    let event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(0)
    content.replaceChildren()
    editor.doc.syncFromDOM()
    expect(content.innerHTML).toBe("<p></p>")
    $.move(content.firstElementChild!, 0)
    event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(0)
  })

  it("leaves Arrow Up inside popup text and after earlier content to native navigation", () => {
    const {content, text} = mount()
    $.move(text, 2)
    const middle = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    editor.features.dialog.captureListeners.keydown!(middle)
    expect(middle.defaultPrevented).toBe(false)
    content.prepend(document.createElement("test-widget"))
    $.move(text, 0)
    const afterWidget = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    editor.features.dialog.captureListeners.keydown!(afterWidget)
    expect(afterWidget.defaultPrevented).toBe(false)
  })

  it("canonicalizes wrapper positions into toggle text positions", () => {
    const {wrapper, toggle} = mount()
    for(const offset of [0, 1]) {
      $.move(wrapper, offset)
      feature.processSelection()
      expect($.isGapSelection).toBe(false)
      expect($.isTextSelection).toBe(true)
      expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
      expect($.anchorOffset).toBe(offset ? 6 : 0)
      expect(hasPresentationState(toggle, "gap-before-selected") || hasPresentationState(toggle, "gap-after-selected")).toBe(false)
    }
    $.move(wrapper, 2)
    feature.processSelection()
    expect($.anchor).toBe(wrapper.parentNode)
    expect($.anchorOffset).toBe(Array.from(wrapper.parentNode!.childNodes).indexOf(wrapper) + 1)
  })

  it.each([["ArrowLeft", 0], ["ArrowRight", 6]] as const)("moves %s from a selected toggle to its text edge", (key, side) => {
    const {wrapper, toggle} = mount()
    $.selectElement(toggle)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(side)
    expect($.isTextSelection).toBe(true)
    expect($.isGapSelection).toBe(false)
  })

  it.each([["ArrowRight", 0, 0], ["ArrowLeft", 1, 6]] as const)("navigates between outer and inner popup text boundaries with %s", (key, outerOffset, innerOffset) => {
    const {wrapper, toggle, before, after} = mount()
    const parent = wrapper.parentNode!, index = Array.from(parent.childNodes).indexOf(wrapper)
    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect($.isGapSelection).toBe(false)
      expect($.isTextSelection).toBe(true)
    }
    $.move(parent, index + outerOffset)
    press(key)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(innerOffset)
    press(key === "ArrowRight" ? "ArrowLeft" : "ArrowRight")
    const neighbor = outerOffset ? after : before
    expect($.anchor).toBe(neighbor)
    expect($.anchorOffset).toBe(outerOffset ? 0 : neighbor.textContent!.length)
  })

  it.each([["ArrowRight", "before", 0], ["ArrowLeft", "after", 6]] as const)("has one outside popup stop when entering from neighboring text with %s", (key, side, innerOffset) => {
    const {wrapper, toggle, before, after} = mount()
    const text = side === "before" ? before : after
    const edge = side === "before" ? text.textContent!.length : 0
    $.move(text, side === "before" ? edge - 1 : 1)
    const press = () => {
      const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    press()
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(edge)
    expect(hasPresentationState(wrapper, side === "after" ? "popup-caret-outside-right" : "popup-caret-outside-left")).toBe(true)
    press()
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(innerOffset)
    expect($.isTextSelection).toBe(true)
    expect($.isGapSelection).toBe(false)
  })

  it.each([["ArrowRight", 0, 0], ["ArrowLeft", 1, 6]] as const)("keeps a paragraph boundary beside a popup with no neighboring text on %s", (key, outerOffset, innerOffset) => {
    const {wrapper, toggle} = mount()
    wrapper.parentNode!.replaceChildren(wrapper)
    const parent = wrapper.parentNode!, index = Array.from(parent.childNodes).indexOf(wrapper)
    $.move(parent, index + outerOffset)
    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    press(key)
    expect($.anchor).toBe(toggle.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(innerOffset)
    press(key === "ArrowRight" ? "ArrowLeft" : "ArrowRight")
    expect($.anchor).toBe(parent)
    expect($.anchorOffset).toBe(index + outerOffset)
  })

  it.each([["ArrowUp", "before", 0], ["ArrowDown", "after", 1]] as const)("selects the paragraph gap %s an edge popup with %s", (key, placement, offset) => {
    const popup = '<span class="ww-popup"><button popovertarget="note">toggle</button></span>'
    document.body.innerHTML = `<p>${placement === "before" ? `${popup} after` : `Before ${popup}`}</p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>`
    const paragraph = document.querySelector("p")!
    $.move(paragraph, placement === "before" ? 0 : paragraph.childNodes.length)
    feature.processSelection()
    expect($.isTextSelection).toBe(true)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(offset)
    expect($.isGapSelection).toBe(true)
    expect(hasPresentationState(paragraph, `gap-${placement}-selected`)).toBe(true)
  })

  it("renders and cleans the four popup boundary carets in the shadow appendix", () => {
    const {wrapper, toggle, after} = mount()
    const parent = wrapper.parentNode!, index = Array.from(parent.childNodes).indexOf(wrapper)
    ;(parent as HTMLElement).style.color = "rgb(37, 48, 59)"
    ;(toggle as HTMLElement).style.color = "rgb(255, 255, 255)"
    ;(toggle as HTMLElement).style.setProperty("anchor-name", "--popup-note")
    vi.spyOn(wrapper, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20, 80, 24))
    const originalRect = Range.prototype.getBoundingClientRect
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(function(this: Range) {
      return toggle.contains(this.startContainer) ? new DOMRect(100, 23, 0, 19) : originalRect.call(this)
    })
    for(const [node, offset, marker] of [
      [parent, index, "◆popup-caret-outside-left"], [toggle.querySelector("b")!.firstChild!, 0, "◆popup-caret-inside-left"],
      [toggle.querySelector("b")!.firstChild!, 6, "◆popup-caret-inside-right"], [parent, index + 1, "◆popup-caret-outside-right"],
    ] as const) {
      $.move(node, offset)
      feature.processSelection()
      expect($.isGapSelection).toBe(false)
      expect(hasPresentationState(wrapper, marker.slice(1))).toBe(true)
      expect((toggle as HTMLElement).style.getPropertyValue("anchor-name")).toBe("--popup-note")
      expect(hasPresentationState(document.body, "popup-boundary-caret")).toBe(true)
      expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-text")
      expect(feature.selectionCaret?.style.getPropertyValue("--popup-caret-height")).toBe("19px")
      expect(feature.selectionCaret?.style.getPropertyValue("--popup-caret-top")).toBe("calc(anchor(top) + 3px)")
      expect(feature.selectionCaret?.style.color).toBe(marker.includes("inside") ? "rgb(255, 255, 255)" : "rgb(37, 48, 59)")
      expect(editor.toHTML(true)).not.toContain("◆popup-caret")
    }
    $.move(after, 2)
    feature.processSelection()
    expect(hasPresentationState(document.body, "popup-boundary-caret")).toBe(false)
    expect(wrapper.className).not.toContain("◆popup-caret")
    expect(feature.selectionCaret?.getAttribute("visibility")).toBe("hidden")
    expect(feature.selectionCaret?.style.color).toBe("")
    expect(feature.selectionCaret?.style.getPropertyValue("--popup-caret-top")).toBe("")
    expect(feature.selectionCaret?.style.getPropertyValue("--popup-caret-height")).toBe("")
  })

  it("leaves modified arrows and unrelated or stale popup targets alone", () => {
    const {toggle, content, before} = mount()
    $.selectElement(toggle)
    const shifted = new KeyboardEvent("keydown", {key: "ArrowDown", shiftKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(shifted)
    expect(shifted.defaultPrevented).toBe(false)
    $.move(before, 1)
    const outside = new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true})
    editor.features.dialog.captureListeners.keydown!(outside)
    expect(outside.defaultPrevented).toBe(false)
    $.selectElement(toggle)
    content.remove()
    const stale = new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true})
    editor.features.dialog.captureListeners.keydown!(stale)
    expect(stale.defaultPrevented).toBe(false)
  })

  it("excludes popup content from a surrounding text selection and clipboard", () => {
    const {content, before, after} = mount()
    $.selectRange(before, 0, after, after.textContent!.length)
    feature.processSelection()
    expect($.excludedFlowElements).toContain(content)
    expect($.slice.textContent).toBe("Before toggle after")
    expect($.copy().textContent).toBe("Before toggle after")
    expect(editor.toHTML(true)).not.toContain("◆flow-excluded")
  })

  it("clamps a document selection that reaches into the dialog after the entire inline popup", () => {
    const {wrapper, content, text, before} = mount()
    const parent = wrapper.parentNode!
    $.selectRange(before, 0, text, 3)
    feature.processSelection()
    expect($.focus).toBe(parent)
    expect($.focusOffset).toBe(Array.from(parent.childNodes).indexOf(wrapper) + 1)
    expect(content.contains($.focus)).toBe(false)
    expect($.copy().textContent).toBe("Before toggle")
  })

  it("keeps Select All within popup content without including the toggle or document", () => {
    const {content, text} = mount()
    $.move(text, 3)
    const event = new KeyboardEvent("keydown", {key: "a", ctrlKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(content)
    expect($.focus).toBe(content)
    expect($.copy().textContent).toBe("Popup text")
    expect($.copy().querySelector(".ww-popup")).toBeNull()
    $.move(content, 0)
    const selectedContent = new KeyboardEvent("keydown", {key: "a", ctrlKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(selectedContent)
    expect($.anchor).toBe(content)
    expect($.focus).toBe(content)
  })

  it("selects words and the first paragraph on repeated clicks inside popup content", async () => {
    const {content, text} = mount()
    $.move(text, 8)
    expect($.anchor).toBe(text)
    expect(text.parentElement!.closest("[popover]")).toBe(content)
    const double = new MouseEvent("dblclick", {button: 0, detail: 2, bubbles: true, cancelable: true})
    text.parentElement!.dispatchEvent(double)
    expect(document.getSelection()!.toString()).toBe("text")
    // Selection state, and the popup visibility it refreshes, is published
    // once in a microtask after a selection change.
    await Promise.resolve()
    expect(hasPresentationState(content, "popup-visible")).toBe(true)

    $.move(text, 3)
    const triple = new MouseEvent("click", {button: 0, detail: 3, bubbles: true, cancelable: true})
    text.parentElement!.dispatchEvent(triple)
    expect(document.getSelection()!.toString()).toBe("Popup text")
    await Promise.resolve()
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it("selects a popup word on the second scoped pointer click", () => {
    const {content, text} = mount()
    const caret = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    const elements = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({offsetNode: text, offset: 8})})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [text.parentElement!, content]})
    try {
      $.move(text, 8)
      for(let count = 0; count < 2; count++) {
        text.parentElement!.dispatchEvent(new PointerEvent("pointerdown", {button: 0, pointerId: 7,
          pointerType: "mouse", clientX: 20, clientY: 20, bubbles: true, cancelable: true}))
        document.body.dispatchEvent(new PointerEvent("pointerup", {button: 0, pointerId: 7,
          pointerType: "mouse", clientX: 20, clientY: 20, bubbles: true}))
      }
      expect(document.getSelection()!.toString()).toBe("text")
      expect(hasPresentationState(content, "popup-visible")).toBe(true)
    }
    finally {
      if(caret) Object.defineProperty(document, "caretPositionFromPoint", caret)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(elements) Object.defineProperty(document, "elementsFromPoint", elements)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it("keeps repeated text selection inside a table cell popup", async () => {
    document.body.innerHTML = '<table><tbody><tr><td><p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>Bubble words</p></div></td><td><p>Other</p></td></tr></tbody></table>'
    const content = document.querySelector(".ww-popup-content")!
    const text = content.querySelector("p")!.firstChild!
    $.move(text, 9)
    content.querySelector("p")!.dispatchEvent(new MouseEvent("dblclick", {button: 0, detail: 2, bubbles: true}))
    expect(document.getSelection()!.toString()).toBe("words")
    await Promise.resolve()
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
    $.move(text, 2)
    content.querySelector("p")!.dispatchEvent(new MouseEvent("click", {button: 0, detail: 3, bubbles: true}))
    expect(document.getSelection()!.toString()).toBe("Bubble words")
    expect(hasPresentationState(content, "popup-visible")).toBe(true)
  })

  it("classifies the popup content and wrapper as selectable nodes", () => {
    const {wrapper, content} = mount()
    $.selectElement(content)
    expect($.isElementSelection).toBe(true)
    feature.processSelection()
    expect($.selectedElement).toBe(content)
    $.selectElement(wrapper)
    expect($.isElementSelection).toBe(true)
  })

  it("prevents insertion into a disconnected or incomplete popup wrapper", () => {
    const {wrapper, content} = mount()
    content.remove()
    $.move(wrapper, 0)
    const input = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
    document.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expect(wrapper.childNodes).toHaveLength(1)
  })

  it("rejects edits that would replace a popup part from outside its content", () => {
    const {wrapper, toggle, before} = mount()
    const edit = () => {
      const event = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      return event
    }
    $.selectElement(toggle)
    expect(edit().defaultPrevented).toBe(true)
    $.selectRange(before, 1, toggle.querySelector("b")!.firstChild!, 2)
    expect(edit().defaultPrevented).toBe(true)
    expect(wrapper.childNodes).toHaveLength(2)
  })
})

describe("gap clicks inside widget pages", () => {
  const originalCaretPosition = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
  const originalElementsFromPoint = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
  beforeEach(() => {
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: vi.fn()})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: vi.fn()})
  })
  afterEach(() => {
    vi.restoreAllMocks()
    for(const [name, descriptor] of [["caretPositionFromPoint", originalCaretPosition], ["elementsFromPoint", originalElementsFromPoint]] as const) {
      if(descriptor) Object.defineProperty(document, name, descriptor)
      else Reflect.deleteProperty(document, name)
    }
  })
  const mount = (mode: ShadowRootMode = "open") => {
    editor.schema.extendWidgets([
      {tagName: "gap-organizer", editingConfig: {content: "gap-organizer-page*"}},
      {tagName: "gap-organizer-page", editingConfig: {content: "flow*"}},
    ])
    document.body.innerHTML = '<gap-organizer><gap-organizer-page><p>Before</p><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100"/></svg><p>After</p></gap-organizer-page></gap-organizer><p>Outside</p>'
    const organizer = document.querySelector("gap-organizer")!, page = document.querySelector("gap-organizer-page")!
    organizer.attachShadow({mode}).innerHTML = '<section><button>Private toolbar</button><slot></slot></section>'
    page.attachShadow({mode: "open"}).innerHTML = '<slot></slot><input value="Private UI">'
    const [before, graphic, after] = Array.from(page.children)
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 300, 400))
    vi.spyOn(before, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 260, 30))
    vi.spyOn(graphic, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 260, 100))
    vi.spyOn(after, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 250, 260, 30))
    editor.features.widget.refresh()
    return {organizer, page, before, graphic, after}
  }

  it.each([
    ["before", "text"], ["after", "text"],
    ["before", "outer host"], ["after", "outer host"],
    ["before", "missing"], ["after", "missing"],
  ] as const)("selects the gap %s a graphic from page whitespace with a %s caret hit", (placement, hit) => {
    const {page, graphic, before, after} = mount()
    const textBlock = placement === "before" ? before : after
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue(hit === "missing" ? null : {
      offsetNode: hit === "outer host" ? document.body : textBlock.firstChild!,
      offset: hit === "outer host" ? 0 : placement === "before" ? 6 : 0,
      getClientRect: () => null,
    })
    vi.spyOn(document, "elementsFromPoint").mockReturnValue([page])
    feature.captureElement(page)
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: placement === "before" ? 90 : 210})
    page.dispatchEvent(event)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}))
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(page)
    expect($.anchorOffset).toBe(placement === "before" ? 1 : 2)
    expect($.isGapSelection).toBe(true)
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
    expect(hasPresentationState(placement === "after" ? graphic : before, "gap-after-selected")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("keeps clicks on slotted text browser managed", () => {
    const {before, page} = mount()
    const text = before.firstChild!
    vi.spyOn(document, "caretPositionFromPoint").mockReturnValue({offsetNode: text, offset: 2, getClientRect: () => null})
    vi.spyOn(document, "elementsFromPoint").mockReturnValue([before, page])
    $.move(text, 2)
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 35})
    before.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
    expect($.anchor).toBe(text)
  })

  it("keeps padding inside a slotted table cell browser managed", () => {
    const {page} = mount()
    page.innerHTML = '<table><tbody><tr><td><p>Cell text</p></td></tr></tbody></table>'
    for(const element of page.querySelectorAll("*")) {
      vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 260, element.localName === "p" ? 30 : 100))
    }
    const cell = page.querySelector("td")!
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 180})
    cell.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
  })

  it.each(["before", "after"] as const)("selects the %s gap through shadow padding around the page slot", placement => {
    const {organizer, page, graphic} = mount()
    page.replaceChildren(graphic)
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 300, 100))
    const padding = organizer.shadowRoot!.querySelector("section")!
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true,
      clientX: 100, clientY: placement === "before" ? 90 : 210})
    padding.dispatchEvent(event)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}))
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(page)
    expect($.anchorOffset).toBe(placement === "before" ? 0 : 1)
    expect(hasPresentationState(graphic, `gap-${placement}-selected`)).toBe(true)
    expect(feature.isCaptureSelection).toBe(false)
  })

  it("leaves toolbar controls beside the page slot private", () => {
    const {organizer} = mount()
    const button = organizer.shadowRoot!.querySelector("button")!
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 90})
    pointerClick(button, event)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.captureSelectedWidget).toBe(organizer)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })

  describe("text-only inline widgets", () => {
    const mountText = (text: string) => {
      editor.schema.extendWidgets([{tagName: "text-gap", editingConfig: {content: "text*"}}])
      document.body.innerHTML = `<p>Fill <text-gap>${text}</text-gap> in</p>`
      const widget = document.querySelector("text-gap")!
      const root = widget.attachShadow({mode: "open"})
      root.innerHTML = '<div class="edit"><slot></slot><button class="remove"></button></div>'
      const edit = root.querySelector(".edit")!, remove = root.querySelector(".remove")!
      vi.spyOn(edit, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 100, 30))
      editor.features.widget.refresh()
      return {widget, edit, remove}
    }

    it("treats the box around slotted text as the widget's content", () => {
      const {widget, edit} = mountText("answer")
      expect(widgetSlotContentFromCoords(30, 30, edit, editor.schema)?.element).toBe(widget)
      expect(widgetSlotContentFromCoords(300, 30, edit, editor.schema)).toBeUndefined()
      const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, clientX: 30, clientY: 30})
      edit.dispatchEvent(event)
      expect(widgetHostForShadowInteraction(event, editor.schema)).toBeNull()
    })

    it("keeps a control inside the box private", () => {
      const {widget, remove} = mountText("answer")
      expect(widgetSlotContentFromCoords(30, 30, remove, editor.schema)).toBeUndefined()
      const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, clientX: 30, clientY: 30})
      remove.dispatchEvent(event)
      expect(widgetHostForShadowInteraction(event, editor.schema)).toBe(widget)
    })

    it("ignores indentation-only whitespace", () => {
      const {edit} = mountText("\n  ")
      expect(widgetSlotContentFromCoords(30, 30, edit, editor.schema)).toBeUndefined()
    })

    it("does not capture-select on light-DOM focusin of the inline widget host", () => {
      const {widget} = mountText("answer")
      const event = new FocusEvent("focusin", {bubbles: true, composed: true})
      widget.dispatchEvent(event)
      expect(feature.captureSelectedWidget).toBeNull()
      expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    })

    it("places caret in padding of an inline text-surface inside a tabindex=-1 outer widget without capture flashing", () => {
      editor.schema.extendWidgets([
        {tagName: "outer-gap-task", editingConfig: {content: "flow+"}},
        {tagName: "text-gap", editingConfig: {content: "text*"}},
      ])
      document.body.innerHTML = `<outer-gap-task><p>Fill <text-gap>answer</text-gap> in</p></outer-gap-task>`
      const outer = document.querySelector("outer-gap-task")!
      const outerRoot = outer.attachShadow({mode: "open"})
      outerRoot.innerHTML = '<div class="card" tabindex="-1"><slot></slot></div>'
      const widget = outer.querySelector("text-gap")!
      const widgetRoot = widget.attachShadow({mode: "open"})
      widgetRoot.innerHTML = '<div class="edit"><slot></slot><button class="remove"></button></div>'
      const edit = widgetRoot.querySelector(".edit")!
      const text = widget.firstChild as Text
      const rectSpy = vi.spyOn(edit, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 120, 30))
      const efpSpy = vi.spyOn(document, "elementFromPoint").mockReturnValue(outer)
      ;(outerRoot as unknown as {elementFromPoint: (x: number, y: number) => Element | null}).elementFromPoint = () => widget
      ;(widgetRoot as unknown as {elementFromPoint: (x: number, y: number) => Element | null}).elementFromPoint = () => edit
      const rangeRectsSpy = vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
        if(this.startContainer !== text || this.endContainer !== text) return [] as unknown as DOMRectList
        const left = 26 + this.startOffset * 8
        const width = (this.endOffset - this.startOffset) * 8
        return [new DOMRect(left, 25, width, 20)] as unknown as DOMRectList
      })
      try {
        editor.features.widget.refresh()
        const pointerdown = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 110, clientY: 30})
        edit.dispatchEvent(pointerdown)
        const mousedown = new MouseEvent("mousedown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 110, clientY: 30})
        edit.dispatchEvent(mousedown)
        expect(pointerdown.defaultPrevented).toBe(true)
        expect(mousedown.defaultPrevented).toBe(true)
        expect(document.getSelection()?.isCollapsed).toBe(true)
        expect(document.getSelection()?.anchorNode).toBe(text)
        expect(document.getSelection()?.anchorOffset).toBe(text.length)
        expect(feature.captureSelectedWidget).toBeNull()
        expect(hasPresentationState(outer, "element-capture-selected")).toBe(false)
        expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
      } finally {
        rangeRectsSpy.mockRestore()
        efpSpy.mockRestore()
        rectSpy.mockRestore()
      }
    })

    it("prevents capture flash on host-targeted vertical-padding repeated and double clicks inside a tabindex=-1 outer widget", () => {
      editor.schema.extendWidgets([
        {tagName: "outer-gap-task", editingConfig: {content: "flow+"}},
        {tagName: "text-gap", editingConfig: {content: "text*"}},
      ])
      document.body.innerHTML = `<outer-gap-task><p>Fill <text-gap>answer</text-gap> in</p></outer-gap-task>`
      const outer = document.querySelector("outer-gap-task")!
      const outerRoot = outer.attachShadow({mode: "open"})
      outerRoot.innerHTML = '<div class="card" tabindex="-1"><slot></slot></div>'
      const widget = outer.querySelector("text-gap")!
      const widgetRoot = widget.attachShadow({mode: "open"})
      widgetRoot.innerHTML = '<div class="edit"><slot></slot><button class="remove"></button></div>'
      const edit = widgetRoot.querySelector(".edit")!
      const text = widget.firstChild as Text
      const rectSpy = vi.spyOn(edit, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 120, 30))
      const efpSpy = vi.spyOn(document, "elementFromPoint").mockReturnValue(widget)
      ;(widgetRoot as unknown as {elementFromPoint: (x: number, y: number) => Element | null}).elementFromPoint = () => widget
      const rangeRectsSpy = vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
        if(this.startContainer !== text || this.endContainer !== text) return [] as unknown as DOMRectList
        const left = 26 + this.startOffset * 8
        const width = (this.endOffset - this.startOffset) * 8
        return [new DOMRect(left, 25, width, 20)] as unknown as DOMRectList
      })
      try {
        editor.features.widget.refresh()
        const down1 = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 45, clientY: 22})
        widget.dispatchEvent(down1)
        const mouse1 = new MouseEvent("mousedown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 45, clientY: 22, detail: 1})
        widget.dispatchEvent(mouse1)
        const up1 = new PointerEvent("pointerup", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 45, clientY: 22})
        widget.dispatchEvent(up1)
        expect(down1.defaultPrevented).toBe(true)
        expect(mouse1.defaultPrevented).toBe(true)
        expect(document.getSelection()?.isCollapsed).toBe(true)
        expect(document.getSelection()?.anchorNode).toBe(text)
        expect(feature.captureSelectedWidget).toBeNull()
        expect(hasPresentationState(outer, "element-capture-selected")).toBe(false)
        expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)

        const down2 = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 45, clientY: 22})
        widget.dispatchEvent(down2)
        const mouse2 = new MouseEvent("mousedown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 45, clientY: 22, detail: 2})
        widget.dispatchEvent(mouse2)
        expect(down2.defaultPrevented).toBe(true)
        expect(mouse2.defaultPrevented).toBe(true)
        expect(feature.captureSelectedWidget).toBeNull()
        expect(hasPresentationState(outer, "element-capture-selected")).toBe(false)
        expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
      } finally {
        rangeRectsSpy.mockRestore()
        efpSpy.mockRestore()
        rectSpy.mockRestore()
      }
    })
  })

  const mountFlat = () => {
    editor.schema.extendWidgets([{tagName: "flat-event", editingConfig: {content: "h2 flow+"}}])
    document.body.innerHTML = '<flat-event style="display: contents">\n<h2 slot="title">Title</h2>\n<p>Body content</p>\n</flat-event>'
    const widget = document.querySelector("flat-event")!, heading = widget.querySelector("h2")!, paragraph = widget.querySelector("p")!
    const shadow = widget.attachShadow({mode: "open"})
    shadow.innerHTML = '<div><button>Private</button><slot name="title"></slot><slot></slot></div>'
    const surface = shadow.querySelector("div")!
    vi.spyOn(surface, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 50, 260, 130))
    vi.spyOn(heading, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 70, 260, 30))
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 130, 260, 30))
    return {widget, heading, paragraph, surface}
  }

  it.each([["above", 60], ["between", 120], ["below", 170]] as const)("addresses the boundary %s flat slotted content without capturing its widget", (_name, y) => {
    const {widget, heading, paragraph, surface} = mountFlat()
    feature.captureElement(widget)
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: y})
    surface.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(y === 60 ? heading : widget)
    expect($.anchorOffset).toBe(y === 60 ? 0 : Array.from(widget.childNodes).indexOf(paragraph) + (y === 170 ? 1 : 0))
    if(y === 60) expect($.isGapSelection).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(widget, "element-selected") || hasPresentationState(widget, "element-capture-selected")).toBe(false)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}))
  })

  it("goes from empty slot padding directly to word selection without a widget capture", () => {
    const {widget, paragraph, surface} = mountFlat()
    $.move(paragraph.firstChild!, 0)
    for(let count = 1; count <= 2; count++) {
      surface.dispatchEvent(new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 120}))
      expect(feature.isCaptureSelection).toBe(false)
      expect(hasPresentationState(widget, "element-selected") || hasPresentationState(widget, "element-capture-selected")).toBe(false)
      surface.dispatchEvent(new MouseEvent("mousedown", {button: 0, detail: count, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 120}))
      surface.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, composed: true, clientX: 100, clientY: 120}))
    }
    surface.dispatchEvent(new MouseEvent("dblclick", {button: 0, detail: 2, bubbles: true, composed: true, clientX: 100, clientY: 120}))
    expect(document.getSelection()!.toString()).toBe("Body")
    expect(paragraph.contains($.anchor)).toBe(true)
    expect(feature.isCaptureSelection).toBe(false)
  })

  it("selects words on repeated padding clicks when pointer capture retargets pointerup to BODY", () => {
    const {widget, paragraph, surface} = mountFlat()
    for(let count = 1; count <= 2; count++) {
      surface.dispatchEvent(new PointerEvent("pointerdown", {pointerId: 12, button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 120}))
      expect(feature.isCaptureSelection).toBe(false)
      expect(hasPresentationState(widget, "element-selected") || hasPresentationState(widget, "element-capture-selected")).toBe(false)
      document.body.dispatchEvent(new PointerEvent("pointerup", {pointerId: 12, button: 0, bubbles: true, composed: true, clientX: 100, clientY: 120}))
    }
    expect(document.getSelection()!.toString()).toBe("Body")
    expect(paragraph.contains($.anchor)).toBe(true)
  })

  it("leaves flat slot content browser managed while keeping its toolbar private", () => {
    const {widget, paragraph, surface} = mountFlat()
    $.move(paragraph.firstChild!, 2)
    const down = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 140})
    surface.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    expect($.anchor).toBe(paragraph.firstChild)
    pointerClick(surface.querySelector("button")!, new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 120}))
    expect(feature.captureSelectedWidget).toBe(widget)
  })

  it("keeps retargeted closed-shadow controls private even beside a graphic", () => {
    const {organizer} = mount("closed")
    const event = new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true, clientX: 100, clientY: 90})
    pointerClick(organizer, event)
    expect(event.defaultPrevented).toBe(false)
    expect(feature.captureSelectedWidget).toBe(organizer)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })
})

describe("widget capture opt-out", () => {
  function mount(nested = false) {
    editor.schema.extendWidgets([{tagName: "capture-opt-out-widget", editingConfig: {content: "flow*"}}])
    const widget = el("capture-opt-out-widget")
    widget.innerHTML = "<p>Authored content</p>"
    const root = widget.attachShadow({mode: "open"})
    root.innerHTML = '<div tabindex="0">Background</div><div data-ww-capture-selection="false"><button type="button">Tab</button></div><input aria-label="Unmarked">'
    const row = root.querySelector("[data-ww-capture-selection]")!
    const input = document.createElement("input")
    input.value = "Page title"
    if(nested) {
      const control = document.createElement("nested-label-control")
      row.append(control)
      control.attachShadow({mode: "open"}).append(input)
    }
    else row.append(input)
    return {widget, root, row, input, background: root.querySelector("div")!, unmarked: root.querySelector<HTMLInputElement>('input[aria-label="Unmarked"]')!}
  }

  const press = {button: 0, pointerId: 31, bubbles: true, composed: true, cancelable: true}

  it.each([false, true])("leaves marked inputs and native editing uncaptured (nested: %s)", nested => {
    const {widget, input} = mount(nested)
    input.dispatchEvent(new PointerEvent("pointerdown", press))
    input.focus()
    input.setSelectionRange(1, 5)
    input.dispatchEvent(new PointerEvent("pointerup", press))
    input.dispatchEvent(new MouseEvent("click", press))
    document.dispatchEvent(new Event("selectionchange"))
    feature.processSelection()
    expect(feature.captureSelectedElement).toBeNull()
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    expect(input.selectionStart).toBe(1)
    expect(input.selectionEnd).toBe(5)
    expect(input.getRootNode() instanceof ShadowRoot && (input.getRootNode() as ShadowRoot).activeElement).toBe(input)
    const key = new KeyboardEvent("keydown", {...press, key: "Backspace"})
    const beforeinput = new InputEvent("beforeinput", {...press, inputType: "deleteContentBackward"})
    input.dispatchEvent(key)
    input.dispatchEvent(beforeinput)
    expect(key.defaultPrevented).toBe(false)
    expect(beforeinput.defaultPrevented).toBe(false)
    expect(widget.textContent).toBe("Authored content")
  })

  it.each([false, true])("does not reacquire capture through programmatic or keyboard focus (nested: %s)", nested => {
    const {widget, input, unmarked} = mount(nested)
    unmarked.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    input.focus()
    input.setSelectionRange(2, 7)
    for(const event of [new Event("selectionchange"), new KeyboardEvent("keyup", {key: "Tab", bubbles: true, composed: true})]) {
      (event.type === "selectionchange" ? document : input).dispatchEvent(event)
      feature.processSelection()
      expect(feature.captureSelectedWidget).toBeNull()
    }
    expect(input.selectionStart).toBe(2)
    expect(input.selectionEnd).toBe(7)
  })

  it("releases background capture on a marked control press without moving the input caret", () => {
    const {widget, input, background} = mount()
    pointerClick(background, new PointerEvent("pointerdown", press))
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    input.dispatchEvent(new PointerEvent("pointerdown", press))
    expect(feature.captureSelectedWidget).toBeNull()
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    input.focus()
    input.setSelectionRange(3, 8)
    input.dispatchEvent(new PointerEvent("pointerup", press))
    input.dispatchEvent(new MouseEvent("click", press))
    feature.processSelection()
    expect(feature.captureSelectedWidget).toBeNull()
    expect(input.selectionStart).toBe(3)
    expect(input.selectionEnd).toBe(8)
    background.focus()
    pointerClick(background, new PointerEvent("pointerdown", press))
    expect(feature.captureSelectedWidget).toBe(widget)
  })

  it("honors marked button ancestors while leaving unmarked controls unchanged", () => {
    const {widget, row, unmarked} = mount()
    const button = row.querySelector("button")!
    const clicked = vi.fn()
    button.addEventListener("click", clicked)
    pointerClick(button, new PointerEvent("pointerdown", press))
    button.focus()
    feature.processSelection()
    expect(clicked).toHaveBeenCalledOnce()
    expect(feature.captureSelectedWidget).toBeNull()
    unmarked.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
  })

  it("allows middle-click selection of the whole widget through a marked input", () => {
    const {widget, input} = mount()
    input.focus()
    middleClick(input)
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.captureSelectedWidget).toBeNull()
    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })
})

describe("contentful widget top-bar capture", () => {
  it("waits for release and click before capture, preserving native control focus", () => {
    const widget = document.createElement("click-widget")
    const input = document.createElement("input")
    input.value = "Date"
    widget.attachShadow({mode: "open"}).append(input)
    appendToBody(widget)
    const init = {button: 0, pointerId: 9, clientX: 20, clientY: 30, bubbles: true, composed: true, cancelable: true}
    input.dispatchEvent(new PointerEvent("pointerdown", init))
    input.focus()
    input.setSelectionRange(1, 3)
    feature.processSelection()
    expect(feature.captureSelectedElement).toBeNull()
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    expect(widget.shadowRoot!.activeElement).toBe(input)
    input.dispatchEvent(new PointerEvent("pointerup", init))
    expect(feature.captureSelectedElement).toBeNull()
    input.dispatchEvent(new MouseEvent("click", init))
    expect(feature.captureSelectedElement).toBe(widget)
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
  })

  it.each(["move", "cancel", "drag", "other-target", "secondary"])("does not capture after a %s press sequence", ending => {
    const widget = document.createElement("click-widget")
    const input = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(input)
    appendToBody(widget)
    const init = {button: ending === "secondary" ? 2 : 0, pointerId: 9, clientX: 20, clientY: 30, bubbles: true, composed: true, cancelable: true}
    input.dispatchEvent(new PointerEvent("pointerdown", init))
    input.focus()
    if(ending === "move") input.dispatchEvent(new PointerEvent("pointermove", {...init, clientX: 80, buttons: 1}))
    if(ending === "cancel") input.dispatchEvent(new PointerEvent("pointercancel", init))
    if(ending === "drag") input.dispatchEvent(new Event("dragstart", {bubbles: true, composed: true}))
    input.dispatchEvent(new PointerEvent("pointerup", init))
    const target = ending === "other-target" ? document.body : input
    target.dispatchEvent(new MouseEvent("click", init))
    feature.processSelection()
    expect(feature.captureSelectedElement).toBeNull()
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })

  it("releases capture when a shadow control blurs and deliberately selects its host", () => {
    editor.schema.extendWidgets([{tagName: "selectable-event", editingConfig: {content: "h2 flow+"}}])
    document.body.innerHTML = '<selectable-event><h2 slot="title">Title</h2><p>Body</p></selectable-event>'
    const widget = document.querySelector("selectable-event")!
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    pointerClick(button, new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true}))
    button.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    button.blur()
    const range = document.createRange()
    range.selectNode(widget)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.isCaptureSelection).toBe(false)
    expect($.selectedElement).toBe(widget)
    expect(feature.selectionCaret!.getAttribute("part")).toContain("selection-caret-node")
    expect(feature.selectionCaret!.getAttribute("part")).not.toContain("selection-caret-capture")
  })

  it("releases shadow button capture when a widget selects newly inserted authored text", () => {
    editor.schema.extendWidgets([{tagName: "hint-task", editingConfig: {content: "flow*"}}])
    const widget = document.createElement("hint-task")
    const root = widget.attachShadow({mode: "open"})
    root.innerHTML = '<button>Add hint</button><slot></slot>'
    appendToBody(widget)
    editor.features.widget.refresh()
    const button = root.querySelector("button")!
    pointerClick(button, new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true}))
    button.focus()
    expect(feature.captureSelectedWidget).toBe(widget)

    const hint = document.createElement("p")
    widget.append(hint)
    document.getSelection()!.setBaseAndExtent(hint, 0, hint, 0)
    feature.processSelection(false, {scrollIntoView: false})

    expect(feature.isCaptureSelection).toBe(false)
    expect(document.getSelection()!.anchorNode).toBe(hint)
    expect(hasPresentationState(hint, "empty-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })

  it("keeps a stale authored caret during shadow focus until the widget changes its range", () => {
    editor.schema.extendWidgets([{tagName: "range-task", editingConfig: {content: "flow*"}}])
    const widget = document.createElement("range-task")
    widget.innerHTML = "<p>Existing text</p>"
    const root = widget.attachShadow({mode: "open"})
    root.innerHTML = '<button>Settings</button><slot></slot>'
    appendToBody(widget)
    editor.features.widget.refresh()
    const button = root.querySelector("button")!, text = widget.querySelector("p")!.firstChild! as Text
    $.move(text, 2)
    const init = {button: 0, pointerId: 9, bubbles: true, composed: true, cancelable: true}
    button.dispatchEvent(new PointerEvent("pointerdown", init))
    button.focus()
    button.dispatchEvent(new PointerEvent("pointerup", init))
    button.dispatchEvent(new MouseEvent("click", init))
    expect(feature.captureSelectedWidget).toBe(widget)

    // Both live ranges follow incidental edits while the private control owns focus.
    text.insertData(0, "New ")
    feature.processSelection(false, {scrollIntoView: false})
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(root.activeElement).toBe(button)

    document.getSelection()!.setBaseAndExtent(text, 1, text, 3)
    feature.processSelection(false, {scrollIntoView: false})
    expect(feature.isCaptureSelection).toBe(false)
    expect(document.getSelection()!.toString()).toBe("ew")
    expect(hasPresentationState(widget.querySelector("p")!, "text-selected")).toBe(true)

    pointerClick(button, new PointerEvent("pointerdown", init))
    expect(feature.captureSelectedWidget).toBe(widget)
  })

  it.each([
    ["open", "document"], ["closed", "document"],
    ["open", "canvas"], ["closed", "canvas"],
    ["open", "slides"], ["closed", "slides"],
  ] as const)("keeps %s host focus in capture in %s when its native range is above the widget", (mode, layout) => {
    editor.schema.extendWidgets([{tagName: "topbar-widget", editingConfig: {content: "flow*"}}])
    const widget = document.createElement("topbar-widget")
    widget.tabIndex = -1
    widget.innerHTML = '<p>Authored content</p>'
    const root = widget.attachShadow({mode})
    root.innerHTML = '<div role="toolbar"><span>Top bar</span></div><slot></slot>'
    appendToBody(widget)
    if(layout !== "document") editor.setDocumentLayout(layout, "document")
    editor.features.widget.refresh()
    const selection = document.getSelection()!
    pointerClick(root.querySelector("span")!, new PointerEvent("pointerdown", {button: 0, bubbles: true, composed: true, cancelable: true}))
    widget.focus()
    selection.setPosition(document.body, 0)
    document.dispatchEvent(new Event("selectionchange"))
    feature.processSelection(false, {scrollIntoView: false})
    const post = vi.spyOn(editor, "postHostMessage")
    editor.postSelectionPath()

    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
    const message = post.mock.calls.at(-1)![0] as {detail: {capture?: boolean, gap?: unknown}}
    expect(message.detail.capture).toBe(true)
    expect(message.detail.gap).toBeUndefined()

    widget.blur()
    $.move(widget.querySelector("p")!.firstChild!, 2)
    document.dispatchEvent(new Event("selectionchange"))
    feature.processSelection(false, {scrollIntoView: false})
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })
})

describe("legacy widget options", () => {
  function widget() {
    editor.schema.extendWidgets([{tagName: "legacy-options-widget", editingConfig: {content: "flow*"}}])
    const host = document.createElement("legacy-options-widget")
    host.innerHTML = '<p>Authored text</p>'
    const root = host.attachShadow({mode: "open"})
    root.innerHTML = '<slot></slot><aside part="options"><input aria-label="Setting"></aside>'
    const panel = root.querySelector<HTMLElement>("aside")!
    const show = vi.fn(), hide = vi.fn()
    Object.defineProperties(panel, {showPopover: {value: show}, hidePopover: {value: hide}})
    return {host, root, panel, show, hide}
  }

  it("keeps the same live options panel open when capture becomes authored text editing", () => {
    const {host, root, panel, show, hide} = widget()
    appendToBody(host)
    editor.features.widget.refresh()
    feature.captureElement(host)
    expect(panel.getAttribute("popover")).toBe("manual")
    expect(show).toHaveBeenCalledOnce()

    $.move(host.querySelector("p")!.firstChild!, 3)
    feature.processSelection(false, {scrollIntoView: false})
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(host, "element-capture-selected")).toBe(false)
    expect(hasPresentationState(host, "widget-options")).toBe(true)
    expect(panel.getRootNode()).toBe(root)
    expect(show).toHaveBeenCalledOnce()
    expect(hide).not.toHaveBeenCalled()

    editor.doc.syncFromDOM()
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    expect(editor.toHTML(true)).not.toMatch(/popover|part=|◆|contenteditable/)

    const outside = document.createElement("p")
    outside.textContent = "Outside"
    document.body.append(outside)
    $.move(outside.firstChild!, 2)
    feature.processSelection(false, {scrollIntoView: false})
    expect(hide).toHaveBeenCalledOnce()
    expect(panel.hasAttribute("popover")).toBe(false)
    expect(hasPresentationState(host, "widget-options")).toBe(false)
  })

  it("shows only the nearest nested widget's panel and restores its attributes on disable", () => {
    const outer = widget(), inner = widget()
    inner.panel.setAttribute("popover", "auto")
    outer.host.append(inner.host)
    appendToBody(outer.host)
    editor.features.widget.refresh()
    feature.captureElement(outer.host)
    $.move(inner.host.querySelector("p")!.firstChild!, 2)
    feature.processSelection(false, {scrollIntoView: false})
    expect(hasPresentationState(outer.host, "widget-options")).toBe(false)
    expect(outer.hide).toHaveBeenCalledOnce()
    expect(hasPresentationState(inner.host, "widget-options")).toBe(true)
    expect(presentationStateElements(document, "widget-options")).toHaveLength(1)

    feature.disable()
    expect(inner.panel.getAttribute("popover")).toBe("auto")
    expect(inner.hide).toHaveBeenCalledOnce()
    expect(hasPresentationState(inner.host, "widget-options")).toBe(false)
  })

  it("cleans up a concurrently removed options owner", async () => {
    const {host, panel, hide} = widget()
    appendToBody(host)
    editor.features.widget.refresh()
    feature.captureElement(host)
    host.remove()
    await new Promise(resolve => setTimeout(resolve))
    expect(hide).toHaveBeenCalledOnce()
    expect(panel.hasAttribute("popover")).toBe(false)
    expect(hasPresentationState(host, "widget-options")).toBe(false)
  })

  it("cleans up when a widget replaces its panel while the popover is opening", () => {
    const {host, panel, show} = widget()
    show.mockImplementation(() => { panel.remove(); throw new Error("Disconnected options") })
    appendToBody(host)
    editor.features.widget.refresh()
    feature.captureElement(host)
    expect(panel.hasAttribute("popover")).toBe(false)
    expect(hasPresentationState(host, "widget-options")).toBe(false)
  })
})

describe("selection preservation across authored DOM shapes", () => {
  it.each(["caret", "element", "gap"])("releases graphic capture when the native selection changes to %s", async next => {
    const graphic = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    graphic.setAttribute("viewBox", "0 0 100 100")
    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside the graphic"
    appendToBody(graphic, paragraph)
    feature.captureElement(graphic)
    expect(feature.captureSelectedElement).toBe(graphic)
    if(next === "caret") document.getSelection()!.setPosition(paragraph.firstChild, 3)
    else if(next === "element") $.selectElement(paragraph)
    else document.getSelection()!.setPosition(document.body, 1)
    const post = vi.spyOn(editor, "postHostMessage")
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()
    const update = post.mock.calls.at(-1)![0] as {type: string, detail: Record<string, unknown>}
    expect(update.type).toBe(selectionChangeEvent)
    expect(update.detail).not.toHaveProperty("graphic")
    expect(update.detail).not.toHaveProperty("capture")
    expect(feature.captureSelectedElement).toBeNull()
    expect(editor.features.graphic.getState()).toBeUndefined()
    expect(hasPresentationState(graphic, "element-capture-selected") || hasPresentationState(graphic, "graphic-grid-visible")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["focus", "focusin"])("preserves graphic capture across temporary native selection loss during %s", type => {
    const graphic = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    appendToBody(graphic)
    feature.captureElement(graphic)
    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside the graphic"
    document.body.append(paragraph)
    document.getSelection()!.removeAllRanges()
    ;(type === "focus" ? window : document.body).dispatchEvent(new FocusEvent(type, {bubbles: type === "focusin"}))
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.captureSelectedElement).toBe(graphic)
    expect($.selectedElement).toBe(graphic)
    expect(editor.features.graphic.getState()).toMatchObject({capture: true})
    // An actual caret in authored content still retires capture and shape input.
    document.getSelection()!.setPosition(paragraph.firstChild, 3)
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.captureSelectedElement).toBeNull()
  })

  it("suppresses appendix context menus without suppressing authored or widget menus, and cleans up", () => {
    const authored = el("p", "Document text")
    const widget = el("menu-widget")
    const widgetInput = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(widgetInput)
    const control = document.createElement("div")
    const button = document.createElement("button")
    const input = document.createElement("input")
    const nested = document.createElement("div")
    const nestedInput = document.createElement("textarea")
    nested.attachShadow({mode: "open"}).append(nestedInput)
    control.append(button, input, nested)
    editor.addAppendix(control)
    const menu = (target: Element) => target.dispatchEvent(new MouseEvent("contextmenu", {
      bubbles: true, composed: true, cancelable: true,
    }))
    expect(menu(button)).toBe(false)
    for(const readOnly of [false, true]) {
      input.readOnly = nestedInput.readOnly = readOnly
      expect(menu(input)).toBe(true)
      expect(menu(nestedInput)).toBe(true)
    }
    expect(menu(authored)).toBe(true)
    for(const value of ["", "true", "plaintext-only"]) {
      const rich = document.createElement("div")
      rich.setAttribute("contenteditable", value)
      rich.innerHTML = '<span>Editable</span><span contenteditable="false">Read only UI</span>'
      nested.shadowRoot!.append(rich)
      expect(menu(rich)).toBe(true)
      expect(menu(rich.firstElementChild!)).toBe(true)
      expect(menu(rich.lastElementChild!)).toBe(false)
    }
    expect(menu(widgetInput)).toBe(true)
    feature.disable()
    expect(menu(button)).toBe(true)
    feature.enable()
    expect(menu(button)).toBe(false)
    editor.destroy()
    expect(menu(button)).toBe(true)
  })

  it.each([
    '<p>before <strong>middle</strong> after</p>',
    '<section><!--keep--><p>before <a href="#target"><em>middle</em></a> after</p></section>',
    '<ul><li><p>before <span>middle</span> after</p></li></ul>',
    '<table><tbody><tr><td><p>before <span>middle</span> after</p></td></tr></tbody></table>',
    '<details open><summary>Title</summary><p>before <span>middle</span> after</p></details>',
  ])("preserves both range directions and a caret in %s", html => {
    document.body.innerHTML = html
    const paragraph = document.querySelector("p")!
    // Adjacent text nodes and comments must remain distinct authored nodes.
    paragraph.insertBefore(document.createTextNode(""), paragraph.firstChild)
    paragraph.append(document.createComment("tail"))
    const before = paragraph.childNodes[1], after = paragraph.childNodes[3]
    const nodes = Array.from(paragraph.childNodes)
    const authored = editor.toHTML(true)
    const selection = document.getSelection()!
    for(const [anchor, anchorOffset, focus, focusOffset] of [
      [before, 2, after, 3], [after, 3, before, 2], [before, 2, before, 2],
    ] as const) {
      selection.setBaseAndExtent(anchor, anchorOffset, focus, focusOffset)
      feature.processSelection(false, {scrollIntoView: false})
      expect(selection.anchorNode).toBe(anchor)
      expect(selection.anchorOffset).toBe(anchorOffset)
      expect(selection.focusNode).toBe(focus)
      expect(selection.focusOffset).toBe(focusOffset)
      expect(Array.from(paragraph.childNodes)).toEqual(nodes)
      expect(editor.toHTML(true)).toBe(authored)
    }
  })

  it.each(["img", "svg", "unknown-selection-widget"])("cleans detached %s selection presentation on disable and reactivation", tag => {
    const target = tag === "svg"
      ? document.createElementNS("http://www.w3.org/2000/svg", tag)
      : document.createElement(tag)
    const paragraph = document.createElement("p")
    paragraph.textContent = "Keep"
    document.body.replaceChildren(target, document.createComment("keep"), paragraph)
    const authored = editor.toHTML(true)
    feature.selectElement(target)
    expect(hasPresentationState(target, "element-selected")).toBe(true)
    expect(editor.toHTML(true)).toBe(authored)
    target.remove()
    feature.disable()
    for(const marker of ["◆element-selected", "◆atomic-range-selected", "◆element-capture-selected", "◆"]) {
      expect(target).not.toHaveClass(marker)
    }
    expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
    feature.enable()
    document.getSelection()!.setPosition(paragraph.firstChild!, 2)
    feature.processSelection(false, {scrollIntoView: false})
    expect(document.getSelection()!.anchorNode).toBe(paragraph.firstChild)
    expect(document.getSelection()!.anchorOffset).toBe(2)
    expect(document.body.lastElementChild).toBe(paragraph)
    expect(editor.toHTML(true)).not.toContain("◆")
  })
})

describe("Alt+Shift+ArrowUp element selection", () => {
  function press(init: KeyboardEventInit = {}, target: EventTarget = document) {
    const event = new KeyboardEvent("keydown", {
      key: "ArrowUp", altKey: true, shiftKey: true, bubbles: true, composed: true, cancelable: true, ...init,
    })
    target.dispatchEvent(event)
    return event
  }

  it.each([
    '<p>before <strong>middle</strong> after</p>',
    '<section><!--keep--><p>before <a href="#target"><em>middle</em></a> after</p></section>',
    '<ul><li><p>before <span>middle</span> after</p></li></ul>',
    '<table><tbody><tr><td><p>before <span>middle</span> after</p></td></tr></tbody></table>',
  ])("selects the text container through inline marks in %s", html => {
    document.body.innerHTML = html
    const paragraph = document.querySelector("p")!
    const text = paragraph.querySelector("strong, em, span")!.firstChild!
    const authored = editor.toHTML(true)
    const nodes = Array.from(paragraph.childNodes)
    const selection = document.getSelection()!
    for(const [anchor, focus] of [[2, 2], [1, 4], [4, 1]]) {
      selection.setBaseAndExtent(text, anchor, text, focus)
      expect(press().defaultPrevented).toBe(true)
      expect($.selectedElement).toBe(paragraph)
      expect(hasPresentationState(paragraph, "element-selected")).toBe(true)
      expect(Array.from(paragraph.childNodes)).toEqual(nodes)
      expect(editor.toHTML(true)).toBe(authored)
      editor.doc.syncFromDOM()
      expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    }
    $.move(text, 1)
    feature.processSelection(false, {scrollIntoView: false})
    expect(hasPresentationState(paragraph, "element-selected")).toBe(false)
  })

  it("uses the current common container across sibling text nodes and after replacement", () => {
    document.body.innerHTML = '<ul><li><!--keep--><p>First</p><p>Last</p></li></ul>'
    const item = document.querySelector("li")!
    $.selectRange(item.querySelector("p")!.firstChild!, 1, item.lastChild!.firstChild!, 2)
    expect(press().defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(item)
    const replacement = document.createElement("li")
    replacement.textContent = "Replacement"
    item.replaceWith(replacement)
    $.move(replacement.firstChild!, 2)
    expect(press().defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(replacement)
    expect(hasPresentationState(item, "element-selected")).toBe(false)
  })

  it("selects an atomic widget host and leaves its shadow keyboard events alone", () => {
    document.body.innerHTML = '<unknown-selection-widget><p>Private content</p></unknown-selection-widget>'
    const widget = document.body.firstElementChild!
    $.move(widget.firstChild!.firstChild!, 2)
    expect(press().defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widget)
    const input = document.createElement("input")
    widget.attachShadow({mode: "open"}).append(input)
    const paragraph = el("p", "Keep selection")
    $.move(paragraph.firstChild!, 2)
    expect(press({}, input).defaultPrevented).toBe(false)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(2)
  })

  it.each([
    {altKey: false}, {shiftKey: false}, {ctrlKey: true}, {metaKey: true}, {isComposing: true},
  ])("leaves other shortcuts and composition alone: %j", init => {
    const paragraph = el("p", "Keep selection")
    $.move(paragraph.firstChild!, 2)
    expect(press(init).defaultPrevented).toBe(false)
    expect($.anchor).toBe(paragraph.firstChild)
    expect($.anchorOffset).toBe(2)
  })

  it("leaves handled events, absent ranges, root ranges, and existing element selections alone", () => {
    const paragraph = el("p", "Keep selection")
    $.move(paragraph.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {key: "ArrowUp", altKey: true, shiftKey: true, cancelable: true})
    event.preventDefault()
    feature.activeListeners.keydown!(event)
    expect($.anchor).toBe(paragraph.firstChild)
    document.getSelection()!.removeAllRanges()
    expect(press().defaultPrevented).toBe(false)
    const last = document.createElement("p")
    last.textContent = "Last"
    document.body.append(last)
    $.selectRange(paragraph.firstChild!, 1, last.firstChild!, 2)
    expect(press().defaultPrevented).toBe(false)
    expect($.anchor).toBe(paragraph.firstChild)
    feature.selectElement(paragraph)
    expect(press().defaultPrevented).toBe(false)
    expect($.selectedElement).toBe(paragraph)
  })
})

describe("figure node selection", () => {
  it.each(["ltr", "rtl"])("aligns the empty flow caret with the %s content edge beside a lone float", direction => {
    document.body.innerHTML = '<audio controls style="float:right"></audio>'
    document.body.style.cssText = `direction:${direction};padding:24px 32px 16px 40px;border:2px solid`
    try {
      $.move(document.body, 0)
      feature.processSelection(undefined, {scrollIntoView: false})
      const caret = feature.emptyDocumentCaret as HTMLElement
      expect(caret.style.getPropertyValue("--empty-caret-left")).toBe(direction === "rtl" ? "calc(anchor(right) - 34px)" : "calc(anchor(left) + 42px)")
      expect(caret.style.getPropertyValue("--empty-caret-top")).toBe("calc(anchor(top) + 26px)")
      expect(caret.getRootNode()).toBe(editor.appendix)
      expect(editor.toHTML(true)).not.toContain("◆")
      document.body.style.paddingTop = "48px"
      feature.processSelection(undefined, {scrollIntoView: false})
      expect(caret.style.getPropertyValue("--empty-caret-top")).toBe("calc(anchor(top) + 50px)")
    }
    finally { document.body.style.cssText = "" }
  })

  it.each(["left", "right"])("clicks outside a lone %s-floated figure to select document start", side => {
    document.body.innerHTML = `<figure style="float:${side}"><img><figcaption>Keep</figcaption></figure>`
    const figure = document.querySelector("figure")!
    $.selectElement(figure)
    feature.processSelection(undefined, {scrollIntoView: false})
    const caretHitTest = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => null})
    try {
      for(let click = 0; click < 2; click++) {
        const event = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, clientX: 20, clientY: 100})
        document.body.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        document.body.dispatchEvent(new MouseEvent("pointerup", {bubbles: true, clientX: 20, clientY: 100}))
        expect($.anchor).toBe(document.body)
        expect($.anchorOffset).toBe(0)
        expect($.isEmptyDocumentSelection).toBe(true)
        expect(hasPresentationState(figure, "element-selected")).toBe(false)
        expect(feature.emptyDocumentCaret).not.toBeNull()
        expect(editor.toHTML(true)).not.toContain("◆")
      }
    }
    finally {
      if(caretHitTest) Object.defineProperty(document, "caretPositionFromPoint", caretHitTest)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
    }
  })

  it("selects and hovers the wrapper through a content path while keeping captions editable", () => {
    document.body.innerHTML = '<figure><picture><img src="image.png"></picture><figcaption>Label</figcaption></figure>'
    const figure = document.querySelector("figure")!
    feature.actions.selectNode({type: "selectNode", path: [0, 0]})
    expect($.selectedElement).toBe(figure)
    expect(hasPresentationState(figure, "element-selected")).toBe(true)
    expect(hasPresentationState(document.querySelector("picture")!, "element-selected")).toBe(false)
    feature.actions.hoverNode({type: "hoverNode", path: [0, 0]})
    expect(hasPresentationState(figure, "element-hovered")).toBe(true)
    feature.actions.selectNode({type: "selectNode", path: [0, 1]})
    expect($.selectedElement).toBeUndefined()
    expect($.anchor).toBe(document.querySelector("figcaption"))
    expect(hasPresentationState(figure, "element-selected")).toBe(false)
  })
})

describe("captioned element gap selection", () => {
  it.each(["figure", "table"])("leaves the outer caption edges of a %s through gaps", tag => {
    for(const above of [true, false]) {
      document.body.innerHTML = tag === "figure"
        ? above ? '<figure><figcaption>Label</figcaption><p>Body</p></figure>' : '<figure><p>Body</p><figcaption>Label</figcaption></figure>'
        : `<table><caption style="caption-side: ${above ? "top" : "bottom"}">Label</caption><tbody><tr><td>Cell</td></tr></tbody></table>`
      const owner = document.querySelector(tag)!, caption = owner.querySelector("figcaption, caption")!
      $.move(caption.firstChild!, above ? 0 : -1)
      const event = new KeyboardEvent("keydown", {key: above ? "ArrowUp" : "ArrowDown", bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect($.captionedGap).toEqual({element: owner, placement: above ? "before" : "after"})
    }
  })

  it.each(["figure", "table"])("paints gaps and navigates out of a selected %s", tag => {
    document.body.innerHTML = tag === "figure" ? '<blockquote>before<figure><p>Body</p><figcaption>Label</figcaption></figure>after</blockquote>' : '<blockquote>before<table><caption>Label</caption><tbody><tr><td>Cell</td></tr></tbody></table>after</blockquote>'
    const target = document.querySelector(tag)!
    for(const [key, placement] of [["ArrowUp", "before"], ["ArrowDown", "after"]] as const) {
      feature.selectElement(target)
      const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect($.isGapSelection).toBe(true)
      expect(hasPresentationState(target, `gap-${placement}-selected`)).toBe(true)
    }
  })
})

describe.each(["canvas", "slides"] as const)("transformed hover outlines in %s", mode => {
  afterEach(() => { document.body.className = ""; vi.restoreAllMocks() })
  it("uses the nested image's rotated box while its Details item owns the controls", () => {
    document.body.innerHTML = '<details open><summary>Heading</summary><picture><img></picture></details>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const details = document.querySelector("details")!, picture = details.querySelector("picture")!
    details.style.cssText += ";width:200px;height:160px;rotate:90deg"
    picture.style.cssText = "width:180px;height:100px"
    vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 100, 160, 200))
    vi.spyOn(picture, "getBoundingClientRect").mockReturnValue(new DOMRect(90, 110, 100, 180))
    feature.captureElement(picture)
    expect(editor.features.transformation.target).toBe(details)
    const caret = feature.selectionCaret!
    expect(caret.style.width).toBe("180px")
    expect(caret.style.height).toBe("100px")
    const {a, b} = new DOMMatrix(caret.style.transform)
    expect(Math.atan2(b, a)).toBeCloseTo(Math.PI / 2)
  })

  it.each(["pointer", "breadcrumb", "style"] as const)("tracks rotated widgets through %s hover and clears geometry", async source => {
    const widget = el("demo-widget", "Content") as HTMLElement
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    Object.assign(widget.style, {width: "160px", height: "80px", transformOrigin: "0 0"})
    widget.style.setProperty("rotate", "30deg")
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(60, 100, 178.56, 149.28))
    if(source === "pointer") widget.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    else if(source === "breadcrumb") feature.actions.hoverNode({type: "hoverNode", path: pathFromNode(document.body, widget)})
    else feature.showStyleTargetHover(widget)
    const caret = feature.hoverCaret!
    const expectGeometry = () => {
      const {styles} = editor.features.transformation.boxGeometry(widget)
      for(const [property, value] of Object.entries(styles)) {
        expect(caret.style.getPropertyValue(property)).toBe(value)
        expect(caret.style.getPropertyPriority(property)).toBe("important")
      }
      expect(caret.style.width).toBe("160px")
      expect(caret.style.height).toBe("80px")
      expect(new DOMMatrix(caret.style.transform).b).not.toBe(0)
    }
    expectGeometry()
    const original = caret.style.transform
    widget.style.setProperty("rotate", "90deg")
    if(mode === "canvas") editor.features.canvas.actions.navigateCanvas({type: "navigateCanvas", operation: "zoom-in"})
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expectGeometry()
    expect(caret.style.transform).not.toBe(original)
    expect(caret.getRootNode()).toBe(editor.appendix)
    expect(editor.toHTML(true)).not.toContain("hover-caret")
    if(source === "pointer") widget.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, relatedTarget: document.body}))
    else if(source === "breadcrumb") feature.actions.hoverNode({type: "hoverNode", path: null})
    else feature.showStyleTargetHover(null)
    expect(caret.style.transform).toBe("")
    expect(caret.style.getPropertyValue("position-anchor")).toBe("")
    expect(caret.getAttribute("part")).not.toContain("hover-caret-transformed")
    expect(widget.className).not.toContain("hovered")
  })

  it("suppresses hover on a selected root and restores it after deselection", async () => {
    const item = el("p", "Content")
    const other = el("p", "Other content")
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    feature.selectElement(item)
    item.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    const caret = feature.hoverCaret!
    expect(caret.getAttribute("part")).toContain("hover-caret-selected-root")

    other.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selected-root")
    item.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(caret.getAttribute("part")).toContain("hover-caret-selected-root")
    $.move(item.firstChild!, 1)
    feature.processSelection()
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selected-root")
    feature.selectElement(item)
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(caret.getAttribute("part")).toContain("hover-caret-selected-root")
    item.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, relatedTarget: document.body}))
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selected-root")
  })

  it("cleans hover geometry and markers when the hovered item is replaced", async () => {
    const item = el("p", "Content") as HTMLElement
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    item.style.setProperty("rotate", "45deg")
    feature.actions.hoverNode({type: "hoverNode", path: pathFromNode(document.body, item)})
    const caret = feature.hoverCaret!
    expect(caret.style.transform).not.toBe("")
    item.replaceWith(document.createElement("p"))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(caret.style.transform).toBe("")
    expect(item.className).not.toContain("◆element-hovered")
    expect(caret.getAttribute("part")).not.toContain("hover-caret-transformed")
    feature.disable()
    expect(editor.appendix.querySelector(".◆hover-caret")).toBeNull()
  })
})

describe("document hover outlines around native floats", () => {
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  const rect = (element: HTMLElement, x: number, y: number, width: number, height: number) =>
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, width, height))
  const hover = (target: HTMLElement, source: "pointer" | "breadcrumb" = "pointer") => {
    if(source === "pointer") target.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    else feature.actions.hoverNode({type: "hoverNode", path: pathFromNode(document.body, target)})
    return feature.hoverCaret!
  }

  it("hovers the breadcrumb's authored quote and clears its presentation on leaving", () => {
    const quote = el("blockquote", "A quotation")
    const authored = editor.toHTML(true)
    feature.actions.hoverSection({type: "hoverSection", path: pathFromNode(document.body, quote)})
    expect(hasPresentationState(quote, "element-hovered")).toBe(true)
    expect(editor.toHTML(true)).toBe(authored)

    feature.actions.hoverSection({type: "hoverSection", path: null})
    expect(hasPresentationState(quote, "element-hovered")).toBe(false)
  })

  it("reuses float candidates while reading live boxes and invalidates direct DOM changes before observer delivery", () => {
    const target = el("p", "text") as HTMLElement
    const float = el("aside") as HTMLElement
    rect(target, 0, 0, 100, 80)
    rect(float, 0, 0, 30, 30)
    const query = vi.spyOn(document.body, "querySelectorAll")
    // Discovery tests every element or, when float sources are selectable, only those.
    const scans = () => query.mock.calls.filter(([selector]) => selector === "*" || String(selector).includes('[style*="float"]')).length
    expect(feature.floatExclusions(target)).toHaveLength(0)
    const initial = scans()
    for(let i = 0; i < 5; i++) expect(feature.floatExclusions(target)).toHaveLength(0)
    expect(scans()).toBe(initial)
    setPresentationState(target, "element-hovered")
    feature.floatExclusions(target)
    expect(scans()).toBe(initial)
    float.style.float = "left"
    expect(feature.floatExclusions(target)).toHaveLength(1)
    expect(scans()).toBe(initial + 1)
    float.remove()
    expect(feature.floatExclusions(target)).toHaveLength(0)
    document.body.append(float)
    expect(feature.floatExclusions(target)).toHaveLength(1)
    feature.disable()
    expect(target.className).not.toContain("◆")
  })

  it("states native hover and its suppression on the outline instead of through BODY:has(:hover)", () => {
    const paragraph = el("p", "text") as HTMLElement
    const figure = el("figure") as HTMLElement
    figure.innerHTML = "<img><figcaption>Caption</figcaption>"
    const caption = figure.querySelector("figcaption")!
    const parts = () => (feature.hoverCaret!.getAttribute("part") ?? "").split(/\s+/)

    paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(parts()).toContain("hover-caret-native")
    expect(parts()).not.toContain("hover-caret-suppressed")

    paragraph.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, relatedTarget: caption}))
    caption.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(parts()).toContain("hover-caret-native")
    expect(parts()).toContain("hover-caret-suppressed")

    caption.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, relatedTarget: null}))
    expect(parts()).not.toContain("hover-caret-native")
    expect(parts()).not.toContain("hover-caret-suppressed")

    paragraph.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    feature.disable()
    expect(paragraph.outerHTML).not.toContain("hover")
  })

  it("tests only elements a float declaration can match and every element when a sheet is unreadable", () => {
    const target = el("p", "text") as HTMLElement
    const others = Array.from({length: 20}, () => el("p", "unrelated") as HTMLElement)
    const float = el("aside") as HTMLElement
    rect(target, 0, 0, 100, 80)
    rect(float, 0, 0, 30, 30)
    const style = document.createElement("style")
    style.textContent = "aside { float: left }"
    document.head.append(style)
    const computed = getComputedStyle
    const tested = new Set<Element>()
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) => {
      tested.add(element)
      return element === float ? {float: "left", marginLeft: "0", marginRight: "0", marginTop: "0", marginBottom: "0"} as CSSStyleDeclaration : computed(element, pseudo)
    })
    try {
      expect(feature.floatExclusions(target)).toHaveLength(1)
      expect(others.filter(other => tested.has(other))).toHaveLength(0)

      // A nested rule is queried without its parent, which only widens it.
      const rule = style.sheet!.cssRules[0] as CSSStyleRule
      const nested = (selectorText: string) => ({selectorText, style: {getPropertyValue: (name: string) => name === "float" ? "right" : ""}})
      Object.defineProperty(rule, "cssRules", {configurable: true, value: [nested("> .note, .other")]})
      window.dispatchEvent(new Event("resize"))
      tested.clear()
      expect(feature.floatExclusions(target)).toHaveLength(1)
      expect(others.filter(other => tested.has(other))).toHaveLength(0)

      // A negated parent cannot be widened, so every element is tested.
      Object.defineProperty(rule, "cssRules", {configurable: true, value: [nested(":not(&) > p")]})
      window.dispatchEvent(new Event("resize"))
      tested.clear()
      expect(feature.floatExclusions(target)).toHaveLength(1)
      expect(others.every(other => tested.has(other))).toBe(true)
    }
    finally { style.remove() }
  })

  it("rediscovers CSSOM float changes after cache expiry and on resize", () => {
    const target = el("p", "text") as HTMLElement
    const float = el("aside") as HTMLElement
    rect(target, 0, 0, 100, 80)
    rect(float, 0, 0, 30, 30)
    const style = document.createElement("style")
    style.textContent = "aside { float: none }"
    document.head.append(style)
    const rule = style.sheet!.cssRules[0] as CSSStyleRule
    // Happy DOM does not invalidate its style cache for CSSOM writes. Native
    // Chrome benchmarks cover the actual stylesheet; expose its current value here.
    const computed = getComputedStyle
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) =>
      element === float ? {float: rule.style.float} as CSSStyleDeclaration : computed(element, pseudo))
    const clock = vi.spyOn(performance, "now").mockReturnValue(0)
    try {
      expect(feature.floatExclusions(target)).toHaveLength(0)
      rule.style.float = "left"
      clock.mockReturnValue(251)
      expect(feature.floatExclusions(target)).toHaveLength(1)
      rule.style.float = "none"
      window.dispatchEvent(new Event("resize"))
      expect(feature.floatExclusions(target)).toHaveLength(0)
    }
    finally { clock.mockRestore(); style.remove() }
  })

  it.each(["left", "right"] as const)("cuts a %s float out of a sibling's hover outline", side => {
    const float = el("aside") as HTMLElement
    const target = el("p", "text") as HTMLElement
    float.style.float = side
    float.style.margin = "5px"
    rect(float, side === "left" ? 0 : 60, 0, 40, 50)
    rect(target, 0, 0, 100, 80)

    const caret = hover(target)
    const outline = caret.querySelector<SVGSVGElement>('[part~="hover-float-outline"]')

    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    expect(outline).toBeInstanceOf(SVGSVGElement)
    expect(outline?.querySelector("mask rect")?.getAttribute("fill")).toBe("white")
    expect(outline?.querySelector("mask path")?.getAttribute("fill")).toBe("black")
    expect(outline?.querySelector("path")?.getAttribute("d")).toContain("M")
    expect(outline?.querySelector("mask path")?.getAttribute("d")).toContain(side === "left" ? "45" : "55")
    expect(caret.style.width).toBe("100px")
    expect(editor.toHTML(true)).not.toContain("hover-float-outline")
  })

  it("cuts two overlapping floats and leaves a floated hover target's own outline intact", () => {
    const firstFloat = el("aside") as HTMLElement
    const target = el("p", "text") as HTMLElement
    const secondFloat = el("aside") as HTMLElement
    firstFloat.style.float = "left"
    secondFloat.style.float = "right"
    rect(firstFloat, 0, 0, 30, 30)
    rect(target, 0, 0, 100, 80)
    rect(secondFloat, 70, 40, 30, 30)

    const caret = hover(target)
    expect(caret.querySelectorAll('[part~="hover-float-outline"]')).toHaveLength(1)
    expect(caret.querySelectorAll('[part~="hover-float-outline"] mask path')).toHaveLength(2)

    hover(firstFloat, "breadcrumb")
    expect(caret.getAttribute("part")).not.toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).toBeNull()
    expect(caret.style.width).toBe("")
    expect(caret.style.getPropertyValue("position-anchor")).toBe("")
  })

  it("does not add float cutouts without overlap and refreshes them with live geometry", async () => {
    const float = el("blockquote") as HTMLElement
    const target = el("p", "text") as HTMLElement
    float.style.float = "left"
    const floatRect = rect(float, 150, 0, 30, 30)
    const targetRect = rect(target, 0, 0, 100, 80)
    const caret = hover(target, "breadcrumb")
    expect(caret.getAttribute("part")).not.toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).toBeNull()

    floatRect.mockReturnValue(new DOMRect(0, 0, 30, 30))
    await frame()
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    const outline = caret.querySelector('[part~="hover-float-outline"] > path')!
    const before = outline.getAttribute("d")
    targetRect.mockReturnValue(new DOMRect(0, 0, 120, 80))
    await frame()
    expect(caret.style.width).toBe("120px")
    expect(caret.querySelector('[part~="hover-float-outline"] > path')?.getAttribute("d")).not.toBe(before)
  })

  it("clears float outline state after a float is removed, the target changes, hover ends, or hover is disabled", async () => {
    const float = el("blockquote") as HTMLElement
    const target = el("p", "text") as HTMLElement
    const next = el("p", "next") as HTMLElement
    float.style.float = "left"
    rect(float, 0, 0, 30, 30)
    rect(target, 0, 0, 100, 80)
    rect(next, 200, 0, 100, 80)
    const caret = hover(target, "breadcrumb")
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")

    float.remove()
    await frame()
    expect(caret.getAttribute("part")).not.toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).toBeNull()

    document.body.append(float)
    rect(float, 0, 0, 30, 30)
    hover(next, "breadcrumb")
    expect(caret.getAttribute("part")).not.toContain("hover-caret-floats")

    hover(target, "breadcrumb")
    target.remove()
    await frame()
    expect(caret.getAttribute("part")).not.toContain("hover-caret-floats")
    expect(caret.querySelector('[part~="hover-float-outline"]')).toBeNull()

    feature.actions.hoverNode({type: "hoverNode", path: null})
    expect(caret.querySelector('[part~="hover-float-outline"]')).toBeNull()
    document.body.append(target)
    hover(target, "breadcrumb")
    expect(caret.getAttribute("part")).toContain("hover-caret-floats")
    feature.disable()
    expect(editor.appendix.querySelector("[part~='hover-float-outline']")).toBeNull()
  })
})

describe("selected outlines around native floats", () => {
  const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
  const rect = (element: HTMLElement, x: number, y: number, width: number, height: number) =>
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(x, y, width, height))

  const outline = () => feature.selectionCaret?.querySelector<SVGSVGElement>('[part~="selection-float-outline"]') ?? null

  it.each(["left", "right"] as const)("masks a %s float around a selected element", side => {
    const float = el("blockquote") as HTMLElement
    const target = el("p", "selected") as HTMLElement
    float.style.float = side
    float.style.margin = "5px"
    target.style.width = "100px"
    target.style.height = "80px"
    rect(float, side === "left" ? 0 : 60, 0, 40, 50)
    rect(target, 0, 0, 100, 80)
    const authored = editor.toHTML(true)

    feature.selectElement(target)
    const caret = feature.selectionCaret!
    const selectionOutline = outline()

    expect(caret.getAttribute("part")).toContain("selection-caret-floats")
    expect(selectionOutline).toBeInstanceOf(SVGSVGElement)
    expect(selectionOutline?.getAttribute("part")).toContain("selection-float-outline")
    expect(selectionOutline?.querySelector("mask path")?.getAttribute("fill")).toBe("black")
    expect(selectionOutline?.querySelector("mask path")?.getAttribute("d")).toContain(side === "left" ? "45" : "55")
    expect(selectionOutline?.querySelector("mask")?.id).toBe("◆selection-float-mask")
    expect(selectionOutline?.querySelector("mask")?.id).not.toBe("◆hover-float-mask")
    expect(caret.querySelectorAll(".◆capture-edge")).toHaveLength(4)
    expect(editor.toHTML(true)).toBe(authored)
    expect(JSON.stringify(editor.doc.body.toJSON())).not.toContain("selection-float")
    expect(editor.appendix.contains(selectionOutline)).toBe(true)
  })

  it("masks multiple floats, refreshes live geometry, and leaves a floated selection's native outline intact", async () => {
    const firstFloat = el("blockquote") as HTMLElement
    const target = el("p", "selected") as HTMLElement
    const secondFloat = el("blockquote") as HTMLElement
    firstFloat.style.float = "left"
    secondFloat.style.float = "right"
    target.style.width = "100px"
    target.style.height = "80px"
    const firstRect = rect(firstFloat, 0, 0, 30, 30)
    rect(target, 0, 0, 100, 80)
    const secondRect = rect(secondFloat, 70, 40, 30, 30)

    feature.selectElement(target)
    const caret = feature.selectionCaret!
    expect(caret.getAttribute("part")).toContain("selection-caret-floats")
    expect(outline()?.querySelectorAll("mask path")).toHaveLength(2)
    const outlinePath = () => Array.from(outline()?.children ?? []).find(child => child.localName === "path")
    const before = outlinePath()?.getAttribute("d")

    firstRect.mockReturnValue(new DOMRect(150, 0, 30, 30))
    secondRect.mockReturnValue(new DOMRect(0, 0, 30, 30))
    await frame()
    expect(outline()?.querySelectorAll("mask path")).toHaveLength(1)
    expect(outlinePath()?.getAttribute("d")).not.toBe(before)

    feature.selectElement(secondFloat)
    expect(caret.getAttribute("part")).not.toContain("selection-caret-floats")
    expect(outline()).toBeNull()
    expect(secondFloat.style.float).toBe("right")
  })

  it("cleans selection float geometry on removal, selection changes, and disable", async () => {
    const float = el("aside") as HTMLElement
    const target = el("p", "selected") as HTMLElement
    const other = el("p", "other") as HTMLElement
    float.style.float = "left"
    target.style.width = "100px"
    target.style.height = "80px"
    rect(float, 0, 0, 30, 30)
    rect(target, 0, 0, 100, 80)
    rect(other, 110, 0, 100, 80)
    feature.captureElement(target)
    const caret = feature.selectionCaret!
    const edgeParts = [...caret.querySelectorAll(".◆capture-edge")].map(edge => edge.getAttribute("part"))
    expect(caret.getAttribute("part")).toContain("selection-caret-floats")
    expect(caret.querySelectorAll(".◆capture-edge")).toHaveLength(4)
    expect(caret.querySelectorAll('[part~="selection-capture-edge"]')).toHaveLength(4)

    float.remove()
    await frame()
    expect(caret.getAttribute("part")).not.toContain("selection-caret-floats")
    expect(outline()).toBeNull()

    document.body.append(float)
    rect(float, 0, 0, 30, 30)
    feature.selectElement(target)
    expect(caret.getAttribute("part")).toContain("selection-caret-floats")
    feature.selectElement(other)
    expect(caret.getAttribute("part")).not.toContain("selection-caret-floats")
    expect(outline()).toBeNull()
    expect([...caret.querySelectorAll(".◆capture-edge")].map(edge => edge.getAttribute("part"))).toEqual(edgeParts)

    feature.selectElement(target)
    expect(caret.getAttribute("part")).toContain("selection-caret-floats")
    feature.selectElement(el("p", "next"))
    expect(caret.getAttribute("part")).not.toContain("selection-caret-floats")
    expect(outline()).toBeNull()

    feature.selectElement(target)
    expect(caret.getAttribute("part")).toContain("selection-caret-floats")
    feature.disable()
    expect(editor.appendix.querySelector('[part~="selection-float-outline"]')).toBeNull()
  })
})

describe("revealing selections inside details", () => {
  it.each(["element", "capture", "text"])("opens nested details for a %s selection without rebuilding content", kind => {
    document.body.innerHTML = '<details><!--keep--><summary>Outer</summary><blockquote><details><summary>Inner</summary><p>Body</p><test-widget></test-widget></details></blockquote></details><details><summary>Other</summary></details>'
    const [outer, inner, other] = document.querySelectorAll("details")
    const paragraph = inner.querySelector("p")!
    const original = outer.innerHTML
    if(kind === "capture") feature.captureElement(inner.querySelector("test-widget")!)
    else if(kind === "element") feature.selectElement(paragraph)
    else {
      document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 1, paragraph.firstChild!, 3)
      document.dispatchEvent(new Event("selectionchange"))
    }
    expect(outer.open).toBe(true)
    expect(inner.open).toBe(true)
    expect(other.open).toBe(false)
    expect(inner.querySelector("p")).toBe(paragraph)
    editor.doc.syncFromDOM()
    expect(outer.innerHTML.replaceAll(' open=""', "").replace(/ class="[^"]*"/g, "")).toBe(original)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("reveals an inner summary or details element while keeping that disclosure closed", () => {
    document.body.innerHTML = '<details><summary>Outer</summary><details><summary><b>Inner</b></summary><p>Body</p></details></details>'
    const [outer, inner] = document.querySelectorAll("details")
    for(const select of [() => $.move(inner.querySelector("b")!.firstChild!, 1), () => $.selectElement(inner)]) {
      outer.open = false
      select()
      feature.processSelection()
      expect(outer.open).toBe(true)
      expect(inner.open).toBe(false)
    }
  })

  it.each([false, true])("keeps a disclosure closed for a native range around its summary (backward: %s)", backward => {
    document.body.innerHTML = '<details><summary>Outer</summary><details><!--keep--><summary title="keep"><b>Inner</b></summary><p>Body</p></details></details>'
    const [outer, inner] = document.querySelectorAll("details")
    const summary = inner.querySelector("summary")!
    const index = Array.from(inner.childNodes).indexOf(summary)
    document.getSelection()!.setBaseAndExtent(inner, index + Number(backward), inner, index + Number(!backward))

    feature.processSelection()

    expect(outer.open).toBe(true)
    expect(inner.open).toBe(false)
    expect(inner.querySelector("summary")).toBe(summary)
    expect(summary.getAttribute("title")).toBe("keep")
    expect(document.getSelection()!.toString()).toBe("Inner")
  })

  it("opens details at both endpoints of a native text selection", () => {
    document.body.innerHTML = '<details><summary>First</summary><p>First body</p></details><details><summary>Last</summary><p>Last body</p></details>'
    const [first, last] = document.querySelectorAll("details")
    document.getSelection()!.setBaseAndExtent(first.querySelector("p")!.firstChild!, 2, last.querySelector("p")!.firstChild!, 3)
    feature.processSelection()
    expect(first.open).toBe(true)
    expect(last.open).toBe(true)
  })

  it("opens details when inserting a widget from its selected summary", () => {
    editor.schema.extendWidgets([{tagName: "test-widget"}])
    document.body.innerHTML = '<details><summary>Title</summary><!--keep--><p>Body</p></details>'
    const details = document.querySelector("details")!
    feature.selectElement(details.querySelector("summary")!)
    expect(details.open).toBe(false)
    const widget = document.createElement("test-widget")
    widget.id = "inserted-widget"
    editor.features.manipulation.insert(widget)
    expect(widget.parentElement).toBe(details)
    expect(feature.captureSelectedElement).toBe(widget)
    expect(details.open).toBe(true)
    expect(details.querySelector("summary")!.textContent).toBe("Title")
    expect(details.querySelector("p")!.textContent).toBe("Body")
    expect(editor.toHTML(true)).toBe('<details><summary>Title</summary><test-widget id="inserted-widget"></test-widget><!--keep--><p>Body</p></details>')
  })
})

it("keeps summary editable without allowing element or capture selection", () => {
  document.body.innerHTML = '<details><summary>Title</summary><p>Body</p></details>'
  const summary = document.querySelector("summary")!
  for(const select of [() => $.selectElement(summary), () => feature.selectElement(summary),
    () => feature.captureElement(summary), () => feature.actions.selectNode({type: "selectNode", path: [0, 0]})]) {
    select()
    expect($.isElementSelection).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    expect($.anchor).toBe(summary)
  }
  $.selectRange(summary.parentNode!, 0, summary.parentNode!, 1)
  expect($.isElementSelection).toBe(false)
})

it("redirects leading summary gaps and native boundary carets into summary", () => {
  document.body.innerHTML = '<details open><!--keep--><summary>Title</summary><p>Body</p></details>'
  const details = document.querySelector("details")!
  const summary = document.querySelector("summary")!
  for(const select of [() => $.selectGap(summary, "before"), () => $.move(details, 0),
    () => $.selectRange(details, 1), () => document.getSelection()!.setPosition(details, 0)]) {
    select()
    feature.processSelection()
    expect($.anchor).toBe(summary)
    expect($.anchorOffset).toBe(0)
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(summary, "gap-before-selected")).toBe(false)
  }
  $.selectGap(details, "before")
  expect($.isGapSelection).toBe(true)
})

it("cycles from a mark through its summary and details without toggling disclosure", () => {
  document.body.innerHTML = '<details><summary><b>Title</b></summary><p>Body</p></details>'
  const details = document.querySelector("details")!
  const summary = details.querySelector("summary")!
  const mark = summary.querySelector("b")!
  for(const expected of [mark, summary, details, mark]) {
    expect(middleClick(mark).click.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(expected)
    expect(hasPresentationState(expected, "element-selected")).toBe(true)
    expect(details.open).toBe(false)
  }
})

it.each([false, true])("keeps graphic selection visible during passive geometry refreshes (capture: %s)", captured => {
  const graphic = document.createElementNS("http://www.w3.org/2000/svg", "svg")
  graphic.innerHTML = '<rect width="100" height="50"/>'
  appendToBody(graphic)
  if(captured) feature.captureElement(graphic)
  else feature.selectElement(graphic)
  const caret = feature.selectionCaret!
  const refresh = vi.spyOn(editor.features.graphic, "refresh").mockImplementation(() => {
    expect(hasPresentationState(graphic, "element-selected")).toBe(true)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect(caret).not.toHaveAttribute("visibility", "hidden")
    expect(caret?.getAttribute("part")).toContain(captured ? "selection-caret-capture" : "selection-caret-node")
  })
  try {
    for(let i = 0; i < 3; i++) {
      graphic.setAttribute("viewBox", `0 0 ${100 + i * 10} 50`)
      feature.processSelection(undefined, {scrollIntoView: false})
    }
  }
  finally { refresh.mockRestore() }
  $.selectRange(document.body, document.body.childNodes.length)
  feature.selectElement(el("p", "next"))
  expect(hasPresentationState(graphic, "element-selected")).toBe(false)
  expect(hasPresentationState(graphic, "element-capture-selected")).toBe(false)
})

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

describe("processSelection()", () => {
  const atomicOverlays = () => editor.appendix.querySelectorAll<HTMLElement>('[part~="atomic-selection-overlay"]')

  it.each([false, true])("overlays a fully enclosed contentful widget once (backwards: %s)", backwards => {
    editor.schema.extendWidgets([{tagName: "range-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<p>Before</p><range-widget><!--keep--><h2>Title</h2><p>Body <test-widget></test-widget></p><range-widget><p></p></range-widget></range-widget><p>After</p>'
    const widget = document.querySelector("range-widget")!
    const before = document.body.firstElementChild!.firstChild!, after = document.body.lastElementChild!.firstChild!
    const authored = editor.toHTML(true)
    document.getSelection()!.setBaseAndExtent(backwards ? after : before, 2, backwards ? before : after, 2)
    const text = document.getSelection()!.toString()
    feature.processSelection(true)

    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    expect(presentationStateElements(widget, "atomic-range-selected")).toHaveLength(0)
    expect(atomicOverlays()).toHaveLength(1)
    expect(document.getSelection()!.toString()).toBe(text)
    expect(feature.isCaptureSelection).toBe(false)
    expect(editor.toHTML(true)).toBe(authored)

    $.move(widget.querySelector("h2")!.firstChild!, 1)
    feature.processSelection()
    expect(atomicOverlays()).toHaveLength(0)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
    expect(editor.toHTML(true)).toBe(authored)
  })

  it.each([false, true])("keeps partial contentful widget ranges native while overlaying enclosed children (backwards: %s)", backwards => {
    editor.schema.extendWidgets([{tagName: "range-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<range-widget><h2>Title</h2><range-widget><p></p><test-widget></test-widget></range-widget><p>After</p></range-widget>'
    const [outer, inner] = Array.from(document.querySelectorAll("range-widget"))
    const start = outer.querySelector("h2")!.firstChild!, end = outer.lastElementChild!.firstChild!
    document.getSelection()!.setBaseAndExtent(backwards ? end : start, 2, backwards ? start : end, 2)
    feature.processSelection(true)

    expect(hasPresentationState(outer, "atomic-range-selected")).toBe(false)
    expect(hasPresentationState(inner, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(inner.querySelector("test-widget"), "atomic-range-selected")).toBe(false)
    expect(atomicOverlays()).toHaveLength(1)
    expect(editor.appendix.querySelector('[part~="empty-text-selection-overlay"]')).toBeNull()

    $.selectRange(start, 1, start, 4)
    feature.processSelection()
    expect(document.getSelection()!.toString()).toBe("itl")
    expect(atomicOverlays()).toHaveLength(0)
    expect(hasPresentationState(inner, "atomic-range-selected")).toBe(false)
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
  it("shows the thin hover preview on the live style target", () => {
    const p = el("p", "hello")
    $.selectRange(p.firstChild!, 2)

    feature.actions.hoverStyleTarget({type: "hoverStyleTarget", hovered: true})

    expect(hasPresentationState(p, "style-target-hovered")).toBe(true)
    expect(hasPresentationState(p, "element-hovered")).toBe(false)

    feature.actions.hoverStyleTarget({type: "hoverStyleTarget", hovered: false})

    expect(hasPresentationState(p, "style-target-hovered")).toBe(false)
  })
  it("previews the body as the style target without a selection", () => {
    initialParagraph?.remove()
    initialParagraph = null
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

describe("document listeners", () => {
  // happy-dom fires selectionchange for Selection methods (setPosition,
  // setBaseAndExtent) but not for direct Range mutations (selectNode), so
  // this integration test uses a caret move.
  it("applies markers on selection change", async () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    await new Promise(resolve => setTimeout(resolve))
    expect(hasPresentationState(p, "text-selected")).toBe(true)
  })

  it("restores the default paragraph when a shared change removes the final node", async () => {
    const p = el("p", "hello")
    await vi.waitFor(() => {
      expect(editor.doc.body.firstChild?.toString()).toBe("<p>hello</p>")
    }, {timeout: 5_000})
    $.move(p.firstChild!, 2)
    feature.processSelection()

    editor.doc.doc.transact(() => editor.doc.body.delete(0, editor.doc.body.length), "remote-test")
    await vi.waitFor(() => {
      expect(editor.toHTML(true)).toBe("<p></p>")
      expect($.anchor).toBe(document.body.firstElementChild)
      expect($.anchorOffset).toBe(0)
      expect($.isEmptyDocumentSelection).toBe(false)
    }, {timeout: 5_000})
  })

  it("posts the default paragraph breadcrumb when a shared change removes the final node", async () => {
    const heading = el("h2", "hello")
    await vi.waitFor(() => {
      expect(editor.doc.body.firstChild).toMatchObject({nodeName: "h2"})
    }, {timeout: 5_000})
    $.move(heading.firstChild!, 2)
    feature.processSelection()
    await new Promise<void>(resolve => queueMicrotask(resolve))
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.doc.doc.transact(() => editor.doc.body.delete(0, editor.doc.body.length), "remote-test")
    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({
        type: selectionChangeEvent,
        bridgeNonce: editor.trustedScriptNonce,
        detail: expect.objectContaining({
          path: [
            {path: [], name: "Document", icon: "Document"},
            {path: [0], name: "Paragraph", icon: "Paragraph"},
          ],
        }),
      }), window.location.origin)
    }, {timeout: 5_000})
  })

  it("posts a user-facing selection path through the bridge", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        selectedElementTypes: expect.any(Array),
        distribution: null,
        distributionGeneral: expect.objectContaining({path: null}),
        documentLayout: {mode: "document", canConvert: true, zoom: 100, conversions: {document: null, canvas: null, slides: null, board: null}},
        path: [
          {path: [], name: "Document", icon: "Document"},
          {
            path: [0, 0],
            name: "Paragraph",
            icon: "Paragraph",
            sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
          },
        ],
      }),
    }, window.location.origin)
  })
  it.each(["svg", "g", "text", "circle", "p", "test-widget"])("omits graphic children from the breadcrumb when selection is inside %s", selector => {
    document.body.innerHTML='<blockquote><!--keep--><svg viewBox="0 0 100 100"><g><rect width="100" height="100"></rect><text>Label</text><svg><circle r="5"></circle></svg><foreignObject><div><p>Embedded text</p><test-widget></test-widget></div></foreignObject></g></svg></blockquote>'
    const target=document.querySelector(selector)!
    $.move(target.localName === "text" ? target.firstChild! : target,0)
    const before=document.body.innerHTML
    const post=vi.spyOn(editor,"postHostMessage")
    editor.postSelectionPath()
    const message=post.mock.lastCall![0] as {detail:{path:unknown[]}}
    expect(message.detail.path).toEqual([
      {path:[],name:"Document",icon:"Document"},
      {path:[0,1],name:"Graphic",icon:"Graphic",sections:[{path:[0],type:"blockquote",name:"Quote",icon:"Quote"}]},
    ])
    expect(document.body.innerHTML).toBe(before)
  })

  it("posts the template instead of BODY as the top-level breadcrumb item", () => {
    document.body.innerHTML = '<demo-widget role="document"></demo-widget>'
    const template = document.body.firstElementChild!
    $.selectElement(template)
    feature.processSelection()
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    postMessage.mockClear()

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        documentLayout: {mode: "document", canConvert: false, zoom: 100, conversions: {
          document: "A custom document template owns this document's layout.",
          canvas: "A custom document template owns this document's layout.",
          slides: "A custom document template owns this document's layout.",
          board: "A custom document template owns this document's layout.",
        }},
        path: [{path: [0], name: "Widget", literalName: true, icon: "Packages", fillViewport: true}],
        nodeSelected: true,
        element: {
          path: [0],
          targetId: expect.any(String),
          localName: "demo-widget",
          namespaceURI: "http://www.w3.org/1999/xhtml",
          name: "Widget",
          icon: "Packages",
          attributes: {role: "document"},
        },
        distribution: expect.objectContaining({path: [0]}),
        distributionGeneral: expect.objectContaining({path: null}),
      }),
    }, window.location.origin)
  })

  it("posts authored attributes only for an exact quote selection", () => {
    document.body.innerHTML = '<blockquote cite="source.html" class="authored ◆stale-marker" contenteditable="false" spellcheck="true">Quote</blockquote>'
    const quote = document.querySelector("blockquote")!
    $.move(quote.firstChild!, 2)
    feature.actions.selectSection({type: "selectSection", path: [0]})
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {element?: unknown}}
    expect(message.detail.element).toEqual({
      path: [0],
      targetId: expect.any(String),
      localName: "blockquote",
      namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "Quote",
      icon: "Quote",
      attributes: {cite: "source.html", class: "authored"},
    })

    feature.clearSelectedSection()
    $.move(quote.firstChild!, 2)
    editor.postSelectionPath()
    const textMessage = postMessage.mock.lastCall?.[0] as {detail: {element?: unknown}}
    expect(textMessage.detail.element).toBeUndefined()
  })

  it("edits, renames, and removes attributes without losing selection markers", () => {
    document.body.innerHTML = '<blockquote cite="source.html" class="authored"></blockquote>'
    const quote = document.querySelector("blockquote")!
    setPresentationState(quote, "element-selected")
    const target = elementAttributeState(quote, [0])

    editor.features.manipulation.actions.setElementAttribute({...target, type: "setElementAttribute", name: "open", value: ""})
    editor.features.manipulation.actions.setElementAttribute({
      ...target,
      type: "setElementAttribute",
      name: "data-cite",
      previousName: "cite",
      value: "source.html",
    })
    editor.features.manipulation.actions.setElementAttribute({...target, type: "setElementAttribute", name: "class", value: "changed ◆injected"})

    expect(quote).toHaveAttribute("open", "")
    expect(quote).not.toHaveAttribute("cite")
    expect(quote).toHaveAttribute("data-cite", "source.html")
    expect(quote).toHaveClass("changed")
    expect(hasPresentationState(quote, "element-selected")).toBe(true)
    expect(quote).not.toHaveClass("◆injected")

    editor.features.manipulation.actions.setElementAttribute({...target, type: "setElementAttribute", name: "class", value: null})
    expect(quote).not.toHaveClass("changed")
    expect(hasPresentationState(quote, "element-selected")).toBe(true)
  })

  it.each(["replacement", "insertion"])("rejects stale same-tag attribute targets after %s", change => {
    document.body.innerHTML = '<blockquote cite="original"></blockquote>'
    const original = document.body.firstElementChild!
    const target = elementAttributeState(original, [0])
    const other = document.createElement("blockquote")
    if(change === "replacement") original.replaceWith(other)
    else document.body.prepend(other)

    expect(() => editor.features.manipulation.actions.setElementAttribute({
      ...target, type: "setElementAttribute", name: "title", value: "stale",
    })).toThrow("selected element changed")
    expect(other.hasAttribute("title")).toBe(false)
    expect(original.hasAttribute("title")).toBe(false)

    const current = elementAttributeState(other, [0])
    editor.features.manipulation.actions.setElementAttribute({
      ...current, type: "setElementAttribute", name: "title", value: "current",
    })
    expect(other.getAttribute("title")).toBe("current")
    expect(editor.toHTML(true)).not.toContain("targetId")
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("targetId")
  })

  it("rejects path-only attribute edits without a captured identity", () => {
    document.body.innerHTML = '<p></p>'
    expect(() => editor.features.manipulation.actions.setElementAttribute({
      type: "setElementAttribute", path: [0], localName: "p", namespaceURI: "http://www.w3.org/1999/xhtml",
      name: "title", value: "unverified",
    })).toThrow("selected element changed")
    expect(document.querySelector("p")!.hasAttribute("title")).toBe(false)
  })

  it("rejects an attribute edit after a remote same-tag replacement", () => {
    document.body.innerHTML = '<blockquote title="original"></blockquote>'
    const original = document.body.firstElementChild!
    $.selectElement(original)
    editor.doc.syncFromDOM()
    const target = elementAttributeState(original, [0])
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      remote.transact(() => {
        const body = sharedDOMBody(remote)
        body.delete(0, 1)
        const replacement = new Y.XmlElement("blockquote")
        replacement.setAttribute("title", "remote")
        body.insert(0, [replacement])
      })
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-replacement")
      const replacement = document.body.firstElementChild!
      expect(replacement).not.toBe(original)
      expect(() => editor.features.manipulation.actions.setElementAttribute({
        ...target, type: "setElementAttribute", name: "title", value: "stale",
      })).toThrow("selected element changed")
      expect(replacement.getAttribute("title")).toBe("remote")
    }
    finally { remote.destroy() }
  })

  it("keeps case-only HTML attribute renames through collaboration history", () => {
    document.body.innerHTML = '<p data-note="original" class="authored"></p>'
    const paragraph = document.querySelector("p")!
    setPresentationState(paragraph, "element-selected")
    const target = elementAttributeState(paragraph, [0])
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.actions.setElementAttribute({
      ...target, type: "setElementAttribute", name: "DATA-NOTE", previousName: "data-note", value: "updated",
    })
    editor.features.manipulation.actions.setElementAttribute({
      ...target, type: "setElementAttribute", name: "CLASS", previousName: "class", value: "changed",
    })
    expect(paragraph.getAttribute("data-note")).toBe("updated")
    expect(hasPresentationState(paragraph, "element-selected")).toBe(true)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("p")!.getAttribute("data-note")).toBe("original")
    editor.doc.redo()
    expect(document.querySelector("p")!.getAttribute("data-note")).toBe("updated")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("keeps SVG attribute renames case-sensitive", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("data-note", "original")
    document.body.replaceChildren(svg)
    editor.features.manipulation.actions.setElementAttribute({
      ...elementAttributeState(svg, [0]), type: "setElementAttribute", name: "DATA-NOTE", previousName: "data-note", value: "updated",
    })
    expect(svg.hasAttribute("data-note")).toBe(false)
    expect(svg.getAttribute("DATA-NOTE")).toBe("updated")
  })

  it("renames case-only namespace prefixes without retaining the old attribute", () => {
    const paragraph = document.createElement("p")
    const xmlns = "http://www.w3.org/2000/xmlns/"
    paragraph.setAttributeNS(xmlns, "xmlns:p", "urn:lower")
    paragraph.setAttributeNS(xmlns, "xmlns:P", "urn:upper")
    paragraph.setAttributeNS("urn:lower", "p:note", "original")
    // Happy DOM lacks the browser's case-sensitive namespace lookup.
    Object.defineProperty(paragraph, "lookupNamespaceURI", {value: (prefix: string) => prefix === "P" ? "urn:upper" : "urn:lower"})
    document.body.replaceChildren(paragraph)
    editor.features.manipulation.actions.setElementAttribute({
      ...elementAttributeState(paragraph, [0]), type: "setElementAttribute", name: "P:note", previousName: "p:note", value: "updated",
    })
    expect(paragraph.getAttributeNS("urn:lower", "note")).toBeNull()
    expect(paragraph.getAttributeNS("urn:upper", "note")).toBe("updated")
  })

  it("rejects active attributes, unsafe URLs, and stale element paths", () => {
    document.body.innerHTML = "<blockquote></blockquote>"
    const target = {
      ...elementAttributeState(document.body.firstElementChild!, [0]),
      type: "setElementAttribute" as const,
    }

    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "onclick", value: "alert(1)"})).toThrow()
    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "cite", value: "javascript:alert(1)"})).toThrow()
    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "srcdoc", value: "<script></script>"})).toThrow()

    document.body.innerHTML = "<div></div>"
    expect(() => editor.features.manipulation.actions.setElementAttribute({...target, name: "title", value: "Quote"})).toThrow(
      "selected element changed",
    )
  })

  it.each(["script", "style"])("keeps <%s> and all of its attributes read-only", localName => {
    document.body.replaceChildren(document.createElement(localName))
    const target = {
      ...elementAttributeState(document.body.firstElementChild!, [0]),
      type: "setElementAttribute" as const,
    }

    expect(() => editor.features.manipulation.actions.setElementAttribute({
      ...target,
      name: localName === "script" ? "src" : "media",
      value: "example",
    })).toThrow("not editable")
    expect(document.body.firstElementChild?.attributes).toHaveLength(0)
  })
  it("omits mark wrappers from the posted selection path", () => {
    document.body.innerHTML = "<blockquote><p><strong><span>hello</span></strong></p></blockquote>"
    $.move(document.querySelector("span")!.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenLastCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        selectedElementTypes: expect.any(Array),
        distribution: null,
        distributionGeneral: expect.objectContaining({path: null}),
        documentLayout: {mode: "document", canConvert: true, zoom: 100, conversions: {document: null, canvas: null, slides: null, board: null}},
        path: [
          {path: [], name: "Document", icon: "Document"},
          {
            path: [0, 0],
            name: "Paragraph",
            icon: "Paragraph",
            sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
          },
        ],
      }),
    }, window.location.origin)
  })
  it("keeps blockquote metadata on the next structural breadcrumb item", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    $.move(document.querySelector("p")!.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{sections?: Array<{type: string}>}>}}
    expect(message.detail.path).toHaveLength(2)
    expect(message.detail.path[1].sections?.map(section => section.type)).toEqual(["blockquote"])
  })
  it("attaches an empty quote to its structural parent", () => {
    document.body.innerHTML = "<blockquote></blockquote>"
    $.move(document.querySelector("blockquote")!, 0)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{name: string, sections?: unknown[]}>}}
    expect(message.detail.path).toEqual([{
      path: [],
      name: "Document",
      icon: "Document",
      sections: [{path: [0], type: "blockquote", name: "Quote", icon: "Quote"}],
    }])
  })
  it("selects a blockquote from its breadcrumb", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const quote = document.querySelector("blockquote")!
    $.move(quote.querySelector("p")!.firstChild!, 2)
    feature.actions.selectSection({type: "selectSection", path: [0]})
    expect(feature.selectedSectionElement).toBe(quote)
    expect(hasPresentationState(quote, "element-selected")).toBe(true)
  })
  it("posts a gap position through the bridge", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    const firstParagraph = document.querySelector("p")!
    $.selectGap(firstParagraph)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    expect(postMessage).toHaveBeenLastCalledWith({
      type: selectionChangeEvent,
      bridgeNonce: editor.trustedScriptNonce,
      documentReplicaId: undefined,
      detail: expect.objectContaining({
        distribution: null,
        distributionGeneral: expect.objectContaining({path: null}),
        documentLayout: {mode: "document", canConvert: true, zoom: 100, conversions: {document: null, canvas: null, slides: null, board: null}},
        path: [{path: [], name: "Document", icon: "Document"}],
        gap: {parentPath: [], offset: 1},
      }),
    }, window.location.origin)
  })
  it("posts the focused widget path instead of its projected outer gap", () => {
    const widget = document.createElement("editable-widget")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    widget.attachShadow({mode: "open"}).append(editable)
    appendToBody(widget)
    editable.focus()
    document.getSelection()?.setPosition(document.body, 0)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{path: number[]}>, capture?: boolean, gap?: unknown}}
    expect(message.detail.path.at(-1)?.path).toEqual([0])
    expect(message.detail.capture).toBe(true)
    expect(message.detail).not.toHaveProperty("gap")
  })
  it.each(["ctrlKey", "metaKey"])("does not node-select with %s and a primary click", modifier => {
    const widget = el("interactive-widget")
    const target = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(target)
    const received = vi.fn()
    target.addEventListener("click", received)
    const platform = vi.spyOn(navigator, "platform", "get").mockReturnValue(modifier === "metaKey" ? "MacIntel" : "Win32")
    try {
      pointerClick(target, new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, [modifier]: true}))
      expect(feature.captureSelectedWidget).toBe(widget)
      expect(received).toHaveBeenCalledOnce()
      expect(hasPresentationState(document.body, "key-mod-down")).toBe(false)
    }
    finally { platform.mockRestore() }
  })

  it("cycles the live authored path, marks each exact node, and wraps below Document", () => {
    document.body.innerHTML = '<blockquote><!--keep--><p>Before <span><strong>word</strong></span></p></blockquote>'
    const original = editor.toHTML(true)
    const leaf = document.querySelector("strong")!
    const path = [leaf, leaf.parentElement!, document.querySelector("p")!, document.querySelector("blockquote")!, leaf]
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    try {
      for(const [index, target] of path.entries()) {
        const {down, up, click} = middleClick(leaf)
        expect([down, up, click].every(event => event.defaultPrevented)).toBe(true)
        feature.processSelection(undefined, {scrollIntoView: false})
        expect($.selectedElement).toBe(target)
        const message = [...post.mock.calls].reverse().find(([message]) => message.type === selectionChangeEvent)?.[0]
        expect(message?.detail.path.at(-1)?.path).toEqual(pathFromNode(document.body, target))
        expect(message?.detail.element?.path).toEqual(pathFromNode(document.body, target))
        expect(hasPresentationState(target, "element-selected")).toBe(true)
        if(index) expect(hasPresentationState(path[index - 1], "element-selected")).toBe(false)
        expect($.isDocumentSelection).toBe(false)
      }
    }
    finally { post.mockRestore() }
    expect(middleClick(document.body).click.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(leaf)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("starts at a different leaf and follows new parents after a live DOM move", () => {
    document.body.innerHTML = '<blockquote><p><span>A</span><em>B</em></p></blockquote><blockquote id="destination"></blockquote>'
    const first = document.querySelector("span")!, second = document.querySelector("em")!
    const paragraph = document.querySelector("p")!, destination = document.querySelector("#destination")!
    middleClick(first)
    middleClick(first)
    expect($.selectedElement).toBe(paragraph)
    middleClick(second)
    expect($.selectedElement).toBe(second)
    middleClick(second)
    expect($.selectedElement).toBe(paragraph)
    destination.append(paragraph)
    middleClick(second)
    expect($.selectedElement).toBe(second)
    middleClick(second)
    expect($.selectedElement).toBe(paragraph)
    middleClick(second)
    expect($.selectedElement).toBe(destination)
  })

  it.each(["img", "figcaption", "br", "wbr", "rect"])("middle-click selects the exact authored <%s>", tag => {
    document.body.innerHTML = '<figure><img><figcaption>Caption</figcaption></figure><p>a<br>b<wbr>c</p><svg><rect/></svg>'
    const target = document.querySelector(tag)!
    middleClick(target)
    expect($.selectedElement).toBe(target)
    expect(editor.features.manipulation.styleTarget).toBe(target)
    expect(hasPresentationState(target, "element-selected")).toBe(true)
    middleClick(target)
    expect($.selectedElement).toBe(target.parentElement)
  })

  it.each(["host", "shadow"])("stops below the document template and leaves its %s surface unselected", surface => {
    document.body.innerHTML = '<demo-widget role="document"><p>hello</p></demo-widget>'
    const template = document.body.firstElementChild!
    const paragraph = template.firstElementChild!
    const button = document.createElement("button")
    template.attachShadow({mode: "open"}).append(button, document.createElement("slot"))
    const target = surface === "host" ? template : button
    middleClick(paragraph)
    expect($.selectedElement).toBe(paragraph)
    middleClick(paragraph)
    expect($.selectedElement).toBe(paragraph)
    expect($.isDocumentSelection).toBe(false)
    middleClick(target)
    expect($.selectedElement).toBe(paragraph)
    expect(feature.isCaptureSelection).toBe(false)
  })

  it.each([false, true])("selects authored link contents and lets the frame open the link (covered: %s)", covered => {
    document.body.innerHTML = '<p><a href="https://example.com/"><strong>Link</strong></a></p>'
    const label = document.querySelector("strong")!
    const opened = vi.spyOn(window, "open").mockImplementation(() => null)
    const disconnect = openFrameLinksInNewTabs(window)
    const surface = document.createElement("div")
    surface.setAttribute("part", "node-drag-surface")
    if(covered) editor.addAppendix(surface)
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(label)
    try {
      const activation = vi.fn((event: Event) => expect(event.defaultPrevented).toBe(false))
      const target = covered ? surface : label
      target.addEventListener("auxclick", activation)
      const {down, up} = middleClick(target)
      expect(down.defaultPrevented).toBe(covered)
      expect(up.defaultPrevented).toBe(covered)
      expect($.selectedElement).toBe(label)
      expect(activation).toHaveBeenCalledOnce()
      expect(opened).toHaveBeenCalledWith("https://example.com/", "_blank", "noopener,noreferrer")
    }
    finally { hit.mockRestore(); disconnect(); opened.mockRestore() }
  })

  it.each(["open", "closed", "light-button", "light-control"] as const)("selects a captured atomic widget from its %s surface", kind => {
    const widget = document.createElement("interactive-widget")
    const target = kind === "light-control" ? document.createElement("input") : document.createElement("button")
    if(kind === "open" || kind === "closed") widget.attachShadow({mode: kind}).append(target)
    else widget.append(target)
    appendToBody(widget)
    feature.captureElement(widget)
    target.focus()
    const received = vi.fn()
    for(const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "auxclick"]) target.addEventListener(type, received)
    middleClick(target)
    expect(received).not.toHaveBeenCalled()
    expect($.selectedElement).toBe(widget)
    expect(feature.isCaptureSelection).toBe(false)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })

  it("leaves middle clicks in appendix controls alone", () => {
    const paragraph = el("p", "hello")
    feature.selectElement(paragraph)
    const control = document.createElement("button")
    editor.addAppendix(control)
    const {down, up, click} = middleClick(control)
    expect([down, up, click].some(event => event.defaultPrevented)).toBe(false)
    expect($.selectedElement).toBe(paragraph)
  })

  it("selects authored media beneath its interaction shield", () => {
    const media = el("video")
    const shield = document.createElement("div")
    shield.setAttribute("part", "media-interaction-shield")
    editor.addAppendix(shield)
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(media)
    try {
      expect(middleClick(shield).click.defaultPrevented).toBe(true)
      expect($.selectedElement).toBe(media)
      expect(feature.isCaptureSelection).toBe(false)
    }
    finally { hit.mockRestore() }
  })

  it("ends a moved middle press without selecting an element", () => {
    const p = el("p", "hello")
    const init = {bubbles: true, composed: true, cancelable: true}
    p.dispatchEvent(new PointerEvent("pointerdown", {...init, button: 1, buttons: 4, clientX: 5}))
    p.dispatchEvent(new PointerEvent("pointermove", {...init, buttons: 4, clientX: 55}))
    p.dispatchEvent(new PointerEvent("pointerup", {...init, button: 1, clientX: 5}))
    p.dispatchEvent(new MouseEvent("auxclick", {...init, button: 1, clientX: 5}))
    expect($.selectedElement).toBeUndefined()
  })

  it.each(["host", "open", "closed"] as const)("capture-selects an element-selected widget on an ordinary click in its %s content", kind => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    if(kind !== "host") widget.attachShadow({mode: kind}).append(button)
    appendToBody(widget)
    $.selectElement(widget)
    feature.processSelection()
    expect(feature.isCaptureSelection).toBe(false)
    const target = kind === "host" ? widget : button
    const onPointerDown = vi.fn()
    target.addEventListener("pointerdown", onPointerDown)
    const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})

    pointerClick(target, event)

    expect(feature.captureSelectedWidget).toBe(widget)
    expect(document.getSelection()?.isCollapsed).toBe(true)
    expect(document.getSelection()?.toString()).toBe("")
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(feature.isInDragSelection).toBe(false)
    expect(event.defaultPrevented).toBe(false)
    expect(onPointerDown).toHaveBeenCalledOnce()
    target.dispatchEvent(new MouseEvent("pointerup", {bubbles: true, composed: true}))
    target.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
  })
  it.each(["open", "closed"] as const)("does not select %s widget text when capturing its interaction", kind => {
    const widget = document.createElement("interactive-widget")
    const text = document.createElement("span")
    text.textContent = "Widget text"
    widget.attachShadow({mode: kind}).append(text)
    appendToBody(widget)
    $.selectElement(widget)
    feature.processSelection()

    pointerClick(text, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))

    const selection = document.getSelection()!
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(widget.parentNode)
    expect(selection.toString()).toBe("")
  })
  it.each([false, true])("does not capture a widget through its light DOM children (slotted: %s)", slotted => {
    const widget = el("interactive-widget")
    widget.innerHTML = '<span><!--keep--><button>Child control</button></span>'
    if(slotted) widget.attachShadow({mode: "open"}).append(document.createElement("slot"))
    const button = widget.querySelector("button")!
    const received = vi.fn()
    button.addEventListener("pointerdown", received)
    for(const state of ["none", "element", "capture"]) {
      if(state === "element") feature.selectElement(widget)
      else if(state === "capture") feature.captureElement(widget)
      received.mockClear()
      const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})
      pointerClick(button, event)
      button.focus()
      button.dispatchEvent(new KeyboardEvent("keydown", {key: "a", bubbles: true, composed: true}))
      expect(received).toHaveBeenCalledOnce()
      expect(event.defaultPrevented).toBe(false)
      expect(feature.captureSelectedWidget).toBeNull()
      expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    }
    expect(editor.toHTML(true)).toContain('<!--keep--><button>Child control</button>')
  })
  it("capture-selects a widget without starting an editor drag from its shadow DOM", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    feature.isInDragSelection = true
    const event = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})

    pointerClick(button, event)

    expect(event.defaultPrevented).toBe(false)
    expect(feature.isInDragSelection).toBe(false)
    button.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(feature.isCaptureSelection).toBe(true)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-node")
    expect(widget.shadowRoot?.activeElement).toBe(button)

    const keydown = new KeyboardEvent("keydown", {key: "a", bubbles: true, composed: true, cancelable: true})
    button.dispatchEvent(keydown)
    expect(keydown.defaultPrevented).toBe(false)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(widget.shadowRoot?.activeElement).toBe(button)
  })
  it("focuses a captured widget's custom entry point and retains its input selection on refocus", () => {
    const widget = document.createElement("focus-widget")
    const input = document.createElement("input")
    input.value = "1815"
    widget.attachShadow({mode: "open"}).append(input)
    appendToBody(widget)
    widget.focus = vi.fn(() => { input.focus(); input.select() })
    feature.captureElement(widget)
    expect(feature.focusCapturedWidget()).toBe(true)
    expect(widget.focus).toHaveBeenCalledExactlyOnceWith({preventScroll: true})
    input.setSelectionRange(1, 3)
    expect(feature.focusCapturedWidget()).toBe(true)
    expect(widget.focus).toHaveBeenCalledOnce()
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3])
  })

  it("retains explicit capture of a structural widget part without entering its authored text", () => {
    editor.schema.extendWidgets([
      {tagName: "capture-parts", editingConfig: {content: "capture-part*"}},
      {tagName: "capture-part", editingConfig: {group: "", content: "flow+"}},
    ])
    document.body.innerHTML = '<capture-parts><capture-part style="display:contents"><p>Authored text</p></capture-part></capture-parts>'
    const parent = document.querySelector("capture-parts")!, part = parent.firstElementChild!

    feature.captureElement(part)
    feature.processSelection()

    expect(feature.captureSelectedElement).toBe(part)
    expect(document.getSelection()!.anchorNode).toBe(parent)
    expect(document.getSelection()!.anchorOffset).toBe(0)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    $.move(part.querySelector("p")!.firstChild!, 1)
    feature.processSelection()
    expect(feature.captureSelectedElement).toBeNull()
  })

  it("maintains opt-in native states through capture, element selection, text selection and destruction", () => {
    const widget = document.createElement("state-widget")
    const states = new Set(["widget-owned"])
    Object.defineProperty(widget, "selectionStates", {value: states})
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside"
    appendToBody(widget, paragraph)

    button.focus()
    expect([...states]).toEqual(["widget-owned", "ww-element-selected", "ww-element-capture-selected"])
    feature.actions.selectNode({type: "selectNode", path: [0]})
    expect([...states]).toEqual(["widget-owned", "ww-element-selected"])
    $.move(paragraph.firstChild!, 1)
    document.dispatchEvent(new Event("selectionchange"))
    expect([...states]).toEqual(["widget-owned"])
    button.focus()
    expect(states.has("ww-element-capture-selected")).toBe(true)
    editor.destroy()
    expect([...states]).toEqual(["widget-owned"])
  })

  it("lets scroll events reach only a capture-selected widget", () => {
    const widget = document.createElement("scrolling-widget")
    const scroller = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(scroller)
    appendToBody(widget)
    const onScroll = vi.fn()
    scroller.addEventListener("scroll", onScroll)

    scroller.dispatchEvent(new Event("scroll", {bubbles: true, composed: true}))
    expect(onScroll).not.toHaveBeenCalled()

    pointerClick(scroller, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    scroller.dispatchEvent(new Event("scroll", {bubbles: true, composed: true}))

    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(onScroll).toHaveBeenCalledOnce()
  })
  it("routes wheel input to the document until the widget is capture-selected", () => {
    const widget = document.createElement("map-widget")
    const map = document.createElement("div")
    widget.attachShadow({mode: "open"}).append(map)
    appendToBody(widget)
    const onWheel = vi.fn((event: WheelEvent) => event.preventDefault())
    const scrollBy = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    map.addEventListener("wheel", onWheel)

    const documentWheel = new WheelEvent("wheel", {deltaY: 100, bubbles: true, composed: true, cancelable: true})
    map.dispatchEvent(documentWheel)

    expect(onWheel).not.toHaveBeenCalled()
    expect(documentWheel.defaultPrevented).toBe(true)
    expect(scrollBy).toHaveBeenCalledWith({left: 0, top: 100, behavior: "instant"})

    pointerClick(map, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    const widgetWheel = new WheelEvent("wheel", {deltaY: 100, bubbles: true, composed: true, cancelable: true})
    map.dispatchEvent(widgetWheel)

    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(onWheel).toHaveBeenCalledOnce()
    expect(widgetWheel.defaultPrevented).toBe(true)
    expect(scrollBy).toHaveBeenCalledOnce()
    scrollBy.mockRestore()
  })
  it("capture-selects interaction retargeted from a closed widget shadow DOM", () => {
    const widget = document.createElement("closed-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "closed"}).append(button)
    appendToBody(widget)

    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))

    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })
  it("keeps capture when a widget control projects the native selection to the gap above it", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))

    document.getSelection()?.setPosition(document.body, 0)
    document.dispatchEvent(new Event("selectionchange"))

    expect(feature.isCaptureSelection).toBe(true)
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(hasPresentationState(widget, "gap-before-selected")).toBe(false)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-gap")
  })
  it("downgrades direct widget focus to node selection on blur and follows a later native selection", async () => {
    const widget = document.createElement("interactive-widget")
    widget.tabIndex = 0
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside"
    appendToBody(widget, paragraph)
    widget.focus()
    expect(feature.captureSelectedWidget).toBe(widget)

    widget.blur()
    await Promise.resolve()
    expect(feature.captureSelectedWidget).toBeNull()
    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)

    document.getSelection()!.setBaseAndExtent(paragraph.firstChild!, 1, paragraph.firstChild!, 4)
    document.dispatchEvent(new Event("selectionchange"))
    expect(document.getSelection()!.toString()).toBe("uts")
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    expect(editor.doc.domSelection).toMatchObject({anchorNode: paragraph.firstChild, anchorOffset: 1, focusNode: paragraph.firstChild, focusOffset: 4})
  })
  it("preserves a selection set by the widget's direct blur handler", async () => {
    const widget = document.createElement("interactive-widget")
    widget.tabIndex = 0
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside"
    appendToBody(widget, paragraph)
    widget.focus()
    widget.addEventListener("blur", () => document.getSelection()!.setPosition(paragraph.firstChild!, 3))
    widget.blur()
    await Promise.resolve()
    document.dispatchEvent(new Event("selectionchange"))
    expect(feature.captureSelectedWidget).toBeNull()
    expect(document.getSelection()!.anchorNode).toBe(paragraph.firstChild)
    expect(document.getSelection()!.anchorOffset).toBe(3)
    expect(editor.doc.domSelection).toMatchObject({anchorNode: paragraph.firstChild, anchorOffset: 3})
  })
  it("keeps capture when focus moves between a widget's shadow controls", async () => {
    const widget = document.createElement("interactive-widget")
    const first = document.createElement("button"), second = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(first, second)
    appendToBody(widget)
    first.focus()
    expect(feature.captureSelectedWidget).toBe(widget)
    second.focus()
    await Promise.resolve()
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })
  it("posts capture without a gap when a widget control projects the native selection above it", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    document.getSelection()?.setPosition(document.body, 0)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})

    editor.postSelectionPath()

    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{path: number[]}>, capture?: boolean, gap?: unknown}}
    expect(message.detail.path.at(-1)?.path).toEqual([0])
    expect(message.detail.capture).toBe(true)
    expect(message.detail).not.toHaveProperty("gap")
  })
  it("releases persistent capture on the next ordinary editor selection interaction", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    document.getSelection()?.setPosition(document.body, 0)
    const paragraph = el("p", "hello")

    middleClick(paragraph)

    expect(feature.isCaptureSelection).toBe(false)
    expect($.selectedElement).toBe(paragraph)
    expect(hasPresentationState(paragraph, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
  })
  it("downgrades capture to node selection when the widget breadcrumb is selected", () => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    button.focus()
    // Releasing a widget control can project its native caret above the host.
    button.addEventListener("blur", () => document.getSelection()!.setPosition(document.body, 0))
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)

    feature.actions.selectNode({type: "selectNode", path: [0]})

    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(false)
    expect(feature.isCaptureSelection).toBe(false)
    feature.passiveListeners.selectionchange!(new Event("selectionchange"))
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-node")
    expect(feature.selectionCaret?.getAttribute("part")).not.toContain("selection-caret-gap")
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })
  it("preserves a nested appendix control's own selection during presentation refreshes", () => {
    const paragraph = el("p", "Authored text")
    const control = document.createElement("div"), nested = document.createElement("div")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    editable.textContent = "Search fonts"
    control.attachShadow({mode: "open"}).append(nested)
    nested.attachShadow({mode: "open"}).append(editable)
    editor.addAppendix(control)
    editable.focus()
    const selection = document.getSelection()!
    selection.setPosition(editable.firstChild!, 3)

    feature.processSelection()

    expect(selection.anchorNode).toBe(editable.firstChild)
    expect(selection.anchorOffset).toBe(3)
    expect(nested.shadowRoot!.activeElement).toBe(editable)
    expect(editor.toHTML(true)).toBe(paragraph.outerHTML)
  })
  it("does not reset a widget's shadow contenteditable selection during input", () => {
    const widget = document.createElement("editable-widget")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    editable.textContent = "code"
    widget.attachShadow({mode: "open"}).append(editable)
    appendToBody(widget)
    editable.addEventListener("pointerdown", event => event.stopPropagation())

    pointerClick(editable, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    editable.focus()
    const text = editable.firstChild!
    document.getSelection()?.setPosition(text, 2)
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      composed: true,
      cancelable: true,
      data: "x",
      inputType: "insertText",
    })

    editable.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(document.getSelection()?.anchorNode).toBe(text)
    expect(document.getSelection()?.anchorOffset).toBe(2)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
  })
  it("keeps a focused widget selected when its shadow caret projects to an outer gap", () => {
    const widget = document.createElement("editable-widget")
    const editable = document.createElement("div")
    editable.contentEditable = "true"
    editable.textContent = "code"
    widget.attachShadow({mode: "open"}).append(editable)
    appendToBody(widget)

    pointerClick(editable, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    editable.focus()
    document.getSelection()?.setPosition(document.body, 0)

    feature.processSelection()

    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "gap-before-selected")).toBe(false)
  })
  it("keeps an editor range out of a widget's shadow text", async () => {
    const before = el("p", "before")
    const widget = document.createElement("interactive-widget")
    widget.attachShadow({mode: "open"}).textContent = "shadow text"
    appendToBody(widget)
    const after = el("p", "after")

    $.selectRange(before.firstChild!, 0, after.firstChild!, after.textContent!.length)
    feature.processSelection()

    expect(document.getSelection()?.toString()).toBe("beforeafter")
    expect(document.getSelection()?.toString()).not.toContain("shadow text")
    $.move(document.body, 0)
    await Promise.resolve()
  })
  it.each([false, true])("does not construct widget copies when a text range crosses one (backward: %s)", backward => {
    const constructed = vi.fn()
    const tag = `selection-code-widget-${backward}`
    customElements.define(tag, class extends HTMLElement {
      constructor() {
        super()
        constructed()
        this.attachShadow({mode: "open"}).innerHTML = '<div contenteditable="true">code</div>'
      }
    })
    const before = el("p", "before").firstChild!
    const widget = el(tag)
    const after = el("p", "after").firstChild!
    constructed.mockClear()

    $.selectRange(backward ? after : before, 2, backward ? before : after, 2)
    feature.processSelection()
    editor.postSelectionPath()
    editor.postMarkState()
    editor.postCommentState()

    expect(constructed).not.toHaveBeenCalled()
    expect($.anchor).toBe(backward ? after : before)
    expect($.focus).toBe(backward ? before : after)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)

    $.move(before, 0)
    feature.processSelection()
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(false)
  })
  it("does not construct widget copies while checking an arrow boundary", () => {
    const constructed = vi.fn()
    const tag = "selection-boundary-widget"
    customElements.define(tag, class extends HTMLElement {
      constructor() {
        super()
        constructed()
      }
    })
    document.body.innerHTML = `<p>before<${tag}>inside</${tag}>after</p>`
    const paragraph = document.querySelector("p")!
    const widget = document.querySelector(tag)!
    const before = paragraph.firstChild!
    constructed.mockClear()

    $.move(before, 2)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect($.anchor).toBe(before)
    expect($.anchorOffset).toBe(2)
    expect(widget.isConnected).toBe(true)
    expect(constructed).not.toHaveBeenCalled()
  })
  it("ignores pointerdown on editor-only elements", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    const helper = el("div")
    helper.classList.add("◆", "◆editor-only")
    helper.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, cancelable: true, ctrlKey: true}))
    expect($.anchor).toBe(p.firstChild)
    expect($.anchorOffset).toBe(2)
  })
  it("ends the drag selection on pointerup", () => {
    feature.isInDragSelection = true
    document.dispatchEvent(new MouseEvent("pointerup", {bubbles: true}))
    expect(feature.isInDragSelection).toBe(false)
  })
  it.each([
    ["ArrowRight", "before"],
    ["ArrowDown", "before"],
    ["ArrowLeft", "after"],
    ["ArrowUp", "after"],
  ] as const)("node-selects an adjacent atomic element on %s from the %s boundary", (key, placement) => {
    document.body.innerHTML = "<p>before</p>\n<interactive-widget></interactive-widget>\n<p>after</p>"
    const widget = document.querySelector("interactive-widget")!
    $.selectGap(widget, placement)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
  })
  it.each([
    ["ArrowRight", "before", -1],
    ["ArrowDown", "before", 2],
    ["ArrowLeft", "after", 0],
    ["ArrowUp", "after", 2],
  ] as const)("node-selects an atomic element on %s from a neighboring paragraph", (key, paragraphPosition, textOffset) => {
    document.body.innerHTML = "<p>before</p><interactive-widget></interactive-widget><p>after</p>"
    const widget = document.querySelector("interactive-widget")!
    const paragraph = paragraphPosition === "before" ? widget.previousElementSibling! : widget.nextElementSibling!
    const text = paragraph.firstChild as Text
    $.move(text, textOffset)
    feature.processSelection()
    expect(hasPresentationState(paragraph, "text-selected")).toBe(true)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(widget)
    expect($.isTextSelection).toBe(false)
    expect(presentationStateElements(document, "text-selected")).toHaveLength(0)
    expect(presentationStateElements(document, "element-selected")).toHaveLength(1)
  })
  it("keeps canonical SVG capture ranges when the browser reports no direction", () => {
    document.body.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0H100V100Z"/></svg>'
    const graphic = document.querySelector("svg")!
    feature.captureElement(graphic)
    const selection = document.getSelection()!
    Object.defineProperty(selection, "direction", {configurable: true, value: "none"})
    const setRange = vi.spyOn(selection, "setBaseAndExtent")
    try {
      for(let refresh = 0; refresh < 3; refresh++) {
        document.dispatchEvent(new Event("selectionchange"))
        expect(feature.captureSelectedElement).toBe(graphic)
        expect(hasPresentationState(graphic, "element-capture-selected")).toBe(true)
      }
      expect(setRange).not.toHaveBeenCalled()
      expect(selection.anchorNode).toBe(document.body)
      expect(selection.anchorOffset).toBe(0)
      expect(selection.focusOffset).toBe(1)
    }
    finally { Reflect.deleteProperty(selection, "direction") }
  })

  it("normalizes an externally installed node range to exact forward parent offsets", () => {
    document.body.innerHTML = "<p>before</p><interactive-widget></interactive-widget>"
    const paragraph = document.querySelector("p")!
    const widget = document.querySelector("interactive-widget")!
    $.move(paragraph.firstChild!, 2)
    feature.processSelection()
    const selection = document.getSelection()!
    const setBaseAndExtent = vi.spyOn(selection, "setBaseAndExtent").mockImplementation(() => {})

    try {
      selection.getRangeAt(0).selectNode(widget)
      const index = Array.from(document.body.childNodes).indexOf(widget)
      Object.defineProperties(selection, {
        anchorNode: {configurable: true, value: document.body},
        anchorOffset: {configurable: true, value: index + 1},
        focusNode: {configurable: true, value: document.body},
        focusOffset: {configurable: true, value: index},
        direction: {configurable: true, value: "backward"},
      })
      document.dispatchEvent(new Event("selectionchange"))

      expect(setBaseAndExtent).toHaveBeenCalledWith(document.body, index, document.body, index + 1)
      expect($.selectedElement).toBe(widget)
      expect(hasPresentationState(paragraph, "text-selected")).toBe(false)
      expect(hasPresentationState(widget, "element-selected")).toBe(true)
      expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    }
    finally {
      setBaseAndExtent.mockRestore()
      for(const property of ["anchorNode", "anchorOffset", "focusNode", "focusOffset", "direction"]) {
        delete (selection as unknown as Record<string, unknown>)[property]
      }
    }
  })
  it("does not cross a paragraph boundary horizontally from the middle of its text", () => {
    document.body.innerHTML = "<p>before</p><interactive-widget></interactive-widget>"
    const widget = document.querySelector("interactive-widget")!
    $.move(document.querySelector("p")!.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect($.selectedElement).not.toBe(widget)
  })
  it.each([
    ["ArrowLeft", "before"],
    ["ArrowUp", "before"],
    ["ArrowRight", "after"],
    ["ArrowDown", "after"],
  ] as const)("moves %s out of an atomic node selection to the %s boundary", (key, placement) => {
    document.body.innerHTML = "<p>before</p>\n<video></video>\n<p>after</p>"
    const video = document.querySelector("video")!
    $.selectElement(video)
    const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    const index = Array.from(document.body.childNodes).indexOf(video)
    expect(event.defaultPrevented).toBe(true)
    expect($.isElementSelection).toBe(false)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(placement === "before" ? index : index + 1)
  })
  it.each([
    '<interactive-widget></interactive-widget>',
    '<interactive-widget><p>Private light DOM</p></interactive-widget>',
    '<img src="data:,">', '<picture><img src="data:,"></picture>',
    '<audio><source src="data:,"></audio>', '<video><track></video>',
    '<iframe></iframe>', '<embed>', '<object>Fallback</object>', '<hr>',
    '<input>', '<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>',
  ])("extends and shrinks Shift-arrow ranges across %s without moving their anchor", html => {
    for(const [key, reverse, backward] of [
      ["ArrowRight", "ArrowLeft", false], ["ArrowDown", "ArrowUp", false],
      ["ArrowLeft", "ArrowRight", true], ["ArrowUp", "ArrowDown", true],
    ] as const) {
      document.body.innerHTML = html
      const element = document.body.firstElementChild!
      const anchor = backward ? 1 : 0
      $.move(document.body, anchor)
      const press = (key: string) => {
        const event = new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true})
        document.dispatchEvent(event)
        return event
      }

      expect(press(key).defaultPrevented).toBe(true)
      document.dispatchEvent(new KeyboardEvent("keyup", {key: "Shift", bubbles: true}))
      document.dispatchEvent(new Event("selectionchange"))
      feature.processSelection()
      expect($.anchor).toBe(document.body)
      expect($.anchorOffset).toBe(anchor)
      expect($.focus).toBe(document.body)
      expect($.focusOffset).toBe(backward ? 0 : 1)
      expect($.isBackwards).toBe(backward)
      expect($.selectedElement).toBe(element)
      expect(hasPresentationState(element, "atomic-range-selected")).toBe(true)
      const overlays = editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')
      expect(overlays).toHaveLength(1)
      expect(overlays[0].getRootNode()).toBe(editor.appendix)
      expect(editor.toHTML(true)).not.toContain("◆")

      expect(press(reverse).defaultPrevented).toBe(true)
      expect($.isEmpty).toBe(true)
      expect($.anchorOffset).toBe(anchor)
      expect(hasPresentationState(element, "atomic-range-selected") || hasPresentationState(element, "element-selected")).toBe(false)
      expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
    }
  })
  it.each([false, true])("grows and shrinks an existing text range across consecutive leaves (backward: %s)", backward => {
    document.body.innerHTML = '<p>before</p><!--keep-->\n<interactive-widget></interactive-widget><video></video>\n<p>after</p>'
    const widget = document.querySelector("interactive-widget")!
    const video = document.querySelector("video")!
    const text = document.querySelectorAll("p")[backward ? 1 : 0].firstChild as Text
    const direction = backward ? "ArrowLeft" : "ArrowRight"
    const reverse = backward ? "ArrowRight" : "ArrowLeft"
    $.selectRange(text, 2, text, backward ? 0 : text.length)
    const press = (key: string) => {
      const event = new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(2)
    }

    press(direction)
    expect(hasPresentationState(backward ? video : widget, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(backward ? widget : video, "atomic-range-selected")).toBe(false)
    press(direction)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(video, "atomic-range-selected")).toBe(true)
    press(reverse)
    expect(hasPresentationState(backward ? video : widget, "atomic-range-selected")).toBe(true)
    expect(hasPresentationState(backward ? widget : video, "atomic-range-selected")).toBe(false)
    expect(document.body.innerHTML).toContain("<!--keep-->")
  })
  it("preserves the backward anchor when focusing synchronously refreshes selection", () => {
    document.body.innerHTML = '<interactive-widget></interactive-widget><video></video>'
    $.move(document.body, 2)
    const focus = vi.spyOn(window, "focus").mockImplementation(() => feature.processSelection())
    try {
      for(const key of ["ArrowLeft", "ArrowLeft", "ArrowRight", "ArrowRight"]) {
        document.dispatchEvent(new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true}))
        expect($.anchor).toBe(document.body)
        expect($.anchorOffset).toBe(2)
      }
      expect($.isEmpty).toBe(true)
    }
    finally { focus.mockRestore() }
  })
  it.each([
    ["ArrowRight", false, 6], ["ArrowDown", false, 2],
    ["ArrowLeft", true, 0], ["ArrowUp", true, 2],
  ] as const)("extends %s from a neighboring paragraph while keeping its text anchor", (key, backward, offset) => {
    document.body.innerHTML = '<blockquote><p>before</p></blockquote><!--keep--><blockquote><video></video></blockquote><p>after</p>'
    const video = document.querySelector("video")!
    const text = document.querySelectorAll("p")[backward ? 1 : 0].firstChild!
    $.move(text, offset)
    const event = new KeyboardEvent("keydown", {key, shiftKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(offset)
    expect($.focus).toBe(video.parentNode)
    expect($.focusOffset).toBe(backward ? 0 : 1)
    expect(hasPresentationState(video, "atomic-range-selected")).toBe(true)
  })
  it.each([false, true])("extends through nested inline and section wrappers (backward: %s)", backward => {
    document.body.innerHTML = '<section><p><b>before</b><span><!--keep--><img src="data:,"></span><i>after</i></p></section>'
    const image = document.querySelector("img")!
    const text = document.querySelector(backward ? "i" : "b")!.firstChild as Text
    $.selectRange(text, 2, text, backward ? 0 : text.length)
    const event = new KeyboardEvent("keydown", {key: backward ? "ArrowLeft" : "ArrowRight", shiftKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(image.parentNode)
    expect($.focusOffset).toBe(backward ? 1 : 2)
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(true)
  })
  it("reads replaced leaves from the live DOM and cleans disconnected selection markers", () => {
    document.body.innerHTML = '<interactive-widget></interactive-widget><img src="data:,">'
    const widget = document.querySelector("interactive-widget")!
    const image = document.querySelector("img")!
    $.move(document.body, 2)
    const press = () => document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowLeft", shiftKey: true, bubbles: true, cancelable: true}))
    press()
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(true)
    const replacement = document.createElement("video")
    widget.replaceWith(replacement)
    press()
    expect(hasPresentationState(replacement, "atomic-range-selected")).toBe(true)
    expect($.anchorOffset).toBe(2)
    image.remove()
    feature.processSelection()
    expect(hasPresentationState(image, "atomic-range-selected")).toBe(false)
    expect($.anchorOffset).toBe(1)
    expect($.focusOffset).toBe(0)
    expect($.isBackwards).toBe(true)
    feature.disable()
    expect(replacement.className).not.toContain("◆")
    expect(editor.appendix.querySelector('[part~="atomic-selection-overlay"]')).toBeNull()
  })
  it.each([
    ["<p>before</p><interactive-widget></interactive-widget>", {shiftKey: true}],
    ["<timeline-widget></timeline-widget>", {shiftKey: true}],
    ["<interactive-widget></interactive-widget>", {shiftKey: true, ctrlKey: true}],
    ["<interactive-widget></interactive-widget>", {shiftKey: true, metaKey: true}],
    ["<interactive-widget></interactive-widget>", {shiftKey: true, altKey: true}],
  ])("leaves native text, contentful widgets, and modified arrows alone (%s, %j)", (html, modifiers) => {
    editor.schema.extendWidgets([{tagName: "timeline-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = html
    const text = document.querySelector("p")?.firstChild
    $.move(text ?? document.body, text ? 2 : 0)
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", ...modifiers, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })
  it.each([false, true])("leaves arrow navigation to a capture-selected widget (shift: %s)", shiftKey => {
    const widget = document.createElement("interactive-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    appendToBody(widget)
    pointerClick(button, new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    button.focus()
    const event = new KeyboardEvent("keydown", {key: "ArrowRight", shiftKey, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(feature.isCaptureSelection).toBe(true)
    expect(feature.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
  })
  it("shows the gap before the first body element on ArrowUp", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 0)
    const event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(p, "gap-before-selected")).toBe(true)
  })
  it("moves up from the trailing body gap into the adjacent paragraph", () => {
    document.body.innerHTML = "<p>one one</p><!--keep--><p><span>two</span></p>"
    const second = document.querySelectorAll("p")[1]
    const text = second.querySelector("span")!.firstChild!
    $.selectGap(second, "after")
    feature.processSelection()

    const event = new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it("clamps a selection before the body to its start", () => {
    const p = el("p", "hello")
    $.selectRange(document.documentElement, 0)
    feature.processSelection()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect(hasPresentationState(p, "gap-before-selected")).toBe(true)
  })
  it("clamps a selection after the body to its end", () => {
    el("p", "hello")
    $.selectRange(document.documentElement, document.documentElement.childNodes.length)
    feature.processSelection()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(document.body.childNodes.length)
  })
  it("keeps select-all selections spanning the document", () => {
    const p = el("p", "hello")
    $.selectRange(document, 0, document, 1)
    feature.processSelection()
    expect($.isEmpty).toBe(false)
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(p, "gap-before-selected")).toBe(false)
  })
  it("selects the whole body on Ctrl+A", () => {
    const p = el("p", "hello")
    $.move(p.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {key: "a", ctrlKey: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.isEmpty).toBe(false)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(document.body.childNodes.length)
  })
  it.each(["ctrlKey", "metaKey"])("includes floats on %s+A even when the caret is inside a float", modifier => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(modifier === "metaKey" ? "MacIntel" : "Win32")
    document.body.innerHTML = '<p>before</p><blockquote style="float: left"><p>floating</p><custom-widget style="float: right">nested</custom-widget></blockquote><hr style="float: right"><p>after</p>'
    const float = document.querySelector("blockquote")!, widget = document.querySelector("custom-widget")!
    const text = float.querySelector("p")!.firstChild!
    $.move(text, 2)
    const event = new KeyboardEvent("keydown", {key: "a", [modifier]: true, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect($.focus).toBe(document.body)
    expect($.focusOffset).toBe(document.body.childNodes.length)
    expect($.includesNode(float)).toBe(true)
    expect($.includesNode(widget)).toBe(true)
    expect($.excludedFlowElements).toEqual([])
    expect((presentationStateElements(document, "flow-excluded")[0] ?? null)).toBeNull()
    expect($.copy().textContent).toBe("beforefloatingnestedafter")
    vi.restoreAllMocks()
  })
})

describe("native wrapper normalization", () => {
  it("unwraps generic layout wrappers while preserving blockquote selection metadata", () => {
    document.body.innerHTML = "<section><article><p>hello</p></article></section><blockquote><p>quoted</p></blockquote>"
    editor.doc.syncFromDOM()

    expect(document.querySelector("section, article")).toBeNull()
    const quote = document.querySelector("blockquote")!
    $.move(quote.querySelector("p")!.firstChild!, 2)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    editor.postSelectionPath()
    const message = postMessage.mock.lastCall?.[0] as {detail: {path: Array<{sections?: Array<{type: string}>}>}}
    expect(message.detail.path.flatMap(item => item.sections ?? []).map(item => item.type)).toContain("blockquote")
    expect(quote.parentElement).toBe(document.body)
  })
})

it("selects a single canvas item from an existing group selection", () => {
  const first = el("p", "first"), second = el("p", "second")
  expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
  $.selectElements([first, second])
  expect(editor.features.transformation.setSpatialGrouping("group")).toBe(true)
  middleClick(second)
  expect($.selectedElements).toEqual([second])
  expect(hasPresentationState(first, "element-selected")).toBe(false)
  expect(hasPresentationState(second, "element-selected")).toBe(true)
  middleClick(second)
  expect($.selectedElements).toEqual([second])
})

describe("divider selection", () => {
  it("selects a clicked divider and cleans up its markers when selection changes", () => {
    document.body.innerHTML = '<p>before</p><hr title="break"><p>after</p>'
    const divider = document.querySelector("hr")!
    const event = new MouseEvent("pointerdown", {bubbles: true, cancelable: true})
    divider.dispatchEvent(event)
    divider.dispatchEvent(new MouseEvent("pointerup", {bubbles: true}))
    divider.dispatchEvent(new MouseEvent("click", {bubbles: true}))

    expect(event.defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(divider)
    expect(hasPresentationState(divider, "element-selected")).toBe(true)
    expect(feature.selectionCaret?.getRootNode()).toBe(editor.appendix)
    expect(editor.toHTML(true)).toContain('<hr title="break">')
    expect(editor.toHTML(true)).not.toContain("◆")

    $.move(document.querySelector("p")!.firstChild!, 1)
    feature.processSelection()
    expect(divider.outerHTML).toBe('<hr title="break">')
  })

  it.each([
    '<p>before</p>\n<!--break-->\n<hr>\n<p>after</p>',
    '<blockquote>before<!--break--><hr>after</blockquote>',
    '<table><tbody><tr><td>before<hr>after</td></tr></tbody></table>',
    '<hr>',
  ])("navigates between both divider gaps and the element in %s", html => {
    document.body.innerHTML = html
    const divider = document.querySelector("hr")!
    const parent = divider.parentNode!
    const index = Array.from(parent.childNodes).indexOf(divider)
    for(const [into, out, placement] of [
      ["ArrowDown", "ArrowUp", "before"],
      ["ArrowRight", "ArrowLeft", "before"],
      ["ArrowUp", "ArrowDown", "after"],
      ["ArrowLeft", "ArrowRight", "after"],
    ] as const) {
      $.selectGap(divider, placement)
      expect(press(into).defaultPrevented).toBe(true)
      expect($.selectedElement, `${into} from the gap ${placement} the divider landed at ${$.anchor?.nodeName}:${$.anchorOffset}`).toBe(divider)
      expect(press(out).defaultPrevented).toBe(true)
      expect($.isGapSelection).toBe(true)
      expect($.anchor).toBe(parent)
      expect($.anchorOffset).toBe(index + (placement === "after" ? 1 : 0))
      expect(hasPresentationState(divider, `gap-${placement}-selected`)).toBe(true)
      expect(hasPresentationState(divider, "element-selected")).toBe(false)
    }
  })

  it.each([
    ["ArrowRight", "before", -1],
    ["ArrowDown", "before", 2],
    ["ArrowLeft", "after", 0],
    ["ArrowUp", "after", 2],
  ] as const)("selects a divider with %s from neighboring text", (key, placement, offset) => {
    document.body.innerHTML = '<p>before</p>\n<!--break--><hr>\n<p>after</p>'
    const divider = document.querySelector("hr")!
    const paragraph = placement === "before" ? divider.previousElementSibling! : divider.nextElementSibling!
    $.move(paragraph.firstChild!, offset)
    expect(press(key).defaultPrevented).toBe(true)
    expect($.selectedElement).toBe(divider)
  })
})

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

describe("block and contentful widget gaps", () => {
  const mountPages = (isolating = true) => {
    editor.schema.extendWidgets([
      {tagName: "gap-pages", editingConfig: {content: "gap-page+", isolating}},
      {tagName: "gap-page", editingConfig: {content: "p | flow*"}},
    ])
    document.body.innerHTML = '<p>Before</p><gap-pages><gap-page style="display:none"><p>Hidden</p></gap-page>\n<!--keep--><gap-page><p>Visible</p></gap-page><gap-page style="display:none"><p>Hidden last</p></gap-page></gap-pages><p>After</p>'
    editor.features.widget.refresh()
    return {pages: document.querySelector("gap-pages")!, page: document.querySelectorAll("gap-page")[1], text: document.querySelectorAll("gap-page p")[1].firstChild!}
  }

  it("redirects external gaps between structural pages into the visible page", () => {
    const {pages, page, text} = mountPages()
    const before = pages.innerHTML
    for(let offset = 0; offset <= pages.childNodes.length; offset++) {
      document.getSelection()!.setPosition(pages, offset)
      feature.processSelection()
      expect($.isGapSelection).toBe(false)
      expect(page.contains($.anchor)).toBe(true)
      expect($.anchor).toBe(text)
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    }
    $.move(pages.childNodes[1], 1)
    feature.processSelection()
    expect($.anchor).toBe(text)
    expect(pages.innerHTML).toBe(before)
  })

  it("keeps keyboard navigation from creating an inter-page gap after a whole-page selection", () => {
    const {pages, page} = mountPages()
    for(const key of ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]) {
      $.selectElement(page)
      feature.processSelection()
      press(key)
      expect($.isGapSelection).toBe(false)
      expect(page.contains($.anchor) || $.selectedElement === page).toBe(true)
    }
    $.selectElement(pages)
    feature.processSelection()
    expect($.selectedElement).toBe(pages)
    $.selectGap(pages, "after")
    feature.processSelection()
    expect($.isGapSelection).toBe(true)
    expect($.anchor).toBe(document.body)
  })

  it.each([10, 350])("redirects an internal page-boundary pointer click at y=%s into visible content", y => {
    const {pages, page, text} = mountPages()
    pages.attachShadow({mode: "open"}).append(document.createElement("slot"))
    vi.spyOn(pages, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 400))
    vi.spyOn(page, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 760, 300))
    const hit = $.widgetGapFromCoords(100, y, pages, editor.schema)
    expect(hit?.node.nodeName).toBe(pages.nodeName)
    pointerClick(pages, new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true,
      button: 0, pointerId: 91, pointerType: "mouse", clientX: 100, clientY: y}))
    expect($.anchor?.nodeName).toBe("#text")
    expect($.anchor).toBe(text)
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })

  it("retains intentional gaps in nonisolating structural widgets", () => {
    const {pages, page} = mountPages(false)
    $.selectGap(page, "before")
    feature.processSelection()
    expect($.isGapSelection).toBe(true)
    expect($.anchor).toBe(pages)
  })

  it.each(["before", "after"] as const)("moves a native gap %s an empty paragraph into it", placement => {
    document.body.innerHTML = '<blockquote><p>First</p><!--keep--> <p><br></p> <!--keep--><p>Last</p></blockquote>'
    const paragraph = document.querySelectorAll("p")[1], parent = paragraph.parentElement!
    const index = Array.from(parent.childNodes).indexOf(paragraph)
    $.move(parent, index + (placement === "after" ? 1 : 0))
    feature.processSelection()
    expect($.anchor).toBe(paragraph)
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["ArrowUp", "ArrowDown"])("leaves %s navigation from an empty paragraph to the browser", key => {
    document.body.innerHTML = '<p><br></p><p>Next</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph)
    feature.processSelection()
    expect(press(key).defaultPrevented).toBe(false)
    expect($.anchor).toBe(paragraph)
    expect($.isGapSelection).toBe(false)
  })

  it("does not trap navigation in an empty paragraph next to a table", () => {
    document.body.innerHTML = '<p><br></p><table><tbody><tr><td>Cell</td></tr></tbody></table>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph)
    feature.processSelection()
    expect(press("ArrowDown").defaultPrevented).toBe(false)
    expect($.anchor).toBe(paragraph)
  })

  it("keeps a range that includes an empty paragraph", () => {
    document.body.innerHTML = '<p>First</p><p><br></p><p>Last</p>'
    $.selectRange(document.body, 1, document.body, 2)
    feature.processSelection()
    expect($.isEmpty).toBe(false)
    expect($.selectedElement).toBe(document.querySelectorAll("p")[1])
  })

  it("enters an empty paragraph in an editable widget at a native boundary", () => {
    editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<content-widget><p>First</p><p><br></p></content-widget>'
    editor.features.widget.refresh()
    const widget = document.querySelector("content-widget")!, paragraph = widget.lastElementChild!
    $.move(widget, 1)
    feature.processSelection()
    expect($.anchor).toBe(paragraph)
    expect($.isGapSelection).toBe(false)
  })

  it.each(["table", "content-widget", "blockquote", "h2"])("navigates above and below a %s", tag => {
    editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "flow*"}}])
    const content = tag === "table" ? '<tbody><tr><td><b>First</b></td><td>Last</td></tr></tbody>' : '<b>First</b> Last'
    document.body.innerHTML = `<blockquote>Before<!--keep--><${tag}>${content}</${tag}><!--keep-->After</blockquote>`
    const element = document.body.firstElementChild!.firstElementChild!
    if(tag === "content-widget") editor.features.widget.refresh()
    const first = element.querySelector("b")!.firstChild!, last = tag === "table" ? element.querySelectorAll("td")[1].firstChild! : element.lastChild!
    for(const [key, text, offset, placement] of [["ArrowUp", first, 0, "before"], ["ArrowDown", last, -1, "after"]] as const) {
      $.move(text, offset)
      expect(press(key).defaultPrevented).toBe(true)
      expect($.anchor).toBe(element.parentNode)
      expect($.isGapSelection).toBe(true)
      expect(hasPresentationState(element, `gap-${placement}-selected`)).toBe(true)
      expect(feature.selectionCaret?.getAttribute("part")).toContain("gap-caret")
    }
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["before", "after"] as const)("resolves a mouse hit %s an uncaptioned table", placement => {
    document.body.innerHTML = '<blockquote>Before<!--keep--><table><tbody><tr><td>Cell</td></tr></tbody></table><!--keep-->After</blockquote>'
    const table = document.querySelector("table")!, text = table.querySelector("td")!.firstChild!
    vi.spyOn(table, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 100, 200, 100))
    const caret = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    const elements = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({offsetNode: text, offset: placement === "before" ? 0 : 4})})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.querySelector("blockquote")!]})
    try {
      const point = $.pointFromCoords(50, placement === "before" ? 90 : 210, document.querySelector("blockquote"), editor.schema)
      expect(point).toMatchObject({node: table.parentNode, offset: placement === "before" ? 2 : 3, overrideNative: true})
      $.selectRange(point!.node, point!.offset)
      feature.processSelection()
      expect($.isGapSelection).toBe(true)
      expect(hasPresentationState(table, `gap-${placement}-selected`)).toBe(true)
    }
    finally {
      if(caret) Object.defineProperty(document, "caretPositionFromPoint", caret)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(elements) Object.defineProperty(document, "elementsFromPoint", elements)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it("types after a final table and supports undo and redo", async () => {
    document.body.innerHTML = '<table><tbody><tr><td>Cell</td></tr></tbody></table>'
    const table = document.querySelector("table")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(table.querySelector("td")!.firstChild!, -1)
    expect(press("ArrowDown").defaultPrevented).toBe(true)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
    document.body.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "After", bubbles: true, cancelable: true}))
    expect(table.nextElementSibling?.textContent).toBe("After")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(document.body.textContent).toBe("Cell")
    editor.doc.redo()
    await Promise.resolve()
    expect(document.body.textContent).toBe("CellAfter")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("uses the final table boundary when native hit testing returns the preceding paragraph", () => {
    document.body.innerHTML = '<p>Before</p><!--keep--><table><tbody><tr><td>Cell</td></tr></tbody></table>'
    const paragraph = document.querySelector("p")!, table = document.querySelector("table")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 200, 20))
    vi.spyOn(table, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 80, 200, 100))
    const caret = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    const elements = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({offsetNode: paragraph.firstChild, offset: 6})})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    try {
      const point = $.pointFromCoords(50, 190, document.body, editor.schema)
      expect(point).toMatchObject({node: document.body, offset: 3, overrideNative: true})
      $.selectRange(point!.node, point!.offset)
      feature.processSelection()
      expect(hasPresentationState(table, "gap-after-selected")).toBe(true)
      expect($.isGapSelection).toBe(true)
    }
    finally {
      if(caret) Object.defineProperty(document, "caretPositionFromPoint", caret)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(elements) Object.defineProperty(document, "elementsFromPoint", elements)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it("exposes a standard block gap beside bare text inside a contentful widget", () => {
    editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<content-widget>Before<blockquote><p>Inside</p></blockquote>After</content-widget>'
    editor.features.widget.refresh()
    const widget = document.querySelector("content-widget")!, block = widget.querySelector("blockquote")!
    $.selectGap(block, "before")
    feature.processSelection()
    expect($.isGapSelection).toBe(true)
    expect(hasPresentationState(block, "gap-before-selected")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("keeps a text caret beside an inline image in a paragraph", () => {
    document.body.innerHTML = '<p>Before<img alt="inline">After</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph, 1)
    expect($.isGapSelection).toBe(false)
    expect($.isTextSelection).toBe(true)
  })
})

describe("list gap selection", () => {
  const mount = (tag: string) => {
    document.body.innerHTML = `<p>Before</p>\n<${tag}><!--keep--><${tag === "dl" ? "dt" : "li"}><b>First</b></${tag === "dl" ? "dt" : "li"}><${tag === "dl" ? "dd" : "li"}>Last</${tag === "dl" ? "dd" : "li"}></${tag}>\n<p>After</p>`
    return document.querySelector(tag)!
  }

  it.each(["ul", "ol", "dl", "menu"])("navigates through both outer gaps of a %s", tag => {
    const list = mount(tag)
    for(const key of ["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"]) {
      const backward = key === "ArrowLeft" || key === "ArrowUp"
      const text = backward ? list.querySelector("b")!.firstChild! : list.lastElementChild!.firstChild!
      $.move(text, backward ? 0 : -1)
      expect(press(key).defaultPrevented).toBe(true)
      expect($.listGap).toEqual({element: list, placement: backward ? "before" : "after"})
      expect(hasPresentationState(list, `gap-${backward ? "before" : "after"}-selected`)).toBe(true)
      expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-gap")
      expect(press(backward ? "ArrowRight" : "ArrowLeft").defaultPrevented).toBe(true)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(backward ? 0 : 4)
      expect(hasPresentationState(list, "gap-before-selected") || hasPresentationState(list, "gap-after-selected")).toBe(false)
    }
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"])("stops when approaching a list with %s", key => {
    const list = mount("ol")
    const forward = key === "ArrowRight" || key === "ArrowDown"
    const sibling = forward ? list.previousElementSibling! : list.nextElementSibling!
    $.move(sibling.firstChild!, forward ? -1 : 0)
    expect(press(key).defaultPrevented).toBe(true)
    expect($.listGap).toEqual({element: list, placement: forward ? "before" : "after"})
  })

  it.each(["blockquote", "li", "td"])("paints list gaps beside text and comments in a %s", tag => {
    document.body.innerHTML = `<${tag}>Before<!--keep--><ul><li>Item</li></ul>\n<!--keep too-->After</${tag}>`
    const list = document.querySelector("ul")!
    for(const placement of ["before", "after"] as const) {
      $.selectGap(list, placement)
      feature.processSelection()
      expect($.isGapSelection).toBe(true)
      expect(hasPresentationState(list, `gap-${placement}-selected`)).toBe(true)
    }
  })

  it("crosses nested list edges one at a time", () => {
    document.body.innerHTML = '<ul><li>Outer<ol><!--keep--><li>Inner</li></ol></li></ul>'
    const outer = document.querySelector("ul")!, inner = document.querySelector("ol")!
    $.move(inner.querySelector("li")!.firstChild!, -1)
    press("ArrowRight")
    expect($.listGap).toEqual({element: inner, placement: "after"})
    press("ArrowRight")
    expect($.listGap).toEqual({element: outer, placement: "after"})
    press("ArrowLeft")
    expect($.anchor).toBe(inner.querySelector("li")!.firstChild)
  })

  it("keeps empty lists virtual between their selectable outer gaps", () => {
    document.body.innerHTML = '<ul><!--empty--></ul>'
    const list = document.querySelector("ul")!
    $.selectGap(list, "before")
    press("ArrowUp")
    expect($.listGap?.placement).toBe("before")
    press("ArrowDown")
    expect(editor.features.list.isVirtualSelection).toBe(true)
    press("ArrowDown")
    expect($.listGap?.placement).toBe("after")
    press("ArrowDown")
    expect($.listGap?.placement).toBe("after")
    expect(list.childNodes).toHaveLength(1)
  })

  it("preserves ordinary item editing, extended selections, and replaced endpoints", () => {
    const list = mount("ul"), text = list.querySelector("b")!.firstChild!
    $.move(text, 2)
    expect(press("ArrowRight").defaultPrevented).toBe(false)
    $.move(text, 0)
    expect(press("ArrowLeft", {shiftKey: true}).defaultPrevented).toBe(false)
    list.replaceWith(document.createElement("p"))
    expect(() => press("ArrowRight")).not.toThrow()
    feature.processSelection()
    expect(hasPresentationState(list, "gap-before-selected") || hasPresentationState(list, "gap-after-selected")).toBe(false)
  })

  it("leaves a widget at a list edge atomic while navigating to the outer gap", () => {
    document.body.innerHTML = '<ul><li><list-gap-widget><ol><li>Private</li></ol></list-gap-widget></li></ul>'
    const widget = document.querySelector("list-gap-widget")!, list = document.querySelector("ul")!
    $.selectElement(widget)
    press("ArrowRight")
    expect($.anchor).toBe(widget.parentElement)
    press("ArrowRight")
    expect($.listGap).toEqual({element: list, placement: "after"})
    press("ArrowLeft")
    expect($.selectedElement).toBe(widget)
  })

  it("clears gap presentation when another source replaces the list", () => {
    const list = mount("ul")
    $.selectGap(list, "after")
    feature.processSelection()
    expect(hasPresentationState(list, "gap-after-selected")).toBe(true)
    list.replaceWith(document.createElement("p"))
    feature.processSelection()
    expect(hasPresentationState(list, "gap-before-selected") || hasPresentationState(list, "gap-after-selected")).toBe(false)
    expect($.listGap).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["before", "after"] as const)("types outside the list from its %s gap and supports undo", async placement => {
    const list = mount("ol")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = list.innerHTML
    $.selectGap(list, placement)
    feature.processSelection()
    document.body.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "New", bubbles: true, cancelable: true}))
    expect((placement === "before" ? list.previousElementSibling : list.nextElementSibling)?.textContent).toBe("New")
    expect(list.innerHTML).toBe(original)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(document.querySelector("ol")!.innerHTML).toBe(original)
    expect(document.body.textContent).not.toContain("New")
    editor.doc.redo()
    await Promise.resolve()
    expect(document.body.textContent).toContain("New")
  })
})

describe("disclosure gap navigation", () => {
  beforeEach(() => {
    document.body.innerHTML = '<p>Before</p>\n<details><summary><b>Heading</b></summary><p>Body</p></details>\n<p>After</p>'
  })

  it.each(["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"])("stops at both sides of a closed disclosure with %s", key => {
    const details = document.querySelector("details")!
    const backward = key === "ArrowLeft" || key === "ArrowUp"
    const text = details.querySelector("b")!.firstChild!
    $.move(text, backward ? 0 : -1)
    expect(press(key).defaultPrevented).toBe(true)
    expect($.detailsGap).toEqual({element: details, placement: backward ? "before" : "after"})
    expect(hasPresentationState(details, backward ? "gap-before-selected" : "gap-after-selected")).toBe(true)
    expect(details.open).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.appendix.querySelector('[part~="gap-caret"]')).not.toBeNull()
  })

  it.each(["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp"])("stops beside a disclosure when approaching it with %s", key => {
    const details = document.querySelector("details")!
    const forward = key === "ArrowRight" || key === "ArrowDown"
    $.move((forward ? details.previousElementSibling : details.nextElementSibling)!.firstChild!, forward ? -1 : 0)
    expect(press(key).defaultPrevented).toBe(true)
    expect($.detailsGap).toEqual({element: details, placement: forward ? "before" : "after"})
    expect(press(key).defaultPrevented).toBe(true)
    expect($.anchor).toBe(details.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(forward ? 0 : 7)
    expect(details.open).toBe(false)
  })

  it("exits an open disclosure from its last body block and reenters from its following gap", () => {
    const details = document.querySelector("details")!
    details.open = true
    const text = details.querySelector("p")!.firstChild!
    $.move(text, -1)
    expect(press("ArrowDown").defaultPrevented).toBe(true)
    expect($.detailsGap?.placement).toBe("after")
    expect(press("ArrowUp").defaultPrevented).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(4)
  })

  it.each(["blockquote", "li", "td"])("paints details gaps among bare text in a %s", tag => {
    document.body.innerHTML = `<${tag}>Before<details><summary>Heading</summary></details>After</${tag}>`
    const details = document.querySelector("details")!
    for(const placement of ["before", "after"] as const) {
      $.selectGap(details, placement)
      feature.processSelection()
      expect($.isGapSelection).toBe(true)
      expect(hasPresentationState(details, `gap-${placement}-selected`)).toBe(true)
    }
  })

  it("crosses nested disclosure boundaries one at a time", () => {
    document.body.innerHTML = '<details open><summary>Outer</summary><details><summary>Inner</summary></details></details>'
    const outer = document.querySelector("details")!
    const inner = outer.querySelector("details")!
    $.move(inner.querySelector("summary")!.firstChild!, -1)
    press("ArrowRight")
    expect($.detailsGap?.element).toBe(inner)
    press("ArrowRight")
    expect($.detailsGap?.element).toBe(outer)
    expect($.detailsGap?.placement).toBe("after")
  })

  it("keeps the caret in an outer document gap when there is nowhere farther to move", () => {
    document.body.innerHTML = '<details><summary>Heading</summary></details>'
    const details = document.querySelector("details")!
    $.selectGap(details, "before")
    expect(press("ArrowUp").defaultPrevented).toBe(true)
    expect($.detailsGap?.placement).toBe("before")
    $.selectGap(details, "after")
    expect(press("ArrowDown").defaultPrevented).toBe(true)
    expect($.detailsGap?.placement).toBe("after")
  })

  it("does not intercept ordinary summary editing, shift selection, or stale endpoints", () => {
    const details = document.querySelector("details")!
    const text = details.querySelector("b")!.firstChild!
    $.move(text, 3)
    expect(press("ArrowRight").defaultPrevented).toBe(false)
    $.move(text, 0)
    expect(press("ArrowLeft", {shiftKey: true}).defaultPrevented).toBe(false)
    details.remove()
    expect(() => press("ArrowRight")).not.toThrow()
  })

  it("keeps an empty open body editable instead of turning it into an outer gap", () => {
    document.body.innerHTML = '<details open><summary>Heading</summary><p></p></details>'
    const paragraph = document.querySelector("details > p")!
    $.move(paragraph)
    feature.processSelection()
    expect($.isGapSelection).toBe(false)
    expect(hasPresentationState(paragraph, "empty-selected")).toBe(true)
  })

  it("only exits a multiline summary vertically from its first or last line", () => {
    document.body.innerHTML = '<details><summary>012345678901234567890123456789</summary></details>'
    const text = document.querySelector("summary")!.firstChild!
    const original = Range.prototype.getBoundingClientRect
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {configurable: true, value: function(this: Range) {
      return new DOMRect(20, 100 + Math.min(2, Math.floor(this.startOffset / 10)) * 20, 1, 20)
    }})
    try {
      $.move(text, 15)
      expect(press("ArrowUp").defaultPrevented).toBe(false)
      expect(press("ArrowDown").defaultPrevented).toBe(false)
      $.move(text, 5)
      expect(press("ArrowUp").defaultPrevented).toBe(true)
      expect($.detailsGap?.placement).toBe("before")
      $.move(text, 25)
      expect(press("ArrowDown").defaultPrevented).toBe(true)
      expect($.detailsGap?.placement).toBe("after")
    }
    finally {
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {configurable: true, value: original})
    }
  })

  it.each(["before", "after"] as const)("inserts typed content outside details from its %s gap", placement => {
    const details = document.querySelector("details")!
    const original = details.innerHTML
    $.selectGap(details, placement)
    feature.processSelection()
    document.body.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertText", data: "New", bubbles: true, cancelable: true}))
    const paragraph = placement === "before" ? details.previousElementSibling : details.nextElementSibling
    expect(paragraph?.textContent).toBe("New")
    expect(details.innerHTML).toBe(original)
    expect(details.open).toBe(false)
  })
})


describe("caption numbering editing preview", () => {
  const preview = (caption: Element) => hasPresentationState(caption, "caption-placeholder")

  it.each(["caret", "range", "content element", "figure element"])("previews an empty caption for a %s selection in the figure", selection => {
    document.body.innerHTML = '<figure><p>Content</p><figcaption></figcaption></figure><p>Other</p>'
    const figure = document.querySelector("figure")!
    const content = figure.querySelector("p")!
    const caption = figure.querySelector("figcaption")!
    if(selection === "caret") $.move(content.firstChild!, 2)
    else if(selection === "range") {
      document.getSelection()!.setBaseAndExtent(content.firstChild!, 1, content.firstChild!, 4)
    }
    else $.selectElement(selection === "figure element" ? figure : content)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(preview(caption)).toBe(true)
    expect(hasPresentationState(caption, "caption-editing")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
    $.move(caption, 0)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(hasPresentationState(caption, "caption-editing")).toBe(true)
    $.move(document.body.lastElementChild!.firstChild!, 1)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(preview(caption)).toBe(false)
    expect(hasPresentationState(caption, "caption-editing")).toBe(false)
  })

  it.each(["figcaption", "caption"])("does not grey a populated %s while editing nested text", tag => {
    document.body.innerHTML = tag === "figcaption"
      ? '<figure><img><figcaption><p><b>Caption</b></p></figcaption></figure><p>Other</p>'
      : '<table><caption><p><b>Caption</b></p></caption><tbody><tr><td>Cell</td></tr></tbody></table><p>Other</p>'
    const caption = document.querySelector(tag)!
    $.move(caption.querySelector("b")!.firstChild!, 2)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(preview(caption)).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
    $.move(document.body.lastElementChild!.firstChild!, 1)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(preview(caption)).toBe(false)
  })

  it.each(["figcaption", "caption"])("previews an empty %s and cleans up on disable", tag => {
    document.body.innerHTML = tag === "figcaption"
      ? '<figure><img><figcaption></figcaption></figure>'
      : '<table><caption></caption><tbody><tr><td>Cell</td></tr></tbody></table>'
    const caption = document.querySelector(tag)!
    $.move(caption, 0)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(preview(caption)).toBe(true)
    feature.disable()
    expect(preview(caption)).toBe(false)
  })
})


it.each(["", "<br>", "<p><b><br></b></p>", " "])("limits the caption placeholder to empty content during editing: %s", content => {
  document.body.innerHTML = `<figure><img><figcaption>${content}</figcaption></figure><p>Other</p>`
  const caption = document.querySelector("figcaption")!
  $.move(caption.querySelector("b") ?? caption, 0)
  feature.processSelection(undefined, {scrollIntoView: false})
  expect(hasPresentationState(caption, "caption-placeholder")).toBe(true)
  expect(editor.toHTML(true)).not.toContain("◆")
  caption.textContent = "Typed caption"
  $.move(caption.firstChild!, 2)
  feature.processSelection(undefined, {scrollIntoView: false})
  expect(hasPresentationState(caption, "caption-placeholder")).toBe(false)
  caption.replaceChildren(document.createElement("br"))
  $.move(caption, 0)
  feature.processSelection(undefined, {scrollIntoView: false})
  expect(hasPresentationState(caption, "caption-placeholder")).toBe(true)
  expect(feature.selectionCaret?.matches('[part~="selection-caret-gap"]') ?? false).toBe(false)
  $.move(document.body.lastElementChild!.firstChild!, 1)
  feature.processSelection(undefined, {scrollIntoView: false})
  expect(hasPresentationState(caption, "caption-placeholder")).toBe(false)
})

it("does not consider a caption containing a widget or image empty", () => {
  for(const content of ['<img>', '<caption-widget></caption-widget>']) {
    document.body.innerHTML = `<figure><p>Content</p><figcaption>${content}</figcaption></figure>`
    const caption = document.querySelector("figcaption")!
    $.move(caption, 0)
    feature.processSelection(undefined, {scrollIntoView: false})
    expect(hasPresentationState(caption, "caption-placeholder")).toBe(false)
  }
})

describe("selectDropRange", () => {
  it.each([
    ["SVG text", '<svg><text>graphic</text></svg>', "svg text"],
    ["media-adjacent text", '<video></video><p>target</p>', "p"],
    ["widget light-DOM text", '<drop-widget><span>inside</span></drop-widget>', "widget text"],
  ])("collapses a real range at its %s endpoint", (_label, html, target) => {
    document.body.innerHTML = html
    const endpoint = target === "svg text"
      ? document.querySelector("svg text")!.firstChild!
      : target === "widget text"
        ? document.querySelector("drop-widget span")!.firstChild!
        : document.querySelector("p")!.firstChild!
    const offset = 2
    const range = document.createRange()
    range.setStart(endpoint, offset)
    range.collapse(true)

    feature.selectDropRange(range, {scrollIntoView: false})

    const selection = document.getSelection()!
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(endpoint)
    expect(selection.anchorOffset).toBe(offset)
  })

  it.each(["open", "nested open"] as const)("releases %s shadow focus and widget capture before placing the caret", mode => {
    const widget = document.createElement("focused-drop-widget")
    const button = document.createElement("button")
    const shadow = widget.attachShadow({mode: "open"})
    const nested = mode.startsWith("nested") ? document.createElement("nested-drop-widget") : null
    const focusRoot = nested ? nested.attachShadow({mode: "open"}) : shadow
    if(nested) shadow.append(nested)
    focusRoot.append(button)
    const paragraph = el("p", "destination")
    appendToBody(widget)
    button.focus()
    feature.captureElement(widget)
    button.focus()
    expect(document.activeElement).toBe(widget)
    expect(focusRoot.activeElement).toBe(button)
    const text = paragraph.firstChild!
    const range = document.createRange()
    range.setStart(text, 4)
    range.collapse(true)

    feature.selectDropRange(range, {scrollIntoView: false})

    expect(feature.captureSelectedWidget).toBeNull()
    expect(document.activeElement).not.toBe(widget)
    expect(focusRoot.activeElement).not.toBe(button)
    expect(document.getSelection()!.anchorNode).toBe(text)
    expect(document.getSelection()!.anchorOffset).toBe(4)
  })

  it("clears table cell selection and selected quote state", () => {
    document.body.innerHTML = '<blockquote><table><tbody><tr><td>one</td><td>two</td></tr></tbody></table><p>destination</p></blockquote>'
    const quote = document.querySelector("blockquote")!
    const cells = Array.from(document.querySelectorAll("td"))
    const paragraphText = document.querySelector("p")!.firstChild!
    expect(editor.features.table.selectCells(cells[0] as HTMLTableCellElement, cells[1] as HTMLTableCellElement)).toBe(true)
    expect(feature.selectSectionElement(quote)).toBe(true)
    const range = document.createRange()
    range.setStart(paragraphText, 2)
    range.collapse(true)

    feature.selectDropRange(range, {scrollIntoView: false})

    expect(editor.features.table.hasCellSelection).toBe(false)
    expect(feature.selectedSectionElement).toBeNull()
    expect(document.getSelection()!.anchorNode).toBe(paragraphText)
    expect(document.getSelection()!.anchorOffset).toBe(2)
  })
})

describe("selection paint rules", () => {
  const caretHosts = (state: string) => presentationStateElements(document, state)

  it.each(["<p>text</p>", "<blockquote><p>text</p></blockquote>"])("suppresses the editable root's caret after a paragraph in %s", html => {
    renderTextRects()
    document.body.innerHTML = html
    const paragraph = document.querySelector("p")!
    $.selectGap(paragraph, "after")
    feature.processSelection()

    expect(feature.selectionCaret?.getAttribute("part")).toContain("gap-caret-gap-after-selected")
    expect(hasPresentationState(document.documentElement, "gap-caret-host")).toBe(true)
    expect(hasPresentationState(document.body, "gap-caret-host")).toBe(true)
    expect(document.body.innerHTML).toBe(html)

    $.move(paragraph.firstChild!, 2)
    feature.processSelection()

    expect(caretHosts("gap-caret-host")).toEqual([])
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    expect(document.body.innerHTML).toBe(html)
  })

  it("keeps caret paint installed while the same gap is processed again", () => {
    renderTextRects()
    document.body.innerHTML = "<p>before</p><ul><li>item</li></ul><p>after</p><p>far</p>"
    const list = document.querySelector("ul")!
    const [before, , after, far] = Array.from(document.body.children)
    $.selectGap(list, "before")
    feature.processSelection()
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
    expect(hasPresentationState(list, "gap-before-selected")).toBe(true)
    // Cover Chromium's caret positions and iPad Safari's editable root
    // without a descendant rule that restyles every element.
    expect(caretHosts("gap-caret-host")).toEqual([document.documentElement, document.body, before, list, after])
    expect(hasPresentationState(far, "gap-caret-host")).toBe(false)

    // This DOM replaces a rule to change its selector.
    const replaced = vi.spyOn(CSSStyleSheet.prototype, "insertRule")
    const selectors = () => replaced.mock.calls.map(([text]) => text.slice(0, text.indexOf("{")).trim())
    try {
      // Processing clears the previous markers before it marks the current
      // selection, and reads layout in between. A rule that only repaints
      // must not leave and return.
      feature.processSelection()
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
      expect(selectors().some(selector => selector.includes("body > ul:nth-child(2)"))).toBe(true)
      expect(selectors().some(selector => selector.includes("body:where(body)") || selector.includes("body.ww-inactive-presentation"))).toBe(false)
      expect(caretHosts("gap-caret-host")).toEqual([document.documentElement, document.body, before, list, after])

      $.move(document.querySelector("li")!.firstChild!, 2)
      feature.processSelection()
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
      expect(caretHosts("gap-caret-host")).toEqual([])
      expect(document.body.innerHTML).toBe("<p>before</p><ul><li>item</li></ul><p>after</p><p>far</p>")
    }
    finally { replaced.mockRestore() }
  })

  it("hides the native caret of a node selection around the selected node", () => {
    renderTextRects()
    document.body.innerHTML = "<p>zero</p><p>one</p><p>two</p><hr><p>three</p><p>four</p><p>five</p>"
    const [zero, one, two, rule, three, four, five] = Array.from(document.body.children)
    $.selectElement(rule)
    feature.processSelection()
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(true)
    expect(hasPresentationState(rule, "element-selected")).toBe(true)
    // Both range boundaries: up to the nearest caret position on each side,
    // plus one more element.
    expect(caretHosts("node-caret-host")).toEqual([one, two, rule, three, four])
    expect(hasPresentationState(zero, "node-caret-host")).toBe(false)
    expect(hasPresentationState(five, "node-caret-host")).toBe(false)
    expect(hasPresentationState(document.body, "node-caret-host")).toBe(false)

    $.move(four.firstChild!, 1)
    feature.processSelection()
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
    expect(caretHosts("node-caret-host")).toEqual([])
    expect(editor.toHTML(true)).not.toMatch(/caret-host|◆/)
  })
})

describe("nativeCaretHosts()", () => {
  const hostsAt = (container: Node, offset: number, focus = container, focusOffset = offset) => {
    document.getSelection()!.setBaseAndExtent(container, offset, focus, focusOffset)
    return nativeCaretHosts(document.getSelection()!)
  }
  beforeEach(() => {
    // The editing frame is editable as a whole.
    document.body.contentEditable = "true"
    renderTextRects()
  })
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.removeAttribute("contenteditable")
  })

  it("collects the blocks beside a gap up to the nearest caret position and one more", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>\n  <p>c</p><p>d</p><p>e</p>"
    const [a, b, c, d, e] = Array.from(document.body.children)
    expect(new Set(hostsAt(document.body, 3))).toEqual(new Set([b, a, c, d]))
    expect(hostsAt(document.body, 0)).toEqual([a, b])
    expect(hostsAt(document.body, document.body.childNodes.length)).toEqual([e, d])
    expect(hostsAt(b.firstChild!, 1)).toEqual([b])
  })

  it("passes content that cannot hold a caret position", () => {
    document.body.innerHTML = '<p>a</p><blockquote></blockquote><p style="display: none">hidden</p><p inert>inert</p><p style="visibility: hidden">ghost</p><!-- note --><p>b</p><p>c</p><p>d</p>'
    const [a, empty, hidden, inert, ghost, b, c, d] = Array.from(document.body.children)
    const hosts = hostsAt(document.body, 1)
    expect(new Set(hosts)).toEqual(new Set([a, empty, inert, ghost, b, c]))
    expect(hosts).not.toContain(hidden)
    expect(hosts).not.toContain(d)
  })

  it("stops at atomic content and non-editable elements", () => {
    document.body.innerHTML = '<p>a</p><hr><p>b</p><blockquote contenteditable="false">fixed</blockquote><p>c</p>'
    const [a, rule, b, fixed, c] = Array.from(document.body.children)
    expect(new Set(hostsAt(document.body, 1))).toEqual(new Set([a, rule, b]))
    expect(new Set(hostsAt(document.body, 3))).toEqual(new Set([b, rule, fixed, c]))
  })

  it("includes a container whose own text is beside the boundary", () => {
    document.body.innerHTML = "<table><tbody><tr><td>text<ul><li>item</li></ul></td></tr></tbody></table><p>after</p>"
    const cell = document.querySelector("td")!, list = document.querySelector("ul")!
    expect(new Set(hostsAt(cell, 1))).toEqual(new Set([cell, list]))
  })

  it("falls back to BODY when no caret position is near the boundary", () => {
    document.body.innerHTML = "<blockquote><div></div></blockquote><p>after</p>"
    const section = document.querySelector("blockquote")!
    expect(hostsAt(section, 1)).toEqual([document.body])
  })

  it("covers both boundaries of a range around a node", () => {
    document.body.innerHTML = "<p>a</p><custom-widget></custom-widget><p>b</p><p>c</p>"
    const [a, widget, b, c] = Array.from(document.body.children)
    expect(new Set(hostsAt(document.body, 1, document.body, 2))).toEqual(new Set([a, widget, b, c]))
  })
})
