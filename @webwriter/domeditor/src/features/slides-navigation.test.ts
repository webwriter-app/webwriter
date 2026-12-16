// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import * as Y from "yjs"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import {$, cloneWithoutEditorMarkers} from "../utility"
import {slidesStyles} from "../document-layout"
import {defaultDocumentTheme} from "../document-themes"
import {selectionChangeEvent, type SelectionChangeDetail} from "../editor-bridge"
import editorStyleString from "../editor.css?raw"

let editor: DOMEditor
const head = document.head.cloneNode(true)
const settle = async () => { await new Promise<void>(resolve => requestAnimationFrame(() => resolve())); await new Promise<void>(resolve => requestAnimationFrame(() => resolve())) }
const convert = (mode: "document" | "canvas" | "slides") => editor.setDocumentLayout(mode, editor.getDocumentLayoutState().mode)
const slides = () => Array.from(document.querySelectorAll<HTMLElement>(".ww-slides-viewport > section.ww-slide"))
const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>("nav.ww-slides-navigation > a"))
const button = (name: string) => editor.appendix.querySelector<HTMLButtonElement>(`[part=slide-navigation-actions] button[name="${name}"]`)!
const seed = () => {
  document.body.innerHTML = '<h1>One</h1><p>First</p>'
  expect(convert("slides")).toBe(true)
  editor.features.slides.actions.addSlide({type: "addSlide"})
  const [one, two] = slides()
  const paragraph = document.createElement("p"); paragraph.textContent = "Second"
  two.prepend(paragraph)
  $.move(one.querySelector("p")!.firstChild!, 2)
  return [one, two]
}
beforeEach(() => { document.body.replaceChildren(); document.body.removeAttribute("class"); editor = new DOMEditor() })
afterEach(() => {
  editor.destroy(); document.head.replaceChildren(...Array.from(head.childNodes, node => node.cloneNode(true)))
  document.body.replaceChildren(); document.body.removeAttribute("class"); document.body.style.removeProperty("background-color"); vi.restoreAllMocks()
})

describe("CSS-only Slides layout (continued)", () => {
  it("places a caret in the first text block after native slide navigation", async () => {
    const [one, two] = seed()
    links()[1].click(); await settle()
    expect($.anchor).toBe(two.firstElementChild)
    expect($.anchorOffset).toBe(0)
    expect($.isTextSelection).toBe(true)
    two.querySelector<HTMLAnchorElement>(".ww-slide-previous")!.click(); await settle()
    expect($.anchor).toBe(one.firstElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it.each(["insertText", "insertReplacementText", "insertCompositionText"])("materializes a text box on the blank slide for %s", async inputType => {
    const [one, two] = seed()
    two.querySelector("p")!.remove()
    editor.features.slides.selectStart(two)
    const original = cloneWithoutEditorMarkers(one, true).innerHTML
    expect(two.querySelector("p")).toBeNull()
    editor.doc.syncFromDOM(); editor.doc.stopCapturing()
    const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType, data: "New text"})
    document.body.dispatchEvent(event)
    expect(two.querySelector("p")).not.toBeNull()
    expect(two.contains($.anchor)).toBe(true)
    if(inputType !== "insertCompositionText") {
      expect(event.defaultPrevented).toBe(true)
      expect(two.querySelector("p")!.textContent).toBe("New text")
    }
    expect(cloneWithoutEditorMarkers(one, true).innerHTML).toBe(original)
    await settle()
    expect(editor.toHTML(true)).not.toContain("◆")
    expect(editor.doc.body.toString()).not.toContain("◆")
    if(inputType !== "insertCompositionText") {
      editor.doc.undo(); await settle()
      expect(slides()).toHaveLength(2)
      expect(slides()[1].querySelector("p")).toBeNull()
      editor.doc.redo(); await settle()
      expect(slides()[1].querySelector("p")!.textContent).toBe("New text")
    }
  })

  it("starts composition in a single text box only on a blank slide background", () => {
    const [, two] = seed()
    const compose = () => {
      const start = new Event("compositionstart", {bubbles: true, cancelable: true})
      document.body.dispatchEvent(start)
      const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertCompositionText", data: "あ"})
      document.body.dispatchEvent(input)
      return [start.defaultPrevented, input.defaultPrevented]
    }
    document.getSelection()!.collapse(two, 0)
    const original = two.innerHTML
    expect(compose()).toEqual([true, true])
    expect(two.innerHTML).toBe(original)
    two.querySelector("p")!.remove()
    editor.features.slides.selectStart(two)
    expect(compose()).toEqual([false, false])
    expect(two.querySelectorAll("p")).toHaveLength(1)
    expect(two.querySelector("p")!.contains($.anchor)).toBe(true)
    expect($.isEmpty).toBe(true)
  })

  it("uses a gap before non-text content, including widgets, without entering it", async () => {
    const [, two] = seed()
    for(const html of ['<table><tr><td>Cell</td></tr></table>', '<custom-card><p>Private</p></custom-card>', '<p contenteditable="false">Read only</p>', '<blockquote><p>Nested</p></blockquote>']) {
      two.innerHTML = `<!--keep--> \n${html}`
      const first = two.firstElementChild!
      editor.features.slides.selectStart(two)
      expect($.isGapSelection).toBe(true)
      expect($.anchor).toBe(two)
      expect(two.childNodes[$.anchorOffset]).toBe(first)
      expect(two.firstElementChild).toBe(first)
    }
    const paragraph = editor.features.manipulation.ensureTextBlock()
    expect(two.firstElementChild).toBe(paragraph)
    expect(paragraph instanceof Element && paragraph.matches("p:empty")).toBe(true)
    expect($.anchor).toBe(paragraph)
    expect(two.querySelector("blockquote p")?.textContent).toBe("Nested")
  })

  it("ignores a navigation target removed before its caret placement and cancels on teardown", async () => {
    const [one, two] = seed()
    links()[1].click(); two.remove(); await settle()
    expect($.anchor?.isConnected).toBe(true)
    expect(two.contains($.anchor)).toBe(false)
    links()[0].click()
    editor.features.slides.disable()
    $.move(one.querySelector("p")!.firstChild!, 2)
    await settle()
    expect($.anchorOffset).toBe(2)
  })

  it("leaves widget capture and table selections when entering another slide", () => {
    const [one, two] = seed()
    const widget = document.createElement("custom-card")
    one.prepend(widget)
    editor.features.selection.captureElement(widget)
    expect(editor.features.selection.isCaptureSelection).toBe(true)
    editor.features.slides.selectStart(two)
    expect(editor.features.selection.isCaptureSelection).toBe(false)
    expect($.anchor).toBe(two.firstElementChild)
    const table = document.createElement("table")
    table.innerHTML = "<tr><td>One</td><td>Two</td></tr>"
    one.append(table)
    editor.features.table.selectCells(table.rows[0].cells[0], table.rows[0].cells[1])
    expect(editor.features.table.hasCellSelection).toBe(true)
    editor.features.slides.selectStart(two)
    expect(editor.features.table.hasCellSelection).toBe(false)
    expect($.anchor).toBe(two.firstElementChild)
  })

  it("opens an initially empty slides document without adding text boxes", () => {
    editor.destroy()
    document.body.className = "ww-slides"
    document.body.replaceChildren()
    editor = new DOMEditor()
    expect(slides()).toHaveLength(1)
    expect(slides()[0].querySelector("h1, p")).toBeNull()
    expect(links()).toHaveLength(1)
  })

  it("repairs a slide after external edits remove its slide role", async () => {
    document.body.innerHTML = "<p>Keep this</p>"
    convert("slides")
    const original = slides()[0]
    original.classList.remove("ww-slide")
    await settle()
    expect(document.body.textContent).toContain("Keep this")
    expect(slides()).toHaveLength(1)
    expect(slides()[0].querySelector("p")?.textContent).toBe("Keep this")
    expect(links()).toHaveLength(1)
  })

  it("leaves a slide blank after command and native deletions while retaining navigation", async () => {
    const [, two] = seed(), paragraph = two.querySelector("p")!, directions = two.querySelector("nav")!
    $.selectElement(paragraph)
    editor.features.manipulation.delete()
    expect(two.querySelector("p")).toBeNull()
    expect(two.querySelector("nav")).toBe(directions)
    expect($.anchor).toBe(two)
    const added = document.createElement("p"); added.textContent = "Native edit"; two.prepend(added)
    $.move(added.firstChild!)
    added.remove()
    two.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "deleteContentBackward"}))
    await settle()
    expect(two.querySelector("p")).toBeNull()
    expect(two.querySelector("nav")).toBe(directions)
  })

  it("retains a blank slide after removing the last slide, with undo/redo", async () => {
    document.body.innerHTML = "<p>Original</p>"
    convert("slides")
    const original = slides()[0].id
    editor.doc.syncFromDOM()
    editor.features.slides.actions.removeSlide({type: "removeSlide"})
    expect(slides()).toHaveLength(1)
    expect(slides()[0].querySelector("h1, p")).toBeNull()
    expect(links()).toHaveLength(1)
    expect($.anchor).toBe(slides()[0])
    editor.doc.undo(); await settle()
    expect(slides()).toHaveLength(1)
    expect(slides()[0].id).toBe(original)
    expect(slides()[0].firstElementChild?.textContent).toBe("Original")
    editor.doc.redo(); await settle()
    expect(slides()).toHaveLength(1)
    expect(slides()[0].querySelector("h1, p")).toBeNull()
  })

  it("keeps direct DOM and remote deletions blank without changing other content or selection", async () => {
    const [one, two] = seed()
    const anchor = $.anchor, offset = $.anchorOffset
    two.replaceChildren(document.createComment("preserve"), document.createTextNode(" \n"))
    await settle()
    expect(two.querySelector("p")).toBeNull()
    expect(two.innerHTML).toContain("<!--preserve-->")
    expect($.anchor).toBe(anchor); expect($.anchorOffset).toBe(offset)
    editor.doc.syncFromDOM()
    editor.doc.doc.transact(() => editor.doc.body.delete(0, editor.doc.body.length), "remote-test")
    await settle()
    expect(slides()).toHaveLength(1)
    expect(slides()[0].querySelector("h1, p")).toBeNull()
    expect(links()).toHaveLength(1)
    expect($.anchor).toBe(slides()[0])
    expect(one.isConnected).toBe(false)
    const serialized = await editor.serializeHTML(true)
    expect(new DOMParser().parseFromString(serialized, "text/html").querySelector(".ww-slide p")).toBeNull()
    expect(serialized).not.toContain("◆")
  })

  it("omits slide direction controls and their descendants from the selection path", () => {
    const [one] = seed()
    // Happy DOM does not resolve percentage transforms to matrices.
    one.querySelector<HTMLElement>(".ww-slide-next")!.style.transform = "none"
    $.selectElement(one.querySelector(".ww-slide-next")!)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    editor.postSelectionPath()
    expect(postMessage.mock.calls.filter(([message]) => message.type === selectionChangeEvent).at(-1)![0].detail.path).toEqual([
      {path: [], name: "Slides", icon: "Presentation"},
      {path: [0, 0], name: "Slide 1", icon: "Rectangle", numberedName: {source: "Slide {number}", number: 1}},
    ])
  })

  it("rechecks empty-document Slides requests against the current DOM", () => {
    document.body.firstElementChild!.textContent = "new content"
    expect(editor.features.slides.actions.startSlides({type: "startSlides"})).toBe(false)
    expect(editor.getDocumentLayoutState().mode).toBe("document")
    document.body.firstElementChild!.textContent = ""
    expect(editor.features.slides.actions.startSlides({type: "startSlides"})).toBe(true)
    expect(slides()).toHaveLength(1)
    expect(links()).toHaveLength(1)
  })

  it("groups original nodes, comments, raw text, SVG and widgets without rebuilding them", () => {
    document.body.innerHTML = '<p id="p">Before</p><!--note-->raw text<custom-card data-authored="yes"><section>Widget content</section></custom-card><svg><circle r="5"/></svg><style>p {color:red}</style>'
    const nodes = Array.from(document.body.childNodes), widget = document.querySelector("custom-card")!
    const rawText = nodes[2]
    editor.doc.syncFromDOM()
    expect(convert("slides")).toBe(true)
    editor.doc.syncFromDOM()
    const repairedText = Array.from(document.body.querySelectorAll("p")).find(paragraph => paragraph.textContent === "raw text")!
    expect(rawText.isConnected).toBe(true)
    expect(rawText.parentElement?.localName).toBe("p")
    expect(repairedText).not.toBeNull()
    const expectedNodes = nodes.map(node => node === rawText ? repairedText : node)
    expect(Array.from(slides()[0].childNodes).slice(0, expectedNodes.length - 1)).toEqual(expectedNodes.slice(0, -1))
    expect(document.body.contains(nodes.at(-1)!)).toBe(true)
    expect(document.querySelector("custom-card")).toBe(widget)
    expect(links()[0].getAttribute("href")).toBe(`#${slides()[0].id}`)
    expect(convert("document")).toBe(true)
    expect(document.querySelector(".ww-slides-viewport, .ww-slide, .ww-slides-navigation, .ww-slide-directions")).toBeNull()
    expect(Array.from(document.body.childNodes).filter(node => expectedNodes.includes(node))).toEqual(expectedNodes)
    expect(convert("slides")).toBe(true)
    expect(slides()).toHaveLength(1); expect(links()).toHaveLength(1)
  })

  it("withholds custom roots, malformed existing carousels, locks and stale requests", () => {
    for(const html of ['<custom-document role="document"><p>x</p></custom-document>', '<div class="ww-slides-viewport"><p>One</p></div>']) {
      document.body.innerHTML = html; expect(convert("slides")).toBe(false); expect(document.body.innerHTML).toBe(html)
    }
    document.body.innerHTML = "<p>x</p>"
    expect(convert("slides")).toBe(true)
    const owner = {}; editor.lockEditing(owner)
    expect(editor.features.slides.actions.addSlide({type: "addSlide"})).toBe(false)
    expect(convert("document")).toBe(false); editor.unlockEditing(owner)
    expect(editor.setDocumentLayout("document", "canvas")).toBe(false)
  })

  it("repairs malformed saved Slides structure before importing it into Yjs", () => {
    editor.destroy()
    document.body.className = "ww-slides"
    document.body.innerHTML = '<div class="ww-slides-viewport"><section class="ww-slide" id="slide-one"><h1>One</h1></section></div><p id="loose">Loose content</p><div class="ww-slides-viewport"><section class="ww-slide" id="slide-two"><blockquote>Two</blockquote></section></div><nav class="ww-slides-navigation" aria-label="Slides"></nav>'
    const loose = document.querySelector<HTMLParagraphElement>("#loose")!
    const first = document.querySelector<HTMLElement>("#slide-one")!
    const second = document.querySelector<HTMLElement>("#slide-two")!

    editor = new DOMEditor()

    expect(document.body.querySelectorAll(":scope > .ww-slides-viewport")).toHaveLength(1)
    expect(slides().map(slide => slide.id)).toEqual(expect.arrayContaining(["slide-one", "slide-two"]))
    expect(slides().length).toBeGreaterThanOrEqual(3)
    expect(slides().some(slide => slide.contains(loose))).toBe(true)
    expect(document.querySelector("#slide-one")).toBe(first)
    expect(document.querySelector("#slide-two")).toBe(second)
    const shared = sharedDOMBody(editor.doc.doc).toString()
    expect(shared).toContain('id="slide-one"')
    expect(shared).toContain('id="slide-two"')
    expect(shared).toContain('id="loose"')
    expect(shared).toContain("Loose content")
  })

  it("switches directly between Canvas and Slides in a single undo step, preserving irregular content", async () => {
    document.body.innerHTML = '<p id="intro">Hello</p><!--keep--><custom-card data-authored="yes"><em>Widget</em></custom-card><svg><circle r="5"/></svg><blockquote id="nested"><p>Nested</p></blockquote>'
    await settle()
    expect(convert("canvas")).toBe(true)
    const content = Array.from(document.body.childNodes)
    const originalHTML = editor.toHTML(true)
    expect(editor.getDocumentLayoutState().conversions?.slides).toBeNull()
    expect(convert("slides")).toBe(true)
    expect(content.every(node => slides()[0].contains(node))).toBe(true)
    expect(document.querySelector("custom-card")!.getAttribute("data-authored")).toBe("yes")
    await settle()
    editor.doc.undo(); await settle()
    expect(editor.getDocumentLayoutState().mode).toBe("canvas")
    expect(editor.toHTML(true)).toBe(originalHTML)
    editor.doc.redo(); await settle()
    expect(editor.getDocumentLayoutState().mode).toBe("slides")
    const deckHTML = editor.toHTML(true)
    const deckContent = Array.from(slides()[0].childNodes).filter(node => !(node instanceof Element && node.matches(".ww-slide-directions")))
    expect(editor.getDocumentLayoutState().conversions?.canvas).toBeNull()
    expect(convert("canvas")).toBe(true)
    expect(Array.from(document.body.childNodes)).toEqual(deckContent)
    expect(document.querySelector(".ww-slides-viewport, .ww-slide")).toBeNull()
    expect(document.querySelectorAll("custom-card, svg, #nested")).toHaveLength(3)
    await settle()
    editor.doc.undo(); await settle()
    expect(editor.getDocumentLayoutState().mode).toBe("slides")
    expect(editor.toHTML(true)).toBe(deckHTML)
    editor.doc.redo(); await settle()
    expect(editor.getDocumentLayoutState().mode).toBe("canvas")
    expect(convert("slides")).toBe(true)
    expect(document.querySelector<HTMLElement>(".ww-slides-viewport")!.style.position).not.toBe("absolute")
    expect(document.querySelectorAll("custom-card, svg, #nested")).toHaveLength(3)
  })

  it("removes slide navigation from shared and exported content on exit, with undo and redo", async () => {
    seed()
    const authoredQuote = document.createElement("blockquote")
    authoredQuote.innerHTML = '<a href="https://example.com">Authored link</a>'
    slides()[0].append(authoredQuote)
    await settle()
    const remote = new Y.Doc()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
    expect(convert("document")).toBe(true)
    await settle()
    expect(document.querySelector(".ww-slides-navigation, .ww-slide-directions")).toBeNull()
    expect(document.body.contains(authoredQuote)).toBe(true)
    const saved = new DOMParser().parseFromString(await editor.serializeHTML(true), "text/html")
    expect(saved.body.querySelector(".ww-slides-viewport, .ww-slide, .ww-slides-navigation, .ww-slide-directions")).toBeNull()
    Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
    expect(sharedDOMBody(remote).toString()).not.toContain("ww-slides-navigation")
    expect(sharedDOMBody(remote).toString()).not.toContain("ww-slide-directions")
    expect(sharedDOMBody(remote).toString()).not.toContain("ww-slides-viewport")
    expect(sharedDOMBody(remote).toString()).not.toContain('class="ww-slide"')
    editor.doc.undo(); await settle()
    expect(editor.getDocumentLayoutState().mode).toBe("slides")
    expect(links()).toHaveLength(2)
    editor.doc.redo(); await settle()
    expect(editor.getDocumentLayoutState().mode).toBe("document")
    expect(document.querySelector(".ww-slides-navigation, .ww-slide-directions")).toBeNull()
    remote.destroy()
  })

  it("unwraps multiple slides in order and preserves authored nesting when converting to Canvas", () => {
    const originalSlides = seed()
    const nested = document.createElement("blockquote")
    nested.innerHTML = '<p>Nested content</p>'
    originalSlides[0].append(nested)
    const content = originalSlides.flatMap(slide => Array.from(slide.childNodes)
      .filter(node => !(node instanceof Element && node.matches(".ww-slide-directions"))))
    expect(convert("canvas")).toBe(true)
    expect(Array.from(document.body.childNodes)).toEqual(content)
    expect(nested.innerHTML).toBe('<p>Nested content</p>')
    expect(document.querySelector(".ww-slide, .ww-slides-viewport, .ww-slide-directions")).toBeNull()
    expect(links()).toHaveLength(0)
    expect(convert("slides")).toBe(true)
    expect(slides()).toHaveLength(1)
    expect(content.every(node => slides()[0].contains(node))).toBe(true)
    expect(links()).toHaveLength(1)
  })

  describe.each([
    ["document", "canvas"], ["document", "slides"], ["canvas", "document"],
    ["canvas", "slides"], ["slides", "document"], ["slides", "canvas"],
  ] as const)("selection retention from %s to %s", (source, target) => {
    beforeEach(() => {
      document.body.innerHTML = '<p>First</p><blockquote><p id="selected">Before <strong>selected</strong> after</p></blockquote><img alt="Authored image">'
      if(source !== "document") expect(convert(source)).toBe(true)
    })

    it.each(["caret", "forward", "backward"])("preserves a %s text selection in nested content", async kind => {
      const paragraph = document.querySelector("#selected")!
      const start = paragraph.firstChild!, end = paragraph.querySelector("strong")!.firstChild!
      const anchor = kind === "backward" ? end : start, focus = kind === "caret" ? start : kind === "backward" ? start : end
      $.selectRange(anchor, 2, focus, kind === "caret" ? 2 : 5)
      const text = document.getSelection()!.toString()
      expect(convert(target)).toBe(true)
      await settle()
      const selection = document.getSelection()!
      expect(selection.anchorNode).toBe(anchor)
      expect(selection.anchorOffset).toBe(2)
      expect(selection.focusNode).toBe(focus)
      expect(selection.focusOffset).toBe(kind === "caret" ? 2 : 5)
      expect(selection.toString()).toBe(text)
    })

    it("retains a selected authored element", async () => {
      const element = document.querySelector("img")!
      $.selectElement(element)
      editor.features.selection.processSelection()
      expect(convert(target)).toBe(true)
      await settle()
      expect($.selectedElement).toBe(element.parentElement?.matches("picture") ? element.parentElement : element)
    })

    it("retains an explicit document selection across layout conversion", async () => {
      $.selectElement(document.body)
      expect(convert(target)).toBe(true)
      await settle()
      expect($.selectedElement).toBe(document.body)
    })

    it("retains an explicit authored quote selection", async () => {
      const quote = document.querySelector("blockquote")!
      $.move(quote.querySelector("p")!.firstChild!, 2)
      expect(editor.features.selection.selectSectionElement(quote)).toBe(true)
      expect(convert(target)).toBe(true)
      await settle()
      expect(editor.features.selection.selectedSectionElement).toBe(quote)
    })

    it("retains a gap adjacent to moved top-level content", async () => {
      const element = document.body.querySelector("p")!
      $.selectGap(element, "before")
      expect(convert(target)).toBe(true)
      await settle()
      expect($.anchor).toBe(element.parentNode)
      expect($.anchorOffset).toBe(Array.from(element.parentNode!.childNodes).indexOf(element))
    })
  })

  it("restores retained text selections through conversion undo and redo", async () => {
    document.body.innerHTML = '<p>First</p><p id="selected">Second</p>'
    expect(convert("canvas")).toBe(true)
    const text = document.querySelector("#selected")!.firstChild!
    $.selectRange(text, 5, text, 2)
    await settle()
    expect(convert("slides")).toBe(true)
    await settle()
    for(const undo of [true, false]) {
      if(undo) editor.doc.undo()
      else editor.doc.redo()
      await settle()
      expect(editor.getDocumentLayoutState().mode).toBe(undo ? "canvas" : "slides")
      expect(document.getSelection()!.toString()).toBe("con")
      expect($.anchorOffset).toBe(5)
      expect($.focusOffset).toBe(2)
    }
  })

  it("preserves an authored empty paragraph and its selection when entering Slides", async () => {
    const paragraph = document.body.querySelector("p")!
    paragraph.id = "authored"
    $.move(paragraph)
    expect(convert("slides")).toBe(true)
    await settle()
    expect($.anchor).toBe(paragraph)
    expect($.anchorOffset).toBe(0)
    expect(slides()[0].contains(paragraph)).toBe(true)
  })

  it.each([
    ["document", "canvas"], ["document", "slides"], ["canvas", "document"],
    ["canvas", "slides"], ["slides", "document"], ["slides", "canvas"],
  ] as const)("keeps an editable caret when switching an empty %s to %s", async (source, target) => {
    if(source !== "document") expect(convert(source)).toBe(true)
    const previous = source === "slides" ? slides()[0] : document.body.querySelector("p")!
    $.move(previous)
    expect(convert(target)).toBe(true)
    await settle()
    const initial = previous.isConnected ? previous : target === "slides" ? slides()[0] : document.body.querySelector("p")!
    expect(initial).not.toBeNull()
    expect($.anchor).toBe(initial)
    expect($.anchorOffset).toBe(0)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(hasPresentationState(initial, "text-selected")).toBe(false)
    expect(hasPresentationState(initial, "empty-selected")).toBe(true)
    expect(hasPresentationState(initial, "element-selected")).toBe(false)
    expect(hasPresentationState(document.body, "node-selection-active")).toBe(false)
    expect($.isElementSelection).toBe(false)
    expect(initial.childNodes).toHaveLength(target === "slides" ? 1 : 0)
    if(target !== "document") expect(editor.features.transformation.target).toBe(target === "slides" ? null : initial)
  })

  it("starts clean when switching between empty templates, including an empty Canvas", async () => {
    for(const mode of ["slides", "document", "slides", "canvas", "slides", "document", "canvas", "document", "slides"] as const) {
      expect(convert(mode)).toBe(true)
      await settle()
      if(mode === "slides") {
        expect(slides()).toHaveLength(1)
        expect(Array.from(slides()[0].children, child => child.localName)).toEqual(["nav"])
        expect(slides()[0].querySelector("h1, p")).toBeNull()
      }
      else {
        expect(Array.from(document.body.children, child => child.localName)).toEqual(["p"])
        expect(document.body.textContent).toBe("")
        expect(document.querySelector(".ww-slides-viewport, .ww-slide, nav")).toBeNull()
      }
    }
    expect(convert("canvas")).toBe(true)
    document.body.replaceChildren()
    expect(convert("slides")).toBe(true)
    expect(Array.from(slides()[0].children, child => child.localName)).toEqual(["nav"])
    editor.features.slides.actions.addSlide({type: "addSlide"})
    expect(convert("document")).toBe(true)
    expect(editor.toHTML(true)).toBe("<p></p>")
  })

  it("resets empty slide text blocks with selection markers on native line breaks", () => {
    expect(convert("slides")).toBe(true)
    const paragraph = document.createElement("p"); slides()[0].prepend(paragraph)
    for(const item of slides()[0].querySelectorAll("h1, p")) {
      item.innerHTML = '<br class="◆ ◆empty-selected">'
    }
    expect(convert("document")).toBe(true)
    expect(editor.toHTML(true)).toBe("<p></p>")
    expect($.anchor).toBe(document.body.firstElementChild)
    expect($.anchorOffset).toBe(0)
  })

  it.each(['<custom-card></custom-card>', '<picture><img alt=""></picture>', '<svg><circle r="5"/></svg>', '<!--keep-->', '<blockquote></blockquote>', '<p id="anchor"></p>', '<p><br class="authored"></p>', '<p style="border: 1px solid red"></p>'])("preserves textless authored content on exit: %s", async html => {
    expect(convert("slides")).toBe(true)
    const template = document.createElement("template")
    template.innerHTML = html
    const node = template.content.firstChild!
    slides()[0].append(node)
    await settle()
    expect(convert("document")).toBe(true)
    expect(node.parentNode).toBe(document.body)
    expect(document.querySelector(".ww-slides-viewport, .ww-slide")).toBeNull()
  })

  it("repairs current slide content before converting its layout", () => {
    expect(convert("slides")).toBe(true)
    const viewport = document.querySelector(".ww-slides-viewport")!
    const comment = document.createComment("between slides")
    viewport.prepend(comment)
    const text = document.createTextNode("Added externally")
    slides()[0].append(text)
    editor.doc.syncFromDOM()
    editor.toHTML(true)
    expect(text.isConnected).toBe(true)
    expect(text.parentElement?.localName).toBe("p")
    expect(text.parentElement?.textContent).toContain("Added externally")
    expect(editor.getDocumentLayoutState().conversions?.canvas).toBeNull()
    expect(convert("canvas")).toBe(true)
    expect(editor.getDocumentLayoutState().mode).toBe("canvas")
    expect(document.body.textContent).toContain("Added externally")
    expect(document.body.firstChild).toBe(comment)
  })

  it("updates authored links with local add, move and delete, with undo/redo", async () => {
    const [one, two] = seed()
    editor.doc.syncFromDOM()
    expect(editor.features.slides.actions.moveSlide({type: "moveSlide", direction: "later"})).toBe(true)
    expect(slides()).toEqual([two, one])
    expect(links().map(link => link.hash)).toEqual([`#${two.id}`, `#${one.id}`])
    editor.doc.undo(); await settle()
    expect(slides().map(slide => slide.id)).toEqual([one.id, two.id])
    expect(links().map(link => link.hash)).toEqual([`#${one.id}`, `#${two.id}`])
    editor.doc.redo(); await settle()
    expect(slides().map(slide => slide.id)).toEqual([two.id, one.id])
    $.move(slides()[0].firstElementChild!)
    expect(editor.features.slides.actions.removeSlide({type: "removeSlide"})).toBe(true)
    expect(slides()).toHaveLength(1); expect(links()).toHaveLength(1)
    expect(links()[0].hash).toBe(`#${slides()[0].id}`)
  })

  it("rejects a stale delete button when the selected node was replaced", async () => {
    const [one] = seed(); await settle()
    const remove = button("remove")
    one.replaceWith(one.cloneNode(true)); remove.click()
    expect(slides()).toHaveLength(2)
  })

  it("duplicates the clicked slide with fresh IDs, authored content, and navigation in one undo step", async () => {
    const [one, two] = seed()
    one.querySelector("h1")!.id = "original-heading"
    const authored = document.createElement("p")
    authored.style.left = "30px"
    authored.innerHTML = `<!--kept--><a href="#original-heading">Local</a> <a href="#${two.id}">Other slide</a>`
    authored.classList.add("◆editor-marker")
    one.insertBefore(authored, one.querySelector("nav"))
    $.move(two.querySelector("p")!)
    editor.doc.syncFromDOM()
    await settle()

    const duplicate = button("duplicate")
    expect(duplicate.getAttribute("aria-label")).toBe("Duplicate slide 1")
    duplicate.click()

    const [first, copy, last] = slides()
    const copyHeading = copy.querySelector("h1")!, [local, external] = copy.querySelectorAll<HTMLAnchorElement>("p a")
    expect(first).toBe(one)
    expect(last).toBe(two)
    expect(copy.id).not.toBe(one.id)
    expect(copy.id).toMatch(/^slide-[0-9a-f-]{36}$/i)
    expect(copyHeading.id).not.toBe("original-heading")
    expect(local.hash).toBe(`#${copyHeading.id}`)
    expect(external.hash).toBe(`#${two.id}`)
    expect(local.parentElement!.innerHTML).toContain("<!--kept-->")
    expect(local.parentElement!.style.left).toBe("30px")
    expect(local.parentElement!.classList.contains("◆editor-marker")).toBe(false)
    expect(copy.contains(document.getSelection()?.anchorNode ?? null)).toBe(true)
    expect(links().map(link => link.hash)).toEqual([`#${one.id}`, `#${copy.id}`, `#${two.id}`])
    expect(copy.querySelector("a.ww-slide-previous")?.getAttribute("href")).toBe(`#${one.id}`)
    expect(copy.querySelector("a.ww-slide-next")?.getAttribute("href")).toBe(`#${two.id}`)
    const html = editor.toHTML(true)
    expect(html).not.toContain('name="duplicate"')
    expect(html).not.toContain("slide-reorderable")
    expect(html).not.toContain("slide-drop-marker")

    editor.doc.undo(); await settle()
    expect(slides().map(slide => slide.id)).toEqual([one.id, two.id])
    expect(links().map(link => link.hash)).toEqual([`#${one.id}`, `#${two.id}`])
    editor.doc.redo(); await settle()
    expect(slides().map(slide => slide.id)).toEqual([one.id, copy.id, two.id])
  })

  it("rejects a stale duplicate button when the source slide was replaced", async () => {
    const [one] = seed(); await settle()
    const duplicate = button("duplicate")
    one.replaceWith(one.cloneNode(true)); duplicate.click()
    expect(slides()).toHaveLength(2)
  })

  it.each(["drop", "Escape", "pointercancel", "outside", "replaced"] as const)("reorders slide tabs on drop and cleans up on %s", async end => {
    const [one, two] = seed()
    expect(editor.features.slides.actions.addSlide({type: "addSlide"})).toBe(true)
    const original = slides(), third = original[1]
    expect(original).toEqual([one, third, two])
    editor.doc.syncFromDOM()
    await settle()
    const tabs = links(), nav = tabs[0].parentElement!
    const comment = document.createComment("trailing authored comment")
    two.after(comment)
    editor.doc.syncFromDOM()
    vi.spyOn(nav, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 0, 100, 34))
    for(const [index, tab] of tabs.entries()) {
      vi.spyOn(tab, "getBoundingClientRect").mockReturnValue(new DOMRect(14 + index * 30, 2, 28, 28))
    }
    const pointer = (type: string, target: EventTarget, clientX: number, clientY = 16) => target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, isPrimary: true, pointerId: 7, button: 0, clientX, clientY,
    }))
    pointer("pointerdown", tabs[0], 24)
    pointer("pointermove", tabs[2], 103)
    await settle()
    const preview = editor.appendix.querySelector<HTMLElement>('[part="slide-drag-preview"]')!
    expect(preview.hidden).toBe(false)
    expect(preview.textContent).toBe(tabs[0].textContent)
    expect(preview.children).toHaveLength(0)
    expect(editor.appendix.contains(preview)).toBe(true)
    expect(document.body.querySelector('[part="slide-drag-preview"]')).toBeNull()
    expect(preview.style.translate).toBe("93px 2px")
    const marker = editor.appendix.querySelector<HTMLElement>('[part="slide-drop-marker"]')!
    expect(marker.hidden).toBe(false)
    expect(slides()).toEqual(original)
    expect(hasPresentationState(tabs[0], "slide-tab-dragging")).toBe(true)

    if(end === "Escape") document.body.dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}))
    if(end === "pointercancel") pointer("pointercancel", document.body, 103)
    const replacement = one.cloneNode(true) as HTMLElement
    if(end === "replaced") one.replaceWith(replacement)
    pointer("pointerup", tabs[2], 103, end === "outside" ? 100 : 16)
    expect(marker.hidden).toBe(true)
    expect(editor.appendix.querySelector('[part="slide-drag-preview"]')).toBeNull()
    expect(hasPresentationState(tabs[0], "slide-tab-dragging")).toBe(false)
    if(end === "drop") {
      expect(slides()).toEqual([third, two, one])
      expect(one.nextSibling).toBe(comment)
      expect(links().map(link => link.hash)).toEqual([`#${third.id}`, `#${two.id}`, `#${one.id}`])
      editor.doc.undo(); await settle()
      expect(slides().map(slide => slide.id)).toEqual(original.map(slide => slide.id))
    }
    else expect(slides()).toEqual([end === "replaced" ? replacement : one, third, two])
  })

  it("preserves boundaries for Enter, edge deletion and cross-slide edits", async () => {
    const [one, two] = seed(), text = one.querySelector("p")!.firstChild!
    $.move(text, 2); editor.features.manipulation.insert(undefined, 5)
    expect(slides()).toEqual([one, two]); expect(one.querySelectorAll("p")).toHaveLength(2)
    $.move(two.firstElementChild!.firstChild!, 0); editor.features.manipulation.delete("backward")
    expect(slides()).toEqual([one, two])
    $.move(one, 1)
    const data = new DataTransfer(); data.setData("text/html", "<p>Pasted</p>")
    one.dispatchEvent(new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData: data}))
    expect(slides()).toEqual([one, two]); expect(one.textContent).toContain("Pasted")
    // Positioned text boxes normally clamp selections to their own flow.
    // Exercise the command guards with an unprocessed cross-slide range.
    editor.features.selection.disable()
    document.getSelection()!.setBaseAndExtent(one.querySelector("h1")!.firstChild!, 1, two.firstElementChild!.firstChild!, 2)
    const before = document.body.innerHTML
    editor.features.manipulation.delete(); editor.features.manipulation.insert(document.createTextNode("replacement"))
    expect(await editor.features.manipulation.cut()).toBe(false)
    const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "x"})
    two.dispatchEvent(event); expect(event.defaultPrevented).toBe(true); expect(document.body.innerHTML).toBe(before)
  })

  it("exports identical CSS and authored navigation with no reader runtime", async () => {
    seed()
    const root = new DOMParser().parseFromString(await editor.serializeHTML(true), "text/html")
    expect(root.querySelector("nav.ww-slides-navigation")?.innerHTML).toBe(cloneWithoutEditorMarkers(document.querySelector("nav.ww-slides-navigation")!, true).innerHTML)
    expect(root.querySelector("nav.ww-slides-navigation")?.className).toBe("ww-slides-navigation")
    expect(root.querySelectorAll("script")).toHaveLength(0)
    expect(root.head.textContent).toContain(slidesStyles)
    expect(root.body.innerHTML).not.toContain("slide-navigation-actions")
    expect(root.body.innerHTML).not.toContain("◆slide-navigation-editing")
    for(const link of root.querySelectorAll<HTMLAnchorElement>("nav a[href]")) expect(root.getElementById(decodeURIComponent(link.hash.slice(1)))).not.toBeNull()
    editor.features.slides.disable()
    expect(editor.appendix.querySelector("[part=slide-navigation-actions]")).toBeNull()
    expect(links()).toHaveLength(2)
  })

  it("enhances navigation with appendix-only controls and cleans up", async () => {
    seed(); await settle()
    const nav = document.querySelector("nav.ww-slides-navigation")!
    const actions = editor.appendix.querySelector("[part=slide-navigation-actions]")!
    expect(editor.appendix.querySelector("[part=slide-editing-controls]")).toBeNull()
    expect(Array.from(actions.querySelectorAll("button"), button => button.getAttribute("aria-label"))).toEqual([
      "Scroll slide tabs backward", "Scroll slide tabs forward", "Add slide",
      "Remove slide 1", "Duplicate slide 1", "Remove slide 2", "Duplicate slide 2",
    ])
    expect(document.body.querySelector("[part=slide-navigation-actions]")).toBeNull()
    expect(hasPresentationState(nav, "slide-navigation-editing")).toBe(true)
    const [first] = links()
    expect(hasPresentationState(first, "slide-reorderable")).toBe(true)
    button("add").click(); expect(slides()).toHaveLength(3)
    button("remove").click(); expect(slides()).toHaveLength(2)
    expect(convert("document")).toBe(true)
    expect(hasPresentationState(nav, "slide-navigation-editing")).toBe(false)
    expect(hasPresentationState(first, "slide-reorderable")).toBe(false)
    expect((actions as HTMLElement).hidden).toBe(true)
    expect(convert("slides")).toBe(true)
    editor.features.slides.disable()
    expect(hasPresentationState(nav, "slide-navigation-editing")).toBe(false)
    expect(editor.appendix.querySelector("[part=slide-navigation-actions]")).toBeNull()
  })

  it("scrolls overflowing slide tabs and updates arrow availability", async () => {
    seed(); await settle()
    const nav = document.querySelector<HTMLElement>("nav.ww-slides-navigation")!
    vi.spyOn(nav, "clientWidth", "get").mockReturnValue(100)
    vi.spyOn(nav, "scrollWidth", "get").mockReturnValue(300)
    const scroll = vi.spyOn(nav, "scrollBy").mockImplementation(() => {})
    nav.dispatchEvent(new Event("scroll")); await settle()
    expect(button("scroll-back").hidden).toBe(false)
    expect(button("scroll-back").disabled).toBe(true)
    expect(button("scroll-forward").disabled).toBe(false)
    button("scroll-forward").click()
    expect(scroll).toHaveBeenCalledWith({left: 100, behavior: "smooth"})
    nav.scrollLeft = 200
    nav.dispatchEvent(new Event("scroll")); await settle()
    expect(button("scroll-back").disabled).toBe(false)
    expect(button("scroll-forward").disabled).toBe(true)
    button("scroll-back").click()
    expect(scroll).toHaveBeenCalledWith({left: -100, behavior: "smooth"})
    editor.features.slides.disable()
    expect(editor.appendix.querySelector('[name="scroll-back"]')).toBeNull()
  })

  it.each(["disabled", "reduced"])("scrolls slide tabs instantly when motion is %s", async preference => {
    seed(); await settle()
    const nav = document.querySelector<HTMLElement>("nav.ww-slides-navigation")!
    vi.spyOn(nav, "clientWidth", "get").mockReturnValue(100)
    vi.spyOn(nav, "scrollWidth", "get").mockReturnValue(300)
    const scroll = vi.spyOn(nav, "scrollBy").mockImplementation(() => {})
    if(preference === "disabled") nav.style.setProperty("--ww-ui-transition", "none")
    else vi.spyOn(window, "matchMedia").mockImplementation(query => ({matches: query.includes("prefers-reduced-motion")} as MediaQueryList))
    try {
      nav.dispatchEvent(new Event("scroll")); await settle()
      button("scroll-forward").click()
      expect(scroll).toHaveBeenLastCalledWith({left: 100, behavior: "instant"})
      nav.scrollLeft = 200
      nav.dispatchEvent(new Event("scroll")); await settle()
      button("scroll-back").click()
      expect(scroll).toHaveBeenLastCalledWith({left: -100, behavior: "instant"})
    }
    finally { nav.style.removeProperty("--ww-ui-transition") }
  })

  it("reuses the visible slide until scrolling or authored changes invalidate its geometry", () => {
    const [one, two] = seed()
    const viewport = one.parentElement!
    Object.defineProperty(viewport, "clientWidth", {configurable: true, value: 640})
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 360))
    const first = vi.spyOn(one, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 360))
    const second = vi.spyOn(two, "getBoundingClientRect").mockReturnValue(new DOMRect(640, 0, 640, 360))
    expect(editor.features.slides.current()).toBe(one)
    const measurements = first.mock.calls.length + second.mock.calls.length
    expect(editor.features.slides.current()).toBe(one)
    expect(first.mock.calls.length + second.mock.calls.length).toBe(measurements)
    one.classList.add("◆test-marker")
    expect(editor.features.slides.current()).toBe(one)
    expect(first.mock.calls.length + second.mock.calls.length).toBe(measurements)
    one.classList.remove("◆test-marker")
    viewport.scrollLeft = 640
    first.mockReturnValue(new DOMRect(-640, 0, 640, 360))
    second.mockReturnValue(new DOMRect(0, 0, 640, 360))
    expect(editor.features.slides.current()).toBe(two)
    two.setAttribute("title", "changed outside the editor")
    editor.features.slides.current()
    expect(first.mock.calls.length + second.mock.calls.length).toBeGreaterThan(measurements + 2)
    viewport.scrollLeft = 960
    first.mockReturnValue(new DOMRect(-960, 0, 1600, 900))
    second.mockReturnValue(new DOMRect(640, 0, 1600, 900))
    expect(editor.features.slides.current()).toBe(one)
  })

  it("removes the bubble's slide and keeps neighboring previous/next links correct", async () => {
    const [one, two] = seed(); $.move(two.firstElementChild!)
    await settle()
    expect(one.querySelector(".ww-slide-previous")?.hasAttribute("href")).toBe(false)
    expect(one.querySelector(".ww-slide-next")?.getAttribute("href")).toBe(`#${two.id}`)
    expect(two.querySelector(".ww-slide-previous")?.getAttribute("href")).toBe(`#${one.id}`)
    expect(two.querySelector(".ww-slide-next")?.getAttribute("aria-disabled")).toBe("true")
    const removeFirst = editor.appendix.querySelector<HTMLButtonElement>('[aria-label="Remove slide 1"]')!
    expect(removeFirst.textContent).toBe("×")
    removeFirst.click()
    expect(slides()).toEqual([two])
    expect(two.querySelector(".ww-slide-previous")?.hasAttribute("href")).toBe(false)
    expect(document.getSelection()?.anchorNode).toBe(two.firstElementChild)
    expect(links()).toHaveLength(1)
  })

  it("synchronizes authored navigation and preserves external changes without repair", async () => {
    seed(); editor.doc.syncFromDOM()
    const remote = new Y.Doc(); Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
    expect(sharedDOMBody(remote).toString()).toContain("ww-slides-navigation")
    const viewport = document.querySelector(".ww-slides-viewport")!
    viewport.append(document.createComment("external change")); slides()[0].id = "externally-changed"
    const html = editor.toHTML(true); await settle()
    expect(editor.toHTML(true)).toBe(html)
    expect(links()[0].hash).not.toBe("#externally-changed")
    remote.destroy()
  })
})
