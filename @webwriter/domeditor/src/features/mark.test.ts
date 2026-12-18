// @vitest-environment happy-dom
import {clearPresentationState, hasPresentationState, setPresentationState} from "../presentation-state.js"
import {beforeEach, describe, expect, it, vi} from "vitest"
import {DOMEditor} from "../domeditor"
import type {XmlElement, XmlText} from "yjs"
import {excludedMarkNames, markNames, normalizeEditingContent, primaryMarkOptions, standardMarkShortcutNames} from "../marks"
import {$, cloneWithoutEditorMarkers} from "../utility"

const editor = new DOMEditor()
const feature = editor.features.mark

beforeEach(() => {
  document.body.classList.remove("ww-canvas", "ww-slides")
  document.body.innerHTML = ""
  document.getSelection()?.removeAllRanges()
  document.dispatchEvent(new Event("selectionchange"))
  vi.restoreAllMocks()
})

function setContent(html: string) {
  document.body.innerHTML = html
  return document.body.firstElementChild!
}

function selectText(node: Text, start = 0, end = node.length) {
  $.selectRange(node, start, node, end)
}

const cleanHTML = () => editor.toHTML(true)

describe.each(["canvas", "slides"])("marks on %s element selections", mode => {
  function content(html: string) {
    const first = setContent(mode === "canvas" ? html
      : `<div class="ww-slides-viewport"><section class="ww-slide">${html}</section></div>`)
    document.body.classList.add(`ww-${mode}`)
    return mode === "canvas" ? first.parentElement! : first.querySelector("section")!
  }

  it("wraps a whole text container and preserves its inline markup and selection", () => {
    const root = content('<p>Some <em>text</em><!--note-->.</p>')
    const paragraph = root.firstElementChild!
    const emphasis = paragraph.querySelector("em")
    $.selectElement(paragraph, false)

    expect(feature.getState()).toMatchObject({canMark: true, spatialSelection: expect.any(String), marks: []})
    expect(feature.actions.toggleMark({type: "toggleMark", mark: "b"})).toBe(true)
    expect(paragraph.innerHTML).toBe("<b>Some <em>text</em><!--note-->.</b>")
    expect(paragraph.querySelector("em")).toBe(emphasis)
    expect($.selectedElements).toEqual([paragraph])
    expect(feature.getState().marks).toEqual(["b"])
    expect(feature.toggleMark("b")).toBe(true)
    expect(paragraph.innerHTML).toBe("Some <em>text</em><!--note-->.")
    expect($.selectedElements).toEqual([paragraph])
  })

  it("formats disjoint selections and skips atomic and noneditable subtrees", () => {
    const root = content('<blockquote><p><b>First</b></p><p>Before <demo-atomic>Private</demo-atomic> after</p>'
      + '<p contenteditable="false">Protected</p></blockquote><p>Gap</p><ul><li>Last <i>item</i></li></ul>')
    const [first, gap, last] = [...root.children]
    const widget = first.querySelector("demo-atomic")
    $.selectElements([first, last])

    expect(feature.getState()).toMatchObject({canMark: true, marks: []})
    expect(feature.toggleMark("b")).toBe(true)
    expect(first.innerHTML).toBe('<p><b>First</b></p><p><b>Before </b><demo-atomic>Private</demo-atomic><b> after</b></p>'
      + '<p contenteditable="false">Protected</p>')
    expect(first.querySelector("demo-atomic")).toBe(widget)
    expect(last.innerHTML).toBe("<li><b>Last <i>item</i></b></li>")
    expect(gap.innerHTML).toBe("Gap")
    expect($.selectedElements).toEqual([first, last])
    expect(feature.setStyleMark("color", "red")).toBe(true)
    expect(feature.getStyleState()).toEqual({color: "red"})
    expect(last.querySelector("li")!.firstElementChild!.getAttribute("style")).toContain("color: red")
    expect(feature.toggleMark("b")).toBe(true)
    expect(root.querySelector("b")).toBeNull()
    expect(feature.getStyleState()).toEqual({color: "red"})
    expect(feature.setStyleMark("color", "")).toBe(true)
    expect(last.innerHTML).toBe("<li>Last <i>item</i></li>")
    expect($.selectedElements).toEqual([first, last])
  })

  it("keeps text-range and caret formatting behavior within a text box", () => {
    const paragraph = content("<p>Sample</p>").firstElementChild!
    selectText(paragraph.firstChild as Text, 1, 4)
    expect(feature.getState().spatialSelection).toBeUndefined()
    expect(feature.toggleMark("i")).toBe(true)
    expect(paragraph.innerHTML).toBe("S<i>amp</i>le")
    $.move(paragraph.lastChild!, 1)
    expect(feature.toggleMark("b")).toBe(true)
    expect(feature.getState().marks).toEqual(["b"])
    expect(paragraph.innerHTML).toBe("S<i>amp</i>le")
    $.selectRange(paragraph, 1, paragraph, 2)
    expect(feature.getState()).toMatchObject({canMark: true, marks: ["i"]})
    expect(feature.getState().spatialSelection).toBeUndefined()
  })

  it("undoes and redoes formatting across selected elements as one edit", () => {
    const root = content('<p>One</p><p>Gap</p><p>Two</p>')
    const [first, , last] = [...root.children]
    editor.doc.syncFromDOM()
    $.selectElements([first, last])
    editor.doc.updateLocalSelection()
    const original = cleanHTML()
    expect(feature.toggleMark("u")).toBe(true)
    const marked = cleanHTML()
    expect(marked).toContain("<p><u>One</u></p><p>Gap</p><p><u>Two</u></p>")
    editor.doc.undo()
    expect(cleanHTML()).toBe(original)
    editor.doc.redo()
    expect(cleanHTML()).toBe(marked)
  })

  it("edits the destination of links around the selected text containers", () => {
    const root = content("<p>One</p><p>Two</p>")
    $.selectElements(root.children)
    expect(feature.selectLinkKind("link", true)).toBe(true)
    const state = feature.getLinkState()!
    expect(state).toMatchObject({active: true, kind: "link", text: "One\nTwo"})
    expect(feature.editLink({identity: state.identity, href: "https://example.com/", attributes: {}, kind: "link"})).toBe(true)
    expect([...root.querySelectorAll("a")].map(link => link.href)).toEqual(["https://example.com/", "https://example.com/"])
    expect(feature.selectLinkKind("link", true)).toBe(true)
    expect(root.innerHTML).toBe("<p>One</p><p>Two</p>")
  })

  it("wraps each text container in a ruby base and keeps annotations separate", () => {
    const root = content("<p>One <i>word</i></p><p>Two</p>")
    $.selectElements(root.children)
    expect(feature.createRuby("annotation", true)).toBe(true)
    expect([...root.querySelectorAll("ruby")].map(ruby => ruby.innerHTML)).toEqual([
      "One <i>word</i><rp>(</rp><rt>annotation</rt><rp>)</rp>",
      "Two<rp>(</rp><rt>annotation</rt><rp>)</rp>",
    ])
    expect(feature.getState().marks).toEqual(["ruby"])
    expect(feature.toggleMark("ruby")).toBe(true)
    expect(root.innerHTML).toBe("<p>One <i>word</i></p><p>Two</p>")
  })
})

class MarkedWidget extends HTMLElement {
  static marks = "b i a color font-family popup ruby"

  constructor() {
    super()
    this.attachShadow({mode: "open"}).innerHTML = '<div contenteditable="true" data-ww-marks="b a color font-family" tabindex="0">Label</div><slot></slot>'
  }
}
customElements.define("demo-marked-widget", MarkedWidget)

describe("widget-owned text marks", () => {
  beforeEach(() => {
    editor.schema.extendWidgets([{tagName: "demo-marked-widget", editingConfig: {content: "p*", marks: "i"}}])
  })

  it("uses the nearest marks restriction as focus moves between shadow fields", () => {
    const widget = setContent("<demo-marked-widget></demo-marked-widget>")
    const root = widget.shadowRoot!
    root.innerHTML = '<div data-ww-marks="i u"><input><input data-ww-marks=""><input data-ww-marks="_"></div><input>'
    const [restricted, plain, unrestricted, unmarked] = root.querySelectorAll("input")
    const mark = vi.fn((event: Event) => event.preventDefault())
    widget.addEventListener("ww-mark", mark)

    restricted.focus()
    expect(feature.getState().widgetMarks).toEqual(["i"])
    expect(feature.toggleMark("u")).toBe(false)
    expect(feature.toggleMark("b")).toBe(false)
    plain.focus()
    expect(feature.getState()).toMatchObject({canMark: false, widgetMarks: []})
    expect(feature.toggleMark("i")).toBe(false)
    expect(mark).not.toHaveBeenCalled()

    for(const field of [unrestricted, unmarked]) {
      field.focus()
      expect(feature.getState().widgetMarks).toEqual(["b", "i", "a", "font-family", "color"])
      expect(feature.toggleMark("u")).toBe(false)
      expect(feature.toggleMark("b")).toBe(true)
      expect(root.activeElement).toBe(field)
    }
    expect(mark).toHaveBeenCalledTimes(2)
  })

  it("routes declared commands and state through the widget host, including a plain link and the bold shortcut", () => {
    const paragraph = setContent('<p>Outside</p><demo-marked-widget><p>Slotted</p></demo-marked-widget>')
    selectText(paragraph.firstChild as Text)
    const widget = document.querySelector<MarkedWidget>("demo-marked-widget")!
    const field = widget.shadowRoot!.querySelector<HTMLElement>("[data-ww-marks]")!
    field.focus()
    const mark = vi.fn((event: Event) => event.preventDefault())
    widget.addEventListener("ww-mark", mark)
    const report = (detail: object) => widget.dispatchEvent(new CustomEvent("ww-markstate", {detail, bubbles: true, composed: true}))
    report({b: true, i: true, color: "#c00", ruby: true, a: false})
    expect(feature.getState()).toMatchObject({canMark: true, widgetMarks: ["b", "a", "font-family", "color"], marks: ["b"]})
    expect(feature.getStyleState()).toEqual({color: "#c00"})

    const shortcut = new KeyboardEvent("keydown", {key: "b", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true, composed: true})
    field.dispatchEvent(shortcut)
    expect(shortcut.defaultPrevented).toBe(true)
    expect(mark.mock.calls.at(-1)?.[0]).toMatchObject({detail: {name: "b", value: undefined}})
    feature.resolveWidgetShortcut = event => event.key === "d" ? "mark:b" : undefined
    try {
      const remapped = new KeyboardEvent("keydown", {key: "d", ctrlKey: true, bubbles: true, composed: true, cancelable: true})
      field.dispatchEvent(remapped)
      expect(remapped.defaultPrevented).toBe(true)
      expect(mark).toHaveBeenCalledTimes(2)
    }
    finally { feature.resolveWidgetShortcut = undefined }
    expect(feature.toggleMark("i")).toBe(false)
    expect(feature.setStyleMark("font-family", "A web font, serif")).toBe(false)
    expect(feature.setStyleMark("color", "")).toBe(true)
    expect(mark.mock.calls.at(-1)?.[0]).toMatchObject({detail: {name: "color", value: null}})
    expect(feature.togglePopup()).toBe(false)
    expect(feature.selectLinkKind("cross-reference")).toBe(false)
    expect(feature.selectLinkKind("link", true)).toBe(true)
    const draft = feature.getLinkState()!
    expect(draft).toMatchObject({plainOnly: true, kind: "link", targets: []})
    expect(feature.editLink({identity: draft.identity, href: "https://example.com/", attributes: {}, kind: "link"})).toBe(true)
    expect(mark.mock.calls.at(-1)?.[0]).toMatchObject({detail: {name: "a", value: "https://example.com/"}})

    widget.removeEventListener("ww-mark", mark)
    expect(feature.toggleMark("b")).toBe(false)
    expect(paragraph.outerHTML).toBe("<p>Outside</p>")
    field.blur()
    selectText(widget.querySelector("p")!.firstChild as Text)
    expect(feature.getState().widgetMarks).toBeUndefined()
    expect(feature.toggleMark("i")).toBe(true)
    expect(widget.querySelector("p")!.innerHTML).toBe("<i>Slotted</i>")
  })
})

describe("MarkFeature DOM state", () => {
  it("wraps selected inline content in a popup while preserving surrounding markup", () => {
    const paragraph = setContent('<p>Before <em>selected <b>words</b></em> after</p>')
    const first = paragraph.querySelector("em")!.firstChild!, last = paragraph.querySelector("b")!.firstChild!
    $.selectRange(first, 0, last, 5)
    expect(feature.insertPopup()).toBe(true)
    const wrapper = paragraph.querySelector("span.ww-popup")!, button = wrapper.querySelector("button")!, popup = paragraph.nextElementSibling!
    expect(popup.matches("div.ww-popup-content[popover]")).toBe(true)
    expect(button.innerHTML).toBe('selected <b>words</b>')
    expect(button.getAttribute("popovertarget")).toBe(popup.id)
    expect(popup.querySelector(":scope > p")?.textContent).toBe("")
    expect(paragraph.textContent).toBe("Before selected words after")
    expect($.anchor).toBe(popup.firstElementChild)
    expect(cleanHTML()).not.toContain("◆")
    expect(cleanHTML()).toContain("<p></p>")
    expect(cleanHTML()).not.toContain("Popup content")
    const parsed = new DOMParser().parseFromString(cleanHTML(), "text/html")
    expect(parsed.querySelector(".ww-popup-content")?.firstElementChild?.localName).toBe("p")
  })

  it("toggles a popup off while retaining its toggle text and surrounding markup", () => {
    const paragraph = setContent('<p>Before <em>selected</em> after</p>')
    selectText(paragraph.querySelector("em")!.firstChild as Text)
    expect(feature.togglePopup()).toBe(true)
    const button = paragraph.querySelector(".ww-popup button")!
    expect(feature.getState().popupActive).toBeUndefined()
    $.move(button.firstChild!, 3)
    expect(feature.getState().popupActive).toBe(true)
    expect(feature.togglePopup()).toBe(true)
    expect(paragraph.textContent).toBe("Before selected after")
    expect(paragraph.querySelector(".ww-popup")).toBeNull()
    expect(document.querySelector(".ww-popup-content")).toBeNull()
    expect(feature.getState().popupActive).toBeUndefined()
  })

  it("refuses links in Popup toggles while allowing them in Popup Content", () => {
    const paragraph = setContent('<p>Before <span class="ww-popup"><button popovertarget="popup-link-test">Toggle</button></span> after</p><div class="ww-popup-content" id="popup-link-test" popover><p>Content</p></div>')
    const toggleText = paragraph.querySelector("button")!.firstChild as Text
    selectText(toggleText)
    expect(feature.getState().allowedMarks).not.toContain("a")
    expect(feature.addMark("a")).toBe(false)
    expect(paragraph.querySelector("button a")).toBeNull()

    $.move(toggleText, 3)
    expect(feature.toggleMark("a")).toBe(false)
    expect(feature.getState().marks).not.toContain("a")

    const content = document.querySelector(".ww-popup-content p")!
    selectText(content.firstChild as Text)
    expect(feature.getState().popupActive).toBeUndefined()
    expect(feature.addMark("a")).toBe(true)
    expect(content.querySelector("a")?.textContent).toBe("Content")
  })

  it("refuses a link selection crossing a Popup toggle", () => {
    const paragraph = setContent('<p>Before <span class="ww-popup"><button popovertarget="popup-link-test">Toggle</button></span> after</p><div class="ww-popup-content" id="popup-link-test" popover><p></p></div>')
    $.selectRange(paragraph.firstChild!, 0, paragraph.lastChild!, 6)
    expect(feature.getState().allowedMarks).not.toContain("a")
    expect(feature.addMark("a")).toBe(false)
    expect(paragraph.querySelector("a")).toBeNull()

    $.move(paragraph, 2)
    expect(feature.toggleMark("a")).toBe(true)
    expect(feature.getState().marks).toContain("a")
  })

  it.each([
    '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>Dialog text</p></div>',
    '<p><span class="ww-popup"><button popovertarget="note">Toggle</button><span id="note" popover>Dialog text</span></span></p>',
  ])("disallows a Popup inside Popup Content", html => {
    setContent(html)
    const content = document.querySelector("[popover]")!
    const text = (content.querySelector("p")?.firstChild ?? content.firstChild) as Text
    selectText(text)
    expect(feature.getState().popupActive).toBeUndefined()
    expect(feature.insertPopup()).toBe(false)
    expect(feature.selectLinkKind("popup", true)).toBe(false)
    $.move(text, 3)
    expect(feature.insertPopup()).toBe(false)
    expect(feature.selectLinkKind("popup")).toBe(false)
    expect(document.querySelectorAll(".ww-popup")).toHaveLength(1)
    expect(document.querySelector(".ww-popup button")?.textContent).toBe("Toggle")
  })

  it.each([
    ["link", "https://example.test", {}],
    ["cross-reference", "#target", {}],
    ["citation", "https://example.test/source", {"data-reference": JSON.stringify({type: "book", title: "Source"})}],
  ] as const)("adds a %s inside Popup Content without changing its toggle", (kind, href, attributes) => {
    const paragraph = setContent('<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>Content</p></div><h2 id="target">Target</h2>')
    const button = paragraph.querySelector("button")!
    const content = document.querySelector(".ww-popup-content p")!
    $.move(button.firstChild!, 2)
    expect(feature.getState().popupActive).toBe(true)

    selectText(content.firstChild as Text)
    expect(feature.getState().popupActive).toBeUndefined()
    expect(feature.selectLinkKind(kind)).toBe(true)
    const link = feature.getLinkState()!
    expect(link.kind).toBe(kind)
    expect(feature.editLink({identity: link.identity, kind, href, attributes})).toBe(true)
    expect(content.querySelector("a")?.getAttribute("href")).toBe(href)
    expect(feature.getState().popupActive).toBeUndefined()
    expect(button.isConnected).toBe(true)
    expect(button.getAttribute("popovertarget")).toBe("note")
  })

  it("attaches a file to text inside Popup Content", async () => {
    const paragraph = setContent('<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>Notes</p></div>')
    const button = paragraph.querySelector("button")!
    const content = document.querySelector(".ww-popup-content p")!
    selectText(content.firstChild as Text)

    expect(feature.selectLinkKind("attachment")).toBe(true)
    const attachment = feature.getAttachmentState()!
    expect(await feature.attach(attachment.identity, {file: new File(["notes"], "notes.txt")})).toBe(true)
    expect(content.querySelector('a[download="notes.txt"]')?.textContent).toBe("Notes")
    expect(button.getAttribute("popovertarget")).toBe("note")
    expect(feature.getState().popupActive).toBeUndefined()
  })

  it("can add, remove, and add a popup again without reselecting its text", () => {
    const paragraph = setContent("<p>Before selected after</p>")
    const text = paragraph.firstChild as Text
    selectText(text, 7, 15)

    expect(feature.togglePopup()).toBe(true)
    expect(paragraph.querySelector(".ww-popup button")?.textContent).toBe("selected")
    expect(feature.togglePopup()).toBe(true)
    expect(document.getSelection()?.toString()).toBe("selected")
    expect(feature.togglePopup()).toBe(true)
    expect(paragraph.querySelector(".ww-popup button")?.textContent).toBe("selected")
  })

  it("reselects nested toggle text when removing a popup inside a table cell", () => {
    setContent("<table><tbody><tr><td>Before <em>selected</em> after</td></tr></tbody></table>")
    const cell = document.querySelector("td")!
    selectText(cell.querySelector("em")!.firstChild as Text)

    expect(feature.togglePopup()).toBe(true)
    expect(feature.togglePopup()).toBe(true)
    expect(document.getSelection()?.toString()).toBe("selected")
    expect(feature.togglePopup()).toBe(true)
    expect(cell.querySelector(".ww-popup button")?.innerHTML).toBe("selected")
    expect(cell.querySelector(".ww-popup-content[popover]")).not.toBeNull()
  })

  it.each(["td", "th"])("keeps popup content inside a %s instead of adding a table column", cellName => {
    const table = setContent(`<table><tbody><tr><${cellName}>Selected</${cellName}><td>Other</td></tr><tr><td>Next</td><td>Cell</td></tr></tbody></table>`) as HTMLTableElement
    const cell = table.rows[0].cells[0]
    selectText(cell.firstChild as Text)

    expect(feature.insertPopup()).toBe(true)
    expect(cell.querySelector(".ww-popup-content[popover]")?.parentElement).toBe(cell)
    expect(Array.from(table.rows[0].children, child => child.localName)).toEqual([cellName, "td"])
    expect(table.rows[0].cells).toHaveLength(2)
    expect(new DOMParser().parseFromString(cleanHTML(), "text/html").querySelector("tr")?.children).toHaveLength(2)
  })

  it("keeps popup content inside a table caption", () => {
    const table = setContent("<table><caption>Selected</caption><tbody><tr><td>Cell</td></tr></tbody></table>") as HTMLTableElement
    const caption = table.caption!
    selectText(caption.firstChild as Text)

    expect(feature.insertPopup()).toBe(true)
    expect(caption.querySelector(".ww-popup-content[popover]")?.parentElement).toBe(caption)
    expect(Array.from(table.children, child => child.localName)).toEqual(["caption", "tbody"])
  })

  it("leaves collapsed, multi-block, and widget-crossing selections unchanged", () => {
    const paragraph = setContent('<p>First <test-widget>widget</test-widget> last</p><p>Other</p>')
    const first = paragraph.firstChild!, last = paragraph.lastChild!, other = document.querySelectorAll("p")[1].firstChild!
    for(const [start, startOffset, end, endOffset] of [[first, 1, first, 1], [first, 0, last, 5], [first, 0, other, 5]] as const) {
      $.selectRange(start, startOffset, end, endOffset)
      const before = cleanHTML()
      expect(feature.insertPopup()).toBe(false)
      expect(cleanHTML()).toBe(before)
    }
  })

  it("keeps adjacent inline popups distinct during mark normalization", () => {
    const paragraph = setContent('<p><span class="ww-popup"><button popovertarget="a">One</button><span id="a" popover>First</span></span><span class="ww-popup"><button popovertarget="b">Two</button><span id="b" popover>Second</span></span></p>')
    normalizeEditingContent(paragraph)
    expect(paragraph.querySelectorAll(":scope > .ww-popup")).toHaveLength(2)
    expect(Array.from(paragraph.querySelectorAll("button"), button => button.getAttribute("popovertarget"))).toEqual(["a", "b"])
  })

  it.each([
    ["<code>aaa</code> x<code>bbb</code>", 2, "<code>aaabbb</code>"],
    ["<code>aaa</code> x<code>bbb</code>", 1, "<code>aaa</code> <code>bbb</code>"],
    ['<code data-language="js">aaa</code>x<code data-language="css">bbb</code>', 1,
      '<code data-language="js">aaa</code><code data-language="css">bbb</code>'],
    ["<code>aaa</code>x<!-- keep --><code>bbb</code>", 1, "<code>aaa</code><!-- keep --><code>bbb</code>"],
  ])("normalizes marks after deleting text from %s", (html, length, expected) => {
    const paragraph = setContent(`<p>${html}</p>`)
    const first = paragraph.firstElementChild!
    const separator = first.nextSibling as Text
    const range = document.createRange()
    range.setStart(separator, separator.length - length)
    range.setEnd(separator, separator.length)
    range.deleteContents()

    normalizeEditingContent(paragraph)

    expect(paragraph.innerHTML).toBe(expected)
    expect(paragraph.firstElementChild).toBe(first)
    expect(separator.isConnected).toBe(separator.length > 0)
  })

  it("ignores selection presentation mutations while refreshing authored formatting", async () => {
    const paragraph = setContent("<p>Text</p>")
    selectText(paragraph.firstChild as Text)
    const flush = () => new Promise(resolve => setTimeout(resolve, 20))
    await flush()
    const post = vi.spyOn(editor, "postMarkState")
    setPresentationState(paragraph, "text-selected")
    setPresentationState(document.body, "graphic-pan-ready")
    await flush()
    expect(post).not.toHaveBeenCalled()
    clearPresentationState(paragraph, "text-selected")
    await flush()
    expect(post).not.toHaveBeenCalled()
    paragraph.classList.add("authored")
    await flush()
    expect(post).toHaveBeenCalled()
    post.mockClear()
    ;(paragraph as HTMLElement).style.fontWeight = "bold"
    await flush()
    expect(post).toHaveBeenCalled()
  })

  it("uses semantic mark independently of background color and preserves nested authored marks", () => {
    const paragraph = setContent('<p><em data-source="remote">one <b>two</b></em> three</p>')
    const first = paragraph.querySelector("em")!.firstChild!
    const second = paragraph.querySelector("b")!.firstChild!
    $.selectRange(first, 0, second, second.textContent!.length)

    expect(feature.toggleMark("mark")).toBe(true)

    expect(cleanHTML()).toBe('<p><em data-source="remote"><mark>one </mark><b><mark>two</mark></b></em> three</p>')
    expect(document.querySelector("mark")?.getAttribute("style")).toBeNull()
    expect(feature.toggleMark("mark")).toBe(true)
    expect(cleanHTML()).toBe('<p><em data-source="remote">one <b>two</b></em> three</p>')
  })

  it("restricts bidirectional override direction to HTML's enumerated values", () => {
    const paragraph = setContent("<p><bdo dir=rtl>Text</bdo></p>")
    selectText(paragraph.querySelector("bdo")!.firstChild as Text)

    expect(feature.setMarkAttribute("bdo", "dir", "ltr")).toBe(true)
    expect(cleanHTML()).toBe('<p><bdo dir="ltr">Text</bdo></p>')
    expect(() => feature.setMarkAttribute("bdo", "dir", "auto")).toThrow(TypeError)
  })
  it("enables text carets and derives their active marks from the DOM", () => {
    let paragraph = setContent("<p>Text</p>")
    const text = paragraph.firstChild as Text
    $.move(text, 2)
    expect(feature.getState()).toEqual({canMark: true, marks: []})

    paragraph = setContent("<p><strong><em>Text</em></strong></p>")
    $.move(paragraph.querySelector("em")!.firstChild!, 2)
    expect(feature.getState()).toEqual({canMark: true, marks: ["b", "i"]})

    paragraph = setContent("<p></p>")
    $.move(paragraph, 0)
    expect(feature.getState()).toEqual({canMark: true, marks: []})
  })

  it.each([
    ["a slide with a text box", '<p style="position: absolute">Text</p>'],
    ["an empty slide", ""],
  ])("disables formatting on the background of %s", (_label, html) => {
    const viewport = setContent(`<div class="ww-slides-viewport"><section class="ww-slide">${html}</section></div>`)
    document.body.classList.add("ww-slides")
    $.move(viewport.firstElementChild!, 0)

    expect(feature.getState()).toEqual({canMark: false, marks: []})
  })

  it("enables selections containing editable text and disables gaps and non-editable content", () => {
    let paragraph = setContent("<p>Text</p>")

    $.selectElement(paragraph)
    expect(feature.getState()).toEqual({canMark: true, marks: []})

    paragraph = setContent("<p>A<img alt='x'>B</p>")
    $.selectRange(paragraph, 0, paragraph, 3)
    expect(feature.getState()).toEqual({canMark: true, marks: []})

    document.body.innerHTML = "<p>A</p><p>B</p>"
    $.selectRange(document.querySelector("p")!.firstChild!, 0, document.querySelector("p:last-child")!.firstChild!, 1)
    expect(feature.getState()).toEqual({canMark: true, marks: []})

    $.selectGap(document.querySelector("p")!)
    expect(feature.getState()).toEqual({canMark: false, marks: []})

    paragraph = setContent('<p><span contenteditable="false">Text</span></p>')
    $.move(paragraph.querySelector("span")!.firstChild!, 2)
    expect(feature.getState()).toEqual({canMark: false, marks: []})
  })

  it("does not construct widget copies while reading a range state", () => {
    const constructed = vi.fn()
    const tag = "mark-query-widget"
    customElements.define(tag, class extends HTMLElement {
      constructor() {
        super()
        constructed()
      }
    })
    const paragraph = setContent(`<p>before<${tag}>inside</${tag}>after</p>`)
    constructed.mockClear()

    $.selectRange(paragraph.firstChild!, 0, paragraph.lastChild!, paragraph.lastChild!.textContent!.length)

    expect(feature.getState()).toEqual({canMark: true, marks: []})
    expect(constructed).not.toHaveBeenCalled()
  })

  it("finds every supported tag directly from the selected DOM", () => {
    for(const mark of markNames) {
      const paragraph = setContent(`<p><${mark}>Text</${mark}></p>`)
      selectText(paragraph.querySelector(mark)!.firstChild as Text)
      expect(feature.getState()).toEqual({canMark: true, marks: [mark]})
    }
  })

  it("treats strong as bold and em as italic", () => {
    const paragraph = setContent("<p><strong>Strong</strong> <em>emphasis</em></p>")
    $.selectRange(paragraph.querySelector("strong")!.firstChild!, 0, paragraph.querySelector("em")!.firstChild!, 8)

    expect(feature.getState()).toEqual({canMark: true, marks: ["b", "i"]})
  })
  it("allows mark commands when an entire mark wrapper is selected", () => {
    const paragraph = setContent("<p><b>Text</b></p>")
    $.selectElement(paragraph.querySelector("b")!)

    expect(feature.getState()).toEqual({canMark: true, marks: ["b"]})
    expect(feature.removeMark("b")).toBe(true)
    expect(cleanHTML()).toBe("<p>Text</p>")
  })

  it("re-reads externally replaced markup without relying on command history", () => {
    const paragraph = setContent("<p>Text</p>")
    selectText(paragraph.firstChild as Text)
    expect(feature.getState().marks).toEqual([])

    paragraph.innerHTML = "<strong>Text</strong>"
    selectText(paragraph.querySelector("strong")!.firstChild as Text)
    expect(feature.getState().marks).toEqual(["b"])

    paragraph.innerHTML = "<em>Text</em>"
    selectText(paragraph.querySelector("em")!.firstChild as Text)
    expect(feature.getState().marks).toEqual(["i"])
  })
})

describe("MarkFeature toggles", () => {
  it("clears mixed style marks even when no style value is shared by the whole selection", () => {
    const paragraph = setContent('<p><span style="color: red">one</span><span style="color: blue; font-size: 20px">two</span></p>')
    $.selectElement(paragraph)
    expect(feature.getState().marks).toEqual([])
    expect(feature.getStyleState()).toEqual({})

    expect(feature.removeMarks()).toBe(true)

    expect(paragraph.innerHTML).toBe("onetwo")
    expect($.selectedElement).toBe(paragraph)
  })

  it("clears a selected mark wrapping whole blocks without rebuilding the blocks", () => {
    const quote = setContent('<blockquote><a href="/link"><p>first</p><!--keep--><p><em>second</em></p></a><p><b>outside</b></p></blockquote>')
    const link = quote.querySelector("a")!, paragraphs = Array.from(link.querySelectorAll("p")), comment = link.childNodes[1]
    $.selectElement(link)

    expect(feature.removeMarks()).toBe(true)

    expect(quote.innerHTML).toBe('<p>first</p><!--keep--><p>second</p><p><b>outside</b></p>')
    expect(paragraphs.every(paragraph => paragraph.parentElement === quote)).toBe(true)
    expect(comment.parentElement).toBe(quote)
    expect(document.getSelection()?.toString()).toBe("firstsecond")
  })

  it("clears every selected table cell without clearing the intervening unselected cells", () => {
    setContent('<table><tbody><tr><td><b>one</b></td><td><i>keep</i></td></tr><tr><td><span style="color: red"><u>two</u></span></td><td><s>keep too</s></td></tr></tbody></table>')
    const cells = Array.from(document.querySelectorAll("td"))
    editor.features.table.selectCells(cells[0], cells[2])

    expect(feature.canRemoveMarks).toBe(true)
    expect(feature.removeMarks()).toBe(true)

    expect(cells.map(cell => cell.innerHTML)).toEqual(["one", "<i>keep</i>", "two", "<s>keep too</s>"])
    expect(editor.features.table.selectedCells).toEqual([cells[0], cells[2]])
  })

  it("clears a breadcrumb-selected section instead of the previous text selection", () => {
    const section = setContent('<blockquote><h2><strong>Title</strong></h2><!--keep--><p><a href="/link"><em>Body</em></a></p></blockquote><p><b>Outside</b></p>')
    const outside = document.querySelector("body > p")!
    selectText(outside.querySelector("b")!.firstChild as Text)
    editor.features.selection.selectSectionElement(section)

    expect(feature.canRemoveMarks).toBe(true)
    expect(feature.removeMarks()).toBe(true)

    expect(section.innerHTML).toBe('<h2 id="title">Title</h2><!--keep--><p>Body</p>')
    expect(outside.innerHTML).toBe("<b>Outside</b>")
    expect(editor.features.selection.selectedSectionElement).toBe(section)
  })

  it("clears all separately selected canvas items and preserves their selection", () => {
    document.body.classList.add("ww-canvas")
    try {
      setContent('<p><b>one</b></p><p><i>keep</i></p><p><u>two</u></p>')
      const paragraphs = Array.from(document.querySelectorAll("p"))
      $.selectElements([paragraphs[0], paragraphs[2]])

      expect(feature.canRemoveMarks).toBe(true)
      expect(feature.removeMarks()).toBe(true)

      expect(paragraphs.map(paragraph => paragraph.innerHTML)).toEqual(["one", "<i>keep</i>", "two"])
      expect($.selectedElements).toEqual([paragraphs[0], paragraphs[2]])
    }
    finally {
      document.body.classList.remove("ww-canvas")
      $.clearLayoutRanges()
    }
  })

  it("offers clearing for a nonempty selection without editable text and retires stale selections", () => {
    const paragraph = setContent('<p><opaque-widget><b>owned</b></opaque-widget></p>')
    $.selectElement(paragraph)
    expect(feature.getState().canMark).toBe(false)
    expect(feature.canRemoveMarks).toBe(true)
    expect(feature.removeMarks()).toBe(false)
    expect(paragraph.innerHTML).toBe('<opaque-widget><b>owned</b></opaque-widget>')
    paragraph.remove()
    expect(feature.canRemoveMarks).toBe(false)
    expect(feature.removeMarks()).toBe(false)
  })

  it.each(["<img alt='keep'>", "<br>", "<opaque-widget><i>owned</i></opaque-widget>"])("clears marks around selected non-text content without replacing it: %s", html => {
    const paragraph = setContent(`<p><b>before<i>${html}</i>after</b></p>`)
    const node = paragraph.querySelector("i")!.firstElementChild!
    const original = node.outerHTML
    $.selectElement(node)

    expect(feature.canRemoveMarks).toBe(true)
    expect(feature.removeMarks()).toBe(true)

    expect(node.outerHTML).toBe(original)
    expect(node.parentElement).toBe(paragraph)
    expect(paragraph.innerHTML).toBe(`<b>before</b>${original}<b>after</b>`)
    expect($.selectedElement).toBe(node)
    expect(cleanHTML()).not.toContain("◆")
  })

  it("reads and applies marks among many blocks from the selected range alone", () => {
    const far = Array.from({length: 8}, (_, index) => `<p class="far"><b>far ${index}</b></p>`).join("")
    document.body.innerHTML = `${far}<p id="first">first <i>italic</i></p><ul><li>item <test-widget>widget</test-widget><!--keep--></li></ul>bare<p id="last"><b>last</b> tail</p>${far}`
    const first = document.querySelector("#first")!, last = document.querySelector("#last")!
    const outside = new Set<Node>()
    for(const paragraph of document.querySelectorAll(".far")) {
      outside.add(paragraph).add(paragraph.firstChild!).add(paragraph.firstChild!.firstChild!)
    }
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = cleanHTML()
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    try {
      // BODY is the block of a selected element; its other blocks are bold.
      $.selectElement(first)
      expect(feature.getState()).toEqual({canMark: true, marks: ["i"]})
      $.selectElement(last)
      expect(feature.getState()).toEqual({canMark: true, marks: ["b"]})
      // Each walk ends at the first node behind the range, the only one
      // outside it that is tested: far fewer than the 48 outside nodes.
      expect(intersectsNode.mock.calls.filter(([node]) => outside.has(node)).length).toBeLessThan(10)
    }
    finally { intersectsNode.mockRestore() }
    // A range through a list, an atomic widget and bare text, ending at an
    // element boundary behind the last paragraph's text.
    $.selectRange(first.firstChild!, 2, last, last.childNodes.length)
    expect(feature.getState().canMark).toBe(true)
    expect(feature.toggleMark("u")).toBe(true)
    editor.doc.syncFromDOM()
    expect(document.getSelection()!.toString().replace(/\s+/g, " ")).toContain("rst italic")
    const underlined = (root: Element) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      let text = ""
      while(walker.nextNode()) if(walker.currentNode.parentElement!.closest("u")) text += walker.currentNode.textContent
      return text
    }
    expect(underlined(first)).toBe("rst italic")
    expect(first.textContent).toBe("first italic")
    const item = document.querySelector("li")!, widget = item.querySelector("test-widget")!
    expect(underlined(item)).toBe("item ")
    expect(widget.innerHTML).toBe("widget")
    expect(widget.nextSibling?.nodeType).toBe(Node.COMMENT_NODE)
    expect(underlined(last)).toBe("last tail")
    expect(document.querySelectorAll(".far u")).toHaveLength(0)
    expect(document.querySelectorAll(".far")).toHaveLength(16)
    expect(cleanHTML()).not.toMatch(/◆|data-domeditor-mark-boundary/)
    const marked = cleanHTML()
    editor.doc.undo()
    expect(cleanHTML()).toBe(original)
    editor.doc.redo()
    expect(cleanHTML()).toBe(marked)
  })

  it("clears marks from selected text and images across blocks as one undoable edit", () => {
    const section = setContent('<blockquote><p><b>before<img alt="keep"><i>one</i></b></p><!--keep--><p><span style="color: red"><u>two</u><br>after</span></p></blockquote>')
    const first = section.querySelector("b")!.firstChild!, last = section.querySelector("span")!.lastChild!
    const image = section.querySelector("img")!, lineBreak = section.querySelector("br")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = cleanHTML()
    $.selectRange(last, 2, first, 3)
    editor.doc.updateLocalSelection()

    expect(feature.removeMarks()).toBe(true)
    editor.doc.syncFromDOM()
    const cleared = '<blockquote><p><b>bef</b>ore<img alt="keep">one</p><!--keep--><p>two<br>af<span style="color: red">ter</span></p></blockquote>'
    expect(cleanHTML()).toBe(cleared)
    expect(section.querySelector("img")).toBe(image)
    expect(section.querySelector("br")).toBe(lineBreak)
    expect(document.getSelection()?.toString()).toBe("oreonetwoaf")
    expect($.isBackwards).toBe(true)
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    expect(cleanHTML()).toBe(original)
    editor.doc.redo()
    expect(cleanHTML()).toBe(cleared)
  })

  it.each([
    '<section><p>Before<em>middle</em></p><!--keep--><ul><li>Item</li><li>After</li></ul></section>',
    '<table><tbody><tr><td>Before</td><td><p>middle</p></td></tr><tr><td colspan="2">After</td></tr></tbody></table>',
    '<main><header>Before</header><article>middle<div><p>After</p></div></article></main>',
    'Before<b>middle</b>After',
  ])("formats all text across structural selections without replacing containers: %s", html => {
    for(const backwards of [false, true]) {
      setContent(html)
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      const texts: Text[] = []
      while(walker.nextNode()) texts.push(walker.currentNode as Text)
      const first = texts[0], last = texts.at(-1)!
      const start: [Node, number] = [first, 2], end: [Node, number] = [last, last.length - 1]
      $.selectRange(...(backwards ? end : start), ...(backwards ? start : end))
      const selected = document.getSelection()!.toString()
      const containers = Array.from(document.querySelectorAll("section, p, ul, li, table, tbody, tr, td, main, header, article, div"))
      const comment = document.createTreeWalker(document.body, NodeFilter.SHOW_COMMENT).nextNode()

      // Mixed selections retain the existing any-active toggle semantics.
      if(feature.getState().marks.includes("b")) expect(feature.toggleMark("b")).toBe(true)
      expect(feature.getState().canMark).toBe(true)
      expect(feature.toggleMark("b")).toBe(true)
      const selectedWalker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
      while(selectedWalker.nextNode()) {
        const node = selectedWalker.currentNode as Text
        if(node.textContent && document.getSelection()!.getRangeAt(0).intersectsNode(node)) expect(node.parentElement!.closest("b")).not.toBeNull()
      }
      expect(feature.setStyleMark("color", "red")).toBe(true)
      expect(feature.getStyleState().color).toBe("red")
      expect(feature.toggleMark("b")).toBe(true)
      expect(feature.getState().marks).not.toContain("b")
      expect(feature.removeMarks()).toBe(true)
      expect(document.getSelection()!.toString()).toBe(selected)
      expect($.isBackwards).toBe(backwards)
      expect(containers.every(node => node.isConnected)).toBe(true)
      if(comment) expect(comment.isConnected).toBe(true)
      expect(cleanHTML()).not.toMatch(/◆|data-domeditor-mark-boundary/)
    }
  })

  it.each(markNames)("toggles %s across all selected blocks", mark => {
    setContent('<blockquote><p>one</p><p>two</p></blockquote>')
    $.selectElement(document.querySelector("blockquote")!)
    expect(feature.toggleMark(mark)).toBe(true)
    expect(Array.from(document.querySelectorAll("p"), node => node.querySelector(mark)?.firstChild?.textContent)).toEqual(["one", "two"])
    expect(feature.toggleMark(mark)).toBe(true)
    expect(cleanHTML()).toBe('<blockquote><p>one</p><p>two</p></blockquote>')
    expect(document.getSelection()!.toString()).toBe("onetwo")
  })

  it("formats every selected run when DOM normalization merges retained text nodes", () => {
    const section = setContent('<blockquote><p></p><p><b>last</b></p></blockquote>')
    const paragraph = section.querySelector("p")!
    paragraph.append(document.createTextNode("first"), document.createTextNode("second"), document.createTextNode("third"))
    $.selectElement(section)
    expect(feature.setStyleMark("color", "red")).toBe(true)
    expect(feature.getStyleState().color).toBe("red")
    expect(feature.toggleMark("b")).toBe(true)
    expect(feature.getState().marks).not.toContain("b")
    expect(feature.toggleMark("b")).toBe(true)
    expect(Array.from(section.querySelectorAll("p"), node => node.querySelector("b")?.textContent)).toEqual(["firstsecondthird", "last"])
    expect(document.getSelection()!.toString()).toBe("firstsecondthirdlast")
  })

  it("formats container selections and skips atomic, non-editable, and non-content text", () => {
    const paragraph = setContent('<p>A<img alt="keep"><opaque-widget><b>widget</b></opaque-widget><span contenteditable="false"><i>locked</i></span><script type="application/json">{"keep":true}</script><em>B</em></p>')
    const untouched = Array.from(paragraph.querySelectorAll("img, opaque-widget, [contenteditable=false], script"))
    const html = untouched.map(node => cloneWithoutEditorMarkers(node, true).outerHTML)
    $.selectElement(paragraph)

    expect(feature.toggleMark("b")).toBe(true)
    expect(feature.setStyleMark("color", "red")).toBe(true)
    expect(feature.getStyleState().color).toBe("red")
    expect(feature.toggleMark("b")).toBe(true)
    expect(feature.removeMarks()).toBe(true)
    expect(untouched.map(node => cloneWithoutEditorMarkers(node, true).outerHTML)).toEqual(html)
    expect(untouched.every(node => node.parentElement === paragraph)).toBe(true)
    expect(paragraph.firstChild!.textContent).toBe("A")
    expect(paragraph.lastChild!.textContent).toBe("B")
  })

  it("marks the current text after selected containers are replaced externally", () => {
    setContent('<blockquote><p>old</p></blockquote>')
    $.selectElement(document.querySelector("blockquote")!)
    document.querySelector("blockquote")!.innerHTML = '<h2>new</h2><p>text</p>'
    $.selectElement(document.querySelector("blockquote")!)
    expect(feature.toggleMark("u")).toBe(true)
    expect(cleanHTML()).toBe('<blockquote><h2 id="new"><u>new</u></h2><p><u>text</u></p></blockquote>')
  })

  it("synchronizes cross-block formatting as one undoable edit", () => {
    setContent('<p>one</p><ul><li>two</li></ul>')
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectRange(document.querySelector("p")!.firstChild!, 1, document.querySelector("li")!.firstChild!, 2)
    editor.doc.updateLocalSelection()
    expect(feature.toggleMark("b")).toBe(true)
    editor.doc.syncFromDOM()
    const formatted = '<p>o<b>ne</b></p><ul><li><b>tw</b>o</li></ul>'
    expect(cleanHTML()).toBe(formatted)
    expect(editor.doc.body.toString()).toBe(`<body>${formatted}</body>`)
    editor.doc.undo()
    expect(cleanHTML()).toBe('<p>one</p><ul><li>two</li></ul>')
    editor.doc.redo()
    expect(cleanHTML()).toBe(formatted)
    expect(document.getSelection()!.toString()).toBe("netw")
  })

  it.each([
    "Before<br>middle<br>After",
    '<em>Before<br>middle</em><!--keep--><br><span>After</span>',
    "Before<br><br>middle<wbr>After",
  ])("formats text across authored line breaks: %s", html => {
    for(const backwards of [false, true]) {
      const paragraph = setContent(`<p>${html}</p>`)
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
      const text: Text[] = []
      while(walker.nextNode()) text.push(walker.currentNode as Text)
      const start: [Node, number] = [text[0], 2]
      const end: [Node, number] = [text.at(-1)!, 3]
      $.selectRange(...(backwards ? end : start), ...(backwards ? start : end))
      const selected = document.getSelection()!.toString()
      const breaks = Array.from(paragraph.querySelectorAll("br, wbr"))

      expect(feature.getState().canMark).toBe(true)
      expect($.isTextSelection).toBe(true)
      expect(feature.toggleMark("b")).toBe(true)
      expect(feature.getState().marks).toContain("b")
      expect(feature.setStyleMark("font-size", "24px")).toBe(true)
      expect(feature.getStyleState()["font-size"]).toBe("24px")
      expect(feature.toggleMark("b")).toBe(true)
      expect(feature.getState().marks).not.toContain("b")
      expect(feature.removeMarks()).toBe(true)
      expect(feature.getState().canMark).toBe(true)
      expect($.isTextSelection).toBe(true)
      expect($.isBackwards).toBe(backwards)
      expect(document.getSelection()!.toString()).toBe(selected)
      expect(Array.from(paragraph.querySelectorAll("br, wbr"))).toEqual(breaks)
      expect(paragraph.textContent).toBe("BeforemiddleAfter")
      expect(cleanHTML()).not.toMatch(/◆|data-domeditor-mark-boundary/)
    }
  })

  it("synchronizes multiline marks and supports undo and redo", () => {
    const paragraph = setContent("<p>one<br>two</p>")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectRange(paragraph.firstChild!, 1, paragraph.lastChild!, 2)
    editor.doc.updateLocalSelection()

    expect(feature.toggleMark("b")).toBe(true)
    editor.doc.syncFromDOM()
    const formatted = "<p>o<b>ne</b><br><b>tw</b>o</p>"
    expect(cleanHTML()).toBe(formatted)
    expect(editor.doc.body.toString()).toBe("<body><p>o<b>ne</b><br></br><b>tw</b>o</p></body>")

    editor.doc.undo()
    expect(cleanHTML()).toBe("<p>one<br>two</p>")
    editor.doc.redo()
    expect(cleanHTML()).toBe(formatted)
    expect(feature.getState().canMark).toBe(true)
    expect(document.getSelection()!.toString()).toBe("netw")
  })

  it("individually adds and removes every primary and secondary mark", () => {
    for(const mark of markNames) {
      const paragraph = setContent("<p>Text</p>")
      selectText(paragraph.firstChild as Text)

      expect(feature.toggleMark(mark)).toBe(true)
      expect(cleanHTML()).toBe(mark === "bdo"
        ? '<p><bdo dir="ltr">Text</bdo></p>'
        : mark === "ruby"
          ? "<p><ruby>Text<rt></rt></ruby></p>"
          : `<p><${mark}>Text</${mark}></p>`)
      expect(feature.getState().marks).toEqual([mark])

      expect(feature.toggleMark(mark)).toBe(true)
      expect(cleanHTML()).toBe("<p>Text</p>")
      expect(feature.getState().marks).toEqual([])
    }
  })

  it("creates one ruby base from rich phrasing content with an editable annotation and fallback", () => {
    const paragraph = setContent("<p><em>漢</em>字 example</p>")
    $.selectRange(paragraph.querySelector("em")!.firstChild!, 0, paragraph.childNodes[1], 1)

    expect(feature.createRuby("かんじ", true)).toBe(true)

    expect(cleanHTML()).toBe("<p><ruby><em>漢</em>字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby> example</p>")
    expect(document.getSelection()?.toString()).toBe("漢字")
    expect(feature.getRubyState()).toEqual({
      active: true,
      canCreate: false,
      base: "漢字",
      annotations: [{index: 3, text: "かんじ", hasMarkup: false}],
      fallbacks: [
        {index: 2, text: "(", hasMarkup: false},
        {index: 4, text: ")", hasMarkup: false},
      ],
    })
  })

  it("reads and edits multiple authored rt children without normalizing unrelated ruby DOM", () => {
    const paragraph = setContent('<p><ruby data-source="external">東<rt><em>とう</em></rt><!--keep--><rt>east</rt></ruby></p>')
    selectText(paragraph.querySelector("ruby")!.firstChild as Text)
    const original = cleanHTML()

    let state = feature.getRubyState()
    expect(state.base).toBe("東")
    expect(state.annotations).toEqual([
      {index: 1, text: "とう", hasMarkup: true},
      {index: 3, text: "east", hasMarkup: false},
    ])
    expect(cleanHTML()).toBe(original)

    const first = state.annotations[0]
    paragraph.querySelector("rt")!.textContent = "changed remotely"
    expect(feature.setRubyComponent("rt", first.index, first.text, "ひがし")).toBe(false)
    expect(paragraph.querySelector("rt")?.textContent).toBe("changed remotely")

    state = feature.getRubyState()
    expect(feature.setRubyComponent("rt", state.annotations[0].index, "changed remotely", "ひがし")).toBe(true)
    expect(paragraph.querySelector("rt")?.innerHTML).toBe("ひがし")
    expect(paragraph.querySelector("ruby")?.getAttribute("data-source")).toBe("external")
    expect(Array.from(paragraph.querySelector("ruby")!.childNodes).some(node => node.nodeType === Node.COMMENT_NODE)).toBe(true)
  })

  it("adds, removes, and customizes rt and rp components through guarded live state", () => {
    const paragraph = setContent("<p><ruby>漢<rt>かん</rt></ruby></p>")
    selectText(paragraph.querySelector("ruby")!.firstChild as Text)

    expect(feature.addRubyAnnotation("Chinese")).toBe(true)
    expect(cleanHTML()).toBe("<p><ruby>漢<rt>かん</rt><rt>Chinese</rt></ruby></p>")
    expect(feature.addRubyFallback()).toBe(true)
    expect(cleanHTML()).toBe("<p><ruby>漢<rp>(</rp><rt>かん</rt><rt>Chinese</rt><rp>)</rp></ruby></p>")

    let state = feature.getRubyState()
    expect(feature.setRubyComponent("rp", state.fallbacks[0].index, "(", "[")).toBe(true)
    state = feature.getRubyState()
    expect(feature.removeRubyAnnotation(state.annotations[1].index, "Chinese")).toBe(true)
    expect(cleanHTML()).toBe("<p><ruby>漢<rp>[</rp><rt>かん</rt><rp>)</rp></ruby></p>")
    expect(feature.removeRubyFallback()).toBe(true)
    expect(cleanHTML()).toBe("<p><ruby>漢<rt>かん</rt></ruby></p>")
  })

  it("removes ruby semantics and annotation components while preserving the exact base subtree", () => {
    const paragraph = setContent('<p>Before <ruby class="reading"><strong data-origin="author">漢</strong>字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby> after</p>')
    selectText(paragraph.querySelector("strong")!.firstChild as Text)

    expect(feature.removeRuby()).toBe(true)

    expect(cleanHTML()).toBe('<p>Before <strong data-origin="author">漢</strong>字 after</p>')
    expect(document.getSelection()?.toString()).toBe("漢字")
  })

  it("removes ruby as semantics without leaking annotation text through Remove formatting", () => {
    const paragraph = setContent("<p><ruby><strong>漢</strong><rt>かん</rt></ruby></p>")
    selectText(paragraph.querySelector("strong")!.firstChild as Text)

    expect(feature.removeMarks()).toBe(true)

    expect(cleanHTML()).toBe("<p>漢</p>")
    expect(document.getSelection()?.toString()).toBe("漢")
  })

  it("keeps adjacent ruby sequences independent during generic mark normalization", () => {
    const paragraph = setContent("<p><ruby>漢<rt>かん</rt></ruby><ruby>字<rt>じ</rt></ruby></p>")

    normalizeEditingContent(paragraph)

    expect(paragraph.querySelectorAll("ruby")).toHaveLength(2)
    expect(cleanHTML()).toBe("<p><ruby>漢<rt>かん</rt></ruby><ruby>字<rt>じ</rt></ruby></p>")
  })

  it("treats custom elements and customized built-ins as atomic during mark normalization", () => {
    const paragraph = setContent('<p><demo-widget><b>one</b><b>two</b></demo-widget><b>three</b><b>four</b><b is="demo-widget"><i>five</i><i>six</i></b></p>')

    normalizeEditingContent(paragraph)

    expect(paragraph.innerHTML).toBe('<demo-widget><b>one</b><b>two</b></demo-widget><b>threefour</b><b is="demo-widget"><i>five</i><i>six</i></b>')
  })

  it("does not create nested ruby or combine a selection containing an existing ruby", () => {
    const paragraph = setContent("<p><ruby>漢<rt>かん</rt></ruby>字</p>")
    $.selectRange(paragraph.querySelector("ruby")!.firstChild!, 0, paragraph.lastChild!, 1)

    expect(feature.getRubyState().canCreate).toBe(false)
    expect(feature.createRuby("かんじ", false)).toBe(false)
    expect(document.querySelectorAll("ruby")).toHaveLength(1)
  })

  it("adds a mark across inline boundaries without flattening other markup", () => {
    const paragraph = setContent("<p><i>one</i> two</p>")
    const italicText = paragraph.querySelector("i")!.firstChild as Text
    const plainText = paragraph.lastChild as Text
    $.selectRange(italicText, 1, plainText, 2)

    feature.toggleMark("b")

    expect(cleanHTML()).toBe("<p><i>o<b>ne</b></i><b> t</b>wo</p>")
    expect(feature.getState().marks).toEqual(["b", "i"])
    expect(document.getSelection()!.toString()).toBe("ne t")
  })

  it("removes a partially selected ancestor while preserving other marks and both outer sides", () => {
    const paragraph = setContent('<p><b class="authored ◆temporary"><i>abcd</i></b></p>')
    const text = paragraph.querySelector("i")!.firstChild as Text
    selectText(text, 1, 3)

    feature.toggleMark("b")

    expect(cleanHTML()).toBe('<p><b class="authored"><i>a</i></b><i>bc</i><b class="authored"><i>d</i></b></p>')
    expect(document.getSelection()!.toString()).toBe("bc")
    expect(feature.getState()).toEqual({canMark: true, marks: ["i"]})
    expect(Array.from(paragraph.querySelectorAll("b")).every(element => (
      element.classList.contains("authored")
      && !Array.from(element.classList).some(name => name.startsWith("◆"))
    ))).toBe(true)
  })

  it("removes an active mark wherever it occurs in a mixed selection", () => {
    const paragraph = setContent("<p><b>one</b> two</p>")
    $.selectRange(paragraph, 0, paragraph, paragraph.childNodes.length)

    feature.toggleMark("b")

    expect(cleanHTML()).toBe("<p>one two</p>")
    expect(document.getSelection()!.toString()).toBe("one two")
  })

  it("removes strong through the bold control and em through italic", () => {
    const paragraph = setContent("<p><strong>bold</strong> <em>italic</em></p>")
    let text = paragraph.querySelector("strong")!.firstChild as Text
    selectText(text)
    feature.toggleMark("b")
    expect(cleanHTML()).toBe("<p>bold <em>italic</em></p>")

    text = paragraph.querySelector("em")!.firstChild as Text
    selectText(text)
    feature.toggleMark("i")
    expect(cleanHTML()).toBe("<p>bold italic</p>")
  })

  it("clears all supported marks only within the selected text", () => {
    const paragraph = setContent('<p><b data-origin="external"><i>abcd</i></b></p>')
    const text = paragraph.querySelector("i")!.firstChild as Text
    selectText(text, 1, 3)

    feature.removeMarks()

    expect(cleanHTML()).toBe('<p><b data-origin="external"><i>a</i></b>bc<b data-origin="external"><i>d</i></b></p>')
    expect(document.getSelection()!.toString()).toBe("bc")
    expect(feature.getState()).toEqual({canMark: true, marks: []})
  })

  it("preserves a backwards selection after toggling", () => {
    const paragraph = setContent("<p>Text</p>")
    const text = paragraph.firstChild as Text
    $.selectRange(text, 4, text, 1)

    feature.toggleMark("u")

    const selection = document.getSelection()!
    expect(selection.toString()).toBe("ext")
    expect(selection.anchorOffset).toBeGreaterThan(selection.focusOffset)
  })

  it("toggles the span group and keeps multiple exact advanced types", () => {
    let paragraph = setContent("<p><samp>Text</samp></p>")
    selectText(paragraph.querySelector("samp")!.firstChild as Text)

    expect(feature.toggleMarkGroup("span")).toBe(true)
    expect(cleanHTML()).toBe("<p>Text</p>")
    expect(feature.toggleMarkGroup("span")).toBe(true)
    expect(cleanHTML()).toBe("<p><span>Text</span></p>")

    paragraph = document.querySelector("p")!
    selectText(paragraph.querySelector("span")!.firstChild as Text)
    expect(feature.setMarkGroup("span", ["time", "var"])).toBe(true)
    expect(cleanHTML()).toBe("<p><time><var>Text</var></time></p>")
    expect(feature.getState()).toEqual({canMark: true, marks: ["time", "var"]})
    expect(feature.setMarkGroup("span", [])).toBe(true)
    expect(cleanHTML()).toBe("<p>Text</p>")
    expect(feature.getState()).toEqual({canMark: true, marks: []})
  })

  it("enables downloads without a filename and preserves unrelated link attributes", () => {
    const paragraph = setContent('<p><a href="/file" ping="/track" rel="author" hreflang="en" type="text/plain" referrerpolicy="origin">Text</a></p>')
    const link = paragraph.querySelector("a")!
    selectText(link.firstChild as Text)
    expect(feature.getAttributeState().a?.download).toBeUndefined()
    expect(feature.setMarkAttribute("a", "download", "")).toBe(true)
    expect(link.getAttribute("download")).toBe("")
    expect(feature.getAttributeState().a?.download).toBe("")
    expect(feature.setMarkAttribute("a", "download", "file.txt")).toBe(true)
    expect(link.getAttribute("download")).toBe("file.txt")
    expect(feature.setMarkAttribute("a", "download", null)).toBe(true)
    expect(link.hasAttribute("download")).toBe(false)
    expect(feature.getAttributeState().a?.download).toBeUndefined()
    expect(link.outerHTML).toBe('<a href="/file" ping="/track" rel="author" hreflang="en" type="text/plain" referrerpolicy="origin">Text</a>')
    $.move(link.firstChild!, 1)
    expect(feature.setMarkAttribute("a", "download", "")).toBe(true)
    expect(feature.getAttributeState().a?.download).toBe("")
    expect(feature.setMarkAttribute("a", "download", null)).toBe(true)
    expect(link.hasAttribute("download")).toBe(false)
  })

  it("reads, sets, and removes mark-specific attributes", () => {
    const paragraph = setContent('<p><a href="/old" target="_blank">Text</a></p>')
    selectText(paragraph.querySelector("a")!.firstChild as Text)

    expect(feature.getAttributeState()).toEqual({
      a: {
        href: "/old",
        target: "_blank",
        ping: "",
        rel: "",
        hreflang: "",
        type: "",
        referrerpolicy: "",
      },
    })
    expect(feature.setMarkAttribute("a", "href", "/new")).toBe(true)
    expect(paragraph.querySelector("a")!.getAttribute("href")).toBe("/new")
    expect(feature.setMarkAttribute("a", "target", "")).toBe(true)
    expect(paragraph.querySelector("a")!.hasAttribute("target")).toBe(false)
    expect(() => feature.setMarkAttribute("a", "title", "ignored")).toThrow(TypeError)
  })

  it("reads, sets, and removes the abbreviation title detail", () => {
    const paragraph = setContent('<p><abbr title="Old expansion">Text</abbr></p>')
    selectText(paragraph.querySelector("abbr")!.firstChild as Text)

    expect(feature.getAttributeState()).toEqual({abbr: {title: "Old expansion"}})
    expect(feature.setMarkAttribute("abbr", "title", "New expansion")).toBe(true)
    expect(paragraph.querySelector("abbr")!.getAttribute("title")).toBe("New expansion")
    expect(feature.setMarkAttribute("abbr", "title", "")).toBe(true)
    expect(paragraph.querySelector("abbr")!.hasAttribute("title")).toBe(false)
  })
})

describe("MarkFeature span styles", () => {
  it.each([false, true])("keeps a selected canvas line after repeated formatting (backwards: %s)", backwards => {
    const paragraph = setContent('<p style="position: absolute">Heading<br><!--keep--><em>Selected line</em><br>After</p>')
    const text = paragraph.querySelector("em")!.firstChild as Text
    $.selectRange(text, backwards ? text.length : 0, text, backwards ? 0 : text.length)
    const breaks = Array.from(paragraph.querySelectorAll("br"))

    for(const size of ["24px", "32px", "18px"]) {
      expect(feature.setStyleMark("font-size", size)).toBe(true)
      expect(document.getSelection()!.toString()).toBe("Selected line")
      expect(feature.getState()).toEqual({canMark: true, marks: ["i"]})
      expect(feature.getStyleState()["font-size"]).toBe(size)
      expect($.isTextSelection).toBe(true)
      expect($.isBackwards).toBe(backwards)
      const range = document.getSelection()!.getRangeAt(0)
      expect(breaks.some(node => range.intersectsNode(node))).toBe(false)
      expect(Array.from(paragraph.querySelectorAll("br"))).toEqual(breaks)
    }
    expect(feature.toggleMark("b")).toBe(true)
    expect(feature.removeMarks()).toBe(true)
    expect(feature.getState()).toEqual({canMark: true, marks: []})
    expect(document.getSelection()!.toString()).toBe("Selected line")
    expect(cleanHTML()).toBe('<p style="position: absolute">Heading<br><!--keep-->Selected line<br>After</p>')
  })

  it("sets each style mark on a span and derives uniform values from the DOM", () => {
    const paragraph = setContent("<p>Text</p>")
    selectText(paragraph.firstChild as Text)

    feature.setStyleMark("font-family", "Arial, sans-serif")
    feature.setStyleMark("font-size", "18px")
    feature.setStyleMark("color", "#dc2626")
    feature.setStyleMark("background-color", "#fef08a")

    expect(paragraph.querySelectorAll("span")).toHaveLength(1)
    const span = paragraph.querySelector("span") as HTMLSpanElement
    expect(span.style.fontFamily).toBe("Arial, sans-serif")
    expect(span.style.fontSize).toBe("18px")
    expect(span.style.color).toBe("#dc2626")
    expect(span.style.backgroundColor).toBe("#fef08a")
    expect(feature.getState()).toEqual({canMark: true, marks: []})
    expect(feature.getStyleState()).toEqual({
      "font-family": "Arial, sans-serif",
      "font-size": "18px",
      color: "#dc2626",
      "background-color": "#fef08a",
    })
  })

  it("keeps style-only spans out of the semantic Span group", () => {
    let paragraph = setContent('<p><span style="font-size: 18px; color: red">Text</span></p>')
    selectText(paragraph.querySelector("span")!.firstChild as Text)

    expect(feature.getState()).toEqual({canMark: true, marks: []})
    expect(feature.getStyleState()).toEqual({"font-size": "18px", color: "red"})
    expect(feature.setMarkGroup("span", ["q"])).toBe(true)
    expect(paragraph.querySelector("q")!.textContent).toBe("Text")
    expect(paragraph.querySelector<HTMLSpanElement>("span")!.style.fontSize).toBe("18px")
    expect(feature.setMarkGroup("span", [])).toBe(true)
    expect(paragraph.querySelector("q")).toBeNull()
    expect(paragraph.querySelector<HTMLSpanElement>("span")!.style.fontSize).toBe("18px")

    paragraph = setContent('<p><span title="Semantic" style="font-size: 18px">Text</span></p>')
    selectText(paragraph.querySelector("span")!.firstChild as Text)
    expect(feature.getState()).toEqual({canMark: true, marks: ["span"]})
  })

  it("splits a styled span for a partial change and keeps its other styles", () => {
    const paragraph = setContent('<p><span style="color: red; font-size: 16px">abcd</span></p>')
    const text = paragraph.querySelector("span")!.firstChild as Text
    selectText(text, 1, 3)

    feature.setStyleMark("color", "blue")

    const spans = Array.from(paragraph.querySelectorAll<HTMLSpanElement>("span"))
    expect(spans.map(span => [span.textContent, span.style.color, span.style.fontSize])).toEqual([
      ["a", "red", "16px"],
      ["bc", "blue", "16px"],
      ["d", "red", "16px"],
    ])
    expect(document.getSelection()!.toString()).toBe("bc")
  })

  it.each([true, false])("applies color outside underline regardless of order (color first: %s)", colorFirst => {
    const paragraph = setContent("<p>Before selected after</p>")
    selectText(paragraph.firstChild as Text, 7, 15)

    const color = () => feature.setStyleMark("color", "red")
    const underline = () => feature.toggleMark("u")
    const commands = colorFirst ? [color, underline] : [underline, color]
    commands.forEach(command => expect(command()).toBe(true))

    expect(cleanHTML()).toBe('<p>Before <span style="color: red;"><u>selected</u></span> after</p>')
    expect(document.getSelection()!.toString()).toBe("selected")
    expect(feature.getStyleState().color).toBe("red")
    expect(feature.getState().marks).toContain("u")
  })

  it("recolors only the selected run of an existing underline", () => {
    const paragraph = setContent('<p><span style="color: blue;"><u id="note" title="Note"><em>abcd</em></u></span></p>')
    const text = paragraph.querySelector("em")!.firstChild as Text
    selectText(text, 3, 1)

    expect(feature.setStyleMark("color", "red")).toBe(true)

    const underlines = Array.from(paragraph.querySelectorAll("u"))
    expect(underlines.map(underline => [underline.innerHTML, underline.parentElement!.style.color])).toEqual([
      ["<em>a</em>", "blue"],
      ["<em>bc</em>", "red"],
      ["<em>d</em>", "blue"],
    ])
    expect(underlines.map(underline => [underline.id, underline.title])).toEqual([["note", "Note"], ["", "Note"], ["", "Note"]])
    expect(document.getSelection()!.toString()).toBe("bc")
    expect($.isBackwards).toBe(true)
    expect(feature.setStyleMark("color", "")).toBe(true)
    expect(paragraph.querySelector("p > u")?.innerHTML).toBe("<em>bc</em>")
  })

  it("preserves comments at the edges of a recolored underline", () => {
    const paragraph = setContent("<p><u><!--before-->Text<!--after--></u></p>")
    const underline = paragraph.querySelector("u")!
    const [before, text, after] = Array.from(underline.childNodes)
    selectText(text as Text)

    expect(feature.setStyleMark("color", "red")).toBe(true)

    expect(paragraph.firstElementChild?.firstChild).toBe(before)
    expect(paragraph.lastElementChild?.firstChild).toBe(after)
    expect(paragraph.querySelector("span > u")?.textContent).toBe("Text")
  })

  it("can still recolor text inside an underline with its own inline color", () => {
    const paragraph = setContent('<p><u style="color: blue">Text</u></p>')
    selectText(paragraph.querySelector("u")!.firstChild as Text)

    expect(feature.setStyleMark("color", "red")).toBe(true)

    expect(paragraph.querySelector("u")!.style.color).toBe("blue")
    expect(paragraph.querySelector("u > span")?.getAttribute("style")).toBe("color: red;")
  })

  it("removes only the chosen style and merges equivalent neighboring spans", () => {
    const paragraph = setContent('<p><span style="color: red">ab</span><span style="color: red">cd</span></p>')
    const first = paragraph.firstElementChild!.firstChild as Text
    const second = paragraph.lastElementChild!.firstChild as Text
    $.selectRange(first, 1, second, 1)

    feature.setStyleMark("color", "")

    expect(cleanHTML()).toBe('<p><span style="color: red">a</span>bc<span style="color: red">d</span></p>')
    selectText(paragraph.childNodes[1] as Text)
    feature.setStyleMark("color", "red")
    expect(cleanHTML()).toBe('<p><span style="color: red">abcd</span></p>')
  })

  it("stores style marks at a caret and applies them to newly typed text", () => {
    const paragraph = setContent("<p>ab</p>")
    $.move(paragraph.firstChild!, 1)

    feature.setStyleMark("font-size", "20px")
    const event = new InputEvent("beforeinput", {
      bubbles: true,
      cancelable: true,
      data: "X",
      inputType: "insertText",
    })
    paragraph.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe('<p>a<span style="font-size: 20px;">X</span>b</p>')
    expect(feature.getStyleState()).toEqual({"font-size": "20px"})
  })

  it("increases and decreases through the font-size presets", () => {
    const paragraph = setContent("<p>Text</p>")
    selectText(paragraph.firstChild as Text)

    expect(feature.adjustFontSize(1)).toBe(true)
    expect(paragraph.querySelector<HTMLElement>("span")!.style.fontSize).toBe("18px")
    expect(feature.adjustFontSize(-1)).toBe(true)
    expect(paragraph.querySelector<HTMLElement>("span")!.style.fontSize).toBe("16px")
  })

  it("removes semantic and span-style formatting together", () => {
    const paragraph = setContent('<p><b><span style="color: red">abcd</span></b></p>')
    const text = paragraph.querySelector("span")!.firstChild as Text
    selectText(text, 1, 3)

    feature.removeMarks()

    expect(cleanHTML()).toBe('<p><b><span style="color: red">a</span></b>bc<b><span style="color: red">d</span></b></p>')
    expect(feature.getStyleState()).toEqual({})
  })

  it("removes formatting from a style-only selection", () => {
    const paragraph = setContent('<p><span style="color: red">abcd</span></p>')
    const text = paragraph.querySelector("span")!.firstChild as Text
    selectText(text, 1, 3)

    expect(feature.removeMarks()).toBe(true)

    expect(cleanHTML()).toBe('<p><span style="color: red">a</span>bc<span style="color: red">d</span></p>')
    expect(feature.getStyleState()).toEqual({})
  })
})
