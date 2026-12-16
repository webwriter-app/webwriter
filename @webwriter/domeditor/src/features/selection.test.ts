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

  it.each(["primary", "middle"])("selects the element owning the hovered border on a %s click without starting a text drag", button => {
    const paragraph = el("p", "First ") as HTMLElement
    const strong = document.createElement("strong")
    strong.textContent = "answer"
    paragraph.append(strong)
    el("p", "Other")
    $.move(paragraph.firstChild!, 1)
    const before = document.body.innerHTML
    rect(paragraph, 20, 20, 200, 30)
    const caret = hover(strong)
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selectable")
    expect(caret.style.getPropertyValue("--hover-border-outset")).toBe("16px")
    expect(caret.style.getPropertyValue("--hover-border-width")).toBe("20px")
    strong.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 75, clientY: 23}))
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selectable")
    strong.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 75, clientY: 25}))
    expect(caret.getAttribute("part")).toContain("hover-caret-selectable")
    const options = {bubbles: true, composed: true, cancelable: true}
    caret.dispatchEvent(new PointerEvent("pointerover", options))
    caret.dispatchEvent(new PointerEvent("pointermove", options))
    if(button === "middle") {
      const {down, up, click} = middleClick(caret, {clientX: 16, clientY: 28})
      expect([down, up, click].every(event => event.defaultPrevented)).toBe(true)
    }
    else {
      const down = new PointerEvent("pointerdown", options)
      pointerClick(caret, down)
      expect(down.defaultPrevented).toBe(true)
    }
    expect($.selectedElement).toBe(paragraph)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-node")
    expect(caret.getAttribute("part")).toContain("hover-caret-suppressed")
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selectable")
    expect(feature.isInDragSelection).toBe(false)
    expect(document.body.innerHTML).toBe(before)
  })

  it("cancels a middle click after a drag or a change of frame owner", () => {
    const first = el("p", "First") as HTMLElement
    const second = el("p", "Second") as HTMLElement
    rect(first, 20, 20, 200, 30)
    rect(second, 20, 50, 200, 30)
    const arm = (target: HTMLElement, clientY: number) => {
      const caret = hover(target)
      target.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 75, clientY}))
      expect(caret.getAttribute("part")).toContain("hover-caret-selectable")
      return caret
    }
    const caret = arm(first, 30)
    const init = {button: 1, bubbles: true, composed: true, cancelable: true, clientX: 16, clientY: 49}
    for(const action of ["move", "retarget"]) {
      caret.dispatchEvent(new PointerEvent("pointerdown", {...init, buttons: 4}))
      if(action === "move") caret.dispatchEvent(new PointerEvent("pointermove", {...init, buttons: 4, clientY: 30}))
      else arm(second, 60)
      caret.dispatchEvent(new PointerEvent("pointerup", init))
      caret.dispatchEvent(new MouseEvent("auxclick", init))
      expect($.selectedElement).toBeUndefined()
    }
  })

  it("uses only the selection outline for selected and capture-selected targets", async () => {
    const widget = el("interactive-widget") as HTMLElement
    const paragraph = el("p", "Other") as HTMLElement
    const caret = hover(widget)
    feature.captureElement(widget)
    expect(feature.selectionCaret?.getAttribute("part")).toContain("selection-caret-capture")
    expect(caret.getAttribute("part")).toContain("hover-caret-suppressed")
    feature.selectElement(widget)
    expect(caret.getAttribute("part")).toContain("hover-caret-suppressed")
    hover(paragraph)
    expect(caret.getAttribute("part")).not.toContain("hover-caret-suppressed")
    feature.showStyleTargetHover([paragraph, widget])
    expect(caret.getAttribute("part")).not.toContain("hover-caret-suppressed")
    expect(editor.appendix.querySelectorAll('[part~="hover-caret-suppressed"]')).toHaveLength(1)
    feature.showStyleTargetHover(null)
    hover(widget)
    $.move(paragraph.firstChild!, 1)
    feature.processSelection()
    await frame()
    expect(caret.getAttribute("part")).not.toContain("hover-caret-suppressed")
  })

  it("ignores secondary presses, toolbox previews and a stale hover owner", () => {
    const paragraph = el("p", "Text") as HTMLElement
    const other = el("p", "Other")
    $.move(other.firstChild!, 2)
    rect(paragraph, 20, 20, 200, 30)
    const caret = hover(paragraph)
    paragraph.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 75, clientY: 30}))
    expect(caret.getAttribute("part")).toContain("hover-caret-selectable")
    const press = (button = 0) => caret.dispatchEvent(new PointerEvent("pointerdown", {button, bubbles: true, composed: true, cancelable: true}))
    press(2)
    expect($.selectedElement).toBeUndefined()
    feature.showStyleTargetHover(other)
    expect(caret.getAttribute("part")).not.toContain("hover-caret-selectable")
    press()
    expect($.selectedElement).toBeUndefined()
    // Returning directly to the document can skip the toolbox's mouseleave.
    hover(paragraph)
    paragraph.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 75, clientY: 30}))
    expect(hasPresentationState(other, "style-target-hovered")).toBe(false)
    expect(caret.getAttribute("part")).toContain("hover-caret-selectable")
    paragraph.replaceWith(paragraph.cloneNode(true))
    press()
    expect($.selectedElement).toBeUndefined()
    expect(document.getSelection()?.anchorNode).toBe(other.firstChild)
  })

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
