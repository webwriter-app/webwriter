import {DOMEditor} from "../domeditor"
import {SelectionFeature} from "./selection"

type SpyLike = {
  spyOn: (obj: any, method: any, accessType?: any) => any
  restoreAllMocks: () => any
}

export function createSelectionHarness(spy: SpyLike) {
  let editor!: DOMEditor
  let feature!: SelectionFeature
  let initialParagraph: Element | null = null

  function setup() {
    document.body.innerHTML = ""
    document.body.removeAttribute("class")
    document.body.removeAttribute("style")
    document.getSelection()?.removeAllRanges()
    editor = new DOMEditor()
    feature = editor.features.selection
    initialParagraph = document.body.firstElementChild
    return {editor, feature}
  }

  function teardown() {
    spy.restoreAllMocks()
    editor.destroy()
  }

  function appendToBody(...nodes: Node[]) {
    if(initialParagraph?.parentElement === document.body) {
      initialParagraph.replaceWith(...nodes)
      initialParagraph = null
    }
    else document.body.append(...nodes)
  }

  function el(tag = "p", text = "") {
    const element = document.createElement(tag)
    element.textContent = text
    appendToBody(element)
    return element
  }

  function renderTextRects() {
    spy.spyOn(Range.prototype, "getClientRects").mockImplementation(function(this: Range) {
      return (/[^ \t\n\r\f]/.test(this.startContainer.textContent ?? "") ? [new DOMRect(0, 0, 10, 10)] : []) as unknown as DOMRectList
    })
  }

  function clearInitialParagraph() {
    initialParagraph?.remove()
    initialParagraph = null
  }

  return {setup, teardown, appendToBody, el, renderTextRects, clearInitialParagraph}
}

/** A capture click completes the native press; a press alone is not capture. */
export function pointerClick(target: EventTarget, down: MouseEvent) {
  target.dispatchEvent(down)
  const init = {button: down.button, bubbles: true, composed: true, cancelable: true,
    clientX: down.clientX, clientY: down.clientY, pointerId: (down as PointerEvent).pointerId}
  target.dispatchEvent(down instanceof PointerEvent ? new PointerEvent("pointerup", init) : new MouseEvent("pointerup", init))
  target.dispatchEvent(new MouseEvent("click", init))
}

export function middleClick(target: EventTarget, options: MouseEventInit = {}) {
  const init = {button: 1, bubbles: true, composed: true, cancelable: true, ...options}
  const down = new MouseEvent("mousedown", init)
  const up = new MouseEvent("mouseup", init)
  const click = new MouseEvent("auxclick", init)
  target.dispatchEvent(new PointerEvent("pointerdown", {...init, buttons: 4}))
  target.dispatchEvent(down)
  target.dispatchEvent(new PointerEvent("pointerup", init))
  target.dispatchEvent(up)
  target.dispatchEvent(click)
  return {down, up, click}
}

export function press(key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", {key, bubbles: true, cancelable: true, ...init})
  document.dispatchEvent(event)
  return event
}
