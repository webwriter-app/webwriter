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

describe("DOM MathML editing (continued)", () => {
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

  it.each(["inline", "block"])("deletes a whole %s formula and leaves the caret between its neighbors", display => {
    for(const select of ["node", "contents"]) for(const direction of ["Backspace", "Delete"]) {
      const math = load("<mrow><mi>x</mi><mo>+</mo><mi>y</mi></mrow>")
      math.setAttribute("display", display)
      const paragraph = math.parentElement!
      if(display === "block") editor.features.selection.captureElement(math, {preserveNativeSelection: true})
      if(select === "node") math.querySelector("mo")!.dispatchEvent(new MouseEvent("click", {bubbles: true, detail: 2}))
      else key("a", isOnApple() ? {metaKey: true} : {ctrlKey: true})
      expect(key(direction).defaultPrevented).toBe(true)
      expect(math.isConnected).toBe(false)
      expect(paragraph.textContent).toBe("Before  after")
      expect($.isEmpty).toBe(true)
      expect($.anchor).toBe(paragraph)
      expect($.anchorOffset).toBe(1)
      expect(editor.features.math.activeMath).toBeNull()
    }
  })

  it("keeps the formula when deleting a partial selection or replacing all its contents", () => {
    const math = load("<mi>x</mi><mo>+</mo><mi>y</mi>")
    document.getSelection()!.setBaseAndExtent(math, 1, math, 3)
    key("Backspace")
    expect(math.textContent).toBe("x")
    key("a", isOnApple() ? {metaKey: true} : {ctrlKey: true})
    key("2")
    expect(math.isConnected).toBe(true)
    expect(math.textContent).toBe("2")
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
