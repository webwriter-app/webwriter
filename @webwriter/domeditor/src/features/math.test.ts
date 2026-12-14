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
import {dispatchMathKey as key, loadMath as load} from "./math.test-utils"

let editor: DOMEditor
const command = (value: string) => editor.features.math.execute(value)
const clean = () => editor.toHTML(true)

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
