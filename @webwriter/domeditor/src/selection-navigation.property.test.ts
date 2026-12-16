// @vitest-environment happy-dom
import fc from "fast-check"
import {afterEach, expect, it, vi} from "vitest"
import {createSelectionHarness, press} from "./features/selection.test-utils"
import {hasPresentationState} from "./presentation-state.js"
import {editorTrace, propertyOptions} from "./property.test-utils"
import {$} from "./utility"

const {setup, teardown} = createSelectionHarness(vi)
afterEach(teardown)

const atom = fc.constantFrom("<img>", "<video></video>", "<hr>", "<audio></audio>", "<input>",
  "<picture><img></picture>", "<nav-widget><p>Private</p></nav-widget>", "<svg><circle r='2'></circle></svg>")
const separator = fc.constantFrom("", "<!--keep-->", "\n", "\n<!--keep--> ")
const objects = fc.array(fc.tuple(atom, separator), {minLength: 1, maxLength: 4})

function mount(items: [string, string][], backward: boolean, nested = false) {
  const content = items.map(([html, gap]) => nested ? "<blockquote>" + gap + html + "</blockquote>" : gap + html)
  document.body.innerHTML = "<p><b>Before</b></p>" + content.join("") + items[0][1] + "<p><b>After</b></p>"
  const leaves = Array.from(document.body.children).slice(1, -1).map(node => nested ? node.firstElementChild! : node)
  if(backward) leaves.reverse()
  const paragraphs = document.querySelectorAll("b")
  const origin = paragraphs[Number(backward)].firstChild as Text
  const destination = paragraphs[Number(!backward)].firstChild as Text
  return {leaves, origin, destination}
}

function arrow(backward: boolean, vertical: boolean) {
  if(vertical) return backward ? "ArrowUp" : "ArrowDown"
  return backward ? "ArrowLeft" : "ArrowRight"
}

it("traverses text, whole objects and gaps without skipping a stop or entering a private subtree", editorTrace, () => {
  setup()
  fc.assert(fc.property(objects, fc.boolean(), fc.boolean(), fc.nat(3), (items, backward, vertical, turn) => {
    const {leaves, origin, destination} = mount(items, backward)
    const key = arrow(backward, vertical)
    $.move(origin, 2)
    // The browser owns ordinary movement within text. Only check delegation.
    expect(press(arrow(backward, false)).defaultPrevented).toBe(false)
    $.move(origin, backward ? 0 : origin.length)
    const authored = document.body.innerHTML
    for(const [index, leaf] of leaves.entries()) {
      const offset = Array.from(document.body.childNodes).indexOf(leaf)
      const select = () => {
        expect(press(key).defaultPrevented).toBe(true)
        expect($.selectedElement).toBe(leaf)
        expect([$.anchorOffset, $.focusOffset]).toEqual([offset, offset + 1])
        expect(hasPresentationState(leaf, "element-selected")).toBe(true)
        expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(false)
      }
      const exit = (back: boolean) => {
        expect(press(arrow(back, vertical)).defaultPrevented).toBe(true)
        expect($.isGapSelection).toBe(true)
        expect($.anchor).toBe(document.body)
        expect($.anchorOffset).toBe(offset + Number(!back))
        expect(hasPresentationState(leaf, "element-selected")).toBe(false)
        expect(hasPresentationState(document.body, "gap-caret-visible")).toBe(true)
      }
      select()
      if(index === turn % leaves.length) { exit(!backward); select() }
      exit(backward)
    }
    // Vertical gap navigation enters the neighboring paragraph explicitly.
    expect(press(arrow(backward, true)).defaultPrevented).toBe(true)
    expect($.anchor).toBe(destination)
    expect($.anchorOffset).toBe(0)
    expect($.isEmpty).toBe(true)
    expect(document.body.innerHTML).toBe(authored)
  }), propertyOptions(10))
})

it("extends over one object per Shift-arrow and reverses to the original caret", editorTrace, () => {
  const {editor, feature} = setup()
  const route = fc.record({backward: fc.boolean(), fromText: fc.boolean(), vertical: fc.boolean(), nested: fc.boolean()})
  fc.assert(fc.property(objects, route, (items, {backward, fromText, vertical, nested}) => {
    const {leaves, origin} = mount(items, backward, nested)
    const anchor = fromText ? origin : document.body
    const textOffset = vertical ? 2 : backward ? 0 : origin.length
    const offset = fromText ? textOffset : backward ? anchor.childNodes.length - 1 : 1
    $.move(anchor, offset)
    feature.processSelection()
    const authored = document.body.innerHTML
    let count = 0
    for(const returning of [false, true]) {
      const key = arrow(backward !== returning, vertical)
      for(let i = 0; i < leaves.length; i++) {
        expect(press(key, {shiftKey: true}).defaultPrevented).toBe(true)
        count += returning ? -1 : 1
        if(count === leaves.length) document.dispatchEvent(new Event("selectionchange"))
        expect($.anchor).toBe(anchor)
        expect($.anchorOffset).toBe(offset)
        expect($.isEmpty).toBe(count === 0)
        expect($.isBackwards).toBe(count > 0 && backward)
        if(count) {
          const crossed = leaves[returning ? count : count - 1]
          const index = Array.from(crossed.parentNode!.childNodes).indexOf(crossed)
          expect($.focus).toBe(crossed.parentNode)
          expect($.focusOffset).toBe(index + Number(backward === returning))
        }
        expect(leaves.map(node => hasPresentationState(node, "atomic-range-selected"))).toEqual(leaves.map((_, i) => i < count))
        expect(editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')).toHaveLength(count)
      }
    }
    expect(document.body.innerHTML).toBe(authored)
  }), {...propertyOptions(12), examples: [
    [[["<img>", "<!--keep-->"]], {backward: false, fromText: false, vertical: false, nested: false}],
    [[["<video></video>", ""]], {backward: true, fromText: true, vertical: true, nested: false}],
    [[["<img>", "\n"], ["<hr>", ""]], {backward: true, fromText: true, vertical: false, nested: true}],
  ]})
})

it("recomputes the nearest object when a peer inserts one inside a Shift selection", () => {
  const {feature} = setup()
  const {origin, leaves: [image]} = mount([["<img>", "<!--keep-->"]], false)
  $.move(origin, origin.length)
  expect(press("ArrowRight", {shiftKey: true}).defaultPrevented).toBe(true)
  const inserted = document.createElement("video")
  image.before(inserted)
  // Install the remapped endpoint explicitly. Happy DOM does not shift this
  // parent offset when insertBefore prepends another sibling.
  $.selectRange(origin, origin.length, document.body, Array.from(document.body.childNodes).indexOf(image) + 1)
  feature.processSelection()
  expect(press("ArrowLeft", {shiftKey: true}).defaultPrevented).toBe(true)
  expect($.isEmpty).toBe(false)
  expect(hasPresentationState(inserted, "atomic-range-selected")).toBe(true)
  expect(hasPresentationState(image, "atomic-range-selected")).toBe(false)
  expect(press("ArrowLeft", {shiftKey: true}).defaultPrevented).toBe(true)
  expect($.isEmpty).toBe(true)
  expect($.anchor).toBe(origin)
  expect($.anchorOffset).toBe(origin.length)
})

it("does not collapse a different text selection after a vertical jump", () => {
  setup()
  const {origin} = mount([["<img>", ""]], false)
  $.move(origin, 2)
  expect(press("ArrowDown", {shiftKey: true}).defaultPrevented).toBe(true)
  $.selectRange(origin, 1, document.body, 2)
  expect(press("ArrowUp", {shiftKey: true}).defaultPrevented).toBe(true)
  expect($.anchor).toBe(origin)
  expect($.anchorOffset).toBe(1)
  expect(document.getSelection()!.toString()).toBe(origin.data.slice(1))
})
