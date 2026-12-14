import {$} from "../utility"
import {MATH_NAMESPACE} from "../math"

export function loadMath(html = "<mrow></mrow>") {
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

export function dispatchMathKey(value: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {key: value, bubbles: true, cancelable: true, ...options})
  document.dispatchEvent(event)
  return event
}
