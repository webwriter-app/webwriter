import {localizeControl, t} from "../site-language"
import {adjustGraphicPreset, graphicConnectorRole, graphicPresetAngle, graphicPresetHandles, graphicPresetPath, graphicPresetFillRule, isGraphicPresetType, readGraphicPreset, writeGraphicPreset} from "../graphic-shapes"
import {copyGraphicTextLayoutCache, wrapGraphicShapeLabel} from "../graphic-text-layout"
import {graphicShapePresets, type GraphicShapePreset} from "../graphic-shape-presets"
import {EditorFeature, type DocumentListenerMap} from "."
import {shapeKeyboardInputEvent, type ShapeKeyboardInput} from "../editor-bridge"
import {$, closestAlignment, fixedClientX, atomicEditingContainer, isAppendixInteraction, isFormControlInteraction, isWidgetShadowInteraction, clearEditorMarkerClasses, modifierKeyDown, removeEditorMarker, textOffsetIn, textPointAtOffset} from "../utility"
import {clipboardText} from "../clipboard"
import {isEmptyMedia} from "../media"
import {stripActiveContent} from "../active-content"
import {isAuthoredMutation} from "../editor-artifacts"
import {batchPresentationStates, clearPresentationState, hasPresentationState, presentationStateElements, presentationStateSelector, setPresentationState, trackPresentationStyles} from "../presentation-state.js"
import {remapPastedAuthoredIds} from "../authored-identities"
import {elementDragType, ribbonInsertionDragType} from "../insertion"
import {getDocumentRoot} from "../document-template"
import {
  defaultGraphicEndingSize,
  graphicShapeDragType,
  graphicConnectorEndings,
  isGraphicConnectorEnding,
  boundsForPoints,
  regularPolygonPoints,
  starPoints,
  hexagonPoints,
  arrowPoints,
  readGraphicShapeDrag,
  SVG_NAMESPACE,
  graphicContainerForNode,
  graphicShapeForNode,
  graphicShapeGeometry,
  graphicShapeBounds,
  graphicPolygonPoints as parsePoints,
  graphicShapeOptions,
  graphicShapeRoots,
  graphicShapeType,
  graphicShapeIsOpen,
  graphicStrokePoints,
  graphicPathGeometry,
  defaultGraphicShapePaint,
  standaloneGraphicShape,
  isGraphicArrangeOperation,
  isGraphicLayerOperation,
  isGraphicShapeType,
  isGraphicViewportOperation,
  type GraphicArrangeOperation,
  type GraphicLayerOperation,
  type GraphicSelectionState,
  type GraphicMode,
  type GraphicShapeType,
  type GraphicShapePaint,
  type GraphicConnectorEnding,
  type GraphicViewportOperation,
} from "../graphic"

type Point = {x: number, y: number}
type Bounds = {x: number, y: number, width: number, height: number}
type Matrix = {a: number, b: number, c: number, d: number, e: number, f: number}
type Reflection = {horizontal: boolean, vertical: boolean}
type GraphicOption = "grid" | "snap" | "guides"
type ConnectorRouting = "straight" | "orthogonal" | "curved" | "segmented"
type PortDirection = "n" | "e" | "s" | "w"
type ConnectorEndpoint = "start" | "end"
type ConnectorMarkerUnits = "strokeWidth" | "userSpaceOnUse"
type SnapKind = "object" | "canvas" | "grid"
type SnapTarget = {value: number, kind: SnapKind}
type SnapCandidates = {x: SnapTarget[], y: SnapTarget[]}
type ActiveGuides = {x?: SnapTarget, y?: SnapTarget}
type PointerSnapshot = {
  client: Point
  point: Point
  altKey: boolean
  shiftKey: boolean
  metaKey: boolean
  ctrlKey: boolean
}

type InteractionItem = {
  source: SVGGraphicsElement
  bounds: Bounds
  visualBounds: Bounds
  points: Point[]
  rotation: number
  preset?: ReturnType<typeof readGraphicPreset>
  imageTransform?: string | null
  signature: string
  preview?: SVGGraphicsElement
}

type Interaction = {
  kind: "path-point" | "adjust" | "arrowhead" | "arrow-shaft" | "arrow-head-start" | "arrow-head-width" | "move" | "resize" | "rotate" | "roundness" | "inner-radius" | "radius-x" | "radius-y" | "vertex" | "line-start" | "line-end" | "connector-start" | "connector-end"
  handle: string
  start: Point
  startClient: Point
  latest: PointerSnapshot
  bounds: Bounds
  points: Point[]
  rotation: number
  pointerId: number
  captureTarget: Element | null
  active: boolean
  matrix: Matrix
  candidates: SnapCandidates
  items: InteractionItem[]
  frameBounds?: Bounds
  frameRotation?: number
  previewRoot?: SVGSVGElement
  vertex?: number
  adjustmentAngle?: number
  handleOffset?: Point
  pointerOffset?: Point
  arrowhead?: {endpoint: ConnectorEndpoint, size: number, step: Point}
  previewArrowheads?: {endpoint: ConnectorEndpoint, path: SVGPathElement}[]
  attachedConnectors: AttachedConnector[]
  portTarget?: PortTarget | null
}

type ConnectorBinding = {
  shape: SVGGraphicsElement
  endpoint: ConnectorEndpoint
  port: PortDirection
}

type AttachedConnector = {
  source: SVGGraphicsElement
  signature: string
  points: Point[]
  bindings: ConnectorBinding[]
  preview?: SVGGraphicsElement
}

type PortTarget = {
  shape: SVGGraphicsElement
  port: PortDirection
  point: Point
  client: Point
}

type ConnectorDrawInteraction = {
  graphic: SVGSVGElement
  sourceShape: SVGGraphicsElement
  sourceSignature: string
  sourcePort: PortDirection
  start: Point
  startClient: Point
  latest: PointerSnapshot
  pointerId: number
  captureTarget: Element | null
  active: boolean
  matrix: Matrix
  previewRoot?: SVGSVGElement
  preview?: SVGPolylineElement
  portTarget?: PortTarget | null
}

type MarqueeInteraction = {
  graphic: SVGSVGElement
  start: Point
  latest: Point
  startClient: Point
  pointerId: number
  captureTarget: Element | null
  additive: boolean
  active: boolean
  baseSelection: SVGGraphicsElement[]
}

type LabelEditor = {
  element: HTMLTextAreaElement
  shape: SVGGraphicsElement
  caret: HTMLDivElement
  range: Range
  text: SVGTextElement
  backwards: boolean
  pointerId?: number
}

type GraphicViewport = {
  scale: number
  x: number
  y: number
}

type PanInteraction = {
  graphic: SVGSVGElement
  startClient: Point
  startViewport: GraphicViewport
  baseMatrix: Matrix
  pointerId: number
  captureTarget: Element | null
}

type StrokeInteraction = {
  graphic: SVGSVGElement
  pointerId: number
  points: Point[]
  previewRoot: SVGSVGElement
  preview: SVGPathElement
}

type PathNode = {point: Point, incoming: Point, outgoing: Point}
type PathInteraction = {
  graphic: SVGSVGElement
  mode: "lines" | "curves"
  nodes: PathNode[]
  cursor?: Point
  drag?: {pointerId: number, index: number, startClient: Point, handle: boolean}
  previewRoot: SVGSVGElement
  preview: SVGPathElement
  controls: HTMLDivElement
}

const numberPattern = "[-+]?(?:\\d*\\.)?\\d+(?:[eE][-+]?\\d+)?"
const rotatePattern = new RegExp(`rotate\\(\\s*(${numberPattern})(?:[ ,]+(${numberPattern})[ ,]+(${numberPattern}))?\\s*\\)`, "i")
const imageReflectionPattern = new RegExp(`matrix\\(\\s*(-?1)[ ,]+0[ ,]+0[ ,]+(-?1)[ ,]+(${numberPattern})[ ,]+(${numberPattern})\\s*\\)\\s*$`)

const cleanNumber = (value: number) => {
  const rounded = Math.round(value * 100) / 100
  return Object.is(rounded, -0) ? "0" : String(rounded)
}

const polygonShapeTypes = new Set<GraphicShapeType>(["triangle", "diamond", "hexagon", "star", "arrow", "polygon"])
const naturalGraphicShapeSize: Partial<Record<GraphicShapeType, {width: number, height: number}>> = {
  image: {width: 320, height: 240},
  rectangle: {width: 240, height: 240},
  ellipse: {width: 240, height: 240},
  triangle: {width: 240, height: 240},
  diamond: {width: 240, height: 240},
  hexagon: {width: 240, height: 240},
  star: {width: 240, height: 240},
  arrow: {width: 240, height: 240},
  polygon: {width: 240, height: 240},
  line: {width: 320, height: 0},
  connector: {width: 320, height: 180},
  "curved-connector": {width: 320, height: 180},
}
const isPolygonShape = (shape: Element | null) => {
  const type = graphicShapeType(shape)
  return Boolean(type && polygonShapeTypes.has(type))
}

const shapeGeometry = (shape: Element) => graphicShapeGeometry(shape) ?? shape as SVGGraphicsElement

const vertexPresetTypes = new Set([
  "square-rectangle",
  "right-triangle", "pentagon", "heptagon", "octagon", "decagon", "dodecagon",
])

/** Reuse native path editing for vertex-editable presets. Other presets
 * retain their parameter handles; edited polygons remain ordinary SVG paths. */
function editableShapePath(shape: Element) {
  const geometry = shapeGeometry(shape)
  const preset = readGraphicPreset(geometry)
  if(preset) {
    if(!vertexPresetTypes.has(preset.type)) return null
    if(preset.type === "square-rectangle") {
      if(preset.values.some(value => Math.abs(value) > 1e-6)) return null
      const {x, y, width, height} = preset.bounds
      return {kind: "lines" as const, closed: true, points: [
        {x, y}, {x: x + width, y}, {x: x + width, y: y + height}, {x, y: y + height},
      ]}
    }
  }
  return graphicPathGeometry(geometry)
}

const graphicViewBox = (graphic: SVGSVGElement) => {
  const values = (graphic.getAttribute("viewBox") ?? "0 0 1600 900").match(new RegExp(numberPattern, "g"))?.map(Number) ?? []
  const [x = 0, y = 0, width = 1600, height = 900] = values
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
    width: Number.isFinite(width) && width > 0 ? width : 1600,
    height: Number.isFinite(height) && height > 0 ? height : 900,
  }
}

const applyMatrix = (matrix: Matrix, point: Point): Point => ({
  x: matrix.a * point.x + matrix.c * point.y + matrix.e,
  y: matrix.b * point.x + matrix.d * point.y + matrix.f,
})

const applyInverseMatrix = (matrix: Matrix, point: Point): Point => {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c
  if(Math.abs(determinant) <= 0.000001) return {...point}
  return {
    x: (matrix.d * (point.x - matrix.e) - matrix.c * (point.y - matrix.f)) / determinant,
    y: (-matrix.b * (point.x - matrix.e) + matrix.a * (point.y - matrix.f)) / determinant,
  }
}

const applyInverseLinearMatrix = (matrix: Matrix, point: Point): Point => {
  const determinant = matrix.a * matrix.d - matrix.b * matrix.c
  if(Math.abs(determinant) <= 0.000001) return {...point}
  return {
    x: (matrix.d * point.x - matrix.c * point.y) / determinant,
    y: (-matrix.b * point.x + matrix.a * point.y) / determinant,
  }
}

const rotateAround = (point: Point, center: Point, angle: number): Point => {
  if(!angle) return point
  const radians = angle * Math.PI / 180
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const x = point.x - center.x
  const y = point.y - center.y
  return {
    x: center.x + x * cos - y * sin,
    y: center.y + x * sin + y * cos,
  }
}

const midpoint = (a: Point, b: Point): Point => ({x: (a.x + b.x) / 2, y: (a.y + b.y) / 2})

const strokePath = (points: Point[]) => {
  const pair = (point: Point) => `${cleanNumber(point.x)} ${cleanNumber(point.y)}`
  let path = `M ${pair(points[0])}`
  for(let index = 1; index < points.length; index++) {
    path += ` Q ${pair(points[index - 1])} ${pair(midpoint(points[index - 1], points[index]))}`
  }
  return `${path} L ${pair(points.at(-1)!)}`
}

const pair = (point: Point) => `${cleanNumber(point.x)} ${cleanNumber(point.y)}`
const editablePath = (points: Point[], kind: "lines" | "curves", closed = false) => {
  let path = `M ${pair(points[0])}`
  if(kind === "lines") points.slice(1).forEach(point => path += ` L ${pair(point)}`)
  else for(let index = 1; index + 2 < points.length; index += 3) {
    path += ` C ${pair(points[index])} ${pair(points[index + 1])} ${pair(points[index + 2])}`
  }
  return path + (closed ? " Z" : "")
}

/** Move an anchor together with its tangents. Smooth tangents stay linked;
 * Alt breaks the link, without storing editing metadata in the document. */
const movePathPoint = (points: Point[], index: number, point: Point, cubic: boolean, closed: boolean, independent = false) => {
  const joined = closed && points[0].x === points.at(-1)!.x && points[0].y === points.at(-1)!.y
  const next = points.map(point => ({...point}))
  const previous = points[index]
  if(!previous) return next
  const delta = {x: point.x - previous.x, y: point.y - previous.y}
  next[index] = point
  if(!cubic) return next
  if(index % 3 === 0) {
    const attached = [index - 1, index + 1]
    if(joined && index === 0) {
      next[next.length - 1] = {...point}
      attached.push(next.length - 2)
    }
    attached.forEach(control => {
      if(next[control]) next[control] = {x: points[control].x + delta.x, y: points[control].y + delta.y}
    })
  }
  else if(!independent) {
    let anchorIndex = index % 3 === 1 ? index - 1 : index + 1
    if(joined && anchorIndex === points.length - 1) anchorIndex = 0
    let oppositeIndex = index % 3 === 1 ? anchorIndex - 1 : anchorIndex + 1
    if(joined && oppositeIndex === -1) oppositeIndex = points.length - 2
    const anchor = points[anchorIndex], opposite = points[oppositeIndex]
    if(opposite) {
      const a = {x: previous.x - anchor.x, y: previous.y - anchor.y}
      const b = {x: opposite.x - anchor.x, y: opposite.y - anchor.y}
      const smooth = Math.abs(a.x * b.y - a.y * b.x) < .01 * Math.max(1, Math.hypot(a.x, a.y) * Math.hypot(b.x, b.y)) && a.x * b.x + a.y * b.y < 0
      const length = Math.hypot(point.x - anchor.x, point.y - anchor.y)
      if(smooth && length) {
        const ratio = Math.hypot(b.x, b.y) / length
        next[oppositeIndex] = {x: anchor.x - (point.x - anchor.x) * ratio, y: anchor.y - (point.y - anchor.y) * ratio}
      }
    }
  }
  return next
}

/** Pair only POIs that are reflections in the original local frame. */
const mirroredPointEdits = (points: Point[], index: number, point: Point, bounds: Bounds,
  modifiers: Pick<PointerSnapshot, "shiftKey" | "metaKey" | "ctrlKey">, cubic = false) => {
  const edits = [{index, point}]
  const origin = points[index]
  if(!origin) return edits
  const vertical = modifiers.metaKey || modifiers.ctrlKey
  const reflections = [[modifiers.shiftKey, false], [false, vertical], [modifiers.shiftKey, vertical]]
  const tolerance = Math.max(1, bounds.width, bounds.height) * 1e-6
  for(const [x, y] of reflections) {
    if(!x && !y) continue
    const reflect = (p: Point) => ({x: x ? 2 * bounds.x + bounds.width - p.x : p.x, y: y ? 2 * bounds.y + bounds.height - p.y : p.y})
    const opposite = reflect(origin)
    if(Math.hypot(opposite.x - origin.x, opposite.y - origin.y) <= tolerance) continue
    const other = points.findIndex((p, i) => i !== index && (!cubic || (i % 3 === 0) === (index % 3 === 0))
      && Math.hypot(p.x - opposite.x, p.y - opposite.y) <= tolerance)
    if(other >= 0 && !edits.some(edit => edit.index === other)) edits.push({index: other, point: reflect(point)})
  }
  return edits
}

const attributeNumber = (element: Element, name: string, fallback = 0) => {
  const value = Number.parseFloat(element.getAttribute(name) ?? "")
  return Number.isFinite(value) ? value : fallback
}

const setPoints = (element: Element, points: Array<{x: number, y: number}>) => {
  element.setAttribute("points", points.map(point => `${cleanNumber(point.x)},${cleanNumber(point.y)}`).join(" "))
}

const starFrame = (points: Point[]) => {
  if(points.length !== 10) return null
  const center = points.reduce((sum, point) => ({x: sum.x + point.x, y: sum.y + point.y}), {x: 0, y: 0})
  center.x /= points.length
  center.y /= points.length
  const rx = Math.abs((points[2].x - center.x) / Math.cos(-18 * Math.PI / 180))
  const ry = Math.abs(points[0].y - center.y)
  return rx && ry ? {center, rx, ry} : null
}

const starInnerRadius = (points: Point[]) => {
  const frame = starFrame(points)
  if(!frame) return 45
  const {center, rx, ry} = frame
  return Math.hypot((points[1].x - center.x) / rx, (points[1].y - center.y) / ry) * 100
}

const shapeBounds = (shape: Element): Bounds =>
  graphicShapeBounds(shape) ?? {x: 0, y: 0, width: 0, height: 0}

const rotationOf = (shape: Element) => {
  const rotation = Number.parseFloat(shape.getAttribute("transform")?.match(rotatePattern)?.[1] ?? "0")
  return Number.isFinite(rotation) ? rotation : 0
}

const shapeCenter = (shape: Element) => {
  // Keep the preset's existing rotation/label origin independent of its
  // silhouette, which can change as its adjustment handles move.
  const bounds = readGraphicPreset(shapeGeometry(shape))?.bounds ?? shapeBounds(shape)
  return {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
}

const unionBounds = (bounds: Bounds[]) => {
  if(!bounds.length) return {x: 0, y: 0, width: 0, height: 0}
  const x = Math.min(...bounds.map(current => current.x))
  const y = Math.min(...bounds.map(current => current.y))
  const right = Math.max(...bounds.map(current => current.x + current.width))
  const bottom = Math.max(...bounds.map(current => current.y + current.height))
  return {x, y, width: right - x, height: bottom - y}
}

const connectorMarkerUses = (graphic: SVGSVGElement, marker: Element) => {
  const attributes = ["marker-start", "marker-mid", "marker-end"]
  const reference = `url(#${marker.id})`
  return Array.from(graphic.querySelectorAll("[marker-start], [marker-mid], [marker-end]")).reduce((uses, element) =>
    uses + attributes.filter(name => element.getAttribute(name) === reference).length, 0)
}

function readConnectorMarker(marker: SVGMarkerElement | undefined) {
  if(!marker || !/^graphic-arrow-\d+$/.test(marker.id) || marker.getAttribute("viewBox") !== "0 0 10 10"
    || marker.getAttribute("orient") !== "auto-start-reverse") return null
  const units = marker.getAttribute("markerUnits") ?? "strokeWidth"
  if(units !== "strokeWidth" && units !== "userSpaceOnUse") return null
  const path = marker.querySelector("path")?.getAttribute("d")
  const type = (Object.keys(graphicConnectorEndings) as GraphicConnectorEnding[]).find(type => graphicConnectorEndings[type].path === path)
  if(!type) return null
  const size = attributeNumber(marker, "markerWidth", 3), height = attributeNumber(marker, "markerHeight", 3)
  return size > 0 && height > 0 ? {marker, type, units, size, height} as const : null
}

function connectorEndingReference(geometry: Element, endpoint: ConnectorEndpoint) {
  const value = geometry.getAttribute(`marker-${endpoint}`)?.trim()
  return value && value !== "none" ? value : null
}

function connectorEnding(geometry: Element, endpoint: ConnectorEndpoint, graphic = graphicContainerForNode(geometry)) {
  const id = connectorEndingReference(geometry, endpoint)?.match(/^url\(#([^\s)]+)\)$/)?.[1]
  return id && graphic ? readConnectorMarker(Array.from(graphic.querySelectorAll("marker")).find(marker => marker.id === id)) : null
}

function connectorMarkerScale(geometry: Element, units: ConnectorMarkerUnits) {
  if(units === "userSpaceOnUse") return 1
  const computedStroke = geometry.isConnected ? Number.parseFloat(getComputedStyle(geometry).strokeWidth) : NaN
  return Number.isFinite(computedStroke) ? computedStroke : attributeNumber(geometry, "stroke-width", 1)
}

function connectorEndpointDirection(shape: Element, endpoint: ConnectorEndpoint) {
  const points = shapePoints(shape)
  const tip = endpoint === "start" ? points[0] : points.at(-1)
  if(!tip) return null
  const neighbor = (endpoint === "start" ? points : [...points].reverse()).find(point => Math.hypot(point.x - tip.x, point.y - tip.y) > 1e-8)
  if(!neighbor) return null
  const length = Math.hypot(tip.x - neighbor.x, tip.y - neighbor.y)
  return {tip, direction: {x: (tip.x - neighbor.x) / length, y: (tip.y - neighbor.y) / length}}
}

function arrowhead(shape: Element, endpoint: ConnectorEndpoint) {
  const geometry = shapeGeometry(shape)
  const ending = connectorEnding(geometry, endpoint)
  if(!ending) return null
  const position = connectorEndpointDirection(shape, endpoint)
  if(!position) return null
  const {tip, direction} = position
  const {marker} = ending
  const scale = connectorMarkerScale(geometry, ending.units) / 10
  if(scale <= 0) return null
  const vertices = graphicConnectorEndings[ending.type].outline.map(([x, y]) => {
    const along = (x - attributeNumber(marker, "refX")) * ending.size * scale
    const across = (y - attributeNumber(marker, "refY")) * ending.height * scale
    return {x: tip.x + along * direction.x - across * direction.y, y: tip.y + along * direction.y + across * direction.x}
  })
  return {...ending, tip, points: vertices}
}

const arrowheads = (shape: Element) => (["start", "end"] as const).flatMap(endpoint => {
  const head = arrowhead(shape, endpoint)
  return head ? [{...head, endpoint}] : []
})

// Only expose proportion controls when the polygon still has the native arrow
// topology. Irregular seven point polygons retain their vertex handles.
function canonicalArrowPoints(shape: Element): Point[] | null {
  if(graphicShapeType(shape) !== "arrow") return null
  const points = parsePoints(shapeGeometry(shape))
  if(points.length !== 7) return null
  const {x, y, width, height} = boundsForPoints(points), cy = y + height / 2
  const [a, b, c, d, e, f, g] = points
  const leftward = d.x < a.x, inverted = e.y < c.y
  const tail = leftward ? x + width : x, tip = leftward ? x : x + width
  const top = inverted ? y + height : y, bottom = inverted ? y : y + height
  const expected = [
    {x: tail, y: a.y}, {x: b.x, y: a.y}, {x: b.x, y: top}, {x: tip, y: cy},
    {x: b.x, y: bottom}, {x: f.x, y: g.y}, {x: tail, y: g.y},
  ]
  const scale = Math.max(1, width, height), epsilon = scale * 1e-5
  if(Math.abs(a.y + g.y - 2 * cy) > epsilon || Math.abs(b.y - a.y) > epsilon
    || Math.abs(f.y - g.y) > epsilon || Math.abs(b.x - f.x) > epsilon
    || Math.abs(c.x - b.x) > epsilon || Math.abs(e.x - b.x) > epsilon
    || Math.abs(c.y - top) > epsilon || Math.abs(e.y - bottom) > epsilon
    || Math.abs(d.x - tip) > epsilon || Math.abs(d.y - cy) > epsilon
    || expected.some((p, i) => Math.abs(points[i].x - p.x) > epsilon || Math.abs(points[i].y - p.y) > epsilon)) return null
  return points
}

const selectionBounds = (shape: Element) => unionBounds([shapeBounds(shape), ...arrowheads(shape).map(head => boundsForPoints(head.points))])
const visualBounds = (shape: Element) => {
  const bounds = selectionBounds(shape)
  const matrix = graphicShapeType(shape) === "connector" ? connectorMatrix(shape) : null
  return boundsForPoints([
    {x: bounds.x, y: bounds.y}, {x: bounds.x + bounds.width, y: bounds.y},
    {x: bounds.x + bounds.width, y: bounds.y + bounds.height}, {x: bounds.x, y: bounds.y + bounds.height},
  ].map(point => matrix ? applyMatrix(matrix, point) : rotateAround(point, shapeCenter(shape), rotationOf(shape))))
}

const shapePoints = (shape: Element): Point[] => editableShapePath(shape)?.points ?? (graphicShapeType(shape) === "freehand" ? graphicStrokePoints(shapeGeometry(shape))!
  : isPolygonShape(shape) || graphicShapeType(shape) === "connector" ? parsePoints(shapeGeometry(shape))
  : graphicShapeType(shape) === "line" ? [
    {x: attributeNumber(shapeGeometry(shape), "x1"), y: attributeNumber(shapeGeometry(shape), "y1")},
    {x: attributeNumber(shapeGeometry(shape), "x2"), y: attributeNumber(shapeGeometry(shape), "y2")},
  ] : [])

const shapePorts = (shape: Element): Record<PortDirection, Point> => {
  const bounds = shapeBounds(shape)
  const center = {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}
  const rotation = rotationOf(shape)
  const origin = shapeCenter(shape)
  return {
    n: rotateAround({x: center.x, y: bounds.y}, origin, rotation),
    e: rotateAround({x: bounds.x + bounds.width, y: center.y}, origin, rotation),
    s: rotateAround({x: center.x, y: bounds.y + bounds.height}, origin, rotation),
    w: rotateAround({x: bounds.x, y: center.y}, origin, rotation),
  }
}

const connectorRouting = (shape: Element): ConnectorRouting => {
  const geometry = shapeGeometry(shape)
  const path = graphicPathGeometry(geometry)
  return path ? path.kind === "curves" ? "curved" : "segmented" : parsePoints(geometry).length > 2 ? "orthogonal" : "straight"
}

const connectorMatrix = (shape: Element): Matrix => {
  const geometry = shapeGeometry(shape)
  const graphic = graphicContainerForNode(shape)
  if(graphic?.clientWidth) {
    const matrix = geometry.getCTM?.(), viewport = graphic.getCTM?.()
    if(matrix && viewport) {
      const local = viewport.inverse().multiply(matrix)
      if([local.a, local.b, local.c, local.d, local.e, local.f].every(Number.isFinite)) return local
    }
  }
  // Without SVG layout, compose the authored transforms via SVGTransformList.
  let local = new DOMMatrix()
  for(let node: Element | null = geometry; node && node !== graphic; node = node.parentElement) {
    const transforms = (node as SVGGraphicsElement).transform?.baseVal
    for(let index = (transforms?.numberOfItems ?? 0) - 1; index >= 0; index--) {
      const {a, b, c, d, e, f} = transforms.getItem(index).matrix
      local = new DOMMatrix([a, b, c, d, e, f]).multiply(local)
    }
  }
  return local
}

const connectorConversionPoints = (shape: Element): Point[] => {
  const type = graphicShapeType(shape)
  const geometry = shapeGeometry(shape)
  if(type === "line") {
    const line = geometry as SVGLineElement
    const coordinate = (name: "x1" | "y1" | "x2" | "y2") => line[name]?.baseVal?.value ?? attributeNumber(line, name)
    return [{x: coordinate("x1"), y: coordinate("y1")}, {x: coordinate("x2"), y: coordinate("y2")}]
  }
  if(type !== "polyline" && type !== "bezier" && type !== "curved-connector") return []
  const path = graphicPathGeometry(geometry)
  return path && !path.closed ? path.points : []
}

const connectorOrientation = (points: Point[]) => {
  if(points.length > 2) {
    const start = points[0]
    const next = points[1]
    return Math.abs(next.y - start.y) <= Math.abs(next.x - start.x) ? "horizontal" as const : "vertical" as const
  }
  const start = points[0] ?? {x: 0, y: 0}
  const end = points.at(-1) ?? start
  return Math.abs(end.x - start.x) >= Math.abs(end.y - start.y) ? "horizontal" as const : "vertical" as const
}

const connectorPoints = (start: Point, end: Point, routing: "straight" | "orthogonal" | "curved", orientation = connectorOrientation([start, end])) => {
  if(routing === "straight") return [start, end]
  const bend = routing === "curved" ? .8 : .5
  if(orientation === "horizontal") {
    const dx = (end.x - start.x) * bend
    return [start, {x: start.x + dx, y: start.y}, {x: end.x - dx, y: end.y}, end]
  }
  const dy = (end.y - start.y) * bend
  return [start, {x: start.x, y: start.y + dy}, {x: end.x, y: end.y - dy}, end]
}

const markConnectorPath = (path: Element) => {
  // SVG paths can represent either an editable line or a connection. Give the
  // connection a semantic role description that travels with the authored SVG.
  if(!path.hasAttribute("role")) path.setAttribute("role", "graphics-symbol")
  path.setAttribute("aria-roledescription", graphicConnectorRole)
}

const setConnectorEndpoints = (shape: Element, start: Point, end: Point, points: Point[]) => {
  const geometry = shapeGeometry(shape)
  const path = graphicPathGeometry(geometry)
  if(path) {
    const cubic = path.kind === "curves"
    const next = movePathPoint(points, 0, start, cubic, false)
    geometry.setAttribute("d", editablePath(movePathPoint(next, next.length - 1, end, cubic, false), path.kind))
  }
  else setPoints(geometry, connectorPoints(start, end, points.length > 2 ? "orthogonal" : "straight", connectorOrientation(points)))
}

function replaceConnectorGeometry(shape: SVGGraphicsElement, tag: "path" | "polyline", points: Point[]) {
  const geometry = shapeGeometry(shape)
  const next = document.createElementNS(SVG_NAMESPACE, tag)
  for(const attribute of geometry.attributes) {
    if(!attribute.namespaceURI && ["x1", "y1", "x2", "y2", "points", "d"].includes(attribute.name)) continue
    next.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
  }
  if(tag === "path") {
    markConnectorPath(next)
    next.setAttribute("d", editablePath(points, "curves"))
  }
  else next.setAttribute("points", points.map(({x, y}) => `${x},${y}`).join(" "))
  clearEditorMarkerClasses(next)
  next.append(...geometry.childNodes)
  geometry.replaceWith(next)
  return geometry === shape ? next : shape
}

const intersects = (left: Bounds, right: Bounds) => left.x <= right.x + right.width
  && left.x + left.width >= right.x
  && left.y <= right.y + right.height
  && left.y + left.height >= right.y

const shapeText = (shape: Element) => shape.localName === "text" && shape.namespaceURI === SVG_NAMESPACE ? shape as SVGTextElement : shape.localName === "g"
  ? Array.from(shape.children).find(child => child.localName === "text") as SVGTextElement | undefined ?? null
  : null

const shapeLabel = (shape: Element) => {
  const text = shapeText(shape)
  if(!text) return ""
  const lines = Array.from(text.children).filter(child => child.localName === "tspan" && child.hasAttribute("x") && child.hasAttribute("dy"))
  return lines.length ? lines.map(line => line.textContent ?? "").join("\n") : text.textContent ?? ""
}

const syncShapeText = (shape: Element) => {
  const text = shapeText(shape)
  if(!text) return
  if(readGraphicPreset(shapeGeometry(shape))?.definition.contentSize || text.style.whiteSpace === "pre-wrap" && text.style.inlineSize) return
  const center = shapeCenter(shape)
  text.setAttribute("x", cleanNumber(center.x))
  text.setAttribute("y", cleanNumber(center.y))
  const lines = Array.from(text.children).filter(child => child.localName === "tspan" && child.hasAttribute("x") && child.hasAttribute("dy")) as SVGTSpanElement[]
  lines.forEach((line, index) => {
    line.setAttribute("x", cleanNumber(center.x))
    line.setAttribute("dy", index === 0 ? `${cleanNumber(-(lines.length - 1) * 0.6)}em` : "1.2em")
  })
}

const imageReflection = (transform: string, bounds: Bounds) => {
  const match = transform.match(imageReflectionPattern)
  const horizontal = match?.[1] === "-1", vertical = match?.[2] === "-1"
  if(match && (horizontal || vertical)
    && Math.abs(Number(match[3]) - (horizontal ? 2 * bounds.x + bounds.width : 0)) < .0001
    && Math.abs(Number(match[4]) - (vertical ? 2 * bounds.y + bounds.height : 0)) < .0001) {
    return {horizontal, vertical, prefix: transform.slice(0, match.index).trim(), suffix: match[0]}
  }
  return {horizontal: false, vertical: false, prefix: transform, suffix: ""}
}

const setRotation = (shape: Element, angle: number) => {
  const original = shape.getAttribute("transform") ?? ""
  const image = shape.localName === "image" ? imageReflection(original, shapeBounds(shape)) : null
  const transform = image?.prefix ?? original
  const center = shapeCenter(shape)
  const rotation = `rotate(${cleanNumber(angle)} ${cleanNumber(center.x)} ${cleanNumber(center.y)})`
  const next = rotatePattern.test(transform)
    ? transform.replace(rotatePattern, rotation)
    : `${transform} ${rotation}`.trim()
  let result = next
  if(Math.abs(angle) < 0.005) {
    const withoutRotation = next.replace(rotatePattern, "").replace(/\s+/g, " ").trim()
    result = withoutRotation
  }
  if(image?.suffix) result = `${result} ${image.suffix}`.trim()
  result ? shape.setAttribute("transform", result) : shape.removeAttribute("transform")
}

const setShapeBounds = (shape: Element, next: Bounds, initial: Bounds, initialPoints: Array<{x: number, y: number}>,
  reflection: Reflection = {horizontal: false, vertical: false}, initialPreset?: ReturnType<typeof readGraphicPreset>, initialImageTransform?: string | null) => {
  const geometry = shapeGeometry(shape)
  const image = geometry.localName === "image" ? imageReflection(
    (initialImageTransform === undefined ? geometry.getAttribute("transform") : initialImageTransform) ?? "",
    initialImageTransform === undefined ? shapeBounds(shape) : initial) : null
  const minimum = ["rectangle", "ellipse", "image"].includes(graphicShapeType(shape) ?? "") ? 1 : 0
  const safe = {
    x: next.x,
    y: next.y,
    width: Math.max(minimum, next.width),
    height: Math.max(minimum, next.height),
  }
  const scalePoint = (point: {x: number, y: number}) => ({
    x: safe.x + (initial.width ? (reflection.horizontal ? 1 - (point.x - initial.x) / initial.width : (point.x - initial.x) / initial.width) * safe.width : point.x - initial.x),
    y: safe.y + (initial.height ? (reflection.vertical ? 1 - (point.y - initial.y) / initial.height : (point.y - initial.y) / initial.height) * safe.height : point.y - initial.y),
  })
  const preset = initialPreset === undefined ? readGraphicPreset(geometry) : initialPreset
  if(preset) {
    const reflected = {...preset, reflection: {
      horizontal: !!preset.reflection?.horizontal !== reflection.horizontal,
      vertical: !!preset.reflection?.vertical !== reflection.vertical,
    }}
    const text = preset.definition.contentSize && shapeText(shape)
    if(text) {
      const currentPreset = readGraphicPreset(geometry) ?? preset
      const current=shapeBounds(shape)
      const resizing=initialPreset !== undefined || Math.abs(safe.width-initial.width)>.01
      const dx=safe.x-current.x, dy=safe.y+(resizing ? (initial.height-current.height)/2 : 0)-current.y
      for(const [name,delta] of [["x",dx],["y",dy]] as const) {
        const value=text.getAttribute(name)
        if(value) text.setAttribute(name,value.replace(new RegExp(numberPattern,"g"), value => cleanNumber(Number(value)+delta)))
      }
      if(resizing) text.style.inlineSize = `${Math.max(1,safe.width-preset.definition.contentSize!.padding*2)}px`
      writeGraphicPreset(geometry,reflected,{...currentPreset.bounds,x:currentPreset.bounds.x+dx,y:currentPreset.bounds.y+dy,width:resizing ? Math.max(1,safe.width) : currentPreset.bounds.width})
      return
    }
    // Resize the contour's bounds while retaining the preset's design frame.
    // Use the current preview geometry so repeated frames do not compound.
    const current = initialPreset === undefined ? shapeBounds(shape) : initial
    const sx = current.width ? Math.max(1, safe.width) / current.width : 1
    const sy = current.height ? Math.max(1, safe.height) / current.height : 1
    writeGraphicPreset(geometry, reflected, {
      x: safe.x + (reflection.horizontal ? current.x + current.width - preset.bounds.x - preset.bounds.width : preset.bounds.x - current.x) * sx,
      y: safe.y + (reflection.vertical ? current.y + current.height - preset.bounds.y - preset.bounds.height : preset.bounds.y - current.y) * sy,
      width: preset.bounds.width * sx, height: preset.bounds.height * sy,
    })
    syncShapeText(shape)
    return
  }
  switch(graphicShapeType(shape)) {
    case "connector":
      if(geometry.localName === "polyline") {
        setPoints(geometry, initialPoints.map(scalePoint))
        break
      }
      // Path connectors use the same affine transform as other authored paths.
    case "polyline":
    case "bezier":
    case "freehand": {
      const points = initialPoints.map(scalePoint)
      let index = 0
      geometry.setAttribute("d", geometry.getAttribute("d")!.replace(new RegExp(numberPattern, "g"), () => {
        const point = points[Math.floor(index / 2)]
        return cleanNumber(index++ % 2 === 0 ? point.x : point.y)
      }))
      break
    }
    case "image":
    case "rectangle":
      geometry.setAttribute("x", cleanNumber(safe.x))
      geometry.setAttribute("y", cleanNumber(safe.y))
      geometry.setAttribute("width", cleanNumber(safe.width))
      geometry.setAttribute("height", cleanNumber(safe.height))
      if(image) {
        const horizontal = image.horizontal !== reflection.horizontal, vertical = image.vertical !== reflection.vertical
        const matrix = horizontal || vertical ? `matrix(${horizontal ? -1 : 1} 0 0 ${vertical ? -1 : 1} ${horizontal ? cleanNumber(2 * attributeNumber(geometry, "x") + attributeNumber(geometry, "width")) : 0} ${vertical ? cleanNumber(2 * attributeNumber(geometry, "y") + attributeNumber(geometry, "height")) : 0})` : ""
        const transform = `${image.prefix} ${matrix}`.trim()
        transform ? geometry.setAttribute("transform", transform) : geometry.removeAttribute("transform")
      }
      break
    case "ellipse":
      geometry.setAttribute("cx", cleanNumber(safe.x + safe.width / 2))
      geometry.setAttribute("cy", cleanNumber(safe.y + safe.height / 2))
      if(geometry.localName === "circle") {
        const radius = Math.max(0.5, Math.min(safe.width, safe.height) / 2)
        geometry.setAttribute("r", cleanNumber(radius))
      }
      else {
        geometry.setAttribute("rx", cleanNumber(safe.width / 2))
        geometry.setAttribute("ry", cleanNumber(safe.height / 2))
      }
      break
    case "line": {
      const points = initialPoints.map(scalePoint)
      geometry.setAttribute("x1", cleanNumber(points[0]?.x ?? safe.x))
      geometry.setAttribute("y1", cleanNumber(points[0]?.y ?? safe.y))
      geometry.setAttribute("x2", cleanNumber(points[1]?.x ?? safe.x + safe.width))
      geometry.setAttribute("y2", cleanNumber(points[1]?.y ?? safe.y + safe.height))
      break
    }
    case "triangle":
    case "diamond":
    case "hexagon":
    case "star":
    case "arrow":
    case "polygon": setPoints(geometry, initialPoints.map(scalePoint)); break
  }
  syncShapeText(shape)
}

/** Native SVG insertion and direct manipulation. Authored geometry stays in
 * SVG attributes; every handle and control is placed in the shadow appendix. */
export class GraphicFeature extends EditorFeature {
  protected handlesAppendixInteractions = true

  protected handlesCapturedElementInteractions = true
  #pendingImport: {pickerId?: string, apply: (file: File | null) => Promise<void>, cancel: () => void} | null = null
  #selectedShapes = new Set<SVGGraphicsElement>()
  #shapePastes = new WeakMap<SVGSVGElement, {key: string, shapes: SVGGraphicsElement[]}>()
  #primaryShape: SVGGraphicsElement | null = null
  #interaction: Interaction | null = null
  #connector: ConnectorDrawInteraction | null = null
  #marquee: MarqueeInteraction | null = null
  #pan: PanInteraction | null = null
  #stroke: StrokeInteraction | null = null
  #path: PathInteraction | null = null
  #drawMode: Exclude<GraphicMode, "select"> = "draw"
  #activePathPoint: {shape: SVGGraphicsElement, index: number} | null = null
  #drawObserver: MutationObserver | null = null
  #drawGraphic: SVGSVGElement | null = null
  #drawPaint: GraphicShapePaint = {...defaultGraphicShapePaint}
  #drawCursorStylesheet: CSSStyleSheet | null = null
  #untrackDrawCursor?: () => void
  #labelEditor: LabelEditor | null = null
  #overlay: HTMLElement | null = null
  #handleOffsets = new WeakMap<Element, Point>()
  #refreshQueued = false
  #frame: number | null = null
  #presentedGraphic: SVGSVGElement | null = null
  #overflowStylesheet: CSSStyleSheet | null = null
  #overflowRule = ""
  #presentationObserver: MutationObserver | null = null
  #presentationResizeObserver: ResizeObserver | null = null
  #spaceDown = false
  #lockedShapes = new Set<SVGGraphicsElement>()
  #viewportState = new WeakMap<SVGSVGElement, GraphicViewport>()
  #navigatedGraphics = new Set<SVGSVGElement>()
  #options: Record<GraphicOption, boolean> = {grid: true, snap: true, guides: true}
  #insertionPointer: Point | null = null
  #shapePreview: {graphic: SVGSVGElement, shape: GraphicShapeType, paint?: GraphicShapePaint, code?: string, key?: string, root?: SVGSVGElement, element?: SVGGraphicsElement} | null = null

  enable() {
    if(this.isEnabled) return
    super.enable()
    window.addEventListener("resize", this.#scheduleRefresh)
    window.addEventListener("blur", this.#handleWindowBlur)
    document.addEventListener("scroll", this.#scheduleRefresh, true)
    document.fonts?.addEventListener("loadingdone",this.#scheduleRefresh)
  }

  disable() {
    this.#shapePastes = new WeakMap()
    if(!this.isEnabled) return
    this.#insertionPointer = null
    this.#clearShapePreview()
    this.#pendingImport?.cancel()
    window.removeEventListener("resize", this.#scheduleRefresh)
    window.removeEventListener("blur", this.#handleWindowBlur)
    document.removeEventListener("scroll", this.#scheduleRefresh, true)
    document.fonts?.removeEventListener("loadingdone",this.#scheduleRefresh)
    this.#cancelInteraction()
    this.#cancelConnector()
    this.#cancelMarquee()
    this.#cancelPan()
    this.#cancelStroke()
    this.#setDrawGraphic(null)
    this.#closeLabelEditor(false, false)
    this.#clearCanvasPresentation()
    this.#clearShapeSelection()
    this.#clearLocks()
    this.#resetViewports()
    this.#overlay?.remove()
    this.#overlay = null
    this.#interaction = null
    this.#connector = null
    super.disable()
  }

  actions = {
    setGraphicShapePreview: ({shape, paint, code, key}: {type: "setGraphicShapePreview", shape: GraphicShapeType | null, paint?: GraphicShapePaint, code?: string, key?: string}) => {
      this.#clearShapePreview()
      const graphic = this.#capturedGraphic()
      if(!shape || !isGraphicShapeType(shape) || !graphic || !this.#canEditGraphic(graphic)
        || this.#drawGraphic || this.editor.features.mark.isSVGTextSelection) return
      this.#shapePreview = {graphic, shape, paint, code, key}
      this.#updateShapePreview()
    },
    setGraphicMode: ({mode, paint}: {type: "setGraphicMode", mode: GraphicMode, paint?: GraphicShapePaint}) => {
      if(!["select", "draw", "lines", "curves"].includes(mode) || !this.isEnabled || this.editor.isEditingLocked) return
      const graphic = this.#capturedGraphic()
      if(!graphic || !this.#canEditGraphic(graphic)) return
      this.#cancelPointer()
      this.#clearShapePreview()
      this.#closeLabelEditor(true)
      this.#drawMode = mode === "select" ? "draw" : mode
      if(paint) this.#drawPaint = {...this.#drawPaint, ...paint}
      this.#setDrawGraphic(mode !== "select" ? graphic : null)
      this.#clearShapeSelection()
      this.#refresh()
      this.editor.postSelectionPath()
    },
    setGraphicDrawPaint: ({paint}: {type: "setGraphicDrawPaint", paint: GraphicShapePaint}) => {
      if(paint && typeof paint === "object") this.#drawPaint = {...this.#drawPaint, ...paint}
      this.#updateDrawCursor()
    },
    setGraphicFile: ({file, pickerId}: {type: "setGraphicFile", file: File | null, pickerId: string}) => {
      return this.#pendingImport?.pickerId === pickerId ? this.#pendingImport.apply(file) : undefined
    },
    importGraphic: ({pickerId}: {type: "importGraphic", pickerId?: string}) => {
      this.#pendingImport?.cancel()
      if(!this.isEnabled || this.editor.isEditingLocked) return false
      const target = this.#activeGraphic()
      const range = document.getSelection()?.rangeCount ? document.getSelection()!.getRangeAt(0).cloneRange() : null
      let cancelled = false
      let finish = () => {}
      let input: HTMLInputElement | undefined
      const cleanup = () => {
        cancelled = true
        if(input) {
          input.onchange = null
          input.removeEventListener("cancel", cancel)
          input.remove()
        }
        if(this.#pendingImport === pending) this.#pendingImport = null
      }
      const cancel = () => { cleanup(); finish() }
      const pending = {pickerId, cancel, apply: async (file: File | null) => {
        try {
          if(cancelled || !file) return
          if(!/\.svg$/i.test(file.name)) throw new TypeError("Choose an SVG file")
          const source = await file.text()
          if(cancelled || !this.isEnabled || this.editor.isEditingLocked || target && !this.#canEditGraphic(target)) return
          const parsed = new DOMParser().parseFromString(source, "image/svg+xml")
          const root = parsed.documentElement
          if(parsed.querySelector("parsererror") || root.localName !== "svg" || root.namespaceURI !== SVG_NAMESPACE) {
            throw new TypeError("The file does not contain valid SVG")
          }
          stripActiveContent(root)
          clearEditorMarkerClasses(root)
          const graphic = document.importNode(root, true) as unknown as SVGSVGElement
          remapPastedAuthoredIds(graphic, document, target ?? undefined)
          this.editor.doc.stopCapturing()
          if(target) {
            this.#cancelInteraction()
            this.#closeLabelEditor(false, false)
            this.#clearShapeSelection()
            target.replaceWith(graphic)
          }
          else {
            if(!range?.startContainer.isConnected || !range.endContainer.isConnected) return
            const selection = document.getSelection()!
            selection.removeAllRanges()
            selection.addRange(range)
            this.editor.features.manipulation.insert(graphic)
          }
          if(graphic.isConnected) {
            this.editor.features.selection.captureElement(graphic)
            this.#refresh()
            this.editor.postSelectionPath(true)
          }
          this.editor.doc.stopCapturing()
        }
        finally { cleanup() }
      }}
      this.#pendingImport = pending
      // Host controls open their picker in the originating click's user activation.
      if(pickerId !== undefined) return true
      const picker = input = document.createElement("input")
      picker.type = "file"
      picker.accept = ".svg,image/svg+xml"
      picker.hidden = true
      this.editor.addAppendix(picker)
      return new Promise<void>((resolve, reject) => {
        finish = resolve
        picker.addEventListener("cancel", cancel, {once: true})
        picker.onchange = () => {
          void pending.apply(picker.files?.[0] ?? null).then(resolve, reject)
        }
        try { picker.click() }
        catch(error) { reject(error); cancel() }
      })
    },
    serializeGraphic: async (_: {type: "serializeGraphic"}) => {
      const graphic = this.#activeGraphic()
      if(!graphic?.isConnected) return null
      const clone = clearEditorMarkerClasses(graphic.cloneNode(true)) as Element
      await this.editor.inlineBlobSources(clone)
      return new XMLSerializer().serializeToString(clone)
    },
    insertGraphic: ({shape}: {type: "insertGraphic", shape?: GraphicShapeType}) => {
      if(shape !== undefined && !isGraphicShapeType(shape)) throw new TypeError(`Unsupported graphic shape '${String(shape)}'`)
      const graphic = this.createGraphic(shape)
      this.editor.features.manipulation.insert(graphic, 0, false, this.editor.features.canvas.active || this.editor.features.slides.active || undefined)
      this.captureInsertedGraphic(graphic)
    },
    addGraphicShape: ({shape, paint, onlyIfUnselected}: {type: "addGraphicShape", shape: GraphicShapeType, paint?: GraphicShapePaint, onlyIfUnselected?: boolean}) => {
      if(!isGraphicShapeType(shape)) throw new TypeError(`Unsupported graphic shape '${String(shape)}'`)
      const graphic = this.#capturedGraphic()
      if(!graphic) return
      if(onlyIfUnselected && (this.selectedShapes.length || this.editor.features.mark.isSVGTextSelection)) return
      this.#insertShape(graphic, shape, paint, this.#shapeInsertionPoint(graphic))
    },
    setGraphicParameter: ({name, value}: {type: "setGraphicParameter", name: string, value: string}) => {
      const shapes = this.selectedShapes
      if(!shapes.length || typeof value !== "string") return
      const sharedParameter = name === "fill" || name === "stroke" || name === "stroke-width" || name === "opacity"
      if(shapes.length > 1 && !sharedParameter) return
      const attached = this.#captureAttachedConnectors(this.#capturedGraphic(), shapes)
      const replacements = new Map<Element, Element>()
      this.editor.doc.stopCapturing()
      const nextShapes = shapes.map(shape => {
        const next = this.#setParameter(shape, name, value)
        if(next !== shape) replacements.set(shape, next)
        return next
      })
      this.#applyAttachedConnectors(attached, replacements)
      if(replacements.size) {
        const primary = this.selectedShape
        this.#setShapeSelection(nextShapes, primary ? replacements.get(primary) as SVGGraphicsElement ?? primary : null)
      }
      // Paint and connector conversion preserve geometry. Refitting a resized
      // or navigated viewport here can change the shape's rendered placement.
      if(name !== "fill" && name !== "stroke" && name !== "opacity" && name !== "convert-to-connector") this.#fitSelectedStandaloneGraphic()
      this.editor.doc.stopCapturing()
      this.#refresh()
      this.editor.postSelectionPath()
    },
    setGraphicAlternativeText: ({value}: {type: "setGraphicAlternativeText", value: string | null}) => {
      if(value !== null && typeof value !== "string") return false
      const selected = $.selectedElement
      const graphic = this.#activeGraphic() ?? (selected?.localName === "svg" && selected.namespaceURI === SVG_NAMESPACE
        ? selected as SVGSVGElement : null)
      if(!graphic?.isConnected || !document.body.contains(graphic)) return false
      if(value) graphic.setAttribute("aria-label", value)
      else graphic.removeAttribute("aria-label")
      this.#refresh()
      this.editor.postSelectionPath()
      return true
    },
    toggleGraphicOption: ({name}: {type: "toggleGraphicOption", name: GraphicOption}) => {
      if(name !== "grid" && name !== "snap" && name !== "guides") return
      this.#options[name] = !this.#options[name]
      this.#syncCanvasPresentation()
      if(!this.#options.guides) this.#setGuides({})
      this.editor.postSelectionPath()
    },
    arrangeGraphicShapes: ({operation}: {type: "arrangeGraphicShapes", operation: GraphicArrangeOperation}) => {
      if(!isGraphicArrangeOperation(operation)) return
      this.#arrange(operation)
    },
    deleteGraphicShapes: (_: {type: "deleteGraphicShapes"}) => {
      const graphic = this.#capturedGraphic()
      const shapes = this.selectedShapes
      if(!graphic || !this.#canDeleteSelection(graphic, shapes)) return false
      this.#deleteShapes(graphic, shapes)
      return true
    },
    manageGraphicLayer: ({operation, index}: {
      type: "manageGraphicLayer"
      operation: GraphicLayerOperation
      index: number
    }) => {
      if(!isGraphicLayerOperation(operation) || !Number.isInteger(index) || index < 0) return
      this.#manageLayer(operation, index)
    },
    navigateGraphic: ({operation, zoom}: {
      type: "navigateGraphic"
      operation: GraphicViewportOperation
      zoom?: number
    }) => {
      if(!isGraphicViewportOperation(operation)) return
      if(operation === "set-zoom" && (typeof zoom !== "number" || !Number.isFinite(zoom))) return
      this.#navigate(operation, zoom)
    },
  } as const

  get selectedShapes() {
    const standalone = this.#standaloneShape()
    if(standalone) return [standalone]
    const graphic = this.#capturedGraphic()
    return Array.from(this.#selectedShapes).filter(shape => shape.isConnected && graphic?.contains(shape))
  }

  get selectedShape() {
    const standalone = this.#standaloneShape()
    if(standalone) return standalone
    return this.#primaryShape && this.selectedShapes.includes(this.#primaryShape) ? this.#primaryShape : null
  }

  get isPOIInteraction() { return Boolean(this.#interaction && ["adjust", "path-point", "vertex", "inner-radius", "arrow-shaft", "arrow-head-start", "arrow-head-width"].includes(this.#interaction.kind)) }

  getState(): GraphicSelectionState | undefined {
    const capture = this.#capturedGraphic()
    const selected = $.selectedElement
    const graphic = capture ?? (selected?.localName === "svg" && selected.namespaceURI === SVG_NAMESPACE
      ? selected as SVGSVGElement
      : null)
    if(!graphic) return
    const shapes = this.selectedShapes
    const shape = shapes.length === 1 ? shapes[0] : null
    const parameterShape = shape ?? this.selectedShape ?? shapes.at(-1) ?? null
    const type = graphicShapeType(shape)
    this.#pruneLocks()
    const roots = graphicShapeRoots(graphic)
    const layers = roots.flatMap((root, index) => {
      const layerType = graphicShapeType(root)
      if(!layerType) return []
      const fallback = graphicShapeOptions.find(option => option.type === layerType)?.label ?? (layerType === "rectangle" ? "Rectangle" : "Shape")
      return [{
        index,
        label: shapeLabel(root).trim() || `${fallback} ${index + 1}`,
        type: layerType,
        selected: this.#selectedShapes.has(root),
        primary: this.#primaryShape === root,
        visible: root.getAttribute("visibility") !== "hidden",
        locked: this.#isLocked(root),
      }]
    })
    const viewport = this.#viewport(graphic)
    const viewportChanged = Math.abs(viewport.scale - 1) > 0.0001 || viewport.x !== 0 || viewport.y !== 0
    return {
      active: true,
      capture: Boolean(capture),
      ...(graphic.hasAttribute("aria-label") ? {alternativeText: graphic.getAttribute("aria-label") ?? ""} : {}),
      mode: this.#drawGraphic === graphic ? this.#drawMode : "select",
      selectionCount: shapes.length,
      ...(capture && this.#canDeleteSelection(capture, shapes) ? {canDeleteSelection: true} : {}),
      options: {...this.#options},
      ...(layers.length ? {layers} : {}),
      ...(viewportChanged ? {viewport: {zoom: Math.round(viewport.scale * 100)}} : {}),
      ...(parameterShape ? {parameters: this.#parameters(parameterShape)} : {}),
      ...(shape && type ? {shape: type} : {}),
      ...(shape && !this.#isLocked(shape) && connectorConversionPoints(shape).length > 1 ? {canConvertToConnector: true} : {}),
    }
  }

  /** Finish insertion with the canvas captured and its initial shape selected. */
  captureInsertedGraphic(graphic: SVGSVGElement) {
    if(!this.#canEditGraphic(graphic)) return
    this.#cancelPointer()
    this.#clearShapeSelection()
    this.editor.features.selection.captureElement(graphic)
    const shape = standaloneGraphicShape(graphic)
    if(shape) this.#selectShape(shape)
    this.#refresh()
    this.editor.postSelectionPath(true)
  }

  /** Repositions direct-manipulation chrome after another editor feature has
   * reconciled authored or collaborative DOM changes. */
  refresh() {
    this.#refresh()
  }

  #insertShape(graphic: SVGSVGElement, shape: GraphicShapeType, paint?: GraphicShapePaint, point?: Point, label = "Text") {
    let element = this.#createShape(shape, graphicShapeRoots(graphic).length, graphic)
    this.#applyShapePaint(element, shape, paint)
    graphic.append(element)
    if(shape === "text-box") element = this.#setLabel(element, label)
    if(point) {
      const bounds = shapeBounds(element)
      this.#moveShape(element, point.x - bounds.x - bounds.width / 2, point.y - bounds.y - bounds.height / 2)
    }
    if(point && this.#capturedGraphic() !== graphic) this.editor.features.selection.captureElement(graphic)
    this.#selectShape(element)
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #rememberInsertionPointer(event: PointerEvent) {
    this.#insertionPointer = event.pointerType === "touch" || isAppendixInteraction(event) || isFormControlInteraction(event)
      || isWidgetShadowInteraction(event, this.editor.schema) ? null : {x: event.clientX, y: event.clientY}
    this.#updateShapePreview()
  }

  #clearShapePreview() {
    this.#shapePreview?.root?.remove()
    this.#shapePreview = null
  }

  #shapePreviewPoint() {
    const preview = this.#shapePreview, pointer = this.#insertionPointer
    if(!preview || !pointer || preview.graphic !== this.#capturedGraphic() || !this.#canEditGraphic(preview.graphic)
      || this.#drawGraphic || this.editor.features.mark.isSVGTextSelection) return null
    const graphic = preview.graphic, box = graphicViewBox(graphic)
    const local = applyInverseMatrix(this.#baseScreenMatrix(graphic), pointer)
    if(local.x < box.x || local.x > box.x + box.width || local.y < box.y || local.y > box.y + box.height) return null
    const target = this.editor.hitTestBeneathAppendix(() => document.elementFromPoint?.(pointer.x, pointer.y))
    return graphicContainerForNode(target ?? null) === graphic ? this.#clientPoint(graphic, pointer.x, pointer.y) : null
  }

  #updateShapePreview() {
    const preview = this.#shapePreview
    if(!preview) return
    if(preview.graphic !== this.#capturedGraphic() || !this.#canEditGraphic(preview.graphic)
      || this.#drawGraphic || this.editor.features.mark.isSVGTextSelection) { this.#clearShapePreview(); return }
    const point = this.#shapePreviewPoint()
    if(!point) { preview.root?.setAttribute("display", "none"); return }
    const graphic = preview.graphic
    if(!preview.root) {
      const root = document.createElementNS(SVG_NAMESPACE, "svg")
      root.classList.add("◆", "◆editor-only", "◆graphic-preview", "◆graphic-insertion-preview")
      root.setAttribute("part", "graphic-preview")
      root.setAttribute("aria-hidden", "true")
      root.style.opacity = ".4"
      root.setAttribute("viewBox", graphic.getAttribute("viewBox") ?? "0 0 1600 900")
      const aspect = graphic.getAttribute("preserveAspectRatio")
      if(aspect) root.setAttribute("preserveAspectRatio", aspect)
      this.editor.addAppendix(root)
      preview.root = root
      this.#positionPreviewRoot(root, graphic)
      let element = this.#createShape(preview.shape, 0, root, graphic)
      root.append(element)
      this.#applyShapePaint(element, preview.shape, preview.paint)
      if(preview.shape === "text-box") element = this.#setLabel(element, "Text")
      preview.element = element
    }
    preview.root.removeAttribute("display")
    this.#positionPreviewRoot(preview.root, graphic)
    const bounds = shapeBounds(preview.element!)
    this.#moveShape(preview.element!, point.x - bounds.x - bounds.width / 2, point.y - bounds.y - bounds.height / 2)
    if(this.#presentedGraphic === graphic) this.#updateOverflowPresentation(graphic)
  }

  #placePreviewShape(event: PointerEvent) {
    const preview = this.#shapePreview
    if(!preview || event.button !== 0 || event.ctrlKey || event.metaKey || this.#spaceDown
      || isAppendixInteraction(event) || isFormControlInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema)) return false
    const point = this.#shapePreviewPoint()
    if(!point) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    this.editor.doc.stopCapturing()
    this.#insertShape(preview.graphic, preview.shape, preview.paint, point)
    this.editor.doc.stopCapturing()
    return true
  }

  #shapeInsertionPoint(graphic: SVGSVGElement): Point {
    const box = graphicViewBox(graphic)
    const base = this.#baseScreenMatrix(graphic)
    const pointer = this.#insertionPointer
    if(pointer) {
      const local = applyInverseMatrix(base, pointer)
      const target = this.editor.hitTestBeneathAppendix(() => document.elementFromPoint?.(pointer.x, pointer.y))
      if(local.x >= box.x && local.x <= box.x + box.width && local.y >= box.y && local.y <= box.y + box.height
        && graphicContainerForNode(target ?? null) === graphic) return this.#clientPoint(graphic, pointer.x, pointer.y)
    }
    const center = applyMatrix(base, {x: box.x + box.width / 2, y: box.y + box.height / 2})
    return this.#clientPoint(graphic, center.x, center.y)
  }

  #applyShapePaint(element: SVGGraphicsElement, shape: GraphicShapeType, paint?: GraphicShapePaint) {
    for(const name of ["fill", "stroke", "stroke-width", "opacity"] as const) {
      const value = paint?.[name]
      if(typeof value === "string" && !(name === "fill" && graphicShapeIsOpen(shape))) {
        this.#setParameter(element, name, value)
      }
    }
  }

  get textInsertionGraphic() {
    const selected = $.selectedElement
    const graphic = this.#activeGraphic() ?? (selected?.localName === "svg" && selected.namespaceURI === SVG_NAMESPACE ? selected as SVGSVGElement : null)
    return graphic && this.#canEditGraphic(graphic) ? graphic : null
  }

  #canEditGraphic(graphic: SVGSVGElement) {
    return this.isEnabled && !this.editor.isEditingLocked && graphic.isConnected
      && getDocumentRoot().contains(graphic) && !atomicEditingContainer(graphic.parentElement, this.editor.schema)
  }

  #insertText(graphic: SVGSVGElement, value: string, point?: Point) {
    if(!value || !this.#canEditGraphic(graphic)) return false
    this.#closeLabelEditor(true, false)
    this.editor.doc.stopCapturing()
    this.editor.features.selection.captureElement(graphic)
    this.#insertShape(graphic, "text-box", undefined, point, value)
    this.editor.doc.stopCapturing()
    return true
  }

  #shapeClipboardHTML(copyId = crypto.randomUUID()) {
    const graphic = this.#capturedGraphic()
    const selected = new Set(this.selectedShapes)
    if(!graphic || !this.#canEditGraphic(graphic) || this.textEditingRange || !selected.size) return null
    const svg = document.createElementNS(SVG_NAMESPACE, "svg")
    svg.setAttribute("data-webwriter-shapes", "1")
    svg.setAttribute("data-webwriter-copy", copyId)
    for(const shape of graphicShapeRoots(graphic)) {
      if(selected.has(shape)) svg.append(clearEditorMarkerClasses(shape.cloneNode(true)))
    }
    return svg.outerHTML
  }

  async copy() {
    const html = this.#shapeClipboardHTML()
    if(!html || typeof ClipboardItem !== "function" || !navigator.clipboard?.write) return false
    await navigator.clipboard.write([new ClipboardItem({"text/html": new Blob([html], {type: "text/html"})})])
    return true
  }

  async cut() {
    const graphic = this.#capturedGraphic()
    const shapes = this.selectedShapes
    const id = crypto.randomUUID()
    const html = this.#shapeClipboardHTML(id)
    if(!graphic || !html || typeof ClipboardItem !== "function" || !navigator.clipboard?.write) return false
    await navigator.clipboard.write([new ClipboardItem({"text/html": new Blob([html], {type: "text/html"})})])
    if(this.#capturedGraphic() !== graphic || !this.editor.features.slides.allowsSelection()
      || !this.editor.features.board.allowsSelection() || this.#shapeClipboardHTML(id) !== html
      || shapes.length !== this.selectedShapes.length || shapes.some(shape => !this.selectedShapes.includes(shape))) return false
    this.#deleteShapes(graphic, shapes)
    return true
  }

  #canDeleteSelection(graphic: SVGSVGElement, shapes: SVGGraphicsElement[]) {
    return shapes.length > 0 && !this.#labelEditor && this.#drawGraphic !== graphic && this.#canEditGraphic(graphic)
      && this.editor.features.slides.allowsSelection() && this.editor.features.board.allowsSelection()
      && shapes.every(shape => !this.#isLocked(shape) && this.editor.allows("delete", shape))
  }

  #deleteShapes(graphic: SVGSVGElement, shapes: SVGGraphicsElement[]) {
    const connectors = new Set(this.#captureAttachedConnectors(graphic, shapes).map(item => item.source))
    this.editor.doc.stopCapturing()
    connectors.forEach(connector => connector.remove())
    shapes.forEach(shape => shape.remove())
    this.editor.doc.stopCapturing()
    this.#clearShapeSelection()
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #pasteShapes(graphic: SVGSVGElement, html: string) {
    if(!html || !this.#canEditGraphic(graphic)) return false
    const {fragment} = this.editor.parseHTMLFragment(html, true, false)
    const svg = fragment.firstElementChild
    if(fragment.children.length !== 1 || svg?.namespaceURI !== SVG_NAMESPACE || svg.localName !== "svg"
      || svg.getAttribute("data-webwriter-shapes") !== "1") return false
    const shapes = Array.from(svg.children)
    if(!shapes.length || shapes.some(shape => !graphicShapeType(shape))) return false
    const key = svg.getAttribute("data-webwriter-copy") ?? html
    const previous = this.#shapePastes.get(graphic)
    const last = previous?.key === key && previous.shapes.length === shapes.length
      && previous.shapes.every(shape => shape.parentNode === graphic) ? previous.shapes : null
    const previousBounds = last ? shapeBounds(last[0]) : null
    remapPastedAuthoredIds(fragment, document)
    this.editor.doc.stopCapturing()
    for(const shape of shapes) {
      clearEditorMarkerClasses(shape)
      graphic.append(shape)
    }
    const bounds = shapeBounds(shapes[0])
    const dx = 24 + (previousBounds ? previousBounds.x - bounds.x : 0)
    const dy = 24 + (previousBounds ? previousBounds.y - bounds.y : 0)
    shapes.forEach(shape => this.#moveShape(shape, dx, dy))
    this.#shapePastes.set(graphic, {key, shapes: shapes as SVGGraphicsElement[]})
    this.editor.features.selection.captureElement(graphic)
    this.#setShapeSelection(shapes as SVGGraphicsElement[])
    this.editor.doc.stopCapturing()
    this.#refresh()
    this.editor.postSelectionPath()
    return true
  }

  /** Routes the toolbar clipboard command to the live graphic or label. */
  async paste() {
    const graphic = this.textInsertionGraphic
    const label = this.#labelEditor
    if(!graphic || !navigator.clipboard?.read) return false
    const range = label ? this.textEditingRange : null
    if(label && !range) return false
    const startNode = range?.startContainer, startOffset = range?.startOffset
    const endNode = range?.endContainer, endOffset = range?.endOffset
    const selectedText = range?.toString()
    const stillCurrent = () => {
      if(graphic !== this.textInsertionGraphic || label !== this.#labelEditor) return false
      if(!label) return true
      const current = this.textEditingRange
      return Boolean(current && current.startContainer === startNode && current.startOffset === startOffset
        && current.endContainer === endNode && current.endOffset === endOffset && current.toString() === selectedText)
    }
    const items = await navigator.clipboard.read()
    const html = await clipboardText(items, "text/html") ?? ""
    if(!stillCurrent()) return false
    if(!label && this.#pasteShapes(graphic, html)) return true
    const value = await clipboardText(items, "text/plain")
    if(!value || !stillCurrent()) return false
    if(label) {
      this.editor.features.mark.handleSVGTextInput(new InputEvent("beforeinput", {inputType: "insertFromPaste", data: value, cancelable: true}))
      this.#positionLabelEditor()
      return true
    }
    return this.#insertText(graphic, value)
  }

  #dropShape(event: DragEvent) {
    const data = event.dataTransfer
    if(!data?.types.includes(graphicShapeDragType)) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    const graphic = this.#shapeDropGraphic(event)
    data.dropEffect = graphic ? "copy" : "none"
    if(!graphic) return true
    this.editor.features.manipulation.endNodeDrag()
    const detail = readGraphicShapeDrag(data)
    if(!detail) return true
    const point = applyInverseMatrix(this.#screenMatrix(graphic), {x: event.clientX, y: event.clientY})
    this.editor.doc.stopCapturing()
    this.#insertShape(graphic, detail.shape, detail.paint, point)
    this.editor.doc.stopCapturing()
    return true
  }

  #shapeDropGraphic(event: DragEvent) {
    const graphic = this.#capturedGraphic()
    if(!graphic || !this.#canEditGraphic(graphic) || this.#imageDropGraphic(event) !== graphic) return null
    // Ignore native pan/zoom when testing the canvas viewport. Visible overflow
    // from a shape remains outside the drop area even if it is hit-testable.
    const point = applyInverseMatrix(this.#baseScreenMatrix(graphic), {x:event.clientX,y:event.clientY})
    const box = graphicViewBox(graphic)
    return point.x >= box.x && point.x <= box.x+box.width && point.y >= box.y && point.y <= box.y+box.height ? graphic : null
  }

  /** Resolve the authored graphic beneath editing chrome at execution time. */
  dropPosition(event: DragEvent) {
    const graphic = this.#imageDropGraphic(event)
    if(!graphic) return null
    return {graphic, ...applyInverseMatrix(this.#screenMatrix(graphic), {x: event.clientX, y: event.clientY})}
  }

  #rejectRibbonDrop(event: DragEvent) {
    const data = event.dataTransfer
    if(!data || ![elementDragType, ribbonInsertionDragType].some(type => data.types.includes(type)) || !this.#imageDropGraphic(event)) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    data.dropEffect = "none"
    if(hasPresentationState(document.body, "drop-selection-active")) this.editor.features.manipulation.endNodeDrag()
    return true
  }

  // Claim graphic drops before document insertion resolves a text caret.
  captureListeners: DocumentListenerMap = {
    copy: event => {
      if(event.defaultPrevented || isAppendixInteraction(event) || isFormControlInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || !event.clipboardData) return
      const html = this.#shapeClipboardHTML()
      if(!html) return
      event.clipboardData.setData("text/html", html)
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    cut: event => {
      if(event.defaultPrevented || isAppendixInteraction(event) || isFormControlInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || !event.clipboardData) return
      const graphic = this.#capturedGraphic()
      const shapes = this.selectedShapes
      const html = this.#shapeClipboardHTML()
      if(!graphic || !html) return
      event.clipboardData.setData("text/html", html)
      event.preventDefault()
      event.stopImmediatePropagation()
      this.#deleteShapes(graphic, shapes)
    },
    pointerdown: event => {
      this.#rememberInsertionPointer(event)
      if(this.#placePreviewShape(event)) return
      if(!this.#labelEditor || event.button !== 0) return
      const path = event.composedPath()
      // The outer graphic's transform controls consume the event before our
      // regular listener. Leave text editing before either set of controls acts.
      if(this.#overlay && path.includes(this.#overlay)
        || path.some(target => target instanceof Element && target.id === "◆transform-overlay")) this.#closeLabelEditor(true)
    },
    pointermove: event => this.#rememberInsertionPointer(event),
    pointerout: event => { if(!event.relatedTarget) { this.#insertionPointer = null; this.#updateShapePreview() } },
    pointercancel: () => { this.#insertionPointer = null; this.#clearShapePreview() },
    dragover: event => {
      if(event.defaultPrevented || this.#rejectRibbonDrop(event)) return
      if(event.dataTransfer?.types.includes(graphicShapeDragType)) {
        // Keyboard shapes belong to the current captured canvas. Claim even
        // rejected hovers so document drop carets cannot release its capture.
        event.preventDefault()
        event.stopImmediatePropagation()
        event.dataTransfer.dropEffect = this.#shapeDropGraphic(event) ? "copy" : "none"
        return
      }
      if(!this.#imageDropGraphic(event) || !event.dataTransfer) return
      const data = event.dataTransfer
      if(!Array.from(data.items).some(item => item.kind === "file" && (!item.type || /^(image|audio|video)\//.test(item.type)))
        && !Array.from(data.types).some(type => type === "text/plain" || type === "text/html" || type === "text/uri-list")) return
      event.preventDefault()
      event.stopImmediatePropagation()
      data.dropEffect = "copy"
    },
    drop: event => {
      if(event.defaultPrevented || this.#rejectRibbonDrop(event)) return
      if(event.dataTransfer && [elementDragType, ribbonInsertionDragType].some(type => event.dataTransfer!.types.includes(type))) return
      if(this.#dropShape(event)) return
      this.#dropImage(event)
      if(event.defaultPrevented) return
      const graphic = this.#imageDropGraphic(event)
      const value = event.dataTransfer?.getData("text/plain")
      if(!graphic || !value) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.#insertText(graphic, value, applyInverseMatrix(this.#screenMatrix(graphic), {x: event.clientX, y: event.clientY}))
    },
    paste: event => {
      if(event.defaultPrevented || isAppendixInteraction(event) || isFormControlInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || this.textEditingRange) return
      const graphic = this.textInsertionGraphic
      const html = event.clipboardData?.getData("text/html") ?? ""
      if(graphic && this.#pasteShapes(graphic, html)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        return
      }
      const value = event.clipboardData?.getData("text/plain")
      if(!graphic || !value) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.#insertText(graphic, value)
    },
  }

  #imageDropGraphic(event: DragEvent) {
    if(!this.isEnabled || this.editor.isEditingLocked || isWidgetShadowInteraction(event, this.editor.schema)) return null
    const target = this.editor.features.media.mediaDropTarget(event)
      ?? (event.target instanceof Node ? event.target : null)
    const direct = graphicContainerForNode(target)
    const root = getDocumentRoot()
    // Only an SVG svg inside the root can qualify below. Without one, skip the
    // hit test: its temporary appendix rule restyles the appendix on every
    // dragover of an ordinary block drag.
    const graphic = direct && root.contains(direct) ? direct
      : root.getElementsByTagNameNS(SVG_NAMESPACE, "svg")[0]
        ? this.editor.hitTestBeneathAppendix(() => graphicContainerForNode(document.elementFromPoint?.(event.clientX, event.clientY) ?? null))
        : null
    return graphic?.isConnected && getDocumentRoot().contains(graphic)
      && !atomicEditingContainer(graphic.parentElement, this.editor.schema) ? graphic : null
  }

  #dropImage(event: DragEvent) {
    const graphic = this.#imageDropGraphic(event)
    const data = event.dataTransfer
    if(!graphic || !data) return
    const files = Array.from(data.files).filter(file => /^(image|audio|video)\//.test(file.type))
    const template = document.createElement("template")
    template.innerHTML = data.getData("text/html")
    stripActiveContent(template.content)
    const sourceImage = template.content.querySelector("img[src], image[href]")
    const source = sourceImage?.getAttribute(sourceImage.localName === "image" ? "href" : "src")
      ?? data.getData("text/uri-list").split(/\r?\n/).find(line => line.trim() && !line.startsWith("#"))
    const safeSource = source && /^(https?:|data:image\/|blob:)/i.test(source.trim()) ? source.trim() : null
    if(!files.length && !safeSource) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const point = applyInverseMatrix(this.#screenMatrix(graphic), {x: event.clientX, y: event.clientY})
    const candidate = event.composedPath().includes(this.editor.features.media.placeholder.element)
      ? this.editor.features.media.placeholder.target
      : graphicShapeGeometry(graphicShapeForNode(event.target instanceof Node ? event.target : null))
    const target = candidate?.localName === "image" && isEmptyMedia(candidate) && !this.#isLocked(candidate) ? candidate : null
    const commit = (source: string | File, index: number) => {
      if(!this.isEnabled || this.editor.isEditingLocked || !graphic.isConnected
        || atomicEditingContainer(graphic.parentElement, this.editor.schema)) return
      if(target && (!graphic.contains(target) || !isEmptyMedia(target) || this.#isLocked(target)
        || atomicEditingContainer(target.parentElement, this.editor.schema) !== graphic)) return
      const image = target ?? this.#createShape("image", index, graphic)
      if(!target) {
        const bounds = shapeBounds(image)
        image.setAttribute("x", cleanNumber(point.x - bounds.width / 2 + index * 24))
        image.setAttribute("y", cleanNumber(point.y - bounds.height / 2 + index * 24))
      }
      this.editor.doc.stopCapturing()
      image.setAttribute("href", typeof source === "string" ? source : this.editor.createMediaURL(source))
      if(!target) graphic.append(image)
      this.editor.features.selection.captureElement(graphic)
      this.#selectShape(image as SVGGraphicsElement)
      this.#refresh()
      this.editor.postSelectionPath()
      this.editor.doc.stopCapturing()
    }
    if(files.length) files.forEach((file, index) => {
      if(file.type.startsWith("image/")) { commit(file, index); return }
      if(!this.isEnabled || this.editor.isEditingLocked || !graphic.isConnected
        || atomicEditingContainer(graphic.parentElement, this.editor.schema)) return
      const container = document.createElementNS(SVG_NAMESPACE, "foreignObject")
      const video = file.type.startsWith("video/")
      const width = 320, height = video ? 180 : 54
      container.setAttribute("x", cleanNumber(point.x - width / 2 + index * 24))
      container.setAttribute("y", cleanNumber(point.y - height / 2 + index * 24))
      container.setAttribute("width", String(width))
      container.setAttribute("height", String(height))
      const media = document.createElement(video ? "video" : "audio")
      media.setAttribute("controls", "")
      media.setAttribute("src", this.editor.createMediaURL(file))
      media.style.width = "100%"
      media.style.height = "100%"
      container.append(media)
      this.editor.doc.stopCapturing()
      graphic.append(container)
      this.editor.features.selection.captureElement(graphic)
      this.#refresh()
      this.editor.postSelectionPath()
      this.editor.doc.stopCapturing()
    })
    else if(safeSource) commit(safeSource, 0)
  }

  activeListeners: DocumentListenerMap = {
    pointerdown: event => this.#handlePointerDown(event),
    dblclick: event => this.#handleDoubleClick(event),
    click: event => {
      if(this.#labelEditor && event.target instanceof Node && shapeText(this.#labelEditor.shape)?.contains(event.target)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        if(event.detail >= 3) this.#expandLabelSelection("lineboundary")
      }
    },
    pointermove: event => {
      if(this.#labelEditor && this.#labelEditor.pointerId !== undefined && this.#labelEditor.pointerId === event.pointerId) {
        event.preventDefault()
        this.#moveLabelSelection(event, true)
        return
      }
      this.#handlePointerMove(event)
    },
    pointerup: event => {
      if(this.#labelEditor && this.#labelEditor.pointerId !== undefined && this.#labelEditor.pointerId === event.pointerId) this.#labelEditor.pointerId = undefined
      if(this.#labelEditor && this.editor.features.mark.isSVGTextSelection) {
        this.#labelEditor.element.focus({preventScroll: true})
        this.editor.postMarkState()
        this.#positionLabelEditor()
      }
      this.#finishPointer(event)
    },
    pointercancel: event => this.#cancelPointer(event),
    lostpointercapture: event => {
      if(this.#stroke?.pointerId === event.pointerId) {
        // A quick release can lose capture before pointerup reaches this listener.
        if(event.buttons === 0) this.#finishStroke(event)
        else this.#cancelStroke()
      }
      this.#cancelPointer(event)
    },
    wheel: event => this.#handleWheel(event),
    beforeinput: event => {
      if(isAppendixInteraction(event) && (!this.#labelEditor || !event.composedPath().includes(this.#labelEditor.element))) return
      if(this.textEditingRange) this.#labelInput(event)
      else this.#blockCapturedEditingEvent(event)
    },
    compositionstart: event => this.#blockCapturedEditingEvent(event),
    paste: event => this.#blockCapturedEditingEvent(event),
    keydown: event => {
      if(isAppendixInteraction(event) && (!this.#labelEditor || !event.composedPath().includes(this.#labelEditor.element))) return
      if(this.#labelEditor && this.editor.features.mark.isSVGTextSelection) { this.#labelKeydown(event); return }
      this.#updatePOIModifiers(event)
      if(event.key === "Escape" && this.#standaloneShape() && (this.#interaction || this.#labelEditor)) {
        this.#claimKeyboardEvent(event)
        this.#cancelPointer()
        this.#closeLabelEditor(false)
        return
      }
      const graphic = this.#capturedGraphic()
      if(!graphic) return
      if(event.key === "Escape" && this.#shapePreview) {
        this.#clearShapePreview()
        this.#postShapeKeyboardInput(event)
        this.#claimKeyboardEvent(event)
        return
      }
      if(event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing) {
        this.#clearShapePreview()
        this.#postShapeKeyboardInput(event)
        this.#claimKeyboardEvent(event)
        return
      }
      if(event.ctrlKey || event.metaKey || event.isComposing) this.#clearShapePreview()
      if(event.key === "Shift" || event.key === "CapsLock") this.#postShapeKeyboardInput(event)
      if(!event.altKey && modifierKeyDown(event) && ["z", "y"].includes(event.key.toLowerCase())) {
        this.#cancelPointer()
        this.editor.features.history.activeListeners.keydown?.(event)
        event.stopImmediatePropagation()
        this.#refresh()
        this.editor.postSelectionPath()
        return
      }
      if(this.#path && ["Enter", "Escape", "Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        this.#claimKeyboardEvent(event)
        if(event.key === "Enter") this.#finishPath()
        else if(event.key === "Escape") this.#cancelPath()
        else if(event.key === "Backspace" || event.key === "Delete") {
          this.#path.nodes.pop()
          if(!this.#path.nodes.length) this.#cancelPath()
          else this.#renderPath()
        }
        else {
          const node = this.#path.nodes.at(-1)!
          const step = event.shiftKey ? 50 : 1
          const dx = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0
          const dy = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0
          for(const point of [node.point, node.incoming, node.outgoing]) { point.x += dx; point.y += dy }
          this.#path.cursor = undefined
          this.#renderPath()
        }
        return
      }
      if(event.key === "Escape" && (this.#interaction || this.#connector || this.#marquee || this.#pan)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const stateChanged = Boolean(this.#marquee || this.#pan)
        this.#cancelPointer()
        if(stateChanged) this.editor.postSelectionPath()
        return
      }
      if(event.key === "Escape" && this.#activePathPoint) {
        this.#claimKeyboardEvent(event)
        this.#activePathPoint = null
        this.#refresh()
        return
      }
      if(event.key === "Escape" && this.#drawGraphic) {
        this.#claimKeyboardEvent(event)
        this.#cancelStroke()
        this.#setDrawGraphic(null)
        this.#refresh()
        this.editor.postSelectionPath()
        return
      }
      if(this.#handleSpaceDown(event)) return
      if(event.key === "Escape" && this.#labelEditor) {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.#closeLabelEditor(false)
        return
      }
      const shapes = this.selectedShapes
      if(event.key === "Escape" && shapes.length) {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.#clearShapeSelection()
        this.#refresh()
        this.editor.postSelectionPath()
        return
      }
      if(event.key.toLowerCase() === "a" && modifierKeyDown(event)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        const selectable = graphicShapeRoots(graphic).filter(shape => !this.#isLocked(shape))
        this.#setShapeSelection(selectable, selectable.at(-1) ?? null)
        this.#refresh()
        this.editor.postSelectionPath()
        return
      }
      if(event.key === "Enter" && !event.altKey && !event.shiftKey && !modifierKeyDown(event) && shapes.length === 1) {
        const shape = shapes[0]
        const type = graphicShapeType(shape)
        if(type && type !== "line" && type !== "connector" && type !== "freehand" && type !== "polyline" && type !== "bezier" && !this.#isLocked(shape)) {
          event.preventDefault()
          event.stopImmediatePropagation()
          this.#openLabelEditor(shape)
          return
        }
      }
      if(event.key === "Delete" || event.key === "Backspace") {
        this.#claimKeyboardEvent(event)
        if(shapes.length) this.#deleteShapes(graphic, shapes)
        return
      }
      const step = event.shiftKey ? 50 : 1
      const movement = event.key === "ArrowLeft" ? {x: -step, y: 0}
        : event.key === "ArrowRight" ? {x: step, y: 0}
          : event.key === "ArrowUp" ? {x: 0, y: -step}
            : event.key === "ArrowDown" ? {x: 0, y: step}
              : null
      if(movement) {
        this.#claimKeyboardEvent(event)
        const active = this.#activePathPoint
        const path = active && this.selectedShapes.includes(active.shape) ? editableShapePath(active.shape) : null
        if(active && path?.points[active.index] && !this.#isLocked(active.shape)) {
          const point = path.points[active.index]
          const points = movePathPoint(path.points, active.index, {x: point.x + movement.x, y: point.y + movement.y}, path.kind === "curves", path.closed, event.altKey)
          const end = this.editor.doc.beginUndoGroup()
          try { shapeGeometry(active.shape).setAttribute("d", editablePath(points, path.kind, path.closed)) }
          finally { end() }
          this.#refresh()
          this.editor.postSelectionPath()
        }
        else if(shapes.length) {
          const attached = this.#captureAttachedConnectors(graphic, shapes)
          this.editor.doc.stopCapturing()
          shapes.forEach(shape => this.#moveShape(shape, movement.x, movement.y))
          this.#applyAttachedConnectors(attached)
          this.editor.doc.stopCapturing()
          this.#refresh()
          this.editor.postSelectionPath()
        }
        return
      }
      const isAltGraph = event.getModifierState("AltGraph")
      const isPrintable = event.key.length === 1 && !event.metaKey && (!event.ctrlKey || isAltGraph)
      if(event.key !== "Shift" && event.key !== "CapsLock" && !this.#interaction && !this.#connector && !this.#marquee && !this.#pan
        && (this.#drawGraphic || !this.#stroke && !this.#path)) this.#postShapeKeyboardInput(event)
      if(event.key === "Enter" || event.key === "Dead" || isPrintable) this.#claimKeyboardEvent(event)
    },
    keyup: event => {
      const preview = this.#shapePreview
      if(preview && (preview.code ? event.code === preview.code : preview.key?.toLowerCase() === event.key.toLowerCase())) this.#clearShapePreview()
      this.#handleSpaceUp(event)
      this.#updatePOIModifiers(event)
      if(this.#capturedGraphic() && !this.editor.features.mark.isSVGTextSelection) this.#postShapeKeyboardInput(event)
    },
  }

  #updatePOIModifiers(event: KeyboardEvent) {
    const interaction = this.#interaction
    if(!interaction || !["adjust", "path-point", "vertex"].includes(interaction.kind)
      || !["Shift", "Control", "Meta"].includes(event.key)) return
    Object.assign(interaction.latest, {shiftKey: event.shiftKey, metaKey: event.metaKey, ctrlKey: event.ctrlKey})
    if(interaction.active) this.#scheduleInteractionFrame()
  }

  #postShapeKeyboardInput(event: KeyboardEvent) {
    if(event.isComposing || event.type !== "keyup" && (event.ctrlKey || event.metaKey)) return
    const detail: ShapeKeyboardInput = {
      type: event.type as ShapeKeyboardInput["type"], key: event.key, code: event.code,
      altKey: event.altKey, shiftKey: event.shiftKey, capsLock: event.getModifierState("CapsLock"), repeat: event.repeat,
    }
    this.editor.postHostMessage({type: shapeKeyboardInputEvent, detail})
  }

  #blockCapturedEditingEvent(event: Event) {
    if(isAppendixInteraction(event) || !this.#capturedGraphic() || this.editor.features.mark.isSVGTextSelection) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  #claimKeyboardEvent(event: KeyboardEvent) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  passiveListeners: DocumentListenerMap = {
    selectionchange: () => {
      if(this.#labelEditor) { this.rememberTextSelection(); this.#positionLabelEditor() }
      if(!this.#activeGraphic()) this.#clearShapeSelection()
      this.#syncCanvasPresentation()
      this.#scheduleRefresh()
    },
  }

  #handleSpaceDown(event: KeyboardEvent) {
    if((event.key !== " " && event.code !== "Space") || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return false
    const editable = event.composedPath().some(target => target instanceof HTMLElement
      && (target.isContentEditable || target.matches("input, textarea, select, button")))
    if(editable || !this.#capturedGraphic()) return false
    event.preventDefault()
    event.stopImmediatePropagation()
    this.#spaceDown = true
    setPresentationState(document.body, "graphic-pan-ready")
    return true
  }

  #handleSpaceUp(event: KeyboardEvent) {
    if((event.key !== " " && event.code !== "Space") || !this.#spaceDown) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.#spaceDown = false
    clearPresentationState(document.body, "graphic-pan-ready")
  }

  #handleWindowBlur = () => {
    this.#insertionPointer = null
    this.#clearShapePreview()
    this.#spaceDown = false
    clearPresentationState(document.body, "graphic-pan-ready")
    this.#cancelPan()
    this.#cancelStroke()
    this.#cancelPath()
  }

  #handleWheel(event: WheelEvent) {
    if(!event.ctrlKey && !event.metaKey || !(event.target instanceof Node)) return
    const graphic = graphicContainerForNode(event.target)
    if(!graphic || graphic !== this.#capturedGraphic()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const page = graphic.getBoundingClientRect().height || 800
    const delta = event.deltaY * (event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
      : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? page
        : 1)
    const current = this.#viewport(graphic)
    this.#zoomAt(graphic, current.scale * Math.exp(-delta * 0.0015), {x: event.clientX, y: event.clientY})
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #capturedGraphic() {
    const captured = this.editor.features.selection.captureSelectedElement
    return captured?.localName === "svg" && captured.namespaceURI === SVG_NAMESPACE
      ? captured as SVGSVGElement
      : null
  }

  #standaloneShape() {
    if(this.editor.features.selection.captureSelectedElement) return null
    const selected = $.selectedElement
    return selected?.isConnected ? standaloneGraphicShape(selected) : null
  }

  #activeGraphic() {
    return (this.#labelEditor?.shape.isConnected ? graphicContainerForNode(this.#labelEditor.shape) : null) ?? this.#capturedGraphic() ?? (this.#standaloneShape() ? $.selectedElement as SVGSVGElement : null)
  }

  /** Builds detached authored content for insertion and placement previews. */
  createGraphic(shape?: GraphicShapeType, paint?: GraphicShapePaint) {
    const graphic = document.createElementNS(SVG_NAMESPACE, "svg")
    graphic.setAttribute("viewBox", "0 0 1600 900")
    graphic.setAttribute("width", "100%")
    if(shape) {
      let element = this.#createShape(shape, 0, graphic)
      this.#applyShapePaint(element, shape, paint)
      graphic.append(element)
      // getBBox needs a rendered SVG, including for detached insertion previews.
      const measurement = isGraphicPresetType(shape) ? document.createElement("div") : null
      if(measurement) {
        measurement.classList.add("◆", "◆editor-only", "◆graphic-measurement")
        measurement.setAttribute("aria-hidden", "true")
        measurement.style.cssText = "position:fixed;width:1px;height:1px;overflow:hidden;visibility:hidden;pointer-events:none;contain:strict"
        measurement.append(graphic)
        this.editor.addAppendix(measurement)
      }
      try {
        if(shape === "text-box") element = this.#setLabel(element, "Text")
        this.#fitStandaloneGraphic(graphic, element)
      }
      finally {
        if(measurement) { graphic.remove(); measurement.remove() }
      }
    }
    return graphic
  }

  #createShape(type: GraphicShapeType, index = 0, graphic?: SVGSVGElement, sizingGraphic = graphic): SVGGraphicsElement {
    if(type === "line-start-arrow" || type === "line-end-arrow" || type === "line-both-arrows") {
      const connector = this.#createShape("connector", index, graphic, sizingGraphic)
      const bounds = this.#shapeInsertionBounds("line", index, sizingGraphic)
      setPoints(connector, [{x: bounds.x, y: bounds.y}, {x: bounds.x + bounds.width, y: bounds.y}])
      if(type !== "line-end-arrow") this.#setConnectorEnding(connector, "start", "triangle", graphic)
      if(type !== "line-start-arrow") this.#setConnectorEnding(connector, "end", "triangle", graphic)
      return connector
    }
    const bounds = this.#shapeInsertionBounds(type, index, sizingGraphic)
    let shape: SVGGraphicsElement
    if(isGraphicPresetType(type)) {
      const definition: GraphicShapePreset = graphicShapePresets[type]
      shape = document.createElementNS(SVG_NAMESPACE, "path")
      shape.setAttribute("d", graphicPresetPath(type, bounds))
      shape.setAttribute("aria-label", definition.label)
      if(type === "curved-connector") markConnectorPath(shape)
      shape.setAttribute("fill-rule", graphicPresetFillRule(type))
      shape.setAttribute("fill", definition.open || type === "text-box" ? "none" : "#ffffff")
      shape.setAttribute("stroke", type === "text-box" ? "none" : "#334155")
      shape.setAttribute("stroke-width", definition.open ? "6" : "4")
      shape.setAttribute("stroke-linejoin", "round")
      shape.setAttribute("vector-effect", "non-scaling-stroke")
      return shape
    }
    if(type === "image") {
      shape = document.createElementNS(SVG_NAMESPACE, "image")
      shape.setAttribute("x", cleanNumber(bounds.x))
      shape.setAttribute("y", cleanNumber(bounds.y))
      shape.setAttribute("width", cleanNumber(bounds.width))
      shape.setAttribute("height", cleanNumber(bounds.height))
      return shape
    }
    if(type === "rectangle") {
      shape = document.createElementNS(SVG_NAMESPACE, "rect")
      shape.setAttribute("x", cleanNumber(bounds.x))
      shape.setAttribute("y", cleanNumber(bounds.y))
      shape.setAttribute("width", cleanNumber(bounds.width))
      shape.setAttribute("height", cleanNumber(bounds.height))
      shape.setAttribute("rx", cleanNumber(bounds.width / naturalGraphicShapeSize.rectangle!.width * 12))
      shape.setAttribute("ry", cleanNumber(bounds.height / naturalGraphicShapeSize.rectangle!.height * 12))
    }
    else if(type === "ellipse") {
      shape = document.createElementNS(SVG_NAMESPACE, "ellipse")
      shape.setAttribute("cx", cleanNumber(bounds.x + bounds.width / 2))
      shape.setAttribute("cy", cleanNumber(bounds.y + bounds.height / 2))
      shape.setAttribute("rx", cleanNumber(bounds.width / 2))
      shape.setAttribute("ry", cleanNumber(bounds.height / 2))
    }
    else if(type === "line") {
      shape = document.createElementNS(SVG_NAMESPACE, "line")
      shape.setAttribute("x1", cleanNumber(bounds.x))
      shape.setAttribute("y1", cleanNumber(bounds.y))
      shape.setAttribute("x2", cleanNumber(bounds.x + bounds.width))
      shape.setAttribute("y2", cleanNumber(bounds.y))
      shape.setAttribute("fill", "none")
      shape.setAttribute("stroke-linecap", "round")
    }
    else if(type === "freehand" || type === "polyline" || type === "bezier") {
      shape = document.createElementNS(SVG_NAMESPACE, "path")
      const points = [
        {x: bounds.x, y: bounds.y},
        {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height},
        {x: bounds.x + bounds.width, y: bounds.y},
      ]
      shape.setAttribute("d", type === "freehand" ? strokePath(points) : type === "polyline" ? editablePath(points, "lines")
        : editablePath([points[0], {x: bounds.x + bounds.width / 3, y: bounds.y}, {x: bounds.x + bounds.width * 2 / 3, y: bounds.y + bounds.height}, points[2]], "curves"))
      shape.setAttribute("stroke-linecap", "round")
      shape.setAttribute("stroke-linejoin", "round")
    }
    else if(type === "connector") {
      shape = document.createElementNS(SVG_NAMESPACE, "polyline")
      setPoints(shape, connectorPoints(
        {x: bounds.x, y: bounds.y},
        {x: bounds.x + bounds.width, y: bounds.y + bounds.height},
        "orthogonal",
        "horizontal",
      ))
      shape.setAttribute("fill", "none")
      shape.setAttribute("stroke-linecap", "round")
      shape.setAttribute("stroke-linejoin", "round")
    }
    else {
      shape = document.createElementNS(SVG_NAMESPACE, "polygon")
      const points = type === "triangle" ? regularPolygonPoints(bounds, 3)
        : type === "diamond" ? regularPolygonPoints(bounds, 4)
          : type === "hexagon" ? hexagonPoints(bounds)
            : type === "star" ? starPoints(bounds)
              : type === "arrow" ? arrowPoints(bounds)
                : regularPolygonPoints(bounds, 5)
      setPoints(shape, points)
    }
    shape.setAttribute("fill", graphicShapeIsOpen(type) ? "none" : "#ffffff")
    shape.setAttribute("stroke", "#334155")
    shape.setAttribute("stroke-width", type === "line" || type === "connector" ? "6" : "4")
    shape.setAttribute("vector-effect", "non-scaling-stroke")
    return shape
  }

  /** Converts a stable screen-space insertion size into authored SVG units.
   * The natural form is only reduced when the rendered graphic cannot fit it. */
  #shapeInsertionBounds(type: GraphicShapeType, index: number, graphic?: SVGSVGElement): Bounds {
    const viewBox = graphic ? graphicViewBox(graphic) : {x: 0, y: 0, width: 1600, height: 900}
    const matrix = graphic?.isConnected ? this.#baseScreenMatrix(graphic) : {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}
    const xScale = Math.max(0.0001, Math.hypot(matrix.a, matrix.b))
    const yScale = Math.max(0.0001, Math.hypot(matrix.c, matrix.d))
    const natural = naturalGraphicShapeSize[type] ?? {width: 240, height: 240}
    const screenWidth = viewBox.width * xScale
    const screenHeight = viewBox.height * yScale
    const margin = Math.min(32, screenWidth * 0.1, screenHeight * 0.1)
    const fit = Math.min(
      1,
      natural.width ? Math.max(1, screenWidth - margin * 2) / natural.width : 1,
      natural.height ? Math.max(1, screenHeight - margin * 2) / natural.height : 1,
    )
    const width = natural.width * fit / xScale
    const height = natural.height * fit / yScale
    const marginX = margin / xScale
    const marginY = margin / yScale
    const offset = index ? (index % 6) * 36 * fit : 0
    const preferredX = viewBox.x + viewBox.width / 2 + offset / xScale
    const preferredY = viewBox.y + viewBox.height / 2 + offset / yScale
    const minimumX = viewBox.x + marginX + width / 2
    const maximumX = viewBox.x + viewBox.width - marginX - width / 2
    const minimumY = viewBox.y + marginY + height / 2
    const maximumY = viewBox.y + viewBox.height - marginY - height / 2
    const centerX = minimumX <= maximumX ? Math.min(maximumX, Math.max(minimumX, preferredX)) : viewBox.x + viewBox.width / 2
    const centerY = minimumY <= maximumY ? Math.min(maximumY, Math.max(minimumY, preferredY)) : viewBox.y + viewBox.height / 2
    return {x: centerX - width / 2, y: centerY - height / 2, width, height}
  }

  #fitStandaloneGraphic(graphic: SVGSVGElement, shape: SVGGraphicsElement) {
    const bounds = selectionBounds(shape)
    const geometryBounds = shapeBounds(shape)
    const padding = attributeNumber(shapeGeometry(shape), "stroke-width") / 2
    const width = Math.max(1, bounds.width)
    const height = Math.max(1, bounds.height)
    graphic.setAttribute("viewBox", [
      cleanNumber(bounds.x - padding),
      cleanNumber(bounds.y - padding),
      cleanNumber(width + padding * 2),
      cleanNumber(height + padding * 2),
    ].join(" "))
    graphic.setAttribute("width", cleanNumber(width + padding * 2))
    graphic.setAttribute("height", cleanNumber(height + padding * 2))
    graphic.setAttribute("overflow", "visible")
    // Flat connectors need uniform scaling so the minimum editing height
    // does not stretch their arrowheads vertically.
    graphic.setAttribute("preserveAspectRatio", !geometryBounds.width || !geometryBounds.height ? "xMidYMid meet" : "none")
    // Theme rules for page content override SVG presentation attributes.
    // Keep the fitted viewport dimensions and overflowing arrowheads authoritative.
    Object.assign(graphic.style, {
      width: `${cleanNumber(width+padding*2)}px`,
      height: `${cleanNumber(height+padding*2)}px`,
      overflow: "visible",
    })
  }

  #fitSelectedStandaloneGraphic() {
    const shape = this.#standaloneShape()
    const graphic = shape ? this.#activeGraphic() : null
    if(!shape || !graphic) return
    const bounds = visualBounds(shape)
    const matrix = this.#screenMatrix(graphic)
    const stroke = attributeNumber(shapeGeometry(shape), "stroke-width") / 2
    // Non-scaling strokes occupy screen pixels, even after element resizing.
    const paddingX = stroke / Math.max(.0001, Math.hypot(matrix.a, matrix.b))
    const paddingY = stroke / Math.max(.0001, Math.hypot(matrix.c, matrix.d))
    this.editor.features.transformation.fitGraphicBounds(graphic, {
      x: bounds.x - paddingX, y: bounds.y - paddingY,
      width: Math.max(1, bounds.width) + paddingX * 2,
      height: Math.max(1, bounds.height) + paddingY * 2,
    }, matrix)
  }

  #handleDoubleClick(event: MouseEvent) {
    if(this.#path) {
      if(event.button !== 0 || !(event.target instanceof Node) || graphicContainerForNode(event.target) !== this.#path.graphic) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.#finishPath()
      return
    }
    if(this.#drawGraphic) return
    if(event.button !== 0 || !(event.target instanceof Node)) return
    const graphic = graphicContainerForNode(event.target)
    const element = event.target instanceof Element ? event.target : event.target.parentElement
    const shape = graphicShapeForNode(event.target) ?? element?.closest<SVGTextElement>("text") ?? null
    const type = graphicShapeType(shape)
    if(!graphic || !shape || this.#isLocked(shape) || !type && shape.localName !== "text" || type === "line" || type === "connector" || type === "freehand" || type === "polyline" || type === "bezier") return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(this.#labelEditor?.text.contains(event.target)) {
      this.#expandLabelSelection("word")
      return
    }
    if(this.#capturedGraphic() !== graphic) this.editor.features.selection.captureElement(graphic)
    if(type) this.#selectShape(shape)
    this.#openLabelEditor(shape)
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #openLabelEditor(shape: SVGGraphicsElement) {
    this.#clearShapePreview()
    this.#closeLabelEditor(true, false)
    this.editor.doc.stopCapturing()
    const graphic = graphicContainerForNode(shape)
    if(graphic && this.#capturedGraphic() !== graphic) this.editor.features.selection.captureElement(graphic)
    if(!shapeText(shape)) {
      shape = this.#setLabel(shape, " ")
      shapeText(shape)!.replaceChildren()
      this.#setShapeSelection([shape], shape)
    }
    const text = shapeText(shape)!
    // The SVG remains authoritative. This invisible input only collects native
    // text/IME events; selection and formatting live in the authored text.
    const element = document.createElement("textarea")
    element.classList.add("◆graphic-label-input")
    localizeControl(element, () => element.setAttribute("aria-label", t("Edit shape text")))
    element.style.cssText = "position:fixed;width:1px;height:1px;opacity:0;pointer-events:none"
    const caret = document.createElement("div")
    caret.setAttribute("part", "graphic-text-caret")
    caret.style.cssText = "position:fixed;width:1px;background:currentColor;pointer-events:none"
    this.editor.addAppendix(element)
    this.editor.addAppendix(caret)
    const range = document.createRange()
    range.selectNodeContents(text)
    this.#labelEditor = {element, shape, caret, range, text, backwards: false}
    setPresentationState(text, "graphic-text-editing")
    element.addEventListener("beforeinput", event => this.#labelInput(event))
    element.addEventListener("compositionend", event => {
      if(event.data) this.editor.features.mark.handleSVGTextInput(new InputEvent("beforeinput", {
        inputType: "insertText", data: event.data, cancelable: true,
      }))
      element.value = ""
      this.#positionLabelEditor()
    })
    element.addEventListener("input", event => {
      if((event as InputEvent).isComposing) return
      // Native replacements can reach input without a cancelable beforeinput.
      // Commit the proxy value before clearing it; the SVG owns the text.
      const value = element.value
      element.value = ""
      if(value) this.#labelInput(new InputEvent("beforeinput", {inputType: "insertText", data: value, cancelable: true}))
    })
    for(const type of ["copy", "cut"] as const) element.addEventListener(type, event => {
      const range = this.textEditingRange
      if(!range || range.collapsed || !event.clipboardData) return
      event.preventDefault()
      event.clipboardData.setData("text/plain", range.toString())
      if(type === "cut") {
        this.editor.features.mark.handleSVGTextInput(new InputEvent("beforeinput", {inputType: "deleteContentBackward", cancelable: true}))
        this.rememberTextSelection()
        this.focusTextInput()
        this.#positionLabelEditor()
      }
    })
    element.addEventListener("paste", event => {
      const value = event.clipboardData?.getData("text/plain")
      if(value) {
        event.preventDefault()
        this.editor.features.mark.handleSVGTextInput(new InputEvent("beforeinput", {inputType: "insertFromPaste", data: value, cancelable: true}))
        this.#positionLabelEditor()
      }
    })
    element.addEventListener("keydown", event => this.#labelKeydown(event))
    document.getSelection()!.setBaseAndExtent(text, 0, text, text.childNodes.length)
    element.focus({preventScroll: true})
    this.editor.postMarkState()
    this.#positionLabelEditor()
  }

  #labelInput(event: InputEvent) {
    if(event.isComposing || event.inputType === "insertCompositionText" || !event.cancelable) return
    event.stopPropagation()
    this.editor.features.mark.handleSVGTextInput(event)
    this.rememberTextSelection()
    this.focusTextInput()
    this.#positionLabelEditor()
    // Applying an SVG Range can move focus back to the document at the end
    // of the native input event. Restore the proxy after that default action.
    const editor = this.#labelEditor
    queueMicrotask(() => { if(this.#labelEditor === editor) this.focusTextInput() })
  }

  #moveLabelSelection(event: PointerEvent, extend: boolean) {
    const editor = this.#labelEditor
    if(!editor || !this.#restoreTextSelection()) return
    const {text} = editor
    const native = document.caretPositionFromPoint?.(event.clientX, event.clientY)
    let point: [Node, number] | null = native && text.contains(native.offsetNode)
      ? [native.offsetNode, native.offset] : null
    if(!point) {
      // Outside the glyphs, clamp dragging to the nearest label caret instead
      // of allowing hit testing to enter another shape or leave the graphic.
      let distance = Infinity
      const content = text.textContent ?? ""
      for(let offset = 0; offset <= content.length; offset++) {
        const candidate = textPointAtOffset(text, offset)
        const range = document.createRange()
        range.setStart(...candidate)
        range.collapse(true)
        const rect = range.getBoundingClientRect()
        const dy = Math.max(rect.top - event.clientY, 0, event.clientY - rect.bottom)
        const next = Math.hypot(rect.left - event.clientX, dy)
        if(next < distance) { point = candidate; distance = next }
      }
    }
    if(!point) point = [text, 0]
    const selection = document.getSelection()!
    if(extend) selection.extend(...point)
    else selection.setBaseAndExtent(...point, ...point)
    this.rememberTextSelection()
    this.focusTextInput()
    this.editor.postMarkState()
    this.#positionLabelEditor()
  }

  #expandLabelSelection(granularity: "word" | "lineboundary") {
    const editor = this.#labelEditor
    if(!editor || !this.#restoreTextSelection()) return
    const selection = document.getSelection()!
    selection.modify?.("move", "backward", granularity)
    selection.modify?.("extend", "forward", granularity)
    if(!editor.text.contains(selection.anchorNode) || !editor.text.contains(selection.focusNode)) {
      selection.setBaseAndExtent(editor.text, 0, editor.text, editor.text.childNodes.length)
    }
    this.rememberTextSelection()
    this.focusTextInput()
    this.editor.postMarkState()
    this.#positionLabelEditor()
  }

  get textEditingRange(): Range | null {
    const editor = this.#labelEditor
    const text = editor && shapeText(editor.shape)
    if(!editor || text !== editor.text || !text?.isConnected) return null
    const selection = document.getSelection()
    if(selection?.rangeCount && text.contains(selection.anchorNode) && text.contains(selection.focusNode)) {
      editor.range = selection.getRangeAt(0).cloneRange()
      editor.backwards = !selection.isCollapsed && (selection.anchorNode !== editor.range.startContainer || selection.anchorOffset !== editor.range.startOffset)
    }
    else if(selection?.anchorNode && selection.anchorNode !== document.documentElement
      && (selection.anchorNode !== document.body || !this.isTextInputFocused)) return null
    return text.contains(editor.range.startContainer) && text.contains(editor.range.endContainer) ? editor.range : null
  }

  get isTextInputFocused() {
    return !!this.#labelEditor && this.editor.appendix.activeElement === this.#labelEditor.element
  }

  rememberTextSelection() { void this.textEditingRange }

  #restoreTextSelection() {
    const range = this.textEditingRange
    if(!range) return false
    const selection = document.getSelection()!
    if(this.#labelEditor?.backwards) selection.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset)
    else selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
    return true
  }

  focusTextInput() {
    if(!this.#labelEditor || !this.textEditingRange) return
    const {element} = this.#labelEditor
    element.focus({preventScroll: true})
    // Updating the SVG Range can leave the textarea focused while its native
    // caret belongs to the SVG. focus() alone then does nothing, and subsequent
    // keystrokes produce no beforeinput. Restore the empty proxy's caret too.
    if(!element.value) element.setSelectionRange(0, 0)
  }

  #labelKeydown(event: KeyboardEvent) {
    const editor = this.#labelEditor
    const text = editor && shapeText(editor.shape)
    if(!editor || !text || event.isComposing) return
    event.stopImmediatePropagation()
    if(event.key === "Escape" || event.key === "Enter" && !event.shiftKey) {
      event.preventDefault()
      this.#closeLabelEditor(true)
      return
    }
    const navigation = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)
    // Printable keys belong to the native proxy. Moving the document range
    // during keydown blurs it before the browser can deliver beforeinput.
    if(!navigation && !(modifierKeyDown(event) && !event.altKey)
      && !["Backspace", "Delete", "Enter"].includes(event.key)) return
    this.#restoreTextSelection()
    const selection = document.getSelection()
    if(!selection?.rangeCount || !text.contains(selection.anchorNode) || !text.contains(selection.focusNode)) return
    if(!navigation && modifierKeyDown(event) && !event.altKey) {
      const mark = ({b: "b", i: "i", u: "u", k: "a"} as const)[event.key.toLowerCase() as "b" | "i" | "u" | "k"]
      if(mark) { event.preventDefault(); this.editor.features.mark.toggleMark(mark); this.focusTextInput(); return }
      if(["z", "y"].includes(event.key.toLowerCase())) {
        this.editor.features.history.activeListeners.keydown?.(event)
      }
      if(event.key.toLowerCase() === "a") {
        event.preventDefault()
        selection.setBaseAndExtent(text, 0, text, text.childNodes.length)
      }
      this.rememberTextSelection()
      this.editor.postMarkState()
      this.#positionLabelEditor()
      this.focusTextInput()
      return
    }
    if(navigation) {
      event.preventDefault()
      const backward = ["ArrowLeft", "ArrowUp", "Home"].includes(event.key)
      const vertical = event.key === "ArrowUp" || event.key === "ArrowDown"
      if(selection.modify) {
        const anchor: [Node, number] = [selection.anchorNode!, selection.anchorOffset]
        const granularity = event.metaKey ? vertical ? "documentboundary" : "lineboundary"
          : event.key === "Home" || event.key === "End" ? event.ctrlKey ? "documentboundary" : "lineboundary"
          : vertical ? "line" : event.altKey || event.ctrlKey ? "word" : "character"
        selection.modify(event.shiftKey ? "extend" : "move", backward ? "backward" : "forward", granularity)
        if(!text.contains(selection.focusNode)) {
          const edge = textPointAtOffset(text, backward ? 0 : (text.textContent ?? "").length)
          if(event.shiftKey) selection.setBaseAndExtent(...anchor, ...edge)
          else selection.setBaseAndExtent(...edge, ...edge)
        }
      }
      else {
        const offset = textOffsetIn(text, selection.focusNode!, selection.focusOffset) ?? 0
        const content = text.textContent ?? ""
        let next = event.key === "Home" ? 0 : event.key === "End" ? content.length
          : backward ? offset - ([...content.slice(0, offset)].at(-1)?.length ?? 0)
          : offset + ([...content.slice(offset)][0]?.length ?? 0)
        if(!event.shiftKey && !selection.isCollapsed && event.key.startsWith("Arrow")) {
          const range = selection.getRangeAt(0)
          next = textOffsetIn(text, backward ? range.startContainer : range.endContainer,
            backward ? range.startOffset : range.endOffset) ?? next
        }
        const point = textPointAtOffset(text, Math.max(0, Math.min(content.length, next)))
        if(event.shiftKey) selection.extend(...point)
        else selection.setBaseAndExtent(...point, ...point)
      }
    }
    else if(event.key === "Backspace" || event.key === "Delete") {
      event.preventDefault()
      this.editor.features.mark.handleSVGTextInput(new InputEvent("beforeinput", {inputType: event.key === "Backspace" ? "deleteContentBackward" : "deleteContentForward", cancelable: true}))
    }
    else if(event.key === "Enter") {
      event.preventDefault()
      text.style.whiteSpace = "pre"
      this.editor.features.mark.handleSVGTextInput(new InputEvent("beforeinput", {inputType: "insertText", data: "\n", cancelable: true}))
    }
    this.rememberTextSelection()
    this.editor.postMarkState()
    this.focusTextInput()
    this.#positionLabelEditor()
  }

  #closeLabelEditor(_commit: boolean, refresh = true) {
    const editor = this.#labelEditor
    if(!editor) return
    this.#labelEditor = null
    if(editor.pointerId !== undefined && editor.text.hasPointerCapture?.(editor.pointerId)) editor.text.releasePointerCapture(editor.pointerId)
    editor.element.remove()
    editor.caret.remove()
    clearPresentationState(editor.text, "graphic-text-editing")
    this.editor.doc.stopCapturing()
    if(refresh) {
      const graphic = graphicContainerForNode(editor.shape)
      if(graphic) {
        if(this.#capturedGraphic() === graphic) this.editor.features.selection.captureElement(graphic)
        else this.editor.features.selection.selectElement(graphic)
      }
      this.#refresh()
      this.editor.postMarkState()
      this.editor.postSelectionPath()
    }
  }

  #positionLabelEditor() {
    const editor = this.#labelEditor
    if(!editor) return
    const text = shapeText(editor.shape)
    if(!text?.isConnected) { this.#closeLabelEditor(true, false); return }
    this.#layoutShapeText(editor.shape)
    const range = this.textEditingRange
    if(!range) { this.#closeLabelEditor(true, false); return }
    editor.caret.hidden = !range
    if(range && !range.collapsed) {
      editor.caret.style.cssText = "position:fixed;pointer-events:none;left:0;top:0;width:0;height:0"
      editor.caret.replaceChildren(...Array.from(range.getClientRects(), rect => {
        const highlight = document.createElement("div")
        highlight.style.cssText = `position:fixed;pointer-events:none;background:var(--editor-selection-background,rgba(37,99,235,.25));left:${fixedClientX(rect.left)}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`
        return highlight
      }))
      return
    }
    editor.caret.replaceChildren()
    editor.caret.style.width = "1px"
    editor.caret.style.background = "currentColor"
    editor.caret.style.animation = "var(--ww-ui-animation, blink 1s step-end infinite)"
    if(!range) return
    let rect = range.getBoundingClientRect()
    const content=text.textContent ?? ""
    const preset=readGraphicPreset(shapeGeometry(editor.shape))
    if(!content && graphicShapeType(editor.shape)) {
      const measured=this.#emptyTextCaretRect(text)
      const bounds=shapeBounds(editor.shape)
      const matrix=shapeGeometry(editor.shape).getScreenCTM?.() ?? text.getScreenCTM?.()
      if(matrix) {
        const center=applyMatrix(matrix,{x:bounds.x+bounds.width/2,y:bounds.y+bounds.height/2})
        const height=measured?.height || 16
        // The probe supplies the font's caret height, not its position: a
        // placeholder glyph's bearings must not offset an empty label.
        rect=new DOMRect(center.x-.5,center.y-height/2,1,height)
      }
    }
    else if(range.collapsed && content.endsWith("\n") && text.style.whiteSpace === "pre-wrap" && text.style.inlineSize
      && textOffsetIn(text,range.startContainer,range.startOffset) === content.length) {
      const ys=(text.getAttribute("y") ?? "").split(/\s+/).map(Number).filter(Number.isFinite)
      const rows=[...new Set(ys)].sort((a,b) => a-b)
      const fontSize=parseFloat(getComputedStyle(text).fontSize) || attributeNumber(text,"font-size",48)
      let glyphHeight=fontSize
      try {glyphHeight=text.getBBox().height}
      catch { /* Empty or temporarily unrendered text uses its font metrics. */ }
      const lineHeight=rows.length>1 ? rows[1]-rows[0] : Math.max(fontSize*1.2,glyphHeight)
      const frame=preset?.definition.contentSize ? preset.bounds : shapeBounds(editor.shape)
      const x=preset?.definition.contentSize ? frame.x+preset.definition.contentSize.padding : frame.x+frame.width/2
      rect=this.#emptyTextCaretRect(text,{x,y:(rows.at(-1) ?? frame.y)+lineHeight}) ?? rect
    }
    if(!rect.height && !text.textContent) rect = this.#emptyTextCaretRect(text) ?? rect
    const fallback = text.getBoundingClientRect()
    const x = rect.height ? rect.left : fallback.left
    const y = rect.height ? rect.top : fallback.top
    const height = rect.height || fallback.height || 16
    Object.assign(editor.caret.style, {left: `${fixedClientX(x)}px`, top: `${y}px`, height: `${height}px`})
    Object.assign(editor.element.style, {left: `${fixedClientX(x)}px`, top: `${y}px`})
  }

  #emptyTextCaretRect(text: SVGTextElement, point?: Point): DOMRect | null {
    const matrix = text.getScreenCTM?.()
    if(!matrix) return null
    // Empty SVG text has no layout box. Measure a collapsed range in an
    // appendix-only copy, using the original font, baseline and screen transform.
    const probe = document.createElementNS(SVG_NAMESPACE, "svg")
    probe.style.cssText = "position:fixed;left:0;top:0;width:1px;height:1px;overflow:visible;opacity:0;pointer-events:none"
    probe.setAttribute("aria-hidden", "true")
    const group = document.createElementNS(SVG_NAMESPACE, "g")
    group.setAttribute("transform", `matrix(${matrix.a} ${matrix.b} ${matrix.c} ${matrix.d} ${matrix.e} ${matrix.f})`)
    const sample = document.createElementNS(SVG_NAMESPACE, "text")
    const computed = getComputedStyle(text)
    for(const property of ["font-family", "font-size", "font-weight", "font-style", "font-stretch", "font-variant", "letter-spacing", "dominant-baseline", "alignment-baseline", "baseline-shift", "writing-mode", "direction"]) {
      sample.style.setProperty(property, computed.getPropertyValue(property))
    }
    for(const name of ["x", "y", "dx", "dy"] as const) {
      const lengths = text[name]?.baseVal
      sample.setAttribute(name, String(lengths?.numberOfItems ? lengths.getItem(0).value : parseFloat(text.getAttribute(name) ?? "0")))
    }
    if(point) {sample.setAttribute("x",String(point.x));sample.setAttribute("y",String(point.y))}
    sample.style.textAnchor = "start"
    sample.textContent = "M"
    group.append(sample)
    probe.append(group)
    this.editor.addAppendix(probe)
    try {
      const range = document.createRange()
      range.setStart(sample.firstChild!, 0)
      range.collapse(true)
      const rect=range.getBoundingClientRect()
      return point || !rect.height ? sample.getBoundingClientRect() : rect
    }
    finally { probe.remove() }
  }

  #handlePointerDown(event: PointerEvent) {
    // A palm or second contact must not replace a stroke already in progress.
    if(this.#stroke) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const path = event.composedPath()
    const targetButton = path.find(target => target instanceof HTMLButtonElement)
    const coarse = targetButton && window.matchMedia?.("(pointer: coarse)").matches
    const draftHandle = targetButton?.hasAttribute("data-path-node")
      ? coarse ? this.#nearestGraphicButton(this.#path?.controls, "[data-path-node]", event) : targetButton
      : undefined
    if(this.#path?.drag) { event.preventDefault(); event.stopImmediatePropagation(); return }
    if(this.#path && draftHandle && event.button === 0) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if(draftHandle.dataset.pathNode === "0") this.#finishPath(true)
      return
    }
    const drawing = this.#drawGraphic
    if(drawing && event.isPrimary === false && event.target instanceof Node && graphicContainerForNode(event.target) === drawing) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if(drawing && event.button === 0 && !this.#spaceDown && event.isPrimary !== false
      && event.target instanceof Node && graphicContainerForNode(event.target) === drawing) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if(this.#canEditGraphic(drawing) && this.#capturedGraphic() === drawing) {
        if(this.#drawMode === "draw") this.#startStroke(drawing, event)
        else this.#addPathNode(drawing, event)
      }
      return
    }
    const target = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null
    const label = target?.closest<SVGTextElement>("text")
    const labelShape = label && (graphicShapeForNode(label) ?? label)
    if(event.button === 0 && label?.namespaceURI === SVG_NAMESPACE && labelShape && graphicContainerForNode(label)
      && !this.#isLocked(labelShape) && !this.#spaceDown) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if(this.#labelEditor?.text !== label) {
        this.#openLabelEditor(labelShape)
        if(graphicShapeType(labelShape)) this.#selectShape(labelShape)
      }
      this.#labelEditor!.pointerId = event.pointerId
      try { label.setPointerCapture?.(event.pointerId) }
      catch { /* Synthetic pointers do not have an active capture target. */ }
      this.#moveLabelSelection(event, event.shiftKey)
      this.editor.postSelectionPath()
      return
    }
    if(this.#labelEditor && event.target instanceof Node) {
      const text = shapeText(this.#labelEditor.shape)
      if(text?.contains(event.target)) {
        event.stopImmediatePropagation()
        return
      }
      if(!isAppendixInteraction(event)) this.#closeLabelEditor(true)
    }
    let pointerGraphic = event.target instanceof Node ? graphicContainerForNode(event.target) : null
    const headShape = !isAppendixInteraction(event) && !isWidgetShadowInteraction(event) && !isFormControlInteraction(event)
      && !graphicShapeForNode(target) ? this.#arrowheadAtPoint(pointerGraphic, {x: event.clientX, y: event.clientY}) : null
    if(headShape) pointerGraphic = graphicContainerForNode(headShape)
    // The first click selects a standalone graphic as a document element.
    // Further clicks enter its contents through the normal capture path below.
    if(pointerGraphic && standaloneGraphicShape(pointerGraphic)
      && $.selectedElement !== pointerGraphic && this.#capturedGraphic() !== pointerGraphic) {
      if(event.button === 0) {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.editor.features.selection.selectElement(pointerGraphic)
        this.editor.postSelectionPath()
      }
      return
    }
    if((event.button === 1 || event.button === 0 && this.#spaceDown) && pointerGraphic) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if(this.#capturedGraphic() !== pointerGraphic) this.editor.features.selection.captureElement(pointerGraphic)
      this.#startPan(pointerGraphic, event)
      return
    }
    if(event.button !== 0) return
    if(this.#interaction || this.#connector || this.#marquee || this.#pan) this.#cancelPointer()
    const coarseButton = coarse && targetButton && this.#overlay?.contains(targetButton)
      ? this.#nearestGraphicButton(this.#overlay, "button[data-graphic-handle], button[data-graphic-port]", event)
      : undefined
    const button = coarseButton ?? targetButton
    const port = button?.hasAttribute("data-graphic-port") ? button : undefined
    if(port && this.selectedShape && graphicShapeType(this.selectedShape) !== "line" && graphicShapeType(this.selectedShape) !== "connector") {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.#startConnector(this.selectedShape, port.dataset.graphicPort as PortDirection, event, port)
      return
    }
    const handle = coarseButton ?? path.find((target): target is Element => target instanceof Element && target.hasAttribute("data-graphic-handle"))
    const name = handle?.getAttribute("data-graphic-handle")
    if(handle && name && this.selectedShapes.length) {
      event.preventDefault()
      event.stopImmediatePropagation()
      const box = coarseButton?.getBoundingClientRect()
      const offset = box ? {x: event.clientX - box.left - box.width / 2, y: event.clientY - box.top - box.height / 2} : undefined
      this.#startInteraction(name, event, handle, offset)
      return
    }

    const graphic = pointerGraphic
    if(!graphic) {
      if(path.includes(this.editor.appendix)) return
      this.#clearShapeSelection()
      return
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if(this.#capturedGraphic() !== graphic) this.editor.features.selection.captureElement(graphic)
    const shape = headShape ?? graphicShapeForNode(event.target instanceof Node ? event.target : null)
    if(shape && !this.#isLocked(shape) && shape.getAttribute("visibility") !== "hidden") {
      if(event.shiftKey) this.#toggleShapeSelection(shape)
      else if(!this.#selectedShapes.has(shape)) this.#selectShape(shape)
      if(this.#selectedShapes.has(shape)) this.#startInteraction("move", event)
    }
    else {
      if(!event.shiftKey) this.#clearShapeSelection()
      this.#startMarquee(graphic, event)
    }
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #nearestGraphicButton(container: HTMLElement | undefined, selector: string, event: PointerEvent) {
    if(!container || container.hidden) return
    // The invisible touch areas can overlap. Use the visible marks' centers
    // instead of letting the later button in paint order take the whole overlap.
    let nearest: HTMLButtonElement | undefined
    let distance = 18
    for(const button of container.querySelectorAll<HTMLButtonElement>(selector)) {
      if(button.hidden) continue
      const {left, top, width, height} = button.getBoundingClientRect()
      if(!width || !height) continue
      const current = Math.hypot(event.clientX - left - width / 2, event.clientY - top - height / 2)
      if(current > distance || current === distance && nearest) continue
      nearest = button
      distance = current
    }
    return nearest
  }

  #startInteraction(handle: string, event: PointerEvent, captureTarget = event.composedPath().find(target => target instanceof Element),
    pointerOffset?: Point) {
    const shapes = this.selectedShapes
    const shape = this.selectedShape ?? shapes[0]
    const graphic = this.#activeGraphic()
    if(!shape || !graphic || !shapes.length) return
    const latest = this.#pointerSnapshot(graphic, event, pointerOffset)
    const point = latest.point
    const kind = handle.startsWith("arrowhead-") ? "arrowhead" : handle.startsWith("adjust-") ? "adjust"
      : handle.startsWith("resize-") ? "resize"
      : handle.startsWith("path-point-") ? "path-point"
      : handle.startsWith("vertex-") ? "vertex"
        : handle === "line-start" || handle === "line-end" || handle === "connector-start" || handle === "connector-end"
          || handle === "arrow-shaft" || handle === "arrow-head-start" || handle === "arrow-head-width"
          || handle === "roundness" || handle === "inner-radius" || handle === "radius-x" || handle === "radius-y" || handle === "rotate"
          ? handle
          : "move"
    if(shapes.length > 1 && kind !== "move" && kind !== "resize" && kind !== "rotate") return
    this.#activePathPoint = kind === "path-point" ? {shape, index: Number(handle.slice("path-point-".length))} : null
    const items = shapes.map(source => ({
      source,
      bounds: shapeBounds(source),
      visualBounds: visualBounds(source),
      points: shapePoints(source),
      rotation: rotationOf(source),
      preset: readGraphicPreset(shapeGeometry(source)),
      ...(graphicShapeType(source) === "image" ? {imageTransform: shapeGeometry(source).getAttribute("transform")} : {}),
      signature: this.#geometrySignature(source),
    }))
    const multi = items.length > 1
    const endpoint = handle === "arrowhead-start" ? "start" : "end"
    const head = kind === "arrowhead" ? arrowhead(shape, endpoint) : null
    if(kind === "arrowhead" && !head) return
    const offset = captureTarget && this.#handleOffsets.get(captureTarget)
    const offsetPoint = offset && this.#clientPoint(graphic, latest.client.x - offset.x, latest.client.y - offset.y)
    this.#interaction = {
      kind,
      handle,
      start: point,
      startClient: {x: event.clientX, y: event.clientY},
      latest,
      bounds: multi ? unionBounds(items.map(item => item.visualBounds)) : items[0].bounds,
      points: items[0].points,
      rotation: multi ? 0 : items[0].rotation,
      pointerId: event.pointerId,
      captureTarget: captureTarget ?? null,
      active: false,
      matrix: this.#screenMatrix(graphic),
      candidates: this.#snapCandidates(graphic, new Set(shapes)),
      items,
      attachedConnectors: this.#captureAttachedConnectors(graphic, shapes),
      pointerOffset,
      ...(offsetPoint ? {handleOffset: {x: point.x - offsetPoint.x, y: point.y - offsetPoint.y}} : {}),
      ...(kind === "path-point" ? {vertex: Number(handle.slice("path-point-".length))} : {}),
      ...(kind === "vertex" ? {vertex: Number.parseInt(handle.slice("vertex-".length))} : {}),
      ...(head ? {arrowhead: {endpoint, size: head.size, step: {
        x: (head.points[0].x - head.tip.x) / head.size,
        y: (head.points[0].y - head.tip.y) / head.size,
      }}} : {}),
    }
    if(kind === "adjust" && readGraphicPreset(shapeGeometry(shape))?.type === "chord") this.#refresh()
    this.#capturePointer(captureTarget, event.pointerId)
  }

  #startConnector(shape: SVGGraphicsElement, port: PortDirection, event: PointerEvent, captureTarget: Element) {
    const graphic = this.#capturedGraphic()
    if(!graphic || !(["n", "e", "s", "w"] as string[]).includes(port)) return
    const start = shapePorts(shape)[port]
    this.#connector = {
      graphic,
      sourceShape: shape,
      sourceSignature: this.#geometrySignature(shape),
      sourcePort: port,
      start,
      startClient: {x: event.clientX, y: event.clientY},
      latest: this.#pointerSnapshot(graphic, event),
      pointerId: event.pointerId,
      captureTarget: captureTarget ?? null,
      active: false,
      matrix: this.#screenMatrix(graphic),
    }
    this.#capturePointer(captureTarget, event.pointerId)
  }

  #startMarquee(graphic: SVGSVGElement, event: PointerEvent) {
    const captureTarget = event.composedPath().find(target => target instanceof Element) as Element | undefined
    const point = this.#clientPoint(graphic, event.clientX, event.clientY)
    this.#marquee = {
      graphic,
      start: point,
      latest: point,
      startClient: {x: event.clientX, y: event.clientY},
      pointerId: event.pointerId,
      captureTarget: captureTarget ?? null,
      additive: event.shiftKey,
      active: false,
      baseSelection: event.shiftKey ? this.selectedShapes : [],
    }
    this.#capturePointer(captureTarget, event.pointerId)
  }

  #startPan(graphic: SVGSVGElement, event: PointerEvent) {
    if(this.#path || this.#interaction || this.#connector || this.#marquee || this.#pan) this.#cancelPointer()
    const captureTarget = event.composedPath().find(target => target instanceof Element) as Element | undefined
    this.#pan = {
      graphic,
      startClient: {x: event.clientX, y: event.clientY},
      startViewport: this.#viewport(graphic),
      baseMatrix: this.#baseScreenMatrix(graphic),
      pointerId: event.pointerId,
      captureTarget: captureTarget ?? null,
    }
    setPresentationState(document.body, "graphic-panning")
    this.#capturePointer(captureTarget, event.pointerId)
  }

  #movePan(event: PointerEvent) {
    const pan = this.#pan
    if(!pan || event.pointerId !== pan.pointerId || pan.graphic !== this.#capturedGraphic()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const delta = applyInverseLinearMatrix(pan.baseMatrix, {
      x: event.clientX - pan.startClient.x,
      y: event.clientY - pan.startClient.y,
    })
    this.#setViewport(pan.graphic, {
      ...pan.startViewport,
      x: pan.startViewport.x + delta.x,
      y: pan.startViewport.y + delta.y,
    })
    this.#scheduleRefresh()
  }

  #finishPan(event: PointerEvent) {
    const pan = this.#pan
    if(!pan || event.pointerId !== pan.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.#releasePointer(pan.captureTarget, pan.pointerId)
    this.#pan = null
    clearPresentationState(document.body, "graphic-panning")
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #cancelPan(event?: PointerEvent) {
    const pan = this.#pan
    if(!pan || event && event.pointerId !== pan.pointerId) return
    event?.preventDefault()
    event?.stopImmediatePropagation()
    this.#releasePointer(pan.captureTarget, pan.pointerId)
    this.#pan = null
    clearPresentationState(document.body, "graphic-panning")
    this.#refresh()
  }

  #capturePointer(target: Element | undefined | null, pointerId: number) {
    try {
      if(target && "setPointerCapture" in target) {
        ;(target as Element & {setPointerCapture(pointerId: number): void}).setPointerCapture(pointerId)
      }
    }
    catch {
      // Synthetic events and detached test nodes may not implement capture.
    }
  }

  #handlePointerMove(event: PointerEvent) {
    if(this.#path) { this.#movePath(event); return }
    if(this.#stroke) {
      if(event.pointerId === this.#stroke.pointerId) this.#moveStroke(event)
      return
    }
    if(this.#pan) {
      this.#movePan(event)
      return
    }
    if(this.#connector) {
      this.#moveConnector(event)
      return
    }
    if(this.#marquee) {
      this.#moveMarquee(event)
      return
    }
    const interaction = this.#interaction
    const graphic = this.#activeGraphic()
    if(!interaction || !graphic || event.pointerId !== interaction.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    interaction.latest = this.#pointerSnapshot(graphic, event, interaction.pointerOffset)
    // Keep every angular sample even when preview frames coalesce a fast drag.
    if(interaction.kind === "adjust") {
      const source = interaction.items[0].source, preset = readGraphicPreset(shapeGeometry(source))
      const index = preset?.definition.adjustments.findIndex(adjustment => `adjust-${adjustment.name}` === interaction.handle) ?? -1
      const adjustment = preset?.definition.adjustments[index]
      if(preset && adjustment?.axis === "angle") {
        const input = interaction.latest.point, offset = interaction.handleOffset
        const point = rotateAround({x: input.x - (offset?.x ?? 0), y: input.y - (offset?.y ?? 0)}, shapeCenter(source), -interaction.rotation)
        const chord = preset.type === "chord", start = chord ? preset.values[0] : 0
        const previous = interaction.adjustmentAngle ?? preset.values[index] + (chord && index === 1 ? start : 0)
        const angle = graphicPresetAngle(preset.bounds, point, previous, preset.reflection)
        const min = chord ? index === 0 ? start + preset.values[1] - 360 : start + .5 : adjustment.min
        const max = chord ? index === 0 ? start + preset.values[1] - .5 : start + 360 : adjustment.max
        if(angle !== undefined) interaction.adjustmentAngle = Math.max(min, Math.min(max, angle))
      }
    }
    if(!interaction.active) {
      const distance = Math.hypot(event.clientX - interaction.startClient.x, event.clientY - interaction.startClient.y)
      if(distance < 3) return
      this.#beginInteractionPreview(interaction)
    }
    this.#scheduleInteractionFrame()
  }

  #finishPointer(event: PointerEvent) {
    if(this.#path) this.#finishPathPointer(event)
    else if(this.#stroke) this.#finishStroke(event)
    else if(this.#pan) this.#finishPan(event)
    else if(this.#connector) this.#finishConnector(event)
    else if(this.#marquee) this.#finishMarquee(event)
    else this.#finishInteraction(event)
  }

  #cancelPointer(event?: PointerEvent) {
    if(this.#labelEditor?.pointerId !== undefined && (!event || this.#labelEditor.pointerId === event.pointerId)) {
      this.#labelEditor.pointerId = undefined
    }
    if(this.#path && (!event || this.#path.drag?.pointerId === event.pointerId)) this.#cancelPath()
    if(this.#stroke && (!event || event.pointerId === this.#stroke.pointerId)) this.#cancelStroke()
    if(this.#pan) this.#cancelPan(event)
    if(this.#connector) this.#cancelConnector(event)
    if(this.#marquee) this.#cancelMarquee(event)
    if(this.#interaction) this.#cancelInteraction(event)
  }

  #setDrawGraphic(graphic: SVGSVGElement | null) {
    this.#cancelPath()
    this.#drawObserver?.disconnect()
    this.#drawObserver = null
    if(this.#drawGraphic) clearPresentationState(this.#drawGraphic, "graphic-drawing")
    // Direct DOM replacements may have cloned a temporary marker as well.
    presentationStateElements(document, "graphic-drawing").forEach(element => clearPresentationState(element, "graphic-drawing"))
    this.#drawGraphic = graphic
    this.#updateDrawCursor()
    if(!graphic) return
    setPresentationState(graphic, "graphic-drawing")
    setPresentationState(document.body, "graphic-drawing")
    this.#drawObserver = new MutationObserver(() => {
      if(this.#drawGraphic === graphic && (this.#capturedGraphic() !== graphic || !this.#canEditGraphic(graphic))) {
        this.#cancelStroke()
        this.#setDrawGraphic(null)
        this.#refresh()
        this.editor.postSelectionPath()
      }
    })
    this.#drawObserver.observe(document.body, {subtree: true, childList: true, attributes: true})
  }

  #updateDrawCursor() {
    this.#untrackDrawCursor?.()
    this.#untrackDrawCursor = undefined
    if(!this.#drawGraphic) {
      if(this.#drawCursorStylesheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== this.#drawCursorStylesheet)
      this.#drawCursorStylesheet = null
      return
    }
    if(!this.#drawCursorStylesheet) {
      this.#drawCursorStylesheet = new CSSStyleSheet()
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.#drawCursorStylesheet]
    }
    // Drawing paths use non-scaling strokes, so the dot's diameter is already
    // in screen pixels and stays the same through graphic pan and zoom.
    const dot = document.createElementNS(SVG_NAMESPACE, "circle")
    this.#setParameter(dot, "stroke-width", this.#drawPaint["stroke-width"] ?? defaultGraphicShapePaint["stroke-width"])
    const width = Number(dot.getAttribute("stroke-width") ?? defaultGraphicShapePaint["stroke-width"])
    const center = Math.ceil(width / 2 + 1)
    dot.removeAttribute("stroke-width")
    dot.setAttribute("cx", String(center)); dot.setAttribute("cy", String(center))
    dot.setAttribute("r", String(width / 2))
    dot.setAttribute("fill", this.#drawPaint.stroke ?? defaultGraphicShapePaint.stroke)
    this.#setParameter(dot, "opacity", this.#drawPaint.opacity ?? defaultGraphicShapePaint.opacity)
    const source = `<svg xmlns="${SVG_NAMESPACE}" width="${center * 2}" height="${center * 2}">${dot.outerHTML}</svg>`
    const selector = "body:not(:state(ww-graphic-pan-ready)):not(:state(ww-graphic-panning)) svg:state(ww-graphic-drawing)"
    this.#drawCursorStylesheet.replaceSync(`${selector}, ${selector} * { cursor: url("data:image/svg+xml,${encodeURIComponent(source)}") ${center} ${center}, crosshair !important; }`)
    this.#untrackDrawCursor = trackPresentationStyles(document, this.#drawCursorStylesheet)
  }

  #createDrawingPreview(graphic: SVGSVGElement) {
    const previewRoot = document.createElementNS(SVG_NAMESPACE, "svg")
    previewRoot.classList.add("◆", "◆editor-only", "◆graphic-preview")
    previewRoot.setAttribute("part", "graphic-preview")
    previewRoot.setAttribute("aria-hidden", "true")
    previewRoot.setAttribute("viewBox", graphic.getAttribute("viewBox") ?? "0 0 1600 900")
    const aspect = graphic.getAttribute("preserveAspectRatio")
    if(aspect) previewRoot.setAttribute("preserveAspectRatio", aspect)
    this.#positionPreviewRoot(previewRoot, graphic)
    const preview = document.createElementNS(SVG_NAMESPACE, "path")
    preview.setAttribute("fill", "none")
    preview.setAttribute("stroke-linecap", "round")
    preview.setAttribute("stroke-linejoin", "round")
    preview.setAttribute("vector-effect", "non-scaling-stroke")
    for(const name of ["stroke", "stroke-width", "opacity"] as const) {
      this.#setParameter(preview, name, this.#drawPaint[name] ?? defaultGraphicShapePaint[name])
    }
    previewRoot.append(preview)
    this.editor.addAppendix(previewRoot)
    return {previewRoot, preview}
  }

  #startStroke(graphic: SVGSVGElement, event: PointerEvent) {
    this.#cancelPointer()
    this.#clearShapeSelection()
    const {previewRoot, preview} = this.#createDrawingPreview(graphic)
    const points = [this.#clientPoint(graphic, event.clientX, event.clientY)]
    preview.setAttribute("d", strokePath(points))
    this.#stroke = {graphic, pointerId: event.pointerId, points, previewRoot, preview}
    this.#capturePointer(graphic, event.pointerId)
    this.#refresh()
  }

  #constrainPathPoint(point: Point, origin: Point): Point {
    const dx = point.x - origin.x, dy = point.y - origin.y
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * Math.PI / 4
    const length = Math.hypot(dx, dy)
    return {x: origin.x + Math.cos(angle) * length, y: origin.y + Math.sin(angle) * length}
  }

  #drawingPoint(graphic: SVGSVGElement, event: PointerEvent, origin?: Point) {
    const latest = this.#pointerSnapshot(graphic, event)
    const point = origin && latest.shiftKey ? this.#constrainPathPoint(latest.point, origin) : latest.point
    return this.#snapPoint(point, {
      latest, matrix: this.#screenMatrix(graphic), candidates: this.#snapCandidates(graphic, new Set(this.selectedShapes)),
    }, true).point
  }

  #addPathNode(graphic: SVGSVGElement, event: PointerEvent) {
    if(!this.#path) {
      this.#clearShapeSelection()
      const {previewRoot, preview} = this.#createDrawingPreview(graphic)
      const controls = document.createElement("div")
      controls.classList.add("◆", "◆editor-only", "◆graphic-path-controls")
      controls.setAttribute("part", "graphic-overlay")
      controls.contentEditable = "false"
      controls.style.left = `${fixedClientX(0)}px`
      this.editor.addAppendix(controls)
      this.#path = {graphic, mode: this.#drawMode === "curves" ? "curves" : "lines", nodes: [], previewRoot, preview, controls}
    }
    const path = this.#path
    const first = path.nodes[0]
    const min = path.mode === "curves" ? 2 : 3
    if(first && path.nodes.length >= min) {
      const client = applyMatrix(this.#screenMatrix(graphic), first.point)
      if(Math.hypot(client.x - event.clientX, client.y - event.clientY) <= 10) { this.#finishPath(true); return }
    }
    const point = this.#drawingPoint(graphic, event, path.nodes.at(-1)?.point)
    if(!Number.isFinite(point.x) || !Number.isFinite(point.y)) return
    const previous = path.nodes.at(-1)?.point
    // The second click of a double-click must not add a duplicate vertex.
    if(previous?.x === point.x && previous.y === point.y) return
    path.nodes.push({point, incoming: {...point}, outgoing: {...point}})
    path.cursor = undefined
    path.drag = {pointerId: event.pointerId, index: path.nodes.length - 1, startClient: {x: event.clientX, y: event.clientY}, handle: false}
    this.#capturePointer(graphic, event.pointerId)
    this.#renderPath()
    this.#refresh()
  }

  #movePath(event: PointerEvent) {
    const path = this.#path
    if(!path) return
    if(this.#drawGraphic !== path.graphic || this.#capturedGraphic() !== path.graphic || !this.#canEditGraphic(path.graphic)) { this.#cancelPath(); return }
    if(path.drag && path.drag.pointerId !== event.pointerId || event.isPrimary === false) return
    if(!path.drag && (!(event.target instanceof Node) || graphicContainerForNode(event.target) !== path.graphic)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(path.drag) {
      const drag = path.drag
      if(path.mode !== "curves" || Math.hypot(event.clientX - drag.startClient.x, event.clientY - drag.startClient.y) < 3 && !drag.handle) return
      drag.handle = true
      const node = path.nodes[drag.index]
      node.outgoing = this.#drawingPoint(path.graphic, event, node.point)
      node.incoming = event.altKey ? {...node.point} : {x: 2 * node.point.x - node.outgoing.x, y: 2 * node.point.y - node.outgoing.y}
    }
    else path.cursor = this.#drawingPoint(path.graphic, event, path.nodes.at(-1)?.point)
    this.#renderPath()
  }

  #finishPathPointer(event: PointerEvent) {
    const path = this.#path
    if(!path?.drag || path.drag.pointerId !== event.pointerId) return
    this.#movePath(event)
    if(this.#path !== path) return
    const pointerId = path.drag.pointerId
    path.drag = undefined
    this.#releasePointer(path.graphic, pointerId)
    this.#renderPath()
  }

  #pathPoints(path: PathInteraction, closed = false, cursor = false) {
    const nodes = [...path.nodes]
    if(cursor && path.cursor && !path.drag) nodes.push({point: path.cursor, incoming: path.cursor, outgoing: path.cursor})
    if(path.mode === "lines") return nodes.map(node => node.point)
    if(closed) nodes.push(nodes[0])
    const points = [nodes[0].point]
    for(let index = 1; index < nodes.length; index++) {
      const previous = nodes[index - 1], node = nodes[index]
      const along = (fraction: number) => ({x: previous.point.x + (node.point.x - previous.point.x) * fraction, y: previous.point.y + (node.point.y - previous.point.y) * fraction})
      points.push(
        previous.outgoing.x === previous.point.x && previous.outgoing.y === previous.point.y ? along(1 / 3) : previous.outgoing,
        node.incoming.x === node.point.x && node.incoming.y === node.point.y ? along(2 / 3) : node.incoming,
        node.point,
      )
    }
    return points
  }

  #renderPath() {
    const path = this.#path
    if(!path || !path.nodes.length) return
    this.#positionPreviewRoot(path.previewRoot, path.graphic)
    const points = this.#pathPoints(path, false, true)
    path.preview.setAttribute("d", points.length > 1 ? editablePath(points, path.mode) : `M ${pair(points[0])} L ${pair(points[0])}`)
    const toClient = (point: Point) => applyMatrix(this.#screenMatrix(path.graphic), point)
    let tangents = path.controls.querySelector("svg")
    if(!tangents) {
      tangents = document.createElementNS(SVG_NAMESPACE, "svg")
      tangents.setAttribute("part", "graphic-outline")
      path.controls.prepend(tangents)
    }
    tangents.replaceChildren()
    if(path.mode === "curves") path.nodes.forEach(node => {
      for(const control of [node.incoming, node.outgoing]) {
        if(control.x === node.point.x && control.y === node.point.y) continue
        const a = toClient(node.point), b = toClient(control)
        const line = document.createElementNS(SVG_NAMESPACE, "line")
        line.setAttribute("part", "graphic-tangent")
        line.setAttribute("x1", cleanNumber(a.x)); line.setAttribute("y1", cleanNumber(a.y))
        line.setAttribute("x2", cleanNumber(b.x)); line.setAttribute("y2", cleanNumber(b.y))
        tangents.append(line)
        const handle = document.createElementNS(SVG_NAMESPACE, "circle")
        handle.setAttribute("part", "graphic-tangent-point")
        handle.setAttribute("cx", cleanNumber(b.x)); handle.setAttribute("cy", cleanNumber(b.y))
        handle.setAttribute("r", "4")
        tangents.append(handle)
      }
    })
    path.nodes.forEach((node, index) => {
      let handle = path.controls.querySelector<HTMLButtonElement>(`[data-path-node="${index}"]`)
      if(!handle) {
        handle = this.#createHandle("draft-node", index === 0 ? "Close shape" : `Vertex ${index + 1}`, "graphic-anchor")
        handle.dataset.pathNode = String(index)
        path.controls.append(handle)
      }
      this.#positionHandle(handle, toClient(node.point))
    })
    path.controls.querySelectorAll<HTMLElement>("[data-path-node]").forEach(handle => {
      if(Number(handle.dataset.pathNode) >= path.nodes.length) handle.remove()
    })
  }

  #finishPath(closed = false) {
    const draft = this.#path
    if(!draft || draft.nodes.length < (closed && draft.mode === "lines" ? 3 : 2)) return
    const path = draft.preview.cloneNode() as SVGPathElement
    path.setAttribute("d", editablePath(this.#pathPoints(draft, closed), draft.mode, closed))
    path.setAttribute("fill", closed ? this.#drawPaint.fill ?? defaultGraphicShapePaint.fill : "none")
    this.#cancelPath()
    if(this.#drawGraphic !== draft.graphic || this.#capturedGraphic() !== draft.graphic || !this.#canEditGraphic(draft.graphic)) return
    const end = this.editor.doc.beginUndoGroup()
    try { draft.graphic.append(path) }
    finally { end() }
    document.body.focus({preventScroll: true})
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #cancelPath() {
    const path = this.#path
    if(!path) return
    this.#path = null
    if(path.drag) this.#releasePointer(path.graphic, path.drag.pointerId)
    path.previewRoot.remove()
    path.controls.remove()
  }

  #strokeIsCurrent(stroke: StrokeInteraction) {
    return this.#drawGraphic === stroke.graphic && this.#capturedGraphic() === stroke.graphic
      && this.#canEditGraphic(stroke.graphic)
  }

  #moveStroke(event: PointerEvent) {
    const stroke = this.#stroke
    if(!stroke) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(!this.#strokeIsCurrent(stroke)) { this.#cancelStroke(); return }
    const samples = event.getCoalescedEvents?.() ?? []
    const matrix = this.#screenMatrix(stroke.graphic)
    for(const sample of samples.length ? samples : [event]) {
      const point = applyInverseMatrix(matrix, {x: sample.clientX, y: sample.clientY})
      if(!Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
      const previous = stroke.points.at(-1)!
      // Keep all distinct samples, including tiny handwriting and pen-up dots.
      if(point.x !== previous.x || point.y !== previous.y) stroke.points.push(point)
    }
    if(this.#frame === null) this.#frame = requestAnimationFrame(() => {
      this.#frame = null
      if(this.#stroke !== stroke) return
      if(!this.#strokeIsCurrent(stroke)) { this.#cancelStroke(); return }
      this.#positionPreviewRoot(stroke.previewRoot, stroke.graphic)
      stroke.preview.setAttribute("d", strokePath(stroke.points))
    })
  }

  #finishStroke(event: PointerEvent) {
    const stroke = this.#stroke
    if(!stroke || event.pointerId !== stroke.pointerId) return
    this.#moveStroke(event)
    if(this.#stroke !== stroke) return
    const path = stroke.preview.cloneNode() as SVGPathElement
    path.setAttribute("d", strokePath(stroke.points))
    this.#cancelStroke()
    // Revalidate the live container, then let normal observation share one
    // authored insertion. Preview samples never enter collaboration or history.
    if(!this.#strokeIsCurrent(stroke)) return
    const endUndoGroup = this.editor.doc.beginUndoGroup()
    try { stroke.graphic.append(path) }
    finally { endUndoGroup() }
    document.body.focus({preventScroll: true})
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #cancelStroke() {
    const stroke = this.#stroke
    if(!stroke) return
    this.#stroke = null
    if(this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
    this.#releasePointer(stroke.graphic, stroke.pointerId)
    stroke.previewRoot.remove()
  }

  #moveConnector(event: PointerEvent) {
    const connector = this.#connector
    if(!connector || event.pointerId !== connector.pointerId || connector.graphic !== this.#capturedGraphic()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    connector.latest = this.#pointerSnapshot(connector.graphic, event)
    if(!connector.active) {
      const distance = Math.hypot(event.clientX - connector.startClient.x, event.clientY - connector.startClient.y)
      if(distance < 3) return
      this.#beginConnectorPreview(connector)
    }
    this.#scheduleInteractionFrame()
  }

  #moveMarquee(event: PointerEvent) {
    const marquee = this.#marquee
    if(!marquee || event.pointerId !== marquee.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    marquee.latest = this.#clientPoint(marquee.graphic, event.clientX, event.clientY)
    if(!marquee.active) {
      const distance = Math.hypot(event.clientX - marquee.startClient.x, event.clientY - marquee.startClient.y)
      if(distance < 3) return
      marquee.active = true
    }
    const selectionBounds = boundsForPoints([marquee.start, marquee.latest])
    const candidates = graphicShapeRoots(marquee.graphic)
      .filter(shape => !this.#isLocked(shape) && shape.getAttribute("visibility") !== "hidden")
    const enclosed = candidates.filter(shape => intersects(visualBounds(shape), selectionBounds))
    const shapes = marquee.additive
      ? Array.from(new Set([...marquee.baseSelection, ...enclosed]))
      : enclosed
    this.#setShapeSelection(shapes, enclosed.at(-1) ?? marquee.baseSelection.at(-1) ?? null)
    this.#refresh()
  }

  #finishMarquee(event: PointerEvent) {
    const marquee = this.#marquee
    if(!marquee || event.pointerId !== marquee.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.#releasePointer(marquee.captureTarget, marquee.pointerId)
    this.#marquee = null
    this.#hideMarquee()
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #cancelMarquee(event?: PointerEvent) {
    const marquee = this.#marquee
    if(!marquee || event && event.pointerId !== marquee.pointerId) return
    event?.preventDefault()
    event?.stopImmediatePropagation()
    if(marquee.active) this.#setShapeSelection(marquee.baseSelection)
    this.#releasePointer(marquee.captureTarget, marquee.pointerId)
    this.#marquee = null
    this.#hideMarquee()
    this.#refresh()
    if(event) this.editor.postSelectionPath()
  }

  #setMarquee(bounds: Bounds, graphic: SVGSVGElement) {
    const overlay = this.#overlay ?? this.#createOverlay()
    overlay.style.setProperty("left", `${fixedClientX(0)}px`, "important")
    const marquee = overlay.querySelector<SVGRectElement>(".◆graphic-marquee")!
    const matrix = this.#screenMatrix(graphic)
    const screenBounds = boundsForPoints([
      {x: bounds.x, y: bounds.y},
      {x: bounds.x + bounds.width, y: bounds.y},
      {x: bounds.x + bounds.width, y: bounds.y + bounds.height},
      {x: bounds.x, y: bounds.y + bounds.height},
    ].map(point => applyMatrix(matrix, point)))
    marquee.setAttribute("x", cleanNumber(screenBounds.x))
    marquee.setAttribute("y", cleanNumber(screenBounds.y))
    marquee.setAttribute("width", cleanNumber(screenBounds.width))
    marquee.setAttribute("height", cleanNumber(screenBounds.height))
    marquee.removeAttribute("display")
    marquee.removeAttribute("hidden")
    const selectionOutline = overlay.querySelector<SVGGraphicsElement>(".◆graphic-selection-outline")
    const rotationStem = overlay.querySelector<SVGGraphicsElement>(".◆graphic-rotation-stem")
    if(selectionOutline) selectionOutline.style.display = "none"
    if(rotationStem) rotationStem.style.display = "none"
    overlay.querySelectorAll<HTMLElement>(".◆graphic-handle").forEach(handle => handle.hidden = true)
    this.#updatePorts(overlay, null, matrix)
    overlay.hidden = false
  }

  #hideMarquee() {
    const marquee = this.#overlay?.querySelector(".◆graphic-marquee")
    marquee?.setAttribute("display", "none")
    marquee?.setAttribute("hidden", "")
    const selectionOutline = this.#overlay?.querySelector<SVGGraphicsElement>(".◆graphic-selection-outline")
    const rotationStem = this.#overlay?.querySelector<SVGGraphicsElement>(".◆graphic-rotation-stem")
    if(selectionOutline) selectionOutline.style.removeProperty("display")
    if(rotationStem) rotationStem.style.removeProperty("display")
    this.#overlay?.querySelectorAll<HTMLElement>(".◆graphic-specific-handles .◆graphic-handle")
      .forEach(handle => handle.hidden = false)
  }

  #releasePointer(target: Element | null, pointerId: number) {
    try {
      if(target && "hasPointerCapture" in target && "releasePointerCapture" in target
        && (target as Element & {hasPointerCapture(pointerId: number): boolean}).hasPointerCapture(pointerId)) {
        ;(target as Element & {releasePointerCapture(pointerId: number): void}).releasePointerCapture(pointerId)
      }
    }
    catch {
      // The pointer or target may already have been released or removed.
    }
  }

  #finishConnector(event: PointerEvent) {
    const interaction = this.#connector
    if(!interaction || event.pointerId !== interaction.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
    if(interaction.active) this.#updateConnectorPreview(interaction)
    const sourceIsCurrent = interaction.sourceShape.isConnected
      && interaction.sourceShape.closest("svg") === interaction.graphic
      && this.#geometrySignature(interaction.sourceShape) === interaction.sourceSignature
    if(interaction.active && sourceIsCurrent) {
      const connector = this.#createShape("connector") as SVGPolylineElement
      const end = interaction.portTarget?.point ?? interaction.latest.point
      const orientation = interaction.sourcePort === "e" || interaction.sourcePort === "w" ? "horizontal" : "vertical"
      setPoints(connector, connectorPoints(interaction.start, end, "orthogonal", orientation))
      const firstShape = graphicShapeRoots(interaction.graphic)[0] ?? null
      this.editor.doc.stopCapturing()
      interaction.graphic.insertBefore(connector, firstShape)
      this.editor.doc.stopCapturing()
      this.#selectShape(connector)
    }
    this.#cleanupConnector(interaction)
    this.#connector = null
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #cancelConnector(event?: PointerEvent) {
    const interaction = this.#connector
    if(!interaction || event && event.pointerId !== interaction.pointerId) return
    event?.preventDefault()
    event?.stopImmediatePropagation()
    if(this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
    this.#cleanupConnector(interaction)
    this.#connector = null
    this.#refresh()
  }

  #beginConnectorPreview(interaction: ConnectorDrawInteraction) {
    if(!interaction.sourceShape.isConnected) return
    interaction.active = true
    const previewRoot = document.createElementNS(SVG_NAMESPACE, "svg")
    previewRoot.classList.add("◆", "◆editor-only", "◆graphic-preview")
    previewRoot.setAttribute("part", "graphic-preview")
    previewRoot.setAttribute("aria-hidden", "true")
    previewRoot.setAttribute("viewBox", interaction.graphic.getAttribute("viewBox") ?? "0 0 1600 900")
    const preserveAspectRatio = interaction.graphic.getAttribute("preserveAspectRatio")
    if(preserveAspectRatio) previewRoot.setAttribute("preserveAspectRatio", preserveAspectRatio)
    this.#positionPreviewRoot(previewRoot, interaction.graphic)
    const preview = this.#createShape("connector") as SVGPolylineElement
    setPoints(preview, connectorPoints(interaction.start, interaction.start, "orthogonal"))
    previewRoot.append(preview)
    this.editor.addAppendix(previewRoot)
    interaction.previewRoot = previewRoot
    interaction.preview = preview
    setPresentationState(document.body, "graphic-manipulating")
  }

  #updateConnectorPreview(interaction: ConnectorDrawInteraction) {
    if(!interaction.preview || !interaction.previewRoot) return
    interaction.matrix = this.#screenMatrix(interaction.graphic)
    this.#positionPreviewRoot(interaction.previewRoot, interaction.graphic)
    interaction.portTarget = this.#nearestPort(
      interaction.graphic,
      interaction.latest.client,
      new Set([interaction.sourceShape]),
      interaction.latest.altKey,
    )
    const end = interaction.portTarget?.point ?? interaction.latest.point
    const orientation = interaction.sourcePort === "e" || interaction.sourcePort === "w" ? "horizontal" : "vertical"
    setPoints(interaction.preview, connectorPoints(interaction.start, end, "orthogonal", orientation))
    this.#setPortTarget(interaction.portTarget)
  }

  #cleanupConnector(interaction: ConnectorDrawInteraction) {
    this.#releasePointer(interaction.captureTarget, interaction.pointerId)
    interaction.previewRoot?.remove()
    clearPresentationState(document.body, "graphic-manipulating")
    this.#setPortTarget(null)
  }

  #finishInteraction(event: PointerEvent) {
    const interaction = this.#interaction
    if(!interaction || event.pointerId !== interaction.pointerId) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const previewPending = this.#frame !== null
    if(this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
    const sourcesAreCurrent = interaction.items.every(item => item.source.isConnected
      && this.selectedShapes.includes(item.source)
      && this.#geometrySignature(item.source) === item.signature)
      && interaction.attachedConnectors.every(item => item.source.isConnected
        && this.#geometrySignature(item.source) === item.signature)
    if(interaction.active && sourcesAreCurrent) {
      const endUndoGroup = this.editor.doc.beginUndoGroup()
      try {
        this.#applyInteractionSet(interaction.items.map(item => item.source), interaction)
        this.#applyAttachedConnectors(interaction.attachedConnectors)
        this.#fitSelectedStandaloneGraphic()
      }
      finally {
        endUndoGroup()
      }
    }
    this.#cleanupInteraction(interaction)
    this.#interaction = null
    // If the preview already shows the last resize, the commit's observers can
    // refresh it before paint. Otherwise advance the controls on release.
    if(interaction.kind === "resize" && interaction.active && sourcesAreCurrent && !previewPending) this.#scheduleRefresh()
    else this.#refresh()
    this.editor.postSelectionPath()
  }

  #cancelInteraction(event?: PointerEvent) {
    const interaction = this.#interaction
    if(!interaction) return
    event?.preventDefault()
    event?.stopImmediatePropagation()
    if(this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
    this.#cleanupInteraction(interaction)
    this.#interaction = null
    this.#refresh()
  }

  #beginInteractionPreview(interaction: Interaction) {
    const graphic = this.#activeGraphic()
    if(!interaction.items.length || !graphic) return
    interaction.active = true
    const previewRoot = document.createElementNS(SVG_NAMESPACE, "svg")
    previewRoot.classList.add("◆", "◆editor-only", "◆graphic-preview")
    previewRoot.setAttribute("part", "graphic-preview")
    previewRoot.setAttribute("aria-hidden", "true")
    previewRoot.setAttribute("viewBox", graphic.getAttribute("viewBox") ?? "0 0 1600 900")
    const preserveAspectRatio = graphic.getAttribute("preserveAspectRatio")
    if(preserveAspectRatio) previewRoot.setAttribute("preserveAspectRatio", preserveAspectRatio)
    const markers = new Set([...interaction.items, ...interaction.attachedConnectors].flatMap(item => arrowheads(item.source).map(head => head.marker)))
    if(markers.size) {
      const definitions = document.createElementNS(SVG_NAMESPACE, "defs")
      markers.forEach(marker => definitions.append(marker.cloneNode(true)))
      previewRoot.append(definitions)
    }
    this.#positionPreviewRoot(previewRoot, graphic)
    batchPresentationStates(document, () => {
      interaction.attachedConnectors.forEach(item => {
        const preview = item.source.cloneNode(true) as SVGGraphicsElement
        this.#removeMarkerClasses(preview, true)
        item.preview = preview
        previewRoot.append(preview)
        setPresentationState(item.source, "graphic-preview-source")
      })
      interaction.items.forEach(item => {
        const preview = item.source.cloneNode(true) as SVGGraphicsElement
        this.#removeMarkerClasses(preview, true)
        copyGraphicTextLayoutCache(item.source,preview)
        item.preview = preview
        previewRoot.append(preview)
        setPresentationState(item.source, "graphic-preview-source")
      })
    })
    this.editor.addAppendix(previewRoot)
    interaction.previewRoot = previewRoot
    const item = interaction.items[0]
    if(item.preview && (interaction.kind === "arrowhead" || interaction.kind === "connector-start" || interaction.kind === "connector-end")) {
      const source = shapeGeometry(item.source), geometry = shapeGeometry(item.preview)
      const stroke = getComputedStyle(source).stroke || source.getAttribute("stroke") || "none"
      const color = getComputedStyle(source).color
      interaction.previewArrowheads = arrowheads(item.source).flatMap(({endpoint, marker, type}) => {
        const definition = marker.querySelector("path")!
        const fill = getComputedStyle(definition).fill
        const contextPaint = fill === "context-stroke"
          || definition.getAttribute("fill") === "context-stroke" && (!fill || !CSS.supports("fill", "context-stroke"))
        if(!contextPaint) return []
        // Paint ordinary paths during this drag. Native markers using context
        // paint can render black fragments in WebKit's filtered shadow SVG.
        geometry.style.setProperty(`marker-${endpoint}`, "none", "important")
        const path = document.createElementNS(SVG_NAMESPACE, "path")
        path.setAttribute("class", "◆graphic-preview-arrowhead")
        path.setAttribute("d", graphicConnectorEndings[type].path)
        path.setAttribute("fill", stroke.toLowerCase() === "currentcolor" ? color : stroke)
        path.setAttribute("stroke", "none")
        geometry.after(path)
        return [{endpoint, path}]
      })
      this.#positionPreviewArrowheads(interaction, item.preview)
    }
    setPresentationState(document.body, "graphic-manipulating")
  }

  #positionPreviewArrowheads(interaction: Interaction, preview: SVGGraphicsElement) {
    const geometry = shapeGeometry(preview)
    for(const {endpoint, path} of interaction.previewArrowheads ?? []) {
      const head = connectorEnding(geometry, endpoint)
      const position = connectorEndpointDirection(preview, endpoint)
      if(!head || !position) {
        path.setAttribute("display", "none")
        continue
      }
      path.removeAttribute("display")
      const {tip, direction} = position
      const angle = Math.atan2(direction.y, direction.x) * 180 / Math.PI
      const scale = Math.min(head.size, head.height) * connectorMarkerScale(shapeGeometry(interaction.items[0].source), head.units) / 10
      const refX = attributeNumber(head.marker, "refX"), refY = attributeNumber(head.marker, "refY")
      const transform = geometry.getAttribute("transform") ?? ""
      path.setAttribute("transform", `${transform} translate(${tip.x} ${tip.y}) rotate(${angle}) scale(${scale}) translate(${-refX} ${-refY})`.trim())
    }
  }

  #scheduleInteractionFrame() {
    if(this.#frame !== null) return
    this.#frame = requestAnimationFrame(() => {
      this.#frame = null
      if(this.#connector?.active) {
        this.#updateConnectorPreview(this.#connector)
        return
      }
      const interaction = this.#interaction
      const graphic = this.#activeGraphic()
      const previews = interaction?.items.flatMap(item => item.preview ? [item.preview] : []) ?? []
      if(!interaction?.active || previews.length !== interaction.items.length || !graphic) return
      interaction.matrix = this.#screenMatrix(graphic)
      if(interaction.previewRoot) this.#positionPreviewRoot(interaction.previewRoot, graphic, interaction.matrix)
      const guides = this.#applyInteractionSet(previews, interaction)
      if(interaction.previewArrowheads?.length) this.#positionPreviewArrowheads(interaction, previews[0])
      const previewMap = new Map<Element, Element>(interaction.items.flatMap(item => item.preview ? [[item.source, item.preview] as const] : []))
      interaction.attachedConnectors.forEach(item => {
        if(item.preview) previewMap.set(item.source, item.preview)
      })
      this.#applyAttachedConnectors(interaction.attachedConnectors, previewMap)
      this.#updateOverlaySelection(previews, graphic, interaction.matrix, interaction)
      this.#setGuides(guides, graphic, interaction.matrix)
    })
  }

  #positionPreviewRoot(preview: SVGSVGElement, graphic: SVGSVGElement, matrix?: Matrix) {
    if(standaloneGraphicShape(graphic) || preview.classList.contains("◆graphic-insertion-preview")) {
      const box = graphicViewBox(graphic)
      const matrix = this.#screenMatrix(graphic)
      const origin = applyMatrix(matrix, {x: box.x, y: box.y})
      Object.assign(preview.style, {
        left: `${fixedClientX(0)}px`, top: "0", width: `${box.width}px`, height: `${box.height}px`,
        overflow: "visible", transformOrigin: "0 0",
        transform: `matrix(${matrix.a}, ${matrix.b}, ${matrix.c}, ${matrix.d}, ${origin.x}, ${origin.y})`,
      })
      if(this.#presentedGraphic === graphic && !preview.classList.contains("◆graphic-insertion-preview")) this.#updateOverflowPresentation(graphic)
      return
    }
    // The preview typically retains the same viewport throughout a resize.
    // Compare live matrices so scrolling, CSS transforms and camera changes
    // can still reposition it without resetting its styles on every move.
    if(matrix && this.#interaction?.kind === "resize" && preview.isConnected && preview.style.transformBox === "border-box"
      && preview.style.width === `${graphic.clientWidth}px` && preview.style.height === `${graphic.clientHeight}px`) {
      const actual = preview.getScreenCTM?.()
      if(actual && Math.abs(matrix.a - actual.a) < 1e-6 && Math.abs(matrix.b - actual.b) < 1e-6
        && Math.abs(matrix.c - actual.c) < 1e-6 && Math.abs(matrix.d - actual.d) < 1e-6
        && Math.abs(matrix.e - actual.e) < .001 && Math.abs(matrix.f - actual.f) < .001) {
        if(this.#presentedGraphic === graphic) this.#updateOverflowPresentation(graphic, true)
        return
      }
    }
    const rect = graphic.getBoundingClientRect()
    const viewport = this.#viewport(graphic)
    Object.assign(preview.style, {
      left: `${fixedClientX(rect.left)}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      transform: "",
    })
    try {
      preview.currentScale = viewport.scale
      const translate = preview.currentTranslate as unknown as {x: number, y: number}
      if(translate) {
        translate.x = viewport.x
        translate.y = viewport.y
      }
    }
    catch {
      // Preview navigation is a progressive enhancement in DOM shims.
    }
    const positionFromSource = () => {
      const ctm = graphic.getCTM?.()
      if(!ctm || !(graphic.clientWidth > 0 && graphic.clientHeight > 0)) return
      // getCTM omits the root's native pan/zoom, which the preview copies above.
      const local = new DOMMatrix().translate(viewport.x, viewport.y).scale(viewport.scale).multiply(ctm)
      const matrix = DOMMatrix.fromMatrix(this.#screenMatrix(graphic)).multiply(local.inverse())
      if([matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(Number.isFinite)) {
        Object.assign(preview.style, {
          left: `${fixedClientX(0)}px`, top: "0",
          width: `${graphic.clientWidth}px`, height: `${graphic.clientHeight}px`,
          transformOrigin: "0 0", transform: matrix.toString(),
        })
      }
    }
    // Keep the SVG viewport at its untransformed size. A rotated bounding
    // rectangle would enlarge the preview and lose the graphic's orientation.
    try {
      if(preview.isConnected && graphic.clientWidth > 0 && graphic.clientHeight > 0) {
        Object.assign(preview.style, {
          left: `${fixedClientX(0)}px`, top: "0",
          width: `${graphic.clientWidth}px`, height: `${graphic.clientHeight}px`,
          transformOrigin: "0 0", transformBox: "border-box",
        })
        // Firefox omits the viewBox transform from getCTM() on a root SVG
        // in the shadow appendix. An untransformed child includes it.
        const measurement = document.createElementNS(SVG_NAMESPACE, "g")
        let local: DOMMatrix | null | undefined
        try {
          preview.append(measurement)
          local = measurement.getCTM?.() ?? preview.getCTM?.()
        }
        finally { measurement.remove() }
        const screen = preview.getScreenCTM?.()
        if(local && screen) {
          // Derive the fixed appendix's live screen origin from the preview
          // itself, then map its SVG viewport onto the source's current CTM.
          const localInverse = DOMMatrix.fromMatrix(local).inverse()
          const fixedToScreen = DOMMatrix.fromMatrix(screen).multiply(localInverse)
          const target = DOMMatrix.fromMatrix(this.#screenMatrix(graphic))
          const matrix = fixedToScreen.inverse()
            .multiply(target)
            .multiply(localInverse)
          if([matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(Number.isFinite)) {
            preview.style.transform = matrix.toString()
            const actual = preview.getScreenCTM?.()
            if(actual) {
              // Correct SVG root viewport-origin offsets in fixed CSS space.
              const appendixFromScreen = fixedToScreen.inverse()
              const dx = target.e - actual.e, dy = target.f - actual.f
              matrix.e += (appendixFromScreen.a * dx + appendixFromScreen.c * dy) * viewport.scale
              matrix.f += (appendixFromScreen.b * dx + appendixFromScreen.d * dy) * viewport.scale
              preview.style.transform = matrix.toString()
            }
          }
        }
        else positionFromSource()
      }
      else positionFromSource()
    }
    catch {
      // Detached/test SVGs may not expose an invertible viewport transform.
    }
    if(this.#presentedGraphic === graphic) this.#updateOverflowPresentation(graphic)
  }

  #cleanupInteraction(interaction: Interaction) {
    this.#overlay?.querySelector(".◆graphic-ellipse-guide")?.setAttribute("display", "none")
    this.#releasePointer(interaction.captureTarget, interaction.pointerId)
    interaction.previewRoot?.remove()
    interaction.items.forEach(item => clearPresentationState(item.source, "graphic-preview-source"))
    interaction.attachedConnectors.forEach(item => clearPresentationState(item.source, "graphic-preview-source"))
    // Direct DOM replacements can copy temporary classes from the source.
    presentationStateElements(document, "graphic-preview-source").forEach(element => clearPresentationState(element, "graphic-preview-source"))
    presentationStateElements(document, "graphic-shape-selected").forEach(element => {
      if(!this.selectedShapes.includes(element as SVGGraphicsElement)) clearPresentationState(element, "graphic-shape-selected")
    })
    clearPresentationState(document.body, "graphic-manipulating")
    this.#setGuides({})
    this.#setPortTarget(null)
  }

  #applyInteractionSet(shapes: Element[], interaction: Interaction): ActiveGuides {
    if(shapes.length === 1) {
      const center = interaction.rotation && !["move", "resize", "rotate"].includes(interaction.kind)
        ? shapeCenter(interaction.items[0].source) : null
      const transform = center ? interaction.items[0].source.getAttribute("transform") : null
      const guides=this.#applyInteraction(shapes[0], interaction)
      if(center && shapes[0].getAttribute("transform") !== transform) {
        // A POI can expand the bounds and recenter rotate(). Compensate in
        // authored coordinates so the unedited geometry stays fixed on screen.
        const nextCenter = shapeCenter(shapes[0])
        const fixed = rotateAround(nextCenter, center, interaction.rotation)
        const dx = fixed.x-nextCenter.x, dy = fixed.y-nextCenter.y
        if(Math.abs(dx) > .000001 || Math.abs(dy) > .000001) {
          const bounds = shapeBounds(shapes[0])
          setShapeBounds(shapes[0], {...bounds, x: bounds.x+dx, y: bounds.y+dy}, bounds, shapePoints(shapes[0]))
          setRotation(shapes[0], interaction.rotation)
        }
      }
      this.#layoutShapeText(shapes[0])
      return guides
    }
    const point = interaction.latest.point
    if(interaction.kind === "move") {
      let dx = point.x - interaction.start.x
      let dy = point.y - interaction.start.y
      if(interaction.latest.shiftKey) {
        if(Math.abs(dx) >= Math.abs(dy)) dy = 0
        else dx = 0
      }
      const snapped = this.#snapMove({
        ...interaction.bounds,
        x: interaction.bounds.x + dx,
        y: interaction.bounds.y + dy,
      }, interaction)
      const offset = {x: snapped.bounds.x - interaction.bounds.x, y: snapped.bounds.y - interaction.bounds.y}
      shapes.forEach((shape, index) => {
        const item = interaction.items[index]
        setShapeBounds(shape, {
          ...item.bounds,
          x: item.bounds.x + offset.x,
          y: item.bounds.y + offset.y,
        }, item.bounds, item.points)
        this.#layoutShapeText(shape)
        setRotation(shape, item.rotation)
      })
      interaction.frameBounds = snapped.bounds
      interaction.frameRotation = 0
      return snapped.guides
    }
    if(interaction.kind === "resize") {
      const originalDirection = interaction.handle.slice("resize-".length)
      const resized = this.#resizeBounds(point, originalDirection, interaction)
      let next = resized.bounds
      if(interaction.latest.shiftKey && originalDirection.length === 2 && interaction.bounds.width && interaction.bounds.height) {
        next = this.#constrainResize(next, resized.direction, interaction.bounds, interaction.latest.metaKey || interaction.latest.ctrlKey)
      }
      const snapped = this.#snapResize(next, resized.direction, originalDirection, interaction)
      const scaleX = interaction.bounds.width ? snapped.bounds.width / interaction.bounds.width : 1
      const scaleY = interaction.bounds.height ? snapped.bounds.height / interaction.bounds.height : 1
      const reflection = snapped.reflection
      shapes.forEach((shape, index) => {
        const item = interaction.items[index]
        const mapped = {
          x: snapped.bounds.x + (reflection.horizontal ? interaction.bounds.x + interaction.bounds.width - item.bounds.x - item.bounds.width : item.bounds.x - interaction.bounds.x) * scaleX,
          y: snapped.bounds.y + (reflection.vertical ? interaction.bounds.y + interaction.bounds.height - item.bounds.y - item.bounds.height : item.bounds.y - interaction.bounds.y) * scaleY,
          width: item.bounds.width * scaleX,
          height: item.bounds.height * scaleY,
        }
        setShapeBounds(shape, mapped, item.bounds, item.points, reflection, item.preset, item.imageTransform)
        this.#layoutShapeText(shape)
        setRotation(shape, reflection.horizontal !== reflection.vertical ? -item.rotation : item.rotation)
      })
      interaction.frameBounds = snapped.bounds
      interaction.frameRotation = 0
      return snapped.guides
    }
    if(interaction.kind === "rotate") {
      const center = {
        x: interaction.bounds.x + interaction.bounds.width / 2,
        y: interaction.bounds.y + interaction.bounds.height / 2,
      }
      const startAngle = Math.atan2(interaction.start.y - center.y, interaction.start.x - center.x) * 180 / Math.PI
      const currentAngle = Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI
      const delta = this.#snapRotation(currentAngle - startAngle, interaction.latest)
      shapes.forEach((shape, index) => {
        const item = interaction.items[index]
        const initialCenter = {
          x: item.bounds.x + item.bounds.width / 2,
          y: item.bounds.y + item.bounds.height / 2,
        }
        const nextCenter = rotateAround(initialCenter, center, delta)
        setShapeBounds(shape, {
          ...item.bounds,
          x: nextCenter.x - item.bounds.width / 2,
          y: nextCenter.y - item.bounds.height / 2,
        }, item.bounds, item.points)
        setRotation(shape, item.rotation + delta)
      })
      interaction.frameBounds = interaction.bounds
      interaction.frameRotation = delta
      return {}
    }
    return {}
  }

  #applyInteraction(shape: Element, interaction: Interaction): ActiveGuides {
    const {latest} = interaction
    const geometry = shapeGeometry(shape)
    let point = {x: latest.point.x - (interaction.handleOffset?.x ?? 0), y: latest.point.y - (interaction.handleOffset?.y ?? 0)}
    const connector = graphicShapeType(shape) === "connector"
    if(interaction.rotation && interaction.kind !== "move" && interaction.kind !== "rotate"
      && !(connector && ["path-point", "connector-start", "connector-end"].includes(interaction.kind))) {
      const center = shapeCenter(interaction.items[0].source)
      point = rotateAround(point, center, -interaction.rotation)
    }
    if(interaction.kind === "move") {
      let dx = point.x - interaction.start.x
      let dy = point.y - interaction.start.y
      if(latest.shiftKey) {
        if(Math.abs(dx) >= Math.abs(dy)) dy = 0
        else dx = 0
      }
      const snapped = this.#snapMove({...interaction.bounds, x: interaction.bounds.x + dx, y: interaction.bounds.y + dy}, interaction)
      setShapeBounds(shape, snapped.bounds, interaction.bounds, interaction.points)
      setRotation(shape, interaction.rotation)
      return snapped.guides
    }
    if(interaction.kind === "rotate") {
      const center = shapeCenter(interaction.items[0].source)
      const startAngle = Math.atan2(interaction.start.y - center.y, interaction.start.x - center.x) * 180 / Math.PI
      const currentAngle = Math.atan2(point.y - center.y, point.x - center.x) * 180 / Math.PI
      const angle = interaction.rotation + currentAngle - startAngle
      setRotation(shape, this.#snapRotation(angle, latest))
      return {}
    }
    if(interaction.kind === "adjust") {
      const preset = readGraphicPreset(shapeGeometry(interaction.items[0].source))
      const index = preset?.definition.adjustments.findIndex(adjustment => `adjust-${adjustment.name}` === interaction.handle) ?? -1
      const angular = preset?.definition.adjustments[index]?.axis === "angle"
      if(preset && angular && interaction.adjustmentAngle !== undefined) {
        const value = interaction.adjustmentAngle - (preset.type === "chord" && index === 1 ? preset.values[0] : 0)
        adjustGraphicPreset(geometry, preset, interaction.handle, value)
      }
      else if(preset) adjustGraphicPreset(geometry, preset, interaction.handle, point,
        {horizontal: latest.shiftKey, vertical: latest.metaKey || latest.ctrlKey})
      syncShapeText(shape)
      return {}
    }
    if(interaction.kind === "arrowhead" && interaction.arrowhead) {
      const {endpoint, size, step} = interaction.arrowhead
      const start = rotateAround(interaction.start, shapeCenter(shape), -interaction.rotation)
      const length = step.x * step.x + step.y * step.y
      if(length > 1e-8) this.#setArrowheadSize(shape, endpoint, size + ((point.x - start.x) * step.x + (point.y - start.y) * step.y) / length)
      return {}
    }
    if(interaction.kind === "arrow-shaft" || interaction.kind === "arrow-head-start" || interaction.kind === "arrow-head-width") {
      const points = canonicalArrowPoints(interaction.items[0].source)
      if(!points) return {}
      const next = points.map(({x, y}) => ({x, y}))
      const centerY = (points[0].y + points[6].y) / 2
      const vertical = points[4].y < points[2].y ? -1 : 1
      if(interaction.kind === "arrow-shaft") {
        const headHalf = Math.max(.5, Math.abs(points[4].y - points[2].y) / 2)
        const half = Math.max(.5, Math.min(headHalf, Math.abs(point.y - centerY)))
        next[0].y = next[1].y = centerY - vertical * half
        next[5].y = next[6].y = centerY + vertical * half
      }
      else if(interaction.kind === "arrow-head-start") {
        const start = Math.max(Math.min(points[0].x, points[3].x) + .5, Math.min(Math.max(points[0].x, points[3].x) - .5, point.x))
        for(const index of [1, 2, 4, 5]) next[index].x = start
      }
      else {
        const shaftHalf = Math.abs(points[0].y - centerY)
        const half = Math.max(shaftHalf, Math.abs(point.y - centerY))
        next[2].y = centerY - vertical * half
        next[4].y = centerY + vertical * half
      }
      setPoints(geometry, next)
      syncShapeText(shape)
      setRotation(shape, interaction.rotation)
      return {}
    }
    if(interaction.kind === "inner-radius") {
      const frame = starFrame(interaction.points)
      if(!frame) return {}
      const {center, rx, ry} = frame
      const radius = Math.max(0, Math.min(.9,
        (point.x - center.x) / rx * Math.sin(Math.PI / 5) - (point.y - center.y) / ry * Math.cos(Math.PI / 5)))
      setPoints(geometry, interaction.points.map((original, index) => {
        if(index % 2 === 0) return original
        const angle = (-90 + index * 36) * Math.PI / 180
        return {x: center.x + rx * radius * Math.cos(angle), y: center.y + ry * radius * Math.sin(angle)}
      }))
      syncShapeText(shape)
      setRotation(shape, interaction.rotation)
      return {}
    }
    if(interaction.kind === "roundness") {
      const radius = Math.max(0, Math.min(interaction.bounds.width / 2, point.x - interaction.bounds.x))
      geometry.setAttribute("rx", cleanNumber(radius))
      return {}
    }
    if(interaction.kind === "radius-x" || interaction.kind === "radius-y") {
      const center = {
        x: interaction.bounds.x + interaction.bounds.width / 2,
        y: interaction.bounds.y + interaction.bounds.height / 2,
      }
      const attribute = interaction.kind === "radius-x" ? "rx" : "ry"
      const coordinate = interaction.kind === "radius-x" ? point.x - center.x : point.y - center.y
      geometry.setAttribute(geometry.localName === "circle" ? "r" : attribute, cleanNumber(Math.max(0.5, Math.abs(coordinate))))
      syncShapeText(shape)
      return {}
    }
    if(interaction.kind === "line-start" || interaction.kind === "line-end") {
      const snapped = this.#snapPoint(point, interaction)
      const suffix = interaction.kind === "line-start" ? "1" : "2"
      const opposite = interaction.kind === "line-start" ? "2" : "1"
      const fixed = interaction.points[interaction.kind === "line-start" ? 1 : 0]
      geometry.setAttribute(`x${opposite}`, cleanNumber(fixed.x))
      geometry.setAttribute(`y${opposite}`, cleanNumber(fixed.y))
      geometry.setAttribute(`x${suffix}`, cleanNumber(snapped.point.x))
      geometry.setAttribute(`y${suffix}`, cleanNumber(snapped.point.y))
      setRotation(shape, interaction.rotation)
      return snapped.guides
    }
    if(interaction.kind === "connector-start" || interaction.kind === "connector-end") {
      const graphic = this.#capturedGraphic()
      const target = graphic
        ? this.#nearestPort(graphic, latest.client, new Set(), latest.altKey)
        : null
      interaction.portTarget = target
      this.#setPortTarget(target)
      const points = interaction.points
      const endpoint = applyInverseMatrix(connectorMatrix(interaction.items[0].source), target?.point ?? point)
      const start = interaction.kind === "connector-start" ? endpoint : points[0]
      const end = interaction.kind === "connector-end" ? endpoint : points.at(-1)!
      if(start && end) setConnectorEndpoints(shape, start, end, points)
      return {}
    }
    if(interaction.kind === "path-point" && interaction.vertex !== undefined) {
      const path = editableShapePath(shape)
      if(!path) return {}
      const index = interaction.vertex
      const origin = interaction.points[index]
      if(!origin) return {}
      const snapped = this.#snapPoint(point, interaction, true)
      const local = connector ? applyInverseMatrix(connectorMatrix(interaction.items[0].source), snapped.point) : snapped.point
      const points = mirroredPointEdits(interaction.points, index, local, interaction.bounds, latest, path.kind === "curves")
        .reduce((points, edit) => movePathPoint(points, edit.index, edit.point, path.kind === "curves", path.closed, latest.altKey), interaction.points)
      geometry.setAttribute("d", editablePath(points, path.kind, path.closed))
      if(!connector) setRotation(shape, interaction.rotation)
      syncShapeText(shape)
      return snapped.guides
    }
    if(interaction.kind === "vertex" && interaction.vertex !== undefined) {
      const snapped = this.#snapPoint(point, interaction)
      const points = [...interaction.points]
      mirroredPointEdits(interaction.points, interaction.vertex, snapped.point, interaction.bounds, latest)
        .forEach(edit => { if(points[edit.index]) points[edit.index] = edit.point })
      setPoints(geometry, points)
      syncShapeText(shape)
      setRotation(shape, interaction.rotation)
      return snapped.guides
    }
    if(interaction.kind === "resize") {
      const originalDirection = interaction.handle.slice("resize-".length)
      const resized = this.#resizeBounds(point, originalDirection, interaction)
      let next = resized.bounds
      if(latest.shiftKey && originalDirection.length === 2 && interaction.bounds.width && interaction.bounds.height) {
        next = this.#constrainResize(next, resized.direction, interaction.bounds, latest.metaKey || latest.ctrlKey)
      }
      const snapped = this.#snapResize(next, resized.direction, originalDirection, interaction)
      const stable = this.#stabilizeRotatedResize(snapped.bounds, originalDirection, interaction, snapped.reflection)
      setShapeBounds(shape, stable, interaction.bounds, interaction.points, snapped.reflection, interaction.items[0].preset, interaction.items[0].imageTransform)
      setRotation(shape, interaction.rotation)
      return snapped.guides
    }
    return {}
  }

  /** Normalizes the dragged and fixed coordinates into positive bounds and
   * reports which visual handle direction owns the moving edges after any
   * horizontal or vertical crossing. */
  #resizeBounds(point: Point, direction: string, interaction: Interaction) {
    const initial = interaction.bounds
    const next = {...initial}
    const fromCenter = interaction.latest.metaKey || interaction.latest.ctrlKey
    const center = {x: initial.x + initial.width / 2, y: initial.y + initial.height / 2}
    let horizontal = ""
    let vertical = ""
    if(direction.includes("w") || direction.includes("e")) {
      const fixed = fromCenter ? center.x : direction.includes("w") ? initial.x + initial.width : initial.x
      const delta = point.x - fixed
      horizontal = delta < 0 ? "w" : delta > 0 ? "e" : direction.includes("w") ? "w" : "e"
      next.width = Math.max(1, Math.abs(delta) * (fromCenter ? 2 : 1))
      next.x = fromCenter ? center.x - next.width / 2 : horizontal === "w" ? fixed - next.width : fixed
    }
    if(direction.includes("n") || direction.includes("s")) {
      const fixed = fromCenter ? center.y : direction.includes("n") ? initial.y + initial.height : initial.y
      const delta = point.y - fixed
      vertical = delta < 0 ? "n" : delta > 0 ? "s" : direction.includes("n") ? "n" : "s"
      next.height = Math.max(1, Math.abs(delta) * (fromCenter ? 2 : 1))
      next.y = fromCenter ? center.y - next.height / 2 : vertical === "n" ? fixed - next.height : fixed
    }
    return {bounds: next, direction: `${vertical}${horizontal}`, reflection: {
      horizontal: !!horizontal && horizontal !== (direction.includes("w") ? "w" : "e"),
      vertical: !!vertical && vertical !== (direction.includes("n") ? "n" : "s"),
    }}
  }

  /** Keeps the opposite resize handle fixed when the shape's rotation center
   * moves with its resized bounds. This is the SVG equivalent of deriving a
   * rotated scale box from the fixed and dragged handles. */
  #stabilizeRotatedResize(next: Bounds, direction: string, interaction: Interaction, reflection: Reflection) {
    const fromCenter = interaction.latest.metaKey || interaction.latest.ctrlKey
    if(!interaction.rotation) return next
    const initial = interaction.bounds
    const boundsCenter = {
      x: initial.x + initial.width / 2,
      y: initial.y + initial.height / 2,
    }
    const initialCenter = shapeCenter(interaction.items[0].source)
    const nextCenter = {
      x: next.x + (initial.width ? (reflection.horizontal ? 1 - (initialCenter.x - initial.x) / initial.width : (initialCenter.x - initial.x) / initial.width) * next.width : initialCenter.x - initial.x),
      y: next.y + (initial.height ? (reflection.vertical ? 1 - (initialCenter.y - initial.y) / initial.height : (initialCenter.y - initial.y) / initial.height) * next.height : initialCenter.y - initial.y),
    }
    const anchor = {
      x: fromCenter ? boundsCenter.x : direction.includes("w") ? initial.x + initial.width
        : direction.includes("e") ? initial.x
          : boundsCenter.x,
      y: fromCenter ? boundsCenter.y : direction.includes("n") ? initial.y + initial.height
        : direction.includes("s") ? initial.y
          : boundsCenter.y,
    }
    const fixed = rotateAround(anchor, initialCenter, interaction.rotation)
    const displaced = rotateAround(anchor, nextCenter, interaction.rotation)
    return {
      ...next,
      x: next.x + fixed.x - displaced.x,
      y: next.y + fixed.y - displaced.y,
    }
  }

  #constrainResize(next: Bounds, direction: string, initial: Bounds, fromCenter = false) {
    const widthScale = next.width / initial.width
    const heightScale = next.height / initial.height
    const scale = Math.max(1 / initial.width, 1 / initial.height,
      Math.abs(widthScale - 1) >= Math.abs(heightScale - 1) ? widthScale : heightScale)
    // The normalized bounds already know the fixed corner after a crossing.
    const anchor = {
      x: fromCenter ? initial.x + initial.width / 2 : next.x + (direction.includes("w") ? next.width : 0),
      y: fromCenter ? initial.y + initial.height / 2 : next.y + (direction.includes("n") ? next.height : 0),
    }
    const width = initial.width * scale, height = initial.height * scale
    return {x: anchor.x - width * (fromCenter ? .5 : direction.includes("w") ? 1 : 0),
      y: anchor.y - height * (fromCenter ? .5 : direction.includes("n") ? 1 : 0), width, height}
  }

  #snapMove(bounds: Bounds, interaction: Interaction) {
    if(!this.#options.snap || interaction.latest.altKey) return {bounds, guides: {}}
    const threshold = this.#snapThreshold(interaction.matrix)
    const x = closestAlignment([bounds.x, bounds.x + bounds.width / 2, bounds.x + bounds.width], interaction.candidates.x, threshold.x)
      ?? this.#gridSnap(bounds.x, threshold.x, "x")
    const y = closestAlignment([bounds.y, bounds.y + bounds.height / 2, bounds.y + bounds.height], interaction.candidates.y, threshold.y)
      ?? this.#gridSnap(bounds.y, threshold.y, "y")
    return {
      bounds: {...bounds, x: bounds.x + (x?.delta ?? 0), y: bounds.y + (y?.delta ?? 0)},
      guides: {x: x?.target, y: y?.target},
    }
  }

  #snapResize(bounds: Bounds, direction: string, originalDirection: string, interaction: Interaction) {
    const reflection = {horizontal: /[we]/.test(direction) && direction.includes("w") !== originalDirection.includes("w"),
      vertical: /[ns]/.test(direction) && direction.includes("n") !== originalDirection.includes("n")}
    if(!this.#options.snap || interaction.latest.altKey) return {bounds, direction, reflection, guides: {}}
    if(interaction.latest.shiftKey && originalDirection.length === 2 && interaction.bounds.width && interaction.bounds.height) {
      return {...this.#snapConstrainedResize(bounds, direction, interaction), direction, reflection}
    }
    const threshold = this.#snapThreshold(interaction.matrix)
    const moving = {
      x: direction.includes("w") ? bounds.x : bounds.x + bounds.width,
      y: direction.includes("n") ? bounds.y : bounds.y + bounds.height,
    }
    let x: {delta: number, target: SnapTarget} | null = null
    let y: {delta: number, target: SnapTarget} | null = null
    if(direction.includes("w") || direction.includes("e")) {
      x = closestAlignment([moving.x], interaction.candidates.x, threshold.x) ?? this.#gridSnap(moving.x, threshold.x, "x")
      moving.x += x?.delta ?? 0
    }
    if(direction.includes("n") || direction.includes("s")) {
      y = closestAlignment([moving.y], interaction.candidates.y, threshold.y) ?? this.#gridSnap(moving.y, threshold.y, "y")
      moving.y += y?.delta ?? 0
    }
    const resized = this.#resizeBounds(moving, originalDirection, interaction)
    return {...resized, guides: {x: x?.target, y: y?.target}}
  }

  /** Intersect the moving corner's single-scale trajectory with snap lines in
   * graphic coordinates, scoring the coupled movement in screen pixels. */
  #snapConstrainedResize(bounds: Bounds, direction: string, interaction: Interaction): {bounds: Bounds, guides: ActiveGuides} {
    const initial = interaction.bounds
    const fromCenter = interaction.latest.metaKey || interaction.latest.ctrlKey
    const west = direction.includes("w"), north = direction.includes("n")
    const anchor = {
      x: bounds.x + bounds.width * (fromCenter ? .5 : west ? 1 : 0),
      y: bounds.y + bounds.height * (fromCenter ? .5 : north ? 1 : 0),
    }
    const step = {x: initial.width * (west ? -1 : 1) / (fromCenter ? 2 : 1),
      y: initial.height * (north ? -1 : 1) / (fromCenter ? 2 : 1)}
    const center = interaction.rotation ? shapeCenter(interaction.items[0].source) : anchor
    const origin = rotateAround(anchor, center, interaction.rotation)
    const vector = rotateAround(step, {x: 0, y: 0}, interaction.rotation)
    const scale = bounds.width / initial.width
    const moving = {x: origin.x + vector.x * scale, y: origin.y + vector.y * scale}
    const matrix = interaction.matrix
    const screenStep = Math.hypot(matrix.a * vector.x + matrix.c * vector.y, matrix.b * vector.x + matrix.d * vector.y)
    const minimum = Math.max(1 / initial.width, 1 / initial.height)
    const threshold = this.#snapThreshold(matrix)
    let best: {scale: number, distance: number, target: SnapTarget} | null = null
    for(const axis of ["x", "y"] as const) {
      if(Math.abs(vector[axis]) < .000001) continue
      const grid = this.#gridSnap(moving[axis], threshold[axis], axis)
      const targets = grid ? [...interaction.candidates[axis], grid.target] : interaction.candidates[axis]
      for(const target of targets) {
        const nextScale = scale + (target.value - moving[axis]) / vector[axis]
        const distance = Math.abs(nextScale - scale) * screenStep
        if(nextScale < minimum || distance > 6) continue
        const tie = best && Math.abs(distance - best.distance) < .000001
        if(!best || distance < best.distance - .000001 || tie && target.kind === "object" && best.target.kind !== "object") {
          best = {scale: nextScale, distance, target}
        }
      }
    }
    if(!best) return {bounds, guides: {}}
    const width = initial.width * best.scale, height = initial.height * best.scale
    const guides: ActiveGuides = {}
    // Only advertise alignments actually satisfied by the chosen single scale.
    for(const axis of ["x", "y"] as const) {
      const value = origin[axis] + vector[axis] * best.scale
      guides[axis] = (closestAlignment([value], interaction.candidates[axis], .000001)
        ?? this.#gridSnap(value, .000001, axis))?.target
    }
    return {bounds: {x: anchor.x - width * (fromCenter ? .5 : west ? 1 : 0),
      y: anchor.y - height * (fromCenter ? .5 : north ? 1 : 0), width, height}, guides}
  }

  #snapPoint(point: Point, interaction: Pick<Interaction, "latest" | "matrix" | "candidates">, forceGrid = false) {
    if(this.#standaloneShape() || !this.#options.snap || interaction.latest.altKey) return {point, guides: {}}
    const threshold = this.#snapThreshold(interaction.matrix)
    const x = forceGrid ? this.#gridSnap(point.x, Infinity, "x")
      : closestAlignment([point.x], interaction.candidates.x, threshold.x) ?? this.#gridSnap(point.x, threshold.x, "x")
    const y = forceGrid ? this.#gridSnap(point.y, Infinity, "y")
      : closestAlignment([point.y], interaction.candidates.y, threshold.y) ?? this.#gridSnap(point.y, threshold.y, "y")
    return {
      point: {x: point.x + (x?.delta ?? 0), y: point.y + (y?.delta ?? 0)},
      guides: {x: x?.target, y: y?.target},
    }
  }

  #snapRotation(angle: number, pointer: PointerSnapshot) {
    const step = pointer.shiftKey ? 15 : this.#options.snap && !pointer.altKey ? 5 : 0
    return step ? Math.round(angle / step) * step : angle
  }

  #gridSnap(value: number, threshold: number, axis: "x" | "y") {
    const graphic = this.#activeGraphic()
    if(!graphic) return null
    // The background's 24px tiles live in the CSS viewport, independently
    // of the viewBox and native pan/zoom. Map its origin back to SVG units.
    const style = getComputedStyle(graphic), rect = graphic.getBoundingClientRect()
    const box = graphicViewBox(graphic)
    const width = graphic.clientWidth || rect.width || (style.width.endsWith("px") ? parseFloat(style.width) : box.width)
    const height = graphic.clientHeight || rect.height || (style.height.endsWith("px") ? parseFloat(style.height) : box.height)
    const screen = this.#screenMatrix(graphic), viewport = this.#viewportMatrix(graphic, width, height)
    const css = this.#cssViewportMatrix(graphic, viewport, width, height)
    const origin = applyInverseMatrix(css, {x: screen.e, y: screen.f})
    const scale = (axis === "x" ? viewport.a : viewport.d) * this.#viewport(graphic).scale
    const offset = origin[axis]
    if(!Number.isFinite(scale) || !Number.isFinite(offset) || !scale) return null
    const target = (Math.round((value * scale + offset) / 24) * 24 - offset) / scale
    const delta = target - value
    return Math.abs(delta) <= threshold ? {delta, target: {value: target, kind: "grid"} as SnapTarget} : null
  }

  #snapThreshold(matrix: Matrix) {
    const xScale = Math.max(0.0001, Math.hypot(matrix.a, matrix.b))
    const yScale = Math.max(0.0001, Math.hypot(matrix.c, matrix.d))
    return {x: 6 / xScale, y: 6 / yScale}
  }

  #snapCandidates(graphic: SVGSVGElement, selected: Set<Element>): SnapCandidates {
    const viewBox = graphicViewBox(graphic)
    const candidates: SnapCandidates = {
      x: [viewBox.x, viewBox.x + viewBox.width / 2, viewBox.x + viewBox.width].map(value => ({value, kind: "canvas"})),
      y: [viewBox.y, viewBox.y + viewBox.height / 2, viewBox.y + viewBox.height].map(value => ({value, kind: "canvas"})),
    }
    graphicShapeRoots(graphic).forEach(shape => {
      if(selected.has(shape) || !graphicShapeType(shape)) return
      const bounds = visualBounds(shape)
      candidates.x.unshift(
        {value: bounds.x, kind: "object"},
        {value: bounds.x + bounds.width / 2, kind: "object"},
        {value: bounds.x + bounds.width, kind: "object"},
      )
      candidates.y.unshift(
        {value: bounds.y, kind: "object"},
        {value: bounds.y + bounds.height / 2, kind: "object"},
        {value: bounds.y + bounds.height, kind: "object"},
      )
    })
    return candidates
  }

  #nearestPort(graphic: SVGSVGElement, client: Point, excluded: Set<Element>, bypass = false) {
    if(bypass || !this.#options.snap) return null
    const matrix = this.#screenMatrix(graphic)
    let nearest: (PortTarget & {distance: number}) | null = null
    graphicShapeRoots(graphic).forEach(shape => {
      const type = graphicShapeType(shape)
      if(excluded.has(shape) || !type || type === "line" || type === "connector" || type === "freehand" || type === "polyline" || type === "bezier") return
      const ports = shapePorts(shape)
      ;(["n", "e", "s", "w"] as const).forEach(port => {
        const point = ports[port]
        const portClient = applyMatrix(matrix, point)
        const distance = Math.hypot(portClient.x - client.x, portClient.y - client.y)
        if(distance <= 18 && (!nearest || distance < nearest.distance)) {
          nearest = {shape, port, point, client: portClient, distance}
        }
      })
    })
    if(!nearest) return null
    const match = nearest as PortTarget & {distance: number}
    return {shape: match.shape, port: match.port, point: match.point, client: match.client}
  }

  #captureAttachedConnectors(graphic: SVGSVGElement | null, shapes: SVGGraphicsElement[]) {
    if(!graphic || !shapes.length) return []
    const selected = new Set(shapes)
    const attachable = shapes.filter(shape => {
      const type = graphicShapeType(shape)
      return type && type !== "line" && type !== "connector" && type !== "freehand" && type !== "polyline" && type !== "bezier" && graphic.contains(shape)
    })
    if(!attachable.length) return []
    const result: AttachedConnector[] = []
    graphicShapeRoots(graphic).filter(shape => graphicShapeType(shape) === "connector").forEach(source => {
      if(selected.has(source)) return
      const points = shapePoints(source)
      if(points.length < 2) return
      const matrix = connectorMatrix(source)
      const bindings: ConnectorBinding[] = []
      ;(["start", "end"] as const).forEach(endpoint => {
        const endpointPoint = applyMatrix(matrix, endpoint === "start" ? points[0] : points.at(-1)!)
        let best: (ConnectorBinding & {distance: number}) | null = null
        attachable.forEach(shape => {
          const ports = shapePorts(shape)
          ;(["n", "e", "s", "w"] as const).forEach(port => {
            const point = ports[port]
            const distance = Math.hypot(point.x - endpointPoint.x, point.y - endpointPoint.y)
            if(distance <= 0.25 && (!best || distance < best.distance)) best = {shape, endpoint, port, distance}
          })
        })
        if(best) {
          const match = best as ConnectorBinding & {distance: number}
          bindings.push({shape: match.shape, endpoint: match.endpoint, port: match.port})
        }
      })
      if(bindings.length) result.push({
        source,
        signature: this.#geometrySignature(source),
        points,
        bindings,
      })
    })
    return result
  }

  #applyAttachedConnectors(items: AttachedConnector[], replacements = new Map<Element, Element>()) {
    items.forEach(item => {
      const connector = replacements.get(item.source) ?? item.source
      if(!connector.isConnected && connector === item.source) return
      let start = item.points[0]
      let end = item.points.at(-1)!
      const matrix = connectorMatrix(item.source)
      item.bindings.forEach(binding => {
        const shape = replacements.get(binding.shape) ?? binding.shape
        const point = applyInverseMatrix(matrix, shapePorts(shape)[binding.port])
        if(binding.endpoint === "start") start = point
        else end = point
      })
      setConnectorEndpoints(connector, start, end, item.points)
    })
  }

  #pointerSnapshot(graphic: SVGSVGElement, event: PointerEvent, offset?: Point): PointerSnapshot {
    const client = {x: event.clientX - (offset?.x ?? 0), y: event.clientY - (offset?.y ?? 0)}
    return {
      client,
      point: this.#clientPoint(graphic, client.x, client.y),
      altKey: event.altKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
    }
  }

  #geometrySignature(shape: Element) {
    const geometry = shapeGeometry(shape)
    const attributes = ["x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "points", "d", "aria-label", "aria-roledescription", "transform"]
    return [shape, ...(geometry === shape ? [] : [geometry])].map(element => attributes
      .map(name => `${name}=${element.getAttribute(name) ?? ""}`)
      .join(";"),
    ).join("|") + arrowheads(shape).map(head => `${head.endpoint}:${head.marker.outerHTML}:${head.points.map(point => `${point.x},${point.y}`).join(" ")}`).join("|")
  }

  #viewport(graphic: SVGSVGElement): GraphicViewport {
    const stored = this.#viewportState.get(graphic)
    if(stored) return {...stored}
    let scale = 1
    let x = 0
    let y = 0
    try {
      if(Number.isFinite(graphic.currentScale) && graphic.currentScale > 0) scale = graphic.currentScale
      const translate = graphic.currentTranslate as unknown as {x: number, y: number}
      if(translate && Number.isFinite(translate.x) && Number.isFinite(translate.y)) {
        x = translate.x
        y = translate.y
      }
    }
    catch {
      // DOM shims and nested SVG implementations may not expose navigation.
    }
    return {scale, x, y}
  }

  #setViewport(graphic: SVGSVGElement, viewport: GraphicViewport) {
    const scale = Math.min(4, Math.max(0.25, viewport.scale))
    const x = Number.isFinite(viewport.x) ? viewport.x : 0
    const y = Number.isFinite(viewport.y) ? viewport.y : 0
    const next = {
      scale: Math.abs(scale - 1) < 0.0001 ? 1 : scale,
      x: Math.abs(x) < 0.01 ? 0 : x,
      y: Math.abs(y) < 0.01 ? 0 : y,
    }
    try {
      graphic.currentScale = next.scale
      const translate = graphic.currentTranslate as unknown as {x: number, y: number}
      if(translate) {
        translate.x = next.x
        translate.y = next.y
      }
    }
    catch {
      // The fallback state still makes navigation deterministic in DOM shims.
    }
    const changed = next.scale !== 1 || next.x !== 0 || next.y !== 0
    if(changed) {
      this.#viewportState.set(graphic, next)
      this.#navigatedGraphics.add(graphic)
      setPresentationState(graphic, "graphic-viewport-active")
    }
    else {
      this.#viewportState.delete(graphic)
      this.#navigatedGraphics.delete(graphic)
      clearPresentationState(graphic, "graphic-viewport-active")
    }
  }

  #zoomAt(graphic: SVGSVGElement, scale: number, focal?: Point) {
    const current = this.#viewport(graphic)
    const nextScale = Math.min(4, Math.max(0.25, scale))
    if(Math.abs(nextScale - current.scale) < 0.0001) return
    const rect = graphic.getBoundingClientRect()
    const anchor = focal ?? {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2}
    const basePoint = applyInverseMatrix(this.#baseScreenMatrix(graphic), anchor)
    const userPoint = this.#clientPoint(graphic, anchor.x, anchor.y)
    this.#setViewport(graphic, {
      scale: nextScale,
      x: basePoint.x - nextScale * userPoint.x,
      y: basePoint.y - nextScale * userPoint.y,
    })
  }

  #navigate(operation: GraphicViewportOperation, zoom?: number) {
    const graphic = this.#capturedGraphic()
    if(!graphic) return
    const current = this.#viewport(graphic)
    if(operation === "zoom-in") this.#zoomAt(graphic, current.scale * 1.2)
    else if(operation === "zoom-out") this.#zoomAt(graphic, current.scale / 1.2)
    else if(operation === "set-zoom") this.#zoomAt(graphic, (zoom ?? 100) / 100)
    else if(operation === "fit-content") this.#fitContent(graphic)
    else this.#setViewport(graphic, {scale: 1, x: 0, y: 0})
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #fitContent(graphic: SVGSVGElement) {
    const shapes = graphicShapeRoots(graphic).filter(shape => shape.getAttribute("visibility") !== "hidden")
    const rect = graphic.getBoundingClientRect()
    if(!shapes.length || !rect.width || !rect.height) {
      this.#setViewport(graphic, {scale: 1, x: 0, y: 0})
      return
    }
    const matrix = this.#baseScreenMatrix(graphic)
    const authoredContent = unionBounds(shapes.map(shape => visualBounds(shape)))
    const screenContent = unionBounds(shapes.map(shape => {
      const bounds = visualBounds(shape)
      return boundsForPoints([
        {x: bounds.x, y: bounds.y},
        {x: bounds.x + bounds.width, y: bounds.y},
        {x: bounds.x + bounds.width, y: bounds.y + bounds.height},
        {x: bounds.x, y: bounds.y + bounds.height},
      ].map(point => applyMatrix(matrix, point)))
    }))
    const padding = 24
    const availableWidth = Math.max(1, rect.width - padding * 2)
    const availableHeight = Math.max(1, rect.height - padding * 2)
    const scale = Math.min(4, Math.max(0.25, Math.min(
      availableWidth / Math.max(1, screenContent.width),
      availableHeight / Math.max(1, screenContent.height),
    )))
    const viewportCenter = applyInverseMatrix(matrix, {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    })
    const contentCenter = {
      x: authoredContent.x + authoredContent.width / 2,
      y: authoredContent.y + authoredContent.height / 2,
    }
    this.#setViewport(graphic, {
      scale,
      x: viewportCenter.x - scale * contentCenter.x,
      y: viewportCenter.y - scale * contentCenter.y,
    })
  }

  #baseScreenMatrix(graphic: SVGSVGElement) {
    const matrix = this.#screenMatrix(graphic)
    const viewport = this.#viewport(graphic)
    const a = matrix.a / viewport.scale
    const b = matrix.b / viewport.scale
    const c = matrix.c / viewport.scale
    const d = matrix.d / viewport.scale
    return {
      a, b, c, d,
      e: matrix.e - a * viewport.x - c * viewport.y,
      f: matrix.f - b * viewport.x - d * viewport.y,
    }
  }

  #resetViewports() {
    ;[...this.#navigatedGraphics].forEach(graphic => {
      this.#setViewport(graphic, {scale: 1, x: 0, y: 0})
    })
    this.#navigatedGraphics.clear()
    this.#viewportState = new WeakMap()
    this.#spaceDown = false
    clearPresentationState(document.body, "graphic-pan-ready")
    clearPresentationState(document.body, "graphic-panning")
  }

  #screenMatrix(graphic: SVGSVGElement): Matrix {
    try {
      const matrix = graphic.getScreenCTM?.()
      if(matrix && [matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f].every(Number.isFinite)) {
        return {a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, e: matrix.e, f: matrix.f}
      }
    }
    catch {
      // Detached/test SVGs may not expose a usable screen transform.
    }
    const rect = graphic.getBoundingClientRect()
    const viewBox = graphicViewBox(graphic)
    const viewport = this.#viewport(graphic)
    const applyViewport = (matrix: Matrix): Matrix => ({
      a: matrix.a * viewport.scale,
      b: matrix.b * viewport.scale,
      c: matrix.c * viewport.scale,
      d: matrix.d * viewport.scale,
      e: matrix.a * viewport.x + matrix.c * viewport.y + matrix.e,
      f: matrix.b * viewport.x + matrix.d * viewport.y + matrix.f,
    })
    if(!rect.width || !rect.height) return applyViewport({
      a: 1, b: 0, c: 0, d: 1, e: rect.left - viewBox.x, f: rect.top - viewBox.y,
    })
    const scale = Math.min(rect.width / viewBox.width, rect.height / viewBox.height)
    const offsetX = (rect.width - viewBox.width * scale) / 2
    const offsetY = (rect.height - viewBox.height * scale) / 2
    return applyViewport({
      a: scale, b: 0, c: 0, d: scale,
      e: rect.left + offsetX - viewBox.x * scale,
      f: rect.top + offsetY - viewBox.y * scale,
    })
  }

  #moveShape(shape: Element, dx: number, dy: number, interaction?: Interaction) {
    const bounds = interaction?.bounds ?? shapeBounds(shape)
    const points = interaction?.points ?? shapePoints(shape)
    setShapeBounds(shape, {...bounds, x: bounds.x + dx, y: bounds.y + dy}, bounds, points)
    setRotation(shape, interaction?.rotation ?? rotationOf(shape))
  }

  #arrange(operation: GraphicArrangeOperation) {
    const shapes = this.selectedShapes
    const parent = shapes[0]?.parentElement
    if(!parent || shapes.some(shape => shape.parentElement !== parent)) return
    const align = operation.startsWith("align-")
    const distribute = operation.startsWith("distribute-")
    if((align && shapes.length < 2) || (distribute && shapes.length < 3) || !shapes.length) return

    const attached = this.#captureAttachedConnectors(this.#capturedGraphic(), shapes)
    this.editor.doc.stopCapturing()
    if(align) {
      const frame = unionBounds(shapes.map(shape => visualBounds(shape)))
      shapes.forEach(shape => {
        const bounds = visualBounds(shape)
        const dx = operation === "align-left" ? frame.x - bounds.x
          : operation === "align-center" ? frame.x + frame.width / 2 - (bounds.x + bounds.width / 2)
            : operation === "align-right" ? frame.x + frame.width - (bounds.x + bounds.width)
              : 0
        const dy = operation === "align-top" ? frame.y - bounds.y
          : operation === "align-middle" ? frame.y + frame.height / 2 - (bounds.y + bounds.height / 2)
            : operation === "align-bottom" ? frame.y + frame.height - (bounds.y + bounds.height)
              : 0
        this.#moveShape(shape, dx, dy)
      })
    }
    else if(distribute) {
      const horizontal = operation === "distribute-horizontal"
      const sorted = [...shapes].sort((left, right) => {
        const a = visualBounds(left)
        const b = visualBounds(right)
        return horizontal ? a.x - b.x : a.y - b.y
      })
      const bounds = sorted.map(shape => visualBounds(shape))
      const first = bounds[0]
      const last = bounds.at(-1)!
      const start = horizontal ? first.x : first.y
      const end = horizontal ? last.x + last.width : last.y + last.height
      const occupied = bounds.reduce((sum, current) => sum + (horizontal ? current.width : current.height), 0)
      const gap = (end - start - occupied) / (sorted.length - 1)
      let cursor = start
      sorted.forEach((shape, index) => {
        const current = bounds[index]
        if(index > 0 && index < sorted.length - 1) {
          this.#moveShape(shape, horizontal ? cursor - current.x : 0, horizontal ? 0 : cursor - current.y)
        }
        cursor += (horizontal ? current.width : current.height) + gap
      })
    }
    else {
      const selected = new Set(shapes)
      const ordered = Array.from(parent.children).filter((element): element is SVGGraphicsElement => selected.has(element as SVGGraphicsElement))
      if(operation === "bring-front") parent.append(...ordered)
      else if(operation === "send-back") parent.prepend(...ordered)
      else if(operation === "bring-forward") [...ordered].reverse().forEach(shape => {
        let next = shape.nextElementSibling
        while(next && selected.has(next as SVGGraphicsElement)) next = next.nextElementSibling
        if(next) parent.insertBefore(next, shape)
      })
      else if(operation === "send-backward") ordered.forEach(shape => {
        let previous = shape.previousElementSibling
        while(previous && selected.has(previous as SVGGraphicsElement)) previous = previous.previousElementSibling
        if(previous) parent.insertBefore(shape, previous)
      })
    }
    this.#applyAttachedConnectors(attached)
    this.editor.doc.stopCapturing()
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #manageLayer(operation: GraphicLayerOperation, index: number) {
    const graphic = this.#capturedGraphic()
    const shape = graphic ? graphicShapeRoots(graphic)[index] : null
    if(!graphic || !shape) return
    if(operation === "select") {
      if(this.#isLocked(shape) || shape.getAttribute("visibility") === "hidden") return
      this.#cancelStroke()
      this.#setDrawGraphic(null)
      this.#selectShape(shape)
    }
    else if(operation === "toggle-lock") {
      if(this.#isLocked(shape)) {
        clearPresentationState(shape, "graphic-shape-locked")
        this.#lockedShapes.delete(shape)
      }
      else {
        setPresentationState(shape, "graphic-shape-locked")
        this.#lockedShapes.add(shape)
        if(this.#selectedShapes.has(shape)) {
          const remaining = this.selectedShapes.filter(selected => selected !== shape)
          this.#setShapeSelection(remaining)
        }
      }
    }
    else if(operation === "toggle-visibility") {
      this.editor.doc.stopCapturing()
      if(shape.getAttribute("visibility") === "hidden") shape.removeAttribute("visibility")
      else shape.setAttribute("visibility", "hidden")
      this.editor.doc.stopCapturing()
      if(shape.getAttribute("visibility") === "hidden" && this.#selectedShapes.has(shape)) {
        const remaining = this.selectedShapes.filter(selected => selected !== shape)
        this.#setShapeSelection(remaining)
      }
    }
    else {
      const parent = shape.parentElement
      if(!parent) return
      const siblings = graphicShapeRoots(graphic).filter(candidate => candidate.parentElement === parent)
      const current = siblings.indexOf(shape)
      if(current < 0) return
      const previous = siblings[current - 1]
      const next = siblings[current + 1]
      const first = siblings[0]
      const last = siblings.at(-1)
      this.editor.doc.stopCapturing()
      if(operation === "move-up" && next) parent.insertBefore(shape, next.nextSibling)
      else if(operation === "move-down" && previous) parent.insertBefore(shape, previous)
      else if(operation === "bring-front" && last && last !== shape) parent.insertBefore(shape, last.nextSibling)
      else if(operation === "send-back" && first && first !== shape) parent.insertBefore(shape, first)
      this.editor.doc.stopCapturing()
    }
    this.#refresh()
    this.editor.postSelectionPath()
  }

  #clientPoint(graphic: SVGSVGElement, x: number, y: number) {
    try {
      const matrix = graphic.getScreenCTM?.()?.inverse()
      if(matrix && typeof DOMPoint === "function") {
        const point = new DOMPoint(x, y).matrixTransform(matrix)
        if(Number.isFinite(point.x) && Number.isFinite(point.y)) return {x: point.x, y: point.y}
      }
    }
    catch {
      // Detached/test SVGs may not expose an invertible screen transform.
    }
    const matrix = this.#screenMatrix(graphic)
    const determinant = matrix.a * matrix.d - matrix.b * matrix.c
    if(Math.abs(determinant) > 0.000001) {
      return {
        x: (matrix.d * (x - matrix.e) - matrix.c * (y - matrix.f)) / determinant,
        y: (-matrix.b * (x - matrix.e) + matrix.a * (y - matrix.f)) / determinant,
      }
    }
    return {
      x,
      y,
    }
  }

  #selectShape(shape: SVGGraphicsElement) {
    if(this.#isLocked(shape) || shape.getAttribute("visibility") === "hidden") return
    this.#setShapeSelection([shape], shape)
  }

  #toggleShapeSelection(shape: SVGGraphicsElement) {
    if(this.#isLocked(shape) || shape.getAttribute("visibility") === "hidden") return
    const current = this.selectedShapes
    if(this.#selectedShapes.has(shape)) {
      clearPresentationState(shape, "graphic-shape-selected")
      this.#selectedShapes.delete(shape)
      if(this.#primaryShape === shape) this.#primaryShape = this.selectedShapes.at(-1) ?? null
      return
    }
    if(current.length && current.some(selected => selected.parentElement !== shape.parentElement)) {
      this.#selectShape(shape)
      return
    }
    this.#selectedShapes.add(shape)
    this.#primaryShape = shape
    setPresentationState(shape, "graphic-shape-selected")
  }

  #setShapeSelection(shapes: SVGGraphicsElement[], primary = shapes.at(-1) ?? null) {
    const next = new Set(shapes.filter(shape => shape.isConnected
      && !this.#isLocked(shape)
      && shape.getAttribute("visibility") !== "hidden"))
    this.#selectedShapes.forEach(shape => {
      if(!next.has(shape)) clearPresentationState(shape, "graphic-shape-selected")
    })
    next.forEach(shape => setPresentationState(shape, "graphic-shape-selected"))
    if(this.#activePathPoint && !next.has(this.#activePathPoint.shape)) this.#activePathPoint = null
    this.#selectedShapes = next
    this.#primaryShape = primary && next.has(primary) ? primary : next.values().next().value ?? null
  }

  #clearShapeSelection() {
    this.#activePathPoint = null
    this.#closeLabelEditor(false, false)
    if(this.#connector) {
      this.#cleanupConnector(this.#connector)
      this.#connector = null
    }
    if(this.#interaction) {
      if(this.#frame !== null) cancelAnimationFrame(this.#frame)
      this.#frame = null
      this.#cleanupInteraction(this.#interaction)
      this.#interaction = null
    }
    presentationStateElements(document, "graphic-shape-selected").forEach(element => {
      clearPresentationState(element, "graphic-shape-selected")
    })
    this.#selectedShapes.clear()
    this.#primaryShape = null
    if(this.#overlay) this.#overlay.hidden = true
  }

  #isLocked(shape: Element) {
    return hasPresentationState(shape, "graphic-shape-locked")
  }

  #pruneLocks() {
    this.#lockedShapes.forEach(shape => {
      if(!shape.isConnected) {
        clearPresentationState(shape, "graphic-shape-locked")
        this.#lockedShapes.delete(shape)
      }
    })
  }

  #clearLocks() {
    this.#lockedShapes.forEach(shape => clearPresentationState(shape, "graphic-shape-locked"))
    presentationStateElements(document, "graphic-shape-locked").forEach(shape => {
      clearPresentationState(shape, "graphic-shape-locked")
    })
    this.#lockedShapes.clear()
  }

  #scheduleRefresh = () => {
    if(this.#refreshQueued) return
    this.#refreshQueued = true
    requestAnimationFrame(() => {
      this.#refreshQueued = false
      this.#refresh()
    })
  }

  #refresh() {
    if(!this.isEnabled) return
    this.#updateShapePreview()
    if(this.#drawGraphic && (this.#capturedGraphic() !== this.#drawGraphic || !this.#canEditGraphic(this.#drawGraphic))) {
      this.#cancelStroke()
      this.#setDrawGraphic(null)
    }
    if(this.#path) this.#renderPath()
    if(this.#stroke) this.#positionPreviewRoot(this.#stroke.previewRoot, this.#stroke.graphic)
    this.editor.features.media.refreshPlaceholder()
    if(!this.#activeGraphic()) this.#clearShapeSelection()
    const contentGraphic=this.#activeGraphic()
    if(contentGraphic) graphicShapeRoots(contentGraphic).forEach(shape => this.#layoutShapeText(shape))
    this.#syncCanvasPresentation()
    this.#positionLabelEditor()
    if(this.#connector?.active) this.#updateConnectorPreview(this.#connector)
    const interaction = this.#interaction
    const marquee = this.#marquee
    const graphic = this.#activeGraphic()
    const shapes = interaction?.active
      ? interaction.items.flatMap(item => item.preview ? [item.preview] : [])
      : this.selectedShapes
    if(!shapes.length || this.#path || this.#drawGraphic && this.#drawMode === "draw") {
      if(marquee?.active) this.#setMarquee(boundsForPoints([marquee.start, marquee.latest]), marquee.graphic)
      else if(this.#overlay) this.#overlay.hidden = true
      return
    }
    const overlay = this.#overlay ?? this.#createOverlay()
    const owner = graphic ?? graphicContainerForNode(this.#primaryShape)
    if(!owner) {
      overlay.hidden = true
      return
    }
    overlay.hidden = false
    if(interaction?.active) {
      interaction.matrix = this.#screenMatrix(owner)
      if(interaction.previewRoot) this.#positionPreviewRoot(interaction.previewRoot, owner, interaction.matrix)
    }
    this.#updateOverlaySelection(shapes, owner, interaction?.active ? interaction.matrix : this.#screenMatrix(owner), interaction ?? undefined)
    if(marquee?.active) this.#setMarquee(boundsForPoints([marquee.start, marquee.latest]), marquee.graphic)
  }

  #createOverlay() {
    const overlay = document.createElement("div")
    overlay.classList.add("◆", "◆editor-only", "◆graphic-overlay")
    overlay.contentEditable = "false"
    overlay.setAttribute("part", "graphic-overlay")
    overlay.hidden = true
    const outline = document.createElementNS(SVG_NAMESPACE, "svg")
    outline.classList.add("◆", "◆editor-only", "◆graphic-outline")
    outline.setAttribute("part", "graphic-outline")
    outline.setAttribute("aria-hidden", "true")
    const polygon = document.createElementNS(SVG_NAMESPACE, "polygon")
    polygon.classList.add("◆", "◆editor-only", "◆graphic-selection-outline")
    polygon.setAttribute("part", "graphic-selection-outline")
    polygon.setAttribute("data-graphic-handle", "move")
    const individualOutlines = document.createElementNS(SVG_NAMESPACE, "g")
    individualOutlines.classList.add("◆", "◆editor-only", "◆graphic-individual-outlines")
    individualOutlines.setAttribute("part", "graphic-individual-outlines")
    const marquee = document.createElementNS(SVG_NAMESPACE, "rect")
    marquee.classList.add("◆", "◆editor-only", "◆graphic-marquee")
    marquee.setAttribute("part", "graphic-marquee")
    marquee.setAttribute("display", "none")
    marquee.setAttribute("hidden", "")
    const portTarget = document.createElementNS(SVG_NAMESPACE, "circle")
    portTarget.classList.add("◆", "◆editor-only", "◆graphic-port-target")
    portTarget.setAttribute("part", "graphic-port-target")
    portTarget.setAttribute("r", "7")
    portTarget.setAttribute("display", "none")
    portTarget.setAttribute("hidden", "")
    const stem = document.createElementNS(SVG_NAMESPACE, "line")
    stem.classList.add("◆", "◆editor-only", "◆graphic-rotation-stem")
    stem.setAttribute("part", "graphic-rotation-stem")
    const guideX = document.createElementNS(SVG_NAMESPACE, "line")
    guideX.classList.add("◆", "◆editor-only", "◆graphic-guide")
    guideX.setAttribute("part", "graphic-guide graphic-guide-x")
    guideX.dataset.axis = "x"
    guideX.setAttribute("display", "none")
    guideX.setAttribute("hidden", "")
    const guideY = document.createElementNS(SVG_NAMESPACE, "line")
    guideY.classList.add("◆", "◆editor-only", "◆graphic-guide")
    guideY.setAttribute("part", "graphic-guide graphic-guide-y")
    guideY.dataset.axis = "y"
    guideY.setAttribute("display", "none")
    guideY.setAttribute("hidden", "")
    const ellipseGuide = document.createElementNS(SVG_NAMESPACE, "ellipse")
    ellipseGuide.classList.add("◆", "◆editor-only", "◆graphic-ellipse-guide")
    ellipseGuide.setAttribute("part", "graphic-guide graphic-ellipse-guide")
    ellipseGuide.setAttribute("cx", "0"); ellipseGuide.setAttribute("cy", "0")
    ellipseGuide.setAttribute("rx", "1"); ellipseGuide.setAttribute("ry", "1")
    ellipseGuide.setAttribute("display", "none")
    outline.append(guideX, guideY, ellipseGuide, individualOutlines, polygon, stem, marquee, portTarget)
    const handles = ["nw", "n", "ne", "e", "se", "s", "sw", "w"].map(direction => this.#createHandle(`resize-${direction}`, `Resize ${direction}`, `graphic-resize graphic-resize-${direction}`))
    overlay.append(
      outline,
      ...handles,
      this.#createHandle("rotate", "Rotate shape", "graphic-rotate"),
      Object.assign(document.createElement("div"), {className: "◆graphic-specific-handles"}),
      Object.assign(document.createElement("div"), {className: "◆graphic-ports"}),
    )
    this.editor.addAppendix(overlay)
    this.#overlay = overlay
    return overlay
  }

  #createHandle(name: string, label: string, part: string) {
    const handle = document.createElement("button")
    handle.type = "button"
    handle.classList.add("◆", "◆editor-only", "◆graphic-handle")
    handle.dataset.graphicHandle = name
    handle.setAttribute("part", `graphic-handle ${part}`)
    handle.setAttribute("aria-label", label)
    handle.title = label
    handle.tabIndex = -1
    return handle
  }

  #createPort(direction: PortDirection) {
    const names: Record<PortDirection, string> = {n: "top", e: "right", s: "bottom", w: "left"}
    const port = document.createElement("button")
    port.type = "button"
    port.classList.add("◆", "◆editor-only", "◆graphic-port")
    port.dataset.graphicPort = direction
    port.setAttribute("part", `graphic-port graphic-port-${direction}`)
    port.setAttribute("aria-label", `Connect from ${names[direction]}`)
    port.title = `Connect from ${names[direction]}`
    port.tabIndex = -1
    return port
  }

  #updateOverlaySelection(shapes: Element[], graphic: SVGSVGElement, matrix: Matrix, interaction?: Interaction) {
    const overlay = this.#overlay ?? this.#createOverlay()
    overlay.style.setProperty("left", `${fixedClientX(0)}px`, "important")
    const outline = overlay.querySelector<SVGPolygonElement>(".◆graphic-selection-outline")!
    const stem = overlay.querySelector<SVGLineElement>(".◆graphic-rotation-stem")!
    const individualOutlines = overlay.querySelector<SVGGElement>(".◆graphic-individual-outlines")!
    const multi = shapes.length > 1
    const standalone = Boolean(this.#standaloneShape())
    outline.toggleAttribute("hidden", standalone)
    if(standalone) outline.setAttribute("display", "none")
    else outline.removeAttribute("display")
    const shape = shapes[0]
    const bounds = multi
      ? interaction?.frameBounds ?? unionBounds(shapes.map(current => visualBounds(current)))
      : selectionBounds(shape)
    const rotation = multi ? interaction?.frameRotation ?? 0 : rotationOf(shape)
    const center = multi ? {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2} : shapeCenter(shape)
    const local = !multi && graphicShapeType(shape) === "connector" ? connectorMatrix(shape) : null
    const toClient = (point: Point) => applyMatrix(matrix, local ? applyMatrix(local, point) : rotateAround(point, center, rotation))
    const corners = {
      nw: toClient({x: bounds.x, y: bounds.y}),
      ne: toClient({x: bounds.x + bounds.width, y: bounds.y}),
      se: toClient({x: bounds.x + bounds.width, y: bounds.y + bounds.height}),
      sw: toClient({x: bounds.x, y: bounds.y + bounds.height}),
    }
    outline.setAttribute("points", [corners.nw, corners.ne, corners.se, corners.sw].map(point => `${cleanNumber(point.x)},${cleanNumber(point.y)}`).join(" "))
    const positions: Record<string, Point> = {
      nw: corners.nw,
      n: midpoint(corners.nw, corners.ne),
      ne: corners.ne,
      e: midpoint(corners.ne, corners.se),
      se: corners.se,
      s: midpoint(corners.se, corners.sw),
      sw: corners.sw,
      w: midpoint(corners.sw, corners.nw),
    }
    while(individualOutlines.children.length < (multi ? shapes.length : 0)) {
      const itemOutline = document.createElementNS(SVG_NAMESPACE, "polygon")
      itemOutline.classList.add("◆", "◆editor-only", "◆graphic-individual-outline")
      itemOutline.setAttribute("part", "graphic-individual-outline")
      individualOutlines.append(itemOutline)
    }
    while(individualOutlines.children.length > (multi ? shapes.length : 0)) individualOutlines.lastElementChild?.remove()
    if(multi) shapes.forEach((current, index) => {
      const itemBounds = selectionBounds(current)
      const itemCenter = shapeCenter(current)
      const itemRotation = rotationOf(current)
      const points = [
        {x: itemBounds.x, y: itemBounds.y},
        {x: itemBounds.x + itemBounds.width, y: itemBounds.y},
        {x: itemBounds.x + itemBounds.width, y: itemBounds.y + itemBounds.height},
        {x: itemBounds.x, y: itemBounds.y + itemBounds.height},
      ].map(point => applyMatrix(matrix, rotateAround(point, itemCenter, itemRotation)))
      individualOutlines.children[index].setAttribute(
        "points",
        points.map(point => `${cleanNumber(point.x)},${cleanNumber(point.y)}`).join(" "),
      )
    })
    const line = {x: corners.ne.x - corners.nw.x, y: corners.ne.y - corners.nw.y}
    const length = Math.max(0.0001, Math.hypot(line.x, line.y))
    const top = positions.n
    const rotate = {x: top.x + line.y / length * 24, y: top.y - line.x / length * 24}
    const type = multi ? null : graphicShapeType(shape)
    const endpointShape = type === "line" || type === "connector"
    const contentSized=!multi && Boolean(readGraphicPreset(shapeGeometry(shape))?.definition.contentSize && shapeText(shape))
    overlay.dataset.shape = multi ? "multiple" : type ?? ""
    overlay.querySelectorAll<HTMLButtonElement>('[data-graphic-handle^="resize-"]').forEach(handle => {
      const direction = handle.dataset.graphicHandle!.slice("resize-".length)
      handle.hidden = standalone || !multi && endpointShape || contentSized && direction !== "e" && direction !== "w"
      this.#positionHandle(handle, positions[direction])
    })
    const rotateHandle = overlay.querySelector<HTMLButtonElement>('[data-graphic-handle="rotate"]')!
    rotateHandle.hidden = standalone || !multi && endpointShape
    this.#positionHandle(rotateHandle, rotate)
    stem.toggleAttribute("hidden", standalone || !multi && endpointShape)
    if(standalone || !multi && endpointShape) stem.setAttribute("display", "none")
    else stem.removeAttribute("display")
    stem.setAttribute("x1", cleanNumber(top.x))
    stem.setAttribute("y1", cleanNumber(top.y))
    stem.setAttribute("x2", cleanNumber(rotate.x))
    stem.setAttribute("y2", cleanNumber(rotate.y))
    this.#ensureSpecificHandles(overlay, multi ? null : shape)
    const ellipseGuide = overlay.querySelector<SVGEllipseElement>(".◆graphic-ellipse-guide")!
    ellipseGuide.setAttribute("display", "none")
    if(!multi) this.#positionSpecificHandles(overlay, shape, toClient)
    this.#updatePorts(overlay, standalone || multi ? null : shape, matrix)
    overlay.hidden = false
    void graphic
  }

  #positionHandle(handle: HTMLElement, point?: Point) {
    if(!point) return
    handle.style.left = `${point.x}px`
    handle.style.top = `${point.y}px`
  }

  #ensureSpecificHandles(overlay: HTMLElement, shape: Element | null) {
    const container = overlay.querySelector<HTMLElement>(".◆graphic-specific-handles")!
    const type = graphicShapeType(shape)
    const path = shape && editableShapePath(shape)
    const joined = path && path.closed && path.points[0].x === path.points.at(-1)!.x && path.points[0].y === path.points.at(-1)!.y
    const signature = (path ? `${type}:${path.points.length}:${joined}`
      : shape && isPolygonShape(shape) ? `${type}:${parsePoints(shapeGeometry(shape)).length}:${type === "arrow" && Boolean(canonicalArrowPoints(shape))}` : type ?? "")
      + (shape ? arrowheads(shape).map(head => `:${head.endpoint}`).join("") : "")
    if(container.dataset.signature === signature) return
    container.dataset.signature = signature
    container.replaceChildren()
    if(!shape) return
    if(type === "connector") {
      container.append(
        this.#createHandle("connector-start", "Reconnect start", "graphic-affordance graphic-affordance-connector-start"),
        this.#createHandle("connector-end", "Reconnect end", "graphic-affordance graphic-affordance-connector-end"),
      )
    }
    const preset = readGraphicPreset(shapeGeometry(shape))
    if(preset && !path) {
      container.append(...graphicPresetHandles(preset).map(handle => this.#createHandle(
        handle.name, `Adjust ${handle.label.toLowerCase()}`, "graphic-affordance graphic-affordance-adjustment",
      )))
    }
    else if(type === "rectangle") {
      container.append(this.#createHandle("roundness", "Adjust corner radius", "graphic-affordance graphic-affordance-roundness"))
    }
    else if(type === "star") {
      container.append(this.#createHandle("inner-radius", "Adjust inner radius", "graphic-affordance graphic-affordance-adjustment"))
    }
    else if(type === "ellipse") {
      container.append(
        this.#createHandle("radius-x", "Adjust horizontal radius", "graphic-affordance graphic-affordance-radius-x"),
        this.#createHandle("radius-y", "Adjust vertical radius", "graphic-affordance graphic-affordance-radius-y"),
      )
    }
    else if(type === "line") {
      container.append(
        this.#createHandle("line-start", "Move line start", "graphic-affordance graphic-affordance-line-start"),
        this.#createHandle("line-end", "Move line end", "graphic-affordance graphic-affordance-line-end"),
      )
    }
    else if(path) {
      const tangents = document.createElementNS(SVG_NAMESPACE, "svg")
      tangents.setAttribute("part", "graphic-outline")
      tangents.classList.add("◆graphic-tangents")
      container.append(tangents)
      path.points.forEach((_, index) => {
        if(type === "connector" && (index === 0 || index === path.points.length - 1)
          || path.kind === "curves" && joined && index === path.points.length - 1) return
        const anchor = path.kind === "lines" || index % 3 === 0
        const part = path.kind === "lines" && path.closed ? "graphic-affordance graphic-affordance-vertex" : anchor ? "graphic-anchor" : "graphic-control-point"
        container.append(this.#createHandle(`path-point-${index}`, anchor ? `Move vertex ${path.kind === "lines" ? index + 1 : index / 3 + 1}` : `Adjust curve control ${index}`, part))
      })
    }
    else if(type === "arrow" && canonicalArrowPoints(shape)) {
      container.append(
        this.#createHandle("arrow-shaft", "Adjust shaft thickness", "graphic-affordance graphic-affordance-vertex"),
        this.#createHandle("arrow-head-start", "Adjust arrowhead start", "graphic-affordance graphic-affordance-vertex"),
        this.#createHandle("arrow-head-width", "Adjust arrowhead thickness", "graphic-affordance graphic-affordance-vertex"),
      )
    }
    else if(isPolygonShape(shape)) {
      container.append(...parsePoints(shapeGeometry(shape)).map((_, index) => this.#createHandle(
        `vertex-${index}`,
        `Move vertex ${index + 1}`,
        "graphic-affordance graphic-affordance-vertex",
      )))
    }
    arrowheads(shape).forEach(head => container.append(this.#createHandle(
      `arrowhead-${head.endpoint}`, `Adjust ${head.endpoint} arrowhead size`, "graphic-affordance graphic-affordance-arrowhead",
    )))
  }

  #positionSpecificHandles(overlay: HTMLElement, shape: Element, toClient: (point: Point) => Point) {
    const bounds = shapeBounds(shape)
    const type = graphicShapeType(shape)
    const geometry = shapeGeometry(shape)
    const position = (name: string, point: Point) => {
      const handle = overlay.querySelector<HTMLElement>(`[data-graphic-handle="${name}"]`)
      if(handle) {
        this.#handleOffsets.delete(handle)
        this.#positionHandle(handle, toClient(point))
      }
    }
    if(type === "connector") {
      const points = shapePoints(shape)
      if(points[0]) position("connector-start", points[0])
      if(points.length > 1) position("connector-end", points.at(-1)!)
    }
    const preset = readGraphicPreset(geometry)
    const path = editableShapePath(shape)
    if(preset && !path) {
      const handles = graphicPresetHandles(preset)
      handles.forEach(handle => position(handle.name, handle.point))
      if(preset.type === "chord") {
        const frame = preset.bounds
        const center = toClient({x: frame.x + frame.width / 2, y: frame.y + frame.height / 2})
        const endpoints = handles.map(handle => toClient(handle.point))
        if(Math.hypot(endpoints[1].x - endpoints[0].x, endpoints[1].y - endpoints[0].y) < 16) {
          const middle = midpoint(endpoints[0], endpoints[1])
          const length = Math.max(.0001, Math.hypot(middle.x - center.x, middle.y - center.y))
          const offset = {x: (middle.x - center.x) / length * 10, y: (middle.y - center.y) / length * 10}
          handles.forEach((handle, index) => {
            const button = overlay.querySelector<HTMLElement>(`[data-graphic-handle="${handle.name}"]`)!
            const displayed = {x: middle.x + (index ? 1 : -1) * offset.x, y: middle.y + (index ? 1 : -1) * offset.y}
            this.#positionHandle(button, displayed)
            this.#handleOffsets.set(button, {x: displayed.x - endpoints[index].x, y: displayed.y - endpoints[index].y})
          })
        }
        const interaction = this.#interaction
        if(interaction?.kind === "adjust" && interaction.items[0].source.isConnected
          && graphicShapeType(interaction.items[0].source) === "chord") {
          const x = toClient({x: frame.x + frame.width, y: frame.y + frame.height / 2})
          const y = toClient({x: frame.x + frame.width / 2, y: frame.y + frame.height})
          const guide = overlay.querySelector<SVGEllipseElement>(".◆graphic-ellipse-guide")!
          guide.setAttribute("transform", `matrix(${x.x-center.x} ${x.y-center.y} ${y.x-center.x} ${y.y-center.y} ${center.x} ${center.y})`)
          guide.removeAttribute("display")
        }
      }
    }
    else if(type === "rectangle") position("roundness", {x: bounds.x + attributeNumber(geometry, "rx"), y: bounds.y})
    else if(type === "star") position("inner-radius", parsePoints(geometry)[1])
    else if(type === "ellipse") {
      const center = shapeCenter(shape)
      position("radius-x", {x: bounds.x + bounds.width, y: center.y})
      position("radius-y", {x: center.x, y: bounds.y + bounds.height})
    }
    else if(type === "line") {
      position("line-start", {x: attributeNumber(geometry, "x1"), y: attributeNumber(geometry, "y1")})
      position("line-end", {x: attributeNumber(geometry, "x2"), y: attributeNumber(geometry, "y2")})
    }
    else if(path) {
      path.points.forEach((point, index) => {
        position(`path-point-${index}`, point)
        const handle = overlay.querySelector(`[data-graphic-handle="path-point-${index}"]`)
        handle?.setAttribute("aria-pressed", String(this.#activePathPoint?.shape === this.selectedShape && this.#activePathPoint?.index === index))
      })
      const tangents = overlay.querySelector(".◆graphic-tangents")!
      tangents.replaceChildren()
      if(path.kind === "curves") for(let index = 1; index + 2 < path.points.length; index += 3) {
        for(const [anchor, control] of [[index - 1, index], [index + 2, index + 1]]) {
          const a = toClient(path.points[anchor]), b = toClient(path.points[control])
          const line = document.createElementNS(SVG_NAMESPACE, "line")
          line.setAttribute("part", "graphic-tangent")
          line.setAttribute("x1", cleanNumber(a.x)); line.setAttribute("y1", cleanNumber(a.y))
          line.setAttribute("x2", cleanNumber(b.x)); line.setAttribute("y2", cleanNumber(b.y))
          tangents.append(line)
        }
      }
    }
    else if(type === "arrow" && canonicalArrowPoints(shape)) {
      const points = canonicalArrowPoints(shape)!
      position("arrow-shaft", points[0])
      position("arrow-head-start", points[1])
      position("arrow-head-width", points[2])
    }
    else if(isPolygonShape(shape)) parsePoints(geometry).forEach((point, index) => position(`vertex-${index}`, point))
    arrowheads(shape).forEach(head => {
      const origin = toClient(head.tip), corner = toClient(head.points[0])
      const distance = Math.hypot(corner.x - origin.x, corner.y - origin.y)
      const scale = distance > 0 ? Math.max(1, 16 / distance) : 1
      const handle = overlay.querySelector<HTMLElement>(`[data-graphic-handle="arrowhead-${head.endpoint}"]`)
      if(handle) this.#positionHandle(handle, {x: origin.x + (corner.x - origin.x) * scale, y: origin.y + (corner.y - origin.y) * scale})
    })
    this.#dodgeSpecificHandles(overlay)
  }

  /** Keep POIs reachable at geometric endpoints without moving the geometry.
   * Work in CSS pixels so zoom and rotation do not shrink the separation. */
  #dodgeSpecificHandles(overlay: HTMLElement) {
    const point = (handle: HTMLElement) => ({x: parseFloat(handle.style.left), y: parseFloat(handle.style.top)})
    const occupied = [...overlay.querySelectorAll<HTMLElement>('[data-graphic-handle^="resize-"], [data-graphic-handle="rotate"]')]
      .filter(handle => !handle.hidden).map(point)
    const handles = overlay.querySelectorAll<HTMLElement>('.◆graphic-specific-handles [part~="graphic-affordance"]')
    handles.forEach(handle => {
      const offset = this.#handleOffsets.get(handle)
      const name = handle.dataset.graphicHandle!
      if(/^(?:path-point-|vertex-|line-|connector-|arrowhead-)/.test(name)) return
      const original = point(handle), displayed = {...original}
      // Moving only upward makes this terminate even when several POIs and
      // resize handles coincide on a small shape.
      for(let collision; (collision = occupied.find(other => Math.hypot(displayed.x - other.x, displayed.y - other.y) < 16 - .0001));) {
        displayed.y = collision.y - 16
      }
      if(displayed.y !== original.y) {
        this.#positionHandle(handle, displayed)
        this.#handleOffsets.set(handle, {x: offset?.x ?? 0, y: (offset?.y ?? 0) + displayed.y - original.y})
      }
      occupied.push(displayed)
    })
  }

  #updatePorts(overlay: HTMLElement, shape: Element | null, matrix: Matrix) {
    const container = overlay.querySelector<HTMLElement>(".◆graphic-ports")!
    const type = graphicShapeType(shape)
    const visible = Boolean(shape && type !== "line" && type !== "connector" && type !== "freehand" && type !== "polyline" && type !== "bezier")
    if(!visible) {
      container.replaceChildren()
      return
    }
    if(container.children.length !== 4) container.replaceChildren(...(["n", "e", "s", "w"] as const).map(port => this.#createPort(port)))
    const ports = shapePorts(shape!)
    const bounds = shapeBounds(shape!)
    const center = applyMatrix(matrix, rotateAround({x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2}, shapeCenter(shape!), rotationOf(shape!)))
    ;(["n", "e", "s", "w"] as const).forEach(direction => {
      const point = applyMatrix(matrix, ports[direction])
      const vector = {x: point.x - center.x, y: point.y - center.y}
      const length = Math.max(0.0001, Math.hypot(vector.x, vector.y))
      const handle = container.querySelector<HTMLElement>(`[data-graphic-port="${direction}"]`)!
      this.#positionHandle(handle, {
        x: point.x + vector.x / length * 14,
        y: point.y + vector.y / length * 14,
      })
    })
  }

  #setPortTarget(target: PortTarget | null | undefined) {
    const marker = this.#overlay?.querySelector<SVGCircleElement>(".◆graphic-port-target")
    if(!marker || !target) {
      marker?.setAttribute("display", "none")
      marker?.setAttribute("hidden", "")
      return
    }
    marker.setAttribute("cx", cleanNumber(target.client.x))
    marker.setAttribute("cy", cleanNumber(target.client.y))
    marker.removeAttribute("display")
    marker.removeAttribute("hidden")
  }

  #setGuides(guides: ActiveGuides, graphic?: SVGSVGElement, matrix?: Matrix) {
    const overlay = this.#overlay
    if(!overlay) return
    const viewBox = graphic ? graphicViewBox(graphic) : null
    const screenMatrix = matrix ?? (graphic ? this.#screenMatrix(graphic) : null)
    ;(["x", "y"] as const).forEach(axis => {
      const line = overlay.querySelector<SVGLineElement>(`.◆graphic-guide[data-axis="${axis}"]`)
      const guide = guides[axis]
      if(!line || !guide || !viewBox || !screenMatrix || !this.#options.guides) {
        line?.setAttribute("display", "none")
        line?.setAttribute("hidden", "")
        return
      }
      const start = axis === "x"
        ? applyMatrix(screenMatrix, {x: guide.value, y: viewBox.y})
        : applyMatrix(screenMatrix, {x: viewBox.x, y: guide.value})
      const end = axis === "x"
        ? applyMatrix(screenMatrix, {x: guide.value, y: viewBox.y + viewBox.height})
        : applyMatrix(screenMatrix, {x: viewBox.x + viewBox.width, y: guide.value})
      line.setAttribute("x1", cleanNumber(start.x))
      line.setAttribute("y1", cleanNumber(start.y))
      line.setAttribute("x2", cleanNumber(end.x))
      line.setAttribute("y2", cleanNumber(end.y))
      line.dataset.kind = guide.kind
      line.setAttribute("part", `graphic-guide graphic-guide-${axis} graphic-guide-${guide.kind}`)
      line.removeAttribute("display")
      line.removeAttribute("hidden")
    })
  }

  #syncCanvasPresentation() {
    const captured = this.#capturedGraphic()
    if(this.#presentedGraphic !== captured) this.#clearCanvasPresentation()
    if(!captured) return
    if(!this.#presentedGraphic) {
      this.#presentedGraphic = captured
      this.#overflowStylesheet = new CSSStyleSheet()
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, this.#overflowStylesheet]
      this.editor.appendix.adoptedStyleSheets = [...this.editor.appendix.adoptedStyleSheets, this.#overflowStylesheet]
      this.#presentationObserver = new MutationObserver(records => {
        if(records.some(isAuthoredMutation)) this.#scheduleRefresh()
      })
      this.#presentationObserver.observe(document.body, {subtree: true, attributes: true, attributeOldValue: true, childList: true, characterData: true})
      this.#presentationResizeObserver = new ResizeObserver(this.#scheduleRefresh)
      this.#presentationResizeObserver.observe(captured)
    }
    setPresentationState(captured, "graphic-overflow-visible")
    this.#updateOverflowPresentation(captured)
    if(this.#options.grid) setPresentationState(captured, "graphic-grid-visible")
    else clearPresentationState(captured, "graphic-grid-visible")
  }

  #viewportMatrix(root: SVGSVGElement, width: number, height: number): Matrix {
    const box = graphicViewBox(root), aspect = root.preserveAspectRatio?.baseVal
    const w = width > 0 ? width : box.width, h = height > 0 ? height : box.height
    let a = w / box.width, d = h / box.height, x = 0, y = 0
    const align = aspect?.align ?? (root.getAttribute("preserveAspectRatio") === "none" ? 1 : 6)
    if(align !== 1) {
      a = d = aspect?.meetOrSlice === 2 ? Math.max(a, d) : Math.min(a, d)
      x = (w - box.width * a) * ((align - 2) % 3) / 2
      y = (h - box.height * d) * Math.floor((align - 2) / 3) / 2
    }
    return {a, b: 0, c: 0, d, e: x - box.x * a, f: y - box.y * d}
  }

  #cssViewportMatrix(root: SVGSVGElement, viewport: Matrix, width: number, height: number): Matrix {
    const screen = this.#screenMatrix(root), scale = this.#viewport(root).scale
    const a = screen.a / viewport.a / scale, b = screen.b / viewport.a / scale
    const c = screen.c / viewport.d / scale, d = screen.d / viewport.d / scale
    const rect = root.getBoundingClientRect()
    // Native pan translations do not consistently share viewBox units.
    // Recover the CSS box origin from its rendered bounds instead.
    return {a, b, c, d,
      e: rect.left - Math.min(0, a * width, c * height, a * width + c * height),
      f: rect.top - Math.min(0, b * width, d * height, b * width + d * height),
    }
  }

  #updateOverflowPresentation(graphic: SVGSVGElement, alignedResize = false) {
    const sheet = this.#overflowStylesheet!
    let filter = "", width: number, height: number
    // Initial positioning needs the authored viewport dimensions. An aligned
    // resize preview can measure the live viewport with its presentation on.
    const sheets = alignedResize ? null : [...document.adoptedStyleSheets]
    if(sheets) document.adoptedStyleSheets = sheets.filter(current => current !== sheet)
    const declaration = alignedResize ? (sheet.cssRules[0] as CSSStyleRule | undefined)?.style : undefined
    const currentFilter = declaration?.getPropertyValue("filter")
    if(currentFilter) declaration!.removeProperty("filter")
    try {
      const style = getComputedStyle(graphic)
      filter = style.filter
      width = graphic.clientWidth || parseFloat(style.width)
      height = graphic.clientHeight || parseFloat(style.height)
    }
    finally {
      if(sheets) document.adoptedStyleSheets = sheets
      if(currentFilter) declaration!.setProperty("filter", currentFilter, "important")
    }
    if(!(width > 0 && height > 0)) return
    const authoredFilter = filter === "none" ? "" : filter
    // A root SVG's CSS filter uses viewport pixels, before its CSS transform
    // and independently of its viewBox and native pan/zoom.
    const base = this.#cssViewportMatrix(graphic, this.#viewportMatrix(graphic, width, height), width, height)
    const corners = [{x: 0, y: 0}, {x: width, y: 0}, {x: width, y: height}, {x: 0, y: height}]
      .map(point => applyMatrix(base, point))
    let graphicFilter = ""
    for(const root of [graphic, ...this.editor.appendix.querySelectorAll<SVGSVGElement>(".◆graphic-preview")]) {
      const rootWidth = root === graphic ? width : root.clientWidth || parseFloat(root.style.width)
      const rootHeight = root === graphic ? height : root.clientHeight || parseFloat(root.style.height)
      if(!(rootWidth > 0 && rootHeight > 0)) continue
      const viewport = this.#viewportMatrix(root, rootWidth, rootHeight), matrix = this.#cssViewportMatrix(root, viewport, rootWidth, rootHeight)
      const inside = root === graphic ? {x: 0, y: 0, width, height}
        : boundsForPoints(corners.map(point => applyInverseMatrix(matrix, point)))
      let region = unionBounds([{x: 0, y: 0, width: rootWidth, height: rootHeight}, inside])
      try {
        const box = root.getBBox(), screen = this.#screenMatrix(root)
        region = unionBounds([region, boundsForPoints([
          {x: box.x, y: box.y}, {x: box.x + box.width, y: box.y},
          {x: box.x + box.width, y: box.y + box.height}, {x: box.x, y: box.y + box.height},
        ].map(point => applyInverseMatrix(matrix, applyMatrix(screen, point))))])
      }
      catch { /* Detached SVGs and DOM shims may not expose native geometry. */ }
      const padding = Math.max(rootWidth, rootHeight, region.width, region.height)
      const source = `<svg xmlns="${SVG_NAMESPACE}"><filter id="overflow" filterUnits="userSpaceOnUse" x="${region.x - padding}" y="${region.y - padding}" width="${region.width + padding * 2}" height="${region.height + padding * 2}"><feFlood flood-opacity="0.35" result="outside"/><feFlood x="${inside.x}" y="${inside.y}" width="${inside.width}" height="${inside.height}" result="inside"/><feMerge><feMergeNode in="outside"/><feMergeNode in="inside"/></feMerge><feComposite in="SourceGraphic" operator="in"/></filter></svg>`
      const filter = `${authoredFilter} url("data:image/svg+xml,${encodeURIComponent(source)}#overflow")`
      if(root === graphic) graphicFilter = filter
      else root.style.setProperty("filter", filter, "important")
    }
    const rule = `${presentationStateSelector(document, "graphic-overflow-visible")} { overflow: visible !important; filter: ${graphicFilter} !important; } svg.◆graphic-preview { overflow: visible !important; }`
    if(this.#overflowRule !== rule) {
      sheet.replaceSync(rule)
      this.#overflowRule = rule
    }
  }

  #clearCanvasPresentation() {
    this.editor.appendix.querySelectorAll<SVGSVGElement>(".◆graphic-preview").forEach(root => root.style.removeProperty("filter"))
    this.#presentationObserver?.disconnect()
    this.#presentationObserver = null
    this.#presentationResizeObserver?.disconnect()
    this.#presentationResizeObserver = null
    if(this.#overflowStylesheet) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== this.#overflowStylesheet)
      this.editor.appendix.adoptedStyleSheets = this.editor.appendix.adoptedStyleSheets.filter(sheet => sheet !== this.#overflowStylesheet)
    }
    this.#overflowStylesheet = null
    this.#overflowRule = ""
    if(this.#presentedGraphic) {
      clearPresentationState(this.#presentedGraphic, "graphic-grid-visible")
      clearPresentationState(this.#presentedGraphic, "graphic-overflow-visible")
    }
    presentationStateElements(document, "graphic-overflow-visible").forEach(element => clearPresentationState(element, "graphic-overflow-visible"))
    this.#presentedGraphic = null
  }

  #removeMarkerClasses(element: Element, descendants = false) {
    if(descendants) clearEditorMarkerClasses(element)
    else removeEditorMarker(element, ...Array.from(element.classList).filter(name => name.startsWith("◆")))
  }

  #layoutShapeText(shape: Element) {
    if(shape.localName !== "g" || !shapeText(shape)) return false
    return wrapGraphicShapeLabel(shape,this.editor.appendix,shapeBounds(shape))
  }

  #setLabel(shape: SVGGraphicsElement, value: string) {
    const type = graphicShapeType(shape)
    if(!type || type === "line" || type === "connector" || type === "freehand" || type === "polyline" || type === "bezier") return shape
    let root = shape
    if(shape.localName !== "g") {
      if(!value || !shape.parentNode) return shape
      const group = document.createElementNS(SVG_NAMESPACE, "g")
      const transform = shape.getAttribute("transform")
      if(transform) {
        group.setAttribute("transform", transform)
        shape.removeAttribute("transform")
      }
      const opacity = shape.getAttribute("opacity")
      if(opacity) {
        group.setAttribute("opacity", opacity)
        shape.removeAttribute("opacity")
      }
      shape.parentNode.insertBefore(group, shape)
      group.append(shape)
      clearPresentationState(shape, "graphic-shape-selected")
      root = group
    }
    let text = shapeText(root)
    if(!value) {
      text?.remove()
      return root
    }
    if(!text) {
      text = document.createElementNS(SVG_NAMESPACE, "text")
      text.setAttribute("text-anchor", "middle")
      text.setAttribute("dominant-baseline", "middle")
      text.setAttribute("font-family", "system-ui, sans-serif")
      text.setAttribute("font-size", "48")
      text.setAttribute("fill", "#0f172a")
      root.append(text)
    }
    text.textContent = value.replace(/\r\n?/g,"\n")
    syncShapeText(root)
    this.#layoutShapeText(root)
    return root
  }

  #endingPixelScale(shape: Element, endpoint: ConnectorEndpoint) {
    const geometry = shapeGeometry(shape)
    const graphic = graphicContainerForNode(geometry)
    const matrix = geometry.getScreenCTM?.()
    if(!graphic || !matrix) return 1
    const {x, y} = connectorEndpointDirection(shape, endpoint)?.direction ?? {x: 1, y: 0}
    const scale = Math.hypot(matrix.a * x + matrix.c * y, matrix.b * x + matrix.d * y) / this.#viewport(graphic).scale
    return Number.isFinite(scale) && scale > 1e-6 ? scale : 1
  }

  #parameters(shape: Element) {
    const bounds = shapeBounds(shape)
    const type = graphicShapeType(shape)
    const geometry = shapeGeometry(shape)
    const text = shapeText(shape)
    const points = shapePoints(shape)
    const preset = readGraphicPreset(geometry)
    return {
      x: cleanNumber(bounds.x),
      y: cleanNumber(bounds.y),
      width: cleanNumber(bounds.width),
      height: cleanNumber(bounds.height),
      rotation: cleanNumber(rotationOf(shape)),
      fill: geometry.getAttribute("fill") ?? shape.getAttribute("fill") ?? (type === "line" || type === "connector" ? "none" : "#ffffff"),
      stroke: geometry.getAttribute("stroke") ?? shape.getAttribute("stroke") ?? "#334155",
      "stroke-width": geometry.getAttribute("stroke-width") ?? shape.getAttribute("stroke-width") ?? (type === "line" || type === "connector" ? "6" : "4"),
      opacity: shape.getAttribute("opacity") ?? geometry.getAttribute("opacity") ?? "1",
      ...(type !== "line" && type !== "connector" && type !== "freehand" && type !== "polyline" && type !== "bezier" ? {
        label: shapeLabel(shape),
        "text-color": text?.getAttribute("fill") ?? "#0f172a",
        "font-size": text?.getAttribute("font-size") ?? "48",
      } : {}),
      ...Object.fromEntries((preset?.definition.adjustments ?? []).map((adjustment, index) => [
        `adjust-${adjustment.name}`, cleanNumber(preset!.values[index]),
      ])),
      ...(type === "rectangle" ? {"corner-radius": geometry.getAttribute("rx") ?? "0"} : {}),
      ...(type === "hexagon" ? {inset: cleanNumber(Math.max(0, points[0]?.x - bounds.x))} : {}),
      ...(type === "star" ? {"inner-radius": cleanNumber(starInnerRadius(points))} : {}),
      ...(type === "arrow" ? {
        "head-size": cleanNumber(bounds.width ? Math.abs((points[3]?.x ?? bounds.x + bounds.width) - (points[1]?.x ?? bounds.x)) / bounds.width * 100 : 36),
        "tail-width": cleanNumber(bounds.height ? Math.abs((points[6]?.y ?? bounds.y) - (points[0]?.y ?? bounds.y)) / bounds.height * 100 : 42),
      } : {}),
      ...(["polyline", "bezier"].includes(type ?? "") ? {closed: String(graphicPathGeometry(geometry)?.closed ?? false)} : {}),
      ...Object.fromEntries(arrowheads(shape).map(head => [`${head.endpoint}-arrow-size`, cleanNumber(head.size)])),
      ...(type === "connector" ? {
        routing: connectorRouting(shape),
        ...Object.fromEntries((["start", "end"] as const).flatMap(endpoint => {
          const ending = connectorEnding(geometry, endpoint)
          const hasEnding = Boolean(connectorEndingReference(geometry, endpoint))
          const type = ending?.type ?? (hasEnding ? "current" : "none")
          const parameters = [[`${endpoint}-arrow`, String(hasEnding)], [`${endpoint}-ending`, type]]
          if(ending) {
            const vectorEffect = getComputedStyle(geometry).vectorEffect || geometry.getAttribute("vector-effect")
            const scale = ending.units === "strokeWidth" && vectorEffect === "non-scaling-stroke" ? 1 : this.#endingPixelScale(shape, endpoint)
            parameters.push([`${endpoint}-ending-size`, cleanNumber(ending.size * connectorMarkerScale(geometry, ending.units) * scale)])
          }
          return parameters
        })),
      } : {}),
    }
  }

  #setParameter(shape: SVGGraphicsElement, name: string, value: string): SVGGraphicsElement {
    if(name === "label") return this.#setLabel(shape, value)
    const geometry = shapeGeometry(shape)
    const text = shapeText(shape)
    if(name === "convert-to-connector") {
      if(value !== "true" || !this.isEnabled || this.editor.isEditingLocked
        || this.#isLocked(shape) || shape.getAttribute("visibility") === "hidden") return shape
      const points = connectorConversionPoints(shape)
      if(points.length < 2 || points.some(point => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return shape
      this.#cancelInteraction()
      this.#activePathPoint = null
      if(points.length === 2) return replaceConnectorGeometry(shape, "polyline", points)
      markConnectorPath(geometry)
      return shape
    }
    if(name === "text-color") {
      if(text && value) text.setAttribute("fill", value)
      else if(text) text.removeAttribute("fill")
      return shape
    }
    if(name === "routing" && graphicShapeType(shape) === "connector" && (value === "straight" || value === "orthogonal" || value === "curved")) {
      const routing = connectorRouting(shape)
      const points = shapePoints(shape)
      if(points.length < 2 || value === routing) return shape
      const next = connectorPoints(points[0], points.at(-1)!, value, connectorOrientation(points))
      if(value === "curved") return replaceConnectorGeometry(shape, "path", next)
      if(geometry.localName !== "polyline") return replaceConnectorGeometry(shape, "polyline", next)
      setPoints(geometry, next)
      return shape
    }
    if((name === "start-arrow" || name === "end-arrow") && graphicShapeType(shape) === "connector") {
      this.#setConnectorEnding(geometry, name === "start-arrow" ? "start" : "end", value === "true" ? "triangle" : "none")
      return shape
    }
    if((name === "start-ending" || name === "end-ending") && graphicShapeType(shape) === "connector") {
      if(value === "none" || isGraphicConnectorEnding(value)) {
        const endpoint = name === "start-ending" ? "start" : "end"
        this.#setConnectorEnding(geometry, endpoint, value, graphicContainerForNode(geometry), "userSpaceOnUse",
          defaultGraphicEndingSize / this.#endingPixelScale(shape, endpoint))
      }
      return shape
    }
    if((name === "start-ending-size" || name === "end-ending-size") && graphicShapeType(shape) === "connector") {
      const size = Number(value)
      const endpoint = name === "start-ending-size" ? "start" : "end"
      if(size > 0) this.#setArrowheadSize(shape, endpoint, size / this.#endingPixelScale(shape, endpoint), "userSpaceOnUse")
      return shape
    }
    if(name === "fill" && (graphicShapeType(shape) === "freehand" || ["polyline", "bezier"].includes(graphicShapeType(shape) ?? "") && !graphicPathGeometry(geometry)?.closed)) return shape
    if(name === "fill" || name === "stroke") {
      const preset = name === "fill" ? readGraphicPreset(geometry) : null
      if(preset) writeGraphicPreset(geometry, preset)
      if(value) geometry.setAttribute(name, value)
      else geometry.removeAttribute(name)
      return shape
    }
    const numeric = Number.parseFloat(value)
    if(!Number.isFinite(numeric)) return shape
    const preset = readGraphicPreset(geometry)
    if(name === "start-arrow-size" || name === "end-arrow-size") this.#setArrowheadSize(shape, name === "start-arrow-size" ? "start" : "end", numeric)
    else if(preset && name.startsWith("adjust-")) adjustGraphicPreset(geometry, preset, name, numeric)
    else if(name === "stroke-width") geometry.setAttribute(name, cleanNumber(Math.max(0, numeric)))
    else if(name === "opacity") shape.setAttribute(name, cleanNumber(Math.min(1, Math.max(0, numeric))))
    else if(name === "font-size" && text) text.setAttribute(name, cleanNumber(Math.max(1, numeric)))
    else if(name === "rotation" && graphicShapeType(shape) !== "connector") setRotation(shape, numeric)
    else if(name === "corner-radius" && graphicShapeType(shape) === "rectangle") {
      geometry.setAttribute("rx", cleanNumber(Math.max(0, Math.min(shapeBounds(shape).width / 2, numeric))))
    }
    else if(name === "inset" && graphicShapeType(shape) === "hexagon") {
      setPoints(geometry, hexagonPoints(shapeBounds(shape), numeric))
    }
    else if(name === "inner-radius" && graphicShapeType(shape) === "star") {
      setPoints(geometry, starPoints(shapeBounds(shape), Math.min(0.9, Math.max(0, numeric / 100))))
    }
    else if((name === "head-size" || name === "tail-width") && graphicShapeType(shape) === "arrow") {
      const parameters = this.#parameters(shape)
      const head = name === "head-size" ? numeric : Number.parseFloat(parameters["head-size"] ?? "36")
      const tail = name === "tail-width" ? numeric : Number.parseFloat(parameters["tail-width"] ?? "42")
      const bounds = shapeBounds(shape), original = canonicalArrowPoints(shape)
      setPoints(geometry, arrowPoints(bounds, head / 100, tail / 100).map(point => ({
        x: original && original[3].x < original[0].x ? 2 * bounds.x + bounds.width - point.x : point.x,
        y: original && original[4].y < original[2].y ? 2 * bounds.y + bounds.height - point.y : point.y,
      })))
    }
    else if(["x", "y", "width", "height"].includes(name)) {
      const bounds = shapeBounds(shape)
      const points = shapePoints(shape)
      const next = {...bounds, [name]: name === "width" || name === "height" ? Math.max(1, numeric) : numeric}
      const rotation = rotationOf(shape)
      setShapeBounds(shape, next, bounds, points)
      setRotation(shape, rotation)
    }
    syncShapeText(shape)
    this.#layoutShapeText(shape)
    return shape
  }

  #arrowheadAtPoint(graphic: SVGSVGElement | null, client: Point) {
    const graphics = graphic ? [graphic] : Array.from(getDocumentRoot().querySelectorAll<SVGSVGElement>("svg:not(svg *)")).reverse()
    for(const owner of graphics) {
      if(getComputedStyle(owner).display === "none" || getComputedStyle(owner).visibility === "hidden") continue
      const point = this.#clientPoint(owner, client.x, client.y)
      for(const shape of graphicShapeRoots(owner).reverse()) {
        if(this.#isLocked(shape) || shape.getAttribute("visibility") === "hidden" || atomicEditingContainer(owner.parentElement, this.editor.schema)) continue
        const heads = arrowheads(shape)
        if(!heads.length) continue
        const local = graphicShapeType(shape) === "connector" ? applyInverseMatrix(connectorMatrix(shape), point)
          : rotateAround(point, shapeCenter(shape), -rotationOf(shape))
        for(const head of heads) {
          const signs = head.points.map((a, i) => {
            const b = head.points[(i + 1) % 3]
            return (b.x - a.x) * (local.y - a.y) - (b.y - a.y) * (local.x - a.x)
          })
          if(signs.every(value => value >= 0) || signs.every(value => value <= 0)) return shape
        }
      }
    }
    return null
  }

  #arrowMarkerId(graphic: SVGSVGElement) {
    let index = 1
    while(document.getElementById(`graphic-arrow-${index}`)
      || graphic.querySelector(`[id="graphic-arrow-${index}"]`)
      || this.editor.appendix.querySelector(`[id="graphic-arrow-${index}"]`)) index++
    return `graphic-arrow-${index}`
  }

  #setArrowheadSize(shape: Element, endpoint: ConnectorEndpoint, input: number, units?: ConnectorMarkerUnits) {
    const geometry = shapeGeometry(shape), graphic = graphicContainerForNode(geometry)
    if(!graphic || !Number.isFinite(input * 100)) return
    const head = connectorEnding(geometry, endpoint, graphic)
    if(!head) {
      if(units === "userSpaceOnUse" && input > 0 && !connectorEndingReference(geometry, endpoint)) {
        this.#setConnectorEnding(geometry, endpoint, "triangle", graphic, units, Math.max(.01, input))
      }
      return
    }
    units ??= head.units
    const size = units === "strokeWidth" ? Math.max(2, Math.min(24, input)) : Math.max(.01, input)
    const height = size * (head.height / head.size)
    if(!Number.isFinite(size * 100) || !Number.isFinite(height * 100)) return
    if(units === head.units && Math.abs(size - head.size) < 1e-6
      && head.marker.getAttribute("refX") === "5" && geometry.getAttribute("stroke-linecap") === "butt") return
    let marker = head.marker
    if(connectorMarkerUses(graphic, marker) > 1) {
      marker = marker.cloneNode(true) as SVGMarkerElement
      marker.id = this.#arrowMarkerId(graphic)
      head.marker.parentNode!.appendChild(marker)
      geometry.setAttribute(`marker-${endpoint}`, `url(#${marker.id})`)
    }
    if(units !== head.units) marker.setAttribute("markerUnits", units)
    marker.setAttribute("markerHeight", cleanNumber(Math.max(.01, height)))
    marker.setAttribute("markerWidth", cleanNumber(size))
    marker.setAttribute("refX", "5")
    geometry.setAttribute("stroke-linecap", "butt")
  }

  #setConnectorEnding(connector: SVGGraphicsElement, endpoint: ConnectorEndpoint, type: GraphicConnectorEnding | "none",
    graphic = graphicContainerForNode(connector), defaultUnits: ConnectorMarkerUnits = "strokeWidth",
    defaultSize = defaultUnits === "strokeWidth" ? 6 : defaultGraphicEndingSize) {
    if(!graphic) return
    const attribute = `marker-${endpoint}`
    const previous = connectorEnding(connector, endpoint, graphic)
    if(type === previous?.type) return
    if(type === "none") connector.removeAttribute(attribute)
    else {
      const units = previous?.units ?? defaultUnits
      const size = previous?.size ?? defaultSize
      const height = previous?.height ?? size
      const marker = this.#connectorMarker(graphic, type, units, size, height)
      connector.setAttribute(attribute, `url(#${marker.id})`)
      connector.setAttribute("stroke-linecap", "butt")
    }
    if(previous && !connectorMarkerUses(graphic, previous.marker)) {
      const definitions = previous.marker.parentElement
      previous.marker.remove()
      if(definitions?.localName === "defs" && !definitions.childNodes.length) definitions.remove()
    }
  }

  #connectorMarker(graphic: SVGSVGElement, type: GraphicConnectorEnding, units: ConnectorMarkerUnits, size: number, height: number) {
    let marker = Array.from(graphic.querySelectorAll("marker")).find(candidate => {
      const ending = readConnectorMarker(candidate)
      return ending?.type === type && ending.units === units && ending.size === size && ending.height === height
        && candidate.getAttribute("refX") === "5" && candidate.getAttribute("refY") === "5"
    })
    if(!marker) {
      marker = document.createElementNS(SVG_NAMESPACE, "marker")
      marker.id = this.#arrowMarkerId(graphic)
      marker.setAttribute("viewBox", "0 0 10 10")
      marker.setAttribute("refX", "5")
      marker.setAttribute("refY", "5")
      marker.setAttribute("markerWidth", cleanNumber(size))
      marker.setAttribute("markerHeight", cleanNumber(height))
      if(units === "userSpaceOnUse") marker.setAttribute("markerUnits", units)
      marker.setAttribute("orient", "auto-start-reverse")
      const path = document.createElementNS(SVG_NAMESPACE, "path")
      path.setAttribute("d", graphicConnectorEndings[type].path)
      path.setAttribute("fill", "context-stroke")
      path.setAttribute("stroke", "none")
      marker.append(path)
      let definitions = Array.from(graphic.children).find(child => child.localName === "defs") as SVGDefsElement | undefined
      if(!definitions) {
        definitions = document.createElementNS(SVG_NAMESPACE, "defs")
        graphic.prepend(definitions)
      }
      definitions.append(marker)
    }
    return marker
  }
}
