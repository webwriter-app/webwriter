/**
 * What an AI may write into a document: the elements, marks, link kinds,
 * layouts and styles that authors can make with WebWriter's own controls, and
 * the checks that keep a proposal within them. The briefs follow the ribbon's
 * definitions (insertion.ts, sections.ts, marks.ts, links.ts, element-styles.ts);
 * ai-authoring.test.ts fails when the ribbon offers an element without a brief.
 */
import {deliberatelyUnsupportedInsertionTags, insertionMenuItems} from "./insertion"
import {markOptions} from "./marks"
import {elementStylePropertyNameSet} from "./element-styles"
import {documentThemeOptions} from "./document-theme-options"
import {formElementTypes} from "./form"
import {boardClass, canvasClass, layoutPrimitive, layoutPrimitives, slideClass, slideHeight, slidesClass, slideWidth, type DocumentLayoutMode} from "./document-layout"

/** How to use each element the ribbon inserts, by tag. */
export const aiElementBriefs: Record<string, string> = {
  p: "Body text, one idea per paragraph. Never use empty paragraphs or <br> for spacing.",
  h1: "The document title, once, at the top.",
  h2: "Headings structure the document and its outline: h2 for major parts, h3–h6 for subsections, in order without skipping a level. Use them instead of wrapper elements or bold paragraphs.",
  hr: "A thematic break between major parts.",
  ul: "<ul> of <li> for items without order. Markers: list-style-type disc, circle, square or none.",
  ol: "<ol> of <li> for steps and sequences. Numbering: list-style-type decimal, decimal-leading-zero, lower-alpha, upper-alpha, lower-roman, upper-roman or none, and the start and reversed attributes. Never type numbers into the items.",
  details: "<details><summary>Label</summary>…</details> for content learners open when they need it: hints, solutions, background.",
  table: "Data in rows and columns: <table> with an optional <caption>, a <thead> row of <th> and a <tbody> of <td>. Never for page layout.",
  picture: "Image: <picture><img src=\"…\" alt=\"…\"></picture>. Use only an image address from the document, the request or search_media, or copy an attached image's attachment: reference into src. Always describe the image in alt.",
  svg: "Graphic: inline <svg viewBox=\"…\"> with basic shapes (rect, circle, ellipse, line, polyline, polygon, path, text) and fill/stroke attributes, for a simple drawing. Prefer an available widget that represents the content (chart, map, diagram, timeline).",
  audio: "<audio controls src=\"…\"> with an address the author supplied or search_media found, or the attachment: reference for an audio file the author attached.",
  iframe: "Website: <iframe src=\"https://…\" title=\"…\"> embeds a page, such as a video platform's embed address. Use only addresses the author supplied or that are certain to exist.",
  video: "<video controls src=\"…\"> with an address the author supplied or search_media found, or the attachment: reference for a video the author attached; <track> for captions.",
  math: "Formula: MathML <math> inside text, or <math display=\"block\"> for a formula on its own line, with mi, mn, mo, mrow, mfrac, msqrt, mroot, msup, msub, msubsup, munderover and mtable. Never write formulas as images or as TeX source.",
  blockquote: "A quotation, with cite=\"…\" naming the source address when it is known.",
  figure: "<figure> around an image, graphic, table, formula or code, with a <figcaption> that describes it. Caption numbering (Fig. 1) is a document setting: do not type numbers or \"Figure:\" into captions.",
}

/** Tags that share a brief with another tag. */
const sharedBriefs: Record<string, string> = {h3: "h2", h4: "h2", h5: "h2", h6: "h2"}

/** The tags the ribbon inserts, from its insertion menu. */
export const ribbonElementTags = () => insertionMenuItems.flatMap(item => item.tag ? [item.tag] : [])

/** The brief for a ribbon tag. */
export const aiElementBrief = (tag: string) => aiElementBriefs[sharedBriefs[tag] ?? tag]

/** WebWriter's link kinds, which authors make with the Link control, with the markup each needs. */
export const aiLinkBriefs = {
  link: "<a href=\"https://…\">text</a> to a web page (also mailto: and tel:). Use only addresses the author supplied or that are certain to exist; link meaningful text, never \"click here\".",
  "cross-reference": "<a href=\"#id\">text</a> to an element of this document with a unique id, such as a figure, table or heading. Give the target an id if it has none.",
  citation: "<a href=\"…\" data-reference='{CSL-JSON item}' data-reference-locator=\"page\">(Author, year)</a>: a source cited in the text. href identifies the source: its DOI or web address, or #ref-<key> when it has none; every citation of the same source uses the same href and item. data-reference holds one CSL-JSON item, such as {\"type\":\"article-journal\",\"title\":…,\"author\":[{\"family\":…,\"given\":…}],\"issued\":{\"date-parts\":[[2020]]},\"DOI\":…}; WebWriter builds the reference list from these. Cite only sources you are sure exist.",
  attachment: "<a href=\"attachment:…\" download=\"name.ext\">text</a>: offers any file the author attached in this conversation. Copy the file's attachment: reference into href and use its filename for download.",
  popup: "A term that opens a short explanation in place: <span class=\"ww-popup\"><button type=\"button\" popovertarget=\"popup-term\" style=\"anchor-name: --popup-term\">term</button></span> inside the sentence, and right after the paragraph (or inside the table cell) <div class=\"ww-popup-content\" id=\"popup-term\" role=\"dialog\" popover=\"auto\" style=\"position-anchor: --popup-term\"><p>Explanation</p></div>. Each popup needs its own id. Use it for glossary terms, hints and short definitions.",
} as const

/** Classes that the Float and Full width controls set on media, figures and widgets. */
const placementClasses = "ww-float-left, ww-float-right (float beside the text), ww-full-width (span the page width)"

/** The authoring guide in the editor capabilities overview: compact text for every AI turn. */
export function aiAuthoringGuide() {
  const tags = ribbonElementTags()
  return {
    rule: "Write only what an author could make with WebWriter's own controls, described here, and set nothing authors cannot set themselves. Documents can be edited further only with those controls.",
    language: "Write all content learners read, including the text inside widgets and their data blocks, in the document's language (the language that read_current_document reports) unless the request asks for another; package examples in other languages are only examples of the structure.",
    elements: [...new Set(tags.map(tag => sharedBriefs[tag] ?? tag))].map(tag => {
      const group = tags.filter(other => (sharedBriefs[other] ?? other) === tag)
      return `${group.map(other => `<${other}>`).join(" ")}: ${aiElementBriefs[tag]}`
    }),
    widgets: "Use a widget when its documented interaction serves a learning task. Read its package reference first and use verified tags, attributes, slots, signals and answer formats. Prefer a simple task with a clear prompt, meaningful feedback and a complete configuration. Add branching or cross-widget wiring only when the package documents it and the author requests it or the activity requires it.",
    media: "Find openly licensed images, audio and video with search_media. Insert a result's url and set its credit attributes on the inserted element, or on the figure around it, so that WebWriter credits the creator.",
    marks: `Inline marks: ${markOptions.map(option => `<${option.name}> ${option.label}`).join(", ")}. abbr takes title, time takes datetime, data takes value. Use span only to style a phrase.`,
    links: Object.entries(aiLinkBriefs).map(([kind, brief]) => `${kind}: ${brief}`),
    layout: [
      "In Document flow, organize direct content siblings with headings. Generic wrappers (section, div, article, aside, header, footer, main, nav, search and address) are rejected and stripped. This applies to custom grid and flex groupings too. Keep existing full-page content marked role=\"document\" as a direct body child and preserve functional markup such as popovers.",
      "To author a requested native layout for a blank document or an explicit rewrite, queue replace_document with rewrite: true and layout: \"board\", \"canvas\", or \"slides\". For Board and Canvas, supply the native body children in html. For Slides, supply the positioned items for each page in slides, an array of HTML strings. The editor sets the body class and includes the native layout styles in learner preview and export. Read the current layout from read_current_document before editing an existing document.",
      `Canvas (${canvasClass}): place each item directly in body, using left and top in pixels, a sensible width and room for the item to grow. For example, <h1 style="left:40px;top:40px;width:640px">Topic</h1><p style="left:40px;top:120px;width:480px">Explanation</p>. Start near the top-left at positive coordinates. Spread items out to avoid overlap. Columns, grids and a picture beside text are separate items at different left and top values, never a table. Size items in px or leave their height to the content, never in % or screen units (vh, vw). The editor owns the ww-canvas-starting-view rectangle.`,
      `Slides (${slidesClass}): the editor creates one <div class="ww-slides-viewport"> under body, with one <section class="${slideClass}"> for each string in slides. Each slide is ${slideWidth} × ${slideHeight} px. For example, one slide string can contain <h2 style="left:64px;top:64px;width:1152px">Topic</h2><p style="left:64px;top:150px;width:700px">Explanation</p>. Give every slide item its own left and top in pixels and a sensible width. Columns, grids and a picture beside text are separate items at different left values, never a table. The slide is zoomed to fit the screen, so size items in px or leave their height to the content, never in % or screen units (vh, vw); a picture that fills a slide is an item at left:0px;top:0px;width:${slideWidth}px;height:${slideHeight}px. Leave room for wrapping and for slide navigation. Split dense material across slides. The editor builds navigation.`,
      `Board (${boardClass}): use <section class="ww-board-column"><h2>Topic</h2><article class="ww-board-card"><p>Explanation</p></article></section>. Repeat the whole section for each column. Every column has exactly one direct h2 followed by cards; paragraphs, widgets and other content go inside cards. Set a new Board's document title with set_document_title. To add a visible Board title or group columns, use a direct-body <section class="ww-board-group"> with its own h2 followed by columns. Use the Board's defaults for spacing and appearance. Move cards by moving the card unchanged.`,
      `In Document, use ${placementClasses} for eligible media, figures and widgets. For a side-by-side pair of short paragraphs, use <p class="ww-float-left">First</p><p>Second</p>. On narrow screens the theme may stack them. Use the same pattern for a float beside ordinary text; placing both elements in floats can make them share one lane. For side-by-side groups in a new Board, use separate native Board columns. Center an individual block with margin-inline:auto and a width or max-width.`,
    ],
    accessibility: "Describe every image in alt (alt=\"\" only for decoration). Headings form the outline: one h1, no skipped levels, never for emphasis or for text that is not a section title. Tables have header cells (th) and a caption. Link text says where the link leads. Text keeps a contrast of at least 4.5:1 to its background. Give widgets the titles or labels their packages offer.",
    styles: [
      "Inline style may use only the properties of the Style drawer (read_editor_capabilities topic styles), with values those controls accept. Their shorthands are fine when every part is offered, such as border or background.",
      `Document-wide font, colors and widths belong on the BODY target with set_styles: background-color, ${documentThemeOptions.map(option => option.name).join(", ")} and the accent colors --ww-theme-accent-1 to 7. Prefer these over styling every element.`,
      "Start from the theme, headings and native layout spacing. Apply requested colors, typography or emphasis to the relevant existing elements. Use details for optional hints or solutions and keep related instructions close to the interaction. Avoid repeated framed callouts, decorative labels and arbitrary badges.",
    ],
    avoid: [
      `Elements the ribbon does not offer: ${deliberatelyUnsupportedInsertionTags.filter(tag => !(formElementTypes as readonly string[]).includes(tag)).join(", ")}, forms and their controls (a button only as a popup's toggle), script, style, link, object, embed, font, center.`,
      "Class names the controls do not set, <style> rules, custom properties other than --ww-…, presentational attributes (align, bgcolor, border, cellpadding, color, valign, width or height on text elements), event handlers.",
      "Tables, empty paragraphs, <br>, spaces or headings used for layout or spacing; bold paragraphs instead of headings; numbers typed into list items or captions.",
    ],
  }
}

const pixelLength = (value: string) => value === "0" || /^-?(?:\d+|\d*\.\d+)px$/.test(value) ? parseFloat(value) : NaN
const pictureItems = new Set(["img", "picture", "video", "svg", "figure"])
const itemSizes = ["width", "height", "min-width", "min-height", "max-width", "max-height"]
const screenLength = /(?<![\w-])-?(?:\d+|\d*\.\d+)(?:[dsl]?v(?:h|w|i|b)|vmin|vmax)\b/i

/** Check what the authored coordinates of a new layout prove without measuring disconnected widgets. */
export function generatedLayoutProblem(fragment: DocumentFragment, mode: DocumentLayoutMode) {
  if(mode === "board" && !fragment.querySelector("section.ww-board-column > article.ww-board-card")) {
    return "A generated Board layout needs at least one native Board column with a card."
  }
  return freeLayoutProblem(fragment, mode)
}

/**
 * Check the items a proposal places in Canvas or Slides: each has its own
 * left and top in px, is sized in px or by its content, stays on its slide
 * and keeps clear of the other new items except pictures, and nothing is sized by the screen,
 * since slides are zoomed to fit it. `parent` is where the fragment goes, BODY for a new layout; nothing in
 * the fragment needs coordinates when it goes inside an item. Items that
 * `kept` recognizes as unchanged keep the coordinates they have.
 */
export function freeLayoutProblem(fragment: DocumentFragment | Element, mode: DocumentLayoutMode, parent?: Element | null, kept?: (item: Element) => boolean) {
  if(mode !== "slides" && mode !== "canvas") return
  const screenSized = [...fragment.querySelectorAll("[style]")].find(element => {
    if(!screenLength.test(element.getAttribute("style") ?? "")) return false
    for(let ancestor: Element | null = element; ancestor && ancestor !== fragment; ancestor = ancestor.parentElement) {
      if(kept?.(ancestor) || ancestor !== element && (ancestor.localName.includes("-") || ancestor.hasAttribute("is"))) return false
    }
    return true
  })
  if(screenSized) {
    return `<${screenSized.localName}> is sized by the screen (vh, vw, vmin or vmax). ${mode === "slides" ? `A slide is drawn at ${slideWidth} × ${slideHeight} px and zoomed to fit the screen, so size slide items` : "Canvas items keep their size on every screen, so size them"} in px, or leave the height to their content.`
  }
  const slidesIn = (nodes: Element[]) => nodes.filter(node => layoutPrimitive(node) === "slide")
  const top = Array.from(fragment.children)
  const containers: ParentNode[] = mode === "canvas"
    ? (!parent || parent === parent.ownerDocument.body ? [fragment] : [])
    : [...top.filter(node => layoutPrimitive(node) === "viewport").flatMap(viewport => slidesIn(Array.from(viewport.children))), ...slidesIn(top),
      ...parent && layoutPrimitive(parent) === "slide" ? [fragment] : []]
  for(const container of containers) {
    const positions: {x: number, y: number, width: number, height: number, picture: boolean, existing: boolean}[] = []
    for(const node of Array.from(container.children)) {
      if(layoutPrimitive(node)) continue
      const existing = Boolean(kept?.(node))
      const style = (node as HTMLElement | SVGSVGElement).style
      const relative = itemSizes.find(name => style.getPropertyValue(name).includes("%"))
      if(relative && !existing) return `<${node.localName}> sets its ${relative} in %. ${mode === "slides" ? `Size slide items in px to fit the ${slideWidth} × ${slideHeight} px slide` : "Size canvas items in px"}, or leave the height to their content.`
      const x = pixelLength(style.left), y = pixelLength(style.top)
      // Slide items include padding and border in their size; canvas items add them, unless they say otherwise.
      const contentBox = (style.boxSizing || (mode === "slides" ? "border-box" : "content-box")) === "content-box"
      const extra = (...names: string[]) => contentBox ? names.reduce((sum, name) => sum + (pixelLength(style.getPropertyValue(name)) || 0), 0) : 0
      const width = pixelLength(style.width) + extra("padding-left", "padding-right", "border-left-width", "border-right-width")
      const height = pixelLength(style.height) + extra("padding-top", "padding-bottom", "border-top-width", "border-bottom-width")
      const outside = mode === "slides" && (x >= slideWidth || y >= slideHeight || x + width > slideWidth || y + height > slideHeight)
      if(!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || outside || style.position && style.position !== "absolute") {
        if(existing) continue
        return "Give each Canvas or Slide item its own non-negative left and top in pixels, and keep Slide items within the slide."
      }
      // Text may lie on a picture, such as a title on a photo that fills the slide.
      const picture = pictureItems.has(node.localName)
      if(positions.some(item => (!existing || !item.existing) && !item.picture && !picture && (item.x === x && item.y === y || x < item.x + item.width && x + width > item.x
        && y < item.y + item.height && y + height > item.y))) return "Canvas or Slide items overlap. Give them distinct positions and enough space for their content."
      positions.push({x, y, width, height, picture, existing})
    }
  }
}

/** Longhands of shorthands that the Style drawer offers only in parts. */
const shorthandParts: Record<string, string[]> = {
  border: ["border-width", "border-style", "border-color"],
  ...Object.fromEntries(["top", "right", "bottom", "left"].map(side => [`border-${side}`, ["width", "style", "color"].map(part => `border-${side}-${part}`)])),
  outline: ["outline-width", "outline-style", "outline-color"],
  background: ["background-color", "background-image", "background-repeat", "background-position", "background-size", "background-attachment", "background-origin", "background-clip"],
  "text-decoration": ["text-decoration-line", "text-decoration-style", "text-decoration-color", "text-decoration-thickness"],
  columns: ["column-count", "column-width"],
  "column-rule": ["column-rule-width", "column-rule-style", "column-rule-color"],
  font: ["font-style", "font-variant-caps", "font-weight", "font-stretch", "font-size", "line-height", "font-family"],
  "list-style": ["list-style-position", "list-style-type", "list-style-image"],
  transition: ["transition-property", "transition-duration", "transition-timing-function", "transition-delay"],
  animation: ["animation-name", "animation-duration", "animation-timing-function", "animation-delay", "animation-iteration-count", "animation-direction", "animation-fill-mode", "animation-play-state"],
  "place-items": ["align-items", "justify-items"],
  "place-content": ["align-content", "justify-content"],
  "place-self": ["align-self", "justify-self"],
}

/** Whether authors can set a CSS property with WebWriter's controls. */
export const authorSettableStyleProperty = (name: string) => {
  const property = name.toLowerCase()
  return property.startsWith("--ww-") || elementStylePropertyNameSet.has(property)
    || Boolean(shorthandParts[property]?.every(part => elementStylePropertyNameSet.has(part)))
}

const presentationalAttributes = new Set(["align", "bgcolor", "background", "border", "cellpadding", "cellspacing", "color", "face", "valign", "hspace", "vspace", "nowrap"])
const sizedElements = new Set(["img", "video", "iframe", "canvas", "svg", "source", "embed", "object", "col", "colgroup"])

/** The property names of a style attribute as written: the CSSOM would list a shorthand's longhands instead. */
export function declaredStyleProperties(style: string) {
  const names: string[] = []
  let depth = 0, quote = "", start = 0
  for(let index = 0; index <= style.length; index++) {
    const character = style[index]
    if(quote && character !== undefined) { if(character === quote && style[index - 1] !== "\\") quote = ""; continue }
    if(character === "\"" || character === "'") quote = character
    else if(character === "(") depth++
    else if(character === ")") depth = Math.max(0, depth - 1)
    else if(character === undefined || character === ";" && !depth) {
      const name = /^\s*(--[\w-]+|-?[a-z][a-z-]*)\s*:/i.exec(style.slice(start, index))?.[1]
      if(name) names.push(name.startsWith("--") ? name : name.toLowerCase())
      start = index + 1
    }
  }
  return names
}

/** The classes, style properties and tables a document already has, which an AI may keep. */
export function authoredVocabulary(root: ParentNode) {
  const classes = new Set<string>(), properties = new Set<string>()
  for(const element of root.querySelectorAll("[class], [style]")) {
    element.classList.forEach(name => classes.add(name))
    declaredStyleProperties(element.getAttribute("style") ?? "").forEach(name => properties.add(name))
  }
  return {classes, properties, tables: Array.from(root.querySelectorAll("table"))}
}

const cellArrangements = "h1, h2, h3, h4, h5, h6, figure, table, section, article, aside, div, header, footer"
const cellBlocks = new Set(["p", "ul", "ol", "dl", "blockquote", "pre", "details", "hr", "img", "picture", "video", "audio", "iframe", "svg"])

/** Why a table arranges content instead of holding data in rows and columns, if it does. */
function layoutTableReason(table: Element) {
  const cells = Array.from(table.querySelectorAll("td, th")).filter(cell => cell.closest("table") === table)
  if(!cells.some(cell => cell.localName === "th")) return "it has no header cells (th)"
  for(const cell of cells) {
    const arranged = cell.querySelector(cellArrangements) ?? Array.from(cell.querySelectorAll("*")).find(element => element.namespaceURI === "http://www.w3.org/1999/xhtml" && element.localName.includes("-") && !element.closest("math, svg"))
    if(arranged) return `a cell holds <${arranged.localName}>`
    if(Array.from(cell.children).filter(child => cellBlocks.has(child.localName)).length > 1) return "a cell holds several blocks"
  }
}

const authoringClasses = new Set([
  boardClass, canvasClass, slidesClass, ...Object.values(layoutPrimitives).map(([, className]) => className),
  "ww-float-left", "ww-float-right", "ww-float-sticky", "ww-float-none", "ww-full-width",
  "ww-popup", "ww-popup-content", "ww-hotspot-no-background", "ww-hotspot-no-border", "ww-hotspot-transparent",
])

export function aiAttributeProblems(element: Element, vocabulary: Pick<ReturnType<typeof authoredVocabulary>, "classes" | "properties">, names = element.getAttributeNames()) {
  const problems: string[] = []
  if(element.namespaceURI !== "http://www.w3.org/1999/xhtml") return problems
  const tag = element.localName
  // A widget's own attributes, such as width or height, are checked against its reference elsewhere.
  const widget = tag.includes("-")
  for(const name of !widget && names.includes("class") ? element.classList : []) if(!authoringClasses.has(name) && !vocabulary.classes.has(name)) {
    problems.push(`<${tag} class="${name}">: WebWriter's controls set no such class; style the element with the Style drawer's properties instead, or leave it out.`)
  }
  for(const property of names.includes("style") ? declaredStyleProperties(element.getAttribute("style") ?? "") : []) {
    if(!authorSettableStyleProperty(property) && !vocabulary.properties.has(property)) problems.push(`<${tag}> style "${property}": the Style drawer does not offer this property; use one it offers (read_editor_capabilities topic styles) or leave it out.`)
  }
  for(const name of widget ? [] : names.filter(name => element.hasAttribute(name))) {
    if(presentationalAttributes.has(name) || (name === "width" || name === "height") && !sizedElements.has(tag)) {
      problems.push(`<${tag} ${name}>: a presentational attribute authors cannot set; use the Style drawer's properties instead.`)
    }
  }
  return problems
}

/**
 * What a proposed fragment sets that authors cannot set with WebWriter's
 * controls: class names, inline style properties and presentational
 * attributes, and tables that arrange content instead of holding data.
 * Anything the document already uses (`vocabulary`) stays allowed, so that
 * existing content is preserved. Widgets' attributes and internals, SVG
 * and MathML are left to their own rules.
 */
export function aiAuthoringProblems(fragment: ParentNode, vocabulary: {classes: Set<string>, properties: Set<string>, tables?: readonly Element[]}): string[] {
  const problems: string[] = []
  for(const element of fragment.querySelectorAll("*")) {
    if(element.namespaceURI !== "http://www.w3.org/1999/xhtml") continue
    if(Array.from(ancestors(element)).some(ancestor => ancestor.localName.includes("-"))) continue
    const tag = element.localName
    const layoutTable = tag === "table" && !vocabulary.tables?.some(table => table.isEqualNode(element)) && layoutTableReason(element)
    if(layoutTable) problems.push(`<table>: ${layoutTable}, so it arranges content instead of holding data. Tables are only for data in rows and columns with th header cells. In Slides and Canvas, give each picture, heading and text block its own left and top in px, so columns and grids come from coordinates; in Document, use headings, lists and the float classes.`)
    problems.push(...aiAttributeProblems(element, vocabulary))
  }
  return [...new Set(problems)]
}

function* ancestors(element: Element) {
  for(let parent = element.parentElement; parent; parent = parent.parentElement) yield parent
}
