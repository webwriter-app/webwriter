// @vitest-environment happy-dom
import {hasPresentationState, presentationStateElements} from "../presentation-state.js"
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest"
import {DOMEditor} from "../domeditor"
import {sharedDOMBody} from "../domdoc"
import {$, isOnApple} from "../utility"
import {MATH_NAMESPACE, mathArity, mathBoundaryPoint, mathCommandAliases, mathStructureOptions, mathToolGroups} from "../math"
import {exactMathCompletion} from "../math-input"
import {mathFontOptions} from "../math-fonts"
import {hasAnchorTarget} from "../anchor-positioning.test-utils"
import {isMarkStateChangeMessage, markStateChangeEvent, isSelectionChangeMessage, selectionChangeEvent, mathKeyboardTabEvent, type SelectionChangeDetail} from "../editor-bridge"
import * as Y from "yjs"

let editor: DOMEditor
const command = (value: string) => editor.features.math.execute(value)
const clean = () => editor.toHTML(true)
function load(html = "<mrow></mrow>") {
  document.body.innerHTML = `<p>Before <math>${html}</math> after</p>`
  // Happy DOM's HTML parser does not enter the MathML namespace.
  const parsed = document.querySelector("math")!
  const namespaced = (node: Node): Node => {
    if(!(node instanceof Element)) return node.cloneNode(true)
    const result = document.createElementNS(MATH_NAMESPACE, node.localName)
    Array.from(node.attributes).forEach(attribute => result.setAttribute(attribute.name, attribute.value))
    result.append(...Array.from(node.childNodes).map(namespaced))
    return result
  }
  const math = namespaced(parsed) as Element
  parsed.replaceWith(math)
  $.move(math, 0)
  return math
}
function key(value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {key: value, bubbles: true, cancelable: true, ...options})
  document.dispatchEvent(event)
  return event
}
beforeEach(() => {
  document.body.replaceChildren()
  editor = new DOMEditor()
})
afterEach(() => editor.destroy())

describe("caption formulas", () => {
  it.each(["caption", "figcaption"])("inserts inline formulas in %s and rejects display conversion", tag => {
    document.body.innerHTML = tag === "caption"
      ? '<table><caption><b>Text</b></caption><tbody><tr><td>Cell</td></tr></tbody></table>'
      : '<figure><p>Content</p><figcaption><b>Text</b></figcaption></figure>'
    const caption = document.querySelector(tag)!
    $.move(caption.querySelector("b")!.firstChild!, 2)
    expect(editor.features.math.insert()).toBe(true)
    const math = caption.querySelector("math")!
    expect(math.namespaceURI).toBe(MATH_NAMESPACE)
    expect(math.getAttribute("display")).not.toBe("block")
    expect(math.parentElement?.localName).toBe("b")
    const original = clean()
    expect(command("display:block")).toBe(false)
    expect(clean()).toBe(original)
    expect(caption.isConnected).toBe(true)
  })
})

describe("formula shortcut modifiers", () => {
  afterEach(() => vi.restoreAllMocks())

  it.each([true, false])("leaves browser and modified editing shortcuts native (Apple: %s)", apple => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(apple ? "MacIntel" : "Win32")
    // Happy DOM reports every Alt press as AltGraph; these are ordinary shortcuts.
    vi.spyOn(KeyboardEvent.prototype, "getModifierState").mockReturnValue(false)
    const math = load('<mstyle><!--keep--><mi>abc</mi><mfrac><mi>x</mi><mi>y</mi></mfrac></mstyle>')
    const text = math.querySelector("mi")!.firstChild!
    $.move(text, 2)
    editor.features.math.refresh()
    const original = clean()
    const primary = apple ? {metaKey: true} : {ctrlKey: true}
    const shortcuts: [string, KeyboardEventInit][] = [
      ["a", {...primary, shiftKey: true}],
      ["a", {...primary, altKey: true}],
      ["a", {metaKey: true, ctrlKey: true}],
      ["a", apple ? {ctrlKey: true} : {metaKey: true}],
      ["a", {metaKey: true, altKey: true, shiftKey: true}],
      ["z", {...primary, altKey: true}],
      ["z", {ctrlKey: true, metaKey: true}],
      ["y", {...primary, shiftKey: true}],
      ["y", {...primary, altKey: true}],
      ["y", apple ? {metaKey: true} : {metaKey: true, ctrlKey: true}],
      ["Escape", {shiftKey: true}],
      ["Enter", {shiftKey: true}],
      ["Enter", {ctrlKey: true}],
      ["Enter", {metaKey: true, ctrlKey: true}],
      ["Enter", {altKey: true}],
      ["Dead", {code: "KeyI", altKey: true}],
      ...["Backspace", "Delete"].flatMap(value => [
        {ctrlKey: true}, {metaKey: true}, {altKey: true}, {shiftKey: true},
        {...primary, shiftKey: true}, {ctrlKey: true, altKey: true},
      ].map(modifiers => [value, modifiers] as [string, KeyboardEventInit])),
    ]
    for(const [value, modifiers] of shortcuts) {
      expect(key(value, modifiers).defaultPrevented, JSON.stringify([value, modifiers])).toBe(false)
      expect(clean()).toBe(original)
      expect(document.getSelection()!.focusNode).toBe(text)
      expect(document.getSelection()!.focusOffset).toBe(2)
    }
  })

  it.each([true, false])("keeps primary Select All and history shortcuts (Apple: %s)", apple => {
    vi.spyOn(navigator, "platform", "get").mockReturnValue(apple ? "MacIntel" : "Win32")
    const math = load('<mi>x</mi><mo>+</mo><mi>y</mi>')
    const primary = apple ? {metaKey: true} : {ctrlKey: true}
    expect(key("a", primary).defaultPrevented).toBe(true)
    expect(document.getSelection()!.getRangeAt(0).commonAncestorContainer).toBe(math)
    const undo = vi.spyOn(editor.doc, "undo").mockImplementation(() => {})
    const redo = vi.spyOn(editor.doc, "redo").mockImplementation(() => {})
    expect(key("z", primary).defaultPrevented).toBe(true)
    expect(undo).toHaveBeenCalledOnce()
    expect(key(apple ? "Z" : "y", {...primary, shiftKey: apple}).defaultPrevented).toBe(true)
    expect(redo).toHaveBeenCalledOnce()
    if(!apple) {
      expect(key("Z", {...primary, shiftKey: true}).defaultPrevented).toBe(true)
      expect(redo).toHaveBeenCalledTimes(2)
    }
  })

  it("preserves native word, line, and cut beforeinput without generic document deletion", () => {
    const math = load('<mstyle><!--keep--><mi>abc def</mi><mfrac><mi>x</mi><mi>y</mi></mfrac></mstyle>')
    $.move(math.querySelector("mi")!.firstChild!, 4)
    editor.features.math.refresh()
    const original = clean()
    for(const inputType of ["deleteWordBackward", "deleteWordForward", "deleteSoftLineBackward",
      "deleteSoftLineForward", "deleteHardLineBackward", "deleteHardLineForward", "deleteEntireSoftLine", "deleteByCut"]) {
      const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType})
      document.dispatchEvent(event)
      expect(event.defaultPrevented, inputType).toBe(false)
      expect(clean()).toBe(original)
    }
  })

  it("deletes the browser's requested word range without letting it insert HTML into MathML", () => {
    const math = load("<mrow><mi>a</mi><mi>b</mi><mi>c</mi></mrow>")
    const token = math.querySelector("mi:last-child")!
    const text = token.firstChild!
    $.move(text, 1)
    const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "deleteWordBackward"})
    Object.defineProperty(event, "getTargetRanges", {value: () => [
      {startContainer: text, startOffset: 0, endContainer: text, endOffset: 1, collapsed: false},
    ]})
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(token.isConnected).toBe(false)
    key("d")
    expect(math.textContent).toBe("abd")
    expect(math.querySelector("br")).toBeNull()
  })

  it("allows AltGraph text even when Ctrl and Alt are reported", () => {
    const math = load("")
    const event = new KeyboardEvent("keydown", {key: "a", ctrlKey: true, altKey: true, bubbles: true, cancelable: true})
    vi.spyOn(event, "getModifierState").mockImplementation(modifier => modifier === "AltGraph")
    document.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(math.textContent).toBe("a")
  })
})

describe("DOM MathML editing", () => {
  it("marks selected stretched operators and complete radicals while leaving their DOM unchanged", () => {
    const math = load("<mo>(</mo><msqrt><mrow><mi>x</mi></mrow></msqrt><mi>y</mi>")
    const operator = math.querySelector("mo")!, radical = math.querySelector("msqrt")!
    vi.spyOn(operator, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 10, 40))
    const textBounds = vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 5, 20))
    const selection = document.getSelection()!
    const authored = clean()
    selection.setBaseAndExtent(math, 0, math, 2)
    editor.features.math.refresh()
    expect(hasPresentationState(operator, "math-glyph-selected")).toBe(true)
    expect(hasPresentationState(radical, "math-glyph-selected")).toBe(true)
    expect(clean()).toBe(authored)
    const radicand = radical.querySelector("mi")!.firstChild!
    selection.setBaseAndExtent(radicand, 0, radicand, 1)
    editor.features.math.refresh()
    expect(hasPresentationState(radical, "math-glyph-selected")).toBe(false)
    expect(hasPresentationState(operator, "math-glyph-selected")).toBe(false)
    textBounds.mockRestore()
  })

  it("sets and clears the entire equation's math font while preserving its other authored styles", () => {
    const math = load('<mi style="font-family: serif;">x</mi><mo>+</mo><mi>y</mi>')
    math.setAttribute("style", "color: red;")
    $.move(math.lastElementChild!.firstChild!, 1)
    const mark = editor.features.mark
    const customFont = mathFontOptions[1].value
    expect(mark.setStyleMark("font-family", "Arial, sans-serif")).toBe(false)
    expect(mark.setStyleMark("font-family", customFont)).toBe(true)
    expect(mark.getStyleState()["font-family"]).toBe(customFont)
    expect(math.getAttribute("style")).toContain(customFont)
    expect(mark.setStyleMark("font-family", "")).toBe(true)
    expect(mark.getStyleState()["font-family"]).toBeUndefined()
    expect(math.getAttribute("style")).toBe("color: red;")
    expect(math.firstElementChild!.getAttribute("style")).toBe("font-family: serif;")
  })

  it.each(["inline", "block"])("paints a whole %s formula once and restores partial text selection", display => {
    const math = load("<mrow><mi>abc</mi><mfrac><mi>x</mi><mi>y</mi></mfrac></mrow>")
    math.setAttribute("display", display)
    const authored = clean()
    const overlays = () => editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')
    for(const contents of [false, true]) {
      if(contents) document.getSelection()!.setBaseAndExtent(math, 0, math, math.childNodes.length)
      else $.selectElement(math)
      editor.features.selection.processSelection(undefined, {scrollIntoView: false})
      editor.features.math.refresh()
      expect(overlays()).toHaveLength(1)
      expect(hasPresentationState(math, "atomic-range-selected")).toBe(true)
      expect((presentationStateElements(math, "atomic-range-selected")[0] ?? null)).toBeNull()
      expect(clean()).toBe(authored)
      const text = math.querySelector("mi")!.firstChild!
      document.getSelection()!.setBaseAndExtent(text, 0, text, 1)
      editor.features.selection.processSelection(undefined, {scrollIntoView: false})
      expect(overlays()).toHaveLength(0)
      expect(hasPresentationState(math, "atomic-range-selected")).toBe(false)
    }
  })

  it.each([
    ["inline", "<mrow></mrow>"],
    ["block", '<mstyle mathcolor="navy"><mrow id="slot"></mrow></mstyle>'],
  ])("types inside the existing row after clicking an empty %s formula", (display, content) => {
    const math = load(content)
    math.setAttribute("display", display)
    const row = math.querySelector("mrow")!
    const bounds = vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 120, 40))
    try {
      math.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, clientX: 70, clientY: 30}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}))
      expect(document.getSelection()!.focusNode).toBe(row)
      key("x")
      expect(math.children).toHaveLength(1)
      expect(row.firstElementChild?.localName).toBe("mi")
      expect(row.textContent).toBe("x")
      expect(hasPresentationState(row, "math-slot")).toBe(false)
    }
    finally { bounds.mockRestore() }
  })

  it.each(["", "<mrow></mrow>"])("retains the empty formula caret across refreshes: %s", content => {
    const math = load(content)
    $.move(math.firstElementChild ?? math, 0)
    editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    editor.features.math.refresh()
    const caret = editor.appendix.querySelector('[part="math-caret"]')!
    expect(caret).not.toBeNull()
    editor.features.math.refresh()
    expect(editor.appendix.querySelector('[part="math-caret"]')).toBe(caret)
    expect(editor.features.selection.selectionCaret?.getAttribute("part") ?? "").not.toContain("selection-caret-text")
    expect(clean()).not.toContain("math-caret")
    editor.features.math.disable()
    expect(editor.appendix.querySelector('[part="math-caret"]')).toBeNull()
    expect(hasPresentationState(document.body, "math-structural-caret")).toBe(false)
  })

  it.each(["", "<mrow></mrow>", "<mrow><mrow></mrow></mrow>", "<mstyle><mrow></mrow></mstyle>", "<mtext></mtext>"])("centers the caret in the whole empty block instead of its inner row: %s", content => {
    const math = load(content)
    math.setAttribute("display", "block")
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(100, 80, 280, 64))
    const geometry = vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(4, 8, 8, 18))
    const position = math.querySelector("mrow:empty, mtext:empty") ?? math
    const authored = clean()
    try {
      for(const direction of ["ltr", "rtl"]) {
        math.setAttribute("dir", direction)
        $.move(position, 0)
        editor.features.math.refresh()
        const rect = editor.features.math.structuralTextRect(position, 0)!
        expect([rect.left, rect.top, rect.width, rect.height]).toEqual([240, 103, 0, 18])
        const caret = editor.appendix.querySelector<HTMLElement>('[part="math-caret"]')!
        expect([caret.style.left, caret.style.top, caret.style.height]).toEqual(["240px", "103px", "18px"])
        editor.features.math.refresh()
        expect(editor.appendix.querySelector('[part="math-caret"]')).toBe(caret)
      }
      math.removeAttribute("dir")
      expect(clean()).toBe(authored)
    }
    finally { geometry.mockRestore() }
  })

  it("keeps the body caret marker transient when its formula is removed", () => {
    document.body.classList.add("authored")
    const math = load("<mrow></mrow>")
    $.move(math.firstElementChild!, 0)
    editor.features.math.refresh()
    expect(hasPresentationState(document.body, "math-structural-caret")).toBe(true)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.getAttribute("class")).toBe("authored")
    expect(clean()).not.toContain("◆math-structural-caret")

    math.remove()
    editor.features.math.refresh()
    expect(hasPresentationState(document.body, "math-structural-caret")).toBe(false)
    expect(document.body.classList.contains("authored")).toBe(true)
    document.body.classList.remove("authored")
  })

  it("leaves an authored empty body class alone without a math caret", () => {
    document.body.setAttribute("class", "")
    editor.features.math.refresh()
    expect(document.body.getAttribute("class")).toBe("")
  })

  it("owns the empty radicand caret and releases it at formula and prose boundaries", () => {
    const math = load("<mrow><mroot><mrow></mrow><mi>a</mi></mroot></mrow>")
    const slot = math.querySelector("mroot")!.firstElementChild!
    const original = clean()
    $.move(slot, 0)
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-structural-caret")).toBe(true)
    expect(hasPresentationState(document.body, "math-structural-caret")).toBe(true)
    expect(Array.from(editor.appendix.querySelectorAll<HTMLElement>(".◆math-overlay > span"))
      .filter(element => element.style.background)).toHaveLength(1)
    expect(clean()).toBe(original)
    $.move(math, math.childNodes.length)
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-structural-caret")).toBe(false)
    expect(hasPresentationState(document.body, "math-structural-caret")).toBe(false)
    $.move(math.nextSibling!, 1)
    editor.features.math.refresh()
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
    expect((presentationStateElements(math, "math-slot")[0] ?? null)).toBeNull()
    expect(clean()).toBe(original)
  })

  it.each([0, 1])("owns the measured caret at structure boundary %s", offset => {
    const math = load("<mrow><mfrac><mi>x</mi><mi>y</mi></mfrac><mi>z</mi></mrow>")
    const row = math.firstElementChild!
    const authored = clean()
    $.move(row, offset)
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-structural-caret")).toBe(true)
    expect(editor.appendix.querySelectorAll('[part="math-caret"]')).toHaveLength(1)
    expect(clean()).toBe(authored)
    $.move(row.lastElementChild!.firstChild!, 1)
    editor.features.math.refresh()
    expect(editor.appendix.querySelectorAll('[part="math-caret"]')).toHaveLength(1)
    expect(hasPresentationState(math, "math-structural-caret")).toBe(true)
    $.move(math.nextSibling!, 1)
    editor.features.math.refresh()
    expect(editor.appendix.querySelector('[part="math-caret"]')).toBeNull()
    expect(hasPresentationState(math, "math-structural-caret")).toBe(false)
  })

  it.each([0, 1])("keeps block-root insertion at boundary %s inside the centered formula", offset => {
    const math = load("<mrow><mi>z</mi><munderover><mo>∩</mo><mn>1</mn><mn>2</mn></munderover></mrow>")
    math.setAttribute("display", "block")
    const expression = math.firstElementChild!
    $.move(math, offset)
    editor.features.math.refresh()
    expect(editor.appendix.querySelectorAll('[part="math-caret"]')).toHaveLength(1)
    expect(command("text:x")).toBe(true)
    expect(math.children[offset === 0 ? 1 : 0]).toBe(expression)
    expect(math.children[offset].textContent).toBe("x")
    expect(math.getAttribute("display")).toBe("block")
    expect(clean()).not.toContain("◆")
  })

  it.each(["ltr", "rtl"])("insets the %s empty placeholder caret one pixel to the right", direction => {
    const math = load("<msup><mi>x</mi><mrow></mrow></msup>")
    const slot = math.querySelector("mrow")!
    slot.setAttribute("style", `direction:${direction}`)
    vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 20, 12, 16))
    $.move(slot, 0)
    editor.features.math.refresh()
    expect(editor.appendix.querySelector<HTMLElement>('[part="math-caret"]')!.style.left).toBe("31px")
    expect(editor.appendix.querySelector<HTMLElement>(".◆math-overlay > span")!.style.left).toBe("30px")
  })

  it("keeps the structural caret and guides aligned inside a nested scroller", async () => {
    const math = load("<msup><mi>x</mi><mrow></mrow></msup>")
    const slot = math.querySelector("mrow")!
    let top = 50
    vi.spyOn(slot, "getBoundingClientRect").mockImplementation(() => new DOMRect(30, top, 12, 16))
    $.move(slot, 0)
    editor.features.math.refresh()
    const caret = editor.appendix.querySelector<HTMLElement>('[part="math-caret"]')!
    expect(caret.style.top).toBe("50px")
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))

    top = 25
    math.parentElement!.dispatchEvent(new Event("scroll"))
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    expect(caret.style.top).toBe("25px")
    expect(editor.appendix.querySelector<HTMLElement>(".◆math-overlay > span")!.style.top).toBe("25px")
  })

  it.each(["abs", "paren", "binom"])("uses the full character box for the %s placeholder and caret", structure => {
    const math = load()
    command(`structure:${structure}`)
    const slot = document.getSelection()!.focusNode as Element
    const authored = clean()
    vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 25, 12, 8))
    vi.spyOn(editor.features.math, "structuralTextRect").mockReturnValue(new DOMRect(30, 20, 0, 18))
    editor.features.math.refresh()
    const guide = editor.appendix.querySelector<HTMLElement>(".◆math-overlay > span")!
    const caret = editor.appendix.querySelector<HTMLElement>('[part="math-caret"]')!
    expect([guide.style.top, guide.style.height]).toEqual(["20px", "18px"])
    expect([caret.style.left, caret.style.top, caret.style.height]).toEqual(["31px", "20px", "18px"])
    expect(clean()).toBe(authored)
    expect(math.querySelector("span")).toBeNull()
  })

  it("keeps small script placeholders inside their reserved native bounds", () => {
    const math = load("<mroot><mrow></mrow><mrow></mrow></mroot>")
    const slots = math.querySelectorAll("mrow")
    vi.spyOn(slots[0], "getBoundingClientRect").mockReturnValue(new DOMRect(30, 20, 12, 16))
    vi.spyOn(slots[1], "getBoundingClientRect").mockReturnValue(new DOMRect(22, 12, 6, 8))
    editor.features.math.refresh()
    const guides = Array.from(editor.appendix.querySelectorAll<HTMLElement>(".◆math-overlay > span"))
    expect(guides.map(guide => [guide.style.left, guide.style.top, guide.style.width, guide.style.height]))
      .toEqual([["30px", "20px", "12px", "16px"], ["22px", "12px", "6px", "8px"]])
    expect(clean()).not.toContain("◆")
    editor.features.math.disable()
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
    expect((presentationStateElements(math, "math-slot")[0] ?? null)).toBeNull()
  })

  it.each(["ltr", "rtl"])("keeps %s placeholder guides out of spacing reserved for operators", direction => {
    const math = load("<msubsup><mo>∫</mo><mrow></mrow><mrow></mrow></msubsup>")
    const slot = math.querySelector("mrow")!
    slot.setAttribute("style", `direction:${direction};padding-left:${direction === "ltr" ? 10 : 0}px;padding-right:${direction === "rtl" ? 10 : 0}px`)
    vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 20, 18, 12))
    const authored = clean()
    $.move(slot, 0)
    editor.features.math.refresh()
    const guide = editor.appendix.querySelector<HTMLElement>(".◆math-overlay > span")!
    expect(guide.style.left).toBe(direction === "ltr" ? "40px" : "30px")
    expect(guide.style.width).toBe("8px")
    const caret = editor.appendix.querySelector('[part="math-caret"]')
    expect(caret).not.toBeNull()
    editor.features.math.refresh()
    expect(editor.appendix.querySelector('[part="math-caret"]')).toBe(caret)
    expect(clean()).toBe(authored)
    editor.features.math.disable()
    expect((presentationStateElements(math, "math-slot")[0] ?? null)).toBeNull()
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
  })

  it.each([0.5, 2])("scales placeholder padding into client coordinates at zoom %s", zoom => {
    vi.spyOn(editor.features.canvas, "active", "get").mockReturnValue(true)
    vi.spyOn(editor.features.canvas, "zoom", "get").mockReturnValue(zoom)
    const math = load('<msup><mi>x</mi><mrow style="padding-left:10px;padding-right:4px"></mrow></msup>')
    const slot = math.querySelector("mrow")!
    vi.spyOn(slot, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 20, 24 * zoom, 12 * zoom))
    $.move(slot, 0)
    const authored = clean()
    editor.features.math.refresh()
    const guide = editor.appendix.querySelector<HTMLElement>(".◆math-overlay > span")!
    expect([guide.style.left, guide.style.width]).toEqual([`${30 + 10 * zoom}px`, `${10 * zoom}px`])
    expect(clean()).toBe(authored)
    editor.features.math.disable()
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
    expect((presentationStateElements(math, "math-slot")[0] ?? null)).toBeNull()
  })

  it("highlights only the hovered structure placeholder border and restores it on exit", () => {
    const math = load('<mroot><mrow></mrow><mrow></mrow></mroot>')
    const degree = math.querySelector("mroot")!.lastElementChild!
    const borders = () => Array.from(editor.appendix.querySelectorAll<HTMLElement>(".◆math-overlay > span"))
      .map(guide => guide.style.borderColor)
    editor.features.math.refresh()
    const normal = borders()
    expect(normal).toHaveLength(2)
    degree.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    editor.features.math.refresh()
    expect(borders()[0]).toBe(normal[0])
    expect(borders()[1]).toContain("var(--sl-color-primary-400)")
    degree.dispatchEvent(new PointerEvent("pointerout", {bubbles: true}))
    editor.features.math.refresh()
    expect(borders()).toEqual(normal)
    expect(clean()).not.toContain("◆")
  })

  it("resolves native whole-formula pointer targets to the rendered argument as the pointer moves", () => {
    const math = load('<mroot><mi>x</mi><mn>2</mn></mroot>')
    const radicand = math.querySelector("mi")!
    const degree = math.querySelector("mn")!
    vi.spyOn(radicand, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 20, 20, 20))
    vi.spyOn(degree, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 10, 10))
    math.dispatchEvent(new PointerEvent("pointerover", {bubbles: true, clientX: 15, clientY: 15}))
    expect(Array.from(presentationStateElements(math, "math-hovered"))).toEqual([degree])
    math.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 35, clientY: 25}))
    expect(Array.from(presentationStateElements(math, "math-hovered"))).toEqual([radicand])
    math.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 60, clientY: 25}))
    expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
  })

  it.each([
    '<mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow>',
    '<msqrt><mi>x</mi></msqrt>',
    '<mrow><mstyle><msqrt><mi>x</mi></msqrt></mstyle></mrow>',
    '<mrow><mfrac><mi>x</mi><mi>y</mi></mfrac></mrow>',
  ])("highlights parts but never the top-level formula structure: %s", content => {
    const math = load(content)
    const part = math.querySelector("mi")!
    const hover = (element: Element) => element.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    for(const container of [math, ...math.querySelectorAll("mrow, mstyle, msqrt, mfrac")]) {
      hover(part)
      expect(Array.from(presentationStateElements(math, "math-hovered"))).toEqual([part])
      hover(container)
      expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
      expect(hasPresentationState(math, "math-hovered")).toBe(false)
    }
    vi.spyOn(math.firstElementChild!, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 100, 30))
    hover(part)
    math.dispatchEvent(new PointerEvent("pointermove", {bubbles: true, clientX: 15, clientY: 15}))
    expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
  })

  it("highlights exactly the innermost hovered argument and excludes the marker from saved and shared HTML", () => {
    const math = load('<mroot><mrow><mi>x</mi><mfrac><mi>a</mi><mi>b</mi></mfrac></mrow><mn>3</mn></mroot>')
    const hover = (element: Element) => element.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    const radicand = math.querySelector("mrow")!
    hover(radicand.firstElementChild!)
    expect(Array.from(presentationStateElements(math, "math-hovered"))).toEqual([radicand])
    const numerator = math.querySelector("mfrac > mi")!
    hover(numerator)
    expect(Array.from(presentationStateElements(math, "math-hovered"))).toEqual([numerator])
    const degree = math.querySelector("mn")!
    hover(degree)
    expect(Array.from(presentationStateElements(math, "math-hovered"))).toEqual([degree])
    expect(clean()).not.toContain("◆math-hovered")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆math-hovered")
    degree.dispatchEvent(new PointerEvent("pointerout", {bubbles: true}))
    expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
    hover(degree)
    degree.remove()
    editor.features.math.refresh()
    expect(hasPresentationState(degree, "math-hovered")).toBe(false)
    hover(numerator)
    editor.features.math.disable()
    expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
  })

  it("does not highlight math owned by widgets or read-only content", () => {
    const math = load('<mroot><mi>x</mi><mrow></mrow></mroot>')
    const degree = math.querySelector("mrow")!
    degree.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect(hasPresentationState(degree, "math-hovered")).toBe(true)
    math.setAttribute("contenteditable", "false")
    degree.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
    math.removeAttribute("contenteditable")
    const widget = document.createElement("test-widget")
    math.replaceWith(widget)
    widget.append(math)
    degree.dispatchEvent(new PointerEvent("pointerover", {bubbles: true}))
    expect((presentationStateElements(math, "math-hovered")[0] ?? null)).toBeNull()
  })

  it("splits nested marks around a block formula and wraps it when converted back", () => {
    const math = load("<mi>x</mi>")
    const paragraph = math.parentElement!
    const strong = document.createElement("strong")
    paragraph.replaceChildren(strong)
    strong.append("left", math, document.createComment("keep"), "right")
    const token = math.firstChild!.firstChild!
    $.move(token, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(command("display:block")).toBe(true)
    expect(clean()).toBe('<p><strong>left</strong></p><math display="block"><mi>x</mi></math><p><strong><!--keep-->right</strong></p>')
    expect($.anchor).toBe(token)
    expect($.anchorOffset).toBe(1)
    expect(command("display:inline")).toBe(true)
    expect(math.parentElement?.localName).toBe("p")
    expect(document.querySelectorAll("p")).toHaveLength(3)
    expect($.anchor).toBe(token)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(clean()).toBe('<p><strong>left<math><mi>x</mi></math><!--keep-->right</strong></p>')
    editor.doc.redo()
    expect(document.querySelector("math")?.parentElement?.localName).toBe("p")
    expect(clean()).not.toContain("◆")
  })

  it("removes empty split wrappers when the paragraph contains only a formula", () => {
    const math = load("<mi>x</mi>")
    math.parentElement!.replaceChildren(document.createTextNode(""), math, document.createTextNode(""))
    $.selectElement(math)
    expect(command("display:block")).toBe(true)
    expect(document.body.children).toHaveLength(1)
    expect(math.parentElement).toBe(document.body)
    expect(command("display:inline")).toBe(true)
    expect(clean()).toBe('<p><math display="inline"><mi>x</mi></math></p>')
  })

  it.each(["canvas", "slides"])("keeps a standalone formula's placement through display conversion in %s", mode => {
    const math = load("<mrow><mi>x</mi><!--keep--></mrow>")
    const paragraph = math.parentElement as HTMLElement
    paragraph.remove()
    const slide = document.createElement("section")
    slide.className = "ww-slide"
    const container = mode === "canvas" ? document.body : slide
    if(mode === "slides") {
      const viewport = document.createElement("div")
      viewport.className = "ww-slides-viewport"
      document.body.append(viewport)
      viewport.append(slide)
    }
    document.body.classList.add(`ww-${mode}`)
    paragraph.replaceChildren(math)
    container.append(paragraph)
    math.setAttribute("display", "block")
    math.setAttribute("style", "left: 80px; width: 240px; transform: rotate(36deg) !important; color: red")
    const token = math.querySelector("mi")!.firstChild!
    $.move(token, 1)
    try {
      expect(command("display:inline")).toBe(true)
      expect(math.parentElement).toBe(paragraph)
      expect(paragraph.localName).toBe("p")
      expect(paragraph.parentElement).toBe(container)
      expect(paragraph.style.transform).toBe("rotate(36deg)")
      expect(paragraph.style.getPropertyPriority("transform")).toBe("important")
      expect(paragraph.style.left).toBe("80px")
      expect(paragraph.style.width).toBe("240px")
      expect(math.getAttribute("style")).toBe("color: red;")
      expect($.anchor).toBe(token)
      expect(command("display:block")).toBe(true)
      expect(math.parentElement).toBe(paragraph)
      expect(paragraph.parentElement).toBe(container)
      expect(paragraph.style.transform).toBe("rotate(36deg)")
      expect(math.innerHTML).toBe("<mrow><mi>x</mi><!--keep--></mrow>")
      expect($.anchor).toBe(token)
      expect($.anchorOffset).toBe(1)
    }
    finally { document.body.classList.remove(`ww-${mode}`) }
  })

  it.each(["inline", "block"])("double click selects the whole %s formula", display => {
    const math = load("<msub><mi>x</mi><mi>ij</mi></msub><mo>+</mo><mi>y</mi>")
    math.setAttribute("display", display)
    const token = math.querySelector("msub")!.lastElementChild!
    token.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true, button: 0, detail: 2}))
    expect(document.getSelection()!.toString()).toBe("xij+y")
    expect(editor.features.math.activeMath).toBe(math)
    expect(clean()).not.toContain("◆")
  })

  it("distinguishes the end of a subscript from the row position after it", () => {
    const math = load("<mrow><msub><mi>x</mi><mi>ij</mi></msub><mo>+</mo><mi>y</mi></mrow>")
    const row = math.firstElementChild!
    const script = row.firstElementChild!
    const base = script.firstElementChild!
    const sub = script.lastElementChild!
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(10, 10, 150, 60))
    vi.spyOn(script, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 40, 40))
    vi.spyOn(base, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 20, 20, 30))
    vi.spyOn(sub, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 45, 20, 15))
    const geometry = vi.spyOn(Range.prototype, "getBoundingClientRect").mockImplementation(function(this: Range) {
      if(this.startContainer === sub.firstChild) return new DOMRect(40 + this.startOffset * 10, 45, 0, 15)
      return new DOMRect()
    })
    for(const [x, node, offset] of [[60, sub.firstChild!, 2], [64, row, 1]] as const) {
      sub.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, clientX: x, clientY: 53}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true}))
      expect($.focus).toBe(node)
      expect($.focusOffset).toBe(offset)
    }
    geometry.mockRestore()
  })

  it.each(["", "<mrow></mrow>", "<mrow><mi></mi><mtext> </mtext></mrow>"])("removes an empty inline formula after leaving: %s", content => {
    const math = load(content)
    const parent = math.parentNode!
    const before = math.previousSibling!, after = math.nextSibling!
    editor.features.math.refresh()
    command("exit")
    expect(math.isConnected).toBe(false)
    expect(math.className).toBe("")
    expect(Array.from(parent.childNodes)).toEqual([before, after])
    expect(parent.textContent).toBe("Before  after")
    expect($.anchor).toBe(after)
    expect($.anchorOffset).toBe(0)
  })

  it("removes an emptied inline formula on an external selection change and supports undo", () => {
    const math = load("<mi>x</mi>")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    $.move(math.firstChild!.firstChild!, 1)
    command("delete:backward")
    expect(math.isConnected).toBe(true)
    $.move(math.previousSibling!, 0)
    editor.features.math.refresh()
    expect(math.isConnected).toBe(false)
    editor.doc.syncFromDOM()
    editor.doc.undo()
    expect(document.querySelector("math")?.textContent).toBe("x")
    editor.doc.redo()
    expect(document.querySelector("math")).toBeNull()
  })

  it.each(["<mfrac><mrow></mrow><mrow></mrow></mfrac>", "<msqrt><mrow></mrow></msqrt>", "<mspace width='1em'></mspace>", "<!--authored-->", "<unknown></unknown>"])("keeps authored structures when leaving: %s", content => {
    const math = load(content)
    editor.features.math.refresh()
    command("exit")
    expect(math.isConnected).toBe(true)
  })

  it("keeps empty block formulas and empty inline formulas covered by a text range", () => {
    const math = load()
    editor.features.math.refresh()
    document.getSelection()!.setBaseAndExtent(math.previousSibling!, 0, math.nextSibling!, 1)
    editor.features.math.refresh()
    expect(math.isConnected).toBe(true)
    $.move(math, 0)
    command("display:block")
    command("exit")
    expect(math.isConnected).toBe(true)
  })

  it.each(["only", "first", "middle", "last", "marked", "adjacent"])("preserves all four inline formula boundary positions when %s", placement => {
    const math = load("<mrow><mi>x</mi></mrow>")
    const paragraph = math.parentElement!
    paragraph.replaceChildren(math)
    if(["middle", "last", "marked"].includes(placement)) paragraph.prepend("before")
    if(["first", "middle", "marked"].includes(placement)) paragraph.append("after")
    if(placement === "adjacent") paragraph.append(math.cloneNode(true))
    if(placement === "marked") {
      const mark = document.createElement("em")
      math.replaceWith(mark)
      mark.append(math)
    }
    const parent = math.parentNode!
    const index = Array.from(parent.childNodes).indexOf(math)
    const outsideBefore: [Node, number] = math.previousSibling instanceof Text ? [math.previousSibling, math.previousSibling.length] : [parent, index]
    const outsideAfter: [Node, number] = math.nextSibling instanceof Text ? [math.nextSibling, 0] : [parent, index + 1]
    const end = math.querySelector("mi")!.firstChild!
    const points: [Node, number][] = [[parent, index], [math, 0], [math, math.childNodes.length], [parent, index + 1]]
    for(const [node, offset] of points) {
      $.move(node, offset)
      editor.features.selection.processSelection()
      editor.features.math.refresh()
      expect($.anchor).toBe(node)
      expect($.anchorOffset).toBe(offset)
      expect($.isTextSelection).toBe(true)
      expect($.isGapSelection).toBe(false)
      expect(editor.features.selection.captureSelectedElement).toBeNull()
      expect(hasPresentationState(math, "element-selected")).toBe(false)
      expect(hasPresentationState(math, "math-editing")).toBe(node === math)
    }
    $.move(parent, index)
    key("ArrowRight")
    expect($.anchor).toBe(math)
    expect($.anchorOffset).toBe(0)
    key("End")
    expect($.anchor).toBe(end)
    expect($.anchorOffset).toBe(1)
    key("ArrowRight")
    expect($.anchor).toBe(outsideAfter[0])
    expect($.anchorOffset).toBe(outsideAfter[1])
    key("ArrowLeft")
    expect($.anchor).toBe(end)
    expect($.anchorOffset).toBe(1)
    key("Home")
    key("ArrowLeft")
    expect($.anchor).toBe(outsideBefore[0])
    expect($.anchorOffset).toBe(outsideBefore[1])
  })

  it.each(["inline", "block"])("includes only block formula roots in the breadcrumb (%s)", display => {
    const math = load("<mrow><mi>x</mi></mrow>")
    math.setAttribute("display", display)
    const messages: SelectionChangeDetail[] = []
    const listener = (event: Event) => messages.push((event as CustomEvent<SelectionChangeDetail>).detail)
    window.addEventListener(selectionChangeEvent, listener)
    try {
      for(const node of [math, math.querySelector("mi")!.firstChild!]) {
        $.move(node, 0)
        editor.features.selection.processSelection()
        editor.postSelectionPath()
        expect(messages.at(-1)!.path.map(item => item.path)).toEqual(display === "block" ? [[], [0], [0, 1]] : [[], [0]])
        if(display === "block") expect(messages.at(-1)!.path.at(-1)).toMatchObject({name: "Formula", icon: "Formula"})
      }
    }
    finally { window.removeEventListener(selectionChangeEvent, listener) }
  })

  it("selects an inline formula as text and omits all its internals from the breadcrumb", () => {
    const math = load("<mrow><mi>x</mi></mrow>")
    const messages: SelectionChangeDetail[] = []
    const listener = (event: Event) => messages.push((event as CustomEvent<SelectionChangeDetail>).detail)
    window.addEventListener(selectionChangeEvent, listener)
    try {
      for(const node of [math, math.querySelector("mi")!.firstChild!]) {
        $.move(node, 0)
        editor.features.selection.processSelection()
        editor.postSelectionPath()
        expect(messages.at(-1)!.path.map(item => item.name)).not.toContain("Formula")
        expect(messages.at(-1)!.path.map(item => item.path)).toEqual([[], [0]])
      }
      $.selectElement(math)
      editor.features.selection.processSelection()
      expect($.isElementSelection).toBe(false)
      expect($.isTextSelection).toBe(true)
      expect(document.getSelection()!.toString()).toBe("x")
      expect(editor.features.selection.captureSelectedElement).toBeNull()
      editor.features.selection.actions.hoverNode({type: "hoverNode", path: [0, 1]})
      expect(hasPresentationState(math, "element-hovered")).toBe(false)
      document.getSelection()!.setBaseAndExtent(math, 1, math, 0)
      editor.features.selection.processSelection()
      editor.postSelectionPath()
      expect($.anchorOffset).toBe(1)
      expect($.focusOffset).toBe(0)
      expect(messages.at(-1)!.nodeSelected).toBeUndefined()
    }
    finally { window.removeEventListener(selectionChangeEvent, listener) }
  })

  it.each(["", "<mrow></mrow>", "<mrow><mrow></mrow></mrow>"])("does not draw an outer dashed guide for %s", content => {
    const math = load(content)
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-editing")).toBe(true)
    expect(Array.from(editor.appendix.querySelectorAll<HTMLElement>(".◆math-overlay > span"))
      .filter(element => element.style.borderStyle === "dashed")).toHaveLength(0)
    command("exit")
    expect(hasPresentationState(math, "math-editing")).toBe(false)
  })

  it("ignores other pointers and releases a formula text drag when the primary button is gone", () => {
    const math = load("<mi>x</mi>")
    const prose = math.previousSibling!
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 80, 40))
    const point = vi.spyOn($, "pointFromCoords").mockReturnValue({node: prose, offset: 0})
    const down = {bubbles: true, cancelable: true, pointerId: 8, buttons: 1, clientX: 40, clientY: 50}
    const move = {bubbles: true, cancelable: true, pointerId: 8, clientX: 10, clientY: 50}
    try {
      math.dispatchEvent(new PointerEvent("pointerdown", down))
      document.dispatchEvent(new PointerEvent("pointerup", {...move, pointerId: 9}))
      document.dispatchEvent(new PointerEvent("pointermove", {...move, buttons: 1}))
      expect($.focus).toBe(prose)
      point.mockReturnValue({node: prose, offset: 1})
      document.dispatchEvent(new PointerEvent("pointermove", {...move, buttons: 2}))
      document.dispatchEvent(new PointerEvent("pointermove", {...move, buttons: 1}))
      expect($.focusOffset).toBe(0)
    }
    finally { point.mockRestore() }
  })

  it("extends a text drag from an inline formula into surrounding prose", () => {
    const math = load("<mi>x</mi>")
    const prose = math.previousSibling!
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 80, 40))
    const point = vi.spyOn($, "pointFromCoords").mockReturnValue({node: prose, offset: 0})
    try {
      math.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 8, clientX: 40, clientY: 50}))
      document.dispatchEvent(new PointerEvent("pointermove", {buttons: 1, bubbles: true, cancelable: true, pointerId: 8, clientX: 10, clientY: 50}))
      document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 8}))
      expect(math.contains($.anchor)).toBe(true)
      expect($.focus).toBe(prose)
      expect($.focusOffset).toBe(0)
      expect($.isTextSelection).toBe(true)
      expect(editor.features.selection.captureSelectedElement).toBeNull()
    }
    finally { point.mockRestore() }
  })

  it("captures a block formula while preserving its native caret and range", () => {
    const math = load("<mi>abc</mi>")
    math.setAttribute("display", "block")
    const text = math.firstChild!.firstChild!
    $.move(text, 1)
    editor.features.selection.processSelection()
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    expect(hasPresentationState(math, "element-capture-selected")).toBe(true)
    expect(editor.features.selection.selectionCaret?.matches('[part~="selection-caret-capture"]')).toBe(true)
    expect($.anchor).toBe(text)
    expect($.anchorOffset).toBe(1)
    expect(key("q").defaultPrevented).toBe(true)
    expect(math.textContent).toBe("aqbc")
    key("ArrowRight", {shiftKey: true})
    expect(document.getSelection()!.toString()).toBe("b")
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    expect(editor.appendix.querySelector(".◆math-overlay")?.children).toHaveLength(0)
    command("exit")
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(hasPresentationState(math, "element-capture-selected")).toBe(false)
    expect($.isGapSelection).toBe(true)
  })

  it("routes captured block-formula Tab navigation without changing its content or native selection", () => {
    const math = load("<mi>abc</mi>")
    math.setAttribute("display", "block")
    const text = math.firstChild!.firstChild!
    $.move(text, 1)
    editor.features.selection.processSelection()
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    const selection = document.getSelection()!
    const anchor = selection.anchorNode, anchorOffset = selection.anchorOffset
    const focus = selection.focusNode, focusOffset = selection.focusOffset
    const original = clean()
    const post = vi.spyOn(editor, "postHostMessage")
    const tabMessages = () => post.mock.calls.filter(([message]) => (message as {type?: string}).type === mathKeyboardTabEvent)

    for(const backward of [false, true]) {
      const event = key("Tab", {shiftKey: backward})
      expect(event.defaultPrevented).toBe(true)
      expect(tabMessages().at(-1)?.[0]).toEqual({type: mathKeyboardTabEvent, detail: {backward}})
      expect(selection.anchorNode).toBe(anchor)
      expect(selection.anchorOffset).toBe(anchorOffset)
      expect(selection.focusNode).toBe(focus)
      expect(selection.focusOffset).toBe(focusOffset)
      expect(clean()).toBe(original)
    }

    const count = tabMessages().length
    expect(key("Tab", {repeat: true}).defaultPrevented).toBe(true)
    expect(tabMessages()).toHaveLength(count)
    expect(selection.anchorNode).toBe(anchor)
    expect(selection.anchorOffset).toBe(anchorOffset)
    expect(selection.focusNode).toBe(focus)
    expect(selection.focusOffset).toBe(focusOffset)
    expect(clean()).toBe(original)
  })

  it("leaves modified and composing captured-formula Tab native", () => {
    const math = load("<mi>abc</mi>")
    math.setAttribute("display", "block")
    const text = math.firstChild!.firstChild!
    $.move(text, 1)
    editor.features.selection.processSelection()
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    const original = clean()
    const post = vi.spyOn(editor, "postHostMessage")
    const tabMessages = () => post.mock.calls.filter(([message]) => (message as {type?: string}).type === mathKeyboardTabEvent)
    const count = tabMessages().length

    for(const modifiers of [{ctrlKey: true}, {altKey: true}, {metaKey: true}, {isComposing: true}]) {
      const event = key("Tab", modifiers)
      expect(event.defaultPrevented).toBe(false)
      expect(tabMessages()).toHaveLength(count)
      expect(document.getSelection()!.anchorNode).toBe(text)
      expect(document.getSelection()!.anchorOffset).toBe(1)
      expect(clean()).toBe(original)
    }
  })

  it("element-selects a block formula through its breadcrumb path and captures an interior click", () => {
    const math = load("<mi>x</mi>")
    math.setAttribute("display", "block")
    editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 1]})
    editor.features.math.refresh()
    expect($.selectedElement).toBe(math)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(hasPresentationState(math, "element-selected")).toBe(true)
    expect(hasPresentationState(math, "element-capture-selected")).toBe(false)
    expect(hasPresentationState(math, "math-editing")).toBe(false)
    const down = new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 8})
    math.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 8}))
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    math.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true, button: 0}))
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    expect(math.contains($.anchor)).toBe(true)
    expect(command("text:y")).toBe(true)
    expect(math.textContent).toContain("y")
    editor.features.selection.actions.selectNode({type: "selectNode", path: [0, 1]})
    editor.features.math.refresh()
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect($.selectedElement).toBe(math)
  })

  it.each(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"])("leaves a whole block formula selection with %s", arrow => {
    const math = load("<mi>x</mi>")
    math.setAttribute("display", "block")
    editor.features.selection.selectElement(math)
    expect(key(arrow).defaultPrevented).toBe(true)
    expect($.anchor).toBe(math.parentNode)
    expect($.anchorOffset).toBe(arrow === "ArrowLeft" || arrow === "ArrowUp" ? 1 : 2)
    expect($.isEmpty).toBe(true)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
  })

  it.each(["ArrowLeft", "ArrowRight"])("extends a range across a whole block formula with Shift+%s", arrow => {
    const math = load("<mfrac><mi>x</mi><mi>y</mi></mfrac>")
    math.setAttribute("display", "block")
    const text = arrow === "ArrowRight" ? math.previousSibling! : math.nextSibling!
    $.move(text, arrow === "ArrowRight" ? text.textContent!.length : 0)
    expect(key(arrow, {shiftKey: true}).defaultPrevented).toBe(true)
    expect($.focus).toBe(math.parentNode)
    expect($.focusOffset).toBe(arrow === "ArrowRight" ? 2 : 1)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(hasPresentationState(math, "atomic-range-selected")).toBe(true)
  })

  it.each(["", "<mrow></mrow>", "<mstyle><mrow> </mrow></mstyle>"])("shows an appendix placeholder for an empty block formula: %s", html => {
    const math = load(html)
    math.setAttribute("display", "block")
    const original = clean()
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-empty")).toBe(true)
    expect(editor.appendix.querySelector('[part~="math-placeholder"] svg')).not.toBeNull()
    expect(clean()).toBe(original)
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆math-empty")
    math.replaceChildren(document.createElementNS(MATH_NAMESPACE, "mi"))
    math.firstElementChild!.textContent = "x"
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-empty")).toBe(false)
    expect(editor.appendix.querySelector('[part~="math-placeholder"]')).toBeNull()
    math.replaceChildren()
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-empty")).toBe(true)
    editor.features.math.disable()
    expect(hasPresentationState(math, "math-empty")).toBe(false)
    expect(editor.appendix.querySelector('[part~="math-placeholder"]')).toBeNull()
  })

  it("cleans up placeholders after remote removal and excludes widget-owned formulas", () => {
    const math = load()
    math.setAttribute("display", "block")
    editor.features.math.refresh()
    math.remove()
    const widget = document.createElement("opaque-widget")
    widget.append(math)
    document.body.append(widget)
    editor.features.math.refresh()
    expect(hasPresentationState(math, "math-empty")).toBe(false)
    expect(editor.appendix.querySelector('[part~="math-placeholder"]')).toBeNull()
  })

  it("uses measured placeholder geometry for transformed formulas", () => {
    const math = load()
    math.setAttribute("display", "block")
    vi.spyOn(editor.features.transformation, "boxTransformed").mockReturnValue(true)
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 200, 24))
    editor.features.math.refresh()
    const placeholder = editor.appendix.querySelector<HTMLElement>('[part~="math-placeholder"]')!
    expect([placeholder.style.left, placeholder.style.top, placeholder.style.width, placeholder.style.height])
      .toEqual(["20px", "30px", "200px", "24px"])
    expect(math.className).not.toContain("◆anchor-target-")
  })

  it("shows the empty block symbol outside editing and hides it during capture", () => {
    const math = load()
    math.setAttribute("display", "block")
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 200, 24))
    editor.features.selection.selectElement(math)
    editor.features.math.refresh()
    const placeholder = editor.appendix.querySelector<HTMLDivElement>('[part~="math-placeholder"]')!
    expect(placeholder.hidden).toBe(false)
    expect(placeholder.style.display).toBe("")
    expect(placeholder.style.left).toBe("")
    expect(placeholder.style.top).toBe("")
    expect(hasAnchorTarget(math)).toBe(true)
    $.move(math.firstChild!, 0)
    editor.features.selection.processSelection()
    editor.features.math.refresh()
    expect(placeholder.hidden).toBe(true)
    expect(placeholder.style.display).toBe("none")
    expect(placeholder.style.getPropertyPriority("display")).toBe("important")
    expect(placeholder.style.height).toBe("")
    editor.features.selection.selectElement(math)
    editor.features.math.refresh()
    expect(placeholder.hidden).toBe(false)
  })

  it("uses capture presentation for a whole block formula and releases it on disable", () => {
    const math = load("<mi>x</mi>")
    math.setAttribute("display", "block")
    editor.features.selection.captureElement(math)
    expect(editor.features.selection.captureSelectedElement).toBe(math)
    expect($.selectedElement).toBe(math)
    editor.features.math.disable()
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(hasPresentationState(math, "element-capture-selected")).toBe(false)
  })

  it("releases capture from another interactive element when clicking an inline formula", () => {
    const math = load("<mi>x</mi>")
    const button = document.createElement("button")
    button.textContent = "Button"
    document.body.append(button)
    editor.features.selection.captureElement(button)
    expect(editor.features.selection.captureSelectedElement).toBe(button)
    math.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, cancelable: true, button: 0, pointerId: 8}))
    document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, pointerId: 8}))
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(editor.features.math.activeMath).toBe(math)
    expect(hasPresentationState(button, "element-capture-selected")).toBe(false)
    expect(key("q").defaultPrevented).toBe(true)
    expect(math.textContent).toContain("q")
  })

  it.each(["inline", "block"])("never uses gaps within a %s formula, including empty arguments", display => {
    const math = load("<mrow><mfrac><mrow></mrow><msqrt><mi>x</mi></msqrt></mfrac></mrow>")
    math.setAttribute("display", display)
    for(const element of [math, ...Array.from(math.querySelectorAll("*"))]) {
      for(let offset = 0; offset <= element.childNodes.length; offset++) {
        $.move(element, offset)
        editor.features.selection.processSelection()
        expect($.isGapSelection).toBe(false)
        expect($.isTextSelection).toBe(true)
        expect(editor.features.selection.captureSelectedElement).toBe(display === "block" ? math : null)
        expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
      }
    }
  })

  it.each(["p", "blockquote", "td", "body"].flatMap(tag =>
    ["inline", "block"].flatMap(display =>
      ["only", "first", "last", "middle", "adjacent", "whitespace"].map(surroundings => ({tag, display, surroundings}))
    )
  ))("keeps $display math boundaries in $tag with $surroundings surroundings", ({tag, display, surroundings}) => {
    const math = load("<mi>x</mi>")
    math.setAttribute("display", display)
    const parent = tag === "body" ? document.body : document.createElement(tag)
    const nodes: Node[] = [math]
    if(["last", "middle"].includes(surroundings)) nodes.unshift(document.createTextNode("before"))
    if(["first", "middle"].includes(surroundings)) nodes.push(document.createTextNode("after"))
    if(surroundings === "adjacent") nodes.push(math.cloneNode(true))
    if(surroundings === "whitespace") nodes.push(document.createTextNode("  "))
    parent.replaceChildren(...nodes)
    if(tag !== "body") {
      if(tag === "td") {
        document.body.innerHTML = "<table><tbody><tr></tr></tbody></table>"
        document.querySelector("tr")!.append(parent)
      }
      else document.body.replaceChildren(parent)
    }
    const index = Array.from(parent.childNodes).indexOf(math)
    for(const offset of [index, index + 1]) {
      $.move(parent, offset)
      editor.features.selection.processSelection()
      expect($.anchor).toBe(parent)
      expect($.anchorOffset).toBe(offset)
      expect($.isGapSelection).toBe(display === "block")
      expect($.isTextSelection).toBe(display === "inline")
      expect(editor.features.selection.captureSelectedElement).toBeNull()
      expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(display === "block")
    }
  })

  it.each(["inline", "block"])("stops before and after a %s formula when approaching with arrows", display => {
    const math = load("<mi>x</mi>")
    math.setAttribute("display", display)
    const parent = math.parentNode!
    if(display === "block") {
      for(const [from, approach, leave, offset] of [
        [parent.firstChild!, "ArrowRight", "ArrowLeft", 1],
        [parent.lastChild!, "ArrowLeft", "ArrowRight", 2],
      ] as const) {
        $.move(from, approach === "ArrowRight" ? from.textContent!.length : 0)
        expect(key(approach).defaultPrevented).toBe(true)
        expect($.selectedElement).toBe(math)
        expect(editor.features.selection.captureSelectedElement).toBeNull()
        expect(key(leave).defaultPrevented).toBe(true)
        expect($.anchor).toBe(parent)
        expect($.anchorOffset).toBe(offset)
      }
      return
    }
    $.move(parent.firstChild!, parent.firstChild!.textContent!.length)
    expect(key("ArrowRight").defaultPrevented).toBe(true)
    expect($.anchor).toBe(display === "block" ? parent : math)
    expect($.anchorOffset).toBe(display === "block" ? 1 : 0)
    if(display === "block") key("ArrowRight")
    expect(editor.features.selection.captureSelectedElement).toBe(display === "block" ? math : null)
    key("ArrowLeft")
    expect($.anchor).toBe(display === "block" ? parent : parent.firstChild)
    expect($.anchorOffset).toBe(display === "block" ? 1 : parent.firstChild!.textContent!.length)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    $.move(parent.lastChild!, 0)
    key("ArrowLeft")
    expect($.anchor).toBe(display === "block" ? parent : math.firstChild!.firstChild)
    expect($.anchorOffset).toBe(display === "block" ? 2 : 1)
    if(display === "block") key("ArrowLeft")
    expect(editor.features.selection.captureSelectedElement).toBe(display === "block" ? math : null)
    command("exit")
    expect($.anchor).toBe(display === "block" ? parent : parent.lastChild)
    expect($.anchorOffset).toBe(display === "block" ? 2 : 0)
  })

  it("resolves padded formula edges outside, leaving argument interiors editable", () => {
    const math = load("<mi>x</mi>")
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 80, 40))
    const parent = math.parentNode!
    expect(mathBoundaryPoint(math, 21, 50)).toEqual({node: math.previousSibling, offset: 7})
    expect(mathBoundaryPoint(math, 99, 50)).toEqual({node: math.nextSibling, offset: 0})
    expect(mathBoundaryPoint(math, 50, 50)).toBeNull()
    // Vertical blank space wins even when x is inside or before the formula.
    expect(mathBoundaryPoint(math, 50, 90)).toEqual({node: math.nextSibling, offset: 0})
    expect(mathBoundaryPoint(math, 0, 90)).toEqual({node: math.nextSibling, offset: 0})
    expect(mathBoundaryPoint(math, 50, 10)).toEqual({node: math.previousSibling, offset: 7})
    math.setAttribute("display", "block")
    expect(mathBoundaryPoint(math, 50, 31)).toEqual({node: parent, offset: 1})
    expect(mathBoundaryPoint(math, 50, 69)).toEqual({node: parent, offset: 2})
    expect(mathBoundaryPoint(math, 50, 50)).toBeNull()
    math.remove()
    expect(mathBoundaryPoint(math, 50, 31)).toBeNull()
  })

  it("places a click below a trailing formula in the gap after its paragraph", () => {
    const math = load("<mfrac><mi>x</mi><mi>y</mi></mfrac>")
    math.nextSibling!.remove()
    const parent = math.parentNode!
    const html = parent.cloneNode(true)
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 80, 40))
    vi.spyOn(math.parentElement!, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 200, 60))
    const original = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({offsetNode: math.querySelectorAll("mi")[1].firstChild, offset: 1})})
    try {
      const down = new MouseEvent("pointerdown", {bubbles: true, cancelable: true, clientX: 50, clientY: 100})
      document.body.dispatchEvent(down)
      expect(down.defaultPrevented).toBe(true)
      document.body.dispatchEvent(new MouseEvent("pointerup", {bubbles: true, clientX: 50, clientY: 100}))
      expect($.anchor).toBe(document.body)
      expect($.anchorOffset).toBe(1)
      expect($.isEmpty).toBe(true)
      expect($.isGapSelection).toBe(true)
      expect(parent.textContent).toBe(html.textContent)
      expect(math.querySelectorAll("mi")).toHaveLength(2)
    }
    finally {
      if(original) Object.defineProperty(document, "caretPositionFromPoint", original)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      vi.restoreAllMocks()
    }
  })

  it.each(["parent", "empty text", "token", "marked token"])("selects paragraph gaps on every click with native %s hit testing", hit => {
    const math = load("<mi>x</mi>")
    const parent = math.parentElement!
    const text = math.nextSibling as Text
    text.data = ""
    const token = math.firstChild!.firstChild!
    if(hit === "marked token") {
      const mark = document.createElement("em")
      math.replaceWith(mark)
      mark.append(math, text)
    }
    const original = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: () => ({
      offsetNode: hit === "parent" ? parent : hit === "empty text" ? text : token,
      offset: hit === "parent" ? 2 : hit === "empty text" ? 0 : 1,
    })})
    vi.spyOn(math, "getBoundingClientRect").mockReturnValue(new DOMRect(20, 30, 80, 40))
    vi.spyOn(parent, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 20, 200, 60))
    try {
      for(const [y, offset] of [[10, 0], [100, 1]]) for(const detail of [1, 2, 3, 1]) {
        $.move(token, 1)
        const options = {bubbles: true, cancelable: true, clientX: 140, clientY: y, detail}
        const down = new MouseEvent("pointerdown", options)
        parent.dispatchEvent(down)
        expect(down.defaultPrevented).toBe(true)
        expect($.anchor).toBe(document.body)
        expect($.anchorOffset).toBe(offset)
        const mouse = new MouseEvent("mousedown", options)
        parent.dispatchEvent(mouse)
        expect(mouse.defaultPrevented).toBe(true)
        parent.dispatchEvent(new MouseEvent("pointerup", options))
        parent.dispatchEvent(new MouseEvent("click", options))
        expect($.anchor).toBe(document.body)
        expect($.anchorOffset).toBe(offset)
        expect($.isEmpty).toBe(true)
        expect($.isGapSelection).toBe(true)
        expect(editor.features.math.activeMath).toBeNull()
      }
    }
    finally {
      if(original) Object.defineProperty(document, "caretPositionFromPoint", original)
      else Reflect.deleteProperty(document, "caretPositionFromPoint")
      vi.restoreAllMocks()
    }
  })

  it.each(["only", "last", "marked"])("types prose after a %s formula inserted at the end of text", placement => {
    document.body.innerHTML = placement === "marked" ? "<p><em>Before</em></p>" : "<p></p>"
    const parent = document.querySelector(placement === "marked" ? "em" : "p")!
    parent.textContent = placement === "only" ? "" : "Before"
    if(!parent.firstChild) parent.append(document.createTextNode(""))
    $.move(parent.firstChild!, parent.textContent.length)
    editor.features.math.insert()
    command("text:x")
    const math = parent.querySelector("math")!
    expect(math.nextSibling).toBeInstanceOf(Text)
    expect(math.nextSibling!.textContent).toBe("")
    key("ArrowRight")
    const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "prose"})
    document.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expect(math.textContent).toBe("x")
    expect(math.nextSibling!.textContent).toBe("prose")
    expect($.anchor?.parentNode).toBe(parent)
  })

  it.each([0, 1])("inserts prose at inline boundary %s without editing the formula", offset => {
    const math = load("<mi>x</mi>")
    const parent = math.parentNode!
    parent.replaceChildren(math)
    $.move(parent, offset)
    editor.features.selection.processSelection()
    const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "prose"})
    document.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expect(math.textContent).toBe("x")
    expect((offset ? math.nextSibling : math.previousSibling)?.textContent).toBe("prose")
    expect($.anchor?.parentNode).toBe(parent)
    expect(editor.features.selection.captureSelectedElement).toBeNull()
  })

  it.each(mathStructureOptions)("inserts a new formula containing $title with an editable first argument", option => {
    document.body.innerHTML = "<p>beforeafter</p>"
    $.move(document.querySelector("p")!.firstChild!, 6)
    const structure = option.command.slice("structure:".length)
    expect(editor.features.math.actions.insertMath({type: "insertMath", structure})).toBe(true)
    const math = document.querySelector("math")!
    const expectedTags: Record<string, string> = {
      frac: "mfrac", square: "msup", sup: "msup", sub: "msub", sqrt: "msqrt", root: "mroot",
      abs: "mo", paren: "mo", binom: "mfrac", matrix: "mtable", sum: "munderover", prod: "munderover",
      int: "msubsup", bigcup: "munderover", bigcap: "munderover",
    }
    expect(math.querySelector(expectedTags[structure])).not.toBeNull()
    expect(document.querySelectorAll("math")).toHaveLength(1)
    expect(math.contains(document.getSelection()!.anchorNode)).toBe(true)
    expect(document.getSelection()!.anchorNode?.textContent).toBe("")
    for(const element of Array.from(math.querySelectorAll("*"))) {
      expect(element.namespaceURI).toBe(MATH_NAMESPACE)
      if(mathArity[element.localName]) expect(element.children).toHaveLength(mathArity[element.localName])
    }
    expect(command("text:x")).toBe(true)
    expect(math.querySelector("mi")?.textContent).toBe("x")
    expect(document.querySelector("p")!.firstChild!.textContent).toBe("before")
    expect(document.querySelector("p")!.lastChild!.textContent).toBe("after")
  })

  it.each(["root"])("inserts %s with an editable index first", structure => {
    const math = load("")
    expect(command(`structure:${structure}`)).toBe(true)
    const root = math.querySelector("mroot")!
    const [base, index] = Array.from(root.children)
    expect(command("text:3")).toBe(true)
    expect(index.textContent).toBe("3")
    $.move(base, 0)
    expect(command("text:x")).toBe(true)
    expect(base.textContent).toBe("x")
    $.move(index.firstChild!.firstChild!, 1)
    expect(command("delete:backward")).toBe(true)
    expect(clean()).toContain("<mroot><mrow><mi>x</mi></mrow><mrow></mrow></mroot>")
    $.move(index, 0)
    expect(command("text:3")).toBe(true)
    expect(index.textContent).toBe("3")
    expect(command("delete:backward")).toBe(true)
    expect(index.childNodes).toHaveLength(0)
    expect(root.firstElementChild).toBe(base)
    expect(clean()).not.toContain("◆")
  })

  it("rejects unknown insertion structures before changing the document", () => {
    document.body.innerHTML = "<p>unchanged</p>"
    $.move(document.querySelector("p")!.firstChild!, 3)
    expect(editor.features.math.actions.insertMath({type: "insertMath", structure: "unknown"})).toBe(false)
    expect(clean()).toBe("<p>unchanged</p>")
  })

  it.each(mathStructureOptions)("creates a detached $title for graphic drops without changing the selection", option => {
    const text = document.querySelector("p")!.firstChild ?? document.querySelector("p")!
    $.move(text, 0)
    const selection = document.getSelection()!
    const before = clean(), anchor = selection.anchorNode, offset = selection.anchorOffset
    const math = editor.features.math.create(option.command.slice("structure:".length))!
    expect(math.isConnected).toBe(false)
    expect(math.namespaceURI).toBe("http://www.w3.org/1998/Math/MathML")
    expect(math.firstElementChild!.childElementCount).toBeGreaterThan(0)
    expect(selection.anchorNode).toBe(anchor)
    expect(selection.anchorOffset).toBe(offset)
    expect(clean()).toBe(before)
  })

  it("undoes a prefilled formula insertion as one operation", () => {
    document.body.innerHTML = "<p>beforeafter</p>"
    $.move(document.querySelector("p")!.firstChild!, 6)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    editor.features.math.actions.insertMath({type: "insertMath", structure: "frac"})
    editor.doc.syncFromDOM()
    const inserted = clean()
    editor.doc.undo()
    expect(clean()).toBe("<p>beforeafter</p>")
    editor.doc.redo()
    expect(clean()).toBe(inserted)
  })

  it.each(["element", "capture"] as const)("replaces a %s-selected element with an editable block formula", selection => {
    for(const tag of ["p", "img", "opaque-widget"]) {
      const html = tag === "img" ? '<img src="original.png">' : `<${tag}>original</${tag}>`
      document.body.innerHTML = `<blockquote><p>before</p><!--keep-->${html}<p>after</p></blockquote>`
      const quote = document.querySelector("blockquote")!
      const target = quote.children[1]
      const before = quote.firstChild, comment = before!.nextSibling, after = quote.lastChild
      if(selection === "capture") editor.features.selection.captureElement(target)
      else editor.features.selection.selectElement(target)
      expect(editor.features.math.actions.insertMath({type: "insertMath"})).toBe(true)
      const math = quote.children[1]
      expect(math.localName).toBe("math")
      expect(math.namespaceURI).toBe(MATH_NAMESPACE)
      expect(math.getAttribute("display")).toBe("block")
      expect(target.isConnected).toBe(false)
      expect(quote.firstChild).toBe(before)
      expect(before!.nextSibling).toBe(comment)
      expect(quote.lastChild).toBe(after)
      expect(target.className).not.toContain("◆")
      expect(editor.features.selection.captureSelectedElement).toBe(math)
      expect(command("text:x")).toBe(true)
      expect(math.textContent).toBe("x")
      editor.doc.syncFromDOM()
      expect(clean()).not.toContain("◆")
      expect(editor.doc.body.toString()).not.toContain("◆")
    }
  })

  it("uses capture ownership even when the native caret is in unrelated prose", () => {
    document.body.innerHTML = "<p>unchanged</p>"
    const existing = document.querySelector("p")!
    const widget = document.createElement("opaque-widget")
    document.body.append(widget)
    $.move(existing.firstChild!, 1)
    editor.features.selection.captureElement(widget, {preserveNativeSelection: true})
    expect(editor.features.math.insert()).toBe(true)
    expect(existing.textContent).toBe("unchanged")
    expect(document.body.lastElementChild?.matches('math[display="block"]')).toBe(true)
    expect(widget.isConnected).toBe(false)
  })

  it("fails safely if the selected element is replaced during focus", () => {
    document.body.innerHTML = "<p>original</p>"
    const target = document.querySelector("p")!
    editor.features.selection.selectElement(target)
    vi.spyOn(document.body, "focus").mockImplementation(() => target.replaceWith(document.createElement("hr")))
    expect(editor.features.math.insert()).toBe(false)
    expect(clean()).toBe("<hr>")
  })

  it.each(mathStructureOptions)("replaces a selected element with $title and places the caret in its first argument", option => {
    document.body.innerHTML = "<opaque-widget>fallback</opaque-widget>"
    editor.features.selection.selectElement(document.querySelector("opaque-widget")!)
    expect(editor.features.math.actions.insertMath({type: "insertMath", structure: option.command.slice("structure:".length)})).toBe(true)
    const math = document.querySelector("math")!
    expect(math.contains(document.getSelection()!.anchorNode)).toBe(true)
    expect(document.getSelection()!.anchorNode?.textContent).toBe("")
    expect(command("text:x")).toBe(true)
    expect(math.querySelector("mi")?.textContent).toBe("x")
  })

  it.each(["element", "capture"] as const)("undoes and redoes a prefilled formula replacing a %s selection", selection => {
    document.body.innerHTML = "<p>before</p><opaque-widget>fallback</opaque-widget><p>after</p>"
    const original = clean()
    const target = document.querySelector("opaque-widget")!
    if(selection === "capture") editor.features.selection.captureElement(target)
    else editor.features.selection.selectElement(target)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    expect(editor.features.math.actions.insertMath({type: "insertMath", structure: "frac"})).toBe(true)
    expect(document.querySelector('math[display="block"] mfrac')).not.toBeNull()
    expect(document.getSelection()!.anchorNode?.textContent).toBe("")
    editor.doc.syncFromDOM()
    const inserted = clean()
    editor.doc.undo()
    expect(clean()).toBe(original)
    editor.doc.redo()
    expect(clean()).toBe(inserted)
  })

  it("inserts inline MathML at a text caret and exposes formula state", () => {
    document.body.innerHTML = "<p>beforeafter</p>"
    $.move(document.querySelector("p")!.firstChild!, 6)
    expect(editor.features.math.insert()).toBe(true)
    const math = document.querySelector("math")!
    expect(math.namespaceURI).toBe(MATH_NAMESPACE)
    expect(math.parentElement?.localName).toBe("p")
    expect(editor.features.math.getState()).toEqual({active: true, display: "inline"})
    expect(command("text:x")).toBe(true)
    expect(clean()).toBe("<p>before<math><mrow><mi>x</mi></mrow></math>after</p>")
    expect(editor.schema.isContentValid(document.querySelector("p")!)).toBe(true)
  })

  it.each(["ltr", "rtl"])("inserts separate identifiers at token boundaries in %s formulas", direction => {
    for(const offset of [0, 1]) {
      const math = load('<mrow><mi id="operand">g</mi><!-- keep --><mi>z</mi></mrow>')
      math.setAttribute("dir", direction)
      const operand = math.querySelector("#operand")!
      $.move(operand.firstChild!, offset)
      editor.features.math.refresh()
      expect(editor.appendix.querySelector('[part="math-caret"]')).not.toBeNull()
      expect(command("text:xy")).toBe(true)
      expect(Array.from(math.querySelectorAll("mi"), token => token.textContent)).toEqual(offset ? ["g", "x", "y", "z"] : ["x", "y", "g", "z"])
      expect(math.querySelector("#operand")).toBe(operand)
      expect(operand.textContent).toBe("g")
      expect(clean()).toContain("<!-- keep -->")
      expect(clean()).not.toContain("◆")
      expect(clean()).not.toContain("math-caret")
    }
    editor.features.math.disable()
    expect(editor.appendix.querySelector('[part="math-caret"]')).toBeNull()
  })

  it("types tokens and transforms the operand into a fraction without rebuilding it", () => {
    const math = load('<mi id="operand" mathvariant="bold">x</mi><!-- keep --><mo>+</mo><mi>y</mi>')
    const operand = math.firstElementChild!
    $.move(operand.firstChild!, 1)
    expect(command("structure:frac")).toBe(true)
    expect(math.querySelector("mfrac")?.firstElementChild?.firstElementChild).toBe(operand)
    command("text:12")
    expect(math.querySelector("mfrac > mrow:last-child")?.textContent).toBe("12")
    expect(clean()).toContain('<!-- keep --><mo>+</mo><mi>y</mi>')
    expect(math.querySelector("#operand")?.getAttribute("mathvariant")).toBe("bold")
  })

  it("keeps fixed-arity slots valid when inserting beside an unwrapped argument", () => {
    const math = load('<mfrac><mi>x</mi><mn>2</mn></mfrac>')
    $.move(math.querySelector("mi")!.firstChild!, 1)
    command("text:+y")
    expect(math.firstElementChild?.children).toHaveLength(2)
    expect(clean()).toContain("<mfrac><mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow><mn>2</mn></mfrac>")
  })

  it("wraps selected sibling expressions, including comments, by moving their nodes", () => {
    const math = load('<mi>x</mi><!-- keep --><mo>+</mo><mi>y</mi><mo>=</mo><mn>2</mn>')
    const nodes = Array.from(math.childNodes).slice(0, 4)
    document.getSelection()!.setBaseAndExtent(math, 0, math, 4)
    expect(command("structure:sqrt")).toBe(true)
    expect(Array.from(math.querySelector("msqrt > mrow")!.childNodes)).toEqual(nodes)
    expect(math.querySelector("msqrt")?.nextElementSibling?.textContent).toBe("=")
  })

  it.each(mathToolGroups.flatMap(group => group.options))("executes toolbox option $title ($command) as MathML", option => {
    const math = load("")
    expect(command(option.command)).toBe(true)
    for(const element of Array.from(math.querySelectorAll("*"))) {
      expect(element.namespaceURI).toBe(MATH_NAMESPACE)
      if(mathArity[element.localName]) expect(element.children).toHaveLength(mathArity[element.localName])
    }
  })

  it("handles physical keyboard shortcuts before generic document manipulation", () => {
    const math = load("")
    expect(key("x").defaultPrevented).toBe(true)
    key("^")
    key("2")
    expect(math.querySelector("msup")?.textContent).toBe("x2")
    key("Enter")
    expect(editor.features.math.getState()).toBeUndefined()
    expect(document.querySelectorAll("p")).toHaveLength(1)
    expect(document.querySelector("p")?.lastChild?.textContent).toBe(" after")
  })

  it.each(["^", "_"].flatMap(shortcut => ["keydown", "beforeinput"].flatMap(input =>
    ["mi", "mn", "mo"].map(token => ({shortcut, input, token})))))("uses the preceding $token as the base when typing $shortcut via $input", ({shortcut, input, token}) => {
    const math = load(`<${token} id="base">${token === "mi" ? "x" : token === "mn" ? "12" : "∑"}</${token}><mi>z</mi>`)
    const base = math.firstElementChild!
    $.move(base.firstChild!, base.textContent!.length)
    if(input === "keydown") key(shortcut)
    else document.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: shortcut}))
    const script = math.querySelector(shortcut === "^" ? "msup" : "msub")!
    expect(script.firstElementChild!.firstElementChild).toBe(base)
    expect(document.getSelection()!.focusNode).toBe(script.lastElementChild)
    expect(math.lastElementChild!.textContent).toBe("z")
    key("2")
    expect(script.lastElementChild!.textContent).toBe("2")
    expect(base.id).toBe("base")
  })

  it.each(["^", "_"])("keeps an empty base when typing %s without a preceding symbol", shortcut => {
    const math = load("<mi>x</mi>")
    $.move(math.firstElementChild!.firstChild!, 0)
    key(shortcut)
    const script = math.firstElementChild!
    expect(script.localName).toBe(shortcut === "^" ? "msup" : "msub")
    expect(script.textContent).toBe("")
    expect(document.getSelection()!.focusNode).toBe(script.firstElementChild)
    expect(math.lastElementChild!.textContent).toBe("x")
  })

  it.each(["Backquote", "IntlBackslash"])("handles the German circumflex dead key at %s without losing the exponent", code => {
    for(const isComposing of [false, true]) for(const character of ["a", "2", "â"]) {
      const math = load("<mi>x</mi>")
      $.move(math.firstElementChild!.firstChild!, 1)
      expect(key("Dead", {code, isComposing}).defaultPrevented).toBe(true)
      const script = math.querySelector("msup")!
      expect(script.firstElementChild!.textContent).toBe("x")
      expect(document.getSelection()!.focusNode).toBe(script.lastElementChild)
      // Some layouts deliver the continuation as a keydown followed by text,
      // with the circumflex and digit arriving in separate input events.
      expect(key(character, {isComposing}).defaultPrevented).toBe(false)
      expect(script.lastElementChild!.textContent).toBe("")
      for(const data of character === "2" ? ["^", character] : [character]) {
        const event = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data})
        document.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      }
      expect(script.lastElementChild!.textContent).toBe(character === "â" ? "a" : character)
      key("b")
      expect(script.lastElementChild!.textContent).toBe(character === "2" ? "2b" : "ab")
    }
  })

  it("accepts a dead-key continuation delivered as composition input", () => {
    const math = load("<mi>x</mi>")
    $.move(math.firstElementChild!.firstChild!, 1)
    key("Dead", {code: "Backquote", isComposing: true})
    for(const data of ["^", "â"]) document.dispatchEvent(new InputEvent("beforeinput", {
      bubbles: true, cancelable: true, inputType: "insertCompositionText", isComposing: true, data,
    }))
    expect(math.querySelector("msup")!.lastElementChild!.textContent).toBe("a")
    expect(math.querySelectorAll("msup")).toHaveLength(1)
  })

  it.each(["^2", "â"])("isolates Chrome's non-cancelable dead-key composition %s from authored MathML", data => {
    const math = load("<mi>x</mi><mi>a</mi>")
    $.move(math.lastElementChild!.firstChild!, 1)
    key("Dead", {code: "IntlBackslash", keyCode: 229})
    const script = math.querySelector("msup")!
    document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true, data: ""}))
    const input = editor.appendix.querySelector<HTMLTextAreaElement>('textarea[aria-label="Formula exponent input"]')!
    expect(input).not.toBeNull()
    expect(input.getRootNode()).toBe(editor.appendix)
    for(const value of ["^", data]) {
      input.dispatchEvent(new CompositionEvent("compositionupdate", {bubbles: true, data: value}))
      input.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: false, inputType: "insertCompositionText", isComposing: true, data: value}))
      input.value = value // The native edit that cannot be prevented.
      input.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertCompositionText", isComposing: true, data: value}))
      expect(script.firstElementChild!.textContent).toBe("a")
      expect(script.lastElementChild!.childNodes).toHaveLength(0)
      expect(clean()).not.toContain("textarea")
    }
    input.dispatchEvent(Object.assign(new Event("compositionend", {bubbles: true}), {data}))
    expect(input.isConnected).toBe(false)
    expect(script.lastElementChild!.textContent).toBe(data === "^2" ? "2" : "a")
    expect(script.lastElementChild!.firstElementChild!.localName).toBe(data === "^2" ? "mn" : "mi")
    expect(script.lastElementChild!.contains(document.getSelection()!.focusNode)).toBe(true)
  })

  it("keeps the input focused through dead-key release and commits ordinary input once", () => {
    const math = load("<mi>x</mi>")
    $.move(math.firstElementChild!.firstChild!, 1)
    key("Dead", {code: "IntlBackslash", keyCode: 229})
    document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}))
    const input = editor.appendix.querySelector<HTMLTextAreaElement>("textarea")!
    input.value = "^"
    document.getSelection()!.setBaseAndExtent(input, 0, input, 0)
    editor.features.selection.processSelection()
    expect(document.getSelection()!.focusNode).toBe(input)
    editor.features.math.refresh()
    const slot = math.querySelector("msup")!.lastElementChild!
    expect(hasPresentationState(slot, "math-slot")).toBe(true)
    input.dispatchEvent(new KeyboardEvent("keyup", {key: "Dead", code: "IntlBackslash", isComposing: true, bubbles: true}))
    expect(editor.appendix.activeElement).toBe(input)
    expect(slot.textContent).toBe("")
    for(const data of ["^", "2"]) {
      input.value = data === "^" ? "^" : "^2"
      input.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertText", data}))
    }
    expect(input.isConnected).toBe(false)
    expect(slot.textContent).toBe("2")
    expect(slot.contains(document.getSelection()!.focusNode)).toBe(true)
    key("2")
    expect(slot.textContent).toBe("22")
  })

  it("leaves composition confirmation to the browser and handles ordinary formula navigation", () => {
    const math = load("<mi>x</mi>")
    $.move(math.firstElementChild!.firstChild!, 1)
    key("Dead", {code: "IntlBackslash"})
    document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}))
    const input = editor.appendix.querySelector<HTMLTextAreaElement>("textarea")!
    for(const extra of [{isComposing: true}, {keyCode: 229}]) {
      const confirm = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true, ...extra})
      input.dispatchEvent(confirm)
      expect(confirm.defaultPrevented).toBe(false)
      expect(editor.appendix.activeElement).toBe(input)
    }
    const exit = new KeyboardEvent("keydown", {key: "Escape", bubbles: true, cancelable: true})
    input.dispatchEvent(exit)
    expect(exit.defaultPrevented).toBe(true)
    expect(input.isConnected).toBe(false)
    expect(editor.features.math.activeMath).toBeNull()
  })

  it("clears the hidden input and caret presentation when clicking away during composition", () => {
    const math = load("<mi>x</mi>")
    $.move(math.firstElementChild!.firstChild!, 1)
    key("Dead", {code: "IntlBackslash"})
    document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}))
    const input = editor.appendix.querySelector("textarea")!
    const prose = document.createElement("p")
    prose.textContent = "outside"
    document.body.append(prose)
    editor.features.math.captureListeners.pointerdown!(new PointerEvent("pointerdown", {bubbles: true}))
    $.move(prose.firstChild!, 1)
    editor.features.math.refresh()
    expect(input.isConnected).toBe(false)
    expect(editor.features.math.isComposingPower).toBe(false)
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
    expect((presentationStateElements(math, "math-slot")[0] ?? null)).toBeNull()
    expect(hasPresentationState(math, "math-structural-caret")).toBe(false)
    input.dispatchEvent(Object.assign(new Event("compositionend", {bubbles: true}), {data: "^2"}))
    expect(document.getSelection()!.focusNode).toBe(prose.firstChild)
    expect(math.textContent).toBe("x")
  })

  it("cancels the dead-key composition target when the exponent is replaced", () => {
    const math = load("<mi>x</mi>")
    $.move(math.firstElementChild!.firstChild!, 1)
    key("Dead", {code: "IntlBackslash"})
    document.body.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}))
    const input = editor.appendix.querySelector("textarea")!
    math.querySelector("msup")!.lastElementChild!.replaceWith(document.createElementNS(MATH_NAMESPACE, "mrow"))
    input.dispatchEvent(Object.assign(new Event("compositionend", {bubbles: true}), {data: "^2"}))
    expect(math.textContent).toBe("x")
    expect(input.isConnected).toBe(false)
  })

  it("does not treat unrelated composition or a moved selection as a power continuation", () => {
    const math = load("<mi>x</mi><mi>y</mi>")
    $.move(math.firstElementChild!.firstChild!, 1)
    expect(key("Dead", {code: "Quote", isComposing: true}).defaultPrevented).toBe(false)
    expect(math.querySelector("msup")).toBeNull()
    key("Dead", {code: "Backquote", isComposing: true})
    $.move(math.lastElementChild!.firstChild!, 1)
    expect(key("a", {isComposing: true}).defaultPrevented).toBe(false)
    expect(math.textContent).toBe("xy")
  })

  it("completes backslash commands without putting command UI in the authored DOM", () => {
    const math = load("")
    for(const character of "\\sqrt") key(character)
    expect(math.textContent).toBe("")
    expect(editor.appendix.querySelector('[aria-label="Formula completions"]')?.textContent).toContain("sqrt")
    key(" ")
    expect(math.querySelector("msqrt")).not.toBeNull()
    expect(clean()).not.toContain("Space to insert")
  })

  it("moves vertically between fraction arguments and extends a text selection", () => {
    const math = load('<mfrac><mi>abc</mi><mn>12</mn></mfrac>')
    $.move(math.querySelector("mi")!.firstChild!, 1)
    command("move:down")
    expect(math.querySelector("mn")?.contains(document.getSelection()!.focusNode)).toBe(true)
    $.move(math.querySelector("mi")!.firstChild!, 1)
    key("ArrowRight", {shiftKey: true})
    expect(document.getSelection()!.toString()).toBe("b")
    key("Delete")
    expect(math.querySelector("mi")?.textContent).toBe("ac")
  })

  it("leaves selections crossing formula arguments unchanged", () => {
    const math = load('<mfrac><mi>abc</mi><mn>12</mn></mfrac>')
    document.getSelection()!.setBaseAndExtent(math.querySelector("mi")!.firstChild!, 1, math.querySelector("mn")!.firstChild!, 1)
    const html = clean()
    expect(command("structure:frac")).toBe(false)
    expect(command("text:q")).toBe(false)
    expect(command("delete:backward")).toBe(false)
    expect(clean()).toBe(html)
  })

  it.each(["msup", "msub"])("unwraps %s on Backspace in its empty script", tag => {
    for(const empty of ["<mrow></mrow>", "<mrow><mrow></mrow></mrow>", "<mi></mi>"]) {
      const math = load(`<${tag}><mrow id="base"><mi>x</mi><!--keep--></mrow>${empty}</${tag}><mi>z</mi>`)
      const base = math.querySelector("#base")!
      const slot = math.firstElementChild!.lastElementChild!
      $.move(slot.firstElementChild ?? slot, 0)
      expect(key("Backspace").defaultPrevented).toBe(true)
      expect(math.querySelector(tag)).toBeNull()
      expect(math.firstElementChild).toBe(base)
      expect(base.innerHTML).toBe("<mi>x</mi><!--keep-->")
      expect(document.getSelection()!.focusNode).toBe(math)
      expect(document.getSelection()!.focusOffset).toBe(1)
      key("y")
      expect(math.textContent).toBe("xyz")
    }
  })

  it("unwraps an empty script inside a fixed-arity argument without removing the base", () => {
    const math = load("<mfrac><msup><mi id='base'>x</mi><mrow></mrow></msup><mi>y</mi></mfrac>")
    const base = math.querySelector("#base")!
    $.move(math.querySelector("mrow")!, 0)
    key("Backspace")
    expect(math.querySelector("msup")).toBeNull()
    expect(math.querySelector("mfrac")!.children).toHaveLength(2)
    expect(math.querySelector("mfrac")!.firstElementChild!.firstElementChild).toBe(base)
    key("2")
    expect(math.querySelector("mfrac")!.firstElementChild!.textContent).toBe("x2")
  })

  it("preserves nonempty scripts and other empty structure arguments on Backspace", () => {
    for(const content of ["<msup><mi>x</mi><mi>2</mi></msup>", "<mfrac><mi>x</mi><mrow></mrow></mfrac>"]) {
      const math = load(content)
      const structure = math.firstElementChild!
      const slot = structure.lastElementChild!
      $.move(slot.firstChild ?? slot, 0)
      key("Backspace")
      expect(structure.isConnected).toBe(true)
      expect(structure.children).toHaveLength(2)
    }
  })

  it("moves from the start of a denominator to the end of the numerator", () => {
    const math = load("<mfrac><mrow><mi>x</mi><mi>y</mi></mrow><mrow><!--keep--><mi>d</mi></mrow></mfrac>")
    const text = math.querySelector("mi:last-child")!.firstChild!
    $.move(math.querySelector("mfrac > :last-child mi")!.firstChild!, 0)
    key("Backspace")
    expect($.focus).toBe(text)
    expect($.focusOffset).toBe(1)
    expect(math.textContent).toBe("xyd")
  })

  it.each([
    "<mfrac><mrow></mrow><mi>d</mi></mfrac>",
    "<msqrt><mrow><!--keep--><mi>x</mi></mrow></msqrt>",
    "<mroot><mi>x</mi><mn>3</mn></mroot>",
  ])("selects a structure at its first argument before allowing deletion", content => {
    const math = load(content)
    const structure = math.firstElementChild!
    const text = structure.querySelector("mi")?.firstChild
    $.move(content.startsWith("<mfrac") ? structure.firstChild! : text!, 0)
    key("Backspace")
    const selected = document.getSelection()!.getRangeAt(0)
    expect(selected.startContainer).toBe(math)
    expect(selected.endContainer).toBe(math)
    expect([selected.startOffset, selected.endOffset]).toEqual([0, 1])
    expect(structure.isConnected).toBe(true)
    key("Backspace")
    expect(structure.isConnected).toBe(false)
  })

  it("replaces a deleted fixed argument with an empty row", () => {
    const math = load('<mfrac><mi>x</mi><mn>2</mn></mfrac>')
    $.selectElement(math.querySelector("mi")!)
    command("delete:backward")
    expect(math.querySelector("mfrac")?.children).toHaveLength(2)
    expect(math.querySelector("mfrac")?.firstElementChild?.localName).toBe("mrow")
  })

  it("treats unfamiliar MathML and widgets as opaque and keeps their content intact", () => {
    const math = load('<semantics><mrow><mi>x</mi></mrow><annotation encoding="custom">source</annotation></semantics><mystery custom="keep"><mi>z</mi></mystery>')
    $.move(math.querySelector("annotation")!.firstChild!, 1)
    const html = clean()
    expect(command("text:q")).toBe(false)
    $.move(math.querySelector("mystery mi")!.firstChild!, 1)
    expect(command("structure:sup")).toBe(false)
    expect(clean()).toBe(html)
    const widget = document.createElement("test-widget")
    math.replaceWith(widget)
    widget.append(math)
    $.move(math.querySelector("mi")!.firstChild!, 1)
    expect(editor.features.math.getState()).toBeUndefined()
  })

  it("re-resolves the live selection after a direct replacement", () => {
    const math = load('<mi>x</mi>')
    $.move(math.firstElementChild!.firstChild!, 1)
    editor.features.math.refresh()
    math.remove()
    expect(command("text:q")).toBe(false)
    editor.features.math.refresh()
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
    expect(math.className).toBe("")
  })

  it("keeps markers out of serialization and collaboration and cleans them up", () => {
    const math = load('<mfrac><mrow></mrow><mrow></mrow></mfrac>')
    editor.features.math.refresh()
    expect(editor.appendix.querySelector(".◆math-overlay")).not.toBeNull()
    expect(document.body.querySelector(".◆math-overlay")).toBeNull()
    expect(editor.appendix.querySelector("slot")).not.toBeNull()
    expect(clean()).not.toContain("◆")
    editor.doc.syncFromDOM()
    expect(editor.doc.body.toString()).not.toContain("◆math")
    editor.features.math.disable()
    expect((presentationStateElements(math, "math-slot")[0] ?? null)).toBeNull()
    expect(hasPresentationState(math, "math-editing")).toBe(false)
    expect(editor.appendix.querySelector(".◆math-overlay")).toBeNull()
  })

  it("does not retain an empty-slot marker on a formula after typing", () => {
    const math = load("")
    editor.features.math.refresh()
    command("display:block")
    command("text:x")
    expect(hasPresentationState(math, "math-slot")).toBe(false)
    expect(math.getAttribute("display")).toBe("block")
    expect(editor.features.math.getState()).toEqual({active: true, display: "block"})
  })

  it("round-trips formula edits through undo and redo", () => {
    const math = load('<mi>x</mi>')
    $.move(math.firstChild!.firstChild!, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    command("structure:frac")
    command("text:2")
    editor.doc.syncFromDOM()
    const edited = clean()
    expect(editor.features.selection.captureSelectedElement).toBeNull()
    expect(key("z", isOnApple() ? {metaKey: true} : {ctrlKey: true}).defaultPrevented).toBe(true)
    expect(document.querySelector("math")?.textContent).toBe("x")
    expect(document.querySelector("mfrac")).toBeNull()
    editor.doc.redo()
    expect(clean()).toBe(edited)
  })

  it("inserts a confirmed handwriting fragment at the current caret and round-trips history", () => {
    const math = load('<mrow><!--keep--><mi>abc</mi><mfrac><mi>p</mi><mi>q</mi></mfrac></mrow>')
    const originalFraction = math.querySelector("mfrac")!
    $.move(math.querySelector("mi")!.firstChild!, 1)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const before = clean()
    expect(command('keyboard:mathml:<math xmlns="http://www.w3.org/1998/Math/MathML"><msup><mi>x</mi><mn>2</mn></msup></math>')).toBe(true)
    expect(math.querySelector("mrow")!.textContent).toBe("ax2bcpq")
    expect(math.querySelector("mfrac")).toBe(originalFraction)
    expect(math.querySelector("mrow")!.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    editor.doc.syncFromDOM()
    const edited = clean()
    expect(edited).not.toContain("◆")
    expect(edited).not.toContain("drawing-surface")
    editor.doc.undo()
    expect(clean()).toBe(before)
    editor.doc.redo()
    expect(clean()).toBe(edited)
  })

  it("replaces only the selected formula fragment, including inside an existing argument", () => {
    const math = load('<mfrac><mrow><mi>abc</mi></mrow><mi>denominator</mi></mfrac>')
    const denominator = math.querySelector("mfrac")!.lastElementChild
    const text = math.querySelector("mi")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 1, text, 2)
    expect(command('keyboard:mathml:<math xmlns="http://www.w3.org/1998/Math/MathML"><msqrt><mi>y</mi></msqrt></math>')).toBe(true)
    expect(math.querySelector("mfrac")!.firstElementChild!.textContent).toBe("ayc")
    expect(math.querySelector("mfrac")!.lastElementChild).toBe(denominator)
  })

  it.each([
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi onclick="bad()">x</mi></math>',
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mtext><script xmlns="http://www.w3.org/1999/xhtml">bad()</script></mtext></math>',
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi href="javascript:bad()">x</mi></math>',
    '<math xmlns="http://www.w3.org/1998/Math/MathML"><mi style="background:url(https://example.com)">x</mi></math>',
    '<math xmlns="http://www.w3.org/1998/Math/MathML"/>',
  ])("rejects invalid recognized content without changing the selection: %s", fragment => {
    const math = load('<mi>abc</mi>')
    const text = math.querySelector("mi")!.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 1, text, 2)
    const before = clean()
    expect(command(`mathml:${fragment}`)).toBe(false)
    expect(clean()).toBe(before)
    expect(document.getSelection()!.toString()).toBe("b")
  })

  it("does not insert a delayed handwriting fragment into a removed formula or widget", () => {
    const math = load('<mi>x</mi>')
    $.move(math.querySelector("mi")!.firstChild!, 1)
    math.remove()
    const fragment = 'keyboard:mathml:<math xmlns="http://www.w3.org/1998/Math/MathML"><mi>y</mi></math>'
    expect(command(fragment)).toBe(false)
    const widget = document.createElement("test-formula-widget")
    widget.append(math)
    document.body.append(widget)
    $.move(math.querySelector("mi")!.firstChild!, 1)
    expect(command(fragment)).toBe(false)
    expect(math.textContent).toBe("x")
  })

  it("validates formula presentation state at the bridge", () => {
    const message = {type: selectionChangeEvent, detail: {path: [], math: {active: true, display: "inline"}}}
    expect(isSelectionChangeMessage(message)).toBe(true)
    expect(isSelectionChangeMessage({...message, detail: {...message.detail, math: {active: true, display: "invalid"}}})).toBe(false)
  })

  it("wraps whole tokens selected by native text endpoints", () => {
    const math = load('<mi>x</mi><mo>+</mo><mi>y</mi>')
    const first = math.firstElementChild!, last = math.lastElementChild!
    document.getSelection()!.setBaseAndExtent(first.firstChild!, 0, last.firstChild!, 1)
    expect(command("structure:frac")).toBe(true)
    expect(math.querySelector("mfrac > mrow")?.firstElementChild).toBe(first)
    expect(math.querySelector("mfrac > mrow")?.lastElementChild).toBe(last)
  })

  it("leaves malformed structures unchanged when editing is not supported", () => {
    const math = load('<mfrac><mi>abc</mi></mfrac>')
    $.move(math.querySelector("mi")!.firstChild!, 1)
    const html = clean()
    expect(command("text:+")).toBe(false)
    expect(command("structure:sup")).toBe(false)
    expect(clean()).toBe(html)
  })

  it("moves to the next argument with Tab and to an exponent with ArrowUp", () => {
    const math = load('<mfrac><mi>abc</mi><mn>12</mn></mfrac><msup><mi>x</mi><mn>2</mn></msup>')
    $.move(math.querySelector("mi")!.firstChild!, 1)
    key("Tab")
    expect(math.querySelector("mfrac > mn")!.contains(document.getSelection()!.focusNode)).toBe(true)
    $.move(math.querySelector("msup > mi")!.firstChild!, 1)
    key("ArrowUp")
    expect(math.querySelector("msup > mn")!.contains(document.getSelection()!.focusNode)).toBe(true)
  })

  it.each(["mfrac", "mover", "munder", "munderover"])("leaves stacked %s arguments horizontally without visiting another level", tag => {
    const math = load(`<mi>a</mi><${tag}><mrow><mi>x</mi></mrow><!-- authored --><mrow><mi>y</mi></mrow>${tag === "munderover" ? "<mrow><mi>z</mi></mrow>" : ""}</${tag}><mi>b</mi>`)
    const structure = math.children[1]
    const original = clean()
    for(const argument of Array.from(structure.children)) {
      $.move(argument.querySelector("mi")!.firstChild!, 1)
      key("ArrowRight")
      expect($.focus).toBe(math)
      expect($.focusOffset).toBe(2)
      key("ArrowRight")
      expect($.focus).toBe(math.lastChild!.firstChild)
      $.move(argument.querySelector("mi")!.firstChild!, 0)
      key("ArrowLeft")
      expect($.focus).toBe(math.firstChild!.firstChild)
    }
    expect(clean()).toBe(original)
  })

  it("moves directly between paired scripts vertically and returns to the base horizontally", () => {
    const math = load('<msubsup><mi>x</mi><mi>i</mi><mi>n</mi></msubsup>')
    const [base, sub, sup] = Array.from(math.firstElementChild!.children)
    $.move(sub.firstChild!, 1)
    key("ArrowUp")
    expect(sup.contains($.focus)).toBe(true)
    key("ArrowDown")
    expect(sub.contains($.focus)).toBe(true)
    key("ArrowLeft")
    expect($.focus).toBe(base.firstChild)
    $.move(sub.firstChild!, 1)
    key("ArrowRight")
    expect($.focus).toBe(math)
    expect($.focusOffset).toBe(1)
  })

  it("navigates empty fraction slots without changing authored content", () => {
    const math = load('<mi>a</mi><mfrac><mrow></mrow><mrow></mrow></mfrac><mi>b</mi>')
    const [numerator, denominator] = Array.from(math.children[1].children)
    $.move(numerator, 0)
    const original = clean()
    key("ArrowDown")
    expect($.focus).toBe(denominator)
    key("ArrowUp")
    expect($.focus).toBe(numerator)
    key("ArrowRight")
    expect($.focus).toBe(math)
    expect($.focusOffset).toBe(2)
    expect(clean()).toBe(original)
  })

  it("moves through matrix columns horizontally and rows vertically", () => {
    const math = load('<mtable><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr><mtr><mtd><mi>c</mi></mtd><mtd><mi>d</mi></mtd></mtr></mtable>')
    const cells = math.querySelectorAll("mtd")
    $.move(cells[0].firstChild!.firstChild!, 1)
    key("ArrowRight")
    expect(cells[1].contains($.focus)).toBe(true)
    key("ArrowDown")
    expect(cells[3].contains($.focus)).toBe(true)
    key("ArrowUp")
    expect(cells[1].contains($.focus)).toBe(true)
    $.move(cells[1].firstChild!.firstChild!, 1)
    key("ArrowRight")
    expect($.focus).toBe(math)
    expect($.focusOffset).toBe(1)
  })

  it.each(["<mrow></mrow>", "<mrow><!-- keep --><mstyle><mrow></mrow></mstyle></mrow>", ""])("enters the actual empty matrix slot vertically: %s", content => {
    const math = load(`<mtable><mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr><mtr><mtd>${content}</mtd><mtd>${content}</mtd></mtr></mtable>`)
    const cells = math.querySelectorAll("mtd")
    const slot = (cell: Element) => cell.querySelector("mrow:empty") ?? cell
    $.move(cells[0].firstChild!.firstChild!, 1)
    key("ArrowDown")
    expect($.focus).toBe(slot(cells[2]))
    expect($.focusOffset).toBe(0)
    key("ArrowRight")
    expect($.focus).toBe(slot(cells[3]))
    key("ArrowLeft")
    expect($.focus).toBe(slot(cells[2]))
    const target = slot(cells[2])
    command("text:x")
    expect(cells[2].querySelector("mi")!.parentElement).toBe(target)
    expect(cells[2].querySelector("mrow:empty")).toBeNull()
  })

  it("tabs through matrix cells without selecting table or row boundaries", () => {
    const math = load('<mi>z</mi><mtable><mtr><mtd><mrow></mrow></mtd><mtd><mrow></mrow></mtd></mtr><mtr><mtd><mrow></mrow></mtd><mtd><mrow></mrow></mtd></mtr></mtable>')
    const slots = math.querySelectorAll("mtd > mrow")
    $.move(slots[0], 0)
    for(const slot of Array.from(slots).slice(1)) { key("Tab"); expect($.focus).toBe(slot) }
    for(const slot of Array.from(slots).slice(0, -1).reverse()) { key("Tab", {shiftKey: true}); expect($.focus).toBe(slot) }
    key("Tab", {shiftKey: true})
    expect($.focus).toBe(math)
    expect($.focusOffset).toBe(1)
    $.move(slots[3], 0)
    key("Tab")
    expect($.focus).toBe(math)
    expect($.focusOffset).toBe(2)
  })

  it("visits a root index before its radicand horizontally", () => {
    const math = load('<mroot><mi>x</mi><mn>3</mn></mroot>')
    const root = math.firstElementChild!
    $.move(root.lastChild!.firstChild!, 1)
    key("ArrowRight")
    expect(root.firstChild!.contains($.focus)).toBe(true)
  })

  it("uses live nested arguments after a DOM replacement", () => {
    const math = load('<mfrac><mrow><msup><mi>x</mi><mi>n</mi></msup></mrow><mrow><mi>d</mi></mrow></mfrac><mi>z</mi>')
    const fraction = math.firstElementChild!
    const replacement = fraction.lastElementChild!.cloneNode(true) as Element
    replacement.firstChild!.textContent = "q"
    fraction.lastElementChild!.replaceWith(replacement)
    $.move(math.querySelector("msup > mi:last-child")!.firstChild!, 1)
    key("ArrowDown")
    key("ArrowDown")
    expect(replacement.contains($.focus)).toBe(true)
    $.move(replacement.firstChild!.firstChild!, 1)
    const original = clean()
    key("ArrowRight", {shiftKey: true})
    expect($.focus).toBe(math)
    expect($.focusOffset).toBe(1)
    expect(clean()).toBe(original)
  })

  it("moves across adjacent tokens without invisible duplicate caret stops", () => {
    const math = load('<mi>x</mi><mo>+</mo><mi>y</mi>')
    $.move(math.firstChild!.firstChild!, 1)
    key("ArrowRight")
    expect(document.getSelection()!.focusNode).toBe(math.querySelector("mo")!.firstChild)
    expect(document.getSelection()!.focusOffset).toBe(1)
    key("ArrowRight")
    expect(document.getSelection()!.focusNode).toBe(math.lastChild!.firstChild)
  })

  it.each(["<mi>x</mi>", "<mrow><mrow><mi>x</mi></mrow></mrow>", "<mstyle><mi>x</mi></mstyle>"])("reuses prose and the last token without duplicate formula stops: %s", content => {
    const math = load(content)
    const before = math.previousSibling as Text, after = math.nextSibling as Text
    const token = math.querySelector("mi")!.firstChild!
    const original = clean()
    $.move(before, before.length)
    key("ArrowRight")
    expect($.anchor).toBe(math)
    expect($.anchorOffset).toBe(0)
    key("ArrowRight")
    expect($.anchor).toBe(token)
    expect($.anchorOffset).toBe(1)
    key("ArrowRight")
    expect($.anchor).toBe(after)
    expect($.anchorOffset).toBe(0)
    key("ArrowLeft")
    expect($.anchor).toBe(token)
    expect($.anchorOffset).toBe(1)
    key("ArrowLeft")
    expect($.anchor).toBe(math)
    expect($.anchorOffset).toBe(0)
    key("ArrowLeft")
    expect($.anchor).toBe(before)
    expect($.anchorOffset).toBe(before.length)
    expect(clean()).toBe(original)
  })

  it("uses the current neighboring text after a concurrent replacement", () => {
    const math = load("<mi>x</mi>")
    $.move(math.querySelector("mi")!.firstChild!, 1)
    const replacement = document.createTextNode("replacement")
    math.nextSibling!.replaceWith(replacement)
    key("ArrowRight")
    expect($.anchor).toBe(replacement)
    expect($.anchorOffset).toBe(0)
  })

  it("reuses neighboring prose across authored comments", () => {
    const math = load("<mi>x</mi>")
    const before = math.previousSibling as Text, after = math.nextSibling!
    math.before(document.createComment("before formula"))
    math.after(document.createComment("after formula"))
    const original = clean()
    $.move(before, before.length)
    key("ArrowRight")
    expect($.anchor).toBe(math)
    key("End")
    key("ArrowRight")
    expect($.anchor).toBe(after)
    expect($.anchorOffset).toBe(0)
    expect(clean()).toBe(original)
  })

  it("copies MathML without editing artifacts and cuts without breaking arguments", () => {
    const math = load('<mfrac><mi>x</mi><mn>2</mn></mfrac>')
    $.selectElement(math.querySelector("mi")!)
    const data = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent("cut", {bubbles: true, cancelable: true, clipboardData: data}))
    expect(data.getData("text/html")).toBe('<math><mi>x</mi></math>')
    expect(data.getData("text/plain")).toBe("x")
    expect(math.querySelector("mfrac")!.children).toHaveLength(2)
    expect(math.querySelector("mfrac")!.firstElementChild!.localName).toBe("mrow")
  })

  it("accepts beforeinput text and plain clipboard input as token nodes", () => {
    const math = load("")
    const input = new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "insertText", data: "ab+12"})
    document.dispatchEvent(input)
    expect(input.defaultPrevented).toBe(true)
    expect(clean()).toContain('<math><mi>a</mi><mi>b</mi><mo>+</mo><mn>12</mn></math>')
    const data = new DataTransfer()
    data.setData("text/plain", "=5")
    document.dispatchEvent(new ClipboardEvent("paste", {bubbles: true, cancelable: true, clipboardData: data}))
    expect(math.textContent).toBe("ab+12=5")
    expect(math.querySelector("div,span")).toBeNull()
  })

  it("selects formula contents with Ctrl+A and preserves neighboring prose on deletion", () => {
    const math = load('<mi>x</mi><mo>+</mo><mi>y</mi>')
    key("a", isOnApple() ? {metaKey: true} : {ctrlKey: true})
    key("Backspace")
    expect(math.children).toHaveLength(0)
    expect(document.querySelector("p")!.textContent).toBe("Before  after")
  })

  it("edits a remotely replaced formula using the current DOM and shared namespace", () => {
    const math = load('<mi>x</mi>')
    $.move(math.firstChild!.firstChild!, 1)
    editor.doc.syncFromDOM()
    const remote = new Y.Doc()
    try {
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      const paragraph = sharedDOMBody(remote).get(0) as Y.XmlElement
      const sharedMath = paragraph.get(1) as Y.XmlElement
      const token = sharedMath.get(0) as Y.XmlElement
      remote.transact(() => {
        const text = token.get(0) as Y.XmlText
        text.delete(0, text.length)
        text.insert(0, "remote")
        token.setAttribute("mathvariant", "normal")
      })
      Y.applyUpdate(editor.doc.doc, Y.encodeStateAsUpdate(remote), "remote-client")
      const current = document.querySelector("math mi")!
      expect(current.namespaceURI).toBe(MATH_NAMESPACE)
      expect(current.textContent).toBe("remote")
      $.move(current.firstChild!, current.textContent!.length)
      command("structure:sup")
      command("text:2")
      expect(document.querySelector("msup mi")).toBe(current)
      expect(current.getAttribute("mathvariant")).toBe("normal")
      editor.doc.syncFromDOM()
      Y.applyUpdate(remote, Y.encodeStateAsUpdate(editor.doc.doc))
      expect(sharedDOMBody(remote).toString()).toContain("msup")
      expect(sharedDOMBody(remote).toString()).not.toContain("◆math")
    }
    finally { remote.destroy() }
  })
})


describe("formula marks", () => {
  it.each(["caret", "range", "whole"])("sets block formula font and size from a %s selection", mode => {
    const math = load('<mrow><!--keep--><mi data-author="yes">abc</mi></mrow>')
    expect(command("display:block")).toBe(true)
    const token = math.querySelector("mi")!
    const text = token.firstChild!
    if(mode === "whole") $.selectElement(math)
    else document.getSelection()!.setBaseAndExtent(text, 1, text, mode === "range" ? 2 : 1)
    editor.features.selection.processSelection()
    const mark = editor.features.mark
    expect(mark.getState().canMark).toBe(true)
    const family = mathFontOptions[1].value
    expect(mark.setStyleMark("font-family", family)).toBe(true)
    expect(mark.setStyleMark("font-size", "24px")).toBe(true)
    expect(mark.getStyleState()).toMatchObject({"font-family": family, "font-size": "24px"})
    expect(math.getAttribute("style")).toContain(family)
    if(mode === "caret") {
      expect(token.hasAttribute("style")).toBe(false)
      command("text:z")
      expect(math.querySelector('[style*="font-size"]')!.textContent).toBe("z")
    }
    else expect((mode === "whole" ? math : token).getAttribute("style")).toContain("font-size: 24px")
    expect(math.querySelector("mi[data-author=yes]")).toBe(token)
    expect(math.firstElementChild!.firstChild!.nodeType).toBe(Node.COMMENT_NODE)
    expect(math.getAttribute("display")).toBe("block")
  })

  it.each([false, true])("formats only the selected number at a neighboring token boundary (backward: %s)", backward => {
    const math = load('<mi>x</mi><mo style="color: blue">+</mo><!--keep--><mn>1</mn><mo>=</mo><mn>2</mn>')
    const nodes = Array.from(math.childNodes)
    const start = nodes[1].firstChild!
    const end = nodes[4].firstChild!
    document.getSelection()!.setBaseAndExtent(...(backward
      ? [end, 0, start, 1] : [start, 1, end, 0]) as [Node, number, Node, number])
    editor.features.mark.setStyleMark("color", "red")
    expect(nodes[3] instanceof Element && nodes[3].getAttribute("style")).toContain("color: red")
    expect((nodes[1] as Element).getAttribute("style")).toBe("color: blue")
    for(const index of [0, 4, 5]) expect((nodes[index] as Element).hasAttribute("style")).toBe(false)
    editor.features.mark.removeMarks()
    expect((nodes[3] as Element).hasAttribute("style")).toBe(false)
    expect((nodes[1] as Element).getAttribute("style")).toBe("color: blue")
    expect(Array.from(math.childNodes)).toEqual(nodes)
  })

  it("styles a selected token without replacing or splitting its DOM", () => {
    const math = load('<mi data-author="yes">abc</mi>')
    const token = math.firstElementChild!
    const text = token.firstChild!
    document.getSelection()!.setBaseAndExtent(text, 1, text, 2)
    expect(editor.features.mark.getState().canMark).toBe(true)
    editor.features.mark.toggleMarkGroup("b")
    editor.features.mark.toggleMarkGroup("u")
    editor.features.mark.toggleMarkGroup("s")
    editor.features.mark.setStyleMark("color", "red")
    expect(token.getAttribute("style")).toContain("font-weight: bold")
    expect(token.getAttribute("style")).toContain("underline line-through")
    expect(token.getAttribute("style")).toContain("color: red")
    expect(token.firstChild).toBe(text)
    expect(token.textContent).toBe("abc")
    expect(math.children).toHaveLength(1)
    editor.features.mark.toggleMarkGroup("u")
    expect(token.getAttribute("style")).not.toContain("underline")
    expect(token.getAttribute("style")).toContain("line-through")
    editor.features.mark.removeMarks()
    expect(token.hasAttribute("style")).toBe(false)
    expect(token.getAttribute("data-author")).toBe("yes")
  })

  it("stores caret styles without changing existing content and uses them on input", () => {
    const math = load("<mn>12</mn>")
    const original = math.firstElementChild!
    $.move(original.firstChild!, 1)
    editor.features.mark.toggleMark("b")
    editor.features.mark.setStyleMark("color", "red")
    expect(original.hasAttribute("style")).toBe(false)
    expect(math.textContent).toBe("12")
    command("text:3")
    const inserted = Array.from(math.children).find(element => element.textContent === "3")!
    expect(inserted.getAttribute("style")).toContain("font-weight: bold")
    expect(inserted.getAttribute("style")).toContain("color: red")
    $.move(math, math.childNodes.length)
    expect(editor.features.mark.getState().marks).toEqual([])
  })

  it("clears formulas and surrounding text together while preserving formula structure", () => {
    const math = load('<mi style="color: red; padding: 2px">x</mi>')
    const token = math.firstElementChild!
    const paragraph = math.parentElement!
    const bold = document.createElement("b")
    bold.textContent = "bold"
    paragraph.prepend(bold)
    document.getSelection()!.setBaseAndExtent(paragraph, 0, paragraph, paragraph.childNodes.length)
    expect(editor.features.mark.getState().canMark).toBe(true)
    expect(editor.features.mark.removeMarks()).toBe(true)
    expect(token.getAttribute("style")).toBe("padding: 2px;")
    expect(math.firstElementChild).toBe(token)
    expect(paragraph.querySelector("b")).toBeNull()
  })
})


it("formats partially selected tokens and preserves intervening comments", () => {
  const math = load("<mi>abc</mi><!--keep--><mo>+</mo><mi>def</mi>")
  const nodes = Array.from(math.childNodes)
  document.getSelection()!.setBaseAndExtent(nodes[0].firstChild!, 1, nodes[3].firstChild!, 2)
  editor.features.mark.toggleMark("i")
  expect(Array.from(math.childNodes)).toEqual(nodes)
  for(const token of Array.from(math.children)) expect(token.getAttribute("style")).toContain("font-style: italic")
})

it("undoes and redoes formula inline formatting", () => {
  const math = load("<mi>x</mi>")
  editor.doc.syncFromDOM()
  editor.doc.stopCapturing()
  $.selectElement(math)
  editor.features.mark.toggleMark("b")
  editor.doc.syncFromDOM()
  editor.doc.undo()
  expect(document.querySelector("math")!.hasAttribute("style")).toBe(false)
  editor.doc.redo()
  expect(document.querySelector("math")!.getAttribute("style")).toContain("font-weight: bold")
})

it("clears pending formula formatting and discards it when its caret is replaced", () => {
  const math = load("<mi>x</mi>")
  $.move(math.firstChild!.firstChild!, 1)
  editor.features.mark.toggleMark("b")
  editor.features.mark.removeMarks()
  command("text:y")
  expect(math.lastElementChild!.hasAttribute("style")).toBe(false)
  editor.features.mark.toggleMark("b")
  math.replaceChildren(document.createElementNS(MATH_NAMESPACE, "mi"))
  $.move(math.firstChild!, 0)
  expect(editor.features.mark.getState().marks).toEqual([])
  command("text:z")
  expect(math.querySelector('[style]')).toBeNull()
})


describe("formula formatting state", () => {
  const message = () => ({
    type: markStateChangeEvent,
    detail: {...editor.features.mark.getState(), styles: editor.features.mark.getStyleState()},
  })

  it.each(["b", "i", "u", "s"] as const)("publishes valid active state and toggles %s off on a selection", mark => {
    const math = load("<mi>x</mi>")
    const token = math.firstElementChild!
    $.selectElement(token)
    editor.features.mark.toggleMark(mark)
    expect(isMarkStateChangeMessage(message())).toBe(true)
    expect(message().detail.marks).toContain(mark)
    editor.features.mark.toggleMark(mark)
    expect(isMarkStateChangeMessage(message())).toBe(true)
    expect(message().detail.marks).not.toContain(mark)
    expect(math.firstElementChild).toBe(token)
  })

  it.each(["b", "i", "u", "s"] as const)("publishes pending %s state and toggles it off before typing", mark => {
    const math = load("<mi>x</mi>")
    $.move(math.firstChild!.firstChild!, 1)
    editor.features.mark.toggleMark(mark)
    expect(isMarkStateChangeMessage(message())).toBe(true)
    expect(message().detail.marks).toContain(mark)
    editor.features.mark.toggleMark(mark)
    expect(isMarkStateChangeMessage(message())).toBe(true)
    expect(message().detail.marks).not.toContain(mark)
    command("text:y")
    expect(message().detail.marks).not.toContain(mark)
    expect(math.firstElementChild!.hasAttribute("style")).toBe(false)
  })

  it("shows descendant formatting on a selected formula and removes its overrides when toggled off", () => {
    const math = load('<mrow><mi style="font-weight: 700; color: red">x</mi><mi style="font-weight: bold; color: red">y</mi></mrow>')
    const tokens = Array.from(math.querySelectorAll("mi"))
    $.selectElement(math)
    expect(message().detail.marks).toContain("b")
    expect(message().detail.styles).toEqual({color: "red"})
    expect(isMarkStateChangeMessage(message())).toBe(true)
    editor.features.mark.toggleMark("b")
    expect(message().detail.marks).not.toContain("b")
    for(const token of tokens) {
      $.selectElement(token)
      expect(message().detail.marks).not.toContain("b")
      expect(token.getAttribute("style")).toContain("color: red")
    }
  })

  it("preserves individual decoration lines and colors on a mixed MathML selection", () => {
    const math = load('<mrow><mi style="text-decoration-line: overline; color: red">x</mi><mi style="text-decoration-line: underline line-through; color: blue">y</mi></mrow>')
    const [first, second] = Array.from(math.querySelectorAll("mi"))
    $.selectElement(math)
    expect(editor.features.mark.toggleMark("u")).toBe(true)
    expect(first.getAttribute("style")).toContain("overline underline")
    expect(second.getAttribute("style")).toContain("underline line-through")
    expect(editor.features.mark.getState().marks).toContain("u")

    expect(editor.features.mark.toggleMark("u")).toBe(true)
    expect(first.getAttribute("style")).toContain("text-decoration-line: overline")
    expect(second.getAttribute("style")).toContain("text-decoration-line: line-through")
    expect(first.getAttribute("style")).toContain("color: red")
    expect(second.getAttribute("style")).toContain("color: blue")
    expect(editor.features.mark.getState().marks).not.toContain("u")
  })

  it("recognizes MathML oblique angles and preserves an authored angle on add", () => {
    const math = load('<mi style="font-style: oblique 16deg">x</mi><mi>y</mi>')
    const [first, second] = Array.from(math.querySelectorAll("mi"))
    $.selectElement(first)
    expect(editor.features.mark.getState().marks).toContain("i")
    $.selectElement(math)
    expect(editor.features.mark.addMark("i")).toBe(true)
    expect(first.getAttribute("style")).toContain("oblique 16deg")
    expect(second.hasAttribute("style")).toBe(false)
    expect(editor.features.mark.getState().marks).toContain("i")
  })
})

describe("formula input keyboard and autocomplete", () => {
  const menu = () => editor.appendix.querySelector<HTMLElement>('[role="listbox"][aria-label="Formula completions"]')
  const type = (text: string) => { for(const character of text) key(character) }
  async function ready(html = "<mrow></mrow>") {
    const math = load(html)
    $.move(math.firstElementChild ?? math, 0)
    editor.features.math.refresh()
    return math
  }

  it.each(["Enter", "Tab", " ", "pointer"])("replaces a spelled structure name with an empty root via %s", async accept => {
    const math = await ready('<mrow><mi id="keep">x</mi><!--keep--></mrow>')
    const kept = Array.from(math.firstElementChild!.childNodes)
    $.move(math.firstElementChild!, 2)
    type("sqrt")
    if(accept === "pointer") menu()!.querySelector('[aria-label="Square root: sqrt"]')!
      .dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, cancelable: true}))
    else key(accept)
    const argument = math.querySelector("msqrt > mrow")!
    expect(argument.childNodes).toHaveLength(0)
    expect(document.getSelection()!.anchorNode).toBe(argument)
    expect(Array.from(math.firstElementChild!.childNodes).slice(0, 2)).toEqual(kept)
    expect(math.textContent).toBe("x")
    expect(clean()).not.toContain("◆")
  })

  it("keeps the preceding operand out of a completed fraction", async () => {
    const math = await ready('<mrow><mi id="keep">x</mi><!--keep--></mrow>')
    $.move(math.firstElementChild!, 2)
    type("frac")
    key("Enter")
    expect(math.querySelector("mfrac")!.textContent).toBe("")
    expect(math.querySelector("#keep")!.parentElement).toBe(math.firstElementChild)
  })

  it("groups typed bracket pairs before applying scripts and keeps their nodes", async () => {
    const math = await ready()
    type("(1/2")
    key("ArrowRight")
    type(")+([x+1/2")
    key("ArrowRight")
    const fraction = math.querySelectorAll("mfrac")[1]
    type("])^2")
    const row = math.firstElementChild!
    const first = row.children[0]
    const power = row.children[2]
    expect(first.localName).toBe("mrow")
    expect(Array.from(first.children).map(node => node.localName)).toEqual(["mo", "mfrac", "mo"])
    expect(power.localName).toBe("msup")
    const outer = power.firstElementChild!.firstElementChild!
    expect(outer.localName).toBe("mrow")
    expect(outer.firstElementChild!.textContent).toBe("(")
    expect(outer.lastElementChild!.textContent).toBe(")")
    expect(outer.children[1].localName).toBe("mrow")
    expect(outer.contains(fraction)).toBe(true)
  })

  it("preserves comments and unfamiliar content when grouping typed brackets", async () => {
    const math = await ready('<mrow><mo id="open">[</mo><!--keep--><munknown><mi>z</mi></munknown></mrow>')
    const row = math.firstElementChild!
    const nodes = Array.from(row.childNodes)
    $.move(row, row.childNodes.length)
    command("keyboard:text:]")
    expect(Array.from(row.firstElementChild!.childNodes).slice(0, 3)).toEqual(nodes)
    expect(row.firstElementChild!.lastElementChild!.textContent).toBe("]")
  })

  it.each(["()", "[]", "{}", "⟨⟩", "⌊⌋", "⌈⌉"])("groups %s without changing existing content and supports undo and redo", async pair => {
    const math = await ready()
    type(`${pair[0]}x`)
    const row = math.firstElementChild!
    const nodes = Array.from(row.childNodes)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const publishedChildCounts = new Set<number>()
    const recordPublishedFence = () => {
      const sharedRow = sharedDOMBody(editor.doc.doc).querySelector("mrow")
      if(sharedRow instanceof Y.XmlElement && sharedRow.toString().includes(pair[1])) publishedChildCounts.add(sharedRow.length)
    }
    editor.doc.doc.on("afterTransaction", recordPublishedFence)
    try {
      type(pair[1])
      editor.doc.syncFromDOM()
    }
    finally { editor.doc.doc.off("afterTransaction", recordPublishedFence) }
    expect(publishedChildCounts).toEqual(new Set([1]))
    expect(Array.from(row.firstElementChild!.childNodes).slice(0, 2)).toEqual(nodes)
    expect(document.getSelection()!.anchorNode).toBe(row)
    editor.doc.undo()
    expect(document.querySelector("math")!.textContent).toBe(`${pair[0]}x`)
    editor.doc.redo()
    expect(document.querySelector("math mrow > mrow")!.textContent).toBe(`${pair[0]}x${pair[1]}`)
    expect(clean()).not.toContain("◆")
  })

  it("leaves mismatched brackets ungrouped", async () => {
    const math = await ready()
    type("([x)")
    expect(math.querySelector("mrow > mrow")).toBeNull()
    expect(math.textContent).toBe("([x)")
  })

  it("groups a fraction when the opening bracket is inserted at Home after the closing bracket", async () => {
    const math = await ready()
    type("1/2")
    key("ArrowRight")
    type(")")
    const fraction = math.querySelector("mfrac")!
    const close = math.querySelector("mo")!
    key("Home")
    type("(")
    const group = fraction.parentElement!
    expect(group.firstElementChild?.textContent).toBe("(")
    expect(group.lastElementChild).toBe(close)
    expect($.focus).toBe(group.firstElementChild?.firstChild)
    key("End")
    type("^2")
    expect(math.querySelector("msup")?.firstElementChild?.firstElementChild).toBe(group)
  })

  it("keeps an existing pair's closing bracket when typing another opener inside", async () => {
    const math = await ready("<mrow><mrow><mo>(</mo><mi>x</mi><mo>)</mo></mrow></mrow>")
    const group = math.querySelector("mrow > mrow")!
    const close = group.lastElementChild!
    $.move(group, 1)
    type("(")
    expect(group.querySelector("mrow")).toBeNull()
    expect(group.lastElementChild).toBe(close)
  })

  it.each(["{}", "()", "[]", "⟨⟩", "⌊⌋", "⌈⌉"])("moves inside %s with the first Left and back out with one Right (#407)", async pair => {
    const math = await ready()
    type(pair)
    const row = math.firstElementChild!, group = row.firstElementChild!
    const original = clean()
    key("ArrowLeft")
    expect($.focus).toBe(group.firstChild!.firstChild)
    expect($.focusOffset).toBe(1)
    key("ArrowRight")
    expect($.focus).toBe(row)
    expect($.focusOffset).toBe(1)
    key("ArrowLeft", {shiftKey: true})
    expect(document.getSelection()!.toString()).toBe(pair[1])
    expect(clean()).toBe(original)
  })

  it.each(["^", "_"])("scripts the whole group from a closing token or row endpoint with %s (#409)", async shortcut => {
    for(const endpoint of ["text", "token", "row"]) {
      const math = await ready('<mrow><mrow id="group"><mo>(</mo><!--keep--><mfrac><mn>1</mn><mn>2</mn></mfrac><mo>+</mo><mi>x</mi><mo>)</mo></mrow></mrow>')
      const group = math.querySelector("#group")!, close = group.lastElementChild!
      const nodes = Array.from(group.childNodes)
      $.move(endpoint === "text" ? close.firstChild! : endpoint === "token" ? close : group,
        endpoint === "row" ? group.childNodes.length : 1)
      type(`${shortcut}2`)
      const script = math.querySelector(shortcut === "^" ? "msup" : "msub")!
      expect(script.firstElementChild!.firstElementChild).toBe(group)
      expect(Array.from(group.childNodes)).toEqual(nodes)
      expect(script.lastElementChild!.textContent).toBe("2")
      expect(clean()).not.toContain("◆")
    }
  })

  it("inserts a power inside the brackets after one Left (#407, #409)", async () => {
    const math = await ready()
    type("(1/2")
    key("ArrowRight")
    type("+x)")
    const group = math.firstElementChild!.firstElementChild!, x = group.querySelector("mi")!
    key("ArrowLeft")
    type("^2")
    expect(group.querySelector("msup")!.firstElementChild!.firstElementChild).toBe(x)
    expect(group.lastElementChild!.textContent).toBe(")")
    expect(group.querySelector("msup mo")).toBeNull()
  })

  it("keeps a fenced fixed-arity argument intact when adding a power at its end (#409)", async () => {
    const math = await ready('<mfrac><mrow><mo>(</mo><mi>x</mi><mo>)</mo></mrow><mi>d</mi></mfrac>')
    const fraction = math.firstElementChild!, group = fraction.firstElementChild!, denominator = fraction.lastElementChild!
    $.move(group.lastChild!.firstChild!, 1)
    type("^2")
    expect(fraction.children).toHaveLength(2)
    expect(fraction.firstElementChild!.querySelector("msup")!.firstElementChild!.firstElementChild).toBe(group)
    expect(fraction.lastElementChild).toBe(denominator)
  })

  it.each(["backspace", "delete", "cut", "selection"])("re-pairs brackets after removing inner delimiters with %s (#410)", async removal => {
    const math = await ready()
    type("(1)+(1/2")
    key("ArrowRight")
    type(")")
    const row = math.firstElementChild!, first = row.firstElementChild!, second = row.lastElementChild!
    const open = first.firstElementChild!, close = second.lastElementChild!, fraction = second.querySelector("mfrac")!
    const remove = (token: Element) => {
      if(removal === "backspace" || removal === "delete") {
        $.move(token.firstChild!, removal === "backspace" ? 1 : 0)
        key(removal === "backspace" ? "Backspace" : "Delete")
      }
      else {
        $.selectElement(token)
        if(removal === "selection") key("Backspace")
        else document.dispatchEvent(new ClipboardEvent("cut", {bubbles: true, cancelable: true, clipboardData: new DataTransfer()}))
      }
    }
    const inner = [first.lastElementChild!, second.firstElementChild!]
    if(removal === "delete" || removal === "selection") inner.reverse()
    inner.forEach(remove)
    const group = open.parentElement!
    expect(group.lastElementChild).toBe(close)
    expect(group.parentElement).toBe(row)
    expect(group.contains(fraction)).toBe(true)
    expect(group.textContent).toBe("(1+12)")
    expect(fraction.contains($.focus) || $.focus === group).toBe(true)
    expect(clean()).not.toContain("◆")
  })

  it("preserves comments, unfamiliar nodes, authored wrappers and unrelated pairs while repairing brackets (#410)", async () => {
    const math = await ready('<mrow><mo>[</mo><mi>z</mi><mo>]</mo><mo>+</mo><mrow><mo>(</mo><!--keep--><mi>1</mi><mo>)</mo></mrow><mo>+</mo><mrow><mo>(</mo><munknown keep="yes"><mi>q</mi></munknown><mo>)</mo></mrow><mrow id="authored"><mo>(</mo><mi>a</mi><mo>)</mo></mrow></mrow>')
    const row = math.firstElementChild!, first = row.children[4], second = row.children[6], authored = row.lastElementChild!
    const unrelated = Array.from(row.childNodes).slice(0, 4), comment = first.childNodes[1], unknown = second.children[1]
    $.move(first.lastChild!.firstChild!, 1)
    key("Backspace")
    $.move(second.firstChild!.firstChild!, 0)
    key("Delete")
    expect(Array.from(row.childNodes).slice(0, 4)).toEqual(unrelated)
    const group = row.children[4]
    expect(group.textContent).toBe("(1+q)")
    expect(group.childNodes[1]).toBe(comment)
    expect(group.querySelector("munknown")).toBe(unknown)
    $.move(authored.lastChild!.firstChild!, 1)
    key("Backspace")
    expect(authored.isConnected).toBe(true)
    expect(authored.id).toBe("authored")
    expect(authored.textContent).toBe("(a")
  })

  it("repairs nested pairs without rebuilding their surviving outer group (#410)", async () => {
    const math = await ready()
    type("((1)+(1/2")
    key("ArrowRight")
    type("))")
    const outer = math.firstElementChild!.firstElementChild!, first = outer.children[1], second = outer.children[3]
    const open = outer.firstChild, close = outer.lastChild
    $.move(first.lastChild!.firstChild!, 1)
    key("Backspace")
    $.move(second.firstChild!.firstChild!, 0)
    key("Delete")
    expect(math.firstElementChild!.firstElementChild).toBe(outer)
    expect(Array.from(outer.childNodes)).toEqual([open, outer.children[1], close])
    expect(outer.children[1].textContent).toBe("(1+12)")
  })

  it("does not re-pair surviving brackets across fixed-arity arguments (#410)", async () => {
    const math = await ready('<mfrac><mrow><mo>(</mo><mi>a</mi><mo>)</mo></mrow><mrow><mo>(</mo><mi>b</mi><mo>)</mo></mrow></mfrac>')
    const fraction = math.firstElementChild!, [numerator, denominator] = Array.from(fraction.children)
    $.move(numerator.lastChild!.firstChild!, 1)
    key("Backspace")
    $.move(denominator.firstChild!.firstChild!, 0)
    key("Delete")
    expect(Array.from(fraction.children)).toEqual([numerator, denominator])
    expect(numerator.textContent).toBe("(a")
    expect(denominator.textContent).toBe("b)")
  })

  it.each(["()", "[]", "{}"])("deletes the closing %s from the normal caret after typing (#410)", async pair => {
    const math = await ready()
    type(`${pair[0]}1${pair[1]}`)
    const open = math.querySelector("mo")!, number = math.querySelector("mn")!
    key("Backspace")
    expect(math.textContent).toBe(`${pair[0]}1`)
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(math.querySelector("mo")).toBe(open)
    expect(math.querySelector("mn")).toBe(number)
    expect($.focus).toBe(number.parentElement)
    key("Backspace")
    expect(math.textContent).toBe(pair[0])
    expect(clean()).not.toContain("◆")
  })

  it.each(["keyboard", "beforeinput", "virtual"])("deletes a closing parenthesis via %s and restores it with undo (#410)", async input => {
    const math = await ready()
    type("(1)")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = clean()
    const publishedChildCounts = new Set<number>()
    const recordPublishedDeletion = () => {
      const sharedRow = sharedDOMBody(editor.doc.doc).querySelector("mrow")
      if(sharedRow instanceof Y.XmlElement && !sharedRow.toString().includes(")")) publishedChildCounts.add(sharedRow.length)
    }
    editor.doc.doc.on("afterTransaction", recordPublishedDeletion)
    try {
      if(input === "keyboard") key("Backspace")
      else if(input === "virtual") command("keyboard:delete:backward")
      else document.dispatchEvent(new InputEvent("beforeinput", {bubbles: true, cancelable: true, inputType: "deleteContentBackward"}))
      editor.doc.syncFromDOM()
    }
    finally { editor.doc.doc.off("afterTransaction", recordPublishedDeletion) }
    expect(publishedChildCounts).toEqual(new Set([2]))
    expect(math.textContent).toBe("(1")
    expect(document.getSelection()!.isCollapsed).toBe(true)
    const deleted = clean()
    expect(sharedDOMBody(editor.doc.doc).toString()).not.toContain("◆")
    editor.doc.undo()
    expect(clean()).toBe(original)
    editor.doc.redo()
    expect(clean()).toBe(deleted)
  })

  it("deletes the opening parenthesis from the normal leading caret (#410)", async () => {
    const math = await ready()
    type("(1)")
    const number = math.querySelector("mn")!, close = math.querySelector("mo:last-child")!
    key("Home")
    key("Delete")
    expect(math.textContent).toBe("1)")
    expect(document.getSelection()!.isCollapsed).toBe(true)
    expect(math.querySelector("mn")).toBe(number)
    expect(math.querySelector("mo")).toBe(close)
    key("Delete")
    expect(math.textContent).toBe(")")
  })

  it("repairs brackets in the live replacement tree and supports undo, redo and sharing (#410)", async () => {
    const math = await ready('<mrow><mrow><mo>(</mo><mn>1</mn><mo>)</mo></mrow><mo>+</mo><mrow><mo>(</mo><mfrac><mn>1</mn><mn>2</mn></mfrac><mo>)</mo></mrow></mrow>')
    const replacement = math.firstElementChild!.cloneNode(true) as Element
    math.firstElementChild!.replaceWith(replacement)
    const [first, , second] = Array.from(replacement.children)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const original = clean()
    $.move(first.lastChild!.firstChild!, 1)
    key("Backspace")
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    const afterBackspace = clean()
    $.move(second.firstChild!.firstChild!, 0)
    key("Delete")
    const repaired = clean()
    editor.doc.syncFromDOM()
    const shared = sharedDOMBody(editor.doc.doc).toString()
    expect(shared).not.toContain("◆")
    editor.doc.undo()
    expect(clean()).toBe(afterBackspace)
    editor.doc.undo()
    expect(clean()).toBe(original)
    editor.doc.redo()
    expect(clean()).toBe(afterBackspace)
    editor.doc.redo()
    expect(clean()).toBe(repaired)
    const group = document.querySelector("math > mrow > mrow")!
    expect(group.firstElementChild!.textContent).toBe("(")
    expect(group.lastElementChild!.textContent).toBe(")")
  })

  it("sets up autocomplete synchronously and cleans up when disabled", async () => {
    expect((editor.features.math as any).input).not.toBeNull()
    expect(menu()).toBeNull()
    await ready()
    type("sin")
    expect(menu()?.hidden).toBe(false)
    editor.features.math.disable()
    expect((editor.features.math as any).input).toBeNull()
    expect(menu()).toBeNull()
    editor.features.math.enable()
    expect((editor.features.math as any).input).not.toBeNull()
    editor.features.math.refresh()
    expect(menu()?.hidden ?? true).toBe(true)
    type("x")
    expect(menu()?.hidden).toBe(false)
  })

  it.each(['<mi>sin</mi>', '<mi>x</mi><mi>y</mi>'])("preserves existing identifiers while navigating %s", async html => {
    const math = await ready(`<mrow>${html}</mrow>`)
    const row = math.firstElementChild!
    const nodes = Array.from(row.childNodes)
    const end = row.lastChild!.firstChild!
    $.move(end, end.textContent!.length)
    editor.features.math.refresh()
    const original = clean()
    key("ArrowLeft")
    expect(clean()).toBe(original)
    $.move(end, end.textContent!.length)
    command("keyboard:move:left")
    expect(clean()).toBe(original)
    expect(Array.from(row.childNodes)).toEqual(nodes)
  })

  it.each([true, false])("discards a backslash command after moving to another formula (refresh: %s)", async refresh => {
    await ready()
    type("\\s")
    const other = document.createElementNS("http://www.w3.org/1998/Math/MathML", "math")
    const row = document.createElementNS(other.namespaceURI!, "mrow")
    other.append(row)
    document.querySelector("math")!.after(other)
    $.move(row, 0)
    if(refresh) editor.features.math.refresh()
    key("x")
    expect(other.textContent).toBe("x")
  })

  it("applies pending formatting to virtual identifiers inserted inside a token", async () => {
    const math = await ready('<mrow><mn>12</mn></mrow>')
    $.move(math.querySelector("mn")!.firstChild!, 1)
    editor.features.mark.toggleMark("b")
    editor.features.mark.setStyleMark("color", "red")
    command("keyboard:text:x")
    command("keyboard:text:y")
    expect(math.textContent).toBe("1xy2")
    for(const identifier of math.querySelectorAll("mi")) {
      expect(identifier.getAttribute("style")).toContain("font-weight: bold")
      expect(identifier.getAttribute("style")).toContain("color: red")
    }
  })

  it("deletes an unfinished word without accepting its completion", async () => {
    const math = await ready()
    type("sin")
    command("keyboard:delete:backward")
    expect(math.textContent).toBe("si")
    expect(math.querySelector('mi[mathvariant="normal"]')).toBeNull()
    const end = math.querySelector("mi:last-child")!.firstChild!
    $.move(end, end.textContent!.length)
    command("keyboard:move-extend:left")
    expect(document.getSelection()!.toString()).toBe("i")
    expect(math.textContent).toBe("si")
  })

  it("uses virtual backspace to edit and cancel a backslash command", async () => {
    const math = await ready()
    type("\\si")
    command("keyboard:delete:backward")
    expect(menu()?.querySelector('[aria-label="Sine: sin"]')).not.toBeNull()
    command("keyboard:delete:backward")
    command("keyboard:delete:backward")
    key("x")
    expect(math.textContent).toBe("x")
  })

  it("validates pending commands without changing a whole-formula selection", async () => {
    const math = await ready('<mrow><mi>x</mi></mrow>')
    $.move(math.querySelector("mi")!.firstChild!, 1)
    key("\\")
    $.selectElement(math)
    const selection = document.getSelection()!
    const range = selection.getRangeAt(0).cloneRange()
    editor.features.math.refresh()
    expect(selection.anchorNode).toBe(range.startContainer)
    expect(selection.anchorOffset).toBe(range.startOffset)
    expect(selection.focusNode).toBe(range.endContainer)
    expect(selection.focusOffset).toBe(range.endOffset)
    command("keyboard:delete:backward")
    expect(math.isConnected).toBe(false)
  })

  it("offers functions at the live caret and accepts with Enter without UI in authored HTML", async () => {
    const math = await ready()
    type("sin")
    expect(menu()?.hidden).toBe(false)
    expect(menu()?.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toBe("Sine: sin")
    key("Enter")
    expect(math.querySelector('mi[mathvariant="normal"]')?.textContent).toBe("sin")
    expect(math.contains($.focus)).toBe(true)
    expect(menu()?.hidden).toBe(true)
    expect(clean()).not.toMatch(/math-completion|listbox|◆/)
  })

  it("offers all 24 uppercase Greek names in completions and backslash aliases", async () => {
    const names = "Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho Sigma Tau Upsilon Phi Chi Psi Omega".split(" ")
    const glyphs = [..."ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ"]
    for(const [index, name] of names.entries()) {
      const command = `text:${glyphs[index]}`
      expect(exactMathCompletion(name)?.command).toBe(command)
      expect(mathCommandAliases[name]).toBe(command)
    }
    const math = await ready()
    type("Alpha ")
    type("\\Rho")
    key("Enter")
    expect(math.textContent).toBe("ΑΡ")
  })

  it("confirms a single-letter word with Space before starting the next word", async () => {
    const math = await ready()
    type("x y")
    expect(math.querySelectorAll("mi")).toHaveLength(2)
    expect(menu()?.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toBe("Variable: y")
  })

  it.each([" ", "  "])("consumes leading Space before a completion: %j", async prefix => {
    const math = await ready()
    type(prefix)
    type("sqrt")
    expect(menu()?.hidden).toBe(false)
    expect(menu()?.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toBe("Square root: sqrt")
    expect(math.querySelector("mtext")).toBeNull()
  })

  it.each(["x", "+", "frac"])("consumes repeated Space after %s", async previous => {
    const math = await ready()
    if(previous === "frac") {
      type("\\frac")
      key("Enter")
    }
    else type(previous)
    key(" ")
    key(" ")
    type("sqrt")
    expect(menu()?.hidden).toBe(false)
    expect(menu()?.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toBe("Square root: sqrt")
    expect(math.querySelector("mtext")).toBeNull()
  })

  it("cycles suggestions, accepts with Tab, and dismisses with Escape before leaving the formula", async () => {
    const math = await ready()
    type("s")
    const options = () => Array.from(menu()!.querySelectorAll('[role="option"]'))
    const count = options().length
    key("ArrowUp")
    expect(options().at(-1)?.getAttribute("aria-selected")).toBe("true")
    key("ArrowDown")
    expect(options()[0].getAttribute("aria-selected")).toBe("true")
    for(let index = 0; index < count; index++) key("ArrowDown")
    expect(options()[0].getAttribute("aria-selected")).toBe("true")
    key("Escape")
    editor.features.math.refresh()
    expect(menu()?.hidden).toBe(true)
    expect(editor.features.math.activeMath).toBe(math)
    type("i")
    expect(menu()?.hidden).toBe(false)
    key("Tab")
    expect(math.querySelector('mi[mathvariant="normal"]')?.textContent).toBe("sin")
  })

  it.each(["alpha", "NN", "sqrt", "root", "matrix", "overbrace", "floor", "norm", "box", "text"])("completes %s via the command popup", async name => {
    const math = await ready()
    type(`\\${name}`)
    expect(menu()?.hidden).toBe(false)
    expect(menu()?.querySelector('[aria-selected="true"]')?.textContent).toContain(name)
    key("Enter")
    expect(math.childNodes.length).toBeGreaterThan(0)
    expect(math.textContent).not.toContain(name === "text" ? "\\text" : `\\${name}`)
    expect(clean()).not.toContain("◆")
  })

  it("accepts a pointer completion without moving the native selection to UI", async () => {
    const math = await ready()
    type("alp")
    const option = menu()!.querySelector<HTMLElement>('[aria-label="Greek letter alpha: alpha"]')!
    for(const button of [1, 2]) {
      const down = new PointerEvent("pointerdown", {button, bubbles: true, composed: true, cancelable: true})
      option.dispatchEvent(down)
      expect(down.defaultPrevented).toBe(false)
      expect(math.textContent).toBe("alp")
    }
    const down = new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true})
    option.dispatchEvent(down)
    expect(down.defaultPrevented).toBe(true)
    expect(math.textContent).toBe("α")
    expect(math.contains($.focus)).toBe(true)
  })

  it.each(["alp", "sqrt"])("does not apply %s after remote text or selection replacement", async word => {
    const math = await ready()
    type(word)
    const option = menu()!.querySelector<HTMLElement>('[aria-selected="true"]')!
    math.querySelector("mi")!.textContent = "z"
    const original = clean()
    option.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    expect(clean()).toBe(original)
    math.replaceChildren(document.createTextNode("replaced"))
    option.dispatchEvent(new MouseEvent("pointerdown", {bubbles: true, composed: true, cancelable: true}))
    expect(math.textContent).toBe("replaced")
  })

  it("keeps comments, unknown content, styled identifiers and widget contents intact", async () => {
    const math = await ready('<mi id="keep">s</mi><!--keep--><mi>i</mi><mi>n</mi><munknown><mi>z</mi></munknown>')
    const kept = math.firstChild!
    const comment = math.childNodes[1]
    const unknown = math.lastChild!
    $.move(math.childNodes[3].firstChild!, 1)
    editor.features.math.refresh()
    expect(menu()?.querySelector('[aria-selected="true"]')?.textContent ?? "").not.toContain("Sine")
    key("Escape")
    expect(math.firstChild).toBe(kept)
    expect(math.childNodes[1]).toBe(comment)
    expect(math.lastChild).toBe(unknown)
    $.move(unknown.firstChild!.firstChild!, 1)
    editor.features.math.refresh()
    expect(menu()?.hidden ?? true).toBe(true)
    expect(command("keyboard:text:x")).toBe(false)
  })

  it("commits named formulas on a space and supports arbitrary function names", async () => {
    const math = await ready()
    type("alpha ")
    expect(math.textContent).toBe("α")
    command("text:+")
    type("customfunction(")
    expect(math.querySelector('mi[mathvariant="normal"]')?.textContent).toBe("customfunction")
    expect(math.querySelectorAll("mo")).toHaveLength(4)
  })

  it("keeps virtual variables committed and navigates/extends the live selection", async () => {
    const math = await ready()
    expect(command("keyboard:text:x")).toBe(true)
    expect(command("keyboard:text:y")).toBe(true)
    expect(menu()?.hidden ?? true).toBe(true)
    type("s")
    expect(menu()?.querySelector('[aria-selected="true"]')?.getAttribute("aria-label")).toBe("Variable: s")
    key("Escape")
    expect(command("keyboard:move-extend:left")).toBe(true)
    expect(document.getSelection()!.toString()).toBe("s")
    expect(command("keyboard:structure:frac")).toBe(true)
    expect(math.querySelector("mfrac")?.firstElementChild?.textContent).toBe("s")
    expect(math.textContent).toBe("xys")
  })

  it.each([["<=", "≤"], [">=", "≥"], ["!=", "≠"], [":=", "≔"], ["=>", "⇒"], ["<=>", "⇔"], ["||", "‖"], ["*", "·"]])("supports typed operator shortcut %s", async (text, symbol) => {
    const math = await ready()
    type(text)
    expect(math.textContent).toBe(symbol)
    expect(math.querySelector("mo")?.textContent).toBe(symbol)
  })

  it("treats formula text fields as plain text, including structural shortcuts", async () => {
    const math = await ready()
    command("keyboard:structure:text")
    type("a^_/*\\test ")
    expect(math.querySelector("mtext")?.textContent).toBe("a^_/*\\test ")
    expect(math.querySelector("msup,mfrac,msub")).toBeNull()
    expect(menu()?.hidden ?? true).toBe(true)
  })

  it.each(["cancel", "bcancel", "xcancel"])("draws %s preview strokes exactly between the box corners", async name => {
    await ready()
    type(`\\${name}`)
    const option = menu()!.querySelector('[aria-selected="true"]')!
    const icon = option.querySelector("svg")!
    const box = icon.querySelector("rect")!
    const lines = Array.from(icon.querySelectorAll("line"))
    const number = (element: Element, attribute: string) => Number(element.getAttribute(attribute))
    const left = number(box, "x"), top = number(box, "y")
    const right = left + number(box, "width"), bottom = top + number(box, "height")
    expect(lines).toHaveLength(name === "xcancel" ? 2 : 1)
    expect(icon.getAttribute("stroke")).toBe("currentColor")
    for(const line of lines) {
      expect(number(line, "x1")).toBe(left)
      expect(number(line, "x2")).toBe(right)
      expect([number(line, "y1"), number(line, "y2")].sort((a, b) => a - b)).toEqual([top, bottom])
    }
    const directions = lines.map(line => Math.sign(number(line, "y2") - number(line, "y1")))
    expect(directions).toEqual(name === "cancel" ? [-1] : name === "bcancel" ? [1] : [-1, 1])
    expect(editor.appendix.contains(icon)).toBe(true)
    expect(clean()).not.toContain("<svg")
    key("Enter")
    expect(document.querySelector("math menclose")?.getAttribute("notation")).toBe(
      name === "cancel" ? "updiagonalstrike" : name === "bcancel" ? "downdiagonalstrike" : "updiagonalstrike downdiagonalstrike")
    editor.features.math.disable()
    expect(menu()).toBeNull()
  })

  it("keeps the popup previews on one line with wrapping labels and a separate rounded frame", async () => {
    await ready()
    type("a")
    const popup = menu()!
    const list = popup.firstElementChild as HTMLElement
    const option = list.querySelector('[aria-label="Argument: arg"]') as HTMLElement
    expect(popup.style.overflow).toBe("hidden")
    expect(popup.style.borderRadius).toBe("6px")
    expect(list.style.overflow).toBe("auto")
    expect((option.children[0] as HTMLElement).style.whiteSpace).toBe("nowrap")
    expect((option.children[1] as HTMLElement).style.overflowWrap).toBe("anywhere")
  })

  it.each(["alpha", "sqrt"])("synchronizes %s with history and removes all UI and markers on disable", async name => {
    const math = await ready()
    type(name)
    editor.doc.syncFromDOM()
    editor.doc.stopCapturing()
    let publishedEmptyRow = false
    const recordPublishedCompletion = () => {
      const sharedRow = sharedDOMBody(editor.doc.doc).querySelector("mrow")
      if(sharedRow instanceof Y.XmlElement && !sharedRow.length) publishedEmptyRow = true
    }
    editor.doc.doc.on("afterTransaction", recordPublishedCompletion)
    try {
      key("Enter")
      editor.doc.syncFromDOM()
    }
    finally { editor.doc.doc.off("afterTransaction", recordPublishedCompletion) }
    expect(publishedEmptyRow).toBe(false)
    expect(math.textContent).toBe(name === "alpha" ? "α" : "")
    if(name === "sqrt") expect(math.querySelector("msqrt > mrow")!.childNodes).toHaveLength(0)
    editor.doc.undo()
    expect(document.querySelector("math")!.textContent).toBe(name)
    editor.doc.redo()
    expect(document.querySelector("math")!.textContent).toBe(name === "alpha" ? "α" : "")
    editor.features.math.disable()
    expect(menu()).toBeNull()
    expect(document.querySelector("math")!.className).not.toContain("◆math")
    expect(clean()).not.toContain("◆")
  })
})
