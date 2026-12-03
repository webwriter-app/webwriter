import {stripActiveContent} from "./active-content"
import {normalize, type DocumentDigest, type MiniatureBlock} from "./document-miniature"
import {pictureFallback} from "./document-miniature-media"

type Snapdom = typeof import("@zumer/snapdom").snapdom
type WidgetBlock = Extract<MiniatureBlock, {kind: "widget"}>
type Rendered = HTMLElement & {updateComplete?: Promise<unknown>}

const wait = (milliseconds: number) => new Promise<void>(resolve => setTimeout(resolve, milliseconds))
/** Widget snapshots are drawn small; this caps their width in CSS pixels. */
const widgetSnapshotWidth = 360

/** The widgets a miniature shows, in drawing order, at most `limit`. */
export function miniatureWidgets(digest: DocumentDigest, limit = 12): WidgetBlock[] {
  const blocks = digest.units.flatMap(unit => [...unit.blocks, ...unit.cards?.flatMap(card => card.blocks) ?? []])
  const widgets = blocks.filter((block): block is WidgetBlock => block.kind === "widget")
  // Marked widgets come first, then widgets without authored text, which have nothing else to show.
  const textual = new Set(blocks.flatMap(block => block.within ? [block.within] : []))
  const rank = (block: WidgetBlock) => block.important ? 0 : textual.has(block.key) ? 2 : 1
  return [...widgets].sort((a, b) => rank(a) - rank(b)).slice(0, limit)
}

export function findWidget(root: ParentNode, key: string) {
  if(key.startsWith("#")) return root.querySelector<HTMLElement>(`[id="${CSS.escape(key.slice(1))}"]`)
  const [tag, index] = key.split("@")
  return /^[a-z][\w.-]*-[\w.-]*$/.test(tag) ? root.querySelectorAll<HTMLElement>(tag)[Number(index)] ?? null : null
}

export function attachWidgetSnapshots(digest: DocumentDigest, {snapshots}: Pick<WidgetSnapshots, "snapshots">) {
  for(const block of miniatureWidgets(digest, Infinity)) if(snapshots[block.key]) block.snapshot = snapshots[block.key]
}

/** Widgets that expose their own `CustomStateSet` as `selectionStates` see `:state(ww-miniature)`
 * while they are drawn for a miniature, so they can style themselves for it. */
function setMiniatureState(elements: HTMLElement[], active: boolean) {
  for(const element of elements) {
    try {
      const states = (element as HTMLElement & {selectionStates?: CustomStateSet}).selectionStates
      if(typeof states?.add === "function" && typeof states.delete === "function") active ? states.add("ww-miniature") : states.delete("ww-miniature")
    }
    catch { /* A widget's own state hook must not stop the drawing. */ }
  }
}

/** Cross-origin frames inside a widget cannot be drawn, so those widgets keep their name instead. */
const drawable = (element: HTMLElement) => !element.querySelector("iframe") && !element.shadowRoot?.querySelector("iframe")

type WidgetSnapshots = {snapshots: Record<string, string>}

/** One widget as a reader sees it, scaled to at most `widgetSnapshotWidth`, or why it is better shown otherwise. */
async function snapshotWidget(element: HTMLElement, snapdom: Snapdom, signal: AbortSignal) {
  const width = element.offsetWidth, height = element.offsetHeight
  if(width < 8 || height < 8 || !drawable(element)) return
  // A widget that shows authored text is better shown by that text, which stays legible; a picture of it would not.
  if(normalize(element.innerText).length > 80) return
  const result = await snapdom(element, {
    scale: Math.min(1, widgetSnapshotWidth / width), fast: false, embedFonts: false,
    fallbackURL: options => pictureFallback(options, signal),
  })
  if(signal.aborted || !element.isConnected) return
  const canvas = trimmed(await result.toCanvas(), element)
  if(!blank(canvas)) return canvas.toDataURL("image/webp", .8)
}

/** The widget's own drawing, without the frame the author gave its host and without empty margins,
 * so the content fills its place in the miniature. */
function trimmed(source: HTMLCanvasElement, element: HTMLElement) {
  const style = getComputedStyle(element)
  const factor = source.width / Math.max(1, element.offsetWidth)
  const inset = (side: "top" | "right" | "bottom" | "left") =>
    Math.round(((Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0) + (Number.parseFloat(style.getPropertyValue(`padding-${side}`)) || 0)) * factor)
  const left = inset("left"), top = inset("top"), right = source.width - inset("right"), bottom = source.height - inset("bottom")
  if(right - left < 16 || bottom - top < 16) return source
  const context = source.getContext("2d", {willReadFrequently: true})
  if(!context) return source
  const {data} = context.getImageData(left, top, right - left, bottom - top)
  const width = right - left, height = bottom - top
  const at = (x: number, y: number) => (y * width + x) * 4
  // The background is the colour inside the frame's top-left corner.
  const corner = at(0, 0)
  const differs = (index: number) => Math.abs(data[index] - data[corner]) + Math.abs(data[index + 1] - data[corner + 1])
    + Math.abs(data[index + 2] - data[corner + 2]) + Math.abs(data[index + 3] - data[corner + 3]) > 48
  const content = new Uint8Array(width * height)
  for(let y = 0; y < height; y++) for(let x = 0; x < width; x++) content[y * width + x] = differs(at(x, y)) ? 1 : 0
  const [minY, maxY] = mainBand(Array.from({length: height}, (_, y) => content.subarray(y * width, (y + 1) * width).reduce((sum, value) => sum + value, 0)))
  if(maxY < 0) return source
  const [minX, maxX] = mainBand(Array.from({length: width}, (_, x) => { let sum = 0; for(let y = minY; y <= maxY; y++) sum += content[y * width + x]; return sum }))
  if(maxX < 0) return source
  const pad = Math.round(6 * factor)
  const x = left + Math.max(0, minX - pad), y = top + Math.max(0, minY - pad)
  const output = document.createElement("canvas")
  output.width = Math.min(right, left + maxX + pad + 1) - x
  output.height = Math.min(bottom, top + maxY + pad + 1) - y
  output.getContext("2d")?.drawImage(source, x, y, output.width, output.height, 0, 0, output.width, output.height)
  return output
}

/** The span of a profile that holds the drawing. A strip at either end that whitespace separates
 * from much more content, such as a toolbar or a hint above a diagram, is left out. */
export function mainBand(profile: number[]): [number, number] {
  const gap = Math.max(2, Math.round(profile.length * .02))
  const bands: {start: number, end: number, sum: number}[] = []
  let empty = gap
  profile.forEach((value, index) => {
    if(value > 0) {
      if(empty >= gap || !bands.length) bands.push({start: index, end: index, sum: 0})
      const band = bands[bands.length - 1]
      band.end = index
      band.sum += value
      empty = 0
    }
    else empty++
  })
  if(!bands.length) return [-1, -1]
  const largest = Math.max(...bands.map(band => band.sum))
  while(bands.length > 1 && bands[0].sum * 4 <= largest) bands.shift()
  while(bands.length > 1 && bands[bands.length - 1].sum * 4 <= largest) bands.pop()
  return [bands[0].start, bands[bands.length - 1].end]
}

/** A widget that has not drawn anything yet (a chart before its data, or WebGL that a
 * capture cannot read) is a single colour, and is better shown by name. */
function blank(canvas: HTMLCanvasElement) {
  const size = 64
  const probe = document.createElement("canvas")
  probe.width = probe.height = size
  const context = probe.getContext("2d", {willReadFrequently: true})
  if(!context) return false
  context.drawImage(canvas, 0, 0, size, size)
  const {data} = context.getImageData(0, 0, size, size)
  let marked = 0
  const bins = new Map<number, number>()
  for(let index = 0; index < data.length; index += 4) {
    const visible = data[index + 3] > 32
    if(visible && Math.min(data[index], data[index + 1], data[index + 2]) < 240) marked++
    const bin = visible ? (data[index] >> 5) << 6 | (data[index + 1] >> 5) << 3 | data[index + 2] >> 5 : -1
    bins.set(bin, (bins.get(bin) ?? 0) + 1)
  }
  // Nothing on a light ground, or one flat dark or coloured fill. Thin lines on white, such as a score, still count.
  const [dominant, count] = [...bins].reduce((best, entry) => entry[1] > best[1] ? entry : best)
  const light = dominant === -1 || dominant === (7 << 6 | 7 << 3 | 7)
  return marked < size * size * .01 || !light && count > size * size * .985
}

/** Draw the widgets from the save snapshot, off-screen in the shadow appendix. */
export async function snapshotReaderCopies(entries: {key: string, element: HTMLElement, width: number}[],
  host: ShadowRoot, snapdom: Snapdom, signal: AbortSignal, settle = 350): Promise<WidgetSnapshots> {
  const snapshots: Record<string, string> = Object.create(null)
  if(!entries.length || signal.aborted) return {snapshots}
  const container = document.createElement("div")
  container.setAttribute("aria-hidden", "true")
  container.inert = true
  // On screen but invisible: widgets that draw only while visible still draw.
  container.style.cssText = "position: fixed; inset: 0 auto auto 0; opacity: 0; z-index: -1; pointer-events: none; contain: layout style"
  host.append(container)
  const copies = new Map<string, Rendered>()
  try {
    for(const {key, element, width} of entries) {
      if(width < 8 || !drawable(element) || !customElements.get(element.localName)) continue
      const copy = document.importNode(element, true) as Rendered
      stripActiveContent(copy, {allowStyles: true})
      copy.removeAttribute("id")
      copy.style.setProperty("position", "static")
      copy.style.setProperty("inset", "auto")
      copy.style.setProperty("rotate", "none")
      copy.style.setProperty("inline-size", `${width}px`)
      copy.style.setProperty("max-inline-size", "none")
      container.append(copy)
      copies.set(key, copy)
    }
    if(!copies.size) return {snapshots}
    setMiniatureState([...copies.values()], true)
    await Promise.race([Promise.allSettled([...copies.values()].map(copy => copy.updateComplete)), wait(350)])
    if(settle) await wait(settle)
    if(signal.aborted) return {snapshots}
    await Promise.all([...copies].map(async ([key, copy]) => {
      try {
        const snapshot = await Promise.race([snapshotWidget(copy, snapdom, signal), wait(900)])
        if(snapshot && !signal.aborted) snapshots[key] = snapshot
      }
      catch { /* Leave unrenderable widgets as text or placeholders. */ }
    }))
    return {snapshots}
  }
  finally {
    setMiniatureState([...copies.values()], false)
    container.remove()
  }
}
