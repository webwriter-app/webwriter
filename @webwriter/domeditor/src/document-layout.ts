import {descendantElements, hasClass, type ReadableElement, type ReadableNode} from "./dom-readers"
import {getDocumentRoot, isViewportDocument} from "./document-template"
import {boardPrintContentStyles} from "./document-layout-print.js"

export type DocumentLayoutMode = "document" | "canvas" | "slides" | "board"
export type DocumentLayoutState = {
  mode: DocumentLayoutMode, canConvert: boolean, zoom: number
  conversions?: Partial<Record<DocumentLayoutMode, string | null>>
}

/** Document lanes stop at flow children; nested content keeps its local layout. */
export function isDocumentFlowChild(element: Element) {
  const parent = element.parentElement, body = element.ownerDocument.body
  return Boolean(parent && body && (parent === body || isViewportDocument(parent)
    && parent.namespaceURI === "http://www.w3.org/1999/xhtml" && !parent.localName.includes("-") && !parent.hasAttribute("is")))
}

/** Placement values emitted when converting a fresh empty document. */
export const emptyLayoutPlacementValues: Record<string, readonly string[]> = {
  position: ["absolute", "static"], left: ["0px", "var(--ww-page-gutter, 1.25rem)"],
  top: ["0px", "1.25rem", "calc(20% + 2.5rem)"],
  width: ["320px", "calc(100% - 2 * var(--ww-page-gutter, 1.25rem))"],
  height: ["20%", "calc(80% - 3.75rem)"],
}

/** Conversion availability shared by the layout picker surfaces. */
export function documentLayoutConversionReason(state: DocumentLayoutState, mode: DocumentLayoutMode) {
  if(mode === state.mode) return null
  if(typeof state.conversions?.[mode] === "string") return state.conversions[mode]
  if(state.conversions?.[mode] === null) return null
  return state.canConvert ? null : "This document’s structure cannot be converted automatically."
}

/** Reset only empty native text placeholders; textless widgets, media,
 * comments and authored attributes still count as document content. */
export function resetEmptyLayoutContent(body: HTMLElement = document.body) {
  const empty = Array.from(body.childNodes).every(node => node instanceof Text ? !node.data.trim()
    : node instanceof HTMLElement && node.matches("p, h1, h2, h3, h4, h5, h6")
      && Array.from(node.attributes).every(attribute => attribute.name === "style" && !node.style.length
        || attribute.name === "class" && Array.from(node.classList).every(name => name.startsWith("◆")))
      && Array.from(node.childNodes).every(child => child instanceof Text ? !child.data.trim()
        : child instanceof HTMLBRElement && Array.from(child.attributes).every(attribute => attribute.name === "class"
          && Array.from(child.classList).every(name => name.startsWith("◆")))))
  if(!empty) return null
  const paragraph = body.ownerDocument.createElement("p")
  body.replaceChildren(paragraph)
  return paragraph
}

export function documentLayoutMode(body: ReadableElement = document.body): DocumentLayoutMode {
  if(getDocumentRoot(body) !== body) return "document"
  // An ambiguous externally authored mode stays readable; never normalize it.
  if([canvasClass, slidesClass, boardClass].filter(name => hasClass(body, name)).length > 1) return "document"
  return hasClass(body, boardClass) ? "board" : hasClass(body, slidesClass) ? "slides" : hasClass(body, canvasClass) ? "canvas" : "document"
}

/** Board structure and styles are authored content, usable without an editor. */
export const boardClass = "ww-board"
export const boardColumnSelector = (suffix = "") => ["body.ww-board > section.ww-board-column:not([is])",
  "body.ww-board > section.ww-board-group:not([is]) > section.ww-board-column:not([is])"].map(selector => selector + suffix).join(", ")
export const boardStyles = `
html:has(> body.ww-board) { height: 100%; overflow: auto; background: #eaf0f6; }
body.ww-board {
  box-sizing: border-box; display: flex; flex-direction: row; flex-wrap: nowrap; align-items: stretch; gap: 1rem;
  width: max-content; min-width: 100%; max-width: none; min-height: 100%; margin: 0; padding: 1.25rem 9rem 1.25rem 1.25rem;
}
body.ww-board > section.ww-board-group:not([is]) {
  box-sizing: border-box; display: grid; grid-template-rows: auto 1fr; grid-auto-columns: max-content; gap: .75rem 1rem;
  flex: 0 0 auto; width: max-content; inline-size: max-content; min-width: 0; max-width: none;
  align-self: flex-start; margin: 0; padding: 1rem; border: 1px solid #c5d3e3; border-radius: 1rem; background: #e0e9f3;
}
body.ww-board > section.ww-board-group:not([is]) > h2:not([is]) {
  grid-column: 1 / -1; min-height: 1.5rem; margin: 0; font-size: 1.125rem; line-height: 1.5; overflow-wrap: anywhere;
}
body.ww-board > section.ww-board-group:not([is]) > section.ww-board-column:not([is]) { grid-row: 2; }
${boardColumnSelector()} {
  box-sizing: border-box; flex: 0 0 auto; width: min(450px, calc(100vw - 2.5rem)); min-width: 0;
  display: flex; flex-direction: column; align-self: flex-start; gap: .75rem; min-height: 10rem;
  margin: 0; padding: 1rem 1rem 3.5rem; border: 1px solid #d4deea; border-radius: .75rem; background: #f4f7fa;
}
${boardColumnSelector(" > h2:not([is])")} {
  margin: 0; padding: 0 3.5rem 0 0; min-height: 1.5rem; font-size: 1rem; line-height: 1.5; overflow-wrap: anywhere;
}
${boardColumnSelector(" > article.ww-board-card:not([is])")} {
  box-sizing: border-box; flex: 0 0 auto; min-width: 0; width: 100%; margin: 0; padding: .75rem;
  border: 1px solid #dbe3ec; border-radius: .5rem; background: white; box-shadow: 0 2px 4px #26374a0a; overflow-wrap: anywhere; overflow: auto;

  /* A definite card height constrains native media without rewriting its
   * authored dimensions. Text, captions and atomic widgets keep their space. */
  &:not([hidden]):has(> :is(picture, img, video, iframe, embed, object, svg):not([is]), > figure:not([is]) > :is(picture, img, video, iframe, embed, object, svg):not([is])) {
    display: flex; flex-direction: column;
    > * { flex-shrink: 0; }
    > :is(picture, img, video, iframe, embed, object, svg):not([is]),
    > figure:not([is]):has(> :is(picture, img, video, iframe, embed, object, svg):not([is])) {
      flex-shrink: 1; min-width: 0; min-height: 0; max-width: 100%; object-fit: contain;
    }
    > picture:not([is], [hidden]), > figure:not([is], [hidden]):has(> :is(picture, img, video, iframe, embed, object, svg):not([is])) {
      display: flex; flex-direction: column;
      > * { flex-shrink: 0; }
      > :is(picture, img, video, iframe, embed, object, svg):not([is]) {
        flex-shrink: 1; min-width: 0; min-height: 0; max-width: 100%; object-fit: contain;
      }
      > picture:not([is], [hidden]) {
        display: flex; flex-direction: column;
        > img:not([is]) { flex-shrink: 1; min-width: 0; min-height: 0; max-width: 100%; object-fit: contain; }
      }
    }
  }
}
${boardColumnSelector(" > article.ww-board-card:not([is]) > :first-child")} { margin-top: 0; }
${boardColumnSelector(" > article.ww-board-card:not([is]) > :last-child")} { margin-bottom: 0; }
/* Match the editor's empty paragraph line box in previews and saved boards. */
:where(${boardColumnSelector(" > article.ww-board-card:not([is]) p:empty")})::before { content: "\\200B"; }
@media print {
  @page ww-board { size: portrait; margin: 10mm; }
  html:has(> body.ww-board) { height: auto; overflow: visible; background: none; }
  body.ww-board { page: ww-board; caret-color: transparent; }
  ${boardPrintContentStyles}
}
`

const nativeLayoutElement = (element: ReadableElement, name: string, className: string) => {
  if(element.nodeType !== 1 || element.localName !== name || element.namespaceURI !== "http://www.w3.org/1999/xhtml") return false
  const matches = (element as ReadableElement & {matches?: Element["matches"]}).matches
  return matches ? matches.call(element, `${name}.${className}:not([is])`)
    : element.localName === name && hasClass(element, className) && !element.hasAttribute("is")
}

const layoutPrimitives = {
  group: ["section", "ww-board-group"],
  column: ["section", "ww-board-column"],
  card: ["article", "ww-board-card"],
  viewport: ["div", "ww-slides-viewport"],
  slide: ["section", "ww-slide"],
  slideNavigation: ["nav", "ww-slides-navigation"],
  slideDirections: ["nav", "ww-slide-directions"],
  startingView: ["div", "ww-canvas-starting-view"],
} as const

type LayoutPrimitive = keyof typeof layoutPrimitives
const layoutPrimitiveRoles = Object.keys(layoutPrimitives) as LayoutPrimitive[]
export type LayoutContainer = Exclude<DocumentLayoutMode, "document"> | "group" | "column" | "card" | "viewport" | "slide"

const layoutPrimitiveParents: Record<LayoutPrimitive, readonly LayoutContainer[]> = {
  group: ["board"], column: ["board", "group"], card: ["column"],
  viewport: ["slides"], slide: ["viewport"], slideNavigation: ["slides"], slideDirections: ["slide"],
  startingView: ["canvas"],
}

function matchesPrimitive(element: ReadableElement, role: LayoutPrimitive) {
  const [tag, className] = layoutPrimitives[role]
  return nativeLayoutElement(element, tag, className)
}

export function layoutPrimitive(element: ReadableNode | null): LayoutPrimitive | undefined {
  if(element?.nodeType !== 1 || !(element as ReadableElement).hasAttribute("class")) return
  return layoutPrimitiveRoles.find(role => matchesPrimitive(element as ReadableElement, role))
}

export function layoutAllowsPrimitive(parent: LayoutContainer | null, role: LayoutPrimitive) {
  return parent !== null && layoutPrimitiveParents[role].includes(parent)
}

export function layoutContainer(role: LayoutPrimitive | undefined): LayoutContainer | null {
  return role === "group" || role === "column" || role === "card" || role === "viewport" || role === "slide" ? role : null
}

export function createLayoutPrimitive<Role extends LayoutPrimitive>(doc: Document, role: Role) {
  const element = doc.createElement(layoutPrimitives[role][0])
  element.className = layoutPrimitives[role][1]
  if(role === "slide") element.tabIndex = -1
  return element
}

/** Layout commands own the classes that give native elements structural roles. */
export function preservesLayoutClasses(element: Element, value: string | null) {
  if(element.namespaceURI !== "http://www.w3.org/1999/xhtml" || element.hasAttribute("is")) return true
  const protectedClasses = element.localName === "body" ? [canvasClass, slidesClass, boardClass]
    : layoutPrimitiveRoles.flatMap(role => layoutPrimitives[role][0] === element.localName ? [layoutPrimitives[role][1]] : [])
  const next = new Set(value?.split(/\s+/))
  return protectedClasses.every(name => element.classList.contains(name) === next.has(name))
}

/** Finds the active layout container for a live destination. */
export function layoutContainerOf(element: Element | null): LayoutContainer | null {
  if(!element) return null
  if(element === element.ownerDocument.body) {
    const mode = documentLayoutMode(element as HTMLElement)
    return mode === "document" ? null : mode
  }
  const role = layoutPrimitive(element)
  return role && layoutAllowsPrimitive(layoutContainerOf(element.parentElement), role) ? layoutContainer(role) : null
}

export function isBoardGroup<T extends ReadableNode>(node: T | null): node is T & (T extends Node ? HTMLElement : ReadableElement & {readonly namespaceURI: "http://www.w3.org/1999/xhtml"})
export function isBoardGroup(node: Node | null): node is HTMLElement
export function isBoardGroup(node: ReadableNode | null): node is ReadableElement {
  const element = node as ReadableElement | null
  return Boolean(element && matchesPrimitive(element, "group")
    && element.parentElement === element.ownerDocument.body && documentLayoutMode(element.ownerDocument.body) === "board")
}

export function isBoardColumn<T extends ReadableNode>(node: T | null): node is T & (T extends Node ? HTMLElement : ReadableElement & {readonly namespaceURI: "http://www.w3.org/1999/xhtml"})
export function isBoardColumn(node: Node | null): node is HTMLElement
export function isBoardColumn(node: ReadableNode | null): node is ReadableElement {
  const element = node as ReadableElement | null
  return Boolean(element && matchesPrimitive(element, "column")
    && (element.parentElement === element.ownerDocument.body || isBoardGroup(element.parentElement))
    && documentLayoutMode(element.ownerDocument.body) === "board")
}

/** Board order is global, including columns inside groups. */
export function boardColumns(body?: HTMLElement): HTMLElement[]
export function boardColumns<T extends ReadableElement>(body: T): T[]
export function boardColumns(body: ReadableElement = document.body): ReadableElement[] {
  const native = body as ReadableElement & {querySelectorAll?: Element["querySelectorAll"]}
  const columns = native.querySelectorAll ? Array.from(native.querySelectorAll("section.ww-board-column")) : [...descendantElements(body)]
  return columns.filter(isBoardColumn)
}

export function isBoardCard<T extends ReadableNode>(node: T | null): node is T & (T extends Node ? HTMLElement : ReadableElement & {readonly namespaceURI: "http://www.w3.org/1999/xhtml"})
export function isBoardCard(node: Node | null): node is HTMLElement
export function isBoardCard(node: ReadableNode | null): node is ReadableElement {
  const element = node as ReadableElement | null
  return Boolean(element && matchesPrimitive(element, "card") && isBoardColumn(element.parentElement))
}

export function boardLayoutRole(node: ReadableNode | null): "column" | "card" | "group" | null {
  return isBoardColumn(node) ? "column" : isBoardCard(node) ? "card" : isBoardGroup(node) ? "group" : null
}

/** Authored layout, retained in shared and exported HTML. Navigation is local. */
export const canvasClass = "ww-canvas"
export const canvasStyles = `
html:has(> body.ww-canvas) {
  min-height: 100%; overflow: auto;
}
body.ww-canvas {
  position: relative; box-sizing: border-box; width: auto; inline-size: auto;
  max-width: none; max-inline-size: none; min-height: 100vh; margin: 0; padding: 0; background: transparent;
  background-image: radial-gradient(#ccd7e3 1px, transparent 1px); background-size: 20px 20px; background-repeat: repeat;
}
body.ww-canvas > :not(style, script, link, meta, template) { position: absolute; }
body.ww-canvas > p:not([is]) { inline-size: max-content; min-inline-size: 25px; max-inline-size: none; }
/* This rectangle records the reader's starting bounds. Its editing outline
 * lives in the shadow appendix, not in the exported document content. */
div.ww-canvas-starting-view:not([is]) { visibility: hidden; pointer-events: none; }
@media print {
  @page ww-canvas { margin: 10mm; }
  html:has(> body.ww-canvas) { min-height: 0; overflow: clip; background: none; }
  body.ww-canvas { page: ww-canvas; width: 100vw; height: 100vh; min-height: 0; overflow: clip; caret-color: transparent; background-image: none; }
}
`

export const slidesClass = "ww-slides"
export const slideClass = "ww-slide"
export const slideWidth = 1280
export const slideHeight = 720
export const slideFragmentStyles = `@media screen {
  /* A small native fragment scroll can snap back to the preceding slide.
   * Expand the target by half a viewport on each side, accounting for zoom. */
  :where(body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) :target) {
    scroll-margin-left: calc(50vw / var(--ww-slide-scale, 1));
    scroll-margin-right: calc(50vw / var(--ww-slide-scale, 1));
  }
}`
export const slidesStyles = `
@media screen {
  html:has(> body.ww-slides) { height: 100%; overflow: hidden; }
  html > body.ww-slides { box-sizing: border-box; position: relative; display: grid; grid-template-rows: minmax(0, 1fr); place-items: center; margin: 0; padding: 52px 0 0; width: 100%; max-width: none; height: 100vh; height: 100dvh; min-height: 0; background: #f2f2f2; }
}
body.ww-slides > .ww-slides-viewport {
  position: relative; display: flex; width: 100%; max-width: none; height: 100%; min-height: 0;
  margin: auto; overflow-x: auto; overflow-y: auto; scrollbar-width: none; scroll-snap-type: x mandatory; scroll-behavior: auto;
}
body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) {
  box-sizing: border-box; display: block; flex: 0 0 auto; width: ${slideWidth}px; min-width: ${slideWidth}px; height: ${slideHeight}px; min-height: ${slideHeight}px; aspect-ratio: 16 / 9; overflow: clip;
  margin: auto max(0px, calc((100vw - ${slideWidth}px) / 2)); padding: 1.25rem var(--ww-page-gutter, 1.25rem); position: relative; scroll-snap-align: center; background: #fff;
}
@media screen {
  body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) {
    --ww-slide-scale: min(1, calc(100vw / ${slideWidth}px), calc(max(0px, 100dvh - 52px) / ${slideHeight}px));
    zoom: var(--ww-slide-scale);
    margin-inline: max(0px, calc((100vw / var(--ww-slide-scale) - ${slideWidth}px) / 2));
  }
}
body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) > :not(style, script, link, meta, template, .ww-slide-directions) {
  position: absolute; box-sizing: border-box; margin: 0; max-width: none; max-inline-size: none;
}
body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) > p:not([is]) { inline-size: max-content; min-inline-size: 25px; }
body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]):focus { outline: none; }
@media screen and (prefers-reduced-motion: no-preference) {
  body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]):target {
    animation: var(--ww-ui-animation, ww-slide-arrive 120ms ease-out);
  }
}
@keyframes ww-slide-arrive {
  from { opacity: .85; }
  to { opacity: 1; }
}
body.ww-slides > nav.ww-slides-navigation {
  box-sizing: border-box; position: absolute; top: 8px; bottom: auto; left: 24px;
  display: flex; gap: .25rem; width: max-content; max-width: max(0px, calc(100% - 380px)); overflow-x: auto; scrollbar-width: none;
  margin: 0; padding: .25rem; z-index: 1; background: #fff; color: #334155; border: 1px solid #cbd5e1; border-radius: 10px; box-shadow: 0 2px 10px #0001; scroll-target-group: auto;
}
body.ww-slides > nav.ww-slides-navigation::-webkit-scrollbar { display: none; }
@media screen and (max-width: 600px) {
  html > body.ww-slides { padding-top: 96px; }
  body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) {
    --ww-slide-scale: min(1, calc(100vw / ${slideWidth}px), calc(max(0px, 100dvh - 96px) / ${slideHeight}px));
  }
  body.ww-slides > nav.ww-slides-navigation { max-width: max(0px, calc(100% - 176px)); }
}
body.ww-slides > nav.ww-slides-navigation > a {
  box-sizing: border-box; flex: 0 0 28px; display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px;
  margin: 0; padding: 0; cursor: pointer; font: 13px/1 system-ui;
  border: 0; border-radius: 6px; background: #f1f5f9; color: inherit; text-decoration: none;
}
body.ww-slides > nav.ww-slides-navigation > a,
body.ww-slides .ww-slide-directions > a { user-select: none; -webkit-user-drag: none; }
body.ww-slides > nav.ww-slides-navigation > a:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
body.ww-slides > .ww-slides-viewport > section.ww-slide > nav.ww-slide-directions {
  position: absolute; inset: 0; margin: 0; padding: 0; pointer-events: none;
}
body.ww-slides .ww-slide-directions > a {
  box-sizing: border-box; position: absolute; top: 50%; transform: translateY(-50%);
  display: flex; align-items: center; justify-content: center; width: 2rem; height: 2rem;
  border-radius: 50%; background: #fff; color: #2f3742; border: 1px solid currentColor;
  margin: 0; padding: 0; font-size: 0; text-decoration: none; pointer-events: auto; cursor: pointer;
}
body.ww-slides .ww-slide-directions > a::before {
  content: ""; width: .5rem; height: .8rem; background: currentColor;
  clip-path: polygon(0 0, 25% 0, 100% 50%, 25% 100%, 0 100%, 75% 50%);
}
body.ww-slides .ww-slide-previous::before { rotate: 180deg; }
body.ww-slides .ww-slide-previous { left: .75rem; }
body.ww-slides .ww-slide-next { right: .75rem; }
body.ww-slides > nav.ww-slides-navigation > a:hover { background: #dbeafe; }
body.ww-slides .ww-slide-directions > a:not([aria-disabled=true]):hover { background: #f2f2f2; }
body.ww-slides > nav.ww-slides-navigation > a:active { background: #dbeafe; }
body.ww-slides .ww-slide-directions > a:not([aria-disabled=true]):active { background: #d8dee6; }
body.ww-slides > nav.ww-slides-navigation > a:target-current { background: #dbeafe; }
body.ww-slides .ww-slide-directions > a[aria-disabled=true] { opacity: .35; cursor: not-allowed; }
body.ww-slides .ww-slide-directions > a:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
@media print {
  @page ww-slides { size: landscape; margin: 10mm; }
  html:has(> body.ww-slides) { height: auto; overflow: visible; background: none; }
  body.ww-slides { page: ww-slides; display: block; width: auto; max-width: none; height: auto; min-height: 0; margin: 0; padding: 0; background: none; caret-color: transparent; }
  body.ww-slides > .ww-slides-viewport { position: static; display: block; width: 100%; height: auto; min-height: 0; overflow: visible; }
  body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) {
    width: ${slideWidth}px; height: ${slideHeight}px; margin: 0; aspect-ratio: 16 / 9; overflow: hidden;
    zoom: min(calc(100vw / ${slideWidth}px), calc(100vh / ${slideHeight}px)); break-inside: avoid; break-after: page;
  }
  body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]):last-child { break-after: auto; }
  body.ww-slides > nav.ww-slides-navigation, body.ww-slides .ww-slide-directions { display: none; }
}
`

export function isSlide<T extends ReadableNode>(node: T | null): node is T & (T extends Node ? HTMLElement : ReadableElement & {readonly namespaceURI: "http://www.w3.org/1999/xhtml"})
export function isSlide(node: Node | null): node is HTMLElement
export function isSlide(node: ReadableNode | null): node is ReadableElement {
  const element = node as ReadableElement | null
  return Boolean(element && matchesPrimitive(element, "slide")
    && element.parentElement && matchesPrimitive(element.parentElement, "viewport")
    && element.parentElement.parentElement === element.ownerDocument.body)
}

/** Recognize only the active carousel's structure, including across the editor iframe. */
export function slideLayoutRole(element: ReadableElement): "root" | "viewport" | "slide" | "navigation" | null {
  if(element.nodeType !== 1 || element.namespaceURI !== "http://www.w3.org/1999/xhtml") return null
  const body = element.ownerDocument.body
  if(!body || documentLayoutMode(body) !== "slides") return null
  if(element === body) return "root"
  if(isSlide(element)) return "slide"
  if(element.parentElement === body && matchesPrimitive(element, "viewport")) return "viewport"
  if(matchesPrimitive(element, "slideNavigation") && element.parentElement === body
    || matchesPrimitive(element, "slideDirections") && isSlide(element.parentElement)) return "navigation"
  return null
}

/** Reduces generated blank layouts to the same placeholder on a detached document. */
export function normalizePristineDocumentLayout(doc: Pick<Document, "head" | "body">) {
  for(const style of doc.head.querySelectorAll("style")) {
    if(style.attributes.length === 0 && (style.textContent === canvasStyles || style.textContent === slidesStyles || style.textContent === boardStyles)) style.remove()
  }
  const body = doc.body
  body.classList.remove("ww-canvas", "ww-slides", "ww-board")
  if(!body.classList.length) body.removeAttribute("class")
  for(const viewport of body.querySelectorAll(":scope > div.ww-slides-viewport")) {
    if(viewport.attributes.length !== 1 || viewport.className !== "ww-slides-viewport") return false
    for(const slide of Array.from(viewport.children)) {
      if(!slide.matches("section.ww-slide") || slide.className !== "ww-slide" || Array.from(slide.attributes).some(attribute => attribute.name !== "class"
        && !(attribute.name === "tabindex" && attribute.value === "-1")
        && !(attribute.name === "id" && /^slide-[0-9a-f-]{36}$/i.test(attribute.value)))) return false
      slide.querySelectorAll(":scope > nav.ww-slide-directions").forEach(nav => nav.remove())
      slide.replaceWith(...slide.childNodes)
    }
    viewport.replaceWith(...viewport.childNodes)
  }
  body.querySelectorAll(":scope > nav.ww-slides-navigation").forEach(nav => nav.remove())
  for(const column of body.querySelectorAll(":scope > section.ww-board-column, :scope > section.ww-board-group:not([is]) > section.ww-board-column")) {
    if(column.attributes.length !== 1 || column.className !== "ww-board-column") return false
    for(const card of column.querySelectorAll(":scope > article.ww-board-card")) {
      if(card.attributes.length !== 1 || card.className !== "ww-board-card") return false
      card.replaceWith(...card.childNodes)
    }
    for(const heading of column.querySelectorAll(":scope > h2")) {
      if(!heading.childNodes.length && !heading.attributes.length) heading.remove()
    }
    column.replaceWith(...column.childNodes)
  }
  for(const group of body.querySelectorAll(":scope > section.ww-board-group:not([is])")) {
    if(group.attributes.length !== 1 || group.className !== "ww-board-group") return false
    for(const heading of group.querySelectorAll(":scope > h2")) {
      if(!heading.childNodes.length && !heading.attributes.length) heading.remove()
    }
    group.replaceWith(...group.childNodes)
  }
  for(const child of body.children) {
    if(!child.matches("p, h1, h2, h3, h4, h5, h6")) return false
    const element = child as HTMLElement
    for(const property of Array.from({length: element.style.length}, (_, index) => element.style.item(index))) {
      if(!emptyLayoutPlacementValues[property]?.includes(element.style.getPropertyValue(property)) || element.style.getPropertyPriority(property)) return false
    }
    element.removeAttribute("style")
  }
  if(!resetEmptyLayoutContent(body)) return false
  return true
}
