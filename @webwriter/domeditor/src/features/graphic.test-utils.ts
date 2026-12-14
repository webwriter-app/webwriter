import {isGraphicPresetType, readGraphicPreset} from "../graphic-shapes"
import {
  graphicShapeOptions,
  graphicPathGeometry,
  boundsForPoints,
} from "../graphic"

// Every preset's path and handles are covered in graphic-shapes.test.ts. These
// exercise each insertion/painting family through the complete editor lifecycle.
export const insertionPresets = new Set([
  "text-box", "rounded-rectangle", "snip-round", "curved-connector-arrow",
  "donut", "cube", "heart", "up-arrow", "quad-arrow-callout", "divide",
  "magnetic-disk", "star-3", "star-32", "vertical-scroll", "cloud-callout", "line-callout-2",
])
export const insertionOptions = graphicShapeOptions.filter(option => !isGraphicPresetType(option.type) || insertionPresets.has(option.type))

export async function mutationsDelivered() {
  await new Promise<void>(resolve => queueMicrotask(resolve))
  await new Promise<void>(resolve => queueMicrotask(resolve))
}

// Exact native bounds for a line preset and a cubic preset. Happy DOM does not
// measure SVG geometry; these exercise the browser's geometry path.
export async function withNativePresetBounds(run: () => void | Promise<void>) {
  const original = Object.getOwnPropertyDescriptor(SVGGraphicsElement.prototype, "getBBox")
  Object.defineProperty(SVGGraphicsElement.prototype, "getBBox", {configurable: true, value: function(this: Element) {
    const preset = readGraphicPreset(this)
    if(preset?.type === "lightning-bolt") return boundsForPoints(graphicPathGeometry(this)!.points)
    if(preset?.type === "terminator") {
      const {x, y, width, height} = preset.bounds, [radius] = preset.values
      return {x: x + width * radius / 400, y: y + height / 4, width: width * (1 - radius / 200), height: height / 2}
    }
    throw new Error("Native bounds unavailable")
  }})
  try { await run() }
  finally {
    if(original) Object.defineProperty(SVGGraphicsElement.prototype, "getBBox", original)
    else delete (SVGGraphicsElement.prototype as unknown as {getBBox?: unknown}).getBBox
  }
}

export function clickShape(shape: Element, shiftKey = false) {
  shape.dispatchEvent(new PointerEvent("pointerdown", {bubbles: true, button: 0, shiftKey}))
  document.dispatchEvent(new PointerEvent("pointerup", {bubbles: true, button: 0, shiftKey}))
  shape.dispatchEvent(new MouseEvent("click", {bubbles: true, button: 0, shiftKey}))
}

// Happy DOM does not carry DragEventInit.dataTransfer through its constructor.
export function imageDragEvent(type: string, init: DragEventInit) {
  const event = new DragEvent(type, init)
  Object.defineProperty(event, "dataTransfer", {value: init.dataTransfer})
  Object.assign(event, {clientX: init.clientX ?? 0, clientY: init.clientY ?? 0})
  return event
}
