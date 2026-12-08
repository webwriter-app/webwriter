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

describe("CSS-only Slides layout", () => {
  it.each(["slide", "viewport", "body", "html"].flatMap(surface =>
    ["text", "element", "media", "slide"].map(kind => ({surface, kind}))))("clears $kind selection on a $surface background click without a visible caret", async ({surface, kind}) => {
    const [slide] = seed(), paragraph = slide.querySelector("p")!
    vi.spyOn(editor.features.slides, "current").mockReturnValue(slide)
    const style = document.createElement("style"); style.textContent = editorStyleString; document.head.append(style)
    if(kind === "text") $.selectRange(paragraph.firstChild!, 1, paragraph.firstChild!, 4)
    else if(kind === "element") editor.features.selection.selectElement(paragraph)
    else if(kind === "slide") editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 0]})
    else {
      const picture = document.createElement("picture")
      picture.append(document.createElement("img")); slide.append(picture)
      editor.features.selection.captureElement(picture)
    }
    editor.features.selection.processSelection()
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 640, 360))
    const target = surface === "slide" ? slide : surface === "viewport" ? slide.parentElement!
      : surface === "body" ? document.body : document.documentElement
    for(const type of ["pointerdown", "pointerup", "click"]) target.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, pointerId: 3, clientX: surface === "slide" ? 600 : 20, clientY: surface === "slide" ? 400 : 20,
    }))
    await settle()
    editor.features.selection.processSelection()
    expect($.selectedElements).toEqual([])
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(editor.features.transformation.target).toBeNull()
    expect((presentationStateElements(document, "element-selected", "text-selected", "gap-before-selected", "gap-after-selected")[0] ?? null)).toBeNull()
    expect(hasPresentationState(slide, "empty-selected")).toBe(true)
    expect(getComputedStyle(slide).caretColor).toBe("transparent")
    expect(getComputedStyle(paragraph).caretColor).toBe("transparent")
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    $.move(paragraph.firstChild!, 2)
    editor.features.selection.processSelection()
    expect(hasPresentationState(slide, "empty-selected")).toBe(false)
    // Caret paint is installed when processing ends, after its last change to
    // the DOM. Happy DOM keeps computed styles until a node changes.
    const probe = document.createElement("span")
    editor.appendix.append(probe); probe.remove()
    expect(getComputedStyle(paragraph).caretColor).not.toBe("transparent")
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it.each(["caret", "range", "backward", "media"])("retains %s selection when native editing focuses the slide", async kind => {
    const [slide] = seed()
    await settle()
    const paragraph = slide.querySelector("p")!, text = paragraph.firstChild!
    if(kind === "media") {
      const picture = document.createElement("picture")
      picture.append(document.createElement("img")); slide.append(picture)
      editor.features.selection.captureElement(picture)
    }
    else $.selectRange(text, kind === "backward" ? 4 : 1, text, kind === "caret" ? 1 : kind === "backward" ? 1 : 4)
    const selection = document.getSelection()!, range = selection.getRangeAt(0).cloneRange()
    const anchor = selection.anchorNode, offset = selection.anchorOffset
    slide.dispatchEvent(new FocusEvent("focusin", {bubbles: true}))
    await settle()
    expect(selection.anchorNode).toBe(anchor)
    expect(selection.anchorOffset).toBe(offset)
    expect(selection.getRangeAt(0).startContainer).toBe(range.startContainer)
    expect(selection.getRangeAt(0).endOffset).toBe(range.endOffset)
    if(kind === "media") expect(editor.features.selection.captureSelectedElement?.localName).toBe("picture")
  })

  it("uses the shared canvas text insertion on the current slide at slide zoom", async () => {
    const [one, two] = seed()
    vi.spyOn(editor.features.slides, "current").mockReturnValue(two)
    vi.spyOn(two, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 50, 640, 360))
    editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "zoom-out"})
    const oneHTML = cloneWithoutEditorMarkers(one, true).innerHTML
    const doubleClick = (target: Element, clientX = 400, clientY = 300) => target.dispatchEvent(new MouseEvent("dblclick", {
      bubbles: true, cancelable: true, composed: true, clientX, clientY, button: 0,
    }))
    doubleClick(one)
    doubleClick(document.body, 20, 20)
    expect(two.querySelectorAll("p")).toHaveLength(1)
    doubleClick(document.body)
    const added = two.lastElementChild as HTMLElement
    expect(added.localName).toBe("p")
    expect(added.style.position).toBe("absolute")
    expect(parseFloat(added.style.left)).toBeCloseTo(360)
    expect(parseFloat(added.style.top)).toBeCloseTo(300)
    expect($.anchor).toBe(added)
    expect(cloneWithoutEditorMarkers(one, true).innerHTML).toBe(oneHTML)
    expect(editor.toHTML(true)).not.toContain("◆")
    await settle()
  })

  it.each([640, 1280])("keeps caret reveals within a %ipx slide when text overflows the right edge", width => {
    const [, slide] = seed(), viewport = slide.parentElement!, text = slide.querySelector("p")!.firstChild!
    viewport.style.overflow = "auto"
    for(const [key, value] of Object.entries({clientWidth: 640, scrollWidth: 4000, clientLeft: 0})) {
      Object.defineProperty(viewport, key, {configurable: true, value})
    }
    viewport.scrollLeft = 1600
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 640, 480))
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 360))
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(width + 5, 100, 0, 20))
    const relativeScroll = vi.spyOn(viewport, "scrollBy")
    const absoluteScroll = vi.spyOn(viewport, "scrollTo").mockImplementation(() => {})
    $.move(text, 2)
    editor.features.selection.processSelection()
    expect(relativeScroll).not.toHaveBeenCalled()
    if(width === 640) expect(absoluteScroll).not.toHaveBeenCalled()
    else expect(absoluteScroll).toHaveBeenCalledWith({left: 2240, top: 0, behavior: "smooth"})
    expect($.anchor).toBe(text)
  })

  it("ignores slide containers for modifier selection and style/outline highlighting", () => {
    const [slide] = seed()
    const text = slide.querySelector("p")!.firstChild!
    $.move(text, 2)
    slide.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, ctrlKey: true, metaKey: true}))
    expect($.selectedElement).not.toBe(slide)
    editor.features.selection.selectElement(slide)
    expect($.selectedElement).not.toBe(slide)
    editor.features.selection.actions.hoverNode({type: "hoverNode", path: [0, 0]})
    expect(hasPresentationState(slide, "element-hovered")).toBe(false)
    editor.features.selection.showStyleTargetHover(slide)
    expect(hasPresentationState(slide, "style-target-hovered")).toBe(false)
    editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 0]})
    expect($.selectedElement).toBe(slide)
  })

  it.each(["slide", "viewport", "body", "html"])("box-selects only items on the visible slide from the %s background", surface => {
    const [one, two] = seed()
    vi.spyOn(editor.features.slides, "current").mockReturnValue(two)
    for(const slide of [one, two]) for(const item of Array.from(slide.children)) {
      vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 60, 60))
    }
    const origin = surface === "slide" ? two : surface === "viewport" ? two.parentElement!
      : surface === "body" ? document.body : document.documentElement
    vi.spyOn(two, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 1280, 720))
    const pointer = (type: string, x: number, y: number) => (type === "pointerdown" ? origin : document.body).dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 5, clientX: x, clientY: y,
    }))
    pointer("pointerdown", 0, 0)
    pointer("pointermove", 100, 100)
    expect(editor.features.selection.isInDragSelection).toBe(true)
    expect(hasPresentationState(document.body, "box-selecting")).toBe(true)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(1)
    expect(hasPresentationState(two.querySelector("p")!, "element-selected")).toBe(false)
    pointer("pointerup", 100, 100)
    expect($.selectedElements).toEqual([two.querySelector("p")])
    expect((presentationStateElements(one, "element-selected")[0] ?? null)).toBeNull()
    expect(hasPresentationState(two, "element-selected")).toBe(false)
    expect(editor.features.selection.isInDragSelection).toBe(false)
    expect(hasPresentationState(document.body, "box-selecting")).toBe(false)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(editor.appendix.querySelector('[part~="box-selection-preview"]')).toBeNull()
    expect(editor.toHTML(true)).not.toContain("◆")
  })

  it("selects the current slide's contents with the shared Select All command", () => {
    const [one, two] = seed()
    vi.spyOn(editor.features.slides, "current").mockReturnValue(two)
    one.querySelector("p")!.dispatchEvent(new KeyboardEvent("keydown", {
      key: "a", ctrlKey: true, metaKey: true, bubbles: true, cancelable: true,
    }))
    expect(document.getSelection()!.isCollapsed).toBe(false)
    expect($.anchor).toBe(two)
    expect($.focus).toBe(two)
    expect(hasPresentationState(two, "element-selected")).toBe(false)
    expect(document.getSelection()!.toString()).toContain("Second")
    expect(document.getSelection()!.toString()).not.toContain("First")
  })

  it.each(["navigate", "remove"])("cancels box selection when its slide changes: %s", operation => {
    const [one, two] = seed()
    const current = vi.spyOn(editor.features.slides, "current").mockReturnValue(one)
    const item = one.querySelector("p")!
    vi.spyOn(item, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 60, 60))
    const pointer = (type: string, x: number) => document.body.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 5, clientX: x, clientY: x,
    }))
    one.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, buttons: 1, pointerId: 5}))
    pointer("pointermove", 100)
    expect(hasPresentationState(document.body, "box-selecting")).toBe(true)
    expect(editor.appendix.querySelector('[part~="box-selection-preview"]')).not.toBeNull()
    if(operation === "remove") one.remove()
    current.mockReturnValue(two)
    pointer("pointerup", 100)
    expect(editor.features.selection.isInDragSelection).toBe(false)
    expect(hasPresentationState(document.body, "box-selecting")).toBe(false)
    expect(editor.appendix.querySelector('[part="selection-box"]')).toBeNull()
    expect(editor.appendix.querySelector('[part~="box-selection-preview"]')).toBeNull()
    expect(hasPresentationState(item, "element-selected")).toBe(false)
    expect(hasPresentationState(two, "element-selected")).toBe(false)
  })

  it("pans and extends box selection to the edges of a zoomed-in slide", () => {
    const [slide, nextSlide] = seed(), viewport = slide.parentElement!, item = slide.querySelector("p")!
    const {slides: feature, selection} = editor.features
    feature.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    feature.actions.navigateSlides({type: "navigateSlides", operation: "zoom-in"})
    const width = 640, height = 400, top = 52, bottom = top + height
    const slideWidth = 1280 * feature.zoom, slideHeight = 720 * feature.zoom
    Object.defineProperties(viewport, {clientWidth: {value: width}, clientHeight: {value: height}})
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, width, height))
    vi.spyOn(slide, "getBoundingClientRect").mockImplementation(() =>
      new DOMRect(-viewport.scrollLeft, top - viewport.scrollTop, slideWidth, slideHeight))
    vi.spyOn(nextSlide, "getBoundingClientRect").mockImplementation(() =>
      new DOMRect(slideWidth - viewport.scrollLeft, top - viewport.scrollTop, slideWidth, slideHeight))
    const maxLeft = slideWidth - width, maxTop = slideHeight - height
    const startLeft = maxLeft - 24, startTop = maxTop - 34
    viewport.scrollLeft = startLeft
    viewport.scrollTop = startTop
    vi.spyOn(item, "getBoundingClientRect").mockImplementation(() =>
      new DOMRect(width + 3 + startLeft - viewport.scrollLeft, bottom + 3 + startTop - viewport.scrollTop, 10, 10))
    const scroll = vi.spyOn(viewport, "scrollTo").mockImplementation((options?: ScrollToOptions | number) => {
      if(typeof options !== "object") return
      if(options.left !== undefined) viewport.scrollLeft = Math.round(options.left)
      if(options.top !== undefined) viewport.scrollTop = Math.round(options.top)
    })
    const frames = new Map<number, FrameRequestCallback>()
    let frameId = 0
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => {
      frames.set(++frameId, callback)
      return frameId
    })
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id) })
    const tick = () => {
      for(const [id, callback] of [...frames]) if(frames.delete(id)) callback(0)
    }
    const pointer = (type: string, x: number, y: number) => slide.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, button: 0, buttons: type === "pointerup" ? 0 : 1, pointerId: 5, clientX: x, clientY: y,
    }))

    $.selectRange(document.body, 0)
    pointer("pointerdown", 100, 110)
    pointer("pointermove", width - 31, bottom - 31)
    tick()
    const slow = viewport.scrollLeft - startLeft
    expect(slow).toBeGreaterThan(0)
    expect(viewport.scrollTop - startTop).toBe(slow)
    const priorAnchor = nextSlide.querySelector("p")!.firstChild!
    document.getSelection()!.setPosition(priorAnchor, 0)
    viewport.dispatchEvent(new Event("scrollend"))
    expect(selection.isInDragSelection).toBe(true)
    expect(document.getSelection()?.anchorNode === priorAnchor).toBe(true)

    pointer("pointermove", width - 2, bottom - 2)
    tick()
    expect(viewport.scrollLeft - startLeft - slow).toBeGreaterThan(slow)
    for(let i = 0; i < 5; i++) tick()
    expect(viewport.scrollLeft).toBe(maxLeft)
    expect(viewport.scrollTop).toBe(maxTop)
    expect(feature.current()).toBe(slide)
    const box = editor.appendix.querySelector<HTMLElement>('[part="selection-box"]')!
    expect(parseFloat(box.style.left)).toBeCloseTo(76)
    expect(parseFloat(box.style.top)).toBeCloseTo(76)
    expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]')).toHaveLength(1)
    expect($.selectedElements).toEqual([])

    scroll.mockClear()
    tick()
    pointer("pointerup", width - 2, bottom - 2)
    tick()
    expect(scroll).not.toHaveBeenCalled()
    expect(box.isConnected).toBe(false)
    expect($.selectedElements).toEqual([item])
  })

  it("keeps edge panning within a fitted slide even when another slide is in the carousel", () => {
    const [slide, nextSlide] = seed(), viewport = slide.parentElement!
    Object.defineProperties(viewport, {clientWidth: {value: 640}, clientHeight: {value: 400}, scrollWidth: {value: 1280}})
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 52, 640, 400))
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 72, 640, 360))
    vi.spyOn(nextSlide, "getBoundingClientRect").mockReturnValue(new DOMRect(640, 72, 640, 360))
    const scroll = vi.spyOn(viewport, "scrollTo")
    expect(editor.features.slides.panAtEdge(slide, {x: 639, y: 451})).toBe(false)
    expect(scroll).not.toHaveBeenCalled()
  })

  it("refreshes formula presentation when the slide zoom changes", () => {
    convert("slides")
    const refresh = vi.spyOn(editor.features.math, "refresh")
    editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "zoom-in"})
    expect(refresh).toHaveBeenCalled()
  })

  it("leaves one-finger swipes native and anchors a two-finger zoom and pan within the current slide", () => {
    const [slide] = seed(), viewport = slide.parentElement!, paragraph = slide.querySelector("p")!
    const feature = editor.features.slides
    vi.spyOn(feature, "current").mockReturnValue(slide)
    feature.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    vi.spyOn(viewport, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 50, 600, 720))
    vi.spyOn(slide, "getBoundingClientRect").mockImplementation(() =>
      new DOMRect(-viewport.scrollLeft, 50 - viewport.scrollTop, 1280 * feature.zoom, 720 * feature.zoom))
    const scroll = vi.spyOn(viewport, "scrollBy").mockImplementation((options?: ScrollToOptions | number) => {
      if(typeof options !== "object") return
      viewport.scrollLeft += options.left ?? 0
      viewport.scrollTop += options.top ?? 0
    })
    const authored = editor.toHTML()
    const touch = (identifier: number, target: Element, clientX: number, clientY: number) => new Touch({identifier, target, clientX, clientY})
    const send = (type: string, target: Element, touches: Touch[], changedTouches: Touch[]) => {
      const event = new TouchEvent(type, {bubbles: true, composed: true, cancelable: true, touches, changedTouches})
      target.dispatchEvent(event)
      return event.defaultPrevented
    }
    const first = touch(1, slide, 150, 180), second = touch(2, paragraph, 250, 180)
    slide.dispatchEvent(new PointerEvent("pointerdown", {pointerType: "touch", isPrimary: true, pointerId: 11,
      bubbles: true, cancelable: true, clientX: 150, clientY: 180}))
    expect(editor.features.selection.isInDragSelection).toBe(false)
    expect(send("touchstart", slide, [first], [first])).toBe(false)
    expect(send("touchstart", paragraph, [first, second], [second])).toBe(true)
    expect(editor.features.selection.isInDragSelection).toBe(false)

    const moved = touch(2, paragraph, 350, 180)
    expect(send("touchmove", paragraph, [first, moved], [moved])).toBe(true)
    expect(feature.zoom).toBe(2)
    expect(scroll.mock.calls.map(([options]) => options)).toEqual([{left: 150, behavior: "instant"}, {top: 130, behavior: "instant"}])
    scroll.mockClear()
    const left = touch(1, slide, 120, 200), right = touch(2, paragraph, 320, 200)
    expect(send("touchmove", slide, [left, right], [left, right])).toBe(true)
    expect(feature.zoom).toBe(2)
    expect(scroll.mock.calls.map(([options]) => options)).toEqual([{left: 30, behavior: "instant"}, {top: -20, behavior: "instant"}])
    expect(editor.toHTML()).toBe(authored)

    window.dispatchEvent(new Event("blur"))
    expect(send("touchmove", paragraph, [first, second], [second])).toBe(false)
    expect(feature.zoom).toBe(2)
  })

  it("retains breadcrumb document selection for the Document toolbox", async () => {
    convert("slides")
    const html = await editor.serializeHTML()
    const post = vi.spyOn(window.parent, "postMessage")
    editor.features.selection.actions.selectNode({type: "selectNode", path: []})
    await settle()
    editor.features.selection.processSelection()
    editor.postSelectionPath()

    expect($.selectedElement).toBe(document.body)
    const detail = post.mock.calls.filter(([message]) => message.type === selectionChangeEvent).at(-1)![0].detail as SelectionChangeDetail
    expect(detail.nodeSelected).toBe(true)
    expect(detail.path.map(item => item.path)).toEqual([[]])
    expect(detail.selectedElementTypes ?? []).toEqual([])
    expect(await editor.serializeHTML()).toBe(html)
  })

  it("installs a CSP-compatible layout stylesheet and removes it on disable", () => {
    const layout = document.adoptedStyleSheets.find(sheet => Array.from(sheet.cssRules)
      .some(rule => (rule as CSSStyleRule).selectorText === "body.ww-slides > .ww-slides-viewport"))
    expect(layout).toBeDefined()
    expect(document.head.querySelector("style")).toBeNull()
    editor.features.slides.disable()
    expect(document.adoptedStyleSheets).not.toContain(layout)
    editor.features.slides.enable()
    expect(document.adoptedStyleSheets.some(sheet => Array.from(sheet.cssRules)
      .some(rule => (rule as CSSStyleRule).selectorText === "body.ww-slides > .ww-slides-viewport"))).toBe(true)
  })

  it("uses fixed 1280 by 720 slide dimensions", () => {
    convert("slides")
    expect(getComputedStyle(slides()[0]).width).toBe("1280px")
    expect(getComputedStyle(slides()[0]).height).toBe("720px")
    expect(slidesStyles).not.toContain("width: min(100vw")
  })

  it("clears the old bottom offset when opening a saved slide deck", () => {
    editor.destroy()
    const legacy = document.createElement("style")
    legacy.textContent = "body.ww-slides > nav.ww-slides-navigation { bottom: 1rem; }"
    document.head.append(legacy)
    document.body.className = "ww-slides"
    document.body.innerHTML = '<div class="ww-slides-viewport"><section class="ww-slide"></section></div><nav class="ww-slides-navigation"></nav>'
    const navigation = document.querySelector("nav")!
    expect(getComputedStyle(navigation).bottom).toBe("16px")
    editor = new DOMEditor()
    expect(getComputedStyle(navigation).top).toBe("8px")
    expect(getComputedStyle(navigation).bottom).toBe("auto")
  })

  it.each(["p", "h2", "details", "table", "ul", "svg", "picture", "widget", "table-command", "media-command", "details-command", "list-command"])("inserts %s directly on the current slide from nested text", async tag => {
    document.body.innerHTML = '<blockquote><p>Keep <strong>nested</strong> text</p></blockquote>'
    convert("slides")
    const slide = slides()[0], quote = slide.querySelector("blockquote")!
    const original = quote.innerHTML
    $.move(quote.querySelector("strong")!.firstChild!, 2)
    if(tag === "widget") editor.features.manipulation.actions.insert({type: "insert", html: '<custom-card><p>Private</p></custom-card>'})
    else if(tag === "table-command") editor.features.table.actions.insertTable({type: "insertTable", rows: 2, columns: 2})
    else if(tag === "media-command") editor.features.media.actions.insertMedia({type: "insertMedia", media: "picture"})
    else if(tag === "details-command") editor.features.list.actions.insertDetails({type: "insertDetails"})
    else if(tag === "list-command") editor.features.list.insertList("ul")
    else editor.features.manipulation.actions.insertElement({type: "insertElement", tag})
    const added = Array.from(slide.children).filter(element => element !== quote && !element.matches(".ww-slide-directions"))
    expect(added).toHaveLength(1)
    expect((added[0] as HTMLElement).style.position).toBe("absolute")
    expect(quote.innerHTML).toBe(original)
    await settle()
    expect(slides()[0].contains(added[0])).toBe(true)
  })

  it("keeps pasted media on the slide and preserves the existing text box", async () => {
    seed()
    const paragraph = slides()[0].querySelector("p")!, text = paragraph.textContent
    $.move(paragraph.firstChild!, 2)
    const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true})
    const data = new DataTransfer()
    data.setData("text/html", '<img alt="Pasted image">')
    Object.defineProperty(event, "clipboardData", {value: data})
    paragraph.dispatchEvent(event)
    expect(slides()[0].querySelector(":scope > picture > img, :scope > img")).not.toBeNull()
    expect(paragraph.textContent).toBe(text)
    expect(slides()[0].querySelector<HTMLElement>(":scope > picture, :scope > img")!.style.position).toBe("absolute")
    await settle()
  })

  it("undoes and redoes insertion and its authored placement together", async () => {
    seed()
    await settle()
    editor.doc.syncFromDOM()
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "details"})
    await settle()
    const placement = slides()[0].querySelector<HTMLElement>(":scope > details")!.getAttribute("style")
    editor.doc.undo(); await settle()
    expect(document.querySelector("details")).toBeNull()
    editor.doc.redo(); await settle()
    expect(slides()[0].querySelector<HTMLElement>(":scope > details")!.getAttribute("style")).toBe(placement)
  })

  it("inserts on the visible slide when selection endpoints have disappeared", () => {
    seed()
    document.getSelection()!.removeAllRanges()
    expect(editor.features.manipulation.unavailableInsertions()).not.toContain("element:details")
    editor.features.manipulation.actions.insertElement({type: "insertElement", tag: "details"})
    expect(slides()[1].querySelector(":scope > details")?.parentElement).toBe(slides()[1])
  })

  it("checks ribbon items against the slide or the widget field being edited", () => {
    const [one, two] = seed()
    editor.schema.extendWidgets([{tagName: "prompt-field", editingConfig: {content: "p+", isolating: false}}])
    const field = document.createElement("prompt-field")
    field.innerHTML = "<p>Prompt</p>"
    one.append(field)
    const manipulation = editor.features.manipulation
    manipulation.actions.setInsertionSnippets({type: "setInsertionSnippets", snippets: [
      {id: "user-snippet:heading", html: "<h2>Topic</h2>"},
    ]})
    $.move(field.firstElementChild!.firstChild!, 1)
    expect(manipulation.unavailableInsertions()).toEqual(expect.arrayContaining(["element:h2", "element:table", "user-snippet:heading"]))
    $.move(two.querySelector("p")!.firstChild!, 1)
    const unavailable = manipulation.unavailableInsertions()
    for(const action of ["element:p", "element:h2", "element:table", "widget:prompt-field", "user-snippet:heading"]) {
      expect(unavailable).not.toContain(action)
    }
  })

  it("keeps slide zoom and controls local, and restores the view on teardown", async () => {
    seed()
    const feature = editor.features.slides
    const toolbar = editor.appendix.querySelector<HTMLElement>("[part=slide-zoom-controls]")!
    expect(toolbar.classList.contains("◆canvas-controls")).toBe(true)
    for(const [name, label] of [["zoom-in", "Zoom in"], ["zoom-out", "Zoom out"]]) {
      const button = toolbar.querySelector<HTMLButtonElement>(`[name="${name}"]`)!
      expect(button.getAttribute("aria-label")).toBe(label)
      expect(button.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
      const style = getComputedStyle(button)
      expect(style.display).toBe("inline-flex")
      expect(style.alignItems).toBe("center")
      expect(style.justifyContent).toBe("center")
      expect(style.paddingTop).toBe(style.paddingLeft)
    }
    const presets = toolbar.querySelector('[role="group"]')!
    const reset = presets.querySelector<HTMLButtonElement>('[name="actual-size"]')!
    expect(reset.querySelector("svg")).not.toBeNull()
    expect(reset.textContent).toBe("")
    expect(reset.getAttribute("aria-label")).toBe("Reset zoom to 100%")
    expect(presets.querySelector('button[name="fit-content"] svg')).not.toBeNull()
    expect(presets.querySelector('button[name="fit-content"]')?.getAttribute("aria-label")).toBe("Fit slide")
    feature.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    expect(reset.disabled).toBe(true)
    const before = await editor.serializeHTML()
    editor.appendix.querySelector<HTMLButtonElement>('[part=slide-zoom-controls] button[name=zoom-in]')!.click()
    expect(feature.zoom).toBeCloseTo(1.2)
    expect(editor.getDocumentLayoutState().zoom).toBe(120)
    expect(editor.appendix.querySelector('[part=slide-zoom-controls] output')!.textContent).toBe("120%")
    expect(reset.disabled).toBe(false)
    expect(await editor.serializeHTML()).toBe(before)
    expect(feature.clientPoint(slides()[0], 120, 240)).toEqual({x: 100, y: 200})
    reset.click()
    expect(feature.zoom).toBeCloseTo(1)
    expect(reset.disabled).toBe(true)
    const viewport = document.querySelector<HTMLElement>(".ww-slides-viewport")!
    vi.spyOn(viewport, "clientHeight", "get").mockReturnValue(360)
    feature.actions.navigateSlides({type: "navigateSlides", operation: "fit-content"})
    expect(feature.zoom).toBeCloseTo(Math.min(1, window.innerWidth / 1280, 360 / 720))
    expect(reset.disabled).toBe(false)
    feature.disable()
    expect(feature.zoom).toBe(1)
    expect(editor.appendix.querySelector('[part=slide-zoom-controls]')).toBeNull()
    await settle()
  })

  it("inherits native details backgrounds in editing and saved slides layouts", () => {
    document.body.style.backgroundColor = "rgb(240, 248, 255)"
    document.body.innerHTML = '<details><summary>Closed</summary></details><blockquote style="background-color: rgb(232, 240, 254)"><details open><summary>Nested</summary><p>Content</p></details></blockquote><details style="background-color: pink"><summary>Authored</summary></details><details is="custom-details" style="background-color: rgb(255, 228, 225)"><summary>Widget</summary></details>'
    expect(convert("slides")).toBe(true)
    const [closed, nested, authored, widget] = document.querySelectorAll("details")
    const check = () => {
      // Happy DOM does not resolve `inherit` inside the theme's @layer, so
      // verify the bundled rule alongside the concrete parent and author styles.
      expect(defaultDocumentTheme.source).toMatch(/details:not\(\[is\]\)\s*\{\s*background-color:\s*inherit\s*;?\s*\}/)
      expect(getComputedStyle(document.body).backgroundColor).toBe("rgb(240, 248, 255)")
      expect(getComputedStyle(nested.parentElement!).backgroundColor).toBe("rgb(232, 240, 254)")
      expect(closed.style.backgroundColor).toBe("")
      expect(nested.style.backgroundColor).toBe("")
      expect(getComputedStyle(authored).backgroundColor).toBe("pink")
      expect(getComputedStyle(widget).backgroundColor).toBe("rgb(255, 228, 225)")
    }
    check()
    editor.features.slides.disable()
    check()
    expect(convert("document")).toBe(true)
    check()
    expect(editor.toHTML(true)).toContain('style="background-color: pink;"')
    expect(editor.toHTML(true)).toContain('is="custom-details" style="background-color: rgb(255, 228, 225);"')
  })

  it("keeps outer body, carousel and navigation gaps inside a slide", () => {
    const [one, two] = seed(), viewport = one.parentElement!, navigation = document.querySelector("nav.ww-slides-navigation")!
    for(const container of [document.body, viewport, navigation, ...links()]) {
      for(const offset of [0, container.childNodes.length]) {
        $.move(container, offset)
        editor.features.selection.processSelection(false, {scrollIntoView: false})
        expect(editor.features.slides.containingSlide($.anchor)).not.toBeNull()
        expect(editor.features.slides.containingSlide($.focus)).toBe(editor.features.slides.containingSlide($.anchor))
        expect(editor.features.slides.allowsSelection()).toBe(true)
        expect(hasPresentationState(viewport, "gap-before-selected") || hasPresentationState(viewport, "gap-after-selected")).toBe(false)
        expect([one, two].some(slide => hasPresentationState(slide, "gap-before-selected") || hasPresentationState(slide, "gap-after-selected"))).toBe(false)
      }
    }
  })

  it("preserves gaps and element selections inside a slide", () => {
    const [one] = seed(), paragraph = one.querySelector("p")!
    for(const placement of ["before", "after"] as const) {
      $.selectGap(paragraph, placement)
      const range = $.range.cloneRange()
      editor.features.selection.processSelection(false, {scrollIntoView: false})
      expect($.anchor).toBe(range.startContainer)
      expect($.anchorOffset).toBe(range.startOffset)
      expect(editor.features.slides.allowsSelection()).toBe(true)
    }
    $.selectElement(paragraph)
    editor.features.selection.processSelection(false, {scrollIntoView: false})
    expect($.selectedElement).toBe(paragraph)
  })

  it("keeps a native range escaping the slide within slide content", () => {
    const [one] = seed(), text = one.querySelector("p")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 2, document.body, document.body.childNodes.length)
    editor.features.selection.processSelection(false, {scrollIntoView: false})
    expect(editor.features.slides.containingSlide($.anchor)).toBe(one)
    expect(editor.features.slides.containingSlide($.focus)).toBe(one)
    expect(editor.features.slides.allowsSelection()).toBe(true)
  })

  it("positions direct content relative to its slide while preserving nested layout and widget content", async () => {
    document.body.innerHTML = '<blockquote style="display:flex"><p>Nested</p><p>Layout</p></blockquote><!--keep--><custom-card><p>Widget</p></custom-card><svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" /></svg>'
    const nodes = Array.from(document.body.childNodes)
    expect(convert("slides")).toBe(true)
    const slide = slides()[0]
    expect(getComputedStyle(slide).position).toBe("relative")
    expect(getComputedStyle(slide).display).toBe("block")
    for(const item of slide.querySelectorAll(":scope > blockquote, :scope > custom-card, :scope > svg")) {
      expect(getComputedStyle(item).position).toBe("absolute")
      expect(item.parentElement).toBe(slide)
    }
    expect(Array.from(slide.childNodes).slice(0, nodes.length)).toEqual(nodes)
    expect(getComputedStyle(slide.querySelector("blockquote")!).display).toBe("flex")
    expect(Array.from(slide.querySelectorAll("p, rect")).every(item => !item.hasAttribute("style"))).toBe(true)
    const saved = new DOMParser().parseFromString(await editor.serializeHTML(true), "text/html")
    expect(saved.querySelector<HTMLElement>("custom-card")!.style.position).toBe("absolute")
    expect(saved.querySelector<SVGSVGElement>("svg")!.style.position).toBe("absolute")
  })

  it("keeps carousel flex logic out of content layout controls while retaining authored nested layouts", () => {
    expect(convert("slides")).toBe(true)
    const slide = slides()[0], viewport = slide.parentElement!
    expect(getComputedStyle(viewport).display).toBe("flex")
    $.move(slide)
    expect(editor.features.layout.getState()).toBeNull()
    const before = viewport.getAttribute("style")
    expect(editor.features.layout.actions.setFloat({type: "setFloat", side: "left"})).toBe(false)
    expect(viewport.getAttribute("style")).toBe(before)
    const nested = document.createElement("blockquote")
    nested.style.display = "flex"; nested.innerHTML = "<p>Nested</p><p>Layout</p>"
    slide.append(nested)
    $.move(nested.firstElementChild!)
    expect(editor.features.layout.getState()).toBeNull()
  })

  it("initializes empty documents and added slides without text boxes", async () => {
    expect(convert("slides")).toBe(true)
    editor.features.slides.actions.addSlide({type: "addSlide"})
    await settle()
    for(const slide of slides()) {
      expect(Array.from(slide.children, child => child.localName)).toEqual(["nav"])
    }
    expect($.anchor).toBe(slides()[1])
    expect(editor.features.transformation.target).toBeNull()
    const saved = new DOMParser().parseFromString(await editor.serializeHTML(true), "text/html")
    expect(saved.querySelector("section.ww-slide > h1, section.ww-slide > p")).toBeNull()
    expect(saved.body.innerHTML).not.toContain("◆")
  })

  it("retains explicit selection of a blank slide", async () => {
    expect(convert("slides")).toBe(true)
    editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 0]})
    await settle()
    expect($.selectedElement).toBe(slides()[0])
    expect(slides()[0].querySelector("h1, p")).toBeNull()
    expect(editor.features.transformation.target).toBeNull()
  })

  it("positions existing flow content on opening a deck and leaves later authored placements intact", async () => {
    editor.destroy()
    document.body.className = "ww-slides"
    document.body.innerHTML = '<div class="ww-slides-viewport"><section class="ww-slide"><h1>Title</h1><!--keep--><custom-card><p>Private</p></custom-card><div popover id="details">Popup</div></section></div><nav class="ww-slides-navigation"></nav>'
    const slide = slides()[0], heading = slide.querySelector("h1")!, widget = slide.querySelector<HTMLElement>("custom-card")!
    vi.spyOn(slide, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 100, 800, 450))
    vi.spyOn(heading, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 120, 760, 60))
    vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 200, 760, 300))
    editor = new DOMEditor()
    expect(heading.style.left).toBe("20px"); expect(heading.style.top).toBe("20px")
    expect(widget.style.left).toBe("20px"); expect(widget.style.top).toBe("100px")
    expect(widget.style.width).toBe("760px")
    expect(widget.querySelector("p")?.hasAttribute("style")).toBe(false)
    expect(slide.querySelector("[popover]")?.hasAttribute("style")).toBe(false)
    expect(slide.innerHTML).toContain("<!--keep-->")
    widget.style.left = "35%"
    await settle()
    expect(widget.style.left).toBe("35%")
    expect(convert("document")).toBe(true)
    expect(heading.style.position).toBe("")
    expect(widget.style.position).toBe("")
  })

  it("highlights the active bubble and reveals removal on the active slide or hover, with cleanup", async () => {
    const [one, two] = seed(); await settle()
    const [active, inactive] = links()
    const remove = editor.appendix.querySelector<HTMLButtonElement>('[aria-label="Remove slide 2"]')!
    expect(hasPresentationState(active, "slide-current")).toBe(true)
    expect(button("remove").classList.contains("shown")).toBe(true)
    expect(remove.classList.contains("shown")).toBe(false)
    const matchesLink = inactive.matches.bind(inactive), matchesButton = remove.matches.bind(remove)
    let hoverLink = true, hoverButton = false
    vi.spyOn(inactive, "matches").mockImplementation(selector => selector === ":hover, :focus-visible" ? hoverLink : matchesLink(selector))
    vi.spyOn(remove, "matches").mockImplementation(selector => selector === ":hover, :focus-visible" ? hoverButton : matchesButton(selector))
    inactive.dispatchEvent(new PointerEvent("pointerover", {bubbles: true})); await settle()
    expect(remove.classList.contains("shown")).toBe(true)
    hoverLink = false; hoverButton = true
    inactive.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, relatedTarget: remove})); await settle()
    expect(remove.classList.contains("shown")).toBe(true)
    hoverButton = false
    remove.dispatchEvent(new PointerEvent("pointerout", {bubbles: true, composed: true})); await settle()
    expect(remove.classList.contains("shown")).toBe(false)
    editor.features.slides.selectStart(two); await settle()
    expect(hasPresentationState(active, "slide-current")).toBe(false)
    expect(hasPresentationState(inactive, "slide-current")).toBe(true)
    expect(editor.appendix.querySelector('[aria-label="Remove slide 2"]')?.classList.contains("shown")).toBe(true)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆slide-current")
    expect(await editor.serializeHTML(true)).not.toContain("◆slide-current")
    editor.features.slides.disable()
    expect(hasPresentationState(inactive, "slide-current")).toBe(false)
    expect(one.isConnected).toBe(true)
  })

  it("prevents dragging and dropping on every slide control and exports non-draggable links", async () => {
    seed(); await settle()
    const controls = [...document.querySelectorAll<HTMLElement>("nav a"), ...editor.appendix.querySelectorAll<HTMLElement>("[part=slide-navigation-actions] button")]
    const before = editor.toHTML(true)
    for(const control of controls) {
      expect(control.getAttribute("draggable")).toBe("false")
      for(const type of ["dragstart", "dragover", "drop"]) {
        const event = new DragEvent(type, {bubbles: true, composed: true, cancelable: true, dataTransfer: new DataTransfer()})
        Object.defineProperty(event, "dataTransfer", {value: new DataTransfer()})
        control.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        expect(event.dataTransfer?.dropEffect).toBe("none")
      }
    }
    expect(editor.toHTML(true)).toBe(before)
    const saved = new DOMParser().parseFromString(await editor.serializeHTML(true), "text/html")
    expect(Array.from(saved.querySelectorAll("nav a"), link => link.getAttribute("draggable"))).toEqual(controls.filter(control => control.localName === "a").map(() => "false"))
  })

  it("presents the final caret once after controlled slide focus", () => {
    const [, two] = seed()
    const processSelection = vi.spyOn(editor.features.selection, "processSelection")
    expect(editor.features.slides.selectStart(two)).toBe(true)
    expect(processSelection).toHaveBeenCalledTimes(1)
    expect($.anchor).toBe(two.firstElementChild)
    expect(editor.features.slides.isSelectingForNavigation).toBe(false)
  })

  it("shows Slides > Slide number > content without carousel sectioning and follows live order", () => {
    const [one, two] = seed()
    const viewport = one.parentElement!
    viewport.prepend(document.createComment("keep"))
    const quote = document.createElement("blockquote")
    const paragraph = two.firstElementChild!
    paragraph.before(quote)
    quote.append(paragraph)
    $.move(paragraph.firstChild!, 1)
    const postMessage = vi.spyOn(window, "postMessage").mockImplementation(() => {})
    const detail = () => {
      editor.postSelectionPath()
      const event = postMessage.mock.calls.at(-1)![0]
      expect(event.type).toBe(selectionChangeEvent)
      return event.detail as SelectionChangeDetail
    }

    expect(detail().path).toMatchObject([
      {path: [], name: "Slides", icon: "Presentation"},
      {path: [0, 2], name: "Slide 2", icon: "Rectangle"},
      {path: [0, 2, 0, 0], name: "Paragraph", icon: "Paragraph", sections: [
        {path: [0, 2, 0], type: "blockquote", name: "Quote", icon: "Quote"},
      ]},
    ])
    viewport.insertBefore(two, one)
    $.move(paragraph.firstChild!, 1)
    expect(detail().path[1]).toMatchObject({path: [0, 1], name: "Slide 1", icon: "Rectangle"})

    convert("document")
    const documentPath = detail().path
    expect(documentPath[0].name).toBe("Document")
    expect(documentPath.flatMap(item => item.sections ?? []).map(section => section.type)).toEqual(["blockquote"])
  })

  it("selects the whole slide only explicitly and ignores its hover", async () => {
    const [, two] = seed()
    links()[0].click()
    editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 1]})
    two.dispatchEvent(new FocusEvent("focusin", {bubbles: true}))
    two.parentElement!.dispatchEvent(new Event("scrollend"))
    await settle()
    expect($.selectedElement).toBe(two)
    expect(editor.features.transformation.target).toBeNull()
    expect($.isElementSelection).toBe(true)
    editor.features.selection.actions.hoverNode({type: "hoverNode", path: [0, 1]})
    expect(hasPresentationState(two, "element-hovered")).toBe(false)
    editor.features.selection.actions.hoverNode({type: "hoverNode", path: null})
    expect(hasPresentationState(two, "element-hovered")).toBe(false)
  })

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
