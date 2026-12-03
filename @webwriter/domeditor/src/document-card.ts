// A document's card: what a gallery or a carousel shows of it without opening
// it. WebWriter writes it into the head of every document it saves, first,
// before any style, link or script, using existing standards only:
//
//   <html prefix="og: https://ogp.me/ns# schema: https://schema.org/">
//   <meta charset="utf-8">
//   <title>…</title>                                  HTML: the title
//   <meta name="description" content="…">            HTML: the description
//   <meta property="og:type" content="article">      Open Graph: the object, from the
//   <meta property="og:title" content="…">             title, description, language and
//   <meta property="og:description" content="…">       keywords the head already has,
//   <meta property="og:locale" content="de_DE">        and when it was saved
//   <meta property="article:modified_time" content="…">
//   <meta property="article:tag" content="…">
//   <meta property="og:image" content="…">           Open Graph: one per hero picture,
//   <meta property="og:image:type" content="…">        each followed by its structured
//   <meta property="og:image:width" content="…">       properties, the lead picture first
//   <meta property="og:image:height" content="…">
//   <meta property="og:image:alt" content="…">
//   <meta property="schema:thumbnailUrl" content="data:image/…">
//                                                     schema.org: the miniature, the
//                                                     document's layout drawn 327 px wide
//
// A reader stops at the first <style>, <link> or <script> (readDocumentCard).
// og:url and og:site_name are left to whoever publishes the document at an address.

export type DocumentCardHero = {src: string, alt: string, type?: string, width?: number, height?: number}
export type DocumentCard = {title: string, description: string, heroes: DocumentCardHero[], miniature: string | null}

export const documentCardPrefixes = {og: "https://ogp.me/ns#", article: "https://ogp.me/ns/article#", schema: "https://schema.org/"} as const
/** The miniature's drawing: as wide as WebWriter's example miniatures, taller than any card shows. */
export const miniatureSize = {width: 327, height: 420} as const
/** Hero pictures a document carries at most, and the long side embedded ones are scaled to. */
export const heroLimit = 4
export const heroMaxSide = 640

// --- Reading -------------------------------------------------------------------------------

const decodeEntities = (value: string) => value
  .replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(?:(\d+)|x([0-9a-f]+));/gi, (_, decimal: string | undefined, hexadecimal: string | undefined) => {
    const code = hexadecimal ? Number.parseInt(hexadecimal, 16) : Number(decimal)
    if(code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\uFFFD"
    return String.fromCodePoint(code)
  })
  .replace(/&amp;/g, "&")

/** The attributes of one start tag, names lowercased, values decoded. */
export function tagAttributes(tag: string): Record<string, string> {
  const attributes: Record<string, string> = {}
  const body = tag.replace(/^<[a-z0-9-]+/i, "").replace(/\/?>$/, "")
  for(const match of body.matchAll(/([^\s"'=<>`/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    attributes[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "")
  }
  return attributes
}

/** The part of a saved document a card reader needs: its head up to the first style, link or script. */
export function documentCardSource(html: string) {
  const head = /<head\b[^>]*>/i.exec(html)
  const start = head ? head.index + head[0].length : 0
  const rest = html.slice(start)
  const end = rest.search(/<(?:style|link|script|\/head|body)\b/i)
  return end < 0 ? rest : rest.slice(0, end)
}

/** Reads a saved document's card from its head, without parsing or running anything else. */
export function readDocumentCard(html: string): DocumentCard {
  const source = documentCardSource(html)
  const title = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source)?.[1]
  const card: DocumentCard = {title: decodeEntities(title ?? "").replace(/\s+/g, " ").trim(), description: "", heroes: [], miniature: null}
  for(const [tag] of source.matchAll(/<meta\b[^>]*>/gi)) {
    const meta = tagAttributes(tag)
    const name = (meta.property ?? meta.name ?? "").toLowerCase()
    const content = meta.content ?? ""
    const hero = card.heroes.at(-1)
    if(name === "description" && !card.description) card.description = content.trim()
    else if(name === "og:image" || name === "og:image:url") card.heroes.push({src: content, alt: ""})
    else if(name === "og:image:alt" && hero) hero.alt = content
    else if(name === "og:image:type" && hero) hero.type = content
    else if((name === "og:image:width" || name === "og:image:height") && hero && Number(content) > 0) {
      hero[name === "og:image:width" ? "width" : "height"] = Number(content)
    }
    else if(name === "schema:thumbnailurl" && !card.miniature) card.miniature = content
  }
  card.heroes = card.heroes.filter(hero => hero.src)
  return card
}

// --- Writing -------------------------------------------------------------------------------

const escapeAttribute = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;")

const derivedProperties = new Set(["og:type", "og:title", "og:description", "og:locale", "article:modified_time", "article:tag", "og:image", "schema:thumbnailurl"])

/** A meta tag WebWriter derives on every save (and so replaces). */
function isDerivedCardTag(attributes: Record<string, string>) {
  const property = (attributes.property ?? "").toLowerCase()
  return derivedProperties.has(property) || property.startsWith("og:image:")
}

/** Whether a head element is one of the card tags WebWriter writes itself on save. */
export function isDerivedCardElement(element: Element) {
  if(element.localName !== "meta") return false
  return isDerivedCardTag({property: element.getAttribute("property") ?? ""})
}

function withPrefixes(htmlTag: string) {
  const attributes = tagAttributes(htmlTag)
  const declared = new Map<string, string>()
  const tokens = (attributes.prefix ?? "").trim().split(/\s+/).filter(Boolean)
  for(let i = 0; i + 1 < tokens.length; i += 2) if(tokens[i].endsWith(":")) declared.set(tokens[i].slice(0, -1), tokens[i + 1])
  for(const [name, iri] of Object.entries(documentCardPrefixes)) if(!declared.has(name)) declared.set(name, iri)
  const prefix = [...declared].map(([name, iri]) => `${name}: ${iri}`).join(" ")
  const withoutPrefix = htmlTag.replace(/\sprefix\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i, "")
  return withoutPrefix.replace(/^<html\b/i, `<html prefix="${escapeAttribute(prefix)}"`)
}

/** Open Graph's locale (language_TERRITORY) for a document language; a bare language gets its most common territory. */
const likelyTerritory: Record<string, string> = {en: "US", ja: "JP", zh: "CN", ko: "KR", sv: "SE", da: "DK", cs: "CZ", el: "GR", uk: "UA", he: "IL", ar: "SA", hi: "IN", vi: "VN", sl: "SI", et: "EE", nb: "NO", nn: "NO", fa: "IR", ga: "IE", ca: "ES", eu: "ES", gl: "ES", sq: "AL", sr: "RS", ms: "MY", sw: "KE"}
export function openGraphLocale(lang: string) {
  const [language, territory] = lang.trim().replace(/_/g, "-").split("-")
  if(!/^[a-z]{2,3}$/i.test(language ?? "")) return ""
  const region = territory && /^[a-z]{2}$/i.test(territory) ? territory : likelyTerritory[language.toLowerCase()] ?? language
  return `${language.toLowerCase()}_${region.toUpperCase()}`
}

/** What the card says about the document as an Open Graph object, from what its head already has. */
export type DocumentCardObject = {title?: string, description?: string, lang?: string, keywords?: string, modified?: string | null}

/** The card's tags, in reading order: the object, then the lead hero first, each with its structured properties, then the miniature. */
export function documentCardTags(card: Pick<DocumentCard, "heroes" | "miniature">, object: DocumentCardObject = {}) {
  const tags: string[] = []
  const property = (name: string, content: string) => tags.push(`<meta property="${name}" content="${escapeAttribute(content)}">`)
  property("og:type", "article")
  if(object.title) property("og:title", object.title)
  if(object.description) property("og:description", object.description)
  const locale = openGraphLocale(object.lang ?? "")
  if(locale) property("og:locale", locale)
  if(object.modified) property("article:modified_time", object.modified)
  for(const tag of (object.keywords ?? "").split(",").map(keyword => keyword.trim()).filter(Boolean).slice(0, 12)) property("article:tag", tag)
  for(const hero of card.heroes.slice(0, heroLimit)) {
    tags.push(`<meta property="og:image" content="${escapeAttribute(hero.src)}">`)
    if(hero.type) tags.push(`<meta property="og:image:type" content="${escapeAttribute(hero.type)}">`)
    if(hero.width) tags.push(`<meta property="og:image:width" content="${Math.round(hero.width)}">`)
    if(hero.height) tags.push(`<meta property="og:image:height" content="${Math.round(hero.height)}">`)
    tags.push(`<meta property="og:image:alt" content="${escapeAttribute(hero.alt)}">`)
  }
  if(card.miniature) tags.push(`<meta property="schema:thumbnailUrl" content="${escapeAttribute(card.miniature)}">`)
  return tags
}

/**
 * The saved document with its card first in the head: after the charset, the
 * document's own title and description, then the heroes and the miniature,
 * replacing the ones an earlier save wrote. Everything else stays as it was.
 */
export function writeDocumentCard(html: string, card: Pick<DocumentCard, "heroes" | "miniature">, options: {modified?: string | null} = {}) {
  const headMatch = /<head\b[^>]*>([\s\S]*?)<\/head>/i.exec(html)
  if(!headMatch) return html
  let head = headMatch[1]
  let charset = ""
  head = head.replace(/<meta\b[^>]*>/gi, tag => {
    const attributes = tagAttributes(tag)
    if(isDerivedCardTag(attributes)) return ""
    if("charset" in attributes && !charset) { charset = tag; return "" }
    return tag
  })
  let title = ""
  head = head.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, tag => { title = tag; return "" })
  let description = ""
  head = head.replace(/<meta\b[^>]*>/gi, tag => {
    if(description || (tagAttributes(tag).name ?? "").toLowerCase() !== "description") return tag
    description = tag
    return ""
  })
  const keywords = Array.from(head.matchAll(/<meta\b[^>]*>/gi), ([tag]) => tagAttributes(tag))
    .find(attributes => (attributes.name ?? "").toLowerCase() === "keywords")?.content
  const object: DocumentCardObject = {
    title: decodeEntities(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(title)?.[1] ?? "").replace(/\s+/g, " ").trim(),
    description: description ? tagAttributes(description).content?.trim() : "",
    lang: tagAttributes(/<html\b[^>]*>/i.exec(html)?.[0] ?? "<html>").lang ?? "",
    keywords: keywords ?? "",
    modified: options.modified === undefined ? new Date().toISOString().replace(/\.\d{3}Z$/, "Z") : options.modified,
  }
  const first = [charset, title, description, ...documentCardTags(card, object)].filter(Boolean)
  const rest = head.replace(/^\s+/, "")
  const headStart = html.slice(0, headMatch.index) + headMatch[0].slice(0, headMatch[0].indexOf(">") + 1)
  const written = `${headStart}${first.join("")}${rest}</head>${html.slice(headMatch.index + headMatch[0].length)}`
  return written.replace(/<html\b[^>]*>/i, withPrefixes)
}

// --- The miniature -------------------------------------------------------------------------

const C = {
  ink: "#2f3742", label: "#1d2b3c", muted: "#617084", line: "#d5dee8", box: "#c8d4e1", bar: "#cfd8e1",
  doc: "#e6ebf1", board: "#edf1f5", stage: "#e3e9ef", canvas: "#f6f8fb", white: "#ffffff", th: "#f2f5f9",
  picture: "#dde7f0", pictureInk: "#9fb3c8", ring: "#9fb2c6", choice: "#2c4a66", column: "#f4f7fa", columnLine: "#d4deea",
} as const
const FONT = "system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
const MONO = "ui-monospace, Menlo, Consolas, monospace"

const xml = (text: string) => escapeAttribute(text).replace(/'/g, "&#39;")
const n = (value: number) => Number(value.toFixed(1))
const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim()

/** Text broken into lines that fit a width, at most `max` lines, the last one shortened. */
function wrap(text: string, width: number, size: number, max: number) {
  const perLine = Math.max(4, Math.floor(width / (size * .53)))
  const lines: string[] = []
  let line = ""
  for(const word of clean(text).split(" ")) {
    if(!word) continue
    const next = line ? `${line} ${word}` : word
    if(next.length <= perLine) { line = next; continue }
    if(line) lines.push(line)
    line = word.length > perLine ? `${word.slice(0, perLine - 1)}…` : word
    if(lines.length === max) break
  }
  if(line && lines.length < max) lines.push(line)
  if(lines.length === max && clean(text).length > lines.join(" ").length) {
    const last = lines[max - 1]
    lines[max - 1] = `${last.slice(0, Math.max(1, perLine - 1)).replace(/[\s.,;:]+$/, "")}…`
  }
  return lines
}

type Pen = {out: string[], x: number, y: number, width: number, bottom: number}

function text(pen: Pen, content: string, size: number, options: {weight?: number, color?: string, max?: number, gap?: number, font?: string, indent?: number} = {}) {
  const lines = wrap(content, pen.width - (options.indent ?? 0), size, options.max ?? 3)
  const leading = size * 1.3
  for(const line of lines) {
    if(pen.y + leading > pen.bottom) return
    pen.out.push(`<text x="${n(pen.x + (options.indent ?? 0))}" y="${n(pen.y + size)}" font-size="${size}"${options.weight ? ` font-weight="${options.weight}"` : ""} fill="${options.color ?? C.ink}"${options.font ? ` font-family="${options.font}"` : ""}>${xml(line)}</text>`)
    pen.y += leading
  }
  pen.y += options.gap ?? size * .55
}

function picture(out: string[], x: number, y: number, width: number, height: number) {
  out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(width)}" height="${n(height)}" rx="2" fill="${C.picture}"/>`)
  const s = Math.min(width, height) / 40
  const cx = x + width / 2, cy = y + height / 2
  out.push(`<circle cx="${n(cx + 8 * s)}" cy="${n(cy - 6 * s)}" r="${n(3.2 * s)}" fill="${C.pictureInk}"/>`)
  out.push(`<path d="M${n(cx - 14 * s)} ${n(cy + 9 * s)}l${n(9 * s)} ${n(-11 * s)} ${n(6 * s)} ${n(7 * s)} ${n(4 * s)} ${n(-4 * s)} ${n(9 * s)} ${n(8 * s)}z" fill="${C.pictureInk}"/>`)
}

const pictureRatio = (element: Element) => {
  const media = element.matches("img, video, picture, svg, iframe") ? element : element.querySelector("img, video, svg, iframe")
  const width = Number(media?.getAttribute("width")), height = Number(media?.getAttribute("height"))
  return width > 0 && height > 0 ? height / width : 9 / 16
}

/** A widget's name for its placeholder: `webwriter-timeline` → "Timeline". */
const widgetName = (tag: string) => {
  const words = tag.replace(/^(webwriter|ww|sl|math)-/, "").split("-").filter(Boolean)
  return words.map((word, i) => i ? word : word[0].toUpperCase() + word.slice(1)).join(" ") || tag
}

const isContainer = (element: Element) => !element.localName.includes("-")
  && ["main", "article", "section", "div", "header", "footer", "aside", "nav", "form", "hgroup"].includes(element.localName)
const skipped = new Set(["script", "style", "template", "link", "meta", "noscript", "title"])

/** The document's blocks in reading order: containers opened, everything else as it is. */
function blocksOf(parent: Element, out: Element[] = []) {
  for(const child of Array.from(parent.children)) {
    if(skipped.has(child.localName) || child.hasAttribute("hidden")) continue
    if(isContainer(child) && child.children.length) blocksOf(child, out)
    else out.push(child)
    if(out.length > 80) break
  }
  return out
}

function task(pen: Pen, element: Element) {
  const top = pen.y
  const inner: Pen = {out: [], x: pen.x + 6, y: pen.y + 5, width: pen.width - 12, bottom: pen.bottom - 4}
  const prompt = element.querySelector("webwriter-task-prompt, [slot='prompt'], h1, h2, h3, h4, p")
  text(inner, clean(prompt?.textContent) || widgetName(element.localName), 7.2, {weight: 700, color: C.label, max: 2, gap: 3})
  const items = Array.from(element.querySelectorAll("webwriter-choice-item, [role='radio'], [role='checkbox']")).slice(0, 4)
  if(items.length) {
    for(const item of items) {
      if(inner.y + 9 > inner.bottom) break
      inner.out.push(`<circle cx="${n(inner.x + 3)}" cy="${n(inner.y + 3.6)}" r="2.6" fill="none" stroke="${C.ring}"/>`)
      text(inner, clean(item.textContent) || "…", 6.6, {max: 1, gap: 1.6, indent: 9})
    }
  }
  else if(element.querySelector("webwriter-true-false")) {
    for(const [i, mark] of ["✓", "✗"].entries()) {
      inner.out.push(`<rect x="${n(inner.x + i * 34)}" y="${n(inner.y)}" width="30" height="10" rx="2" fill="${C.white}" stroke="${C.box}"/>`)
      inner.out.push(`<text x="${n(inner.x + i * 34 + 15)}" y="${n(inner.y + 7.6)}" font-size="7" font-weight="700" text-anchor="middle" fill="${C.choice}">${mark}</text>`)
    }
    inner.y += 14
  }
  else if(element.querySelector("webwriter-order, webwriter-order-item")) {
    for(let i = 0; i < 3; i++) {
      inner.out.push(`<rect x="${n(inner.x)}" y="${n(inner.y)}" width="${n(inner.width * .7)}" height="7" rx="2" fill="${C.white}" stroke="${C.box}"/>`)
      inner.y += 9
    }
    inner.y += 2
  }
  else {
    inner.out.push(`<rect x="${n(inner.x)}" y="${n(inner.y)}" width="${n(inner.width)}" height="16" rx="3" fill="${C.white}" stroke="${C.box}"/>`)
    inner.y += 20
  }
  const height = Math.min(inner.y - top + 1, pen.bottom - top)
  pen.out.push(`<rect x="${n(pen.x)}" y="${n(top)}" width="${n(pen.width)}" height="${n(height)}" rx="5" fill="${C.white}" stroke="${C.line}"/>`, ...inner.out)
  pen.y = top + height + 6
}

function block(pen: Pen, element: Element) {
  const tag = element.localName
  if(pen.y > pen.bottom - 8) return
  if(tag === "h1") return text(pen, clean(element.textContent), 11.5, {weight: 700, color: C.label, max: 2, gap: 5})
  if(tag === "h2" || tag === "h3") return text(pen, clean(element.textContent), 8.6, {weight: 700, color: C.label, max: 2, gap: 3.5})
  if(/^h[4-6]$/.test(tag)) return text(pen, clean(element.textContent), 7.8, {weight: 700, color: C.label, max: 2, gap: 3})
  if(tag === "p" || tag === "blockquote" || tag === "dl" || tag === "address") {
    if(element.querySelector("img, picture, svg") && !clean(element.textContent)) return media(pen, element)
    return text(pen, clean(element.textContent), 7.2, {max: 3, indent: tag === "blockquote" ? 8 : 0})
  }
  if(tag === "ul" || tag === "ol") {
    Array.from(element.children).slice(0, 4).forEach((item, i) => {
      if(pen.y + 9 > pen.bottom) return
      pen.out.push(`<text x="${n(pen.x)}" y="${n(pen.y + 7.2)}" font-size="7.2" fill="${C.muted}">${tag === "ol" ? `${i + 1}.` : "•"}</text>`)
      text(pen, clean(item.textContent), 7.2, {max: 2, gap: 1.8, indent: 9})
    })
    pen.y += 3
    return
  }
  if(tag === "table") return table(pen, element)
  if(tag === "hr") {
    pen.out.push(`<path d="M${n(pen.x)} ${n(pen.y + 3)}h${n(pen.width)}" stroke="${C.line}"/>`)
    pen.y += 8
    return
  }
  if(tag === "pre") return text(pen, clean(element.textContent), 6.4, {max: 3, font: MONO, color: C.label})
  if(["figure", "img", "picture", "video", "svg", "canvas"].includes(tag)) return media(pen, element)
  if(tag === "iframe" || tag.endsWith("simulation")) return screen(pen, element)
  if(tag === "math" || tag.startsWith("math-")) return text(pen, clean(element.textContent), 8.4, {max: 2, color: C.label})
  if(tag === "details") return text(pen, `▸ ${clean(element.querySelector("summary")?.textContent ?? element.textContent)}`, 7.2, {max: 1})
  if(tag.includes("-")) {
    if(/task|quiz|choice|true-false|text-input|order|gap|cloze/.test(tag)) return task(pen, element)
    const height = 30
    pen.out.push(`<rect x="${n(pen.x)}" y="${n(pen.y)}" width="${n(pen.width)}" height="${height}" rx="4" fill="${C.white}" stroke="${C.box}" stroke-dasharray="3 2"/>`)
    pen.out.push(`<text x="${n(pen.x + pen.width / 2)}" y="${n(pen.y + height / 2 + 2.6)}" font-size="7.4" font-weight="600" text-anchor="middle" fill="${C.muted}">${xml(widgetName(tag))}</text>`)
    pen.y += height + 6
    return
  }
  const rest = clean(element.textContent)
  if(rest) text(pen, rest, 7.2, {max: 2})
}

function media(pen: Pen, element: Element) {
  const width = Math.min(pen.width, 180)
  const height = Math.min(110, width * pictureRatio(element), pen.bottom - pen.y)
  if(height < 8) { pen.y = pen.bottom; return }
  picture(pen.out, pen.x, pen.y, width, height)
  pen.y += height + 3
  const caption = clean(element.querySelector("figcaption")?.textContent)
  if(caption) text(pen, caption, 6.4, {color: C.muted, max: 2})
  else pen.y += 4
}

function screen(pen: Pen, element: Element) {
  const width = pen.width, height = Math.min(width * pictureRatio(element), 120, pen.bottom - pen.y)
  if(height < 8) { pen.y = pen.bottom; return }
  pen.out.push(`<rect x="${n(pen.x)}" y="${n(pen.y)}" width="${n(width)}" height="${n(height)}" rx="3" fill="#e5f1fa" stroke="#c4d2e0"/>`)
  const src = element.getAttribute("src") ?? ""
  const host = /phet/i.test(src + element.localName) ? "PhET simulation" : (/^https?:\/\/([^/]+)/.exec(src)?.[1]?.replace(/^www\./, "") ?? widgetName(element.localName))
  pen.out.push(`<circle cx="${n(pen.x + width / 2)}" cy="${n(pen.y + height / 2 - 4)}" r="9" fill="${C.white}" stroke="#c4d2e0"/><path d="M${n(pen.x + width / 2 - 3)} ${n(pen.y + height / 2 - 9)}l8 5-8 5z" fill="${C.choice}"/>`)
  pen.out.push(`<text x="${n(pen.x + width / 2)}" y="${n(pen.y + height / 2 + 15)}" font-size="7" font-weight="600" text-anchor="middle" fill="${C.choice}">${xml(host)}</text>`)
  pen.y += height + 6
}

function table(pen: Pen, element: Element) {
  const rows = Array.from(element.querySelectorAll("tr")).slice(0, 5)
  const columns = Math.min(4, Math.max(1, ...rows.map(row => row.children.length)))
  const cellWidth = pen.width / columns, cellHeight = 11
  rows.forEach((row, r) => {
    if(pen.y + cellHeight > pen.bottom) return
    Array.from(row.children).slice(0, columns).forEach((cell, c) => {
      const x = pen.x + c * cellWidth
      const header = cell.localName === "th"
      pen.out.push(`<rect x="${n(x)}" y="${n(pen.y)}" width="${n(cellWidth)}" height="${cellHeight}" fill="${header ? C.th : C.white}" stroke="#dfe5ed"/>`)
      const label = wrap(clean(cell.textContent), cellWidth - 5, 6.2, 1)[0]
      if(label) pen.out.push(`<text x="${n(x + 3)}" y="${n(pen.y + 7.8)}" font-size="6.2"${header ? " font-weight=\"700\"" : ""} fill="${C.ink}">${xml(label)}</text>`)
    })
    pen.y += cellHeight
    if(r === rows.length - 1) pen.y += 6
  })
}

function drawDocument(body: Element, out: string[]) {
  const {width, height} = miniatureSize
  out.push(`<rect width="${width}" height="${height}" fill="${C.doc}"/>`)
  out.push(`<rect x="14" y="11" width="${width - 28}" height="${height - 10}" fill="#d9e0e8"/><rect x="14" y="10" width="${width - 28}" height="${height - 10}" fill="${C.white}"/>`)
  const pen: Pen = {out, x: 25, y: 21, width: width - 50, bottom: height - 4}
  for(const element of blocksOf(body)) {
    if(pen.y > pen.bottom - 8) break
    block(pen, element)
  }
}

function slideContent(slide: Element) {
  const heading = clean(slide.querySelector("h1, h2, h3, h4")?.textContent)
  const paragraph = clean(Array.from(slide.querySelectorAll("p, li")).map(element => element.textContent).find(content => clean(content)))
  return {heading, paragraph, picture: Boolean(slide.querySelector("img, picture, video, svg, figure")), widget: Array.from(slide.querySelectorAll("*")).find(element => element.localName.includes("-"))?.localName}
}

function drawSlides(slides: Element[], out: string[]) {
  const {width, height} = miniatureSize
  out.push(`<rect width="${width}" height="${height}" fill="${C.stage}"/>`)
  const [first, ...others] = slides.map(slideContent)
  out.push(`<rect x="12" y="13" width="303" height="170" rx="2" fill="#cfd8e1"/><rect x="12" y="12" width="303" height="170" rx="2" fill="${C.white}"/>`)
  const textWidth = first.picture ? 170 : 270
  if(first.picture) picture(out, 196, 12, 119, 170)
  const pen: Pen = {out, x: 28, y: 34, width: textWidth, bottom: 176}
  out.push(`<rect x="28" y="26" width="30" height="3.5" rx="1.75" fill="#1f8a57"/>`)
  text(pen, first.heading || first.paragraph, 20, {weight: 700, color: C.label, max: 3, gap: 6})
  if(first.heading && first.paragraph) text(pen, first.paragraph, 9, {max: 3})
  others.slice(0, 9).forEach((slide, i) => {
    const x = 12 + (i % 3) * 104, y = 194 + Math.floor(i / 3) * 63
    if(y + 54 > height) return
    out.push(`<rect x="${x}" y="${y + 1}" width="95" height="53.5" rx="2" fill="#cfd8e1"/><rect x="${x}" y="${y}" width="95" height="53.5" rx="2" fill="${C.white}"/>`)
    const small: Pen = {out, x: x + 5, y: y + 4, width: slide.picture ? 52 : 85, bottom: y + 51}
    text(small, slide.heading || slide.paragraph || widgetName(slide.widget ?? "slide"), 6.4, {weight: 700, color: C.label, max: 2, gap: 2})
    if(slide.picture) picture(out, x + 60, y + 6, 30, 30)
    if(slide.heading && slide.paragraph) text(small, slide.paragraph, 5.4, {max: 3})
    else if(slide.widget) text(small, widgetName(slide.widget), 5.4, {color: C.muted, max: 1})
  })
}

function drawBoard(columns: Element[], out: string[]) {
  const {width, height} = miniatureSize
  out.push(`<rect width="${width}" height="${height}" fill="${C.board}"/>`)
  const columnWidth = 100
  columns.slice(0, 4).forEach((column, i) => {
    const x = 8 + i * (columnWidth + 6)
    const style = column.getAttribute("style") ?? ""
    const fill = /background(?:-color)?\s*:\s*(#[0-9a-f]{3,8}|rgba?\([^)]*\)|[a-z]+)/i.exec(style)?.[1] ?? C.column
    const parts: string[] = []
    const pen: Pen = {out: parts, x: x + 6, y: 14, width: columnWidth - 12, bottom: height - 12}
    text(pen, clean(column.querySelector(":scope > h2, :scope > h3")?.textContent) || "", 8.2, {weight: 700, color: C.label, max: 2, gap: 4})
    for(const card of Array.from(column.querySelectorAll(":scope > article")).slice(0, 5)) {
      if(pen.y > pen.bottom - 20) break
      const top = pen.y
      const inner: Pen = {out: [], x: pen.x + 5, y: top + 4, width: pen.width - 10, bottom: pen.bottom - 3}
      const heading = clean(card.querySelector("h1, h2, h3, h4, strong, b")?.textContent)
      if(heading) text(inner, heading, 6.6, {weight: 700, color: C.label, max: 2, gap: 1.5})
      if(card.querySelector("img, picture, figure, video")) { picture(inner.out, inner.x, inner.y, inner.width, inner.width * .5); inner.y += inner.width * .5 + 3 }
      const rest = clean(card.textContent).replace(heading, "").trim()
      if(rest) text(inner, rest, 6, {max: 3, gap: 1})
      const cardHeight = Math.max(16, inner.y - top + 3)
      parts.push(`<rect x="${n(pen.x)}" y="${n(top)}" width="${n(pen.width)}" height="${n(cardHeight)}" rx="4" fill="${C.white}" stroke="#dbe3ec"/>`, ...inner.out)
      pen.y = top + cardHeight + 5
    }
    const columnHeight = Math.min(height - 16, Math.max(60, pen.y))
    out.push(`<rect x="${x}" y="8" width="${columnWidth}" height="${n(columnHeight)}" rx="7" fill="${xml(fill)}" stroke="${C.columnLine}"/>`, ...parts)
  })
  if(columns.length > 3) out.push(`<defs><linearGradient id="fade"><stop offset="0" stop-color="${C.board}" stop-opacity="0"/><stop offset="1" stop-color="${C.board}"/></linearGradient></defs><rect x="${width - 24}" width="24" height="${height}" fill="url(#fade)"/>`)
}

function drawCanvas(body: Element, out: string[]) {
  const {width, height} = miniatureSize
  out.push(`<defs><pattern id="dots" width="10" height="10" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".8" fill="#cbd6e3"/></pattern></defs><rect width="${width}" height="${height}" fill="${C.canvas}"/><rect width="${width}" height="${height}" fill="url(#dots)"/>`)
  const px = (style: string, name: string) => Number(new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*(-?[\\d.]+)px`, "i").exec(style)?.[1] ?? NaN)
  const items = Array.from(body.children).filter(element => !skipped.has(element.localName) && !element.classList.contains("ww-canvas-starting-view")).map(element => {
    const style = element.getAttribute("style") ?? ""
    return {element, x: px(style, "left") || 0, y: px(style, "top") || 0, w: px(style, "width") || 240, h: px(style, "height") || 120}
  }).slice(0, 24)
  if(!items.length) return
  const minX = Math.min(...items.map(item => item.x)), minY = Math.min(...items.map(item => item.y))
  const maxX = Math.max(...items.map(item => item.x + item.w))
  const scale = Math.min(1, (width - 16) / Math.max(1, maxX - minX))
  for(const item of items) {
    const x = 8 + (item.x - minX) * scale, y = 8 + (item.y - minY) * scale
    const w = Math.max(24, item.w * scale), h = Math.max(14, item.h * scale)
    if(y > height) continue
    if(item.element.matches("img, figure, picture, video, svg")) { picture(out, x, y, w, h); continue }
    out.push(`<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" rx="3" fill="${C.white}" stroke="${C.line}"/>`)
    const pen: Pen = {out, x: x + 4, y: y + 3, width: w - 8, bottom: y + h - 2}
    text(pen, clean(item.element.textContent) || widgetName(item.element.localName), 6.4, {max: Math.max(1, Math.floor((h - 4) / 8.4))})
  }
}

/** The document's miniature: its own layout and words drawn as SVG, 327 px wide, pictures as placeholders. */
export function documentMiniature(doc: Document) {
  const {width, height} = miniatureSize
  const body = doc.body
  const out: string[] = []
  const classes = body?.classList
  const slides = body ? Array.from(body.querySelectorAll("section.ww-slide, webwriter-slide")) : []
  const columns = body ? Array.from(body.querySelectorAll(":scope > section.ww-board-column, :scope > section.ww-board-group > section.ww-board-column")) : []
  if(!body) out.push(`<rect width="${width}" height="${height}" fill="${C.doc}"/>`)
  else if(classes?.contains("ww-board") && columns.length) drawBoard(columns, out)
  else if(slides.length && (classes?.contains("ww-slides") || blocksOf(body)[0]?.localName === "webwriter-slides")) drawSlides(slides, out)
  else if(classes?.contains("ww-canvas")) drawCanvas(body, out)
  else drawDocument(body, out)
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${FONT}">${out.join("")}</svg>`
}

/** An SVG as a percent-encoded data URL (smaller than base64 for markup). */
export const svgDataURL = (svg: string) =>
  `data:image/svg+xml,${svg.replace(/[%#<>"\n\r\t]/g, character => encodeURIComponent(character))}`

// --- The heroes ----------------------------------------------------------------------------

type HeroSource = {src: string, alt: string, element: Element}

/** The document's pictures in reading order, without repeats: the hero candidates. */
export function documentPictures(doc: Document, limit = heroLimit): HeroSource[] {
  const seen = new Set<string>()
  const pictures: HeroSource[] = []
  for(const element of Array.from(doc.body?.querySelectorAll("img[src], video[poster]") ?? [])) {
    const src = (element.getAttribute("src") ?? element.getAttribute("poster") ?? "").trim()
    if(!src || seen.has(src) || !/^(data:image\/|https?:|\/)/i.test(src) || /^data:image\/svg/i.test(src)) continue
    const width = Number(element.getAttribute("width")), height = Number(element.getAttribute("height"))
    if((width && width < 64) || (height && height < 48)) continue
    seen.add(src)
    pictures.push({src, alt: clean(element.getAttribute("alt") ?? element.getAttribute("aria-label")), element})
    if(pictures.length === limit) break
  }
  return pictures
}

const renditions = new Map<string, DocumentCardHero>()

/** One hero: an embedded picture scaled to `heroMaxSide` (WebP, JPEG where the canvas cannot encode WebP); a linked one by its address. */
async function hero(source: HeroSource): Promise<DocumentCardHero> {
  const known = renditions.get(source.src)
  if(known) return {...known, alt: source.alt}
  const linked: DocumentCardHero = {src: source.src, alt: source.alt}
  if(!source.src.startsWith("data:") || typeof document === "undefined" || typeof Image === "undefined") return linked
  try {
    const image = new Image()
    image.src = source.src
    await image.decode()
    const scale = Math.min(1, heroMaxSide / Math.max(image.naturalWidth, image.naturalHeight))
    const width = Math.max(1, Math.round(image.naturalWidth * scale)), height = Math.max(1, Math.round(image.naturalHeight * scale))
    const canvas = document.createElement("canvas")
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext("2d")
    if(!context) return linked
    context.drawImage(image, 0, 0, width, height)
    let src = canvas.toDataURL("image/webp", .8)
    let type = "image/webp"
    if(!src.startsWith("data:image/webp")) { src = canvas.toDataURL("image/jpeg", .82); type = "image/jpeg" }
    const rendition = {src, alt: source.alt, type, width, height}
    renditions.set(source.src, rendition)
    return rendition
  }
  catch { return linked }
}

/** The document's hero pictures for its card. */
export async function documentHeroes(doc: Document) {
  return Promise.all(documentPictures(doc).map(hero))
}

const thumbnailCaptureTimeout = 5_000

async function capturedThumbnail(capture: (signal: AbortSignal) => Promise<string | undefined>) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(() => resolve(undefined), thumbnailCaptureTimeout)
  })
  try {
    const image = await Promise.race([capture(controller.signal), timeout])
    if(image && /^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(image)) return image
  }
  catch { /* The SVG drawing remains available when the capture fails. */ }
  finally {
    clearTimeout(timer)
    controller.abort()
  }
}

/** Write the card from the document being saved, falling back to SVG when capture is unavailable. */
export async function withDocumentCard(html: string, doc: Document, capture?: (signal: AbortSignal) => Promise<string | undefined>) {
  try {
    const [heroes, miniature] = await Promise.all([documentHeroes(doc), capture && capturedThumbnail(capture)])
    return writeDocumentCard(html, {heroes, miniature: miniature ?? svgDataURL(documentMiniature(doc))})
  }
  catch(error) {
    console.warn("The document's card could not be written.", error)
    return html
  }
}
