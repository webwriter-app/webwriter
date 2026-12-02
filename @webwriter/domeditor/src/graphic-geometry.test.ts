// @vitest-environment happy-dom
import {describe, expect, it, vi} from "vitest"
import {GraphicCanvas} from "@webwriter/graphic/canvas"
import {graphicShapeBounds, SVG_NAMESPACE} from "./graphic"

const svgElement = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string>) => {
  const element = document.createElementNS(SVG_NAMESPACE, tag)
  for(const [name, value] of Object.entries(attributes)) element.setAttribute(name, value)
  return element
}

describe("shared SVG shape bounds", () => {
  it("uses cubic extrema for a detached labeled path with signed exponent coordinates", () => {
    const shape = svgElement("g", {transform: "translate(50 70)"})
    shape.append(
      svgElement("path", {d: "M -1e1 0 C -1e1 1e2 +1e1 1e2 +1e1 0"}),
      svgElement("text", {x: "900", y: "900"}),
    )
    expect(graphicShapeBounds(shape)).toEqual({x: -10, y: 0, width: 20, height: 75})
  })

  it("uses quadratic extrema and the final segment for a freehand stroke", () => {
    const path = svgElement("path", {fill: "none", d: "M 0 0 Q 10 100 20 0 L 30 -1e1"})
    expect(graphicShapeBounds(path)).toEqual({x: 0, y: -10, width: 30, height: 60})
  })

  it("reads polygon exponent and fractional coordinates", () => {
    const polygon = svgElement("polygon", {points: "-1e1,2 .5,-3e1 9,4"})
    expect(graphicShapeBounds(polygon)).toEqual({x: -10, y: -30, width: 19, height: 34})
  })

  it("uses curve bounds when widget canvas hit testing falls back to geometry", () => {
    const svg = svgElement("svg", {width: "100", height: "100"})
    const path = svgElement("path", {d: "M 10 0 C 10 100 50 100 50 0"})
    svg.append(path)
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100))
    const canvas = new GraphicCanvas(svg, {tool: "eraser"})
    const eraseAt = (y: number) => {
      svg.dispatchEvent(new PointerEvent("pointerdown", {button: 0, pointerId: 1, clientX: 30, clientY: y}))
      svg.dispatchEvent(new PointerEvent("pointerup", {button: 0, pointerId: 1, clientX: 30, clientY: y}))
    }
    try {
      eraseAt(90)
      expect(path.parentNode).toBe(svg)
      eraseAt(75)
      expect(path.parentNode).toBeNull()
      expect(canvas.undo()).toBe(true)
      expect(path.parentNode).toBe(svg)
    }
    finally { canvas.destroy() }
  })
})
