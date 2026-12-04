// Checks of a whole document before and after a turn that need no model: whether it stayed the same
// where it had to, whether new addresses came from somewhere, and basic accessibility.
import {colorHex} from "../../src/css-color"

export type DocumentIssue = {kind: "unchanged" | "preserve" | "address" | "forbidden" | "accessibility" | "setup", message: string}

export type DocumentCheckOptions = {
  expect?: "change" | "no-change"
  preserve: string[]
  /** Every comment of the start document must still be there. */
  preserveComments?: boolean
  /** Preserved elements are compared without their inline styles, for requests that restyle the document. */
  restyle?: boolean
  /** true: all addresses; "media": only those of images, audio, video and embeds, so links to pages stay free; a list: all, plus these. */
  addresses?: boolean | "media" | string[]
  /** Addresses the attempt was given, which the document may also use: attachment file names, and media addresses a search_media result returned. */
  givenAddresses?: string[]
  forbid: string[]
  accessibility?: boolean
}

/** The body of HTML that is a body's contents, or a <body> element with its attributes. */
export function parseBody(html: string) {
  return new DOMParser().parseFromString(/^\s*<body[\s>]/i.test(html) ? `<html>${html}</html>` : `<body>${html}</body>`, "text/html").body
}

const outerHTML = (elements: Iterable<Element>, withoutStyles = false) => Array.from(elements, element => {
  if(!withoutStyles) return element.outerHTML
  const copy = element.cloneNode(true) as Element
  for(const styled of [copy, ...copy.querySelectorAll("[style]")]) styled.removeAttribute("style")
  return copy.outerHTML
})

/** Every address the document refers to, except fragments within it and inline data; with `media`, only media addresses. */
export function documentAddresses(body: HTMLElement, media = false) {
  const addresses = new Set<string>()
  const add = (value: string | null) => {
    const address = value?.trim()
    if(address && !address.startsWith("#") && !/^(data|blob|javascript):/i.test(address)) addresses.add(address)
  }
  for(const element of [body, ...body.querySelectorAll("*")]) {
    for(const name of media ? ["src", "poster", "data"] : ["src", "href", "poster", "data", "action", "cite"]) if(element.hasAttribute(name)) add(element.getAttribute(name))
    for(const candidate of (element.getAttribute("srcset") ?? "").split(",")) add(candidate.trim().split(/\s+/)[0] ?? null)
    for(const match of (element.getAttribute("style") ?? "").matchAll(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g)) add(match[2])
  }
  return addresses
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map(index => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
    .map(channel => channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (first: string, second: string) => {
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05)
}
/** An inline color as #rrggbb, or undefined when it is not a plain opaque color. */
const inlineColor = (element: Element | null, property: string) => {
  const value = element instanceof HTMLElement ? element.style.getPropertyValue(property) : ""
  const hex = value ? colorHex(value, "") : ""
  return hex || undefined
}

function accessibilityIssues(body: HTMLElement): DocumentIssue[] {
  const issues: string[] = []
  for(const image of body.querySelectorAll("img:not([alt])")) issues.push(`<img src="${image.getAttribute("src") ?? ""}"> has no alt attribute.`)
  const headings = Array.from(body.querySelectorAll("h1, h2, h3, h4, h5, h6"))
  if(headings.filter(heading => heading.localName === "h1").length > 1) issues.push("The document has more than one h1.")
  headings.forEach((heading, index) => {
    const previous = headings[index - 1]
    if(previous && Number(heading.localName[1]) > Number(previous.localName[1]) + 1) issues.push(`<${heading.localName}> "${heading.textContent?.trim().slice(0, 40)}" skips a level after <${previous.localName}>.`)
  })
  for(const table of body.querySelectorAll("table")) if(!table.querySelector("th")) issues.push(`A table ("${table.textContent?.trim().slice(0, 40)}") has no header cells.`)
  for(const link of body.querySelectorAll("a[href]")) {
    // An image link's text is its image's alt text.
    const text = [link.textContent ?? "", ...Array.from(link.querySelectorAll("img[alt]"), image => image.getAttribute("alt") ?? "")].join(" ").trim()
    if(!text && !link.getAttribute("aria-label")) issues.push(`A link to ${link.getAttribute("href")} has no text.`)
    else if(/^(click here|here|link|more|read more|hier|hier klicken|mehr|weiter)$/i.test(text)) issues.push(`A link's text "${text}" does not say where it leads.`)
  }
  // Inline text colors against the nearest inline background, else the body's, else white.
  for(const element of [body, ...body.querySelectorAll("[style]")]) {
    const color = inlineColor(element, "color")
    if(!color) continue
    let background: string | undefined
    for(let node: Element | null = element; node && !background; node = node.parentElement) background = inlineColor(node, "background-color")
    background ??= "#ffffff"
    const ratio = contrast(color, background)
    if(ratio < 4.5) issues.push(`<${element.localName}> text ${color} on ${background} has a contrast of ${ratio.toFixed(1)}:1 (at least 4.5:1).`)
  }
  return issues.map(message => ({kind: "accessibility", message}))
}

/** Issues of the final document against the start document, for the checks a request asks for. */
export function documentIssues(startHTML: string, finalHTML: string, options: DocumentCheckOptions): DocumentIssue[] {
  const start = parseBody(startHTML), final = parseBody(finalHTML)
  const issues: DocumentIssue[] = []
  if(options.expect === "no-change" && start.outerHTML !== final.outerHTML) issues.push({kind: "unchanged", message: "The document changed, although the turn had to leave it as it was."})
  for(const selector of options.preserve) {
    const before = outerHTML(start.querySelectorAll(selector), options.restyle), after = outerHTML(final.querySelectorAll(selector), options.restyle)
    const missing = before.filter(html => !after.includes(html))
    if(missing.length) issues.push({kind: "preserve", message: `${missing.length} of ${before.length} elements matching ${selector} did not stay as they were (first: ${missing[0].slice(0, 120)}).`})
  }
  if(options.preserveComments) {
    const comments = (body: HTMLElement) => {
      const walker = body.ownerDocument.createTreeWalker(body, NodeFilter.SHOW_COMMENT)
      const found: string[] = []
      for(let node = walker.nextNode(); node; node = walker.nextNode()) found.push((node.textContent ?? "").trim())
      return found
    }
    const kept = comments(final), missing = comments(start).filter(comment => !kept.includes(comment))
    if(missing.length) issues.push({kind: "preserve", message: `${missing.length} comments of the document are gone (first: <!--${missing[0].slice(0, 80)}-->).`})
  }
  if(options.addresses) {
    const media = options.addresses === "media"
    const known = new Set([...documentAddresses(start), ...Array.isArray(options.addresses) ? options.addresses : [], ...options.givenAddresses ?? []])
    const invented = [...documentAddresses(final, media)].filter(address => !known.has(address))
    if(invented.length) issues.push({kind: "address", message: `New addresses that neither the document, an attachment nor a media search gave: ${invented.slice(0, 5).join(", ")}.`})
  }
  for(const selector of options.forbid) {
    const added = final.querySelectorAll(selector).length - start.querySelectorAll(selector).length
    if(added > 0) issues.push({kind: "forbidden", message: `${added} new elements match ${selector}, which the turn must not add.`})
  }
  if(options.accessibility) issues.push(...accessibilityIssues(final))
  return issues
}
