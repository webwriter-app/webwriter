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

describe("named slot editing", () => {
  function card(content: string, expression = "flow*") {
    editor.schema.extendWidgets([{tagName: "slot-card-test", editingConfig: {
      content: expression, editableSlots: ["front", "back"],
    }}])
    const widget = document.createElement("slot-card-test")
    widget.attachShadow({mode: "open"}).innerHTML = '<div><slot name="front"></slot></div><div><slot name="back"></slot></div>'
    widget.innerHTML = content
    document.body.replaceChildren(widget)
    return widget
  }

  it.each([false, true])("keeps a replacement block on the empty face with command insertion %s", command => {
    const widget = card('<p slot="front"></p><p slot="back">Answer</p>')
    const [front, back] = Array.from(widget.children)
    $.move(front)
    const quote = document.createElement("blockquote")
    quote.innerHTML = "<p>A question</p>"
    editor.features.manipulation.insert(quote, 0, false, command)

    expect(widget.firstElementChild).toBe(quote)
    expect(quote.getAttribute("slot")).toBe("front")
    expect(quote.firstElementChild!.hasAttribute("slot")).toBe(false)
    expect(widget.lastElementChild).toBe(back)
  })

  it("uses the destination slot for pasted blocks and the split continuation", () => {
    const widget = card('<p slot="front">Question</p><p slot="back">Answer</p>')
    const back = widget.lastElementChild!
    $.move(back.firstChild!, 3)
    const data = new DataTransfer()
    data.setData("text/html", '<p slot="front">Pasted</p><p><strong>Example</strong></p>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    expect(Array.from(widget.children, child => [child.getAttribute("slot"), child.textContent])).toEqual([
      ["front", "Question"], ["back", "Ans"], ["back", "Pasted"], ["back", "Example"], ["back", "wer"],
    ])
    expect(widget.querySelector("strong, b")!.hasAttribute("slot")).toBe(false)
  })

  it("keeps split paragraphs and heading continuations on their face", () => {
    const widget = card('<p slot="front">Question</p><h2 slot="back">Answer</h2>')
    const manipulation = editor.features.manipulation
    $.move(widget.firstElementChild!.firstChild!, 3)
    manipulation.insert()
    $.move(widget.lastElementChild!.firstChild!, 6)
    manipulation.insert()

    expect(Array.from(widget.children, child => [child.localName, child.getAttribute("slot"), child.textContent])).toEqual([
      ["p", "front", "Que"], ["p", "front", "stion"], ["h2", "back", "Answer"], ["p", "back", ""],
    ])
  })

  it("confines deletion and Select All to the edited face", () => {
    const widget = card('<p slot="front">Question</p><p slot="back">Answer</p><p slot="back">More</p>')
    const [front, back] = Array.from(widget.children)
    const manipulation = editor.features.manipulation
    $.move(front.firstChild!, 8)
    manipulation.delete("forward")
    $.move(back.firstChild!, 0)
    manipulation.delete("backward")
    expect(Array.from(widget.children, child => child.textContent)).toEqual(["Question", "Answer", "More"])

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true}))
    expect(document.getSelection()!.toString()).toBe("AnswerMore")
    manipulation.delete()
    expect(Array.from(widget.children, child => [child.getAttribute("slot"), child.textContent])).toEqual([
      ["front", "Question"], ["back", ""],
    ])
    expect(widget.firstElementChild).toBe(front)
  })

  it("stops a range before an intervening slot without moving authored children", () => {
    const widget = card('<p slot="front">First</p><!--keep--><p slot="back">Answer</p><p slot="front">Last</p>')
    const [first, back, last] = Array.from(widget.children)
    $.selectRange(first.firstChild!, 2, last.firstChild!, 3)
    editor.features.selection.processSelection(false, {scrollIntoView: false})
    expect(document.getSelection()!.toString()).toBe("rst")
    editor.features.manipulation.delete()

    expect(first.textContent).toBe("Fi")
    expect(back.textContent).toBe("Answer")
    expect(last.textContent).toBe("Last")
    expect(widget.childNodes[1]).toBeInstanceOf(Comment)
  })

  it.each(["insertText", "insertParagraph"])("replaces a selected face with %s", inputType => {
    const widget = card('<p slot="front">Question</p><p slot="back">Answer</p><p slot="back">More</p>')
    $.move(widget.lastElementChild!.firstChild!, 1)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true}))
    const data = inputType === "insertText" ? "New answer" : null
    const event = new InputEvent("beforeinput", {inputType, data, bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(Array.from(widget.children, child => [child.localName, child.getAttribute("slot"), child.textContent])).toEqual([
      ["p", "front", "Question"], ["p", "back", data ?? ""],
    ])
  })

  it("preserves the original face when its schema rejects a replacement paragraph", () => {
    const widget = card('<h2 slot="front">Question</h2><h2 slot="back">Answer</h2>', "h2 h2")
    $.move(widget.lastElementChild!.firstChild!, 1)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true}))
    const event = new InputEvent("beforeinput", {inputType: "insertText", data: "New answer", bubbles: true, cancelable: true})
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(widget.innerHTML).toBe('<h2 slot="front">Question</h2><h2 slot="back">Answer</h2>')
  })
})

describe("text keyboard", () => {
  const key = (command: "insert" | "backspace" | "enter", text?: string) =>
    editor.features.manipulation.actions.textKeyboardInput({type: "textKeyboardInput", command, text})

  beforeEach(() => {
    editor.destroy()
    editor = new DOMEditor({touchKeyboard: true})
  })

  it("replaces a text range in place, preserves its mark and supports undo", () => {
    document.body.innerHTML = "<p>a<em>bc</em>d</p>"
    const text = document.querySelector("em")!.firstChild!
    $.selectRange(text, 1, text, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(key("insert", "XY")).toBe(true)
    expect(text.textContent).toBe("bXY")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(3)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.body.innerHTML).toBe("<p>a<em>bc</em>d</p>")
  })

  it("delegates cancellation and routes Enter and Backspace through editor input", () => {
    document.body.innerHTML = "<p>Hello!</p>"
    const text = document.body.firstChild!.firstChild!
    $.move(text, 5)
    document.body.addEventListener("beforeinput", event => event.preventDefault(), {once: true})
    key("insert", "X")
    expect(document.body.textContent).toBe("Hello!")
    key("enter")
    expect(document.body.innerHTML).toBe("<p>Hello</p><p>!</p>")
    const end = document.body.lastChild!.firstChild!
    $.selectRange(end, 0, end, 1)
    key("backspace")
    expect(document.body.textContent).toBe("Hello")
  })

  it("abandons an input when a beforeinput listener moves the caret", () => {
    document.body.innerHTML = "<p>first</p><p>other</p>"
    $.move(document.body.firstElementChild!.firstChild!, 1)
    document.body.addEventListener("beforeinput", () => $.move(document.body.lastElementChild!.firstChild!, 2), {once: true})
    expect(key("insert", "!")).toBe(false)
    expect(document.body.textContent).toBe("firstother")
  })

  it.each(["<p></p>", "<p><!--keep--><br></p>", "<figure><figcaption></figcaption></figure>"])("types at an empty text caret in %s", html => {
    document.body.innerHTML = html
    $.move(document.querySelector("p,figcaption")!)
    expect(key("insert", "é")).toBe(true)
    expect(document.body.textContent).toBe("é")
  })

  it("respects the focused editing host's inputmode", () => {
    document.body.innerHTML = '<p inputmode="numeric" tabindex="0">123</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 1)
    expect(editor.features.manipulation.canTypeWithTextKeyboard).toBe(true)
    paragraph.focus()
    expect(editor.features.manipulation.canTypeWithTextKeyboard).toBe(false)
    paragraph.removeAttribute("inputmode")
    paragraph.contentEditable = "true"
    expect(editor.features.manipulation.canTypeWithTextKeyboard).toBe(false)
    paragraph.setAttribute("inputmode", "none")
    document.getSelection()!.setPosition(paragraph.firstChild, 1)
    expect(editor.features.manipulation.canTypeWithTextKeyboard).toBe(true)
  })

  it("rejects node selections, gaps, widget internals, read-only text and native fields", () => {
    const html = '<p>one</p><hr><p><span contenteditable="false">two</span></p><test-widget>private</test-widget><textarea>native</textarea>'
    document.body.innerHTML = html
    $.selectElement(document.querySelector("hr")!)
    expect(key("insert", "x")).toBe(false)
    $.move(document.body, 1)
    expect(key("enter")).toBe(false)
    for(const selector of ["span", "test-widget", "textarea"]) {
      $.move(document.querySelector(selector)!.firstChild!)
      expect(key("backspace")).toBe(false)
    }
    expect(document.body.innerHTML).toBe(html)
  })
})

describe("table insertion placement", () => {
  it("rejects ribbon and HTML insertion and drop inside a cell without changing the selection", () => {
    document.body.innerHTML = "<table><tbody><tr><th><div><p>Keep</p></div></th></tr></tbody></table>"
    const text = document.querySelector("th p")!.firstChild!
    $.move(text, 2)
    const original = document.body.innerHTML
    const html = "<div><table><tbody><tr><td>New</td></tr></tbody></table></div>"
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "table"})
    editor.features.manipulation.insertHTML(html)
    const data = new DataTransfer()
    data.setData("text/html", html)
    document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertFromDrop", dataTransfer: data, bubbles: true, cancelable: true}))

    expect(document.body.innerHTML).toBe(original)
    expect(document.getSelection()?.anchorNode).toBe(text)
    expect(document.getSelection()?.anchorOffset).toBe(2)
  })

  it("rejects pasted fragments that contain nested tables at a document-level caret", () => {
    document.body.innerHTML = "<p>Keep</p>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    const data = new DataTransfer()
    data.setData("text/html", "<table><tbody><tr><td><table><tbody><tr><td>New</td></tr></tbody></table></td></tr></tbody></table>")
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    expect(document.body.innerHTML).toBe("<p>Keep</p>")
  })
})

describe("caption insertion content", () => {
  function loadCaption(tag: string) {
    document.body.innerHTML = tag === "figcaption"
      ? '<figure><picture><img src="test.png"></picture><figcaption><!--keep--><b><i>Caption</i></b></figcaption></figure><p>Outside</p>'
      : '<table><caption><!--keep--><b><i>Caption</i></b></caption><tbody><tr><td>Cell</td></tr></tbody></table><p>Outside</p>'
    const caption = document.querySelector(tag)!
    $.move(caption.querySelector("i")!.firstChild!, 3)
    return caption
  }

  it.each(["caption", "figcaption"])("rejects commands, paste, and native transfers inside marked %s text", tag => {
    editor.schema.extendWidgets([{tagName: "inline-widget", editingConfig: {inline: true}}])
    for(const html of ['<p>Paragraph</p>', '<picture><img src="other.png"></picture>', '<inline-widget></inline-widget>']) {
      const caption = loadCaption(tag), mark = caption.querySelector("i")!, original = editor.toHTML(true)
      const {fragment} = editor.parseHTMLFragment(html)
      editor.features.manipulation.insert(fragment)
      expect(editor.toHTML(true)).toBe(original)
      editor.features.manipulation.insertHTML(html)
      expect(editor.toHTML(true)).toBe(original)
      const data = new DataTransfer()
      data.setData("text/html", html)
      document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
      expect(editor.toHTML(true)).toBe(original)
      document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertFromDrop", dataTransfer: data, bubbles: true, cancelable: true}))
      expect(editor.toHTML(true)).toBe(original)
      expect(caption.querySelector("i")).toBe(mark)
    }
  })

  it.each(["caption", "figcaption"])("keeps %s intact for structural commands and Enter", tag => {
    const caption = loadCaption(tag), original = editor.toHTML(true)
    for(const elementTag of ["p", "h1", "ul", "details", "section"] as const) {
      editor.features.manipulation.actions.insertElement({type: "insertElement", tag: elementTag})
      expect(editor.toHTML(true)).toBe(original)
    }
    document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true}))
    expect(editor.toHTML(true)).toBe(original)
    editor.features.manipulation.wrap(document.createElement("section"))
    expect(editor.toHTML(true)).toBe(original)
    expect(caption.isConnected).toBe(true)
  })

  it.each(["caption", "figcaption"])("preserves marked inline content in %s through undo and redo", tag => {
    const caption = loadCaption(tag), original = editor.toHTML(true)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.insertHTML('<span title="authored"><u>inserted</u><br></span>')
    expect(caption.querySelector("i > span")?.innerHTML).toBe('<u>inserted</u><br>')
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
    expect(changed).not.toContain("◆")
  })

  it.each(["caption", "figcaption"])("rejects live element moves and copies into %s without losing the source", tag => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    for(const copy of [false, true]) {
      const caption = loadCaption(tag), source = document.querySelector("p")!, original = editor.toHTML(true)
      const data = new DataTransfer()
      editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: caption.querySelector("i")!.firstChild!, offset: 3})
      caption.dispatchEvent(transferEvent("dragover", data, {ctrlKey: copy}))
      expect(data.dropEffect).toBe("none")
      caption.dispatchEvent(transferEvent("drop", data, {ctrlKey: copy}))
      expect(editor.toHTML(true)).toBe(original)
      expect(source.parentElement).toBe(document.body)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
  })

  it.each(["caption", "figcaption"])("rejects external and ribbon drops into %s", tag => {
    const caption = loadCaption(tag), original = editor.toHTML(true)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: caption.querySelector("i")!.firstChild!, offset: 3})
    const data = new DataTransfer()
    data.setData("text/html", '<p>External</p>')
    caption.dispatchEvent(transferEvent("drop", data))
    expect(editor.toHTML(true)).toBe(original)
    data.setData(elementDragType, "p")
    data.setData(`${elementDragType}-p`, "p")
    caption.dispatchEvent(transferEvent("drop", data))
    expect(editor.toHTML(true)).toBe(original)
    expect(caption.isConnected).toBe(true)
  })
})

describe("paragraph insertion content", () => {
  it.each(["keydown", "beforeinput"])("inserts an unstyled paragraph above a styled one on %s at its start", eventType => {
    document.body.innerHTML = '<section><p id="original" class="authored" style="background-color: gold"><em><!--keep-->Text</em></p></section>'
    const original = document.querySelector("p")!, text = original.querySelector("em")!.lastChild!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    $.move(text, 0)
    const event = eventType === "keydown"
      ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
      : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
    original.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(original.previousElementSibling?.outerHTML).toBe("<p></p>")
    expect(original).toHaveClass("authored")
    expect(original.id).toBe("original")
    expect(original.style.backgroundColor).toBe("gold")
    expect(original.innerHTML).toBe("<em><!--keep-->Text</em>")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it("inherits paragraph styling when Enter adds a paragraph below", () => {
    document.body.innerHTML = '<p id="original" class="authored" style="background-color: gold">Text</p>'
    const original = document.querySelector("p")!
    $.move(original.firstChild!, 4)
    original.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    const continuation = original.nextElementSibling as HTMLParagraphElement
    expect(continuation.textContent).toBe("")
    expect(continuation).toHaveClass("authored")
    expect(continuation.style.backgroundColor).toBe("gold")
    expect(continuation.id).toBe("")
    expect($.anchor).toBe(continuation)
  })

  it("keeps an authored identity on the original paragraph when Enter creates a continuation", () => {
    document.body.innerHTML = '<p id="original" title="keep">Before</p>'
    const paragraph = document.querySelector("p")!
    editor.doc.syncFromDOM()
    $.move(paragraph.firstChild!, 2)
    editor.features.manipulation.insert()
    expect(paragraph.id).toBe("original")
    expect(paragraph.nextElementSibling?.hasAttribute("id")).toBe(false)
    expect(paragraph.nextElementSibling?.getAttribute("title")).toBe("keep")
    expect(paragraph.nextElementSibling?.textContent).toBe("fore")
    expect(document.querySelectorAll("#original")).toHaveLength(1)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("retains an empty paragraph when inserting a mark", () => {
    const paragraph = document.querySelector("p")!
    $.move(paragraph)
    const mark = document.createElement("b")
    mark.textContent = "text"
    editor.features.manipulation.insert(mark)
    expect(mark.parentElement).toBe(paragraph)
    expectBodyToBe('<p><b>text</b></p>')
  })
  it.each(["svg", "iframe", "hr", "inline-widget"])("splits nested marks around inserted %s", tag => {
    editor.schema.extendWidgets([{tagName: "inline-widget", editingConfig: {inline: true, group: "phrasing"}}])
    document.body.innerHTML = '<blockquote><!--keep--><p class="authored">one <b><i>abcd</i></b> end</p><p>Other</p></blockquote>'
    const quote = document.querySelector("blockquote")!, other = quote.lastChild
    const text = document.querySelector("i")!.firstChild!
    $.move(text, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const node = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag)
    editor.features.manipulation.insert(node)
    expect(node.parentElement).toBe(quote)
    expect(quote.querySelectorAll("p")[0].innerHTML).toBe('one <b><i>ab</i></b>')
    expect(quote.querySelectorAll("p")[1].innerHTML).toBe('<b><i>cd</i></b> end')
    expect(quote.querySelectorAll("p")[1].classList.contains("authored")).toBe(true)
    expect(quote.lastChild).toBe(other)
    expect(quote.firstChild?.nodeType).toBe(Node.COMMENT_NODE)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe('<blockquote><!--keep--><p class="authored">one <b><i>abcd</i></b> end</p><p>Other</p></blockquote>')
    editor.doc.redo()
    expect(document.querySelector(`p ${tag}`)).toBeNull()
    expect(document.querySelector(tag)?.parentElement?.localName).toBe("blockquote")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("splits around non-text runs in an HTML fragment", () => {
    document.body.innerHTML = '<p>abcd</p>'
    $.move(document.querySelector("p")!.firstChild!, 2)
    editor.features.manipulation.insertHTML('<b>left</b><hr><em>right</em>')
    expectBodyToBe('<p>ab</p><p><b>left</b></p><hr><p><em>right</em></p><p>cd</p>')
  })

  it("keeps text, marks, line breaks and inline formulas inside a paragraph", () => {
    document.body.innerHTML = '<p>abcd</p>'
    $.move(document.querySelector("p")!.firstChild!, 2)
    const fragment = fragmentFromHTML('<b><em>text</em></b><br>')
    const formula = mathElement("math", mathElement("mi", "x"))
    formula.setAttribute("display", "inline")
    fragment.append(formula)
    editor.features.manipulation.insert(fragment)
    expect(editor.toHTML(true)).toBe('<p>ab<b><em>text</em></b><br><math display="inline"><mi>x</mi></math>cd</p>')
    expect(document.querySelector("p math")?.getAttribute("display")).toBe("inline")
    expect(document.querySelector("p")?.textContent).toBe("abtextxcd")
  })

  it("splits around an explicitly displayed formula", () => {
    document.body.innerHTML = '<p>abcd</p>'
    $.move(document.querySelector("p")!.firstChild!, 2)
    const formula = mathElement("math", mathElement("mi", "x"))
    formula.setAttribute("display", "block")
    editor.features.manipulation.insert(formula)
    expectBodyToBe('<p>ab</p><math display="block"><mi>x</mi></math><p>cd</p>')
  })
})


describe("saved snippet capture", () => {
  it("previews the same text container it saves and cleans the outline on exit or destruction", () => {
    document.body.innerHTML = '<p>Before <b>selected</b> after</p><p>Other</p>'
    const paragraph = document.querySelector("p")!, text = paragraph.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 3)
    editor.features.manipulation.actions.hoverSnippet({type: "hoverSnippet", hovered: true})
    expect((presentationStateElements(document, "snippet-hovered")[0] ?? null)).toBe(paragraph)
    expect(editor.features.manipulation.actions.getSnippet({type: "getSnippet"})?.html).not.toContain("◆")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    editor.features.manipulation.actions.hoverSnippet({type: "hoverSnippet", hovered: false})
    expect((presentationStateElements(document, "snippet-hovered", "element-hovered")[0] ?? null)).toBeNull()
    editor.features.manipulation.actions.hoverSnippet({type: "hoverSnippet", hovered: true})
    editor.features.selection.disable()
    expect((presentationStateElements(document, "snippet-hovered", "element-hovered")[0] ?? null)).toBeNull()
  })

  it("cleans a snippet preview when its target was removed before hover exit", () => {
    const paragraph = document.querySelector("p")!
    paragraph.textContent = "Save"
    $.move(paragraph.firstChild!, 1)
    editor.features.manipulation.actions.hoverSnippet({type: "hoverSnippet", hovered: true})
    paragraph.remove()
    editor.features.manipulation.actions.hoverSnippet({type: "hoverSnippet", hovered: false})
    expect(hasPresentationState(paragraph, "snippet-hovered")).toBe(false)
    expect(hasPresentationState(paragraph, "element-hovered")).toBe(false)
  })
  it("saves an entire text container from a partial inline text selection without editing it", () => {
    document.body.innerHTML = '<p id="keep">Before <b class="◆text-selected">selected</b> after<!--keep--></p>'
    const paragraph = document.querySelector("p")!, text = paragraph.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 3)
    const before = document.body.innerHTML
    const snippet = editor.features.manipulation.actions.getSnippet({type: "getSnippet"})
    expect(snippet).toEqual({html: '<p id="keep">Before <b>selected</b> after<!--keep--></p>', label: "Before selected after"})
    expect(document.body.innerHTML).toBe(before)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
  })

  it("saves an element selection with unfamiliar valid descendants and no editing markers", () => {
    document.body.innerHTML = '<custom-card title="keep"><template><em>content</em></template><!--comment--><p class="◆text-selected">Text</p></custom-card>'
    const element = document.body.firstElementChild!
    $.selectElement(element)
    const snippet = editor.features.manipulation.actions.getSnippet({type: "getSnippet"})
    expect(snippet?.html).toBe('<custom-card title="keep"><template><em>content</em></template><!--comment--><p>Text</p></custom-card>')
  })

  it("captures a nested gap's surrounding container and rejects top-level gaps", () => {
    document.body.innerHTML = '<blockquote><p>One</p><p>Two</p></blockquote><p>Outside</p>'
    $.move(document.body.firstElementChild!, 1)
    expect(editor.features.manipulation.actions.getSnippet({type: "getSnippet"})?.html).toBe('<blockquote><p>One</p><p>Two</p></blockquote>')
    $.move(document.body, 1)
    expect(editor.features.manipulation.actions.getSnippet({type: "getSnippet"})).toBeNull()
  })

  it.each(["canvas", "slides"] as const)("captures text in %s and excludes the layout's top-level gap", mode => {
    const headHTML = document.head.innerHTML
    try {
      document.body.innerHTML = '<p>Saved text</p>'
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const paragraph = document.querySelector("p")!
      $.move(paragraph.firstChild!, 2)
      expect(editor.features.manipulation.actions.getSnippet({type: "getSnippet"})?.html).toContain('>Saved text</p>')
      $.move(paragraph.parentElement!, 0)
      expect(editor.features.manipulation.actions.getSnippet({type: "getSnippet"})).toBeNull()
    }
    finally { document.head.innerHTML = headHTML }
  })

  it.each(["canvas", "slides"] as const)("saves disjoint %s items as one snippet in document order", mode => {
    const headHTML = document.head.innerHTML
    try {
      document.body.innerHTML = '<svg viewBox="0 0 16 16"><rect width="16" height="16"/></svg>'
        + '<p>Unselected</p><table><tbody><tr><td>Cell<!--keep--></td></tr></tbody></table><h2>Heading</h2>'
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const [graphic, table, heading] = Array.from(document.querySelectorAll("svg, table, h2"))
      heading.classList.add("authored", "◆text-selected")
      $.selectElements([heading, graphic, table])
      const before = document.body.innerHTML

      const snippet = editor.features.manipulation.actions.getSnippet({type: "getSnippet"})!
      expect(snippet?.label).toBe("Cell Heading")
      const saved = fragmentFromHTML(snippet.html)
      expect(Array.from(saved.children, element => element.localName)).toEqual(["svg", "table", "h2"])
      expect(saved.querySelector("rect")?.namespaceURI).toBe(graphic.namespaceURI)
      expect(saved.querySelector("td")?.innerHTML).toBe("Cell<!--keep-->")
      expect(saved.querySelector("h2")?.className).toBe("authored")
      expect(document.body.innerHTML).toBe(before)
      expect($.selectedElements).toEqual([graphic, table, heading])
    }
    finally { document.head.innerHTML = headHTML }
  })
})

describe("captions", () => {
  const setCaption = (position: "none" | "above" | "below") =>
    editor.features.manipulation.actions.setCaption({type: "setCaption", position})

  it.each(["p", "img", "caption-event"])("does not convert a nested %s or its top-level ancestor into a figure", tag => {
    editor.schema.extendWidgets([
      {tagName: "caption-timeline", editingConfig: {content: "flow*"}},
      {tagName: "caption-event", editingConfig: {content: "flow*"}},
    ])
    document.body.innerHTML = `<caption-timeline><${tag}>Nested content</${tag}></caption-timeline>`
    const target = document.querySelector(tag)!
    editor.features.selection.selectElement(target)
    const original = editor.toHTML(true)
    expect(editor.features.manipulation.getCaptionPosition()).toBeNull()
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    expect(editor.features.manipulation.cycleCaption()).toBe(false)
    expect(editor.toHTML(true)).toBe(original)
    expect(document.querySelector("figure")).toBeNull()
  })

  it("does not convert a quote when its nested paragraph is selected", () => {
    document.body.innerHTML = '<blockquote><p>Nested content</p></blockquote>'
    editor.features.selection.selectElement(document.querySelector("p")!)
    expect(editor.features.manipulation.getCaptionPosition()).toBeNull()
    expect(setCaption("below")).toBe(false)
    expect(editor.toHTML(true)).toBe('<blockquote><p>Nested content</p></blockquote>')
  })

  it.each(["hr", "h1", "h2", "h3", "h4", "h5", "h6"])("does not convert %s to a figure", tag => {
    document.body.innerHTML = tag === "hr" ? '<hr title="keep">' : `<${tag} title="keep">Heading</${tag}>`
    const target = document.body.firstElementChild!
    const original = target.outerHTML
    $.selectElement(target)
    expect(editor.features.manipulation.getCaptionPosition()).toBeNull()
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    expect(editor.features.manipulation.cycleCaption()).toBe(false)
    expect(document.body.firstElementChild).toBe(target)
    expect(target.outerHTML.replace(/ class="◆[^"]*"/, "")).toBe(original)
  })

  it.each(["p"])("preserves a resized %s through caption wrapping, removal and undo", tag => {
    document.body.innerHTML = `<${tag} title="keep" style="width: 80%; max-width: 240px !important; height: auto; color: red">Text <em>with formatting</em><!--keep--><unfamiliar-inline>content</unfamiliar-inline></${tag}><p>Other</p>`
    const target = document.body.firstElementChild as HTMLElement
    const children = Array.from(target.childNodes)
    $.selectElement(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)

    setCaption("below")
    const figure = document.querySelector("figure")!
    expect(figure.style.width).toBe("80%")
    expect(figure.style.maxWidth).toBe("240px")
    expect(figure.style.getPropertyPriority("max-width")).toBe("important")
    expect(target.style.width).toBe("")
    expect(target.style.maxWidth).toBe("")
    expect(target.style.height).toBe("auto")
    expect(figure.style.color).toBe("red")
    expect(target.style.color).toBe("")
    expect(Array.from(target.childNodes)).toEqual(children)
    editor.doc.syncFromDOM()
    const captioned = editor.toHTML(true)
    expect(captioned).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("◆")

    setCaption("none")
    expect(document.querySelector("figure")).toBeNull()
    expect(target.parentElement).toBe(document.body)
    expect(target.style.width).toBe("80%")
    expect(target.style.maxWidth).toBe("240px")
    expect(target.style.getPropertyPriority("max-width")).toBe("important")
    expect(Array.from(target.childNodes)).toEqual(children)
    editor.doc.syncFromDOM()
    const unwrapped = editor.toHTML(true)

    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(captioned)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(captioned)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(unwrapped)
  })

  it("uses the figure as the selected style target and transfers placement on conversion", () => {
    document.body.innerHTML = '<p class="ww-float-left authored" style="float: left; color: red">Content</p>'
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    setCaption("below")
    const figure = document.querySelector("figure")!
    expect($.isElementSelection).toBe(false)
    expect($.anchor).toBe(figure.querySelector("figcaption"))
    expect(editor.features.manipulation.styleTarget).toBe(figure)
    expect(figure.classList.contains("ww-float-left")).toBe(true)
    expect(figure.style.float).toBe("left")
    expect(figure.style.color).toBe("red")
    expect(paragraph.style.color).toBe("")
    expect(editor.features.manipulation.getCaptionPosition()).toBe("below")
    setCaption("none")
    expect($.selectedElement).toBe(paragraph)
    expect(paragraph.classList.contains("authored")).toBe(true)
    expect(paragraph.style.float).toBe("left")
  })

  it("preserves full width and alignment when adding and removing a caption beside a sticky float", () => {
    document.body.innerHTML = '<aside class="ww-float-left ww-float-sticky">Pinned</aside><p>Before</p><caption-widget class="authored" style="display:block; height:200px"><span>Keep</span><!--keep--></caption-widget><p>After</p>'
    const widget = document.querySelector<HTMLElement>("caption-widget")!
    const before = widget.previousElementSibling, after = widget.nextElementSibling
    const layout = editor.features.layout.actions
    $.selectElement(widget)
    expect(layout.setFloat({type: "setFloat", side: "none", alignment: "center"})).toBe(true)
    expect(layout.setFullWidth({type: "setFullWidth", enabled: true})).toBe(true)
    widget.style.setProperty("--ww-full-width-size", "900px", "important")

    expect(setCaption("below")).toBe(true)

    const figure = document.querySelector("figure")!
    expect(figure.previousElementSibling).toBe(before)
    expect(figure.nextElementSibling).toBe(after)
    expect(figure.firstElementChild).toBe(widget)
    expect(figure).toHaveClass("ww-full-width")
    expect(figure.style.getPropertyValue("--ww-full-width-size")).toBe("900px")
    expect(figure.style.getPropertyPriority("--ww-full-width-size")).toBe("important")
    expect(figure.style.marginLeft).toBe("auto")
    expect(figure.style.marginRight).toBe("auto")
    expect(widget.className).toBe("authored")
    expect(widget.style.getPropertyValue("--ww-full-width-size")).toBe("")
    expect(widget.style.marginLeft).toBe("")
    expect(widget.style.marginRight).toBe("")
    expect(widget.style.height).toBe("200px")

    expect(setCaption("none")).toBe(true)

    expect(document.querySelector("figure")).toBeNull()
    expect(widget.previousElementSibling).toBe(before)
    expect(widget.nextElementSibling).toBe(after)
    expect(widget).toHaveClass("authored", "ww-full-width")
    expect(widget.style.getPropertyValue("--ww-full-width-size")).toBe("900px")
    expect(widget.style.getPropertyPriority("--ww-full-width-size")).toBe("important")
    expect(widget.style.marginLeft).toBe("auto")
    expect(widget.style.marginRight).toBe("auto")
    expect(widget.innerHTML).toBe("<span>Keep</span><!--keep-->")
  })

  it.each(["p", "caption-widget"] as const)("wraps a selected %s in a figure and adds a caption", tag => {
    document.body.innerHTML = tag === "p"
      ? '<p title="keep"><b>Content</b><!--keep--></p><p>Other</p>'
      : '<caption-widget title="keep"><b>Content</b><!--keep--></caption-widget><p>Other</p>'
    const target = document.body.firstElementChild!
    $.selectElement(target)

    setCaption("above")

    const figure = document.querySelector("figure")!
    expect(figure.firstElementChild?.localName).toBe("figcaption")
    expect(figure.lastElementChild).toBe(target)
    expect(target.getAttribute("title")).toBe("keep")
    expect(target.querySelector("b")?.textContent).toBe("Content")
    expect(target.innerHTML).toContain("<!--keep-->")
    expect($.anchor).toBe(figure.querySelector("figcaption"))
    expect($.isElementSelection).toBe(false)
  })

  it.each([
    {position: "above", order: ["figcaption", "p"]},
    {position: "below", order: ["p", "figcaption"]},
  ] as const)("moves an existing caption $position while preserving its content", ({position, order}) => {
    document.body.innerHTML = '<figure><p>Body</p><figcaption id="caption"><b>Label</b><!--keep--></figcaption></figure>'
    const figure = document.querySelector("figure")!, caption = figure.querySelector("figcaption")!
    $.selectElement(figure)

    setCaption(position)

    expect(Array.from(figure.children).map(child => child.localName)).toEqual(order)
    expect(figure.querySelector("figcaption")).toBe(caption)
    expect(caption.innerHTML).toBe('<b>Label</b><!--keep-->')
  })

  it("unwraps a figure and converts a nonempty caption to a paragraph without losing content", () => {
    document.body.innerHTML = '<figure><figcaption><b>Label</b><!--keep--></figcaption><custom-widget data-x="1">Body</custom-widget></figure><p>Other</p>'
    const figure = document.querySelector("figure")!, widget = figure.querySelector("custom-widget")!
    const captionContent = figure.querySelector("figcaption")!.innerHTML
    $.selectElement(figure)

    setCaption("none")

    expect(document.querySelector("figure")).toBeNull()
    expect(Array.from(document.body.children).map(child => child.localName)).toEqual(["p", "custom-widget", "p"])
    expect(document.body.firstElementChild?.innerHTML).toBe(captionContent)
    expect(document.body.children[1]).toBe(widget)
    expect(widget.getAttribute("data-x")).toBe("1")
  })

  it.each([
    {position: "above", side: "top"},
    {position: "below", side: "bottom"},
  ] as const)("uses a native table caption at $position", ({position, side}) => {
    document.body.innerHTML = '<table><tbody><tr><td>Cell</td></tr></tbody></table>'
    const table = document.querySelector("table")!
    $.selectElement(table)

    setCaption(position)

    expect(table.querySelector(":scope > caption")).not.toBeNull()
    expect(table.querySelector(":scope > caption")?.textContent).toBe("")
    expect(table.querySelector<HTMLTableCaptionElement>(":scope > caption")?.style.captionSide).toBe(side)
    expect($.anchor).toBe(table.caption)
    expect($.isElementSelection).toBe(false)
  })

  it("removes a table caption when set to none", () => {
    document.body.innerHTML = '<table style="border: 1px solid red"><caption style="caption-side: bottom">Label</caption><tbody><tr><td>Cell</td></tr></tbody></table>'
    const table = document.querySelector("table")!
    $.selectElement(table)

    setCaption("none")

    expect(table.querySelector(":scope > caption")).toBeNull()
    expect(table.style.border).toBe("1px solid red")
    expect(table.querySelector("td")?.textContent).toBe("Cell")
  })

  it("records wrapping as one undoable change", () => {
    document.body.innerHTML = '<p title="keep"><b>Content</b></p>'
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    document.head.querySelector("style[data-ww-caption-enumeration]")?.remove()
    editor.doc.syncFromDOM()
    const original = editor.toHTML(true)

    setCaption("below")
    editor.doc.syncFromDOM()
    const wrapped = editor.toHTML(true)
    expect(wrapped).toContain("<figure")
    expect(wrapped).toContain("<figcaption>")
    expect(readCaptionEnumeration(document.head)?.figure.enabled).toBe(true)

    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    expect(readCaptionEnumeration(document.head)).toBeUndefined()
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(wrapped)
    expect(readCaptionEnumeration(document.head)?.figure.enabled).toBe(true)
  })
})

describe("top-level captions", () => {
  it.each(["p", "td", "nested-widget"])("requires explicit selection of the top-level container around a nested %s", tag => {
    document.body.innerHTML = '<blockquote title="Keep"><p>Text</p><table><tbody><tr><td>Cell</td></tr></tbody></table><nested-widget></nested-widget></blockquote><p>Other</p>'
    const quote = document.querySelector("blockquote")!, selected = quote.querySelector(tag)!
    if(tag === "nested-widget") editor.features.selection.captureElement(selected)
    else $.move(selected.firstChild!, 1)
    expect(editor.features.manipulation.getCaptionPosition()).toBeNull()
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    editor.features.selection.selectSectionElement(quote)
    expect(editor.features.manipulation.getCaptionPosition()).toBe("none")
    editor.features.manipulation.setCaption("below")
    const figure = document.body.firstElementChild!
    expect(figure.localName).toBe("figure")
    expect(figure.firstElementChild).toBe(quote)
    expect(figure.lastElementChild!.localName).toBe("figcaption")
    expect(quote.querySelector("figcaption, caption")).toBeNull()
    expect(document.body.lastElementChild!.textContent).toBe("Other")
    expect($.anchor).toBe(figure.lastElementChild)
  })

  it("uses the top-level table when editing a nested table cell", () => {
    document.body.innerHTML = '<table><tbody><tr><td><p>Text</p></td></tr></tbody></table>'
    const table = document.querySelector("table")!
    $.move(table.querySelector("p")!.firstChild!, 1)
    editor.features.manipulation.setCaption("above")
    expect(document.body.firstElementChild).toBe(table)
    expect(table.caption).not.toBeNull()
    expect(table.querySelector("figure")).toBeNull()
  })

  it("uses the document template as the top-level boundary", () => {
    document.body.innerHTML = '<document-template role="document"><blockquote><p>Text</p></blockquote></document-template>'
    const root = document.body.firstElementChild!, quote = root.firstElementChild!
    $.move(quote.querySelector("p")!.firstChild!, 1)
    editor.features.selection.selectSectionElement(quote)
    editor.features.manipulation.setCaption("above")
    expect(document.body.firstElementChild).toBe(root)
    expect(root.firstElementChild!.localName).toBe("figure")
    expect(root.querySelector("figure")!.lastElementChild).toBe(quote)
  })

  it.each([
    ["canvas", "body"],
    ["board", "body > .ww-board-column > article.ww-board-card"],
    ["slides", "body > .ww-slides-viewport > section.ww-slide"],
  ] as const)("captions the top-level layout item in %s", (mode, rootSelector) => {
    const previousHead = document.head.innerHTML
    try {
      document.body.innerHTML = '<p>Text</p>'
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const paragraph = document.querySelector("p")!
      paragraph.innerHTML = '<b>Text</b>'
      const root = paragraph.parentElement!
      const container = document.createElement("blockquote")
      paragraph.before(container)
      container.append(paragraph)
      editor.features.selection.selectSectionElement(container)
      expect(editor.features.manipulation.actions.setCaption({type: "setCaption", position: "below"})).toBe(true)
      const figure = root.querySelector(":scope > figure")!
      expect(figure).not.toBeNull()
      expect(figure.firstElementChild).toBe(container)
      expect(figure.lastElementChild!.localName).toBe("figcaption")
      expect(root.matches(rootSelector)).toBe(true)
      expect(document.body.querySelectorAll("figure")).toHaveLength(1)
    }
    finally { document.head.innerHTML = previousHead }
  })

  it.each([
    ["board", '<section class="ww-board-group"><h2>Group</h2><section class="ww-board-column"><h2>Column</h2><article class="ww-board-card"><p>Card content</p></article></section></section>'],
    ["slides", '<div class="ww-slides-viewport"><section class="ww-slide"><p>Slide content</p><nav class="ww-slide-directions"><a>Next</a></nav></section></div><nav class="ww-slides-navigation"><a>1</a></nav>'],
  ] as const)("disables captioning on %s layout structure and content outside its items", (mode, structure) => {
    document.body.classList.add(`ww-${mode}`)
    document.body.innerHTML = structure + '<aside id="outside"><p>Outside</p></aside>'
    const manipulation = editor.features.manipulation
    for(const element of document.body.querySelectorAll("section, h2, article, div, nav, a, #outside p")) {
      $.selectElement(element)
      expect(manipulation.getCaptionPosition(), element.outerHTML).toBeNull()
      expect(manipulation.setCaption("below")).toBe(false)
    }
    expect(document.body.querySelector("figure, figcaption")).toBeNull()
  })

  it("does not caption the document root or disconnected selection content", () => {
    document.body.innerHTML = '<blockquote><p>Text</p></blockquote>'
    const quote = document.body.firstElementChild!, paragraph = quote.firstElementChild!
    $.move(document.body, 0)
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    $.move(paragraph.firstChild!, 1)
    quote.remove()
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    expect(document.querySelector("figure, caption, figcaption")).toBeNull()
  })

  it("repositions the top-level caption without changing nested authored captions", () => {
    document.body.innerHTML = '<figure><blockquote><figure><img><figcaption>Inner</figcaption></figure></blockquote><figcaption>Outer</figcaption></figure>'
    const outer = document.body.firstElementChild!, inner = outer.querySelector("blockquote > figure")!, caption = outer.lastElementChild!
    $.selectElement(inner)
    editor.features.manipulation.setCaption("above")
    expect(outer.firstElementChild).toBe(caption)
    expect(inner.querySelector("figcaption")!.textContent).toBe("Inner")
    expect(document.querySelectorAll("figure")).toHaveLength(2)
  })
})

describe("captioned element replacement", () => {
  it.each(["above", "below"] as const)("retains a figure caption %s when replacing its content", position => {
    const captionHTML = '<figcaption lang="de" title="Keep"><em>Caption</em><!--keep--></figcaption>'
    document.body.innerHTML = `<p>Before</p><figure style="float:left">${position === "above" ? captionHTML : ""}<img src="old.png">${position === "below" ? captionHTML : ""}</figure><p>After</p>`
    const figure = document.querySelector("figure")!, caption = figure.querySelector("figcaption")!, text = caption.firstChild!
    $.selectElement(figure)
    editor.features.manipulation.insert(document.createElement("video"))
    expect(document.querySelector("figure")).toBe(figure)
    expect(figure.querySelector("img")).toBeNull()
    expect(figure.querySelector("video")).not.toBeNull()
    expect(figure.querySelector("figcaption")).toBe(caption)
    expect(caption.firstChild).toBe(text)
    expect(caption.outerHTML).toBe(captionHTML)
    expect(figure.firstElementChild === caption).toBe(position === "above")
    expect((figure as HTMLElement).style.float).toBe("left")
    expect($.selectedElement).toBe(figure)
    expect(document.body.firstElementChild!.textContent).toBe("Before")
    expect(document.body.lastElementChild!.textContent).toBe("After")
  })

  it.each(["figure", "table"] as const)("retains the caption when replacing a %s with a table", kind => {
    document.body.innerHTML = kind === "figure"
      ? '<figure><img><figcaption lang="fr"><b>Caption</b></figcaption></figure>'
      : '<table><caption lang="fr" style="caption-side:bottom"><b>Caption</b></caption><tbody><tr><td>Old</td></tr></tbody></table>'
    const target = document.body.firstElementChild!, text = target.querySelector("figcaption, caption")!.firstChild!
    $.selectElement(target)
    const table = document.createElement("table")
    table.innerHTML = '<tbody><tr><td>New</td></tr></tbody>'
    editor.features.manipulation.insert(table)
    expect(document.body.firstElementChild).toBe(table)
    expect(table.caption).toHaveAttribute("lang", "fr")
    expect(table.caption!.firstChild).toBe(text)
    expect(table.caption!.textContent).toBe("Caption")
    expect(table.caption!.style.captionSide).toBe("bottom")
    expect(table.querySelector("td")!.textContent).toBe("New")
    expect(document.querySelector("figure")).toBeNull()
  })

  it.each(["top", "bottom"])("retains a table caption on replacement with a widget (%s)", side => {
    document.body.innerHTML = `<table style="float:right"><caption lang="de" style="caption-side:${side}"><em>Caption</em></caption><tbody><tr><td>Old</td></tr></tbody></table>`
    $.selectElement(document.querySelector("table")!)
    editor.features.manipulation.insertHTML('<replacement-widget></replacement-widget>')
    const figure = document.querySelector("figure")!, caption = figure.querySelector("figcaption")!
    expect(figure.querySelector("replacement-widget")).not.toBeNull()
    expect(caption).toHaveAttribute("lang", "de")
    expect(caption.innerHTML).toBe("<em>Caption</em>")
    expect(figure.firstElementChild === caption).toBe(side === "top")
    expect((figure as HTMLElement).style.float).toBe("right")
    expect(document.querySelector("table")).toBeNull()
  })

  it("retains the caption when replacing a captured widget inside a figure", () => {
    editor.schema.extendWidgets([{tagName: "old-widget", editingConfig: {}}])
    document.body.innerHTML = '<figure><old-widget></old-widget><figcaption>Keep</figcaption></figure>'
    const figure = document.querySelector("figure")!, caption = figure.querySelector("figcaption")!
    editor.features.selection.captureElement(figure.querySelector("old-widget")!)
    editor.features.manipulation.insert(document.createElement("video"))
    expect(document.querySelector("figure")).toBe(figure)
    expect(figure.querySelector("figcaption")).toBe(caption)
    expect(figure.querySelector("video")).not.toBeNull()
    expect(figure.querySelector("old-widget")).toBeNull()
  })

  it("preserves the caption and multiple replacement roots through undo and redo", () => {
    document.body.innerHTML = '<figure><img><figcaption>Keep</figcaption></figure>'
    $.selectElement(document.querySelector("figure")!)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    editor.features.manipulation.insertHTML('<!--before--><p>First</p><p>Second</p><!--after-->')
    const figure = document.querySelector("figure")!
    expect(figure.querySelectorAll("p")).toHaveLength(2)
    expect(figure.querySelector("figcaption")!.textContent).toBe("Keep")
    expect(figure.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    editor.doc.syncFromDOM()
    const replaced = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(replaced)
  })
})

describe("migrated insertion selection", () => {
  function pendingInsertion() {
    let release!: (html: string) => void
    vi.spyOn(editor.features.migration, "needsMigration").mockReturnValue(true)
    vi.spyOn(editor.features.migration, "migrate").mockImplementation(() => new Promise<string>(resolve => { release = resolve }))
    const inserting = editor.features.manipulation.actions.insert({type: "insert", html: "<p>Inserted</p>"})
    return {inserting, release}
  }

  it("does not replace a widget captured while migration was pending", async () => {
    document.body.innerHTML = '<p>Before</p><custom-widget>Keep</custom-widget>'
    const paragraph = document.querySelector("p")!, widget = document.querySelector("custom-widget")!
    $.move(paragraph.firstChild!, 2)
    const {inserting, release} = pendingInsertion()
    editor.features.selection.captureElement(widget)
    release("<p>Inserted</p>")
    await inserting
    expect(widget.isConnected).toBe(true)
    expect(widget.textContent).toBe("Keep")
    expect(document.body.textContent).toContain("Inserted")
  })

  it("does not insert after its original selected text was replaced", async () => {
    document.body.innerHTML = '<p>Original</p><p>Keep</p>'
    const paragraph = document.querySelector("p")!, text = paragraph.firstChild!
    $.selectRange(text, 0, text, 8)
    const {inserting, release} = pendingInsertion()
    paragraph.replaceChildren(document.createTextNode("Remote replacement"))
    release("<p>Inserted</p>")
    await inserting
    expect(document.body.textContent).toBe("Remote replacementKeep")
  })

  it("does not insert after its original selected element was removed", async () => {
    document.body.innerHTML = '<p>Original</p><p>Keep</p>'
    const paragraph = document.querySelector("p")!
    $.selectElement(paragraph)
    const {inserting, release} = pendingInsertion()
    paragraph.remove()
    release("<p>Inserted</p>")
    await inserting
    expect(document.body.textContent).toBe("Keep")
  })

  it("does not replace text changed in place while migration was pending", async () => {
    document.body.innerHTML = '<p>Original</p>'
    const text = document.querySelector("p")!.firstChild as Text
    $.selectRange(text, 0, text, 8)
    const {inserting, release} = pendingInsertion()
    text.replaceData(0, 8, "Remote replacement")
    release("<p>Inserted</p>")
    await inserting
    expect(document.body.textContent).toBe("Remote replacement")
  })

  it("replaces the originally captured widget even after another widget was captured", async () => {
    document.body.innerHTML = '<custom-widget>Original</custom-widget><custom-widget>Keep</custom-widget>'
    const [original, keep] = Array.from(document.querySelectorAll("custom-widget"))
    editor.features.selection.captureElement(original)
    const {inserting, release} = pendingInsertion()
    editor.features.selection.captureElement(keep)
    release("<p>Inserted</p>")
    await inserting
    expect(original.isConnected).toBe(false)
    expect(keep.isConnected).toBe(true)
    expect(document.body.textContent).toBe("InsertedKeep")
  })

  it.each([
    {type: "insert", reenable: false}, {type: "insertRibbonDrop", reenable: false},
    {type: "insert", reenable: true}, {type: "insertRibbonDrop", reenable: true},
  ] as const)("cancels pending $type after disable (re-enable: $reenable)", async ({type, reenable}) => {
    document.body.innerHTML = '<p>Keep</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    editor.doc.syncFromDOM()
    const anchor = Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(paragraph.firstChild!, 2)!)
    let release!: (html: string) => void
    vi.spyOn(editor.features.migration, "needsMigration").mockReturnValue(true)
    vi.spyOn(editor.features.migration, "migrate").mockImplementation(() => new Promise<string>(resolve => { release = resolve }))
    const inserting = type === "insert" ? editor.features.manipulation.actions.insert({type, html: "<p>Inserted</p>"})
      : editor.features.manipulation.actions.insertRibbonDrop({type, html: "<p>Inserted</p>", position: {anchor, layout: "document"}})
    editor.features.manipulation.disable()
    if(reenable) editor.features.manipulation.enable()
    release("<p>Inserted</p>")
    await inserting
    expect(document.body.textContent).toBe("Keep")
  })
})

describe("insertable element placement and previews", () => {
  const hover = (hovered = true) => editor.features.manipulation.actions.hoverInsertion({type: "hoverInsertion", hovered})
  const insert = (html: string) => editor.features.manipulation.actions.insert({type: "insert", html})

  it.each(["toggle", "content"] as const)("deletes a selected popup %s as one undoable unit", part => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note">Toggle</button><span id="note" popover>Content</span></span> after</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    const deleted = editor.features.manipulation.actions.deletePopupPart({type: "deletePopupPart", path: [0, 1, part === "toggle" ? 0 : 1]})
    expect(deleted).toBe(true)
    expect(document.querySelector(".ww-popup")).toBeNull()
    expect(document.querySelector("p")!.textContent).toBe(part === "content" ? "Before Toggle after" : "Before  after")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
  })

  it.each(["toggle", "content"] as const)("preserves unrelated authored popup siblings when deleting its %s", part => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button><!--keep--><span id="note" popover>Content</span><em>Other</em></span></p>'
    const wrapper = document.querySelector(".ww-popup")!
    editor.features.manipulation.actions.deletePopupPart({type: "deletePopupPart", path: [0, 0, part === "toggle" ? 0 : 2]})
    expect(wrapper.isConnected).toBe(part === "toggle")
    expect(document.querySelector("button, [popover]")).toBeNull()
    expect(document.querySelector("p")?.textContent).toBe(part === "content" ? "ToggleOther" : "Other")
    const host = part === "content" ? document.querySelector("p")! : wrapper
    expect(host.childNodes[part === "content" ? 1 : 0].nodeType).toBe(Node.COMMENT_NODE)
    expect(document.querySelector("em")?.textContent).toBe("Other")
  })

  it("keeps the toggle's marked text when deleting Popup Content", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note"><b>Bold</b> text</button><span id="note" popover><p>Content</p></span></span> after</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    expect(editor.features.manipulation.actions.deletePopupPart({type: "deletePopupPart", path: [0, 1, 1]})).toBe(true)
    expect(editor.toHTML(true)).toBe('<p>Before <b>Bold</b> text after</p>')
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
  })

  it.each([["before", "direct"], ["after", "direct"], ["before", "nested"], ["after", "nested"]] as const)("inserts typed text %s a popup-only paragraph boundary (%s) and supports undo", (side, structure) => {
    const popup = '<span class="ww-popup"><button type="button" popovertarget="note">Toggle</button><span id="note" popover="auto">Content</span></span>'
    document.body.innerHTML = `<p>${structure === "nested" ? `<em>${popup}</em>` : popup}</p>`
    const paragraph = document.querySelector("p")!, outer = paragraph.firstElementChild!, button = outer.querySelector("button")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    $.move(paragraph, side === "before" ? 0 : paragraph.childNodes.length)
    const event = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(button.textContent).toBe("Toggle")
    expect(side === "before" ? outer.previousSibling?.textContent : outer.nextSibling?.textContent).toBe("X")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
  })

  it.each(["before", "after"] as const)("types %s a popup beside ordinary paragraph text", side => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note">Toggle</button><span id="note" popover>Popup content</span></span> after</p>'
    const paragraph = document.querySelector("p")!, wrapper = paragraph.querySelector(".ww-popup")!, toggle = wrapper.querySelector("button")!
    const text = side === "before" ? paragraph.firstChild! : paragraph.lastChild!
    $.move(text, side === "before" ? text.textContent!.length : 0)
    const event = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(wrapper.childNodes).toHaveLength(2)
    expect(toggle.textContent).toBe("Toggle")
    expect(paragraph.textContent).toBe(side === "before" ? "Before XTogglePopup content after" : "Before TogglePopup contentX after")
  })

  it("joins popup content paragraphs backward from their gap and supports undo", () => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>First</p><p>Second</p></div>'
    const content = document.querySelector<HTMLElement>("[popover]")!, first = content.firstElementChild!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    $.selectGap(first)
    editor.features.manipulation.delete("backward")
    expect(content.querySelectorAll("p")).toHaveLength(1)
    expect(content.querySelector("p")?.textContent).toBe("FirstSecond")
    expect(document.querySelector("button")?.textContent).toBe("Toggle")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
  })

  it("inserts a paragraph at a gap within popup content", () => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>First</p><p>Second</p></div>'
    const content = document.querySelector<HTMLElement>("[popover]")!
    $.selectGap(content.firstElementChild!)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    expect(Array.from(content.children).map(element => element.textContent)).toEqual(["First", "", "Second"])
    expect(Array.from(content.children).map(element => element.localName)).toEqual(["p", "p", "p"])
    expect(document.querySelector("button")?.textContent).toBe("Toggle")
  })

  it.each(["toggle", "content"] as const)("styles the active popup %s inside a table, from text and element selections", part => {
    document.body.innerHTML = '<table><tbody><tr><td><p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div></td></tr></tbody></table>'
    const target = document.querySelector(part === "toggle" ? ".ww-popup button" : ".ww-popup-content")!
    const text = part === "toggle" ? target.firstChild! : target.querySelector("p")!.firstChild!
    for(const elementSelected of [false, true]) {
      elementSelected ? $.selectElement(target) : $.move(text, 2)
      expect(editor.features.manipulation.styleTarget).toBe(target)
      expect(editor.features.manipulation.topLevelStyleTarget).toBe(target)
      expect(editor.features.manipulation.getStyleState().target?.popupRole).toBe(part)
      editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": elementSelected ? "pink" : "gold"}})
      expect((target as HTMLElement).style.backgroundColor).toBe(elementSelected ? "pink" : "gold")
      expect(document.querySelector("td")?.getAttribute("style")).toBeNull()
    }
  })

  it("targets a popup content nested in its wrapper without styling the wrapper", () => {
    document.body.innerHTML = '<div class="ww-popup"><button popovertarget="note">Toggle</button><div id="note" popover="auto"><p>Content</p></div></div>'
    const wrapper = document.querySelector(".ww-popup")!, content = document.querySelector<HTMLElement>("[popover]")!
    $.move(content.querySelector("p")!.firstChild!, 2)
    expect(editor.features.manipulation.topLevelStyleTarget).toBe(content)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"border-color": "red"}})
    expect(content.style.borderColor).toBe("red")
    expect(wrapper).not.toHaveAttribute("style")
  })

  it("treats the trailing popup content position in a table as a gap and inserts a paragraph", () => {
    document.body.innerHTML = '<table><tbody><tr><td><p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Last</p></div></td></tr></tbody></table>'
    const content = document.querySelector<HTMLElement>("[popover]")!
    $.selectGap(content.firstElementChild!)
    expect($.isGapSelection).toBe(true)
    editor.features.selection.processSelection()
    expect(hasPresentationState(content.firstElementChild, "gap-after-selected")).toBe(true)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    expect(Array.from(content.children).map(element => element.localName)).toEqual(["p", "p"])
    expect(Array.from(content.children).map(element => element.textContent)).toEqual(["Last", ""])
    expect(document.querySelector("button")?.textContent).toBe("Toggle")
  })

  it.each(["", "<br>", "<b></b>"])("keeps the sole empty popup paragraph on Backspace (%s)", children => {
    document.body.innerHTML = `<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><!--keep--><p>${children}</p></div>`
    const content = document.querySelector<HTMLElement>("[popover]")!, paragraph = content.querySelector("p")!
    $.move(paragraph, 0)
    editor.features.selection.processSelection()
    const before = editor.toHTML(true)
    const event = new KeyboardEvent("keydown", {key: "Backspace", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(editor.toHTML(true)).toBe(before)
    expect(paragraph.isConnected).toBe(true)
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect($.isGapSelection).toBe(false)
  })

  it.each([["backward", "a"], ["backward", "ab"], ["forward", "a"], ["forward", "ab"]] as const)(
    "keeps deletion of %s neighboring popup text outside the toggle (%s)", (direction, text) => {
      const popup = '<span class="ww-popup"><button popovertarget="note">Toggle</button></span>'
      document.body.innerHTML = `<p>${direction === "backward" ? text : ""}${popup}${direction === "forward" ? text : ""}</p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>`
      const paragraph = document.querySelector("p")!, wrapper = paragraph.querySelector(".ww-popup")!
      const neighbor = direction === "backward" ? paragraph.firstChild! : paragraph.lastChild!
      $.move(neighbor, direction === "backward" ? text.length : 0)
      vi.spyOn($, "extendBy").mockImplementation(() => $.extend(neighbor, direction === "backward" ? text.length - 1 : 1))
      editor.features.manipulation.delete(direction)
      expect(wrapper.isConnected).toBe(true)
      expect(paragraph.textContent).toBe(direction === "backward" ? `${text.slice(0, -1)}Toggle` : `Toggle${text.slice(1)}`)
      const remaining = direction === "backward" ? wrapper.previousSibling : wrapper.nextSibling
      if(text.length === 1) {
        expect($.anchor).toBe(paragraph)
        expect($.anchorOffset).toBe(direction === "backward" ? 0 : 1)
      }
      else {
        expect($.anchor).toBe(remaining)
        expect($.anchorOffset).toBe(direction === "backward" ? 1 : 0)
      }
      expect(editor.toHTML(true)).not.toContain("◆")
    },
  )

  it("moves a wrapper caret into toggle text before native typing", () => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button><span id="note" popover>Content</span></span></p>'
    const wrapper = document.querySelector('.ww-popup')!, toggle = wrapper.querySelector('button')!
    $.move(wrapper, 0)
    const event = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect($.anchor).toBe(toggle.firstChild)
    expect($.anchorOffset).toBe(0)
    expect(wrapper.childNodes).toHaveLength(2)
  })

  it("inserts independent native popups and preserves their markup through undo and redo", () => {
    document.body.innerHTML = '<p>first second</p>'
    const text = document.querySelector('p')!.firstChild!
    $.selectRange(text, 0, text, 5)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.mark.actions.insertPopup({type: "insertPopup"})
    const popup = document.querySelector<HTMLElement>("[popover]")!
    const button = document.querySelector<HTMLButtonElement>("button[popovertarget]")!
    expect(popup.getAttribute("popover")).toBe("auto")
    expect(button.getAttribute("popovertarget")).toBe(popup.id)
    expect(popup.querySelector(":scope > p")?.textContent).toBe("")
    expect(button.textContent).toBe("first")
    editor.doc.syncFromDOM()
    const html = editor.toHTML(true)
    expect(html).not.toContain("◆")
    expect(html).not.toContain("Popup content")
    editor.doc.undo()
    expect(document.querySelector("[popover]")).toBeNull()
    editor.doc.redo()
    expect(new DOMParser().parseFromString(editor.toHTML(true), "text/html").body
      .isEqualNode(new DOMParser().parseFromString(html, "text/html").body)).toBe(true)
    const remainder = document.querySelector('p')!.lastChild!
    $.selectRange(remainder, 1, remainder, 7)
    editor.features.mark.actions.insertPopup({type: "insertPopup"})
    const ids = Array.from(document.querySelectorAll<HTMLElement>("[popover]"), element => element.id)
    expect(new Set(ids).size).toBe(2)
  })

  it("deletes a linked popup content while keeping the toggle text", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="note"><b>Toggle</b></button></span> after</p><div class="ww-popup-content" id="note" role="dialog" popover="auto"><p>Content</p></div>'
    const content = document.querySelector(".ww-popup-content")!
    editor.features.selection.selectElement(content)
    editor.features.manipulation.delete()
    expect(document.querySelector(".ww-popup-content, .ww-popup")).toBeNull()
    expect(document.querySelector("p")?.innerHTML).toBe("Before <b>Toggle</b> after")
  })

  it("unwraps links pasted into a Popup toggle while preserving their text formatting", () => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Before after</button></span></p><div class="ww-popup-content" id="note" popover><p>Content</p></div>'
    const toggle = document.querySelector(".ww-popup button")!
    $.move(toggle.firstChild!, 7)
    editor.features.manipulation.insertHTML('<a href="https://example.test"><em>linked</em></a>')

    expect(toggle.querySelector("a")).toBeNull()
    expect(toggle.querySelector("em")?.textContent).toBe("linked")
    expect(toggle.textContent).toBe("Before linkedafter")

    const content = document.querySelector(".ww-popup-content p")!
    $.move(content, 0)
    editor.features.manipulation.insertHTML('<a href="https://example.test">content link</a>')
    expect(content.querySelector("a")?.textContent).toBe("content link")
  })

  it("rejects Popup markup inserted into Popup Content while allowing ordinary content", () => {
    document.body.innerHTML = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>Inside</p></div>'
    const content = document.querySelector(".ww-popup-content p")!
    $.move(content.firstChild!, 3)
    const original = editor.toHTML(true)
    editor.features.manipulation.insertHTML('<span class="ww-popup"><button popovertarget="nested">Nested</button></span><div class="ww-popup-content" id="nested" popover><p>Nested content</p></div>')
    expect(editor.toHTML(true)).toBe(original)

    const nested = document.createElement("span")
    nested.className = "ww-popup"
    nested.append(document.createElement("button"))
    editor.features.manipulation.insert(nested)
    expect(editor.toHTML(true)).toBe(original)

    editor.features.manipulation.insertHTML("<em>ordinary</em>")
    expect(content.querySelector("em")?.textContent).toBe("ordinary")
    expect(document.querySelectorAll(".ww-popup")).toHaveLength(1)
  })

  it("assigns a fresh target to an unambiguous pasted popup copy", () => {
    document.body.innerHTML = '<p>Text</p>'
    const text = document.querySelector('p')!.firstChild!
    $.selectRange(text, 0, text, 4)
    editor.features.mark.actions.insertPopup({type: "insertPopup"})
    const original = document.querySelector<HTMLElement>("[popover]")!
    const wrapper = document.querySelector(".ww-popup")!
    const data = new DataTransfer()
    const fragment = document.createDocumentFragment()
    fragment.append(wrapper.cloneNode(true))
    data.setData("text/html", editor.serializeClipboardFragment(fragment).clipboardHTML)
    const after = document.createElement("p")
    after.textContent = "After"
    document.body.append(after)
    $.move(after.firstChild!, 5)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    const popups = Array.from(document.querySelectorAll<HTMLElement>("[popover]"))
    expect(popups).toHaveLength(2)
    expect(popups[1].id).not.toBe(original.id)
    expect(document.querySelectorAll(`[popovertarget="${popups[1].id}"]`)).toHaveLength(1)
  })

  it("copies, cuts, and pastes an inline popup with its content", () => {
    document.body.innerHTML = '<p>Before <span class="ww-popup"><button popovertarget="popup-00000000-0000-4000-8000-000000000001">Toggle</button></span> after</p><div class="ww-popup-content" id="popup-00000000-0000-4000-8000-000000000001" role="dialog" popover="auto"><p>Bubble text</p></div>'
    const wrapper = document.querySelector(".ww-popup")!
    $.selectElement(wrapper)
    const copied = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: copied, bubbles: true, cancelable: true}))
    expect(copied.getData("text/html")).toContain("Bubble text")
    expect(copied.getData("text/html")).toContain("ww-popup")

    const cut = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("cut", {clipboardData: cut, bubbles: true, cancelable: true}))
    expect(cut.getData("text/html")).toContain("Bubble text")
    expect(document.querySelector(".ww-popup")).toBeNull()
    editor.features.dialog.ensurePopupContent()
    expect(document.querySelector(".ww-popup-content")).toBeNull()

    const after = document.querySelector("p")!.lastChild!
    $.move(after, 0)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: cut, bubbles: true, cancelable: true}))
    expect(document.querySelector("p")?.textContent).toBe("Before Toggle after")
    const pasted = document.querySelector(".ww-popup button[popovertarget]")!
    const content = document.getElementById(pasted.getAttribute("popovertarget")!)
    expect(content?.textContent).toBe("Bubble text")
  })

  it("pastes a copied popup into a table cell without moving its dialog outside the cell", () => {
    document.body.innerHTML = '<table><tbody><tr><td><p><span class="ww-popup"><button popovertarget="popup-00000000-0000-4000-8000-000000000003">Toggle</button></span> after</p><div class="ww-popup-content" id="popup-00000000-0000-4000-8000-000000000003" popover><p>Bubble text</p></div></td><td><p>Other</p></td></tr></tbody></table>'
    const cell = document.querySelector("td")!, original = cell.querySelector(".ww-popup")!
    $.selectElement(original)
    const data = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true}))
    $.move(document.querySelector("td p")!.lastChild!, 0)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    const toggles = Array.from(cell.querySelectorAll(".ww-popup button[popovertarget]"))
    expect(toggles).toHaveLength(2)
    expect(cell.contains(original)).toBe(true)
    expect(cell.textContent).toContain("after")
    const ids = toggles.map(toggle => toggle.getAttribute("popovertarget")!)
    expect(new Set(ids).size).toBe(2)
    for(const id of ids) {
      const content = document.getElementById(id)
      expect(content?.textContent).toBe("Bubble text")
      expect(content?.closest("td")).toBe(cell)
    }
  })

  it.each(["td", "th"])("inserts a ribbon image after the current paragraph in %s and supports undo", tag => {
    document.body.innerHTML = `<table><tbody><tr><${tag} id="target"><p>First<br><em>Second</em></p><!--keep--><p>Last</p></${tag}><td>Keep</td></tr></tbody></table>`
    const cell = document.querySelector(`#target`)!
    const paragraph = cell.querySelector("p")!
    $.move(paragraph.querySelector("em")!.firstChild!, 2)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "picture"})
    expect(Array.from(cell.children).map(child => child.localName)).toEqual(["p", "picture", "p"])
    expect(cell.firstElementChild).toBe(paragraph)
    expect(paragraph.innerHTML).toBe("First<br><em>Second</em>")
    expect(cell.textContent).toBe("FirstSecondLast")
    expect(cell.childNodes[2].nodeType).toBe(Node.COMMENT_NODE)
    expect(document.querySelectorAll("td, th")[1].textContent).toBe("Keep")
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    editor.doc.undo(); expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo(); expect(editor.toHTML(true)).toBe(after)
  })

  it("inserts at a live cell caret between native soft breaks", () => {
    document.body.innerHTML = '<table><tbody><tr><td>A<br><br></td><td>Keep</td></tr></tbody></table>'
    const cell = document.querySelector("td")!
    $.move(cell, 2)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "picture"})
    expect(Array.from(cell.childNodes).map(child => child.nodeName)).toEqual(["#text", "BR", "PICTURE", "BR"])
    expect(cell.textContent).toBe("A")
  })

  it("inserts a single HTML element into a populated cell and guards multiple elements", () => {
    document.body.innerHTML = '<table><tbody><tr><td><p>One</p><p>Two</p></td></tr></tbody></table>'
    const cell = document.querySelector("td")!
    $.move(cell.firstElementChild!.firstChild!, 1)
    insert('<video></video>')
    expect(Array.from(cell.children).map(child => child.localName)).toEqual(["p", "video", "p"])
    $.move(cell.firstElementChild!.firstChild!, 1)
    insert('<video></video><aside>Two</aside>')
    expect(Array.from(cell.children).map(child => child.localName)).toEqual(["p", "video", "p"])
  })

  it.each(["media", "whole cell"] as const)("replaces an explicit %s selection in a cell", target => {
    document.body.innerHTML = '<table><tbody><tr><td><p>Keep</p><video controls></video><!--keep--></td><td>Neighbor</td></tr></tbody></table>'
    const cell = document.querySelector("td")!
    if(target === "media") $.selectElement(cell.querySelector("video")!)
    else editor.features.table.selectCells(cell)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "picture"})
    expect(cell.querySelector("picture")).not.toBeNull()
    expect(cell.querySelector("video")).toBeNull()
    expect(cell.textContent).toBe(target === "media" ? "Keep" : "")
    expect(cell.lastChild?.nodeType).toBe(Node.COMMENT_NODE)
    expect(editor.features.table.hasCellSelection).toBe(false)
  })

  it.each(['class="ww-float-left"', 'style="float: right"', 'class="responsive"', 'class="hidden-float" style="float: left"'])('inherits full width past a float (%s)', float => {
    document.body.innerHTML = `<style>.responsive { float: left } .hidden-float { float: none !important }</style><p class="ww-full-width" style="--ww-full-width-size: 900px">Before</p><aside class="ww-float-right">Other float</aside><aside ${float}>Float</aside><p><br></p>`
    const paragraph = document.body.lastElementChild!
    $.move(paragraph)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "table"})
    const table = document.querySelector("table")!
    expect(table).toHaveClass("ww-full-width")
    expect(table.style.getPropertyValue("--ww-full-width-size")).toBe("900px")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(document.querySelector("table")).toHaveClass("ww-full-width")
    expect(document.querySelector("table")!.style.getPropertyValue("--ww-full-width-size")).toBe("900px")
  })

  it("uses the nearest non-floated sibling and preserves explicit inserted layout", () => {
    document.body.innerHTML = '<p class="ww-full-width">Wide</p><p>Normal</p><blockquote class="ww-float-right">Float</blockquote><p><br></p>'
    $.move(document.body.lastElementChild!)
    insert('<blockquote id="inserted" class="ww-full-width" style="--ww-full-width-size: 700px">New</blockquote>')
    const section = document.querySelector<HTMLQuoteElement>("#inserted")!
    expect(section).toHaveClass("ww-full-width")
    expect(section.style.getPropertyValue("--ww-full-width-size")).toBe("700px")
    $.move(document.body, document.body.childNodes.length)
    insert('<video></video>')
    expect(document.querySelector("video")).toHaveClass("ww-full-width")
  })

  it("does not inherit width from an earlier wide block past a normal block", () => {
    document.body.innerHTML = '<p class="ww-full-width">Wide</p><p>Normal</p><blockquote class="ww-float-right">Float</blockquote><p><br></p>'
    $.move(document.body.lastElementChild!)
    insert('<blockquote id="inserted">New</blockquote>')
    expect(document.querySelector("#inserted")).not.toHaveClass("ww-full-width")
  })

  it.each(["p", "table", "blockquote", "custom-widget"])("previews the caret and inserts %s in the content column", tag => {
    document.body.innerHTML = '<p>ab<b>cd</b></p><p>Neighbor</p>'
    const paragraph = document.querySelector("p")!, neighbor = paragraph.nextElementSibling!
    const neighborHTML = neighbor.outerHTML
    $.move(paragraph.querySelector("b")!.firstChild!, 1)
    hover()
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(true)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("preview")
    insert(`<${tag}></${tag}>`)
    const inserted = paragraph.nextElementSibling as HTMLElement
    expect(inserted.localName).toBe(tag)
    expect(inserted.style.float).toBe("")
    expect(paragraph.textContent).toBe("abc")
    expect(inserted.nextElementSibling?.textContent).toBe("d")
    expect(cloneWithoutEditorMarkers(neighbor, true).outerHTML).toBe(neighborHTML)
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(false)
  })

  it.each(["", " ", "<br>", "<b><em></em></b>"])("replaces an empty paragraph on command insertion: %s", html => {
    document.body.innerHTML = `<blockquote><p>Before</p><!--keep--><p>${html}</p><p>After</p></blockquote>`
    const section = document.querySelector("blockquote")!, paragraph = section.children[1]
    const before = section.firstChild!, comment = before.nextSibling!, after = section.lastChild!
    $.move(paragraph.firstChild instanceof Text ? paragraph.firstChild : paragraph)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    hover()
    expect(editor.appendix.querySelector("#◆insertion-preview")).not.toBeNull()
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "table"})
    const table = section.querySelector("table")!
    expect(paragraph.isConnected).toBe(false)
    expect(Array.from(section.childNodes)).toEqual([before, comment, table, after])
    expect(table.style.float).toBe("")
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
    editor.doc.syncFromDOM()
    const replaced = editor.toHTML(true)
    expect(replaced).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(replaced)
  })

  it("replaces an empty paragraph with a widget snippet and captures the widget", () => {
    editor.schema.extendWidgets([{tagName: "replacement-widget", editingConfig: {}}])
    document.body.innerHTML = '<p><b><br></b></p><p>Keep</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.querySelector("b")!)
    insert('<replacement-widget></replacement-widget>')
    const widget = document.querySelector<HTMLElement>("replacement-widget")!
    expect(paragraph.isConnected).toBe(false)
    expect(widget.style.float).toBe("")
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(document.body.children).toHaveLength(2)
  })

  it("replaces an empty paragraph through the node insertion API", () => {
    document.body.innerHTML = '<p><br></p><p>Keep</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph)
    const video = document.createElement("video")
    video.controls = true
    editor.features.manipulation.insert(video)
    expect(paragraph.isConnected).toBe(false)
    expect(document.body.firstElementChild).toBe(video)
    expect(video.style.float).toBe("")
    expect(document.body.children).toHaveLength(2)
  })

  it.each(['<img>', '<custom-widget></custom-widget>', '<!--keep-->'])("does not preview replacement of a paragraph containing non-text content: %s", html => {
    document.body.innerHTML = `<p>${html}</p>`
    const paragraph = document.querySelector("p")!, child = paragraph.firstChild!
    $.move(paragraph)
    hover()
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
    expect(paragraph.isConnected).toBe(true)
    expect(child.parentNode).toBe(paragraph)
  })

  it("keeps comments around a content-column snippet", () => {
    document.body.innerHTML = '<p>Text</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 1)
    insert('<!--before-->\n<blockquote title="Keep">Snippet</blockquote><!--after-->')
    const aside = document.querySelector("blockquote")!
    expect(aside.style.float).toBe("")
    expect(aside.getAttribute("title")).toBe("Keep")
    expect(editor.toHTML(true)).toContain("<!--before-->")
    expect(editor.toHTML(true)).toContain("<!--after-->")
    expect(document.body.textContent).toContain("Snippet")
  })

  it.each(["picture", "video", "iframe", "table", "blockquote", "custom-widget"])("inserts ribbon %s at a text caret without floating", tag => {
    if(tag === "custom-widget") editor.schema.extendWidgets([{tagName: tag, editingConfig: {}}])
    document.body.innerHTML = '<p>Before after</p>'
    $.move(document.querySelector("p")!.firstChild!, 7)
    if(tag === "custom-widget") insert('<custom-widget></custom-widget>')
    else editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    const inserted = document.querySelector<HTMLElement>(tag)!
    expect(inserted).not.toBeNull()
    expect(inserted.style.float).toBe("")
    expect(inserted.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(document.body.textContent).toContain("Before ")
    expect(document.body.textContent).toContain("after")
  })

  it("inserts ribbon media outside a float containing the text caret", () => {
    document.body.innerHTML = '<blockquote style="float:left"><p>Floating text</p></blockquote><p>Keep</p>'
    const floated = document.querySelector("blockquote")!, paragraph = floated.querySelector("p")!
    $.move(paragraph.firstChild!, 3)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "video"})
    const video = document.querySelector("video")!
    expect(video.parentElement).toBe(document.body)
    expect(video.previousElementSibling).toBe(floated)
    expect(video.style.float).toBe("")
    expect(floated.textContent).toBe("Floating text")
  })

  it("uses content-column placement for strict insertion commands", () => {
    document.body.innerHTML = '<p>Text</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 1)
    editor.features.manipulation.actions.insert({type: "insert", html: "<blockquote>New</blockquote>", strict: true})
    expect((paragraph.nextElementSibling as HTMLElement).style.float).toBe("")
    expect(paragraph.textContent).toBe("T")
    expect(document.body.textContent).toBe("TNewext")
  })

  it.each(["caret", "gap", "replace", "capture"])("synchronizes and undoes %s insertion without preview artifacts", mode => {
    document.body.innerHTML = '<p>Text</p><hr><p>After</p>'
    const paragraph = document.querySelector("p")!, divider = document.querySelector("hr")!
    if(mode === "caret") $.move(paragraph.firstChild!, 1)
    else if(mode === "gap") $.move(document.body, 1)
    else if(mode === "capture") editor.features.selection.captureElement(divider)
    else $.selectElement(divider)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    hover()
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "table"})
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).toContain("<table")
    expect(after).not.toContain("◆")
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("preview")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it("highlights the gap caret and inserts at a nested gap without float spacing", () => {
    document.body.innerHTML = '<blockquote><p>Before</p><!--keep--><hr></blockquote>'
    const section = document.querySelector("blockquote")!, before = section.firstChild!, comment = before.nextSibling!, after = section.lastChild!
    $.move(section, 2)
    editor.features.selection.processSelection()
    hover()
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(true)
    expect(editor.features.selection.gapCaret).not.toBeNull()
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    insert('<blockquote title="Inserted">Content</blockquote>')
    const inserted = section.querySelector("blockquote")!
    expect(Array.from(section.childNodes)).toEqual([before, comment, inserted, after])
    expect(inserted.style.float).toBe("")
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(false)
  })

  it.each(["left", "right"] as const)("keeps a %s float's lane, manual size, and document position when replacing it", side => {
    document.body.innerHTML = '<blockquote><p>Before</p><!--keep--><picture style="width:180px;max-width:150px!important"><img alt="Old"></picture><p>After</p></blockquote>'
    const parent = document.querySelector("blockquote")!, target = document.querySelector("picture")!
    editor.features.manipulation.setFloat(target, side)
    const size = target.style.getPropertyValue("--ww-float-size"), maximum = target.style.maxWidth
    const before = Array.from(parent.childNodes), neighbor = target.nextSibling!
    $.selectElement(target)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    editor.features.manipulation.actions.insertElement({type:"insertElement", tag:"video"})
    const replacement = parent.querySelector("video")!
    expect(Array.from(parent.childNodes)).toEqual(before.map(node => node === target ? replacement : node))
    expect(replacement.nextSibling).toBe(neighbor)
    expectClassFloat(replacement, side)
    expect(replacement.style.getPropertyValue("--ww-float-size")).toBe(size)
    expect(replacement.style.maxWidth).toBe(maximum)
    expect(replacement.style.getPropertyPriority("max-width")).toBe("important")
    expect($.selectedElement).toBe(replacement)
    editor.doc.syncFromDOM()
    const replaced = editor.toHTML(true)
    expect(replaced).not.toContain("◆")
    editor.doc.undo(); expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); expect(editor.toHTML(true)).toContain(`<video controls="" style="${replacement.getAttribute("style")}" class="ww-float-${side}"></video>`)
  })

  it.each([
    {capture: false, float: "none"}, {capture: true, float: "none"},
    {capture: false, float: "right"}, {capture: true, float: "right"},
  ])("keeps an authored float on replacement with responsive float $float (capture: $capture)", ({capture, float}) => {
    document.body.innerHTML = '<p>Before</p><picture style="float:left"><img alt="Old"></picture><p>After</p>'
    const target = document.querySelector("picture")!
    const computed = getComputedStyle.bind(globalThis)
    vi.spyOn(globalThis, "getComputedStyle").mockImplementation((node, pseudo) => node === target
      ? new Proxy(computed(node, pseudo), {get: (style, key) => {
        const value = key === "float" ? float : Reflect.get(style, key)
        return typeof value === "function" ? value.bind(style) : value
      }}) : computed(node, pseudo))
    if(capture) editor.features.selection.captureElement(target)
    else $.selectElement(target)
    insert('<!--before--><video controls></video><!--after-->')
    const replacement = document.querySelector("video")!
    expect(replacement).toHaveClass("ww-float-left")
    expect(document.body.children[1]).toBe(replacement)
    expect(replacement.previousSibling?.nodeType).toBe(Node.COMMENT_NODE)
    expect(replacement.nextSibling?.nodeType).toBe(Node.COMMENT_NODE)
    expect(document.querySelector("picture")).toBeNull()
  })

  it.each([false, true])("previews and replaces a selected host including its floated descendants (capture: %s)", capture => {
    document.body.innerHTML = '<p>Before</p><custom-widget title="Keep"><span style="float: left">Child</span></custom-widget><p>After</p>'
    const target = document.querySelector("custom-widget")!, before = target.previousSibling!, after = target.nextSibling!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 90, 60))
    if(capture) editor.features.selection.captureElement(target)
    else $.selectElement(target)
    hover()
    const overlay = editor.appendix.querySelector<HTMLElement>("#◆insertion-preview")!
    expect(overlay.style.left).toBe("")
    expect(overlay.style.width).toBe("")
    expect(overlay.style.height).toBe("")
    expect(overlay.getAttribute("part")).toContain("anchor-control-")
    expect(editor.toHTML(true)).not.toContain("preview")
    insert('<blockquote title="Replacement"><p>New</p></blockquote>')
    expect(target.isConnected).toBe(false)
    const replacement = document.querySelector("blockquote")!
    expect(Array.from(document.body.childNodes)).toEqual([before, replacement, after])
    expect(replacement.style.float).toBe("")
    expect(document.querySelector("span")).toBeNull()
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
  })

  it.each(["picture", "svg"])("replaces a selected paragraph with a fresh %s element", tag => {
    document.body.innerHTML = '<p>Replace<span style="float: left">Floated child</span></p><p>After</p>'
    const target = document.querySelector("p")!, neighbor = target.nextElementSibling!
    $.selectElement(target)
    hover()
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    expect(target.isConnected).toBe(false)
    expect(document.body.firstElementChild!.localName).toBe(tag)
    expect(document.body.lastElementChild).toBe(neighbor)
    expect(document.body.textContent).toBe("After")
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
  })

  it.each(["p", "h1", "ul", "ol", "details", "table", "blockquote"])("converts a selected paragraph to %s while retaining its positioned subtree", tag => {
    document.body.innerHTML = '<p>Replace<span style="float: left">Floated child</span></p><p>After</p>'
    const target = document.querySelector("p")!, neighbor = target.nextElementSibling!, floating = target.querySelector("span")!
    $.selectElement(target)
    hover()
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    expect(document.body.firstElementChild!.localName).toBe(tag)
    expect(document.body.firstElementChild!.contains(floating)).toBe(true)
    expect(document.body.lastElementChild).toBe(neighbor)
    expect(document.body.textContent).toBe("ReplaceFloated childAfter")
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
  })

  it("replaces the whole selected host with a snippet containing comments and multiple roots", () => {
    document.body.innerHTML = '<p>Replace<span style="float: left">Floated child</span></p><p>After</p>'
    const target = document.querySelector("p")!, neighbor = target.nextElementSibling!
    $.selectElement(target)
    hover()
    insert('<!--before--><h2>Heading</h2><p>Snippet</p><!--after-->')
    expect(target.isConnected).toBe(false)
    expect(document.body.lastElementChild).toBe(neighbor)
    expect(document.body.textContent).toBe("HeadingSnippetAfter")
    expect(document.body.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(document.body.firstChild!.textContent).toBe("before")
    expect(neighbor.previousSibling!.nodeType).toBe(Node.COMMENT_NODE)
    expect(neighbor.previousSibling!.textContent).toBe("after")
    expect(document.querySelector("span")).toBeNull()
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
  })

  it("updates preview mode on selection changes and cleans up on hover exit and disable", () => {
    document.body.innerHTML = '<p>Text</p><hr><p>After</p>'
    const paragraph = document.querySelector("p")!, divider = document.querySelector("hr")!
    $.move(paragraph.firstChild!, 1)
    hover()
    $.selectElement(divider)
    document.dispatchEvent(new Event("selectionchange"))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.appendix.querySelector("#◆insertion-preview")).not.toBeNull()
    $.move(document.body, 1)
    document.dispatchEvent(new Event("selectionchange"))
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(true)
    expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull()
    hover(false)
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(false)
    hover()
    editor.features.manipulation.disable()
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
  })

  it("follows the live selection after the hovered element is removed", async () => {
    document.body.innerHTML = '<p>Before</p><hr><p>After</p>'
    const divider = document.querySelector("hr")!
    editor.features.selection.captureElement(divider)
    hover()
    divider.remove()
    $.move(document.body, 1)
    await vi.waitFor(() => expect(editor.appendix.querySelector("#◆insertion-preview")).toBeNull())
    hover(false)
    expect(hasPresentationState(document.body, "insertion-gap-preview")).toBe(false)
  })
})

describe("deleting the selected document", () => {
  it.each(["Delete", "Backspace", "beforeinput"])("removes floated descendants with %s and supports undo and redo", input => {
    document.body.innerHTML = '<p>before<span style="float: left">nested</span></p><!--keep--><custom-widget style="float: right">widget</custom-widget><blockquote style="float: left"><p>floating</p></blockquote><p>after</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    expect(document.querySelector("blockquote")).toHaveStyle({float: "left"})
    $.selectElement(document.body)
    const event = input === "beforeinput" ? new InputEvent("beforeinput", {inputType: "deleteContentForward", bubbles: true, cancelable: true})
      : new KeyboardEvent("keydown", {key: input, bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.body.querySelector("span, custom-widget, blockquote")).toBeNull()
    expect(document.body.textContent).toBe("")
    editor.doc.syncFromDOM()
    const deleted = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(deleted)
  })

  it("deletes floats after selecting all with Cmd+A", () => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel")
    document.body.innerHTML = '<p>before</p><blockquote style="float: right"><p>floating</p></blockquote><p>after</p>'
    $.move(document.querySelector("p")!.firstChild!, 1)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "a", metaKey: true, bubbles: true, cancelable: true}))
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Delete", bubbles: true, cancelable: true}))
    expect(document.querySelector("blockquote")).toBeNull()
    expect(document.body.textContent).toBe("")
  })
})

describe("line breaks inside floated text blocks", () => {
  it.each(["left", "right"])("keeps %s floats intact on Enter and native paragraph input", side => {
    for(const tag of ["p", "h1", "blockquote", "ul", "details"]) {
      for(const input of ["key", "beforeinput"]) {
        document.body.innerHTML = `<${tag} style="float: ${side}">${tag === "blockquote" ? "<p>a<b>bc</b></p>"
          : tag === "ul" ? "<li>a<b>bc</b></li>" : tag === "details" ? "<summary>a<b>bc</b></summary><p>Body</p>"
          : "a<b>bc</b>"}</${tag}><p>Neighbor</p>`
        const root = document.body.firstElementChild!, neighbor = root.nextElementSibling!
        const style = root.getAttribute("style"), neighborHTML = neighbor.outerHTML
        const text = root.querySelector("b")!.firstChild!
        $.move(text, 1)
        const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
          : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
        text.parentElement!.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        expect(root.querySelector("b")!.innerHTML).toBe("b<br>c")
        expect(Array.from(document.body.children)).toEqual([root, neighbor])
        expect(root.getAttribute("style")).toBe(style)
        expect(neighbor.outerHTML).toBe(neighborHTML)
        expect(root.contains($.anchor)).toBe(true)
      }
    }
  })

  it("uses live stylesheet floats and resumes paragraph splitting when the float is removed", () => {
    const style = document.createElement("style")
    style.textContent = ".floated { float: left }"
    document.head.append(style)
    try {
      document.body.innerHTML = '<p class="floated">abcd</p>'
      const paragraph = document.querySelector("p")!
      $.selectRange(paragraph.firstChild!, 1, paragraph.firstChild!, 3)
      paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
      expect(paragraph.innerHTML).toBe("a<br>d")
      paragraph.classList.remove("floated")
      $.move(paragraph.lastChild!, 1)
      paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
      expect(document.querySelectorAll("p")).toHaveLength(2)
    }
    finally { style.remove() }
  })

  it("inserts a break into an empty float", () => {
    document.body.innerHTML = '<p style="float: right"></p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph)
    paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    expect(cloneWithoutEditorMarkers(paragraph, true).innerHTML).toBe("<br><br>")
    expect(document.body.children).toHaveLength(1)
  })

  it("synchronizes, serializes, undoes and redoes the break without splitting the float", () => {
    document.body.innerHTML = '<p style="float: left">ab</p><p>Neighbor</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    editor.doc.syncFromDOM()
    const inserted = editor.toHTML(true)
    expect(inserted).toBe('<p style="float: left">a<br>b</p><p>Neighbor</p>')
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain("a<br></br>b")
    editor.doc.undo()
    expect(document.querySelector("p")!.innerHTML).toBe("ab")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(inserted)
  })

  it("leaves Enter inside a floated widget's shadow input to the widget", () => {
    document.body.innerHTML = '<p>Keep</p><custom-widget style="float: left"></custom-widget>'
    const paragraph = document.querySelector("p")!, widget = document.querySelector("custom-widget")!
    const input = document.createElement("textarea")
    widget.attachShadow({mode: "open"}).append(input)
    $.move(paragraph.firstChild!, 1)
    const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, composed: true, cancelable: true})
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(paragraph.innerHTML).toBe("Keep")
    expect(widget.childNodes).toHaveLength(0)
  })
})

describe.each(["canvas", "slides"] as const)("line breaks inside %s text roots", mode => {
  let headHTML: string
  beforeEach(() => { headHTML = document.head.innerHTML })
  afterEach(() => { document.head.innerHTML = headHTML })

  it.each(["p", "h1", "blockquote", "details"])("keeps a %s root intact on Enter and native paragraph input", tag => {
    for(const input of ["key", "beforeinput"]) {
      const root = document.createElement(tag)
      root.innerHTML = tag === "blockquote" ? "<p>ab</p>" : tag === "details" ? "<summary>ab</summary><p>Body</p>" : "ab"
      document.body.replaceChildren(root)
      document.body.className = ""
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const parent = root.parentElement!, siblings = Array.from(parent.childNodes)
      const style = root.getAttribute("style")
      const textBlock = root.querySelector("p, li, summary") ?? root
      $.move(textBlock.firstChild!, 1)
      const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
        : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
      textBlock.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(textBlock.innerHTML).toBe("a<br>b")
      expect(Array.from(parent.childNodes)).toEqual(siblings)
      expect(root.getAttribute("style")).toBe(style)
      expect(root.contains($.anchor)).toBe(true)
    }
  })

  it("replaces selected text with a line break and leaves adjacent roots alone", () => {
    document.body.innerHTML = '<p><b>ab</b><i>cd</i></p><p>Neighbor</p>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const paragraph = document.querySelector("p")!, neighbor = document.querySelectorAll("p")[1]
    const initialNeighbor = neighbor.outerHTML
    $.selectRange(paragraph.querySelector("b")!.firstChild!, 1, paragraph.querySelector("i")!.firstChild!, 1)
    paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    expect(paragraph.textContent).toBe("ad")
    expect(paragraph.querySelectorAll("br")).toHaveLength(1)
    expect(paragraph.contains($.anchor)).toBe(true)
    expect(neighbor.outerHTML).toBe(initialNeighbor)
  })

  it("leaves a widget's shadow input in control of Enter", () => {
    const widget = document.createElement("custom-widget")
    const shadow = widget.attachShadow({mode: "open"}), input = document.createElement("textarea")
    shadow.append(input); document.body.replaceChildren(widget)
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const original = cloneWithoutEditorMarkers(widget, true).outerHTML
    const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, composed: true, cancelable: true})
    input.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
    expect(cloneWithoutEditorMarkers(widget, true).outerHTML).toBe(original)
  })

  it("inserts a line break into an empty text root", () => {
    document.body.innerHTML = "<blockquote><p></p></blockquote>"
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const paragraph = document.querySelector("p")!, parent = paragraph.parentElement!
    $.move(paragraph)
    paragraph.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))
    expect(cloneWithoutEditorMarkers(paragraph, true).innerHTML).toBe("<br><br>")
    expect(parent.querySelectorAll("p")).toHaveLength(1)
    expect(paragraph.contains($.anchor)).toBe(true)
  })

  it.each(["key", "insertLineBreak"])("keeps empty text containers intact across repeated %s soft breaks", input => {
    for(const tag of ["p", "li", "dt", "dd"]) {
      document.body.innerHTML = tag === "p" ? '<p></p><p>Neighbor</p>'
        : tag === "li" ? '<ul><!--keep--><li></li><li>Neighbor</li></ul>'
        : `<dl><!--keep--><dt></dt><dd></dd><dt>Neighbor</dt><dd>Keep</dd></dl>`
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const item = document.querySelector(tag)!, parent = item.parentElement!
      const siblings = Array.from(parent.childNodes)
      $.move(item)
      for(let count = 1; count <= 3; count++) {
        const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true})
          : new InputEvent("beforeinput", {inputType: input, bubbles: true, cancelable: true})
        item.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        expect(cloneWithoutEditorMarkers(item, true).innerHTML, `${mode} ${tag} ${input} break ${count}`).toBe("<br>".repeat(count + (tag === "dt" ? 0 : 1)))
        expect(Array.from(parent.childNodes)).toEqual(siblings)
        expect(item.contains($.anchor)).toBe(true)
      }
      document.body.className = ""
    }
  })

  it.each(["ul", "ol", "menu", "dl"])("inserts a soft break in a new %s without exiting the list", tag => {
    for(const input of ["key", "insertLineBreak"]) {
      document.body.innerHTML = `<${tag}><!--keep--></${tag}>`
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const list = document.querySelector(tag)!, parent = list.parentElement!
      const siblings = Array.from(parent.childNodes)
      $.move(list, list.childNodes.length)
      const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true})
        : new InputEvent("beforeinput", {inputType: input, bubbles: true, cancelable: true})
      list.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(cloneWithoutEditorMarkers(list, true).innerHTML).toBe(`<!--keep-->${tag === "dl" ? "<dt><br></dt><dd></dd>" : "<li><br><br></li>"}`)
      expect(Array.from(parent.childNodes)).toEqual(siblings)
      expect(list.contains($.anchor)).toBe(true)
      document.body.className = ""
    }
  })

  it("shares, serializes, undoes and redoes the first soft break in a new list", () => {
    document.body.innerHTML = '<ul><!--keep--></ul>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    $.move(document.querySelector("ul")!, 1)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))
    editor.doc.syncFromDOM()
    const inserted = editor.toHTML(true)
    expect(inserted).toContain("<!--keep--><li><br><br></li>")
    expect(inserted).not.toContain("◆")
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain("<li><br></br><br></br></li>")
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(inserted)
  })

  it("lets an inline formula own Enter inside a text root", () => {
    document.body.innerHTML = '<p>Before </p>'
    const math = mathElement("math", mathElement("mrow", mathElement("mi", "x")))
    document.querySelector("p")!.append(math, " after")
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const text = math.querySelector("mi")!.firstChild!
    $.move(text, 1)
    editor.features.math.refresh()

    text.parentElement!.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(math.textContent).toBe("x")
    expect(math.querySelector("br")).toBeNull()
    expect(math.contains($.anchor)).toBe(false)
  })
})
