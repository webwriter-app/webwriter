/** Public, library-independent widget aggregation interface. All values are snapshots. */
export type WidgetDataSnapshot = Readonly<{
  status: "ready" | "pending" | "error"
  format: "json"
  mode: "local" | "individual" | "all" | "group"
  scopeId?: string
  text?: string
}>

export type AggregateSample = Readonly<{
  id: string
  learners: readonly string[]
  value: unknown
  data: WidgetDataSnapshot
}>

/** Declarations receive parsed values. Custom renderers receive the extracted values. */
export type AggregateContext = Readonly<{
  widget: Readonly<{id: string; attributes: Readonly<Record<string, string>>; html: string}>
  participants: readonly Readonly<{id: string; name: string}>[]
  samples: readonly AggregateSample[]
  missing: number
  reference?: unknown
}>

/** A deterministic structural distance; object key order carries no meaning. */
export function structuralDistance(a: unknown, b: unknown) {
  const leaves = (value: unknown, path: string[] = [], result = new Map<string, string>()) => {
    if(value !== null && typeof value === "object" && Object.keys(value).length) {
      for(const [key, child] of Object.entries(value)) leaves(child, [...path, key], result)
    }
    else result.set(JSON.stringify(path), JSON.stringify(value) ?? "undefined")
    return result
  }
  const left = leaves(a), right = leaves(b)
  const keys = new Set([...left.keys(), ...right.keys()])
  return [...keys].filter(key => left.get(key) !== right.get(key)).length / (keys.size || 1)
}

/** Classical metric MDS with deterministic power iteration for two coordinates. */
export function distanceEmbedding(distances: readonly (readonly number[])[]) {
  const n = distances.length
  if(!n || distances.some(row => row.length !== n || row.some(value => !Number.isFinite(value) || value < 0))) throw new TypeError("Invalid distance matrix")
  if(distances.some((row, i) => row[i] !== 0 || row.some((value, j) => Math.abs(value - distances[j][i]) > 1e-8))) throw new TypeError("Distances must be symmetric with a zero diagonal")
  const means = distances.map(row => row.reduce((sum, value) => sum + value * value, 0) / n)
  const mean = means.reduce((sum, value) => sum + value, 0) / n
  const matrix = distances.map((row, i) => row.map((value, j) => -0.5 * (value * value - means[i] - means[j] + mean)))
  const axes: number[][] = []
  const vectors: number[][] = []
  for(let axis = 0; axis < 2; axis++) {
    let vector = Array.from({length: n}, (_, i) => Math.sin((i + 1) * (axis + 1)))
    for(let iteration = 0; iteration < 80; iteration++) {
      const next = matrix.map(row => row.reduce((sum, value, j) => sum + value * vector[j], 0))
      for(const previous of vectors) {
        const dot = next.reduce((sum, value, i) => sum + value * previous[i], 0)
        next.forEach((value, i) => next[i] = value - dot * previous[i])
      }
      const length = Math.hypot(...next)
      vector = next.map(value => length > 1e-10 ? value / length : 0)
    }
    const eigenvalue = vector.reduce((sum, value, i) => sum + value * matrix[i].reduce((dot, cell, j) => dot + cell * vector[j], 0), 0)
    vectors.push(vector)
    axes.push(vector.map(value => value * Math.sqrt(Math.max(0, eigenvalue))))
  }
  return axes[0].map((x, i) => ({x, y: axes[1][i]}))
}

type Options<T> = T | ((context: AggregateContext) => T)
type OrderingOptions = {items: readonly Readonly<{id: string; label: string}>[]}
type SpatialOptions = {bounds: {width: number; height: number}; columns?: number; rows?: number}
type DistanceOptions = {distance?: (a: unknown, b: unknown) => number; distances?: readonly (readonly number[])[]}
type Renderer = new () => HTMLElement & {set aggregate(context: AggregateContext)}

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value)
const density = (count: number, total: number) => `rgb(40 121 217 / ${0.08 + count / total * 0.72})`

function element<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, text?: string) {
  const node = doc.createElement(tag)
  if(text !== undefined) node.textContent = text
  return node
}

// The editor sets the snapshot before connecting the element. Synchronous validation
// errors let it fall back to thumbnails, including when a metric rejects a sample.
function renderer<T extends object>(options: Options<T>, styles: string,
  render: (root: ShadowRoot, config: T, context: AggregateContext) => void): Renderer {
  return class extends HTMLElement {
    set aggregate(context: AggregateContext) {
      const root = this.shadowRoot ?? this.attachShadow({mode: "open"})
      root.replaceChildren(element(this.ownerDocument, "style", `
        :host { display:block; }
        :host([hidden]) { display:none; }
        * { box-sizing:border-box; }
        p { margin:4px 0 10px; color:#64748b; font-size:12px; }
        ${styles}
      `))
      const config = typeof options === "function" ? options(context) : options
      if(!context.samples.length) root.append(element(this.ownerDocument, "p", "Waiting for ready widget data."))
      else render(root, config, context)
    }
  }
}

/** Register the returned custom element to show item counts by position. */
export function orderingAggregate(options: Options<OrderingOptions>): Renderer {
  return renderer(options, `
    table { border-collapse:separate; border-spacing:3px; width:100%; font-size:12px; }
    th { font-weight:600; overflow-wrap:anywhere; max-width:110px; }
    td { text-align:center; min-width:24px; padding:3px; border-radius:3px; }
    td.reference { outline:2px solid #19965f; outline-offset:-2px; }
  `, (root, {items}, {samples, reference}) => {
    if(!Array.isArray(items) || !items.length || items.length > 200
      || items.some(item => !item || typeof item.id !== "string" || typeof item.label !== "string")
      || new Set(items.map(item => item.id)).size !== items.length) throw new TypeError("Invalid aggregate items")
    const counts = new Map(items.map(item => [item.id, Array<number>(items.length).fill(0)]))
    for(const {value} of samples) {
      if(!Array.isArray(value) || value.length > items.length || new Set(value).size !== value.length
        || value.some(id => !counts.has(id))) throw new TypeError("Ordering requires unique item IDs")
      value.forEach((id, index) => counts.get(id)![index]++)
    }
    const doc = root.ownerDocument
    const table = element(doc, "table"), header = table.insertRow()
    header.append(element(doc, "th", "Item / position"), ...items.map((_, i) => element(doc, "th", String(i + 1))))
    for(const item of items) {
      const row = table.insertRow()
      row.append(element(doc, "th", item.label))
      counts.get(item.id)!.forEach((count, index) => {
        const cell = element(doc, "td", String(count))
        cell.style.backgroundColor = density(count, samples.length)
        if(Array.isArray(reference) && reference[index] === item.id) {
          cell.className = "reference"
          cell.setAttribute("aria-label", `${count}, reference position`)
        }
        row.append(cell)
      })
    }
    root.append(table)
  })
}

/** Register the returned custom element to show responses in a bounded grid. */
export function spatialAggregate(options: Options<SpatialOptions>): Renderer {
  return renderer(options, `
    .density { display:grid; gap:3px; aspect-ratio:2; margin:10px 0; }
    .density span { min-width:2px; min-height:2px; border-radius:3px; }
    .target { outline:2px dashed #19965f; outline-offset:-2px; }
  `, (root, config, {samples, reference}) => {
    const {bounds} = config
    if(!bounds || !finite(bounds.width) || bounds.width <= 0 || !finite(bounds.height) || bounds.height <= 0) throw new TypeError("Invalid spatial bounds")
    const gridSize = (value: number | undefined, fallback: number) => finite(value) ? Math.max(1, Math.min(40, Math.round(value))) : fallback
    const columns = gridSize(config.columns, 10), rows = gridSize(config.rows, 6)
    const index = (value: unknown) => {
      const point = value as {x: number; y: number} | null
      if(!point || !finite(point.x) || !finite(point.y) || point.x < 0 || point.y < 0 || point.x > bounds.width || point.y > bounds.height) throw new TypeError("Point outside spatial bounds")
      return Math.min(rows - 1, Math.floor(point.y / bounds.height * rows)) * columns + Math.min(columns - 1, Math.floor(point.x / bounds.width * columns))
    }
    const cells = (value: unknown) => new Set((Array.isArray(value) ? value : [value]).map(index))
    const counts = Array<number>(rows * columns).fill(0)
    // Count each independent response once per cell, even for multiple tokens.
    for(const {value} of samples) for(const cell of cells(value)) counts[cell]++
    const targets = cells(reference ?? [])
    const doc = root.ownerDocument
    const grid = element(doc, "div")
    grid.className = "density"
    grid.style.gridTemplateColumns = `repeat(${columns},1fr)`
    for(const [i, count] of counts.entries()) {
      const cell = element(doc, "span")
      cell.title = `Column ${i % columns + 1}, row ${Math.floor(i / columns) + 1}: ${count} responses${targets.has(i) ? ", reference" : ""}`
      cell.setAttribute("role", "img")
      cell.setAttribute("aria-label", cell.title)
      cell.style.backgroundColor = density(count, samples.length)
      if(targets.has(i)) cell.className = "target"
      grid.append(cell)
    }
    root.append(grid, element(doc, "p", "Darker cells contain more responses. Green outlines mark reference cells."))
  })
}

function defaultDistance(a: unknown, b: unknown) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(finite) && b.every(finite)
    ? Math.hypot(...a.map((value, i) => value - b[i])) : structuralDistance(a, b)
}

/** Register the returned custom element to compare up to 300 independent responses. */
export function distanceMapAggregate(options: Options<DistanceOptions> = {}): Renderer {
  return renderer(options, `
    svg { display:block; width:100%; height:auto; max-height:200px; background:#f5f7fb; border-radius:5px; }
    .row { display:grid; grid-template-columns:minmax(60px,1fr) minmax(45px,2fr) auto; gap:8px; align-items:center; margin-bottom:7px; overflow-wrap:anywhere; }
    .track { height:16px; background:#eef2f7; border-radius:4px; overflow:hidden; }
    .bar { height:100%; background:#2879d9; }
  `, (root, {distance = defaultDistance, distances}, {samples, participants, reference}) => {
    if(samples.length > 300) throw new RangeError("Distance map supports at most 300 independent responses")
    const names = new Map(participants.map(({id, name}) => [id, name]))
    const sampleNames = samples.map(sample => sample.learners.map(id => names.get(id) ?? id).join(", "))
    const matrix = distances ?? samples.map(a => samples.map(b => distance(a.value, b.value)))
    if(matrix.length !== samples.length) throw new TypeError("Distance matrix must match independent responses")
    const points = distanceEmbedding(matrix)
    const doc = root.ownerDocument, ns = "http://www.w3.org/2000/svg"
    const svg = doc.createElementNS(ns, "svg")
    svg.setAttribute("viewBox", "0 0 400 200")
    svg.setAttribute("role", "img")
    svg.setAttribute("aria-label", "Two-dimensional response distances. Nearby points have similar states.")
    const extent = (axis: "x" | "y") => Math.max(1e-8, ...points.map(point => Math.abs(point[axis])))
    const scale = Math.min(175 / extent("x"), 75 / extent("y"))
    points.forEach((point, i) => {
      const dot = doc.createElementNS(ns, "circle")
      dot.setAttribute("cx", String(200 + point.x * scale))
      dot.setAttribute("cy", String(100 + point.y * scale))
      dot.setAttribute("r", "5")
      dot.setAttribute("fill", "#2879d9")
      dot.setAttribute("fill-opacity", ".7")
      const title = doc.createElementNS(ns, "title")
      title.textContent = sampleNames[i]
      dot.append(title)
      svg.append(dot)
    })
    root.append(svg)
    if(reference !== undefined) {
      root.append(element(doc, "p", "Distance to reference"))
      const offsets = samples.map(({value}) => distance(value, reference))
      if(offsets.some(offset => !finite(offset) || offset < 0)) throw new TypeError("Invalid reference distance")
      const max = Math.max(1, ...offsets)
      offsets.forEach((offset, i) => {
        const row = element(doc, "div"), track = element(doc, "div"), bar = element(doc, "div")
        row.className = "row"
        track.className = "track"
        bar.className = "bar"
        bar.style.width = `${offset / max * 100}%`
        track.append(bar)
        row.append(element(doc, "span", sampleNames[i] + (offset === 0 ? " ✓" : "")), track, element(doc, "strong", String(Number(offset.toPrecision(3)))))
        root.append(row)
      })
    }
    root.append(element(doc, "p", "Nearby points represent similar responses. Identical responses may overlap."))
  })
}
