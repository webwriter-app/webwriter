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
