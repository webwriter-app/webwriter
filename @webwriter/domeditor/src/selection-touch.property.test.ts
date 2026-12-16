// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import {createSelectionHarness} from "./features/selection.test-utils"
import {hasPresentationState} from "./presentation-state.js"
import {propertyOptions} from "./property.test-utils"
import {$} from "./utility"

function pointer(target: EventTarget, type: string, id: number, x: number, y: number, primary = true) {
  const event = new PointerEvent(type, {bubbles: true, composed: true, cancelable: true,
    button: 0, buttons: type === "pointerdown" || type === "pointermove" ? 1 : 0,
    pointerType: "touch", isPrimary: primary, pointerId: id, clientX: x, clientY: y})
  target.dispatchEvent(event)
  return event
}

function contact(target: EventTarget, ...ids: number[]) {
  const event = new Event("touchstart", {bubbles: true, composed: true, cancelable: true})
  Object.defineProperty(event, "touches", {value: ids.map(identifier => ({identifier}))})
  target.dispatchEvent(event)
  expect(event.defaultPrevented).toBe(false)
}

type Delta = [number, number]
const displacement = fc.integer({min: -9, max: 9})
const shift = fc.oneof(fc.constant<Delta>([0, 0]), fc.tuple(displacement, displacement))
const attempt = fc.record({
  id: fc.constantFrom(7, 11), right: fc.boolean(),
  moves: fc.array(shift, {maxLength: 3}), release: shift,
  interruption: fc.constantFrom("none", "scroll", "pointercancel", "lostpointercapture",
    "secondPointer", "secondTouch", "replacement", "adoption", "foreignCancel", "blur"),
})
// Once a contact has left the tap radius, returning to the origin cannot revive it.
const withinTap = ([x, y]: Delta) => x * x + y * y <= 8 * 8

it("commits only completed single-touch taps and preserves the directed range through interrupted contacts", () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor, feature} = setup()
  const originalHit = Object.getOwnPropertyDescriptor(document, "caretPositionFromPoint")
  try {
    editor.setTouchKeyboardPreference(true)
    document.body.innerHTML = "<section><p><b>hello</b><!--keep--><i>world</i></p><p><span>replace</span></p></section>"
    editor.doc.syncFromDOM()
    const paragraph = document.querySelector("p")!
    const left = paragraph.querySelector("b")!.firstChild!, right = paragraph.querySelector("i")!.firstChild!
    const rect = new DOMRect(0, 20, 120, 20)
    vi.spyOn(paragraph, "getBoundingClientRect").mockReturnValue(rect)
    vi.spyOn(Range.prototype, "getBoundingClientRect").mockReturnValue(rect)
    // Two 60px text runs on the first line and a replaceable target on the next.
    Object.defineProperty(document, "caretPositionFromPoint", {configurable: true, value: (x: number, y: number) => ({
      offsetNode: y > 50 ? document.querySelector("span")!.firstChild : x < 60 ? left : right,
      offset: Math.floor((x % 60) / 10),
    })})
    const post = vi.spyOn(editor, "postHostMessage")
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {})
    const selection = document.getSelection()!
    const original = document.body.innerHTML, authored = editor.toHTML(true)
    const fresh = {id: 7, right: false, moves: [] as Delta[], release: [0, 0] as Delta, interruption: "none"} as const
    fc.assert(fc.property(fc.boolean(), fc.array(attempt, {minLength: 1, maxLength: 4}), (backward, trace) => {
      let anchor = backward ? right : left, focus = backward ? left : right
      let start = backward ? 4 : 1, end = backward ? 1 : 4, accepted = 0
      // Happy DOM dispatches selectionchange before assigning direction.
      $.isSettingRanges = true
      try { selection.setBaseAndExtent(anchor, start, focus, end) }
      finally { $.isSettingRanges = false }
      feature.processSelection(false, {scrollIntoView: false})
      post.mockClear()
      scroll.mockClear()
      const check = () => {
        expect(selection.anchorNode).toBe(anchor)
        expect(selection.focusNode).toBe(focus)
        expect([selection.anchorOffset, selection.focusOffset]).toEqual([start, end])
        expect(selection.toString()).toBe(accepted ? "" : "elloworl")
        expect($.isBackwards).toBe(backward && !accepted)
        expect(feature.isInDragSelection).toBe(false)
        expect(feature.dragAnchor).toBeNull()
        expect(feature.captureSelectedElement).toBeNull()
        expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(accepted > 0)
        const requests = post.mock.calls.map(([message]) => message).filter(m => "type" in m && m.type === "editor-text-entry")
        expect(requests).toEqual(Array(accepted).fill({type: "editor-text-entry", pointerType: "touch"}))
        expect(scroll).not.toHaveBeenCalled()
        expect(document.body.innerHTML).toBe(original)
      }
      // Reusing the final pointer ID must work even after a cancellation.
      const last = trace.at(-1)!
      for(const step of [...trace, {...fresh, id: last.id, right: !last.right}]) {
        const {id, interruption, moves, release} = step
        const x = step.right ? 80 : 20
        const stale = interruption === "replacement" || interruption === "adoption"
        const target = stale ? document.querySelector("span")! : paragraph
        const y = stale ? 70 : 30
        expect(pointer(target, "pointerdown", id, x, y).defaultPrevented).toBe(true)
        contact(target, id)
        check()
        for(const [dx, dy] of moves) {
          expect(pointer(target, "pointermove", id, x + dx, y + dy).defaultPrevented).toBe(false)
          check()
        }
        if(interruption === "scroll") document.dispatchEvent(new Event("scroll"))
        else if(interruption === "blur") window.dispatchEvent(new Event("blur"))
        else if(stale) {
          target.replaceWith(target.cloneNode(true))
          // An adopted target can still be connected, but belongs to a different editor.
          if(interruption === "adoption") document.implementation.createHTMLDocument("").body.append(target)
        }
        else if(interruption === "secondTouch") contact(target, id, id + 1)
        else if(interruption === "secondPointer") {
          pointer(target, "pointerdown", id + 1, x + 20, y, false)
          pointer(target, "pointerup", id + 1, x + 20, y, false)
        }
        else if(interruption === "foreignCancel") pointer(target, "pointercancel", id + 1, x, y, false)
        else if(interruption !== "none") pointer(target, interruption, id, x, y)
        check()
        // A late release, even at the original coordinates, cannot commit a cancelled tap.
        pointer(stale ? document.querySelector("span")! : target, "pointerup", id, x + release[0], y + release[1])
        if((interruption === "none" || interruption === "foreignCancel") && [...moves, release].every(withinTap)) {
          anchor = focus = step.right ? right : left
          start = end = release[0] < 0 ? 1 : 2
          accepted++
        }
        check()
      }
    }), {...propertyOptions(16), examples: [
      [true, [{...fresh, moves: [[8, 1], [0, 0]]}, {...fresh, interruption: "scroll"}, {...fresh, release: [0, 8]}]],
      [false, [{...fresh, interruption: "secondTouch"}, {...fresh, interruption: "secondPointer"},
        {...fresh, interruption: "pointercancel"}]],
      [true, [{...fresh, interruption: "replacement"}, {...fresh, interruption: "foreignCancel", release: [-3, 3]}]],
      [false, [{...fresh, interruption: "adoption"}]],
      [true, [{...fresh, interruption: "lostpointercapture"}, {...fresh, release: [-8, 1]},
        {...fresh, moves: [[0, -8], [-8, 0]], release: [7, 3]}]],
    ]})
    feature.disable()
    expect(feature.selectionCaret).toBeNull()
    expect(hasPresentationState(document.body, "touch-caret-visible")).toBe(false)
    expect(document.body.innerHTML).toBe(original)
    editor.doc.flushDOMChanges()
    expect(editor.toHTML(true)).toBe(authored)
  }
  finally {
    if(originalHit) Object.defineProperty(document, "caretPositionFromPoint", originalHit)
    else Reflect.deleteProperty(document, "caretPositionFromPoint")
    teardown()
  }
})

const cancellations = ["second contact", "scroll", "blur", "lostpointercapture"]
it.each(cancellations)("discards a shadow control's pending touch capture after %s", reason => {
  const {setup, teardown, el} = createSelectionHarness(vi)
  const {feature} = setup()
  try {
    const widget = el("tap-widget")
    const button = document.createElement("button")
    widget.attachShadow({mode: "open"}).append(button)
    feature.selectElement(widget)
    const original = document.body.innerHTML
    for(const interrupted of [true, false]) {
      expect(pointer(button, "pointerdown", 7, 20, 30).defaultPrevented).toBe(false)
      contact(button, 7)
      if(interrupted) {
        if(reason === "second contact") contact(button, 7, 8)
        else if(reason === "scroll") document.dispatchEvent(new Event("scroll"))
        else if(reason === "blur") window.dispatchEvent(new Event("blur"))
        else pointer(button, "lostpointercapture", 7, 20, 30)
      }
      pointer(button, "pointerup", 7, 20, 30)
      // Releasing implicit pointer capture after a real tap still allows the click.
      if(!interrupted) pointer(button, "lostpointercapture", 7, 20, 30)
      expect(feature.captureSelectedElement).toBeNull()
      const click = new MouseEvent("click", {bubbles: true, composed: true, cancelable: true})
      button.dispatchEvent(click)
      expect(click.defaultPrevented).toBe(false)
      expect(feature.captureSelectedElement).toBe(interrupted ? null : widget)
      if(interrupted) expect($.selectedElement).toBe(widget)
      expect(feature.isInDragSelection).toBe(false)
      expect(document.body.innerHTML).toBe(original)
    }
  }
  finally { teardown() }
})
