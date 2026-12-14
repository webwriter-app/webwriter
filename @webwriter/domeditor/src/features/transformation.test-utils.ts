import {DOMEditor} from "../domeditor"
import {$} from "../utility"

type SpyLike = {
  spyOn: (obj: any, method: any, accessType?: any) => any
  mocked: <T>(item: T) => any
}

export function createTransformationHarness(spy: SpyLike) {
  let editor!: DOMEditor
  let feature!: DOMEditor["features"]["transformation"]
  let floatStylesheet!: HTMLStyleElement
  let frameCallbacks: Map<number, FrameRequestCallback> = new Map()
  let originalRequestAnimationFrame!: typeof requestAnimationFrame
  let originalCancelAnimationFrame!: typeof cancelAnimationFrame
  let nextFrameId = 0
  let lastPointerPositions: Map<number, Pick<PointerEventInit, "clientX" | "clientY" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">> = new Map()
  const nativeFrameIds = new Map<number, number>()

  function setup() {
    originalRequestAnimationFrame = globalThis.requestAnimationFrame.bind(globalThis)
    originalCancelAnimationFrame = globalThis.cancelAnimationFrame.bind(globalThis)
    frameCallbacks = new Map()
    lastPointerPositions = new Map()
    nextFrameId = 0
    spy.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback: FrameRequestCallback) => {
      const id = ++nextFrameId
      const nativeId = originalRequestAnimationFrame(time => {
        frameCallbacks.delete(id)
        callback(time)
      })
      // Preserve the browser's returned id for cancellation while keeping a
      // stable test-side key for synchronously flushed callbacks.
      frameCallbacks.set(id, callback)
      nativeFrameIds.set(id, nativeId)
      return id
    })
    spy.spyOn(globalThis, "cancelAnimationFrame").mockImplementation((id: number) => {
      const nativeId = nativeFrameIds.get(id)
      if(nativeId !== undefined) originalCancelAnimationFrame(nativeId)
      nativeFrameIds.delete(id)
      frameCallbacks.delete(id)
    })
    document.body.replaceChildren()
    floatStylesheet = document.createElement("style")
    floatStylesheet.textContent = ".ww-float-left { float: left !important } .ww-float-right { float: right !important } .ww-float-none { float: none !important }"
    document.head.append(floatStylesheet)
    document.body.className = ""
    document.documentElement.className = ""
    document.getSelection()?.removeAllRanges()
    editor = new DOMEditor()
    document.body.replaceChildren()
    editor.doc.syncFromDOM()
    feature = editor.features.transformation
    return {editor, feature, floatStylesheet}
  }

  function teardown() {
    for(const id of frameCallbacks.keys()) {
      const nativeId = nativeFrameIds.get(id)
      if(nativeId !== undefined) originalCancelAnimationFrame(nativeId)
    }
    frameCallbacks.clear()
    nativeFrameIds.clear()
    editor.destroy()
    floatStylesheet.remove()
  }

  function append<T extends Element>(element: T) {
    document.body.append(element)
    return element
  }

  function flushAnimationFrame() {
    const callbacks = [...frameCallbacks]
    for(const [id, callback] of callbacks) {
      if(!frameCallbacks.delete(id)) continue
      const nativeId = nativeFrameIds.get(id)
      if(nativeId !== undefined) originalCancelAnimationFrame(nativeId)
      nativeFrameIds.delete(id)
      callback(0)
    }
  }

  function movePointer(event: PointerEvent) {
    document.dispatchEvent(event)
    flushAnimationFrame()
  }

  function queuePointer(event: PointerEvent) {
    document.dispatchEvent(event)
  }

  function targetElement(tag = "p") {
    const element = document.createElement(tag)
    element.textContent = "target"
    return append(element)
  }

  /** Happy-dom has no layout. Keep the rect tied to authored offsets so the
   * movement/resize code still exercises its geometry calculations. */
  function mockRect(target: HTMLElement | SVGSVGElement | MathMLElement, values: {left?: number, top?: number, width?: number, height?: number} = {}) {
    const base = {left: 100, top: 100, width: 100, height: 50, ...values}
    const computedStyle = spy.mocked(getComputedStyle).getMockImplementation?.() ?? getComputedStyle
    const size = () => {
      const style = computedStyle(target)
      const limit = (value: string) => Number.isFinite(parseFloat(value)) ? parseFloat(value) : Infinity
      return {
        width: Math.min(parseFloat(style.width) || base.width, limit(style.maxWidth)),
        height: Math.min(parseFloat(style.height) || base.height, limit(style.maxHeight)),
      }
    }
    // Browsers expose used dimensions after max-size constraints; Happy DOM does not.
    spy.spyOn(globalThis, "getComputedStyle").mockImplementation((element: Element, pseudo?: string | null) => {
      const style = computedStyle(element, pseudo)
      return element !== target ? style : new Proxy(style, {
        get(style, property) {
          if(property === "width" || property === "height") return `${size()[property]}px`
          const value = Reflect.get(style, property, style)
          return typeof value === "function" ? value.bind(style) : value
        },
      })
    })
    spy.spyOn(target, "getBoundingClientRect").mockImplementation(() => {
      const left = base.left + (parseFloat(target.style.left) || 0)
      const top = base.top + (parseFloat(target.style.top) || 0)
      const {width, height} = size()
      return {x: left, y: top, left, top, right: left + width, bottom: top + height, width, height, toJSON: () => ({})} as DOMRect
    })
  }

  function selectNode(target: Element) {
    const parent = target.parentNode!
    const index = Array.from(parent.childNodes).indexOf(target)
    $.selectRange(parent, index, parent, index + 1)
    editor.features.selection.processSelection()
  }

  function captureNode(target: Element) {
    editor.features.selection.captureElement(target)
  }

  function pointer(type: string, options: PointerEventInit = {}) {
    const terminalInput = type === "pointerup" ? lastPointerPositions.get(options.pointerId ?? 0) : undefined
    const event = new PointerEvent(type, {
      bubbles: true, composed: true, button: 0,
      ...(terminalInput ? {
        ...(options.clientX === undefined ? {clientX: terminalInput.clientX} : {}),
        ...(options.clientY === undefined ? {clientY: terminalInput.clientY} : {}),
        ...(options.altKey === undefined ? {altKey: terminalInput.altKey} : {}),
        ...(options.ctrlKey === undefined ? {ctrlKey: terminalInput.ctrlKey} : {}),
        ...(options.metaKey === undefined ? {metaKey: terminalInput.metaKey} : {}),
        ...(options.shiftKey === undefined ? {shiftKey: terminalInput.shiftKey} : {}),
      } : {}),
      ...options,
    })
    if(type === "pointermove") lastPointerPositions.set(options.pointerId ?? 0, {
      clientX: event.clientX, clientY: event.clientY,
      altKey: event.altKey, ctrlKey: event.ctrlKey, metaKey: event.metaKey, shiftKey: event.shiftKey,
    })
    else if(type === "pointerup" || type === "pointercancel") lastPointerPositions.delete(options.pointerId ?? 0)
    return event
  }

  return {
    setup,
    teardown,
    append,
    flushAnimationFrame,
    movePointer,
    queuePointer,
    targetElement,
    mockRect,
    selectNode,
    captureNode,
    pointer,
    getEditor: () => editor,
    getFeature: () => feature,
  }
}

export async function mutationsDelivered() {
  await Promise.resolve()
  await Promise.resolve()
}
