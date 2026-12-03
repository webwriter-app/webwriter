// @vitest-environment happy-dom
import {hasPresentationState} from "../presentation-state.js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import "@testing-library/jest-dom/vitest"
import { DOMEditor } from "../domeditor"
import {insertSubmenuClickGrace, insertSubmenuHoverDelay} from "../insertion"
import { $ } from "../utility"
import type {PackageInsertionSelection} from "../editor-bridge"
import {Schema} from "../schema"
import {language, setLanguage, t} from "../site-language"

const editor = new DOMEditor()

const editorHTML = () => editor.toHTML(true)

function typeCommand() {
  typeText("++")
}

function typeText(text: string) {
  const selection = document.getSelection()!
  const range = selection.getRangeAt(0)
  range.deleteContents()
  const node = document.createTextNode(text)
  range.insertNode(node)
  $.move(node, text.length)
  document.dispatchEvent(new Event("input", {bubbles: true}))
}

beforeEach(() => {
  globalThis.DOMEDITOR_PACKAGE_ITEMS = []
  document.body.innerHTML = "<p></p>"
  $.move(document.body.firstElementChild!)
  editor.features.insertion.menu.dispatchEvent(new Event("insertion-menu-close", {bubbles: true, composed: true}))
})

describe("insertion menu", () => {
  it("keeps the command text while preparing a package snippet and replaces it in one undo step", async () => {
    const previousSchema = editor.schema
    const post = vi.spyOn(editor, "postHostMessage").mockImplementation(() => {})
    editor.schema = new Schema()
    editor.schema.extendWidgets([{tagName: "webwriter-task", editingConfig: {content: "flow*"}}])
    try {
      $.move(document.querySelector("p")!)
      typeCommand()
      typeText("scale")
      const menu = editor.features.insertion.menu
      const action = "package-member:compatible:scale"
      menu.dispatchEvent(new CustomEvent("insertion-menu-select", {detail: {packageAction: action}}))
      expect(document.querySelector("p")?.textContent).toBe("++scale")
      const request = post.mock.calls.map(([message]) => message).find(message => "selection" in message && "action" in message) as
        {type: string, action: string, selection: PackageInsertionSelection}
      expect(request).toMatchObject({type: "editor-package-insert", action})
      const insert = {type: "insertPackageSnippet" as const, selection: request.selection,
        html: "<webwriter-task><!-- authored --><p>Scale</p></webwriter-task>"}
      expect(await editor.features.manipulation.actions.insertPackageSnippet(insert)).toBe(true)
      expect(document.querySelector("webwriter-task")?.innerHTML).toContain("<!-- authored --><p>Scale</p>")
      editor.doc.undo()
      expect(document.querySelector("webwriter-task")).toBeNull()
      expect(document.querySelector("p")?.textContent).toBe("++scale")

      document.querySelector("p")!.replaceWith(document.createElement("p"))
      editor.doc.syncFromDOM()
      expect(await editor.features.manipulation.actions.insertPackageSnippet(insert)).toBe(false)
      expect(document.querySelector("webwriter-task")).toBeNull()
    }
    finally {
      editor.schema = previousSchema
      post.mockRestore()
    }
  })

  it("keeps the typed command when table insertion is rejected inside a cell", async () => {
    document.body.innerHTML = "<table><tbody><tr><td><div><p></p></div></td></tr></tbody></table>"
    const paragraph = document.querySelector("td p")!
    $.move(paragraph)
    typeCommand()
    typeText("table")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    menu.dispatchEvent(new CustomEvent("insertion-menu-select", {detail: {tag: "table"}}))
    expect(paragraph.textContent).toBe("++table")
    expect(document.querySelectorAll("table")).toHaveLength(1)
    expect(menu.open).toBe(false)
  })

  it("ignores secondary presses on choices and the close button", async () => {
    typeCommand()
    typeText("formula")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    const item = menu.shadowRoot!.querySelector<HTMLButtonElement>(".item")!
    const close = menu.shadowRoot!.querySelector<HTMLButtonElement>(".close")!
    for(const button of [1, 2]) {
      for(const target of [item, close]) {
        const down = new PointerEvent("pointerdown", {button, bubbles: true, cancelable: true, composed: true})
        target.dispatchEvent(down)
        expect(down.defaultPrevented).toBe(false)
        expect(menu.open).toBe(true)
        expect(document.querySelector("math")).toBeNull()
      }
    }
    item.click()
    expect(document.querySelector("math")).not.toBeNull()
  })

  it.each(["caption", "figcaption"])("inserts a formula without replacing an empty %s", async tag => {
    document.body.innerHTML = tag === "caption"
      ? '<table><caption></caption><tbody><tr><td>Cell</td></tr></tbody></table>'
      : '<figure><p>Content</p><figcaption></figcaption></figure>'
    const caption = document.querySelector(tag)!
    $.move(caption)
    typeCommand()
    const menu = editor.features.insertion.menu
    menu.dispatchEvent(new CustomEvent("insertion-menu-select", {detail: {tag: "math"}}))
    await menu.updateComplete
    expect(caption.isConnected).toBe(true)
    expect(caption.firstElementChild?.localName).toBe("math")
    expect(caption.firstElementChild?.getAttribute("display")).not.toBe("block")
    expect(caption.textContent).toBe("")
  })

  it.each(["caption", "figcaption"])("rejects block insertion commands in an empty %s", async tag => {
    document.body.innerHTML = tag === "caption"
      ? '<table><caption></caption><tbody><tr><td>Cell</td></tr></tbody></table>'
      : '<figure><p>Content</p><figcaption></figcaption></figure>'
    const caption = document.querySelector(tag)!
    $.move(caption)
    typeCommand()
    typeText("table")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()
    expect(caption.isConnected).toBe(true)
    expect(caption.textContent).toBe("++table")
    expect(caption.children).toHaveLength(0)
    expect(menu.open).toBe(false)
  })

  it.each(["<p></p>", "<p></p><p>Text</p>", "<h1></h1>"])("keeps empty blocks free of the ++ placeholder in %s while allowing typed commands", async html => {
    document.body.innerHTML = html
    $.move(document.body.firstElementChild!)
    editor.features.selection.processSelection()
    await Promise.resolve()

    expect(editor.appendix.querySelector(".◆insertion-add")).toBeNull()
    expect(editor.features.insertion.menu.open).toBe(false)
    expect(editorHTML()).toBe(html.replace("<h1>", '<h1 id="heading">'))

    typeCommand()
    await editor.features.insertion.menu.updateComplete

    expect(editor.features.insertion.menu.open).toBe(true)
    expect(document.body.firstElementChild?.textContent).toBe("++")
  })

  it("opens after ++ at the end of a text block and exposes every requested section", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)

    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    expect(menu.open).toBe(true)
    expect(editorHTML()).toBe("<p>++</p>")
    expect(hasPresentationState(document.body, "insertion-trigger")).toBe(true)
    expect(menu.activeItem).toBeUndefined()
    expect(menu.shadowRoot?.querySelector(".item[data-active]")).toBeNull()
    expect(Array.from(menu.shadowRoot!.querySelectorAll("h2"), heading => heading.textContent)).toEqual(["Elements", "Packages"])
    expect(menu.shadowRoot?.textContent).toContain("Paragraph")
    expect(menu.shadowRoot?.textContent).toContain("Website")
    expect(menu.shadowRoot?.textContent).not.toContain("HTML")
  })

  it("resets the filter and scroll position for a new insertion", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    typeText("table")
    await menu.updateComplete

    const sections = menu.shadowRoot?.querySelector<HTMLElement>(".sections")!
    sections.scrollTop = 100
    menu.dispatchEvent(new Event("insertion-menu-close", {bubbles: true, composed: true}))

    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    await menu.updateComplete

    expect(menu.query).toBe("")
    expect(sections.scrollTop).toBe(0)
  })

  it("smoothly scrolls to each keyboard selection, including wrapped navigation", async () => {
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    try {
      for(const key of ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowUp"]) {
        document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
        await menu.updateComplete
        expect(scroll).toHaveBeenLastCalledWith({behavior: "smooth", block: "nearest", inline: "nearest"})
        expect(scroll.mock.instances.at(-1)).toBe(menu.shadowRoot!.querySelector(".item[data-active]"))
      }
      expect(scroll).toHaveBeenCalledTimes(4)
    }
    finally { scroll.mockRestore() }
  })

  it("instantly resets scrolling and keyboard selection when the search changes", async () => {
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    const sections = menu.shadowRoot!.querySelector<HTMLElement>(".sections")!
    const scroll = vi.spyOn(sections, "scrollTo")
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowUp", bubbles: true, cancelable: true}))
      await menu.updateComplete
      sections.scrollTop = 100
      typeText("heading")
      await menu.updateComplete

      expect(scroll).toHaveBeenLastCalledWith({top: 0, behavior: "instant"})
      expect(sections.scrollTop).toBe(0)
      expect(menu.activeItem).toBeUndefined()
      expect(menu.shadowRoot!.querySelector(".item[data-active]")).toBeNull()
    }
    finally { scroll.mockRestore() }
  })

  it("offers Quote and Figure but omits generic Section, Preformatted Text and section variants", async () => {
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    const tags = menu.filteredItems.map(item => item.tag)
    expect(tags).toContain("blockquote")
    expect(tags).toContain("figure")
    expect(tags).not.toContain("section")
    for(const tag of ["pre", "div", "article", "aside", "header", "footer", "main", "nav", "search", "address"]) {
      expect(tags).not.toContain(tag)
      menu.query = tag
      await menu.updateComplete
      expect(menu.filteredItems.some(item => item.tag === tag)).toBe(false)
    }
  })

  it.each(["@example/interactive-map", "interactive-map"])("prettifies and searches package names (%s)", async packageName => {
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages", name: "Marker", packageName, kind: "widget", tag: "example-marker",
    }]
    typeCommand()
    typeText("interactive map")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    expect(menu.filteredItems).toHaveLength(1)
    expect(menu.shadowRoot!.querySelector(".item-name")?.textContent).toBe("Marker")
    expect(menu.shadowRoot!.querySelector(".item-package")?.textContent).toBe("Interactive Map")
    expect(menu.filteredItems[0].packageName).toBe(packageName)
  })

  it("keeps non-insertable child widgets out of package search results", async () => {
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages", name: "Task Prompt", packageName: "@webwriter/quiz", kind: "widget", tag: "webwriter-task-prompt", insertable: false,
    }]
    typeCommand()
    typeText("task")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    expect(menu.filteredItems).toHaveLength(0)
    expect(menu.shadowRoot!.textContent).not.toContain("Task Prompt")
  })

  it("groups package insertables in first-appearance order and opens a category from the caret", async () => {
    const widget = {section: "Packages", packageName: "@webwriter/quiz", kind: "widget"} as const
    const practiceCategory = {_: "Practice", de: "Übung", "de-CH": "Üben"}
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [
      {...widget, name: "Hidden", tag: "ww-hidden", category: "Other", insertable: false},
      {...widget, name: "Quiz", label: {_: "Quiz", de: "Aufgabe"}, packageLabel: {_: "Quiz", de: "Aufgaben"},
        tag: "ww-quiz", category: practiceCategory, iconUrl: "/quiz.svg"},
      {...widget, name: "Timer", tag: "ww-timer"},
      {...widget, name: "Survey", tag: "ww-survey", category: "Other"},
      {section: "Packages", packageName: "@webwriter/templates", kind: "snippet", name: "Answer sheet", category: practiceCategory, iconUrl: "/answer-sheet.svg"},
    ]
    const menu = editor.features.insertion.menu
    const press = async (key: string) => {
      document.dispatchEvent(new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}))
      await menu.updateComplete
    }
    const originalLanguage = language()
    const documentLanguage = document.documentElement.lang
    try {
      typeCommand()
      await menu.updateComplete
      const names = () => Array.from(menu.shadowRoot!.querySelectorAll(`section[aria-label="${t("Packages")}"] .item-name`), item => item.textContent)
      expect(names()).toEqual(["Practice", "Timer", "Other"])
      setLanguage("de-CH", false)
      await menu.updateComplete
      expect(names()).toEqual(["Üben", "Timer", "Other"])
      expect(document.documentElement.lang).toBe(documentLanguage)
      const categoryIcon = menu.shadowRoot!.querySelector(`section[aria-label="${t("Packages")}"] .item img` )!
      expect(categoryIcon.getAttribute("src")).toBe("/quiz.svg")
      expect(categoryIcon.getAttribute("alt")).toBe("")
      for(let i = 0; i < 3; i++) await press("ArrowUp")
      await press("ArrowRight")
      const practice = menu.shadowRoot!.querySelector('section[aria-label="Üben"]')!
      expect(Array.from(practice.querySelectorAll(".item:not(.category-back) .item-name"), item => item.textContent)).toEqual(["Aufgabe", "Answer sheet"])
      expect(practice.querySelector(".item-package")?.textContent).toBe("Aufgaben")
      expect(document.getSelection()?.anchorNode?.textContent).toBe("++")

      await press("Escape")
      expect(menu.open).toBe(true)
      expect(menu.shadowRoot!.querySelector(".item[data-active] .item-name")?.textContent).toBe("Üben")
      await press("Enter")
      await press("Enter")
      expect(document.querySelector("ww-quiz")).not.toBeNull()
      expect(menu.open).toBe(false)
    }
    finally { setLanguage(originalLanguage, false) }
  })

  it("opens a hovered category after a delay and blocks immediate clicks on the replacement list", async () => {
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages", packageName: "@webwriter/quiz", kind: "widget", name: "Quiz", tag: "ww-quiz", category: "Practice",
    }]
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    const trigger = menu.shadowRoot!.querySelector<HTMLButtonElement>('section[aria-label="Packages"] .item')!
    vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 180, 30))
    vi.useFakeTimers()
    try {
      trigger.dispatchEvent(new PointerEvent("pointerenter", {pointerType: "mouse"}))
      await vi.advanceTimersByTimeAsync(insertSubmenuHoverDelay - 1)
      expect(menu.shadowRoot!.querySelector(".category-back")).toBeNull()
      await vi.advanceTimersByTimeAsync(1)
      const back = menu.shadowRoot!.querySelector<HTMLButtonElement>(".category-back")!
      expect(back).not.toBeNull()
      back.dispatchEvent(new PointerEvent("pointerdown", {pointerType: "mouse", cancelable: true, clientX: 50, clientY: 20}))
      back.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 1, clientX: 50, clientY: 20}))
      await menu.updateComplete
      expect(menu.shadowRoot!.querySelector(".category-back")).toBe(back)
      await vi.advanceTimersByTimeAsync(insertSubmenuClickGrace)
      back.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 1, clientX: 50, clientY: 20}))
      await menu.updateComplete
      expect(menu.shadowRoot!.querySelector(".category-back")).toBeNull()
    }
    finally { vi.useRealTimers() }
  })

  it("anchors the initial typed command to an empty block", async () => {
    document.body.innerHTML = "<p></p>"
    const block = document.querySelector("p")!
    Object.defineProperty(block, "getBoundingClientRect", {
      configurable: true,
      value: () => ({left: 40, bottom: 120}),
    })
    $.move(block)

    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    expect(menu.style.left).toBe("40px")
    expect(menu.style.top).toBe("126px")
  })

  it("moves the open command menu when its enclosing scroller moves", async () => {
    document.body.innerHTML = '<blockquote><p></p></blockquote><blockquote id="unrelated"></blockquote>'
    const block = document.querySelector("p")!
    let bottom = 120
    vi.spyOn(block, "getBoundingClientRect").mockImplementation(() => new DOMRect(40, bottom - 20, 120, 20))
    $.move(block)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    expect(menu.style.top).toBe("126px")

    bottom = 60
    document.querySelector("#unrelated")!.dispatchEvent(new Event("scroll"))
    expect(menu.style.top).toBe("126px")
    block.parentElement!.dispatchEvent(new Event("scroll"))
    expect(menu.open).toBe(true)
    expect(menu.style.top).toBe("66px")
    expect(block.textContent).toBe("++")
  })

  it.each(["auto", "stable both-edges"])("anchors the command menu with %s scrollbar gutters", async gutter => {
    const root = document.documentElement, original = root.style.scrollbarGutter
    root.style.scrollbarGutter = gutter
    const width = vi.spyOn(root, "clientWidth", "get").mockReturnValue(window.innerWidth - 15)
    try {
      await Promise.resolve()
      const menu = editor.features.insertion.menu
      menu.setPosition(40, 126)
      expect(menu.style.left).toBe(gutter === "auto" ? "40px" : "25px")
      expect(menu.style.top).toBe("126px")
    }
    finally { root.style.scrollbarGutter = original; width.mockRestore() }
  })

  it("opens when the second plus key is typed and keeps both pluses", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeText("+")

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "+", bubbles: true, cancelable: true}))
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    expect(menu.open).toBe(true)
    expect(editorHTML()).toBe("<p>++</p>")
  })

  it("opens before whitespace but not before content", () => {
    document.body.innerHTML = "<p> text</p>"
    $.move(document.querySelector("p")!.firstChild!, 0)
    typeCommand()
    expect(editor.features.insertion.menu.open).toBe(true)

    editor.features.insertion.menu.dispatchEvent(new Event("insertion-menu-close", {bubbles: true, composed: true}))
    document.body.innerHTML = "<p>text</p>"
    $.move(document.querySelector("p")!.firstChild!, 0)
    typeCommand()
    expect(editor.features.insertion.menu.open).toBe(false)
    expect(editorHTML()).toBe("<p>++text</p>")
  })

  it("opens the menu for typed ++ in non-paragraph blocks", () => {
    document.body.innerHTML = "<h1>Heading</h1>"
    const heading = document.querySelector("h1")!
    $.move(heading.firstChild!, heading.textContent!.length)

    typeCommand()

    expect(editor.features.insertion.menu.open).toBe(true)
    expect(editorHTML()).toBe('<h1 id="heading">Heading++</h1>')
  })

  it("inserts the selected item when it is activated by a pointer", async () => {
    const postSelectionPath = vi.spyOn(editor, "postSelectionPath")
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("table")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    const item = menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")!
    const pointerDown = new PointerEvent("pointerdown", {bubbles: true, cancelable: true})
    item.dispatchEvent(pointerDown)
    item.click()

    expect(pointerDown.defaultPrevented).toBe(true)
    expect(editorHTML()).toBe('<table id="table"><tbody><tr><td></td><td></td></tr><tr><td></td><td></td></tr></tbody></table>')
    expect(menu.open).toBe(false)
    expect(postSelectionPath).toHaveBeenLastCalledWith(true)
    postSelectionPath.mockRestore()
  })

  it("inserts a divider from the insertion menu", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("Divider")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    menu.shadowRoot!.querySelector<HTMLButtonElement>(".item")!.click()
    const divider = document.querySelector("hr")!
    expect(divider.style.backgroundColor).toBe("currentcolor")
    expect(divider.style.boxSizing).toBe("content-box")
  })

  it.each(["Glossary"])("does not offer %s insertion", async name => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText(name)
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    expect(menu.shadowRoot?.querySelector(".item")).toBeNull()
  })

  it("does not offer unsupported form controls", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("textarea")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()

    expect(editorHTML()).toBe("<p>++textarea</p>")
    expect(menu.shadowRoot?.querySelector(".item")).toBeNull()
  })

  it("does not offer dialog insertion", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("dialog")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()

    expect(editorHTML()).toBe("<p>++dialog</p>")
    expect(menu.shadowRoot?.querySelector(".item")).toBeNull()
  })

  it("shows installed package widgets and inserts their custom elements", async () => {
    editor.schema.extendWidgets([{
      tagName: "webwriter-demo",
      editingConfig: {content: "text*"},
    }])
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages",
      name: "Demo Widget",
      packageName: "@webwriter/demo",
      kind: "widget",
      tag: "webwriter-demo",
      iconUrl: "https://example.com/demo.svg",
    }]
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("demo")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    expect(menu.shadowRoot?.textContent).not.toContain("@webwriter/demo")
    expect(menu.shadowRoot?.querySelector(".item-package")?.textContent).toBe("Demo")
    menu.shadowRoot?.querySelector<HTMLButtonElement>('.item img[src="https://example.com/demo.svg"]')
      ?.closest<HTMLButtonElement>("button")?.click()

    const widget = document.querySelector("webwriter-demo")!
    expect(editorHTML()).toBe(`<webwriter-demo id="${widget.id}"></webwriter-demo>`)
    expect(widget.id).toMatch(/^ww[0-9a-f]/)
    expect(widget.hasAttribute("contenteditable")).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected")).toBe(true)
    expect(hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(menu.open).toBe(false)
  })

  it.each(["", "before"])("inserts media from the menu with paragraph text %s", async text => {
    document.body.innerHTML = `<p>${text}</p>`
    const paragraph = document.querySelector("p")!
    $.move(paragraph, -1)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    menu.dispatchEvent(new CustomEvent("insertion-menu-select", {detail: {kind: "element", tag: "picture"}}))
    const picture = document.querySelector("picture")!
    expect(picture).not.toBeNull()
    expect(picture.classList.contains("ww-float-right")).toBe(false)
    expect(picture.parentElement).toBe(document.body)
    if(text) {
      expect(picture.previousElementSibling).toBe(paragraph)
      expect(paragraph.textContent).toBe(text)
    }
  })

  it("places an atomic widget beside its paragraph", async () => {
    editor.schema.extendWidgets([{tagName: "webwriter-demo"}])
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages",
      name: "Demo Widget",
      packageName: "@webwriter/demo",
      kind: "widget",
      tag: "webwriter-demo",
    }]
    document.body.innerHTML = "<p>before</p>"
    $.move(document.querySelector("p")!.firstChild!, -1)
    typeCommand()
    typeText("demo")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()

    const widget = document.querySelector("webwriter-demo")!
    expect(editorHTML()).toBe(`<p>before</p><webwriter-demo id="${widget.id}"></webwriter-demo>`)
    expect(widget.previousElementSibling).toBe(document.querySelector("p"))
    expect(editor.features.selection.captureSelectedElement).toBe(widget)
    expect(hasPresentationState(widget, "element-selected") && hasPresentationState(widget, "element-capture-selected")).toBe(true)
    expect(document.getSelection()!.isCollapsed).toBe(true)
  })

  it("preserves authored editing attributes in inserted snippets", async () => {
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages",
      name: "Demo Snippet",
      packageName: "@webwriter/demo",
      kind: "snippet",
      htmlUrl: "https://example.com/demo.html",
    }]
    const fetcher = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      text: async () => '<section><webwriter-demo contenteditable="false"></webwriter-demo><webwriter-other></webwriter-other></section>',
    } as Response)

    try {
      document.body.innerHTML = "<p></p>"
      $.move(document.querySelector("p")!)
      typeCommand()
      typeText("snippet")
      const menu = editor.features.insertion.menu
      await menu.updateComplete
      menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()

      await vi.waitFor(() => expect(document.querySelector("webwriter-demo")).toBeTruthy())
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(document.querySelector("webwriter-demo")).toHaveAttribute("contenteditable", "false")
      expect(document.querySelector("webwriter-other")).not.toHaveAttribute("contenteditable")
      expect(fetcher).toHaveBeenCalledWith("https://example.com/demo.html")
    }
    finally {
      fetcher.mockRestore()
    }
  })

  it("keeps the typed command and clears markers if snippet preparation fails", async () => {
    const parse = vi.spyOn(editor, "parseHTMLFragment").mockImplementation(() => { throw new Error("Invalid snippet") })
    try {
      typeCommand()
      typeText("paragraph")
      const menu = editor.features.insertion.menu
      await menu.updateComplete
      menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()
      await Promise.resolve()

      expect(editorHTML()).toBe("<p>++paragraph</p>")
      expect(menu.open).toBe(false)
      expect(hasPresentationState(document.body, "insertion-trigger")).toBe(false)
      expect(editor.appendix.querySelector(".◆insertion-trigger")).toBeNull()
    }
    finally { parse.mockRestore() }
  })

  it("does not apply a downloaded snippet after its command was replaced", async () => {
    globalThis.DOMEDITOR_PACKAGE_ITEMS = [{
      section: "Packages",
      name: "Slow Snippet",
      packageName: "@webwriter/demo",
      kind: "snippet",
      htmlUrl: "https://example.com/slow.html",
    }]
    let resolveResponse!: (response: Response) => void
    const response = new Promise<Response>(resolve => resolveResponse = resolve)
    const fetcher = vi.spyOn(globalThis, "fetch").mockReturnValue(response)

    try {
      document.body.innerHTML = "<p></p>"
      $.move(document.querySelector("p")!)
      typeCommand()
      typeText("slow")
      const menu = editor.features.insertion.menu
      await menu.updateComplete
      menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()

      menu.dispatchEvent(new Event("insertion-menu-close", {bubbles: true, composed: true}))
      document.body.innerHTML = "<p></p>"
      $.move(document.querySelector("p")!)
      typeCommand()
      await menu.updateComplete

      resolveResponse(new Response("<section>Stale</section>"))
      await response
      await Promise.resolve()

      expect(editorHTML()).toBe("<p>++</p>")
      expect(menu.open).toBe(true)
      expect(document.querySelector("section")).toBeNull()
    }
    finally {
      fetcher.mockRestore()
    }
  })

  it("filters from the text after ++, then navigates and confirms with Enter", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    typeText("heading")
    await menu.updateComplete
    expect(menu.query).toBe("heading")
    expect(menu.shadowRoot?.textContent).toContain("Heading 1")
    expect(menu.shadowRoot?.querySelector("input")).toBeNull()

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true}))
    expect(menu.activeItem?.name).toBe("Heading 1")
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(editorHTML()).toBe('<h1 id="heading"></h1>')
    expect(menu.open).toBe(false)
    expect($.anchor?.nodeName).toBe("H1")
    expect($.anchorOffset).toBe(0)
  })

  it.each([false, true])("keeps typing searchable when mutations arrive before input (split trigger: %s)", async splitTrigger => {
    const FrameMutationObserver = document.defaultView!.MutationObserver
    let deliverMutations!: () => void
    const observerConstructor = vi.spyOn(document.defaultView!, "MutationObserver").mockImplementation(function(callback) {
      const observer = new FrameMutationObserver(callback)
      deliverMutations = () => callback([], observer)
      return observer
    })
    try {
      if(splitTrigger) {
        typeText("+")
        document.dispatchEvent(new KeyboardEvent("keydown", {key: "+", bubbles: true, cancelable: true}))
      }
      else typeCommand()
      const menu = editor.features.insertion.menu
      await menu.updateComplete

      for(const character of "table") {
        const selection = document.getSelection()!
        const text = selection.anchorNode as Text
        const offset = selection.anchorOffset
        text.insertData(offset, character)
        $.move(text, offset + 1)
        // Native editing can deliver its mutation observer before input.
        deliverMutations()
        expect(menu.open).toBe(true)
        document.dispatchEvent(new InputEvent("input", {inputType: "insertText", data: character, bubbles: true}))
        await menu.updateComplete
      }

      expect(menu.open).toBe(true)
      expect(menu.query).toBe("table")
      expect(menu.filteredItems.map(item => item.tag)).toEqual(["table"])
      expect(editorHTML()).toBe("<p>++table</p>")
      document.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true}))
      expect(hasPresentationState(document.body, "insertion-trigger")).toBe(false)
    }
    finally { observerConstructor.mockRestore() }
  })

  it("does not offer heading group insertion from the typed menu", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("heading group")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    menu.shadowRoot?.querySelector<HTMLButtonElement>(".item")?.click()

    expect(editorHTML()).toBe("<p>++heading group</p>")
    expect(menu.shadowRoot?.querySelector(".item")).toBeNull()
  })

  it("closes when a space is inserted directly after ++", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    const space = new KeyboardEvent("keydown", {key: " ", bubbles: true, cancelable: true})
    document.dispatchEvent(space)

    expect(space.defaultPrevented).toBe(false)
    expect(menu.open).toBe(false)

    typeText(" ")

    expect(menu.open).toBe(false)
    expect(editorHTML()).toBe("<p>++ </p>")
  })

  it("updates the filter as command text is removed", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("table")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    expect(menu.query).toBe("table")

    const query = $.anchor as Text
    query.deleteData(query.length - 1, 1)
    $.move(query, query.length)
    await Promise.resolve()
    expect(menu.query).toBe("tabl")

    expect(editorHTML()).toBe("<p>++tabl</p>")
  })

  it("keeps the query and restores its caret when the close button is clicked", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    typeText("table")

    menu.shadowRoot?.querySelector<HTMLButtonElement>(".close")?.click()

    expect(editorHTML()).toBe("<p>++table</p>")
    expect($.anchor?.textContent).toBe("++table")
    expect($.anchorOffset).toBe(7)
  })

  it("closes on Escape", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Escape", bubbles: true, composed: true, cancelable: true,
    }))

    expect(menu.open).toBe(false)
    expect(hasPresentationState(document.body, "insertion-trigger")).toBe(false)
    expect(editorHTML()).toBe("<p>++</p>")
  })

  it("selects elements which cannot contain text", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    typeText("table")
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "ArrowDown", bubbles: true, cancelable: true}))
    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(editorHTML()).toBe('<table id="table"><tbody><tr><td></td><td></td></tr><tr><td></td><td></td></tr></tbody></table>')
    expect(editor.features.table.selectedCells).toEqual([document.querySelector("td")])
  })

  it("closes on Enter and lets the editor handle it when no option is selected", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("table")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(menu.open).toBe(false)
    expect(editorHTML()).toBe("<p>++table</p><p></p>")
  })

  it("closes on Enter when the filter has no option", async () => {
    document.body.innerHTML = "<p></p>"
    $.move(document.querySelector("p")!)
    typeCommand()
    typeText("unknown")
    const menu = editor.features.insertion.menu
    await menu.updateComplete
    expect(menu.activeItem).toBeUndefined()

    document.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}))

    expect(menu.open).toBe(false)
    expect(editorHTML()).toBe("<p>++unknown</p><p></p>")
  })

  it("closes when the selection moves out of the command area", async () => {
    document.body.innerHTML = "<p></p>"
    const paragraph = document.querySelector("p")!
    $.move(paragraph)
    typeCommand()
    typeText("table")
    const menu = editor.features.insertion.menu
    await menu.updateComplete

    $.move(paragraph.firstChild!, 0)
    await Promise.resolve()

    expect(menu.open).toBe(false)
    expect(editorHTML()).toBe("<p>++table</p>")
  })
})

it("converts the text container from a typed heading command", async () => {
  document.body.innerHTML = `<p id="intro">Text <b>here</b></p>`
  const bold = document.querySelector("b")!
  $.move(document.body.firstElementChild!, -1)
  typeCommand()
  await editor.features.insertion.menu.updateComplete
  editor.features.insertion.menu.dispatchEvent(new CustomEvent("insertion-menu-select", {detail: {tag: "h2"}}))
  expect(editorHTML()).toBe(`<h2 id="intro">Text <b>here</b></h2>`)
  expect(document.querySelector("b")).toBe(bold)
  expect(hasPresentationState(document.body, "insertion-trigger")).toBe(false)
})
