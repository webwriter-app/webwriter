import {createLayoutPrimitive, layoutAllowsPrimitive, layoutContainer, layoutContainerOf, layoutPrimitive, type LayoutContainer} from "./document-layout"
import {allowsStructuralChildren} from "./structural-editing"
import {getDocumentRoot, isBoardRoot} from "./document-template"

const htmlNamespace = "http://www.w3.org/1999/xhtml"
const svgNamespace = "http://www.w3.org/2000/svg"

const asElement = (node: Node) => node.nodeType === 1 ? node as Element : null
const isHeading = (element: Element | null) => element?.namespaceURI === htmlNamespace && element.matches("h2:not([is])")
const isOpaque = (element: Element) => element.namespaceURI === htmlNamespace
  && (element.hasAttribute("is") || element.localName.includes("-"))

const isMath = (element: Element | null) => element?.namespaceURI === "http://www.w3.org/1998/Math/MathML" && element.localName === "math"

/** Comments, formatting whitespace and document resources do not occupy any layout slot. */
const isLayoutNeutral = (node: Node) => node.nodeType === 8 || node.nodeType === 7
  || node.nodeType === 3 && /^[\t\n\f\r ]*$/.test(node.nodeValue ?? "")
  || (asElement(node)?.namespaceURI === htmlNamespace && (node as Element).matches("style, script, link, meta, template"))

function spatialItem(element: Element | null) {
  return element && (element.namespaceURI === htmlNamespace || element.namespaceURI === svgNamespace && element.localName === "svg")
}

/** Checks proposed children in their destination's layout, including detached primitives. */
export function allowsLayoutChildren(parent: Element, children: readonly Node[], complete = true) {
  const check = (kind: LayoutContainer | null, nodes: readonly Node[], requireChildren: boolean, recurse: (node: Node) => boolean): boolean => {
    let heading = false, viewport = false, slide = false, navigation = false, startingView = false
    for(const node of nodes) {
      if(isLayoutNeutral(node)) continue
      const element = asElement(node)
      const role = layoutPrimitive(element)
      if(role) {
        if(!layoutAllowsPrimitive(kind, role)) return false
        if((kind === "group" || kind === "column") && requireChildren && !heading) return false
        if(role === "viewport") { if(viewport) return false; viewport = true }
        if(role === "slide") slide = true
        if(role === "slideNavigation" || role === "slideDirections") { if(navigation) return false; navigation = true }
        if(role === "startingView") { if(startingView) return false; startingView = true }
      }
      else if(kind === "slides" || kind === "viewport" || kind === "board") return false
      else if(kind === "group" || kind === "column") {
        if(heading || !isHeading(element)) return false
        heading = true
      }
      else if((kind === "canvas" || kind === "slide") && !spatialItem(element)
        && (requireChildren || node.nodeType !== 3 && !isMath(element))) return false

      if(!recurse(node)) continue
      if(node.nodeType === 11 && !check(kind, Array.from(node.childNodes), false, () => true)) return false
      if(element && !isOpaque(element) && !check(layoutContainer(role), Array.from(element.childNodes), true, () => true)) return false
    }
    return !requireChildren || (kind !== "slides" || viewport) && (kind !== "viewport" || slide)
      && (kind !== "group" && kind !== "column" || heading)
  }
  // A fragment contributes its children to the destination's own cardinality.
  const nodes = children.flatMap(node => node.nodeType === 11 ? Array.from(node.childNodes) : [node])
  const structural = allowsStructuralChildren(parent, nodes, complete)
  if(structural !== null) return structural
  if(isOpaque(parent) && !isBoardRoot(parent)) return true
  return check(layoutContainerOf(parent), nodes, complete, node => !complete || node.parentNode !== parent)
}

/** Repair structure introduced outside editor commands by moving authored nodes
 * into the existing layout primitives. Leave ordinary content subtrees alone. */
export function repairLayout(body: HTMLElement) {
  const root = getDocumentRoot(body)
  if(root !== body && isBoardRoot(root)) body = root as HTMLElement
  const mode = layoutContainerOf(body), doc = body.ownerDocument
  if(!mode) return false
  let changed = false
  const insert = (parent: Element, node: Node, before: Node | null = null) => {
    const movable = parent as Element & {moveBefore?: (node: Node, before: Node | null) => void}
    if(asElement(node) && node.isConnected && parent.isConnected && movable.moveBefore) movable.moveBefore(node, before)
    else parent.insertBefore(node, before)
    changed = true
  }

  const spatial = (parent: Element, singleton: "startingView" | "slideDirections") => {
    let seen = false, paragraph: HTMLElement | null = null
    for(const node of Array.from(parent.childNodes)) {
      if(layoutPrimitive(node) === singleton) {
        if(seen) {
          for(const child of Array.from(node.childNodes)) insert(parent, child, node)
          node.parentNode?.removeChild(node)
          changed = true
        }
        seen = true
      }
    }
    for(const node of Array.from(parent.childNodes)) {
      if(isMath(asElement(node))) {
        const container = doc.createElement("p")
        insert(parent, container, node)
        insert(container, node)
      }
      if(node.nodeType !== 3 || isLayoutNeutral(node)) { paragraph = null; continue }
      if(!paragraph) {
        paragraph = doc.createElement("p")
        insert(parent, paragraph, node)
      }
      insert(paragraph, node)
    }
  }

  const board = (parent: Element, kind: "board" | "group" | "column") => {
    const significant = Array.from(parent.childNodes).filter(node => !isLayoutNeutral(node))
    const heading = kind === "board" ? null : significant.find(node => isHeading(asElement(node))) ?? doc.createElement("h2")
    if(heading && heading !== significant[0]) insert(parent, heading, significant[0] ?? null)
    let card: Element | null = null
    for(const node of significant) {
      if(node === heading) { card = null; continue }
      const role = layoutPrimitive(node)
      if(role && layoutAllowsPrimitive(kind, role)) {
        card = null
        if(role === "group" || role === "column") board(node as Element, role)
      }
      else {
        if(!card) {
          let column = parent
          if(kind !== "column") {
            column = createLayoutPrimitive(doc, "column")
            column.append(doc.createElement("h2"))
            insert(parent, column, node)
          }
          card = createLayoutPrimitive(doc, "card")
          insert(column, card, kind === "column" ? node : null)
        }
        insert(card, node)
      }
    }
  }

  if(mode === "canvas") spatial(body, "startingView")
  if(mode === "board") board(body, "board")
  if(mode === "slides") {
    const children = Array.from(body.childNodes)
    let viewport = children.find(node => layoutPrimitive(node) === "viewport") as Element | undefined
    if(!viewport) {
      viewport = createLayoutPrimitive(doc, "viewport")
      insert(body, viewport, children.find(node => !isLayoutNeutral(node)) ?? null)
    }
    const navigation = children.find(node => layoutPrimitive(node) === "slideNavigation")
    let before = viewport.firstChild
    for(const node of children) {
      if(node === viewport) { before = null; continue }
      if(node === navigation || isLayoutNeutral(node)) continue
      const role = layoutPrimitive(node)
      if(role === "viewport" || role === "slideNavigation") {
        for(const child of Array.from(node.childNodes)) insert(viewport, child, before)
        body.removeChild(node)
        changed = true
      }
      else insert(viewport, node, before)
    }
    let slide: Element | null = null, hasSlide = false
    for(const node of Array.from(viewport.childNodes)) {
      if(isLayoutNeutral(node)) continue
      if(layoutPrimitive(node) === "slide") {
        hasSlide = true
        slide = null
      }
      else {
        if(!slide) {
          slide = createLayoutPrimitive(doc, "slide")
          insert(viewport, slide, node)
          hasSlide = true
        }
        insert(slide, node)
      }
    }
    if(!hasSlide) insert(viewport, createLayoutPrimitive(doc, "slide"))
    for(const child of Array.from(viewport.children)) if(layoutPrimitive(child) === "slide") spatial(child, "slideDirections")
  }
  return changed
}
