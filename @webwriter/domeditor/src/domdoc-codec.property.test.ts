// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import * as Y from "yjs"
import {SharedDOMDoc} from "./domdoc"
import {propertyOptions} from "./property.test-utils"

const name = fc.stringMatching(/^[a-z]{1,8}$/)
const value = fc.string({unit: fc.constantFrom("a", "Ω", "漢", "😊", "\u0301", "&", "<", ">", '"', " ", "\n"), maxLength: 16})
const part = fc.record({
  suffix: name, data: value, label: value,
  attribute: fc.constantFrom("__domeditor_node_kind", "__domeditor_namespace", "__domeditor_qualified_name",
    "__domeditor_minimum_repair", "__domeditor_namespaced_attribute__x", "__domeditor_user_attribute__x"),
  element: fc.constantFrom<[string | null, string]>(
    ["http://www.w3.org/2000/svg", "linearGradient"],
    ["http://www.w3.org/1998/Math/MathML", "mi"],
    ["urn:example:widget", "w:Part"],
    [null, "part"],
  ),
  template: fc.boolean(),
})

// HTML strings lose PI targets and arbitrary namespaces. Exercise the DOM
// codec through a real binary update and compare the nodes directly.
it("round-trips namespaced light DOM, reserved attributes, comments and processing instructions via Yjs", () => {
  fc.assert(fc.property(fc.array(part, {minLength: 1, maxLength: 6}), parts => {
    const root = document.createElement("main")
    for(const {suffix, data, label, element: [namespace, localName], attribute, template} of parts) {
      const widget = document.createElement(`x-${suffix}`)
      const child = document.createElementNS(namespace, localName)
      child.setAttribute(attribute, label)
      child.setAttribute(`data-${suffix}`, data)
      child.setAttributeNS("urn:example:attributes", `x:${suffix}`, label)
      child.append(data, document.createComment(label), document.createProcessingInstruction(`ww-${suffix}`, data))
      if(template) {
        const container = document.createElement("template")
        container.content.append(child)
        widget.append(container)
      }
      else widget.append(child)
      root.append(widget)
    }

    const authored = root.innerHTML
    const source = new SharedDOMDoc(undefined, undefined, [], ["◆"], {root})
    const ydoc = new Y.Doc()
    let peer: SharedDOMDoc | undefined
    try {
      Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(source.doc))
      const copy = document.createElement("main")
      peer = new SharedDOMDoc(undefined, undefined, [], ["◆"], {root: copy, ydoc})
      expect(root.innerHTML).toBe(authored)
      expect(copy.isEqualNode(root), copy.innerHTML).toBe(true)
      // A template's inert document fragment is outside its childNodes.
      const templates = copy.querySelectorAll("template")
      root.querySelectorAll("template").forEach((template, index) => {
        expect(templates[index].content.isEqualNode(template.content)).toBe(true)
      })
    }
    finally {
      source.destroy()
      if(peer) peer.destroy()
      else ydoc.destroy()
    }
  }), propertyOptions(60))
})
