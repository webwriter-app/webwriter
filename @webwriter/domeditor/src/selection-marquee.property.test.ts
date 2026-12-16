// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import * as Y from "yjs"
import {createSelectionHarness, press} from "./features/selection.test-utils"
import {hasPresentationState} from "./presentation-state.js"
import {propertyOptions} from "./property.test-utils"
import {$} from "./utility"

type Point = {x: number, y: number}
const point = (x: number, y = x) => ({x, y})
const cursor: fc.Arbitrary<Point> = fc.record({
  x: fc.constantFrom(60, 80, 100, 139, 140, 160, 205, 260, 305, 320, 360),
  y: fc.constantFrom(60, 80, 100, 139, 140, 155, 160, 200, 250, 260, 300),
})
const step = fc.oneof(
  fc.record({kind: fc.constant("move"), at: cursor}),
  fc.record({kind: fc.constant("scroll"), at: fc.record({x: fc.integer({min: -60, max: 60}), y: fc.integer({min: -60, max: 60})})}),
  fc.record({kind: fc.constantFrom("pointermove", "pointerup", "pointercancel", "lostpointercapture"), at: cursor}),
)
const gesture = fc.record({
  owner: fc.constantFrom("mouse", "pen"),
  start: fc.constantFrom(point(80), point(360, 300), point(80, 300), point(360, 80), point(200)),
  first: cursor, steps: fc.array(step, {maxLength: 5}), pendingScroll: fc.boolean(),
  ending: fc.constantFrom("pointerup", "pointerup", "pointerup", "pointercancel", "lostpointercapture", "Escape", "blur", "buttons-released"),
  release: cursor,
})

// In page coordinates the press stays fixed. The pointer's position in the
// page changes on scroll. Both extremes of each item must fit on both axes.
const between = (v: number, a: number, b: number) => (v - a) * (v - b) <= 0
const bounds = [
  [100, 100, 40, 40], [260, 120, 60, 35], [100, 215, 40, 35], [240, 225, 65, 35], [160, 132, 0, 20],
]

it.each(["canvas", "slides"])("tracks %s marquees across reversals, scrolling and competing mouse and pen events", mode => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor, feature} = setup()
  try {
    const canvas = mode === "canvas"
    const content = "<p>Alpha</p><p>Beta</p><p><strong>Gamma</strong></p><custom-box>Delta</custom-box><p>Empty</p>"
    document.body.className = "ww-" + mode
    document.body.innerHTML = canvas ? content
      : '<div class="ww-slides-viewport"><section class="ww-slide">' + content + '<nav class="ww-slide-directions">Next</nav></section></div>'
    const root = canvas ? document.body : document.querySelector<HTMLElement>(".ww-slide")!
    const scrollTarget = canvas ? document : root.parentElement!
    if(canvas) editor.features.canvas.refresh()
    else editor.features.slides.actions.navigateSlides({type: "navigateSlides", operation: "actual-size"})
    const surface = canvas ? editor.appendix.querySelector("slot:not([name])")! : root
    let viewport = point(0)
    vi.spyOn(surface, "getBoundingClientRect").mockImplementation(() => new DOMRect(-viewport.x, -viewport.y, 1280, 720))
    const items = bounds.map(([x, y, width, height], i) => {
      const element = root.children[i]
      vi.spyOn(element, "getBoundingClientRect").mockImplementation(() => new DOMRect(x - viewport.x, y - viewport.y, width, height))
      return {element, x, y, width, height}
    })
    if(!canvas) vi.spyOn(root.querySelector("nav")!, "getBoundingClientRect").mockReturnValue(new DOMRect(105, 105, 10, 10))
    const frames = new Map<number, FrameRequestCallback>()
    let id = 0
    vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(callback => { frames.set(++id, callback); return id })
    vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(token => { frames.delete(token) })
    const tick = () => { for(const [token, callback] of [...frames]) if(frames.delete(token)) callback(0) }
    const native = document.getSelection()!
    const text = items[0].element.firstChild!
    editor.doc.syncFromDOM()
    const html = editor.toHTML(true), mirror = Y.encodeStateAsUpdate(editor.doc.doc)

    fc.assert(fc.property(gesture, ({owner, start, first, steps, pendingScroll, ending, release}) => {
      const pointer = (type: string, at: Point, foreign = false, buttons = type === "pointermove" || type === "pointerdown" ? 1 : 0) => {
        const mouse = (owner === "mouse") !== foreign
        const target = type === "pointerdown" ? root : document.body
        target.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, pointerId: mouse ? 1 : 2,
          pointerType: mouse ? "mouse" : "pen", isPrimary: true, button: type === "pointermove" ? -1 : 0,
          buttons, clientX: at.x, clientY: at.y}))
      }
      viewport = point(0)
      let current = start
      const enclosed = () => items.filter(({x, y, width, height}) =>
        width > 0 && height > 0 && [x, x + width].every(v => between(v, start.x, current.x + viewport.x))
          && [y, y + height].every(v => between(v, start.y, current.y + viewport.y)))
        .map(item => item.element)
      const checkText = () => {
        expect(native.anchorNode === text && native.focusNode === text).toBe(true)
        expect([native.anchorOffset, native.focusOffset]).toEqual([3, 1])
      }
      const checkBox = (active: boolean) => {
        expect(feature.isBoxSelectingOn(root)).toBe(active)
        expect(feature.isInDragSelection).toBe(active)
        expect(hasPresentationState(document.body, "box-selecting")).toBe(active)
        expect(document.body.querySelector('[part~="selection-box"], [part~="box-selection-preview"]')).toBeNull()
        const boxes = editor.appendix.querySelectorAll<HTMLElement>('[part="selection-box"]')
        expect(boxes.length).toBe(Number(active))
        expect(editor.appendix.querySelectorAll('[part~="box-selection-preview"]').length).toBe(active ? enclosed().length : 0)
        if(!active) return
        const x = start.x - viewport.x, y = start.y - viewport.y
        const {left, top, width, height} = boxes[0].style
        expect([left, top, width, height].map(parseFloat)).toEqual([
          Math.min(x, current.x), Math.min(y, current.y), Math.abs(x - current.x), Math.abs(y - current.y),
        ])
        checkText()
      }

      try {
        $.selectRange(text, 3, text, 1)
        pointer("pointerdown", start)
        checkBox(true)
        pointer("pointermove", first)
        current = first
        checkBox(true)
        for(const {kind, at} of steps) {
          if(kind === "move") { current = at; pointer("pointermove", current) }
          else if(kind === "scroll") {
            viewport = at
            scrollTarget.dispatchEvent(new Event("scroll"))
            tick()
          }
          else pointer(kind, at, true) // A different pointer cannot move or end the marquee.
          checkBox(true)
        }
        // The terminal event can arrive before the queued scroll repaint.
        if(pendingScroll) {
          viewport = point(30, 20)
          scrollTarget.dispatchEvent(new Event("scroll"))
        }
        if(ending === "Escape") press("Escape")
        else if(ending === "blur") window.dispatchEvent(new Event("blur"))
        else if(ending === "buttons-released") pointer("pointermove", release, false, 0)
        else pointer(ending, release)
        checkBox(false)
        tick()
        checkBox(false)
        if(ending === "pointerup") {
          current = release
          const expected = enclosed()
          const children = Array.from(root.children)
          expect($.selectedElements.map(node => children.indexOf(node))).toEqual(expected.map(node => children.indexOf(node)))
          if(expected.length) expect($.copy().textContent).toBe(expected.map(node => node.textContent).join(""))
          else expect(native.isCollapsed && native.anchorNode === root && native.anchorOffset === 0).toBe(true)
        }
        else {
          checkText()
          // A late release after cancellation must not commit an old preview.
          pointer("pointerup", release)
          checkText()
          checkBox(false)
        }
        editor.doc.flushDOMChanges()
        expect(editor.toHTML(true)).toBe(html)
        expect(Y.encodeStateAsUpdate(editor.doc.doc)).toEqual(mirror)
      }
      finally { if(feature.isBoxSelectingOn(root)) pointer("pointercancel", current) }
    }), {...propertyOptions(18), examples: [
      [{owner: "mouse", start: point(80), first: point(160), steps: [{kind: "pointerup", at: point(60)}],
        pendingScroll: false, ending: "pointerup", release: point(160, 250)}],
      [{owner: "pen", start: point(360, 300), first: point(80), steps: [{kind: "scroll", at: point(45, 50)},
        {kind: "move", at: point(360, 300)}], pendingScroll: false, ending: "pointerup", release: point(55, 50)}],
      [{owner: "mouse", start: point(80), first: point(360, 300), steps: [], pendingScroll: true,
        ending: "pointercancel", release: point(360, 300)}],
      [{owner: "pen", start: point(80), first: point(140), steps: [], pendingScroll: true,
        ending: "pointerup", release: point(110, 230)}],
    ]})
  }
  finally { teardown() }
})
