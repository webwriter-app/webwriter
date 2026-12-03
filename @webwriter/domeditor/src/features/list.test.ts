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

describe("semantic list editing", () => {
  it.each(["canvas", "slides"] as const)("keeps empty and completed %s lists as one authored object through repeated Enter", mode => {
    for(const html of ['<ul id="items"><!--keep--></ul>', '<ul id="items"><li></li></ul>', '<ul id="items"><li>Text</li></ul>', '<ul id="items"><li>First</li><li></li><li>Last</li></ul>']) {
      for(const input of ["key", "beforeinput"]) {
        document.body.className = ""
        document.body.innerHTML = html
        expect(editor.setDocumentLayout(mode, "document")).toBe(true)
        const list = document.querySelector("ul")!, parent = list.parentElement!
        const style = list.getAttribute("style"), siblings = Array.from(parent.childNodes)
        const target = list.querySelector("li:empty") ?? list.lastElementChild ?? list
        $.move(target, -1)
        for(let count = 0; count < 3; count++) {
          const previousCount = list.children.length
          const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
            : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
          document.dispatchEvent(event)
          expect(event.defaultPrevented).toBe(true)
          expect(document.querySelector("#items")).toBe(list)
          expect(Array.from(parent.childNodes)).toEqual(siblings)
          expect(list.getAttribute("style")).toBe(style)
          expect(list.children.length).toBe(previousCount + 1)
          expect(list.contains($.anchor)).toBe(true)
        }
      }
    }
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("keeps %s list toggles and paragraph conversion inside their existing list", mode => {
    document.body.innerHTML = '<ul id="items"><li>One</li><!--keep--><li>Two</li><li>Three</li></ul>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const list = document.querySelector("ul")!, parent = list.parentElement!, children = Array.from(list.childNodes), siblings = Array.from(parent.childNodes)
    const html = list.outerHTML
    $.move(list.children[1].firstChild!, 1)
    editor.features.list.toggleList("ul")
    expect(editor.features.list.unwrapSelectionToParagraphs()).toBe(true)
    expect(document.querySelector("#items")).toBe(list)
    expect(list.outerHTML).toBe(html)
    expect(Array.from(list.childNodes)).toEqual(children)
    expect(Array.from(parent.childNodes)).toEqual(siblings)
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("retains ordered, menu, and description %s list objects on Enter", mode => {
    for(const tag of ["ol", "menu", "dl"]) {
      document.body.className = ""
      document.body.innerHTML = `<${tag} id="items"><!--keep--></${tag}>`
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const list = document.querySelector("#items")!, siblings = Array.from(list.parentElement!.childNodes)
      $.move(list)
      for(let count = 0; count < 3; count++) {
        keydown("Enter")
        expect(document.querySelector("#items")).toBe(list)
        expect(Array.from(list.parentElement!.childNodes)).toEqual(siblings)
        expect(list.contains($.anchor)).toBe(true)
      }
      expect(list.children.length).toBeGreaterThan(0)
      expect(Array.from(list.children).every(item => item.matches(tag === "dl" ? "dt, dd" : "li"))).toBe(true)
    }
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("lifts an empty nested %s item within its existing outer list", mode => {
    document.body.innerHTML = '<ul id="items"><li>Owner<ul><li>First</li><li id="empty"></li><!--keep--><li>Last</li></ul></li><li>Tail</li></ul>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const list = document.querySelector("#items")!, empty = document.querySelector("#empty")!
    const style = list.getAttribute("style"), siblings = Array.from(list.parentElement!.childNodes)
    $.move(empty)
    keydown("Enter")
    expect(document.querySelector("#items")).toBe(list)
    expect(empty.parentElement).toBe(list)
    expect(list.getAttribute("style")).toBe(style)
    expect(Array.from(list.parentElement!.childNodes)).toEqual(siblings)
    expect(list.textContent).toBe("OwnerFirstLastTail")
    expect(empty.querySelector("ul")!.style.position).toBe("")
    expect(list.contains($.anchor)).toBe(true)
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("does not split a %s list through the generic parent-split command", mode => {
    document.body.innerHTML = '<ul id="items"><li><b>abcd</b></li><li>Last</li></ul>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const list = document.querySelector("ul")!, siblings = Array.from(list.parentElement!.childNodes)
    $.move(list.querySelector("b")!.firstChild!, 2)
    editor.features.manipulation.insert(undefined, 2)
    expect(document.querySelector("#items")).toBe(list)
    expect(Array.from(list.parentElement!.childNodes)).toEqual(siblings)
    expect(list.children).toHaveLength(3)
    expect(list.textContent).toBe("abcdLast")
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("nests %s items with their subtrees without copying object placement", async mode => {
    document.body.innerHTML = '<ul id="items" class="authored-object" style="color:red"><li>Owner</li><li id="moving">Moving<ul id="children"><li>Child</li></ul></li><li>Tail</li></ul>'
    expect(editor.setDocumentLayout(mode, "document")).toBe(true)
    const list = document.querySelector("#items") as HTMLElement, item = document.querySelector("#moving")!, child = document.querySelector("#children")!
    Object.assign(list.style, {left: "150px", top: "230px", width: "320px"})
    list.style.setProperty("rotate", "20deg")
    const style = list.getAttribute("style"), parent = list.parentElement!, siblings = Array.from(parent.childNodes)
    $.move(item.firstChild!, 2)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const before = cleanHTML()
    keydown("Tab")
    const nested = item.parentElement!
    expect(nested.parentElement).toBe(list.firstElementChild)
    expect(child.parentElement).toBe(item)
    expect(getComputedStyle(nested).position).not.toBe("absolute")
    expect(nested.style.width).toBe("")
    expect(nested.style.getPropertyValue("rotate")).toBe("")
    expect(getComputedStyle(nested).color).toBe("red")
    expect(nested.classList.contains("authored-object")).toBe(false)
    expect(list.getAttribute("style")).toBe(style)
    expect(Array.from(parent.childNodes)).toEqual(siblings)
    expect($.anchor).toBe(item.firstChild)
    expect($.anchorOffset).toBe(2)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const after = cleanHTML()
    editor.doc.undo(); await Promise.resolve()
    expect(cleanHTML()).toBe(before)
    editor.doc.redo(); await Promise.resolve()
    expect(cleanHTML()).toBe(after)
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    $.move(document.querySelector("#moving")!.firstChild!, 2)
    keydown("Tab", {shiftKey: true})
    expect(document.querySelector("#moving")!.parentElement).toBe(document.querySelector("#items"))
    expect(document.querySelector("#children")!.parentElement).toBe(document.querySelector("#moving"))
    document.body.className = ""
  })

  it.each(["canvas", "slides"] as const)("splits %s list items with Enter and paragraph input while retaining the positioned list", async mode => {
    for(const input of ["key", "beforeinput"]) {
      document.body.className = ""
      document.body.innerHTML = '<ul id="items"><!--keep--><li class="authored"><b>abcd</b><my-widget></my-widget></li><li>Neighbor</li></ul>'
      expect(editor.setDocumentLayout(mode, "document")).toBe(true)
      const list = document.querySelector("ul")!, text = list.querySelector("b")!.firstChild!
      const style = list.getAttribute("style"), parent = list.parentElement
      $.move(text, 2)
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      const before = cleanHTML()
      const event = input === "key" ? new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true})
        : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
      text.parentElement!.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(list.innerHTML).toBe('<!--keep--><li class="authored"><b>ab</b></li><li class="authored"><b>cd</b><my-widget></my-widget></li><li>Neighbor</li>')
      expect(list.parentElement).toBe(parent)
      expect(list.getAttribute("style")).toBe(style)
      expect(list.children[1].contains($.anchor)).toBe(true)
      editor.doc.syncFromDOM(); editor.doc.stopCapturing()
      const after = cleanHTML()
      expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
      editor.doc.undo(); await Promise.resolve()
      expect(cleanHTML()).toBe(before)
      editor.doc.redo(); await Promise.resolve()
      expect(cleanHTML()).toBe(after)
    }
    document.body.className = ""
  })

  it("transforms the virtual bullet from the list's local content origin and clears it on materialization", () => {
    document.body.innerHTML = '<ul style="box-sizing:border-box;width:200px;height:40px;padding:8px 40px;border:2px solid;transform:matrix(0,2,-2,0,0,0)"></ul>'
    const list = document.querySelector("ul")!
    const rect = vi.spyOn(list, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 200, 80, 400))
    $.move(list)
    editor.features.list.refreshSelectionPresentation()
    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.style.left).toBe("160px")
    expect(marker.style.top).toBe("284px")
    expect(marker.style.transformOrigin).toBe("0 0")
    expect(marker.style.transform).toBe("matrix(0, 2, -2, 0, 0, 0)")
    rect.mockReturnValue(new DOMRect(80, 100, 80, 400))
    window.dispatchEvent(new Event("scroll"))
    expect(marker.style.left).toBe("140px")
    expect(marker.style.top).toBe("184px")
    const input = new InputEvent("beforeinput", {inputType: "insertText", data: "A", bubbles: true, cancelable: true})
    list.dispatchEvent(input)
    editor.features.list.refreshSelectionPresentation()
    expect(marker.getAttribute("part")).toContain("virtual-list-item-hidden")
    expect(marker.style.transform).toBe("")
    expect(list.innerHTML).toBe("<li>A</li>")
    expect(cleanHTML()).not.toContain("virtual-list")
    rect.mockRestore()
  })

  it("mirrors aligned image markers into empty-list affordances and cleans them up", () => {
    document.body.innerHTML = '<ul style="--ww-list-marker-image: url(data:image/png;base64,AQID); list-style-image: var(--ww-list-marker-image)"></ul><p>Elsewhere</p>'
    $.move(document.querySelector("ul")!, 0)
    editor.features.list.refreshSelectionPresentation()
    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.style.getPropertyValue("--ww-list-marker-image")).toContain("data:image/png;base64,AQID")
    expect(marker.getAttribute("part")).toContain("virtual-list-item-image-marker")
    expect(document.querySelector("ul")!.childNodes).toHaveLength(0)
    $.move(document.querySelector("p")!.firstChild!, 0)
    editor.features.list.refreshSelectionPresentation()
    expect(marker.style.getPropertyValue("--ww-list-marker-image")).toBe("")
    expect(marker.getAttribute("part")).not.toContain("virtual-list-item-image-marker")
  })

  it("shares aligned image formatting and supports undo without changing list structure", async () => {
    document.body.innerHTML = '<ul><!--keep--><li><my-widget></my-widget>Item</li></ul>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const list = document.querySelector("ul")!
    const children = Array.from(list.childNodes)
    editor.features.manipulation.setElementStyles(list, {
      "list-style-image": "var(--ww-list-marker-image)",
      "--ww-list-marker-image": 'url("data:image/png;base64,AQID")',
    })
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(Array.from(list.childNodes)).toEqual(children)
    expect(editor.doc.body.toString()).toContain("--ww-list-marker-image")
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(document.querySelector("ul")!.getAttribute("style")).toBeNull()
    expect(document.querySelector("ul")!.innerHTML).toBe('<!--keep--><li><my-widget></my-widget>Item</li>')
    editor.doc.redo()
    await Promise.resolve()
    // Happy DOM's style parser drops custom properties containing quoted data
    // URLs when restored through setAttribute; the authored attribute is intact.
    expect(document.querySelector("ul")!.getAttribute("style")).toContain('--ww-list-marker-image: url("data:image/png;base64,AQID")')
  })

  it.each(["ul", "ol"] as const)("sets %s without unwrapping an already matching list", type => {
    document.body.innerHTML = `<${type}><li>A</li></${type}>`
    const list = document.body.firstElementChild!
    $.selectElement(list)
    expect(editor.features.list.setListType(type, [{localName: type, namespaceURI: list.namespaceURI}])).toBe(0)
    expect(document.body.firstElementChild).toBe(list)
    expect(cleanHTML()).toBe(`<${type}><li>A</li></${type}>`)
  })

  it("changes list type while preserving irregular DOM, widgets, attributes, and selection", () => {
    document.body.innerHTML = '<ul id="items" class="authored" style="list-style-type: square; color: red"><!--keep--><li>A<my-widget></my-widget></li><blockquote>unfamiliar</blockquote><li><ul><li>nested</li></ul></li></ul>'
    const list = document.body.firstElementChild!
    const text = list.querySelector("li")!.firstChild!
    const children = Array.from(list.childNodes)
    $.move(text, 1)
    expect(editor.features.list.setListType("ol", [{localName: "ul", namespaceURI: list.namespaceURI}])).toBe(1)
    const replacement = document.body.firstElementChild as HTMLElement
    expect(replacement.localName).toBe("ol")
    expect(Array.from(replacement.childNodes)).toEqual(children)
    expect(replacement.id).toBe("items")
    expect(replacement.classList.contains("authored")).toBe(true)
    expect(replacement.style.color).toBe("red")
    expect(replacement.style.listStyleType).toBe("")
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
  })

  it("rejects stale and non-list scopes without changing the current DOM", () => {
    document.body.innerHTML = "<ol><li>A</li></ol>"
    $.selectElement(document.body.firstElementChild!)
    expect(editor.features.list.setListType("ul", [{localName: "ul", namespaceURI: "http://www.w3.org/1999/xhtml"}])).toBe(0)
    expect(editor.features.list.setListType("ul", [{localName: "ol", namespaceURI: "http://www.w3.org/2000/svg"}])).toBe(0)
    expect(cleanHTML()).toBe("<ol><li>A</li></ol>")
  })

  it("converts mixed list selections together while retaining unrelated selected elements", () => {
    document.body.innerHTML = '<ul><li>A<ul><li>nested</li></ul></li></ul><ol><li>B</li></ol><p>keep</p>'
    expect(editor.setDocumentLayout("canvas", "document")).toBe(true)
    try {
      const selected = Array.from(document.body.children)
      $.selectElements(selected)
      const scopes = ["ul", "ol"].map(localName => ({localName, namespaceURI: "http://www.w3.org/1999/xhtml"}))
      expect(editor.features.list.setListType("ol", scopes)).toBe(1)
      expect(Array.from(document.body.children, element => element.localName)).toEqual(["ol", "ol", "p"])
      expect(document.body.firstElementChild!.querySelector("ul")).not.toBeNull()
      expect(document.body.lastElementChild).toBe(selected[2])
      expect($.selectedElements).toEqual(Array.from(document.body.children))
      expect(editor.features.list.setListType("ul", scopes)).toBe(2)
      expect($.selectedElements).toEqual(Array.from(document.body.children))
    }
    finally { editor.setDocumentLayout("document", "canvas") }
  })

  it("shares list type changes and supports undo and redo without editor artifacts", async () => {
    document.body.innerHTML = '<ul class="authored"><li>A</li></ul>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.selectElement(document.body.firstElementChild!)
    editor.features.list.setListType("ol", [{localName: "ul", namespaceURI: "http://www.w3.org/1999/xhtml"}])
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(editor.doc.body.toString()).toContain('<ol class="authored"><li>A</li></ol>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ul class="authored"><li>A</li></ul>')
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ol class="authored"><li>A</li></ol>')
  })

  it("supports menu as a bulleted list type", () => {
    editor.features.list.toggleList("menu")

    expect(cleanHTML()).toBe("<menu><li></li></menu>")
    expect($.anchor).toBe(document.querySelector("li"))
    expect(editor.features.list.getState().type).toBe("menu")
  })

  it.each(["ul", "ol"] as const)("inserts %s with a real first item and restores it through undo and redo", async type => {
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    editor.features.list.insertList(type)

    const inserted = `<${type}><li></li></${type}>`
    expect(cleanHTML()).toBe(inserted)
    expect($.anchor).toBe(document.querySelector("li"))
    expect($.anchorOffset).toBe(0)
    expect(editor.features.list.isVirtualSelection).toBe(false)
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    expect(sharedDOMBody(editor.doc.doc).toString()).toContain(inserted)
    editor.doc.undo(); await Promise.resolve()
    expect(cleanHTML()).toBe("<p></p>")
    editor.doc.redo(); await Promise.resolve()
    expect(cleanHTML()).toBe(inserted)
  })

  it("uses CSS anchors for the virtual item and releases its target marker when cleared", () => {
    const list = selectItemlessList()
    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.style.left).toBe("")
    expect(marker.style.top).toBe("")
    expect(hasPresentationState(list, "virtual-list-selected")).toBe(true)

    window.dispatchEvent(new Event("blur"))

    expect(marker.style.left).toBe("")
    expect(marker.style.top).toBe("")
    expect(Array.from(list.classList).some(name => name.startsWith("◆anchor-target-"))).toBe(false)
  })

  it("toggles an empty active list back to the required default paragraph", async () => {
    editor.features.list.toggleList("ul")

    editor.features.list.toggleList("ul")
    await new Promise<void>(resolve => queueMicrotask(resolve))

    expect(cleanHTML()).toBe("<p></p>")
    expect($.anchor).toBe(document.querySelector("p"))
    expect($.anchorOffset).toBe(0)
  })

  it("materializes the virtual item on text input", () => {
    selectItemlessList()
    const event = new InputEvent("beforeinput", {
      inputType: "insertText",
      data: "A",
      bubbles: true,
      cancelable: true,
    })

    document.body.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe("<ul><li>A</li></ul>")
    expect($.anchor?.textContent).toBe("A")
    expect($.anchorOffset).toBe(1)
    expect(editor.appendix.querySelector(".◆virtual-list-item")?.getAttribute("part"))
      .toContain("virtual-list-item-hidden")
    expect(editor.appendix.querySelector(".◆virtual-list-item")?.getAttribute("part"))
      .not.toMatch(/virtual-list-item-(?:ul|ol|dl)/)
  })

  it("hides the virtual marker when focus leaves the editor", () => {
    const list = selectItemlessList()
    const marker = editor.appendix.querySelector(".◆virtual-list-item")!
    expect(marker.getAttribute("part")).not.toContain("virtual-list-item-hidden")

    window.dispatchEvent(new Event("blur"))

    expect(marker.getAttribute("part")).toContain("virtual-list-item-hidden")
    expect(hasPresentationState(list, "virtual-list-selected")).toBe(false)
  })

  it.each(["ul", "ol"] as const)("converts an empty paragraph into %s with a real first item", type => {
    editor.features.list.toggleList(type)

    expect(cleanHTML()).toBe(`<${type}><li></li></${type}>`)
    expect($.anchor).toBe(document.querySelector("li"))
    expect($.anchorOffset).toBe(0)
    expect(editor.features.list.isVirtualSelection).toBe(false)
  })

  it("preserves an empty paragraph's attributes on its list item", () => {
    document.body.innerHTML = '<p id="empty" lang="de"></p>'
    $.move(document.querySelector("p")!)
    editor.features.list.toggleList("ul")
    expect(cleanHTML()).toBe('<ul><li id="empty" lang="de"></li></ul>')
  })

  it("materializes the virtual item before a modified Enter inserts a break", () => {
    selectItemlessList()

    keydown("Enter", {altKey: true})

    expect(cleanHTML()).toBe("<ul><li><br><br></li></ul>")
  })

  it("uses Shift+Enter for a soft break instead of creating another list item", () => {
    document.body.innerHTML = "<ul><li>AB</li></ul>"
    $.move(document.querySelector("li")!.firstChild!, 1)

    keydown("Enter", {shiftKey: true})

    expect(cleanHTML()).toBe("<ul><li>A<br>B</li></ul>")
    expect(document.querySelectorAll("li")).toHaveLength(1)
  })

  it("materializes a virtual item before Shift+Enter inserts a soft break", () => {
    selectItemlessList()

    keydown("Enter", {shiftKey: true})

    expect(cleanHTML()).toBe("<ul><li><br><br></li></ul>")
  })

  it("materializes the virtual item before Alt+Shift+Enter inserts a word break", () => {
    selectItemlessList()

    keydown("Enter", {altKey: true, shiftKey: true})

    expect(cleanHTML()).toBe("<ul><li><wbr></li></ul>")
  })

  it("uses the primary modifier to split the containing list", () => {
    document.body.innerHTML = '<ol id="steps" start="4"><li>AB</li></ol>'
    $.move(document.querySelector("li")!.firstChild!, 1)

    keydown("Enter", {ctrlKey: true, metaKey: true})

    expect(cleanHTML()).toBe('<ol id="steps" start="4"><li>A</li></ol><ol start="5"><li>B</li></ol>')
  })

  it("uses Enter to create a real empty item, then exits a top-level list", () => {
    document.body.innerHTML = "<ul><li>A</li></ul>"
    $.move(document.querySelector("li")!.firstChild!, -1)

    keydown("Enter")

    const empty = document.querySelectorAll("li")[1]
    expect(cleanHTML()).toBe("<ul><li>A</li><li></li></ul>")
    expect($.anchor).toBe(empty)
    expect($.anchorOffset).toBe(0)
    expect(editor.appendix.querySelector(".◆virtual-list-item")?.getAttribute("part"))
      .toContain("virtual-list-item-hidden")

    keydown("Enter")

    const paragraph = document.querySelector("ul + p")!
    expect(cleanHTML()).toBe("<ul><li>A</li></ul><p></p>")
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
  })

  it("keeps a visible empty-item caret after a nonempty item", () => {
    document.body.innerHTML = "<ul><li>A</li></ul>"
    const list = document.querySelector("ul")!
    const item = document.querySelector("li")!
    Object.defineProperty(item, "getBoundingClientRect", {
      value: () => ({left: 80, right: 180, top: 20, bottom: 40, width: 100, height: 20, x: 80, y: 20, toJSON() { return {} }}),
    })
    Object.defineProperty(list, "getBoundingClientRect", {
      value: () => ({left: 20, right: 300, top: 20, bottom: 40, width: 280, height: 20, x: 20, y: 20, toJSON() { return {} }}),
    })
    $.move(item.firstChild!, 1)

    keydown("Enter")
    editor.features.selection.processSelection()

    const empty = document.querySelectorAll("li")[1]
    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect($.anchor).toBe(empty)
    expect(empty.matches(":empty")).toBe(true)
    expect(marker.getAttribute("part")).toContain("virtual-list-item-hidden")
    expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
    expect(editor.features.selection.selectionCaret?.getAttribute("part") ?? "selection-caret-hidden")
      .toContain("selection-caret-hidden")
  })

  it("uses and clears a shadow caret for an empty inside list item", () => {
    document.body.innerHTML = '<ul style="list-style-position: inside"><li>Text</li><li></li></ul><p>Elsewhere</p>'
    const item = document.querySelectorAll("li")[1]!
    Object.defineProperty(item, "getClientRects", {value: () => [{left: 80, right: 280, top: 40, bottom: 60}]})
    Object.defineProperty(item, "getBoundingClientRect", {value: () => ({left: 80, right: 280, top: 40, bottom: 60, height: 20})})
    $.move(item, 0)
    editor.features.list.refreshSelectionPresentation()
    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(hasPresentationState(item, "list-empty-caret")).toBe(true)
    expect(marker.getAttribute("part")).toContain("virtual-list-item-caret-only")
    expect(editor.toHTML(true)).not.toContain("◆")
    $.move(document.querySelector("p")!.firstChild!, 0)
    editor.features.list.refreshSelectionPresentation()
    expect(hasPresentationState(item, "list-empty-caret")).toBe(false)
    expect(marker.getAttribute("part")).toContain("virtual-list-item-hidden")
  })

  it("matches the authored marker style for an empty list", async () => {
    document.body.innerHTML = '<ul style="list-style-type: square;"></ul>'
    $.move(document.querySelector("ul")!)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.style.listStyleType).toBe("square")
    expect(marker.getAttribute("value")).toBeNull()
  })

  it.each(["ul", "ol", "menu"])("mirrors and clears the inside marker position for an empty %s", type => {
    document.body.innerHTML = `<${type} style="list-style-position: inside"></${type}><p>Elsewhere</p>`
    $.move(document.querySelector(type)!, 0)
    editor.features.list.refreshSelectionPresentation()
    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    const caret = marker.querySelector<HTMLElement>(".◆virtual-list-caret")!
    expect(marker.style.listStylePosition).toBe("inside")
    expect(marker.getAttribute("part")).toContain("virtual-list-item-inside")
    expect(caret.getAttribute("part")).toContain("virtual-list-caret-inside")
    $.move(document.querySelector("p")!.firstChild!, 0)
    editor.features.list.refreshSelectionPresentation()
    expect(marker.style.listStylePosition).toBe("")
    expect(marker.getAttribute("part")).not.toContain("virtual-list-item-inside")
    expect(caret.getAttribute("part")).not.toContain("virtual-list-caret-inside")
  })

  it("uses the authored start value for an empty ordered list", async () => {
    document.body.innerHTML = '<ol start="4"></ol>'
    $.move(document.querySelector("ol")!)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.getAttribute("value")).toBe("4")
  })

  it("starts an empty reversed ordered list at one", async () => {
    document.body.innerHTML = '<ol reversed></ol>'
    $.move(document.querySelector("ol")!)
    document.dispatchEvent(new Event("selectionchange"))
    await Promise.resolve()

    const marker = editor.appendix.querySelector<HTMLElement>(".◆virtual-list-item")!
    expect(marker.getAttribute("value")).toBe("1")
  })

  it("uses normal gap selections above, between, and after real list items", async () => {
    document.body.innerHTML = "<ul><li>A</li><li>B</li></ul>"
    const list = document.querySelector("ul")!
    for(const offset of [0, 1, 2]) {
      $.move(list, offset)
      document.dispatchEvent(new Event("selectionchange"))
      await Promise.resolve()
      editor.features.selection.processSelection()

      expect(editor.appendix.querySelector(".◆virtual-list-item")?.getAttribute("part"))
        .toContain("virtual-list-item-hidden")
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
      expect(editor.features.selection.selectionCaret?.getAttribute("part"))
        .not.toContain("selection-caret-hidden")
    }
  })

  it("nests with Tab, leaves the first item in place, and outdents with Shift-Tab", () => {
    document.body.innerHTML = "<ul><li>A</li><li>B</li></ul>"
    const [first, second] = Array.from(document.querySelectorAll("li"))

    $.move(first.firstChild!, -1)
    expect(keydown("Tab").defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe("<ul><li>A</li><li>B</li></ul>")

    $.move(second.firstChild!, -1)
    const secondText = second.firstChild
    keydown("Tab")
    expect(cleanHTML()).toBe("<ul><li>A<ul><li>B</li></ul></li></ul>")
    expect($.anchor).toBe(secondText)
    expect($.anchorOffset).toBe(1)

    keydown("Tab", {shiftKey: true})
    expect(cleanHTML()).toBe("<ul><li>A</li><li>B</li></ul>")
    expect($.anchor).toBe(secondText)
    expect($.anchorOffset).toBe(1)
  })

  it.each(["ul", "ol", "menu", "dl"].flatMap(type => [0, 1, 2].flatMap(depth =>
    [1, 2].map(offset => ({type, depth, offset})))))("creates a deeper item from $type gaps (depth: $depth, offset: $offset)", ({type, depth, offset}) => {
    const content = type === "dl" ? '<dt>A</dt><!--keep--><dd>B</dd>' : '<li>A</li><!--keep--><li>B</li>'
    let html = `<${type} id="gap">${content}</${type}>`
    for(let level = 0; level < depth; level++) html = type === "dl"
      ? `<dl><dt>Owner</dt><dd>${html}</dd></dl>` : `<${type}><li>Owner${html}</li></${type}>`
    document.body.innerHTML = html
    const list = document.querySelector<HTMLElement>("#gap")!
    const [first, second] = Array.from(list.children)
    $.move(list, offset === 1 ? 2 : list.childNodes.length)

    expect(keydown("Tab").defaultPrevented).toBe(true)

    const owner = offset === 1 ? first : second
    const item = owner.querySelector(`${type} > :is(li, dt, dd)`)!
    expect(item).not.toBeNull()
    expect(item.childNodes).toHaveLength(0)
    expect($.anchor).toBe(item)
    expect($.anchorOffset).toBe(0)
    expect(Array.from(list.children)).toEqual([first, second])
    expect(list.innerHTML).toContain("<!--keep-->")
    expect(cleanHTML()).not.toContain("◆")
  })

  it("appends a gap-created item to an existing sublist without moving other items", () => {
    document.body.innerHTML = '<ul><li>A<ul id="children"><li>Child</li></ul></li><li>B</li></ul>'
    const list = document.querySelector("ul")!, nested = document.querySelector("#children")!
    $.move(list, 1)

    editor.features.list.actions.indentListItems({type: "indentListItems"})

    expect(cleanHTML()).toBe('<ul><li>A<ul id="children"><li>Child</li><li></li></ul></li><li>B</li></ul>')
    expect($.anchor).toBe(nested.lastElementChild)
  })

  it("leaves gaps without a preceding item unchanged, including inside nested lists", () => {
    for(const content of ["", "<li>A</li><li>B</li>"]) {
      document.body.innerHTML = `<ul><li>Previous</li><li>Owner<ul id="gap"><!--keep-->${content}</ul></li></ul>`
      const list = document.querySelector("#gap")!, before = cleanHTML()
      $.move(list, 1)

      expect(keydown("Tab").defaultPrevented).toBe(true)

      expect(cleanHTML()).toBe(before)
      expect($.anchor).toBe(list)
      expect($.anchorOffset).toBe(1)
    }
  })

  it("ignores gaps inside atomic widgets", () => {
    document.body.innerHTML = '<my-widget><ul><li>A</li><li>B</li></ul></my-widget>'
    $.move(document.querySelector("ul")!, 1)
    const before = cleanHTML()

    editor.features.list.indentItems()

    expect(cleanHTML()).toBe(before)
  })

  it("does not dedent the parent item from a gap in a nonempty nested list", () => {
    document.body.innerHTML = '<ul><li>Previous</li><li>Owner<ul><li>A</li><li>B</li></ul></li></ul>'
    const list = document.querySelector("ul ul")!, before = cleanHTML()
    $.move(list, 1)

    expect(keydown("Tab", {shiftKey: true}).defaultPrevented).toBe(true)

    expect(cleanHTML()).toBe(before)
    expect($.anchor).toBe(list)
    expect($.anchorOffset).toBe(1)
  })

  it.each(["ul", "ol", "menu"])("keeps sibling order through repeated %s dedent/indent cycles", type => {
    document.body.innerHTML = `<${type}><li>Owner<${type} id="children" class="authored"><li>First</li><li><b>Middle</b></li><!--keep--><li><my-widget></my-widget>Last</li></${type}></li></${type}>`
    const children = document.querySelector("#children")!, middle = document.querySelector("b")!.parentElement!
    const text = middle.firstChild!.firstChild!, widget = document.querySelector("my-widget")!
    const before = cleanHTML()
    $.move(text, 3)

    for(let cycle = 0; cycle < 3; cycle++) {
      keydown("Tab", {shiftKey: true})
      expect(middle.parentElement).toBe(document.body.firstElementChild)
      keydown("Tab")

      expect(cleanHTML()).toBe(before)
      expect(document.querySelector("#children")).toBe(children)
      expect(document.querySelector("my-widget")).toBe(widget)
      expect($.anchor).toBe(text)
      expect($.anchorOffset).toBe(3)
    }
  })

  it.each(['start="4" type="a"', 'reversed', 'reversed start="8"'])("restores ordered continuations with %s", attributes => {
    for(const value of ["", ' value="2"']) {
      document.body.innerHTML = `<ol><li>Owner<ol ${attributes}><li>First</li><li>Middle</li><li${value}>Last</li></ol></li></ol>`
      const middle = document.querySelector("ol ol li + li")!
      const before = cleanHTML()
      $.move(middle.firstChild!, 2)

      for(let cycle = 0; cycle < 3; cycle++) {
        editor.features.list.actions.outdentListItems({type: "outdentListItems"})
        editor.features.list.actions.indentListItems({type: "indentListItems"})
        expect(cleanHTML()).toBe(before)
      }
    }
  })

  it.each([false, true])("restores selected runs through repeated dedent/indent (backward: %s)", backward => {
    document.body.innerHTML = '<ul><li>Owner<ul><li>First</li><li>Middle</li><li>Next</li><!--keep--><li>Last</li></ul></li></ul>'
    const list = document.querySelector("ul ul")!, before = cleanHTML()
    $.selectRange(list, backward ? 3 : 1, list, backward ? 1 : 3)

    for(let cycle = 0; cycle < 3; cycle++) {
      keydown("Tab", {shiftKey: true})
      keydown("Tab")
      expect(cleanHTML()).toBe(before)
      expect($.anchor).toBe(list)
      expect($.anchorOffset).toBe(backward ? 3 : 1)
      expect($.focus).toBe(list)
      expect($.focusOffset).toBe(backward ? 1 : 3)
    }
  })

  it.each(["ul", "ol"])("keeps distinct %s descendant containers and their sibling order when they cannot be joined", type => {
    document.body.innerHTML = `<ul><li>Owner<ul class="first"><li>First</li></ul></li><li>Middle<${type} id="distinct" lang="de"><!--keep--><li>Last</li></${type}></li></ul>`
    const middle = document.querySelector("body > ul > li + li")!, child = document.querySelector("#distinct")!
    $.move(middle.firstChild!, 2)
    keydown("Tab")
    const nested = cleanHTML()

    for(let cycle = 0; cycle < 3; cycle++) {
      expect(cleanHTML()).toBe(nested)
      expect(document.querySelector("#distinct")).toBe(child)
      expect(child.getAttribute("lang")).toBe("de")
      expect(child.innerHTML).toContain("<!--keep-->")
      keydown("Tab", {shiftKey: true})
      expect(middle.parentElement).toBe(document.body.firstElementChild)
      expect(child.parentElement).toBe(middle)
      keydown("Tab")
    }
  })

  it("preserves an authored empty descendant list when nesting its parent", () => {
    document.body.innerHTML = '<ul><li>Owner<ul><li>First</li></ul></li><li>Middle<ul><!--keep--></ul></li></ul>'
    const middle = document.querySelector("body > ul > li + li")!, empty = middle.querySelector("ul")!
    $.move(middle.firstChild!, 2)

    keydown("Tab")

    expect(empty.isConnected).toBe(true)
    expect(empty.parentElement).toBe(document.querySelector("body > ul > li"))
    expect(empty.innerHTML).toBe("<!--keep-->")
  })

  it("shares a gap-created item and restores it through undo and redo without editor artifacts", async () => {
    document.body.innerHTML = '<ul><li>Owner<ul><li><my-widget></my-widget>A</li><!--keep--><li>B</li></ul></li></ul>'
    const before = cleanHTML()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(document.querySelector("ul ul")!, 2)

    keydown("Tab")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    const changed = cleanHTML()
    expect(changed).toBe('<ul><li>Owner<ul><li><my-widget></my-widget>A<ul><li></li></ul></li><!--keep--><li>B</li></ul></li></ul>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    expect(editor.doc.body.toString()).toContain("<ul><li></li></ul>")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(before)
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(changed)
  })

  it("shares rejoined list continuations with undo and redo", async () => {
    document.body.innerHTML = '<ul><li>Owner<ul id="children"><li>First</li><li>Middle</li><!--keep--><li>Last</li></ul></li></ul>'
    const before = cleanHTML()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(document.querySelector("ul ul li + li")!.firstChild!, 2)
    keydown("Tab", {shiftKey: true})
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const outdented = cleanHTML()

    keydown("Tab")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    expect(cleanHTML()).toBe(before)
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(outdented)
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(before)
  })

  it.each(["ul", "ol", "menu"])("splits %s text and inline marks at the caret", type => {
    document.body.innerHTML = `<${type}><li id="original" class="authored"><b>Hello World</b><!--keep--><my-widget></my-widget></li></${type}>`
    const widget = document.querySelector("my-widget")!
    $.move(document.querySelector("b")!.firstChild!, 6)
    keydown("Enter")
    expect(cleanHTML()).toBe(`<${type}><li id="original" class="authored"><b>Hello </b></li><li class="authored"><b>World</b><!--keep--><my-widget></my-widget></li></${type}>`)
    expect(document.querySelectorAll("li")[1].querySelector("my-widget")).toBe(widget)
    expect($.anchor?.textContent).toBe("World")
    expect($.anchorOffset).toBe(0)
  })

  it("splits converted paragraph items through their wrappers on Enter and beforeinput", () => {
    for(const input of ["keydown", "beforeinput"]) {
      document.body.innerHTML = '<ol type="a"><li><p><em>Hello World</em></p><p>Next paragraph</p></li><li>Last</li></ol>'
      $.move(document.querySelector("em")!.firstChild!, 6)
      const event = input === "keydown" ? keydown("Enter")
        : new InputEvent("beforeinput", {inputType: "insertParagraph", bubbles: true, cancelable: true})
      if(input === "beforeinput") document.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      expect(cleanHTML()).toBe('<ol type="a"><li><p><em>Hello </em></p></li><li><p><em>World</em></p><p>Next paragraph</p></li><li>Last</li></ol>')
      expect($.anchor?.textContent).toBe("World")
    }
  })

  it("replaces a backward text selection before splitting and exits an empty wrapped item", () => {
    document.body.innerHTML = '<ul><li><p>Hello dear World</p></li></ul>'
    const text = document.querySelector("p")!.firstChild!
    $.selectRange(text, 11, text, 6)
    keydown("Enter")
    expect(cleanHTML()).toBe('<ul><li><p>Hello </p></li><li><p>World</p></li></ul>')
    document.body.innerHTML = '<ul><li><p><br></p></li></ul>'
    $.move(document.querySelector("p")!, 0)
    keydown("Enter")
    expect(cleanHTML()).toBe('<p></p>')
  })

  it.each([false, true])("nests and outdents every text-selected item (backward: %s)", backward => {
    document.body.innerHTML = '<ol type="a"><li>A</li><li><p>B</p></li><li><b>C</b></li><li>D</li></ol>'
    const b = document.querySelector("p")!.firstChild!, c = document.querySelector("b")!.firstChild!
    backward ? $.selectRange(c, 1, b, 0) : $.selectRange(b, 0, c, 1)
    keydown("Tab")
    expect(cleanHTML()).toBe('<ol type="a"><li>A<ol type="a"><li><p>B</p></li><li><b>C</b></li></ol></li><li>D</li></ol>')
    expect($.anchor).toBe(backward ? c : b)
    expect($.focus).toBe(backward ? b : c)
    keydown("Tab", {shiftKey: true})
    expect(cleanHTML()).toBe('<ol type="a"><li>A</li><li><p>B</p></li><li><b>C</b></li><li>D</li></ol>')
  })

  it("nests item ranges anchored on the list without CSS indentation", () => {
    document.body.innerHTML = '<ul><li>A</li><!--keep--><li>B</li><li>C</li><li>D</li></ul>'
    const list = document.querySelector("ul")!
    $.selectRange(list, 2, list, 4)
    keydown("Tab")
    expect(cleanHTML()).toBe('<ul><li>A<ul><li>B</li><li>C</li></ul></li><!--keep--><li>D</li></ul>')
    keydown("Tab", {shiftKey: true})
    expect(Array.from(list.querySelectorAll(":scope > li"), item => item.textContent)).toEqual(["A", "B", "C", "D"])
    expect(list.querySelector("[style]")).toBeNull()
    expect(list.innerHTML).toContain("<!--keep-->")
  })

  it("keeps existing descendant lists at their depth when their parent is indented", () => {
    document.body.innerHTML = '<ul><li>A</li><li>B<ul id="children" class="authored"><!--keep--><li>C<ul><li>D</li></ul></li></ul></li></ul>'
    const children = document.querySelector("#children")!, c = children.querySelector("li")!
    $.move(document.querySelectorAll("li")[1].firstChild!, 1)
    keydown("Tab")
    expect(cleanHTML()).toBe('<ul><li>A<ul id="children" class="authored"><li>B</li><!--keep--><li>C<ul><li>D</li></ul></li></ul></li></ul>')
    expect(document.querySelector("#children")).toBe(children)
    expect(c.parentElement).toBe(children)
    expect($.anchor?.textContent).toBe("B")
  })

  it("retains descendant containers beside existing sublists while nesting multiple parents", () => {
    document.body.innerHTML = '<ul><li>A<ul><li>X</li></ul></li><li>B<ol id="children" type="a"><li>C</li></ol></li><li>D</li></ul>'
    const list = document.querySelector("ul")!
    $.selectRange(list, 1, list, 3)
    editor.features.list.actions.indentListItems({type: "indentListItems"})
    expect(cleanHTML()).toBe('<ul><li>A<ul><li>X</li><li>B</li></ul><ol id="children" type="a"><li>C</li></ol><ul><li>D</li></ul></li></ul>')
  })

  it("outdents a selected run in order, retaining following items as descendants", () => {
    document.body.innerHTML = '<ul><li>A<ul><!--keep--><li>B</li><li>C</li><li>D</li></ul></li><li>E</li></ul>'
    const inner = document.querySelector("ul ul")!
    $.selectRange(inner, 1, inner, 3)
    editor.features.list.actions.outdentListItems({type: "outdentListItems"})
    expect(cleanHTML()).toBe('<ul><li>A<ul><!--keep--></ul></li><li>B</li><li>C<ul><li>D</li></ul></li><li>E</li></ul>')
  })

  it("excludes an item touched only by the selection's ending text boundary", () => {
    document.body.innerHTML = '<ul><li>A</li><li>B</li><li><b>C</b></li></ul>'
    const items = Array.from(document.querySelectorAll("li"))
    $.selectRange(items[1].firstChild!, 0, items[2].firstChild!.firstChild!, 0)
    keydown("Tab")
    expect(cleanHTML()).toBe('<ul><li>A<ul><li>B</li></ul></li><li><b>C</b></li></ul>')
  })

  it("resolves selections inside wrapped nested lists without moving their ancestor item", () => {
    document.body.innerHTML = '<ul><li>A<blockquote title="keep"><ul><li>B</li><li>C</li></ul></blockquote></li><li>D</li></ul>'
    const list = document.querySelector("blockquote ul")!, ancestor = document.querySelector("body > ul > li")!
    $.selectRange(list.querySelector("li + li")!.firstChild!, 0, list.querySelector("li + li")!.firstChild!, 1)
    keydown("Tab")
    expect(list.querySelector("li > ul > li")?.textContent).toBe("C")
    expect(ancestor.parentElement).toBe(document.querySelector("body > ul"))
    expect(document.querySelector("blockquote")?.getAttribute("title")).toBe("keep")
    keydown("Tab", {shiftKey: true})
    keydown("Tab", {shiftKey: true})
    expect(Array.from(document.querySelector("body > ul")!.children, item => item.textContent)).toEqual(["AB", "C", "D"])
    expect(document.querySelector("blockquote")?.getAttribute("title")).toBe("keep")
  })

  it("preserves disjoint element selections while indenting their owning items", () => {
    document.body.innerHTML = '<ul><li>A</li><li><p>B</p></li><li>C</li><li><p>D</p></li></ul>'
    editor.setDocumentLayout("canvas", "document")
    try {
      const paragraphs = Array.from(document.querySelectorAll("p"))
      $.selectElements(paragraphs)
      editor.features.list.indentItems()
      expect(document.querySelectorAll("body > ul > li > ul > li")).toHaveLength(2)
      expect($.selectedElements).toEqual(paragraphs)
    }
    finally { editor.setDocumentLayout("document", "canvas") }
  })

  it("splits an explicitly numbered item without copying its number override", () => {
    document.body.innerHTML = '<ol type="a"><li value="7">AB</li></ol>'
    $.move(document.querySelector("li")!.firstChild!, 1)
    keydown("Enter")
    expect(cleanHTML()).toBe('<ol type="a"><li value="7">A</li><li>B</li></ol>')
  })

  it("handles whole-list selections and first-item runs without paragraph indentation", () => {
    document.body.innerHTML = '<ul><li><p>A</p></li><li><p>B</p></li></ul>'
    const list = document.querySelector("ul")!, before = cleanHTML()
    $.selectElement(list)
    expect(keydown("Tab").defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe(before)
    $.selectRange(list, 0, list, 2)
    keydown("Tab")
    expect(cleanHTML()).toBe(before)
  })

  it("ignores list-like widget internals and uses replacement items from the current DOM", () => {
    document.body.innerHTML = '<my-widget><ul><li>A</li><li>B</li></ul></my-widget><ul><li>C</li><li>D</li></ul>'
    $.move(document.querySelector("my-widget li + li")!.firstChild!)
    editor.features.list.indentItems()
    expect(document.querySelector("my-widget ul ul")).toBeNull()
    const list = document.querySelector("body > ul")!
    list.lastElementChild!.outerHTML = '<li><b>Replacement</b></li>'
    $.move(list.querySelector("b")!.firstChild!, 3)
    editor.features.list.indentItems()
    expect(list.querySelector("ul b")?.textContent).toBe("Replacement")
    expect($.anchorOffset).toBe(3)
  })

  it.each(["item", "gap"])("uses the current predecessor at a selected %s after a remote insertion and keeps that remote edit on undo", async point => {
    document.body.innerHTML = '<ul><li>A</li><li id="local">B</li></ul>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(document.querySelector("#local")!.firstChild!, 1)
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const list = sharedDOMBody(remote).get(0) as Y.XmlElement
      const inserted = new Y.XmlElement("li")
      inserted.insert(0, [new Y.XmlText("Remote")])
      remote.transact(() => list.insert(1, [inserted]))
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote, Y.encodeStateVector(editor.doc.doc)), "remote-client")
      await new Promise<void>(resolve => setTimeout(resolve))
      // Re-read the editing point just as the host selection bridge does.
      if(point === "gap") $.move(document.querySelector("ul")!, 2)
      else $.move(document.querySelector("#local")!.firstChild!, 1)
      editor.features.list.indentItems()
      editor.doc.syncFromDOM()
      editor.doc.stopCapturing()
      expect(cleanHTML()).toBe(point === "gap"
        ? '<ul><li>A</li><li>Remote<ul><li></li></ul></li><li id="local">B</li></ul>'
        : '<ul><li>A</li><li>Remote<ul><li id="local">B</li></ul></li></ul>')
      editor.doc.undo()
      await Promise.resolve()
      expect(cleanHTML()).toBe('<ul><li>A</li><li>Remote</li><li id="local">B</li></ul>')
    }
    finally { remote.destroy() }
  })

  it("shares item nesting and splitting with undo and redo without editor artifacts", async () => {
    document.body.innerHTML = '<ol type="a"><li>A</li><li><p>Hello World</p></li><li>C</li></ol>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(document.querySelector("p")!.firstChild!, 6)
    keydown("Enter")
    editor.features.list.indentItems()
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const changed = cleanHTML()
    expect(changed).toContain('<ol type="a"><li><p>World</p></li></ol>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ol type="a"><li>A</li><li><p>Hello World</p></li><li>C</li></ol>')
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe(changed)
  })

  it("promotes a nested real empty item by one level with Enter", () => {
    document.body.innerHTML = "<ul><li>A<ul><li>B</li></ul></li></ul>"
    const innerItem = document.querySelector("ul ul li")!
    $.move(innerItem.firstChild!, -1)

    keydown("Enter")

    keydown("Enter")

    const promoted = document.querySelector("ul > li + li")!
    expect($.anchor).toBe(promoted)
    expect($.anchorOffset).toBe(0)
    expect(promoted.matches(":empty")).toBe(true)
    expect(cleanHTML()).toBe("<ul><li>A<ul><li>B</li></ul></li><li></li></ul>")

    keydown("Enter")
    const paragraph = document.querySelector("ul + p")!
    expect(cleanHTML()).toBe("<ul><li>A<ul><li>B</li></ul></li></ul><p></p>")
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
  })

  it("nests and outdents a newly inserted real empty item without losing its caret", () => {
    document.body.innerHTML = "<ul><li>A</li></ul>"
    $.move(document.querySelector("li")!.firstChild!, 1)

    keydown("Enter")
    const empty = document.querySelectorAll("li")[1]
    keydown("Tab")
    expect(cleanHTML()).toBe("<ul><li>A<ul><li></li></ul></li></ul>")
    expect($.anchor).toBe(empty)
    expect($.anchorOffset).toBe(0)

    keydown("Tab", {shiftKey: true})
    expect(cleanHTML()).toBe("<ul><li>A</li><li></li></ul>")
    expect($.anchor).toBe(empty)
    expect($.anchorOffset).toBe(0)
  })

  it.each([
    ["<ul><li>First</li><li id='last'>Last</li><!--keep--></ul>", "li"],
    ["<ol start='5'><li value='8'><p id='last'>Last</p></li></ol>", "p"],
    ["<ul><li>Outer<ul><li id='last'>Last</li></ul></li></ul>", "li"],
    ["<dl><div><dt>Term</dt><dd id='last'>Last</dd></div></dl>", "dd"],
  ])("joins a following paragraph into the last %s text block", (markup, tag) => {
    document.body.innerHTML = markup + "<!--between--><p><em>More</em><!--inside--></p>"
    const list = document.body.firstElementChild!, last = document.querySelector<HTMLElement>("#last")!
    const paragraph = document.body.lastElementChild!, mark = paragraph.firstElementChild!
    $.move(mark.firstChild!, 0)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = cleanHTML()

    expect(keydown("Backspace").defaultPrevented).toBe(true)
    expect(document.body.firstElementChild).toBe(list)
    expect(paragraph.isConnected).toBe(false)
    expect(last.localName).toBe(tag)
    expect(last.innerHTML).toBe("Last<em>More</em><!--inside-->")
    expect(last.firstElementChild).toBe(mark)
    const caret = $.range.cloneRange()
    caret.setStart(last, 0)
    expect($.range.collapsed && caret.toString()).toBe("Last")
    expect(document.body.lastChild!.nodeValue).toBe("between")

    editor.doc.syncFromDOM()
    const after = cleanHTML()
    editor.doc.undo()
    expect(cleanHTML()).toBe(before)
    editor.doc.redo()
    expect(cleanHTML()).toBe(after)
  })

  it.each([
    "<ul><li>Last</li></ul><p id='authored'>More</p>",
    "<ul><li><figure><figcaption>Authored</figcaption></figure></li></ul><p>More</p>",
    "<ul><li contenteditable='false'>Last</li></ul><p>More</p>",
    "<ul><li>Last</li></ul>Unwrapped text<p>More</p>",
  ])("preserves authored content when a paragraph cannot join the final list item", html => {
    document.body.innerHTML = html
    const paragraph = document.body.lastElementChild!
    $.move(paragraph.firstChild!, 0)
    const before = cleanHTML()

    expect(keydown("Backspace").defaultPrevented).toBe(true)
    expect(cleanHTML()).toBe(before)
    expect(paragraph.contains($.anchor)).toBe(true)
  })

  it("outdents a newly nested empty item on the first Backspace", async () => {
    document.body.innerHTML = "<ul><li>A</li></ul>"
    $.move(document.querySelector("li")!.firstChild!, 1)
    keydown("Enter")
    keydown("Tab")
    const empty = document.querySelector("ul ul li")!
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()

    keydown("Backspace")

    expect(cleanHTML()).toBe("<ul><li>A</li><li></li></ul>")
    expect($.anchor).toBe(empty)
    expect($.anchorOffset).toBe(0)
    expect(editor.features.list.isVirtualSelection).toBe(false)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe("<ul><li>A<ul><li></li></ul></li></ul>")
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe("<ul><li>A</li><li></li></ul>")
  })

  it("outdents the final empty item of a mixed-type nested list without removing its neighbors", () => {
    document.body.innerHTML = '<ol><li>A<blockquote><ul class="authored"><li>B</li><!--keep--><li><p><!--empty--><span><br></span></p></li></ul></blockquote></li><li>C</li></ol>'
    const inner = document.querySelector("ul")!
    const empty = inner.lastElementChild!
    const span = empty.querySelector("span")!
    $.move(span)

    keydown("Backspace")

    expect(cleanHTML()).toBe('<ol><li>A<blockquote><ul class="authored"><li>B</li><!--keep--></ul></blockquote></li><li><p><!--empty--><span><br></span></p></li><li>C</li></ol>')
    expect($.anchor).toBe(span)
    expect(document.querySelector("ul")).toBe(inner)
    expect(editor.features.list.isVirtualSelection).toBe(false)
  })

  it("retains comments and whitespace when removing an emptied sublist", () => {
    document.body.innerHTML = "<ul><li>A<ul>\n<!--before--><li></li><!--after-->\n</ul></li></ul>"
    const nested = document.querySelector("ul ul")!
    const item = nested.querySelector("li")!
    const trivia = Array.from(nested.childNodes).filter(node => node !== item)
    $.move(item)

    keydown("Backspace")

    expect(cleanHTML()).toBe("<ul><li>A\n<!--before--><!--after-->\n</li><li></li></ul>")
    expect(Array.from(document.querySelector("li")!.childNodes).slice(1)).toEqual(trivia)
    expect($.anchor).toBe(item)
    expect(editor.features.list.isVirtualSelection).toBe(false)
  })

  it("keeps an item that contains a widget at its current list level", () => {
    document.body.innerHTML = '<ul><li>A<ul><li><test-widget></test-widget></li></ul></li></ul>'
    const empty = document.querySelector("ul ul li")!
    $.move(empty)

    keydown("Backspace")

    expect(cleanHTML()).toBe('<ul><li>A<ul><li><test-widget></test-widget></li></ul></li></ul>')
  })

  it("splits a top-level list when an empty item exits between real items", () => {
    document.body.innerHTML = "<ul><li>A</li><li>B</li></ul>"
    $.move(document.querySelector("li")!.firstChild!, 1)

    keydown("Enter")
    expect(cleanHTML()).toBe("<ul><li>A</li><li></li><li>B</li></ul>")
    keydown("Enter")

    const paragraph = document.querySelector("ul + p")!
    expect(cleanHTML()).toBe("<ul><li>A</li></ul><p></p><ul><li>B</li></ul>")
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
  })

  it.each(["Backspace", "Delete"] as const)("keeps one list when %s removes its empty middle item", key => {
    document.body.innerHTML = '<ul class="authored"><li>A</li><!--before--><li><br></li><!--after--><li><my-widget></my-widget>B</li></ul>'
    const list = document.querySelector("ul")!
    const [first, empty, last] = document.querySelectorAll("li")
    $.move(empty)

    keydown(key)

    expect(cleanHTML()).toBe('<ul class="authored"><li>A</li><!--before--><!--after--><li><my-widget></my-widget>B</li></ul>')
    expect(document.querySelector("ul")).toBe(list)
    expect(list.firstElementChild).toBe(first)
    expect(list.lastElementChild).toBe(last)
    expect($.anchor).toBe(key === "Backspace" ? first : last)
  })

  it.each(["backward", "forward"] as const)("keeps one list when deleting an adjacent empty item %s", direction => {
    document.body.innerHTML = '<ul><li>A</li><li></li><li>B</li></ul>'
    const items = document.querySelectorAll("li")
    $.move(direction === "backward" ? items[2].firstChild! : items[0].firstChild!, direction === "backward" ? 0 : 1)

    editor.features.manipulation.delete(direction)

    expect(cleanHTML()).toBe('<ul><li>A</li><li>B</li></ul>')
  })

  it.each(["backward", "forward"] as const)("keeps one list when deleting a middle item from its %s gap", direction => {
    document.body.innerHTML = '<ul><li>A</li><li></li><li>B</li></ul>'
    const empty = document.querySelectorAll("li")[1]
    $.selectGap(empty, direction === "backward" ? "after" : "before")
    editor.features.manipulation.delete(direction)
    expect(cleanHTML()).toBe('<ul><li>A</li><li>B</li></ul>')
  })

  it("keeps one list when deleting a selected empty middle item", () => {
    document.body.innerHTML = '<ul><li>A</li><li></li><li>B</li></ul>'
    $.selectElement(document.querySelectorAll("li")[1])
    editor.features.manipulation.delete("backward")
    expect(cleanHTML()).toBe('<ul><li>A</li><li>B</li></ul>')
  })

  it("preserves the authored starting number and supports undo and redo when deleting a middle item", async () => {
    document.body.innerHTML = '<ol id="steps" start="4"><li>A</li><li></li><li>B</li></ol>'
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(document.querySelectorAll("li")[1])
    keydown("Backspace")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(cleanHTML()).toBe('<ol id="steps" start="4"><li>A</li><li>B</li></ol>')
    expect(editor.doc.body.toString()).not.toContain("◆")
    editor.doc.undo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ol id="steps" start="4"><li>A</li><li></li><li>B</li></ol>')
    editor.doc.redo()
    await Promise.resolve()
    expect(cleanHTML()).toBe('<ol id="steps" start="4"><li>A</li><li>B</li></ol>')
  })

  it("keeps a nested list and its owning item when deleting an empty middle item", () => {
    document.body.innerHTML = '<ul><li>Owner<ul><li>A</li><li></li><li>B</li></ul></li></ul>'
    $.move(document.querySelectorAll("ul ul li")[1])
    keydown("Backspace")
    expect(cleanHTML()).toBe('<ul><li>Owner<ul><li>A</li><li>B</li></ul></li></ul>')
  })

  it("keeps reversed numbering implicit and preserves explicit item values", () => {
    document.body.innerHTML = '<ol reversed><li>A</li><li></li><li value="8">B</li></ol>'
    $.move(document.querySelectorAll("li")[1])
    keydown("Backspace")
    expect(cleanHTML()).toBe('<ol reversed=""><li>A</li><li value="8">B</li></ol>')
  })

  it("keeps one description list after deleting an empty description", () => {
    document.body.innerHTML = '<dl><dt>A</dt><dd></dd><dt>B</dt><dd>Meaning</dd></dl>'
    $.move(document.querySelector("dd")!)
    keydown("Delete")
    expect(cleanHTML()).toBe('<dl><dt>A</dt><dt>B</dt><dd>Meaning</dd></dl>')
  })

  it("preserves ordered numbering and does not duplicate an id when exiting mid-list", () => {
    document.body.innerHTML = '<ol id="steps" start="4"><li>A</li><li>B</li></ol>'
    $.move(document.querySelector("li")!.firstChild!, 1)

    keydown("Enter")
    document.querySelector("ol")!.classList.add("authored", "◆temporary")
    keydown("Enter")

    expect(cleanHTML()).toBe('<ol id="steps" start="4" class="authored"><li>A</li></ol><p></p><ol start="6" class="authored"><li>B</li></ol>')
    expect(document.querySelectorAll("#steps")).toHaveLength(1)
    expect(document.querySelectorAll("ol")[1].classList.contains("◆temporary")).toBe(false)
  })

  it("keeps attribution only on the original list when Enter creates a trailing list", () => {
    document.body.innerHTML = '<ol data-ww-license="MIT" data-ww-attribution-name="Ada" data-other="keep"><li>A</li><li data-ww-license="CC0-1.0">B</li></ol>'
    editor.doc.syncFromDOM()
    const moved = document.querySelectorAll("li")[1]
    $.move(document.querySelector("li")!.firstChild!, 1)
    keydown("Enter")
    keydown("Enter")
    const [left, right] = document.querySelectorAll("ol")
    expect(left.getAttribute("data-ww-license")).toBe("MIT")
    expect(left.getAttribute("data-ww-attribution-name")).toBe("Ada")
    expect(right.hasAttribute("data-ww-license")).toBe(false)
    expect(right.hasAttribute("data-ww-attribution-name")).toBe(false)
    expect(right.getAttribute("data-other")).toBe("keep")
    expect(right.firstElementChild).toBe(moved)
    expect(moved.hasAttribute("data-ww-license")).toBe(false)
  })

  it("replaces an entirely empty list with a paragraph when Enter exits it", () => {
    editor.features.list.toggleList("ul")

    keydown("Enter")

    const paragraph = document.querySelector("p")!
    expect(cleanHTML()).toBe("<p></p>")
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
  })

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
