import {layoutPrimitive} from "./document-layout"
import {getDocumentRoot} from "./document-template"
import {documentLayoutWithPackages, legacyLayoutFor} from "./legacy-layout-migration"
import type {WebWriterPackage} from "./packages"

/**
 * Findings about a change that an AI proposes, read from the current document
 * and the operations before anything is applied: what the change removes
 * besides what it adds, the addresses and IDs it changes, IDs it repeats inside
 * a widget, and what it changes outside a selection the request is about. The model weighs them against the
 * request in its check round (see ai-client.ts); they are not errors.
 */

/** An operation of a proposal with its target resolved in the current document. */
export type AIChangeForCheck = {
  type: string
  target?: Node
  html?: string
  text?: string
  attributes?: Record<string, string | null>
}

type Item = {key: string, label: string}

const maximumFindings = 8
const normalize = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim()
const clip = (text: string, length = 60) => text.length > length ? `${text.slice(0, length - 1)}…` : text
const isWidget = (element: Element) => element.localName.includes("-")
const describe = (node: Node) => {
  const element = node instanceof Element ? node : node.parentElement
  const text = clip(normalize(node.textContent))
  return `<${element?.localName ?? "text"}>${text ? ` “${text}”` : ""}`
}

function addressLabel(tag: string, value: string) {
  const address = clip(value, 100)
  if(tag === "img") return `the image ${address}`
  if(tag === "a") return `the link to ${address}`
  if(["video", "audio", "source", "track"].includes(tag)) return `the media file ${address}`
  if(["iframe", "object", "embed"].includes(tag)) return `the embedded page ${address}`
  return `the address ${address}`
}

/** What a reader would miss if this element went: its heading (by text), its ID or widget, and its addresses. */
function ownItems(element: Element): Item[] {
  const items: Item[] = []
  const tag = element.localName
  if(/^h[1-6]$/.test(tag)) {
    const text = normalize(element.textContent)
    if(text) items.push({key: `heading:${text}`, label: `the heading “${clip(text)}”`})
  }
  else if(element.id) items.push({key: `id:${element.id}`, label: `<${tag} id="${element.id}">`})
  else if(isWidget(element)) items.push({key: `widget:${tag}`, label: `a <${tag}>`})
  for(const name of ["src", "href", "poster", "data"]) {
    const value = element.getAttribute(name)?.trim()
    if(!value || value.startsWith("#") || /^(data|javascript|blob):/i.test(value)) continue
    items.push({key: `address:${value}`, label: addressLabel(tag, value)})
  }
  return items
}

/** The items of `root` and its descendants, except in `skip`. Widgets count as one item each; their contents are theirs. */
function contentItems(root: Node, includeRoot = true, skip: Node[] = []): Item[] {
  const items: Item[] = []
  const visit = (element: Element) => {
    if(skip.some(node => node === element || node.contains(element))) return
    items.push(...ownItems(element))
    if(!isWidget(element)) for(const child of element.children) visit(child)
  }
  if(root instanceof Element && includeRoot) visit(root)
  else for(const child of Array.from((root as ParentNode).children ?? [])) visit(child)
  return items
}

const fragment = (body: HTMLElement, html: string) => {
  const template = body.ownerDocument.createElement("template")
  template.innerHTML = html
  return template.content
}

const headingOf = (node: Node) => (node instanceof Element ? node : node.parentElement)?.closest("h1, h2, h3, h4, h5, h6") ?? null

const count = (items: Item[]) => {
  const counts = new Map<string, {label: string, count: number}>()
  for(const item of items) counts.set(item.key, {label: item.label, count: (counts.get(item.key)?.count ?? 0) + 1})
  return counts
}

/** Headings, addresses, IDs and widgets in the targets that neither the change nor the rest of the document keeps. */
function removedItems(body: HTMLElement, changes: AIChangeForCheck[]): string[] {
  const replaced = changes.filter(change => change.target && ["replace_html", "replace_document", "set_text"].includes(change.type))
  // What these targets hold now does not stay; a heading whose text changes counts as replaced.
  const gone = [...replaced, ...changes.filter(change => change.target && change.type === "remove")]
    .flatMap(change => change.type === "set_text" ? [change.target!, headingOf(change.target!) ?? change.target!] : [change.target!])
  const before: Item[] = [], after: Item[] = [], findings: string[] = []
  for(const change of replaced) {
    const heading = change.type === "set_text" ? headingOf(change.target!) : change.target instanceof Element && /^h[1-6]$/.test(change.target.localName) ? change.target : null
    // A heading written anew as a heading is renamed, not removed.
    const replacement = change.type === "set_text" ? undefined : fragment(body, change.html ?? "")
    const single = replacement?.children.length === 1 && /^h[1-6]$/.test(replacement.children[0].localName) ? replacement.children[0] : null
    if(heading && (change.type === "set_text" || single)) {
      const text = normalize(heading.textContent)
      const renamed = normalize(single ? single.textContent : (heading.textContent ?? "").replace(change.target!.textContent ?? "", change.text ?? ""))
      if(text && renamed && text !== renamed) findings.push(`Renames the heading “${clip(text)}” to “${clip(renamed)}”.`)
      continue
    }
    before.push(...contentItems(change.target!, change.target !== body))
  }
  for(const change of changes) if(typeof change.html === "string") after.push(...contentItems(fragment(body, change.html), false))
  // What stays elsewhere in the document still counts as kept, such as a heading that is moved.
  const remaining = count([...after, ...contentItems(body, false, gone)])
  for(const [key, {label, count: number}] of count(before)) {
    const missing = number - (remaining.get(key)?.count ?? 0)
    if(missing <= 0) continue
    findings.push(key.startsWith("widget:") && number > 1 ? `Removes ${missing} of ${number} ${label.replace(/^a /, "")} widgets.` : `Removes ${label}.`)
  }
  return findings
}

/** Addresses and IDs that set_attributes changes on elements already in the document. */
function changedAttributes(changes: AIChangeForCheck[]): string[] {
  const findings: string[] = []
  for(const change of changes) {
    if(change.type !== "set_attributes" || !(change.target instanceof Element) || !change.attributes) continue
    for(const name of ["src", "href", "poster", "data", "id"]) {
      if(!Object.hasOwn(change.attributes, name)) continue
      const previous = change.target.getAttribute(name), next = change.attributes[name]
      if(!previous || previous === next) continue
      findings.push(next === null
        ? `Removes ${name}="${clip(previous, 100)}" from <${change.target.localName}>.`
        : `Changes ${name} of <${change.target.localName}> from “${clip(previous, 100)}” to “${clip(next, 100)}”.`)
    }
  }
  return findings
}

/** IDs repeated among the parts of one widget. The editor renames repeated IDs
 * of authored elements but leaves widget content alone, since only the widget
 * knows which part its own references, such as a solution, mean. */
function repeatedWidgetIds(body: HTMLElement, changes: AIChangeForCheck[]): string[] {
  const findings: string[] = []
  for(const change of changes) {
    if(typeof change.html !== "string") continue
    const counts = new Map<Element, Map<string, number>>()
    for(const element of fragment(body, change.html).querySelectorAll("[id]")) {
      let widget = element.parentElement
      while(widget && !isWidget(widget)) widget = widget.parentElement
      if(!widget || !element.id) continue
      const ids = counts.get(widget) ?? new Map<string, number>()
      counts.set(widget, ids.set(element.id, (ids.get(element.id) ?? 0) + 1))
    }
    for(const [widget, ids] of counts) for(const [id, number] of ids) if(number > 1) {
      findings.push(`Gives ${number} parts of a <${widget.localName}> the ID “${clip(id, 100)}”. A widget tells its parts apart by ID, so give each its own and check what refers to them, such as a solution.`)
    }
  }
  return findings
}

/** Changes beyond the selected text, when the request is about a selection. */
function outsideSelection(body: HTMLElement, changes: AIChangeForCheck[], selection: Range): string[] {
  const findings: string[] = []
  for(const change of changes) {
    const target = change.target
    // Insertions add next to the selection, and replace_selection writes the selection itself.
    if(!target || ["insert_html", "insert_widget", "replace_selection"].includes(change.type)) continue
    const holdsSelection = target === selection.commonAncestorContainer || target.contains(selection.commonAncestorContainer)
    if(holdsSelection) {
      if(change.type === "remove") findings.push(`Removes ${describe(target)}, which holds more than the selected text.`)
      if(!["replace_html", "replace_document", "set_text"].includes(change.type)) continue
      const range = body.ownerDocument.createRange()
      range.selectNodeContents(target)
      range.setEnd(selection.startContainer, selection.startOffset)
      const before = normalize(range.toString())
      range.selectNodeContents(target)
      range.setStart(selection.endContainer, selection.endOffset)
      const after = normalize(range.toString())
      const text = normalize(change.type === "set_text" ? change.text : fragment(body, change.html ?? "").textContent)
      if(!text.startsWith(before) || !text.endsWith(after)) {
        findings.push(`Changes the text around the selected text in ${describe(target)}: what comes before or after the selection is not kept as it was.`)
      }
    }
    else if(!selection.intersectsNode(target)) findings.push(`Changes ${describe(target)}, which lies outside the selected text.`)
  }
  return findings
}

/**
 * Findings about `changes` to `body`, for the model to weigh against the request.
 * `selection` is the selected text the request is about, if it is about one.
 */
export function aiChangeFindings(body: HTMLElement, changes: AIChangeForCheck[], selection?: Range): string[] {
  const findings = [
    ...removedItems(body, changes),
    ...changedAttributes(changes),
    ...repeatedWidgetIds(body, changes),
    ...selection && !selection.collapsed ? outsideSelection(body, changes, selection) : [],
  ]
  return [...new Set(findings)].slice(0, maximumFindings)
}

/** Count authored layout structure independently of the visible slide and selection. */
export function aiDocumentReviewFacts(body: HTMLElement, packages: readonly WebWriterPackage[] = []) {
  const mode = documentLayoutWithPackages(body, packages)
  const root = getDocumentRoot(body)
  const children = Array.from(root.children)
  if(mode === "board") {
    const groups = children.filter(node => layoutPrimitive(node) === "group")
    const columns = children.flatMap(node => layoutPrimitive(node) === "group" ? Array.from(node.children) : [node])
      .filter(node => layoutPrimitive(node) === "column")
    return {
      boardGroupTitles: groups.map(group => normalize(group.querySelector(":scope > h2")?.textContent)),
      boardColumns: columns.map(column => ({
        title: normalize(column.querySelector(":scope > h2")?.textContent),
        cards: Array.from(column.children).filter(node => layoutPrimitive(node) === "card").length,
      })),
    }
  }
  if(mode === "slides") {
    const textBlocks = "p,h1,h2,h3,h4,h5,h6,blockquote,pre,ul,ol,dl"
    const lineCount = (node: Element): number => {
      const nested = Array.from(node.children).filter(child => child.matches(`${textBlocks},li,dt,dd`))
      const text = node.textContent?.trim() ?? ""
      if(nested.length) return nested.reduce((count, child) => count + lineCount(child), 0)
      return text ? (node.matches("pre") ? text.split(/\r?\n/).length : 1 + node.querySelectorAll("br").length) : 0
    }
    const page = root === body ? undefined : legacyLayoutFor(mode, packages)?.page
    const slides = page ? children.filter(node => node.localName === page)
      : children.filter(node => layoutPrimitive(node) === "viewport")
        .flatMap(viewport => Array.from(viewport.children).filter(node => layoutPrimitive(node) === "slide"))
    return {slides: slides.map(slide => {
      const nodes = Array.from(slide.children)
      const heading = nodes.find(node => node.matches("h1,h2,h3,h4,h5,h6"))
      const bodyLines = nodes.filter(node => node !== heading && node.matches(textBlocks))
        .reduce((count, node) => count + lineCount(node), 0)
      return {title: normalize(heading?.textContent), authoredBodyLines: bodyLines}
    })}
  }
  return {}
}
