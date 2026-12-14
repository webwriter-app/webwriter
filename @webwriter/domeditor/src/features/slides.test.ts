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

})
