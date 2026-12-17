import {mathGreekLetters} from "./math-input"
import {getWidgetSurface} from "./document-template"

/** Formula tools describe commands, never a second document representation. */
export const MATH_NAMESPACE = "http://www.w3.org/1998/Math/MathML"

/** Accept a standalone presentation fragment, never executable or foreign content. */
export function parseMathFragment(source: string): Element | null {
  const parsed = new DOMParser().parseFromString(source, "application/xml")
  const math = parsed.documentElement
  const allowed = new Set([...mathRowNames, ...mathTokenNames, ...Object.keys(mathArity),
    "mspace", "mtable", "mtr", "mmultiscripts", "mprescripts", "none"])
  if(math?.localName !== "math" || !math.children.length || parsed.querySelector("parsererror")) return null
  for(const element of [math, ...math.querySelectorAll("*")]) {
    if(element.namespaceURI !== MATH_NAMESPACE || !allowed.has(element.localName)) return null
    for(const attribute of element.attributes) {
      if(/^on/i.test(attribute.name) || /href|src/i.test(attribute.localName)
        || attribute.name === "style" && /url\s*\(|@import|expression\s*\(/i.test(attribute.value)) return null
    }
  }
  return math
}

export function inlineMathRoot(node: Node | null) {
  const root = mathRoot(node)
  return root && root.getAttribute("display") !== "block" ? root : null
}

/** Reuse neighboring prose for inline edges instead of adding a parent stop. */
export function mathOutsidePoint(math: Element, after = false) {
  if(!math.parentNode) return null
  let neighbor = after ? math.nextSibling : math.previousSibling
  while(neighbor?.nodeType === Node.COMMENT_NODE) neighbor = after ? neighbor.nextSibling : neighbor.previousSibling
  // Range.insertNode leaves empty split text at paragraph edges. Chromium
  // paints a caret there but redirects native typing into the formula.
  // Use the parent boundary so the editor can insert prose outside MathML.
  if(math.getAttribute("display") !== "block" && neighbor instanceof Text && neighbor.length) {
    return {node: neighbor as Node, offset: after ? 0 : neighbor.length}
  }
  return {node: math.parentNode, offset: Array.from(math.parentNode.childNodes).indexOf(math) + (after ? 1 : 0)}
}

/** The padding around a formula addresses the surrounding document. */
export function mathBoundaryPoint(math: Element, x: number, y: number,
  box?: {width: number, height: number, toLocal: DOMMatrixReadOnly}) {
  if(!math.parentNode || mathRoot(math) !== math) return null
  const bounds = box ?? math.getBoundingClientRect()
  if(!bounds.width || !bounds.height) return null
  const point = "toLocal" in bounds ? bounds.toLocal.transformPoint({x, y}) : {x: x - bounds.left, y: y - bounds.top}
  const block = math.getAttribute("display") === "block"
  const rtl = getComputedStyle(math).direction === "rtl"
  const start = block ? point.y <= 2 : point.y < 0 || point.y <= bounds.height && (rtl ? point.x >= bounds.width - 2 : point.x <= 2)
  const end = block ? point.y >= bounds.height - 2 : point.y > bounds.height || point.y >= 0 && (rtl ? point.x <= 2 : point.x >= bounds.width - 2)
  if(!start && !end) return null
  return mathOutsidePoint(math, !start)
}
export type MathSelectionState = {active: true, display: "inline" | "block"}
export type MathTool = {label: string, title: string, command: string}

const symbols = (text: string): MathTool[] => [...text].map(label => ({label, title: label, command: `text:${label}`}))
const structure = (name: string, label: string, title: string): MathTool => ({label, title, command: `structure:${name}`})
export const mathStructureOptions: MathTool[] = [
  structure("frac", "□/□", "Fraction"), structure("square", "x²", "Square"),
  structure("sup", "xⁿ", "Power"), structure("sub", "xₙ", "Subscript"),
  structure("sqrt", "√□", "Square root"), structure("root", "ⁿ√□", "Root"),
  structure("abs", "|□|", "Absolute value"), structure("paren", "(□)", "Parentheses"),
  structure("binom", "(ⁿₖ)", "Binomial coefficient"), structure("matrix", "[▦]", "Matrix"),
  ...[["sum", "∑"], ["prod", "∏"], ["int", "∫"], ["bigcup", "⋃"], ["bigcap", "⋂"]]
    .map(([name, label]) => structure(name, label, {sum: "Sum", prod: "Product", int: "Integral", bigcup: "Big union", bigcap: "Big intersection"}[name]!)),
]
export const insertMathStructureButtons = mathStructureOptions.map(option => ({
  label: option.title,
  action: `insert-math:${option.command.slice("structure:".length)}`,
  iconText: option.label,
}))
export const mathToolGroups: {label: string, options: MathTool[]}[] = [
  {label: "Structures", options: mathStructureOptions},
  {label: "Numbers and constants", options: symbols("0123456789.πℯⅈ∞ℕℤℚℝℂ")},
  {label: "Operators", options: symbols("+-−×÷=<>≤≥≠≈±⋯()[]{},′∈∉∪∩⊂∖∅∧∨¬⇒⇔≡∘!")},
  {label: "Functions", options: ["sin", "cos", "tan", "ln", "log"].map(name => ({label: name, title: name, command: `function:${name}`}))},
  {label: "Greek letters", options: symbols("αβγδεϵζηθϑικλμνξπρϱσςτυφϕχψωΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ")},
  {label: "Letters", options: symbols("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ")},
]

export const mathCommandAliases: Record<string, string> = {
  frac: "structure:frac", sqrt: "structure:sqrt", root: "structure:root", binom: "structure:binom",
  sum: "structure:sum", prod: "structure:prod", int: "structure:int", bigcup: "structure:bigcup", bigcap: "structure:bigcap",
  abs: "structure:abs", matrix: "structure:matrix",
  ...Object.fromEntries(["sin", "cos", "tan", "ln", "log"].map(name => [name, `function:${name}`])),
  ...Object.fromEntries(Object.entries({...mathGreekLetters, NN: "ℕ", ZZ: "ℤ", QQ: "ℚ", RR: "ℝ", CC: "ℂ", e: "ℯ", i: "ⅈ", infinity: "∞", times: "×", le: "≤", ge: "≥", ne: "≠"}).map(([name, value]) => [name, `text:${value}`])),
}

export const mathTokenNames = new Set(["mi", "mn", "mo", "mtext", "ms"])
export const emptyMath = (node: Node): boolean => node instanceof Text ? !node.data.trim()
  : node instanceof Element && node.namespaceURI === MATH_NAMESPACE
    && (node.localName === "math" || node.localName === "mrow" || node.localName === "mstyle" || mathTokenNames.has(node.localName))
    && Array.from(node.childNodes).every(emptyMath)
export const mathRowNames = new Set(["math", "mrow", "msqrt", "mtd", "mstyle", "mpadded", "mphantom", "merror", "menclose"])
export const mathArity: Record<string, number> = {mfrac: 2, mroot: 2, msup: 2, msub: 2, msubsup: 3, mover: 2, munder: 2, munderover: 3}
export const mathElement = (name: string, ...children: (Node | string)[]) => {
  const element = document.createElementNS(MATH_NAMESPACE, name)
  element.append(...children)
  return element
}

export function mathRoot(node: Node | null): Element | null {
  let element = node instanceof Element ? node : node?.parentElement
  let root: Element | null = null
  while(element && element !== document.body) {
    // A layout's public surface exposes authored content. Nested widgets
    // still own their internal mathematics.
    if(element.localName.includes("-") || element.hasAttribute("is")) {
      if(root && element === getWidgetSurface(element)) break
      return null
    }
    if(element.namespaceURI === MATH_NAMESPACE && element.localName === "math") root = element
    element = element.parentElement
  }
  return root && document.body.contains(root) ? root : null
}

export function mathTokenType(text: string) {
  return /^[\d.]+$/u.test(text) ? "mn" : /^[\p{L}\p{Nl}]+$/u.test(text) ? "mi" : /^\s+$/u.test(text) ? "mtext" : "mo"
}
