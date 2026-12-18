import {stripActiveContent} from "./active-content"
import {createLayoutPrimitive, documentLayoutMode, layoutPrimitive, removePortableLayoutStyles} from "./document-layout"
import {getDocumentTemplate, viewportDocumentStyles, type DocumentLayoutMode} from "./document-template"
import {isPackageLayout, packageMemberConfig, type PackageMember, type WebWriterPackage} from "./packages"

export type LegacyLayoutMode = Exclude<DocumentLayoutMode, "document">

export type LegacyWidgetLayout = {
  mode: LegacyLayoutMode
  host: string
  page?: string
  member: PackageMember
  pkg: WebWriterPackage
}

const pagesPackage = "@webwriter/pages"

/** Only the known Pages layouts can receive former built-in documents and preferences. */
export function legacyLayoutHost(packageName: string, mode: string) {
  if(packageName === pagesPackage && (mode === "canvas" || mode === "slides" || mode === "board")) return `webwriter-${mode}`
}

export function legacyLayoutFor(mode: DocumentLayoutMode, packages: readonly WebWriterPackage[]): LegacyWidgetLayout | undefined {
  if(mode === "document") return
  for(const pkg of packages) {
    const host = legacyLayoutHost(pkg.name, mode)
    if(!host) continue
    const page = mode === "slides" ? "webwriter-page" : undefined
    const widget = (tag: string) => pkg.members.some(item => item.kind === "widget" && item.tagName === tag)
    if(!widget(host) || page && !widget(page)) continue
    for(const member of pkg.members) {
      const layout = packageMemberConfig(pkg, member)?.layout
      if(!member.insertable || !isPackageLayout(layout) || layout.variant) continue
      if((member.kind === "widget" ? member.tagName : layout.host) === host) return {mode, host, page, member, pkg}
    }
  }
}

/** An installed package can report a familiar layout to automation clients. */
export function documentLayoutWithPackages(body: HTMLElement, packages: readonly WebWriterPackage[]): DocumentLayoutMode {
  const native = documentLayoutMode(body)
  if(native !== "document") return native
  const host = getDocumentTemplate(body)
  if(host) for(const mode of ["canvas", "slides", "board"] as const) {
    if(legacyLayoutFor(mode, packages)?.host === host.localName) return mode
  }
  return "document"
}

export function ensureViewportDocumentStyles(doc: Pick<Document, "head" | "createElement">) {
  if(Array.from(doc.head.querySelectorAll("style")).some(style => style.textContent === viewportDocumentStyles)) return
  const style = doc.createElement("style")
  style.textContent = viewportDocumentStyles
  doc.head.append(style)
}

const isWhitespace = (node: Node) => node.nodeType === 3 && !node.textContent?.trim()
const isTrivia = (node: Node) => node.nodeType === 8 || isWhitespace(node)
const isResource = (node: Node) => node.nodeType === 1 && (node as Element).matches("link, meta, script, style, template")
const element = (node: Node): Element | null => node.nodeType === 1 ? node as Element : null
const isLegacyMarker = (value: string) => value.startsWith("◆")

function generatedAttributes(node: Element, classes: string[], allowed: Record<string, string>) {
  return Array.from(node.attributes).every(({name, value, namespaceURI}) => !namespaceURI && (name === "class"
    ? value.split(/\s+/).every(token => !token || classes.includes(token) || isLegacyMarker(token))
    : Object.hasOwn(allowed, name) && value === allowed[name]))
}

function generatedLinks(nav: Element, kind: "slideNavigation" | "slideDirections", slideIds: Set<string>) {
  const hrefs = new Set([...slideIds].map(id => `#${encodeURIComponent(id)}`))
  const strip = kind === "slideNavigation"
  if(!generatedAttributes(nav, [strip ? "ww-slides-navigation" : "ww-slide-directions"],
    {contenteditable: "false", "aria-label": strip ? "Slides" : "Slide navigation"})) return false
  return Array.from(nav.childNodes).every(node => {
    if(isWhitespace(node)) return true
    const link = element(node)
    if(!link?.matches("a:not([is])") || link.childElementCount || Array.from(link.childNodes).some(child => child.nodeType !== 3)) return false
    const label = link.getAttribute("aria-label") ?? ""
    const href = link.getAttribute("href") ?? ""
    const direction = link.matches(".ww-slide-previous") ? "previous" : "next"
    if(strip ? !/^\d+$/.test(link.textContent ?? "") || !/^Slide \d+$/.test(label) || !hrefs.has(href)
      : label !== (direction === "previous" ? "Previous slide" : "Next slide")
        || link.textContent !== (direction === "previous" ? "‹" : "›")
        || (href ? !hrefs.has(href) : link.getAttribute("aria-disabled") !== "true")) return false
    return generatedAttributes(link, strip ? [] : [`ww-slide-${direction}`],
      {href, draggable: "false", "aria-label": label, ...(href ? {} : {"aria-disabled": "true"})})
  })
}

function createRoot(doc: Document, layout: LegacyWidgetLayout) {
  const root = doc.createElement(layout.host)
  root.setAttribute("role", "document")
  return root
}

/** Move live elements in the same document without restarting CSS, widgets or frames where supported. */
function moveNode(parent: Element, child: Node) {
  const move = (parent as Element & {moveBefore?: (node: Node, before: Node | null) => void}).moveBefore
  if(move && parent.isConnected && child.isConnected && (child.nodeType === 1 || child.nodeType === 3)) move.call(parent, child, null)
  else parent.appendChild(child)
}

/** Convert known native layout HTML with no custom structural wrappers.
 * The native fallback handles any shape whose conversion would discard authored data. */
export function migrateLegacyLayout(doc: Document, packages: readonly WebWriterPackage[]) {
  const {body} = doc
  const layout = legacyLayoutFor(documentLayoutMode(body), packages)
  if(!layout) return false
  const nodes = Array.from(body.childNodes)
  if(nodes.some(node => !isTrivia(node) && !isResource(node) && !element(node))) return false
  const content = nodes.filter(node => !isTrivia(node) && !isResource(node)).map(node => element(node)!)
  const root = createRoot(doc, layout)
  let viewport: Element | undefined
  let navigation: Element | undefined
  const replacements = new Map<Element, {page: Element, directions?: Element}>()
  if(layout.mode === "slides") {
    viewport = content.find(node => layoutPrimitive(node) === "viewport")
    navigation = content.find(node => layoutPrimitive(node) === "slideNavigation")
    if(!viewport || content.some(node => node !== viewport && node !== navigation)
      || !generatedAttributes(viewport, ["ww-slides-viewport"], {})) return false
    const slides = Array.from(viewport.children)
    if(!slides.length || Array.from(viewport.childNodes).some(node => !isTrivia(node) && layoutPrimitive(element(node)) !== "slide")) return false
    const ids = new Set(slides.map(slide => slide.id).filter(Boolean))
    if(navigation && !generatedLinks(navigation, "slideNavigation", ids)) return false
    for(const slide of slides) {
      if(Array.from(slide.childNodes).some(node => !element(node) && !isTrivia(node))) return false
      const directions = Array.from(slide.children).filter(node => layoutPrimitive(node) === "slideDirections")
      if(directions.length > 1 || directions[0] && !generatedLinks(directions[0], "slideDirections", ids)) return false
      const page = doc.createElement(layout.page!)
      for(const {namespaceURI, name, value} of slide.attributes) {
        if(name === "class") continue
        if(namespaceURI) page.setAttributeNS(namespaceURI, name, value)
        else page.setAttribute(name, value)
      }
      const classes = Array.from(slide.classList).filter(name => name !== "ww-slide" && !isLegacyMarker(name))
      if(classes.length) page.className = classes.join(" ")
      replacements.set(slide, {page, directions: directions[0]})
    }
  }
  else if(layout.mode === "board" && content.some(node => !["column", "group"].includes(layoutPrimitive(node) ?? ""))) return false

  // The host and replacement slide elements are prepared before the first
  // change. Existing content is reparented in place without serialization.
  body.insertBefore(root, content[0] ?? null)
  for(const node of nodes) {
    if(isResource(node) || node === navigation) continue
    if(node === viewport) {
      for(const child of Array.from(viewport!.childNodes)) {
        const replacement = replacements.get(child as Element)
        if(!replacement) { moveNode(root, child); continue }
        const {page, directions} = replacement
        root.append(page)
        for(const item of Array.from(child.childNodes)) if(item !== directions) moveNode(page, item)
      }
      viewport!.remove()
    }
    else moveNode(root, node)
  }
  navigation?.remove()
  body.classList.remove(`ww-${layout.mode}`)
  if(!body.classList.length) body.removeAttribute("class")
  removePortableLayoutStyles(doc, layout.mode)
  ensureViewportDocumentStyles(doc)
  return true
}

/** Use the package's own starter when the layout is registered as a snippet. */
export function initializePackageLayout(doc: Document, layout: LegacyWidgetLayout, snippet?: string) {
  if(layout.member.kind === "snippet") {
    if(!snippet) return null
    const template = doc.createElement("template")
    template.innerHTML = snippet.trim()
    stripActiveContent(template.content)
    const root = template.content.firstElementChild
    if(!root || root.localName !== layout.host || template.content.childNodes.length !== 1) return null
    root.setAttribute("role", "document")
    doc.body.append(root)
    ensureViewportDocumentStyles(doc)
    return root
  }
  const root = createRoot(doc, layout)
  if(layout.mode === "slides") root.append(doc.createElement(layout.page!))
  else if(layout.mode === "board") {
    const column = createLayoutPrimitive(doc, "column")
    column.append(doc.createElement("h2"))
    root.append(column)
  }
  ensureViewportDocumentStyles(doc)
  doc.body.append(root)
  return root
}
