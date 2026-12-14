// @vitest-environment happy-dom
import {hasPresentationState} from "../presentation-state.js"
import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from "vitest"
import "happy-dom"
import * as Y from "yjs"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import {$} from "../utility"

const editor = new DOMEditor()

// Happy DOM toggles DETAILS while bubbling through the element, before the
// document listener can cancel the click. Browsers run that default action
// after propagation. These tests exercise the editor's explicit activation.
let detailsDispatch: ReturnType<typeof vi.spyOn>
beforeAll(() => {
  detailsDispatch = vi.spyOn(HTMLDetailsElement.prototype, "dispatchEvent")
    .mockImplementation(HTMLElement.prototype.dispatchEvent)
})
afterAll(() => detailsDispatch.mockRestore())

const cleanHTML = () => editor.toHTML(true)

const selectItemlessList = () => {
  document.body.innerHTML = "<ul></ul>"
  const list = document.querySelector("ul")!
  $.move(list)
  editor.features.list.refreshSelectionPresentation()
  return list
}

const keydown = (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, ...init})
  document.dispatchEvent(event)
  return event
}

beforeEach(() => {
  document.body.className = ""
  document.body.innerHTML = "<p></p>"
  $.move(document.body.firstElementChild!)
})

describe("semantic list editing (continued)", () => {
  it("uses the same paragraph exit for insertParagraph beforeinput", () => {
    editor.features.list.toggleList("ol")
    const event = new InputEvent("beforeinput", {
      inputType: "insertParagraph", bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)

    const paragraph = document.querySelector("p")!
    expect(event.defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe("<p></p>")
    expect($.anchor).toBe(paragraph)
  })

  it("removes an empty description pair and exits into a paragraph", () => {
    document.body.innerHTML = "<dl><dt>Term</dt><dd>Meaning</dd></dl>"
    $.move(document.querySelector("dd")!.firstChild!, -1)
    keydown("Enter")

    keydown("Enter")

    const paragraph = document.querySelector("dl + p")!
    expect(cleanHTML()).toBe("<dl><dt>Term</dt><dd>Meaning</dd></dl><p></p>")
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
  })

  it("wraps one or more selected text blocks as list items", () => {
    document.body.innerHTML = "<p>A</p><h2>B</h2>"
    $.selectRange(document.body, 0, document.body, 2)

    editor.features.list.toggleList("ol")

    expect(cleanHTML()).toBe('<ol><li>A</li><li><p id="b">B</p></li></ol>')
  })

  it.each(["toggle", "insert"] as const)("lifts paragraph content and attributes during %s list conversion", async method => {
    document.body.innerHTML = '<p id="first" class="authored" style="color: red">A <b>bold</b><!--keep--><my-widget></my-widget></p><p lang="de">Second</p>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const bold = document.querySelector("b")!, widget = document.querySelector("my-widget")!
    $.selectRange(document.body, 0, document.body, 2)
    if(method === "toggle") editor.features.list.toggleList("ul")
    else editor.features.list.insertList("ul")
    const items = document.querySelectorAll("ul > li")
    expect(items).toHaveLength(2)
    expect(items[0].id).toBe("first")
    expect(items[0].classList.contains("authored")).toBe(true)
    expect((items[0] as HTMLElement).style.color).toBe("red")
    expect(items[0].innerHTML).toContain("<!--keep-->")
    expect(items[0].querySelector("p")).toBeNull()
    expect(items[1].getAttribute("lang")).toBe("de")
    if(method === "toggle") {
      expect(items[0].querySelector("b")).toBe(bold)
      expect(items[0].querySelector("my-widget")).toBe(widget)
    }
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.doc.undo()
    await Promise.resolve()
    expect(document.querySelectorAll("body > p")).toHaveLength(2)
    editor.doc.redo()
    await Promise.resolve()
    expect(document.querySelectorAll("ul > li > p")).toHaveLength(0)
    expect(cleanHTML()).not.toContain("◆")
  })

  it.each(["ul", "ol"] as const)("keeps Backspace inside a converted %s item after its paragraph becomes empty", type => {
    document.body.innerHTML = "<p>One</p><p>Two</p><p>Three</p>"
    $.selectRange(document.body, 0, document.body, 3)
    editor.features.list.toggleList(type)
    const items = Array.from(document.querySelectorAll("li"))
    const text = items[2].firstChild!
    $.selectRange(text, 0, text, text.textContent!.length)
    keydown("Backspace")
    expect(items[2].childNodes).toHaveLength(0)
    expect($.anchor).toBe(items[2])
    expect($.anchorOffset).toBe(0)
    keydown("Backspace")
    expect(cleanHTML()).toBe(`<${type}><li>One</li><li>Two</li></${type}>`)
    expect($.anchor).toBe(items[1])
    expect($.anchorOffset).toBe(items[1].childNodes.length)
  })

  it("keeps the former paragraph offset beside an out-of-flow widget", () => {
    document.body.innerHTML = '<ul><li><test-widget style="position: absolute"></test-widget><p></p></li></ul>'
    const item = document.querySelector("li")!
    const widget = item.firstElementChild!
    $.move(item.querySelector("p")!)

    keydown("Backspace")

    expect(item.firstElementChild).toBe(widget)
    expect(widget.isConnected).toBe(true)
    expect(item.childNodes).toHaveLength(1)
    expect($.anchor).toBe(item)
    expect($.anchorOffset).toBe(1)
  })

  it("shares empty paragraph and bullet deletion and supports undo and redo", async () => {
    document.body.innerHTML = '<ul><!--keep--><li><p>One</p></li><li><p></p></li></ul>'
    $.move(document.querySelectorAll("p")[1])
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    // These two edits form one tested undo operation regardless of machine load.
    const end = editor.doc.beginUndoGroup()
    try {
      keydown("Backspace")
      keydown("Backspace")
    }
    finally { end() }
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    expect(cleanHTML()).toBe('<ul><!--keep--><li><p>One</p></li></ul>')
    expect(editor.doc.body.toString()).toContain('<li><p>One</p></li></ul>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ul><!--keep--><li><p>One</p></li><li><p></p></li></ul>')
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ul><!--keep--><li><p>One</p></li></ul>')
  })

  it("switches the active list type without losing item content", () => {
    document.body.innerHTML = "<ul><li><p>A</p></li></ul>"
    const text = document.querySelector("p")!.firstChild!
    $.move(text, 1)

    editor.features.list.toggleList("ol")

    expect(cleanHTML()).toBe("<ol><li><p>A</p></li></ol>")
    expect(editor.features.list.getState().type).toBe("ol")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
  })

  it("sustains an empty-item caret while switching to a description list", () => {
    document.body.innerHTML = "<ul><li></li></ul>"
    const oldItem = document.querySelector("li")!
    $.move(oldItem)

    editor.features.list.toggleList("dl")

    const term = document.querySelector("dt")!
    expect(cleanHTML()).toBe("<dl><dt></dt></dl>")
    expect($.anchor).toBe(term)
    expect($.anchorOffset).toBe(0)
  })

  it("sustains a cross-item text selection while switching list type", () => {
    document.body.innerHTML = "<ul><li>Alpha</li><li>Beta</li></ul>"
    const [alpha, beta] = Array.from(document.querySelectorAll("li"), item => item.firstChild!)
    $.selectRange(alpha, 2, beta, 3)

    editor.features.list.toggleList("ol")

    expect(cleanHTML()).toBe("<ol><li>Alpha</li><li>Beta</li></ol>")
    expect($.anchor).toBe(alpha)
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(beta)
    expect($.focusOffset).toBe(3)
  })

  it("sustains the virtual position while switching an empty list type", () => {
    selectItemlessList()

    editor.features.list.toggleList("ol")

    const list = document.querySelector("ol")!
    expect(cleanHTML()).toBe("<ol></ol>")
    expect($.anchor).toBe(list)
    expect($.anchorOffset).toBe(0)
    expect(editor.features.list.isVirtualSelection).toBe(true)
  })

  it("toggles only the active item out of a list", () => {
    document.body.innerHTML = "<ul><li><p>A</p></li><li><p>B</p></li></ul>"
    $.move(document.querySelector("p")!.firstChild!, 1)

    editor.features.list.toggleList("ul")

    expect(cleanHTML()).toBe("<p>A</p><ul><li><p>B</p></li></ul>")
  })

  it("authors list marker configuration as an inline style", () => {
    document.body.innerHTML = "<ol><li>A</li></ol>"
    $.move(document.querySelector("li")!.firstChild!, 1)

    editor.features.list.setListStyle("ol", "upper-roman")

    expect(cleanHTML()).toBe('<ol style="list-style-type: upper-roman;"><li>A</li></ol>')
    expect(editor.features.list.getState()).toEqual({
      type: "ol",
      style: "upper-roman",
      ordered: {start: "", reversed: false, numbering: "", itemValue: ""},
    })
  })

  it.each(["items", "element", "text"] as const)("converts a fully selected list using the style menu (%s)", selection => {
    document.body.innerHTML = '<ul id="list"><li>One</li><li>Two</li><li>Three</li></ul>'
    const list = document.querySelector("ul")!
    const items = Array.from(list.children)
    if(selection === "items") $.selectRange(list, 0, list, list.childNodes.length)
    else if(selection === "element") $.selectElement(list)
    else $.selectRange(items[0].firstChild!, 0, items[2].firstChild!, 5)

    editor.features.list.setListStyle("ol", "decimal")

    expect(document.querySelector("ol")?.innerHTML).toBe("<li>One</li><li>Two</li><li>Three</li>")
    expect(document.querySelector("ol")?.style.listStyleType).toBe("decimal")
    expect(Array.from(document.querySelector("ol")!.children)).toEqual(items)
  })

  it("switches from a changed bullet style to enumeration", () => {
    document.body.innerHTML = "<ul><li>One</li><li>Two</li><li>Three</li></ul>"
    const text = document.querySelector("li")!.firstChild!
    $.move(text, 2)
    editor.features.list.setListStyle("ul", "square")
    editor.features.list.setListStyle("ol", "decimal")
    expect(cleanHTML()).toBe('<ol style="list-style-type: decimal;"><li>One</li><li>Two</li><li>Three</li></ol>')
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(2)
  })

  it.each(["items", "element", "text", "caret"] as const)("converts an existing list through the Enumeration insertion action (%s)", selection => {
    document.body.innerHTML = '<ul id="list" style="list-style-type: square; color: red"><!--keep--><li>One</li><li>Two<my-widget></my-widget></li><li>Three</li></ul>'
    const list = document.querySelector("ul")!
    list.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:title", "authored")
    const children = Array.from(list.childNodes)
    const items = list.querySelectorAll("li")
    const firstText = items[0].firstChild!, lastText = items[2].firstChild!
    if(selection === "items") $.selectRange(list, 0, list, list.childNodes.length)
    else if(selection === "element") $.selectElement(list)
    else if(selection === "text") $.selectRange(items[0].firstChild!, 0, items[2].firstChild!, 5)
    else $.move(items[0].firstChild!, 2)
    editor.doc.syncFromDOM()
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})
    const ordered = document.querySelector("ol")!
    expect(ordered).not.toBeNull()
    expect(Array.from(ordered.childNodes)).toEqual(children)
    expect(ordered.id).toBe("list")
    expect(ordered.getAttributeNS("http://www.w3.org/1999/xlink", "title")).toBe("authored")
    expect(ordered.style.color).toBe("red")
    expect(ordered.style.listStyleType).toBe("decimal")
    expect(ordered.style.listStyleImage).toBe("none")
    if(selection === "text") {
      expect($.anchor).toBe(firstText)
      expect($.focus).toBe(lastText)
      expect($.anchorOffset).toBe(0)
      expect($.focusOffset).toBe(5)
    }
    else if(selection === "caret") {
      expect($.anchor).toBe(firstText)
      expect($.anchorOffset).toBe(2)
    }
    else if(selection === "element") expect($.selectedElement).toBe(ordered)
    else {
      expect($.anchor).toBe(ordered)
      expect($.focus).toBe(ordered)
      expect($.anchorOffset).toBe(0)
      expect($.focusOffset).toBe(children.length)
    }
    expect(cleanHTML()).not.toContain("◆")
  })

  it.each(["forward", "backward", "parent", "style menu"] as const)("converts a list selected through its trailing empty paragraph (%s)", mode => {
    document.body.innerHTML = '<ul id="list" style="list-style-type: circle"><li>etzw</li><li>eerte</li><li>eet</li></ul>\n<p><br></p><p>Keep</p>'
    const list = document.querySelector("ul")!, [empty, next] = document.querySelectorAll("p")
    const items = Array.from(list.children), start = items[0].firstChild!
    if(mode === "parent") $.selectRange(document.body, 0, document.body, 3)
    else if(mode === "forward") $.selectRange(start, 0, empty, 0)
    else $.selectRange(empty, 0, start, 0)

    if(mode === "style menu") editor.features.list.setListStyle("ol", "decimal")
    else editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})

    const ordered = document.querySelector("ol")!
    expect(ordered?.id).toBe("list")
    expect(ordered.style.listStyleType).toBe("decimal")
    expect(Array.from(ordered.children)).toEqual(items)
    expect(empty.isConnected).toBe(false)
    expect(document.body.lastElementChild).toBe(next)
    if(mode === "backward" || mode === "style menu") {
      expect($.anchor).toBe(ordered)
      expect($.anchorOffset).toBe(3)
      expect($.focus).toBe(start)
    }
  })

  it("leaves an unselected empty paragraph after the list", () => {
    document.body.innerHTML = '<ul><li>One</li><li>Two</li></ul><p><br></p>'
    const list = document.querySelector("ul")!, paragraph = document.querySelector("p")!
    const items = Array.from(list.children)
    $.selectRange(items[0].firstChild!, 0, document.body, 1)

    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})

    expect(Array.from(document.querySelector("ol")!.children)).toEqual(items)
    expect(document.body.lastElementChild).toBe(paragraph)
  })

  it("shares and undoes Enumeration insertion on an existing list", async () => {
    const before = '<ul style="list-style-type: square"><li>One</li><li>Two</li></ul><p></p>'
    document.body.innerHTML = before
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const list = document.querySelector("ul")!
    $.selectRange(list, 0, document.querySelector("p")!, 0)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).toContain('<ol style="list-style-type: decimal; list-style-image: none;"><li>One</li><li>Two</li></ol>')
    expect(editor.doc.body.toString()).not.toContain("<p")
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(before)
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ol style="list-style-type: decimal; list-style-image: none;"><li>One</li><li>Two</li></ol>')
  })

  it("resets an existing enumeration and an image bullet to decimal markers", () => {
    document.body.innerHTML = '<ol style="list-style-type: upper-roman; list-style-image: url(marker.png); color: red"><li>One</li><li>Two</li></ol>'
    const list = document.querySelector("ol")!
    $.move(list.querySelector("li")!.firstChild!, 1)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ol"})
    expect(document.querySelector("ol")).toBe(list)
    expect(list.style.listStyleType).toBe("decimal")
    expect(list.style.listStyleImage).toBe("none")
    expect(list.style.color).toBe("red")
  })

  it("shows the chosen numbered style instead of an existing image bullet", () => {
    document.body.innerHTML = '<ul style="list-style-image: url(marker.png)"><li>One</li></ul>'
    $.move(document.querySelector("li")!.firstChild!, 1)
    editor.features.list.setListStyle("ol", "decimal")
    const list = document.querySelector("ol")!
    expect(list.style.listStyleType).toBe("decimal")
    expect(list.style.listStyleImage).toBe("none")
  })

  it("converts an ordered list to a bulleted list without rebuilding items", () => {
    document.body.innerHTML = '<ol><li>One</li><li>Two</li></ol>'
    const list = document.querySelector("ol")!
    const items = Array.from(list.children)
    $.move(items[0].firstChild!, 1)
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "ul"})
    expect(Array.from(document.querySelector("ul")!.children)).toEqual(items)
    expect($.anchor).toBe(items[0].firstChild)
    expect($.anchorOffset).toBe(1)
  })

  it("edits native ordered-list and direct item numbering without normalizing the list", () => {
    document.body.innerHTML = '<ol data-origin="remote"><li>A</li><li><span>B</span></li><blockquote>preserve</blockquote></ol>'
    const text = document.querySelector("span")!.firstChild!
    $.move(text, 1)

    editor.features.list.setOrderedListAttribute("start", "4")
    editor.features.list.setOrderedListAttribute("reversed", "")
    editor.features.list.setOrderedListAttribute("type", "I")
    editor.features.list.setOrderedListItemValue("9")

    expect(cleanHTML()).toBe('<ol data-origin="remote" start="4" reversed="" type="I"><li>A</li><li value="9"><span>B</span></li><blockquote>preserve</blockquote></ol>')
    expect(editor.features.list.getState()).toEqual({
      type: "ol",
      style: "",
      ordered: {start: "4", reversed: true, numbering: "I", itemValue: "9"},
    })

    editor.features.list.setOrderedListAttribute("start", null)
    editor.features.list.setOrderedListAttribute("reversed", null)
    editor.features.list.setOrderedListAttribute("type", null)
    editor.features.list.setOrderedListItemValue(null)

    expect(cleanHTML()).toBe('<ol data-origin="remote"><li>A</li><li><span>B</span></li><blockquote>preserve</blockquote></ol>')
  })

  it("does not expose or change an outer item override from a nested ordered list", () => {
    document.body.innerHTML = '<ol><li value="8">Outer<ol start="2"><li>Inner</li></ol></li></ol>'
    $.move(document.querySelector("ol ol li")!.firstChild!, 2)

    expect(editor.features.list.getState().ordered).toEqual({
      start: "2", reversed: false, numbering: "", itemValue: "",
    })
    editor.features.list.setOrderedListItemValue("3")

    expect(cleanHTML()).toBe('<ol><li value="8">Outer<ol start="2"><li value="3">Inner</li></ol></li></ol>')
  })

  it("alternates description terms and descriptions as virtual items materialize", () => {
    editor.features.list.toggleList("dl")
    document.body.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertText", data: "Term", bubbles: true, cancelable: true,
    }))
    keydown("Enter")
    const description = document.querySelector("dd")!
    expect($.anchor).toBe(description)
    const meaning = document.createTextNode("Meaning")
    description.append(meaning)
    $.move(meaning, meaning.length)
    document.dispatchEvent(new InputEvent("input", {
      inputType: "insertText", data: "Meaning", bubbles: true,
    }))

    expect(cleanHTML()).toBe("<dl><dt>Term</dt><dd>Meaning</dd></dl>")
    expect(editor.schema.isContentValid(document.querySelector("dl")!)).toBe(true)
  })

  it("previews a description-list insertion as a Term and Description pair", () => {
    editor.features.list.toggleList("dl")

    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.querySelector(".◆virtual-list-placeholder")?.textContent).toBe("Term")
    expect(marker.querySelector(".◆virtual-list-placeholder-secondary")?.textContent).toBe("Description")
    expect(marker.querySelector(".◆virtual-list-caret")).not.toBeNull()
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
  })

  it("keeps a real empty description placeholder after a term is entered", () => {
    editor.features.list.toggleList("dl")
    document.body.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "insertText", data: "Term", bubbles: true, cancelable: true,
    }))

    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    const description = document.querySelector("dd")!
    expect(cleanHTML()).toBe("<dl><dt>Term</dt><dd></dd></dl>")
    expect(description.matches(":empty")).toBe(true)
    expect(marker.getAttribute("part")).toContain("virtual-list-item-hidden")
  })

  it("creates a real empty Term and Description pair after a completed pair", () => {
    document.body.innerHTML = "<dl><dt>Term</dt><dd>Meaning</dd></dl>"
    const description = document.querySelector("dd")!
    $.move(description.firstChild!, -1)

    keydown("Enter")

    const items = Array.from(document.querySelectorAll("dt, dd"))
    expect(cleanHTML()).toBe("<dl><dt>Term</dt><dd>Meaning</dd><dt></dt><dd></dd></dl>")
    expect($.anchor).toBe(items[2])
    expect(items[2].matches(":empty")).toBe(true)
    expect(items[3].matches(":empty")).toBe(true)
  })

  it("restores term and description placeholders when either authored item becomes empty", async () => {
    document.body.innerHTML = "<dl><dt>Term</dt><dd>Description</dd></dl>"
    const term = document.querySelector("dt")!
    const description = document.querySelector("dd")!
    term.replaceChildren()
    $.move(term)
    document.dispatchEvent(new InputEvent("input", {
      inputType: "deleteContentBackward", bubbles: true,
    }))
    await Promise.resolve()

    expect(term.matches(":empty")).toBe(true)
    expect(description.textContent).toBe("Description")
    expect($.anchor).toBe(term)

    description.replaceChildren()
    $.move(description)
    document.dispatchEvent(new InputEvent("input", {
      inputType: "deleteContentBackward", bubbles: true,
    }))
    await Promise.resolve()
    expect(description.matches(":empty")).toBe(true)
    expect(term.matches(":empty")).toBe(true)
  })

  it("wraps selected blocks into description term/description pairs", () => {
    document.body.innerHTML = "<p>One</p><p>First</p><p>Two</p><p>Second</p>"
    $.selectRange(document.body, 0, document.body, 4)

    editor.features.list.toggleList("dl")

    expect(cleanHTML()).toBe("<dl><dt>One</dt><dd>First</dd><dt>Two</dt><dd>Second</dd></dl>")
  })

  it("inserts Details with a real editable summary and no UI nodes in the main DOM", () => {
    editor.features.list.insertDetails()

    expect(cleanHTML()).toBe("<details><summary></summary><p></p></details>")
    expect($.anchor).toBe(document.querySelector("summary"))
    expect(document.body.querySelector(".◆editor-only")).toBeNull()
  })

  it("restores a paragraph when the last Details body node is deleted", () => {
    document.body.innerHTML = '<details><summary>Title</summary><p>Body</p></details>'
    editor.doc.syncFromDOM()
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    details.querySelector("p")!.remove()
    editor.doc.syncFromDOM()

    expect(cleanHTML()).toBe('<details><summary>Title</summary><p></p></details>')
    expect(details.firstElementChild).toBe(summary)
    expect(details.querySelectorAll(":scope > p")).toHaveLength(1)
  })

  it("undoes and redoes deletion of the last Details body node", async () => {
    document.body.innerHTML = '<details><summary>Title</summary><p>Body</p></details>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    document.querySelector("details > p")!.remove()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(cleanHTML()).toBe('<details><summary>Title</summary><p></p></details>')

    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<details><summary>Title</summary><p>Body</p></details>')
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<details><summary>Title</summary><p></p></details>')
  })

  it("repairs a remotely emptied Details body while preserving its summary and comments", async () => {
    document.body.innerHTML = '<details><summary title="keep">Title</summary><!--keep--><p>Body</p></details>'
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const details = sharedDOMBody(remote).get(0) as Y.XmlElement
      remote.transact(() => details.delete(details.length - 1, 1))
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
      editor.doc.syncFromDOM()
      expect(cleanHTML()).toBe('<details><summary title="keep">Title</summary><!--keep--><p></p></details>')
      expect(editor.doc.body.toString()).toContain('<summary title="keep">Title</summary>')
      expect(editor.doc.body.toString()).toContain('<p></p></details>')
    }
    finally { remote.destroy() }
  })

  it("preserves other Details content and adds a paragraph only to an empty body", () => {
    document.body.innerHTML = '<details><summary>Title</summary><test-widget></test-widget></details><details><summary>Text</summary>Body</details><details><!--keep--></details>'
    editor.doc.syncFromDOM()
    expect(cleanHTML()).toBe('<details><summary>Title</summary><test-widget></test-widget></details><details><summary>Text</summary>Body</details><details><!--keep--><p></p></details>')
  })

  it("does not restore a direct paragraph while other Details content remains", () => {
    document.body.innerHTML = '<details><summary>Title</summary><test-widget></test-widget><p>Body</p></details>'
    editor.doc.syncFromDOM()
    document.querySelector("details > p")!.remove()
    editor.doc.syncFromDOM()
    expect(cleanHTML()).toBe('<details><summary>Title</summary><test-widget></test-widget></details>')
  })

  it("places selected inline content below the summary and opens Details", () => {
    document.body.innerHTML = "<p>before <b>selected</b> after</p>"
    $.selectElement(document.querySelector("b")!)

    editor.features.list.actions.insertDetails({type: "insertDetails"})

    expect(cleanHTML()).toBe('<p>before </p><details open=""><summary></summary><b>selected</b></details><p> after</p>')
    expect($.anchor).toBe(document.querySelector("summary"))
  })

  it("keeps comments, attributes and atomic widgets in selected Details content", () => {
    const content = '<p title="keep">One <em>two</em></p><!--keep--><test-widget title="widget"><span>Body</span></test-widget>'
    document.body.innerHTML = content + '<p>Outside</p>'
    const outside = document.body.lastElementChild
    $.selectRange(document.body, 0, document.body, 3)

    editor.features.list.insertDetails()

    expect(cleanHTML()).toBe(`<details open=""><summary></summary>${content}</details><p>Outside</p>`)
    expect(document.body.lastElementChild).toBe(outside)
    expect(document.body.querySelector(".◆editor-only")).toBeNull()
  })

  it("shares wrapping a text selection in open Details and supports undo and redo", async () => {
    document.body.innerHTML = "<p>before selected after</p>"
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 7, text, 15)

    editor.features.list.insertDetails()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    const inserted = '<p>before </p><details open=""><summary></summary>selected</details><p> after</p>'
    expect(cleanHTML()).toBe(inserted)
    expect(editor.doc.body.toString()).toContain('<details open=""><summary></summary>selected</details>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe("<p>before selected after</p>")
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(inserted)
  })

  it("starts typing in a newly inserted summary without a preceding browser input event", () => {
    editor.features.list.insertDetails()
    const summary = document.querySelector("summary")!
    expect($.anchorOffset).toBe(0)

    expect(keydown("H").defaultPrevented).toBe(true)

    expect(cleanHTML()).toBe("<details><summary>H</summary><p></p></details>")
    expect($.anchor).toBe(summary.firstChild)
    expect($.anchorOffset).toBe(1)
    expect($.isTextSelection).toBe(true)
    expect(keydown("i").defaultPrevented).toBe(false)
  })

  it.each(["backward", "forward"] as const)("keeps an empty summary during %s deletion", direction => {
    editor.features.list.insertDetails()
    const summary = document.querySelector("summary")!

    editor.features.manipulation.delete(direction)

    expect(document.querySelector("summary")).toBe(summary)
    expect(cleanHTML()).toBe("<details><summary></summary><p></p></details>")
    expect($.anchor).toBe(summary)
  })

  it.each(["backward", "forward"] as const)("does not merge across the %s edge of summary", direction => {
    document.body.innerHTML = '<details open><summary>Title</summary><p>Body</p></details>'
    const summary = document.querySelector("summary")!
    $.move(summary.firstChild!, direction === "backward" ? 0 : 5)

    editor.features.manipulation.delete(direction)

    expect(cleanHTML()).toBe('<details open=""><summary>Title</summary><p>Body</p></details>')
    expect(document.querySelector("summary")).toBe(summary)
  })

  it("joins the first body paragraph backwards into the summary", () => {
    document.body.innerHTML = '<details open><summary></summary><p>Body</p></details>'
    $.move(document.querySelector("p")!.firstChild!, 0)

    editor.features.manipulation.delete("backward")

    expect(cleanHTML()).toBe('<details open=""><summary>Body</summary><p></p></details>')
    expect($.anchor).toBe(document.querySelector("summary"))
    expect($.anchorOffset).toBe(0)
  })

  it("allows summary text deletion through beforeinput without deleting its element", () => {
    document.body.innerHTML = '<details><summary title="keep">Title</summary><p>Body</p></details>'
    const summary = document.querySelector("summary")!
    $.selectRange(summary.firstChild!, 0, summary.firstChild!, 5)
    const event = new InputEvent("beforeinput", {inputType: "deleteContentBackward", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("summary")).toBe(summary)
    expect(cleanHTML()).toBe('<details><summary title="keep"></summary><p>Body</p></details>')
  })

  it("repairs missing summaries at local editing boundaries without touching widget internals", async () => {
    document.body.innerHTML = '<details><p>Body</p><!--keep--></details><test-widget><details><p>Owned</p></details></test-widget>'
    await new Promise<void>(resolve => setTimeout(resolve))

    expect(cleanHTML()).toBe('<details><p>Body</p><!--keep--></details><test-widget><details><p>Owned</p></details></test-widget>')
    editor.normalizeSurroundingElements(document.querySelector("details")!)

    expect(cleanHTML()).toBe('<details><summary></summary><p>Body</p><!--keep--></details><test-widget><details><p>Owned</p></details></test-widget>')
    document.querySelector("summary")!.remove()
    await new Promise<void>(resolve => setTimeout(resolve))
    expect(document.querySelector("summary")).toBeNull()
    editor.normalizeSurroundingElements(document.querySelector("details")!)
    expect(document.querySelector("details")!.firstElementChild!.localName).toBe("summary")
  })

  it("clears a native range spanning summary without removing its element or attributes", () => {
    document.body.innerHTML = '<details><summary title="keep">Title</summary><p>Body</p></details>'
    const summary = document.querySelector("summary")!
    const details = summary.parentNode!
    $.selectRange(details, 0, details, 1)

    editor.features.manipulation.delete()

    expect(document.querySelector("summary")).toBe(summary)
    expect(cleanHTML()).toBe('<details><summary title="keep"></summary><p>Body</p></details>')
  })

  it("preserves a collaborative summary removal without authoring another summary", async () => {
    document.body.innerHTML = '<details><summary>Title</summary><p>Body</p></details>'
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const details = sharedDOMBody(remote).get(0) as Y.XmlElement
      remote.transact(() => details.delete(0, 1))
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
      await new Promise<void>(resolve => setTimeout(resolve))
      editor.doc.syncFromDOM()

      expect(cleanHTML()).toBe('<details><p>Body</p></details>')
      expect(editor.doc.body.toString()).not.toContain('<summary')
    }
    finally { remote.destroy() }
  })

  it("preserves authored summary placement after a direct insertion or move", async () => {
    document.body.innerHTML = '<details><summary title="keep">Title</summary><p>Body</p><!--keep--></details>'
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    const paragraph = document.createElement("p")
    paragraph.textContent = "Inserted"
    details.prepend(paragraph)
    await new Promise<void>(resolve => setTimeout(resolve))
    expect(details.firstElementChild).toBe(paragraph)
    details.append(summary)
    await new Promise<void>(resolve => setTimeout(resolve))
    expect(details.lastElementChild).toBe(summary)
    expect(cleanHTML()).toBe('<details><p>Inserted</p><p>Body</p><!--keep--><summary title="keep">Title</summary></details>')
  })

  it("inserts block content below summary when the native caret is before it", () => {
    document.body.innerHTML = '<details open><summary>Title</summary><p>Body</p></details>'
    const details = document.querySelector("details")!
    document.getSelection()!.setPosition(details, 0)

    editor.features.manipulation.insertHTML("<p>Inserted</p>")

    expect(details.firstElementChild!.localName).toBe("summary")
    expect(details.querySelectorAll(":scope > summary")).toHaveLength(1)
    expect(details.textContent).toContain("Inserted")
  })

  it("applies stored formatting to the first summary character", () => {
    editor.features.list.insertDetails()
    editor.features.mark.toggleMark("b")

    keydown("H")

    expect(cleanHTML()).toBe("<details><summary><b>H</b></summary><p></p></details>")
    expect($.anchorOffset).toBe(1)
  })

  it("shares the first summary character and supports undo and redo without editor artifacts", async () => {
    editor.features.list.insertDetails()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    keydown("H")
    editor.features.selection.processSelection()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    expect(editor.doc.body.toString()).toContain("<details><summary>H</summary><p></p></details>")
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe("<details><summary></summary><p></p></details>")
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe("<details><summary>H</summary><p></p></details>")
  })

  it.each([
    {isComposing: true}, {metaKey: true}, {ctrlKey: true},
  ])("leaves composition and shortcuts native in an empty summary: %j", init => {
    editor.features.list.insertDetails()

    expect(keydown("h", init).defaultPrevented).toBe(false)
    expect(cleanHTML()).toBe("<details><summary></summary><p></p></details>")
  })

  it("respects cancellation of the initial summary input", () => {
    editor.features.list.insertDetails()
    const summary = document.querySelector("summary")!
    const input = vi.fn()
    summary.addEventListener("beforeinput", event => event.preventDefault(), {once: true})
    summary.addEventListener("input", input)

    keydown("H")

    expect(summary.childNodes).toHaveLength(0)
    expect(input).not.toHaveBeenCalled()
  })

  it("does not insert at a selection changed by an input listener", () => {
    editor.features.list.insertDetails()
    const summary = document.querySelector("summary")!
    const paragraph = document.createElement("p")
    document.body.append(paragraph)
    summary.addEventListener("beforeinput", () => {
      summary.parentElement!.remove()
      $.move(paragraph)
    }, {once: true})

    keydown("H")

    expect(cleanHTML()).toBe("<p></p>")
    expect($.anchor).toBe(paragraph)
  })

  it("does not bootstrap summary text inside an atomic widget", () => {
    document.body.innerHTML = "<test-widget><details><summary></summary></details></test-widget>"
    $.move(document.querySelector("summary")!)

    expect(keydown("H").defaultPrevented).toBe(false)
    expect(document.querySelector("summary")!.childNodes).toHaveLength(0)
  })

  it("opens Details when selection enters content but not when it enters Summary", async () => {
    document.body.innerHTML = "<details><summary>Heading</summary><p>Body</p></details>"
    const details = document.querySelector("details")!
    const summary = document.querySelector("summary")!
    const paragraph = document.querySelector("p")!

    $.move(summary.firstChild!, 2)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()
    expect(details.open).toBe(false)

    $.move(paragraph.firstChild!, 2)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()
    expect(details.open).toBe(true)
  })

  it("only toggles Details over the summary chevron", () => {
    document.body.innerHTML = "<details><summary>Heading</summary></details>"
    const summary = document.querySelector("summary")!
    Object.defineProperty(summary, "getBoundingClientRect", {
      value: () => ({left: 20, right: 220, top: 20, bottom: 40, width: 200, height: 20, x: 20, y: 20, toJSON() { return {} }}),
    })

    const textClick = new MouseEvent("click", {clientX: 120, clientY: 30, bubbles: true, cancelable: true})
    summary.dispatchEvent(textClick)
    const firstCharacterClick = new MouseEvent("click", {clientX: 41, clientY: 30, bubbles: true, cancelable: true})
    summary.dispatchEvent(firstCharacterClick)
    const chevronClick = new MouseEvent("click", {clientX: 25, clientY: 30, bubbles: true, cancelable: true})
    summary.dispatchEvent(chevronClick)

    expect(textClick.defaultPrevented).toBe(true)
    expect(firstCharacterClick.defaultPrevented).toBe(true)
    expect(chevronClick.defaultPrevented).toBe(true)
    expect(document.querySelector("details")!.open).toBe(true)
  })

  it.each(["left", "right"])("uses the current %s-floated theme chevron, including summary padding", side => {
    document.body.innerHTML = '<details><summary style="padding: 10px; border: 2px solid; font-size: 16px"><b>Heading</b></summary></details>'
    const summary = document.querySelector("summary")!
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 40))
    const computedStyle = window.getComputedStyle.bind(window)
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      if(element === summary && pseudo === "::after") {
        return {display: "block", backgroundImage: 'url("chevron.svg")', cssFloat: side, width: "16px"} as CSSStyleDeclaration
      }
      return computedStyle(element, pseudo)
    })
    try {
      const clickAt = (clientX: number, target: Element = summary) => {
        const event = new MouseEvent("click", {clientX, clientY: 35, bubbles: true, cancelable: true})
        const wasOpen = summary.parentElement!.hasAttribute("open")
        target.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        return summary.parentElement!.hasAttribute("open") === wasOpen
      }
      expect(clickAt(side === "right" ? 200 : 40)).toBe(false)
      expect(clickAt(side === "right" ? 40 : 200)).toBe(true)
      expect(clickAt(120, summary.querySelector("b")!)).toBe(true)
      expect(clickAt(side === "right" ? 215 : 25)).toBe(true)
      // Removing the icon (e.g. a theme change) restores native marker geometry.
      styles.mockImplementation((element, pseudo) => computedStyle(element, pseudo))
      expect(clickAt(40)).toBe(false)
      expect(clickAt(200)).toBe(true)
    }
    finally {
      styles.mockRestore()
    }
  })

  it.each(["ltr", "rtl"])("limits the %s positioned chevron's hit area to its own row", direction => {
    document.body.innerHTML = `<details><summary style="direction: ${direction}; border: 2px solid; padding: 8px 28px">A heading that wraps onto several lines</summary><p>Body</p></details>`
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 76))
    const computedStyle = window.getComputedStyle.bind(window)
    const styles = vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudo) => {
      if(element === summary && pseudo === "::after") {
        return {display: "block", backgroundImage: 'url("chevron.svg")', position: "absolute",
          top: "8px", left: "4px", right: "4px", width: "16px", height: "16px"} as CSSStyleDeclaration
      }
      return computedStyle(element, pseudo)
    })
    try {
      const markerX = direction === "ltr" ? 206 : 34
      const clickAt = (clientX: number, clientY: number) => summary.dispatchEvent(new MouseEvent("click", {
        clientX, clientY, detail: 1, bubbles: true, cancelable: true,
      }))
      clickAt(markerX, 66)
      clickAt(120, 38)
      expect(details.open).toBe(false)
      clickAt(markerX, 38)
      expect(details.open).toBe(true)
      clickAt(markerX, 38)
      expect(details.open).toBe(false)
    }
    finally { styles.mockRestore() }
  })

  it("hit-tests the native summary marker in the rotated disclosure's coordinates", () => {
    document.body.innerHTML = '<details style="rotate:90deg"><summary style="width:160px;height:24px">Heading</summary><p>Body</p></details>'
    const details = document.querySelector("details")!, summary = details.querySelector("summary")!
    const rect = vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 120, 24, 160))
    try {
      const clickAt = (clientX: number, clientY: number) => summary.dispatchEvent(new MouseEvent("click", {
        clientX, clientY, detail: 1, bubbles: true, cancelable: true,
      }))
      clickAt(94, 190)
      expect(details.open).toBe(false)
      clickAt(94, 128)
      expect(details.open).toBe(true)
      clickAt(94, 128)
      expect(details.open).toBe(false)
    }
    finally { rect.mockRestore() }
  })

  it("keeps RTL marker activation and non-pointer activation available", () => {
    document.body.innerHTML = '<details><summary style="direction: rtl; padding: 10px">Heading</summary></details>'
    const summary = document.querySelector("summary")!
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 40))
    const markerClick = new MouseEvent("click", {clientX: 205, clientY: 30, bubbles: true, cancelable: true})
    const textClick = new MouseEvent("click", {clientX: 120, clientY: 30, bubbles: true, cancelable: true})
    const activation = new MouseEvent("click", {bubbles: true, cancelable: true})
    summary.dispatchEvent(markerClick)
    expect(document.querySelector("details")!.open).toBe(true)
    summary.dispatchEvent(textClick)
    expect(document.querySelector("details")!.open).toBe(true)
    summary.dispatchEvent(activation)
    expect(document.querySelector("details")!.open).toBe(false)
    expect(markerClick.defaultPrevented).toBe(true)
    expect(textClick.defaultPrevented).toBe(true)
    expect(activation.defaultPrevented).toBe(true)
  })

  it("prevents chevron pointerdown from selecting text and opens at the body start", () => {
    document.body.innerHTML = '<p>Keep this selection</p><details><summary>Heading</summary><p>Body</p></details>'
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 2, text, 7)
    const summary = document.querySelector("summary")!
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 40))
    const down = new PointerEvent("pointerdown", {clientX: 25, clientY: 30, button: 0, bubbles: true, cancelable: true})
    summary.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    summary.dispatchEvent(new MouseEvent("click", {clientX: 25, clientY: 30, detail: 2, bubbles: true, cancelable: true}))
    expect($.anchor).toBe(document.querySelector("details > p"))
    expect($.anchorOffset).toBe(0)
    expect($.isTextSelection).toBe(true)
    expect(document.querySelector("details")!.open).toBe(true)
  })

  it("does not treat clicks above or below the summary as chevron interactions", () => {
    document.body.innerHTML = '<details><summary>Heading</summary></details>'
    const summary = document.querySelector("summary")!
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 40))
    for(const clientY of [10, 70]) {
      const event = new MouseEvent("click", {clientX: 25, clientY, bubbles: true, cancelable: true})
      summary.dispatchEvent(event)
      expect(editor.features.list.isDetailsToggleInteraction(event)).toBe(false)
      expect(document.querySelector("details")!.open).toBe(false)
    }
  })

  it.each(["", "\n  <!-- keep -->\n"])("opens a summary-only disclosure and focuses one empty paragraph (%j)", extra => {
    document.body.innerHTML = `<details><summary>Heading</summary>${extra}</details>`
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    summary.click()
    const paragraph = details.querySelector("p")!
    expect(details.open).toBe(true)
    expect(paragraph).not.toBeNull()
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(cleanHTML()).toBe(`<details><summary>Heading</summary>${extra}<p></p></details>`)
    summary.click()
    expect(details.open).toBe(false)
    summary.click()
    expect(details.querySelectorAll("p")).toHaveLength(1)
  })

  it.each(["<p></p>", "<test-widget></test-widget>", "Bare text", "<span></span>"])("preserves existing details content: %s", content => {
    document.body.innerHTML = `<details><summary>Heading</summary>${content}</details>`
    const summary = document.querySelector("summary")!
    const existing = summary.nextSibling
    $.move(summary.firstChild!, 2)
    summary.click()
    expect(summary.nextSibling).toBe(existing)
    expect(cleanHTML()).toBe(`<details><summary>Heading</summary>${content}</details>`)
    if(content.startsWith("<test-widget")) {
      expect($.anchor).toBe(summary.parentElement)
      expect($.anchorOffset).toBe(1)
      expect($.isGapSelection).toBe(true)
    }
    else {
      expect($.anchor).toBe(existing)
      expect($.anchorOffset).toBe(0)
    }
  })

  it("opens at the first formatted text element and closes at the summary end", () => {
    document.body.innerHTML = '<p>Outside</p><details><summary><b>Title</b></summary>\n<!--keep--><p><em>Body</em></p><p>Later</p></details>'
    const summary = document.querySelector("summary")!
    const first = document.querySelector("details > p")!
    $.move(document.querySelector("p")!.firstChild!, 3)

    summary.click()

    expect($.anchor).toBe(first)
    expect($.anchorOffset).toBe(0)
    expect($.isTextSelection).toBe(true)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    summary.click()
    expect($.anchor).toBe(summary)
    expect($.anchorOffset).toBe(summary.childNodes.length)
    expect($.isTextSelection).toBe(true)
    expect(document.querySelector("details")!.open).toBe(false)
  })

  it.each(["test-widget", "img", "hr", "ul"])("opens at a gap before a first %s without entering its content", tag => {
    document.body.innerHTML = `<details><summary>Title</summary><!--keep--><${tag}></${tag}><p>Later</p></details>`
    const summary = document.querySelector("summary")!
    const first = summary.nextElementSibling!

    summary.click()

    expect($.anchor).toBe(summary.parentElement)
    expect($.anchorOffset).toBe(Array.from(summary.parentElement!.childNodes).indexOf(first))
    expect($.isGapSelection).toBe(true)
    summary.click()
    expect($.anchor).toBe(summary)
    expect($.anchorOffset).toBe(1)
    expect($.isTextSelection).toBe(true)
  })

  it("rechecks content added between chevron pointerdown and click", () => {
    document.body.innerHTML = "<details><summary>Heading</summary></details>"
    const summary = document.querySelector("summary")!
    vi.spyOn(summary, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 200, 40))
    summary.dispatchEvent(new PointerEvent("pointerdown", {clientX: 25, clientY: 30, bubbles: true, cancelable: true}))
    const widget = document.createElement("test-widget")
    summary.parentElement!.append(widget)
    summary.click()
    expect(summary.nextSibling).toBe(widget)
    expect(document.querySelectorAll("details > p")).toHaveLength(0)
  })

  it("keeps opening an empty disclosure out of the authored document", () => {
    document.body.innerHTML = '<details><summary>Heading</summary></details>'
    $.move(document.querySelector("summary")!.firstChild!, 2)
    editor.doc.syncFromDOM()
    document.querySelector("summary")!.click()
    editor.doc.syncFromDOM()
    expect(document.querySelector("details")!.open).toBe(true)
    expect(editor.doc.body.toString()).toContain('<details><summary>Heading</summary><p></p></details>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(cleanHTML()).toBe('<details><summary>Heading</summary><p></p></details>')
  })

  it("leaves widget shadow interactions inside summaries alone", () => {
    document.body.innerHTML = "<details><summary><test-widget></test-widget></summary></details>"
    const widget = document.querySelector("test-widget")!
    const root = widget.attachShadow({mode: "open"})
    root.innerHTML = "<button>Widget action</button>"
    const event = new MouseEvent("click", {clientX: 120, clientY: 30, bubbles: true, composed: true, cancelable: true})
    root.querySelector("button")!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it("lifts a trailing empty paragraph out of Details and keeps its caret", () => {
    document.body.innerHTML = "<details open><summary>Heading</summary><p>Body</p><p></p></details>"
    const details = document.querySelector("details")!
    const empty = details.querySelectorAll("p")[1]
    $.move(empty)

    expect(editor.schema.isBlock(empty)).toBe(true)
    expect(details.lastElementChild).toBe(empty)
    expect($.anchor).toBe(empty)

    const event = keydown("Enter")

    expect(event.defaultPrevented).toBe(true)
    expect(details.nextElementSibling).toBe(empty)
    expect(cleanHTML()).toBe("<details open=\"\"><summary>Heading</summary><p>Body</p></details><p></p>")
    expect($.anchor).toBe(empty)
    expect($.anchorOffset).toBe(0)
  })

  it("splits Summary content into a paragraph when Enter is before its end", () => {
    document.body.innerHTML = "<details><summary>Heading text</summary></details>"
    const text = document.querySelector("summary")!.firstChild!
    $.move(text, 7)

    expect(keydown("Enter").defaultPrevented).toBe(true)
    const details = document.querySelector("details")!
    expect(cleanHTML()).toBe("<details><summary>Heading</summary><p> text</p><p></p></details>")
    expect(details.querySelectorAll("summary")).toHaveLength(1)
    expect(details.querySelectorAll("p")).toHaveLength(2)
    expect($.anchor).toBe(details.querySelector("p")!.firstChild)
    expect($.anchorOffset).toBe(0)
  })

  it.each([false, true])("moves Enter at the Summary end to the first text in Details (open: %s)", open => {
    document.body.innerHTML = `<details${open ? " open" : ""}><summary>Heading</summary><p><b>Body</b></p></details>`
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    $.move(summary.firstChild!, -1)

    expect(keydown("Enter").defaultPrevented).toBe(true)
    expect(details.open).toBe(true)
    expect($.anchor).toBe(details.querySelector("b")!.firstChild)
    expect($.anchorOffset).toBe(0)
    expect($.isTextSelection).toBe(true)
    expect(cleanHTML()).toBe(`<details${open ? ' open=""' : ""}><summary>Heading</summary><p><b>Body</b></p></details>`)
  })

  it("places a caret in an empty first Details paragraph from the Summary end", () => {
    document.body.innerHTML = "<details><summary>Heading</summary></details>"
    const summaryText = document.querySelector("summary")!.firstChild!
    $.move(summaryText, -1)

    expect(keydown("Enter").defaultPrevented).toBe(true)
    expect(document.querySelector("details")!.open).toBe(true)
    const content = document.querySelector("details > p")!
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect($.anchor).toBe(content)
    expect($.anchorOffset).toBe(0)
    expect($.selectedElement).not.toBe(content)
    expect($.isElementSelection).toBe(false)
    expect(cleanHTML()).toBe("<details><summary>Heading</summary><p></p></details>")

    keydown("Enter")
    expect(document.querySelectorAll("details > p")).toHaveLength(2)
    expect(document.querySelector("details")!.nextElementSibling).toBeNull()
  })

  it("returns from the first Details paragraph to the Summary with Backspace", () => {
    document.body.innerHTML = "<details><summary>Heading</summary><p></p></details>"
    const summary = document.querySelector("summary")!
    const paragraph = document.querySelector("p")!
    $.move(summary.firstChild!, -1)

    keydown("Enter")
    expect($.anchor).toBe(paragraph)
    keydown("Backspace")

    expect($.anchor).toBe(summary)
    expect($.anchorOffset).toBe(1)
    expect(paragraph.isConnected).toBe(true)
    expect(cleanHTML()).toBe("<details><summary>Heading</summary><p></p></details>")
  })

  it("uses a text caret for an empty inline wrapper at the start of Details content", () => {
    document.body.innerHTML = "<details><summary>Heading</summary><p><span></span>Body</p></details>"
    $.move(document.querySelector("summary")!.firstChild!, -1)

    keydown("Enter")

    expect($.anchor).toBe(document.querySelector("span"))
    expect($.anchorOffset).toBe(0)
    expect($.isTextSelection).toBe(true)
    expect($.isElementSelection).toBe(false)
  })

  it("selects a first widget as an element from the Summary end", () => {
    document.body.innerHTML = '<details><summary>Heading</summary><test-widget></test-widget></details>'
    const summary = document.querySelector("summary")!
    $.move(summary.firstChild!, -1)

    expect(keydown("Enter").defaultPrevented).toBe(true)
    expect(document.querySelector("details")!.open).toBe(true)
    expect($.selectedElement).toBe(document.querySelector("test-widget"))
    expect(cleanHTML()).toBe('<details><summary>Heading</summary><test-widget></test-widget></details>')
  })

  it("redirects insertParagraph at the Summary end into its first content", () => {
    document.body.innerHTML = "<details><summary>Heading</summary></details>"
    const text = document.querySelector("summary")!.firstChild!
    $.move(text, -1)
    const event = new InputEvent("beforeinput", {
      inputType: "insertParagraph", bubbles: true, cancelable: true,
    })

    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(document.querySelector("details")!.open).toBe(true)
    expect(cleanHTML()).toBe("<details><summary>Heading</summary><p></p></details>")
    expect($.anchor).toBe(document.querySelector("details > p"))
    expect(document.getSelection()!.isCollapsed).toBe(true)
  })

  it("splits Summary on insertParagraph before its end", () => {
    document.body.innerHTML = '<details><summary>Heading</summary><p>Body</p></details>'
    const text = document.querySelector("summary")!.firstChild!
    $.move(text, 4)
    const event = new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})

    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe('<details><summary>Head</summary><p>ing</p><p>Body</p></details>')
  })

  it("lifts a later empty paragraph even when content follows it", () => {
    document.body.innerHTML = '<details open><summary>Title</summary><p>First</p><p></p><p>Later</p></details>'
    const details = document.querySelector("details")!
    const empty = details.querySelectorAll("p")[1]
    $.move(empty)

    expect(keydown("Enter").defaultPrevented).toBe(true)
    expect(details.nextElementSibling).toBe(empty)
    expect(cleanHTML()).toBe('<details open=""><summary>Title</summary><p>First</p><p>Later</p></details><p></p>')
    expect($.anchor).toBe(empty)
    expect($.anchorOffset).toBe(0)
  })

  it("lifts a later empty paragraph on beforeinput and supports undo and redo", async () => {
    document.body.innerHTML = '<details open><summary>Title</summary><p>First</p><p></p></details>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const empty = document.querySelectorAll("details > p")[1]
    $.move(empty)
    const event = new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})

    document.dispatchEvent(event)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(event.defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe('<details open=""><summary>Title</summary><p>First</p></details><p></p>')
    expect($.anchor).toBe(empty)

    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<details open=""><summary>Title</summary><p>First</p><p></p></details>')
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<details open=""><summary>Title</summary><p>First</p></details><p></p>')
  })

  it("splits the first empty paragraph inside Details", () => {
    document.body.innerHTML = '<details open><summary>Title</summary><p></p><p>Later</p></details>'
    const details = document.querySelector("details")!
    const first = details.querySelector("p")!
    $.move(first)

    keydown("Enter")

    expect(first.parentElement).toBe(details)
    expect(details.querySelectorAll(":scope > p")).toHaveLength(3)
    expect(details.nextElementSibling).toBeNull()
  })

  it("splits text inside a Details paragraph without splitting the Details element", () => {
    document.body.innerHTML = '<details open><summary>Title</summary><p>Before after</p></details>'
    const details = document.querySelector("details")!
    $.move(details.querySelector("p")!.firstChild!, 6)

    keydown("Enter")

    expect(cleanHTML()).toBe('<details open=""><summary>Title</summary><p>Before</p><p> after</p></details>')
    expect(details.nextElementSibling).toBeNull()
  })

  it("splits Details content inside a list item without splitting the list item", () => {
    document.body.innerHTML = '<ol><li><details open><summary>Title</summary><p>Before after</p></details></li></ol>'
    const details = document.querySelector("details")!
    $.move(details.querySelector("p")!.firstChild!, 6)

    keydown("Enter")

    expect(document.querySelectorAll("ol > li")).toHaveLength(1)
    expect(details.querySelectorAll(":scope > p")).toHaveLength(2)
    expect(cleanHTML()).toBe('<ol><li><details open=""><summary>Title</summary><p>Before</p><p> after</p></details></li></ol>')
  })
})


it("excludes positioned blocks and their text descendants from list wrapping", () => {
  document.body.innerHTML = '<p>before</p><blockquote style="position: fixed"><p>floating</p></blockquote><p>after</p>'
  const floating = document.querySelector("blockquote")!
  $.selectRange(document.body, 0, document.body, 3)
  editor.features.list.toggleList("ul")
  expect(floating.parentElement).toBe(document.body)
  expect(floating.innerHTML).toBe("<p>floating</p>")
  expect(Array.from(document.querySelectorAll("li"), node => node.textContent)).toEqual(["before", "after"])
})

it("wraps text blocks selected entirely inside a positioned editing flow", () => {
  document.body.innerHTML = '<p>before</p><blockquote style="position: fixed"><p>floating</p></blockquote><p>after</p>'
  const floating = document.querySelector("blockquote")!
  const before = document.body.firstElementChild
  const paragraph = floating.querySelector("p")!
  const after = document.body.lastElementChild
  $.selectRange(floating, 0, floating, 1)
  editor.features.list.toggleList("ul")

  expect(floating.parentElement).toBe(document.body)
  expect(floating.querySelector("ul > li")?.textContent).toBe("floating")
  expect(paragraph.isConnected).toBe(false)
  expect(before?.parentElement).toBe(document.body)
  expect(after?.parentElement).toBe(document.body)
  expect(before?.textContent).toBe("before")
  expect(after?.textContent).toBe("after")
})

it.each(["ul", "ol"] as const)("converts headings to paragraphs when wrapping in %s", type => {
  document.body.innerHTML = '<h2 id="intro" class="authored ◆old">One <b>two</b><!--keep--></h2><p>Other</p>'
  const bold = document.querySelector("b")!
  $.selectRange(document.body, 0, document.body, 2)
  editor.features.list.toggleList(type)
  const paragraph = document.querySelector(`${type} > li > p`)!
  expect(paragraph.id).toBe("intro")
  expect(paragraph.className).toBe("authored")
  expect(paragraph.querySelector("b")).toBe(bold)
  expect(document.querySelector("li h2")).toBeNull()
  expect(cleanHTML()).toContain("<!--keep-->")
})
