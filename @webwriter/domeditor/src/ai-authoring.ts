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
import {boardClass, canvasClass, slideClass, slideHeight, slidesClass, slideWidth} from "./document-layout"

/** How to use each element the ribbon inserts, by tag. */
export const aiElementBriefs: Record<string, string> = {
  p: "Body text, one idea per paragraph. Never use empty paragraphs or <br> for spacing.",
  h1: "The document title, once, at the top.",
  h2: "Headings structure the document and its outline: h2 for sections, h3–h6 for subsections, in order without skipping a level. Use them instead of wrapper elements or bold paragraphs.",
  hr: "A thematic break between major parts.",
  ul: "<ul> of <li> for items without order. Markers: list-style-type disc, circle, square or none.",
  ol: "<ol> of <li> for steps and sequences. Numbering: list-style-type decimal, decimal-leading-zero, lower-alpha, upper-alpha, lower-roman, upper-roman or none, and the start and reversed attributes. Never type numbers into the items.",
  details: "<details><summary>Label</summary>…</details> for content learners open when they need it: hints, solutions, background.",
  table: "Data in rows and columns: <table> with an optional <caption>, a <thead> row of <th> and a <tbody> of <td>. Never for page layout.",
  picture: "Image: <picture><img src=\"…\" alt=\"…\"></picture>. Use only an image address from the document, the request or search_media, or an image the author attached in this conversation as src=\"attachment:its-name.png\"; never invent one. Always describe the image in alt.",
  svg: "Graphic: inline <svg viewBox=\"…\"> with basic shapes (rect, circle, ellipse, line, polyline, polygon, path, text) and fill/stroke attributes, for a simple drawing. Prefer an available widget that represents the content (chart, map, diagram, timeline).",
  audio: "<audio controls src=\"…\"> with an address the author supplied or search_media found, or attachment:its-name for an audio file the author attached.",
  iframe: "Website: <iframe src=\"https://…\" title=\"…\"> embeds a page, such as a video platform's embed address. Use only addresses the author supplied or that are certain to exist.",
  video: "<video controls src=\"…\"> with an address the author supplied or search_media found, or attachment:its-name for a video the author attached; <track> for captions.",
  math: "Formula: MathML <math> inside text, or <math display=\"block\"> for a formula on its own line, with mi, mn, mo, mrow, mfrac, msqrt, mroot, msup, msub, msubsup, munderover and mtable. Never write formulas as images or as TeX source.",
  section: "Section types (section, div, article, aside, header, footer, main, nav, search, address) are containers: use one only for a real layout (grid, flex or columns), a styled box such as a highlighted note (aside) or a semantic region. Otherwise structure the text with headings.",
  blockquote: "A quotation, with cite=\"…\" naming the source address when it is known.",
  figure: "<figure> around an image, graphic, table, formula or code, with a <figcaption> that describes it. Caption numbering (Fig. 1) is a document setting: do not type numbers or \"Figure:\" into captions.",
}

/** Tags that share a brief with another tag. */
const sharedBriefs: Record<string, string> = {h3: "h2", h4: "h2", h5: "h2", h6: "h2", div: "section", article: "section", aside: "section", header: "section", footer: "section", main: "section", nav: "section", search: "section", address: "section"}

/** The tags the ribbon inserts, from its insertion menu. */
export const ribbonElementTags = () => insertionMenuItems.flatMap(item => item.tag ? [item.tag] : [])

/** The brief for a ribbon tag. */
export const aiElementBrief = (tag: string) => aiElementBriefs[sharedBriefs[tag] ?? tag]

/** WebWriter's link kinds, which authors make with the Link control, with the markup each needs. */
export const aiLinkBriefs = {
  link: "<a href=\"https://…\">text</a> to a web page (also mailto: and tel:). Use only addresses the author supplied or that are certain to exist; link meaningful text, never \"click here\".",
  "cross-reference": "<a href=\"#id\">text</a> to an element of this document with a unique id, such as a figure, table or heading. Give the target an id if it has none.",
  citation: "<a href=\"…\" data-reference='{CSL-JSON item}' data-reference-locator=\"page\">(Author, year)</a>: a source cited in the text. href identifies the source: its DOI or web address, or #ref-<key> when it has none; every citation of the same source uses the same href and item. data-reference holds one CSL-JSON item, such as {\"type\":\"article-journal\",\"title\":…,\"author\":[{\"family\":…,\"given\":…}],\"issued\":{\"date-parts\":[[2020]]},\"DOI\":…}; WebWriter builds the reference list from these. Cite only sources you are sure exist.",
  attachment: "<a href=\"attachment:name.ext\" download=\"name.ext\">text</a>: offers a file the author attached in this conversation. Write attachment: and the file's exact name; the editor puts in the file.",
  popup: "A term that opens a short explanation in place: <span class=\"ww-popup\"><button type=\"button\" popovertarget=\"popup-term\" style=\"anchor-name: --popup-term\">term</button></span> inside the sentence, and right after the paragraph (or inside the table cell) <div class=\"ww-popup-content\" id=\"popup-term\" role=\"dialog\" popover=\"auto\" style=\"position-anchor: --popup-term\"><p>Explanation</p></div>. Each popup needs its own id. Use it for glossary terms, hints and short definitions.",
} as const

/** Classes that the Float and Full width controls set on media, figures, asides and widgets. */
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
    media: "Find openly licensed images, audio and video with search_media. Insert a result's url and set its credit attributes on the inserted element, or on the figure around it, so that WebWriter credits the creator.",
    marks: `Inline marks: ${markOptions.map(option => `<${option.name}> ${option.label}`).join(", ")}. abbr takes title, time takes datetime, data takes value. Use span only to style a phrase.`,
    links: Object.entries(aiLinkBriefs).map(([kind, brief]) => `${kind}: ${brief}`),
    layout: [
      "Content flows in one readable column; the theme sets its width. Keep most content as direct siblings of the body.",
      "Side by side: put the items into one section with display:grid, grid-template-columns (such as 1fr 1fr or repeat(3, 1fr)) and gap, or display:flex with flex-wrap:wrap and gap. Every direct child is one cell, so a column that holds a heading and a list needs one div around both. Text in newspaper columns: column-count with column-gap.",
      `Placement: the classes ${placementClasses}.`,
      "Center a block with margin-inline:auto and a width or max-width.",
      `Slides (body class ${slidesClass}): every slide is a <section class="${slideClass}"> directly inside <div class="ww-slides-viewport">, ${slideWidth} × ${slideHeight} px. Its items are positioned like the existing slides' items, with position:absolute and left, top and width in px. Add a slide as a new section where it belongs; the editor keeps the slide navigation up to date.`,
      `Board (body class ${boardClass}): columns are <section class="ww-board-column"> directly in the body, each starting with its h2; cards are <article class="ww-board-card"> directly in a column, with a short h3 title and text. Move a card by moving its element unchanged.`,
      `Canvas (body class ${canvasClass}): every item is a direct child of the body, placed with left and top in px (the layout positions it absolutely). Place new items beside the existing ones without overlapping them, and keep their sizes.`,
    ],
    accessibility: "Describe every image in alt (alt=\"\" only for decoration). Headings form the outline: one h1, no skipped levels, never for emphasis or for text that is not a section title. Tables have header cells (th) and a caption. Link text says where the link leads. Text keeps a contrast of at least 4.5:1 to its background. Give widgets the titles or labels their packages offer.",
    styles: [
      "Inline style may use only the properties of the Style drawer (read_editor_capabilities topic styles), with values those controls accept. Their shorthands are fine when every part is offered, such as border or background.",
      `Document-wide font, colors and widths belong on the BODY target with set_styles: background-color, ${documentThemeOptions.map(option => option.name).join(", ")} and the accent colors --ww-theme-accent-1 to 7. Prefer these over styling every element.`,
      "Keep styling sparse: the theme already styles headings, text, tables and widgets. Style a single element only where the request asks for it, such as a highlighted note.",
    ],
    avoid: [
      `Elements the ribbon does not offer: ${deliberatelyUnsupportedInsertionTags.filter(tag => !(formElementTypes as readonly string[]).includes(tag)).join(", ")}, forms and their controls (a button only as a popup's toggle), script, style, link, object, embed, font, center.`,
      "Class names the controls do not set, <style> rules, custom properties other than --ww-…, presentational attributes (align, bgcolor, border, cellpadding, color, valign, width or height on text elements), event handlers.",
      "Tables, empty paragraphs, <br>, spaces or headings used for layout or spacing; bold paragraphs instead of headings; numbers typed into list items or captions.",
    ],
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

/** The classes and style properties a document already uses, which an AI may keep using. */
export function authoredVocabulary(root: ParentNode) {
  const classes = new Set<string>(), properties = new Set<string>()
  for(const element of root.querySelectorAll("[class], [style]")) {
    element.classList.forEach(name => classes.add(name))
    declaredStyleProperties(element.getAttribute("style") ?? "").forEach(name => properties.add(name))
  }
  return {classes, properties}
}

/**
 * What a proposed fragment sets that authors cannot set with WebWriter's
 * controls: class names, inline style properties and presentational
 * attributes. Anything the document already uses (`vocabulary`) stays allowed,
 * so that existing content is preserved. Widgets' attributes and internals, SVG
 * and MathML are left to their own rules.
 */
export function aiAuthoringProblems(fragment: ParentNode, vocabulary: {classes: Set<string>, properties: Set<string>}): string[] {
  const problems: string[] = []
  for(const element of fragment.querySelectorAll("*")) {
    if(element.namespaceURI !== "http://www.w3.org/1999/xhtml") continue
    if(Array.from(ancestors(element)).some(ancestor => ancestor.localName.includes("-"))) continue
    const tag = element.localName
    // A widget's own attributes, such as width or height, are checked against its reference elsewhere.
    const widget = tag.includes("-")
    for(const name of widget ? [] : element.classList) if(!name.startsWith("ww-") && !vocabulary.classes.has(name)) {
      problems.push(`<${tag} class="${name}">: WebWriter's controls set no such class; style the element with the Style drawer's properties instead, or leave it out.`)
    }
    for(const property of declaredStyleProperties(element.getAttribute("style") ?? "")) {
      if(!authorSettableStyleProperty(property) && !vocabulary.properties.has(property)) problems.push(`<${tag}> style "${property}": the Style drawer does not offer this property; use one it offers (read_editor_capabilities topic styles) or leave it out.`)
    }
    for(const name of widget ? [] : element.getAttributeNames()) {
      if(presentationalAttributes.has(name) || (name === "width" || name === "height") && !sizedElements.has(tag)) {
        problems.push(`<${tag} ${name}>: a presentational attribute authors cannot set; use the Style drawer's properties instead.`)
      }
    }
  }
  return [...new Set(problems)]
}

function* ancestors(element: Element) {
  for(let parent = element.parentElement; parent; parent = parent.parentElement) yield parent
}
