import {DOMEditor} from "../domeditor"
import {$} from "../utility"
import {elementDragType, ribbonInsertionDragType} from "../components/insertion-menu"
import {graphicShapeDragType} from "../graphic"

type SpyLike = {
  spyOn: (obj: any, method: any, accessType?: any) => any
  restoreAllMocks: () => any
}

type ExpectLike = ((actual: any) => any) & {
  (actual: any): any
}

export const fragmentFromHTML = (html: string) => {
  const template = document.createElement("template")
  template.innerHTML = html
  return template.content
}

// Native drag data is unavailable on Happy DOM's DragEvent constructor.
export function transferEvent(type: string, dataTransfer: DataTransfer, extra: Record<string, unknown> = {}) {
  const event = new Event(type, {bubbles: true, cancelable: true, composed: true})
  Object.assign(event, {dataTransfer, clientX: 10, clientY: 10, ...extra})
  return event
}

export function ribbonData(tag: string) {
  const data = new DataTransfer()
  data.setData(elementDragType, tag)
  data.setData(`${elementDragType}-${tag}`, tag)
  data.setData("text/html", `<${tag}></${tag}>`)
  return data
}

export function shapeData(shape = "rectangle") {
  const data = new DataTransfer()
  data.setData(graphicShapeDragType, JSON.stringify({shape, paint: {fill: "red", stroke: "blue", "stroke-width": "8"}}))
  return data
}

export function packageDrop(action: string, target: Element, x = 200, y = 100) {
  const data = new DataTransfer()
  data.setData(ribbonInsertionDragType, JSON.stringify({action}))
  target.dispatchEvent(transferEvent("drop", data, {clientX: x, clientY: y}))
}

export function createManipulationHarness(spy: SpyLike, assert: ExpectLike, getEditor: () => DOMEditor) {
  async function setup() {
    spy.restoreAllMocks()
    document.getSelection()?.removeAllRanges()
    document.documentElement.removeAttribute("class")
    document.documentElement.removeAttribute("style")
    document.body.innerHTML = "<p></p>"
    document.body.removeAttribute("style")
    document.body.removeAttribute("class")
    const editor = new DOMEditor()
    $.move(document.body.firstElementChild!)
    await new Promise<void>(resolve => queueMicrotask(resolve))
    $.move(document.body.firstElementChild!)
    return editor
  }

  function teardown() {
    getEditor().destroy()
  }

  function expectBodyToBe(html: string) {
    return assert(getEditor().toHTML(true)).toEqual(html)
  }

  function expectClassFloat(element: HTMLElement | SVGSVGElement, side: "left" | "right") {
    assert(element).toHaveClass(side === "left" ? "ww-float-left" : "ww-float-right")
    assert(element.style.float).toBe("")
  }

  function expectFarFloat(element: HTMLElement, side: "left" | "right") {
    assert(element).toHaveClass(side === "left" ? "ww-float-left" : "ww-float-right")
    assert(element.style.float).toBe("")
    assert(element.style.width).toBe("")
    assert(element.style.maxWidth).toBe("")
    assert(element.style.margin).toBe("")
    assert(element.style.getPropertyValue("--ww-float-size")).toBe("")
  }

  function expectNoFloat(element: HTMLElement) {
    assert(element).not.toHaveClass("ww-float-left")
    assert(element).not.toHaveClass("ww-float-right")
    assert(element.style.float).toBe("")
  }

  function beginDrag(element: Element) {
    $.selectElement(element)
    getEditor().features.selection.processSelection()
    const surface = getEditor().appendix.querySelector<HTMLElement>('[part~="node-drag-surface"]')!
    assert(surface).not.toBeNull()
    const data = new DataTransfer()
    surface.dispatchEvent(transferEvent("dragstart", data))
    return {data, surface}
  }

  function dropAt(data: DataTransfer, node: Node, offset: number, extra: Record<string, unknown> = {}) {
    spy.spyOn($, "pointFromCoords").mockReturnValue({node, offset})
    const event = transferEvent("drop", data, extra)
    document.body.dispatchEvent(event)
    return event
  }

  return {
    setup,
    teardown,
    expectBodyToBe,
    expectClassFloat,
    expectFarFloat,
    expectNoFloat,
    beginDrag,
    dropAt,
  }
}
