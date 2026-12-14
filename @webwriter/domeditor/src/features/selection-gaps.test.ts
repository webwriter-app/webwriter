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
