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
