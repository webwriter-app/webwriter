// @vitest-environment happy-dom
import fc from "fast-check"
import {afterEach, beforeEach, expect, it, vi} from "vitest"
import {createSelectionHarness, press} from "./features/selection.test-utils"
import {hasPresentationState} from "./presentation-state.js"
import {editorTrace, propertyOptions} from "./property.test-utils"
import {$, isOnApple} from "./utility"

const {setup, teardown} = createSelectionHarness(vi)
let editor: ReturnType<typeof setup>["editor"]
let feature: ReturnType<typeof setup>["feature"]
beforeEach(() => { ({editor, feature} = setup()) })
afterEach(teardown)

type Point = [Node, number]
const separator = fc.constantFrom("", "<!--keep-->", " \n ", "\n<!--keep--> ")
const offset = fc.constantFrom(0, 1, 3, 4)

function select(anchor: Point, focus: Point) {
  // Happy DOM fires selectionchange before assigning the range direction.
  $.isSettingRanges = true
  try { document.getSelection()!.setBaseAndExtent(...anchor, ...focus) }
  finally { $.isSettingRanges = false }
}

function checkSelection(anchor: Point, focus: Point, backwards: boolean) {
  const expected = document.createRange()
  const [start, end] = backwards ? [focus, anchor] : [anchor, focus]
  expected.setStart(...start)
  expected.setEnd(...end)
  const selection = document.getSelection()!
  expect(selection.rangeCount).toBe(1)
  expect(selection.anchorNode).toBe(anchor[0])
  expect(selection.focusNode).toBe(focus[0])
  expect([selection.anchorOffset, selection.focusOffset]).toEqual([anchor[1], focus[1]])
  expect($.isBackwards).toBe(backwards)
  expect(selection.toString()).toBe(expected.toString())
  expect(feature.isCaptureSelection).toBe(false)

  // Only fully covered objects get an overlay. A covered parent paints its
  // descendants as part of itself, including non-isolating child widgets.
  const hosts = Array.from(document.querySelectorAll("x-island, x-flow, x-card, audio, video, object, svg"))
  const covered = hosts.filter(host => !host.contains(anchor[0]) && !host.contains(focus[0]) && expected.intersectsNode(host))
  const highlighted = covered.filter(host => !covered.some(parent => parent !== host && parent.contains(host)))
  expect(hosts.map(host => hasPresentationState(host, "atomic-range-selected")))
    .toEqual(hosts.map(host => highlighted.includes(host)))
  expect(editor.appendix.querySelectorAll('[part~="atomic-selection-overlay"]')).toHaveLength(highlighted.length)
}

function checkNormalization(anchor: Point, focus: Point, backwards: boolean) {
  for(let pass = 0; pass < 2; pass++) {
    feature.processSelection(false, {scrollIntoView: false, refreshGraphic: false})
    checkSelection(anchor, focus, backwards)
  }
}

function edge(element: Element, before: boolean): Point {
  const range = document.createRange()
  range.selectNode(element)
  range.collapse(before)
  return [range.startContainer, range.startOffset]
}

it("double-clicks the same popup word across formatting and comments without crossing hard breaks or objects", editorTrace, () => {
  const word = fc.constantFrom("Straße", "re\u0301sume\u0301", "l’été", "σχολείο", "مرحبا", "𐐷ord")
  const boundary = fc.constantFrom("<span><br></span>", "<img>", "<x-island><b>Private</b></x-island>",
    '<span contenteditable="false">Locked</span>', '<span style="position:absolute">Other</span>', " ")
  const tag = fc.constantFrom("b", "strong", "em", "i", "u", "span")
  fc.assert(fc.property(word, fc.nat(8), tag, boundary, (value, split, mark, edge) => {
    const letters = Array.from(value), at = 1 + split % (letters.length - 1)
    const before = letters.slice(0, at).join(""), after = letters.slice(at).join("")
    document.body.innerHTML = '<p>Outside<span class="ww-popup"><button popovertarget="note">Toggle</button>'
      + '<span id="note" popover="auto"></span></span></p>'
    const popup = document.querySelector("#note")!
    for(const formatted of [false, true]) {
      const middle = formatted ? `<${mark}>${before}</${mark}><!--keep--><i>${after}</i>` : value
      popup.innerHTML = `Other${edge}<span id="word">${middle}</span>${edge}Next`
      const target = popup.querySelector("#word")!, html = popup.innerHTML
      for(const node of formatted ? [target.firstChild!.firstChild!, target.lastChild!.firstChild!] : [target.firstChild!]) {
        $.move(node, 0)
        node.parentElement!.dispatchEvent(new MouseEvent("dblclick", {button: 0, detail: 2, bubbles: true}))
        const selected = document.getSelection()!
        expect(selected.toString()).toBe(value)
        expect(target.contains(selected.anchorNode) && target.contains(selected.focusNode)).toBe(true)
        expect($.copy().textContent).toBe(value)
        expect(popup.innerHTML).toBe(html)
      }
    }
  }), {...propertyOptions(12), examples: [
    ["Straße", 0, "b", "<span><br></span>"],
    ["re\u0301sume\u0301", 1, "em", "<x-island><b>Private</b></x-island>"],
  ]})
})

it("clips directed ranges to the nearest allowed edge of nested isolating and non-isolating widgets", editorTrace, () => {
  const scope = fc.constantFrom("x-island", "x-flow")
  editor.schema.extendWidgets([
    {tagName: "x-island", editingConfig: {content: "flow*", excludedDescendants: []}},
    {tagName: "x-flow", editingConfig: {content: "flow*", isolating: false, excludedDescendants: []}},
  ])
  const scene = fc.record({
    outer: scope, left: scope, right: scope, separator,
    blocks: fc.uniqueArray(fc.integer({min: 0, max: 7}), {minLength: 2, maxLength: 2}),
    start: offset, end: offset,
  })
  fc.assert(fc.property(scene, ({outer, left, right, separator, blocks: [a, b], start, end}) => {
    const text = (i: number) => `<p><em>${i}😀z</em></p>`
    const pair = (tag: string, index: number) => `<${tag}>${text(index)}${separator}${text(index + 1)}</${tag}>`
    document.body.innerHTML = [text(0), `<${outer}>`, text(1), pair(left, 2), pair(right, 4),
      text(6), `</${outer}>`, text(7)].join(separator)
    editor.doc.flushDOMChanges()
    const hosts = document.querySelectorAll("x-island, x-flow")
    const points = Array.from(document.querySelectorAll("em"), element => element.firstChild!)
    const original = document.body.innerHTML
    // Intervals are in paragraph order. A range leaving a nested island
    // stops inside it. One entering from outside stops before the outermost.
    const regions = [[1, 6], [2, 3], [4, 5]].map(([first, last], i) => ({
      host: hosts[i], includes: (index: number) => first <= index && index <= last,
    })).filter(region => region.host.localName === "x-island")
    for(const [from, to] of [[a, b], [b, a]]) {
      const backwards = from > to
      const leaving = regions.filter(region => region.includes(from) && !region.includes(to)).at(-1)
      const entering = regions.find(region => !region.includes(from) && region.includes(to))
      const anchor: Point = [points[from], start], focus: Point = [points[to], end]
      select(anchor, focus)
      if(leaving) checkNormalization(anchor, [leaving.host, backwards ? 0 : leaving.host.childNodes.length], backwards)
      else if(entering) checkNormalization(anchor, edge(entering.host, !backwards), backwards)
      else checkNormalization(anchor, focus, backwards)
    }
    expect(document.body.innerHTML).toBe(original)
  }), {...propertyOptions(16), examples: [
    [{outer: "x-island", left: "x-island", right: "x-island", separator: "", blocks: [3, 4], start: 1, end: 3}],
    [{outer: "x-island", left: "x-flow", right: "x-flow", separator: "<!--keep-->", blocks: [0, 7], start: 0, end: 4}],
  ]})
})

const card = {tagName: "x-card", editingConfig: {content: "flow*", editableSlots: ["front", "back"]}}

function mountCard(lengths: number[], separator: string) {
  const groups = lengths.flatMap((length, run) => Array<number>(length).fill(run))
  const blocks = groups.map((run, i) => `<p slot="${run % 2 ? "back" : "front"}"><b>${String.fromCharCode(65 + i)}😀z</b></p>`)
  document.body.innerHTML = ['<p><b>Before</b></p><x-card>', ...blocks, '</x-card><p><b>After</b></p>'].join(separator)
  const host = document.querySelector("x-card")!
  host.attachShadow({mode: "open"}).innerHTML = '<slot name="front"></slot><slot name="back"></slot>'
  editor.doc.flushDOMChanges()
  return {groups, host}
}

function selectAllTwice(host: Element, start: number, end: number) {
  for(let i = 0; i < 2; i++) {
    expect(press("a", {ctrlKey: !isOnApple(), metaKey: isOnApple()}).defaultPrevented).toBe(true)
    checkSelection([host, start], [host, end], false)
  }
}

it("keeps Select All on the selected side of a slot gap and defaults to the previous slot at a caret", () => {
  editor.schema.extendWidgets([card])
  const {host} = mountCard([2, 2], "")
  for(const [focus, start, end] of [[0, 0, 2], [2, 0, 2], [4, 2, 4]]) {
    select([host, 2], [host, focus])
    checkNormalization([host, 2], [host, focus], focus < 2)
    selectAllTwice(host, start, end)
  }
})

it("confines text ranges and Select All to the anchor's contiguous named slot run", editorTrace, () => {
  editor.schema.extendWidgets([card])
  const scene = fc.record({
    lengths: fc.array(fc.integer({min: 1, max: 3}), {minLength: 3, maxLength: 4}),
    anchor: fc.nat(11), focus: fc.nat(12), start: offset, end: offset, separator,
  })
  fc.assert(fc.property(scene, ({lengths, anchor, focus, start, end, separator}) => {
    const {groups, host} = mountCard(lengths, separator)
    const points = Array.from(document.querySelectorAll("b"), element => element.firstChild!)
    const original = document.body.innerHTML
    // The anchor is slotted. The focus can also reach the two outside paragraphs.
    const from = 1 + anchor % groups.length
    let to = focus % (groups.length + 1)
    if(to >= from) to++
    const run = groups[from - 1]
    const bounds = document.createRange()
    bounds.setStartBefore(host.children[groups.indexOf(run)])
    bounds.setEndAfter(host.children[groups.lastIndexOf(run)])
    const fixed: Point = [points[from], start], moving: Point = [points[to], end]
    const boundary: Point = [host, to < from ? bounds.startOffset : bounds.endOffset]
    select(fixed, moving)
    checkNormalization(fixed, groups[to - 1] === run ? moving : boundary, to < from)
    selectAllTwice(host, bounds.startOffset, bounds.endOffset)
    expect(document.body.innerHTML).toBe(original)
  }), propertyOptions(12))
})

it("includes atomic media as a whole in either direction, leaving native start boundaries outside", () => {
  const scene = fc.record({
    tag: fc.constantFrom("audio", "video", "object", "svg"), separator, offset,
    atStart: fc.boolean(), textAfter: fc.boolean(),
  })
  fc.assert(fc.property(scene, ({tag, separator, offset, atStart, textAfter}) => {
    const fallback = tag === "svg" ? "<text>ABC</text>" : "<span>ABC</span>"
    document.body.innerHTML = ["<p>Before</p>", `<${tag}>${fallback}</${tag}>`, "<p>After</p>"].join(separator)
    editor.doc.flushDOMChanges()
    const host = document.querySelector(tag)!
    const text: Point = [document.querySelectorAll("p")[Number(textAfter)].firstChild!, offset]
    const media: Point = atStart ? [host, 0] : [host.firstChild!.firstChild!, 1]
    const original = document.body.innerHTML
    // A native paragraph selection can end at (media, 0) without entering
    // the media. Any interior text instead extends to include the whole host.
    const boundary = edge(host, atStart || textAfter)
    select(text, media)
    checkNormalization(text, boundary, textAfter)
    select(media, text)
    checkNormalization(boundary, text, !textAfter)
    expect(document.body.innerHTML).toBe(original)
  }), propertyOptions(12))
})
