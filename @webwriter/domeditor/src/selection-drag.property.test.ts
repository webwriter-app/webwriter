// @vitest-environment happy-dom
import fc from "fast-check"
import {expect, it, vi} from "vitest"
import {createSelectionHarness, press} from "./features/selection.test-utils"
import {propertyOptions} from "./property.test-utils"
import {$} from "./utility"

const gesture = fc.record({
  device: fc.constantFrom("mouse", "pen"),
  start: fc.integer({min: 2, max: 10}), shift: fc.boolean(), edge: fc.boolean(),
  steps: fc.array(fc.constantFrom("back", "forward", "origin", "page", "nested", "unrelated",
    "pointerup", "pointercancel", "lostpointercapture", "pointermove"), {maxLength: 7}),
  ending: fc.constantFrom("pointerup", "pointercancel", "lostpointercapture", "no-buttons", "blur", "contextmenu", "Escape"),
})

// A line of text split by formatting, projected onto equally spaced hit
// targets. Only the browser's coordinate lookup is simulated. The oracle
// uses absolute character positions, independent of DOM range direction.
it("keeps the original drag anchor and copies the text under the pointer across reversals and scrolling", () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor, feature} = setup()
  const originalY = Object.getOwnPropertyDescriptor(window, "scrollY")
  try {
    document.body.innerHTML = "<blockquote><p><b>abcdef</b><!--keep--><i>ghijkl</i></p></blockquote><p>unrelated</p>"
    editor.doc.syncFromDOM()
    const scroller = document.querySelector("blockquote")!, paragraph = document.querySelector("p")!
    const unrelated = document.body.lastElementChild!
    const left = paragraph.querySelector("b")!.firstChild!, right = paragraph.querySelector("i")!.firstChild!
    const content = paragraph.textContent!, html = document.body.innerHTML
    const caret = (index: number) => index < 6 ? {node: left, offset: index} : {node: right, offset: index - 6}
    const native = document.getSelection()!
    let page = 0
    Object.defineProperty(window, "scrollY", {configurable: true, get: () => page})
    const hit = vi.spyOn($, "pointFromCoords").mockImplementation((_x, y) => {
      const row = Math.round((y + window.scrollY + scroller.scrollTop - 100) / 8)
      return caret(Math.max(0, Math.min(row, content.length)))
    })
    const scroll = vi.spyOn(window, "scrollBy").mockImplementation(() => {})
    const frames = new Map<number, FrameRequestCallback>()
    let token = 0
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(fn => { frames.set(++token, fn); return token })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { frames.delete(id) })
    const tick = () => { for(const [id, fn] of [...frames]) if(frames.delete(id)) fn(0) }

    fc.assert(fc.property(gesture, ({device, start, shift, edge, steps, ending}) => {
      page = scroller.scrollTop = 0
      scroll.mockClear()
      const pointer = (type: string, row: number, foreign = false, pressed = type === "pointerdown" || type === "pointermove") => {
        const mouse = (device === "mouse") !== foreign
        const event = new PointerEvent(type, {bubbles: true, cancelable: true, isPrimary: true,
          pointerId: mouse ? 1 : 2, pointerType: mouse ? "mouse" : "pen", button: type === "pointermove" ? -1 : 0,
          buttons: pressed ? 1 : 0, shiftKey: shift, clientX: 120, clientY: 100 + 8 * row})
        const target = type === "pointerdown" ? paragraph : document.body
        target.dispatchEvent(event)
        return event
      }
      const anchor = shift ? 5 : start
      const transfer = (target: Node) => {
        const event = new Event("dragstart", {bubbles: true, cancelable: true})
        target.dispatchEvent(event)
        return event.defaultPrevented
      }
      let cursor = start, displacement = 0
      const check = (active: boolean) => {
        const focus = Math.max(0, Math.min(content.length, cursor + displacement))
        const selected = content.slice(Math.min(anchor, focus), Math.max(anchor, focus))
        expect(feature.isInDragSelection).toBe(active)
        expect(feature.dragAnchor === null).toBe(!active)
        expect(native.anchorNode === caret(anchor).node && native.focusNode === caret(focus).node).toBe(true)
        expect([native.anchorOffset, native.focusOffset]).toEqual([caret(anchor).offset, caret(focus).offset])
        expect($.isBackwards).toBe(focus < anchor)
        expect(native.toString()).toBe(selected)
        if(selected) expect($.copy().textContent).toBe(selected)
        expect(document.body.innerHTML).toBe(html)
        expect(scroll).not.toHaveBeenCalled()
      }
      $.move(left, 5)
      pointer("pointerdown", start)
      check(true)
      for(const step of ["forward", ...steps]) {
        if(step === "page" || step === "nested") {
          if(step === "page") page += 8
          else scroller.scrollTop += 8
          displacement++
          const target = step === "page" ? document : scroller
          target.dispatchEvent(new Event("scroll"))
        }
        else if(step === "unrelated") {
          hit.mockClear()
          unrelated.dispatchEvent(new Event("scroll"))
          expect(hit).not.toHaveBeenCalled()
        }
        else if(step.startsWith("pointer") || step === "lostpointercapture") {
          expect(pointer(step, 3, true).defaultPrevented).toBe(false)
        }
        else {
          cursor = step === "origin" ? start : step === "forward" ? 11 : 1
          pointer("pointermove", cursor)
          if(step === "forward") {
            // A held press can trigger a native drag of the text that was
            // just selected. Transfers from other sources remain independent.
            expect(transfer(caret(start).node)).toBe(true)
            expect(transfer(unrelated.firstChild!)).toBe(false)
            expect(transfer(paragraph)).toBe(false)
          }
        }
        tick()
        check(true)
      }
      // Queue edge scrolling and end the gesture before the next frame.
      if(edge) {
        cursor = -10
        pointer("pointermove", cursor)
        check(true)
      }
      if(ending === "blur") window.dispatchEvent(new Event("blur"))
      else if(ending === "Escape") expect(press("Escape").defaultPrevented).toBe(true)
      else if(ending === "contextmenu") document.body.dispatchEvent(new MouseEvent(ending, {bubbles: true}))
      else pointer(ending === "no-buttons" ? "pointermove" : ending, cursor, false, false)
      check(false)
      if(ending === "Escape") {
        // Chrome may keep extending its own selection until mouseup, even
        // after the editor has released capture. A foreign up cannot end it.
        pointer("pointerup", 8, true)
        press("Escape")
        pointer("pointermove", 9)
        // WebKit can deliver dragstart on the text's parent after Escape
        // releases capture. Allowing it can paste a copy on mouseup.
        expect(transfer(caret(start).node.parentNode!)).toBe(true)
        expect(transfer(caret(start).node)).toBe(true)
        expect(transfer(unrelated)).toBe(false)
        native.collapse(right, 2)
        document.dispatchEvent(new Event("selectionchange"))
        check(false)
        // A single WebKit move can extend the selection in several stages.
        native.setBaseAndExtent(left, 1, right, 4)
        document.dispatchEvent(new Event("selectionchange"))
        check(false)
      }
      pointer("pointermove", 9)
      scroller.dispatchEvent(new Event("scroll"))
      tick()
      check(false)
      if(ending === "Escape") {
        // Once the last held move has settled a new selection must win,
        // even before the old pointer is released.
        native.collapse(right, 3)
        document.dispatchEvent(new Event("selectionchange"))
        pointer("pointerup", 9)
        expect(native.isCollapsed && native.anchorNode === right && native.anchorOffset === 3).toBe(true)
      }
      expect(transfer(caret(start).node)).toBe(false)
      expect(transfer(caret(start).node.parentNode!)).toBe(false)
    }), {...propertyOptions(15), examples: [
      [{device: "mouse", start: 5, shift: false, edge: false, steps: ["pointerup", "back", "origin", "forward"], ending: "pointerup"}],
      [{device: "pen", start: 7, shift: true, edge: true, steps: ["back", "page", "origin", "nested"], ending: "pointercancel"}],
      [{device: "mouse", start: 3, shift: true, edge: false, steps: ["nested", "origin", "unrelated", "back"], ending: "lostpointercapture"}],
      [{device: "pen", start: 3, shift: false, edge: true, steps: ["page", "back"], ending: "Escape"}],
    ]})
  }
  finally {
    if(originalY) Object.defineProperty(window, "scrollY", originalY)
    else Reflect.deleteProperty(window, "scrollY")
    teardown()
  }
})

it("settles a delayed native move before typing or release and lets the next selection win", () => {
  const {setup, teardown} = createSelectionHarness(vi)
  const {editor} = setup()
  try {
    document.body.innerHTML = "<p>abcdefghij</p>"
    editor.doc.syncFromDOM()
    const paragraph = document.querySelector("p")!, text = paragraph.firstChild!
    const native = document.getSelection()!
    vi.spyOn($, "pointFromCoords").mockImplementation(x => ({node: text, offset: Math.round((x - 100) / 10)}))
    const callbacks = new Map<number, FrameRequestCallback>()
    let token = 0
    vi.spyOn(window, "requestAnimationFrame").mockImplementation(fn => { callbacks.set(++token, fn); return token })
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(id => { callbacks.delete(id) })
    const paint = () => { for(const [id, fn] of [...callbacks]) if(callbacks.delete(id)) fn(0) }
    const pointer = (type: string, index: number, pointerId = 1) => {
      paragraph.dispatchEvent(new PointerEvent(type, {bubbles: true, cancelable: true, pointerId, pointerType: "mouse",
        isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons: type === "pointermove" || type === "pointerdown" ? 1 : 0,
        clientX: 100 + index * 10, clientY: 100}))
    }
    const handoff = fc.record({
      backwards: fc.boolean(),
      steps: fc.array(fc.constantFrom("pointermove", "selectionchange", "foreign", "repeat", "lostpointercapture", "paint", "late"), {maxLength: 5}),
      late: fc.boolean(),
      last: fc.constantFrom("pointerup", "pointercancel", "keydown", "beforeinput"),
    })
    fc.assert(fc.property(handoff, ({backwards, steps, late, last}) => {
      const [anchor, focus] = backwards ? [8, 2] : [2, 8]
      pointer("pointerdown", anchor)
      pointer("pointermove", focus)
      expect(press("Escape").defaultPrevented).toBe(true)
      const check = () => {
        expect([native.anchorOffset, native.focusOffset]).toEqual([anchor, focus])
        expect(native.toString()).toBe("cdefgh")
      }
      check()
      const extend = (afterPaint = false) => {
        pointer("pointermove", 9)
        // WebKit can extend all the way to the held pointer several
        // frames after the final move, without another pointer event.
        if(afterPaint) { paint(); paint() }
        // Browsers queue selectionchange. Delay Happy DOM's synchronous
        // notification so another user input can arrive first.
        const dispatch = vi.spyOn(document, "dispatchEvent").mockImplementationOnce(event => {
          expect(event.type).toBe("selectionchange")
          return true
        })
        try {
          if(afterPaint) native.setBaseAndExtent(text, anchor, text, 9)
          else native.collapse(text, 9)
        }
        finally { dispatch.mockRestore() }
        expect([native.anchorOffset, native.focusOffset]).toEqual([afterPaint ? anchor : 9, 9])
      }
      for(const step of steps) {
        if(step === "pointermove") extend()
        else if(step === "late") {
          extend(true)
          document.dispatchEvent(new Event("selectionchange"))
          check()
        }
        else if(step === "foreign") pointer("pointerup", 1, 2)
        else if(step === "repeat") press("Escape")
        else if(step === "lostpointercapture") pointer(step, 3)
        else {
          if(step === "paint") paint()
          else document.dispatchEvent(new Event("selectionchange"))
          check()
        }
      }
      extend(late)
      if(last === "keydown") press("X")
      else if(last === "beforeinput") paragraph.dispatchEvent(new InputEvent(last, {
        inputType: "insertText", data: "X", bubbles: true, cancelable: true,
      }))
      else pointer(last, 9)
      check()
      native.collapse(text, 4)
      document.dispatchEvent(new Event("selectionchange"))
      paint()
      pointer("pointerup", 9)
      expect([native.anchorOffset, native.focusOffset]).toEqual([4, 4])
      // Another selection can use the same anchor without following
      // the held pointer. Do not undo that selection on release.
      pointer("pointerdown", anchor)
      pointer("pointermove", focus)
      press("Escape")
      pointer("pointermove", 9)
      paint()
      native.setBaseAndExtent(text, anchor, text, 4)
      document.dispatchEvent(new Event("selectionchange"))
      pointer("pointerup", 9)
      expect([native.anchorOffset, native.focusOffset]).toEqual([anchor, 4])
    }), {...propertyOptions(12), examples: [
      [{backwards: true, steps: ["lostpointercapture", "pointermove", "foreign", "repeat"], late: false, last: "beforeinput"}],
      [{backwards: false, steps: ["pointermove", "selectionchange", "pointermove"], late: false, last: "keydown"}],
      [{backwards: true, steps: ["late", "pointermove", "paint"], late: true, last: "beforeinput"}],
      [{backwards: false, steps: ["pointermove", "paint"], late: true, last: "pointerup"}],
    ]})
  }
  finally { teardown() }
})
