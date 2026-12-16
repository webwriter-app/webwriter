// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it} from "vitest"
import {propertyOptions} from "./property.test-utils"
import {Schema} from "./schema"

it("recognizes exactly one leading summary followed by flow content, ignoring processing instructions", () => {
  const schema = new Schema()
  const child = fc.constantFrom("summary", "div", "p", "blockquote", "pi")
  fc.assert(fc.property(fc.array(child, {maxLength: 9}), children => {
    const details = document.createElement("details")
    for(const name of children) {
      details.append(name === "pi" ? document.createProcessingInstruction("ww-grouping", "one") : document.createElement(name))
    }
    const visible = children.filter(name => name !== "pi")
    const valid = visible[0] === "summary" && !visible.slice(1).includes("summary")
    expect(schema.isContentValid(details)).toBe(valid)
  }), propertyOptions(100))
})

it("matches widget sequences, choices and repetitions without rewriting existing light DOM", () => {
  const schema = new Schema()
  const repeat = fc.constantFrom("?", "*", "+", "{1,3}", "{2,}")
  // Mix near-valid words with unrestricted orders, including unknown children.
  const word = fc.oneof(
    fc.tuple(fc.string({unit: fc.constantFrom("a", "b"), maxLength: 5}), fc.boolean())
      .map(([body, footer]) => "h" + body + (footer ? "f" : "")),
    fc.string({unit: fc.constantFrom("h", "a", "b", "f", "x"), maxLength: 8}),
  )
  fc.assert(fc.property(repeat, word, (count, sequence) => {
    schema.extendWidgets([
      {tagName: "x-quiz", editingConfig: {content: `x-h (x-a | x-b)${count} x-f?`}},
      ...["x-h", "x-a", "x-b", "x-f"].map(tagName => ({tagName, editingConfig: {group: ""}})),
    ])
    const widget = document.createElement("x-quiz")
    widget.innerHTML = '<script type="application/json">{"ok":true}</script>'
    for(const letter of sequence) widget.append("\n", document.createComment("keep"), document.createElement(`x-${letter}`))
    const authored = widget.innerHTML
    expect(schema.isContentValid(widget)).toBe(new RegExp(`^h[ab]${count}f?$`).test(sequence))
    schema.checkAndCorrect(widget, true)
    expect(widget.innerHTML).toBe(authored)
  }), propertyOptions(100))
})
