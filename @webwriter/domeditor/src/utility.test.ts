// @vitest-environment happy-dom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest"
import {Window} from "happy-dom"
import '@testing-library/jest-dom/vitest'

import {
  $, caretRect, fixedClientX, getContainer, getSidesOfPoint, getSelectionAnchorBlock, getSelectionFocusBlock,
  getIndexBefore, isElement, isComment, isText, isDocument, isOnApple, modifierKeyDown,
  cloneInert, cloneRangeIn, cloneRangeContents, cloneWithoutEditorMarkers, getInertDocument, roundByDPR, roundTo, midpoint, findClosest, findContainingBlock,
  findScrollingAncestor, compareStackingOrder, getDescendantsInStackingOrder,
  createsStackingContext, findStackingContainer,
  isContentfulWidget, isAtomicEditingElement, atomicEditingContainer, authoredClassValue, removeEditorMarker,
  pathFromNode, nodeAtPath, captureNeighborBoundary, captureRangeIdentity, textOffsetIn, textPointAtOffset, createInertScript, clearInlinePlacement, setPart
} from "./utility"
import { Schema } from "./schema"
import {localDistributionInstruction, writeDistributionConfig} from "./distribution-dom"
import {clearEditorArtifacts, clearEditorMarkerClasses, clearEditorOwnedAttributes, nodeEdgeRect, isTextFieldInteraction} from "./utility"
import {childNodesInRange, nodesInRange, renderedBoxNodes, renderedClientRect} from "./utility"
import {authoredDetailsOpen, hasTemporaryDetailsState, markTemporaryDetailsState, widgetLookupForTags} from "./editor-artifacts"

describe("selection direction", () => {
  it("orders ancestor and descendant endpoints by their boundary offsets", () => {
    const paragraph = document.createElement("p")
    paragraph.innerHTML = "<b>Text</b> after"
    document.body.append(paragraph)
    const text = paragraph.firstChild!.firstChild!
    const selection = document.getSelection()!
    try {
      selection.setBaseAndExtent(paragraph, 1, text, 1)
      expect($.isBackwards).toBe(true)
      selection.setBaseAndExtent(paragraph, 0, text, 1)
      expect($.isBackwards).toBe(false)
      selection.setBaseAndExtent(text, 1, paragraph, 0)
      expect($.isBackwards).toBe(true)
    }
    finally { selection.removeAllRanges(); paragraph.remove() }
  })
})

it("keeps a bookmarked boundary with surviving nodes through wrapping and marker removal", () => {
  document.body.innerHTML = "<p><b>Before</b><!--marker--><em>After</em></p>"
  const paragraph = document.body.firstElementChild!
  const [before, marker, after] = Array.from(paragraph.childNodes)
  const restore = captureNeighborBoundary(paragraph, 1, {excluding: new Set([marker])})
  const wrapper = document.createElement("span")
  paragraph.append(wrapper)
  wrapper.append(after)
  marker.remove()

  expect(restore()).toEqual([wrapper, 0])
  wrapper.remove()
  expect(restore()).toEqual([paragraph, 1])
  before.remove()
  expect(restore()).toEqual([paragraph, 0])
  paragraph.remove()
  expect(restore()).toBeNull()
})

describe("native text field interactions", () => {
  it.each([
    ['<input readonly>', true], ['<textarea readonly></textarea>', true],
    ['<div contenteditable><b>Text</b></div>', true],
    ['<div contenteditable="plaintext-only"><b>Text</b></div>', true],
    ['<div contenteditable="true"><span contenteditable="inherit"><b>Text</b></span></div>', true],
    ['<div contenteditable="true"><span contenteditable="false"><b>Text</b></span></div>', false],
    ['<div contenteditable="invalid"><b>UI</b></div>', false],
  ])("recognizes the actual editable boundary in %s", (html, expected) => {
    const host = document.createElement("div")
    const shadow = host.attachShadow({mode: "open"})
    shadow.innerHTML = html
    document.body.append(host)
    let result: boolean | undefined
    host.addEventListener("contextmenu", event => { result = isTextFieldInteraction(event) })
    const target = shadow.querySelector("b, input, textarea")!
    target.dispatchEvent(new MouseEvent("contextmenu", {bubbles: true, composed: true}))
    expect(result).toBe(expected)
    host.remove()
  })

  it("recognizes text controls from another document realm", () => {
    const foreignWindow = new Window()
    const owner = foreignWindow.document
    const input = owner.createElement("input")
    owner.body.append(input)
    // happy-dom shares Element constructors across windows, so make the
    // foreign path node structurally element-like without the host prototype.
    const foreignInput = new Proxy(input, {
      getPrototypeOf: () => null,
      get(target, property) {
        const value = Reflect.get(target, property, target)
        return typeof value === "function" ? value.bind(target) : value
      },
    })

    const event = new foreignWindow.Event("keydown")
    Object.defineProperty(event, "composedPath", {value: () => [foreignInput]})
    expect(isTextFieldInteraction(event as unknown as Event, owner.body as unknown as Element)).toBe(true)
    foreignWindow.happyDOM.abort()
  })
})

// Tests for the EditingSelection class. No DOMEditor is instantiated, so the
// selection state is not post-processed by any editor feature.
// Not testable in happy-dom: extendBy()/moveBy() (require Selection.modify)
// and selectCoords() (requires layout via caretPositionFromPoint).

beforeEach(() => {
  document.body.innerHTML = ""
  $.selectDocumentStart()
})

function setBody(html: string) {
  document.body.innerHTML = html
}

describe("contents element bounds", () => {
  afterEach(() => vi.restoreAllMocks())

  it("unites light DOM boxes through nested contents and ignores hidden descendants", () => {
    setBody('<section style="display:contents"><span style="display:contents"><b>First</b></span><i>Second</i><aside style="display:none"><p>Hidden</p></aside></section>')
    const element = document.querySelector("section")!, first = element.querySelector("b")!, second = element.querySelector("i")!
    vi.spyOn(first, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 20, 50, 30))
    vi.spyOn(second, "getBoundingClientRect").mockReturnValue(new DOMRect(150, 60, 40, 20))
    expect(renderedBoxNodes(element)).toEqual([first, second])
    expect(renderedClientRect(element)).toEqual(new DOMRect(80, 20, 110, 60))
  })

  it("includes direct text line boxes and slot fallback content", () => {
    setBody('<section style="display:contents">Text</section>')
    const element = document.querySelector("section")!
    const root = element.attachShadow({mode: "open"})
    root.innerHTML = '<slot style="display:contents"></slot><slot name="empty" style="display:contents"><b>Fallback</b></slot>'
    const fallback = root.querySelector("b")!
    vi.spyOn(Range.prototype, "getClientRects").mockReturnValue([new DOMRect(50, 20, 80, 20), new DOMRect(50, 40, 40, 20)] as unknown as DOMRectList)
    vi.spyOn(fallback, "getBoundingClientRect").mockReturnValue(new DOMRect(140, 20, 30, 20))
    expect(renderedBoxNodes(element)).toEqual([element.firstChild, fallback])
    expect(renderedClientRect(element)).toEqual(new DOMRect(50, 20, 120, 40))
  })

  it("returns empty bounds for empty contents and preserves ordinary border boxes", () => {
    setBody('<section style="display:contents"></section><p>Normal</p>')
    expect(renderedClientRect(document.querySelector("section")!)).toEqual(new DOMRect())
    const paragraph = document.querySelector("p")!
    const rect = new DOMRect(20, 30, 100, 40)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    expect(renderedClientRect(paragraph)).toBe(rect)
  })
})

describe("fixed editor coordinates", () => {
  it.each(["auto", "stable", "stable both-edges"])("accounts for %s root gutters", gutter => {
    const style = vi.spyOn(window, "getComputedStyle").mockReturnValue({scrollbarGutter: gutter} as CSSStyleDeclaration)
    const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(window.innerWidth - 15)
    try { expect(fixedClientX(120)).toBe(gutter.includes("both-edges") ? 105 : 120) }
    finally { style.mockRestore(); width.mockRestore() }
  })

  it.each([15, 30])("does not subtract gutters already excluded from a client width reduced by %i", reduction => {
    const root = document.documentElement
    const style = vi.spyOn(window, "getComputedStyle").mockReturnValue({scrollbarGutter: "stable both-edges"} as CSSStyleDeclaration)
    const client = vi.spyOn(root, "clientWidth", "get").mockReturnValue(window.innerWidth - reduction)
    const offset = vi.spyOn(root, "offsetWidth", "get").mockReturnValue(window.innerWidth - 30)
    try { expect(fixedClientX(120)).toBe(reduction === 30 ? 120 : 105) }
    finally { style.mockRestore(); client.mockRestore(); offset.mockRestore() }
  })

  it("keeps overlay-scrollbar coordinates unchanged", () => {
    const style = vi.spyOn(window, "getComputedStyle").mockReturnValue({scrollbarGutter: "stable both-edges"} as CSSStyleDeclaration)
    const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(window.innerWidth)
    try { expect(fixedClientX(120)).toBe(120) }
    finally { style.mockRestore(); width.mockRestore() }
  })

  it("shares gutter measurements during a refresh and rereads them on the next task", async () => {
    const style = vi.spyOn(window, "getComputedStyle").mockReturnValue({scrollbarGutter: "stable both-edges"} as CSSStyleDeclaration)
    const width = vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(window.innerWidth - 15)
    try {
      expect(fixedClientX(120)).toBe(105)
      expect(fixedClientX(140)).toBe(125)
      expect(style).toHaveBeenCalledTimes(1)
      await Promise.resolve()
      width.mockReturnValue(window.innerWidth)
      expect(fixedClientX(120)).toBe(120)
      expect(style).toHaveBeenCalledTimes(2)
    }
    finally { style.mockRestore(); width.mockRestore() }
  })
})

function firstText(parent: Element | null = document.body.firstElementChild) {
  return parent!.firstChild as Text
}

/** happy-dom exposes one native range; this facade models browsers with several. */
function mockMultiRangeSelection(ranges: Range[]) {
  let current = [...ranges]
  const native = document.getSelection()!
  const facade = new Proxy(native, {
    get(target, property) {
      if(property === "rangeCount") return current.length
      if(property === "anchorNode") return current[0]?.startContainer ?? null
      if(property === "anchorOffset") return current[0]?.startOffset ?? 0
      if(property === "focusNode") return current[0]?.endContainer ?? null
      if(property === "focusOffset") return current[0]?.endOffset ?? 0
      if(property === "isCollapsed") return current.every(range => range.collapsed)
      if(property === "getRangeAt") return (index: number) => current[index]
      if(property === "removeAllRanges") return () => { current = [] }
      if(property === "addRange") return (range: Range) => { current.push(range) }
      const value = Reflect.get(target, property, target)
      return typeof value === "function" ? value.bind(target) : value
    },
  })
  vi.spyOn(document, "getSelection").mockReturnValue(facade)
  return {get ranges() { return current }}
}

describe("createInertScript()", () => {
  it.each([
    ["http://www.w3.org/1999/xhtml", "h:script"],
    ["http://www.w3.org/2000/svg", "svg:script"],
  ])("preserves prefixed scripts in %s", (namespace, name) => {
    const script = createInertScript(document, namespace, name)
    expect(script.ownerDocument).toBe(document)
    expect(script.namespaceURI).toBe(namespace)
    expect(script.localName).toBe("script")
    expect(script.prefix).toBe(name.split(":")[0])
    expect(script.attributes.length).toBe(0)
    expect(script.parentNode).toBeNull()
  })
  it("creates detached HTML and SVG scripts owned by the requested document", () => {
    const html = createInertScript(document)
    const svg = createInertScript(document, "http://www.w3.org/2000/svg")
    expect(html.ownerDocument).toBe(document)
    expect(html.namespaceURI).toBe("http://www.w3.org/1999/xhtml")
    expect(html.parentNode).toBeNull()
    expect(svg.ownerDocument).toBe(document)
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(svg.localName).toBe("script")
    expect(svg.parentNode).toBeNull()
  })
})

describe("contentful widget boundaries", () => {
  it("uses declared content even when empty, preserving unknown and contentless widget boundaries", () => {
    const schema = new Schema()
    schema.extendWidgets([
      {tagName: "content-widget", editingConfig: {content: "flow*"}},
      {tagName: "empty-widget", editingConfig: {content: ""}},
    ])
    setBody('<content-widget></content-widget><empty-widget></empty-widget><unknown-widget><p>private</p></unknown-widget><div is="content-widget"></div><div is="unknown-widget"><p>private</p></div>')
    for(const element of Array.from(document.body.children)) {
      const contentful = element.localName === "content-widget" || element.getAttribute("is") === "content-widget"
      expect(isContentfulWidget(element, schema)).toBe(contentful)
      expect(isAtomicEditingElement(element, schema)).toBe(!contentful)
    }
  })

  it("opens nested light DOM while preserving private shadows and nested atomic widgets", () => {
    const schema = new Schema()
    schema.extendWidgets([{tagName: "content-widget", editingConfig: {content: "flow*"}}])
    setBody('<content-widget><content-widget><p>text</p><opaque-widget></opaque-widget></content-widget></content-widget>')
    const inner = document.querySelector("content-widget content-widget")!
    expect(atomicEditingContainer(document.querySelector("p")!.firstChild, schema)).toBeNull()
    expect(atomicEditingContainer(document.querySelector("opaque-widget"), schema)).toBe(document.querySelector("opaque-widget"))
    const shadow = inner.attachShadow({mode: "open"})
    shadow.textContent = "private"
    expect(atomicEditingContainer(shadow.firstChild, schema)).toBe(inner)
  })
})

describe("inline popup editing boundary", () => {
  it("edits a linked popup toggle as text while ordinary buttons remain atomic", () => {
    setBody('<p><span class="ww-popup"><button popovertarget="note">Toggle</button><span id="note" popover>Content</span></span><button>Ordinary</button></p>')
    const [toggle, ordinary] = Array.from(document.querySelectorAll("button"))
    expect(isAtomicEditingElement(toggle)).toBe(false)
    expect(atomicEditingContainer(toggle.firstChild)).toBeNull()
    expect(isAtomicEditingElement(ordinary)).toBe(true)
  })
})

describe("selectRange()", () => {
  it("sets anchor and focus", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 2, firstText(), 5)
    expect($.anchor).toBe(firstText())
    expect($.anchorOffset).toBe(2)
    expect($.focus).toBe(firstText())
    expect($.focusOffset).toBe(5)
  })
  it("collapses when only an anchor is given", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 2)
    expect($.isEmpty).toBe(true)
    expect($.anchorOffset).toBe(2)
  })
})

describe("selectElement()", () => {
  it("selects the figure when selecting its content but leaves captions editable", () => {
    document.body.innerHTML = '<figure><p>Content</p><figcaption>Label</figcaption></figure>'
    const figure = document.querySelector("figure")!
    $.selectElement(document.querySelector("p")!)
    expect($.isElementSelection).toBe(true)
    expect($.selectedElement).toBe(figure)
    $.selectElement(document.querySelector("figcaption")!)
    expect($.selectedElement).toBeUndefined()
    expect($.isElementSelection).toBe(false)
    expect($.anchor).toBe(document.querySelector("figcaption"))
    $.move(document.querySelector("figcaption")!.firstChild!, 1)
    expect($.isElementSelection).toBe(false)
  })

  it("selects the element", () => {
    setBody("<p>hello</p>")
    $.selectElement(document.body.firstElementChild!)
    expect($.isElementSelection).toBe(true)
    expect($.selectedElement).toBe(document.body.firstElementChild)
  })
  it("anchors the selection in the parent", () => {
    setBody("<p>hello</p>")
    $.selectElement(document.body.firstElementChild!)
    expect($.anchor).toBe(document.body)
    expect(Math.abs($.anchorOffset - $.focusOffset)).toBe(1)
  })
})

describe("selectGap()", () => {
  it("places the caret after the element", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectGap(document.body.firstElementChild!)
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
    expect($.isEmpty).toBe(true)
  })
  it("places the caret before the element", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectGap(document.body.firstElementChild!, "before")
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
  })
})

describe("selectDocumentStart()", () => {
  it("places a collapsed selection at the body start", () => {
    setBody("<p>a</p>")
    $.selectDocumentStart()
    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
    expect($.isEmpty).toBe(true)
  })
})

describe("selectCoords()", () => {
  const originalElementFromPoint = document.elementFromPoint
  const originalCaretPositionFromPoint = document.caretPositionFromPoint
  const originalRangeGetBoundingClientRect = Range.prototype.getBoundingClientRect

  afterEach(() => {
    Object.defineProperty(document, "elementFromPoint", {configurable: true, value: originalElementFromPoint})
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: originalCaretPositionFromPoint})
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {configurable: true, value: originalRangeGetBoundingClientRect})
  })

  function mockHitTest(text: Text | Element, offset: number, element: Element = document.body) {
    Object.defineProperty(document, "elementFromPoint", {configurable: true, value: () => element})
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: () => ({offsetNode: text, offset})
    })
  }

  function setBlockRect(block: Element, top: number, bottom: number) {
    Object.defineProperty(block, "getBoundingClientRect", {
      configurable: true,
      value: () => ({top, bottom})
    })
  }

  function setTextRect(top: number, bottom: number) {
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({top, bottom})
    })
  }

  it("resolves media beneath an appendix shield during a captured drag", () => {
    setBody('<p>before</p><iframe src="about:blank"></iframe>')
    const frame = document.querySelector("iframe")!
    mockHitTest(document.body, 0)
    const rect = new DOMRect(0, 100, 200, 100)
    frame.getBoundingClientRect = () => rect
    const hitStack = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body, frame]})
    try {
      expect($.pointFromCoords(50, 180, document.body)).toEqual({node: document.body, offset: 2})
      expect($.pointFromCoords(50, 120, document.body)).toEqual({node: document.body, offset: 1})
    }
    finally {
      if(hitStack) Object.defineProperty(document, "elementsFromPoint", hitStack)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it.each(["block", "inline-block", "inline-block;direction:rtl"])("requires crossing the far edge of a %s widget in either drag direction", display => {
    setBody(`<p>Before</p><opaque-widget style="display:${display}"></opaque-widget><p>After</p>`)
    const widget = document.querySelector("opaque-widget")!
    mockHitTest(widget, 0, widget)
    const rect = vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 100, 200, 100))
    try {
      for(const backwards of [false, true]) {
        const anchor = document.createRange()
        anchor.setStart((backwards ? widget.nextElementSibling : widget.previousElementSibling)!.firstChild!, 2)
        anchor.collapse(true)
        const resolve = (x: number, y: number) => $.pointFromCoords(x, y, widget, undefined, undefined, undefined, anchor)
        const excluded = {node: document.body, offset: backwards ? 2 : 1}
        const included = {node: document.body, offset: backwards ? 1 : 2}
        expect(resolve(100, 150)).toMatchObject(excluded)
        if(display === "block") {
          expect(resolve(100, backwards ? 101 : 199)).toMatchObject(excluded)
          expect(resolve(100, backwards ? 100 : 200)).toMatchObject(excluded)
          expect(resolve(100, backwards ? 99 : 201)).toMatchObject(included)
        }
        else {
          const fromRight = backwards !== display.includes("rtl")
          expect(resolve(fromRight ? 21 : 219, 150)).toMatchObject(excluded)
          expect(resolve(fromRight ? 20 : 220, 150)).toMatchObject(excluded)
          expect(resolve(fromRight ? 19 : 221, 150)).toEqual(included)
        }
        expect(resolve(100, 150)).toMatchObject(excluded)
      }
    }
    finally { rect.mockRestore() }
  })

  it.each([false, true])("does not include a widget from its bottom gap at its start or side margins (contentful: %s)", contentful => {
    const schema = new Schema()
    if(contentful) schema.extendWidgets([{tagName: "margin-widget", editingConfig: {content: "flow*"}}])
    setBody('<p>Before</p><margin-widget style="display:block"><p>Authored content</p></margin-widget><p>After</p>')
    const widget = document.querySelector("margin-widget")!
    const rect = vi.spyOn(widget, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 200, 200))
    const hitStack = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    // In blank margins Chromium can report the root's first offset rather
    // than a widget endpoint. That must not bypass the far-edge rule.
    mockHitTest(document.body, 0)
    const anchor = document.createRange()
    anchor.setStart(document.body, 2)
    anchor.collapse(true)
    const resolve = (x: number, y: number) => $.pointFromCoords(x, y, document.body, schema, undefined, undefined, anchor)
    try {
      for(const [x, y] of [[200, 100], [50, 200], [350, 200], [50, 100], [350, 100]]) {
        expect(resolve(x, y)).toMatchObject({node: document.body, offset: 2})
      }
      expect(resolve(200, 99)).toMatchObject({node: document.body, offset: 0})
    }
    finally {
      rect.mockRestore()
      if(hitStack) Object.defineProperty(document, "elementsFromPoint", hitStack)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it.each(["root", "wrong row"])("projects both side margins onto wrapped slotted text despite a native %s hit", nativeHit => {
    const schema = new Schema()
    schema.extendWidgets([
      {tagName: "margin-timeline", editingConfig: {content: "margin-event*"}},
      {tagName: "margin-event", editingConfig: {content: "h2 flow+"}},
    ])
    setBody('<margin-timeline style="display:block">' + ["First", "Second", "Third"].map(title => `<margin-event style="display:contents"><h2 slot="title">${title}</h2><p>Body of ${title.toLowerCase()} event</p></margin-event>`).join("") + '</margin-timeline>')
    const timeline = document.querySelector("margin-timeline")!
    const root = timeline.attachShadow({mode: "open"})
    root.innerHTML = '<slot></slot>'
    const mocks = [vi.spyOn(timeline, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 100, 400, 400))]
    for(const [index, event] of Array.from(timeline.children).entries()) {
      const shadow = event.attachShadow({mode: "open"})
      shadow.innerHTML = '<div><slot name="title"></slot><slot></slot></div>'
      Object.defineProperty(event, "assignedSlot", {get: () => root.querySelector("slot")})
      mocks.push(vi.spyOn(shadow.querySelector("div")!, "getBoundingClientRect").mockReturnValue(new DOMRect(120, 120 + index * 120, 360, 100)))
      for(const [row, block] of Array.from(event.children).entries()) {
        Object.defineProperty(block, "assignedSlot", {get: () => shadow.querySelector(row ? 'slot:not([name])' : 'slot[name="title"]')})
        mocks.push(vi.spyOn(block, "getBoundingClientRect").mockReturnValue(new DOMRect(140, (row ? 170 : 130) + index * 120, 320, row ? 50 : 30)))
      }
    }
    const text = timeline.children[1].querySelector("p")!.firstChild!
    const position = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    const hitStack = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [document.body]})
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: (x: number, y: number, options?: CaretPositionFromPointOptions) => {
      if(options?.shadowRoots?.length && x >= 140 && x <= 460) return {offsetNode: text, offset: y < 315 ? x < 300 ? 0 : 8 : x < 300 ? 8 : text.textContent!.length}
      return nativeHit === "root" ? {offsetNode: document.body, offset: 0} : {offsetNode: timeline.querySelector("h2")!.firstChild!, offset: 0}
    }})
    const anchor = document.createRange()
    anchor.setStart(document.body, 1)
    anchor.collapse(true)
    try {
      for(const [x, y, offset] of [[50, 300, 0], [550, 300, 8], [50, 325, 8], [550, 325, text.textContent!.length]]) {
        expect($.pointFromCoords(x, y, document.body, schema, undefined, undefined, anchor)).toMatchObject({node: text, offset})
      }
    }
    finally {
      mocks.forEach(mock => mock.mockRestore())
      if(position) Object.defineProperty(document, "caretPositionFromPoint", position)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(hitStack) Object.defineProperty(document, "elementsFromPoint", hitStack)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it.each(["empty", "break", "text", "parent", "section"])("enters an empty styled paragraph from a %s hit", kind => {
    setBody(kind === "section" ? '<section><p style="padding: 8px"></p></section>' : '<p style="padding: 8px"></p>')
    const paragraph = document.querySelector("p")!
    if(kind === "break") paragraph.append(document.createElement("br"))
    if(kind === "text") paragraph.append(document.createTextNode(""))
    const parent = paragraph.parentElement!
    paragraph.getBoundingClientRect = () => new DOMRect(0, 100, 200, 20)
    const target = kind === "parent" ? parent : (paragraph.firstChild as Element | Text | null) ?? paragraph
    mockHitTest(target, 0)

    for(const y of [90, 130]) {
      $.selectCoords(50, y)
      expect($.anchor).toBe(paragraph)
      expect($.anchorOffset).toBe(0)
      expect($.isGapSelection).toBe(false)
    }
    if(target !== parent) {
      $.selectCoords(50, 110)
      expect($.anchor).toBe(target)
      expect($.isGapSelection).toBe(false)
    }
  })

  it("selects the first text position when clicking beside the block", () => {
    setBody("<p>hello</p>")
    const block = document.body.firstElementChild!
    const text = block.firstChild as Text
    setBlockRect(block, 100, 120)
    mockHitTest(text, 0)

    $.selectCoords(0, 110)

    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(0)
  })

  it("selects the gap before a nested list from its indentation gutter", () => {
    setBody("<ul><li>outer<ul><li>inner</li></ul></li></ul>")
    const outerItem = document.querySelector("li")!
    const nestedList = document.querySelector("ul ul")!
    const innerText = nestedList.querySelector("li")!.firstChild as Text
    Object.defineProperty(nestedList, "getBoundingClientRect", {
      configurable: true,
      value: () => ({left: 80, right: 400, top: 120, bottom: 160}),
    })
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true,
      value: () => ({left: 120, right: 160, top: 120, bottom: 140}),
    })
    mockHitTest(innerText, 0, nestedList)

    $.selectCoords(90, 130)

    expect($.anchor).toBe(outerItem)
    expect($.anchorOffset).toBe(1)
    expect($.isGapSelection).toBe(true)
  })

  it("selects the last text position when clicking beside the block", () => {
    setBody("<p>hello</p>")
    const block = document.body.firstElementChild!
    const text = block.firstChild as Text
    setBlockRect(block, 100, 120)
    mockHitTest(text, text.length)

    $.selectCoords(100, 110)

    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(text.length)
  })

  it("keeps selecting a gap when clicking outside the block vertically", () => {
    setBody("<p>hello</p><p>world</p>")
    const block = document.body.firstElementChild!
    const text = block.firstChild as Text
    setBlockRect(block, 100, 120)
    mockHitTest(text, 0)

    $.selectCoords(0, 90)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
  })

  it("selects a gap when the block receives the hit test above its text", () => {
    setBody("<p>hello</p><p>world</p>")
    const block = document.body.firstElementChild!
    const text = block.firstChild as Text
    setBlockRect(block, 100, 120)
    mockHitTest(text, 0, block)

    $.selectCoords(0, 90)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
  })

  it("selects a gap above the text even when it is inside the block box", () => {
    setBody("<p>hello</p><p>world</p>")
    const block = document.body.firstElementChild!
    const text = block.firstChild as Text
    setBlockRect(block, 100, 140)
    setTextRect(120, 140)
    mockHitTest(text, 0, block)

    $.selectCoords(0, 110)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
  })

  it("selects a gap when the browser returns BODY at the document start", () => {
    setBody("<p>hello</p><p>world</p>")
    const block = document.body.firstElementChild!
    setBlockRect(block, 100, 140)
    mockHitTest(document.body, 0)

    $.selectCoords(0, 90)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
  })

  it.each(["interactive-widget", "video", "hr"])("selects the gap after a %s when clicking below it", tagName => {
    setBody(`<${tagName}></${tagName}>`)
    const atomicElement = document.body.firstElementChild!
    setBlockRect(atomicElement, 100, 120)
    mockHitTest(document.body, 0)

    $.selectCoords(0, 130)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
    expect($.isGapSelection).toBe(true)
  })

  it("selects the table's following gap when its last cell receives a hit below the table", () => {
    setBody("<table><tbody><tr><td>A</td></tr></tbody></table>")
    const table = document.querySelector("table")!
    const cell = document.querySelector("td")!
    const text = cell.firstChild as Text
    setBlockRect(table, 100, 140)
    mockHitTest(text, text.length, cell)

    $.selectCoords(50, 150)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
    expect($.isGapSelection).toBe(true)
  })

  it("selects the table's following gap when the body receives a hit below the table", () => {
    setBody("<table><tbody><tr><td>A</td></tr></tbody></table>")
    const table = document.querySelector("table")!
    setBlockRect(table, 100, 140)
    mockHitTest(document.body, 0)

    $.selectCoords(50, 150)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
    expect($.isGapSelection).toBe(true)
  })

  it("selects the widget's following gap when Chromium maps the whitespace to the next media element", () => {
    setBody("<interactive-widget></interactive-widget><video></video>")
    const widget = document.querySelector("interactive-widget")!
    const video = document.querySelector("video")!
    setBlockRect(widget, 100, 120)
    setBlockRect(video, 160, 260)
    mockHitTest(video, 0)

    $.selectCoords(0, 130)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(1)
  })

  it("ignores formatting whitespace when selecting the gap below media", () => {
    setBody("\n<video></video>\n")
    const video = document.querySelector("video")!
    setBlockRect(video, 100, 120)
    mockHitTest(document.body, 2)

    $.selectCoords(0, 130)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(2)
  })

  it("selects a gap when no caret position is returned above the body", () => {
    setBody("<p>hello</p><p>world</p>")
    const block = document.body.firstElementChild!
    setBlockRect(block, 100, 140)
    Object.defineProperty(document, "caretPositionFromPoint", {
      configurable: true,
      value: () => null
    })

    $.selectCoords(0, 90)

    expect($.anchor).toBe(document.body)
    expect($.anchorOffset).toBe(0)
  })

  it.each([false, true])("resolves details outer gaps from summary or body hits (open: %s)", open => {
    setBody(`<p>before</p>\n<details${open ? " open" : ""}><summary>Heading</summary><p>Body</p></details>\n<p>after</p>`)
    const details = document.querySelector("details")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 80)
    setBlockRect(details.nextElementSibling!, 200, 230)
    const summary = details.querySelector("summary")!.firstChild as Text
    const body = details.querySelector("p")!.firstChild as Text
    for(const node of [summary, body, details, document.body]) {
      mockHitTest(node, node === document.body ? 2 : 0)
      expect($.pointFromCoords(50, 90)).toEqual({node: document.body, offset: 2})
      expect($.pointFromCoords(50, 190)).toEqual({node: document.body, offset: 3})
    }
  })

  it("keeps closed summary padding outside the disclosure instead of opening its body", () => {
    setBody('<details><summary>Heading</summary><p>Hidden</p></details>')
    const details = document.querySelector("details")!
    const summary = document.querySelector("summary")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 60)
    summary.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    mockHitTest(summary.firstChild as Text, 7)
    expect($.pointFromCoords(50, 145)).toEqual({node: document.body, offset: 1})
    expect($.pointFromCoords(50, 120)).toEqual({node: summary.firstChild, offset: 7})
  })

  it.each([
    '<video controls></video>',
    '<video controls style="position:absolute"></video>',
    '<figure><video controls></video><figcaption>Caption</figcaption></figure>',
    '<math><mi>x</mi></math>',
    '<test-widget><p>Owned</p></test-widget>',
  ])("ignores measurable hidden content below a closed summary: %s", content => {
    setBody(`<section><p>Before</p><!--keep--><details><summary>Heading</summary>${content}</details>After</section>`)
    const section = document.querySelector("section")!
    const details = document.querySelector("details")!
    const summary = details.querySelector("summary")!
    const hidden = details.lastElementChild!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 60)
    summary.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    hidden.getBoundingClientRect = () => new DOMRect(30, 130, 180, 200)
    for(const node of [summary.firstChild as Text, hidden]) {
      mockHitTest(node, 0)
      expect($.pointFromCoords(50, 145, details)).toEqual({node: section, offset: 3})
      expect($.pointFromCoords(50, 170, section)).toEqual({node: section, offset: 3})
    }
  })

  it("keeps gaps between open disclosure body blocks inside the disclosure", () => {
    setBody('<details open><summary>Heading</summary><p>A</p><p>B</p></details>')
    const details = document.querySelector("details")!
    const paragraph = details.querySelector("p")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 150)
    details.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    paragraph.getBoundingClientRect = () => new DOMRect(30, 150, 180, 20)
    paragraph.nextElementSibling!.getBoundingClientRect = () => new DOMRect(30, 190, 180, 20)
    mockHitTest(paragraph.firstChild as Text, 1)
    expect($.pointFromCoords(50, 180)).toEqual({node: details, offset: 2})
  })

  it("resolves the outermost crossed disclosure boundary for nested details", () => {
    setBody('<details open><summary>Outer</summary><details><summary>Inner</summary></details></details>')
    const outer = document.querySelector("details")!
    const inner = outer.querySelector("details")!
    outer.getBoundingClientRect = () => new DOMRect(20, 100, 200, 150)
    inner.getBoundingClientRect = () => new DOMRect(30, 150, 180, 40)
    mockHitTest(inner.querySelector("summary")!.firstChild as Text, 5)
    expect($.pointFromCoords(50, 200)).toEqual({node: outer, offset: 2})
    expect($.pointFromCoords(50, 260)).toEqual({node: document.body, offset: 1, overrideNative: true})
  })

  it("keeps bare text content inside details while exposing the bottom padding as an outer gap", () => {
    setBody('<details open><summary>Heading</summary>Body</details>')
    const details = document.querySelector("details")!
    const text = details.lastChild as Text
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 100)
    details.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    Object.defineProperty(Range.prototype, "getBoundingClientRect", {
      configurable: true, value: () => new DOMRect(30, 150, 180, 20),
    })
    mockHitTest(text, 4)
    expect($.pointFromCoords(50, 160)).toEqual({node: text, offset: 4})
    expect($.pointFromCoords(50, 190)).toEqual({node: document.body, offset: 1})
  })

  it("uses the hit disclosure when native hit testing returns a parent offset near another details", () => {
    setBody('<details><summary>First</summary></details><details open><summary>Second</summary><p>Body</p></details>')
    const first = document.querySelector("details")!
    const second = first.nextElementSibling!
    first.getBoundingClientRect = () => new DOMRect(20, 100, 200, 50)
    second.getBoundingClientRect = () => new DOMRect(20, 170, 200, 100)
    second.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 180, 180, 20)
    second.querySelector("p")!.getBoundingClientRect = () => new DOMRect(30, 220, 180, 20)
    mockHitTest(document.body, 1)
    expect($.pointFromCoords(50, 260, second)).toEqual({node: document.body, offset: 2})
  })

  it("recovers the nearest internal gaps when the browser reports BODY inside open details", () => {
    setBody('<details open><summary>Heading</summary><p>A</p><p>B</p></details>')
    const details = document.querySelector("details")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 150)
    details.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    const paragraphs = details.querySelectorAll("p")
    paragraphs[0].getBoundingClientRect = () => new DOMRect(40, 160, 160, 20)
    paragraphs[1].getBoundingClientRect = () => new DOMRect(40, 210, 160, 20)
    for(const offset of [0, 1]) {
      mockHitTest(document.body, offset)
      expect($.pointFromCoords(80, 150, details)).toEqual({node: details, offset: 1})
      expect($.pointFromCoords(80, 190, details)).toEqual({node: details, offset: 2})
      expect($.pointFromCoords(80, 233, details)).toEqual({node: details, offset: 3})
      expect($.pointFromCoords(80, 248, details)).toEqual({node: document.body, offset: 1})
    }
  })

  it("recovers an empty paragraph's caret when native hit testing misses its interior", () => {
    setBody('<details open><summary>Heading</summary><p></p></details>')
    const details = document.querySelector("details")!
    const paragraph = details.querySelector("p")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 120)
    details.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    paragraph.getBoundingClientRect = () => new DOMRect(40, 160, 160, 20)
    mockHitTest(document.body, 0)
    expect($.pointFromCoords(80, 170, details)).toEqual({node: paragraph, offset: 0, overrideNative: true})
  })

  it("retries native caret hit testing inside the closest text block", () => {
    setBody('<details open><summary>Heading</summary><p>Body</p></details>')
    const details = document.querySelector("details")!
    const paragraph = details.querySelector("p")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 120)
    details.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    paragraph.getBoundingClientRect = () => new DOMRect(50, 160, 150, 20)
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: (x: number) => (
      x < 50 ? {offsetNode: document.body, offset: 0} : {offsetNode: paragraph.firstChild, offset: 0}
    )})
    expect($.pointFromCoords(40, 170, details)).toEqual({node: paragraph.firstChild, offset: 0, overrideNative: true})
  })

  it("resolves nested body gaps without entering custom elements", () => {
    setBody('<details open><summary>Heading</summary><div><p>A</p><test-widget><p>Private</p></test-widget></div></details>')
    const details = document.querySelector("details")!
    const wrapper = details.querySelector("div")!
    const widget = details.querySelector("test-widget")!
    details.getBoundingClientRect = () => new DOMRect(20, 100, 200, 180)
    details.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(30, 110, 180, 20)
    wrapper.getBoundingClientRect = () => new DOMRect(40, 150, 160, 100)
    wrapper.querySelector("p")!.getBoundingClientRect = () => new DOMRect(40, 150, 160, 20)
    widget.getBoundingClientRect = () => new DOMRect(40, 210, 160, 40)
    widget.querySelector("p")!.getBoundingClientRect = () => { throw new Error("Widget content must stay atomic") }
    mockHitTest(document.body, 0)
    expect($.pointFromCoords(80, 175, details)).toEqual({node: wrapper, offset: 1})
    expect($.pointFromCoords(80, 245, details)).toEqual({node: wrapper, offset: 2, overrideNative: true})
  })

  it("resolves a gap below the final details when native hit testing has no caret", () => {
    setBody('<details><summary>Heading</summary></details>')
    document.querySelector("details")!.getBoundingClientRect = () => new DOMRect(20, 100, 200, 50)
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => null})
    expect($.pointFromCoords(50, 160)).toEqual({node: document.body, offset: 1, overrideNative: true})
  })

  it("keeps disclosure gaps inside a popup nested in another disclosure", () => {
    setBody('<details open><summary>Outer</summary><p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><details open><summary>Inner</summary><p>Body</p></details></div></details>')
    const outer = document.querySelector("details")!, content = document.querySelector("[popover]")!
    const inner = content.querySelector("details")!, paragraph = inner.querySelector("p")!
    outer.getBoundingClientRect = () => new DOMRect(20, 100, 200, 100)
    content.getBoundingClientRect = () => new DOMRect(20, 220, 200, 180)
    inner.getBoundingClientRect = () => new DOMRect(30, 230, 180, 100)
    inner.querySelector("summary")!.getBoundingClientRect = () => new DOMRect(40, 240, 160, 20)
    paragraph.getBoundingClientRect = () => new DOMRect(40, 280, 160, 30)
    mockHitTest(paragraph.firstChild as Text, 2, paragraph)
    expect($.pointFromCoords(50, 340, paragraph)).toEqual({node: content, offset: 1})
  })
})

describe("captioned element hit testing", () => {
  it.each(["figure", "table", "details"])("keeps popup text hits in their own flow outside an ancestor %s", tag => {
    const popup = '<p><span class="ww-popup"><button popovertarget="note">Toggle</button></span></p><div class="ww-popup-content" id="note" popover><p>Popup text</p></div>'
    setBody(tag === "figure" ? `<figure><p>Content</p>${popup}<figcaption>Label</figcaption></figure>`
      : tag === "details" ? `<details open><summary>Heading</summary>${popup}</details>`
      : `<table><tbody><tr><td>${popup}</td></tr></tbody></table>`)
    const target = document.querySelector(tag)!, content = document.querySelector("[popover]")!, paragraph = content.querySelector("p")!
    const text = paragraph.firstChild!
    target.getBoundingClientRect = () => new DOMRect(20, 100, 200, 100)
    const caret = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    const hits = Object.getOwnPropertyDescriptor(document, "elementsFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({offsetNode: text, offset: 3})})
    Object.defineProperty(document, "elementsFromPoint", {configurable: true, value: () => [paragraph, content, target, document.body]})
    try {
      for(const top of [20, 120, 220]) {
        content.getBoundingClientRect = () => new DOMRect(20, top, 200, 80)
        paragraph.getBoundingClientRect = () => new DOMRect(30, top + 10, 180, 30)
        expect($.pointFromCoords(50, top + 20, paragraph)).toMatchObject({node: text, offset: 3})
      }
    }
    finally {
      if(caret) Object.defineProperty(document, "caretPositionFromPoint", caret)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      if(hits) Object.defineProperty(document, "elementsFromPoint", hits)
      else Reflect.deleteProperty(document, "elementsFromPoint")
    }
  })

  it.each(["none", "caption", "root"])("resolves whitespace beside a lone float to document start when native hit testing returns %s", caret => {
    setBody('<!--keep-->\n<figure style="float:right"><img><figcaption>Label</figcaption></figure>\n')
    const caption = document.querySelector("figcaption")!
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () =>
      caret === "none" ? null : {offsetNode: caret === "caption" ? caption.firstChild! : document.body, offset: 1}})
    expect($.pointFromCoords(20, 100, document.body)).toEqual({node: document.body, offset: 0, overrideNative: true})
  })

  it.each(["figure", "table"])("resolves outside %s caption hits to gaps while retaining caption text hits", tag => {
    setBody(tag === "figure" ? '<figure><p>Body</p><figcaption>Label</figcaption></figure>' : '<table><caption>Label</caption><tbody><tr><td>Cell</td></tr></tbody></table>')
    const target = document.querySelector(tag)!, caption = target.querySelector("figcaption, caption")!
    target.getBoundingClientRect = () => new DOMRect(20, 100, 200, 100)
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({offsetNode: caption.firstChild!, offset: 1})})
    expect($.pointFromCoords(50, 90, caption)).toMatchObject({node: document.body, offset: 0, overrideNative: true})
    expect($.pointFromCoords(50, 210, caption)).toMatchObject({node: document.body, offset: 1, overrideNative: true})
    expect($.pointFromCoords(50, 150, caption)).toMatchObject({node: caption.firstChild!, offset: 1})
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => null})
    expect($.pointFromCoords(50, 210)).toMatchObject({node: document.body, offset: 1})
  })
})

describe("range", () => {
  it("reflects the current selection", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 1, firstText(), 4)
    expect($.range.startContainer).toBe(firstText())
    expect($.range.startOffset).toBe(1)
    expect($.range.endOffset).toBe(4)
  })
})

describe("isEmpty", () => {
  it("is true for a collapsed selection", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 2)
    expect($.isEmpty).toBe(true)
  })
  it("is false for a range selection", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 2)
    expect($.isEmpty).toBe(false)
  })
})

describe("isGapSelection", () => {
  it.each(["", "<br>", " <!--keep--> <span><br></span>"])("enters an empty paragraph around either boundary: %s", contents => {
    setBody(`<section><p>First</p><!--keep--> <p>${contents}</p> <!--keep--><p>Last</p></section>`)
    const paragraph = document.querySelectorAll("p")[1]
    for(const placement of ["before", "after"] as const) {
      $.selectGap(paragraph, placement)
      expect($.anchor).toBe(paragraph)
      expect($.isGapSelection).toBe(false)
    }
  })

  it.each(["<img>", "<test-widget></test-widget>", "<br><br>", "<span contenteditable=\"false\"></span>", "text"])("retains gaps beside a paragraph containing %s", contents => {
    setBody(`<p>${contents}</p>`)
    const paragraph = document.querySelector("p")!
    for(const placement of ["before", "after"] as const) {
      $.selectGap(paragraph, placement)
      expect($.anchor).toBe(document.body)
      expect($.isGapSelection).toBe(true)
    }
  })

  it.each(["figure", "table"])("exposes before and after gaps beside a captioned %s in a text-bearing section", tag => {
    setBody(tag === "figure" ? '<section>before<figure><p>Body</p><figcaption>Label</figcaption></figure>after</section>' : '<section>before<table><caption>Label</caption><tbody><tr><td>Cell</td></tr></tbody></table>after</section>')
    const target = document.querySelector(tag)!
    for(const placement of ["before", "after"] as const) {
      $.selectGap(target, placement)
      expect($.isGapSelection).toBe(true)
      expect($.captionedGap).toEqual({element: target, placement})
    }
  })

  it("is true for a caret between elements", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectGap(document.body.firstElementChild!)
    expect($.isGapSelection).toBe(true)
  })
  it("is true between paragraphs within a board card", () => {
    document.body.classList.add("ww-board")
    try {
      setBody('<section class="ww-board-column"><article class="ww-board-card"><p>hello</p><p>world</p></article></section>')
      const paragraphs = document.querySelectorAll("p")
      $.selectRange(paragraphs[0].firstChild!, 5, paragraphs[1].firstChild!, 0)
      $.delete()
      expect($.isGapSelection).toBe(true)
      expect($.elementBefore).toBe(paragraphs[0])
      expect($.elementAfter).toBe(paragraphs[1])
    }
    finally { document.body.classList.remove("ww-board") }
  })
  it("is true before the first body element", () => {
    setBody("\n<p>a</p>")
    $.selectGap(document.body.firstElementChild!, "before")
    expect($.isGapSelection).toBe(true)
  })
  it("is true between elements separated by formatting whitespace", () => {
    setBody("<p>a</p>\n<p>b</p>")
    $.move(document.body, 2)
    expect($.isGapSelection).toBe(true)
  })
  it("is false for a caret in text", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 2)
    expect($.isGapSelection).toBe(false)
  })
  it("is false for a caret in an element with text children", () => {
    setBody("<p>hello</p>")
    $.move(document.body.firstElementChild!, 0)
    expect($.isGapSelection).toBe(false)
  })
  it("is false for a caret in an empty element", () => {
    setBody("<p></p>")
    $.move(document.body.firstElementChild!, 0)
    expect($.isGapSelection).toBe(false)
  })
  it.each([0, 1])("is false at offset %s in a paragraph with a placeholder break", offset => {
    setBody("<p><br></p>")
    $.move(document.body.firstElementChild!, offset)
    expect($.isGapSelection).toBe(false)
  })
})

describe("isElementSelection", () => {
  it("does not mistake matching offsets in different parents for a node selection", () => {
    setBody("<div><p>first</p><p>second</p></div><section><p>third</p></section>")
    const first = document.querySelector("div")!
    const last = document.querySelector("section")!
    $.selectRange(first, 0, last, 1)
    expect($.isElementSelection).toBe(false)
    expect($.anchor).toBe(first)
    expect($.focus).toBe(last)
  })

  it("is true when an element is selected", () => {
    setBody("<p>hello</p>")
    $.selectElement(document.body.firstElementChild!)
    expect($.isElementSelection).toBe(true)
  })
  it("does not read computed style for a selected custom widget", () => {
    setBody("<p><my-widget></my-widget></p>")
    $.selectElement(document.querySelector("my-widget")!)
    const getComputedStyle = vi.spyOn(window, "getComputedStyle")
    try {
      expect($.isElementSelection).toBe(true)
      expect(getComputedStyle).not.toHaveBeenCalled()
    } finally { getComputedStyle.mockRestore() }
  })
  it("is false for a text range", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 2)
    expect($.isElementSelection).toBe(false)
  })
  it("is false for a gap selection", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectGap(document.body.firstElementChild!)
    expect($.isElementSelection).toBe(false)
  })
  it("does not classify a selected mark wrapper as an element", () => {
    setBody("<p><b>hello</b></p>")
    $.selectElement(document.querySelector("b")!)
    expect($.isElementSelection).toBe(false)
    expect($.selectedElement).toBeUndefined()
    expect($.isTextSelection).toBe(true)
  })
  it("does not classify a selected quote wrapper as an element", () => {
    setBody("<blockquote><p>hello</p></blockquote>")
    $.selectElement(document.querySelector("blockquote")!)
    expect($.isElementSelection).toBe(false)
    expect($.selectedElement).toBeUndefined()
  })
  it.each(["<p><b>hello</b></p>", "<blockquote>hello</blockquote>"])("still classifies positioned mark or quote nodes as selected elements (%s)", html => {
    setBody(html)
    const selected = document.querySelector("b, blockquote")!
    $.selectElement(selected)
    const getComputedStyle = vi.spyOn(window, "getComputedStyle").mockReturnValue({position: "absolute", float: "none"} as CSSStyleDeclaration)
    try {
      expect($.isElementSelection).toBe(true)
      expect(getComputedStyle).toHaveBeenCalledWith(selected)
    } finally { getComputedStyle.mockRestore() }
  })
})

describe("isTextSelection", () => {
  it.each(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "li", "dt", "dd", "summary", "figcaption", "td", "th"])("keeps native break carets inside %s in text mode", tag => {
    for(const contents of ["<br>", "<br><br>", "<wbr><br>", "<b><br></b>"]) {
      const element = `<${tag}>${contents}</${tag}>`
      setBody(tag === "li" ? `<ul>${element}</ul>` : tag === "dt" || tag === "dd" ? `<dl>${element}</dl>`
        : tag === "summary" ? `<details>${element}</details>` : tag === "figcaption" ? `<figure>${element}</figure>`
          : tag === "td" || tag === "th" ? `<table><tbody><tr>${element}</tr></tbody></table>` : element)
      const container = document.querySelector(tag)!
      for(let offset = 0; offset <= container.childNodes.length; offset++) {
        $.move(container, offset)
        expect($.isGapSelection, `${tag} ${contents} offset ${offset}`).toBe(false)
        expect($.isTextSelection, `${tag} ${contents} offset ${offset}`).toBe(true)
      }
      expect(container.innerHTML).toBe(contents)
    }
  })

  it.each(['<br is="break-widget">', '<br contenteditable="false">', '<custom-break></custom-break>'])("retains structural gaps for an atomic break: %s", contents => {
    setBody(`<h1>${contents}</h1>`)
    $.move(document.body.firstElementChild!, 0)
    expect($.isTextSelection).toBe(false)
    expect($.isGapSelection).toBe(true)
  })

  it("is true for a range within one text node", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 2)
    expect($.isTextSelection).toBe(true)
  })
  it("is true for a caret in a non-empty text node", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 2)
    expect($.isTextSelection).toBe(true)
  })
  it("is false for an element selection", () => {
    setBody("<p>hello</p>")
    $.selectElement(document.body.firstElementChild!)
    expect($.isTextSelection).toBe(false)
  })
  it("is false for a cross-node selection", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect($.isTextSelection).toBe(false)
  })
  it("is true across text nodes separated only by marks", () => {
    setBody("<p>one <b>two</b> <i>three</i></p>")
    const paragraph = document.querySelector("p")!
    $.selectRange(paragraph.firstChild!, 1, paragraph.querySelector("i")!.firstChild!, 3)
    expect($.isTextSelection).toBe(true)
  })
  it("is true for a caret at a mark boundary in its text container", () => {
    setBody("<p><b>hello</b> world</p>")
    const paragraph = document.querySelector("p")!
    $.move(paragraph, 1)
    expect($.isTextSelection).toBe(true)
    expect($.isGapSelection).toBe(false)
  })
  it("treats a quote around text as transparent", () => {
    setBody("<blockquote>hello</blockquote>")
    $.selectElement(document.querySelector("blockquote")!)
    expect($.isTextSelection).toBe(true)
  })
  it.each([
    ['<b>hello</b><!--keep--><i>world</i>', true],
    ['<b></b><!--no text--><i></i>', false],
    ['hello<br>world', true],
    ['hello<br><br><wbr>world', true],
    ['hello<br is="break-widget">world', false],
    ['hello<inline-widget></inline-widget>world', false],
    ['hello<svg><text>world</text></svg>', false],
    ['<blockquote>hello</blockquote><span>world</span>', true],
  ])("classifies selected descendants without changing their structure: %s", (html, expected) => {
    setBody(`<div>${html}</div>`)
    const container = document.querySelector("div")!
    $.selectRange(container, 0, container, container.childNodes.length)
    expect($.isTextSelection).toBe(expected)
    expect(container.innerHTML).toBe(html)
  })
  it("ignores widgets outside the range, including at its boundaries", () => {
    setBody('<p><outside-widget></outside-widget><b>hello</b> world<outside-widget></outside-widget></p>')
    const paragraph = document.querySelector("p")!
    $.selectRange(paragraph, 1, paragraph, 3)
    expect($.isTextSelection).toBe(true)
  })
  it("classifies a range among many siblings from the content between its boundaries", () => {
    const far = Array.from({length: 40}, (_, index) => `<p class="far"><inline-widget></inline-widget>far ${index}</p>`).join("")
    setBody(`${far}bare <b>bold <i>nested</i></b><!--keep--> text<blockquote>inline <u>quote</u></blockquote>tail<p id="block">block</p>${far}`)
    const outside = new Set<Node>(document.querySelectorAll(".far, .far *"))
    const start = document.querySelector("b")!.previousSibling!, tail = document.querySelector("blockquote")!.nextSibling!
    const block = document.querySelector("#block")!
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    try {
      // Text, marks and a transparent quote directly in the long parent.
      $.selectRange(start, 2, tail, 2)
      expect($.isTextSelection).toBe(true)
      $.selectRange(tail, 2, start, 2)
      expect($.isTextSelection).toBe(true)
      // The same range extended into the following block.
      $.selectRange(start, 2, block.firstChild!, 2)
      expect($.isTextSelection).toBe(false)
      // A range that reaches a widget in a neighbouring paragraph.
      $.selectRange(document.querySelectorAll(".far")[39].lastChild!, 1, start, 2)
      expect($.isTextSelection).toBe(false)
      expect(intersectsNode.mock.calls.filter(([node]) => outside.has(node)).length).toBeLessThan(8)
    }
    finally { intersectsNode.mockRestore() }
  })
})

describe("isEmptySelection", () => {
  it("is true for a caret in an empty element", () => {
    setBody("<p></p>")
    $.move(document.body.firstElementChild!, 0)
    expect($.isEmptySelection).toBe(true)
  })
  it("is true for a caret in an element with only an empty text node", () => {
    setBody("<p></p>")
    const empty = document.createTextNode("")
    document.body.firstElementChild!.append(empty)
    $.move(empty, 0)
    expect($.isEmptySelection).toBe(true)
  })
  it("is false for a caret in a non-empty element", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 0)
    expect($.isEmptySelection).toBeFalsy()
  })
})

describe("isCrossNodeSelection", () => {
  it("is true when anchor and focus differ", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect($.isCrossNodeSelection).toBe(true)
  })
  it("is false when anchor and focus are the same node", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 3)
    expect($.isCrossNodeSelection).toBe(false)
  })
})

describe("isEmptyDocumentSelection", () => {
  it.each(["absolute", "fixed"])("does not treat a caret inside %s content as an empty document", position => {
    setBody(`<article style="position:${position}"><p></p><p><em>Text</em></p></article>`)
    $.move(document.querySelector("p")!)
    expect($.isEmptyDocumentSelection).toBe(false)
    $.move(document.querySelector("em")!.firstChild!, 1)
    expect($.isEmptyDocumentSelection).toBe(false)
    $.selectDocumentStart()
    expect($.isEmptyDocumentSelection).toBe(true)
  })
  it("is true for a collapsed selection in an empty body", () => {
    $.selectDocumentStart()
    expect($.isEmptyDocumentSelection).toBe(true)
  })
  it("is false when the body has content", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 0)
    expect($.isEmptyDocumentSelection).toBe(false)
  })
  it("ignores contenteditable=false elements", () => {
    setBody(`<div contenteditable="false"></div>`)
    $.selectDocumentStart()
    expect($.isEmptyDocumentSelection).toBe(true)
  })
  it("ignores absolutely and fixedly positioned elements", () => {
    setBody(`<div style="position: absolute">overlay</div><div style="position: fixed">toolbar</div>`)
    $.selectDocumentStart()
    expect($.isEmptyDocumentSelection).toBe(true)
  })
})

describe("excludedFlowElements", () => {
  it("does not inspect intersecting nodes for a collapsed caret", () => {
    setBody(`${Array.from({length: 40}, (_, index) => `<div style="position:absolute">${index}</div>`).join("")}<p>caret</p>`)
    $.move(document.querySelector("p")!.firstChild!, 2)
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")

    try {
      expect($.excludedFlowElements).toEqual([])
      expect(intersectsNode).not.toHaveBeenCalled()
    }
    finally { intersectsNode.mockRestore() }
  })

  it("limits range intersection checks to the common ancestor scope", () => {
    const outside = Array.from({length: 40}, (_, index) => `<div class="outside" style="position:absolute">${index}</div>`).join("")
    setBody(`${outside}<p><b>left</b><i>right</i></p>${outside}`)
    const paragraph = document.querySelector("p")!
    $.selectRange(paragraph.querySelector("b")!.firstChild!, 0, paragraph.querySelector("i")!.firstChild!, 5)
    const outsideElements = new Set(document.querySelectorAll(".outside"))
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")

    try {
      expect($.excludedFlowElements).toEqual([])
      expect(intersectsNode.mock.calls.some(([node]) => outsideElements.has(node as Element))).toBe(false)
    }
    finally { intersectsNode.mockRestore() }
  })

  it("excludes a foreign positioned descendant intersected by a normal-flow range", () => {
    setBody('<p>before<span style="position:absolute"><b>overlay</b><i style="position:fixed">nested</i></span>after</p>')
    const paragraph = document.querySelector("p")!
    const before = paragraph.firstChild!
    const after = paragraph.lastChild!
    const overlay = paragraph.querySelector("span")!
    $.selectRange(before, 0, after, after.textContent!.length)

    expect($.excludedFlowElements).toEqual([overlay])
    expect($.slice.textContent).toBe("beforeafter")
  })
})

describe("isBackwards, start/end", () => {
  it("is forwards for an ordered selection", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 2, firstText(), 5)
    expect($.isBackwards).toBe(false)
    expect($.start).toBe(firstText())
    expect($.startOffset).toBe(2)
    expect($.endOffset).toBe(5)
  })
  it("normalizes a reversed selection in one node", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 5, firstText(), 2)
    expect($.isBackwards).toBe(true)
    expect($.startOffset).toBe(2)
    expect($.endOffset).toBe(5)
  })
  it("normalizes a reversed cross-node selection", () => {
    setBody("<p>a</p><p>b</p>")
    const ta = firstText(); const tb = firstText(document.body.lastElementChild)
    $.selectRange(tb, 1, ta, 0)
    expect($.isBackwards).toBe(true)
    expect($.start).toBe(ta)
    expect($.end).toBe(tb)
  })
  it("is not backwards for a collapsed selection", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 2)
    expect($.isBackwards).toBe(false)
  })
})

describe("commonAncestor", () => {
  it("is the text node for a selection within it", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 3)
    expect($.commonAncestor).toBe(firstText())
  })
  it("is the shared parent for a cross-block selection", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect($.commonAncestor).toBe(document.body)
  })
})

describe("selectedElement", () => {
  it("returns the selected element", () => {
    setBody("<p>hello</p>")
    $.selectElement(document.body.firstElementChild!)
    expect($.selectedElement).toBe(document.body.firstElementChild)
  })
  it("returns the element for a reversed element selection", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(document.body, 1, document.body, 0)
    expect($.selectedElement).toBe(document.body.firstElementChild)
  })
  it("is undefined for a text selection", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 3)
    expect($.selectedElement).toBeUndefined()
  })
})

describe("anchorContainer/focusContainer", () => {
  it("returns the parent element for text anchors", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect($.anchorContainer).toBe(document.body.firstElementChild)
    expect($.focusContainer).toBe(document.body.lastElementChild)
  })
  it("returns the element itself for element anchors", () => {
    setBody("<p>hello</p>")
    $.move(document.body.firstElementChild!, 0)
    expect($.anchorContainer).toBe(document.body.firstElementChild)
  })
  it("skips nested mark wrappers for text anchors", () => {
    setBody("<p><b><i>hello</i></b></p>")
    $.move(document.querySelector("i")!.firstChild!, 2)
    expect($.anchorContainer).toBe(document.querySelector("p"))
  })
})

describe("siblings", () => {
  it("returns the child nodes of the common ancestor", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect($.siblings).toEqual([document.body.firstElementChild, document.body.lastElementChild])
  })
  it("is empty when the common ancestor is a text node", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 0, firstText(), 3)
    expect($.siblings).toEqual([])
  })
})

describe("slice/copy()", () => {
  it("clones the selected content without removing it", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 0, firstText(), 5)
    const fragment = $.slice
    expect(fragment.textContent).toBe("hello")
    expect(document.body.innerHTML).toBe("<p>hello world</p>")
  })
  it("clones a selected element", () => {
    setBody("<p>hello</p>")
    $.selectElement(document.body.firstElementChild!)
    const fragment = $.copy()
    expect(fragment.firstElementChild?.outerHTML).toBe("<p>hello</p>")
    expect(document.body.innerHTML).toBe("<p>hello</p>")
  })
  it("retains inline wrappers around a partial text selection", () => {
    setBody("<p><b>hello</b></p>")
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 4)

    const fragment = $.copy()

    expect(fragment.firstElementChild?.outerHTML).toBe("<b>ell</b>")
    expect(document.body.innerHTML).toBe("<p><b>hello</b></p>")
  })
  it.each(["h1", "h2", "h3", "h4", "h5", "h6"])("retains the %s around copied heading text and nested marks", tag => {
    setBody(`<${tag} title="authored"><b><i>Heading</i></b><!--keep--></${tag}><p>Other</p>`)
    const text = document.querySelector("i")!.firstChild!
    $.selectRange(text, 1, text, 5)

    const fragment = $.copy()

    expect(fragment.firstElementChild?.outerHTML).toBe(`<${tag} title="authored"><b><i>eadi</i></b></${tag}>`)
    expect(fragment.ownerDocument.defaultView).toBeNull()
    expect(document.body.innerHTML).toBe(`<${tag} title="authored"><b><i>Heading</i></b><!--keep--></${tag}><p>Other</p>`)
  })
  it.each([
    ["ol", '<li>First</li><!--keep--><li><b>Second</b><my-widget></my-widget></li>'],
    ["ul", '<li>First</li><!--keep--><li><b>Second</b><my-widget></my-widget></li>'],
    ["menu", '<li>First</li><!--keep--><li><b>Second</b><my-widget></my-widget></li>'],
    ["dl", '<dt>First</dt><!--keep--><dd><b>Second</b><my-widget></my-widget></dd>'],
  ])("retains the authored %s shell around selected items", (tag, content) => {
    setBody(`<${tag} class="authored" style="list-style-type: upper-alpha">${content}</${tag}><p>Elsewhere</p>`)
    const list = document.body.firstElementChild!
    const original = document.body.innerHTML
    $.selectRange(list, 0, list, list.childNodes.length)

    const fragment = $.copy()

    expect(fragment.firstElementChild?.outerHTML).toBe(list.outerHTML)
    expect(fragment.children).toHaveLength(1)
    expect(fragment.ownerDocument.defaultView).toBeNull()
    expect(document.body.innerHTML).toBe(original)
  })
  it("retains live numbering attributes and nested lists around partial item text", () => {
    setBody('<ol type="A" start="5" reversed><li>First</li><li><b>Second</b><ul><li>Nested</li></ul></li><li value="9"><i>Third</i></li></ol>')
    const list = document.querySelector("ol")!
    $.selectRange(document.querySelector("b")!.firstChild!, 2, document.querySelector("i")!.firstChild!, 3)
    list.setAttribute("type", "i")

    expect($.copy().firstElementChild?.outerHTML).toBe('<ol type="i" start="5" reversed=""><li><b>cond</b><ul><li>Nested</li></ul></li><li value="9"><i>Thi</i></li></ol>')
  })
  it("wraps an explicitly selected item but keeps text within one item inline", () => {
    setBody('<ul style="list-style-type: square"><li><b>First</b></li><li>Second</li></ul>')
    $.selectElement(document.querySelector("li")!)
    expect($.copy().firstElementChild?.outerHTML).toBe('<ul style="list-style-type: square"><li><b>First</b></li></ul>')
    const text = document.querySelector("b")!.firstChild!
    $.selectRange(text, 1, text, 4)
    expect($.copy().firstElementChild?.outerHTML).toBe("<b>irs</b>")
  })
  it("keeps a mixed list and paragraph range without duplicating the list shell", () => {
    setBody('<ol type="a"><li>First</li><li>Second</li></ol><p>Elsewhere</p>')
    $.selectRange(document.querySelectorAll("li")[1].firstChild!, 2, document.querySelector("p")!.firstChild!, 4)
    const fragment = $.copy()
    expect(fragment.children).toHaveLength(2)
    expect(fragment.firstElementChild?.outerHTML).toBe('<ol type="a"><li>cond</li></ol>')
    expect(fragment.lastElementChild?.outerHTML).toBe('<p>Else</p>')
  })
  it("omits positioned elements and their descendants from a broad range", () => {
    setBody(`<p>before</p><div style="position: absolute"><b>overlay</b></div><div style="position: fixed"><i>fixed</i></div><p>after</p>`)
    const texts = document.querySelectorAll("p")
    $.selectRange(texts[0].firstChild!, 0, texts[1].firstChild!, texts[1].textContent!.length)

    for(const fragment of [$.slice, $.copy()]) {
      expect(fragment.textContent).toBe("beforeafter")
      expect(fragment.querySelector("b")).toBeNull()
      expect(fragment.querySelector("i")).toBeNull()
    }
  })
  it("keeps an explicitly selected positioned element available to copy", () => {
    setBody(`<div style="position: absolute"><b>overlay</b></div>`)
    const overlay = document.body.firstElementChild!
    $.selectElement(overlay)
    const fragment = $.copy()
    expect(fragment.firstElementChild?.outerHTML).toBe(overlay.outerHTML)
  })
})

describe("inert DOM copies", () => {
  const constructed = vi.fn()
  customElements.define("inert-copy-widget", class extends HTMLElement {
    constructor() {
      super()
      constructed()
      this.attachShadow({mode: "open"}).textContent = "private widget state"
    }
  })

  it("copies namespaces, comments, templates and attributes without initializing widgets", () => {
    setBody('<inert-copy-widget class="authored ◆selected"><!--keep--><template><inert-copy-widget></inert-copy-widget></template><svg><use></use></svg></inert-copy-widget>')
    const widget = document.body.firstElementChild!
    widget.querySelector("use")!.setAttributeNS("http://www.w3.org/1999/xlink", "xlink:href", "#shape")
    const original = widget.outerHTML
    const shadow = widget.shadowRoot
    constructed.mockClear()

    const copy = cloneInert(widget, true)
    const cleaned = cloneWithoutEditorMarkers(widget, true, {inert: true})

    expect(constructed).not.toHaveBeenCalled()
    expect(copy.ownerDocument.defaultView).toBeNull()
    expect(copy.outerHTML).toBe(original)
    expect(copy.shadowRoot).toBeNull()
    expect(copy.querySelector("use")!.getAttributeNS("http://www.w3.org/1999/xlink", "href")).toBe("#shape")
    expect(copy.querySelector("template")!.content.firstElementChild!.localName).toBe("inert-copy-widget")
    expect(cleaned.className).toBe("authored")
    expect(widget.outerHTML).toBe(original)
    expect(widget.shadowRoot).toBe(shadow)
    expect(widget.ownerDocument).toBe(document)
    expect(widget.isConnected).toBe(true)
  })

  it("reads just the selected canvas items when recording clipboard targets", () => {
    setBody("<p>A</p><p>Skip</p><p>B</p>")
    document.body.classList.add("ww-canvas")
    const [a, gap, b] = Array.from(document.body.children)
    $.selectElements([a, b])
    const first = $.ranges[0]
    const intersects = vi.spyOn(first, "intersectsNode")
    const imports = vi.spyOn(getInertDocument(), "importNode")
    try {
      const nodes = captureRangeIdentity(first)
      const fragment = $.copy()
      expect(nodes.has(a) && nodes.has(a.firstChild!) && !nodes.has(gap)).toBe(true)
      expect(fragment.textContent).toBe("AB")
      expect(intersects.mock.calls.some(([node]) => node === gap)).toBe(false)
      expect(imports.mock.calls.some(([node]) => node === document.body || node === gap)).toBe(false)
    }
    finally {
      imports.mockRestore()
      intersects.mockRestore()
      $.clearLayoutRanges()
      document.body.classList.remove("ww-canvas")
    }
  })

  it("preserves partial range boundaries while copying selected widgets inertly", () => {
    setBody('<p><b>before</b></p><!--keep--><inert-copy-widget></inert-copy-widget><p><i>after</i></p>')
    const before = document.querySelector("b")!.firstChild!
    const after = document.querySelector("i")!.firstChild!
    $.selectRange(before, 2, after, 2)
    constructed.mockClear()

    for(const fragment of [cloneRangeContents($.range), $.copy(), $.slice]) {
      expect(fragment.ownerDocument.defaultView).toBeNull()
      expect(Array.from(fragment.childNodes).map(node => node instanceof Element ? node.outerHTML : `<!--${node.textContent}-->`).join(""))
        .toBe('<p><b>fore</b></p><!--keep--><inert-copy-widget></inert-copy-widget><p><i>af</i></p>')
    }
    expect(constructed).not.toHaveBeenCalled()
    expect($.anchor).toBe(before)
    expect($.focus).toBe(after)
  })

  it("does not map endpoints outside the requested simulation root", () => {
    setBody("<p>before</p><p>after</p>")
    $.selectRange(firstText(), 1, firstText(document.body.lastElementChild), 2)
    expect(cloneRangeIn(document.body.firstElementChild!, $.range)).toBeNull()
    const root = document.body.firstElementChild!
    const range = document.createRange()
    range.selectNodeContents(root)
    root.remove()
    expect(cloneRangeIn(root, range)!.range.toString()).toBe("before")
  })
})

describe("nodesBetween", () => {
  it("returns the selected element for an element selection", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectElement(document.body.firstElementChild!)
    expect($.nodesBetween).toEqual([document.body.firstElementChild])
  })
  it("is empty for a selection within a single text node (the common ancestor has no children)", () => {
    setBody("hello world")
    $.selectRange(document.body.firstChild!, 0, document.body.firstChild!, 5)
    expect($.nodesBetween).toEqual([])
  })
  it("includes the blocks containing both selection endpoints", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect($.nodesBetween).toEqual([document.body.firstElementChild, document.body.lastElementChild])
  })
  it("returns quote contents instead of selected quote wrappers", () => {
    setBody("<blockquote><p>one</p><p>two</p></blockquote>")
    $.selectElement(document.querySelector("blockquote")!)
    expect($.nodesBetween).toEqual(Array.from(document.querySelectorAll("p")))
  })
  it("omits positioned elements and their descendants from a broad range", () => {
    setBody(`<p>before</p><div style="position: absolute"><b>overlay</b></div><p>after</p>`)
    const texts = document.querySelectorAll("p")
    $.selectRange(texts[0].firstChild!, 0, texts[1].firstChild!, texts[1].textContent!.length)
    expect($.nodesBetween).toEqual(Array.from(texts))
  })

  it("copies and deletes separate canvas items while preserving the unselected hole", () => {
    document.body.classList.add("ww-canvas")
    setBody("<p>first</p><p>hole</p><p>last</p>")
    const [first, , last] = Array.from(document.body.children)
    const selection = mockMultiRangeSelection([first, last].map(element => {
      const range = document.createRange()
      range.selectNode(element)
      return range
    }))

    expect($.isMultiElementSelection).toBe(true)
    expect($.selectedElements).toEqual([first, last])
    expect($.nodesBetween).toEqual([first, last])
    expect($.copy().textContent).toBe("firstlast")

    $.delete()
    expect(document.body.innerHTML).toBe("<p>hole</p>")
    expect(selection.ranges).toHaveLength(2)
    vi.restoreAllMocks()
  })

  it("retains disjoint ranges when the native Selection accepts only one range", () => {
    document.body.classList.add("ww-canvas")
    setBody("<p>first</p><p>hole</p><p>last</p>")
    const [first, , last] = Array.from(document.body.children)
    const ranges = [first, last].map(element => {
      const range = document.createRange()
      range.selectNode(element)
      return range
    })

    $.selectRanges(ranges)

    expect(document.getSelection()!.rangeCount).toBe(1)
    expect($.ranges).toHaveLength(2)
    expect($.isMultiElementSelection).toBe(true)
    expect($.copy().textContent).toBe("firstlast")
    $.delete()
    expect(document.body.innerHTML).toBe("<p>hole</p>")
  })

  it("drops retained ranges after a regular selection replaces their native witness", () => {
    document.body.classList.add("ww-canvas")
    setBody("<p>first</p><p>second</p><p>third</p>")
    const [first, , third] = Array.from(document.body.children)
    $.selectElements([first, third])
    expect($.ranges).toHaveLength(2)

    const secondText = document.querySelectorAll("p")[1].firstChild!
    $.selectRange(secondText, 0, secondText, 3)

    expect($.ranges).toHaveLength(1)
    expect($.ranges[0].toString()).toBe("sec")
    expect($.isMultiElementSelection).toBe(false)
  })

  it("drops retained ranges when native code replaces the primary range", () => {
    document.body.classList.add("ww-canvas")
    setBody("<p>first</p><p>second</p><p>third</p>")
    const [first, , third] = Array.from(document.body.children)
    $.selectElements([first, third])
    expect($.ranges).toHaveLength(2)

    const secondText = document.querySelectorAll("p")[1].firstChild!
    document.getSelection()!.setBaseAndExtent(secondText, 1, secondText, 4)

    expect($.ranges).toHaveLength(1)
    expect($.ranges[0].toString()).toBe("eco")
    expect($.isMultiElementSelection).toBe(false)
  })

  it("does not keep removed endpoints in the retained multi-range selection", () => {
    document.body.classList.add("ww-canvas")
    setBody("<p>first</p><p>second</p>")
    const [first, second] = Array.from(document.body.children)
    const ranges = [first, second].map(element => {
      const range = document.createRange()
      range.selectNode(element)
      return range
    })
    $.selectRanges(ranges)
    second.remove()

    expect($.ranges).toHaveLength(1)
    expect($.selectedElements).toEqual([first])
    expect($.copy().textContent).toBe("first")
  })
})

describe("elementBefore/elementAfter", () => {
  it("returns the adjacent siblings of a selected element", () => {
    setBody("<p>a</p><hr><p>b</p>")
    $.selectElement(document.body.children.item(1)!)
    expect($.elementBefore).toBe(document.body.firstElementChild)
    expect($.elementAfter).toBe(document.body.lastElementChild)
  })
  it("returns the elements around a gap selection", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectGap(document.body.firstElementChild!)
    expect($.elementBefore).toBe(document.body.firstElementChild)
    expect($.elementAfter).toBe(document.body.lastElementChild)
  })
  it("has no elementBefore for a gap at the container start", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectGap(document.body.firstElementChild!, "before")
    expect($.elementBefore).toBeFalsy()
    expect($.elementAfter).toBe(document.body.firstElementChild)
  })
  it("returns the container's siblings for a caret in text", () => {
    setBody("<div>x</div><p>b</p>")
    $.move(firstText(document.body.lastElementChild), 0)
    expect($.elementBefore).toBe(document.body.firstElementChild)
    expect($.elementAfter).toBeFalsy()
  })
  it("skips absolute and fixed siblings, including stylesheet-computed positions", () => {
    const style = document.createElement("style")
    style.textContent = ".absolute { position: absolute } .fixed { position: fixed }"
    document.head.append(style)
    setBody(`<p>before</p><div class="absolute">overlay</div><div class="fixed">toolbar</div><p>after</p>`)
    const paragraphs = document.querySelectorAll("p")
    $.selectGap(paragraphs[1], "before")
    expect($.elementBefore).toBe(paragraphs[0])
    expect($.elementAfter).toBe(paragraphs[1])
  })
  it("uses live stylesheet floats when resolving flow siblings", () => {
    const style = document.createElement("style")
    style.textContent = ".floated { float: left }"
    document.head.append(style)
    try {
      setBody('<p>before</p><img class="floated"><p>after</p>')
      const image = document.querySelector("img")!
      $.move(document.body, 2)
      expect($.elementBefore).toBe(document.body.firstElementChild)
      image.classList.remove("floated")
      expect($.elementBefore).toBe(image)
      image.style.float = "right"
      $.selectElement(image)
      expect($.selectedElement).toBe(image)
      $.delete()
      expect(image.isConnected).toBe(false)
    }
    finally { style.remove() }
  })
  it("keeps relative and sticky siblings in the flow", () => {
    setBody(`<p>before</p><p style="position: relative">relative</p><p style="position: sticky">sticky</p><p>after</p>`)
    const relative = document.body.children[1]
    const sticky = document.body.children[2]
    $.move(document.body, 2)
    expect($.elementBefore).toBe(relative)
    expect($.elementAfter).toBe(sticky)
  })
})

describe("delete()", () => {
  it.each([false, true])("retains the deleted range's paragraph gap (backward=%s)", backward => {
    setBody('<section><p><b>hello</b></p><p><em>world</em></p></section>')
    const section = document.querySelector("section")!
    const left = document.querySelector("b")!.firstChild!, right = document.querySelector("em")!.firstChild!
    if(backward) $.selectRange(right, 0, left, 5)
    else $.selectRange(left, 5, right, 0)

    $.delete()

    expect(section.innerHTML).toBe('<p><b>hello</b></p><p><em>world</em></p>')
    expect($.isEmpty).toBe(true)
    expect($.anchor).toBe(section)
    expect($.anchorOffset).toBe(1)
  })

  it("removes the selected content", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 0, firstText(), 6)
    $.delete()
    expect(document.body.innerHTML).toBe("<p>world</p>")
  })
  it("does nothing for a collapsed selection", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 2)
    $.delete()
    expect(document.body.innerHTML).toBe("<p>hello</p>")
  })
  it("preserves positioned nodes and their ancestors across a broad deletion", () => {
    setBody(`<section><p>before</p><div style="position: absolute"><b>overlay</b></div><p>after</p></section>`)
    const section = document.querySelector("section")!
    const overlay = section.querySelector("div")!
    const paragraphs = section.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 0, paragraphs[1].firstChild!, paragraphs[1].textContent!.length)
    $.delete()
    expect(overlay.isConnected).toBe(true)
    expect(overlay.parentElement).toBe(section)
  })
  it("preserves positioned nodes for backwards broad deletions", () => {
    setBody(`<p>before</p><div style="position: absolute"><b>overlay</b></div><p>after</p>`)
    const overlay = document.querySelector("b")!
    const paragraphs = document.querySelectorAll("p")
    $.selectRange(paragraphs[1].firstChild!, paragraphs[1].textContent!.length, paragraphs[0].firstChild!, 0)
    $.delete()
    expect(overlay.isConnected).toBe(true)
    expect(document.body.textContent).toContain("overlay")
  })
  it("preserves nested positioned nodes when editing within an outer positioned flow", () => {
    setBody(`<div style="position: absolute"><span>before</span><i style="position: fixed">overlay</i><span>after</span></div>`)
    const outer = document.body.firstElementChild!
    const nested = outer.querySelector("i")!
    const spans = outer.querySelectorAll("span")
    $.selectRange(spans[1].firstChild!, spans[1].textContent!.length, spans[0].firstChild!, 0)
    $.delete()
    expect(nested.isConnected).toBe(true)
    expect(nested.parentElement).toBe(outer)
  })
  it("edits text inside a positioned element while preserving nested positioned children", () => {
    setBody(`<div style="position: absolute"><span>before</span><i class="nested">overlay</i><span>after</span></div>`)
    const positioned = document.body.firstElementChild!
    const nested = positioned.querySelector(".nested")!
    const text = positioned.querySelector("span")!.firstChild!
    $.selectRange(text, 0, text, text.textContent!.length)
    $.delete()
    expect(positioned.isConnected).toBe(true)
    expect(nested.isConnected).toBe(true)
    expect(positioned.textContent).toBe("overlayafter")
  })
})

describe("cut()", () => {
  it.each(["cut", "delete"] as const)("removes just the slotted siblings on %s and keeps their host policy", command => {
    setBody("<div><p>Keep</p><p>B</p><!--note--><p>C</p></div>")
    const host = document.querySelector("div")!
    const slot = document.createElement("slot")
    host.attachShadow({mode: "open"}).append(slot)
    const [, b, note, c] = Array.from(host.childNodes)
    writeDistributionConfig(host, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
    const policy = host.lastChild!
    $.selectRange(host, 1, host, host.childNodes.length)
    const fragment = $[command]()
    expect(host.textContent).toBe("Keep")
    expect(host.lastChild === policy && host.shadowRoot?.firstChild === slot).toBe(true)
    if(fragment) {
      expect(fragment.textContent).toBe("BC")
      expect(fragment.firstChild === b && b.nextSibling === note && note.nextSibling === c).toBe(true)
    }
    if(command === "delete") expect($.isEmpty && $.anchor === host && $.anchorOffset === 1).toBe(true)
  })

  it.each(["instruction", "comment"])("keeps a displaced %s when cutting all text inside its owner", carrier => {
    setBody("<p>Left</p>")
    const owner = document.querySelector("p")!
    writeDistributionConfig(owner, {version: 1, scope: "individual", permissions: [], add: [], view: false, items: []})
    const pi = owner.lastChild as ProcessingInstruction
    // HTML parsing presents the same policy as a comment until hydration.
    const node = carrier === "instruction" ? pi : document.createComment(`?${pi.target} ${pi.data}?`)
    if(node !== pi) pi.replaceWith(node)
    owner.append("Right")
    $.selectRange(owner, 0, owner, owner.childNodes.length)
    const fragment = $.cut()
    expect(fragment.textContent).toBe("LeftRight")
    expect(Array.from(fragment.childNodes, child => child.nodeType)).toEqual([Node.TEXT_NODE, Node.TEXT_NODE])
    expect(owner.childNodes.length === 1 && owner.firstChild === node).toBe(true)
    expect(localDistributionInstruction(owner)?.config.view).toBe(false)
  })

  it.each(["cut", "delete"] as const)("retains only the policies of surviving selection boundaries on %s", command => {
    setBody("<p><em>Before</em></p><p>Remove</p><p>After</p>")
    const [left, middle, right] = document.querySelectorAll("p")
    const mark = left.querySelector("em")!
    for(const owner of [left, mark, middle, right]) writeDistributionConfig(owner, {
      version: 1, scope: "individual", permissions: [], add: [], view: false, items: [],
    })
    $.selectRange(mark.firstChild!, 2, right.firstChild!, 2)
    const fragment = $[command]()
    expect(document.body.textContent).toBe("Beter")
    expect(middle.isConnected).toBe(false)
    for(const owner of [left, mark, right]) {
      expect(localDistributionInstruction(owner)?.config.view, owner.localName + " " + owner.textContent).toBe(false)
      expect(owner.lastChild?.nodeType).toBe(Node.PROCESSING_INSTRUCTION_NODE)
    }
    expect(localDistributionInstruction(document.body)).toBeUndefined()
    if(fragment) {
      expect(fragment.textContent).toBe("foreRemoveAf")
      expect(localDistributionInstruction(fragment.querySelector("em")!)?.config.view).toBe(false)
    }
  })

  it("extracts and returns the selected content", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 0, firstText(), 5)
    const fragment = $.cut()
    expect(fragment.textContent).toBe("hello")
    expect(document.body.innerHTML).toBe("<p> world</p>")
  })
})

describe("replace()", () => {
  it("replaces the selected content with a node", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 0, firstText(), 5)
    $.replace(document.createElement("b"))
    expect(document.body.innerHTML).toBe("<p><b></b> world</p>")
  })
  it("inserts multiple nodes in order", () => {
    setBody("<p>hello world</p>")
    $.selectRange(firstText(), 0, firstText(), 5)
    $.replace(document.createElement("b"), document.createElement("u"))
    expect(document.body.innerHTML).toBe("<p><b></b><u></u> world</p>")
  })
  it("inserts at the caret for a collapsed selection", () => {
    setBody("<p>hello world</p>")
    $.move(firstText(), 5)
    $.replace(document.createElement("b"))
    expect(document.body.innerHTML).toBe("<p>hello<b></b> world</p>")
  })
  it("preserves positioned nodes and their ancestors across a broad replacement", () => {
    setBody(`<section><p>before</p><div style="position: absolute"><b>overlay</b></div><p>after</p></section>`)
    const section = document.querySelector("section")!
    const overlay = section.querySelector("div")!
    const paragraphs = section.querySelectorAll("p")
    $.selectRange(paragraphs[0].firstChild!, 0, paragraphs[1].firstChild!, paragraphs[1].textContent!.length)
    $.replace(document.createTextNode("replacement"))
    expect(overlay.isConnected).toBe(true)
    expect(overlay.parentElement).toBe(section)
    expect(section.textContent).toContain("overlay")
    expect(section.textContent).toContain("replacement")
  })
})

describe("extend()", () => {
  it("extends the focus while keeping the anchor", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 1)
    $.extend(firstText(), 4)
    expect($.anchorOffset).toBe(1)
    expect($.focusOffset).toBe(4)
    expect($.isEmpty).toBe(false)
  })
})

describe("move()", () => {
  it("places a collapsed selection at the given offset", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), 3)
    expect($.anchor).toBe(firstText())
    expect($.anchorOffset).toBe(3)
    expect($.isEmpty).toBe(true)
  })
  it("counts negative offsets from the end of a text node", () => {
    setBody("<p>hello</p>")
    $.move(firstText(), -1)
    expect($.anchorOffset).toBe(5)
  })
  it("counts negative offsets from the end of an element", () => {
    setBody("<p>a</p><p>b</p>")
    $.move(document.body, -1)
    expect($.anchorOffset).toBe(2)
  })
})

describe("getNodesInRange()", () => {
  it("returns the nodes within the range", () => {
    setBody("<p>a</p><p>b</p><p>c</p>")
    const range = document.createRange()
    range.setStart(document.body, 0)
    range.setEnd(document.body, 2)
    expect($.getNodesInRange(range)).toEqual([document.body.children.item(0), document.body.children.item(1)])
  })
  it("throws for a range in a detached text node", () => {
    const detached = document.createTextNode("hello")
    const range = document.createRange()
    range.setStart(detached, 0)
    range.setEnd(detached, 2)
    expect(() => $.getNodesInRange(range)).toThrow(TypeError)
  })
})

describe("toString()", () => {
  it("formats the selection as anchor@offset-focus@offset", () => {
    setBody("<p>hello</p>")
    $.selectRange(firstText(), 2, firstText(), 5)
    expect($.toString()).toBe("#text@2-#text@5")
  })
})

// Standalone functions ///////////////////////////////////////////////////////

describe("getContainer()", () => {
  it("returns the parent element of a text node", () => {
    setBody("<p>hello</p>")
    expect(getContainer(firstText())).toBe(document.body.firstElementChild)
  })
  it("returns the cell containing a text node from another document realm", () => {
    const iframe = document.createElement("iframe")
    document.body.append(iframe)
    const cell = iframe.contentDocument!.createElement("td")
    const text = iframe.contentDocument!.createTextNode("hello")
    cell.append(text)

    expect(text).not.toBeInstanceOf(Text)
    expect(getContainer(text)).toBe(cell)
  })
  it("returns an element itself", () => {
    setBody("<p>hello</p>")
    expect(getContainer(document.body.firstElementChild!)).toBe(document.body.firstElementChild)
  })
  it("does not compute style for nontransparent paragraph, cell, or media containers", () => {
    setBody("")
    const getComputedStyle = vi.spyOn(window, "getComputedStyle")
    try {
      for(const tag of ["p", "td", "img"]) {
        const element = document.createElement(tag)
        document.body.append(element)
        expect(getContainer(element)).toBe(element)
      }
      expect(getComputedStyle).not.toHaveBeenCalled()
    }
    finally {
      getComputedStyle.mockRestore()
    }
  })
  it("treats nested mark wrappers as part of their text container", () => {
    setBody("<p><b><span>hello</span></b></p>")
    expect(getContainer(document.querySelector("span")!.firstChild!)).toBe(document.querySelector("p"))
    expect(getContainer(document.querySelector("b")!)).toBe(document.querySelector("p"))
  })
  it("keeps positioned marks and quotes as editing-flow boundaries", () => {
    setBody('<p><b>hello</b></p><blockquote>separate flow</blockquote>')
    const mark = document.querySelector("b")!
    const quote = document.querySelector("blockquote")!
    const getComputedStyle = vi.spyOn(window, "getComputedStyle").mockImplementation(() => ({
      position: "absolute", float: "none",
    }) as CSSStyleDeclaration)
    try {
      expect(getContainer(mark.firstChild!)).toBe(mark)
      expect(getContainer(quote)).toBe(quote)
      expect(getComputedStyle).toHaveBeenCalledTimes(2)
    }
    finally {
      getComputedStyle.mockRestore()
    }
  })
  it("skips stacked quote and figure wrappers around structural and inline content", () => {
    setBody('<blockquote><figure><p>hello</p></figure></blockquote><blockquote id="inline">inline</blockquote>')
    expect(getContainer(document.querySelector("p")!.firstChild!)).toBe(document.querySelector("p"))
    expect(getContainer(document.querySelector("figure")!)).toBe(document.body)
    expect(getContainer(document.querySelector("#inline")!.firstChild!)).toBe(document.body)
  })
})

describe("getSidesOfPoint()", () => {
  it("splits the container's children around the point", () => {
    setBody("<p>a</p><p>b</p><p>c</p>")
    const point = document.createRange()
    point.setStart(document.body, 1)
    const [left, right] = getSidesOfPoint(point)
    expect(left).toEqual([document.body.children.item(0)])
    expect(right).toEqual([document.body.children.item(1), document.body.children.item(2)])
  })
  it("puts all children right of a point at the container start", () => {
    setBody("<p>a</p><p>b</p>")
    const point = document.createRange()
    point.setStart(document.body, 0)
    const [left, right] = getSidesOfPoint(point)
    expect(left).toEqual([])
    expect(right).toEqual(Array.from(document.body.children))
  })
  it("resolves a point inside a text node against its parent", () => {
    setBody("<p>hello</p>")
    const point = document.createRange()
    point.setStart(firstText(), 3)
    const [left, right] = getSidesOfPoint(point)
    expect(left).toEqual([firstText()])
    expect(right).toEqual([])
  })
})

describe("getSelectionAnchorBlock()/getSelectionFocusBlock()", () => {
  const schema = new Schema()
  it("returns the nearest block container of the anchor", () => {
    setBody("<p><b>hello</b></p>")
    $.move(firstText(document.querySelector("b")), 2)
    expect(getSelectionAnchorBlock(schema)).toBe(document.body.firstElementChild)
  })
  it("returns the nearest block container of the focus", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(firstText(), 0, firstText(document.body.lastElementChild), 1)
    expect(getSelectionFocusBlock(schema)).toBe(document.body.lastElementChild)
  })
})

describe("getIndexBefore()", () => {
  it("returns the index of the node preceding the range", () => {
    setBody("<p>a</p><p>b</p><p>c</p>")
    $.selectRange(document.body, 1, document.body, 3)
    expect(getIndexBefore($.range)).toBe(0)
  })
  it("returns -1 when the range starts at the container start", () => {
    setBody("<p>a</p><p>b</p>")
    $.selectRange(document.body, 0, document.body, 1)
    expect(getIndexBefore($.range)).toBe(-1)
  })
})

describe("type guards", () => {
  it("classify the node types", () => {
    const el = document.createElement("p")
    const text = document.createTextNode("x")
    const comment = document.createComment("x")
    expect(isElement(el)).toBe(true)
    expect(isElement(text)).toBe(false)
    expect(isText(text)).toBe(true)
    expect(isText(el)).toBe(false)
    expect(isComment(comment)).toBe(true)
    expect(isComment(el)).toBe(false)
    expect(isDocument(document)).toBe(true)
    expect(isDocument(el)).toBe(false)
  })
  it("reject non-node values", () => {
    expect(isElement(null)).toBe(false)
    expect(isElement("p")).toBe(false)
    expect(isText(undefined)).toBe(false)
    expect(isComment({})).toBe(false)
    expect(isDocument(null)).toBe(false)
  })
})

describe("isOnApple()/modifierKeyDown()", () => {
  const originalPlatform = navigator.platform
  const stubPlatform = (value: string) =>
    Object.defineProperty(navigator, "platform", {value, configurable: true})
  afterEach(() => stubPlatform(originalPlatform))

  it("uses the meta key on Apple platforms", () => {
    stubPlatform("MacIntel")
    expect(isOnApple()).toBe(true)
    expect(modifierKeyDown(new KeyboardEvent("keydown", {metaKey: true}))).toBe(true)
    expect(modifierKeyDown(new KeyboardEvent("keydown", {ctrlKey: true}))).toBe(false)
  })
  it("uses the ctrl key elsewhere", () => {
    stubPlatform("Win32")
    expect(isOnApple()).toBe(false)
    expect(modifierKeyDown(new KeyboardEvent("keydown", {ctrlKey: true}))).toBe(true)
    expect(modifierKeyDown(new KeyboardEvent("keydown", {metaKey: true}))).toBe(false)
  })
})

describe("cloneWithoutEditorMarkers()", () => {
  it("clones authored classes while removing markers inside template content", () => {
    const template = document.createElement("template")
    template.className = "authored ◆template-marker"
    template.innerHTML = '<span class="nested ◆nested-marker">content</span>'

    const clone = cloneWithoutEditorMarkers(template, true) as HTMLTemplateElement

    expect(clone.className).toBe("authored")
    expect(clone.content.querySelector("span")?.className).toBe("nested")
  })

  it("carries temporary disclosure defaults through inert clones and cleans authored clones", () => {
    const details = document.createElement("details")
    details.open = true
    markTemporaryDetailsState(details, false)

    const inert = cloneInert(details, true) as HTMLDetailsElement
    expect(inert.open).toBe(true)
    expect(hasTemporaryDetailsState(inert)).toBe(true)
    expect(authoredDetailsOpen(inert)).toBe(false)

    const authored = cloneWithoutEditorMarkers(details, true) as HTMLDetailsElement
    expect(authored.open).toBe(false)
    expect(hasTemporaryDetailsState(authored)).toBe(false)
    expect(authored.className).toBe("")
    expect(details.open).toBe(true)
    expect(hasTemporaryDetailsState(details)).toBe(true)
  })
})

describe("roundByDPR()", () => {
  const originalDPR = window.devicePixelRatio
  const stubDPR = (value: number) =>
    Object.defineProperty(window, "devicePixelRatio", {value, configurable: true})
  afterEach(() => stubDPR(originalDPR))

  it("rounds to integers at a device pixel ratio of 1", () => {
    expect(roundByDPR(1.4)).toBe(1)
    expect(roundByDPR(1.5)).toBe(2)
  })
  it("rounds to half pixels at a device pixel ratio of 2", () => {
    stubDPR(2)
    expect(roundByDPR(1.3)).toBe(1.5)
    expect(roundByDPR(1.2)).toBe(1)
  })
})

describe("roundTo()", () => {
  it("rounds to the nearest multiple", () => {
    expect(roundTo(7, 5)).toBe(5)
    expect(roundTo(8, 5)).toBe(10)
    expect(roundTo(0.3, 0.25)).toBe(0.25)
  })
})

describe("midpoint()", () => {
  it("returns the point in the middle", () => {
    expect(midpoint(0, 0, 4, 2)).toEqual([2, 1])
  })
})

describe("findClosest()", () => {
  it("returns the element itself when it matches", () => {
    setBody("<div><p>a</p></div>")
    const p = document.querySelector("p")!
    expect(findClosest(p as HTMLElement, n => n.tagName === "P")).toBe(p)
  })
  it("returns the nearest matching ancestor", () => {
    setBody("<div><p><b>a</b></p></div>")
    const b = document.querySelector("b")!
    expect(findClosest(b as HTMLElement, n => n.tagName === "DIV")).toBe(document.querySelector("div"))
  })
  it("returns undefined when nothing matches", () => {
    setBody("<div><p>a</p></div>")
    const p = document.querySelector("p")!
    expect(findClosest(p as HTMLElement, n => n.tagName === "TABLE")).toBeUndefined()
  })
})

describe("findContainingBlock()", () => {
  it.each(["contents", "block"])("finds the shadow layout context through a %s slot", display => {
    setBody('<layout-widget><p>Slotted</p></layout-widget>')
    const host = document.querySelector("layout-widget")!, paragraph = host.querySelector("p")!
    const shadow = host.attachShadow({mode: "open"})
    shadow.innerHTML = '<div style="display: grid; transform: translateX(20px)"><slot style="display: '+display+'"></slot></div>'
    const slot = shadow.querySelector("slot")!, wrapper = shadow.querySelector("div")!
    // happy-dom does not implement Element.assignedSlot.
    Object.defineProperty(paragraph, "assignedSlot", {get: () => slot})
    expect(findContainingBlock(paragraph as HTMLElement)).toBe(display === "contents" ? wrapper : slot)
    expect(findContainingBlock(paragraph as HTMLElement, "fixed")).toBe(wrapper)
    expect(paragraph.parentElement).toBe(host)
  })

  it("returns the nearest block-level ancestor for static elements", () => {
    setBody("<div><span><b>x</b></span></div>")
    const b = document.querySelector("b") as HTMLElement
    expect(findContainingBlock(b)).toBe(document.querySelector("div"))
  })
  it("returns the nearest positioned ancestor for absolute elements", () => {
    setBody(`<div style="position: relative"><p><b>x</b></p></div>`)
    const b = document.querySelector("b") as HTMLElement
    expect(findContainingBlock(b, "absolute")).toBe(document.querySelector("div"))
  })
  it("returns window for absolute elements without a positioned ancestor", () => {
    setBody("<p><b>x</b></p>")
    const b = document.querySelector("b") as HTMLElement
    expect(findContainingBlock(b, "absolute")).toBe(window)
  })
  it("returns the nearest transformed ancestor for fixed elements", () => {
    setBody(`<div style="transform: rotate(3deg)"><p><b>x</b></p></div>`)
    const b = document.querySelector("b") as HTMLElement
    expect(findContainingBlock(b, "fixed")).toBe(document.querySelector("div"))
  })
  it("returns window for fixed elements without a transformed ancestor", () => {
    setBody("<p><b>x</b></p>")
    const b = document.querySelector("b") as HTMLElement
    expect(findContainingBlock(b, "fixed")).toBe(window)
  })
  it("returns window for a detached element", () => {
    expect(findContainingBlock(document.createElement("p"))).toBe(window)
  })
  it("throws for an invalid position mode", () => {
    setBody("<p>x</p>")
    expect(() => findContainingBlock(document.querySelector("p") as HTMLElement, "bogus" as any)).toThrow(TypeError)
  })
})

describe("findScrollingAncestor()", () => {
  it("returns the nearest scrolling ancestor", () => {
    setBody(`<div style="overflow: scroll"><p>x</p></div>`)
    expect(findScrollingAncestor(document.querySelector("p") as HTMLElement)).toBe(document.querySelector("div"))
  })
  it("returns the element itself when it scrolls", () => {
    setBody(`<div style="overflow: auto"></div>`)
    const div = document.querySelector("div") as HTMLElement
    expect(findScrollingAncestor(div)).toBe(div)
  })
  it("returns undefined when no ancestor scrolls", () => {
    setBody("<div><p>x</p></div>")
    expect(findScrollingAncestor(document.querySelector("p") as HTMLElement)).toBeUndefined()
  })
})

describe("createsStackingContext()", () => {
  it("is true for the document element", () => {
    expect(createsStackingContext(document.documentElement)).toBe(true)
  })
  it("is false for a plain element", () => {
    setBody("<div></div>")
    expect(createsStackingContext(document.querySelector("div") as HTMLElement)).toBe(false)
  })
  it("is true for a positioned element with a z-index", () => {
    setBody(`<div style="position: relative; z-index: 1"></div>`)
    expect(createsStackingContext(document.querySelector("div") as HTMLElement)).toBe(true)
  })
  it("is true for a transformed element", () => {
    setBody(`<div style="transform: rotate(3deg)"></div>`)
    expect(createsStackingContext(document.querySelector("div") as HTMLElement)).toBe(true)
  })
  it("is true for a translucent element", () => {
    setBody(`<div style="opacity: 0.5"></div>`)
    expect(createsStackingContext(document.querySelector("div") as HTMLElement)).toBe(true)
  })
  it("is true for an isolated element", () => {
    setBody(`<div style="isolation: isolate"></div>`)
    expect(createsStackingContext(document.querySelector("div") as HTMLElement)).toBe(true)
  })
})

describe("findStackingContainer()", () => {
  it("returns the nearest ancestor creating a stacking context", () => {
    setBody(`<div style="transform: rotate(3deg)"><p><b>x</b></p></div>`)
    expect(findStackingContainer(document.querySelector("b") as HTMLElement)).toBe(document.querySelector("div"))
  })
  it("falls back to the document element", () => {
    setBody("<div><p>x</p></div>")
    expect(findStackingContainer(document.querySelector("p") as HTMLElement)).toBe(document.documentElement)
  })
})

describe("compareStackingOrder()", () => {
  it("orders equal-z siblings by DOM order", () => {
    setBody("<div>a</div><div>b</div>")
    const [first, second] = Array.from(document.body.children) as HTMLElement[]
    expect(compareStackingOrder(second, first)).toBe(1)
    expect(compareStackingOrder(first, second)).toBe(-1)
  })
  it("orders by z-index when stacking contexts differ", () => {
    setBody(`<div style="position: relative; z-index: 3">a</div><div style="position: relative; z-index: 2">b</div>`)
    const [high, low] = Array.from(document.body.children) as HTMLElement[]
    expect(compareStackingOrder(high, low)).toBe(1)
    expect(compareStackingOrder(low, high)).toBe(-1)
  })
  it("throws when comparing a node with itself", () => {
    setBody("<div></div>")
    const div = document.querySelector("div") as HTMLElement
    expect(() => compareStackingOrder(div, div)).toThrow()
  })
})

describe("getDescendantsInStackingOrder()", () => {
  it("sorts descendants by ascending z-index", () => {
    setBody(`<div id="top" style="position: relative; z-index: 2"></div><div id="bottom" style="position: relative; z-index: 1"></div>`)
    const ordered = getDescendantsInStackingOrder(document.body, "div")
    expect(ordered.map(el => el.id)).toEqual(["bottom", "top"])
  })
})

describe("idempotent editor presentation", () => {
  it("does not mutate absent markers or unchanged parts", () => {
    const element = document.createElement("div")
    element.className = "authored ◆ ◆text-selected"
    element.setAttribute("part", "caret other")
    const observer = new MutationObserver(() => {})
    observer.observe(element, {attributes: true})
    removeEditorMarker(element, "◆empty-selected")
    setPart(element, "caret")
    setPart(element, "missing", false)
    expect(observer.takeRecords()).toEqual([])
    removeEditorMarker(element, "◆text-selected")
    setPart(element, "caret", false)
    expect(element.className).toBe("authored")
    expect(element.getAttribute("part")).toBe("other")
    observer.disconnect()
  })
})

describe("removeEditorMarker()", () => {
  it("removes selected and umbrella markers while preserving authored classes", () => {
    const element = document.createElement("p")
    element.className = "authored ◆ ◆first ◆second"
    removeEditorMarker(element, "◆first")
    expect(element.className).toBe("authored ◆ ◆second")
    removeEditorMarker(element, "◆second")
    expect(element.className).toBe("authored")
  })

  it("handles multiple markers and disconnected elements", () => {
    const element = document.createElement("p")
    element.className = "◆ ◆first ◆second"
    removeEditorMarker(element, "◆first", "◆second")
    expect(element.hasAttribute("class")).toBe(false)
  })
})

describe("authoredClassValue()", () => {
  it("omits editor markers while preserving authored class order by default", () => {
    expect(authoredClassValue("second ◆selected first ◆")).toBe("second first")
    expect(authoredClassValue(null)).toBe("")
  })

  it("omits the runtime print class that the editor adds to widgets", () => {
    expect(authoredClassValue("ww-beforeprint own")).toBe("own")
    expect(authoredClassValue("own ww-beforeprint-extra")).toBe("own ww-beforeprint-extra")
    expect(authoredClassValue("ww-beforeprint")).toBe("")
  })

  it("canonicalizes authored class order only when requested", () => {
    expect(authoredClassValue("second ◆selected first", true)).toBe("first second")
    expect(authoredClassValue("first second", true)).toBe("first second")
  })
})

describe("DOM path and text point helpers", () => {
  it("round trips child-node paths including text and comments", () => {
    setBody("<div><!--comment-->text<span>tail</span></div>")
    const root = document.body
    const text = root.firstElementChild!.firstChild!.nextSibling!
    const path = pathFromNode(root, text)
    expect(path).toEqual([0, 1])
    expect(nodeAtPath(root, path!)).toBe(text)
    expect(pathFromNode(root, document.createElement("p"))).toBeNull()
    expect(nodeAtPath(root, [-1])).toBeNull()
    expect(nodeAtPath(root, [0.5])).toBeNull()
    expect(nodeAtPath(root, [0, 99])).toBeNull()
  })

  it("does not enumerate siblings when building a path to an early child", () => {
    setBody(Array.from({length: 1000}, (_, index) => `<p>${index}</p>`).join(""))
    const root = document.body
    const first = root.firstChild!
    const childNodes = vi.spyOn(root, "childNodes", "get")
    try {
      expect(pathFromNode(root, first)).toEqual([0])
      expect(childNodes).not.toHaveBeenCalled()
    }
    finally {
      childNodes.mockRestore()
    }
  })

  it("maps text offsets across descendants and falls back to the final text point", () => {
    setBody("<div>one<span>two</span></div>")
    const root = document.body.firstElementChild!
    const text = root.firstChild!
    expect(textOffsetIn(root, text, 2)).toBe(2)
    expect(textOffsetIn(root, document.createTextNode("outside"), 2)).toBeNull()
    expect(textPointAtOffset(root, 4)).toEqual([root.lastElementChild!.firstChild, 1])
    expect(textPointAtOffset(root, 99)).toEqual([root.lastElementChild!.firstChild, 3])
  })

  it("resolves either side of a text boundary without adding intervening line breaks", () => {
    setBody("<p>Heading<br><!--keep--><em>Selected line</em><br>After</p>")
    const root = document.querySelector("p")!
    const line = root.querySelector("em")!.firstChild!
    root.insertBefore(document.createTextNode(""), root.querySelector("em"))

    expect(textPointAtOffset(root, 7)).toEqual([root.firstChild, 7])
    expect(textPointAtOffset(root, 7, undefined, "forward")).toEqual([line, 0])
    expect(textPointAtOffset(root, 20)).toEqual([line, 13])
    expect(textPointAtOffset(root, 20, undefined, "forward")).toEqual([root.lastChild, 0])
    expect(textPointAtOffset(root, 25, undefined, "forward")).toEqual([root.lastChild, 5])
  })
})


describe("authored snapshot cleanup", () => {
  const isWidget = widgetLookupForTags(["demo-widget"])

  it("preserves unfamiliar content and namespaces while cleaning nested templates", () => {
    const root = document.createElement("template")
    root.innerHTML = '<unfamiliar-node class="keep ◆selected" data-authored="yes" data-ignore="remove" contenteditable=""><!--keep--><template><demo-widget class="keep" contenteditable=""><i class="◆editor-only">UI</i><template><b class="◆caret keep">nested</b></template></demo-widget></template><svg><template class="keep ◆selected"></template></svg></unfamiliar-node>'
    const node = root.content.firstElementChild!
    const comment = node.firstChild
    const template = node.querySelector("template")!
    const widget = template.content.querySelector("demo-widget")!
    const nested = widget.querySelector("template")!
    const svgTemplate = node.querySelector("svg template")!

    expect(clearEditorArtifacts(root.content, ["data-ignore"], isWidget)).toBe(root.content)

    expect(root.content.firstElementChild).toBe(node)
    expect(node.firstChild).toBe(comment)
    expect(node.getAttribute("data-authored")).toBe("yes")
    expect(node.hasAttribute("data-ignore")).toBe(false)
    expect(node.getAttribute("contenteditable")).toBe("")
    expect(node.className).toBe("keep")
    expect(widget.hasAttribute("contenteditable")).toBe(false)
    expect(widget.querySelector("i")).toBeNull()
    expect(nested.content.querySelector("b")?.outerHTML).toBe('<b class="keep">nested</b>')
    expect(svgTemplate.namespaceURI).toBe("http://www.w3.org/2000/svg")
    expect(svgTemplate.getAttribute("class")).toBe("keep")
  })

  it("cleans the root and preserves authored editability and private widget shadows", () => {
    const root = document.createElement("div")
    root.innerHTML = '<p contenteditable="">authored</p><p contenteditable="false">locked</p><demo-widget contenteditable=""></demo-widget><aside data-webwriter-editor-only>UI</aside>'
    root.className = "authored ◆selected"
    const widget = root.querySelector("demo-widget")!
    const shadow = widget.attachShadow({mode: "open"})
    shadow.innerHTML = '<p class="◆selected" contenteditable="">private</p>'
    const privateHTML = shadow.innerHTML

    clearEditorArtifacts(root, [], isWidget)

    expect(root.className).toBe("authored")
    expect(root.querySelectorAll("p")[0].getAttribute("contenteditable")).toBe("")
    expect(root.querySelectorAll("p")[1].getAttribute("contenteditable")).toBe("false")
    expect(widget.hasAttribute("contenteditable")).toBe(false)
    expect(widget.hasAttribute("class")).toBe(false)
    expect(root.querySelector("aside")).toBeNull()
    expect(shadow.innerHTML).toBe(privateHTML)
  })

  it("keeps attribute-only and marker-only cleaning contracts distinct", () => {
    const root = document.createElement("template")
    root.innerHTML = '<demo-widget class="keep ◆selected" contenteditable=""><span class="◆editor-only">UI</span></demo-widget>'
    const widget = root.content.firstElementChild!
    clearEditorOwnedAttributes(root, isWidget)
    expect(widget.hasAttribute("contenteditable")).toBe(false)
    expect(widget.className).toBe("keep ◆selected")
    clearEditorMarkerClasses(root)
    expect(widget.className).toBe("keep")
    expect(widget.querySelector("span")?.textContent).toBe("UI")
  })
})

describe("caretRect", () => {
  it.each([
    ["start", "ltr", 32], ["start", "rtl", 198], ["end", "rtl", 32],
    ["left", "rtl", 32], ["right", "ltr", 198], ["center", "ltr", 115],
  ] as const)("aligns an empty %s paragraph in %s inside its padding", (align, direction, x) => {
    const p = document.createElement("p")
    p.style.cssText = `border:2px solid; padding:4px 20px 4px 10px; text-align:${align}; direction:${direction}; line-height:24px`
    document.body.append(p)
    vi.spyOn(p, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 50, 200, 36))
    try { expect(caretRect(p, 0)).toMatchObject({left: x, top: 56, width: 0, height: 24}) }
    finally { p.remove() }
  })
})

describe("nodeEdgeRect", () => {
  it("uses the first and last line boxes and falls back for an empty rect list", () => {
    const element = document.createElement("p")
    const first = new DOMRect(5, 10, 20, 30)
    const last = new DOMRect(5, 40, 10, 30)
    vi.spyOn(element, "getClientRects").mockReturnValue([first, last] as unknown as DOMRectList)
    const bounding = new DOMRect(5, 10, 20, 60)
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(bounding)
    expect(nodeEdgeRect(element)).toBe(first)
    expect(nodeEdgeRect(element, "last")).toBe(last)
    vi.mocked(element.getClientRects).mockReturnValue([] as unknown as DOMRectList)
    expect(nodeEdgeRect(element, "last")).toBe(bounding)
  })
})

describe("clearInlinePlacement", () => {
  it.each(["custom-card", "svg"])("clears float placement from a %s without changing authored content or unrelated presentation", tag => {
    const element = tag === "svg" ? document.createElementNS("http://www.w3.org/2000/svg", "svg") : document.createElement(tag)
    element.setAttribute("class", "authored ww-float-right")
    element.setAttribute("style", "color: red; width: 80px; --ww-float-size: 80px")
    element.setAttribute("data-authored", "keep")
    const comment = element.appendChild(document.createComment("keep"))
    const child = element.appendChild(document.createElement("unfamiliar-node"))
    document.body.append(element)
    clearInlinePlacement(element)
    expect(element.getAttribute("class")).toBe("authored")
    expect(element.getAttribute("style")).toBe("color: red;")
    expect(element.getAttribute("data-authored")).toBe("keep")
    expect(Array.from(element.childNodes)).toEqual([comment, child])
  })
})

describe("childNodesInRange() and nodesInRange()", () => {
  // Irregular but valid content: bare text, comments, an empty element, a
  // custom element, nested sections and a table next to each other.
  const html = 'lead<!--note--><p>one <b>bold</b><i></i> tail</p><custom-card><span>slot</span></custom-card>'
    + '<section><p>two</p>bare<div><table><tbody><tr><td>cell</td><td></td></tr></tbody></table></div></section><hr><p>three</p>'
  const boundaries = (root: Node) => {
    const points: [Node, number][] = []
    const visit = (node: Node) => {
      const length = node.nodeType === Node.ELEMENT_NODE ? node.childNodes.length : (node as CharacterData).length
      for(let offset = 0; offset <= length; offset++) points.push([node, offset])
      node.childNodes.forEach(visit)
    }
    visit(root)
    return points
  }
  const eachRange = (root: Node, visit: (range: Range) => void) => {
    const points = boundaries(root)
    for(let start = 0; start < points.length; start++) for(let end = start; end < points.length; end++) {
      const range = document.createRange()
      range.setStart(...points[start])
      // Boundaries are listed in tree order of their containers, not of the
      // points; a later entry before the start collapses the range onto it.
      range.setEnd(...points[end])
      visit(range)
    }
  }
  const describeRange = (range: Range) => `${range.startContainer.nodeName}@${range.startOffset}..${range.endContainer.nodeName}@${range.endOffset}`

  it("returns exactly the children a range intersects, for every range and parent", () => {
    document.body.innerHTML = html
    const parents = [document.body, ...Array.from(document.body.querySelectorAll("*"))]
    let ranges = 0
    eachRange(document.body, range => {
      ranges++
      for(const parent of parents) {
        const expected = Array.from(parent.childNodes).filter(node => range.intersectsNode(node))
        expect(childNodesInRange(parent, range), `${describeRange(range)} in ${parent.nodeName}`).toEqual(expected)
      }
    })
    expect(ranges).toBeGreaterThan(1000)
  })

  it("tests only children between the boundaries of a range in a long parent", () => {
    document.body.innerHTML = Array.from({length: 400}, (_, index) => `<p>${index}</p>`).join("")
    const range = document.createRange()
    range.setStart(document.body, 200)
    range.setEnd(document.body.children[202].firstChild!, 1)
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    try {
      expect(childNodesInRange(document.body, range)).toEqual(Array.from(document.body.children).slice(200, 203))
      expect(intersectsNode.mock.calls.length).toBeLessThan(10)
      range.collapse(true)
      intersectsNode.mockClear()
      expect(childNodesInRange(document.body, range)).toEqual([])
      expect(intersectsNode.mock.calls.length).toBeLessThan(10)
    }
    finally { intersectsNode.mockRestore() }
  })

  it("has no children for a range in another tree", () => {
    document.body.innerHTML = "<p>attached</p>"
    const detached = document.createElement("div")
    detached.innerHTML = "<p>detached</p>"
    const range = document.createRange()
    range.selectNodeContents(detached)
    expect(childNodesInRange(document.body, range)).toEqual([])
    range.selectNodeContents(document.body)
    expect(childNodesInRange(detached, range)).toEqual([])
  })

  it.each([
    ["text", NodeFilter.SHOW_TEXT],
    ["element", NodeFilter.SHOW_ELEMENT],
    ["comment and text", NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT],
  ])("walks the %s nodes a range intersects, except the ancestors of its start", (_name, whatToShow) => {
    document.body.innerHTML = html
    const roots = [document.body, document.querySelector("section")!, document.querySelector("p")!]
    eachRange(document.body, range => {
      for(const root of roots) {
        const startAncestors = new Set<Node>()
        for(let node: Node | null = range.startContainer; node; node = node.parentNode) {
          if(node.nodeType === Node.ELEMENT_NODE) startAncestors.add(node)
        }
        const expected: Node[] = []
        const walker = document.createTreeWalker(root, whatToShow)
        while(walker.nextNode()) {
          if(range.intersectsNode(walker.currentNode) && !startAncestors.has(walker.currentNode)) expected.push(walker.currentNode)
        }
        expect(Array.from(nodesInRange(range, root, whatToShow)), `${describeRange(range)} in ${root.nodeName}`).toEqual(expected)
      }
    })
  })

  it("starts the walk at the range instead of at the root", () => {
    document.body.innerHTML = Array.from({length: 400}, (_, index) => `<p>text ${index}</p>`).join("")
    const range = document.createRange()
    range.setStart(document.body, 300)
    range.setEnd(document.body, 301)
    const intersectsNode = vi.spyOn(Range.prototype, "intersectsNode")
    try {
      expect(Array.from(nodesInRange(range, document.body, NodeFilter.SHOW_TEXT))).toEqual([document.body.children[300].firstChild])
      expect(intersectsNode.mock.calls.length).toBeLessThan(5)
    }
    finally { intersectsNode.mockRestore() }
  })
})
