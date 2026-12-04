import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {readCaptionEnumeration} from "../caption-enumeration"
import {attributionAttributes} from "../attribution.js"
import {documentThemeProperties} from "../document-theme-options"
// @vitest-environment happy-dom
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

let editor: DOMEditor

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

const fragmentFromHTML = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  return template.content
}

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

/*
Selection: caret, gap, node, text, span (reversed)
Context nodes: text, comment, element
Parameters: Per function 
*/

function expectBodyToBe(html: string) {
  return expect(editor.toHTML(true)).toEqual(html)
}

function expectClassFloat(element: HTMLElement | SVGSVGElement, side: "left" | "right") {
  expect(element).toHaveClass(side === "left" ? "ww-float-left" : "ww-float-right")
  expect(element.style.float).toBe("")
}

function expectFarFloat(element: HTMLElement, side: "left" | "right") {
  expect(element).toHaveClass(side === "left" ? "ww-float-left" : "ww-float-right")
  expect(element.style.float).toBe("")
  expect(element.style.width).toBe("")
  expect(element.style.maxWidth).toBe("")
  expect(element.style.margin).toBe("")
  expect(element.style.getPropertyValue("--ww-float-size")).toBe("")
}

function expectNoFloat(element: HTMLElement) {
  expect(element).not.toHaveClass("ww-float-left")
  expect(element).not.toHaveClass("ww-float-right")
  expect(element.style.float).toBe("")
}

beforeEach(async () => {
  vi.restoreAllMocks()
  document.getSelection()?.removeAllRanges()
  document.documentElement.removeAttribute("class")
  document.documentElement.removeAttribute("style")
  document.body.innerHTML = "<p></p>"
  document.body.removeAttribute("style")
  document.body.removeAttribute("class")
  editor = new DOMEditor()
  $.move(document.body.firstElementChild!)
  await new Promise<void>(resolve => queueMicrotask(resolve))
  $.move(document.body.firstElementChild!)
})


afterEach(() => editor.destroy())

describe("Board editing boundaries", () => {
  const heading = () => document.querySelector<HTMLHeadingElement>("#board-heading")!
  const firstCard = () => document.querySelector<HTMLElement>("#first-card")!
  const secondCard = () => document.querySelector<HTMLElement>("#second-card")!
  const manipulation = () => editor.features.manipulation

  beforeEach(() => {
    document.body.classList.add("ww-board")
    document.body.innerHTML = '<section class="ww-board-column" id="first-column"><!--keep--><h2 id="board-heading">Column <em>title</em></h2><article class="ww-board-card" id="first-card"><p>One</p><picture id="source"><img alt="Card image"></picture></article><article class="ww-board-card" id="next-card"><p>Next</p></article></section>'
      + '<section class="ww-board-column"><h2>Other column</h2><article class="ww-board-card" id="second-card"><p>Two</p></article></section>'
  })

  it.each([false, true])("applies paragraph styles to the live heading and keeps column sizing separate (grouped: %s)", grouped => {
    const column = heading().parentElement!
    if(grouped) expect(editor.features.board.setGrouping("new", column)).toBe(true)
    column.style.textAlign = "left"
    $.move(heading().querySelector("em")!.firstChild!, 1)
    manipulation().actions.setStyle({type: "setStyle", topLevel: true, styles: {
      "text-align": "right", "text-transform": "uppercase", width: "300px",
    }})
    expect(heading().style.textAlign).toBe("right")
    expect(heading().style.textTransform).toBe("uppercase")
    expect(column.style.textAlign).toBe("left")
    expect(column.style.textTransform).toBe("")
    expect(firstCard().getAttribute("style")).toBeNull()
    expect(column.style.width).toBe("300px")
    const state = manipulation().actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["text-align", "text-transform", "width"]})
    expect(state.inline).toMatchObject({"text-align": {value: "right"}, "text-transform": {value: "uppercase"}, width: {value: "300px"}})
    expect(state.authoredProperties).toContain("text-align")

    $.move(heading().firstChild!, 1)
    manipulation().actions.resetStyle({type: "resetStyle", topLevel: true})
    expect(heading().style.textAlign).toBe("")
    expect(heading().parentElement!.style.width).toBe("")
    expect(column.style.textAlign).toBe("left")

    editor.features.selection.selectElement(heading().parentElement!)
    manipulation().actions.setStyle({type: "setStyle", topLevel: true, styles: {"text-align": "center"}})
    expect(heading().parentElement!.style.textAlign).toBe("center")
    expect(heading().style.textAlign).toBe("")
  })

  it.each([false, true])("rejects element commands in a column heading (whole heading selected: %s)", selected => {
    const title = heading()
    if(selected) editor.features.selection.selectElement(title)
    else $.move(title.querySelector("em")!.firstChild!, 2)
    const html = document.body.innerHTML
    const unavailable = manipulation().unavailableInsertions()
    expect(unavailable).toEqual(expect.arrayContaining(["element:svg", "element:math", "element:table", "element:details"]))
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    editor.features.math.actions.insertMath({type: "insertMath"})
    editor.features.table.actions.insertTable({type: "insertTable", rows: 2, columns: 2})
    editor.features.list.actions.insertDetails({type: "insertDetails"})
    editor.features.media.actions.insertMedia({type: "insertMedia", media: "picture"})
    manipulation().actions.insert({type: "insert", html: "<h2>Another heading</h2>"})
    expect(document.body.innerHTML).toBe(html)

    $.move(firstCard().querySelector("p")!.firstChild!, 1)
    expect(manipulation().unavailableInsertions()).not.toContain("element:svg")
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    expect(firstCard().querySelector("svg")).not.toBeNull()
  })

  it.each(["<strong>Rich title</strong>", "<p>First line</p><p>Second line<svg></svg></p>"])(
    "pastes heading-safe content into the existing heading from %s", html => {
      const title = heading(), column = title.parentElement!
      const structure = Array.from(column.childNodes)
      const data = new DataTransfer()
      data.setData("text/html", html)
      editor.features.selection.selectElement(title)
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      title.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
      expect(Array.from(column.childNodes)).toEqual(structure)
      expect(heading()).toBe(title)
      expect(title.innerHTML).toBe(html.startsWith("<strong>") ? "<b>Rich title</b>" : "First line<br>Second line")
      editor.doc.undo()
      expect(heading().innerHTML).toBe("Column <em>title</em>")
    },
  )

  it("encodes only live card hits as drop destinations and keeps the original element on a valid move", () => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    const source = firstCard().querySelector("picture")!, target = secondCard()
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(heading())
    const caret = vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: 1})
    const begin = () => {
      editor.features.selection.selectElement(source)
      const data = new DataTransfer()
      manipulation().startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
      expect(manipulation().hasNodeDrag).toBe(true)
      return data
    }

    for(const outside of [heading(), heading().parentElement!, document.body]) {
      const data = begin()
      hit.mockReturnValue(outside)
      outside.dispatchEvent(transferEvent("dragover", data))
      expect(data.dropEffect).toBe("none")
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      outside.dispatchEvent(transferEvent("drop", data))
      expect(source.parentElement).toBe(firstCard())
    }

    const stale = begin()
    hit.mockReturnValue(target)
    target.dispatchEvent(transferEvent("dragover", stale))
    expect(stale.dropEffect).toBe("move")
    hit.mockReturnValue(document.body)
    document.body.dispatchEvent(transferEvent("drop", stale))
    expect(source.parentElement).toBe(firstCard())

    const snapped = begin()
    hit.mockReturnValue(target)
    caret.mockReturnValue({node: heading().firstChild!, offset: 1})
    target.dispatchEvent(transferEvent("dragover", snapped))
    expect(snapped.dropEffect).toBe("none")
    target.dispatchEvent(transferEvent("drop", snapped))
    expect(source.parentElement).toBe(firstCard())

    for(const destination of [document.querySelector<HTMLElement>("#next-card")!, target]) {
      const data = begin()
      hit.mockReturnValue(destination)
      caret.mockReturnValue({node: destination, offset: 1})
      destination.dispatchEvent(transferEvent("dragover", data))
      expect(data.dropEffect).toBe("move")
      destination.dispatchEvent(transferEvent("drop", data))
      expect(source.parentElement).toBe(destination)
      expect(document.querySelectorAll("picture")).toHaveLength(1)
    }
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })
})

describe("legacy column groups", () => {
  const groupHTML = '<div class="ww-column-group"><p class="ww-column-left">left</p><p class="ww-column-right">right</p></div><p>outside</p>'
  const mutationsDelivered = () => new Promise<void>(resolve => setTimeout(resolve))

  it("flattens the group and shares its children as siblings", async () => {
    document.body.innerHTML = groupHTML
    $.move(document.body.lastElementChild!.firstChild!, 1)
    await mutationsDelivered()
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
    const body = sharedDOMBody(remote)
    remote.transact(() => body.delete(1, 1))
    Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
    await mutationsDelivered()
    document.dispatchEvent(new Event("selectionchange"))
    expect(document.querySelector(".ww-column-group")).toBeNull()
    expectBodyToBe('<p class="ww-column-left">left</p><p>outside</p>')
    remote.destroy()
  })

  it("keeps the remaining authored nodes after flattening and a local removal", async () => {
    document.body.innerHTML = groupHTML
    const group = document.querySelector(".ww-column-group")!
    group.insertAdjacentHTML("beforeend", '<!--keep--><unknown-widget custom="yes"></unknown-widget>')
    const widget = group.lastElementChild!, comment = widget.previousSibling
    $.move(document.body.lastElementChild!.firstChild!, 1)
    await mutationsDelivered()
    document.querySelector(".ww-column-right")!.remove()
    await mutationsDelivered()
    expect(document.querySelector(".ww-column-group")).toBeNull()
    expect(document.querySelector("unknown-widget")).toBe(widget)
    expect(widget.previousSibling).toBe(comment)
    expectBodyToBe('<p class="ww-column-left">left</p><!--keep--><unknown-widget custom="yes"></unknown-widget><p>outside</p>')
  })
})

describe("column insertion", () => {
  it.each(["h2", "blockquote", "pre"])("inserts media in normal flow at a caret inside %s", tag => {
    document.body.innerHTML = `<${tag}>before<b>after</b><!--keep--></${tag}>`
    const block = document.body.firstElementChild!
    const bold = block.querySelector("b")!
    $.move(bold.firstChild!, 2)
    const image = document.createElement("img")
    editor.features.manipulation.insert(image)
    expectNoFloat(image)
    expect(block.textContent).toBe(tag === "blockquote" ? "beforeafter" : "beforeaf")
    expect(block.querySelector("b")).toBe(bold)
    const picture = image.parentElement!
    expect(picture.localName).toBe("picture")
    expectNoFloat(picture)
    if(tag === "blockquote") {
      expect(block.contains(picture)).toBe(true)
      expect(document.body.children).toHaveLength(1)
    }
    else {
      expect(document.body.children).toHaveLength(3)
      expect(block.nextElementSibling).toBe(picture)
      expect(picture.nextElementSibling?.textContent).toBe("ter")
    }
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    expect(bold.textContent).toBe(tag === "blockquote" ? "after" : "af")
  })

  it.each(["picture", "video", "audio", "iframe", "custom-widget"].flatMap(tag =>
    ["", "Heading"].flatMap(content => ["ribbon", "node", "fragment", "paste"].map(method => ({tag, content, method}))),
  ))("never automatically floats $tag inserted through $method from heading '$content'", ({tag, content, method}) => {
    if(tag === "custom-widget") editor.schema.extendWidgets([{tagName: tag, editingConfig: {}}])
    document.body.innerHTML = `<section><h1>${content}</h1><!--keep--><p>Neighbor</p></section>`
    const heading = document.querySelector("h1")!, neighbor = document.querySelector("p")!
    const comment = heading.nextSibling!
    $.move(heading, -1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const html = tag === "iframe" && method === "paste" ? '<iframe src="https://example.test"></iframe>'
      : isMediaType(tag) ? mediaDefaultHTML(tag) : `<${tag}></${tag}>`
    if(method === "ribbon") {
      if(tag === "custom-widget") editor.features.manipulation.actions.insert({type: "insert", html: `<${tag}></${tag}>`})
      else editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    }
    else if(method === "paste") {
      const clipboardData = new DataTransfer()
      clipboardData.setData("text/html", html)
      document.dispatchEvent(new ClipboardEvent("paste", {clipboardData, bubbles: true, cancelable: true}))
    }
    else {
      const template = document.createElement("template")
      template.innerHTML = html
      const fragment = template.content
      const node = fragment.firstChild!
      if(method === "node") fragment.removeChild(node)
      editor.features.manipulation.insert(method === "node" ? node : fragment)
    }
    const inserted = document.querySelector<HTMLElement>(tag)!
    expect(inserted, `${content} ${method}: ${editor.toHTML(true)}`).not.toBeNull()
    expectNoFloat(inserted)
    expect(inserted.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(heading.textContent).toBe(content)
    expect(neighbor.textContent).toBe("Neighbor")
    expect(comment.isConnected).toBe(true)
    editor.doc.syncFromDOM()
    const result = editor.toHTML(true)
    expect(result).not.toContain("◆")
    expect(JSON.stringify(editor.doc.body.toJSON())).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(result)
  })

  it.each(["", "text*"])("respects widget content declaration %s", content => {
    editor.schema.extendWidgets([{tagName: "float-widget", editingConfig: {content}}])
    const block = document.querySelector("p")!
    block.textContent = "text"
    $.move(block.firstChild!, 2)
    const widget = document.createElement("float-widget")
    editor.features.manipulation.insert(widget)
    expectNoFloat(widget)
    expect(block.textContent).toBe("te")
    expect(widget.nextElementSibling?.textContent).toBe("xt")
  })

  it.each(["", " ", "<br>", "<b></b>"])("does not float insertion at a caret in an empty paragraph: %s", html => {
    document.body.innerHTML = `<p>${html}</p>`
    $.move(document.querySelector("p")!)
    const image = document.createElement("img")
    editor.features.manipulation.insert(image)
    expect(image.style.float).toBe("")
  })

  it("does not apply automatic floating when replacing selected text", () => {
    document.body.innerHTML = "<p>text</p>"
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 1, text, 3)
    const image = document.createElement("img")
    editor.features.manipulation.insert(image)
    expect(image.style.float).toBe("")
  })

  it("sets the far float without changing authored limits and refuses a disconnected container", () => {
    const image = document.createElement("img")
    image.style.float = "left"
    image.style.maxWidth = "30rem"
    image.style.setProperty("--ww-column", "1")
    image.classList.add("authored", "ww-column-left")
    document.body.append(image)
    expect(editor.features.manipulation.setFloat(image, "right")).toBe(true)
    expect(image).toHaveClass("ww-float-right")
    expect(floatSideFromStyles(image.style.float, image.style, image.classList)).toBe("far-right")
    expect(image.style.width).toBe("")
    expect(image.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(image.style.maxWidth).toBe("30rem")
    expect(image.style.getPropertyValue("--ww-column")).toBe("1")
    expect(image).toHaveClass("authored", "ww-column-left")
    const paragraph = document.createElement("p")
    paragraph.textContent = "detached"
    expect(editor.features.manipulation.placeFloat(image, paragraph, "left")).toBe(false)
    expect(image).toHaveClass("ww-float-right")
    expect(paragraph.textContent).toBe("detached")
  })

  it("undoes and redoes media insertion splitting a paragraph", () => {
    document.querySelector("p")!.textContent = "text"
    $.move(document.querySelector("p")!.firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.insert(document.createElement("img"))
    editor.doc.syncFromDOM()
    const inserted = editor.toHTML(true)
    expect(document.querySelector("p")!.nextElementSibling).toBe(document.querySelector("picture"))
    editor.doc.undo()
    expect(document.querySelector("img")).toBeNull()
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(inserted)
  })

  it.each(["far-left", "far-right"] as const)("sets and clears %s using theme classes", side => {
    document.body.innerHTML = '<p>before</p><!--keep--><custom-widget title="Keep"><unfamiliar-node>content</unfamiliar-node></custom-widget><p>after</p>'
    const widget = document.querySelector<HTMLElement>("custom-widget")!
    const siblings = Array.from(document.body.childNodes)
    $.selectElement(widget)
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side})).toBe(true)
    const physicalSide = side === "far-left" ? "left" : "right"
    expect(widget).toHaveClass(physicalSide === "left" ? "ww-float-left" : "ww-float-right")
    expect(widget.style.width).toBe("")
    expect(widget.style.getPropertyValue(`margin-${physicalSide}`)).toBe("")
    expect(floatSideFromStyles(widget.style.float, widget.style, widget.classList)).toBe(side)
    expect(Array.from(document.body.childNodes)).toEqual(siblings)
    expect(widget.innerHTML).toBe("<unfamiliar-node>content</unfamiliar-node>")
    expect(Array.from(widget.attributes, attr => attr.name).sort()).toEqual(["class", "title"])
    expect(editor.toHTML(true)).toContain(physicalSide === "left" ? "ww-float-left" : "ww-float-right")
    expect(editor.features.manipulation.setFloat(widget, "none")).toBe(true)
    expect(widget.classList.contains("ww-float-left") || widget.classList.contains("ww-float-right")).toBe(false)
  })

  it("switches far sides and ordinary floats without retaining the outset or preferred width", () => {
    const image = document.createElement("img")
    document.body.append(image)
    const manipulation = editor.features.manipulation
    manipulation.setFloat(image, "far-left")
    manipulation.setFloat(image, "far-right")
    expect(floatSideFromStyles(image.style.float, image.style, image.classList)).toBe("far-right")
    expect(image.style.marginLeft).toBe("")
    expect(image.style.marginRight).toBe("")
    expect(image.style.width).toBe("")
    manipulation.setFloat(image, "left")
    expect(image.style.marginLeft).toBe("")
    expect(image.style.marginRight).toBe("")
    expect(floatSideFromStyles(image.style.float, image.style, image.classList)).toBe("far-left")
    manipulation.setFloat(image, "none")
    expect(image.getAttribute("style")).toBeNull()
  })

  it("clears far margins after another source removes the native float declaration", () => {
    const target = document.createElement("aside")
    document.body.append(target)
    editor.features.manipulation.setFloat(target, "far-right")
    target.style.removeProperty("float")
    editor.features.manipulation.setFloat(target, "none")
    expect(target.getAttribute("style")).toBeNull()
  })

  it("preserves authored widths and unrelated styles when clearing a far float", () => {
    document.body.innerHTML = '<section><aside style="width: 80px; max-width: 120px; color: red">keep<!--note--></aside></section>'
    const target = document.querySelector("aside")!
    editor.features.manipulation.setFloat(target, "far-right")
    expect(target.style.width).toBe("80px")
    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("80px")
    expect(target.style.getPropertyValue("--ww-float-outset")).toBe("")
    editor.features.manipulation.setFloat(target, "none")
    expect(target.style.width).toBe("80px")
    expect(target.style.maxWidth).toBe("120px")
    expect(target.style.color).toBe("red")
    expect(target.style.margin).toBe("")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("")
    expect(target.style.getPropertyValue("--ww-float-outset")).toBe("")
    expect(target.style.getPropertyValue("--ww-float-spacing")).toBe("")
    expect(target.innerHTML).toBe("keep<!--note-->")
  })

  it("updates float sizing through physical and logical width controls", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    const manipulation = editor.features.manipulation
    manipulation.setFloat(target, "far-left")
    manipulation.setElementStyles(target, {width: "180px", "margin-top": "12px"})
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("180px")
    expect(target.style.marginTop).toBe("12px")
    manipulation.setElementStyles(target, {"inline-size": "120px"})
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("120px")
    manipulation.setElementStyles(target, {"inline-size": null, width: null})
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("")
    manipulation.setFloat(target, "none")
    expect(target.style.getPropertyValue("--ww-float-size")).toBe("")
  })

  it.each([
    ["margin", "margin-top", "7px", "8px", "margin-right"],
    ["margin", "margin-inline-start", "11px", "8px", "margin-bottom"],
    ["padding", "padding-block-end", "13px", "8px", "padding-left"],
    ["border-width", "border-left-width", "3px", "2px", "border-right-width"],
    ["border-width", "border-block-start-width", "5px", "2px", "border-bottom-width"],
    ["border-style", "border-inline-end-style", "dashed", "solid", "border-top-style"],
    ["border-color", "border-bottom-color", "red", "blue", "border-top-color"],
    ["border-radius", "border-top-left-radius", "4px", "8px", "border-bottom-right-radius"],
    ["border-radius", "border-start-start-radius", "6px", "8px", ""],
  ])("preserves authored %s longhand %s while updating untouched sides", (shorthand, longhand, value, globalValue, untouched) => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", `${longhand}: ${value}${longhand === "margin-top" ? " !important" : ""}`)
    editor.features.manipulation.setElementStyles(target, {[shorthand]: globalValue})
    expect(target.style.getPropertyValue(longhand)).toBe(value)
    if(untouched) expect(target.style.getPropertyValue(untouched)).toBe(globalValue)
    if(longhand === "margin-top") expect(target.style.getPropertyPriority(longhand)).toBe("important")
  })

  it("preserves all authored sides when setting a global margin shorthand", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px; margin-top: 3px; margin-right: 4px; margin-bottom: 5px; margin-left: 6px")
    editor.features.manipulation.setElementStyles(target, {margin: "8px"})
    expect(["top", "right", "bottom", "left"].map(side => target.style.getPropertyValue(`margin-${side}`)))
      .toEqual(["3px", "4px", "5px", "6px"])
  })

  it("keeps raw directional declarations across successive shorthand and unrelated edits", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px; margin-top: 3px")
    const manipulation = editor.features.manipulation
    manipulation.setElementStyles(target, {margin: "8px"})
    manipulation.setElementStyles(target, {"margin-top": "4px"})
    manipulation.setElementStyles(target, {opacity: "0.5"})
    manipulation.setElementStyles(target, {margin: "10px"})
    expect(target.style.getPropertyValue("margin-top")).toBe("4px")
    expect(target.style.getPropertyValue("margin-right")).toBe("10px")
    expect(manipulation.getStyleState(["margin"], target, false).authoredProperties).toEqual(expect.arrayContaining(["margin", "margin-top"]))
    expect(manipulation.getStyleState(["margin"], target, false).authoredProperties).not.toContain("margin-right")
  })

  it("reports raw global shorthand value and priority beside a directional override", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px !important; margin-top: 3px !important")
    const state = editor.features.manipulation.getStyleState(["margin"], target, false)
    expect(state.inline.margin).toEqual({value: "2px", priority: "important"})
    expect(state.authoredProperties).toEqual(["margin", "margin-top"])
  })

  it("parses authored priorities and case-sensitive custom property names", () => {
    const target = document.body.appendChild(document.createElement("aside"))
    target.setAttribute("style", "margin: 2px ! /* comment */ important; margin: 3px; --Theme: red; --theme: blue")
    const state = editor.features.manipulation.getStyleState(["margin", "--Theme", "--theme"], target, false)
    expect(state.inline.margin).toEqual({value: "2px", priority: "important"})
    expect(state.authoredProperties).toEqual(["margin", "--Theme", "--theme"])
    expect(state.inline["--Theme"]?.value).toBe("red")
    expect(state.inline["--theme"]?.value).toBe("blue")
  })

  it("refuses far floating disconnected targets, the document root and widget internals", () => {
    const target = document.createElement("aside")
    expect(editor.features.manipulation.setFloat(target, "far-left")).toBe(false)
    expect(target.getAttribute("style")).toBeNull()
    expect(editor.features.manipulation.setFloat(document.body, "far-right")).toBe(false)
    document.body.innerHTML = '<custom-widget><aside>private</aside></custom-widget>'
    expect(editor.features.manipulation.setFloat(document.querySelector("aside")!, "far-right")).toBe(false)
  })

  it("shares, undoes and redoes a far float without DOM artifacts", () => {
    document.body.innerHTML = '<p>before</p><blockquote title="Keep">content</blockquote><p>after</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    editor.features.manipulation.setFloat(document.querySelector("blockquote")!, "far-left")
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).toContain("ww-float-left")
    expect(after).not.toContain("◆")
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain("ww-float-left")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })
})

describe("widget-safe validation and transfer", () => {
  const constructed = vi.fn()
  const adopted = vi.fn()
  customElements.define("manipulation-probe-widget", class extends HTMLElement {
    constructor() {
      super()
      constructed()
      this.attachShadow({mode: "open"}).textContent = "private state"
    }
    adoptedCallback() { adopted() }
  })

  function content() {
    editor.schema.extendWidgets([{tagName: "manipulation-probe-widget"}])
    document.body.innerHTML = '<p>before</p><manipulation-probe-widget></manipulation-probe-widget><p>after</p>'
    editor.features.widget.refresh()
    const widget = document.querySelector("manipulation-probe-widget")!
    const before = document.body.firstElementChild!.firstChild!
    return {widget, before}
  }

  it("validates Enter without constructing unrelated widgets or changing their identity", () => {
    const {widget, before} = content()
    const shadow = widget.shadowRoot
    $.move(before, 2)
    constructed.mockClear()
    adopted.mockClear()

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(constructed).not.toHaveBeenCalled()
    expect(adopted).not.toHaveBeenCalled()
    expect(document.querySelector("manipulation-probe-widget")).toBe(widget)
    expect(widget.shadowRoot).toBe(shadow)
    expect(Array.from(document.querySelectorAll("p"), p => p.textContent)).toEqual(["be", "fore", "after"])
  })

  it.each(["copy", "cut"] as const)("serializes %s without initializing a temporary widget", async operation => {
    const {widget} = content()
    $.selectElement(widget)
    const write = vi.spyOn(navigator.clipboard, "write").mockResolvedValue()
    constructed.mockClear()

    const result = editor.features.manipulation[operation]()
    expect(constructed).not.toHaveBeenCalled()
    await result

    expect(write).toHaveBeenCalledOnce()
    const item = write.mock.calls[0][0][0]
    const html = await (await item.getType("text/html")).text()
    expect(html).toContain("<manipulation-probe-widget")
    expect(html).toContain(`id="${widget.id}"`)
    expect(html).not.toContain("◆")
    expect(widget.isConnected).toBe(operation === "copy")
  })

  it("starts a node drag without constructing its serialized widget", () => {
    const {widget} = content()
    $.selectElement(widget)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    const data = new DataTransfer()
    vi.spyOn(data, "setDragImage").mockImplementation(() => {})
    constructed.mockClear()

    surface.dispatchEvent(transferEvent("dragstart", data))

    expect(data.getData("text/html")).toContain("<manipulation-probe-widget")
    expect(data.getData("text/html")).not.toContain("◆")
    expect(constructed).not.toHaveBeenCalled()
    expect(widget.isConnected).toBe(true)
  })
})

describe("insert()", () => { // deletes selection => selection = caret/gap
  it("creates a real editing target before the first printable key is committed", () => {
    const event = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it("creates a new paragraph before printable input is committed at a trailing gap", () => {
    document.body.innerHTML = "<p>existing</p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    const event = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p>existing</p><p></p>")
    expect($.anchor).toBe(document.body.lastElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it("creates a real editing target before an IME composition starts", () => {
    document.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true, data: ""}))

    expectBodyToBe("<p></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
  })

  it("splits the schema-provided initial paragraph when Enter is pressed", () => {
    const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p></p><p></p>")
    expect($.anchor).toBe(document.body.lastElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it("can repeatedly split the initial paragraph", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<p></p><p></p><p></p>")
    expect($.anchor).toBe(document.body.lastElementChild)
    expect($.anchorOffset).toBe(0)
  })

  describe.each(["h1", "h2", "h3", "h4", "h5", "h6"])("splitting %s", tag => {
    it.each([0, 2, 5])("continues as a paragraph at offset %i", offset => {
      document.body.innerHTML = `<${tag} id="title">hello</${tag}>`
      const heading = document.body.firstElementChild!
      $.move(heading.firstChild!, offset)

      const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
      document.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expectBodyToBe(`<${tag} id="title">${"hello".slice(0, offset)}</${tag}><p>${"hello".slice(offset)}</p>`)
      expect(document.body.firstElementChild).toBe(heading)
      expect(document.querySelector("p")!.contains($.anchor)).toBe(true)
      expect($.anchorOffset).toBe(0)
    })

    it("handles native paragraph input while preserving inline content and siblings", () => {
      document.body.innerHTML = `<blockquote><${tag}><b><i>hello</i></b><span> world</span></${tag}><p>after</p></blockquote>`
      const following = document.querySelector("p")!
      $.move(document.querySelector("i")!.firstChild!, 2)
      const event = new InputEvent("beforeinput", {
        bubbles: true, cancelable: true, inputType: "insertParagraph",
      })

      document.body.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
      expectBodyToBe(`<blockquote><${tag} id="he"><b><i>he</i></b></${tag}><p><b><i>llo</i></b><span> world</span></p><p>after</p></blockquote>`)
      expect(document.querySelectorAll("p")[1]).toBe(following)
      expect($.anchor).toBe(document.querySelectorAll("i")[1].firstChild)
      expect($.anchorOffset).toBe(0)
    })
  })

  it("handles insertParagraph beforeinput without a preceding key event", () => {
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertParagraph",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expectBodyToBe("<p></p>")
  })

  it("inserts a line break with Alt+Enter into the initial text block", () => {
    const event = new KeyboardEvent("keydown", {key: "Enter", altKey: true, bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p><br><br></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
    expect($.anchorOffset).toBe(1)
  })

  it("inserts a word-break opportunity with Alt+Shift+Enter", () => {
    const event = new KeyboardEvent("keydown", {
      key: "Enter", altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p><wbr></p>")
  })

  it("inserts a Word-compatible soft line break with Shift+Enter", () => {
    document.body.innerHTML = "<p>ab</p>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    const event = new KeyboardEvent("keydown", {
      key: "Enter", shiftKey: true, bubbles: true, cancelable: true,
    })
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>a<br>b</p>")
    expect($.anchor).toBe(document.querySelector("p"))
    expect($.anchorOffset).toBe(2)
  })

  it("handles native insertLineBreak input inside a non-empty paragraph", () => {
    document.body.innerHTML = "<p>ab</p>"
    $.move(document.querySelector("p")!.firstChild!, 1)
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      inputType: "insertLineBreak",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>a<br>b</p>")
  })

  it.each(["key", "beforeinput"])("renders a terminal soft break from %s and reuses the final break", input => {
    document.body.innerHTML = '<p><!--keep--><b><i>Text</i></b><!--after--></p><p>Other</p>'
    const paragraph = document.querySelector("p")!
    const following = paragraph.nextElementSibling
    $.move(paragraph.querySelector("i")!.firstChild!, 4)
    const press = () => document.dispatchEvent(input === "key"
      ? new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true})
      : new InputEvent("beforeinput", {inputType: "insertLineBreak", bubbles: true, cancelable: true}))

    press()

    expectBodyToBe('<p><!--keep--><b><i>Text<br><br></i></b><!--after--></p><p>Other</p>')
    expect($.anchor).toBe(paragraph.querySelector("i"))
    expect($.anchorOffset).toBe(2)
    press()
    expect(paragraph.querySelectorAll("br")).toHaveLength(3)
    expect($.anchorOffset).toBe(3)
    expect(paragraph.nextElementSibling).toBe(following)
  })

  it.each(["after", "<span>after</span>", "<br>"])("keeps a single break before following inline content: %s", after => {
    document.body.innerHTML = `<p><b>Text</b>${after}</p>`
    $.move(document.querySelector("b")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expect(document.querySelectorAll("br"), document.body.innerHTML).toHaveLength(after === "<br>" ? 2 : 1)
  })

  it("preserves an atomic widget following the break in a list item", () => {
    editor.schema.extendWidgets([{tagName: "break-widget"}])
    document.body.innerHTML = "<ul><li><b>Text</b><break-widget></break-widget></li></ul>"
    const widget = document.querySelector("break-widget")!
    $.move(document.querySelector("b")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expect(document.querySelectorAll("br")).toHaveLength(1)
    expect(document.querySelector("break-widget")).toBe(widget)
  })

  it.each(["normal", "pre-wrap", "pre-line"])("accounts for trailing whitespace under %s when inserting a soft break", whitespace => {
    document.body.innerHTML = `<p style="white-space: ${whitespace}"><b>Text</b> \n</p>`
    $.move(document.querySelector("b")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expect(document.querySelectorAll("br")).toHaveLength(whitespace === "normal" ? 2 : 1)
    expect(document.querySelector("p")!.lastChild!.textContent).toBe(" \n")
  })

  it("opens the final empty line when a soft break replaces trailing text", () => {
    document.body.innerHTML = "<p>Text</p>"
    $.selectRange(document.querySelector("p")!.firstChild!, 2, document.querySelector("p")!.firstChild!, 4)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))

    expectBodyToBe("<p>Te<br><br></p>")
    expect($.anchorOffset).toBe(2)
  })

  it("synchronizes terminal breaks and restores them with undo and redo", () => {
    document.body.innerHTML = "<p>Text</p>"
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    $.move(document.querySelector("p")!.firstChild!, 4)
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", shiftKey: true, bubbles: true, cancelable: true}))
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()

    expect(editor.toHTML(true)).toBe("<p>Text<br><br></p>")
    expect(editor.doc.body.toString()).toContain("Text<br></br><br></br>")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe("<p>Text</p>")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe("<p>Text<br><br></p>")
  })

  it("does not insert a break where the schema allows only text", () => {
    document.body.innerHTML = "<select><option>ab</option></select>"
    $.move(document.querySelector("option")!.firstChild!, 1)
    const event = new KeyboardEvent("keydown", {
      key: "Enter", altKey: true, bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<select><option>ab</option></select>")
  })

  it("does not insert a word break where the schema allows only text", () => {
    document.body.innerHTML = "<select><option>ab</option></select>"
    $.move(document.querySelector("option")!.firstChild!, 1)

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", altKey: true, shiftKey: true, bubbles: true, cancelable: true,
    }))

    expectBodyToBe("<select><option>ab</option></select>")
  })

  it("does not create content for a keyboard shortcut", () => {
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "b", ctrlKey: true, bubbles: true, cancelable: true}))

    expectBodyToBe("<p></p>")
  })

  it("synchronizes native text input in the schema-provided paragraph", async () => {
    const paragraph = document.body.firstElementChild!
    const text = document.createTextNode("a")
    paragraph.append(text)
    $.move(text, 1)
    document.body.dispatchEvent(new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: "a",
    }))

    expect(paragraph.tagName).toBe("P")
    expect(paragraph.textContent).toBe("a")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)

    await vi.waitFor(() => {
      expect({
        dom: editor.toHTML(true),
        shared: editor.doc.body.firstChild?.toString(),
      }).toEqual({dom: "<p>a</p>", shared: "<p>a</p>"})
    }, {timeout: 5_000})
  }, 10_000)

  it("keeps replacement text in a block when the selection spans body children", () => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      data: "Replacement",
      inputType: "insertText",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>Replacement</p>")
    expect(Array.from(document.body.childNodes).every(node => node instanceof Element)).toBe(true)
  })

  it.each([false, true])("replaces a heading selected up to the next block boundary (backward: %s)", backwards => {
    document.body.innerHTML = '<section><h2 id="title">Old <em>heading</em></h2><!--keep-->\n<p><strong>Following</strong></p></section>'
    const heading = document.querySelector("h2")!
    const start = heading.firstChild!
    const end = document.querySelector("strong")!.firstChild!
    if(backwards) $.selectRange(end, 0, start, 0)
    else $.selectRange(start, 0, end, 0)
    const event = new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "New heading",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("h2")).toBe(heading)
    expect(heading.textContent).toBe("New heading")
    expect(heading.nextSibling?.nodeValue).toBe("keep")
    expect(heading.nextElementSibling?.outerHTML).toBe("<p><strong>Following</strong></p>")
    expect(heading.contains($.anchor)).toBe(true)
    expect($.isEmpty).toBe(true)
  })

  it("keeps structured replacement when a heading selection includes following text", () => {
    document.body.innerHTML = "<h2>Old heading</h2><p>Following text</p>"
    $.selectRange(document.querySelector("h2")!.firstChild!, 0, document.querySelector("p")!.firstChild!, 10)
    const event = new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertText", data: "New text",
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("h2")?.textContent).toBe("")
    expect(document.body.textContent).toBe("New texttext")
  })

  it("inserts HTML through its action handler", () => {
    editor.features.manipulation.actions.insert({type: "insert", html: "<p></p>"})
    expect(Array.from(document.body.children, element => element.localName)).toEqual(["p"])
    expectNoFloat(document.body.firstElementChild as HTMLElement)
  })
  it("sanitizes arbitrary HTML while preserving safe inline styles", () => {
    const activeContent = "script, style, link[rel~='stylesheet']"
    const existingActiveContent = Array.from(document.querySelectorAll(activeContent))
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: '<style>body { display: none }</style><link rel="stylesheet"><dialog><p style="color: red" onclick="evil()">Safe<script>while(true) {}</script></p></dialog>',
    })

    expect(Array.from(document.body.children, element => element.localName)).toEqual(["p"])
    expect(document.body.firstElementChild?.textContent).toBe("Safe")
    expect((document.body.firstElementChild as HTMLElement).style.color).toBe("red")
    expectNoFloat(document.body.firstElementChild as HTMLElement)
    expect(Array.from(document.querySelectorAll(activeContent))).toEqual(existingActiveContent)
  })
  it("schema-corrects arbitrary HTML before insertion", () => {
    const correct = vi.spyOn(editor.schema, "checkAndCorrect")

    editor.features.manipulation.actions.insert({type: "insert", html: "<ul><p>Item</p></ul>"})

    expect(correct).toHaveBeenCalledWith(expect.any(HTMLBodyElement), true)
    expect(document.querySelector("ul")?.firstElementChild?.localName).toBe("li")
  })
  it.each([false, true])("unwraps inserted heading groups while preserving their content (transfer=%s)", transfer => {
    const {fragment} = editor.parseHTMLFragment('<hgroup><p>Before</p><h2>Title</h2><hgroup><p>Nested</p></hgroup><!-- keep --><test-widget><hgroup><h3>Widget</h3></hgroup></test-widget></hgroup>', transfer)
    expect(fragment.querySelector("hgroup")).toBeNull()
    expect(Array.from(fragment.children).map(element => element.localName)).toEqual(["p", "h2", "p", "test-widget"])
    expect(fragment.textContent).toBe("BeforeTitleNestedWidget")
    expect(fragment.childNodes[3].nodeType).toBe(Node.COMMENT_NODE)
    expect(fragment.childNodes[3].textContent).toBe(" keep ")
    expect(fragment.querySelector("test-widget")?.innerHTML).toBe("<h3>Widget</h3>")
  })
  it("preserves absent contenteditable when HTML is inserted through its action handler", async () => {
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: "<blockquote><webwriter-demo></webwriter-demo></blockquote>",
    })

    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector("webwriter-demo")).not.toHaveAttribute("contenteditable")
    expect(Array.from(document.body.children, element => element.localName)).toEqual(["blockquote"])
    expect(document.querySelector("blockquote > webwriter-demo")).not.toBeNull()
    expectNoFloat(document.querySelector("blockquote")!)
  })
  it("preserves authored contenteditable through inserted widget undo and redo", async () => {
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: '<webwriter-demo contenteditable="false"></webwriter-demo>',
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    editor.doc.syncFromDOM()
    const insertedHTML = editor.toHTML(true)
    editor.doc.undo()
    expect(document.querySelector("webwriter-demo")).toBeNull()
    editor.doc.redo()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(document.querySelector("webwriter-demo")).toHaveAttribute("contenteditable", "false")
    expect(editor.toHTML(true)).toBe(insertedHTML)
  })
  it("capture-selects a directly inserted widget", () => {
    editor.features.manipulation.actions.insert({
      type: "insert",
      html: "<webwriter-demo></webwriter-demo>",
    })

    const widget = document.querySelector("webwriter-demo")!
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(Array.from(document.body.children, element => element.localName)).toEqual(["webwriter-demo"])
    expectNoFloat(widget as HTMLElement)
  })
  it.each(["node", "HTML"] as const)("replaces a capture-selected widget through %s insertion", kind => {
    document.body.innerHTML = "<p>before</p><opaque-widget><span>Authored fallback</span></opaque-widget><p>after</p>"
    const widget = document.querySelector("opaque-widget")!
    widget.attachShadow({mode: "open"}).innerHTML = "<span>Rendered label</span>"
    editor.features.selection.captureElement(widget)
    expect(document.getSelection()?.isCollapsed).toBe(true)

    if(kind === "node") editor.features.manipulation.insert(document.createElement("replacement-widget"))
    else editor.features.manipulation.insertHTML("<replacement-widget></replacement-widget>")

    expect(widget.isConnected).toBe(false)
    expectBodyToBe("<p>before</p><replacement-widget></replacement-widget><p>after</p>")
    expect(editor.features.selection.captureSelectedElement?.localName).toBe("replacement-widget")
  })
  it("replaces a capture-selected inline widget without changing surrounding text", () => {
    editor.schema.extendWidgets([{tagName: "opaque-widget", editingConfig: {inline: true, group: "phrasing"}}])
    document.body.innerHTML = "<p>before<opaque-widget>fallback</opaque-widget>after</p>"
    const widget = document.querySelector("opaque-widget")!
    editor.features.selection.captureElement(widget)

    editor.features.manipulation.insertHTML("<em>new</em>")

    expect(widget.isConnected).toBe(false)
    expectBodyToBe("<p>before<em>new</em>after</p>")
  })
  it.each(["empty paragraph", "gap", "block split", "inline", "HTML", "paste"])("capture-selects a contentful widget inserted through %s", async context => {
    editor.schema.extendWidgets([{
      tagName: "webwriter-demo",
      editingConfig: {content: "flow*", ...(context === "inline" ? {inline: true, group: "phrasing"} : {})},
    }])
    if(context === "gap") {
      document.body.innerHTML = "<section><p>before</p><!--keep--><p>after</p></section>"
      $.selectGap(document.querySelector("p")!)
    }
    else if(context === "block split" || context === "inline") {
      document.body.innerHTML = "<p>before after</p>"
      $.move(document.querySelector("p")!.firstChild!, 6)
    }
    if(context === "HTML") editor.features.manipulation.actions.insert({type: "insert", html: "<webwriter-demo><p>inside</p></webwriter-demo>"})
    else if(context === "paste") {
      await navigator.clipboard.write([new ClipboardItem({"text/html": "<webwriter-demo><p>inside</p></webwriter-demo>"})])
      await editor.features.manipulation.paste()
    }
    else editor.features.manipulation.insert(document.createElement("webwriter-demo"))

    const widget = document.querySelector("webwriter-demo")!
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.features.selection.isCaptureSelection).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it("edits and formats a paragraph inside a contentful widget with undo and redo", () => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo", editingConfig: {content: "flow*"}}])
    document.body.innerHTML = '<webwriter-demo><!--keep--><div><p>hello</p></div></webwriter-demo>'
    const widget = document.querySelector("webwriter-demo")!
    widget.attachShadow({mode: "open"}).append(document.createElement("slot"))
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    const input = new KeyboardEvent("keydown", {bubbles: true, composed: true, cancelable: true, key: "Enter"})
    paragraph.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expectBodyToBe(`<webwriter-demo id="${widget.id}"><!--keep--><div><p>he</p><p>llo</p></div></webwriter-demo>`)
    expect(editor.features.manipulation.setBlockStyle({"text-align": "center"})).toBe(1)
    editor.doc.syncFromDOM()
    expect(widget.querySelectorAll("p")[1]).toHaveStyle({textAlign: "center"})
    expect(editor.features.selection.isCaptureSelection).toBe(false)

    editor.doc.undo()
    expectBodyToBe(`<webwriter-demo id="${widget.id}"><!--keep--><div><p>hello</p></div></webwriter-demo>`)
    editor.doc.redo()
    expect(document.querySelectorAll("p")).toHaveLength(2)
    expect(document.querySelectorAll("p")[1]).toHaveStyle({textAlign: "center"})
    expect(editor.toHTML(true)).toContain("<!--keep-->")
  })
  it.each(["empty paragraph", "gap", "inline"])("capture-selects a widget inserted into an %s through the node API", context => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo", editingConfig: context === "inline" ? {inline: true, group: "phrasing"} : {}}])
    if(context === "gap") {
      document.body.innerHTML = "<section><p>before</p><!--keep--><p>after</p></section>"
      $.selectGap(document.querySelector("p")!)
    }
    const widget = document.createElement("webwriter-demo")

    editor.features.manipulation.insert(widget)

    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.toHTML(true)).not.toContain("◆")
  })
  it.each(["open", "closed"] as const)("inserts a widget without selecting its %s shadow content", mode => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo"}])
    document.body.innerHTML = "<blockquote><p>before</p><!--keep--><p>after</p></blockquote>"
    $.selectGap(document.querySelector("p")!)
    const widget = document.createElement("webwriter-demo")
    const shadow = widget.attachShadow({mode})
    shadow.innerHTML = '<span>Private label</span><div contenteditable="true">Editable text</div>'

    editor.features.manipulation.insert(widget)
    editor.features.selection.processSelection()

    const selection = document.getSelection()!
    expect(selection.isCollapsed).toBe(true)
    expect(selection.anchorNode).toBe(widget.parentNode)
    expect(selection.toString()).toBe("")
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.toHTML(true)).toBe(`<blockquote><p>before</p><webwriter-demo id="${widget.id}"></webwriter-demo><!--keep--><p>after</p></blockquote>`)

    const editable = shadow.querySelector<HTMLElement>("div")!
    editable.focus()
    selection.setBaseAndExtent(editable.firstChild!, 1, editable.firstChild!, 5)
    editable.dispatchEvent(new InputEvent("input", {bubbles: true, composed: true}))
    editor.features.selection.processSelection()
    editor.features.selection.captureElement(widget, {preserveNativeSelection: true})
    expect(selection.anchorNode).toBe(editable.firstChild)
    expect(selection.anchorOffset).toBe(1)
    expect(selection.focusOffset).toBe(5)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
  })
  it("capture-selects an inline widget inserted through its action handler", () => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo", editingConfig: {inline: true, group: "phrasing"}}])
    document.body.innerHTML = "<p>before after</p>"
    $.move(document.querySelector("p")!.firstChild!, 6)

    editor.features.manipulation.actions.insert({type: "insert", html: "<webwriter-demo></webwriter-demo>"})

    const widget = document.querySelector("webwriter-demo")!
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expectNoFloat(document.querySelector("webwriter-demo") as HTMLElement)
  })
  it.each([0, 6, 12])("places an atomic widget beside a paragraph at text offset %i", offset => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo"}])
    document.body.innerHTML = "<p>before after</p>"
    const text = document.querySelector("p")!.firstChild!
    $.move(text, offset)

    editor.features.manipulation.actions.insert({
      type: "insert",
      html: "<webwriter-demo></webwriter-demo>",
    })

    expectNoFloat(document.querySelector("webwriter-demo") as HTMLElement)
    const widget = document.querySelector("webwriter-demo")!
    const paragraphs = Array.from(document.querySelectorAll("p"))
    if(offset === 0) {
      expect(widget.nextElementSibling).toBe(paragraphs[0])
      expect(paragraphs[0].textContent).toBe("before after")
    }
    else if(offset === 12) {
      expect(widget.previousElementSibling).toBe(paragraphs[0])
      expect(paragraphs[0].textContent).toBe("before after")
    }
    else {
      expect(paragraphs.map(paragraph => paragraph.textContent)).toEqual(["before", " after"])
      expect(widget.previousElementSibling).toBe(paragraphs[0])
      expect(widget.nextElementSibling).toBe(paragraphs[1])
    }
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
  })

  it("can insert <p> at document start", () => {
    const p = document.createElement("p")
    $.selectGap(document.body.firstElementChild!, "before")
    editor.features.manipulation.insert(p)
    expect(document.body.firstElementChild).toBe(p)
  })
  it("inserts a node at a gap between elements", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    $.selectGap(document.body.firstElementChild!)
    editor.features.manipulation.insert(document.createElement("hr"))
    expectBodyToBe("<p>a</p><hr><p>b</p>")
  })
  it("inserts a schema-conformant default element at a gap", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    $.selectGap(document.body.firstElementChild!)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<p>a</p><p></p><p>b</p>")
  })
  it("materializes a normal gap between list items on Enter", () => {
    document.body.innerHTML = "<ul><li>a</li><li>b</li></ul>"
    $.selectGap(document.querySelector("li")!)

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expectBodyToBe("<ul><li>a</li><li></li><li>b</li></ul>")
    expect($.anchor).toBe(document.querySelectorAll("li")[1])
    expect($.anchorOffset).toBe(0)
  })
  it("replaces the selected element", () => {
    document.body.innerHTML = "<p>old</p>"
    $.selectElement(document.body.firstElementChild!)
    const p = document.createElement("p")
    p.textContent = "new"
    editor.features.manipulation.insert(p)
    expectBodyToBe("<p>new</p>")
  })
  it("splits the containing block when called without a node", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild!.firstChild!, 5)
    editor.features.manipulation.insert()
    expectBodyToBe("<p>hello</p><p> world</p>")
  })
  it.each(["command", "key", "beforeinput"])("keeps attribution only on the first split block with %s and supports undo and redo", input => {
    document.body.innerHTML = '<!--keep--><p class="authored" data-other="keep">abcdef</p><blockquote>Untouched</blockquote>'
    const paragraph = document.querySelector("p")!, aside = document.querySelector("blockquote")!
    for(const [key, name] of Object.entries(attributionAttributes)) paragraph.setAttribute(name, key === "license" ? "CC-BY-4.0" : key)
    $.move(paragraph.firstChild!, 3)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = cloneWithoutEditorMarkers(document.body, true).innerHTML
    if(input === "command") editor.features.manipulation.insert()
    else {
      const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
        : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
      paragraph.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    const verify = () => {
      const [left, right] = document.querySelectorAll("p")
      expect([left.textContent, right.textContent]).toEqual(["abc", "def"])
      for(const name of Object.values(attributionAttributes)) {
        expect(left.hasAttribute(name)).toBe(true)
        expect(right.hasAttribute(name)).toBe(false)
      }
      expect(right.getAttribute("data-other")).toBe("keep")
      expect(right.classList.contains("authored")).toBe(true)
      expect(document.body.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    }
    verify()
    expect(document.querySelector("blockquote")).toBe(aside)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe(original)
    editor.doc.redo()
    verify()
  })

  it.each([0, 6])("does not copy attribution when splitting at offset %i", offset => {
    document.body.innerHTML = '<p data-ww-license="MIT" data-ww-attribution-name="Ada">abcdef</p>'
    $.move(document.querySelector("p")!.firstChild!, offset)
    editor.features.manipulation.insert()
    const [left, right] = document.querySelectorAll("p")
    expect(left.getAttribute(attributionAttributes.license)).toBe("MIT")
    expect(right.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(right.hasAttribute(attributionAttributes.name)).toBe(false)
    expect([left.textContent, right.textContent]).toEqual(["abcdef".slice(0, offset), "abcdef".slice(offset)])
  })

  it("keeps only the first top-level attribution when splitting ancestors", () => {
    editor.schema.extendWidgets([{tagName: "custom-widget"}])
    document.body.innerHTML = '<blockquote data-ww-license="MIT"><p data-ww-license="CC0-1.0"><b data-ww-attribution-name="Inline">abcd</b></p><custom-widget data-ww-license="BSD-3-Clause">Original widget</custom-widget></blockquote>'
    editor.doc.syncFromDOM()
    const widget = document.querySelector("custom-widget")!
    $.move(document.querySelector("b")!.firstChild!, 2)
    editor.features.manipulation.insert(undefined, 1)
    const [left, right] = document.querySelectorAll("blockquote")
    expect(left.getAttribute(attributionAttributes.license)).toBe("MIT")
    expect(left.querySelector("p")!.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(left.querySelector("b")!.hasAttribute(attributionAttributes.name)).toBe(false)
    expect(right.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(right.querySelector("p")!.hasAttribute(attributionAttributes.license)).toBe(false)
    expect(right.querySelector("b")!.hasAttribute(attributionAttributes.name)).toBe(false)
    expect(right.querySelector("custom-widget")).toBe(widget)
    expect(widget.hasAttribute(attributionAttributes.license)).toBe(false)
  })

  it.each(["block", "widget", "clipboard"])("does not duplicate attribution when inserting a %s into a block", kind => {
    document.body.innerHTML = '<p data-ww-license="MIT" data-ww-attribution-contact="mailto:author@example.com" class="authored"><em>abcd</em></p>'
    $.move(document.querySelector("em")!.firstChild!, 2)
    if(kind === "clipboard") editor.features.manipulation.insertHTML('<hr><p data-ww-license="CC0-1.0">Pasted</p>')
    else editor.features.manipulation.insert(document.createElement(kind === "widget" ? "custom-widget" : "hr"))
    const paragraphs = Array.from(document.querySelectorAll("p"))
    expect(paragraphs[0].getAttribute(attributionAttributes.license)).toBe("MIT")
    const right = paragraphs.at(-1)!
    expect(right.textContent).toBe("cd")
    expect(right.classList.contains("authored")).toBe(true)
    for(const name of Object.values(attributionAttributes)) expect(right.hasAttribute(name)).toBe(false)
    if(kind === "clipboard") expect(paragraphs[1].getAttribute(attributionAttributes.license)).toBe("CC0-1.0")
  })

  it("uses the primary modifier to split the parent", () => {
    document.body.innerHTML = "<blockquote><p>ab</p><p>tail</p></blockquote>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true,
    }))

    expectBodyToBe("<blockquote><p>a</p></blockquote><blockquote><p>b</p><p>tail</p></blockquote>")
  })
  it("falls back to splitting the element when its parent cannot be split validly", () => {
    document.body.innerHTML = "<details><summary>Heading</summary><p>ab</p></details>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true,
    }))

    expectBodyToBe("<details><summary>Heading</summary><p>a</p><p>b</p></details>")
  })
  it("validates a block split without cloning unrelated document siblings", () => {
    document.body.innerHTML = `<blockquote><p>ab</p><p>tail</p></blockquote><blockquote>${"<span>unrelated</span>".repeat(100)}</blockquote>`
    const section = document.querySelector("blockquote")!
    $.move(document.querySelector("blockquote p")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(section), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenNthCalledWith(1, section, false)
    expect(importNode).toHaveBeenNthCalledWith(2, section.querySelector("p")!, true)
    expectBodyToBe(`<blockquote><p>a</p><p>b</p><p>tail</p></blockquote><blockquote>${"<span>unrelated</span>".repeat(100)}</blockquote>`)
  })
  it("validates direct body splits without cloning unrelated sibling subtrees", () => {
    document.body.innerHTML = `<p>ab</p>${"<blockquote><span>unrelated</span></blockquote>".repeat(100)}`
    const body = document.body
    const unrelated = document.querySelector("blockquote")!
    $.move(document.querySelector("p")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(body), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenNthCalledWith(1, body, false)
    expect(importNode).toHaveBeenNthCalledWith(2, document.querySelector("p")!, true)
    expect(document.querySelector("p")!.textContent).toBe("a")
    expect(document.querySelectorAll("p").item(1).textContent).toBe("b")
    expect(document.querySelectorAll("blockquote")).toHaveLength(100)
  })
  it("uses full range context when splitting a selection across paragraphs", () => {
    document.body.innerHTML = "<blockquote><p>first</p><p>second</p><p>third</p></blockquote><blockquote>keep</blockquote>"
    const section = document.querySelector("blockquote")!
    const aside = document.querySelectorAll("blockquote")[1]
    const paragraphs = section.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 1, paragraphs[1].firstChild!, 2)
    const importNode = vi.spyOn(getInertDocument(document.body), "importNode")

    editor.features.manipulation.insert()

    expect(importNode).toHaveBeenCalledWith(document.body, true)
    expect(Array.from(section.children).map(element => element.textContent)).toEqual(["first", "second", "third"])
    expect(document.querySelector("blockquote")).toBe(section)
    expect(document.querySelectorAll("blockquote")[1]).toBe(aside)
    $.move(paragraphs[0].firstChild!, 0)
  })
  it("uses full root context for selector rules and rejects an invalid split", () => {
    editor.schema.extend({body: {content: {selector: "p", min: 1, max: 3}}})
    document.body.innerHTML = `<p>ab</p><p>second</p><p>third</p>`
    const body = document.body
    $.move(document.querySelector("p")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(body), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenCalledWith(body, true)
    expect(document.querySelectorAll("p")).toHaveLength(3)
    expect(document.querySelector("p")!.textContent).toBe("ab")
  })
  it("keeps nested selector context when validating a split", () => {
    editor.schema.extend({p: {content: {selector: ":is(body>p:first-child>b)", min: 0, max: Infinity}}})
    document.body.innerHTML = "<p><b>ab</b></p>"
    const body = document.body
    $.move(document.querySelector("b")!.firstChild!, 1)
    const importNode = vi.spyOn(getInertDocument(body), "importNode")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(importNode).toHaveBeenCalledWith(body, true)
    expect(document.querySelector("b")!.textContent).toBe("ab")
    expect(document.querySelectorAll("p")).toHaveLength(1)
  })
  it("continues a heading group with a paragraph when splitting its heading", () => {
    document.body.innerHTML = "<hgroup><h1>ab</h1></hgroup>"
    $.move(document.querySelector("h1")!.firstChild!, 1)
    const event = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe('<hgroup><h1 id="a">a</h1><p>b</p></hgroup>')
  })
  it("splits nested marks with their containing block", () => {
    document.body.innerHTML = "<p><b><i>hello</i></b> world</p>"
    $.move(document.querySelector("i")!.firstChild!, 2)
    editor.features.manipulation.insert()
    expectBodyToBe("<p><b><i>he</i></b></p><p><b><i>llo</i></b> world</p>")
    expect($.anchor).toBe(document.querySelectorAll("i")[1].firstChild)
    expect($.anchorOffset).toBe(0)
  })
  it("does not leave empty mark wrappers when splitting at a mark boundary", () => {
    document.body.innerHTML = "<p><b>hello</b></p>"
    $.move(document.querySelector("b")!.firstChild!, 0)
    editor.features.manipulation.insert()
    expectBodyToBe("<p></p><p><b>hello</b></p>")
  })
  it("splits at the start of a block, leaving an empty block", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild!.firstChild!, 0)
    editor.features.manipulation.insert()
    expectBodyToBe("<p></p><p>hello world</p>")
  })
  it("continues a heading with a paragraph even when not strict", () => {
    document.body.innerHTML = "<h1>hello</h1>"
    $.move(document.body.firstElementChild!.firstChild!, 2)
    editor.features.manipulation.insert()
    expectBodyToBe('<h1 id="he">he</h1><p>llo</p>')
  })
  it("splits an inseperable element into a default node when strict", () => {
    document.body.innerHTML = "<h1>hello</h1>"
    $.move(document.body.firstElementChild!.firstChild!, 2)
    editor.features.manipulation.insert(undefined, 0, true)
    expectBodyToBe('<h1 id="he">he</h1><p>llo</p>')
  })/*
  it("can laxly insert invalid content", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.move(document.body.firstElementChild?.firstChild!, 2)
    const p = document.createElement("p")
    p.textContent = "test"
    editor.features.manipulation.insert(p)
    expectBodyToBe("<p>he<p>test< /p>llo world</p>")
  })/*
  it("can insert conformantly with split+insert", () => {
    editor.replaceContent("<p>hello world</p>")
    $.move(document.body.firstElementChild?.firstChild!, 2)
    const p = document.createElement("p")
    p.textContent = "test"
    editor.features.manipulation.insert(p, true)
    expectBodyToBe("<p>he</p><p>test</p><p>llo world</p>")
  })*/
})

describe("heading groups", () => {
  it("keeps heading group levels on a board", () => {
    try {
      document.body.innerHTML = '<section class="ww-board-column"><hgroup><h2>Title</h2><p>Deck</p></hgroup></section>'
      const heading = document.querySelector("h2")!
      $.move(heading.firstChild!)
      document.body.classList.add("ww-board")
      editor.features.manipulation.setHeadingGroupLevel("h3")
      expect(document.querySelector("hgroup > h2")).toBe(heading)
    }
    finally { document.body.classList.remove("ww-board") }
  })

  it("reports and changes the direct heading while preserving attributes and irregular children", () => {
    document.body.innerHTML = '<hgroup data-origin="remote"><p>Eyebrow</p><h2 id="title"><em>Title</em></h2><x-note></x-note><p>Deck</p></hgroup>'
    $.move(document.querySelector("em")!.firstChild!, 2)

    expect(editor.features.manipulation.getHeadingGroupState()).toEqual({
      heading: "h2", beforeCount: 1, afterCount: 1,
    })
    editor.features.manipulation.setHeadingGroupLevel("h3")

    expectBodyToBe('<hgroup data-origin="remote"><p>Eyebrow</p><h3 id="title"><em>Title</em></h3><x-note></x-note><p>Deck</p></hgroup>')
    expect($.anchor).toBe(document.querySelector("em")!.firstChild)
    expect($.anchorOffset).toBe(2)
  })

  it("keeps a caret in the heading's own text when changing its level", () => {
    document.body.innerHTML = "<hgroup><h2>Heading</h2><p>Deck</p></hgroup>"
    const text = document.querySelector("h2")!.firstChild!
    $.move(text, 5)
    // Moving the children collapses live ranges inside them to the old heading.
    const append = Element.prototype.append
    vi.spyOn(Element.prototype, "append").mockImplementation(function(this: Element, ...nodes) {
      const selection = document.getSelection()!
      const collapses = nodes.some(node => node instanceof Node && node.contains(selection.anchorNode))
      const parent = selection.anchorNode?.parentNode
      append.apply(this, nodes)
      if(collapses && parent) selection.setPosition(parent, 0)
    })
    editor.features.manipulation.setHeadingGroupLevel("h3")
    vi.mocked(Element.prototype.append).mockRestore()
    expect(document.querySelector("h3")!.firstChild).toBe(text)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(5)
  })

  it("adds supporting paragraphs on either side without rebuilding unrelated content", () => {
    document.body.innerHTML = "<hgroup><x-note></x-note><h1>Title</h1><p>Deck</p><x-widget></x-widget></hgroup>"
    $.selectElement(document.querySelector("hgroup")!)

    editor.features.manipulation.addHeadingGroupText("before")
    expect($.anchor).toBe(document.querySelector("hgroup > p:first-of-type"))

    editor.features.manipulation.addHeadingGroupText("after")

    expectBodyToBe('<hgroup><x-note></x-note><p></p><h1 id="title">Title</h1><p>Deck</p><p></p><x-widget></x-widget></hgroup>')
    expect(editor.features.manipulation.getHeadingGroupState()).toEqual({
      heading: "h1", beforeCount: 1, afterCount: 2,
    })
  })

  it("repairs only the missing heading when an irregular group has none", () => {
    document.body.innerHTML = "<hgroup><p>Supporting text</p><custom-title></custom-title></hgroup>"
    $.selectElement(document.querySelector("hgroup")!)

    expect(editor.features.manipulation.getHeadingGroupState()).toEqual({
      heading: null, beforeCount: 0, afterCount: 1,
    })
    editor.features.manipulation.setHeadingGroupLevel("h4")

    expectBodyToBe('<hgroup><h4 id="heading"></h4><p>Supporting text</p><custom-title></custom-title></hgroup>')
  })
})

describe("figures", () => {
  it.each([false, true])("preserves the caption as prose only when moving the last figure content (copy: %s)", copy => {
    document.body.innerHTML = '<figure><p>Move me</p><figcaption>Keep</figcaption></figure><p id="target">Destination</p>'
    const figure = document.querySelector("figure")!, source = figure.querySelector("p")!, target = document.querySelector("#target")!
    const data = new DataTransfer()
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
    $.selectRange(figure, 0, figure, 1)
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 3})
    target.dispatchEvent(transferEvent("drop", data, {ctrlKey: copy}))
    if(copy) {
      expect(source.parentElement).toBe(figure)
      expect(figure.querySelector("figcaption")?.textContent).toBe("Keep")
    }
    else {
      expect(document.querySelector("figure, figcaption")).toBeNull()
      expect(document.querySelector("p")?.textContent).toBe("Keep")
      expect(source.isConnected).toBe(false)
    }
    expect(target.textContent).toBe("DesMove metination")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["", " \n<!--keep-->", "<figcaption>Only caption</figcaption>"])("does not add or style captions on a figure without content: %s", html => {
    document.body.innerHTML = `<figure>${html}</figure>`
    const figure = document.querySelector("figure")!
    $.selectElement(figure)
    const original = editor.toHTML(true)
    expect(editor.features.manipulation.addFigureCaption("before")).toBe(false)
    expect(editor.features.manipulation.setCaption("below", "center")).toBe(false)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("does not caption an orphan caption or insert one outside a populated figure", () => {
    document.body.innerHTML = '<figcaption>Orphan</figcaption><p>Outside</p>'
    $.selectElement(document.querySelector("figcaption")!)
    expect(editor.features.manipulation.setCaption("below")).toBe(false)
    $.move(document.querySelector("p")!.firstChild!, 3)
    const original = editor.toHTML(true)
    editor.features.manipulation.insert(document.createElement("figcaption"))
    const figure = document.createElement("figure")
    figure.innerHTML = '<figcaption>Only caption</figcaption>'
    editor.features.manipulation.insert(figure)
    expect(editor.toHTML(true)).toBe(original)
  })

  it("converts the surviving caption to prose when the last figure content is deleted, with undo and redo", () => {
    document.body.innerHTML = '<figure id="original"><!--keep--><picture><img src="photo.png"></picture><figcaption lang="de"><em>Caption</em><!--caption comment--></figcaption></figure><p>Outside</p>'
    const figure = document.querySelector("figure")!, caption = document.querySelector("figcaption")!
    const mark = caption.firstChild!, outside = document.querySelector("p")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectRange(figure, 1, figure, 2)
    editor.features.manipulation.delete()
    expect(document.querySelector("figure, figcaption")).toBeNull()
    const paragraph = document.querySelector("p")!
    expect(paragraph.firstChild).toBe(mark)
    expect(paragraph).toHaveAttribute("lang", "de")
    expect(paragraph).toHaveAttribute("id", "original")
    expect(paragraph.innerHTML).toBe('<em>Caption</em><!--caption comment-->')
    expect(document.body.lastElementChild).toBe(outside)
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(document.querySelector("figure > picture + figcaption")?.textContent).toBe("Caption")
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("adds a caption at either valid edge while preserving irregular authored children", () => {
    document.body.innerHTML = '<figure data-origin="remote"><x-media></x-media><img src="photo.png"><p>Notes</p></figure>'
    const figure = document.querySelector("figure")!
    $.selectElement(document.querySelector("img")!)

    expect(editor.features.manipulation.getFigureState()).toEqual({hasCaption: false})
    expect(editor.features.manipulation.addFigureCaption("before")).toBe(true)

    expectBodyToBe('<figure data-origin="remote" id="figure"><figcaption></figcaption><x-media></x-media><img src="photo.png"><p>Notes</p></figure>')
    expect($.anchor).toBe(figure.firstElementChild)
    expect(editor.features.manipulation.getFigureState()).toEqual({hasCaption: true})
    expect(editor.features.manipulation.addFigureCaption("after")).toBe(false)
    expect(figure.querySelectorAll(":scope > figcaption")).toHaveLength(1)
  })

  it("adds a trailing caption to a breadcrumb-selected figure and focuses an existing caption", () => {
    document.body.innerHTML = "<figure><img src=photo.png></figure>"
    $.move(document.body.firstElementChild!)
    editor.features.selection.actions.selectSection({type: "selectSection", path: [0]})

    expect(editor.features.manipulation.addFigureCaption("after")).toBe(true)
    expectBodyToBe('<figure id="figure"><img src="photo.png"><figcaption></figcaption></figure>')
    expect(editor.features.selection.selectedSectionElement).toBeNull()

    $.selectElement(document.querySelector("img")!)
    expect(editor.features.manipulation.editFigureCaption()).toBe(true)
    expect($.anchor).toBe(document.querySelector("figcaption"))
  })
})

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
describe("insertion beside a lone float", () => {
  it.each(["left", "right"])("places typing, Enter, pasted blocks and command elements after a lone %s float", side => {
    for(const operation of ["typing", "enter", "paste", "command", "node"]) {
      document.body.innerHTML = `<audio controls style="float:${side}"></audio><!--keep-->`
      const floated = document.querySelector("audio")!, comment = floated.nextSibling!
      $.move(document.body, 0)
      if(operation === "typing" || operation === "enter") {
        document.body.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: true,
          inputType: operation === "typing" ? "insertText" : "insertParagraph", data: operation === "typing" ? "Hello" : null}))
      }
      else if(operation === "paste") {
        const clipboardData = new DataTransfer()
        clipboardData.setData("text/html", "<p>Hello</p>")
        document.dispatchEvent(new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData}))
      }
      else if(operation === "command") editor.features.manipulation.insertHTML("<h2>Hello</h2>")
      else editor.features.manipulation.insert(document.createElement("hr"))
      expect(document.body.firstElementChild).toBe(floated)
      expect(floated.nextElementSibling?.localName).toBe(operation === "node" ? "hr" : operation === "command" ? "h2" : "p")
      if(operation !== "node" && operation !== "enter") expect(floated.nextElementSibling?.textContent).toBe("Hello")
      expect(comment.isConnected).toBe(true)
      expect(floated.getAttribute("style")).toBe(`float:${side}`)
      expect(editor.toHTML(true)).not.toContain("◆")
    }
  })

  it("preserves explicit insertion order when normal flow already exists", () => {
    document.body.innerHTML = '<audio style="float:right"></audio><p>Existing</p>'
    $.move(document.body, 0)
    editor.features.manipulation.insert(document.createElement("hr"))
    expect(document.body.firstElementChild?.localName).toBe("hr")
  })

  it("uses a stylesheet float in a template root and supports undo and redo", () => {
    const style = document.createElement("style")
    style.textContent = "audio {float: right}"
    document.head.append(style)
    try {
      document.body.innerHTML = '<demo-widget role="document"><audio controls></audio></demo-widget>'
      const root = document.querySelector("demo-widget")!, floated = root.firstElementChild!
      $.move(root, 0)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      editor.features.manipulation.insertHTML("<p>Hello</p>")
      expect(root.firstElementChild).toBe(floated)
      expect(floated.nextElementSibling?.textContent).toBe("Hello")
      editor.doc.syncFromDOM()
      editor.doc.undo()
      expect(document.querySelector("demo-widget")!.children).toHaveLength(1)
      editor.doc.redo()
      expect(document.querySelector("demo-widget")!.lastElementChild?.textContent).toBe("Hello")
    }
    finally { style.remove() }
  })
})

describe("paste()", () => {
  it.each(["native", "beforeinput", "async"].flatMap(method =>
    ["sub", "sup", "s", "code", "kbd"].flatMap(tag =>
      ["caret", "range"].map(target => ({method, tag, target})),
    ),
  ))("merges copied $tag formatting into the destination ($method, $target)", async ({method, tag, target}) => {
    document.body.innerHTML = `<p>before <${tag}>abcd</${tag}><!--keep--> after</p>`
    const mark = document.querySelector(tag)!, text = mark.firstChild!
    $.selectRange(text, 1, text, 3)
    const data = new DataTransfer()
    if(method === "async") await editor.features.manipulation.copy()
    else document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true}))
    if(target === "range") $.selectRange(text, 2, text, 3)
    else $.move(text, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)

    if(method === "async") await editor.features.manipulation.actions.paste({type: "paste"})
    else {
      const event = method === "beforeinput"
        ? new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true})
        : new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    expect(document.querySelector(tag)).toBe(mark)
    expect(mark.innerHTML).toBe(target === "range" ? "abbcd" : "abbccd")
    expect($.anchor).toBe(mark.firstChild)
    expect($.anchorOffset).toBe(4)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    const changed = editor.toHTML(true)
    expect(changed).toContain("<!--keep-->")
    expect(changed).not.toContain("webwriter-clipboard")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain(`<${tag}><${tag}>`)
    editor.doc.undo()
    expectBodyToBe(original)
    editor.doc.redo()
    expectBodyToBe(changed)
  })

  it.each([
    {source: '<sub><b>X</b></sub>', expected: 'aXb'},
    {source: '<i><sub><b>X</b></sub></i>', expected: 'a<i>X</i>b'},
    {source: '<sub><sub>X</sub></sub>', expected: 'a<sub>X</sub>b'},
    {source: '<sub title="different">X</sub>', expected: 'a<sub title="different">X</sub>b'},
    {source: '<test-widget><sub>X</sub></test-widget>', expected: null},
  ])("merges only matching inherited wrappers in $source", ({source, expected}) => {
    document.body.innerHTML = '<p><sub><b>ab</b></sub><!--keep--></p>'
    const sub = document.querySelector("sub")!, bold = document.querySelector("b")!
    $.move(bold.firstChild!, 1)
    const data = new DataTransfer()
    data.setData("text/html", '<meta name="webwriter-clipboard" content="1">' + source)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    expect(document.querySelector("sub")).toBe(sub)
    expect(document.querySelector("b")).toBe(bold)
    if(expected !== null) expect(bold.innerHTML).toBe(expected)
    else expect(document.querySelector("test-widget")!.innerHTML).toBe("<sub>X</sub>")
    expect(document.body.innerHTML).toContain("<!--keep-->")
  })

  it("does not remove formatting needed outside a partially selected mark", () => {
    document.body.innerHTML = '<p><sub>ab</sub>cd</p>'
    const sub = document.querySelector("sub")!, paragraph = document.querySelector("p")!
    $.selectRange(sub.firstChild!, 1, paragraph.lastChild!, 1)
    const data = new DataTransfer()
    data.setData("text/html", '<sub>X</sub>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    expect(paragraph.innerHTML).toBe('<sub>aX</sub>d')
  })

  it("keeps copied paragraphs separate when pasting at the end of a paragraph", () => {
    document.body.innerHTML = '<p>A</p><p>B</p><p>C</p>'
    const [target, second, third] = Array.from(document.querySelectorAll("p"))
    $.selectRange(second.firstChild!, 0, third.firstChild!, 1)
    const data = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true}))
    expect(data.getData("text/html")).toContain('<p>B</p><p>C</p>')
    $.move(target.firstChild!, 1)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    expectBodyToBe('<p>A</p><p>B</p><p>C</p><p>B</p><p>C</p>')
  })

  it("still respects a widget's restricted paragraph content when pasting blocks", () => {
    editor.schema.extendWidgets([{tagName: "limited-widget", editingConfig: {content: "p"}}])
    document.body.innerHTML = '<limited-widget id="limited"><p>A</p></limited-widget>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 1)
    const data = new DataTransfer()
    data.setData("text/html", '<p>B</p><p>C</p>')

    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    expectBodyToBe('<limited-widget id="limited"><p>AB<br>C</p></limited-widget>')
    expect(document.querySelector("p")).toBe(paragraph)
  })

  it.each(["native", "beforeinput", "async"].flatMap(method =>
    ["start", "middle", "end", "range", "empty"].map(target => ({method, target})),
  ))("preserves multiple copied paragraphs within a quote ($method, $target)", async ({method, target}) => {
    document.body.innerHTML = '<p><b>B</b></p><p><i>C</i></p><blockquote><!--keep--><p id="target"><b><i>AD</i></b></p><test-widget>Widget</test-widget></blockquote>'
    const section = document.querySelector("blockquote")!, paragraph = document.querySelector("#target")!
    const comment = section.firstChild!, widget = section.lastChild!
    const [second, third] = Array.from(document.querySelectorAll("p"))
    $.selectRange(second.querySelector("b")!.firstChild!, 0, third.querySelector("i")!.firstChild!, 1)
    const data = new DataTransfer()
    if(method === "async") await editor.features.manipulation.copy()
    else document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: data, bubbles: true, cancelable: true}))

    const text = paragraph.querySelector("i")!.firstChild!
    if(target === "empty") { paragraph.replaceChildren(); $.move(paragraph) }
    else if(target === "range") $.selectRange(text, 0, text, 2)
    else $.move(text, target === "start" ? 0 : target === "middle" ? 1 : 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)

    if(method === "async") await editor.features.manipulation.paste()
    else {
      const event = method === "beforeinput"
        ? new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true})
        : new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    const left = target === "end" ? '<p id="target"><b><i>AD</i></b></p>'
      : target === "middle" ? '<p id="target"><b><i>A</i></b></p>' : ''
    const right = target === "start" ? '<p><b><i>AD</i></b></p>'
      : target === "middle" ? '<p><b><i>D</i></b></p>'
      : target === "range" ? '<p><b><i></i></b></p>' : ''
    expect(cloneWithoutEditorMarkers(section, true).innerHTML).toBe(`<!--keep-->${left}<p><b>B</b></p><p><i>C</i></p>${right}<test-widget>Widget</test-widget>`)
    expect(section.firstChild).toBe(comment)
    expect(section.lastChild).toBe(widget)
    if(left) expect(section.querySelector("#target")).toBe(paragraph)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    const changed = editor.toHTML(true)
    expect(changed).not.toContain("◆")
    expect(changed).not.toContain("webwriter-clipboard")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("webwriter-clipboard")
    editor.doc.undo()
    expectBodyToBe(original)
    editor.doc.redo()
    expectBodyToBe(changed)
  })

  it.each(["native", "native-cut", "beforeinput", "async"].flatMap(method =>
    ["gap-before", "gap-after", "caret", "range", "empty-block", "element"].map(target => ({method, target})),
  ))("pastes copied heading text according to the destination ($method, $target)", async ({method, target}) => {
    document.body.innerHTML = '<h2 id="source" title="authored"><b><i>Heading</i></b><!--source--></h2><blockquote><!--keep--><p title="destination">hello</p><test-widget>Widget</test-widget></blockquote>'
    const source = document.querySelector("h2")!, paragraph = document.querySelector("p")!, widget = document.querySelector("test-widget")!
    const text = source.querySelector("i")!.firstChild!
    $.selectRange(text, 1, text, 5)
    const data = new DataTransfer()
    if(method === "async") await editor.features.manipulation.copy()
    else document.dispatchEvent(new ClipboardEvent(method === "native-cut" ? "cut" : "copy", {clipboardData: data, bubbles: true, cancelable: true}))

    if(target === "gap-before") $.selectGap(paragraph, "before")
    else if(target === "gap-after") $.selectGap(paragraph)
    else if(target === "element") $.selectElement(paragraph)
    else if(target === "empty-block") { paragraph.replaceChildren(); $.move(paragraph) }
    else if(target === "range") $.selectRange(paragraph.firstChild!, 1, paragraph.firstChild!, 4)
    else $.move(paragraph.firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)

    if(method === "async") await editor.features.manipulation.paste()
    else {
      const event = method === "beforeinput"
        ? new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true})
        : new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }

    const structural = target.startsWith("gap") || target === "element"
    expect(document.querySelectorAll("h2")).toHaveLength(structural ? 2 : 1)
    if(structural) {
      const pasted = document.querySelector("blockquote h2")!
      expect(pasted.innerHTML).toBe("<b><i>eadi</i></b>")
      expect(pasted.getAttribute("title")).toBe("authored")
      if(target === "gap-before") expect(pasted.nextElementSibling).toBe(paragraph)
      else if(target === "gap-after") expect(pasted.previousElementSibling).toBe(paragraph)
      else expect(paragraph.isConnected).toBe(false)
    }
    else {
      expect(paragraph.innerHTML).toBe(target === "range" ? "h<b><i>eadi</i></b>o" : target === "empty-block" ? "<b><i>eadi</i></b>" : "he<b><i>eadi</i></b>llo")
      expect(paragraph.getAttribute("title")).toBe("destination")
    }
    expect(document.querySelector("#source")).toBe(source)
    expect(document.querySelector("test-widget")).toBe(widget)
    expect(document.querySelector("blockquote")!.firstChild?.nodeType).toBe(Node.COMMENT_NODE)
    const changed = editor.toHTML(true)
    expect(changed).not.toContain("◆")
    expect(changed).not.toContain("webwriter-clipboard")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe(original)
    editor.doc.redo()
    expectBodyToBe(changed)
  })

  it.each(["h3", "li", "figcaption"])("pastes heading text within existing marked %s content", tag => {
    const content = `<${tag}>before <b><i>hello</i></b><!--keep--> after</${tag}>`
    document.body.innerHTML = tag === "li" ? `<ul>${content}</ul>` : tag === "figcaption" ? `<figure><img src="test.png">${content}</figure>` : content
    const container = document.querySelector(tag)!, mark = container.querySelector("i")!
    $.selectRange(mark.firstChild!, 1, mark.firstChild!, 4)
    const data = new DataTransfer()
    data.setData("text/html", "<h1>Title</h1>")

    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))

    expect(document.querySelector("h1")).toBeNull()
    expect(document.querySelector(tag)).toBe(container)
    expect(container.querySelector("i")).toBe(mark)
    expect(mark.textContent).toBe("hTitleo")
    expect(container.innerHTML).toContain("<!--keep-->")
  })

  it.each(["native", "beforeinput", "async"].flatMap(method => [false, true].map(internal => ({method, internal}))))("strips clipboard charset metadata when replacing select-all ($method, internal=$internal)", async ({method, internal}) => {
    document.body.innerHTML = "<p>old</p>"
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
    const html = '<meta charset="utf-8">' + (internal ? '<meta name="webwriter-clipboard" content="1">' : '') + '<p><b>new</b></p>'
    const data = new DataTransfer()
    data.setData("text/html", html)
    if(method === "async") {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    else {
      const event = method === "native"
        ? new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true})
        : new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true})
      document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
    }
    expectBodyToBe("<p><b>new</b></p>")
    expect(document.body.querySelector("meta")).toBeNull()
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("<meta")
    editor.doc.undo()
    expectBodyToBe("<p>old</p>")
    editor.doc.redo()
    expectBodyToBe("<p><b>new</b></p>")

    $.move(document.querySelector("b")!.firstChild!, 1)
    document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertLineBreak", bubbles: true, cancelable: true}))
    expect(document.querySelector("p br")).not.toBeNull()
  })

  it.each(["native", "beforeinput", "async"])("undoes a complete %s paste when individual DOM syncs cannot merge by time", async method => {
    document.body.innerHTML = '<p>old</p>'
    editor.doc.syncFromDOM()
    const stop = vi.spyOn(Y.UndoManager.prototype, "stopCapturing")
    editor.doc.stopCapturing()
    const manager = stop.mock.contexts.find((manager): manager is Y.UndoManager =>
      manager instanceof Y.UndoManager && manager.scope.includes(editor.doc.body))!
    stop.mockRestore()
    // Force every ordinary DOM transaction into its own history item. The
    // paste must group its deletion and insertion regardless of elapsed time.
    manager.captureTimeout = 0
    $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
    const html = '<p><b>new</b></p>', data = new DataTransfer()
    data.setData("text/html", html)
    if(method === "async") {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    else document.dispatchEvent(method === "native"
      ? new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true})
      : new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true}))
    expectBodyToBe('<p><b>new</b></p>')
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe('<p>old</p>')
    editor.doc.redo()
    expectBodyToBe('<p><b>new</b></p>')
    expect(manager.captureTimeout).toBe(0)
  })

  it("preserves authored metadata outside the clipboard charset prologue", () => {
    const html = '<meta charset="utf-8"><meta itemprop="name" content="Lesson"><test-widget><meta charset="utf-8"><p>Widget</p></test-widget>'
    const {fragment} = editor.parseHTMLFragment(html, true, false)
    expect(fragment.firstElementChild?.outerHTML).toBe('<meta itemprop="name" content="Lesson">')
    expect(fragment.querySelector("test-widget")?.innerHTML).toBe('<meta charset="utf-8"><p>Widget</p>')
    expect(editor.parseHTMLFragment('<meta charset="utf-8">', false, false).fragment.firstElementChild?.outerHTML).toBe('<meta charset="utf-8">')
  })

  it("handles a native plain-text paste into an empty document", () => {
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", "pasted text")
    const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>pasted text</p>")
    expect($.anchor).toBe(document.querySelector("p")?.firstChild)
    expect($.anchorOffset).toBe(11)
  })

  it("handles a native plain-text paste at a trailing gap", () => {
    document.body.innerHTML = "<p>existing</p>"
    $.selectGap(document.body.firstElementChild!)
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/plain", "pasted")
    const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe("<p>existing</p><p>pasted</p>")
  })

  it("unwraps generic sections at the document root on native paste", () => {
    document.body.replaceChildren()
    $.move(document.body)
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/html", "<section><header><h1>Heading</h1></header><article><p>Body</p></article></section>")
    const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe('<h1 id="heading">Heading</h1><p>Body</p>')
  })

  it("fills the DOM with correct HTML clipboard content", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "test",
      "text/html": "<p>hello world</p>"
    })])
    $.move(document.body.firstElementChild!)
    await editor.features.manipulation.paste()
    expectBodyToBe("<p>hello world</p>")
  })
  it.each(["move selection", "replace target", "disable and re-enable"])("discards a delayed clipboard read after %s", async change => {
    document.body.innerHTML = "<p>First</p><p>Second</p>"
    const [first, second] = Array.from(document.body.querySelectorAll("p"))
    $.move(first.firstChild!, 1)
    let resolve!: (items: ClipboardItem[]) => void
    vi.spyOn(navigator.clipboard, "read").mockImplementation(() => new Promise(complete => { resolve = complete }))
    try {
      const pending = editor.features.manipulation.paste()
      if(change === "move selection") $.move(second.firstChild!, 1)
      if(change === "replace target") first.replaceWith(first.cloneNode(true))
      if(change === "disable and re-enable") {
        editor.features.manipulation.disable()
        editor.features.manipulation.enable()
      }
      resolve([new ClipboardItem({"text/plain": "Clipboard"})])
      expect(await pending).toBe(false)
      expectBodyToBe("<p>First</p><p>Second</p>")
    }
    finally { vi.mocked(navigator.clipboard.read).mockRestore() }
  })
  it("replaces the selected element with clipboard content", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "new",
      "text/html": "<p>new</p>"
    })])
    document.body.innerHTML = "<p>old</p>"
    $.selectElement(document.body.firstElementChild!)
    await editor.features.manipulation.paste()
    expectBodyToBe("<p>new</p>")
  })
  it("pastes plain text into the initial paragraph", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "test"
    })])
    $.move(document.body.firstElementChild!)
    await editor.features.manipulation.paste()
    expectBodyToBe("<p>test</p>")
  })

  it("does not parse markup characters from a plain-text clipboard flavor", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "<b>text</b>"
    })])
    $.move(document.body.firstElementChild!)

    await editor.features.manipulation.paste()

    expectBodyToBe("<p>&lt;b&gt;text&lt;/b&gt;</p>")
  })
  it("replaces inline text without splitting its paragraph", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "new",
      "text/html": "<b>new</b>",
    })])
    document.body.innerHTML = "<p>hello</p>"
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 1, text, 4)

    await editor.features.manipulation.paste()

    expectBodyToBe("<p>h<b>new</b>o</p>")
  })
  it("inserts pasted heading text into the existing paragraph", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "Title",
      "text/html": "<h1>Title</h1>",
    })])
    document.body.innerHTML = "<p>hello</p>"
    $.move(document.querySelector("p")!.firstChild!, 2)

    await editor.features.manipulation.paste()

    expectBodyToBe('<p>heTitlello</p>')
  })
  it("preserves a pasted custom element between paragraph halves", async () => {
    await navigator.clipboard.write([new ClipboardItem({
      "text/plain": "Widget",
      "text/html": "<demo-widget>Widget</demo-widget>",
    })])
    document.body.innerHTML = "<p>hello</p>"
    $.move(document.querySelector("p")!.firstChild!, 2)

    await editor.features.manipulation.paste()

    expectNoFloat(document.querySelector("demo-widget") as HTMLElement)
    expectBodyToBe('<p>he</p><demo-widget>Widget</demo-widget><p>llo</p>')
    expect(document.querySelector("demo-widget")).not.toHaveAttribute("contenteditable")
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(document.querySelector("demo-widget"))
  })
  it("preserves plain-text line boundaries as soft breaks", async () => {
    await navigator.clipboard.write([new ClipboardItem({"text/plain": "one\ntwo"})])
    $.move(document.body.firstElementChild!)

    await editor.features.manipulation.paste()

    expectBodyToBe("<p>one<br>two</p>")
  })
  it("handles native paste consistently inside an ordinary text selection", () => {
    document.body.innerHTML = "<p>hello</p>"
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 1, text, 4)
    const clipboardData = new DataTransfer()
    clipboardData.setData("text/html", '<i class="◆text-selected external">new</i>')
    clipboardData.setData("text/plain", "new")
    const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expectBodyToBe('<p>h<i>new</i>o</p>')
  })
})
describe("setAttributes()", () => {
  it("authors Details open only through the explicit attribute action", () => {
    document.body.innerHTML = "<details><summary>More</summary><p>Body</p></details>"
    const details = document.querySelector("details")!
    editor.doc.syncFromDOM()
    const setOpen = (value: string | null) => editor.features.manipulation.actions.setElementAttribute({
      ...elementAttributeState(details, [0]), type: "setElementAttribute", name: "open", value,
    })

    details.open = true
    editor.doc.syncFromDOM()
    expect(editor.toHTML(true)).not.toContain(" open")
    setOpen("")
    expect(editor.toHTML(true)).toContain(' open=""')
    expect(details).not.toHaveClass("◆details-temporary-open")

    details.open = false
    editor.doc.syncFromDOM()
    expect(editor.toHTML(true)).toContain(' open=""')
    setOpen(null)
    expect(editor.toHTML(true)).not.toContain(" open")
    expect(details).not.toHaveClass("◆details-temporary-closed")
  })

  it("can set a title attribute", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setAttributes({title: "test"})
    expect((document.body.firstElementChild as HTMLElement).title).toEqual("test")
  })
  it("can remove an attribute by passing null", () => {
    document.body.innerHTML = `<p title="test">hello world</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setAttributes({title: null})
    expect((document.body.firstElementChild as HTMLElement)).not.toHaveAttribute("title")
  })
  it("preserves an empty value for boolean authored attributes", () => {
    document.body.innerHTML = "<details><summary>More</summary></details>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setAttributes({open: ""})
    expect(document.body.firstElementChild).toHaveAttribute("open", "")
  })
  it("accepts null removal through the action payload", () => {
    document.body.innerHTML = `<p title="test">hello world</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.actions.setAttributes({type: "setAttributes", attrs: {title: null}})
    expect(document.body.firstElementChild).not.toHaveAttribute("title")
  })
  it("can set and remove attributes in the same call", () => {
    document.body.innerHTML = `<p id="old">hello world</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setAttributes({title: "test", id: null})
    expect(document.body.firstElementChild).toHaveAttribute("title", "test")
    expect(document.body.firstElementChild).not.toHaveAttribute("id")
  })
  it("applies attributes to every element in a cross-block selection", () => {
    document.body.innerHTML = "<p>a</p><p>b</p>"
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.lastElementChild!.firstChild!, 1)
    editor.features.manipulation.setAttributes({title: "test"})
    expect(document.body.firstElementChild).toHaveAttribute("title", "test")
    expect(document.body.lastElementChild).toHaveAttribute("title", "test")
  })
  it("does not affect elements outside the selection", () => {
    document.body.innerHTML = "<p>a</p><p>b</p><p>c</p>"
    $.selectElement(document.body.children.item(1)!)
    editor.features.manipulation.setAttributes({title: "test"})
    expect(document.body.children.item(0)).not.toHaveAttribute("title")
    expect(document.body.children.item(1)).toHaveAttribute("title", "test")
    expect(document.body.children.item(2)).not.toHaveAttribute("title")
  })

  it.each(["script", "style"])("does not mutate a selected <%s> through the bulk attribute command", localName => {
    const element = document.createElement(localName)
    document.body.replaceChildren(element)
    $.selectElement(element)

    expect(() => editor.features.manipulation.setAttributes({title: "changed"})).toThrow("not editable")
    expect(element).not.toHaveAttribute("title")
  })

  it("normalizes adjacent text nodes after a command", () => {
    document.body.innerHTML = "<p>a</p>"
    const p = document.body.firstElementChild!
    const first = p.firstChild!
    p.append(document.createTextNode("b"))
    $.move(first, 1)

    editor.features.manipulation.setAttributes({title: "test"})

    expect(p.childNodes).toHaveLength(1)
    expect(p.textContent).toBe("ab")
  })
})

describe("explicit multi-element selection editing", () => {
  const htmlNamespace = "http://www.w3.org/1999/xhtml"
  const selectionType = {localName: "p", namespaceURI: htmlNamespace}
  const selectOnCanvas = (elements: Element[]) => {
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    $.selectElements(elements)
  }

  it("projects common and mixed state by selected element type", () => {
    document.body.innerHTML = '<p id="one" title="shared" style="color: red; width: 10px">one</p><!--keep--><p id="two" title="shared" style="color: red; width: 20px">two</p><img alt="diagram"><p id="outside" title="outside">outside</p>'
    const paragraphs = document.querySelectorAll("p")
    const image = document.querySelector("img")!
    const outside = document.body.lastElementChild!
    selectOnCanvas([paragraphs[0], paragraphs[1], image])

    const states = editor.features.manipulation.getSelectedElementTypes(["color", "width", "display"])

    expect(states.map(({element, count}) => [element.localName, element.namespaceURI, count])).toEqual([
      ["p", htmlNamespace, 2], ["img", htmlNamespace, 1],
    ])
    const paragraphGroup = states.find(state => state.element.localName === "p")!
    expect(paragraphGroup.element.attributes).toMatchObject({title: "shared"})
    expect(paragraphGroup.element.attributes).not.toHaveProperty("id")
    expect(paragraphGroup.style.inline.color).toEqual({value: "red", priority: ""})
    expect(paragraphGroup.style.inline).not.toHaveProperty("width")
    expect(paragraphGroup.style.computed).toHaveProperty("display")
    expect(outside).toHaveAttribute("id", "outside")
    expect(document.body.childNodes[1]).toBeInstanceOf(Comment)
  })

  it("shares style reads and applies style changes across every explicitly selected element", () => {
    document.body.innerHTML = '<p id="one" style="color: red">one</p><p id="two" style="color: blue">two</p><img alt="diagram"><p id="outside">outside</p>'
    const [first, second, image] = Array.from(document.body.children)
    const outside = document.body.lastElementChild!
    selectOnCanvas([first, second, image])

    const mixed = editor.features.manipulation.getStyleState(["color"])
    expect(mixed.inline).not.toHaveProperty("color")
    editor.features.manipulation.setStyle({color: {value: "rebeccapurple", priority: "important"}})

    for(const element of [first, second, image]) {
      expect((element as HTMLElement).style.getPropertyValue("color")).toBe("rebeccapurple")
      expect((element as HTMLElement).style.getPropertyPriority("color")).toBe("important")
    }
    expect((outside as HTMLElement).style.color).toBe("")
    expect(editor.features.manipulation.getStyleState(["color"]).inline.color)
      .toEqual({value: "rebeccapurple", priority: "important"})
  })

  it("mutates only matching HTML elements in the current explicit selection and preserves surrounding DOM", () => {
    document.body.innerHTML = '<p id="first" title="old" data-keep="yes" style="color: red">one</p><!--keep--><p id="second" title="old" data-keep="yes">two</p><img alt="diagram"><svg xmlns="http://www.w3.org/2000/svg"></svg><p id="outside">outside</p>'
    const [first, second, image, svg] = Array.from(document.body.children)
    const svgParagraph = document.createElementNS("http://www.w3.org/2000/svg", "p")
    svgParagraph.id = "svg-p"
    svgParagraph.textContent = "vector"
    svg.append(svgParagraph)
    const outside = document.body.lastElementChild!
    selectOnCanvas([first, second, image, svgParagraph])

    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute", selectionType,
      name: "data-source", previousName: "title", value: "curriculum",
    })
    editor.features.manipulation.actions.setSelectedElementStyles({
      type: "setSelectedElementStyles", selectionType,
      styles: {"background-color": "gold", width: "120px"},
    })

    for(const paragraph of [first, second]) {
      expect(paragraph).toHaveAttribute("data-source", "curriculum")
      expect(paragraph).not.toHaveAttribute("title")
      expect(paragraph).toHaveAttribute("data-keep", "yes")
      expect(paragraph).toHaveStyle({backgroundColor: "gold", width: "120px"})
    }
    expect(image).toHaveAttribute("alt", "diagram")
    expect(image).not.toHaveAttribute("data-source")
    expect(svgParagraph).toHaveAttribute("id", "svg-p")
    expect(svgParagraph).not.toHaveAttribute("data-source")
    expect(outside).toHaveAttribute("id", "outside")
    expect(document.body.childNodes[1]).toBeInstanceOf(Comment)
    expect(document.body.children).toHaveLength(5)
  })

  it("preserves attribute namespaces when renaming qualified names and rejects unbound prefixes", () => {
    const svgNamespace = "http://www.w3.org/2000/svg"
    const xlinkNamespace = "http://www.w3.org/1999/xlink"
    const xmlnsNamespace = "http://www.w3.org/2000/xmlns/"
    const svg = document.createElementNS(svgNamespace, "svg")
    svg.setAttributeNS(xmlnsNamespace, "xmlns:xlink", xlinkNamespace)
    svg.setAttributeNS(xmlnsNamespace, "xmlns:ww", "urn:example:widget")
    svg.setAttributeNS(xlinkNamespace, "xlink:href", "original")
    document.body.replaceChildren(svg)
    const setAttribute = (name: string, previousName?: string) => editor.features.manipulation.actions.setElementAttribute({
      ...elementAttributeState(svg, [0]), type: "setElementAttribute",
      name, previousName, value: "updated",
    })

    setAttribute("xlink:label", "xlink:href")
    expect(svg.getAttributeNodeNS(xlinkNamespace, "label")?.name).toBe("xlink:label")
    expect(svg.hasAttribute("xlink:href")).toBe(false)

    setAttribute("ww:reference", "xlink:label")
    expect(svg.getAttributeNodeNS("urn:example:widget", "reference")?.name).toBe("ww:reference")
    expect(svg.hasAttribute("xlink:label")).toBe(false)

    setAttribute("href", "ww:reference")
    expect(svg.getAttributeNode("href")?.namespaceURI).toBeNull()
    expect(svg.hasAttribute("ww:reference")).toBe(false)

    expect(() => setAttribute("missing:reference", "href")).toThrow(/namespace prefix is not bound/)
    expect(svg.getAttribute("href")).toBe("updated")
    expect(svg.hasAttribute("missing:reference")).toBe(false)
  })

  it("uses the current selection and safely ignores disconnected members", () => {
    document.body.innerHTML = '<p id="first">one</p><p id="second">two</p><p id="third">three</p>'
    const [first, second, third] = Array.from(document.body.children)
    selectOnCanvas([first, second])
    $.selectElements([second, third])

    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute", selectionType, name: "title", value: "current",
    })
    expect(second).toHaveAttribute("title", "current")
    expect(third).toHaveAttribute("title", "current")
    expect(first).not.toHaveAttribute("title")

    third.remove()
    expect(() => editor.features.manipulation.actions.setSelectedElementStyles({
      type: "setSelectedElementStyles", selectionType, styles: {color: "red"},
    })).not.toThrow()
    expect((first as HTMLElement).style.color).toBe("")
  })

  it("changes and clears website zoom without changing its figure or other declarations", () => {
    document.body.innerHTML = '<blockquote><figure style="zoom: 90%"><!--keep--><iframe style="width: 300px; height: 160px; max-width: 100%"></iframe><figcaption>Lesson</figcaption></figure><iframe></iframe></blockquote>'
    const figure = document.querySelector("figure")!
    const [website, sibling] = document.querySelectorAll("iframe")
    $.selectElement(figure)

    const manipulation = editor.features.manipulation
    const selectionType = {localName: "iframe", namespaceURI: htmlNamespace}
    const setZoom = (zoom: string | null) => manipulation.actions.setSelectedElementStyles({
      type: "setSelectedElementStyles", selectionType, styles: {zoom},
    })
    const state = () => manipulation.getSelectedElementTypes().find(group => group.element.localName === "iframe")!.style
    expect(setZoom("75%")).toBe(true)
    expect(state().inline.zoom?.value).toBe("75%")
    expect(website.style.width).toBe("400px")
    expect(parseFloat(website.style.height) * .75).toBeCloseTo(160)
    expect(website.style.maxWidth).toBe("100%")
    expect(editor.toHTML()).toContain("zoom: 75%")
    expect(setZoom("150%")).toBe(true)
    expect(website.style.width).toBe("200px")
    expect(parseFloat(website.style.height) * 1.5).toBeCloseTo(160)
    expect(setZoom(null)).toBe(true)
    expect(state().inline.zoom).toBeUndefined()
    expect(website.style.width).toBe("300px")
    expect(parseFloat(website.style.height)).toBeCloseTo(160)
    expect(sibling.hasAttribute("style")).toBe(false)
    expect(figure.getAttribute("style")).toBe("zoom: 90%")
    expect(figure.firstChild).toBeInstanceOf(Comment)
  })

  it("does not apply a type-specific mutation to another selected element type", () => {
    document.body.innerHTML = '<p id="outside">one</p><img id="only" alt="diagram">'
    const image = document.querySelector("img")!
    $.selectElement(image)

    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute", selectionType, name: "title", value: "ignored",
    })
    editor.features.manipulation.actions.setSelectedElementStyles({
      type: "setSelectedElementStyles", selectionType, styles: {color: "red"},
    })

    expect(image).not.toHaveAttribute("title")
    expect((image as HTMLElement).style.color).toBe("")
  })

  it("projects and edits the paragraph and its ancestors at a collapsed text caret", () => {
    document.body.innerHTML = '<blockquote id="quote"><figure id="container"><p id="target">hello</p></figure></blockquote>'
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 2)

    const states = editor.features.manipulation.getSelectedElementTypes()
    expect(states.map(state => [state.element.localName, state.count])).toEqual(expect.arrayContaining([
      ["p", 1], ["figure", 1], ["blockquote", 1],
    ]))
    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute", selectionType, name: "title", value: "selected",
    })

    expect(document.querySelector("#target")).toHaveAttribute("title", "selected")
    expect(document.querySelector("#container")).not.toHaveAttribute("title")
  })

  it("projects an atomic widget host instead of its internal descendants", () => {
    document.body.innerHTML = '<section><demo-widget id="widget"><span id="inside">inside</span></demo-widget></section>'
    const text = document.querySelector("#inside")!.firstChild!
    $.selectRange(text, 0, text, 2)

    const states = editor.features.manipulation.getSelectedElementTypes()
    expect(states.map(state => state.element.localName)).toContain("demo-widget")
    expect(states.map(state => state.element.localName)).not.toContain("span")
    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute",
      selectionType: {localName: "demo-widget", namespaceURI: htmlNamespace},
      name: "title", value: "host",
    })

    expect(document.querySelector("demo-widget")).toHaveAttribute("title", "host")
    expect(document.querySelector("#inside")).not.toHaveAttribute("title")
  })

  it("groups and edits all authored containers intersected across nested sections", () => {
    document.body.innerHTML = '<blockquote id="first-section"><p id="first"><span>one</span><!--keep--></p></blockquote><blockquote id="second-section"><p id="second"><em>two</em></p></blockquote>'
    const [firstText, secondText] = [document.querySelector("span")!.firstChild!, document.querySelector("em")!.firstChild!]
    $.selectRange(firstText, 0, secondText, 3)

    const states = editor.features.manipulation.getSelectedElementTypes()
    expect(states.map(state => [state.element.localName, state.count])).toEqual(expect.arrayContaining([
      ["p", 2], ["blockquote", 2], ["span", 1], ["em", 1],
    ]))
    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute", selectionType, name: "data-selected", value: "yes",
    })
    editor.features.manipulation.actions.setSelectedElementStyles({
      type: "setSelectedElementStyles", selectionType: {localName: "blockquote", namespaceURI: htmlNamespace},
      styles: {"background-color": "gold"},
    })

    expect(document.querySelector("#first")).toHaveAttribute("data-selected", "yes")
    expect(document.querySelector("#second")).toHaveAttribute("data-selected", "yes")
    expect(document.querySelector("#first-section")).toHaveStyle({backgroundColor: "gold"})
    expect(document.querySelector("#second-section")).toHaveStyle({backgroundColor: "gold"})
    expect(document.querySelector("#first-section")!.firstChild!.firstChild!.nextSibling).toBeInstanceOf(Comment)
  })

  it("records matching element mutations as one undoable change", async () => {
    document.body.innerHTML = '<p id="one">one</p><p id="two">two</p><img alt="diagram">'
    const [first, second, image] = Array.from(document.body.children)
    selectOnCanvas([first, second, image])
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    editor.features.manipulation.actions.setSelectedElementAttribute({
      type: "setSelectedElementAttribute", selectionType, name: "title", value: "selected",
    })
    expect(first).toHaveAttribute("title", "selected")
    expect(second).toHaveAttribute("title", "selected")
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain('title="selected"')
    editor.doc.undo()
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain('title="selected"')
    editor.doc.redo()
    expect(sharedDOMBody(editor.doc.doc).toString()).toMatch(/<p id="one"[^>]*title="selected"/)
    expect(sharedDOMBody(editor.doc.doc).toString()).toMatch(/<p id="two"[^>]*title="selected"/)
  })
})

describe("text input normalization", () => {
  it("normalizes adjacent text nodes after text input", () => {
    document.body.innerHTML = "<p>ab</p>"
    const p = document.body.firstElementChild!
    const second = (p.firstChild as Text).splitText(1)
    $.move(second, 0)

    document.dispatchEvent(new Event("input", {bubbles: true}))

    expect(p.childNodes).toHaveLength(1)
    expect(p.textContent).toBe("ab")
  })
})
describe("setBlockType()", () => {
  it("does not change heading levels on a board", () => {
    try {
      document.body.innerHTML = '<blockquote class="ww-board-column"><h2>Title</h2><blockquote class="ww-board-card"><h3>Card heading</h3></blockquote></blockquote>'
      const heading = document.querySelector("h3")!
      $.move(heading.firstChild!)
      document.body.classList.add("ww-board")
      expect(editor.features.manipulation.setBlockType("h4")).toBe(0)
      expect(document.querySelector("h3")).toBe(heading)
    }
    finally { document.body.classList.remove("ww-board") }
  })

  it("changes only scoped headings in a mixed selection and preserves DOM and undo", () => {
    document.body.innerHTML = '<blockquote><h2 id="intro" class="lead"><b>Hello</b><!--keep--></h2><p>Paragraph</p><h3>Other level</h3><h2>Second</h2><test-widget><h2>Widget heading</h2></test-widget></blockquote>'
    const section = document.querySelector("blockquote")!, first = document.querySelector("h2")!
    const children = Array.from(first.childNodes)
    const paragraph = document.querySelector("p"), other = document.querySelector("h3"), widget = document.querySelector("test-widget")
    $.selectRange(section, 0, section, section.childNodes.length)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const converted = editor.features.manipulation.setBlockType("h6", {localName: "h2", namespaceURI: "http://www.w3.org/1999/xhtml"})
    expect(converted).toBe(2)
    const replacement = document.querySelector("h6")!
    expect(replacement.id).toBe("intro")
    expect(replacement).toHaveClass("lead")
    expect(Array.from(replacement.childNodes)).toEqual(children)
    expect(document.querySelector("blockquote")).toBe(section)
    expect(document.querySelector("p")).toBe(paragraph)
    expect(document.querySelector("h3")).toBe(other)
    expect(widget!.innerHTML).toBe("<h2>Widget heading</h2>")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(document.querySelectorAll("blockquote > h2")).toHaveLength(2)
    editor.doc.redo()
    expect(document.querySelectorAll("blockquote > h6")).toHaveLength(2)
  })

  it("does nothing when the scoped heading was replaced before the command", () => {
    document.body.innerHTML = '<h2>Heading</h2>'
    const heading = document.querySelector("h2")!
    $.move(heading.firstChild!)
    heading.replaceWith(document.createElement("p"))
    expect(editor.features.manipulation.setBlockType("h1", {localName: "h2", namespaceURI: "http://www.w3.org/1999/xhtml"})).toBe(0)
    expectBodyToBe("<p></p>")
  })

  it.each(["caret", "range", "node"])("converts paragraphs to heading text and back with a %s selection", selection => {
    document.body.innerHTML = '<blockquote><test-widget></test-widget><!--keep--><p id="intro" class="lead">  first\n<b>hello</b><br>tail</p></blockquote>'
    const section = document.querySelector("blockquote")!
    const paragraph = document.querySelector("p")!
    const children = Array.from(paragraph.childNodes)
    const siblings = Array.from(section.childNodes).slice(0, 2)
    const text = paragraph.querySelector("b")!.firstChild!
    if(selection === "node") $.selectElement(paragraph)
    else if(selection === "range") $.selectRange(text, 1, text, 4)
    else $.move(text, 2)

    for(const tag of ["h3", "p"] as const) {
      expect(editor.features.manipulation.setBlockType(tag)).toBe(1)
      const replacement = document.querySelector(tag)!
      expect(replacement.id).toBe("intro")
      expect(replacement).toHaveClass("lead")
      expect(Array.from(replacement.childNodes)).toEqual(children)
      expect(Array.from(section.childNodes).slice(0, 2)).toEqual(siblings)
      expect(document.querySelector("blockquote")).toBe(section)
      if(selection === "node") expect($.selectedElement).toBe(replacement)
      else {
        expect($.anchor).toBe(text)
        expect($.anchorOffset).toBe(selection === "range" ? 1 : 2)
        expect($.focus).toBe(text)
        expect($.focusOffset).toBe(selection === "range" ? 4 : 2)
      }
    }
  })

  it("supports collaboration undo and redo for paragraph/heading conversion", () => {
    document.body.innerHTML = '<p id="intro">  hello\nworld</p>'
    $.selectElement(document.querySelector("p")!)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.setBlockType("h3")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).toContain('<h3 id="intro">  hello\nworld</h3>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expectBodyToBe('<p id="intro">  hello\nworld</p>')
    editor.doc.redo()
    expectBodyToBe('<h3 id="intro">  hello\nworld</h3>')
  })

  it("converts a block while preserving authored attributes, inline DOM, and selection", () => {
    document.body.innerHTML = '<p id="intro" class="lead"><b>hello</b></p>'
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 4)

    const count = editor.features.manipulation.setBlockType("h2")

    expect(count).toBe(1)
    expectBodyToBe('<h2 id="intro" class="lead"><b>hello</b></h2>')
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect($.focus).toBe(text)
    expect($.focusOffset).toBe(4)
  })
  it("does not copy editor marker classes to a replacement block", () => {
    document.body.innerHTML = '<p class="authored ◆stale-marker"><b>hello</b></p>'
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 4)

    expect(editor.features.manipulation.setBlockType("h2")).toBe(1)

    const replacement = document.querySelector("h2")!
    expect(replacement).toHaveClass("authored")
    expect(replacement).not.toHaveClass("◆stale-marker")
  })

  it("preserves namespaced attributes on a replacement block", () => {
    document.body.innerHTML = "<p>hello</p>"
    const paragraph = document.querySelector("p")!
    paragraph.setAttributeNS("http://www.w3.org/XML/1998/namespace", "xml:lang", "de")
    $.move(paragraph.firstChild!, 1)

    expect(editor.features.manipulation.setBlockType("h2")).toBe(1)

    const language = document.querySelector("h2")!.getAttributeNode("xml:lang")
    expect(language?.namespaceURI).toBe("http://www.w3.org/XML/1998/namespace")
    expect(language?.value).toBe("de")
  })

  it("converts every selected leaf block without rebuilding their container", () => {
    document.body.innerHTML = "<blockquote><p>one</p><h1>two</h1><pre>three</pre></blockquote>"
    const section = document.querySelector("blockquote")!
    const first = section.firstElementChild!.firstChild!
    const last = section.lastElementChild!.firstChild!
    $.selectRange(first, 1, last, 3)

    editor.features.manipulation.setBlockType("h3")

    expectBodyToBe('<blockquote><h3 id="one">one</h3><h3 id="two">two</h3><h3 id="three">three</h3></blockquote>')
    expect(document.querySelector("blockquote")).toBe(section)
  })

  it("disallows converting paragraphs nested in list items to headings", () => {
    document.body.innerHTML = "<ol><li><p>one</p></li><li><p>two</p></li></ol>"
    const paragraphs = document.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 0, paragraphs[1].firstChild!, 3)

    editor.features.manipulation.setBlockType("h2")

    expectBodyToBe("<ol><li><p>one</p></li><li><p>two</p></li></ol>")
  })

  it("skips a replacement that would violate the parent content model", () => {
    document.body.innerHTML = "<ul><li>item</li></ul>"
    $.move(document.querySelector("li")!.firstChild!, 2)

    const count = editor.features.manipulation.setBlockType("p")

    expect(count).toBe(0)
    expectBodyToBe("<ul><li>item</li></ul>")
  })

  it("treats a selected custom element as atomic", () => {
    document.body.innerHTML = "<demo-widget><p>inside</p></demo-widget><p>outside</p>"
    $.selectElement(document.querySelector("demo-widget")!)

    const count = editor.features.manipulation.setBlockType("h2")

    expect(count).toBe(0)
    expectBodyToBe("<demo-widget><p>inside</p></demo-widget><p>outside</p>")
  })

  it("does not format light-DOM descendants of a custom element in a spanning selection", () => {
    document.body.innerHTML = "<p>before</p><demo-widget><p>inside</p></demo-widget><p>after</p>"
    $.selectRange(document.body, 0, document.body, 3)

    const count = editor.features.manipulation.setBlockType("h2")

    expect(count).toBe(2)
    expectBodyToBe('<h2 id="before">before</h2><demo-widget><p>inside</p></demo-widget><h2 id="after">after</h2>')
  })

  it("retains parent selector constraints when unfamiliar siblings are present", () => {
    document.body.innerHTML = '<address data-ww-attribution-name="Author"><p>contact</p><demo-widget></demo-widget></address>'
    $.move(document.querySelector("p")!.firstChild!, 2)

    const count = editor.features.manipulation.setBlockType("h2")

    expect(count).toBe(0)
    expectBodyToBe('<address data-ww-attribution-name="Author"><p>contact</p><demo-widget></demo-widget></address>')
  })

  it("formats the schema-provided initial paragraph", () => {
    $.move(document.body.firstElementChild!)

    editor.features.manipulation.actions.setBlockType({type: "setBlockType", tag: "h1"})

    expectBodyToBe('<h1 id="heading"></h1>')
    expect($.anchor).toBe(document.querySelector("h1"))
  })
})
describe("setStyle()", () => {
  it.each([
    ["<p>Text</p>", "8px"],
    ...["h1", "h2", "h3", "h4", "h5", "h6"].map(tag => [`<${tag}>Heading</${tag}>`, "8px"]),
    ["<ul><li>Item</li></ul>", "8px", "inside"],
    ['<ol style="list-style-position: outside !important"><li>Item</li></ol>', "8px", "inside"],
    ["<dl><dt>Term</dt><dd>Definition</dd></dl>", "8px"],
    ["<menu><li>Item</li></menu>", "8px", "inside"],
    ['<p is="demo-widget">Widget</p>', "13px"],
    ["<p popover>Popup</p>", "13px"],
    ["<blockquote>Quote</blockquote>", "13px"],
    ["<demo-widget>Widget</demo-widget>", "13px"],
  ])("sets eligible preset spacing for %s", (html, padding, markerPosition = "") => {
    document.body.innerHTML = `${html}<p>Unselected</p>`
    const element = document.body.firstElementChild as HTMLElement
    element.style.setProperty("padding", "13px", "important")
    const markerPriority = element.style.getPropertyPriority("list-style-position")
    $.selectElement(element)

    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, boxPreset: true, styles: {"background-color": "gold"}})

    expect(element).toHaveStyle({backgroundColor: "gold", padding})
    expect(element.style.getPropertyPriority("padding")).toBe("important")
    expect(element.style.getPropertyValue("list-style-position")).toBe(markerPosition)
    expect(element.style.getPropertyPriority("list-style-position")).toBe(markerPriority)
    expect(element.querySelector("[style]")).toBeNull()
    expect(element.nextElementSibling).not.toHaveAttribute("style")
  })

  it.each([
    '<audio controls></audio>',
    '<video controls></video>',
    '<picture><img src="photo.png"></picture>',
    '<svg viewBox="0 0 10 10"><rect width="10" height="10"></rect></svg>',
    '<p>Text</p>',
    '<demo-widget data-value="7"></demo-widget>',
  ])("moves decoration to the whole figure when captioning %s", html => {
    document.body.innerHTML = html
    const content = document.body.firstElementChild!
    content.setAttribute("style", "border-radius: 8px !important; box-shadow: 1px 1px 3px black; height: 90px")
    const children = Array.from(content.childNodes)
    $.selectElement(content)
    expect(editor.features.manipulation.setCaption("below")).toBe(true)
    const figure = document.querySelector("figure")!
    const {getStyleState, setStyle, resetStyle} = editor.features.manipulation.actions
    expect(getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("figure")
    expect(figure.style.borderRadius).toBe("8px")
    expect(figure.style.getPropertyPriority("border-radius")).toBe("important")
    expect(content.getAttribute("style")).toBe("height: 90px;")

    setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "red", "border-radius": "12px"}})
    expect(figure.style.backgroundColor).toBe("red")
    expect(figure.style.borderRadius).toBe("12px")
    resetStyle({type: "resetStyle", topLevel: true})
    expect(figure.hasAttribute("style")).toBe(false)
    expect(content.getAttribute("style")).toBe("height: 90px;")
    expect(figure.firstElementChild).toBe(content)
    expect(Array.from(content.childNodes)).toEqual(children)
  })

  it("reads and adopts legacy frame decoration on an explicit figure style edit", () => {
    document.body.innerHTML = '<blockquote><figure style="background-color: blue"><blockquote style="background-color: red; border-radius: 8px; width: 160px"><p>Text</p><!--keep--></blockquote><figcaption>Caption</figcaption></figure></blockquote>'
    const figure = document.querySelector("figure")!, content = figure.firstElementChild!
    const paragraph = content.querySelector("p")!
    $.move(paragraph.firstChild!, 1)
    const {getStyleState, setStyle} = editor.features.manipulation.actions
    const state = getStyleState({type: "getStyleState", topLevel: true, properties: ["border-radius", "background-color", "clip-path"]})
    expect(state.target?.localName).toBe("figure")
    expect(state.inline["border-radius"].value).toBe("8px")
    expect(state.inline["background-color"].value).toBe("blue")
    expect(content.getAttribute("style")).toContain("border-radius")
    setStyle({type: "setStyle", topLevel: true, styles: {"clip-path": "inset(5%)"}})
    expect(figure.style.clipPath).toBe("inset(5%)")
    expect(figure.style.borderRadius).toBe("8px")
    expect(figure.style.backgroundColor).toBe("blue")
    expect(content.getAttribute("style")).toBe("width: 160px;")
    expect(paragraph.textContent).toBe("Text")
    expect(content.lastChild?.nodeType).toBe(Node.COMMENT_NODE)
  })

  it("resets the figure without restyling multiple independently authored children", () => {
    document.body.innerHTML = '<figure style="background-color: blue"><p style="color:red">One</p><!--keep--><blockquote style="border:1px solid">Two</blockquote><figcaption>Caption</figcaption></figure>'
    const figure = document.querySelector("figure")!, aside = figure.querySelector("blockquote")!
    const markup = figure.innerHTML
    $.selectElement(aside)
    const {getStyleState, resetStyle} = editor.features.manipulation.actions
    expect(getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("figure")
    expect(resetStyle({type: "resetStyle", topLevel: true})).toBe(true)
    expect(figure.hasAttribute("style")).toBe(false)
    expect(figure.innerHTML).toBe(markup)
  })

  it("can reset a figure whose legacy decoration is entirely on its content", () => {
    document.body.innerHTML = '<figure><video controls style="padding:8px; width:180px"></video><figcaption>Caption</figcaption></figure>'
    const figure = document.querySelector("figure")!, player = figure.querySelector("video")!
    editor.features.selection.captureElement(player)
    const {getStyleState, resetStyle} = editor.features.manipulation.actions
    expect(getStyleState({type: "getStyleState", topLevel: true}).hasInlineStyles).toBe(true)
    expect(resetStyle({type: "resetStyle", topLevel: true})).toBe(true)
    expect(figure.hasAttribute("style")).toBe(false)
    expect(player.style.padding).toBe("")
    expect(player.style.width).toBe("180px")
  })

  it.each(["picture", "video"])("crops selected %s figure content without changing its caption, sources or siblings", media => {
    document.body.innerHTML = `<figure data-keep="yes"><!--keep--><${media}><!--source--><source src="movie.mp4" srcset="large.png 2x">${media === "picture" ? '<img src="small.png">' : 'Fallback'}</${media}><figcaption>Caption</figcaption></figure><p>Other</p>`
    const figure = document.querySelector("figure")!
    const target = document.querySelector<HTMLImageElement | HTMLVideoElement>(media === "picture" ? "img" : "video")!
    const caption = figure.querySelector("figcaption")!
    const source = figure.querySelector("source")!
    $.selectElement(figure)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    expect(editor.features.manipulation.setElementStyles(figure, {"clip-path": "inset(10% 20% 5% 0%)"})).toBe(true)
    expect(target.style.clipPath).toBe("inset(10% 20% 5% 0%)")
    expect(figure.hasAttribute("style")).toBe(false)
    expect(figure.querySelector("figcaption")).toBe(caption)
    expect(figure.querySelector("source")).toBe(source)
    expect(editor.features.manipulation.getStyleState(["clip-path"]).inline["clip-path"]?.value).toBe(target.style.clipPath)
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).toContain("clip-path")
    expect(changed).not.toContain("◆")
    expect(editor.doc.body.toString()).toContain("clip-path")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
    $.selectElement(document.querySelector("figure")!)
    editor.features.manipulation.setStyle({"clip-path": null})
    expect(document.querySelector(media === "picture" ? "img" : "video")!.hasAttribute("style")).toBe(false)
  })

  it("styles the rendered image inside a picture while preserving responsive sources and undo", () => {
    document.body.innerHTML = '<picture data-keep="yes"><!--keep--><source srcset="large.png 2x"><img src="small.png" style="object-fit:contain !important"></picture><p>Other</p>'
    const picture = document.querySelector("picture")!
    const image = picture.querySelector("img")!
    const source = picture.querySelector("source")!
    $.selectElement(picture)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    expect(editor.features.manipulation.getStyleState(["object-fit"]).inline["object-fit"])
      .toEqual({value: "contain", priority: "important"})
    editor.features.manipulation.setStyle({"object-fit": {value: "cover", priority: "important"}, "object-position": "top", width: "200px"})
    expect(picture).toHaveStyle({width: "200px"})
    expect(picture.style.objectFit).toBe("")
    expect(image.style.objectFit).toBe("cover")
    expect(image.style.objectPosition).toBe("top")
    expect(picture.querySelector("source")).toBe(source)
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("uses the current picture image and safely ignores a missing image", () => {
    document.body.innerHTML = '<picture><source srcset="large.png"><img src="old.png"></picture>'
    const picture = document.querySelector("picture")!
    $.selectElement(picture)
    const old = picture.querySelector("img")!
    const replacement = document.createElement("img")
    old.replaceWith(replacement)
    editor.features.manipulation.setStyle({"object-fit": "cover", "clip-path": "inset(10%)"})
    expect(replacement.style.objectFit).toBe("cover")
    expect(replacement.style.clipPath).toBe("inset(10%)")
    expect(old.style.objectFit).toBe("")
    replacement.remove()
    $.selectElement(picture)
    expect(editor.features.manipulation.setStyle({"object-fit": "contain", "clip-path": "inset(10%)"})).toBe(false)
    expect(picture.style.objectFit).toBe("")
    expect(editor.features.manipulation.getStyleState(["object-fit"]).inline["object-fit"]).toBeUndefined()
  })

  it.each([
    ["border-width", "4px", "4px", "solid", "black"],
    ["border-style", "dashed", "1px", "dashed", "black"],
    ["border-color", "red", "1px", "solid", "red"],
  ])("completes a border when %s is set", (property, value, width, line, color) => {
    document.body.innerHTML = "<p>Text</p>"
    const paragraph = document.body.firstElementChild as HTMLElement
    $.selectElement(paragraph)
    editor.features.manipulation.setStyle({[property]: value})
    const state = editor.features.manipulation.getStyleState(["border-width", "border-style", "border-color"])
    expect(state.inline["border-width"]?.value).toBe(width)
    expect(state.inline["border-style"]?.value).toBe(line)
    expect(state.inline["border-color"]?.value).toBe(color)
    for(const side of ["top", "right", "bottom", "left"]) {
      expect(paragraph.style.getPropertyValue(`border-${side}-width`)).toBe(width)
      expect(paragraph.style.getPropertyValue(`border-${side}-style`)).toBe(line)
      expect(paragraph.style.getPropertyValue(`border-${side}-color`)).toBe(color)
    }
  })
  it.each(["td", "th"])("completes only the chosen border on selected %s cells", localName => {
    document.body.innerHTML = `<table><tbody><tr><${localName}>A<!--keep--><test-widget></test-widget></${localName}><${localName}>B</${localName}><${localName}>C</${localName}></tr></tbody></table>`
    const cells = Array.from(document.querySelectorAll<HTMLTableCellElement>(localName))
    const contents = cells[0].innerHTML
    editor.features.table.selectCells(cells[0], cells[1])
    editor.features.manipulation.setStyle({"border-top-width": "4px"})
    for(const cell of cells.slice(0, 2)) {
      expect(cell.style.borderTopWidth).toBe("4px")
      expect(cell.style.borderTopStyle).toBe("solid")
      expect(cell.style.borderTopColor).toBe("black")
      for(const side of ["right", "bottom", "left"]) {
        for(const part of ["width", "style", "color"]) expect(cell.style.getPropertyValue(`border-${side}-${part}`)).toBe("")
      }
    }
    expect(cells[2].hasAttribute("style")).toBe(false)
    expect(cells[0].innerHTML).toBe(contents)
    editor.features.manipulation.setStyle({"border-top-width": null, "border-top-style": null, "border-top-color": null})
    expect(cells.every(cell => !cell.hasAttribute("style"))).toBe(true)
  })

  it.each([
    ["border-top-style", "dashed", "1px", "dashed", "black"],
    ["border-top-color", "red", "1px", "solid", "red"],
  ])("completes a single border when %s is set", (property, value, width, line, color) => {
    document.body.innerHTML = '<p style="border-bottom: 3px dotted green !important">Text</p>'
    const target = document.querySelector("p")!
    editor.features.manipulation.setElementStyles(target, {[property]: value})
    expect(target.style.borderTopWidth).toBe(width)
    expect(target.style.borderTopStyle).toBe(line)
    expect(target.style.borderTopColor).toBe(color)
    expect(target.style.borderBottomWidth).toBe("3px")
    expect(target.style.borderBottomStyle).toBe("dotted")
    expect(target.style.getPropertyPriority("border-bottom-width")).toBe("important")
    expect(target.style.borderLeftStyle).toBe("")
  })

  it("updates a shared border across row groups and undoes both cell changes together", () => {
    document.body.innerHTML = `<table style="border-collapse: collapse">
      <thead><tr><th id="heading" colspan="2" style="border-bottom: 4px dashed red">Heading</th></tr></thead>
      <tbody><tr><td id="first" style="border-top: 8px solid blue !important; border-left: 3px dotted green">A</td><td id="second">B</td></tr></tbody>
    </table>`
    const heading = () => document.querySelector<HTMLTableCellElement>("#heading")!
    const first = () => document.querySelector<HTMLTableCellElement>("#first")!
    const second = () => document.querySelector<HTMLTableCellElement>("#second")!
    editor.features.table.selectCells(heading())
    const before = editor.toHTML(true)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"border-bottom-width": "2px"}})
    expect(heading().style.borderBottomWidth).toBe("2px")
    for(const cell of [first(), second()]) {
      expect(cell.style.borderTopWidth).toBe("2px")
      expect(cell.style.borderTopStyle).toBe("dashed")
      expect(cell.style.borderTopColor).toBe("red")
    }
    expect(first().style.borderLeftWidth).toBe("3px")
    expect(first().style.getPropertyPriority("border-top-width")).toBe("important")
    expect(second().style.borderBottomWidth).toBe("")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(second().style.borderTopWidth).toBe("2px")
  })

  it.each(["ltr", "rtl"])("mirrors the physical side of a spanning cell in a %s table", direction => {
    document.body.innerHTML = `<table style="border-collapse: collapse; direction: ${direction}"><tbody>
      <tr><td id="source" rowspan="0">A</td><td id="first">B</td><td>C</td></tr>
      <tr><td id="second">D</td><td>E</td></tr>
    </tbody></table>`
    const source = document.querySelector<HTMLTableCellElement>("#source")!
    const side = direction === "ltr" ? "right" : "left"
    const opposite = direction === "ltr" ? "left" : "right"
    editor.features.manipulation.setElementStyles(source, {[`border-${side}-color`]: "red"})
    for(const cell of document.querySelectorAll<HTMLTableCellElement>("#first, #second")) {
      expect(cell.style.getPropertyValue(`border-${opposite}-color`)).toBe("red")
      expect(cell.style.getPropertyValue(`border-${side}-color`)).toBe("")
    }
    expect(document.querySelectorAll("td[style]")).toHaveLength(3)
    editor.features.manipulation.setElementStyles(source, {
      [`border-${side}-width`]: null, [`border-${side}-style`]: null, [`border-${side}-color`]: null,
    })
    expect(document.querySelectorAll("td[style]")).toHaveLength(0)
  })

  it("keeps cell borders independent when table borders are separate", () => {
    document.body.innerHTML = '<table style="border-collapse: separate"><tr><td>A</td></tr><tr><td>B</td></tr></table>'
    const [first, second] = document.querySelectorAll("td")
    editor.features.table.selectCells(first)
    editor.features.manipulation.setStyle({"border-bottom-style": "dashed"})
    expect(first.style.borderBottomStyle).toBe("dashed")
    expect(second.hasAttribute("style")).toBe(false)
  })

  it("preserves existing border sides and priority while filling missing parts", () => {
    document.body.innerHTML = '<p style="border-top: 3px dotted green !important; border-bottom-width: 7px">Text</p>'
    const paragraph = document.body.firstElementChild as HTMLElement
    $.selectElement(paragraph)
    editor.features.manipulation.setStyle({"border-color": "red"})
    expect(paragraph.style.borderTopWidth).toBe("3px")
    expect(paragraph.style.borderTopStyle).toBe("dotted")
    expect(paragraph.style.getPropertyPriority("border-top-width")).toBe("important")
    expect(paragraph.style.borderBottomWidth).toBe("7px")
    expect(paragraph.style.borderLeftWidth).toBe("1px")
    expect(paragraph.style.borderBottomStyle).toBe("solid")
    editor.features.manipulation.setStyle({"border-width": null})
    expect(paragraph.style.borderTopWidth).toBe("")
  })

  it("clears every border part together without disturbing other formatting", () => {
    document.body.innerHTML = '<p style="border-top: 3px dotted green !important; border-bottom-width: 7px; color: blue">Text</p>'
    const paragraph = document.body.firstElementChild as HTMLElement
    $.selectElement(paragraph)
    editor.features.manipulation.setStyle({"border-width": null, "border-style": null, "border-color": null})
    for(const side of ["top", "right", "bottom", "left"]) {
      for(const part of ["width", "style", "color"]) expect(paragraph.style.getPropertyValue(`border-${side}-${part}`)).toBe("")
    }
    expect(paragraph.style.color).toBe("blue")
    expect(paragraph.textContent).toBe("Text")
  })

  it("applies document-template background changes to html", () => {
    document.body.innerHTML = '<my-document role="document" style="width: 500px"><p>Text</p></my-document>'
    const root = document.body.firstElementChild as HTMLElement
    $.selectElement(root)
    editor.features.manipulation.setStyle({width: "20px", "background-color": "red"})
    expect(root.style.width).toBe("500px")
    expect(root.style.backgroundColor).toBe("")
    expect(document.documentElement.style.backgroundColor).toBe("red")
    editor.features.manipulation.setStyle({"--ww-prose-max": "60rem", "--unrelated": "10px"})
    expect(document.documentElement.style.getPropertyValue("--ww-prose-max")).toBe("60rem")
    expect(document.documentElement.style.getPropertyValue("--unrelated")).toBe("")
    document.documentElement.style.removeProperty("--ww-prose-max")
    expect(editor.features.manipulation.getStyleState().target).toMatchObject({localName: "html", documentRoot: true})
    expect(editor.features.manipulation.setElementStyles(root, {padding: "5px"})).toBe(false)
    editor.features.manipulation.setStyle({"background-color": null})
    expect(document.documentElement.style.backgroundColor).toBe("")
    expect(root.style.backgroundColor).toBe("")
    expect(root.style.width).toBe("500px")
    $.selectElement(root.firstElementChild!)
    editor.features.manipulation.setStyle({width: "20px"})
    expect(root.firstElementChild).toHaveStyle({width: "20px"})
  })

  it("adds document typography support to older embedded themes without replacing them", () => {
    const oldHead = document.head.innerHTML
    const oldStyle = document.documentElement.getAttribute("style")
    try {
      document.head.innerHTML = '<style data-ww-theme="base">p { color: purple }</style>'
      document.body.innerHTML = '<p>Text <a href="#x">Link</a></p>'
      $.selectElement(document.body)
      editor.features.manipulation.setStyle({"--ww-font-family": "serif", "--ww-font-size": "20px", "--ww-text-color": "red", "--ww-link-color": "blue"})
      expect(document.head.querySelector('style[data-ww-theme="base"]')?.textContent).toBe('p { color: purple }')
      expect(document.head.querySelectorAll('style[data-ww-theme-options]')).toHaveLength(1)
      expect(document.documentElement.outerHTML).toContain("--ww-font-family: serif")
      expect(document.documentElement.outerHTML).toContain("@layer webwriter-theme-options")
      editor.features.manipulation.setStyle({"--ww-font-family": "sans-serif"})
      expect(document.head.querySelectorAll('style[data-ww-theme-options]')).toHaveLength(1)
    }
    finally {
      document.head.innerHTML = oldHead
      if(oldStyle === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", oldStyle)
    }
  })

  it("applies saved theme styles to the document independently of the selection", () => {
    const previous = document.documentElement.getAttribute("style")
    try {
      document.body.innerHTML = '<p style="color: purple">Text</p>'
      const paragraph = document.querySelector("p")!
      $.selectElement(paragraph)
      editor.features.manipulation.actions.setDocumentThemeStyles({type: "setDocumentThemeStyles", styles: {
        "background-color": "gold", "--ww-prose-max": "60rem", color: "red",
      }})
      expect(document.documentElement.style.backgroundColor).toBe("gold")
      expect(document.documentElement.style.getPropertyValue("--ww-prose-max")).toBe("60rem")
      expect(paragraph.style.color).toBe("purple")
      expect(document.documentElement.style.color).not.toBe("red")
    }
    finally {
      if(previous === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", previous)
    }
  })

  it("replaces theme overrides left on the other document root by a layout change", () => {
    const rootStyle = document.documentElement.getAttribute("style")
    const bodyStyle = document.body.getAttribute("style")
    const bodyClass = document.body.className
    try {
      document.body.className = ""
      document.body.style.setProperty("--ww-text-color", "red")
      document.body.style.backgroundColor = "red"
      document.body.style.setProperty("--ww-theme-accent-1", "#112233")
      editor.features.manipulation.actions.setDocumentThemeStyles({type: "setDocumentThemeStyles", styles: {
        "--ww-text-color": "blue", "background-color": "white", "--ww-theme-accent-1": "#445566",
      }})
      expect(document.body.style.getPropertyValue("--ww-text-color")).toBe("")
      expect(document.body.style.backgroundColor).toBe("")
      expect(document.body.style.getPropertyValue("--ww-theme-accent-1")).toBe("")
      expect(document.documentElement.style.getPropertyValue("--ww-text-color")).toBe("blue")
      document.body.className = "ww-slides"
      editor.features.manipulation.actions.setDocumentThemeStyles({type: "setDocumentThemeStyles", styles: {"--ww-text-color": "green"}})
      expect(document.documentElement.style.getPropertyValue("--ww-text-color")).toBe("")
      expect(document.body.style.getPropertyValue("--ww-text-color")).toBe("green")
    }
    finally {
      document.body.className = bodyClass
      if(rootStyle === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", rootStyle)
      if(bodyStyle === null) document.body.removeAttribute("style")
      else document.body.setAttribute("style", bodyStyle)
    }
  })

  it("restores Standard by clearing theme overrides on both roots while preserving other styles", () => {
    const rootStyle = document.documentElement.getAttribute("style")
    const bodyStyle = document.body.getAttribute("style")
    try {
      document.documentElement.style.setProperty("--ww-theme-accent-1", "#112233")
      document.documentElement.style.setProperty("--ww-text-color", "red")
      document.documentElement.style.setProperty("--other", "keep")
      document.body.style.setProperty("--ww-text-color", "blue")
      document.body.style.backgroundColor = "red"
      document.body.style.setProperty("--other", "keep")
      editor.features.manipulation.actions.setDocumentThemeStyles({type: "setDocumentThemeStyles",
        styles: Object.fromEntries(documentThemeProperties.map(name => [name, null]))})
      for(const root of [document.documentElement, document.body]) {
        expect(documentThemeProperties.every(name => !root.style.getPropertyValue(name))).toBe(true)
        expect(root.style.getPropertyValue("--other")).toBe("keep")
      }
    }
    finally {
      if(rootStyle === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", rootStyle)
      if(bodyStyle === null) document.body.removeAttribute("style")
      else document.body.setAttribute("style", bodyStyle)
    }
  })

  it.each(["document", "slides"])("keeps theme accents on html in %s layout and supports undo", async mode => {
    const previous = document.documentElement.getAttribute("style")
    const bodyClass = document.body.className
    try {
      document.body.className = mode === "slides" ? "ww-slides" : ""
      document.body.innerHTML = '<p>Text</p><unfamiliar-widget><!--keep--><p>Widget</p></unfamiliar-widget>'
      $.move(document.body.firstElementChild!)
      await new Promise<void>(resolve => setTimeout(resolve))
      document.documentElement.style.removeProperty("--ww-theme-accent-2")
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      editor.features.manipulation.actions.setDocumentThemeStyles({type: "setDocumentThemeStyles", styles: {"--ww-theme-accent-2": "#123456"}})
      await new Promise<void>(resolve => setTimeout(resolve))
      expect(document.documentElement.style.getPropertyValue("--ww-theme-accent-2")).toBe("#123456")
      expect(editor.features.manipulation.getStyleState(["--ww-theme-accent-2"], document.body, false).inline["--ww-theme-accent-2"]?.value).toBe("#123456")
      expect(document.querySelector("unfamiliar-widget")!.innerHTML).toBe("<!--keep--><p>Widget</p>")
      editor.doc.undo()
      expect(document.documentElement.style.getPropertyValue("--ww-theme-accent-2")).toBe("")
    }
    finally {
      document.body.className = bodyClass
      if(previous === null) document.documentElement.removeAttribute("style")
      else document.documentElement.setAttribute("style", previous)
    }
  })

  describe("contentful widget preset scope", () => {
    beforeEach(() => {
      editor.schema.extendWidgets([
        {tagName: "webwriter-pages", editingConfig: {content: "webwriter-page+"}},
        {tagName: "webwriter-page", editingConfig: {content: "flow*"}},
      ])
      document.body.innerHTML = '<section><webwriter-pages><webwriter-page><h2>Heading</h2><!--keep--><p>Paragraph</p><p>Untouched</p></webwriter-page><webwriter-page><p>Other page</p></webwriter-page></webwriter-pages></section><p>Outside</p>'
    })

    it.each(["h2", "p"])("styles the authored %s at the caret without styling its widget ancestors", tag => {
      const block = document.querySelector<HTMLElement>(tag)!
      const text = block.firstChild!
      $.move(text, 2)
      const manipulation = editor.features.manipulation
      expect(manipulation.topLevelStyleTarget).toBe(block)
      expect(manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe(tag)
      manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold", padding: "8px"}})
      expect(block).toHaveStyle({backgroundColor: "gold", padding: "8px"})
      expect(document.querySelectorAll("section[style], webwriter-pages[style], webwriter-page[style]")).toHaveLength(0)
      expect(document.querySelectorAll("[style]")).toHaveLength(1)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(2)
    })

    it.each([false, true])("styles only selected authored blocks inside a widget (backward: %s)", backward => {
      const page = document.querySelector("webwriter-page")!
      const heading = page.querySelector("h2")!, paragraph = page.querySelector("p")!
      $.selectRange(backward ? paragraph.firstChild! : heading.firstChild!, 1,
        backward ? heading.firstChild! : paragraph.firstChild!, 3)
      const manipulation = editor.features.manipulation
      manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold", padding: "8px"}})
      expect(heading).toHaveStyle({backgroundColor: "gold", padding: "8px"})
      expect(paragraph).toHaveStyle({backgroundColor: "gold", padding: "8px"})
      expect(page.lastElementChild).not.toHaveAttribute("style")
      expect(document.querySelectorAll("section[style], webwriter-pages[style], webwriter-page[style]")).toHaveLength(0)
      expect(document.querySelectorAll("[style]")).toHaveLength(2)
      manipulation.actions.resetStyle({type: "resetStyle", topLevel: true})
      expect(heading).not.toHaveAttribute("style")
      expect(paragraph).not.toHaveAttribute("style")
      expect(page.innerHTML).toContain("<!--keep-->")
    })

    it.each(["webwriter-page", "webwriter-pages"])("styles an explicitly selected whole %s", tag => {
      const widget = document.querySelector(tag)!
      $.selectElement(widget)
      const manipulation = editor.features.manipulation
      expect(manipulation.topLevelStyleTarget).toBe(widget)
      manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold", padding: "8px"}})
      expect(widget).toHaveStyle({backgroundColor: "gold", padding: "8px"})
      expect(document.querySelectorAll("[style]")).toHaveLength(1)
      expect(widget.querySelector("h2, p")).not.toHaveAttribute("style")
      expect(widget.parentElement).not.toHaveAttribute("style")
    })
  })

  it.each(["blockquote", "figure", "demo-widget"])("styles the top-level %s from nested content in the Edit toolbox", tag => {
    document.body.innerHTML = `<${tag}><blockquote><p style="color: blue">hello</p></blockquote></${tag}><p>other</p>`
    const outer = document.body.firstElementChild!
    const paragraph = outer.querySelector("p")!
    $.move(paragraph.firstChild!, 2)

    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {color: "red", padding: "4px"}})

    expect(outer).toHaveStyle({color: "red", padding: "4px"})
    expect(paragraph).toHaveStyle({color: "blue"})
    expect(outer.firstElementChild).not.toHaveAttribute("style")
    expect(editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe(tag)
  })

  it("resets all top-level inline styles without changing nested content and supports undo", () => {
    document.body.innerHTML = '<blockquote id="target" style="color: red; --custom: 1; rotate: 30deg"><p style="color: blue">hello</p></blockquote><p style="opacity: 0.5">other</p>'
    const target = document.body.firstElementChild!
    $.move(target.querySelector("p")!.firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).hasInlineStyles).toBe(true)
    editor.features.manipulation.actions.resetStyle({type: "resetStyle", topLevel: true})
    expect(target).not.toHaveAttribute("style")
    expect(target.querySelector("p")).toHaveAttribute("style", "color: blue")
    expect(document.body.lastElementChild).toHaveAttribute("style", "opacity: 0.5")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(target).toHaveAttribute("style", "color: red; --custom: 1; rotate: 30deg")
    editor.doc.redo()
    expect(target).not.toHaveAttribute("style")
  })

  it("resets differently styled sibling targets from the same selection", () => {
    document.body.innerHTML = '<p style="color: red">one</p><!--keep--><p style="font-family: serif; --custom: 1">two</p><p style="opacity: 0.5">three</p>'
    const paragraphs = Array.from(document.querySelectorAll("p"))
    $.selectRange(paragraphs[0].firstChild!, 1, paragraphs[1].firstChild!, 1)
    const manipulation = editor.features.manipulation
    const state = manipulation.actions.getStyleState({type: "getStyleState", topLevel: true})
    expect(state.inline).toEqual({})
    expect(state.hasInlineStyles).toBe(true)
    manipulation.actions.resetStyle({type: "resetStyle", topLevel: true})
    expect(paragraphs[0]).not.toHaveAttribute("style")
    expect(paragraphs[1]).not.toHaveAttribute("style")
    expect(paragraphs[2]).toHaveAttribute("style", "opacity: 0.5")
    expect(document.body.childNodes[1]).toBeInstanceOf(Comment)
  })

  it("styles selected document contents without styling the document itself", () => {
    document.body.innerHTML = '<p style="color: red">one</p><!--keep--><blockquote><p>two</p></blockquote>'
    const children = Array.from(document.body.children)
    $.selectRange(document.body, 0, document.body, document.body.childNodes.length)
    const manipulation = editor.features.manipulation
    expect(manipulation.getSelectedElementTypes().map(group => group.element.localName)).toEqual(["p", "blockquote"])
    expect(manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("p")
    manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {padding: "4px"}})
    expect(children.every(child => (child as HTMLElement).style.padding === "4px")).toBe(true)
    expect(document.documentElement.style.padding).toBe("")
    expect(children[1].querySelector("p")!.getAttribute("style")).toBeNull()
  })

  it("addresses the elements a range overlaps among many blocks, in document order", () => {
    const far = (from: number) => Array.from({length: 30}, (_, index) => `<p class="far">far ${from + index}</p>`).join("")
    // The range starts inside a nested list item, passes bare text, a comment,
    // a widget (atomic: its light DOM is not addressed), an empty element and a
    // table, and ends at the start of a paragraph, whose content it does not reach.
    document.body.innerHTML = `${far(0)}<ul id="list"><li id="skipped">zero</li><li id="item"><b id="bold">one</b> two</li></ul>bare<!--keep-->`
      + '<demo-widget id="widget"><span id="inner">inner</span></demo-widget><blockquote id="empty"></blockquote>'
      + `<table id="table"><tbody id="body"><tr id="row"><td id="cell">cell</td></tr></tbody></table><p id="untouched">untouched</p>${far(30)}`
    const outside = new Set<Node>(document.querySelectorAll(".far"))
    const bold = document.querySelector("#bold")!, untouched = document.querySelector("#untouched")!
    const ids = () => editor.features.manipulation.selectedEditingElements().map(element => element.id)
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    try {
      $.selectRange(bold.firstChild!, 1, untouched, 0)
      expect(ids()).toEqual(["list", "item", "bold", "widget", "empty", "table", "body", "row", "cell"])
      $.selectRange(untouched, 0, bold.firstChild!, 1)
      expect(ids()).toEqual(["list", "item", "bold", "widget", "empty", "table", "body", "row", "cell"])
      expect(intersectsNode.mock.calls.some(([node]) => outside.has(node))).toBe(false)
    }
    finally { intersectsNode.mockRestore() }
    // A caret and a selected element keep their own resolution.
    $.move(bold.firstChild!, 1)
    expect(ids()).toEqual(["list", "item", "bold"])
    $.selectElement(document.querySelector("#widget")!)
    expect(ids()).toEqual(["widget"])
    expect(editor.features.manipulation.getSelectedElementTypes().map(group => group.element.localName)).toEqual(["demo-widget"])
  })

  it.each(["img", "demo-widget"])("keeps styling available for a capture-selected %s with a native top-level gap", tag => {
    document.body.innerHTML = `<${tag} style="opacity: 0.8"></${tag}><p>other</p>`
    const captured = document.body.firstElementChild!
    $.selectGap(captured, "before")
    editor.features.selection.captureElement(captured, {preserveNativeSelection: true})
    expect($.isGapSelection).toBe(true)
    const state = editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true})
    expect(state.target?.localName).toBe(tag)
    expect(state.inline.opacity?.value).toBe("0.8")
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {opacity: "0.5"}})
    expect(captured).toHaveStyle({opacity: "0.5"})
    expect(document.body).not.toHaveAttribute("style")

    captured.remove()
    $.selectGap(document.body.firstElementChild!, "before")
    expect(editor.features.manipulation.topLevelStyleTarget).toBeNull()
  })

  it("keeps captured widget styling on its top-level container", () => {
    document.body.innerHTML = '<blockquote><demo-widget></demo-widget></blockquote><p>other</p>'
    const container = document.body.firstElementChild!, widget = container.firstElementChild!
    $.selectGap(container, "before")
    editor.features.selection.captureElement(widget, {preserveNativeSelection: true})
    expect(editor.features.manipulation.topLevelStyleTarget).toBe(container)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {padding: "4px"}})
    expect(container).toHaveStyle({padding: "4px"})
    expect(widget).not.toHaveAttribute("style")
  })

  it("uses the top-level container below a document template", () => {
    document.body.innerHTML = '<demo-document role="document"><section><div><p>text</p></div></section></demo-document>'
    $.move(document.querySelector("p")!.firstChild!, 1)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {padding: "8px"}})
    expect(document.querySelector("section")).toHaveStyle({padding: "8px"})
    expect(document.body.firstElementChild).not.toHaveAttribute("style")
    expect(document.querySelector("div")).not.toHaveAttribute("style")
    $.selectGap(document.querySelector("section")!, "before")
    expect(editor.features.manipulation.topLevelStyleTarget).toBeNull()
  })

  it("disables top-level gap styling while preserving document styling", () => {
    document.body.innerHTML = '<blockquote><p>one</p></blockquote><p>two</p>'
    $.selectGap(document.body.lastElementChild!, "before")
    expect(editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target).toBeNull()
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "red"}})
    expect(document.body).not.toHaveAttribute("style")
    expect(document.body.firstElementChild).not.toHaveAttribute("style")

    $.selectElement(document.body)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "red"}})
    const state = editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["background-color"]})
    expect(state.target).toMatchObject({localName: "html", documentRoot: true})
    expect(state.inline["background-color"]).toEqual({value: "red", priority: ""})
    expect(document.documentElement).toHaveStyle({backgroundColor: "red"})
    expect(document.body).not.toHaveAttribute("style")
  })

  it("resolves a replaced top-level container from the current selection", () => {
    document.body.innerHTML = '<blockquote><p>old</p></blockquote>'
    $.move(document.querySelector("p")!.firstChild!, 1)
    const previous = editor.features.manipulation.topLevelStyleTarget!
    previous.replaceWith(document.createElement("figure"))
    document.querySelector("figure")!.innerHTML = '<div><p>new</p></div>'
    $.move(document.querySelector("p")!.firstChild!, 1)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {opacity: "0.5"}})
    expect(document.querySelector("figure")).toHaveStyle({opacity: "0.5"})
    expect(previous).not.toHaveAttribute("style")
  })

  it.each(["caret", "range", "summary", "inline"])("styles the details containing a %s selection in its summary", mode => {
    document.body.innerHTML = '<blockquote><details open><summary title="keep">Hello <b>world</b></summary><!--keep--><p>Body</p><test-widget></test-widget></details><p>Outside</p></blockquote>'
    const details = document.querySelector("details")!, summary = details.querySelector("summary")!
    const bold = summary.querySelector("b")!, body = details.querySelector("p")!, widget = details.querySelector("test-widget")!
    if(mode === "caret") $.move(bold.firstChild!, 2)
    else if(mode === "range") $.selectRange(summary.firstChild!, 2, bold.firstChild!, 3)
    else $.selectElement(mode === "summary" ? summary : bold)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true), manipulation = editor.features.manipulation
    expect(manipulation.styleTarget).toBe(details)
    expect(manipulation.topLevelStyleTarget).toBe(details)
    expect(manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("details")
    manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold", padding: "8px"}})
    expect(details).toHaveStyle({backgroundColor: "gold", padding: "8px"})
    expect(summary).not.toHaveAttribute("style")
    expect(body).not.toHaveAttribute("style")
    expect(widget).not.toHaveAttribute("style")
    expect(document.querySelector("blockquote")).not.toHaveAttribute("style")
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("keeps styling the details body separately when the selection is outside its summary", () => {
    document.body.innerHTML = '<details open><summary>Title</summary><p>Body</p></details>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph.firstChild!, 2)
    expect(editor.features.manipulation.styleTarget).toBe(paragraph)
  })

  it.each(["img", "picture"])("filters a selected %s inside Details without filtering its summary", tag => {
    editor.schema.extendWidgets([{tagName: "slide-widget", editingConfig: {content: "flow*"}}])
    const image = '<img src="table.png" alt="Table">'
    const content = tag === "img" ? image : `<figure><picture>${image}</picture><figcaption>Caption</figcaption></figure>`
    document.body.innerHTML = `<slide-widget><details open><summary style="color: teal">Table</summary><!--keep--><section>${content}<p>Other content</p></section></details></slide-widget>`
    const details = document.querySelector("details")!, summary = details.querySelector("summary")!
    const target = details.querySelector<HTMLElement>(tag)!
    const styleTarget = target.closest("figure") ?? target
    if(tag === "img") $.selectElement(target)
    else editor.features.selection.captureElement(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const {actions} = editor.features.manipulation
    const state = () => actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["filter"]})

    expect(state().target?.localName).toBe(styleTarget.localName)
    actions.setStyle({type: "setStyle", topLevel: true, styles: {filter: "grayscale(1)"}})

    expect(state().inline.filter?.value).toBe("grayscale(1)")
    expect(styleTarget.style.filter).toBe("grayscale(1)")
    if(styleTarget !== target) expect(target).not.toHaveAttribute("style")
    expect(details).not.toHaveAttribute("style")
    expect(styleTarget.parentElement).not.toHaveAttribute("style")
    expect(document.querySelector("slide-widget")).not.toHaveAttribute("style")
    expect(summary.getAttribute("style")).toBe("color: teal")
    expect(details.querySelector("p")).not.toHaveAttribute("style")
    const filtered = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(filtered)
  })

  it("uses the inner disclosure for a nested summary and preserves atomic widget selections", () => {
    document.body.innerHTML = '<details open><summary>Outer</summary><details open><summary>Inner <inline-widget>Widget</inline-widget></summary></details></details>'
    const disclosures = document.querySelectorAll("details"), widget = document.querySelector("inline-widget")!
    $.move(disclosures[1].querySelector("summary")!.firstChild!, 2)
    expect(editor.features.manipulation.styleTarget).toBe(disclosures[1])
    expect(editor.features.manipulation.topLevelStyleTarget).toBe(disclosures[1])
    $.selectElement(widget)
    expect(editor.features.manipulation.styleTarget).toBe(widget)
  })

  it.each([false, true])("styles selected sibling paragraphs in the Edit toolbox (backwards: %s)", backwards => {
    document.body.innerHTML = '<p style="color: blue">one</p><!--keep--><p><em>two</em></p><p>three</p>'
    const paragraphs = Array.from(document.querySelectorAll("p"))
    const first = paragraphs[0].firstChild!, second = paragraphs[1].firstElementChild!.firstChild!
    $.selectRange(backwards ? second : first, 1, backwards ? first : second, 1)
    const nodes = Array.from(document.body.childNodes)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const manipulation = editor.features.manipulation
    expect(manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("p")

    manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {
      "background-color": "gold", "border-width": "1px", "border-style": "solid", padding: "8px",
    }})

    expect(paragraphs[0]).toHaveStyle({backgroundColor: "gold", padding: "8px", color: "blue"})
    expect(paragraphs[1]).toHaveStyle({backgroundColor: "gold", padding: "8px"})
    expect(paragraphs[2]).not.toHaveAttribute("style")
    expect(document.body).not.toHaveAttribute("style")
    expect(Array.from(document.body.childNodes)).toEqual(nodes)
    expect(document.getSelection()?.toString()).toBe("net")
    const state = manipulation.actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["background-color", "color"]})
    expect(state.inline["background-color"]?.value).toBe("gold")
    expect(state.inline.color).toBeUndefined()
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toContain("◆")
    expect(JSON.stringify(editor.doc.body.toJSON())).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it.each([false, true])("skips blocks touched only at range boundaries (backwards: %s)", backwards => {
    document.body.innerHTML = '<p><b>Before<!--keep--></b></p><h4 style="color: navy"><em>Selected</em></h4><p><strong><!--keep-->After</strong></p>'
    const [before, selected, after] = Array.from(document.body.children) as HTMLElement[]
    const start = before.querySelector("b")!.firstChild!, end = after.querySelector("strong")!.lastChild!
    if(backwards) $.selectRange(end, 0, start, 6)
    else $.selectRange(start, 6, end, 0)
    const {actions} = editor.features.manipulation

    const state = actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["color"]})
    expect(state.target?.localName).toBe("h4")
    expect(state.inline.color?.value).toBe("navy")
    expect(editor.features.manipulation.getSelectedElementTypes().map(group => group.element.localName)).toEqual(["h4", "em"])
    actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold"}})
    actions.setBlockStyle({type: "setBlockStyle", styles: {"text-align": "center"}})

    expect(selected).toHaveStyle({backgroundColor: "gold", textAlign: "center"})
    expect(before).not.toHaveAttribute("style")
    expect(after).not.toHaveAttribute("style")
  })

  it("styles a structural sibling range below a document template without touching its next sibling", () => {
    document.body.innerHTML = '<demo-document role="document"><p>one</p><!--keep--><unknown-widget><p>private</p></unknown-widget><p>three</p></demo-document>'
    const root = document.body.firstElementChild!, widget = root.children[1]
    $.selectRange(root, 0, root, 3)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {padding: "8px"}})
    expect(root.children[0]).toHaveStyle({padding: "8px"})
    expect(widget).toHaveStyle({padding: "8px"})
    expect(widget.firstElementChild).not.toHaveAttribute("style")
    expect(root.children[2]).not.toHaveAttribute("style")
    expect(root).not.toHaveAttribute("style")
    expect(document.body).not.toHaveAttribute("style")
  })

  it("resolves selected siblings again after a remote removal", async () => {
    document.body.innerHTML = '<p>one</p><p>two</p><p>three</p>'
    $.selectRange(document.body, 0, document.body, 2)
    editor.doc.syncFromDOM()
    const manipulation = editor.features.manipulation
    expect(manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("p")
    const removed = document.body.firstElementChild!
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      sharedDOMBody(remote).delete(0, 1)
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
      await new Promise<void>(resolve => setTimeout(resolve))
      $.selectRange(document.body.firstElementChild!.firstChild!, 1, document.body.lastElementChild!.firstChild!, 2)
      manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {padding: "8px"}})
      expect(removed.isConnected).toBe(false)
      expect(removed).not.toHaveAttribute("style")
      expect(Array.from(document.querySelectorAll("p"))).toHaveLength(2)
      for(const paragraph of document.querySelectorAll("p")) expect(paragraph).toHaveStyle({padding: "8px"})
      expect(document.body).not.toHaveAttribute("style")
    }
    finally { remote.destroy() }
  })

  it.each(["relative", "absolute", "sticky"])("rejects %s positioning commands in document layout", position => {
    document.body.innerHTML = '<p style="position: relative; left: 12px">text</p>'
    const target = document.body.firstElementChild as HTMLElement
    $.selectElement(target)
    editor.features.manipulation.setStyle({position, color: "red"})
    expect(target.style.position).toBe("relative")
    expect(target.style.left).toBe("12px")
    expect(target.style.color).toBe("red")
    expect(editor.features.manipulation.setElementStyles(target, {position})).toBe(false)
    expect(editor.features.manipulation.getStyleState().context.positioning).toBe(false)
    document.body.classList.add("ww-canvas")
    expect(editor.features.manipulation.setElementStyles(target, {position})).toBe(true)
    expect(target.style.position).toBe(position)
    expect(editor.features.manipulation.getStyleState().context.positioning).toBe(true)
  })

  it("can set a style property", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setStyle({width: "50px"})
    expect(document.body.firstElementChild).toHaveStyle({width: "50px"})
  })
  it("can remove a property by passing the empty string", () => {
    document.body.innerHTML = `<p style="width: 50px">hello world</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setStyle({width: ""})
    expect(document.body.firstElementChild).not.toHaveStyle({width: "50px"})
  })
  it("can set multiple properties at once", () => {
    document.body.innerHTML = "<p>hello world</p>"
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setStyle({width: "10px", color: "red"})
    expect(document.body.firstElementChild).toHaveStyle({width: "10px", color: "red"})
  })
  it("merges with existing inline styles", () => {
    document.body.innerHTML = `<p style="color: red">hello world</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.manipulation.setStyle({width: "50px"})
    expect(document.body.firstElementChild).toHaveStyle({color: "red", width: "50px"})
  })
  it("styles the containing element for a collapsed text selection", () => {
    document.body.innerHTML = "<p>hello world</p>"
    const paragraph = document.body.firstElementChild!
    $.selectRange(paragraph.firstChild!, 4)

    editor.features.manipulation.setStyle({color: "red"})

    expect(paragraph).toHaveStyle({color: "red"})
  })
  it("styles an empty text container", () => {
    document.body.innerHTML = "<p></p>"
    const paragraph = document.body.firstElementChild!
    $.selectRange(paragraph)

    editor.features.manipulation.setStyle({"min-height": "20px"})

    expect(paragraph).toHaveStyle({minHeight: "20px"})
  })
  it("does not change root layout when the selection is a gap", () => {
    document.body.innerHTML = "<blockquote><p>one</p><p>two</p></blockquote>"
    const section = document.body.firstElementChild!
    $.selectGap(section.lastElementChild!, "before")

    editor.features.manipulation.setStyle({display: "grid"})

    expect(document.body).not.toHaveStyle({display: "grid"})
    expect(section).not.toHaveAttribute("style")
    expect(section.lastElementChild).not.toHaveAttribute("style")
  })
  it("styles the containing element for a same-node text range", () => {
    document.body.innerHTML = "<p>hello world</p>"
    const paragraph = document.body.firstElementChild!
    $.selectRange(paragraph.firstChild!, 1, paragraph.firstChild!, 5)

    editor.features.manipulation.setStyle({"line-height": "2"})

    expect(paragraph).toHaveStyle({lineHeight: "2"})
  })
  it("styles the common ancestor for a cross-node text range", () => {
    document.body.innerHTML = "<p><span>one</span><em>two</em></p>"
    const paragraph = document.body.firstElementChild!
    $.selectRange(paragraph.firstElementChild!.firstChild!, 1, paragraph.lastElementChild!.firstChild!, 2)

    editor.features.manipulation.setStyle({"text-align": "center"})

    expect(paragraph).toHaveStyle({textAlign: "center"})
    expect(paragraph.firstElementChild).not.toHaveAttribute("style")
    expect(paragraph.lastElementChild).not.toHaveAttribute("style")
  })
  it("skips a quote wrapper as the structural common ancestor across blocks", () => {
    document.body.innerHTML = "<blockquote><p>one</p><p>two</p></blockquote>"
    const section = document.body.firstElementChild!

    editor.features.manipulation.setStyle({"background-color": "gold"})

    expect(document.documentElement).toHaveStyle({backgroundColor: "gold"})
    expect(document.body).not.toHaveAttribute("style")
    expect(section).not.toHaveAttribute("style")
    expect(section.firstElementChild).not.toHaveAttribute("style")
  })
  it("applies paragraph styles to every selected block instead of their common ancestor", () => {
    document.body.innerHTML = '<blockquote><p style="color: red">one</p><p>two</p></blockquote>'
    const section = document.querySelector("blockquote")!
    const paragraphs = Array.from(document.querySelectorAll<HTMLElement>("p"))
    $.selectRange(paragraphs[0].firstChild!, 1, paragraphs[1].firstChild!, 2)

    const count = editor.features.manipulation.setBlockStyle({"text-align": "center", "line-height": "1.5"})

    expect(count).toBe(2)
    expect(section).not.toHaveAttribute("style")
    expect(paragraphs[0]).toHaveStyle({color: "red", textAlign: "center", lineHeight: "1.5"})
    expect(paragraphs[1]).toHaveStyle({textAlign: "center", lineHeight: "1.5"})
  })
  it("formats the schema-provided initial paragraph", () => {
    $.move(document.body.firstElementChild!)

    const count = editor.features.manipulation.setBlockStyle({"text-align": "center"})

    expect(count).toBe(1)
    expect(document.querySelector("p")).toHaveStyle({textAlign: "center"})
  })
  it("removes a paragraph style from every selected block", () => {
    document.body.innerHTML = '<p style="text-indent: 2em">one</p><p style="text-indent: 2em">two</p>'
    const paragraphs = Array.from(document.querySelectorAll<HTMLElement>("p"))
    $.selectRange(document.body, 0, document.body, 2)

    editor.features.manipulation.actions.setBlockStyle({
      type: "setBlockStyle",
      styles: {"text-indent": ""},
    })

    expect(paragraphs.every(paragraph => paragraph.style.textIndent === "")).toBe(true)
  })
  it("projects a shared paragraph declaration from a multi-block selection", () => {
    document.body.innerHTML = '<blockquote><p style="text-align: center">one</p><p style="text-align: center">two</p></blockquote>'
    const paragraphs = document.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 0, paragraphs[1].firstChild!, 3)

    const state = editor.features.manipulation.getStyleState(["text-align"])

    expect(state.target?.localName).toBe("html")
    expect(state.inline["text-align"]).toEqual({value: "center", priority: ""})
  })
  it("styles a quote after it is explicitly selected from the breadcrumb", () => {
    document.body.innerHTML = "<blockquote><p>one</p></blockquote>"
    const section = document.querySelector("blockquote")!
    $.move(document.querySelector("p")!.firstChild!, 1)
    editor.features.selection.actions.selectSection({type: "selectSection", path: [0]})

    editor.features.manipulation.setStyle({display: "grid"})

    expect(section).toHaveStyle({display: "grid"})
    expect(document.body).not.toHaveStyle({display: "grid"})
  })
  it("reports a mixed paragraph declaration as unset", () => {
    document.body.innerHTML = '<blockquote><p style="text-align: start">one</p><p style="text-align: end">two</p></blockquote>'
    const paragraphs = document.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 0, paragraphs[1].firstChild!, 3)

    const state = editor.features.manipulation.getStyleState(["text-align"])

    expect(state.inline).not.toHaveProperty("text-align")
    expect(state.computed["text-align"]).toBe("")
  })
  it("uses the authored widget host while capture is active", () => {
    document.body.innerHTML = "<demo-widget></demo-widget><p>other</p>"
    const widget = document.body.firstElementChild!
    editor.features.selection.captureElement(widget)
    $.selectRange(document.body.lastElementChild!.firstChild!, 2)

    editor.features.manipulation.setStyle({opacity: "0.5"})

    expect(widget).toHaveStyle({opacity: "0.5"})
    expect(document.body.lastElementChild).not.toHaveAttribute("style")
  })
  it("styles the table for an existing multi-cell selection", () => {
    document.body.innerHTML = "<table><tbody><tr><td>one</td><td>two</td></tr></tbody></table>"
    const table = document.body.firstElementChild as HTMLTableElement
    const cells = table.querySelectorAll("td")
    editor.features.table.selectCells(cells[0], cells[1])

    editor.features.manipulation.setStyle({"border-collapse": "collapse"})

    expect(table).toHaveStyle({borderCollapse: "collapse"})
  })
  it.each([false, true])("styles selected cells and mirrors their shared borders (Edit toolbox: %s)", topLevel => {
    document.body.innerHTML = '<blockquote><!--keep--><table><thead><tr><th colspan="2">Heading</th><th>Other</th></tr></thead><tbody><tr><td><p>one</p></td><td><demo-widget></demo-widget></td><td>three</td></tr></tbody></table></blockquote>'
    const table = document.querySelector("table")!
    const [heading, other, first, second, third] = Array.from(table.querySelectorAll("td, th")) as HTMLTableCellElement[]
    const children = Array.from(table.querySelectorAll("*"))
    editor.features.table.selectCells(heading, first)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel, styles: {
      "background-color": "gold", "border-color": "red", padding: "8px", color: {value: "blue", priority: "important"},
    }})

    for(const cell of [heading, first, second]) {
      expect(cell).toHaveStyle({backgroundColor: "gold", borderColor: "red", padding: "8px", color: "blue"})
      expect(cell.style.getPropertyPriority("color")).toBe("important")
    }
    for(const neighbor of [other, third]) {
      expect(neighbor).toHaveStyle({borderLeftWidth: "1px", borderLeftStyle: "solid", borderLeftColor: "red"})
      expect(neighbor.style.borderRightWidth).toBe("")
      expect(neighbor.style.backgroundColor).toBe("")
      expect(neighbor.style.padding).toBe("")
      expect(neighbor.style.color).toBe("")
    }
    for(const element of [table, document.querySelector("blockquote"), first.firstElementChild, second.firstElementChild]) {
      expect(element).not.toHaveAttribute("style")
    }
    expect(Array.from(table.querySelectorAll("*"))).toEqual(children)
    const state = editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel, properties: ["background-color", "padding", "color"]})
    expect(state.target?.localName).toBe("th")
    expect(state.inline.color).toEqual({value: "blue", priority: "important"})
    expect(state.inline.padding?.value).toBe("8px")
    editor.doc.syncFromDOM()
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.doc.undo()
    expect(document.querySelector("table [style]")).toBeNull()
    editor.doc.redo()
    expect(document.querySelectorAll('table [style*="background-color"]')).toHaveLength(3)
  })
  it("keeps an all-cell selection scoped to cells and reports mixed values", () => {
    document.body.innerHTML = '<table><tbody><tr><td style="padding: 4px; color: red">one</td><td style="padding: 4px; color: blue">two</td></tr></tbody></table>'
    const table = document.querySelector("table")!, cells = table.querySelectorAll("td")
    editor.features.table.selectCells(cells[0], cells[1])
    const state = editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true, properties: ["color", "padding"]})
    expect(state.inline).not.toHaveProperty("color")
    expect(state.computed).not.toHaveProperty("color")
    expect(state.inline.padding?.value).toBe("4px")
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {padding: null, "background-color": "gold"}})
    expect(table).not.toHaveAttribute("style")
    expect(Array.from(cells, cell => cell.style.padding)).toEqual(["", ""])
    expect(Array.from(cells, cell => cell.style.backgroundColor)).toEqual(["gold", "gold"])
  })
  it("scopes specialized cell styles to every selected cell of that type", () => {
    document.body.innerHTML = '<table><tbody><tr><td id="outer" style="vertical-align: bottom"><table id="nested"><tbody><tr><th>Heading</th><td style="vertical-align: top">one</td><td style="vertical-align: top">two</td><td>outside</td></tr></tbody></table></td></tr></tbody></table>'
    const cells = document.querySelectorAll<HTMLTableCellElement>("#nested td")
    editor.features.table.selectCells(document.querySelector("th")!, cells[1])
    const state = editor.features.manipulation.getSelectedElementTypes(["vertical-align"])
      .find(state => state.element.localName === "td")!
    expect(state.count).toBe(2)
    expect(state.style.inline["vertical-align"]?.value).toBe("top")
    editor.features.manipulation.actions.setSelectedElementStyles({type: "setSelectedElementStyles",
      selectionType: {localName: "td", namespaceURI: "http://www.w3.org/1999/xhtml"}, styles: {"vertical-align": "middle"}})
    expect(Array.from(cells, cell => cell.style.verticalAlign)).toEqual(["middle", "middle", ""])
    expect(document.querySelector<HTMLTableCellElement>("#outer")!.style.verticalAlign).toBe("bottom")
    expect(document.querySelector("th")).not.toHaveAttribute("style")
    expect(document.querySelector("table")).not.toHaveAttribute("style")
  })
  it.each([false, true])("styles the whole table without spreading layout styles to cells (Edit toolbox: %s)", topLevel => {
    document.body.innerHTML = '<blockquote><!--keep--><table><caption>Title</caption><thead><tr><th>Heading</th><th>Other</th></tr></thead><tbody><tr><td style="background: white">one<table><tbody><tr><td>Nested</td></tr></tbody></table></td><td><demo-widget><table><tbody><tr><td>Private</td></tr></tbody></table></demo-widget></td></tr></tbody></table></blockquote>'
    const table = document.querySelector("table")!
    const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>(":scope > thead > tr > th, :scope > tbody > tr > td"))
    const descendants = Array.from(table.querySelectorAll("*"))
    $.selectElement(table)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel, styles: {
      "background-color": "gold", color: "blue", "border-color": "red", padding: "8px", margin: "12px", width: "500px", "box-shadow": "0 4px 8px #0003", "border-radius": "4px",
    }})
    expect(table).toHaveStyle({backgroundColor: "gold", margin: "12px", width: "500px"})
    for(const cell of cells) {
      expect(cell).toHaveStyle({backgroundColor: "gold", color: "blue", borderColor: "red", padding: "8px"})
      for(const property of ["margin", "width", "box-shadow", "border-radius"]) expect(cell.style.getPropertyValue(property)).toBe("")
    }
    for(const element of descendants) {
      if(!cells.includes(element as HTMLTableCellElement)) expect(element).not.toHaveAttribute("style")
    }
    expect(table.parentElement).not.toHaveAttribute("style")
    expect(Array.from(table.querySelectorAll("*"))).toEqual(descendants)
    expect(editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel}).target?.localName).toBe("table")
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("table")?.getAttribute("style")).toBeNull()
    expect(document.querySelector("tbody td")?.getAttribute("style")).toBe("background: white")
    editor.doc.redo()
    expect(document.querySelector("table")?.style.backgroundColor).toBe("gold")
  })
  describe.each(["element", "capture"])("embedded image styles with %s selection", selection => {
    it.each([
      {name: "image in td", content: '<td><img src="small.png" alt="Image"></td>'},
      {name: "responsive picture in th", content: '<th><a href="#keep"><picture><!--keep--><source srcset="large.png 2x"><img src="small.png" alt="Image"></picture></a></th>'},
      {name: "image in nested table", content: '<td><table><tbody><tr><td><p><img src="small.png" alt="Image"></p></td></tr></tbody></table></td>'},
      {name: "captioned image in td", content: '<td><figure><picture><img src="small.png" alt="Image"></picture><figcaption>Caption</figcaption></figure></td>'},
    ])("styles only the $name and preserves its surrounding cells", ({content}) => {
      document.body.innerHTML = `<section><table><tbody><tr>${content}<td>Other cell</td></tr></tbody></table></section>`
      const image = document.querySelector<HTMLElement>("picture, img")!
      const target = image.closest<HTMLElement>("figure") ?? image
      if(selection === "capture") editor.features.selection.captureElement(image)
      else $.selectElement(image)
      const surrounding = Array.from(document.querySelectorAll("section, table, td, th, p, a, figcaption, source"))
        .map(element => ({element, html: element.getAttribute("style")}))
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      const before = editor.toHTML(true)
      const {actions} = editor.features.manipulation
      const styles = {"box-shadow": "0 2px 4px black", filter: "grayscale(1)", "border-width": "2px", "border-style": "solid", "border-color": "red"}
      const state = () => actions.getStyleState({type: "getStyleState", topLevel: true, properties: Object.keys(styles)})
      expect(editor.features.manipulation.topLevelStyleTarget).toBe(target)
      expect(state().target?.localName).toBe(target.localName)
      actions.setStyle({type: "setStyle", topLevel: true, styles})
      for(const [name, value] of Object.entries(styles)) {
        expect(target.style.getPropertyValue(name)).toBe(value)
        expect(state().inline[name]?.value).toBe(value)
      }
      for(const {element, html} of surrounding) expect(element.getAttribute("style")).toBe(html)
      if(target !== image) expect(image).not.toHaveAttribute("style")
      editor.doc.syncFromDOM()
      const changed = editor.toHTML(true)
      expect(changed).not.toContain("◆")
      expect(sharedDOMBody(editor.doc.doc).toString()).toContain("grayscale(1)")
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(before)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(changed)
    })
  })

  it("styles the current cell from a caret inside nested cell content", () => {
    document.body.innerHTML = '<section><table><tbody><tr><td><p><b>one</b></p></td><td>two</td></tr></tbody></table></section>'
    $.move(document.querySelector("b")!.firstChild!, 1)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold"}})
    expect(document.querySelector("td")).toHaveStyle({backgroundColor: "gold"})
    for(const element of document.querySelectorAll("section, table, p, b, td + td")) expect(element).not.toHaveAttribute("style")
    expect(editor.features.manipulation.actions.getStyleState({type: "getStyleState", topLevel: true}).target?.localName).toBe("td")
  })
  it("resolves the selected rectangle again after direct cell replacement", () => {
    document.body.innerHTML = '<table><tbody><tr><td>one</td><td>two</td><td>three</td></tr></tbody></table>'
    const [first, middle, last] = Array.from(document.querySelectorAll("td"))
    editor.features.table.selectCells(first, last)
    const replacement = document.createElement("th")
    replacement.textContent = "replacement"
    middle.replaceWith(replacement)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {"background-color": "gold"}})
    expect(replacement).toHaveStyle({backgroundColor: "gold"})
    expect(middle).not.toHaveAttribute("style")
    first.remove()
    editor.features.table.selectCells(replacement)
    editor.features.manipulation.actions.setStyle({type: "setStyle", topLevel: true, styles: {color: "blue"}})
    expect(replacement.style.color).toBe("blue")
    expect(last.style.color).toBe("")
  })
  it("styles html without a live selection in document layout", () => {
    document.body.innerHTML = "<p>hello</p>"
    const paragraph = document.body.firstElementChild!
    $.selectElement(paragraph)
    editor.features.selection.disable()
    document.getSelection()?.removeAllRanges()

    editor.features.manipulation.setStyle({"background-color": "red", color: "blue"})
    const target = editor.features.manipulation.styleTarget
    const state = editor.features.manipulation.getStyleState(["background-color"])
    editor.features.selection.enable()

    expect(target).toBe(document.body)
    expect(state.target).toMatchObject({localName: "html", documentRoot: true})
    expect(state.inline["background-color"]).toEqual({value: "red", priority: ""})
    expect(paragraph).not.toHaveAttribute("style")
    expect(document.documentElement).toHaveStyle({backgroundColor: "red"})
    expect(document.body).not.toHaveAttribute("style")
    expect(document.body.style.color).not.toBe("blue")
  })
  it("supports custom properties and important priority", () => {
    document.body.innerHTML = "<p>hello</p>"
    const paragraph = document.body.firstElementChild!
    $.selectElement(paragraph)

    editor.features.manipulation.setStyle({
      "--accent": "rebeccapurple",
      color: {value: "var(--accent)", priority: "important"},
    })

    const style = (paragraph as HTMLElement).style
    expect(style.getPropertyValue("--accent")).toBe("rebeccapurple")
    expect(style.getPropertyValue("color")).toBe("var(--accent)")
    expect(style.getPropertyPriority("color")).toBe("important")
  })
  it("returns a serializable authored and computed style projection", () => {
    document.body.innerHTML = '<p style="width: 20px; color: red !important">hello</p>'
    $.selectElement(document.body.firstElementChild!)

    const state = editor.features.manipulation.getStyleState(["width", "display"])

    expect(state.target).toMatchObject({localName: "p"})
    expect(state.inline.width).toEqual({value: "20px", priority: ""})
    expect(state.inline.color).toEqual({value: "red", priority: "important"})
    expect(state.computed.width).toBeTruthy()
    expect(state.computed).toHaveProperty("display")
  })
  it("rejects malformed property names without changing authored styles", () => {
    document.body.innerHTML = "<p>hello</p>"
    const paragraph = document.body.firstElementChild!
    $.selectElement(paragraph)

    expect(() => editor.features.manipulation.setStyle({"color; display": "none"})).toThrow(TypeError)
    expect(paragraph).not.toHaveAttribute("style")
  })
})

// Native drag data is unavailable on Happy DOM's DragEvent constructor.
function transferEvent(type: string, dataTransfer: DataTransfer, extra: Record<string, unknown> = {}) {
  const event = new Event(type, {bubbles: true, cancelable: true, composed: true})
  Object.assign(event, {dataTransfer, clientX: 10, clientY: 10, ...extra})
  return event
}

describe("unified content transfer", () => {
  beforeEach(() => {
    vi.spyOn(DataTransfer.prototype, "setDragImage").mockImplementation(() => {})
  })

  function ribbonData(tag: string) {
    const data = new DataTransfer()
    data.setData(elementDragType, tag)
    data.setData(`${elementDragType}-${tag}`, tag)
    data.setData("text/html", `<${tag}></${tag}>`)
    return data
  }

  function shapeData(shape = "rectangle") {
    const data = new DataTransfer()
    data.setData(graphicShapeDragType, JSON.stringify({shape, paint: {fill: "red", stroke: "blue", "stroke-width": "8"}}))
    return data
  }

  it.each(["document", "canvas", "slides"] as const)("rejects keyboard shape drops outside the captured graphic in %s", mode => {
    if(mode !== "document") editor.setDocumentLayout(mode, "document")
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!, original = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const paragraph = document.createElement("p")
    paragraph.textContent = "outside target"
    document.body.append(paragraph)
    const captured = editor.features.selection.captureSelectedElement
    const data = shapeData("ellipse")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 400, clientY: 200}))
    expect(data.dropEffect).toBe("none")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 400, clientY: 200}))
    read.mockRestore()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(original)
    expect(document.querySelectorAll("svg")).toHaveLength(1)
    expect(paragraph).toHaveTextContent("outside target")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
  })

  it("rejects keyboard shape drops that would float into document flow", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!, paragraph = document.createElement("p")
    paragraph.textContent = "flow target"
    document.body.append(paragraph)
    const data = shapeData()
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 125, clientY: 50}))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 125, clientY: 50}))
    expect(document.querySelectorAll("svg")).toHaveLength(1)
    expect(graphic.querySelectorAll("rect")).toHaveLength(1)
    expect(paragraph).toHaveTextContent("flow target")
  })

  it.each(["{", "null", '{"shape":"unknown"}'])("rejects malformed document shape payload %s and clears previews", payload => {
    document.body.innerHTML = '<p>keep</p>'
    const target = document.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 1})
    const data = shapeData()
    target.dispatchEvent(transferEvent("dragover", data))
    data.setData(graphicShapeDragType, payload)
    target.dispatchEvent(transferEvent("drop", data))
    expectBodyToBe('<p>keep</p>')
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("accepts drops only while pointer remains inside the captured graphic viewport", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const graphic = document.querySelector("svg")!
    graphic.setAttribute("viewBox", "0 0 400 300")
    editor.features.selection.captureElement(graphic)
    Object.defineProperty(graphic, "getBoundingClientRect", {configurable: true, value: () => new DOMRect(0, 0, 400, 300)})
    Object.defineProperty(graphic, "getScreenCTM", {configurable: true, value: () => ({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0})})
    const outside = document.createElement("p")
    outside.textContent = "outside"
    document.body.append(outside)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const captured = editor.features.selection.captureSelectedElement
    expect(captured).toBe(graphic)
    const data = shapeData("ellipse")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    outside.dispatchEvent(transferEvent("dragover", data, {clientX: 1100, clientY: 700}))
    expect(data.dropEffect).toBe("none")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
    const rect = graphic.querySelector("rect")!
    rect.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 150}))
    expect(data.dropEffect).toBe("copy")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
    outside.dispatchEvent(transferEvent("dragover", data, {clientX: 1100, clientY: 700}))
    expect(data.dropEffect).toBe("none")
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(original)
    read.mockRestore()
    rect.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 150}))
    expect(graphic.querySelector("ellipse")).toHaveAttribute("fill", "red")
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.features.graphic.selectedShape).toBe(graphic.querySelector("ellipse"))
    editor.doc.syncFromDOM()
    const after = cloneWithoutEditorMarkers(graphic, true).innerHTML
    editor.doc.undo()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(original)
    editor.doc.redo()
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(after)
  })

  it("rejects keyboard shape drops onto an unselected SVG without changing capture", () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic", shape: "rectangle"})
    const selected = document.querySelector("svg")!
    editor.features.selection.captureElement(selected)
    const other = document.createElementNS("http://www.w3.org/2000/svg", "svg")
    other.setAttribute("viewBox", "0 0 100 100")
    document.body.append(other)
    const captured = editor.features.selection.captureSelectedElement
    const data = shapeData("ellipse")
    other.dispatchEvent(transferEvent("dragover", data, {clientX: 20, clientY: 20}))
    expect(data.dropEffect).toBe("none")
    other.dispatchEvent(transferEvent("drop", data, {clientX: 20, clientY: 20}))
    expect(other.children).toHaveLength(0)
    expect(selected.querySelector("ellipse")).toBeNull()
    expect(editor.features.selection.captureSelectedElement).toBe(captured)
  })

  it.each(insertionMenuItems.filter(item => item.tag).map(item => item.tag!))("rejects ribbon %s inside a graphic without changing authored content", tag => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    const original = graphic.lastChild
    Object.defineProperty(graphic, "getScreenCTM", {value: () => ({a: 2, b: 0, c: 0, d: 2, e: 100, f: 50})})
    editor.features.selection.captureElement(graphic)
    vi.spyOn(document, "elementFromPoint").mockReturnValue(graphic)
    const data = ribbonData(tag)
    const post = vi.spyOn(editor,"postHostMessage")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    graphic.dispatchEvent(transferEvent("dragover", data, {clientX: 500, clientY: 350}))
    read.mockRestore()
    expect(data.dropEffect).toBe("none")
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    const drop = transferEvent("drop", data, {clientX: 500, clientY: 350})
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(graphic.childNodes[1]).toBe(original)
    expect(graphic.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(graphic.children).toHaveLength(1)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    expect(post.mock.calls.some(([message]) => (message as {type?:string}).type === "editor-ribbon-drop")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each([
    "insert-graphic-shape:ellipse",
    "insert-math:frac",
    "list-style:ol:lower-alpha",
    "element:table",
  ])("rejects the ribbon action %s over a graphic", action => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, action)
    const over = transferEvent("dragover", data)
    graphic.dispatchEvent(over)
    expect(data.dropEffect).toBe("none")
    const drop = transferEvent("drop", data)
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(cloneWithoutEditorMarkers(graphic, true).innerHTML).toBe(before)
    expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
  })

  it.each([false, true])("rejects delayed ribbon widget insertion into graphic (target replaced: %s)", async replaced => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    editor.doc.syncFromDOM()
    const before = cloneWithoutEditorMarkers(graphic, true).innerHTML
    const position: RibbonDropPosition = {anchor:Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(graphic,0)!),layout:"graphic",x:250,y:160}
    const post = vi.spyOn(editor, "postHostMessage")
    const overData = new DataTransfer()
    overData.setData(ribbonInsertionDragType, "package-member:demo")
    graphic.dispatchEvent(transferEvent("dragover", overData, {clientX:250,clientY:160}))
    expect(overData.dropEffect).toBe("none")
    const drop = transferEvent("drop", overData, {clientX:250,clientY:160})
    graphic.dispatchEvent(drop)
    expect(drop.defaultPrevented).toBe(true)
    expect(post.mock.calls.some(([message]) => (message as {type?: string}).type === "editor-ribbon-drop")).toBe(false)
    if(replaced) {
      graphic.replaceWith(document.createElement("p"))
      editor.doc.syncFromDOM()
    }
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type:"insertRibbonDrop",html:'<demo-widget><p>Nested</p></demo-widget>',position})).toBe(false)
    expect(document.querySelector("demo-widget")).toBeNull()
    if(!replaced) expect(cloneWithoutEditorMarkers(graphic,true).innerHTML).toBe(before)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("rejects a delayed ribbon graphic target across a package reload", async () => {
    editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    const graphic = document.querySelector("svg")!
    graphic.innerHTML = '<!--keep--><g><path d="M0 0L5 5"/></g>'
    editor.doc.syncFromDOM()
    const position: RibbonDropPosition = {anchor:Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(graphic,0)!),layout:"graphic",x:250,y:160}
    const initialState = editor.doc.snapshot()
    editor.destroy()
    document.body.innerHTML = '<p></p>'
    editor = new DOMEditor({initialState})
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type:"insertRibbonDrop",html:"<p>Loaded content</p>",position})).toBe(false)
    expect(document.querySelector("svg foreignObject p")).toBeNull()
  })

  it("rejects a saved document ribbon anchor moved inside a graphic after reload", async () => {
    editor.features.graphic.actions.insertGraphic({type:"insertGraphic"})
    const graphic = document.querySelector("svg")!
    const anchor = document.createElement("p")
    anchor.textContent = "delayed target"
    document.body.append(anchor)
    editor.doc.syncFromDOM()
    const position: RibbonDropPosition = {
      anchor: Y.relativePositionToJSON(editor.doc.relativePositionFromDOMPoint(anchor.firstChild!,0)!),
      layout:"document",
    }
    const initialState = editor.doc.snapshot()
    editor.destroy()
    document.body.innerHTML = ""
    editor = new DOMEditor({initialState})
    const reloadedGraphic = document.querySelector("svg")!
    const reloadedAnchor = document.querySelector("p")!
    reloadedGraphic.append(reloadedAnchor)
    editor.doc.syncFromDOM()
    expect(await editor.features.manipulation.actions.insertRibbonDrop({
      type:"insertRibbonDrop", html:"<p>Loaded content</p>", position,
    })).toBe(false)
    expect(reloadedGraphic.querySelector("p")?.textContent).toBe("delayed target")
    expect(reloadedGraphic.querySelector("p + p")).toBeNull()
  })

  it.each(["drop", "dragend"])("rejects a keyboard shape %s on the document's shadow slot", eventType => {
    document.body.innerHTML = '<p>keep</p>'
    const paragraph = document.querySelector("p")!, slot = editor.appendix.querySelector("slot")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    vi.spyOn(document, "elementFromPoint").mockReturnValue(paragraph)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 2})
    const data = shapeData()
    slot.dispatchEvent(transferEvent("dragover", data, {clientX: 125, clientY: 50}))
    expect(data.dropEffect).toBe("none")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview, #◆insertion-preview")).toBeNull()
    const event = transferEvent(eventType, data, {clientX: 125, clientY: 50})
    slot.dispatchEvent(event)
    if(eventType === "drop") expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("svg")).toBeNull()
    expect(paragraph).toHaveTextContent("keep")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("ignores document shape drops while locked and inside widget shadow DOM", () => {
    editor.schema.extendWidgets([{tagName: "test-widget"}])
    document.body.innerHTML = '<p>keep</p><test-widget></test-widget>'
    const paragraph = document.querySelector("p")!, widget = document.querySelector("test-widget")!
    const shadow = widget.attachShadow({mode: "open"})
    const internal = shadow.appendChild(document.createElement("p"))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 1})
    const data = shapeData()
    editor.lockEditing("shape-test")
    paragraph.dispatchEvent(transferEvent("drop", data))
    editor.unlockEditing("shape-test")
    internal.dispatchEvent(transferEvent("drop", data))
    expect(document.querySelector("svg")).toBeNull()
    expect(shadow.querySelector("svg")).toBeNull()
    expect(paragraph).toHaveTextContent("keep")
  })

  it("drops a ribbon element at the same text caret as a widget insertion", () => {
    document.body.innerHTML = "<p>before</p><p>after</p>"
    const first = document.body.firstElementChild!
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: first.firstChild!, offset: 3})
    const data = ribbonData("h2")
    const read = vi.spyOn(data, "getData").mockReturnValue("")
    document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 50, clientY: 10}))
    read.mockRestore()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    document.body.dispatchEvent(transferEvent("drop", data, {clientX: 50, clientY: 10}))
    expect(Array.from(document.body.children).map(child => child.localName)).toEqual(["p", "h2", "p", "p"])
    expect(Array.from(document.body.children).map(child => child.textContent)).toEqual(["bef", "", "ore", "after"])
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("replays host-relayed ribbon drags that the browser withholds from the cross-site frame", () => {
    // Happy DOM's DragEvent ignores dataTransfer, which browsers carry.
    vi.stubGlobal("DragEvent", class extends MouseEvent {
      dataTransfer: DataTransfer | null
      constructor(type: string, init: DragEventInit = {}) { super(type, init); this.dataTransfer = init.dataTransfer ?? null }
    })
    try {
      document.body.innerHTML = "<p>before</p><p>after</p>"
      const first = document.body.firstElementChild!
      vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 20))
      vi.spyOn(document, "elementFromPoint").mockReturnValue(first)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: first.firstChild!, offset: 3})
      const data = {[elementDragType]: "h2", [`${elementDragType}-h2`]: "h2", "text/html": "<h2></h2>"}
      expect(replayHostDrag({event: "dragover", x: 50, y: 10, data})).toBe(true)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
      expect(replayHostDrag({event: "dragleave", x: 0, y: 0, data})).toBe(false)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      replayHostDrag({event: "dragover", x: 50, y: 10, data})
      expect(replayHostDrag({event: "drop", x: 50, y: 10, data})).toBe(true)
      expect(Array.from(document.body.children).map(child => child.localName)).toEqual(["p", "h2", "p", "p"])
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      expect(replayHostDrag({event: "drop", x: Number.NaN, y: 20, data})).toBe(false)
      expect(replayHostDrag({event: "click" as "drop", x: 50, y: 10, data})).toBe(false)
      expect(document.body.children).toHaveLength(4)
    }
    finally { vi.unstubAllGlobals() }
  })

  it("drops ribbon elements onto the selected element beneath its drag surface", () => {
    document.body.innerHTML = "<p>before</p><h2>selected</h2><p>after</p>"
    const selected = document.body.children[1]
    $.selectElement(selected)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    expect(surface).not.toBeNull()
    vi.spyOn(selected, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 100, 20))
    // Like native hit testing, the point resolves to the surface's host
    // position outside the document while the surface is hit-testable.
    // The native browser suite covers the real appendix hit testing.
    let beneath = false
    const hitTest = editor.hitTestBeneathAppendix.bind(editor)
    vi.spyOn(editor, "hitTestBeneathAppendix").mockImplementation(test => hitTest(() => {
      beneath = true
      try { return test() }
      finally { beneath = false }
    }))
    vi.spyOn($, "pointFromCoords").mockImplementation(() => surface.isConnected && !beneath
      ? undefined : {node: selected.firstChild!, offset: 2})
    const data = ribbonData("table")
    const over = transferEvent("dragover", data, {clientX: 50, clientY: 25})
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    // Float hover keeps the selection stable and only updates the appendix.
    expect(surface.isConnected).toBe(true)
    selected.dispatchEvent(transferEvent("drop", data, {clientX: 50, clientY: 25}))
    expect(document.body.querySelector("table")).not.toBeNull()
    expect(selected.isConnected).toBe(true)
  })

  it("uses the ribbon's prepared table content when dropped", () => {
    document.body.innerHTML = "<p>before</p><p>after</p>"
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 1})
    document.body.dispatchEvent(transferEvent("drop", ribbonData("table")))
    const table = document.body.children[1] as HTMLTableElement
    expect(table.localName).toBe("table")
    expect(table.rows).toHaveLength(2)
    expect(table.rows[0].cells).toHaveLength(2)
  })

  it("centers ribbon elements at the canvas drop position", () => {
    document.body.innerHTML = '<p style="z-index:40">Existing</p>'
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const existing = document.body.firstElementChild as HTMLElement
    vi.spyOn(editor.features.canvas, "clientPoint").mockImplementation((x, y) => ({x: x - 100, y: y - 50}))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return new DOMRect(100 + parseFloat(this.style.left || "0"), 50 + parseFloat(this.style.top || "0"), 40, 20)
    })
    const data = ribbonData("p")
    document.body.dispatchEvent(transferEvent("drop", data, {clientX: 300, clientY: 150}))
    const item = document.body.lastElementChild as HTMLElement
    expect(item.localName).toBe("p")
    expect(item.style.position).toBe("absolute")
    expect(item.style.left).toBe("180px")
    expect(item.style.top).toBe("90px")
    expect(item.style.width).toBe("")
    expect(Number(item.style.zIndex)).toBeGreaterThan(40)
    expect(existing.style.zIndex).toBe("40")
  })

  it("accepts a ribbon drop on the canvas's blank shadow slot", () => {
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const slot = editor.appendix.querySelector<HTMLSlotElement>("slot:not([name])")!
    const data = ribbonData("p")
    const over = transferEvent("dragover", data, {clientX: 240, clientY: 180})
    slot.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    const original = document.body.firstElementChild
    slot.dispatchEvent(transferEvent("drop", data, {clientX: 240, clientY: 180}))
    expect(document.body.lastElementChild).not.toBe(original)
    expect(document.body.lastElementChild?.localName).toBe("p")
    expect((document.body.lastElementChild as HTMLElement).style.position).toBe("absolute")
  })

  it.each(["canvas", "slides"] as const)("drops a ribbon element at an authored cell position in %s", mode => {
    document.body.innerHTML = "<table><tbody><tr><td><p>Cell</p></td><td>Other</td></tr></tbody></table>"
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const table = document.querySelector("table")!, parent = table.parentElement!
    const items = Array.from(parent.children)
    const cell = table.rows[0].cells[0], paragraph = cell.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 2})
    const data = ribbonData("hr")
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 50, clientY: 10}))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 50, clientY: 10}))
    expect(cell.querySelector<HTMLElement>(":scope > hr")?.style.position).toBe("")
    expect(paragraph.textContent).toBe("Cell")
    expect(table.rows[0].cells[1].textContent).toBe("Other")
    expect(Array.from(parent.children)).toEqual(items)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("uses the rotated disclosure's painted box and local gap for ribbon dragover", () => {
    document.body.innerHTML = '<details open style="width:200px;height:120px;rotate:90deg">'
      + '<summary>Title</summary><p style="width:200px;height:20px">Before</p><p style="width:200px;height:20px">After</p></details>'
    const details = document.querySelector("details")!, [before, after] = details.querySelectorAll("p")
    document.body.className = "ww-canvas"
    const rects = [
      vi.spyOn(details, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 100, 120, 200)),
      vi.spyOn(details.querySelector("summary")!, "getBoundingClientRect").mockReturnValue(new DOMRect(177, 100, 20, 200)),
      vi.spyOn(before, "getBoundingClientRect").mockReturnValue(new DOMRect(157, 100, 20, 200)),
      vi.spyOn(after, "getBoundingClientRect").mockReturnValue(new DOMRect(117, 100, 20, 200)),
    ]
    const hit = vi.spyOn(document, "elementFromPoint").mockReturnValue(details)
    const data = ribbonData("picture")
    try {
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 147, clientY: 165}))
      const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
      expect(marker.style.left).toBe("147px")
      expect(marker.style.top).toBe("100px")
      expect(marker.style.getPropertyValue("--drop-range-transform")).toContain("translateY(-50%)")

      hit.mockReturnValue(document.body)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: before.firstChild!, offset: 1})
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 147, clientY: 165}))
      expect(marker.isConnected).toBe(false)
    }
    finally { hit.mockRestore(); rects.forEach(rect => rect.mockRestore()) }
  })

  it.each(["document", "canvas", "slides"] as const)("captures ribbon drops on editor overlays in %s", mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    const surface = document.createElement("div")
    editor.addAppendix(surface)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: 0})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [surface, target]})
    const data = ribbonData("h1")
    const over = transferEvent("dragover", data)
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    surface.dispatchEvent(transferEvent("drop", data))
    expect(target.querySelectorAll("h1")).toHaveLength(1)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    surface.remove()
    Reflect.deleteProperty(document, "elementsFromPoint")
  })

  function packageDrop(action: string, target: Element, x = 200, y = 100) {
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, action)
    const post = vi.spyOn(editor, "postHostMessage")
    target.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))
    const message = post.mock.calls.find(([message]) => (message as {type?: string}).type === "editor-ribbon-drop")?.[0]
    return message as {action: string, position: RibbonDropPosition} | undefined
  }

  it("replays a deferred snippet drop at its live nested anchor in Slides", async () => {
    document.body.innerHTML = "<details open><summary>Title</summary><p>Body</p></details>"
    expect(editor.setDocumentLayout("slides", "document")).toBe(true)
    const details = document.querySelector("details")!, slide = details.parentElement!
    const items = Array.from(slide.children), paragraph = details.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 4})
    const message = packageDrop("user-snippet:nested", paragraph)
    expect(message?.position).toMatchObject({layout: "slides", nested: true})
    $.move(slide, slide.childNodes.length)
    const html = "<blockquote>Quote</blockquote>"
    const {actions} = editor.features.manipulation
    expect(await actions.insertRibbonDrop({type: "insertRibbonDrop", html, position: message!.position})).toBe(true)
    expect(details.querySelector<HTMLElement>(":scope > blockquote")?.style.position).toBe("")
    expect(Array.from(slide.children)).toEqual(items)
    expect(editor.setDocumentLayout("document", "slides")).toBe(true)
    expect(await actions.insertRibbonDrop({type: "insertRibbonDrop", html, position: message!.position})).toBe(false)
  })

  it("resolves a drop beside a sole selected image when there is no native caret", () => {
    document.body.innerHTML = "<picture><img></picture>"
    const image = document.querySelector("picture")!
    editor.features.selection.selectElement(image)
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 200, 100))
    const caretDescriptor = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => null})
    const descriptor = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    try {
      const data = ribbonData("h2")
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 300}))
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
      expect($.selectedElement).toBe(image)
      expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).not.toBeNull()
      document.body.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 300}))
      expect(Array.from(document.body.children).map(node => node.localName)).toEqual(["picture", "h2"])
      expect(image.isConnected).toBe(true)
      expect(document.querySelector("h2")!.contains($.anchor)).toBe(true)
    }
    finally {
      if(caretDescriptor) Object.defineProperty(document, "caretPositionFromPoint", caretDescriptor)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(descriptor) Object.defineProperty(document, "elementsFromPoint", descriptor)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it.each([elementDragType, ribbonInsertionDragType])("previews protected native ribbon drags on overlays using only %s", type => {
    document.body.innerHTML = "<p>content</p>"
    const paragraph = document.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 3})
    const surface = document.createElement("div")
    editor.addAppendix(surface)
    const data = new DataTransfer()
    data.setData(type, type === elementDragType ? "h1" : "element:h1")
    const hidden = vi.spyOn(data, "getData").mockReturnValue("")
    const over = transferEvent("dragover", data)
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    expect(data.dropEffect).toBe("copy")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    hidden.mockRestore()
    surface.dispatchEvent(transferEvent("drop", data))
    expect(document.querySelectorAll("h1")).toHaveLength(1)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it.each(["document", "canvas", "slides"] as const)("repeated native drags use the widget insertion channel in %s", mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    vi.spyOn($, "pointFromCoords").mockImplementation(() => ({node: target, offset: target.childNodes.length}))
    for(const tag of ["picture", "h2", "table", "details", "math"]) {
      const data = new DataTransfer()
      data.setData(ribbonInsertionDragType, `element:${tag}`)
      target.dispatchEvent(transferEvent("dragover", data))
      target.dispatchEvent(transferEvent("drop", data))
      expect(target.querySelector(tag)).not.toBeNull()
    }
    expect(editor.features.math.activeMath).toBe(target.querySelector("math"))
  })

  describe.each(["document", "canvas", "slides"] as const)("ribbon drop editing selection in %s", mode => {
    function drop(tag: string) {
      document.body.className = ""
      if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: target.childNodes.length})
      target.dispatchEvent(transferEvent("drop", ribbonData(tag), {clientX: 200, clientY: 100}))
      return target.lastElementChild!
    }

    it("uses the table command's first-cell selection", () => {
      const table = drop("table")
      expect(table.localName).toBe("table")
      expect(editor.features.table.hasCellSelection).toBe(true)
      expect(table.querySelector("td")!.contains($.anchor)).toBe(true)
      expect($.selectedElement).not.toBe(table)
    })

    it.each(["p", "h2", "details", "math"])("keeps the editing caret inside the dropped %s", tag => {
      const root = drop(tag)
      const content = tag === "details" ? root.querySelector("summary")! : tag === "math" ? root.querySelector("mrow")! : root
      expect(content.contains($.anchor)).toBe(true)
      expect($.range.collapsed).toBe(true)
      expect($.selectedElement).not.toBe(root)
    })

    it.each(["ul", "ol"])("places the caret in the first item of a dropped %s", tag => {
      const list = drop(tag)
      expect(list.localName).toBe(tag)
      expect(list.children).toHaveLength(1)
      expect(list.firstElementChild!.matches("li:empty")).toBe(true)
      expect($.anchor).toBe(list.firstElementChild)
      expect($.anchorOffset).toBe(0)
      expect(editor.features.list.getState().type).toBe(tag)
    })

    it("captures a blank graphic like click insertion", () => {
      const graphic = drop("svg")
      expect(editor.features.selection.captureSelectedElement).toBe(graphic)
    })

    it.each(["picture", "iframe"] as const)("retains the click insertion selection for %s media", tag => {
      drop(tag)
      const media = document.querySelector(tag)!
      expect(media.localName).toBe(tag)
      const selected = $.selectedElement === media
      const captured = editor.features.selection.captureSelectedElement === media
      const collapsed = $.range.collapsed
      const parent = media.parentNode!
      const range = document.createRange()
      range.setStart(parent, parent.childNodes.length)
      range.collapse(true)
      editor.features.selection.selectDropRange(range)
      editor.features.media.actions.insertMedia({type: "insertMedia", media: tag})
      const inserted = parent.querySelectorAll(tag)
      expect(inserted).toHaveLength(2)
      const clicked = inserted[1]
      expect($.selectedElement === clicked).toBe(selected)
      expect(editor.features.selection.captureSelectedElement === clicked).toBe(captured)
      expect($.range.collapsed).toBe(collapsed)
    })
  })

  it.each(["document", "canvas", "slides"] as const)("inserts repeated prepared widget drops directly in %s", async mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    vi.spyOn($, "pointFromCoords").mockImplementation(() => ({node: target, offset: target.childNodes.length}))
    const post = vi.spyOn(editor, "postHostMessage")
    for(let index = 0; index < 3; index++) {
      const data = new DataTransfer()
      data.setData(ribbonInsertionDragType, "package:demo")
      data.setData("text/html", '<x-demo-widget><p>Content</p></x-demo-widget>')
      target.dispatchEvent(transferEvent("dragover", data))
      target.dispatchEvent(transferEvent("drop", data, {clientX: 200 + index * 100, clientY: 100}))
      await vi.waitFor(() => expect(target.querySelectorAll("x-demo-widget")).toHaveLength(index + 1))
      expect(editor.features.selection.captureSelectedElement).toBe(target.querySelectorAll("x-demo-widget")[index])
    }
    expect(post.mock.calls.some(([message]) => (message as {type?: string}).type === "editor-ribbon-drop")).toBe(false)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("previews a protected package drop without moving the selection and retains the committed drop point", async () => {
    document.body.innerHTML = '<p>before after</p><p>other</p>'
    const text = document.querySelector("p")!.firstChild!
    $.move(text, 1)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 7})
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "user-snippet:saved")
    const protectedData = vi.spyOn(data, "getData").mockReturnValue("")
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect(editor.appendix.querySelector('[part~="drop-range-caret"]')).not.toBeNull()
    protectedData.mockRestore()
    const message = packageDrop("user-snippet:saved", document.body)!
    $.move(document.querySelectorAll("p")[1].firstChild!, 0)
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<em>inserted</em>', position: message.position})).toBe(true)
    expect(document.querySelector("p")!.innerHTML).toBe('before <em>inserted</em>after')
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it.each(["canvas", "slides"] as const)("centers a saved snippet in %s and preserves nested content and explicit width", async mode => {
    document.body.className = ""
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 800, 600))
    vi.spyOn(editor.features.canvas, "clientPoint").mockImplementation((x, y) => ({x: (x - 100) / 2, y: (y - 50) / 2}))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      const scale = mode === "canvas" ? 2 : editor.features.slides.zoom
      return new DOMRect(100 + parseFloat(this.style.left || "0") * scale, 50 + parseFloat(this.style.top || "0") * scale, 80 * scale, 40 * scale)
    })
    const message = packageDrop("user-snippet:saved", target, 300, 150)!
    expect(message.position.layout).toBe(mode)
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<p style="width:80px"><b>Saved</b><!--keep--></p>', position: message.position})).toBe(true)
    const inserted = target.lastElementChild as HTMLElement
    expect(inserted.innerHTML, target.outerHTML).toBe('<b>Saved</b><!--keep-->')
    expect(inserted.style.width).toBe("80px")
    expect(inserted.style.left).toBe(mode === "canvas" ? "60px" : `${200 / editor.features.slides.zoom - 40}px`)
    expect(inserted.style.top).toBe(mode === "canvas" ? "30px" : `${100 / editor.features.slides.zoom - 20}px`)
    expect(inserted.parentElement).toBe(target)
  })

  it("does not route unknown ribbon actions or drops outside a slide", () => {
    expect(packageDrop("delete", document.body)).toBeUndefined()
    document.body.className = ""
    expect(editor.features.slides.convert("slides")).toBe(true)
    expect(packageDrop("package:demo", document.body)).toBeUndefined()
  })

  it("ignores an asynchronous drop whose target was replaced", async () => {
    document.body.innerHTML = '<p>before</p>'
    const text = document.querySelector("p")!.firstChild!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 2})
    const message = packageDrop("package-member:demo", document.body)!
    document.body.innerHTML = '<p>replacement</p>'
    editor.doc.syncFromDOM()
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<em>new</em>', position: message.position})).toBe(false)
    expect(document.querySelector("p")!.textContent).toBe("replacement")
  })

  it("retains the document drop position after a package reload restores the shared DOM", async () => {
    document.body.innerHTML = '<p>before after</p>'
    const text = document.querySelector("p")!.firstChild!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 7})
    const message = packageDrop("package:demo", document.body)!
    const initialState = editor.doc.snapshot()
    editor.destroy()
    document.body.innerHTML = '<p></p>'
    editor = new DOMEditor({initialState})
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<em>inserted </em>', position: message.position})).toBe(true)
    expect(document.querySelector("p")!.textContent).toBe("before inserted after")
  })

  it("undoes and redoes a positioned snippet drop as one authored change", async () => {
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    const message = packageDrop("user-snippet:saved", document.body)!
    const before = editor.toHTML(true)
    expect(await editor.features.manipulation.actions.insertRibbonDrop({type: "insertRibbonDrop", html: '<p style="width:80px">Saved</p>', position: message.position})).toBe(true)
    const after = editor.toHTML(true)
    expect(after).toContain("Saved")
    expect(after).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(after)
  })

  it.each(["document", "canvas", "slides"] as const)("drops graphic shapes, formula structures and styled lists in %s", mode => {
    document.body.className = ""
    if(mode !== "document") expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const target = mode === "slides" ? document.querySelector<HTMLElement>(".ww-slide")! : document.body
    const point = vi.spyOn($, "pointFromCoords").mockImplementation(() => ({node: target, offset: target.childNodes.length}))
    for(const [action, selector] of [["insert-graphic-shape:rectangle", "svg"], ["insert-math:frac", "math mfrac"], ["list-style:ol:lower-alpha", "ol"]]) {
      const data = new DataTransfer()
      data.setData(ribbonInsertionDragType, action)
      target.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 100}))
      const inserted = target.querySelector(selector)
      expect(inserted, `${action}: ${target.innerHTML}`).not.toBeNull()
      if(mode === "document" && action.startsWith("insert-graphic")) expect((inserted as SVGSVGElement).style.position).toBe("")
      if(action.startsWith("insert-graphic-shape:")) {
        expect(editor.features.selection.captureSelectedElement).toBe(inserted)
        expect(editor.features.graphic.selectedShape).toBe(inserted!.querySelector("rect"))
      }
      if(action.startsWith("list-style:")) expect((inserted as HTMLElement).style.listStyleType).toBe("lower-alpha")
      if(mode !== "document") {
        let root = inserted!
        while(root.parentElement !== target) root = root.parentElement!
        expect((root as HTMLElement).style.position).toBe("absolute")
      }
    }
    point.mockRestore()
  })

  it("keeps a dropped formula in a positioned canvas text box", () => {
    expect(editor.features.canvas.convert("canvas")).toBe(true)
    vi.spyOn(editor.features.canvas, "clientPoint").mockReturnValue({x: 100, y: 100})
    document.body.dispatchEvent(transferEvent("drop", ribbonData("math"), {clientX: 100, clientY: 100}))
    const box = document.body.lastElementChild as HTMLElement
    expect(box.localName).toBe("p")
    expect(box.style.position).toBe("absolute")
    expect(box.querySelector("math > mrow")?.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML")
  })

  it("centers ribbon elements within the slide under the drop", () => {
    document.body.removeAttribute("class")
    document.body.innerHTML = '<p style="z-index:40">Existing</p>'
    expect(editor.features.slides.convert("slides")).toBe(true)
    editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    const slide = document.querySelector<HTMLElement>("section.ww-slide")!
    const existing = slide.querySelector("p")!
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 800, 600))
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      return new DOMRect(100 + parseFloat(this.style.left || "0"), 100 + parseFloat(this.style.top || "0"), 40, 20)
    })
    const data = ribbonData("p")
    slide.dispatchEvent(transferEvent("drop", data, {clientX: 300, clientY: 250}))
    const item = Array.from(slide.children).find(child => child instanceof HTMLElement && child.style.left === "180px") as HTMLElement
    expect(item.localName).toBe("p")
    expect(item.style.left).toBe("180px")
    expect(item.style.top).toBe("140px")
    expect(Number(item.style.zIndex)).toBeGreaterThan(40)
    expect(existing.style.zIndex).toBe("40")
    const before = slide.children.length
    document.body.dispatchEvent(transferEvent("drop", ribbonData("p"), {clientX: 10, clientY: 10}))
    expect(slide.children).toHaveLength(before)
  })

  function beginDrag(element: Element) {
    $.selectElement(element)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    expect(surface).not.toBeNull()
    const data = new DataTransfer()
    surface.dispatchEvent(transferEvent("dragstart", data))
    return {data, surface}
  }

  it.each(["img", "picture", "audio", "video", "iframe", "embed", "object"])("replaces a %s on a direct media drop and supports undo and redo", tag => {
    const html = (label: string) => tag === "picture" ? `<picture><source srcset="${label}.webp"><img alt="${label}"></picture>`
      : tag === "img" || tag === "embed" ? `<${tag} src="${label}.test">` : `<${tag} src="${label}.test"><!--${label}--></${tag}>`
    document.body.innerHTML = `${html("source")}<figure id="kept-figure">${html("target")}<!--keep--><figcaption>Keep caption</figcaption></figure><p>After</p>`
    const source = document.body.firstElementChild!, figure = document.querySelector("figure")!, target = figure.firstElementChild!
    const caption = figure.querySelector("figcaption"), children = Array.from(source.childNodes)
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 240, 160))
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = editor.toHTML(true)
    const {data} = beginDrag(source)
    const hit = target.querySelector("img") ?? target
    expect(editor.features.manipulation.draggedElement).toBe(source)
    hit.dispatchEvent(transferEvent("dragover", data, {clientX: 220, clientY: 180}))
    const preview = editor.appendix.querySelector<HTMLElement>('[part~="media-drop-preview"]')!
    expect(preview.style.width).toBe("240px")
    expect(preview.style.height).toBe("160px")
    expect(preview.getRootNode()).toBe(editor.appendix)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    hit.dispatchEvent(transferEvent("drop", data, {clientX: 220, clientY: 180}))
    expect(figure.firstElementChild).toBe(source)
    expect(target.isConnected).toBe(false)
    expect(Array.from(source.childNodes)).toEqual(children)
    expect(figure.querySelector("figcaption")).toBe(caption)
    expect(figure.childNodes[1].nodeType).toBe(Node.COMMENT_NODE)
    expect(figure.id).toBe("kept-figure")
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    editor.doc.syncFromDOM()
    const after = editor.toHTML(true)
    expect(after).not.toMatch(/◆|media-drop-preview/)
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("media-drop-preview")
    editor.doc.undo(); expect(editor.toHTML(true)).toBe(before)
    editor.doc.redo(); expect(editor.toHTML(true)).toBe(after)
  })

  it.each([false, true])("replaces pictures with images while retaining target placement (copy: %s)", copy => {
    document.body.innerHTML = '<img id="source" src="new.png"><p>Between</p><picture class="ww-float-right" style="--ww-float-size:180px"><img src="old.png"></picture>'
    const source = document.querySelector("img")!, target = document.querySelector("picture")!
    const {data} = beginDrag(source)
    target.firstElementChild!.dispatchEvent(transferEvent("drop", data, {ctrlKey: copy}))
    const result = document.body.lastElementChild!
    expect(result.localName).toBe("img")
    expect(result).toHaveAttribute("src", "new.png")
    expect(result).toHaveClass("ww-float-right")
    expect((result as HTMLElement).style.getPropertyValue("--ww-float-size")).toBe("180px")
    expect(result === source).toBe(!copy)
    if(!copy) expect(result.id).toBe("source")
    if(copy) expect(source.parentElement).toBe(document.body)
  })

  it("rechecks a remotely replaced media target at drop and cleans up cancelled previews", () => {
    document.body.innerHTML = '<video></video><audio></audio><p>Keep</p>'
    const source = document.querySelector("video")!, old = document.querySelector("audio")!
    const {data} = beginDrag(source)
    old.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).not.toBeNull()
    const current = document.createElement("audio")
    old.replaceWith(current)
    current.dispatchEvent(transferEvent("drop", data))
    expect(source.nextElementSibling?.localName).toBe("p")
    expect(document.querySelector("audio")).toBeNull()
    const next = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: source, offset: 0})
    source.dispatchEvent(transferEvent("dragover", next.data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    next.surface.dispatchEvent(transferEvent("dragend", next.data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("replaces media from sanitized external HTML and ribbon media", () => {
    document.body.innerHTML = '<picture><img alt="old"></picture><p>Keep</p>'
    const target = document.querySelector("picture")!, data = new DataTransfer()
    data.setData("text/html", '<picture><source srcset="new.webp"><img src="new.png" onerror="bad()"></picture>')
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 0})
    target.dispatchEvent(transferEvent("drop", data))
    expect(document.querySelectorAll("picture")).toHaveLength(1)
    expect(document.querySelector("img")).toHaveAttribute("src", "new.png")
    expect(document.querySelector("img")).not.toHaveAttribute("onerror")
    document.querySelector("picture")!.dispatchEvent(transferEvent("drop", ribbonData("video")))
    expect(document.querySelector("picture")).toBeNull()
    expect(document.querySelector("video")).not.toBeNull()
    expect(document.querySelector("p")).toHaveTextContent("Keep")
  })

  it("copies a captioned media unit with a fresh authored ID", () => {
    document.body.innerHTML = '<figure id="source-figure"><picture><img alt="source"></picture><figcaption>Source caption</figcaption></figure><picture><img alt="target"></picture>'
    const source = document.querySelector("figure")!, target = document.body.lastElementChild!
    const {data} = beginDrag(source)
    target.dispatchEvent(transferEvent("drop", data, {altKey: true}))
    const copy = document.body.lastElementChild!
    expect(copy.localName).toBe("figure")
    expect(copy.id).not.toBe(source.id)
    expect(document.querySelectorAll("#source-figure")).toHaveLength(1)
    expect(copy.querySelector("figcaption")).toHaveTextContent("Source caption")
    expect(copy.querySelector("img")).toHaveAttribute("alt", "source")
    expect(source.isConnected).toBe(true)
  })

  it("cleans up replacement previews on cancellation, mode changes and destruction", () => {
    document.body.innerHTML = '<picture><img></picture><picture><img></picture><p>Text</p>'
    const source = document.body.firstElementChild!, target = source.nextElementSibling!, paragraph = document.querySelector("p")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 1})
    const {data, surface} = beginDrag(source)
    target.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).not.toBeNull()
    paragraph.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    target.dispatchEvent(transferEvent("dragover", data))
    surface.dispatchEvent(transferEvent("dragend", data))
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    const next = beginDrag(source)
    target.dispatchEvent(transferEvent("dragover", next.data))
    editor.features.manipulation.disable()
    expect(editor.appendix.querySelector('[part~="media-drop-preview"]')).toBeNull()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(source.isConnected && target.isConnected).toBe(true)
  })

  it("extends side targets from the element edges to the viewport with 8px spacing", () => {
    document.body.innerHTML = '<p>Anchor</p><video></video>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600))
    const anchor = document.querySelector("p")!, source = document.querySelector("video")!
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: anchor.firstChild!, offset: 1})
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(300, 20, 200, 200))
    const {data} = beginDrag(source)
    for(const x of [292, 299, 300, 400, 499, 500, 507]) {
      expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:x, clientY:100}), source)).toBeNull()
      anchor.dispatchEvent(transferEvent("dragover", data, {clientX:x, clientY:100}))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
    for(const [x, side] of [[0, "left"], [100, "left"], [291, "left"], [508, "right"], [700, "right"], [799, "right"]] as const) {
      expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:x, clientY:100}), source)).toBe(anchor)
      expect(editor.features.manipulation.floatSide(anchor, x)).toBe(side)
    }
  })

  it.each((["canvas", "slides"] as const).flatMap(mode => [false, true].map(copy => ({mode, copy}))))("preserves a $mode item's layer on native move and raises only a new copy (copy: $copy)", ({mode, copy}) => {
    document.body.innerHTML = '<blockquote style="z-index:1">Background</blockquote><p style="z-index:40">Front</p>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const root = mode === "canvas" ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    const source = root.querySelector("blockquote")!, front = root.querySelector("p")!
    vi.spyOn(root, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600))
    $.selectElement(source)
    const data = new DataTransfer()
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: root, offset: root.childNodes.length})
    root.dispatchEvent(transferEvent("drop", data, {clientX: 300, clientY: 250, ctrlKey: copy}))
    const items = root.querySelectorAll("blockquote")
    expect(items).toHaveLength(copy ? 2 : 1)
    expect(source.style.zIndex).toBe("1")
    expect(front.style.zIndex).toBe("40")
    if(copy) expect(Number(items[1].style.zIndex)).toBeGreaterThan(40)
  })

  function widgetReorderFixture() {
    editor.schema.extendWidgets([
      {tagName: "transfer-timeline", editingConfig: {content: "transfer-event*"}},
      {tagName: "transfer-event", editingConfig: {group: "", content: "h2 flow+", propagateEvents: ["dragstart", "dragend"]}},
    ])
    document.body.innerHTML = '<transfer-timeline><transfer-event id="first" date="1900"><h2 slot="title">First</h2><p>One</p></transfer-event><transfer-event id="second" date="1800"><h2 slot="title">Second</h2><p>Two</p></transfer-event><transfer-event id="third" date="2000"><h2 slot="title">Third</h2><p>Three</p></transfer-event></transfer-timeline>'
    const parent = document.querySelector("transfer-timeline")!
    const events = Array.from(parent.children) as HTMLElement[]
    for(const [index, event] of events.entries()) {
      event.style.display = "contents"
      event.attachShadow({mode: "open"}).innerHTML = '<div><button type="button" draggable="true">Select event</button></div><div><slot name="title"></slot><slot></slot></div>'
      event.shadowRoot!.querySelector("button")!.draggable = true
      vi.spyOn(event, "getBoundingClientRect").mockReturnValue(new DOMRect())
      for(const box of event.shadowRoot!.children) {
        vi.spyOn(box, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 20 + index * 100, 500, 80))
      }
    }
    const point = vi.spyOn($, "pointFromCoords")
    const begin = (source = events[0], frame = false) => {
      const data = new DataTransfer()
      if(frame) {
        editor.features.selection.captureElement(source)
        const mover = editor.features.transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
        expect(mover.draggable).toBe(true)
        mover.dispatchEvent(transferEvent("dragstart", data))
      }
      else {
        const handle = source.shadowRoot!.querySelector("button")!
        handle.focus()
        handle.dispatchEvent(transferEvent("dragstart", data))
      }
      expect(editor.features.manipulation.draggedElement).toBe(source)
      return data
    }
    return {parent, events, point, begin}
  }

  it.each(["edge", "frame"])("reorders contentful widget siblings from the %s using rendered gap previews and preserves dates", handle => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const source = events[0], target = events[2], content = source.innerHTML
    const data = begin(source, handle === "frame")
    point.mockReturnValue({node: target.querySelector("p")!.firstChild!, offset: 2})
    const before = parent.innerHTML
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 290}))
    expect(data.dropEffect).toBe("move")
    const preview = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
    expect(preview).not.toBeNull()
    expect(preview.style.top).toBe("300px")
    expect(parent.innerHTML).toBe(before)
    target.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 290}))
    expect(Array.from(parent.children)).toEqual([events[1], events[2], source])
    expect(source.innerHTML).toBe(content)
    expect(events.map(event => event.getAttribute("date"))).toEqual(["1900", "1800", "2000"])
    expect(source.getAttribute("style")).toBe("display: contents;")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
  })

  it("places widget drop previews between rendered sibling boxes when dragging upward", () => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const data = begin(events[2])
    point.mockReturnValue({node: events[1].querySelector("h2")!.firstChild!, offset: 1})
    events[1].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 125}))
    expect(editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!.style.top).toBe("110px")
    events[1].dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 125}))
    expect(Array.from(parent.children)).toEqual([events[0], events[2], events[1]])
  })

  it("accepts structural widgets by type while excluding them from flow containers", () => {
    const {parent, events} = widgetReorderFixture()
    const source = events[0]
    expect(editor.schema.canInsert(parent, source, parent.childNodes.length)).toBe(true)
    for(const container of [document.body, document.createElement("section"), document.createElement("p"), events[1]]) {
      expect(editor.schema.canInsert(container, source, container.childNodes.length)).toBe(false)
    }
  })

  it.each(["transfer-event*", "widget*"])("allows moving a structural widget into another container declaring %s", content => {
    const {parent, events, point, begin} = widgetReorderFixture()
    editor.schema.extendWidgets([{tagName: "transfer-destination", editingConfig: {content}}])
    const destination = document.createElement("transfer-destination")
    parent.after(destination)
    const source = events[0], date = source.getAttribute("date")
    const data = begin(source)
    point.mockReturnValue({node: destination, offset: 0})
    destination.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 350}))
    expect(data.dropEffect).toBe("move")
    destination.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 350}))
    expect(Array.from(destination.children)).toEqual([source])
    expect(Array.from(parent.children)).toEqual([events[1], events[2]])
    expect(source.getAttribute("date")).toBe(date)
    expect(editor.schema.isContentValid(destination)).toBe(true)
  })

  it("disables dragging and the Move affordance for an immovable widget without locking its content", () => {
    const {parent, events} = widgetReorderFixture()
    editor.schema.extendWidgets([{tagName: "transfer-event", editingConfig: {
      group: "", content: "h2 flow+", movable: false,
    }}])
    const source = events[0]
    editor.features.selection.captureElement(source)
    expect(editor.allows("move", source)).toBe(false)
    expect(editor.allowsSelection("move")).toBe(false)
    expect(editor.allows("edit", source.querySelector("p"))).toBe(true)
    expect(editor.allows("move", parent)).toBe(true)
    const mover = editor.features.transformation.overlay.querySelector<HTMLButtonElement>("#◆transform-overlay-mover")!
    expect(mover.hidden).toBe(true)
    expect(mover.draggable).toBe(false)
    const data = new DataTransfer()
    const start = transferEvent("dragstart", data)
    editor.features.manipulation.startNodeDrag(start as DragEvent, source)
    expect(start.defaultPrevented).toBe(true)
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
    expect(data.types).toHaveLength(0)
  })

  it.each(["gap", "text"])("rejects a structural widget drop outside its parent over a %s", placement => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const paragraph = document.createElement("p")
    paragraph.textContent = "Outside the timeline"
    parent.after(paragraph)
    const data = begin()
    point.mockReturnValue(placement === "text" ? {node: paragraph.firstChild!, offset: 2} : {node: document.body, offset: 1})
    const original = events.map(event => event.innerHTML)
    paragraph.dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 400}))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    paragraph.dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 400}))
    expect(Array.from(parent.children)).toEqual(events)
    expect(events.map(event => event.innerHTML)).toEqual(original)
    expect(events[0].parentElement).toBe(parent)
  })

  it("rejects a no-op widget gap and keeps the original order on cancel", () => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const original = parent.innerHTML
    const data = begin()
    point.mockReturnValue({node: events[1].querySelector("p")!, offset: 0})
    events[1].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 125}))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    point.mockReturnValue({node: events[2].querySelector("p")!, offset: 0})
    events[2].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 290}))
    events[0].shadowRoot!.querySelector("button")!.dispatchEvent(transferEvent("dragend", data))
    expect(parent.innerHTML).toBe(original)
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
  })

  it.each(["h2", "p"])("rejects widget sibling gaps that move %s across a required title", tag => {
    const {events, point} = widgetReorderFixture()
    const source = events[0].querySelector(tag)!
    const {data} = beginDrag(source)
    point.mockReturnValue({node: events[0], offset: tag === "h2" ? 2 : 0})
    const original = events[0].innerHTML
    events[0].dispatchEvent(transferEvent("dragover", data))
    expect(data.dropEffect).toBe("none")
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    events[0].dispatchEvent(transferEvent("drop", data))
    expect(events[0].innerHTML).toBe(original)
  })

  it("keeps unforwarded private widget drag handles out of the editor", () => {
    const {events} = widgetReorderFixture()
    editor.schema.extendWidgets([{tagName: "transfer-event", editingConfig: {content: "h2 flow+"}}])
    const handle = events[0].shadowRoot!.querySelector("button")!
    handle.focus()
    const data = new DataTransfer()
    handle.dispatchEvent(transferEvent("dragstart", data))
    expect(editor.features.manipulation.hasNodeDrag).toBe(false)
    expect(data.getData(nodeDragType)).toBe("")
  })

  it("rechecks widget source identity on drop", () => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const data = begin()
    point.mockReturnValue({node: events[2].querySelector("p")!, offset: 0})
    events[2].dispatchEvent(transferEvent("dragover", data, {clientX: 200, clientY: 290}))
    const replacement = events[0].cloneNode(true)
    events[0].replaceWith(replacement)
    const html = editor.toHTML(true)
    events[2].dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 290}))
    expect(editor.toHTML(true)).toBe(html)
    expect(parent.firstElementChild).toBe(replacement)
  })

  it.each([true, false])("moves live widget nodes with atomic-move support %s and supports undo/redo", atomic => {
    const {parent, events, point, begin} = widgetReorderFixture()
    const move = vi.fn((node: Node, before: Node | null) => { parent.insertBefore(node, before) })
    Object.defineProperty(parent, "moveBefore", {value: atomic ? move : undefined})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const data = begin()
    point.mockReturnValue({node: events[2].querySelector("p")!, offset: 0})
    events[2].dispatchEvent(transferEvent("drop", data, {clientX: 200, clientY: 290}))
    expect(parent.lastElementChild).toBe(events[0])
    expect(move.mock.calls.length).toBe(atomic ? 1 : 0)
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toBe(original)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it("captures a dragged element after dragend from its current DOM, once, without moving it", () => {
    document.body.innerHTML = '<section><demo-widget class="authored ◆temporary"><!--keep--><span>before</span></demo-widget></section><p>Outside</p>'
    const source = document.querySelector("demo-widget")!
    $.selectElement(source)
    expect($.selectedElement).toBe(source)
    const data = new DataTransfer()
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    const token = data.getData(nodeDragType)
    expect(token).not.toBe("")
    const action = editor.features.manipulation.actions.getDraggedSnippet
    expect(action({type: "getDraggedSnippet", token: "foreign"})).toBeNull()
    editor.features.manipulation.endNodeDrag()
    source.querySelector("span")!.textContent = "current"
    const snippet = action({type: "getDraggedSnippet", token})!
    expect(snippet.html).toContain('<demo-widget class="authored"><!--keep--><span>current</span></demo-widget>')
    expect(snippet.html).not.toContain("◆")
    expect(source.isConnected).toBe(true)
    expect(action({type: "getDraggedSnippet", token})).toBeNull()
  })

  it.each(["replace", "disable"])("rejects a dragged snippet after %s", ending => {
    document.body.innerHTML = '<section><demo-widget>old</demo-widget></section><p>Outside</p>'
    const source = document.querySelector("demo-widget")!
    $.selectElement(source)
    const data = new DataTransfer()
    editor.features.manipulation.startNodeDrag(transferEvent("dragstart", data) as DragEvent, source)
    expect(data.getData(nodeDragType)).not.toBe("")
    if(ending === "replace") source.replaceWith(source.cloneNode(true))
    else editor.features.manipulation.disable()
    expect(editor.features.manipulation.actions.getDraggedSnippet({type: "getDraggedSnippet", token: data.getData(nodeDragType)})).toBeNull()
  })

  function dropAt(data: DataTransfer, node: Node, offset: number, extra: Record<string, unknown> = {}) {
    vi.spyOn($, "pointFromCoords").mockReturnValue({node, offset})
    const event = transferEvent("drop", data, extra)
    document.body.dispatchEvent(event)
    return event
  }

  it.each(["move", "copy", "cancel"])("keeps the dragged widget in the breadcrumb until %s ends", ending => {
    document.body.innerHTML = '<blockquote><demo-widget>source<!--keep--></demo-widget></blockquote><blockquote><p>target</p></blockquote>'
    const source = document.querySelector("demo-widget")!, target = document.querySelector("blockquote:last-child")!
    const {data, surface} = beginDrag(source)
    const post = vi.spyOn(editor, "postHostMessage")
    const latest = () => post.mock.calls.filter(([message]) => (message as {type: string}).type === selectionChangeEvent)
      .at(-1)![0] as {detail: SelectionChangeDetail}
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target, offset: 1})
    target.dispatchEvent(transferEvent("dragover", data))
    editor.postSelectionPath()
    expect(latest().detail.path.at(-1)?.path).toEqual([0, 0])
    expect(latest().detail.gap).toBeUndefined()
    if(ending === "cancel") surface.dispatchEvent(transferEvent("dragend", data))
    else dropAt(data, target, 1, {ctrlKey: ending === "copy"})
    expect(editor.features.manipulation.draggedElement).toBeNull()
    expect(latest().detail.path.at(-1)?.path).toEqual(ending === "cancel" ? [0, 0] : [1, 1])
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("derives the dragged breadcrumb from the current DOM and releases disconnected sources", () => {
    document.body.innerHTML = '<blockquote><demo-widget>source</demo-widget></blockquote><blockquote><p>target</p></blockquote>'
    const source = document.querySelector("demo-widget")!, target = document.querySelector("blockquote:last-child")!
    beginDrag(source)
    const post = vi.spyOn(editor, "postHostMessage")
    const latest = () => post.mock.calls.filter(([message]) => (message as {type: string}).type === selectionChangeEvent)
      .at(-1)![0] as {detail: SelectionChangeDetail}
    target.append(source)
    $.move(target, 0)
    editor.postSelectionPath()
    expect(latest().detail.path.at(-1)?.path).toEqual([1, 1])
    source.remove()
    editor.postSelectionPath()
    expect(editor.features.manipulation.draggedElement).toBeNull()
    expect(latest().detail.path.at(-1)?.path).toEqual([])
    expect(latest().detail.path.at(-1)?.sections?.at(-1)?.path).toEqual([1])
    $.move(document.body, 2)
    editor.postSelectionPath()
    expect(latest().detail.gap).toEqual({parentPath: [], offset: 2})
  })

  it.each(["mover", "scale-up", "scale-right", "scale-down", "scale-left"].flatMap(handle =>
    [false, true].map(copy => ({handle, copy}))))("uses native element drag semantics from $handle (copy: $copy)", ({handle, copy}) => {
    document.body.innerHTML = '<blockquote><demo-widget draggable="false">before<!--keep--><b>content</b></demo-widget></blockquote><p>target</p>'
    const source = document.querySelector("demo-widget")!, quote = source.parentElement!
    const children = Array.from(source.childNodes)
    editor.features.selection.captureElement(source)
    const mover = editor.features.transformation.overlay.querySelector<HTMLElement>(`#◆transform-overlay-${handle}`)!
    expect(mover.draggable).toBe(true)
    const down = new PointerEvent("pointerdown", {bubbles: true, composed: true, cancelable: true, button: 0})
    mover.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(false)
    const data = new DataTransfer()
    const start = transferEvent("dragstart", data)
    mover.dispatchEvent(start)
    expect(start.defaultPrevented).toBe(false)
    expect(data.effectAllowed).toBe("copyMove")
    expect(data.getData("application/x-webwriter-node")).not.toBe("")
    expect(data.getData("text/html")).not.toContain("◆")
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    const over = transferEvent("dragover", data, {ctrlKey: copy})
    document.body.dispatchEvent(over)
    expect(data.dropEffect).toBe(copy ? "copy" : "move")
    dropAt(data, document.body, 2, {ctrlKey: copy})
    const result = document.body.lastElementChild!
    expect(result.localName).toBe("demo-widget")
    expect(result.getAttribute("draggable")).toBe("false")
    if(copy) {
      expect(source.parentElement).toBe(quote)
      expect(result).not.toBe(source)
    }
    else {
      expect(result).toBe(source)
      expect(Array.from(source.childNodes)).toEqual(children)
    }
    mover.dispatchEvent(transferEvent("dragend", data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.toHTML(true)).not.toMatch(/◆|transform-overlay|node-drag-surface/)
  })

  it.each([[80, "left"], [220, "right"], [500, "right"]] as const)("floats dragged content at x=%i with native CSS", (x, side) => {
    document.body.innerHTML = '<pre>source</pre><blockquote><p>nested</p></blockquote>'
    const source = document.querySelector("pre")!, target = document.querySelector("blockquote")!
    const nested = target.querySelector("p")!
    vi.spyOn(nested, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const {data} = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstElementChild!.firstChild!, offset: 2})
    target.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 50}))
    const preview = editor.appendix.querySelector("#◆float-drop-preview")
    expect(preview?.getAttribute("part")).toContain(`float-drop-preview-${side}`)
    target.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: 50}))
    expect(source.parentElement).toBe(target)
    expect(source.nextElementSibling).toBe(nested)
    expectClassFloat(source, side)
    expect(source.style.maxWidth).toBe("")
    expect(source.style.marginLeft).toBe("")
    expect(source.style.marginRight).toBe("")
    expect(source.style.getPropertyValue("--ww-float-spacing")).toBe("")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("rejects a dragged inline element's descendants before resolving the containing paragraph", () => {
    document.body.innerHTML = '<p><strong>source <span>nested</span></strong> rest</p>'
    const source = document.querySelector("strong")!
    const child = source.querySelector("span")!
    vi.spyOn(document.querySelector("p")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const event = new MouseEvent("mousemove", {clientX: 125, clientY: 50, bubbles: true})
    child.dispatchEvent(event)
    expect(editor.features.manipulation.floatDropTarget(event, source)).toBeNull()
  })

  it("keeps ribbon snippet drops on visible text at the native caret and leaves blank space eligible for floats", () => {
    document.body.innerHTML = '<p>before after</p><p>end</p>'
    const textNode = document.querySelector("p")!.firstChild!
    const source = document.createElement("div")
    const data = new DataTransfer()
    data.setData(ribbonInsertionDragType, "user-snippet:saved")
    const hitText = vi.spyOn($, "pointFromCoords").mockReturnValue({node: textNode, offset: 7})
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([new DOMRect(100, 40, 80, 18)] as unknown as DOMRectList)
    const prepare = vi.spyOn(editor.features.manipulation, "prepareFloatDropTargets")

    const overText = transferEvent("dragover", data, {clientX: 140, clientY: 49}) as MouseEvent
    expect(editor.features.manipulation.floatDropTarget(overText, source)).toBeNull()
    expect(prepare).not.toHaveBeenCalled()

    const inBlankSpace = transferEvent("dragover", data, {clientX: 80, clientY: 49}) as MouseEvent
    editor.features.manipulation.floatDropTarget(inBlankSpace, source)
    expect(hitText).toHaveBeenCalledTimes(2)
    expect(prepare).toHaveBeenCalledOnce()
  })

  it.each([
    ["the dragged element", "source"],
    ["a descendant", "nested"],
  ] as const)("does not float or preview a drop onto %s in either half", (_description, hitSelector) => {
    for(const x of [125, 175]) {
      document.body.innerHTML = '<blockquote style="color: red; float: left; margin: 8px; width: 80px"><p>source <strong>nested</strong></p></blockquote><p>end</p>'
      const source = document.querySelector("blockquote")!
      const hit = hitSelector === "source" ? source : source.querySelector("strong")!
      const originalStyle = source.getAttribute("style")
      const originalOrder = Array.from(document.body.childNodes)
      vi.spyOn(hit, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
      const {data} = beginDrag(source)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: hit, offset: hit === source ? 0 : 1})

      hit.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 50}))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
      hit.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: 50}))

      expect(source.getAttribute("style")).toBe(originalStyle)
      expect(Array.from(document.body.childNodes)).toEqual(originalOrder)
      expect(document.body.firstElementChild).toBe(source)
      expect(document.body.lastElementChild?.textContent).toBe("end")
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
  })

  it.each([[80, "left"], [220, "right"]] as const)("extends the %s margin target beyond the preview footprint", (x, side) => {
    document.body.innerHTML = '<video style="width:40px;min-width:0;height:60px"></video><p>target</p><p>displaced content</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 60))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    const {data} = beginDrag(source)
    const event = new MouseEvent("mousemove", {clientX:x, clientY:100})
    expect(editor.features.manipulation.floatDropTarget(event, source)).toBe(target)
    expect(editor.features.manipulation.floatSide(target, x)).toBe(side)
    editor.features.manipulation.showFloatDropPreview(target, side, "transfer", source)
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(parseFloat(preview.style.top)).toBe(50)
    expect(parseFloat(preview.style.height)).toBe(60)
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:150, clientY:100}), source)).toBeNull()
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:x, clientY:500}), source)).toBe(target)
    document.body.dispatchEvent(transferEvent("drop", data, {clientX:x, clientY:100}))
    expect(source.nextElementSibling).toBe(target)
    expectClassFloat(source, side)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(document.body.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("keeps native minimum widths in float previews without changing authored sizing", () => {
    document.body.innerHTML = '<video style="width:120px;min-width:175px;height:90px"></video><p>target</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 175, 90))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 300, 30))
    const authored = source.getAttribute("style")
    editor.features.manipulation.showFloatDropPreview(target, "left", "transfer", source)
    const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
    expect(parseFloat(preview.style.width)).toBe(175)
    expect(parseFloat(preview.style.height)).toBe(90)
    expect(source.getAttribute("style")).toBe(authored)
    editor.features.manipulation.clearFloatDropPreview("transfer")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("measures drop targets in many parents with one reused probe", () => {
    document.body.innerHTML = '<table><tbody>' + Array.from({length: 8}, (_, row) =>
      `<tr><td><p>cell ${row}a</p></td><td><p>cell ${row}b</p></td></tr>`).join("") + '</tbody></table><video controls style="width:40px;height:120px"></video>'
    const source = document.querySelector("video")!
    vi.spyOn(document.querySelector("table")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 400, 320))
    document.body.style.cssText = 'padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 900))
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 800, 40, 120))
    for(const [index, cell] of Array.from(document.querySelectorAll("td")).entries()) {
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 40))
      vi.spyOn(cell.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 30))
    }
    // Each element inserted into the appendix makes the style engine repeat
    // BODY's :has() tests over the document; count them.
    const inserted: Node[] = []
    const observer = new MutationObserver(records => records.forEach(record => inserted.push(...Array.from(record.addedNodes))))
    observer.observe(editor.appendix, {subtree: true, childList: true})
    editor.features.manipulation.prepareFloatDropTargets(source)
    inserted.push(...observer.takeRecords().flatMap(record => Array.from(record.addedNodes)))
    observer.disconnect()
    // Sixteen cells are sixteen parents with two sides each. Their shared
    // lengths are resolved once and one probe serves every parent.
    const probes = inserted.filter(node => node instanceof HTMLElement && node.parentElement?.parentNode !== editor.appendix && !node.id)
    expect(inserted.length).toBeLessThan(20)
    expect(probes.length).toBeLessThan(20)
    for(const paragraph of Array.from(document.querySelectorAll("td > p")).slice(0, 4)) {
      const rect = paragraph.getBoundingClientRect()
      const event = new MouseEvent("mousemove", {clientX: rect.right - 4, clientY: rect.top + 10})
      expect(editor.features.manipulation.floatDropTarget(event, source)).toBeNull()
    }
  })

  it("finds the document's other floats once while measuring many parents", () => {
    document.body.innerHTML = '<aside class="ww-float-right" style="width:120px">note</aside><table><tbody>' + Array.from({length: 8}, (_, row) =>
      `<tr><td><p>cell ${row}a</p></td><td><p>cell ${row}b</p></td></tr>`).join("") + '</tbody></table><video controls style="width:40px;height:120px"></video>'
    const source = document.querySelector("video")!
    vi.spyOn(document.querySelector("table")!, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 400, 320))
    document.body.style.cssText = 'padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 900))
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 800, 40, 120))
    for(const [index, cell] of Array.from(document.querySelectorAll("td")).entries()) {
      vi.spyOn(cell, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 40))
      vi.spyOn(cell.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(100 + index % 2 * 200, Math.floor(index / 2) * 40, 200, 30))
    }
    const floatQueries = () => query.mock.calls.filter(([selector]) => String(selector).includes(".ww-float-left")).length
    const query = vi.spyOn(document.body, "querySelectorAll")
    editor.features.manipulation.prepareFloatDropTargets(source)
    expect(floatQueries()).toBe(1)
    const paragraph = document.querySelector("td > p")!, rect = paragraph.getBoundingClientRect()
    const event = new MouseEvent("mousemove", {clientX: rect.right - 4, clientY: rect.top + 10})
    expect(editor.features.manipulation.floatDropTarget(event, source)).toBeNull()
    expect(floatQueries()).toBe(1)

    // A float that appears later belongs to the next measurement, which the
    // drag schedules for every authored change.
    document.querySelector("aside")!.classList.replace("ww-float-right", "ww-float-left")
    editor.features.manipulation.prepareFloatDropTargets(source)
    expect(floatQueries()).toBe(2)
    // A single preview outside such a pass still reads the current floats.
    editor.features.manipulation.clearFloatDropTargets()
    editor.features.manipulation.showFloatDropPreview(paragraph, "left", "transfer", source)
    expect(floatQueries()).toBe(3)
    expect(document.body.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it("shares a float drop with BODY's column tokens as one change and refreshes its selection once", async () => {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(1800)
    document.body.innerHTML = '<video style="width:40px;height:60px"></video><p>target</p><p>displaced content</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 60))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const {data} = beginDrag(source)
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX: 80, clientY: 100}), source)).toBe(target)
    await new Promise(resolve => setTimeout(resolve))
    let changes = 0, tokens: string | null = null
    const count = (transaction: {changed: Map<unknown, unknown>}) => { if(transaction.changed.size) changes++ }
    editor.doc.doc.on("afterTransaction", count)
    const process = vi.spyOn(editor.features.selection, "processSelection")
    try {
      document.body.dispatchEvent(transferEvent("drop", data, {clientX: 80, clientY: 100}))
      // The tokens are authored state: written with the drop, not by a later refresh.
      tokens = document.body.getAttribute("style")
      expect(document.body.style.getPropertyValue("--ww-left-column-default-width")).not.toBe("")
      expect(process).not.toHaveBeenCalled()
      await new Promise(resolve => setTimeout(resolve))
      await new Promise(resolve => setTimeout(resolve))
      expect(changes).toBe(1)
      expect(process).toHaveBeenCalledTimes(1)
    }
    finally { editor.doc.doc.off("afterTransaction", count) }
    expectClassFloat(source, "left")
    expect(source.nextElementSibling).toBe(target)
    expect($.selectedElement).toBe(source)
    expect(hasPresentationState(source, "element-selected")).toBe(true)

    editor.doc.undo()
    const restored = document.querySelector("video")!
    expect(restored).not.toHaveClass("ww-float-left")
    expect(restored.nextElementSibling).toBe(target)
    expect(document.body.style.getPropertyValue("--ww-left-column-default-width")).toBe("")
    editor.doc.redo()
    expect(document.querySelector("video")).toHaveClass("ww-float-left")
    expect(document.body.getAttribute("style")).toBe(tokens)
    expect(editor.toHTML(true)).not.toMatch(/◆|float-drop-preview|node-drag-surface/)
  })

  it("previews every successive paragraph in both drag directions without remeasurement", () => {
    document.body.innerHTML = '<p>first</p><p>second</p><p>third</p><video controls style="width:40px;height:120px"></video>'
    const source = document.querySelector("video")!, paragraphs = Array.from(document.querySelectorAll("p"))
    document.body.style.cssText = 'padding-left:100px;padding-right:100px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 500))
    const sourceRect = vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 120))
    for(const [index, paragraph] of paragraphs.entries()) vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, index * 40, 400, 30))
    editor.features.manipulation.prepareFloatDropTargets(source)
    sourceRect.mockClear()
    for(const index of [0, 1, 2, 1, 0]) {
      const x = 580, event = new MouseEvent("mousemove", {clientX:x, clientY:index * 40 + 10})
      const target = editor.features.manipulation.floatDropTarget(event, source)
      expect(target).toBe(paragraphs[index])
      editor.features.manipulation.showFloatDropPreview(target!, "right", "transfer", source)
      expect(parseFloat(editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!.style.top)).toBe(index * 40)
    }
    expect(sourceRect).not.toHaveBeenCalled()
  })

  it.each([false, true].flatMap(copy => ["before", "after"].map(edge => ({copy, edge}))))("returns floated content to a zero-margin flow gap from $edge (copy: $copy)", ({copy, edge}) => {
    document.body.innerHTML = '<picture style="width:80px;margin:9px;color:teal" class="ww-float-right"><!--keep--><img alt="source"></picture><blockquote><p>first</p><!--boundary--><p>second</p></blockquote>'
    const source = document.querySelector("picture")!, quote = document.querySelector("blockquote")!
    const [first, second] = Array.from(quote.children)
    const child = source.querySelector("img")!
    const comment = quote.childNodes[1]
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 80))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 130, 100, 80))
    const target = edge === "before" ? second : first
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 2})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const {data} = beginDrag(source)
    const point = {clientX: 150, clientY: edge === "before" ? 132 : 128, ctrlKey: copy}
    target.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).not.toBeNull()
    target.dispatchEvent(transferEvent("drop", data, point))
    const placed = quote.children[1] as HTMLElement
    expect(Array.from(quote.children).map(element => element.localName)).toEqual(["p", "picture", "p"])
    expect(placed).not.toHaveClass("ww-float-right")
    expect(placed.style.margin).toBe("9px")
    expect(placed.style.width).toBe("80px")
    expect(placed.style.color).toBe("teal")
    expect(placed === source).toBe(!copy)
    if(!copy) expect(placed.querySelector("img")).toBe(child)
    expect(quote.contains(comment)).toBe(true)
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    editor.doc.syncFromDOM()
    const changed = editor.toHTML(true)
    expect(changed).not.toMatch(/◆|drop-range|float-drop-preview/)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })

  it.each([false, true])("uses one projected flow slot beside a sole float (empty paragraph first: %s)", paragraphFirst => {
    const media = '<picture id="only-source" style="position:static;float:right;height:120px;margin:0" class="ww-float-right"><!--inside--><img alt="only"></picture>'
    const paragraph = '<p id="empty"><br></p>'
    document.body.innerHTML = paragraphFirst ? paragraph + '<!--keep-->' + media : media + '<!--keep-->' + paragraph
    document.body.style.cssText = '--ww-float-width:280px;padding-left:200px;padding-right:480px'
    const source = document.querySelector("picture")!, empty = document.querySelector("p")!
    const children = Array.from(source.childNodes), authored = document.body.innerHTML
    const rect = HTMLElement.prototype.getBoundingClientRect
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      if(this === document.body) return new DOMRect(0, 0, 1400, 700)
      if(this === source) return new DOMRect(1100, 20, 140, 120)
      if(this === empty) return new DOMRect(200, 20, 720, 28)
      // Supply the layout engine's result for the isolated no-float projection.
      if(this.getRootNode() instanceof ShadowRoot && parseFloat(this.style.blockSize) === 0) return new DOMRect(340, 20, 720, 0)
      return rect.call(this)
    })
    const clone = vi.spyOn(source, "cloneNode")
    const {data, surface} = beginDrag(source)
    const reference = paragraphFirst ? empty : source
    for(const y of [18, 34, 50, 100]) {
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 700, clientY:y}))
      const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
      expect(marker).not.toBeNull()
      expect(marker.style.left).toBe("340px")
      expect(marker.style.top).toBe("20px")
      expect(marker.style.width).toBe("720px")
      const range = editor.features.manipulation.dropRange(new MouseEvent("mousemove", {clientX:700, clientY:y}), source)!
      expect(range.startContainer).toBe(document.body)
      expect(document.body.childNodes[range.startOffset]).toBe(reference)
    }
    expect(clone).not.toHaveBeenCalled()
    expect(document.body.innerHTML).toBe(authored)
    expect(Array.from(source.childNodes)).toEqual(children)
    // Live edits invalidate the empty slot before the geometry cache rebuilds.
    empty.textContent = "Now authored content"
    expect(editor.features.manipulation.emptyFlowDropRange(new MouseEvent("mousemove", {clientX:700, clientY:100}), source)).toBeNull()
    surface.dispatchEvent(transferEvent("dragend", data))
    expect(editor.appendix.querySelector('[part~="drop-range-gap"]')).toBeNull()
    expect(editor.appendix.querySelectorAll('div[style*="visibility: hidden"]')).toHaveLength(0)
  })

  it("keeps the visible content column available when a projected float would cover it", () => {
    document.body.innerHTML = '<picture><img alt="first"></picture><picture><img alt="second"></picture><video class="ww-float-right" style="float:right;width:720px;height:300px"></video>'
    document.body.style.cssText = '--ww-float-width:720px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const [first, second, source] = Array.from(document.body.children)
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 50, 720, 200))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 250, 720, 200))
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(1100, 50, 720, 300))
    // Native hit testing resolves atomic media to an outer boundary.
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    const {data} = beginDrag(source)
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:700, clientY:350}), source)).toBeNull()
    const point = {clientX: 700, clientY: 252}
    second.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    const marker = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-gap"]')!
    expect(marker.style.width).toBe("720px")
    expect(marker.style.height).toBe("24px")
    expect(marker.style.top).toBe("250px")
    second.dispatchEvent(transferEvent("drop", data, point))
    expect(Array.from(document.body.children)).toEqual([first, source, second])
    expect(source).not.toHaveClass("ww-float-right")
    expect(marker.isConnected).toBe(false)
  })

  it("keeps float drop previews at the top when attribution reserves space below", () => {
    document.body.innerHTML = '<video style="width:40px;height:60px;--ww-float-attribution-before:18px"></video><p>target</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 200, 40, 60))
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    editor.features.manipulation.showFloatDropPreview(target, "right", "transfer", source)
    expect(parseFloat(editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!.style.top)).toBe(50)
  })

  it("measures a standard insertion once per lane across many sibling targets", () => {
    document.body.innerHTML = Array.from({length:50}, (_, index) => `<p>${index}</p>`).join("")
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 2000))
    for(const [index, paragraph] of Array.from(document.querySelectorAll("p")).entries()) {
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(0, index * 40, 600, 30))
    }
    const source = document.createElement("video")
    const clone = vi.spyOn(source, "cloneNode")
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:300, clientY:1990}), source)).toBeNull()
    expect(clone).toHaveBeenCalledTimes(2)
    for(let index = 0; index < 50; index++) editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:300, clientY:index * 40}), source)
    expect(clone).toHaveBeenCalledTimes(2)
    expect(editor.appendix.querySelector("video")).toBeNull()
    expect(document.body.querySelectorAll("p")).toHaveLength(50)
  })

  it("does not keep a remotely removed preview target eligible for dropping", () => {
    document.body.innerHTML = '<video style="width:40px;height:60px"></video><p>target</p>'
    const source = document.querySelector("video")!, target = document.querySelector("p")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 100, 30))
    editor.features.manipulation.showFloatDropPreview(target, "left", "transfer", source)
    target.remove()
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:120, clientY:70}), source)).toBeNull()
  })

  it.each([[5, "left"], [1395, "right"]] as const)("floats gutter drops at x=%i below a mostly empty document", (x, side) => {
    document.body.innerHTML = '<p>Only paragraph</p>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    Object.defineProperty(document.documentElement, "clientWidth", {configurable: true, value: 1400})
    try {
      const paragraph = document.querySelector("p")!
      vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 1})
      const data = ribbonData("video")
      const point = {clientX: x, clientY: 690}
      document.body.dispatchEvent(transferEvent("dragover", data, point))
      const preview = editor.appendix.querySelector("#◆float-drop-preview")
      expect(preview?.getAttribute("part")).toContain(`float-drop-preview-${side}`)
      document.body.dispatchEvent(transferEvent("drop", data, point))
      const video = document.querySelector("video")!
      expectClassFloat(video, side)
      expect(video.nextElementSibling).toBe(paragraph)
      expect(video.style.position).toBe("")
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
      expect(editor.toHTML(true)).not.toContain("◆")
      editor.doc.syncFromDOM()
      const floated = editor.toHTML(true)
      editor.doc.undo()
      expect(document.querySelector("video")).toBeNull()
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(floated)
    }
    finally { Reflect.deleteProperty(document.documentElement, "clientWidth") }
  })

  it.each([[5, "left"], [1395, "right"]] as const)("floats a dragged paragraph in the %s outer margin even when the caret resolves to another paragraph", (x, side) => {
    document.body.innerHTML = '<p id="source">Source</p><p id="anchor">Anchor</p>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const source = document.querySelector<HTMLElement>("#source")!, anchor = document.querySelector<HTMLElement>("#anchor")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 100, 720, 30))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: anchor.firstChild!, offset: 2})
    const {data} = beginDrag(source)
    const point = {clientX: x, clientY: 690}
    document.documentElement.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")?.getAttribute("part")).toContain(`float-drop-preview-${side}`)
    document.documentElement.dispatchEvent(transferEvent("drop", data, point))
    expect(source.classList.contains(`ww-float-${side}`)).toBe(true)
    expect(source.nextElementSibling).toBe(anchor)
    expect(source.textContent).toBe("Source")
    expect(anchor.textContent).toBe("Anchor")
  })

  it.each(["left", "right"] as const)("offers both float columns when the existing float is on the %s", side => {
    document.body.innerHTML = `<blockquote class="ww-float-${side}">Existing</blockquote><p>Anchor</p><video style="width:80px;height:60px"></video>`
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const anchor = document.querySelector("p")!, source = document.querySelector("video")!
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: anchor.firstChild!, offset: 2})
    for(const targetSide of ["left", "right"] as const) {
      const data = beginDrag(source).data, point = {clientX: targetSide === "left" ? 5 : 1395, clientY: 690}
      document.documentElement.dispatchEvent(transferEvent("dragover", data, point))
      expect(editor.appendix.querySelector("#◆float-drop-preview")?.getAttribute("part")).toContain(`float-drop-preview-${targetSide}`)
      document.documentElement.dispatchEvent(transferEvent("drop", data, point))
      expect(source.classList.contains(`ww-float-${targetSide}`)).toBe(true)
      expect(document.querySelector("blockquote")!.classList.contains(`ww-float-${side}`)).toBe(true)
    }
  })

  it("chooses the nearest live gutter anchor without remeasuring or floating content-column gaps", () => {
    document.body.innerHTML = '<p>first</p><p>last</p>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const paragraphs = Array.from(document.querySelectorAll("p"))
    const firstBox = vi.spyOn(paragraphs[0], "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    const lastBox = vi.spyOn(paragraphs[1], "getBoundingClientRect").mockReturnValue(new DOMRect(340, 200, 720, 30))
    const source = document.createElement("video")
    source.controls = true
    editor.features.manipulation.prepareFloatDropTargets(source)
    firstBox.mockClear(); lastBox.mockClear()
    const point = new MouseEvent("mousemove", {clientX:1395, clientY:690})
    expect(editor.features.manipulation.floatDropTarget(point, source)).toBe(paragraphs[1])
    expect(editor.features.manipulation.floatSide(paragraphs[1], 1395)).toBe("right")
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:700, clientY:690}), source)).toBeNull()
    paragraphs[1].remove()
    expect(editor.features.manipulation.floatDropTarget(point, source)).toBe(paragraphs[0])
    expect(firstBox).not.toHaveBeenCalled()
    expect(lastBox).not.toHaveBeenCalled()
  })

  it.each(["video", "svg", "table", "test-widget"])("floats a dragged %s from an empty gutter without rebuilding its contents", tag => {
    editor.schema.extendWidgets([{tagName: "test-widget"}])
    document.body.innerHTML = `<p>anchor</p>${tag === "table" ? '<table><tbody><tr><td>keep</td></tr></tbody></table>' : `<${tag}><!--keep--></${tag}>`}`
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const paragraph = document.querySelector("p")!, source = document.body.lastElementChild!
    const children = Array.from(source.childNodes)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(340, 20, 720, 30))
    const {data} = beginDrag(source)
    const point = {clientX:1395, clientY:690}
    document.body.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).not.toBeNull()
    document.body.dispatchEvent(transferEvent("drop", data, point))
    expect(source.nextElementSibling).toBe(paragraph)
    expectClassFloat(source as HTMLElement | SVGSVGElement, "right")
    expect(Array.from(source.childNodes)).toEqual(children)
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆")
  })

  it("extends a narrow nested element's side targets through the full viewport margins", () => {
    document.body.innerHTML = '<blockquote><p>nested</p></blockquote>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    vi.spyOn(document.querySelector("blockquote")!, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 20, 200, 30))
    vi.spyOn(document.querySelector("p")!, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 20, 200, 30))
    const source = document.createElement("p")
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:1000, clientY:690}), source)).toBe(document.querySelector("p"))
    expect(editor.features.manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX:1395, clientY:690}), source)).toBe(document.querySelector("p"))
  })

  describe("float drop zones of a long document", () => {
    type Targets = {byTop?: unknown[]} | null
    const targets = () => (editor.features.manipulation as unknown as {floatDropTargets: Targets}).floatDropTargets
    let scrollY: PropertyDescriptor | undefined
    beforeEach(() => {
      scrollY = Object.getOwnPropertyDescriptor(window, "scrollY")
      Object.defineProperty(window, "scrollY", {configurable: true, value: 0})
    })
    afterEach(() => {
      if(scrollY) Object.defineProperty(window, "scrollY", scrollY)
      else Reflect.deleteProperty(window, "scrollY")
    })
    const scrollTo = (y: number) => {
      Object.defineProperty(window, "scrollY", {configurable: true, value: y})
      document.dispatchEvent(new Event("scroll"))
    }

    /** Irregular but valid structure: unequal heights, overlapping boxes,
     * out-of-order tops, nested lists and tables, a widget and an empty box. */
    function longDocument() {
      const blocks: string[] = []
      for(let index = 0; index < 120; index++) {
        blocks.push(index % 17 === 5 ? `<ul><li>item ${index}</li><li>item ${index}b</li></ul>`
          : index % 23 === 7 ? `<table><tbody><tr><td>cell ${index}</td><td>cell ${index}b</td></tr></tbody></table>`
          : index % 29 === 3 ? `<demo-widget>widget ${index}<!--keep--></demo-widget>`
          : `<p>paragraph ${index}</p>`)
      }
      document.body.innerHTML = blocks.join("") + '<video controls style="width:80px;height:90px"></video>'
      document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
      vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 20000))
      let top = 10
      for(const [index, element] of Array.from(document.body.querySelectorAll("p, ul, li, table, tbody, tr, td, demo-widget")).entries()) {
        const height = index % 11 === 4 ? 0 : 20 + index * 7 % 53
        // Every ninth box overlaps its predecessor and every thirteenth sits
        // above it, as negative margins or positioned content can.
        const y = index % 13 === 6 ? top - 120 : index % 9 === 2 ? top - 15 : top
        vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(340 + index % 3 * 20, y, 720 - index % 3 * 40, height))
        top += element.localName === "li" || element.localName === "td" || element.localName === "tr" || element.localName === "tbody" ? 0 : height + 12
      }
      const source = document.querySelector("video")!
      vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(340, top, 80, 90))
      return source
    }

    /** A paragraph whose box no other box shares or follows closely. */
    function plainAnchor(minimumTop: number) {
      const tops = Array.from(document.body.querySelectorAll("*")).map(element => element.getBoundingClientRect().top)
      return Array.from(document.body.children).find(element => {
        const box = element.getBoundingClientRect()
        return element.localName === "p" && box.top > minimumTop && box.height > 0
          && tops.filter(top => top >= box.top - 100 && top <= box.top + 30).length === 1
      })!
    }

    it("selects the same target and preview rectangle as a scan of every zone, before and after scrolling", () => {
      const source = longDocument()
      const manipulation = editor.features.manipulation
      manipulation.prepareFloatDropTargets(source)
      const prepared = targets()!
      expect(prepared.byTop).toBeDefined()
      let seed = 11, compared = 0, found = 0
      const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
      for(const scroll of [0, 2400, 5100, 900]) {
        scrollTo(scroll)
        for(let index = 0; index < 400; index++) {
          const event = new MouseEvent("mousemove", {clientX: random() * 1600 - 100, clientY: random() * 1100 - 150})
          const indexed = manipulation.floatDropTarget(event, source)
          const indexedHit = (manipulation as unknown as {floatDropHit: unknown}).floatDropHit
          const byTop = prepared.byTop
          prepared.byTop = undefined
          try {
            expect(manipulation.floatDropTarget(event, source)).toBe(indexed)
            expect((manipulation as unknown as {floatDropHit: unknown}).floatDropHit).toEqual(indexedHit)
          }
          finally { prepared.byTop = byTop }
          compared++
          if(indexed) found++
        }
      }
      expect(compared).toBe(1600)
      expect(found).toBeGreaterThan(400)
      // Hovering never measured again.
      expect(targets()).toBe(prepared)
      // An unusable scroll offset falls back to the scan and still ends.
      scrollTo(Number.NaN)
      manipulation.floatDropTarget(new MouseEvent("mousemove", {clientX: 1395, clientY: 300}), source)
    })

    it("offers anchors that were off-screen at drag start when the drag scrolls to them, and drops there with undo and redo", () => {
      const source = longDocument()
      const far = plainAnchor(3000)
      const box = far.getBoundingClientRect()
      expect(box.top).toBeGreaterThan(3000)
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      const before = editor.toHTML(true)
      const {data} = beginDrag(source)
      const prepared = targets()
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: far.firstChild!, offset: 1})
      const zone = (prepared as unknown as {zones: {container: Element, side: string, rect: DOMRect}[]}).zones
        .find(zone => zone.container === far && zone.side === "right")!
      // The pointer stays in the viewport while the document scrolls beneath it.
      const scroll = zone.rect.top - 300
      scrollTo(scroll)
      const point = {clientX: 1395, clientY: 310}
      document.body.dispatchEvent(transferEvent("dragover", data, point))
      expect(targets()).toBe(prepared)
      const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
      expect(preview.getAttribute("part")).toContain("float-drop-preview-right")
      // At the zone measured at drag start, moved by the scroll since.
      expect(parseFloat(preview.style.top)).toBeCloseTo(zone.rect.top - scroll)
      document.body.dispatchEvent(transferEvent("drop", data, point))
      expect(source.nextElementSibling).toBe(far)
      expectClassFloat(source, "right")
      expect(targets()).toBeNull()
      editor.doc.syncFromDOM()
      const floated = editor.toHTML(true)
      expect(floated).not.toMatch(/◆|float-drop-preview/)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(before)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(floated)
    })

    it("releases measurement, observers and listeners when the drag is cancelled or the editor is destroyed", () => {
      const source = longDocument()
      const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect")
      const removed = vi.spyOn(document, "removeEventListener")
      const {data, surface} = beginDrag(source)
      expect(targets()).not.toBeNull()
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: 1395, clientY: 300}))
      surface.dispatchEvent(transferEvent("dragend", data))
      expect(targets()).toBeNull()
      expect(disconnect).toHaveBeenCalled()
      expect(removed.mock.calls.some(([type]) => type === "scroll")).toBe(true)
      expect(Array.from(editor.appendix.querySelectorAll("div")).some(element => element.style.position === "fixed" && element.style.visibility === "hidden")).toBe(false)
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()

      beginDrag(source)
      expect(targets()).not.toBeNull()
      editor.features.manipulation.disable()
      expect(targets()).toBeNull()
      expect(document.body.innerHTML).not.toMatch(/◆|float-drop-preview/)
    })

    it.each(["anchor", "source"] as const)("rebuilds after a remote edit replaces the %s during the drag", async replaced => {
      const source = longDocument()
      const anchor = plainAnchor(1500)
      const box = anchor.getBoundingClientRect()
      editor.features.manipulation.prepareFloatDropTargets(source)
      const prepared = targets()
      const replacement = (replaced === "anchor" ? anchor : source).cloneNode(true) as Element
      vi.spyOn(replacement, "getBoundingClientRect").mockReturnValue(replaced === "anchor" ? box : source.getBoundingClientRect())
      ;(replaced === "anchor" ? anchor : source).replaceWith(replacement)
      const point = new MouseEvent("mousemove", {clientX: 1395, clientY: box.top + 2})
      // A stale anchor is never offered, even before the rebuild.
      if(replaced === "anchor") expect(editor.features.manipulation.floatDropTarget(point, source)).not.toBe(anchor)
      await new Promise(resolve => setTimeout(resolve))
      await new Promise(resolve => requestAnimationFrame(resolve))
      await new Promise(resolve => requestAnimationFrame(resolve))
      expect(targets()).not.toBe(prepared)
      if(replaced === "anchor") expect(editor.features.manipulation.floatDropTarget(point, source)).toBe(replacement)
      else {
        // The detached source is measured as a template; nothing authored changes.
        const html = document.body.innerHTML
        editor.features.manipulation.floatDropTarget(point, source)
        expect(document.body.innerHTML).toBe(html)
        expect(source.isConnected).toBe(false)
      }
      editor.features.manipulation.clearFloatDropTargets()
      expect(targets()).toBeNull()
    })
  })

  it("floats the document's sole dragged element in a gutter while keeping self-hover inert", () => {
    document.body.innerHTML = '<video controls style="width:120px;height:60px"></video>'
    document.body.style.cssText = '--ww-float-width:280px;padding-left:340px;padding-right:340px'
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 1400, 700))
    const source = document.querySelector("video")!
    vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(640, 20, 120, 60))
    const {data} = beginDrag(source)
    source.dispatchEvent(transferEvent("dragover", data, {clientX:700, clientY:50}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    const point = {clientX:1395, clientY:690}
    document.body.dispatchEvent(transferEvent("dragover", data, point))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).not.toBeNull()
    document.body.dispatchEvent(transferEvent("drop", data, point))
    expectClassFloat(source, "right")
    expect(source.parentElement).toBe(document.body)
    expect(source.nextElementSibling?.localName).toBe("p")
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
  })

  it.each([false, true])("floats a dragged media element beside the target paragraph in reading order (copy: %s)", copy => {
    for(const [x, side] of [[80, "left"], [220, "right"]] as const) {
      document.body.innerHTML = '<picture style="position: absolute; width: 40px"><img alt="dragged"></picture><p>target</p>'
      const source = document.querySelector("picture") as HTMLElement
      const paragraph = document.querySelector("p")!
      vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
      const {data} = beginDrag(source)
      vi.spyOn($, "pointFromCoords").mockReturnValue({node: paragraph.firstChild!, offset: 3})
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 15, ctrlKey: copy}))
      const preview = editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")!
      expect(preview).not.toBeNull()
      expect(preview.getAttribute("part")).toContain(`float-drop-preview-${side}`)
      expect(parseFloat(preview.style.left)).toBeCloseTo(side === "left" ? 100 : 160)
      expect(parseFloat(preview.style.width)).toBeCloseTo(40)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
      document.body.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: 15, ctrlKey: copy}))
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBe(preview)
      document.body.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: 15, ctrlKey: copy}))
      const placed = paragraph.previousElementSibling as HTMLElement
      expect(placed).not.toBeNull()
      expect(placed.localName).toBe("picture")
      expect(paragraph.querySelector("img")).toBeNull()
      expectClassFloat(placed, side)
      expect(placed.style.position).toBe("absolute")
      expect(placed.style.width).toBe("40px")
      expect(placed === source).toBe(!copy)
      expect(paragraph.textContent).toBe("target")
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    }
  })

  it.each([[80, "left"], [220, "right"], [500, "right"]] as const)("floats externally dropped media at x=%i using native CSS", (x, side) => {
    document.body.innerHTML = "<p>target</p>"
    const paragraph = document.querySelector("p")!
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const data = new DataTransfer()
    data.setData("text/html", '<img alt="external">')

    dropAt(data, paragraph.firstChild!, 3, {clientX: x, clientY: 50})

    const placed = paragraph.previousElementSibling as HTMLElement
    expect(placed).not.toBeNull()
    expect(placed.localName).toBe("picture")
    expect(placed.querySelector('img[alt="external"]')).not.toBeNull()
    expectClassFloat(placed, side)
    expect(paragraph.querySelector("img")).toBeNull()
  })

  it.each([[95, 50], [205, 50], [150, -10], [150, 110]])("keeps spacing beside the target free of float drops at (%i, %i)", (x, y) => {
    document.body.innerHTML = '<picture style="color: red; float: left; margin: 8px"><source srcset="wide.webp"><img src="fallback.png" alt="media"></picture><p>target</p>'
    const media = document.querySelector("picture") as HTMLElement
    const target = document.querySelector("p")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const {data} = beginDrag(media)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 3})

    document.body.dispatchEvent(transferEvent("dragover", data, {clientX: x, clientY: y}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    document.body.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))

    expect(media.querySelector("source")?.getAttribute("srcset")).toBe("wide.webp")
    expect(media.querySelector("img")?.getAttribute("src")).toBe("fallback.png")
    expect(media.style.float).toBe("")
    expect(media.style.margin).toBe("")
    expect(media.style.marginInlineStart).toBe("")
    expect(media.style.marginInlineEnd).toBe("")
    expect(media.style.color).toBe("red")
    expect([...document.body.querySelectorAll("p")].map(paragraph => paragraph.textContent)).toEqual(["tar", "get"])
  })

  it.each([[90, 50], [210, 50], [150, -10], [150, 110]])("does not apply default float styles to external picture media outside the target box at (%i, %i)", (x, y) => {
    document.body.innerHTML = "<p>target</p>"
    const target = document.querySelector("p")!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const data = new DataTransfer()
    data.setData("text/html", '<picture><source srcset="wide.webp"><img src="fallback.png" alt="media"></picture>')
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 3})

    document.body.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))

    const media = document.querySelector("picture") as HTMLElement
    expect(media.querySelector("source")?.getAttribute("srcset")).toBe("wide.webp")
    expect(media.querySelector("img")?.getAttribute("src")).toBe("fallback.png")
    expect(media.style.float).toBe("")
    expect(media.style.maxWidth).toBe("")
    expect(media.style.margin).toBe("")
  })

  it.each(["before", "after"] as const)("clears float and margin declarations on a dragged gap drop %s the target", position => {
    document.body.innerHTML = '<picture style="float: left; max-width: 50%; margin: 5px; margin-inline-start: 8px; margin-block-end: 9px"><img alt="media"></picture><p>target</p>'
    const source = document.querySelector("picture") as HTMLElement
    const target = document.querySelector("p")!
    const originalStyle = source.getAttribute("style")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const {data} = beginDrag(source)

    dropAt(data, document.body, position === "before" ? 1 : 2)

    expect(source.parentElement).toBe(document.body)
    expect(source.style.float).toBe("")
    expect(source.style.margin).toBe("")
    expect(source.style.marginInlineStart).toBe("")
    expect(source.style.marginBlockEnd).toBe("")
    expect(source.nextElementSibling === target).toBe(position === "before")
    expect(source.previousElementSibling === target).toBe(position === "after")
    editor.doc.syncFromDOM()
    const droppedStyle = source.getAttribute("style")
    editor.doc.undo()
    expect(document.querySelector("picture")?.getAttribute("style")).toBe(originalStyle)
    editor.doc.redo()
    expect(document.querySelector("picture")?.getAttribute("style")).toBe(droppedStyle)
  })

  it("clears float and margins from a copied gap drop while preserving the original", () => {
    document.body.innerHTML = '<picture style="float: left; margin: 5px; margin-inline-start: 8px"><img alt="media"></picture><p>target</p>'
    const source = document.querySelector("picture") as HTMLElement
    const originalStyle = source.getAttribute("style")
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2, {ctrlKey: true})

    const copy = document.querySelectorAll("picture")[1] as HTMLElement
    expect(copy).not.toBe(source)
    expect(copy.style.float).toBe("")
    expect(copy.style.margin).toBe("")
    expect(copy.style.marginInlineStart).toBe("")
    expect(source.getAttribute("style")).toBe(originalStyle)
  })

  it("clears float and margins from externally dropped styled media at a gap", () => {
    document.body.innerHTML = "<p>first</p><p>last</p>"
    const data = new DataTransfer()
    data.setData("text/html", '<picture style="color: red; float: right; margin: 5px; margin-inline-start: 8px; margin-block-end: 9px"><img alt="external"></picture>')

    dropAt(data, document.body, 1)

    const media = document.querySelector("picture") as HTMLElement
    expect(media.style.float).toBe("")
    expect(media.style.margin).toBe("")
    expect(media.style.marginInlineStart).toBe("")
    expect(media.style.marginBlockEnd).toBe("")
    expect(media.nextElementSibling?.textContent).toBe("last")
  })

  it("does not float a drop into a quote's background gap between paragraphs", () => {
    document.body.innerHTML = '<p>source</p><blockquote><p>first</p><p>last</p></blockquote>'
    const source = document.body.firstElementChild! as HTMLElement
    const quote = document.querySelector("blockquote")!
    vi.spyOn(quote, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 100))
    const {data} = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: quote, offset: 1})

    quote.dispatchEvent(transferEvent("dragover", data, {clientX: 150, clientY: 75}))
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    quote.dispatchEvent(transferEvent("drop", data, {clientX: 150, clientY: 75}))

    expect(source.style.float).toBe("")
    expect(source.style.maxWidth).toBe("")
    expect(source.style.margin).toBe("")
    expect(Array.from(quote.children).map(child => child.textContent)).toEqual(["first", "source", "last"])
  })

  it.each(["webwriter-map", "webwriter-code-javascript", "svg"])("capture-selects %s when its node drag surface is clicked", tag => {
    document.body.innerHTML = `<${tag}></${tag}><p>end</p>`
    const widget = document.body.firstElementChild!
    $.selectElement(widget)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!

    surface.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    // Browsers queue selectionchange after the native mouse default. Happy
    // DOM fires it synchronously, so defer that processing until after click.
    document.addEventListener("selectionchange", event => event.stopImmediatePropagation(), {capture: true, once: true})
    document.getSelection()?.setPosition(document.body, 0)
    surface.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true, cancelable: true}))

    expect(editor.features.selection.captureSelectedWidget).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBeNull()
    expect(editor.features.selection.isInDragSelection).toBe(false)
  })

  it.each(["test-widget", "svg"])("does not capture %s from a stale node drag surface", tag => {
    document.body.innerHTML = `<${tag}></${tag}><p>end</p>`
    const widget = document.body.firstElementChild!
    $.selectElement(widget)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!
    surface.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true}))
    widget.replaceWith(document.createElement("hr"))

    surface.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))

    expect(editor.features.selection.isCaptureSelection).toBe(false)
  })

  it.each(["test-widget", "svg"].flatMap(tag => ["pointercancel", "dragstart"].map(type => ({tag, type}))))("does not capture $tag after $type on its drag surface", ({tag, type}) => {
    document.body.innerHTML = `<${tag}></${tag}><p>end</p>`
    $.selectElement(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!
    surface.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true}))
    const data = new DataTransfer()
    surface.dispatchEvent(transferEvent(type, data))
    if(type === "dragstart") {
      expect(data.getData("application/x-webwriter-node")).toBeTruthy()
      surface.dispatchEvent(transferEvent("dragend", data))
    }

    surface.dispatchEvent(new MouseEvent("click", {bubbles: true, composed: true}))

    expect(editor.features.selection.isCaptureSelection).toBe(false)
  })

  it("uses the same HTML and innerText for native copy, programmatic copy and node drag", async () => {
    document.body.innerHTML = '<p class="authored" style="color: red"><b>hello</b><br>world</p><p>end</p>'
    const element = document.body.firstElementChild! as HTMLElement
    const {data, surface} = beginDrag(element)
    const copied = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("copy", {clipboardData: copied, cancelable: true}))
    await editor.features.manipulation.copy()
    const [item] = await navigator.clipboard.read()
    for(const type of ["text/html", "text/plain"]) {
      expect(data.getData(type)).toBe(copied.getData(type))
      expect(await (await item.getType(type)).text()).toBe(data.getData(type))
    }
    expect(data.getData("text/plain")).toBe(element.innerText)
    expect(data.getData("text/html")).toContain('class="authored"')
    expect(data.getData("text/html")).not.toContain("◆")
    expect(element.hasAttribute("draggable")).toBe(false)
    expect(document.body.contains(surface)).toBe(false)
    surface.dispatchEvent(transferEvent("dragend", data))
  })

  it.each(["paste", "drop", "beforeinput", "async paste"])("sanitizes and canonizes external %s", async method => {
    document.body.innerHTML = ""
    const data = new DataTransfer()
    const html = '<script>bad()</script><style>p{color:red}</style><dialog open><hgroup><p class="external" style="color:red" onclick="bad()"><strong>bold</strong> <em>italic</em> <strike>old</strike><span><abbr title="abbreviation"><small>plain</small></abbr></span><ruby>漢<rp>(</rp><rt>かん</rt><rp>)</rp></ruby><a href="javascript:bad()">link</a></p></hgroup></dialog><img src="photo.png" class="photo" style="width:10px">'
    data.setData("text/html", html)
    data.setData("text/plain", "fallback")
    $.selectDocumentStart()
    if(method === "drop") dropAt(data, document.body, 0)
    else if(method === "paste") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    else if(method === "beforeinput") {
      const event = new InputEvent("beforeinput", {inputType: "insertFromPaste", cancelable: true})
      Object.defineProperty(event, "dataTransfer", {value: data})
      document.dispatchEvent(event)
    }
    else {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    expectBodyToBe('<p><b>bold</b> <i>italic</i> <s>old</s>plain漢<a>link</a></p><picture><img src="photo.png"></picture>')
  })

  it("removes marked Office spacer cells from pasted tables while retaining real blanks and spans", () => {
    document.body.innerHTML = "<p><br></p>"
    const data = new DataTransfer()
    data.setData("text/html", '<table><tbody><tr><td rowspan="2">First</td><td style="width:0;mso-cell-special:placeholder"><p><span>&nbsp;</span></p></td><td colspan="2">Merged</td></tr><tr><td style="MSO-CELL-SPECIAL : placeholder;"><o:p>&nbsp;</o:p></td><td></td><td>Last</td></tr></tbody></table>')
    $.move(document.querySelector("p")!)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    const table = document.querySelector("table")!
    expect(Array.from(table.rows, row => Array.from(row.cells, cell => cell.textContent))).toEqual([["First", "Merged"], ["", "Last"]])
    expect(table.rows[0].cells[0].rowSpan).toBe(2)
    expect(table.rows[0].cells[1].colSpan).toBe(2)
  })

  it("keeps nonempty marked cells and keeps placeholders in explicit HTML edits", () => {
    const html = '<table><tbody><tr><td style="mso-cell-special:placeholder"><p>&nbsp;</p></td><td style="mso-cell-special:placeholder"><p>Content</p></td></tr></tbody></table>'
    expect(editor.parseHTMLFragment(html).fragment.querySelectorAll("td")).toHaveLength(2)
    const transferred = editor.parseHTMLFragment(html, true).fragment
    expect(Array.from(transferred.querySelectorAll("td"), cell => cell.textContent)).toEqual(["Content"])
  })

  it.each(excludedMarkNames)("strips imported <%s> marks while preserving nested content", name => {
    const {fragment} = editor.parseHTMLFragment(`<p>before<${name} title="discard"><strong>keep</strong><sup>2</sup></${name}>after</p>`, true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<p>before<b>keep</b><sup>2</sup>after</p>')
  })

  it("imports only ruby base content, including explicit and nested bases", () => {
    const {fragment} = editor.parseHTMLFragment('<p><ruby><rb><strong>漢</strong></rb><rb><ruby>字<rt>じ</rt></ruby></rb><rp>(</rp><rt><em>かんじ</em></rt><rp>)</rp><rtc><rt>characters</rt></rtc></ruby></p>', true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<p><b>漢</b>字</p>')
  })

  it("strips marks in imported templates while preserving widget and foreign subtrees", () => {
    const {fragment} = editor.parseHTMLFragment('<template><p><span><abbr>plain</abbr></span></p></template><test-widget><span><abbr>widget</abbr></span></test-widget><p is="custom-text"><span>customized</span></p><svg><text><span>foreign</span></text></svg>', true, false)
    expect(fragment.querySelector("template")?.innerHTML).toBe('<p>plain</p>')
    expect(fragment.querySelector("test-widget")?.innerHTML).toBe('<span><abbr>widget</abbr></span>')
    expect(fragment.querySelector('[is="custom-text"]')?.innerHTML).toBe('<span>customized</span>')
    expect(fragment.querySelector("svg")?.innerHTML).toBe('<text><span>foreign</span></text>')
  })

  it("keeps explicit HTML edits intact when they contain excluded import marks", () => {
    const html = '<p><span style="color:red"><abbr title="meaning">text</abbr></span><ruby>漢<rt>かん</rt></ruby></p>'
    const {fragment} = editor.parseHTMLFragment(html)
    expect(fragment.firstElementChild?.outerHTML).toBe(html)
  })

  it("undoes and redoes imported content without restoring stripped markup", () => {
    const data = new DataTransfer()
    data.setData("text/html", '<dialog><hgroup><p><span><small>plain</small></span><ruby>漢<rt>かん</rt></ruby></p></hgroup></dialog>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    editor.doc.syncFromDOM()
    expectBodyToBe('<p>plain漢</p>')
    editor.doc.undo()
    expectBodyToBe('<p></p>')
    editor.doc.redo()
    expectBodyToBe('<p>plain漢</p>')
    expect(editor.doc.body.toString()).not.toMatch(/<(dialog|hgroup|span|small|ruby|rt)[ >]/)
  })

  it.each(["paste", "drop"])("preserves nested widget editing attributes on native %s", async method => {
    const data = new DataTransfer()
    data.setData("text/html", '<section><demo-widget contenteditable="false"><nested-widget></nested-widget></demo-widget><div is="custom-widget" contenteditable="plaintext-only"></div></section>')
    if(method === "drop") dropAt(data, document.body, 0)
    else document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    await new Promise(resolve => setTimeout(resolve, 0))

    const widgets = document.querySelectorAll("demo-widget, nested-widget, [is]")
    expect(widgets).toHaveLength(3)
    expect(widgets[0]).toHaveAttribute("contenteditable", "false")
    expect(widgets[1]).not.toHaveAttribute("contenteditable")
    expect(widgets[2]).toHaveAttribute("contenteditable", "plaintext-only")
    expect(editor.toHTML(true)).toContain('<demo-widget contenteditable="false"><nested-widget></nested-widget></demo-widget>')
    expect(editor.toHTML(true)).toContain('<div is="custom-widget" contenteditable="plaintext-only"></div>')
  })

  it("sanitizes widget and template contents without canonizing a widget's private structure", () => {
    const {fragment} = editor.parseHTMLFragment('<test-widget class="external"><strong style="color:red">keep alias</strong><script>bad()</script><template><style>bad</style><span class="external" onclick="bad()">safe</span></template></test-widget>', true)
    const widget = fragment.querySelector("test-widget")!
    expect(widget.outerHTML).toBe('<test-widget><strong>keep alias</strong><template><span>safe</span></template></test-widget>')
  })

  it.each([false, true])("preserves installed quiz subtrees despite editing metadata (transfer=%s)", transfer => {
    editor.schema.extendWidgets([
      {tagName: "webwriter-task", editingConfig: {content: "webwriter-task-prompt webwriter-mark"}},
      {tagName: "webwriter-task-prompt", editingConfig: {group: "", content: "p+"}},
      {tagName: "webwriter-mark", editingConfig: {group: "answer", content: "(text | br | wbr)*"}},
    ])
    const html = '<webwriter-task contenteditable="false">\n  <webwriter-task-prompt slot="prompt" contenteditable="plaintext-only"><p>Question</p></webwriter-task-prompt>\n  <!--keep--><webwriter-mark contenteditable="true"><p>Answer</p><svg viewBox="0 0 1 1"><path d="M0 0"></path></svg></webwriter-mark>\n</webwriter-task>'
    const {fragment} = editor.parseHTMLFragment(html, transfer)

    expect(fragment.querySelector("webwriter-task")).toHaveAttribute("contenteditable", "false")
    expect(fragment.querySelector("webwriter-task-prompt")).toHaveAttribute("contenteditable", "plaintext-only")
    expect(fragment.querySelector("webwriter-mark")).toHaveAttribute("contenteditable", "true")
    expect(fragment.querySelector("[class]")).toBeNull()
    editor.clearEditingArtifacts(fragment)
    expect(fragment.firstElementChild?.outerHTML).toBe(html)
    expect(fragment.querySelector("svg")?.namespaceURI).toBe("http://www.w3.org/2000/svg")
  })

  it("preserves customized built-in widget editing attributes while sanitizing active markup", () => {
    const {fragment} = editor.parseHTMLFragment('<div is="custom-quiz" contenteditable="plaintext-only"><span><section>Widget layout</section></span><script>bad()</script></div>')
    expect(fragment.firstElementChild?.outerHTML).toBe('<div is="custom-quiz" contenteditable="plaintext-only"><span><section>Widget layout</section></span></div>')
  })

  it.each(documentSectionNames)("unwraps external <%s> sections while preserving non-section content", name => {
    const {fragment} = editor.parseHTMLFragment(`<${name} id="wrapper"><p>first</p><!--keep--><p><strong>second</strong></p></${name}>`, true)
    const container = document.createElement("div")
    container.append(fragment)
    expect(container.innerHTML).toBe('<p>first</p><!--keep--><p><b>second</b></p>')
  })

  it.each(["paste", "drop", "async paste"])("flattens nested external sections and retains picture captions on %s", async method => {
    document.body.innerHTML = ""
    const html = '<article><div><h2>Title</h2><section><p><strong>Bold</strong></p></section><figure><img src="photo.png"><figcaption><em>Caption</em></figcaption></figure><blockquote><ul><li>Item</li></ul></blockquote></div></article>'
    const data = new DataTransfer()
    data.setData("text/html", html)
    $.selectDocumentStart()
    if(method === "drop") dropAt(data, document.body, 0)
    else if(method === "paste") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    else {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    expectBodyToBe('<h2 id="title">Title</h2><p><b>Bold</b></p><picture><img src="photo.png"></picture><p><i>Caption</i></p><ul><li>Item</li></ul>')
  })

  it.each(["paste", "clipboard", "drop"])("unwraps forms and extracts control values on %s", async method => {
    document.body.replaceChildren()
    $.selectDocumentStart()
    const html = '<form><fieldset><legend>Contact</legend><p>Before <label>Name <input value="Ada &amp; Bob"></label> after <textarea>Notes</textarea> <button><strong>Send</strong></button></p><p><select><optgroup label="Choices"><option value="a">Alpha</option><option value="b"></option></optgroup></select> <output>42</output> <meter value="3"></meter> <progress value="7"></progress></p></fieldset></form>'
    const data = new DataTransfer()
    data.setData("text/html", html)
    if(method === "drop") dropAt(data, document.body, 0)
    else if(method === "paste") document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
    else {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    expectBodyToBe('<p>Contact</p><p>Before Name Ada &amp; Bob after Notes <b>Send</b></p><p>Alphab 42 3 7</p>')
    expect(document.body.querySelector('form,fieldset,legend,label,input,textarea,button,select,optgroup,option,output,meter,progress')).toBeNull()
  })

  it("keeps widget-owned sections atomic while unwrapping their external containers", () => {
    const {fragment} = editor.parseHTMLFragment('<div><test-widget contenteditable="false"><section><div>widget structure</div></section></test-widget></div>', true)
    expect(fragment.firstElementChild?.outerHTML).toBe('<test-widget contenteditable="false"><section><div>widget structure</div></section></test-widget>')
    expect(fragment.childNodes).toHaveLength(1)
  })

  it.each(["inline", "block"])("adapts a %s formula on paste and external drop", display => {
    for(const method of ["paste", "drop"]) for(const inline of [true, false]) {
      document.body.innerHTML = "<p>target</p>"
      const target = inline ? document.querySelector("p")!.firstChild! : document.body
      const data = new DataTransfer()
      data.setData("text/html", `<math display="${display}"><mi>x</mi></math>`)
      // Happy DOM does not switch namespaces when parsing MathML in HTML.
      const parse = editor.parseHTMLFragment.bind(editor)
      const parser = vi.spyOn(editor, "parseHTMLFragment").mockImplementation((...args) => {
        const result = parse(...args)
        for(const original of Array.from(result.fragment.querySelectorAll("math"))) {
          const math = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
          math.setAttribute("display", original.getAttribute("display")!)
          const token = document.createElementNS(math.namespaceURI, "mi")
          token.textContent = "x"
          math.append(token)
          original.replaceWith(math)
        }
        return result
      })
      $.move(target, 1)
      if(method === "drop") dropAt(data, target, 1)
      else document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, cancelable: true}))
      parser.mockRestore()
      const math = document.querySelector("math")!
      const remainsInline = method === "paste" || inline && display !== "block"
      expect(math.getAttribute("display")).toBe(remainsInline ? "inline" : "block")
      expect(math.parentElement?.localName).toBe(remainsInline ? "p" : "body")
    }
  })

  it.each(["paste", "beforeinput", "async"])("pastes a block formula inline in an empty document via %s", async method => {
    document.body.replaceChildren()
    $.move(document.body, 0)
    const html = '<math display="block"><mi>x</mi></math>'
    const parse = editor.parseHTMLFragment.bind(editor)
    const parser = vi.spyOn(editor, "parseHTMLFragment").mockImplementation((...args) => {
      const result = parse(...args)
      for(const original of Array.from(result.fragment.querySelectorAll("math"))) {
        const math = mathElement("math", mathElement("mi", "x"))
        math.setAttribute("display", "block")
        original.replaceWith(math)
      }
      return result
    })
    const data = new DataTransfer()
    data.setData("text/html", html)
    if(method === "async") {
      await navigator.clipboard.write([new ClipboardItem({"text/html": html})])
      await editor.features.manipulation.paste()
    }
    else if(method === "beforeinput") document.dispatchEvent(new InputEvent("beforeinput", {inputType: "insertFromPaste", dataTransfer: data, bubbles: true, cancelable: true}))
    else document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    parser.mockRestore()
    expectBodyToBe('<p><math display="inline"><mi>x</mi></math></p>')
  })

  it.each(["inline", "block", "missing"])("pastes an externally prepared %s formula without a slot wrapper", display => {
    document.body.innerHTML = '<p>target</p>'
    $.move(document.body, 1)
    const prepare = editor.prepareHTMLFragment.bind(editor)
    const spy = vi.spyOn(editor, "prepareHTMLFragment").mockImplementation((fragment, ...args) => {
      for(const original of Array.from(fragment.querySelectorAll("math"))) {
        const math = mathElement("math", mathElement("mrow", mathElement("mfrac", mathElement("mrow", mathElement("mn", "1")), mathElement("mrow", mathElement("mn", "2")))))
        if(display !== "missing") math.setAttribute("display", display)
        original.replaceWith(math)
      }
      return prepare(fragment, ...args)
    })
    const data = new DataTransfer()
    data.setData("text/html", display === "missing" ? '<math><mi>x</mi></math>' : `<p><br><math display="${display}"><mi>x</mi></math></p>`)
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    spy.mockRestore()
    expectBodyToBe(`<p>target</p><p>${display === "missing" ? "" : "<br>"}<math display="inline"><mrow><mfrac><mrow><mn>1</mn></mrow><mrow><mn>2</mn></mrow></mfrac></mrow></math></p>`)
  })

  it.each([0, 1].flatMap(offset => [false, true].map(marked => ({offset, marked}))))("pastes a formula at offset $offset in an empty paragraph (marked=$marked)", ({offset, marked}) => {
    document.body.innerHTML = `<p>target</p><p><br${marked ? ' class="◆ ◆gap-before-selected"' : ""}></p>`
    const paragraph = document.body.lastElementChild!
    $.move(paragraph, offset)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const prepare = editor.prepareHTMLFragment.bind(editor)
    const spy = vi.spyOn(editor, "prepareHTMLFragment").mockImplementation((fragment, ...args) => {
      for(const original of Array.from(fragment.querySelectorAll("math"))) {
        original.replaceWith(mathElement("math", mathElement("mrow", mathElement("mfrac", mathElement("mrow", mathElement("mn", "1")), mathElement("mrow", mathElement("mn", "2"))))))
      }
      return prepare(fragment, ...args)
    })
    const data = new DataTransfer()
    data.setData("text/html", '<math><mrow><mfrac><mrow><mn>1</mn></mrow><mrow><mn>2</mn></mrow></mfrac></mrow></math>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    spy.mockRestore()
    expect(document.querySelector("slot")).toBeNull()
    expect(paragraph.querySelector('math[display="inline"]')).not.toBeNull()
    expect(paragraph.querySelector("br")).toBeNull()
    expect(document.body.lastElementChild).toBe(paragraph)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expectBodyToBe('<p>target</p><p><br></p>')
    editor.doc.redo()
    expect(document.querySelector("p:last-child br")).toBeNull()
    expect(document.querySelector('p:last-child math[display="inline"]')).not.toBeNull()
  })

  it("preserves an authored line break when pasting a formula into nonempty text", () => {
    document.body.innerHTML = '<p>before<br>after</p>'
    const paragraph = document.querySelector("p")!
    $.move(paragraph, 1)
    const parse = editor.parseHTMLFragment.bind(editor)
    const spy = vi.spyOn(editor, "parseHTMLFragment").mockImplementation((...args) => {
      const result = parse(...args)
      result.fragment.querySelector("math")?.replaceWith(mathElement("math", mathElement("mi", "x")))
      return result
    })
    const data = new DataTransfer()
    data.setData("text/html", '<math><mi>x</mi></math>')
    document.dispatchEvent(new ClipboardEvent("paste", {clipboardData: data, bubbles: true, cancelable: true}))
    spy.mockRestore()
    expect(paragraph.querySelector("br")).not.toBeNull()
    expect(paragraph.querySelector('math[display="inline"]')).not.toBeNull()
  })

  it.each([false, true])("adapts internal formula moves and copies to their destination (copy=%s)", copy => {
    document.body.innerHTML = "<p>target</p>"
    const math = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
    const token = document.createElementNS(math.namespaceURI, "mi")
    token.textContent = "x"
    math.append(token)
    math.setAttribute("display", "block")
    document.body.append(math)
    const {data} = beginDrag(math)
    dropAt(data, document.querySelector("p")!.firstChild!, 3, {ctrlKey: copy})
    const displayed = document.querySelector("p")!.nextElementSibling!
    expect(displayed.localName).toBe("math")
    expect(displayed.getAttribute("display")).toBe("block")
    expect(displayed === math).toBe(!copy)
    const next = beginDrag(displayed)
    dropAt(next.data, document.body, 0)
    expect(document.body.firstElementChild).toBe(displayed)
    expect(displayed.getAttribute("display")).toBe("block")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("unwraps explicit generic sections and preserves widget internals on node drops", () => {
    const {fragment} = editor.parseHTMLFragment('<div><section><p>authored</p></section></div>')
    expect(fragment.firstElementChild?.outerHTML).toBe('<p>authored</p>')
    document.body.innerHTML = '<test-widget><div><section>authored</section></div></test-widget><p>target</p>'
    const widget = document.body.firstElementChild!
    const {data} = beginDrag(widget)
    dropAt(data, document.body, 2)
    expect(document.body.lastElementChild).toBe(widget)
    expect(widget.innerHTML).toBe('<div><section>authored</section></div>')
  })

  it.each(["static", "relative", "absolute", "fixed", "sticky"])("drops a widget with %s positioning into flow between irregular siblings and supports collaboration undo/redo", position => {
    document.body.innerHTML = '<blockquote><p>first</p><!--keep--><test-widget class="authored" style="color:red"><strong>unchanged</strong></test-widget><p>last</p></blockquote>'
    const widget = document.querySelector("test-widget")!
    const quote = document.querySelector("blockquote")!
    const style = (widget as HTMLElement).style
    style.setProperty("position", position, "important")
    style.width = "80px"
    style.setProperty("inset", "30px")
    const originalStyle = widget.getAttribute("style")
    const clicked = vi.fn()
    widget.addEventListener("custom-action", clicked)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const {data} = beginDrag(widget)
    expect(dropAt(data, quote, 0).defaultPrevented).toBe(true)
    expect(quote.firstElementChild).toBe(widget)
    widget.dispatchEvent(new Event("custom-action"))
    expect(clicked).toHaveBeenCalledOnce()
    expect(widget.querySelector("strong")).not.toBeNull()
    expect(widget).toHaveClass("authored")
    expect(style.color).toBe("red")
      expect(style.position).toBe(position)
    expect(style.width).toBe("80px")
    expect(style.getPropertyValue("inset")).toBe("30px")
    expect(style.maxWidth).toBe("")
    expect(style.float).toBe("")
    editor.doc.syncFromDOM()
    const droppedStyle = widget.getAttribute("style")
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("node-drag-surface")
    expect(editor.toHTML(true)).not.toContain("◆")
    editor.doc.undo()
    expect(document.querySelector("blockquote")!.childNodes[2].nodeName).toBe("TEST-WIDGET")
    expect(document.querySelector("test-widget")!.getAttribute("style")).toBe(originalStyle)
    editor.doc.redo()
    expect(document.querySelector("blockquote")!.firstElementChild!.nodeName).toBe("TEST-WIDGET")
    expect(document.querySelector("test-widget")!.getAttribute("style")).toBe(droppedStyle)
  })

  it.each(["blockquote", "svg"])("clears float and margin while preserving other styles and descendants on a gap drop of %s", tag => {
    document.body.innerHTML = `<${tag} style="position: absolute !important; inset: 30px 40px; inset-block: 10px 20px; inset-inline: 5px 15px; width: 80px; height: 50px; min-width: 20px; max-width: 100px; min-height: 30px; max-height: 90px; inline-size: 80px; block-size: 50px; min-inline-size: 20px; max-inline-size: 100px; min-block-size: 30px; max-block-size: 90px; aspect-ratio: 2; float: left; z-index: 7; transform: translateX(10px); translate: 5px; rotate: 15deg; scale: 2; color: red; margin: 8px; --authored: value"><unfamiliar-node style="position: absolute; width: 12px">keep</unfamiliar-node></${tag}><p>end</p>`
    const source = document.body.firstElementChild! as HTMLElement | SVGSVGElement
    const child = source.firstElementChild!
    const content = source.innerHTML
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2)

    expect(document.body.lastElementChild).toBe(source)
    expect(source.style.position).toBe("absolute")
    expect(source.style.width).toBe("80px")
    expect(source.style.maxWidth).toBe("100px")
    expect(source.style.float).toBe("")
    expect(source.style.color).toBe("red")
    expect(source.style.margin).toBe("")
    expect(source.style.getPropertyValue("--authored")).toBe("value")
    expect(source.firstElementChild).toBe(child)
    expect(editor.toHTML(true)).toContain(content)
  })

  it.each(["static", "fixed"])("lets destination stylesheet positioning apply when dropping a %s element", position => {
    const sheet = document.createElement("style")
    sheet.textContent = `.drop-positioned { position: ${position} !important } blockquote > .drop-positioned { position: sticky !important }`
    document.head.append(sheet)
    try {
      document.body.innerHTML = '<p class="drop-positioned" style="width: 80px; height: 50px; inset: 30px">source</p><blockquote><p>target</p></blockquote>'
      const source = document.body.firstElementChild!
      const quote = document.querySelector("blockquote")!
      expect(getComputedStyle(source).position).toBe(position)
      const {data} = beginDrag(source)

      dropAt(data, quote, 1)

      expect(quote.lastElementChild).toBe(source)
      expect((source as HTMLElement).style.width).toBe("80px")
      expect((source as HTMLElement).style.height).toBe("50px")
      expect((source as HTMLElement).style.getPropertyValue("inset")).toBe("30px")
      expect((source as HTMLElement).style.maxWidth).toBe("")
      expect((source as HTMLElement).style.float).toBe("")
      expect(getComputedStyle(source).position).toBe("sticky")
      expect(source).toHaveClass("drop-positioned")
    }
    finally { sheet.remove() }
  })

  it("preserves inline dimensions and caps width on a dropped element", () => {
    document.body.innerHTML = '<p style="width: 80px; height: 50px; max-inline-size: 100px">source</p><p>end</p>'
    const source = document.body.firstElementChild!
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2)

    expect(document.body.lastElementChild).toBe(source)
    expect((source as HTMLElement).style.width).toBe("80px")
    expect((source as HTMLElement).style.height).toBe("50px")
    expect((source as HTMLElement).style.maxInlineSize).toBe("100px")
    expect((source as HTMLElement).style.maxWidth).toBe("")
    expect((source as HTMLElement).style.float).toBe("")
  })

  it.each(["ctrlKey", "altKey"])("floats only the dropped copy when %s is pressed", modifier => {
    document.body.innerHTML = '<p style="position: fixed; left: 30px; top: 40px; width: 80px; height: 50px">source</p><p>end</p>'
    const source = document.body.firstElementChild!
    const originalStyle = source.getAttribute("style")
    const {data} = beginDrag(source)

    dropAt(data, document.body, 2, {[modifier]: true})

    const copy = document.body.lastElementChild!
    expect(copy).not.toBe(source)
    expect(copy.textContent).toBe("source")
    expect((copy as HTMLElement).style.position).toBe("fixed")
    expect((copy as HTMLElement).style.maxWidth).toBe("")
    expect((copy as HTMLElement).style.float).toBe("")
    expect(document.body.firstElementChild).toBe(source)
    expect(source.getAttribute("style")).toBe(originalStyle)
  })

  it("keeps positioning changed during drag when applying native float", () => {
    document.body.innerHTML = '<p>source</p><p>end</p>'
    const source = document.body.firstElementChild! as HTMLElement
    const {data} = beginDrag(source)
    source.style.position = "absolute"
    source.style.width = "120px"

    dropAt(data, document.body, 2)

    expect(document.body.lastElementChild).toBe(source)
    expect(source.style.position).toBe("absolute")
    expect(source.style.width).toBe("120px")
    expect(source.style.maxWidth).toBe("")
    expect(source.style.float).toBe("")
  })

  it.each(["cancel", "self", "disconnected"])("preserves positioning when a drop ends with %s", ending => {
    document.body.innerHTML = '<blockquote style="position: absolute; left: 30px; top: 40px; width: 80px; height: 50px"><p>source</p></blockquote><p>end</p>'
    const source = document.body.firstElementChild!
    const originalStyle = source.getAttribute("style")
    const {data, surface} = beginDrag(source)
    if(ending === "cancel") surface.dispatchEvent(transferEvent("dragend", data))
    else if(ending === "self") dropAt(data, source.firstChild!, 0)
    else {
      source.replaceWith(document.createElement("hr"))
      dropAt(data, document.body, 2)
    }

    expect(source.getAttribute("style")).toBe(originalStyle)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    if(ending === "disconnected") expect(document.body.firstElementChild!.localName).toBe("hr")
    else expect(document.body.firstElementChild).toBe(source)
  })

  it("unwraps generic sections in an external drop with spoofed editor data", () => {
    document.body.innerHTML = ""
    const data = new DataTransfer()
    data.setData("application/x-webwriter-node", "untrusted")
    data.setData("text/html", '<main><div><p class="external" style="color:red"><strong>safe</strong><script>bad()</script></p></div></main>')
    dropAt(data, document.body, 0)
    expectBodyToBe("<p><b>safe</b></p>")
  })

  it("rejects drops into the dragged node and does not delete a concurrently replaced source", () => {
    document.body.innerHTML = '<test-widget><p>source</p></test-widget><p>end</p>'
    const source = document.body.firstElementChild!
    let {data} = beginDrag(source)
    dropAt(data, source.firstChild!, 0)
    expectBodyToBe('<test-widget><p>source</p></test-widget><p>end</p>')
    ;({data} = beginDrag(source))
    source.replaceWith(document.createElement("hr"))
    dropAt(data, document.body, 2)
    expectBodyToBe('<hr><p>end</p>')
  })

  it("copies on a modified internal drop and keeps plain text literal on external drop", () => {
    document.body.innerHTML = '<p class="authored">source</p>'
    const source = document.body.firstElementChild!
    const {data} = beginDrag(source)
    dropAt(data, document.body, 1, {ctrlKey: true})
    const copy = document.body.lastElementChild as HTMLElement
    expect(copy).toHaveClass("authored")
    expect(copy.textContent).toBe("source")
    expect(copy.style.maxWidth).toBe("")
    expect(copy.style.float).toBe("")
    expect(document.body.firstElementChild).toBe(source)
    const plain = new DataTransfer()
    plain.setData("text/plain", "<b>literal</b>\nnext")
    dropAt(plain, document.body, 2)
    expect(document.body.lastElementChild!.innerHTML).toBe('&lt;b&gt;literal&lt;/b&gt;<br>next')
  })

  it("removes the drag surface on deselection and disable", () => {
    document.body.innerHTML = '<p>source</p>'
    const {surface, data} = beginDrag(document.body.firstElementChild!)
    surface.dispatchEvent(transferEvent("dragend", data))
    $.move(document.body.firstElementChild!.firstChild!, 1)
    editor.features.selection.processSelection()
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBeNull()
    beginDrag(document.body.firstElementChild!)
    editor.features.manipulation.disable()
    editor.features.selection.processSelection()
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBeNull()
    editor.features.manipulation.enable()
  })

  it.each(["p", "h2", "table", "test-widget", "svg"])("keeps %s drag hit areas in the appendix and out of shared HTML", tag => {
    document.body.innerHTML = tag === "table" ? "<table><tbody><tr><td>source</td></tr></tbody></table>" : `<${tag}>source</${tag}>`
    const source = document.body.firstElementChild!
    const {surface, data} = beginDrag(source)
    expect(surface.style.clipPath !== "").toBe(["p", "h2", "table"].includes(tag))
    expect(surface.getRootNode()).toBe(editor.appendix)
    expect(data.getData("text/html")).not.toContain("clip-path")
    expect(source.getAttribute("style")).toBeNull()
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("clip-path")
    expect(editor.toHTML(true)).not.toContain("clip-path")
    surface.dispatchEvent(transferEvent("dragend", data))
    $.move(document.body, 0)
    editor.features.selection.processSelection()
    expect(surface.isConnected).toBe(false)
  })

  it("accepts external drops over the selection's drag surface", () => {
    document.body.innerHTML = '<p>selected</p><p>end</p>'
    $.selectElement(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    const surface = editor.appendix.querySelector('[part~="node-drag-surface"]')!
    const data = new DataTransfer()
    data.setData("text/html", '<p class="external"><em>safe</em><script>bad()</script></p>')
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 1})
    const over = transferEvent("dragover", data)
    surface.dispatchEvent(over)
    expect(over.defaultPrevented).toBe(true)
    surface.dispatchEvent(transferEvent("drop", data))
    expectBodyToBe('<p>selected</p><p><i>safe</i></p><p>end</p>')
  })

  it("moves a paragraph into a list item's flow content without rebuilding the list", () => {
    document.body.innerHTML = '<p>source</p><ul><li>target</li></ul>'
    const paragraph = document.body.firstElementChild as HTMLParagraphElement
    const list = document.querySelector("ul")!
    const item = document.querySelector("li")!
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 90, 30))
    const {data} = beginDrag(paragraph)
    dropAt(data, item.firstChild!, 3, {clientX: 145, clientY: 15})
    expect(document.body.firstElementChild).toBe(list)
    expect(item.children[0]).toBe(paragraph)
    expect(paragraph.style.float).toBe("")
    expectBodyToBe('<ul><li>tar<p>source</p>get</li></ul>')
  })

  it.each([
    {operation: "move", position: "before"},
    {operation: "move", position: "after"},
    {operation: "copy", position: "before"},
    {operation: "copy", position: "after"},
  ] as const)("$operation reorders the owning list item to $position when dragging its paragraph", ({operation, position}) => {
    const copy = operation === "copy"
    document.body.innerHTML = '<ol id="ordered" data-authored="keep" style="list-style-type: lower-alpha"><li id="first"><p>first</p></li><li id="middle"><p>middle</p></li><li id="last"><p>last <x-note></x-note></p></li></ol>'
    const list = document.querySelector("ol")!
    const first = list.querySelector("#first")!
    const middle = list.querySelector("#middle")!
    const last = list.querySelector("#last")!
    const source = last.querySelector("p")!
    const custom = source.querySelector("x-note")!
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    vi.spyOn(editor.features.manipulation, "floatDropTarget").mockReturnValue(null)
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 0, 100, 20))
    const {data} = beginDrag(source)

    dropAt(data, first.querySelector("p")!.firstChild!, 2, {clientY: position === "before" ? 5 : 15, ctrlKey: copy})

    const movedItem = Array.from(list.children).find(item => item.querySelector("p")?.textContent?.startsWith("last"))!
    expect(Array.from(list.children).map(item => item.textContent)).toEqual(copy
      ? position === "before" ? ["last ", "first", "middle", "last "] : ["first", "last ", "middle", "last "]
      : position === "before" ? ["last ", "first", "middle"] : ["first", "last ", "middle"])
    if(copy) expect(movedItem).toBeInstanceOf(HTMLLIElement)
    else expect(movedItem).toBe(last)
    expect(document.querySelector("ol")).toBe(list)
    expect(list.getAttribute("data-authored")).toBe("keep")
    expect(list.style.listStyleType).toBe("lower-alpha")
    expect(last.querySelector("p")).toBe(source)
    expect(source.querySelector("x-note")).toBe(custom)
    if(copy) {
      expect(movedItem).not.toBe(last)
      expect(movedItem.querySelector("x-note")).not.toBe(custom)
    }
    else {
      editor.doc.syncFromDOM()
      const changed = editor.toHTML(true)
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(original)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(changed)
    }
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.features.manipulation.draggedElement).toBeNull()
  })

  it("previews text and gap drop positions without changing a backward selection", () => {
    document.body.innerHTML = '<p>first</p><p>last</p>'
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 4, text, 1)
    const data = new DataTransfer()
    data.setData("text/plain", "inserted")
    const point = vi.spyOn($, "pointFromCoords").mockReturnValue({node: text, offset: 2})
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 0, 18))
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(4)
    expect($.focusOffset).toBe(1)
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    const caret = editor.appendix.querySelector<HTMLElement>('[part~="drop-range-caret"]')!
    expect(caret.style.left).toBe("20px")
    expect(caret.style.top).toBe("30px")
    expect(caret.style.height).toBe("18px")

    point.mockReturnValue({node: document.body, offset: 1})
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect($.anchorOffset).toBe(4)
    expect($.focusOffset).toBe(1)
    expect(caret.getAttribute("part")).toContain("drop-range-gap")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆drop-selection-active")
    expect(editor.toHTML(true)).not.toContain("◆drop-selection-active")
    document.body.dispatchEvent(transferEvent("drop", data))
    expectBodyToBe('<p>first</p><p>inserted</p><p>last</p>')
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(caret.isConnected).toBe(false)
  })

  it("hides the native caret of the selection, not of every element, while a drop position is shown", () => {
    document.body.innerHTML = "<p>first</p><p>second</p><p>third</p><p>far</p>"
    const [first, second, , far] = Array.from(document.body.children)
    // Rendered text has client rects in a browser; happy-dom reports none.
    vi.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
      return (/[^ \t\n\r\f]/.test(this.startContainer.textContent ?? "") ? [new DOMRect(0, 0, 10, 10)] : []) as unknown as DOMRectList
    })
    const hosts = () => presentationStateElements(document, "drop-caret-host")
    $.move(first.firstChild!, 2)
    const data = new DataTransfer()
    data.setData("text/plain", "inserted")
    const point = vi.spyOn($, "pointFromCoords").mockReturnValue({node: far.firstChild!, offset: 1})
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 0, 18))
    expect(hosts()).toEqual([])

    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(true)
    // The caret stays in the first paragraph: only its color is at stake.
    expect(hosts()).toEqual([first])
    expect(hasPresentationState(document.body, "drop-caret-host")).toBe(false)
    expect(hasPresentationState(far, "drop-caret-host")).toBe(false)

    // The same selection is not resolved again on the next dragover.
    const rects = vi.mocked(Range.prototype.getClientRects).mock.calls.length
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(vi.mocked(Range.prototype.getClientRects).mock.calls.length).toBe(rects)

    // Another editing source moves the selection during the drag.
    $.move(second.firstChild!, 1)
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hosts()).toEqual([second])

    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toMatch(/caret-host|◆/)
    expect(editor.toHTML(true)).not.toMatch(/caret-host|◆/)

    // Leaving the document clears the hosts with the drop position.
    document.body.dispatchEvent(transferEvent("dragover", data))
    document.dispatchEvent(Object.assign(transferEvent("dragleave", data), {clientX: -1, clientY: -1}))
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(hosts()).toEqual([])

    // Without rendered content near the selection the old scope applies.
    vi.mocked(Range.prototype.getClientRects).mockImplementation(() => [] as unknown as DOMRectList)
    point.mockReturnValue({node: far.firstChild!, offset: 1})
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(hosts()).toEqual([document.body])
    document.body.dispatchEvent(transferEvent("drop", data))
    expect(hosts()).toEqual([])
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(editor.toHTML(true)).not.toMatch(/caret-host|◆/)
  })

  it.each([
    ["p", "p"], ["p", "h1"], ["h2", "p"], ["h3", "h4"], ["h5", "h6"],
  ].flatMap(([sourceTag, targetTag]) => [0, 3, 6].map(offset => ({sourceTag, targetTag, offset}))))(
    "joins a dragged $sourceTag into $targetTag at offset $offset", ({sourceTag, targetTag, offset}) => {
      document.body.innerHTML = `<${sourceTag}>source</${sourceTag}><blockquote><!--keep--><${targetTag} id="target" title="authored">target</${targetTag}></blockquote>`
      const source = document.body.firstElementChild!, target = document.querySelector("#target")!
      const quote = target.parentElement!, comment = quote.firstChild
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      const original = editor.toHTML(true)
      const {data} = beginDrag(source)
      dropAt(data, target.firstChild!, offset)
      expect(target.textContent).toBe("target".slice(0, offset) + "source" + "target".slice(offset))
      expect(source.isConnected).toBe(false)
      expect(document.body.children).toHaveLength(1)
      expect(target.parentElement).toBe(quote)
      expect(quote.firstChild).toBe(comment)
      expect(target.getAttribute("title")).toBe("authored")
      expect(target.children).toHaveLength(0)
      expect($.range.collapsed).toBe(true)
      expect(target.contains($.anchor)).toBe(true)
      expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
      editor.doc.syncFromDOM()
      const changed = editor.toHTML(true)
      expect(changed).not.toContain("◆")
      expect(editor.doc.body.toString()).not.toContain("◆")
      editor.doc.undo()
      expect(editor.toHTML(true)).toBe(original)
      editor.doc.redo()
      expect(editor.toHTML(true)).toBe(changed)
    },
  )

  it.each(["move", "ctrlKey", "altKey"])("preserves live inline content when joining text with %s", operation => {
    document.body.innerHTML = '<h2><b>source</b><!--keep--><x-note data-authored="keep"></x-note></h2><section><p><i>target</i></p></section>'
    const source = document.querySelector("h2")!, target = document.querySelector("p")!, mark = target.firstElementChild!
    const {data} = beginDrag(source)
    // A widget or remote update can change the source after dragstart.
    source.querySelector("b")!.textContent = "updated"
    const children = Array.from(source.childNodes)
    dropAt(data, mark.firstChild!, 3, operation === "move" ? {} : {[operation]: true})
    expect(cloneWithoutEditorMarkers(target, true).innerHTML).toBe('<i>tar<b>updated</b><!--keep--><x-note data-authored="keep"></x-note>get</i>')
    expect(target.firstElementChild).toBe(mark)
    const moved = Array.from(mark.childNodes).slice(1, 4)
    if(operation === "move") {
      moved.forEach((node, index) => expect(node).toBe(children[index]))
      expect(source.isConnected).toBe(false)
    }
    else {
      expect(source.isConnected).toBe(true)
      expect(Array.from(source.childNodes)).toEqual(children)
      moved.forEach((node, index) => expect(node).not.toBe(children[index]))
    }
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["source", "target"])("joins text when the %s block is empty", empty => {
    document.body.innerHTML = `<h2>${empty === "source" ? "" : "source"}</h2><p>${empty === "target" ? "" : "target"}</p>`
    const source = document.querySelector("h2")!, target = document.querySelector("p")!
    const {data} = beginDrag(source)
    dropAt(data, target, target.childNodes.length)
    expect(Array.from(document.body.children)).toEqual([target])
    expect(target.textContent).toBe(empty === "source" ? "target" : "source")
    expect(target.contains($.anchor)).toBe(true)
  })

  it("previews a text caret for a paragraph dropped into another paragraph", () => {
    document.body.innerHTML = '<p>source</p><p>target</p>'
    const source = document.body.firstElementChild!
    const target = document.body.lastElementChild!
    vi.spyOn(target, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 90, 30))
    const {data} = beginDrag(source)
    const hit = vi.spyOn($, "pointFromCoords").mockReturnValue({node: target.firstChild!, offset: 2})
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 45, clientY: 15}))
    expect(hit).toHaveBeenCalledOnce()
    expect(editor.appendix.querySelector("#◆float-drop-preview")).toBeNull()
    expect($.selectedElement).toBe(source)
    const caret = editor.appendix.querySelector('[part~="drop-range-caret"]')
    expect(caret).not.toBeNull()
    const process = vi.spyOn(editor.features.selection, "processSelection")
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 45, clientY: 15}))
    expect(hit).toHaveBeenCalledTimes(2)
    expect(process).not.toHaveBeenCalled()
    expect(editor.appendix.querySelector('[part~="drop-range-caret"]')).toBe(caret)
    hit.mockReturnValue({node: target.firstChild!, offset: 3})
    target.dispatchEvent(transferEvent("dragover", data, {clientX: 55, clientY: 15}))
    expect($.selectedElement).toBe(source)
    expect(process).not.toHaveBeenCalled()
    hit.mockReturnValue({node: target.firstChild!, offset: 2})
    target.dispatchEvent(transferEvent("drop", data, {clientX: 45, clientY: 15}))
    expect(source.isConnected).toBe(false)
    expect(Array.from(document.body.children)).toEqual([target])
    expect(target.textContent).toBe("tasourcerget")
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
  })

  it("keeps the native drag source connected and hit-testable until drop", () => {
    document.body.innerHTML = '<p>source</p><p>target</p>'
    const source = document.body.firstElementChild!
    const {data, surface} = beginDrag(source)
    expect(surface.isConnected).toBe(true)
    expect(getComputedStyle(surface).pointerEvents).not.toBe("none")
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    document.body.dispatchEvent(transferEvent("dragover", data))
    expect(editor.appendix.querySelector('[part~="node-drag-surface"]')).toBe(surface)
    expect(getComputedStyle(surface).pointerEvents).not.toBe("none")
    document.body.dispatchEvent(transferEvent("drop", data))
    expect(document.body.lastElementChild).toBe(source)
    expect(surface.isConnected).toBe(false)
  })

  it.each([false, true])("anchors idle drag surfaces and measures only transformed geometry (transform: %s)", transformed => {
    document.body.innerHTML = "<p>source</p>"
    const source = document.body.firstElementChild!
    if(transformed) (source as HTMLElement).style.transform = "rotate(10deg)"
    // Other editing overlays also redraw on resize; count only the drag
    // surface's frames in this geometry and lifecycle test.
    editor.features.collaboration.disable()
    editor.features.graphic.disable()
    editor.features.attribution.disable()
    editor.features.layout.disable()
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextFrame = 0
    const requestFrame = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => {
      const id = ++nextFrame
      callbacks.set(id, callback)
      return id
    })
    const cancelFrame = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => { callbacks.delete(id) })
    const measure = vi.spyOn(source, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 20, 100, 30))

    editor.features.manipulation.refreshNodeDragTarget(source)
    expect(requestFrame).toHaveBeenCalledTimes(transformed ? 1 : 0)
    callbacks.get(1)?.(0)
    expect(measure).toHaveBeenCalledTimes(transformed ? 1 : 0)

    window.dispatchEvent(new Event("resize"))
    expect(requestFrame).toHaveBeenCalledTimes(transformed ? 2 : 0)
    callbacks.get(2)?.(16)
    expect(measure).toHaveBeenCalledTimes(transformed ? 2 : 0)

    editor.features.manipulation.disable()
    expect(cancelFrame).not.toHaveBeenCalled()
    window.dispatchEvent(new Event("resize"))
    expect(requestFrame).toHaveBeenCalledTimes(transformed ? 2 : 0)
    editor.features.manipulation.enable()
    editor.features.collaboration.enable()
    editor.features.graphic.enable()
    editor.features.attribution.enable()
    editor.features.layout.enable()
  })

  it.each(["dragend", "dragleave", "disable"])("cleans up the drop indicator and handles %s", ending => {
    document.body.innerHTML = '<p>source</p><p>target</p>'
    const source = document.body.firstElementChild!
    const {data, surface} = beginDrag(source)
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.body, offset: 2})
    document.body.dispatchEvent(transferEvent("dragover", data))
    if(ending === "disable") editor.features.manipulation.disable()
    else if(ending === "dragend") surface.dispatchEvent(transferEvent("dragend", data))
    else {
      document.body.dispatchEvent(transferEvent("dragleave", data, {relatedTarget: null, clientX: -1}))
      surface.dispatchEvent(transferEvent("dragend", data))
    }
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expectBodyToBe('<p>source</p><p>target</p>')
    if(ending !== "disable") expect($.selectedElement).toBe(source)
    editor.features.manipulation.enable()
  })

  it("hides the text drop caret when transfer handling is disabled", () => {
    document.body.innerHTML = '<p>target</p>'
    const data = new DataTransfer()
    data.setData("text/plain", "text")
    vi.spyOn($, "pointFromCoords").mockReturnValue({node: document.querySelector("p")!.firstChild!, offset: 2})
    document.body.dispatchEvent(transferEvent("dragover", data))
    const caret = editor.appendix.querySelector('[part~="drop-range-caret"]')!
    expect(caret).not.toBeNull()
    editor.features.manipulation.disable()
    expect(hasPresentationState(document.body, "drop-selection-active")).toBe(false)
    expect(caret.isConnected).toBe(false)
    editor.features.manipulation.enable()
  })
})


describe("independent positioned flows", () => {
  it.each(["position: absolute", "position: fixed", "float: left", "float: right"])("deletes across %s widgets without changing them", style => {
    document.body.innerHTML = `<p>before</p><flow-probe style="${style}"><p>private</p></flow-probe><p>after</p>`
    const widget = document.querySelector("flow-probe")!
    const html = widget.outerHTML
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.lastElementChild!.firstChild!, 5)
    editor.features.manipulation.delete()
    expect(widget.parentElement).toBe(document.body)
    expect(widget.outerHTML).toBe(html)
    expect(document.body.textContent).toBe("private")
  })

  it.each(["backward", "forward"] as const)("joins the flow across positioned siblings on %s deletion", direction => {
    document.body.innerHTML = '<p>before</p><img style="position: fixed"><p>after</p>'
    const image = document.querySelector("img")!
    $.selectRange(document.body, 1)
    editor.features.manipulation.delete(direction)
    expect(image.parentElement).toBe(document.body)
    expect(document.querySelector("p")!.textContent).toBe("beforeafter")
    expect(document.querySelectorAll("p")).toHaveLength(1)
  })

  it.each(["position: absolute", "float: left", "float: right"])("keeps nested %s nodes in the original block on Enter", style => {
    document.body.innerHTML = `<p>before<span style="${style}">floating</span>after</p>`
    const block = document.querySelector("p")!
    const floating = document.querySelector("span")!
    $.move(block.firstChild!, 3)
    editor.features.manipulation.insert()
    expect(floating.parentElement).toBe(block)
    expect(document.querySelectorAll("p")).toHaveLength(2)
    expect(document.body.lastElementChild!.textContent).toBe("oreafter")
  })

  it("formats only text blocks belonging to the selected flow", () => {
    document.body.innerHTML = '<p>before</p><blockquote style="position: fixed"><p>floating</p></blockquote><p>after</p>'
    const floating = document.querySelector("blockquote")!
    $.selectRange(document.body.firstElementChild!.firstChild!, 0, document.body.lastElementChild!.firstChild!, 5)
    editor.features.manipulation.setBlockType("h2")
    expect(document.querySelectorAll("h2")).toHaveLength(2)
    expect(floating.firstElementChild!.localName).toBe("p")
    expect(floating.textContent).toBe("floating")
  })

  it("replaces a native text range while preserving its positioned subtree", () => {
    document.body.innerHTML = '<p>before<span style="position: absolute">floating</span>after</p>'
    const block = document.querySelector("p")!
    const floating = document.querySelector("span")!
    $.selectRange(block.firstChild!, 2, block.lastChild!, 3)
    const event = new InputEvent("beforeinput", {inputType: "insertText", data: "X", bubbles: true, cancelable: true})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(floating.parentElement).toBe(block)
    expect(block.textContent).toBe("beXfloatinger")
  })
})

describe("element insertion conversions", () => {
  const convert = (tag: string) => editor.features.manipulation.actions.insertElement({type: "insertElement", tag})

  it.each([["h2", "p"], ["p", "h3"]])("converts a %s caret container to %s", (source, target) => {
    document.body.innerHTML = `<${source} id="intro" class="authored">one <b>two</b><!--keep--></${source}><p>other</p>`
    const bold = document.querySelector("b")!
    $.move(bold.firstChild!, 1)
    convert(target)
    expect(document.body.firstElementChild?.localName).toBe(target)
    expect(document.body.firstElementChild?.id).toBe("intro")
    expect(document.querySelector("b")).toBe(bold)
    expect(editor.toHTML(true)).toContain("<!--keep-->")
  })

  it.each(["ul", "ol", "table"])("converts multiple text elements to %s", tag => {
    document.body.innerHTML = `<p id="one">first</p><!--keep--><h2>second</h2><p>other</p>`
    const first = document.body.firstElementChild!, second = document.querySelector("h2")!
    $.selectRange(document.body, 0, document.body, 3)
    convert(tag)
    const wrapper = document.body.firstElementChild!
    expect(wrapper.localName).toBe(tag)
    expect(wrapper.querySelectorAll(tag === "table" ? "td" : "li")).toHaveLength(2)
    if(tag === "table") {
      expect(wrapper.querySelector("p")).toBe(first)
      expect(wrapper.querySelector("h2")).toBe(second)
    }
    else {
      expect(wrapper.querySelector("li")?.id).toBe("one")
      expect(wrapper.querySelector("li")?.textContent).toBe("first")
      expect(wrapper.querySelector("h2")).toBeNull()
      expect(wrapper.querySelector("li > p")?.textContent).toBe("second")
    }
    expect(wrapper.querySelectorAll("#one")).toHaveLength(1)
    expect(editor.toHTML(true)).toContain("<!--keep-->")
    expect(document.body.lastElementChild?.textContent).toBe("other")
  })

  it.each(["h2", "table", "details"])("wraps a partial formatted range in %s and splits the paragraph", tag => {
    document.body.innerHTML = "<p>before <b>selected</b> after</p>"
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 0, text, 8)
    convert(tag)
    expect(Array.from(document.body.children).map(element => element.localName)).toEqual(["p", tag, "p"])
    expect(document.body.children[0].textContent).toBe("before ")
    expect(document.body.children[1].textContent).toBe("selected")
    expect(document.body.children[2].textContent).toBe(" after")
    expect(document.body.children[1].querySelector("b")?.textContent).toBe("selected")
  })

  it.each(["ul", "ol"])("converts the whole paragraph containing a partial selection to %s", tag => {
    document.body.innerHTML = '<p id="intro">before <b>selected</b> after</p><p>other</p>'
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 5)
    convert(tag)
    expect(editor.toHTML(true)).toBe(`<${tag}><li id="intro">before <b>selected</b> after</li></${tag}><p>other</p>`)
  })

  it.each(["ul", "ol"])("converts selected paragraph text to %s without leaving boundary paragraphs", async tag => {
    document.body.innerHTML = '<p id="first">First <b>bold</b><!--inside--><my-widget></my-widget></p><!--between--><p lang="de">Second</p><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const first = document.querySelector("p")!, second = document.querySelectorAll("p")[1]
    const bold = first.querySelector("b")!, widget = first.querySelector("my-widget")!
    $.selectRange(first.firstChild!, 2, second.firstChild!, 3)
    convert(tag)
    const converted = `<${tag}><li id="first">First <b>bold</b><!--inside--><my-widget></my-widget></li><!--between--><li lang="de">Second</li></${tag}><p>After</p>`
    expect(editor.toHTML(true)).toBe(converted)
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("my-widget")).toBe(widget)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(converted)
  })

  it("does not convert paragraphs touched only at their selection boundaries", () => {
    document.body.innerHTML = '<p>Before</p><p>Middle</p><p>After</p>'
    const paragraphs = document.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 6, paragraphs[2].firstChild!, 0)
    convert("ul")
    expect(editor.toHTML(true)).toBe('<p>Before</p><ul><li>Middle</li></ul><p>After</p>')
  })

  it.each([false, true])("converts fully selected paragraph text with backward selection %s", backward => {
    document.body.innerHTML = '<p>First</p><p>Second</p>'
    const [first, second] = Array.from(document.querySelectorAll("p"), paragraph => paragraph.firstChild!)
    const selection = document.getSelection()!
    selection.setBaseAndExtent(backward ? second : first, backward ? 6 : 0, backward ? first : second, backward ? 0 : 6)
    convert("ul")
    expect(editor.toHTML(true)).toBe('<ul><li>First</li><li>Second</li></ul>')
  })

  it.each(["start", "end"])("converts paragraphs when the %s endpoint is a parent boundary", endpoint => {
    document.body.innerHTML = '<p>First</p><p>Second</p><p>After</p>'
    const [first, second] = Array.from(document.querySelectorAll("p"), paragraph => paragraph.firstChild!)
    if(endpoint === "start") $.selectRange(document.body, 0, second, 3)
    else $.selectRange(first, 2, document.body, 2)
    convert("ul")
    expect(editor.toHTML(true)).toBe('<ul><li>First</li><li>Second</li></ul><p>After</p>')
  })

  it.each(["ul", "table"])("converts %s back to paragraphs", source => {
    document.body.innerHTML = source === "ul"
      ? "<ul><li><p>first</p></li><li>second</li></ul><p>other</p>"
      : "<table><tbody><tr><td><p>first</p></td><td>second</td></tr></tbody></table><p>other</p>"
    $.selectElement(document.body.firstElementChild!)
    convert("p")
    expect(Array.from(document.body.children).map(element => element.localName)).toEqual(["p", "p", "p"])
    expect(document.body.textContent).toBe("firstsecondother")
  })

  it.each(["ul", "ol", "menu", "dl"])("unwraps a selected %s into paragraphs, retaining item content", type => {
    const firstTag = type === "dl" ? "dt" : "li", secondTag = type === "dl" ? "dd" : "li"
    document.body.innerHTML = `<${type}><!--lead--><${firstTag} id="first" class="authored">One <b>bold</b><!--inside--></${firstTag}><${secondTag} lang="de">Two</${secondTag}><!--tail--></${type}><p>After</p>`
    const bold = document.querySelector("b")!
    $.selectElement(document.body.firstElementChild!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<!--lead--><p id="first" class="authored">One <b>bold</b><!--inside--></p><p lang="de">Two</p><!--tail--><p>After</p>')
    expect(document.querySelector("b")).toBe(bold)
  })

  it("unwraps selected ordered items while preserving surrounding numbering, widgets, and undo", async () => {
    document.body.innerHTML = '<ol start="4" id="list"><li>First</li><li id="middle">Middle <b>bold</b><my-widget></my-widget></li><li>Last</li></ol>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const middle = document.querySelector("#middle")!, bold = middle.querySelector("b")!, widget = middle.querySelector("my-widget")!
    $.selectElement(middle)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ol start="4" id="list"><li>First</li></ol><p id="middle">Middle <b>bold</b><my-widget></my-widget></p><ol start="6"><li>Last</li></ol>')
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("my-widget")).toBe(widget)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(document.querySelector("p#middle")?.textContent).toBe("Middle bold")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("unwraps the items touched by a partial text selection", () => {
    document.body.innerHTML = '<ul><li>First</li><li>Second</li><li>Third</li><li>Fourth</li></ul>'
    const items = document.querySelectorAll("li")
    const second = items[1].firstChild!, third = items[2].firstChild!
    $.selectRange(second, 2, third, 2)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ul><li>First</li></ul><p>Second</p><p>Third</p><ul><li>Fourth</li></ul>')
    expect($.anchor).toBe(second)
    expect($.focus).toBe(third)
  })

  it.each(["container", "text", "backward", "container-to-text", "text-to-container"] as const)("converts all list items selected by %s to paragraphs", async mode => {
    document.body.innerHTML = '<ul><!--lead--><li id="first">First <b>bold</b></li><li lang="de">Second <my-widget></my-widget></li><li>Third</li><!--tail--></ul><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const list = document.querySelector("ul")!, items = list.querySelectorAll("li")
    const first = items[0].firstChild!, last = items[2].firstChild!
    const bold = list.querySelector("b")!, widget = list.querySelector("my-widget")!
    if(mode === "container") $.selectRange(list, 1, list, 4)
    else if(mode === "text") $.selectRange(first, 0, last, last.textContent!.length)
    else if(mode === "backward") $.selectRange(last, last.textContent!.length, first, 0)
    else if(mode === "container-to-text") $.selectRange(list, 1, last, last.textContent!.length)
    else $.selectRange(first, 0, list, 4)
    convert("p")
    const result = '<ul><!--lead--></ul><p id="first">First <b>bold</b></p><p lang="de">Second <my-widget></my-widget></p><p>Third</p><ul><!--tail--></ul><p>After</p>'
    expect(editor.toHTML(true)).toBe(result)
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("my-widget")).toBe(widget)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(result)
  })

  it("converts a newly created list back to the original paragraphs", () => {
    document.body.innerHTML = '<p>First</p><p>Second</p><p>Third</p>'
    $.selectRange(document.body, 0, document.body, 3)
    editor.features.list.toggleList("ul")
    convert("p")
    expect(editor.toHTML(true)).toBe('<p>First</p><p>Second</p><p>Third</p>')
  })

  it("converts only the selected list-container item range", () => {
    document.body.innerHTML = '<ol start="4"><li>First</li><li>Second</li><li>Third</li></ol>'
    const list = document.querySelector("ol")!
    $.selectRange(list, 1, list, 3)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ol start="4"><li>First</li></ol><p>Second</p><p>Third</p>')
  })

  it.each(["after-list", "backward", "before-list", "empty-paragraph"] as const)("converts three items when selection extends to %s", async mode => {
    document.body.innerHTML = '<p>Before</p><ul><li>First</li><li>Second <b>bold</b></li><li>Third</li></ul><!--keep--><p></p><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const list = document.querySelector("ul")!, items = list.querySelectorAll("li")
    const first = items[0].firstChild!, last = items[2].firstChild!, bold = list.querySelector("b")!
    if(mode === "after-list") $.selectRange(first, 0, document.body, 2)
    else if(mode === "backward") $.selectRange(document.body, 2, first, 0)
    else if(mode === "before-list") $.selectRange(document.body, 1, last, last.textContent!.length)
    else $.selectRange(first, 0, document.querySelectorAll("p")[1], 0)
    convert("p")
    const result = '<p>Before</p><p>First</p><p>Second <b>bold</b></p><p>Third</p><!--keep--><p></p><p>After</p>'
    expect(editor.toHTML(true)).toBe(result)
    expect(document.querySelector("ul")).toBeNull()
    expect(document.querySelector("b")).toBe(bold)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(result)
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("preserves separators before a list when the selection starts at a parent boundary", () => {
    document.body.innerHTML = '<p>Before</p><!--keep-->\n<ul><li>First</li><li>Second</li><li>Third</li></ul><p>After</p>'
    const last = document.querySelectorAll("li")[2].firstChild!
    $.selectRange(document.body, 1, last, last.textContent!.length)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p>Before</p><!--keep-->\n<p>First</p><p>Second</p><p>Third</p><p>After</p>')
  })

  it("leaves list content untouched when the range covers no items", () => {
    document.body.innerHTML = '<ul><!--keep--><li>First</li></ul>'
    const list = document.querySelector("ul")!
    $.selectRange(list, 0, list, 1)
    convert("p")
    expect(editor.toHTML(true)).toBe('<ul><!--keep--><li>First</li></ul>')
  })

  it("keeps the remaining ordered list's identity and numbering when its first item is unwrapped", () => {
    document.body.innerHTML = '<ol id="ordered" start="7"><li>First</li><li>Second</li></ol>'
    $.move(document.querySelector("li")!.firstChild!, 2)
    convert("p")
    expect(document.body.firstElementChild?.localName).toBe("p")
    expect(document.body.firstElementChild?.textContent).toBe("First")
    expect(document.querySelector("ol")?.id).toBe("ordered")
    expect(document.querySelector("ol")?.getAttribute("start")).toBe("8")
    expect(document.querySelector("ol")?.textContent).toBe("Second")
  })

  it("converts an empty selected list to an empty paragraph", () => {
    document.body.innerHTML = '<ul id="empty"></ul>'
    $.selectElement(document.querySelector("ul")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p id="empty"></p>')
  })

  it("preserves nested lists and list attributes when unwrapping a selected list", () => {
    document.body.innerHTML = '<ul id="outer" lang="de"><li>Parent<ul><li>Nested</li></ul>After</li></ul>'
    const nested = document.querySelector("ul ul")!
    $.selectElement(document.body.firstElementChild!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p id="outer" lang="de">Parent</p><ul><li>Nested</li></ul><p>After</p>')
    expect(document.querySelector("ul")).toBe(nested)
  })

  it("unwraps a selected disclosure into its summary and body without rebuilding content", async () => {
    document.body.innerHTML = '<details id="disclosure" open><summary title="title">Intro <b>bold</b><!--inside--></summary><!--between--><p class="body">Body <my-widget></my-widget></p><ul><li>List</li></ul></details><p>After</p>'
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    const details = document.querySelector("details")!, bold = details.querySelector("b")!
    const body = details.querySelector("p")!, widget = details.querySelector("my-widget")!, list = details.querySelector("ul")!
    $.selectElement(details)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p title="title" id="disclosure">Intro <b>bold</b><!--inside--></p><!--between--><p class="body">Body <my-widget></my-widget></p><ul><li>List</li></ul><p>After</p>')
    expect(document.querySelector("b")).toBe(bold)
    expect(document.querySelector("p.body")).toBe(body)
    expect(document.querySelector("my-widget")).toBe(widget)
    expect(document.querySelector("ul")).toBe(list)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.doc.undo(); await Promise.resolve()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo(); await Promise.resolve()
    expect(document.querySelector("details")).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["summary", "p"])("unwraps a disclosure when its %s is selected", part => {
    document.body.innerHTML = '<details open><summary>Heading</summary><p>Body</p></details>'
    const text = document.querySelector(part)!.firstChild!
    $.selectRange(text, 1, text, 3)
    convert("p")
    expect(document.querySelector("details")).toBeNull()
    expect(Array.from(document.querySelectorAll("p"), paragraph => paragraph.textContent)).toEqual(["Heading", "Body"])
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect($.focusOffset).toBe(3)
  })

  it("preserves block content in a disclosure summary and its body", () => {
    document.body.innerHTML = '<details><summary><h2 id="heading">Heading</h2> tail</summary><!--keep--><blockquote><p>Body</p></blockquote></details>'
    const heading = document.querySelector("h2")!, section = document.querySelector("blockquote")!
    $.selectElement(document.querySelector("details")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<h2 id="heading">Heading</h2><p> tail</p><!--keep--><blockquote><p>Body</p></blockquote>')
    expect(document.querySelector("h2")).toBe(heading)
    expect(document.querySelector("blockquote")).toBe(section)
  })

  it("unwraps a list inside a disclosure without unwrapping the disclosure", () => {
    document.body.innerHTML = '<details open><summary>Heading</summary><ul><li>Item</li></ul></details>'
    const list = document.querySelector("ul")!
    $.selectElement(list)
    convert("p")
    expect(document.querySelector("details > p")?.textContent).toBe("Item")
    expect(document.querySelector("details > summary")?.textContent).toBe("Heading")
  })

  it("does not copy a temporary disclosure open state into the unwrapped document", () => {
    document.body.innerHTML = '<details open class="◆ ◆details-temporary-open"><summary>Heading</summary></details>'
    $.selectElement(document.querySelector("details")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p>Heading</p>')
  })

  it("unwraps an empty disclosure into an empty paragraph", () => {
    document.body.innerHTML = '<details id="empty"></details>'
    $.selectElement(document.querySelector("details")!)
    convert("p")
    expect(editor.toHTML(true)).toBe('<p id="empty"></p>')
  })

  it("wraps a whole unfamiliar element in details without rebuilding it", () => {
    document.body.innerHTML = `<unknown-widget title="keep"><p>inside</p></unknown-widget><p>other</p>`
    const widget = document.body.firstElementChild!
    $.selectElement(widget)
    convert("details")
    expect(document.querySelector("details > unknown-widget")).toBe(widget)
    expect(document.querySelector("details > summary")).not.toBeNull()
  })

  it("converts a text container to a table with undo and redo", () => {
    document.body.innerHTML = "<p>one <b>two</b></p><p>other</p>"
    $.move(document.querySelector("b")!.firstChild!, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    convert("table")
    editor.doc.syncFromDOM()
    const converted = editor.toHTML(true)
    expect(converted).toContain("<td>")
    expect(converted).not.toContain("◆")
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(converted)
  })
})

describe("conversion boundaries", () => {
  it("converts both partially selected text blocks to list items", () => {
    document.body.innerHTML = "<p>before first</p><!--keep--><h2>second after</h2><p>other</p>"
    editor.doc.syncFromDOM()
    const first = document.querySelector("p")!.firstChild!, second = document.querySelector("h2")!.firstChild!
    $.selectRange(first, 7, second, 6)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ul"})
    expect(editor.toHTML(true)).toBe('<ul><li>before first</li><!--keep--><li><p id="second-after">second after</p></li></ul><p>other</p>')
  })

  it("leaves an invalid heading conversion untouched", () => {
    document.body.innerHTML = "<details open><summary>keep</summary></details>"
    const details = document.querySelector("details")!, summary = details.querySelector("summary")!
    $.move(summary.firstChild!, 2)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "h2"})
    expect(document.querySelector("details")).toBe(details)
    expect(document.querySelector("summary")).toBe(summary)
    expect(summary.textContent).toBe("keep")
  })

  it("converts tables to lists while retaining comments and cell content", () => {
    document.body.innerHTML = `<table>\n<tbody><tr><td id="cell"><p>one</p></td><!--keep--><td>two</td></tr></tbody></table><p>other</p>`
    const paragraph = document.querySelector("td > p")!
    $.selectElement(document.querySelector("table")!)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})
    expect(document.querySelectorAll("ol > li")).toHaveLength(2)
    expect(document.querySelector("ol p")).toBe(paragraph)
    expect(document.querySelector("ol > li")?.id).toBe("cell")
    expect(editor.toHTML(true)).toContain("<!--keep-->")
  })

  it("wraps a range in a quote when its content model permits it", () => {
    document.body.innerHTML = "<p>before selected after</p>"
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 7, text, 15)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "blockquote"})
    expect(editor.toHTML(true)).toBe("<p>before </p><blockquote>selected</blockquote><p> after</p>")
  })
})

it("disallows heading insertion inside a list without changing other items", () => {
  document.body.innerHTML = "<ul><li><p>one</p></li><li><p>two</p></li></ul>"
  const list = document.querySelector("ul")!, other = document.querySelectorAll("li")[1]
  $.move(document.querySelector("p")!.firstChild!, 1)
  editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "h2"})
  expect(document.querySelector("ul")).toBe(list)
  expect(document.querySelector("li > h2")).toBeNull()
  expect(document.querySelector("li > p")?.textContent).toBe("one")
  expect(document.querySelectorAll("li")[1]).toBe(other)
})

it("wraps a capture-selected widget in details", () => {
  editor.schema.extendWidgets([{tagName: "capture-widget", editingConfig: {}}])
  document.body.innerHTML = "<capture-widget title=\"keep\"></capture-widget><p>other</p>"
  const widget = document.body.firstElementChild!
  editor.features.selection.captureElement(widget)
  editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "details"})
  expect(document.querySelector("details > capture-widget")).toBe(widget)
  expect(widget.getAttribute("title")).toBe("keep")
  expect(editor.features.selection.captureSelectedElement).toBeNull()
  expect(hasPresentationState(widget, "element-selected")).toBe(false)
})

it.each(["h1", "h2", "h3", "h4", "h5", "h6"])("disallows %s within a section nested in a list item", tag => {
  document.body.innerHTML = "<ul><li><section><p>keep</p></section></li></ul>"
  const paragraph = document.querySelector("p")!
  $.move(paragraph.firstChild!, 2)
  editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
  expect(document.querySelector("p")).toBe(paragraph)
  expect(document.querySelector("li h1, li h2, li h3, li h4, li h5, li h6")).toBeNull()
})


describe("caption alignment", () => {
  it.each(["figure", "table"])("preserves %s caption content and alignment when only placement changes", kind => {
    document.body.innerHTML = kind === "figure"
      ? '<figure><!--keep--><custom-diagram data-value="7"></custom-diagram><figcaption style="text-align: right"><em>Keep</em></figcaption></figure>'
      : '<table><caption style="text-align: right"><em>Keep</em></caption><!--keep--><tbody><tr><td>Content</td></tr></tbody></table>'
    const target = document.body.firstElementChild!, caption = target.querySelector("figcaption, caption") as HTMLElement
    const content = caption.firstChild
    $.selectElement(target)
    for(const position of ["above", "below"] as const) {
      editor.features.manipulation.actions.setCaption({type: "setCaption", position})
      expect(editor.features.manipulation.getCaptionPosition()).toBe(position)
      expect(editor.features.manipulation.getCaptionAlignment()).toBe("right")
      expect(caption.firstChild).toBe(content)
      expect(target.innerHTML).toContain("<!--keep-->")
    }
    if(kind === "figure") expect(target.querySelector("custom-diagram")?.getAttribute("data-value")).toBe("7")
  })

  const states = (["figure", "table"] as const).flatMap(kind => (["above", "below"] as const)
    .flatMap(position => (["left", "center", "right"] as const).map(alignment => ({kind, position, alignment}))))
  it.each(states)("applies $position/$alignment to a $kind caption", ({kind, position, alignment}) => {
    document.body.innerHTML = kind === "figure" ? '<figure><p>Content</p><figcaption>Keep</figcaption></figure>'
      : '<table><caption>Keep</caption><tbody><tr><td>Content</td></tr></tbody></table>'
    const target = document.body.firstElementChild!, caption = target.querySelector("figcaption, caption") as HTMLElement
    $.selectElement(target)
    editor.features.manipulation.actions.setCaption({type: "setCaption", position, alignment})
    expect(caption.style.textAlign).toBe(alignment)
    expect(caption.textContent).toBe("Keep")
    expect(editor.features.manipulation.getCaptionPosition()).toBe(position)
    expect(editor.features.manipulation.getCaptionAlignment()).toBe(alignment)
    expect($.anchor).toBe(caption)
    expect(editor.toHTML(true)).toContain(`text-align: ${alignment}`)
  })

  it("undoes and redoes caption position and alignment together", () => {
    document.body.innerHTML = '<figure><p>Content</p><figcaption style="text-align: left">Keep</figcaption></figure>'
    $.selectElement(document.body.firstElementChild!)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = editor.toHTML(true)
    editor.features.manipulation.actions.setCaption({type: "setCaption", position: "above", alignment: "right"})
    const changed = editor.toHTML(true)
    editor.doc.undo()
    expect(editor.toHTML(true)).toBe(original)
    editor.doc.redo()
    expect(editor.toHTML(true)).toBe(changed)
  })
})
