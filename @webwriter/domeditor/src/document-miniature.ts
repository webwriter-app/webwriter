import {css, html, nothing, type TemplateResult} from "lit"
import {unsafeSVG} from "lit/directives/unsafe-svg.js"
import puzzleIcon from "@tabler/icons/outline/puzzle.svg?raw"
import {documentLayoutMode, layoutPrimitive, type DocumentLayoutMode} from "./document-layout"

/** Miniatures are drawn at this width and zoomed to their frame, so their proportions never change. */
const miniatureWidth = 327
export const miniatureCardSize = {width: 360, height: 470, dpr: 1}

export const droppedTags = new Set(["script", "style", "template", "noscript", "textarea", "select", "button", "iframe", "object", "embed", "nav"])
const blockTags = new Set(["p", "div", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "figcaption", "summary"])
const containerTags = new Set(["div", "section", "article", "aside", "main", "header", "footer", "hgroup", "blockquote", "form", "fieldset", "dl", "dd"])
const skippedTags = new Set([...droppedTags, "map", "svg", "canvas", "hr", "br", "input", "link", "meta"])
export const normalize = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim()

/** Text as read, so line breaks and block boundaries keep words apart. */
export function readableText(element: Element | undefined | null) {
  if(!element) return ""
  let text = ""
  const walk = (node: Node) => {
    for(const child of node.childNodes) {
      if(child.nodeType === Node.TEXT_NODE) text += child.textContent
      else if(child.nodeType !== Node.ELEMENT_NODE || (droppedTags.has((child as Element).localName) || hidden(child as Element))) continue
      else if((child as Element).localName === "br") text += " "
      else { walk(child); if(blockTags.has((child as Element).localName)) text += " " }
    }
  }
  walk(element)
  return normalize(text)
}

const mathNamespace = "http://www.w3.org/1998/Math/MathML"
const mathElements = new Set(["math", "semantics", "mi", "mn", "mo", "mtext", "ms", "mspace", "mrow", "mfrac", "msqrt", "mroot",
  "mstyle", "merror", "mpadded", "mphantom", "menclose", "mfenced", "msub", "msup", "msubsup", "munder", "mover", "munderover",
  "mmultiscripts", "mprescripts", "none", "mtable", "mtr", "mtd"])
const mathAttributes = new Set(["display", "displaystyle", "mathvariant", "scriptlevel", "form", "fence", "separator", "stretchy",
  "symmetric", "largeop", "movablelimits", "accent", "accentunder", "minsize", "maxsize", "lspace", "rspace", "linethickness",
  "width", "height", "depth", "voffset", "notation", "open", "close", "separators", "columnalign", "rowalign", "columnspacing",
  "rowspacing", "columnspan", "rowspan"])

/** Copy presentation MathML into fresh nodes, leaving out links, styling, and foreign content. */
function cleanMath(math: Element) {
  function copy(element: Element): Element {
    const result = document.createElementNS(mathNamespace, element.localName)
    for(const {name, value} of element.attributes) if(mathAttributes.has(name)) result.setAttribute(name, value)
    for(const child of element.childNodes) {
      if(child.nodeType === Node.TEXT_NODE) result.append(child.textContent ?? "")
      if(child.nodeType === Node.ELEMENT_NODE && mathElements.has((child as Element).localName)) result.append(copy(child as Element))
    }
    return result
  }
  return copy(math)
}

export type MiniatureBlock = ({kind: "heading", level: number, text: string}
  | {kind: "text", text: string}
  | {kind: "list", items: string[]}
  | {kind: "image", src: string, ratio?: number, caption?: string}
  | {kind: "math", markup: string}
  | {kind: "table", rows: string[][]}
  | {kind: "media", media: "video" | "audio", poster?: string}
  | {kind: "widget", tag: string, label: string, key: string, snapshot?: string,
    /** Read from the snapshot: its height per width, and whether it is mostly text, like a form or a table. */
    ratio?: number, textual?: boolean}
  | {kind: "code", text: string}
  | {kind: "details", summary: string}) & {
  /** The widget whose light DOM held this block. A snapshot of that widget replaces it. */
  within?: string
  /** The author marked this block, or an element around it, as important for the miniature. */
  important?: true
}
export type MiniatureBox = {x: number, y: number, width: number, height: number}
export type MiniatureColors = {background?: string, color?: string, border?: string, dashed?: boolean}
/** A canvas shape: an authored SVG drawing, or an empty SVG styled as a panel behind other items. */
export type MiniatureShape = {src?: string, radius?: number, shadow?: boolean}
export type MiniatureCard = {blocks: MiniatureBlock[], colors?: MiniatureColors}
export type MiniatureUnit = {title?: string, blocks: MiniatureBlock[], colors?: MiniatureColors, width?: number, box?: MiniatureBox, z?: number, rotate?: number, shape?: MiniatureShape, cards?: MiniatureCard[], important?: true}
export type DocumentDigest = {
  layout: DocumentLayoutMode
  lang: string
  title: string
  description: string
  accent: string
  /** The document's standalone media in reading order: what the top of a miniature may show. */
  media: HeroMedia[]
  /** Equations, inline ones included, for the top of a miniature when the document has no media. */
  formulas: HeroFormula[]
  units: MiniatureUnit[]
  /** The canvas region a reader sees first, in canvas pixels. */
  viewport?: MiniatureBox
}
/** A hero shows media only. Pictures of text, pictures no capture may copy, video frames, and audio waveforms are known once the media were read. */
export type HeroMedia =
  | {kind: "image", src: string, important?: true, textual?: boolean, blocked?: true}
  | {kind: "video", src: string, poster?: string, frame?: string, important?: true}
  | {kind: "audio", src: string, waveform?: string, important?: true}
export type HeroFormula = {markup: string, important?: true}
export type DocumentParts = {documentElement: Element, head?: Element | null, body: Element}

const hidden = (element: Element) => Boolean(element.closest('[hidden], [aria-hidden="true"]'))
/** Authors mark elements with the style property `--ww-miniature: important`, offered among the advanced layout styles. */
export const miniatureImportanceProperty = "--ww-miniature"
const marked = (element: Element) => styleValue(element, miniatureImportanceProperty) === "important"
const important = (element: Element) => {
  for(let current: Element | null = element; current && current.localName !== "body"; current = current.parentElement) if(marked(current)) return true
  return false
}
const containsImportant = (element: Element) => important(element) || [...element.querySelectorAll(`[style*="${miniatureImportanceProperty}"]`)].some(marked)
const styleValue = (element: Element, property: string) => element.getAttribute("style")?.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, "i"))?.[1].trim()
const pixels = (value: string | null | undefined) => {
  const match = value?.trim().match(/^(-?[\d.]+)(px)?$/)
  const number = match ? Number.parseFloat(match[1]) : NaN
  return Number.isFinite(number) ? number : undefined
}

/** Finds a widget again in another copy of the document: by its authored ID, else by its position among widgets of its tag. */
export function widgetKey(element: Element) {
  const id = element.getAttribute("id")
  if(id) return `#${id}`
  const root = element.getRootNode() as ParentNode
  return `${element.localName}@${[...root.querySelectorAll(element.localName)].indexOf(element)}`
}

/** The first sentences of a text, split by the browser's own segmenter in the document's language. */
function sentences(text: string, lang: string, count = 2, limit = 220) {
  const Segmenter = (Intl as unknown as {Segmenter?: new (lang: string, options: {granularity: "sentence"}) => {segment(text: string): Iterable<{segment: string}>}}).Segmenter
  if(!Segmenter) return text.slice(0, limit)
  let result = ""
  for(const {segment} of new Segmenter(lang, {granularity: "sentence"}).segment(text)) {
    if(result && result.length + segment.length > limit) break
    result += segment
    if(--count === 0) break
  }
  return normalize(result).slice(0, limit) || text.slice(0, limit)
}

function imageRatio(image: Element) {
  const width = pixels(image.getAttribute("width")) ?? pixels(styleValue(image, "width"))
  const height = pixels(image.getAttribute("height")) ?? pixels(styleValue(image, "height"))
  return width && height ? height / width : undefined
}

const widgetLabel = (tag: string) => {
  const words = tag.replace(/^webwriter-/, "").split("-").join(" ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Reads authored blocks in reading order, descending into containers and into widgets' own light DOM. */
function collect(elements: Element[], lang: string, limit: number, out: MiniatureBlock[] = [], depth = 0, within?: string) {
  for(const element of elements) {
    if(out.length >= limit && !containsImportant(element)) continue
    if(hidden(element) || skippedTags.has(element.localName)) continue
    const push = (block: MiniatureBlock) => out.push({...block, ...within ? {within} : {}, ...containsImportant(element) ? {important: true as const} : {}})
    const tag = element.localName
    const text = () => readableText(element)
    if(/^h[1-6]$/.test(tag)) { const value = text(); if(value) push({kind: "heading", level: Number(tag[1]), text: value.slice(0, 140)}) }
    else if(tag === "p") {
      const image = element.querySelector("img[src]"), math = element.querySelector("math")
      const outside = math ? element.cloneNode(true) as Element : undefined
      outside?.querySelectorAll("math").forEach(formula => formula.remove())
      // A paragraph holding only a formula is that formula; inline formulas stay part of the text.
      const value = outside && !readableText(outside) ? "" : text()
      const bold = normalize([...element.querySelectorAll("b, strong")].map(readableText).join(" "))
      // Authors often write a card's heading as a bold paragraph.
      if(value && value.length < 120 && bold === value) push({kind: "heading", level: 4, text: value})
      else if(value) push({kind: "text", text: sentences(value, lang)})
      else if(math) push({kind: "math", markup: cleanMath(math).outerHTML})
      else if(image) push({kind: "image", src: image.getAttribute("src")!, ratio: imageRatio(image)})
    }
    else if(tag === "ul" || tag === "ol" || tag === "menu") {
      const items = [...element.children].filter(item => item.localName === "li").map(item => readableText(item).slice(0, 90)).filter(Boolean).slice(0, 4)
      if(items.length) push({kind: "list", items})
    }
    else if(tag === "img" || tag === "picture") {
      const image = tag === "img" ? element : element.querySelector("img")
      const src = image?.getAttribute("src")
      if(image && src) push({kind: "image", src, ratio: imageRatio(image)})
    }
    else if(tag === "figure") {
      const caption = readableText(element.querySelector(":scope > figcaption")).slice(0, 120) || undefined
      const image = element.querySelector("img[src]")
      if(image) push({kind: "image", src: image.getAttribute("src")!, ratio: imageRatio(image), caption})
      else collect([...element.children].filter(child => child.localName !== "figcaption"), lang, limit, out, depth + 1, within)
    }
    else if(tag === "table") {
      const cells = [...element.querySelectorAll("td, th")]
      // A table that lays out prose reads as that prose; a data table keeps its grid.
      if(cells.some(cell => readableText(cell).length > 80)) {
        for(const cell of cells.filter(cell => readableText(cell)).slice(0, 4)) {
          if(cell.querySelector(":scope > :is(p, h1, h2, h3, h4, h5, h6, ul, ol, figure, img)")) collect([...cell.children], lang, limit, out, depth + 1, within)
          else push({kind: "text", text: sentences(readableText(cell), lang)})
        }
      }
      else {
        const rows = [...element.querySelectorAll("tr")].slice(0, 4).map(row => [...row.children].slice(0, 3).map(cell => readableText(cell).slice(0, 40)))
        if(rows.some(row => row.some(Boolean))) push({kind: "table", rows})
      }
    }
    else if(tag === "math") push({kind: "math", markup: cleanMath(element).outerHTML})
    else if(tag === "video" || tag === "audio") push({kind: "media", media: tag, poster: element.getAttribute("poster") || undefined})
    else if(tag === "details") push({kind: "details", summary: readableText(element.querySelector(":scope > summary")).slice(0, 90)})
    else if(tag === "pre") push({kind: "code", text: (element.textContent ?? "").split("\n").slice(0, 4).join("\n").slice(0, 160)})
    else if(tag.includes("-")) {
      // A widget appears as itself; its light-DOM text stands in until a snapshot shows what readers see.
      if(within) { if(depth < 6) collect([...element.children], lang, limit, out, depth + 1, within) }
      else {
        const key = widgetKey(element)
        push({kind: "widget", tag, label: widgetLabel(tag), key})
        collect([...element.children], lang, limit + 4, out, depth + 1, key)
      }
    }
    else if(containerTags.has(tag) || depth > 0) collect([...element.children], lang, limit, out, depth + 1, within)
  }
  return out
}

function colors(element: Element): MiniatureColors | undefined {
  const background = styleValue(element, "background-color"), color = styleValue(element, "color"), border = styleValue(element, "border-color")
  const dashed = styleValue(element, "border-style") === "dashed" || undefined
  return background || color || border || dashed ? {background, color, border, dashed} : undefined
}

function rgb(value: string | undefined) {
  if(!value) return undefined
  const hex = value.match(/^#([\da-f]{3}|[\da-f]{6})$/i)?.[1]
  if(hex) return (hex.length === 3 ? [...hex].map(digit => digit + digit) : hex.match(/../g)!).map(pair => Number.parseInt(pair, 16))
  const parts = value.match(/^rgba?\(([^)]+)\)$/i)?.[1].split(/[\s,/]+/).map(Number.parseFloat)
  return parts && parts.length >= 3 && (parts[3] ?? 1) > .5 ? parts.slice(0, 3) : undefined
}

/** The first saturated colour an author gave a heading, column, or note. */
function accentColor(body: Element) {
  for(const element of [body, ...body.querySelectorAll("[style*='color']")].slice(0, 400)) {
    for(const property of ["background-color", "color", "border-color"]) {
      const value = styleValue(element, property), channels = rgb(value)
      if(!channels) continue
      const max = Math.max(...channels), min = Math.min(...channels)
      if(max - min > 60 && max > 70 && min < 200) return value!
    }
  }
  return "#065986"
}

function canvasBox(element: Element): MiniatureBox | undefined {
  const inset = styleValue(element, "inset")?.split(/\s+/)
  const y = pixels(styleValue(element, "top")) ?? pixels(inset?.[0])
  const x = pixels(styleValue(element, "left")) ?? pixels(inset?.[3] ?? inset?.[1] ?? inset?.[0])
  if(x === undefined || y === undefined) return undefined
  const width = Math.max(1, pixels(styleValue(element, "width") ?? styleValue(element, "inline-size")) ?? 360)
  const height = Math.max(0, pixels(styleValue(element, "height") ?? styleValue(element, "block-size")) ?? 0)
  return {x, y, width, height}
}

/** Canvas items rarely store a height; estimate one from what they hold. */
function estimatedHeight(element: Element, blocks: MiniatureBlock[], width: number) {
  let height = 0
  for(const block of blocks) {
    const lines = (text: string, size: number) => Math.max(1, Math.ceil(text.length * size * .52 / Math.max(width - 24, 40)))
    if(block.kind === "heading") height += lines(block.text, block.level === 1 ? 44 : block.level === 2 ? 32 : 24) * (block.level === 1 ? 52 : 40) + 16
    else if(block.kind === "text") height += lines(block.text, 18) * 27 + 24
    else if(block.kind === "list") height += block.items.length * 30 + 16
    else if(block.kind === "image") height += width * (block.ratio ?? .66) + (block.caption ? 40 : 0)
    else if(block.kind === "table") height += block.rows.length * 38
    else if(block.kind === "media") height += width * .56
    else height += width * .6
  }
  return Math.max(height, element.localName === "p" ? 40 : 60)
}

const intersects = (a: MiniatureBox, b: MiniatureBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

/** A layout-aware summary of a document: what a miniature can show, read from structure alone. */
export function digestDocument(source: DocumentParts): DocumentDigest {
  const {documentElement, body} = source
  const head = source.head ?? documentElement.querySelector("head")
  let lang: string
  try { lang = Intl.getCanonicalLocales(documentElement.getAttribute("lang") || "en")[0] ?? "en" }
  catch { lang = "en" }
  const layout = documentLayoutMode(body as HTMLElement)
  const firstHeading = body.querySelector("h1, h2, h3")
  const title = normalize(head?.querySelector("title")?.textContent) || readableText(firstHeading)
  const description = normalize(head?.querySelector('meta[name="description"]')?.getAttribute("content"))
  const digest: DocumentDigest = {layout, lang, title, description, accent: accentColor(body), media: [], formulas: [], units: []}
  // Where the top of a miniature finds its media and formulas, in the order a reader meets them.
  let heroScope = (_selector: string): Element[] => []
  const flag = (element: Element) => containsImportant(element) ? {important: true as const} : {}

  if(layout === "board") {
    const columns = [...body.children].flatMap(child => layoutPrimitive(child) === "group" && !hidden(child) ? [...child.children] : [child])
      .filter(child => layoutPrimitive(child) === "column" && !hidden(child))
    digest.units = columns.filter((column, index) => index < 6 || containsImportant(column)).map(column => {
      const children = [...column.children]
      const heading = children.find(child => /^h[1-4]$/.test(child.localName))
      const rest = children.filter(child => child !== heading)
      const cards = rest.filter(child => layoutPrimitive(child) === "card" && !hidden(child))
      return {...flag(column), title: readableText(heading).slice(0, 80) || undefined, colors: colors(column), width: pixels(styleValue(column, "width")),
        blocks: cards.length ? [] : collect(rest, lang, 28),
        cards: cards.length ? cards.filter((card, index) => index < 8 || containsImportant(card)).map(card => ({blocks: collect([...card.children], lang, 8), colors: colors(card)})) : undefined}
    })
    heroScope = selector => columns.flatMap(column => [...column.querySelectorAll(selector)])
  }
  else if(layout === "slides") {
    const slides = [...body.children].filter(child => layoutPrimitive(child) === "viewport")
      .flatMap(viewport => [...viewport.children]).filter(child => layoutPrimitive(child) === "slide" && !hidden(child))
    digest.units = slides.filter((slide, index) => index < 12 || containsImportant(slide)).map(slide => {
      const blocks = collect([...slide.children], lang, 10)
      const heading = blocks.find(block => block.kind === "heading")
      return {...flag(slide), title: heading?.kind === "heading" ? heading.text : undefined, blocks: blocks.filter(block => block !== heading), colors: colors(slide)}
    })
    // The opening slide leads; slides marked important follow it into view.
    digest.units = [...digest.units.slice(0, 1), ...digest.units.slice(1).filter(unit => unit.important), ...digest.units.slice(1).filter(unit => !unit.important)]
    heroScope = selector => slides.flatMap(slide => [...slide.querySelectorAll(selector)])
  }
  else if(layout === "canvas") {
    const start = [...body.children].find(child => layoutPrimitive(child) === "startingView")
    const items = [...body.children].filter(child => child !== start && !hidden(child) && (child.localName === "svg" || !skippedTags.has(child.localName)))
      .map(element => ({element, box: canvasBox(element)})).filter((item): item is {element: Element, box: MiniatureBox} => Boolean(item.box))
    const read = items.map(item => ({...item, blocks: item.element.localName === "svg" ? [] : collect([item.element], lang, 6)}))
    for(const item of read) if(!item.box.height) item.box.height = item.element.localName === "svg" ? item.box.width / 2 : estimatedHeight(item.element, item.blocks, item.box.width)
    const content = read.filter(item => item.blocks.length)
    const viewport = densestViewport(content, 3200) ?? (start && canvasBox(start)) ?? densestViewport(read, 3200)
    digest.viewport = viewport
    if(viewport) {
      // Keep neighbours too: each format looks for its own region within this one.
      const reach = {x: viewport.x - viewport.width * .25, y: viewport.y - viewport.height * .25, width: viewport.width * 1.5, height: viewport.height * 1.5}
      for(const {box, blocks, element} of read) {
        if(!intersects(box, reach)) continue
        const shape = element.localName === "svg" ? canvasShape(element) : undefined
        if(!blocks.length && !shape) continue
        const z = Number.parseInt(styleValue(element, "z-index") ?? "0") || 0, rotate = Number.parseFloat(styleValue(element, "rotate") ?? "0") || 0
        digest.units.push({...flag(element), box, blocks, colors: colors(element), ...z ? {z} : {}, ...rotate ? {rotate} : {}, ...shape ? {shape} : {}})
      }
      const centre = {x: viewport.x + viewport.width / 2, y: viewport.y + viewport.height / 2}
      const distance = (element: Element) => {
        const box = items.find(item => item.element === element || item.element.contains(element))?.box
        return box ? Math.hypot(box.x + box.width / 2 - centre.x, box.y + box.height / 2 - centre.y) : Infinity
      }
      heroScope = selector => [...body.querySelectorAll(selector)].sort((a, b) => distance(a) - distance(b))
    }
  }
  else {
    digest.units = [{blocks: collect([...body.children], lang, 40)}]
    heroScope = selector => [...body.querySelectorAll(selector)]
  }

  digest.media = heroMedia(heroScope(mediaSelector))
  digest.formulas = heroFormulas(heroScope("math"))
  return digest
}

const mediaSelector = "img[src], video, audio"
const mediaSource = (element: Element) => element.getAttribute("src") || element.querySelector("source[src]")?.getAttribute("src") || ""
const inlineWrappers = new Set(["picture", "a", "span", "b", "strong", "i", "em", "u", "small", "mark", "sub", "sup", "label"])
const flowBlocks = new Set(["p", "div", "ul", "ol", "li", "dl", "table", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "section", "article", "aside",
  "header", "footer", "main", "nav", "details", "summary", "pre", "form", "fieldset", "figure", "figcaption"])

/** Media that stands on its own rather than being set within a line of text, like an icon in a sentence,
 * a list item, or a table cell. A picture beside paragraphs, or in a grid of pictures, stands on its own. */
function standalone(element: Element) {
  let block = element.parentElement
  while(block && inlineWrappers.has(block.localName)) block = block.parentElement
  if(!block || block.localName === "body") return true
  const line = block.cloneNode(true) as Element
  line.querySelectorAll("img, video, audio, picture").forEach(node => node.remove())
  for(const child of [...line.children]) if(flowBlocks.has(child.localName) || child.localName.includes("-")) child.remove()
  return !readableText(line)
}

function heroMedia(candidates: Element[]): HeroMedia[] {
  const media: HeroMedia[] = [], seen = new Set<string>()
  for(const element of candidates) {
    const src = mediaSource(element), marked = important(element)
    if(!src || seen.has(src) || hidden(element) || element.closest("math, svg") || !marked && (media.length >= 24 || !standalone(element))) continue
    const flag = marked ? {important: true as const} : {}
    if(element.localName === "img") {
      const ratio = imageRatio(element) ?? 1
      if(!marked && ((pixels(element.getAttribute("width")) ?? 999) < 160 || /^data:image\/svg/.test(src) || ratio <= .25 || ratio >= 2.5)) continue
      media.push({kind: "image", src, ...flag})
    }
    else if(element.localName === "video") media.push({kind: "video", src, poster: element.getAttribute("poster") || undefined, ...flag})
    else media.push({kind: "audio", src, ...flag})
    seen.add(src)

  }
  return media
}

const heroPicture = (media: HeroMedia) => media.kind === "image" ? media.blocked || media.textual && !media.important ? undefined : media.src
  : media.kind === "video" ? media.poster ?? media.frame : media.waveform

/** Pictures for the top of a miniature, from media only. Media marked important come first. Otherwise
 * images and video frames spread across the document, or one audio waveform. Pictures of text are left out,
 * and so are pictures whose site does not let a capture copy them, which would show as empty boxes. */
export function heroPictures(digest: DocumentDigest, limit = 6): string[] {
  const pictures = (media: HeroMedia[]) => media.map(heroPicture).filter((source): source is string => Boolean(source))
  const marked = pictures(digest.media.filter(media => media.important))
  if(marked.length) return marked.slice(0, limit)
  const visual = pictures(digest.media.filter(media => media.kind !== "audio"))
  const count = Math.min(limit, visual.length)
  if(count) return Array.from({length: count}, (_, index) => visual[Math.floor(index * visual.length / count)])
  return pictures(digest.media.filter(media => media.kind === "audio")).slice(0, 1)
}

const relations = new Set(["=", "<", ">", "≤", "≥", "≈", "≠", "≡", "∝", "→", "←", "↔", "⇌", "⇒", "⇔", "≃", "≅", "∼"])

/** Equations worth showing on their own: a relation between a few terms, like `T = 2π√(l/g)`, not a single
 * variable named in a sentence. Formulas marked important always count. */
function heroFormulas(candidates: Element[]): HeroFormula[] {
  const formulas: HeroFormula[] = [], seen = new Set<string>()
  for(const math of candidates) {
    const marked = important(math), text = normalize(math.textContent)
    if(!text || seen.has(text) || hidden(math) || math.parentElement?.closest("math")) continue
    const terms = math.querySelectorAll("mi, mn, mo, mtext").length
    const relation = [...math.querySelectorAll("mo")].some(operator => relations.has(normalize(operator.textContent)))
    if(!marked && (formulas.length >= 6 || terms < 4 || !relation)) continue
    const markup = cleanMath(math).outerHTML
    if(markup.length > 6000) continue
    seen.add(text)
    formulas.push({markup, ...marked ? {important: true as const} : {}})

  }
  return formulas
}

/** Every block of a digest, including those on board cards. */
export const digestBlocks = (digest: DocumentDigest) => digest.units.flatMap(unit => [...unit.blocks, ...unit.cards?.flatMap(card => card.blocks) ?? []])

type WidgetBlock = Extract<MiniatureBlock, {kind: "widget"}>
/** A snapshot reads as a picture when it is not mostly text, not a thin strip like a score bar, and not so
 * tall that it would shrink to a sliver at the top of a card. */
const pictureLike = (block: WidgetBlock) => !block.textual && (block.ratio === undefined || block.ratio >= .24 && block.ratio <= 1.5)

export type MiniatureHero =
  | {kind: "pictures", sources: string[]}
  | {kind: "widgets", shots: {src: string, ratio?: number}[]}
  | {kind: "formulas", markup: string[]}
  | {kind: "title", text: string}

/** The top of a miniature. Media come first. Without media, widgets drawn as pictures, then
 * equations, then the title. Elements marked important take the place of the others of their kind. */
export function miniatureHero(digest: DocumentDigest): MiniatureHero {
  const pictures = heroPictures(digest)
  if(pictures.length) return {kind: "pictures", sources: pictures}
  const drawn = digestBlocks(digest).filter((block): block is WidgetBlock & {snapshot: string} => block.kind === "widget" && Boolean(block.snapshot))
  const markedWidgets = drawn.filter(block => block.important)
  const widgets = (markedWidgets.length ? markedWidgets : drawn.filter(pictureLike))
    .filter((block, index, all) => all.findIndex(other => other.snapshot === block.snapshot) === index)
  if(widgets.length) return {kind: "widgets", shots: widgets.slice(0, 3).map(block => ({src: block.snapshot, ...block.ratio ? {ratio: block.ratio} : {}}))}
  const markedFormulas = digest.formulas.filter(formula => formula.important)
  const formulas = (markedFormulas.length ? markedFormulas : digest.formulas).map(formula => formula.markup)
  if(formulas.length) return {kind: "formulas", markup: formulas.slice(0, 2)}
  return {kind: "title", text: digest.title}
}

const shapeElements = new Set(["svg", "g", "rect", "circle", "ellipse", "line", "polyline", "polygon", "path"])
const shapeAttributes = new Set(["viewBox", "preserveAspectRatio", "points", "d", "x", "y", "width", "height", "rx", "ry", "cx", "cy", "r", "x1", "y1", "x2", "y2",
  "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "opacity", "fill-opacity", "stroke-opacity", "transform", "vector-effect"])

/** Arrows and outlines keep their drawing as an image; empty styled SVGs become panels. Only plain shapes and paint survive. */
function canvasShape(svg: Element): MiniatureShape | undefined {
  const radius = pixels(styleValue(svg, "border-radius")), shadow = Boolean(styleValue(svg, "box-shadow")) || undefined
  const shapes = [...svg.children].filter(element => element.namespaceURI === svg.namespaceURI && shapeElements.has(element.localName))
  if(!shapes.length) return styleValue(svg, "background-color") || styleValue(svg, "border-color") ? {radius, shadow} : undefined
  const clean = (element: Element): string => {
    const attributes = [...element.attributes].filter(({name, value}) =>
      shapeAttributes.has(name) && /^[a-z\d\s#+.,%()/-]*$/i.test(value) && !/url|\/\*/i.test(value))
      .map(({name, value}) => ` ${name}="${value.replace(/[&"<]/g, character => `&#${character.charCodeAt(0)};`)}"`).join("")
    const children = [...element.children].filter(child => child.namespaceURI === svg.namespaceURI && shapeElements.has(child.localName)).map(clean).join("")
    return `<${element.localName}${attributes}${element.localName === "svg" ? ' xmlns="http://www.w3.org/2000/svg"' : ""}>${children}</${element.localName}>`
  }
  const markup = clean(svg)
  return markup.length <= 12_000 ? {src: `data:image/svg+xml,${encodeURIComponent(markup)}`, radius, shadow} : undefined
}

/** Images also appear in the hero, so the frame leans towards widgets and text-rich items. */
const blockWeight: Partial<Record<MiniatureBlock["kind"], number>> = {image: 2, media: 2.5, widget: 3, table: 2, math: 2, heading: 1.5, text: 1.2, list: 1.2}
const overlap = (a: MiniatureBox, b: MiniatureBox) =>
  Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))

/** A canvas is often wider than any frame. Show the window, at a readable scale, that holds the most content. */
export function densestViewport(items: {box: MiniatureBox, blocks: MiniatureBlock[]}[], width = 2000, aspect = 1.3): MiniatureBox | undefined {
  if(!items.length) return undefined
  const height = width / aspect
  // Marked items pull the window towards them, ahead of everything else.
  const weighted = items.map(({box, blocks}) => ({box, area: Math.max(1, box.width * box.height),
    weight: Math.max(...blocks.map(block => blockWeight[block.kind] ?? 1)) + .4 * (blocks.length - 1) + (blocks.some(block => block.important) ? 12 : 0)}))
  let best: MiniatureBox | undefined, bestScore = -1
  for(const {box} of weighted) {
    const xs = [box.x - 60, box.x + box.width + 60 - width], ys = [box.y - 60, box.y + box.height + 60 - height]
    for(const view of xs.flatMap(x => ys.map(y => ({x, y, width, height})))) {
      const score = weighted.reduce((sum, item) => {
        const visible = overlap(item.box, view) / item.area
        return sum + item.weight * (visible > .95 ? 1 : visible * .3)
      }, 0)
      if(score > bestScore) [best, bestScore] = [view, score]
    }
  }
  // Frame what is mostly inside that window, so the content fills the miniature.
  const inside = weighted.filter(item => overlap(item.box, best!) / item.area >= .5).map(item => item.box)
  if(!inside.length) return best
  const left = Math.min(...inside.map(box => box.x)) - 40, top = Math.min(...inside.map(box => box.y)) - 40
  const right = Math.max(...inside.map(box => box.x + box.width)) + 40, bottom = Math.max(...inside.map(box => box.y + box.height)) + 40
  // Keep the window's proportions and shrink it as far as the content allows. Content starts at
  // the top, like a page; spare room stays below it.
  const scale = Math.max(.6, (right - left) / width, (bottom - top) / height)
  return {x: (left + right - width * scale) / 2, y: top, width: width * scale, height: height * scale}
}

const clampLines = (lines: number) => `--lines: ${Math.max(1, lines)}`
const greek = (widths: number[]) => widths.map(width => html`<i class="greek" style=${`inline-size: ${width}%`}></i>`)

function math(markup: string) {
  const template = document.createElement("template")
  template.innerHTML = markup
  const parsed = template.content.firstElementChild
  return parsed?.localName === "math" ? cleanMath(parsed) : nothing
}

/** An SVG mark, since snapdom drops pseudo-elements here and a CSS triangle would vanish from the capture. */
const play = html`<svg class="play" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 .5 10 5 2 9.5z"/></svg>`
const mediaMark = (media: "video" | "audio", poster?: string, fill = false) => media === "audio" && !poster
  ? html`<div class=${`audio${fill ? " fill" : ""}`}>${play}<i></i></div>`
  : html`<div class=${`video${fill ? " fill" : ""}`}>${poster ? html`<img src=${poster} alt="">` : nothing}<i>${play}</i></div>`

const widgetIcon = html`<span class="glyph">${unsafeSVG(puzzleIcon)}</span>`

/** A widget's snapshot replaces the text read from inside it; without one, that text stands in, else its name. */
export function visibleBlocks(blocks: MiniatureBlock[]) {
  const drawn = new Set(blocks.flatMap(block => block.kind === "widget" && block.snapshot ? [block.key] : []))
  const textual = new Set(blocks.flatMap(block => block.within ? [block.within] : []))
  return blocks.filter(block => block.within ? !drawn.has(block.within) : block.kind !== "widget" || block.snapshot || !textual.has(block.key))
}

/** One block in a flowing column (document page, board card, slide). */
function flowBlock(block: MiniatureBlock, lines = 3): TemplateResult | typeof nothing {
  switch(block.kind) {
    case "heading": return block.level <= 2 ? html`<h4 class="clamp" style=${clampLines(2)}>${block.text}</h4>` : html`<h5 class="clamp" style=${clampLines(2)}>${block.text}</h5>`
    case "text": return html`<p class="clamp" style=${clampLines(lines)}>${block.text}</p>`
    case "list": return html`<ul>${block.items.slice(0, 3).map(item => html`<li class="clamp" style=${clampLines(1)}>${item}</li>`)}</ul>`
    case "image": return html`<figure><img src=${block.src} alt="" style=${block.ratio ? `aspect-ratio: ${1 / block.ratio}` : nothing}>${block.caption ? html`<figcaption class="clamp" style=${clampLines(1)}>${block.caption}</figcaption>` : nothing}</figure>`
    case "math": return html`<div class="formula">${math(block.markup)}</div>`
    case "table": return html`<table class="data">${block.rows.map((row, index) => html`<tr>${row.map(cell => index ? html`<td>${cell}</td>` : html`<th>${cell}</th>`)}</tr>`)}</table>`
    case "media": return mediaMark(block.media, block.poster)
    case "widget": return block.snapshot ? html`<figure class="shot"><img src=${block.snapshot} alt=""></figure>`
      : html`<div class="widget">${widgetIcon}<span class="clamp" style=${clampLines(1)}>${block.label}</span>${greek([90, 64])}</div>`
    case "code": return html`<pre class="code">${block.text}</pre>`
    case "details": return html`<div class="disclosure clamp" style=${clampLines(1)}>${block.summary}</div>`
  }
}

/** Keeps the page readable: after two paragraphs in a row, further text becomes placeholder lines.
 * Marked blocks always make the page, in their place; the rest fill it in reading order. */
function pageBlocks(blocks: MiniatureBlock[], title: string, limit: number) {
  const candidates = visibleBlocks(blocks).filter(block => !(block.kind === "heading" && normalize(block.text) === title))
  const kept = new Set(candidates.filter(block => block.important).slice(0, limit))
  let images = 0
  for(const block of candidates) {
    if(kept.size >= limit) break
    if(block.kind === "image" && !block.important && ++images > 2) continue
    kept.add(block)
  }
  let paragraphs = 0
  return candidates.filter(block => kept.has(block)).map(block => {
    paragraphs = block.kind === "text" ? paragraphs + 1 : 0
    return block.kind === "text" && paragraphs > 2 && !block.important ? html`<div class="lines">${greek([96, 88, 70])}</div>` : flowBlock(block)
  })
}

function documentMini(digest: DocumentDigest) {
  return html`<div class="sheet"><h4 class="title">${digest.title}</h4>${pageBlocks(digest.units[0]?.blocks ?? [], digest.title, 14)}</div>`
}

/** Board cards: native cards when the board has them, otherwise one card per heading. */
function boardCards(unit: MiniatureUnit): MiniatureCard[] {
  if(unit.cards) return unit.cards
  const cards: MiniatureCard[] = []
  for(const block of unit.blocks) {
    if(block.kind === "heading" || !cards.length) cards.push({blocks: []})
    cards[cards.length - 1].blocks.push(block)
  }
  return cards
}

/** What a small note shows of its blocks, in their order: a heading, one image, up to two texts, and one other thing. */
function noteBlocks(all: MiniatureBlock[]) {
  const visible = visibleBlocks(all)
  // Marked blocks are picked first within each kind.
  const blocks = [...visible.filter(block => block.important), ...visible.filter(block => !block.important)]
  const pick = (kind: MiniatureBlock["kind"]) => blocks.find(block => block.kind === kind)
  const chosen = new Set([pick("heading"), pick("image"), ...blocks.filter(block => block.kind === "text").slice(0, 2),
    pick("widget") ?? pick("media") ?? pick("table") ?? pick("math") ?? pick("list") ?? pick("details"), ...blocks.filter(block => block.important)])
  return visible.filter(block => chosen.has(block))
}

const paint = ({background, color, border, dashed}: MiniatureColors = {}) =>
  [background && `background-color: ${background}`, color && `color: ${color}`, border && `border-color: ${border}`, dashed && "border-style: dashed; border-width: 1.5px; box-shadow: none"].filter(Boolean).join("; ")

function boardCard(card: MiniatureCard) {
  const blocks = noteBlocks(card.blocks)
  if(!blocks.length) return nothing
  const [first] = blocks
  return html`<div class="note" style=${paint(card.colors)}>${blocks.map(block => block === first && block.kind === "heading"
    ? html`<b class="clamp" style=${clampLines(2)}>${block.text}</b>` : flowBlock(block, 5))}</div>`
}

const columnStyle = (unit: MiniatureUnit, width: number) => `inline-size: ${width}px; ${paint(unit.colors)}`

const columnWidth = (unit: MiniatureUnit) => Math.round(Math.min(150, Math.max(104, (unit.width ?? 600) * .17)))
const pictureWeight = (block: MiniatureBlock) => (block.important ? 12 : 0)
  + (block.kind === "image" ? 3 : block.kind === "widget" && block.snapshot ? 1.5 : block.kind === "media" ? 2 : block.kind === "widget" || block.kind === "table" ? 1 : .2)

/** A board is wider than the frame. Start at its first column, unless a later run of columns has clearly more pictures and drawn widgets. */
export function boardWindow(units: MiniatureUnit[]) {
  let best = 0, bestScore = -1, first = 0
  for(let start = 0; start < units.length; start++) {
    let left = 0, score = 0
    for(const unit of units.slice(start)) {
      if(left > miniatureWidth) break
      const width = columnWidth(unit)
      const visible = Math.min(1, (miniatureWidth - left) / width)
      score += visible * visibleBlocks([...unit.blocks, ...unit.cards?.flatMap(card => card.blocks) ?? []]).reduce((sum, block) => sum + pictureWeight(block), 0)
      left += width + 6
    }
    if(start === 0) first = score
    if(score > bestScore + .5) [best, bestScore] = [start, score]
  }
  // A board reads from its first column; leave it only for clearly more to see.
  return bestScore >= first * 2 + 2 ? best : 0
}

function boardMini(digest: DocumentDigest) {
  let left = 0
  const start = boardWindow(digest.units)
  return html`<div class=${`lanes${start ? " later" : ""}`}>${digest.units.slice(start).map(unit => {
    if(left > miniatureWidth) return nothing
    const width = columnWidth(unit)
    left += width + 6
    const cards = boardCards(unit)
    const marked = (card: MiniatureCard) => card.blocks.some(block => block.important)
    const shown = [...cards.filter(marked), ...cards.filter(card => !marked(card))].slice(0, 5)
    return html`<section class="column" style=${columnStyle(unit, width)}>
      ${unit.title ? html`<h5 class="clamp" style=${clampLines(2)}>${unit.title}</h5>` : nothing}
      ${shown.map(boardCard)}
    </section>`
  })}</div>`
}

function slide(unit: MiniatureUnit | undefined, small = false) {
  if(!unit) return html`<div class="slide empty"></div>`
  const blocks = visibleBlocks(unit.blocks)
  const image = blocks.find(block => block.kind === "image") as Extract<MiniatureBlock, {kind: "image"}> | undefined
  const rest = blocks.filter(block => block !== image && block.kind !== "heading").slice(0, small ? 1 : 3)
  return html`<div class=${`slide${small ? " small" : ""}`} style=${unit.colors?.background ? `background-color: ${unit.colors.background}` : nothing}>
    ${unit.title ? html`<b class="clamp" style=${clampLines(2)}>${unit.title}</b>` : nothing}
    <div class=${`slide-body${image ? " split" : ""}`}><div>${small ? greek([90, 70, 80]) : rest.map(block => flowBlock(block, 3))}</div>${image ? html`<img src=${image.src} alt="">` : nothing}</div>
  </div>`
}

function slidesMini(digest: DocumentDigest) {
  const [first, ...rest] = digest.units
  return html`<div class="deck">${slide(first)}<div class="strip">${[0, 1, 2].map(index => slide(rest[index], true))}</div></div>`
}

/** Fits the starting view to the frame's proportions, growing the shorter side around its centre. */
function fitViewport(viewport: MiniatureBox, aspect: number): MiniatureBox {
  const ratio = viewport.width / viewport.height
  if(ratio > aspect) {
    const height = viewport.width / aspect
    return {...viewport, y: viewport.y - (height - viewport.height) / 2, height}
  }
  const width = viewport.height * aspect
  return {...viewport, x: viewport.x - (width - viewport.width) / 2, width}
}

function canvasTile(unit: MiniatureUnit, width: number, height: number, scale: number) {
  const blocks = visibleBlocks(unit.blocks)
  const [first] = blocks
  if(width < 14 || height < 8 || !first) return html`<i class="greek block"></i>`
  if(blocks.length === 1) {
    if(first.kind === "image") return html`<img class="fill" src=${first.src} alt="">`
    if(first.kind === "media") return mediaMark(first.media, first.poster, true)
    if(first.kind === "widget" && first.snapshot) return html`<img class="fill shot-fill" src=${first.snapshot} alt="">`
    if(first.kind === "widget") return html`<div class="widget fill">${widgetIcon}<span class="clamp" style=${clampLines(2)}>${first.label}</span></div>`
    if(first.kind === "heading") {
      const size = Math.min(26, Math.max(8.5, (first.level === 1 ? 44 : first.level === 2 ? 32 : 24) * scale))
      return html`<b class="clamp heading" style=${`font-size: ${size}px; ${clampLines(Math.floor(height / (size * 1.15)))}`}>${first.text}</b>`
    }
    if(first.kind === "text") return html`<p class="clamp" style=${clampLines(Math.floor((height - 6) / 10))}>${first.text}</p>`
  }
  return noteBlocks(blocks).map(block => flowBlock(block, Math.max(2, Math.floor(height / 30))))
}

function canvasMini(digest: DocumentDigest, aspect: number) {
  if(!digest.viewport) return nothing
  const units = digest.units.filter((unit): unit is MiniatureUnit & {box: MiniatureBox} => Boolean(unit.box))
  const view = fitViewport(densestViewport(units.filter(unit => unit.blocks.length), 1700, aspect) ?? digest.viewport, aspect)
  const scale = miniatureWidth / view.width
  // Items cut by the frame look broken; draw only what is mostly inside.
  const visible = units.filter(unit => overlap(unit.box, view) >= .9 * unit.box.width * unit.box.height).sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
  return html`<div class="space" style=${`block-size: ${miniatureWidth / aspect}px`}>${visible.map(unit => {
    const {x, y, width, height} = unit.box
    const w = width * scale, shown = visibleBlocks(unit.blocks)
    // A heading's tile needs at least one legible line, even where the canvas left it less room.
    const headingSize = shown.length === 1 && shown[0].kind === "heading" ? Math.min(26, Math.max(8.5, (shown[0].level === 1 ? 44 : shown[0].level === 2 ? 32 : 24) * scale)) : 0
    const h = Math.max(height * scale, headingSize * 1.25 + 4)
    const place = [`inset: ${(y - view.y) * scale}px auto auto ${(x - view.x) * scale}px`, `inline-size: ${w}px`, `block-size: ${h}px`, unit.rotate && `rotate: ${unit.rotate}deg`]
    if(unit.shape) return html`<div class=${`shape${unit.shape.shadow ? " raised" : ""}`} style=${[...place, paint(unit.colors), unit.shape.radius && `border-radius: ${unit.shape.radius * scale}px`].filter(Boolean).join("; ")}>${unit.shape.src ? html`<img src=${unit.shape.src} alt="">` : nothing}</div>`
    const single = shown.length === 1 && ["image", "media", "widget"].includes(shown[0].kind)
    return html`<div class=${`tile${single ? " bare" : ""}${unit.colors?.background ? " filled" : ""}`} style=${[...place, paint(unit.colors)].filter(Boolean).join("; ")}>${canvasTile(unit, w, h, scale)}</div>`
  })}</div>`
}

function layoutMini(digest: DocumentDigest, aspect: number) {
  if(digest.layout === "board") return boardMini(digest)
  if(digest.layout === "slides") return slidesMini(digest)
  if(digest.layout === "canvas") return canvasMini(digest, aspect)
  return documentMini(digest)
}

/** White reads on dark accents, dark text on light ones. */
function inkOn(color: string) {
  const linear = (channel: number) => channel / 255 <= .04045 ? channel / 255 / 12.92 : ((channel / 255 + .055) / 1.055) ** 2.4
  const [red, green, blue] = (rgb(color) ?? [6, 89, 134]).map(linear)
  return .2126 * red + .7152 * green + .0722 * blue > .21 ? "#172033" : "#fff"
}

/** Equations start at a size estimated from their length; `fitFormulas` corrects it once they are laid out. */
const formulaLength = (markup: string) => Math.max(3, markup.replace(/<[^>]*>/g, "").replace(/\s+/g, "").length)

/** Shrinks the equations at the top of a miniature until each fits its cell, keeping equations side by side
 * at one size. Run it once the miniature is laid out, before it is captured. */
export function fitFormulas(root: ParentNode) {
  for(const top of root.querySelectorAll<HTMLElement>(".formulas")) {
    const formulas = [...top.querySelectorAll<HTMLElement>(":scope > div > math")]
    formulas.forEach(formula => formula.style.removeProperty("font-size"))
    // The largest size at which each equation fits; all of them take the smallest.
    const fitting = formulas.map(formula => {
      const room = formula.parentElement!.getBoundingClientRect(), {width, height} = formula.getBoundingClientRect()
      const size = Number.parseFloat(getComputedStyle(formula).fontSize) || 28
      return width && height ? size * Math.min(1, (room.width - 8) / width, (room.height - 8) / height) : size
    })
    if(fitting.length) formulas.forEach(formula => formula.style.fontSize = `${Math.max(8, Math.min(...fitting))}px`)
  }
}

function hero(top: MiniatureHero, accent: string) {
  switch(top.kind) {
    case "pictures": {
      const sources = top.sources
      return sources.length > 1
        ? html`<div class="hero"><div class="gallery" style=${`grid-template-columns: repeat(${sources.length}, 1fr)`}>${sources.map(source => html`<img src=${source} alt="">`)}</div></div>`
        : html`<div class="hero"><img src=${sources[0]} alt=""></div>`
    }
    case "widgets": {
      const shots = top.shots
      // As tall as the snapshots need side by side, between a banner and half the card's width.
      const across = shots.reduce((sum, shot) => sum + 1 / (shot.ratio ?? .6), 0)
      return html`<div class="hero shots" style=${`aspect-ratio: ${Math.min(27 / 8, Math.max(2, across)).toFixed(3)}`}>${shots.map(shot => html`<div><img src=${shot.src} alt=""></div>`)}</div>`
    }
    case "formulas": return html`<div class="hero formulas">${top.markup.map(markup => html`<div style=${`--length: ${formulaLength(markup)}`}>${math(markup)}</div>`)}</div>`
    case "title": return html`<div class="hero cover" style=${`color: ${inkOn(accent)}`}><b class="clamp" style=${clampLines(3)}>${top.text}</b></div>`
  }
}

/** Draw a document card from its layout and visible content. */
export function documentMiniature(digest: DocumentDigest) {
  const {width, height} = miniatureCardSize
  const style = `inline-size: ${width}px; block-size: ${height}px; --miniature-zoom: ${(width - 22) / miniatureWidth}; --accent: ${digest.accent}`
  const top = miniatureHero(digest)
  return html`<div class="format card" lang=${digest.lang} style=${style}>
    ${hero(top, digest.accent)}
    ${top.kind === "title" ? nothing : html`<h2 class="title clamp" style=${clampLines(2)}>${digest.title}</h2>`}
    <div class=${`frame ${digest.layout}`}><div class="mini">${layoutMini(digest, 1.15)}</div></div>
  </div>`
}

export const documentMiniatureStyles = css`
  .format {position: relative; display: flex; flex-direction: column; box-sizing: border-box; overflow: hidden; background: #fff; color: #373c44; font-family: system-ui, sans-serif; line-height: 1.5; text-align: start}
  .format * {box-sizing: border-box}
  .format.card {border: 1px solid #dfe5ed; border-radius: 4px}
  .hero {position: relative; flex: none; aspect-ratio: 27 / 8; overflow: hidden; background: #e9eff6}
  .hero > img {display: block; inline-size: 100%; block-size: 100%; object-fit: cover}
  .gallery {display: grid; gap: 2px; block-size: 100%; background: #fff}
  .gallery img {display: block; inline-size: 100%; block-size: 100%; min-inline-size: 0; object-fit: cover}
  .shots {display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 6px; padding: 7px; background: color-mix(in srgb, var(--accent) 8%, #f4f6f9)}
  .shots > div {position: relative; min-inline-size: 0; overflow: hidden; border-radius: 4px; background: #fff; box-shadow: 0 1px 3px #1f2d3d26}
  .shots img {position: absolute; inset: 4px; inline-size: calc(100% - 8px); block-size: calc(100% - 8px); object-fit: contain}
  .formulas {display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; padding-inline: 8px; background: color-mix(in srgb, var(--accent) 9%, #fff); color: color-mix(in srgb, var(--accent) 55%, #172033)}
  .formulas > div {display: grid; place-items: center; min-inline-size: 0; overflow: hidden; container-type: size}
  .formulas math {font-family: "STIX Two Math", "Latin Modern Math", "Cambria Math", math; font-size: min(28px, calc(100cqi / (var(--length) * .55)), 30cqb); math-style: normal; white-space: nowrap}
  .cover {display: flex; align-items: flex-end; padding: 12px 16px; background: linear-gradient(135deg, var(--accent), color-mix(in srgb, var(--accent) 72%, #000))}
  .cover b {font-size: 1.45rem; line-height: 1.12; letter-spacing: -.02em}
  .title {flex: none; margin: 0; padding: .6rem .9rem .55rem; color: #172033; font-size: 1.25rem; line-height: 1.15; letter-spacing: -.02em}
  .clamp {display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: var(--lines, 3); overflow: hidden}

  .frame {position: relative; flex: 1; min-block-size: 0; margin: 0 10px; overflow: hidden; border: 1px solid #d5dee8; border-block-end: 0; border-radius: 8px 8px 0 0; background: #fff}
  .frame.canvas {background: radial-gradient(#cbd6e3 .8px, transparent .9px) 0 0 / 10px 10px #f6f8fb}
  .frame.board {background: #edf1f5}
  .frame.board::after {content: ""; position: absolute; inset-block: 0; inset-inline-end: 0; inline-size: 22px; background: linear-gradient(90deg, #edf1f500, #edf1f5); pointer-events: none}
  .frame.document {background: #e6ebf1}
  .frame.slides {background: #dfe5ed}
  .mini {position: absolute; inset-block-start: 0; inset-inline-start: 0; inline-size: ${miniatureWidth}px; block-size: 60rem; zoom: var(--miniature-zoom, 1); color: #2f3742; font-size: 7.4px; line-height: 1.36; overflow-wrap: break-word}
  .mini p {margin: 0 0 .5em}
  .mini p:last-child {margin-block-end: 0}
  .mini h4 {margin: 0 0 5px; color: #1d2b3c; font-size: 10px; line-height: 1.2}
  .mini h5 {margin: 0 0 4px; color: #1d2b3c; font-size: 8.4px; line-height: 1.2}
  .mini ul {margin: 0 0 .5em; padding-inline-start: 1.1em}
  .mini figure {margin: 0 0 5px}
  .mini img {display: block; inline-size: 100%; max-block-size: 70px; object-fit: cover; border-radius: 2px}
  .mini figcaption {margin-block-start: 2px; color: #5d6b7c; font-size: 6.4px}
  .mini math {font-family: "STIX Two Math", "Latin Modern Math", "Cambria Math", math; font-size: 1.1em; math-style: normal}
  .formula {margin: 3px 0 6px; text-align: center}
  .greek {display: block; block-size: 3px; margin-block: 3px 4px; border-radius: 2px; background: currentColor; opacity: .16}
  .greek.block {block-size: 100%; margin: 0}
  .lines {margin-block-end: 5px}
  .data {inline-size: 100%; margin-block-end: 5px; border-collapse: collapse; font-size: 6.6px}
  .data :is(th, td) {padding: 1.5px 3px; border: 1px solid #dfe5ed; text-align: start; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; max-inline-size: 0}
  .data th {background: #f2f5f9}
  .widget {display: grid; grid-template-columns: auto 1fr; align-items: center; column-gap: 4px; margin-block-end: 5px; padding: 4px 5px; border: 1px solid #c8d4e1; border-radius: 4px; background: #f7f9fc; color: #2c4a66; font-weight: 650}
  .widget .greek {grid-column: 1 / -1; margin-block: 2px 0}
  .widget .glyph {display: grid; inline-size: 12px; block-size: 12px; object-fit: contain}
  .widget .glyph svg {inline-size: 100%; block-size: 100%; stroke-width: 1.8}
  .widget.fill {display: flex; flex-direction: column; justify-content: center; gap: 3px; block-size: 100%; margin: 0; text-align: center}
  .widget.fill .glyph {inline-size: 22px; block-size: 22px; opacity: .7}
  .video {position: relative; display: grid; place-items: center; block-size: 46px; margin-block-end: 5px; overflow: hidden; border-radius: 3px; background: linear-gradient(135deg, #2c4c63, #5f8a73)}
  .video > img {position: absolute; inset: 0; block-size: 100%; max-block-size: none}
  .video i {position: relative; display: grid; place-items: center; inline-size: 20px; block-size: 20px; border-radius: 50%; background: #0009}
  .video .play {inline-size: 9px; block-size: 9px; margin-inline-start: 2px; fill: #fff}
  .audio {display: flex; align-items: center; gap: 4px; block-size: 14px; margin-block-end: 5px; padding-inline: 6px; border-radius: 999px; background: #f1f3f4}
  .audio .play {flex: none; inline-size: 7px; block-size: 7px; fill: #3c4043}
  .audio i {flex: 1; block-size: 2px; border-radius: 1px; background: #c4c7ca}
  .fill {block-size: 100%; max-block-size: none; margin: 0}
  .code {margin: 0 0 5px; padding: 4px 5px; border-radius: 3px; background: #1f2937; color: #e5e7eb; font: 6.2px/1.35 ui-monospace, Menlo, monospace; white-space: pre-wrap; overflow: hidden}
  .disclosure {margin-block-end: 5px; padding: 3px 6px; border: 1px dashed #a6b2c2; border-radius: 6px; font-weight: 600}
  .disclosure::before {content: "▸ "; color: #5d6b7c}

  .sheet {position: absolute; inset-inline: 14px; inset-block: 10px 0; padding: 10px 11px; background: #fff; box-shadow: 0 1px 5px #1f2d3d22}
  .sheet h4.title {padding: 0; color: var(--accent); font-size: 11.5px; font-weight: 600; letter-spacing: 0}

  .lanes {position: absolute; inset-block-start: 8px; inset-inline-start: 8px; display: flex; gap: 6px; align-items: flex-start}
  .frame.board:has(.lanes.later)::before {content: ""; position: absolute; z-index: 1; inset-block: 0; inset-inline-start: 0; inline-size: 10px; background: linear-gradient(270deg, #edf1f500, #edf1f5); pointer-events: none}
  .column {flex: none; padding: 5px; border: 1px solid #fff; border-radius: 6px; background: #fff; box-shadow: 0 1px 3px #0001}
  .column > h5 {margin: 1px 2px 5px; color: inherit}
  .note {margin-block-end: 5px; padding: 6px; border-radius: 6px; background: #fff; color: #2f3742; box-shadow: 0 1px 3px #0002}
  .note > b {display: block; margin-block-end: 3px; color: #1d2b3c}
  .note img {max-block-size: 44px; margin-block-end: 3px}
  .shot img {max-block-size: 96px; object-fit: contain; object-position: top; border: 1px solid #e3e8ef; background: #fff}
  .note .shot img {max-block-size: 72px}
  img.shot-fill {object-fit: contain; background: #fff}
  .shape {position: absolute}
  .shape.raised {box-shadow: 0 1px 3px #1f2d3d33}
  .shape img {display: block; inline-size: 100%; block-size: 100%; max-block-size: none; object-fit: fill; border-radius: 0}

  .deck {position: absolute; inset: 10px 12px 0; display: grid; gap: 7px; align-content: start}
  .slide {position: relative; aspect-ratio: 16 / 9; padding: 9px 10px; overflow: hidden; border-radius: 3px; background: #fff; box-shadow: 0 1px 4px #1f2d3d33}
  .slide > b {display: block; margin-block-end: 5px; color: #1d2b3c; font-size: 11px; line-height: 1.15}
  .slide.small {padding: 4px 5px}
  .slide.small > b {margin-block-end: 2px; font-size: 5px}
  .slide.empty {background: #ffffff80; box-shadow: none}
  .slide-body.split {display: grid; grid-template-columns: 1fr 42%; gap: 6px}
  .slide-body img {block-size: 100%; max-block-size: 80px}
  .slide.small .slide-body img {max-block-size: 22px}
  .slide.small .greek {block-size: 1.5px; margin-block: 1.5px}
  .strip {display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px}

  .space {position: relative; inline-size: ${miniatureWidth}px; overflow: hidden}
  .tile {position: absolute; padding: 4px; overflow: hidden; border-radius: 4px; background: #fff; box-shadow: 0 1px 3px #1f2d3d24}
  .tile.bare {padding: 0; box-shadow: 0 1px 3px #1f2d3d33}
  .tile:not(.filled):has(> .heading) {background: none; box-shadow: none}
  .tile:has(> .heading) {padding: 2px 4px}
  .tile .heading {display: -webkit-box; color: inherit; line-height: 1.12; letter-spacing: -.01em}
  .tile img.fill {block-size: 100%; border-radius: 0}
`
