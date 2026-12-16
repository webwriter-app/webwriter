// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {readCaptionEnumeration} from "../caption-enumeration"
import {attributionAttributes} from "../attribution.js"
import {documentThemeProperties} from "../document-theme-options"
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import "happy-dom"
import '@testing-library/jest-dom/vitest'

import * as Y from "yjs"
import { DOMEditor } from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import { $, cloneWithoutEditorMarkers, getInertDocument } from "../utility"
import {excludedMarkNames} from "../marks"
import {documentSectionNames} from "../document-sections"
import {mathElement} from "../math"
import {graphicShapeDragType} from "../graphic"
import {elementAttributeState} from "../element-attributes"
import {floatSideFromStyles} from "../element-styles"
import {isMediaType, mediaDefaultHTML} from "../media"
import {elementDragType, nodeDragType, insertionMenuItems, ribbonInsertionDragType} from "../components/insertion-menu"
import {replayHostDrag, selectionChangeEvent, type RibbonDropPosition, type SelectionChangeDetail} from "../editor-bridge"
import {
  createManipulationHarness,
  fragmentFromHTML,
  packageDrop,
  ribbonData,
  shapeData,
  transferEvent,
} from "./manipulation.test-utils"

const {
  setup, teardown, expectBodyToBe, expectClassFloat, expectFarFloat, expectNoFloat, beginDrag, dropAt,
} = createManipulationHarness(vi, expect, () => editor)

let editor: DOMEditor

beforeEach(async () => {
  editor = await setup()
})

afterEach(() => teardown())

describe("whole contentful widget range deletion", () => {
  beforeEach(() => {
    editor.schema.extendWidgets([
      {tagName: "delete-pages", editingConfig: {content: "delete-page+", isolating: true}},
      {tagName: "delete-page", editingConfig: {group: "", content: "flow+", isolating: true}},
    ])
    document.body.innerHTML = '<p>Before</p><delete-pages data-authored="keep"><delete-page><h2>First</h2><p>First body</p><picture style="float:right;width:180px"><img src="keep.png"></picture></delete-page><delete-page><p>Second body</p><video style="position:absolute" src="keep.webm"></video><!--keep--></delete-page></delete-pages><p></p><p>After</p>'
  })

  function select(backwards: boolean) {
    const widget = document.querySelector("delete-pages")!, after = widget.nextElementSibling!
    document.getSelection()!.setBaseAndExtent(backwards ? after : document.body, backwards ? 0 : 1,
      backwards ? document.body : after, backwards ? 1 : 0)
    editor.features.selection.processSelection(true)
    expect(hasPresentationState(widget, "atomic-range-selected")).toBe(true)
    return widget
  }

  describe.each([false, true])("backwards: %s", backwards => {
    it.each(["Backspace", "Delete"])("%s removes the enclosed widget with its media and supports undo", key => {
      const widget = select(backwards)
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      const original = editor.toHTML(true)
      const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(widget.isConnected).toBe(false)
      expect(document.querySelector("delete-pages,delete-page,picture,img,video")).toBeNull()
      expect(document.body.textContent).toBe("BeforeAfter")
      editor.doc.syncFromDOM()
      const deleted = editor.toHTML(true)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(original)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(deleted)
    })

    it("copies and cuts the enclosed widget with all internal flows", () => {
      const widget = select(backwards), original = widget.outerHTML
      const copied = $.copy()
      expect(copied.querySelector("delete-pages")?.outerHTML).toBe(original)
      expect(widget.isConnected).toBe(true)
      const cut = $.cut()
      expect(cut.querySelector("delete-pages")?.outerHTML).toBe(original)
      expect(widget.isConnected).toBe(false)
      expect(document.body.textContent).toBe("BeforeAfter")
    })
  })

  it.each(["Backspace", "Delete"])("%s keeps a partially selected page and its local media", key => {
    const widget = document.querySelector("delete-pages")!, page = widget.firstElementChild!
    const paragraph = page.querySelector("p")!, media = page.querySelector("picture")!
    $.selectRange(paragraph.firstChild!, 0, paragraph.firstChild!, 5)
    editor.features.selection.processSelection(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
    expect(widget.isConnected).toBe(true)
    expect(page.isConnected).toBe(true)
    expect(media.isConnected).toBe(true)
    expect(paragraph.textContent).toBe(" body")
    expect(widget.lastElementChild!.textContent).toBe("Second body")
  })
})

describe("partial contentful widget deletion", () => {
  beforeEach(() => {
    editor.schema.extendWidgets([
      {tagName: "delete-timeline", editingConfig: {content: "delete-event*", isolating: false}},
      {tagName: "delete-event", editingConfig: {group: "", content: "h2 flow+", isolating: false}},
    ])
    document.body.innerHTML = '<p>Before</p><delete-timeline><delete-event date="1900"><h2 slot="title">First</h2><p>First body</p></delete-event><delete-event date="1950"><h2 slot="title">Second</h2><p>Second body</p></delete-event><delete-event date="2000"><h2 slot="title">Third</h2><p>Third body</p></delete-event></delete-timeline><p>After</p>'
  })

  it.each([false, true])("Backspace removes only the enclosed last event (backwards: %s)", backwards => {
    const timeline = document.querySelector("delete-timeline")!
    const [first, second, last] = Array.from(timeline.children)
    const authored = [first.outerHTML, second.outerHTML]
    const after = document.body.lastElementChild!.firstChild!
    document.getSelection()!.setBaseAndExtent(backwards ? after : timeline, backwards ? 0 : 2, backwards ? timeline : after, backwards ? 2 : 0)
    editor.features.selection.processSelection(true)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))

    expect(timeline.isConnected).toBe(true)
    expect(Array.from(timeline.children)).toEqual([first, second])
    expect([first.outerHTML, second.outerHTML]).toEqual(authored)
    expect(last.isConnected).toBe(false)
    expect(document.body.lastElementChild!.textContent).toBe("After")
  })

  it.each(["Backspace", "Delete"])("%s deletes a selected event without merging its siblings", key => {
    const timeline = document.querySelector("delete-timeline")!
    const [first, second, last] = Array.from(timeline.children)
    $.selectRange(timeline, 1, timeline, 2)
    editor.features.selection.processSelection(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
    expect(timeline.isConnected).toBe(true)
    expect(Array.from(timeline.children)).toEqual([first, last])
    expect(second.isConnected).toBe(false)
    expect(last.querySelector("h2")!.textContent).toBe("Third")
  })

  it.each([false, true])("deletes mixed title/body ranges across events without expanding the range (backwards: %s)", backwards => {
    const timeline = document.querySelector("delete-timeline")!
    const [first, middle, last] = Array.from(timeline.children)
    const start = first.querySelector("p")!.firstChild!, end = last.querySelector("h2")!.firstChild!
    document.getSelection()!.setBaseAndExtent(backwards ? end : start, backwards ? 2 : 3, backwards ? start : end, backwards ? 3 : 2)
    editor.features.selection.processSelection(true)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))

    expect(Array.from(timeline.children)).toEqual([first, last])
    expect(middle.isConnected).toBe(false)
    expect(first.querySelector("h2")!.textContent).toBe("First")
    expect(first.querySelector("p")!.textContent).toBe("Fir")
    expect(last.querySelector("h2")!.textContent).toBe("ird")
    expect(last.querySelector("p")!.textContent).toBe("Third body")
    expect([first.getAttribute("date"), last.getAttribute("date")]).toEqual(["1900", "2000"])
    editor.doc.syncFromDOM()
    const deleted = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(deleted)
  })

  it("keeps the unselected beginning of the last event when the range ends outside the timeline", () => {
    const timeline = document.querySelector("delete-timeline")!, last = timeline.lastElementChild!
    const siblings = Array.from(timeline.children).slice(0, 2).map(event => event.outerHTML)
    const after = document.body.lastElementChild!
    $.selectRange(last.querySelector("h2")!.firstChild!, 2, after.firstChild!, 2)
    editor.features.selection.processSelection(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true}))
    expect(timeline.parentNode).toBe(document.body)
    expect(last.parentNode).toBe(timeline)
    expect(last.querySelector("h2")!.textContent).toBe("Th")
    expect(Array.from(timeline.children).slice(0, 2).map(event => event.outerHTML)).toEqual(siblings)
    expect(after.parentNode).toBe(document.body)
    expect(after.textContent).toBe("ter")
  })

  it.each(["Backspace", "Delete"])("%s preserves required title/body fields beside the removed content", key => {
    const event = document.querySelector("delete-event")!
    const last = document.createElement("p")
    last.textContent = "Remaining body"
    event.append(last)
    const title = event.querySelector("h2")!
    $.selectElement(event.querySelector("p")!)
    editor.features.selection.processSelection(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
    expect(Array.from(event.children)).toEqual([title, last])
    expect(title.textContent).toBe("First")
    expect(last.textContent).toBe("Remaining body")
    expect(editor.schema.isContentValid(event)).toBe(true)
  })

  it.each(["Backspace", "Delete"])("%s leaves unselected siblings intact when deleting a whole native element", key => {
    document.body.innerHTML = '<p>Before</p><hr><p>After</p><img src="keep.png">'
    $.selectElement(document.querySelector("hr")!)
    editor.features.selection.processSelection(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
    expect(editor.toHTML(true)).toBe('<p>Before</p><p>After</p><img src="keep.png">')
  })
})

describe("document template protection", () => {
  it.each(["backward", "forward"] as const)("%s deletion clears a selected template without removing it", direction => {
    document.body.innerHTML = '<demo-widget role="document"><p>Template content</p></demo-widget>'
    const template = document.body.firstElementChild!
    $.selectElement(template)
    editor.features.selection.processSelection()

    editor.features.manipulation.delete(direction)

    expect(document.body.firstElementChild).toBe(template)
    expect(template).toHaveAttribute("role", "document")
    expect(template).toBeEmptyDOMElement()
    expect($.anchor).toBe(template)
    expect($.anchorOffset).toBe(0)
  })

  it("protects an empty widget template from keyboard deletion", () => {
    document.body.innerHTML = '<demo-widget role="document"></demo-widget>'
    const template = document.body.firstElementChild!
    $.selectElement(template)
    editor.features.selection.processSelection()

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Delete", bubbles: true, cancelable: true}))

    expect(document.body.firstElementChild).toBe(template)
    expect(document.body.children).toHaveLength(1)
  })

  it("replaces a selected template's contents without replacing its wrapper", () => {
    document.body.innerHTML = '<demo-widget role="document"><p>Old content</p></demo-widget>'
    const template = document.body.firstElementChild!
    $.selectElement(template)
    editor.features.selection.processSelection()

    document.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "New content",
      bubbles: true,
      cancelable: true,
    }))

    expect(document.body.firstElementChild).toBe(template)
    expect(template).toHaveAttribute("role", "document")
    expect(template).toHaveTextContent("New content")
  })
})

describe("semantic wrapper insertion", () => {
  it.each(["div", "section", "article", "aside", "header", "footer", "main", "nav", "search", "address"])(
    "does not create a generic %s through the insertElement action", tag => {
      document.body.innerHTML = "<p>hello</p>"
      $.move(document.querySelector("p")!.firstChild!, 2)

      editor.features.manipulation.actions.insertElement({type: "insertElement", tag})

      expectBodyToBe("<p>hello</p>")
    },
  )

  it.each(["blockquote", "figure"])("keeps the %s insertion action", tag => {
    document.body.innerHTML = "<p>hello</p>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)

    editor.features.manipulation.actions.insertElement({type: "insertElement", tag})

    expectBodyToBe(tag === "figure" ? '<figure id="figure"><p>hello</p></figure>' : "<blockquote><p>hello</p></blockquote>")
  })
})

describe("Tab paragraph behavior", () => {
  it("indents the paragraph when Tab is pressed at its start", () => {
    document.body.innerHTML = "<p>text</p>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 0)
    const event = new KeyboardEvent("keydown", {key: "Tab", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(paragraph).toHaveStyle({paddingInlineStart: "2em"})
    expect(paragraph.style.marginInlineStart).toBe("")
  })

  it("outdents an indented paragraph with Shift+Tab", () => {
    document.body.innerHTML = '<p style="padding-inline-start: 2em">text</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {
      key: "Tab", shiftKey: true, bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(paragraph.style.paddingInlineStart).toBe("")
  })

  it("indents every paragraph in a cross-block selection", () => {
    document.body.innerHTML = "<p>one</p><p>two</p>"
    const paragraphs = Array.from(document.querySelectorAll<HTMLElement>("p"))
    $.selectRange(paragraphs[0].firstChild!, 1, paragraphs[1].firstChild!, 2)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Tab", bubbles: true, cancelable: true}))

    expect(paragraphs.every(paragraph => paragraph.style.paddingInlineStart === "2em")).toBe(true)
  })

  it("preserves authored margins, children and the caret through repeated indent and outdent", () => {
    document.body.innerHTML = '<section><!--keep--><p style="margin-inline: auto; color: teal"><b>text</b></p><unknown-widget></unknown-widget><p>Other</p></section>'
    const paragraph = document.querySelector("p")!, text = paragraph.querySelector("b")!.firstChild!
    const siblings = Array.from(paragraph.parentNode!.childNodes)
    $.move(text, 0)
    for(const [shiftKey, padding] of [[false, "2em"], [false, "4em"], [true, "2em"], [true, ""]] as const) {
      const event = new KeyboardEvent("keydown", {key: "Tab", shiftKey, bubbles: true, cancelable: true})
      document.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expect(paragraph.style.paddingInlineStart).toBe(padding)
      expect(paragraph.style.getPropertyValue("margin-inline")).toBe("auto")
      expect(paragraph.style.color).toBe("teal")
      expect(Array.from(paragraph.parentNode!.childNodes)).toEqual(siblings)
      expect(document.getSelection()!.anchorNode).toBe(text)
      expect(document.getSelection()!.anchorOffset).toBe(0)
    }
  })

  it("retains non-em authored padding", () => {
    document.body.innerHTML = '<p style="padding-inline-start: 24px">text</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 0)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Tab", bubbles: true, cancelable: true}))
    expect(paragraph.style.paddingInlineStart).toBe("24px")
    expect(paragraph.style.marginInlineStart).toBe("")
  })

  it("synchronizes paragraph indentation and restores it with undo and redo", () => {
    document.body.innerHTML = '<p style="margin-inline: auto">text</p>'
    $.move(document.querySelector("p")!.firstChild!, 0)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Tab", bubbles: true, cancelable: true}))
    editor.doc.syncFromDOM()
    const indented = editor.toHTML(true)
    expect(indented).toContain("padding-inline-start: 2em")
    expect(indented).not.toContain("◆")
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      expect(sharedDOMBody(remote).toString()).toContain("padding-inline-start: 2em")
    }
    finally { remote.destroy() }
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(indented)
  })

  it("does not structurally wrap content when Tab is pressed mid-paragraph", () => {
    document.body.innerHTML = "<p>text</p>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    const event = new KeyboardEvent("keydown", {key: "Tab", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p>text</p>")
  })
})
describe("delete()", () => {
  it("joins first Details paragraph content into Summary on Backspace while keeping its paragraph", () => {
    document.body.innerHTML = '<details open><summary title="keep">Head <b>line</b></summary><!--between--><p class="authored"><em>Body</em><!--inside--></p><p>Later</p></details>'
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    const paragraph = details.querySelector("p")!
    const content = paragraph.firstChild
    $.move(paragraph.querySelector("em")!.firstChild!, 0)

    const event = new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(paragraph.isConnected).toBe(true)
    expect(paragraph.childNodes).toHaveLength(0)
    expect(summary.childNodes.item(2)).toBe(content)
    expect(editor.toHTML(true)).toBe('<details open=""><summary title="keep">Head <b>line</b><em>Body</em><!--inside--></summary><!--between--><p class="authored"></p><p>Later</p></details>')
    expect($.anchor).toBe(summary)
    expect($.anchorOffset).toBe(2)
    expect(document.getSelection()!.isCollapsed).toBe(true)
  })

  it("moves Backspace from an empty first Details paragraph into Summary", () => {
    document.body.innerHTML = '<details open><summary>Head</summary><p></p></details>'
    const summary = document.querySelector("summary")!
    const paragraph = document.querySelector("p")!
    $.move(paragraph)

    editor.features.manipulation.delete("backward")

    expect(editor.toHTML(true)).toBe('<details open=""><summary>Head</summary><p></p></details>')
    expect($.anchor).toBe(summary)
    expect($.anchorOffset).toBe(1)
    expect(paragraph.isConnected).toBe(true)
  })

  it("joins the first Details paragraph through deleteContentBackward", () => {
    document.body.innerHTML = '<details open><summary>Head</summary><p>Body</p></details>'
    $.move(document.querySelector("p")!.firstChild!, 0)
    const event = new InputEvent("beforeinput", {inputType: "deleteContentBackward", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(editor.toHTML(true)).toBe('<details open=""><summary>HeadBody</summary><p></p></details>')
  })

  it("keeps an inline widget intact when joining the first Details paragraph", () => {
    document.body.innerHTML = '<details open><summary>Head</summary><p><inline-widget data-authored="keep"></inline-widget>Body</p></details>'
    const widget = document.querySelector("inline-widget")!
    $.move(document.querySelector("p")!)

    editor.features.manipulation.delete("backward")

    expect(document.querySelector("summary > inline-widget")).toBe(widget)
    expect(widget.getAttribute("data-authored")).toBe("keep")
    expect(editor.toHTML(true)).toBe('<details open=""><summary>Head<inline-widget data-authored="keep"></inline-widget>Body</summary><p></p></details>')
  })

  it.each([["keydown", 5], ["keydown", 6], ["beforeinput", 5], ["beforeinput", 6]] as const)(
    "rejoins a split paragraph at its exact text boundary via %s at offset %s", (type, offset) => {
      document.body.innerHTML = "<p>Hello World</p>"
      const text = document.querySelector("p")!.firstChild!
      $.move(text, offset)
      const input = (key: string, inputType: string) => {
        const init = {bubbles: true, cancelable: true}
        const event = type === "keydown" ? new KeyboardEvent(type, {...init, key})
          : new InputEvent(type, {...init, inputType})
        document.body.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      }

      input("Enter", "insertParagraph")
      expect(Array.from(document.querySelectorAll("p"), p => p.textContent)).toEqual(["Hello World".slice(0, offset), "Hello World".slice(offset)])
      input("Backspace", "deleteContentBackward")

      const paragraph = document.querySelector("p")!
      expect(document.querySelectorAll("p")).toHaveLength(1)
      expect(paragraph.textContent).toBe("Hello World")
      expect(document.getSelection()!.anchorNode).toBe(paragraph.firstChild)
      expect(document.getSelection()!.anchorOffset).toBe(offset)
    })

  it("joins across authored comments and retains marked text and the join caret", () => {
    document.body.innerHTML = "<p><strong>Hello </strong></p><!--between--><p><!--inside--><strong>World</strong></p>"
    const text = document.querySelector("p:last-child strong")!.firstChild!
    $.move(text, 0)
    editor.features.manipulation.delete("backward")

    expect(document.querySelectorAll("p")).toHaveLength(1)
    expect(document.querySelector("p")!.innerHTML).toBe("<strong>Hello </strong><!--inside--><strong>World</strong>")
    expect(document.body.innerHTML).toContain("<!--between-->")
    const range = document.getSelection()!.getRangeAt(0).cloneRange()
    range.setStart(document.querySelector("p")!, 0)
    expect(range.toString()).toBe("Hello ")
  })

  it.each(["hello w", "hello <b>w</b>", "hello <!--keep--><b data-authored='keep'><i>w</i></b>"])("preserves the trailing space when deleting the last letter in %s", html => {
    document.body.innerHTML = `<p>${html}</p>`
    const paragraph = document.querySelector("p")!
    const text = paragraph.querySelector("i, b")?.lastChild ?? paragraph.firstChild!
    const target = text instanceof Text ? text : text.firstChild!
    $.selectRange(target, target.textContent!.length - 1, target, target.textContent!.length)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)

    editor.features.manipulation.delete("backward")

    expect(paragraph.textContent).toBe("hello\u00a0")
    expect(document.getSelection()!.isCollapsed).toBe(true)
    if(html.includes("<!--")) {
      expect(paragraph.innerHTML).toContain("<!--keep-->")
      expect(paragraph.querySelector("b")!.getAttribute("data-authored")).toBe("keep")
    }
    editor.doc.syncFromDOM()
    const deleted = editor.toHTML(true)
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain("hello\u00a0")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(deleted)
  })

  it.each(["pre", "pre-wrap", "break-spaces"])("preserves ordinary spaces under white-space: %s", whiteSpace => {
    document.body.innerHTML = `<p style="white-space: ${whiteSpace}">hello w</p>`
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 6, text, 7)
    editor.features.manipulation.delete("backward")
    expect(document.querySelector("p")!.textContent).toBe("hello ")
  })

  it.each([" world", "<opaque-widget></opaque-widget>", "<br>"])("leaves spaces before following content unchanged: %s", following => {
    document.body.innerHTML = `<p>hello w${following}</p>`
    const paragraph = document.querySelector("p")!, text = paragraph.firstChild!
    $.selectRange(text, 6, text, 7)
    editor.features.manipulation.delete("backward")
    expect(cloneWithoutEditorMarkers(paragraph, true).innerHTML).toBe(`hello ${following}`)
  })

  describe.each(["backward", "forward"] as const)("selecting an adjacent widget on %s deletion", direction => {
    it.each(["gap", "inline", "block"])("selects before deleting from a %s caret", shape => {
      const widget = document.createElement("opaque-widget")
      widget.innerHTML = "<unfamiliar-content data-authored='keep'>fallback</unfamiliar-content><!--keep-->"
      widget.attachShadow({mode: "open"}).innerHTML = "<button>Widget control</button>"
      const paragraph = document.createElement("p")
      paragraph.innerHTML = "<strong><em>text</em></strong>"
      const text = paragraph.querySelector("em")!.firstChild!
      if(shape === "inline") {
        direction === "backward" ? paragraph.prepend(widget, document.createComment("between")) : paragraph.append(document.createComment("between"), widget)
        document.body.replaceChildren(paragraph)
      }
      else document.body.replaceChildren(...(direction === "backward" ? [widget, paragraph] : [paragraph, widget]))
      if(shape === "gap") $.selectGap(widget, direction === "backward" ? "after" : "before")
      else $.move(text, direction === "backward" ? 0 : 4)
      const before = editor.toHTML(true)
      const key = direction === "backward" ? "Backspace" : "Delete"

      document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))

      expect($.selectedElement).toBe(widget)
      expect(editor.features.selection.isCaptureSelection).toBe(false)
      expect(editor.toHTML(true)).toBe(before)
      expect(hasPresentationState(widget, "element-selected")).toBe(true)
      document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
      expect(widget.isConnected).toBe(false)
      expect(paragraph.textContent).toBe("text")
    })

    it("selects a widget at the document boundary", () => {
      document.body.innerHTML = "<opaque-widget></opaque-widget>"
      const widget = document.body.firstElementChild!
      $.selectGap(widget, direction === "backward" ? "after" : "before")
      editor.features.manipulation.delete(direction)
      expect($.selectedElement).toBe(widget)
      expect(widget.isConnected).toBe(true)
    })

    it("does not intercept deletion beside a contentful widget", () => {
      editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "text*"}}])
      document.body.innerHTML = "<content-widget>text</content-widget>"
      const widget = document.body.firstElementChild!
      $.selectGap(widget, direction === "backward" ? "after" : "before")
      expect(editor.features.selection.selectAdjacentContentlessWidget(direction)).toBe(false)
      expect($.selectedElement).not.toBe(widget)
    })

    it("uses the current sibling after a widget is replaced", () => {
      document.body.innerHTML = "<opaque-widget></opaque-widget>"
      const widget = document.body.firstElementChild!
      $.selectGap(widget, direction === "backward" ? "after" : "before")
      const replacement = document.createElement("replacement-widget")
      widget.replaceWith(replacement)
      $.selectGap(replacement, direction === "backward" ? "after" : "before")
      editor.features.manipulation.delete(direction)
      expect($.selectedElement).toBe(replacement)
      expect(hasPresentationState(widget, "element-selected")).toBe(false)
    })
  })

  it("uses Ctrl for word deletion on non-Apple platforms", () => {
    const originalPlatform = navigator.platform
    try {
      Object.defineProperty(navigator, "platform", {value: "Win32", configurable: true})
      const deletion = vi.spyOn(editor.features.manipulation, "delete").mockImplementation(() => undefined)

      document.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Backspace", ctrlKey: true, bubbles: true, cancelable: true,
      }))
      document.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Delete", ctrlKey: true, bubbles: true, cancelable: true,
      }))

      expect(deletion).toHaveBeenNthCalledWith(1, "backward", "word")
      expect(deletion).toHaveBeenNthCalledWith(2, "forward", "word")
    }
    finally {
      Object.defineProperty(navigator, "platform", {value: originalPlatform, configurable: true})
    }
  })

  it("uses Option for words and Command for line boundaries on Apple platforms", () => {
    const originalPlatform = navigator.platform
    try {
      Object.defineProperty(navigator, "platform", {value: "MacIntel", configurable: true})
      const deletion = vi.spyOn(editor.features.manipulation, "delete").mockImplementation(() => undefined)

      document.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Backspace", altKey: true, bubbles: true, cancelable: true,
      }))
      document.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Backspace", metaKey: true, bubbles: true, cancelable: true,
      }))
      document.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Delete", metaKey: true, bubbles: true, cancelable: true,
      }))

      expect(deletion).toHaveBeenNthCalledWith(1, "backward", "word")
      expect(deletion).toHaveBeenNthCalledWith(2, "backward", "lineboundary")
      expect(deletion).toHaveBeenNthCalledWith(3, "forward", "lineboundary")
    }
    finally {
      Object.defineProperty(navigator, "platform", {value: originalPlatform, configurable: true})
    }
  })

  it.each(["details", "widget", "board", "slides"])("preserves deletion granularity from beforeinput inside %s", scope => {
    editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "p+"}}])
    document.body.innerHTML = scope === "details"
      ? '<details open><summary>Heading</summary><p>Text</p></details>'
      : scope === "widget" ? '<content-widget><p>Text</p></content-widget>' : '<p>Text</p>'
    if(scope === "board" || scope === "slides") expect(editor.setDocumentLayout(scope, "document")).toBe(true)
    editor.features.widget.refresh()
    $.move(document.querySelector("p")!.firstChild!, 2)
    const deletion = vi.spyOn(editor.features.manipulation, "delete").mockImplementation(() => undefined)
    for(const [inputType, direction, granularity] of [
      ["deleteSoftLineBackward", "backward", "lineboundary"],
      ["deleteSoftLineForward", "forward", "lineboundary"],
      ["deleteHardLineBackward", "backward", "paragraphboundary"],
      ["deleteHardLineForward", "forward", "paragraphboundary"],
      ["deleteWordBackward", "backward", "word"],
      ["deleteWordForward", "forward", "word"],
    ]) {
      const event = new InputEvent("beforeinput", {inputType, bubbles: true, cancelable: true})
      document.querySelector("p")!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(deletion).toHaveBeenLastCalledWith(direction, granularity)
    }
  })

  it.each(["board", "slides"] as const)("keeps native line deletion within the active %s editing region", layout => {
    document.body.innerHTML = '<p>Keep this</p>'
    expect(editor.setDocumentLayout(layout, "document")).toBe(true)
    const previous = document.querySelector("p")!
    if(layout === "board") expect(editor.features.board.addCard()).toBe(true)
    else {
      expect(editor.features.slides.actions.addSlide({type: "addSlide"})).toBe(true)
      Array.from(document.querySelectorAll(".ww-slides-viewport > .ww-slide")).at(-1)!.prepend(document.createElement("p"))
    }
    const paragraph = document.querySelectorAll("p")[1]
    paragraph.innerHTML = 'Before <b>middle</b> after'
    const caret = paragraph.querySelector("b")!.firstChild!
    $.move(caret, 3)
    const dispatch = (startContainer: Node, startOffset: number) => {
      const event = new InputEvent("beforeinput", {inputType: "deleteSoftLineBackward", bubbles: true, cancelable: true})
      Object.defineProperty(event, "getTargetRanges", {value: () => [{startContainer, startOffset, endContainer: caret, endOffset: 3}]})
      paragraph.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    dispatch(previous.firstChild!, 0)
    expect(paragraph.innerHTML).toBe('Before <b>middle</b> after')
    expect($.anchor).toBe(caret)
    expect($.anchorOffset).toBe(3)

    dispatch(paragraph.firstChild!, 2)
    expect(paragraph.innerHTML).toBe('Be<b>dle</b> after')
    expect(previous.textContent).toBe("Keep this")
  })

  it.each(["deleteSoftLineBackward", "deleteSoftLineForward", "deleteHardLineBackward", "deleteHardLineForward", "deleteEntireSoftLine"])("uses the native target for %s and supports undo and redo", inputType => {
    document.body.innerHTML = '<details open><summary>Heading</summary><p><!--keep--><b title="authored">before </b><em>middle</em> after</p></details><p>Outside</p>'
    const paragraph = document.querySelector("details p")!
    const start = paragraph.querySelector("b")!.firstChild!, end = paragraph.querySelector("em")!.firstChild!
    const target = document.createRange()
    target.setStart(start, 2)
    target.setEnd(end, 3)
    $.move(inputType.endsWith("Backward") ? end : start, inputType.endsWith("Backward") ? 3 : 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    const event = new InputEvent("beforeinput", {inputType, bubbles: true, cancelable: true})
    Object.defineProperty(event, "getTargetRanges", {value: () => [target]})

    paragraph.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(paragraph.innerHTML).toBe('<!--keep--><b title="authored">be</b><em>dle</em> after')
    expect(document.body.lastElementChild!.textContent).toBe("Outside")
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).not.toContain("◆")
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it.each(["deleteSoftLineBackward", "deleteSoftLineForward", "deleteHardLineBackward", "deleteHardLineForward", "deleteEntireSoftLine"])("deletes only the existing selection for %s", inputType => {
    document.body.innerHTML = '<details open><summary>Heading</summary><p>before <b>middle</b> after</p></details>'
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 4)
    const event = new InputEvent("beforeinput", {inputType, bubbles: true, cancelable: true})

    document.querySelector("p")!.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("p")!.innerHTML).toBe('before <b>mle</b> after')
  })

  it("keeps whole visual-line deletion inside its widget without a native target", () => {
    editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "p+"}}])
    document.body.innerHTML = '<p>Before</p><content-widget><p>Widget</p></content-widget><p>After</p>'
    editor.features.widget.refresh()
    const widget = document.querySelector("content-widget")!
    $.move(widget.querySelector("p")!.firstChild!, 3)
    vi.spyOn($, "moveBy").mockImplementation(() => $.move(document.body.firstElementChild!.firstChild!))
    vi.spyOn($, "extendBy").mockImplementation(() => $.extend(document.body.lastElementChild!.firstChild!, 5))
    const event = new InputEvent("beforeinput", {inputType: "deleteEntireSoftLine", bubbles: true, cancelable: true})

    widget.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.body.firstElementChild!.textContent).toBe("Before")
    expect(document.body.lastElementChild!.textContent).toBe("After")
    expect(widget.textContent).toBe("")
    expect(widget.isConnected).toBe(true)
    expect(widget.contains($.anchor)).toBe(true)
  })

  it.each(["detached", "changed offset", "moved caret", "outside scope", "collapsed"])("ignores a %s native line-deletion target", change => {
    editor.schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "p+"}}])
    document.body.innerHTML = '<content-widget><p>before middle after</p></content-widget><p>Outside</p>'
    editor.features.widget.refresh()
    const text = document.querySelector("content-widget p")!.firstChild! as Text
    $.move(text, 10)
    const target = {startContainer: text as Node, startOffset: 7, endContainer: text as Node, endOffset: 10}
    if(change === "detached") {
      text.replaceWith(document.createTextNode(text.data))
      $.move(document.querySelector("content-widget p")!.firstChild!, 10)
    }
    else if(change === "changed offset") text.data = "short"
    else if(change === "moved caret") $.move(text, 2)
    else if(change === "outside scope") {target.startContainer = document.body.lastElementChild!.firstChild!; target.startOffset = 0}
    else target.startOffset = target.endOffset
    const before = editor.toHTML(true)
    const event = new InputEvent("beforeinput", {inputType: "deleteSoftLineBackward", bubbles: true, cancelable: true})
    Object.defineProperty(event, "getTargetRanges", {value: () => [target]})

    document.querySelector("content-widget p")!.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(editor.toHTML(true)).toBe(before)
  })

  it("deletes the selected text range", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.firstElementChild!.firstChild!, 6)
    editor.features.manipulation.delete()
    expectBodyToBe("<p>world</p>")
  })

  it("removes inline style spans emptied by deletion and restores them on undo", () => {
    document.body.innerHTML = '<p style="font-size: 20px"><span style="font-size: 48px"><span style="color: red">test</span></span></p>'
    const paragraph = document.querySelector("p")!
    const text = paragraph.querySelector("span span")!.firstChild!
    $.selectRange(text, 0, text, 4)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)

    editor.features.manipulation.delete("backward")

    expect(paragraph.childNodes).toHaveLength(0)
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect(paragraph.style.fontSize).toBe("20px")
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it("preserves surviving text and authored markup around the deletion", () => {
    document.body.innerHTML = '<p><span style="font-size: 48px"></span><span id="keep" style="font-size: 48px">ab</span>'
      + '<span style="font-size: 48px"><!--note-->cd<br></span><span style="font-size: 48px; color: red">ef</span></p>'
    const paragraph = document.querySelector("p")!
    const [existingEmpty, identified, withBreak, partial] = [...paragraph.children]
    const comment = withBreak.firstChild!, br = withBreak.lastChild!
    for(const text of [identified.firstChild!, comment.nextSibling!, partial.firstChild!]) {
      $.selectRange(text, 0, text, text.parentElement === partial ? 1 : 2)
      editor.features.manipulation.delete("forward")
    }

    expect([...paragraph.children]).toEqual([existingEmpty, identified, withBreak, partial])
    expect(identified.id).toBe("keep")
    expect(identified.textContent).toBe("")
    expect([...withBreak.childNodes]).toEqual([comment, br])
    expect(partial.textContent).toBe("f")
  })

  it("deletes a selected element", () => {
    document.body.innerHTML = "<p>hello</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.delete()
    expectBodyToBe("<p></p>")
  })
  it("removes an empty element and moves the caret to the previous node", () => {
    document.body.innerHTML = "<p>a</p><p></p>"
    $.move(document.body.lastElementChild!, 0)
    editor.features.manipulation.delete()
    expectBodyToBe("<p>a</p>")
  })
  it("removes a sole empty element", () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.body.firstElementChild!, 0)
    editor.features.manipulation.delete()
    expectBodyToBe("<p></p>")
  })
  it("moves the caret to the next element when deleting an empty first element", () => {
    document.body.innerHTML = "<p></p><p>hello</p>"
    const next = document.body.lastElementChild!
    $.move(document.body.firstElementChild!, 0)

    editor.features.manipulation.delete("forward")

    expectBodyToBe("<p>hello</p>")
    expect($.anchor).toBe(next)
    expect($.anchorOffset).toBe(0)
  })
  it("keeps Enter working after deleting an empty first element", () => {
    document.body.innerHTML = "<p></p><p>hello</p>"
    $.move(document.body.firstElementChild!, 0)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Delete", bubbles: true, cancelable: true}))
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<p></p><p>hello</p>")
  })
  it("merges two blocks on backward delete at the gap between them", () => {
    document.body.innerHTML = "<p>hello</p><p>world</p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.manipulation.delete("backward")
    expectBodyToBe("<p>helloworld</p>")
  })
  it("joins equivalent mark runs when merging blocks", () => {
    document.body.innerHTML = "<p><b>hello</b></p><p><b>world</b></p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.manipulation.delete("backward")
    expectBodyToBe("<p><b>helloworld</b></p>")
    expect($.anchor).toBe(document.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(5)
  })
  it("joins equivalent inline marks immediately after deleting their separator and keeps the caret at the join", () => {
    document.body.innerHTML = '<p><code class="literal">aaa</code> <code class="literal">bbb</code></p>'
    const paragraph = document.querySelector("p")!, first = paragraph.firstElementChild!
    const separator = first.nextSibling!
    $.selectRange(separator, 0, separator, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)

    editor.features.manipulation.delete("backward")

    expect(paragraph.innerHTML).toBe('<code class="literal">aaabbb</code>')
    expect(paragraph.firstElementChild).toBe(first)
    expect($.anchor).toBe(first.firstChild)
    expect($.anchorOffset).toBe(3)

    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it.each([
    ['<code title="one">aaa</code>', '<code title="two">bbb</code>', ""],
    ["<code>aaa</code>", "<code>bbb</code>", "<!--keep-->"],
  ])("preserves distinct marks and authored separators after deleting intervening text", (left, right, between) => {
    document.body.innerHTML = `<p>${left} ${between}${right}</p>`
    const paragraph = document.querySelector("p")!
    const separator = paragraph.firstElementChild!.nextSibling!
    $.selectRange(separator, 0, separator, 1)

    editor.features.manipulation.delete("backward")

    expect(paragraph.innerHTML).toBe(left + between + right)
  })
  it("merges two blocks on forward delete at the gap between them", () => {
    document.body.innerHTML = "<p>hello</p><p>world</p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.manipulation.delete("forward")
    expectBodyToBe("<p>helloworld</p>")
  })
  it("moves to the end of the last block on backward delete at the final gap", () => {
    document.body.innerHTML = "<p>hello</p>"
    const block = document.body.firstElementChild!
    $.selectGap(block)
    editor.features.manipulation.delete("backward")
    expectBodyToBe("<p>hello</p>")
    expect($.anchor).toBe(block)
    expect($.anchorOffset).toBe(block.childNodes.length)
  })
  it("moves to the start of the first block on forward delete at the initial gap", () => {
    document.body.innerHTML = "<p>hello</p>"
    const block = document.body.firstElementChild!
    $.selectGap(block, "before")
    editor.features.manipulation.delete("forward")
    expectBodyToBe("<p>hello</p>")
    expect($.anchor).toBe(block)
    expect($.anchorOffset).toBe(0)
  })
  it("removes only an empty previous element on backward delete", () => {
    document.body.innerHTML = "<p>a</p><p></p><h1>b</h1>"
    $.selectGap(document.body.children[1])
    editor.features.manipulation.delete("backward")
    expectBodyToBe('<p>a</p><h1 id="b">b</h1>')
  })
  it("removes only an empty next element on forward delete", () => {
    document.body.innerHTML = "<p>a</p><h1></h1><p>b</p>"
    $.selectGap(document.body.children[1], "before")
    editor.features.manipulation.delete("forward")
    expectBodyToBe("<p>a</p><p>b</p>")
  })
  it("removes an empty previous element when deleting backward at the next element's start", () => {
    document.body.innerHTML = "<p>a</p><p></p><h1>b</h1>"
    $.move(document.body.lastElementChild!.firstChild!, 0)
    editor.features.manipulation.delete("backward")
    expectBodyToBe('<p>a</p><h1 id="b">b</h1>')
  })
  it("removes an empty next element when deleting forward at the previous element's end", () => {
    document.body.innerHTML = "<p>a</p><h1></h1><p>b</p>"
    $.move(document.body.firstElementChild!.firstChild!, 1)
    editor.features.manipulation.delete("forward")
    expectBodyToBe("<p>a</p><p>b</p>")
  })
  it("deletes from block start to the caret with block granularity", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild!.firstChild!, 5)
    editor.features.manipulation.delete("backward", "block")
    expectBodyToBe("<p> world</p>")
  })
  // character/word/line granularities rely on Selection.modify(), which
  // happy-dom does not implement, so they cannot be tested in this environment.
})
describe("wrap()", () => {
  it("wraps a <p> in a blockquote", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.wrap(document.createElement("blockquote"))
    expectBodyToBe(`<blockquote><p>hello world</p></blockquote>`)
  })
  it("wraps text in a <b>", async () => {
    document.body.innerHTML = "hello world"
    $.selectRange(document.body.firstChild!, 0, document.body.firstChild!, 5)
    editor.features.manipulation.wrap(document.createElement("b"))
    expectBodyToBe(`<b>hello</b> world`)
  })
  it("accepts a fragment as wrapper", () => {
    document.body.innerHTML = "<p>a</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.wrap(fragmentFromHTML("<blockquote></blockquote>"))
    expectBodyToBe(`<blockquote><p>a</p></blockquote>`)
  })
  it("does nothing for an empty or text-only fragment wrapper", () => {
    document.body.innerHTML = "<p>a</p>"
    $.selectElement(document.body.firstElementChild!)

    expect(() => editor.features.manipulation.wrap(fragmentFromHTML(""))).not.toThrow()
    expectBodyToBe("<p>a</p>")
    expect(() => editor.features.manipulation.wrap(fragmentFromHTML("text"))).not.toThrow()
    expectBodyToBe("<p>a</p>")
  })
  it("wraps multiple selected blocks", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    $.selectRange(document.body, 0, document.body, 2)
    editor.features.manipulation.wrap(document.createElement("blockquote"))
    expectBodyToBe(`<blockquote><p>a</p><p>b</p></blockquote>`)
  })
  it("moves the current block into the previous element when called without a wrapper", () => {
    document.body.innerHTML = "<blockquote>x</blockquote><p>b</p>"
    $.move(document.body.lastElementChild!.firstChild!, 0)
    editor.features.manipulation.wrap()
    expectBodyToBe(`<blockquote>x<p>b</p></blockquote>`)
  })
  it("does nothing without a wrapper when there is no adjacent element", () => {
    document.body.innerHTML = "<p>b</p>"
    $.move(document.body.firstElementChild!.firstChild!, 0)
    const result = editor.features.manipulation.wrap()
    expect(result).toBeUndefined()
    expectBodyToBe(`<p>b</p>`)
  })
})
describe("lift()", () => {
  it("lifts an element out of its parent", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    $.selectElement(document.querySelector("p")!)
    editor.features.manipulation.lift()
    expectBodyToBe(`<p>hello</p>`)
  })
  it("lifts the element containing the caret", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    $.move(document.querySelector("p")!.firstChild!, 2)
    editor.features.manipulation.lift()
    expectBodyToBe(`<p>hello</p>`)
  })
  it("lifts the block rather than a mark containing the caret", () => {
    document.body.innerHTML = "<blockquote><p><b>hello</b></p></blockquote>"
    $.move(document.querySelector("b")!.firstChild!, 2)
    editor.features.manipulation.lift()
    expectBodyToBe("<p><b>hello</b></p>")
  })
  it("splits the parent around a lifted element with siblings", () => {
    document.body.innerHTML = "<blockquote><p>a</p><p>b</p><p>c</p></blockquote>"
    $.selectElement(document.querySelectorAll("p").item(1))
    editor.features.manipulation.lift()
    expectBodyToBe(`<blockquote><p>a</p></blockquote><p>b</p><blockquote><p>c</p></blockquote>`)
  })
  it("lifts multiple levels with depth", () => {
    document.body.innerHTML = "<blockquote><blockquote><p>x</p></blockquote></blockquote>"
    $.selectElement(document.querySelector("p")!)
    editor.features.manipulation.lift(2)
    expectBodyToBe(`<p>x</p>`)
  })
  it("does nothing for an element at the body level", () => {
    document.body.innerHTML = "<p>top</p>"
    $.selectElement(document.querySelector("p")!)
    editor.features.manipulation.lift()
    expectBodyToBe(`<p>top</p>`)
  })
  it("selects the lifted element", () => {
    document.body.innerHTML = "<blockquote><p>hello</p></blockquote>"
    const p = document.querySelector("p")!
    $.selectElement(p)
    editor.features.manipulation.lift()
    expect($.selectedElement).toBe(p)
  })
})
describe("internal clipboard fidelity", () => {
  it.each(["native", "async"])("replaces a triple-clicked item and duplicates it on a second %s paste", async method => {
    document.body.innerHTML = '<ul class="authored"><li>First</li><!--keep--><li><b>Second</b></li><li>Third</li></ul>'
    const list = document.querySelector("ul")!, second = list.querySelector("b")!.firstChild!, third = list.lastElementChild!.firstChild!
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    $.selectRange(second, 0, third, 0)
    const data = new DataTransfer()
    if(method === "native") {
      const copy = new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true})
      document.dispatchEvent(copy)
      expect(copy.defaultPrevented).toBe(true)
      document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    }
    else { await editor.features.manipulation.copy(); await editor.features.manipulation.paste() }
    expect(editor.toHTML(true)).toBe('<ul class="authored"><li>First</li><!--keep--><li><b>Second</b></li><li>Third</li></ul>')
    expect(document.getSelection()?.isCollapsed).toBe(true)
    if(method === "native") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    else await editor.features.manipulation.paste()
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const changed = '<ul class="authored"><li>First</li><!--keep--><li><b>Second</b></li><li><b>Second</b></li><li>Third</li></ul>'
    expect(editor.toHTML(true)).toBe(changed)
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe('<ul class="authored"><li>First</li><!--keep--><li><b>Second</b></li><li>Third</li></ul>')
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it.each(["native", "async"])("moves a triple-clicked item to the end of the same list through %s cut and paste", async method => {
    document.body.innerHTML = '<ol start="3"><li>First</li><li><i>Second</i></li><li>Third</li></ol>'
    const list = document.querySelector("ol")!, second = list.querySelector("i")!.firstChild!, third = list.lastElementChild!.firstChild!
    $.selectRange(second, 0, third, 0)
    const data = new DataTransfer()
    if(method === "native") {
      const cut = new ClipboardEvent("cut", {clipboardData: data, bubbles: true, cancelable: true})
      document.dispatchEvent(cut)
      expect(cut.defaultPrevented).toBe(true)
    }
    else await editor.features.manipulation.cut()
    expect(editor.toHTML(true)).toBe('<ol start="3"><li>First</li><li>Third</li></ol>')
    $.move(list.lastElementChild!.firstChild!, 5)
    if(method === "native") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    else await editor.features.manipulation.paste()
    expect(editor.toHTML(true)).toBe('<ol start="3"><li>First</li><li>Third</li><li><i>Second</i></li></ol>')
  })

  it("pastes selected list items at a list gap while preserving their contents and intervening comments", () => {
    document.body.innerHTML = '<ul><li id="one">First<my-widget></my-widget></li><!--between--><li>Second</li><li>Third</li></ul>'
    const list = document.querySelector("ul")!
    $.selectRange(list, 0, list, 3)
    const data = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true}))
    $.move(list, list.childNodes.length)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    expect(editor.toHTML(true)).toBe('<ul><li id="one">First<my-widget></my-widget></li><!--between--><li>Second</li><li>Third</li><li id="one">First<my-widget></my-widget></li><!--between--><li>Second</li></ul>')
  })

  it("inserts list clipboard data from beforeinput at an item boundary", () => {
    document.body.innerHTML = '<ul><li>First</li><li>Last</li></ul>'
    const text = document.querySelector("li")!.firstChild!
    $.move(text, 5)
    const data = new DataTransfer()
    data.setData("text/html", '<ul><li>Inserted</li></ul>')
    const event = new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(editor.toHTML(true)).toBe('<ul><li>First</li><li>Inserted</li><li>Last</li></ul>')
  })

  it.each([
    ["ol", "upper-alpha"], ["ol", "lower-roman"], ["ul", "square"],
  ])("preserves %s %s markers when moving list items through every clipboard path", async (tag, style) => {
    for(const method of ["native-copy", "native-cut", "async-copy", "async-cut"]) {
      document.body.innerHTML = `<${tag} style="list-style-type: ${style}"><li>First</li><li>Second</li><li>Third</li><li>Fourth</li></${tag}><p>Elsewhere</p>`
      const list = document.querySelector(tag)!
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      $.selectRange(list, 2, list, 4)
      const data = new DataTransfer()
      if(method.startsWith("native")) {
        const event = new ClipboardEvent(method.endsWith("cut") ? "cut" : "copy", {clipboardData: data, bubbles: true, cancelable: true})
        document.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      }
      else if(method.endsWith("cut")) await editor.features.manipulation.cut()
      else await editor.features.manipulation.copy()
      expect(list.children).toHaveLength(method.endsWith("cut") ? 2 : 4)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      $.move(document.body, document.body.childNodes.length)
      if(method.startsWith("native")) document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
      else await editor.features.manipulation.paste()
      editor.doc.syncFromDOM()
      const pasted = document.body.lastElementChild as HTMLElement
      expect(pasted.localName).toBe(tag)
      expect(pasted.style.listStyleType).toBe(style)
      expect(pasted.innerHTML).toBe("<li>Third</li><li>Fourth</li>")
      expect(editor.toHTML(true)).not.toContain("◆")
      expect(editor.toHTML(true)).not.toContain("webwriter-clipboard")
      editor.doc.undo()
      expect(document.querySelectorAll(tag)).toHaveLength(1)
      editor.doc.redo()
      expect((document.body.lastElementChild as HTMLElement).style.listStyleType).toBe(style)
    }
  })

  it.each(["native", "async"])("preserves image crop and attached captions through %s copy/paste with undo and redo", async method => {
    document.body.innerHTML = '<figure id="image"><picture style="width:340px"><img src="https://example.test/photo.png" style="object-view-box:inset(0% 0% 0% 15%);width:340px"></picture><figcaption style="text-align:center">Caption</figcaption><!--keep--></figure><p>End</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectElement(document.querySelector("figure")!)
    const data = new DataTransfer()
    if(method === "native") document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true}))
    else await editor.features.manipulation.copy()
    $.move(document.body, document.body.childNodes.length)
    if(method === "native") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    else await editor.features.manipulation.paste()
    editor.doc.syncFromDOM()
    expect(document.querySelectorAll("figure")).toHaveLength(2)
    expect(document.querySelectorAll("figcaption")).toHaveLength(2)
    const pasted = document.querySelectorAll("figure")[1]
    expect(pasted.querySelector("img")!.style.getPropertyValue("object-view-box")).toBe("inset(0% 0% 0% 15%)")
    expect(pasted.querySelector("picture")!.getAttribute("style")).toContain("width:340px")
    expect(pasted.querySelector("figcaption")!.style.textAlign).toBe("center")
    expect(pasted.innerHTML).toContain("<!--keep-->")
    expect(editor.toHTML(true)).not.toContain("webwriter-clipboard")
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.doc.undo()
    expect(document.querySelectorAll("figure")).toHaveLength(1)
    editor.doc.redo()
    expect(document.querySelectorAll("figcaption")).toHaveLength(2)
  })

  it.each([true, false])("still sanitizes marked HTML and consumes its clipboard hint (transfer=%s)", transfer => {
    const {fragment, removedUnsafeItems} = editor.parseHTMLFragment('<meta name="webwriter-clipboard" content="1"><figure style="float:left"><picture><img src="https://example.test/photo.png" onerror="bad()"></picture><figcaption>Caption</figcaption></figure><script>bad()</script>', transfer, false)
    expect(removedUnsafeItems).toBeGreaterThan(0)
    expect(fragment.querySelector("meta,script,[onerror]")).toBeNull()
    expect(fragment.querySelector("figure")!.getAttribute("style")).toBe("float:left")
    expect(fragment.querySelector("figcaption")!.textContent).toBe("Caption")
  })
})

describe("copy()", () => {
  it("fills the clipboard with correct HTML", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.copy()
    const item = (await navigator.clipboard.read()).find(item => item.types.includes("text/html"))
    const html = await (await item?.getType("text/html"))?.text()
    expect(html).toBe('<meta name="webwriter-clipboard" content="1"><p>hello world</p>')
    expectBodyToBe('<p>hello world</p>')
  })
  it("leaves the document unchanged", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    await editor.features.manipulation.copy()
    expectBodyToBe("<p>hello world</p>")
  })
  it("fills the clipboard with a plain text flavor", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    await editor.features.manipulation.copy()
    const item = (await navigator.clipboard.read()).find(item => item.types.includes("text/plain"))
    const text = await (await item?.getType("text/plain"))?.text()
    expect(text).toBe("hello world")
  })
  it("copies a plain text selection", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.firstElementChild!.firstChild!, 5)
    await editor.features.manipulation.copy()
    const item = (await navigator.clipboard.read()).find(item => item.types.includes("text/plain"))
    const text = await (await item?.getType("text/plain"))?.text()
    expect(text).toBe("hello")
  })

  it("preserves block boundaries in the plain-text flavor of a native copy", () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
    const clipboardData = new DataTransfer()
    const event = new ClipboardEvent("copy", {
      bubbles: true,
      cancelable: true,
      clipboardData,
    })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(clipboardData.getData("text/html")).toContain(">First</p>")
    expect(clipboardData.getData("text/html")).toContain(">Second</p>")
    expect(clipboardData.getData("text/plain")).toMatch(/^First\r?\n+Second$/)
  })
  it("serializes every selected sibling into the programmatic HTML flavor", async () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    $.selectRange(document.body, 0, document.body, 2)

    await editor.features.manipulation.copy()

    const item = (await navigator.clipboard.read()).find(candidate => candidate.types.includes("text/html"))!
    const html = await (await item.getType("text/html")).text()
    expect(html).toContain("<p>First</p>")
    expect(html).toContain("<p>Second</p>")
    expect(html.indexOf("First")).toBeLessThan(html.indexOf("Second"))
  })
})
describe("cut()", () => {
  it.each(["p", "custom-widget"])("cuts a whole selected %s through the native clipboard event", tag => {
    document.body.innerHTML = `<blockquote><!--before--><${tag} title="authored">hello</${tag}><!--after--></blockquote><p>outside</p>`
    const target = document.querySelector(tag)!
    editor.features.selection.selectElement(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const data = new DataTransfer()
    const event = new ClipboardEvent("cut", {clipboardData: data, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(data.getData("text/html")).toContain(`<${tag} title="authored">hello</${tag}>`)
    expect(document.querySelector("blockquote")!.innerHTML).toBe("<!--before--><!--after-->")
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector(tag)?.getAttribute("title")).toBe("authored")
    editor.doc.redo()
    expect(document.querySelector(`${tag}[title="authored"]`)).toBeNull()
  })

  it.each(["native", "command"])("cuts a captured widget with a collapsed native selection via %s", async method => {
    document.body.innerHTML = "<custom-widget>hello</custom-widget><p>outside</p>"
    const widget = document.querySelector("custom-widget")!
    editor.features.selection.captureElement(widget)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    if(method === "native") {
      const data = new DataTransfer()
      const event = new ClipboardEvent("cut", {clipboardData: data, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(data.getData("text/html")).toContain("<custom-widget>hello</custom-widget>")
    }
    else {
      expect(await editor.features.manipulation.cut()).toBe(true)
      const item = (await navigator.clipboard.read()).find(item => item.types.includes("text/html"))!
      expect(await (await item.getType("text/html")).text()).toContain("<custom-widget>hello</custom-widget>")
    }
    expect(widget.isConnected).toBe(false)
    expect(document.querySelector("p")!.textContent).toBe("outside")
  })

  it("fills the clipboard with correct HTML", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    await editor.features.manipulation.cut()
    const item = (await navigator.clipboard.read()).find(item => item.types.includes("text/html"))
    const html = await (await item?.getType("text/html"))?.text()
    expect(html).toBe('<meta name="webwriter-clipboard" content="1"><p>hello world</p>')
  })
  it("removes content from the DOM", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    await editor.features.manipulation.cut()
    expectBodyToBe("<p></p>")
  })
  it("cuts a partial text selection", async () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.firstElementChild!.firstChild!, 5)
    await editor.features.manipulation.cut()
    expectBodyToBe("<p> world</p>")
    const item = (await navigator.clipboard.read()).find(item => item.types.includes("text/plain"))
    const text = await (await item?.getType("text/plain"))?.text()
    expect(text).toBe("hello")
  })
  it("keeps the formatting on the clipboard and removes the emptied span", async () => {
    document.body.innerHTML = '<p><span style="font-size: 48px">test</span></p>'
    const text = document.querySelector("span")!.firstChild!
    $.selectRange(text, 0, text, 4)

    expect(await editor.features.manipulation.cut()).toBe(true)

    const [item] = await navigator.clipboard.read()
    expect(await (await item.getType("text/html")).text()).toContain('<span style="font-size: 48px">test</span>')
    expectBodyToBe("<p></p>")
  })
  it("does not delete content when the clipboard write fails", async () => {
    document.body.innerHTML = "<p>keep me</p>"
    $.selectElement(document.body.firstElementChild!)
    const write = navigator.clipboard.write
    try {
      Object.defineProperty(navigator.clipboard, "write", {
        value: vi.fn().mockRejectedValueOnce(new Error("Clipboard denied")),
        configurable: true,
      })

      let rejection: unknown
      try {
        await editor.features.manipulation.cut()
      }
      catch(error) {
        rejection = error
      }

      expect(rejection).toMatchObject({message: "Clipboard denied"})
      expectBodyToBe("<p>keep me</p>")
    }
    finally {
      Object.defineProperty(navigator.clipboard, "write", {value: write, configurable: true})
    }
  })

  it("does not cut a selected element whose subtree changed while the clipboard write was pending", async () => {
    document.body.innerHTML = "<p>original</p><p>end</p>"
    const selected = document.body.firstElementChild!
    $.selectElement(selected)
    let resolveWrite!: () => void
    const write = navigator.clipboard.write
    Object.defineProperty(navigator.clipboard, "write", {
      value: vi.fn(() => new Promise<void>(resolve => { resolveWrite = resolve })),
      configurable: true,
    })
    try {
      const cutting = editor.features.manipulation.cut()
      const selection = document.getSelection()!
      const endpoints = [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]
      selected.textContent = "changed"
      expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual(endpoints)
      resolveWrite()

      await expect(cutting).resolves.toBe(false)
      expectBodyToBe("<p>changed</p><p>end</p>")
    }
    finally { Object.defineProperty(navigator.clipboard, "write", {value: write, configurable: true}) }
  })

  it.each(["section", "lock", "restart"])("keeps a pending cut from deleting the same native range after a change of %s", async change => {
    document.body.innerHTML = "<blockquote><p>Keep this</p></blockquote>"
    const section = document.querySelector("blockquote")!
    const text = section.firstElementChild!.firstChild!
    $.selectRange(text, 4, text, 0)
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue(undefined)
    const command = editor.features.manipulation
    try {
      const cutting = command.cut()
      expect(write).toHaveBeenCalledOnce()
      if(change === "lock") editor.lockEditing(command, {keepEditingMode: true})
      if(change === "section") expect(editor.features.selection.selectSectionElement(section)).toBe(true)
      if(change === "restart") { command.disable(); command.enable() }
      expect(document.getSelection()!.toString()).toBe("Keep")
      expect(await cutting).toBe(false)
      expect(section.textContent).toBe("Keep this")
      expect($.isBackwards).toBe(true)
    }
    finally { editor.unlockEditing(command); write.mockRestore() }
  })

  it("does not cut a replacement node with the same outer selection endpoints", async () => {
    document.body.innerHTML = "<p>original</p><p>end</p>"
    const selected = document.body.firstElementChild!
    $.selectElement(selected)
    let resolveWrite!: () => void
    const write = navigator.clipboard.write
    Object.defineProperty(navigator.clipboard, "write", {
      value: vi.fn(() => new Promise<void>(resolve => { resolveWrite = resolve })),
      configurable: true,
    })
    try {
      const cutting = editor.features.manipulation.cut()
      const selection = document.getSelection()!
      const endpoints = [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]
      const replacement = document.createElement("p")
      replacement.textContent = "original"
      selected.replaceWith(replacement)
      expect([selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset]).toEqual(endpoints)
      resolveWrite()

      await expect(cutting).resolves.toBe(false)
      expectBodyToBe("<p>original</p><p>end</p>")
      expect(document.body.firstElementChild).toBe(replacement)
    }
    finally { Object.defineProperty(navigator.clipboard, "write", {value: write, configurable: true}) }
  })
})
