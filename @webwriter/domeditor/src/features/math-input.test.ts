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
