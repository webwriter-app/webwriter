import {nodeAtPath, pathFromNode} from "./dom-readers"
import {authoredClassValue, clearEditorArtifacts, clearEditorMarkerClasses, copyEditorArtifactState, editorWidgetLookup, isEditorOwnedAttribute, setEditorWidgetLookup} from "./editor-artifacts"
import {cloneDistributionInstruction, distributionInstructionNode, isDistributionCarrier, isDistributionPI, ownsDistributionInstruction} from "./distribution-dom"
export {createAnchorPositioner, type AnchorPositioner} from "./anchor-positioning.js"
export {clipboardText} from "./clipboard"
export {authoredClassValue, clearEditorArtifacts, clearEditorMarkerClasses, clearEditorOwnedAttributes, isEditorOwnedAttribute, isEditorOwnedClass, removeEditorMarker} from "./editor-artifacts"
import type { Schema } from "./schema"
import {isMarkElement} from "./marks"
import {mediaElementSelector} from "./media"
import {formControlSelector, formInteractionSelector} from "./form"
import {isSectionElement} from "./sections"
import {popupContentForToggle, popupDisplayToggle, popupElementRole} from "./element-names"
import {getDocumentRoot, getWidgetSurface, isBoardRoot} from "./document-template"
import {boardLayoutRole, documentLayoutMode, slideLayoutRole} from "./document-layout"
import {SVG_NAMESPACE} from "./graphic"
import {inlineMathRoot, mathBoundaryPoint, mathRoot, MATH_NAMESPACE} from "./math"
import {isWidgetDataContainer} from "./active-content"

/** Prose, its formatting, and inline formulas; comments and line breaks
 * remain part of the text flow. Widgets are always separate content. */
export function isParagraphContent(node: Node): boolean {
  if(node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) return true
  if(!isElement(node) || node.hasAttribute("is")) return false
  if(node.namespaceURI === MATH_NAMESPACE && node.localName === "math") return node.getAttribute("display") !== "block"
  if(node.namespaceURI === "http://www.w3.org/1999/xhtml" && node.matches("br,wbr,rt,rp")) return Array.from(node.childNodes).every(isParagraphContent)
  if(node.localName === "span" && popupElementRole(node) === "popup") return node.childNodes.length === 1 && Array.from(node.childNodes).every(child =>
    isElement(child) && child.matches("button[popovertarget]") && Array.from(child.childNodes).every(isParagraphContent))
  return isMarkElement(node) && Array.from(node.childNodes).every(isParagraphContent)
}

/** Native breaks hold inline caret positions just like text and formatting. */
function isTextCaretContent(node: Node | null): boolean {
  return node instanceof Text || isMarkElement(node)
    || isElement(node) && node.matches("br, wbr") && isParagraphContent(node)
      && node.getAttribute("contenteditable") !== "false"
}

/** Closest edge/center alignment, preferring objects over the container on ties. */
export function closestAlignment<T extends {value: number, kind: string}>(anchors: number[], targets: T[], threshold: number): {delta: number, target: T} | null {
  let best: {delta: number, target: T} | null = null
  anchors.forEach(anchor => targets.forEach(target => {
    const delta = target.value - anchor
    if(Math.abs(delta) > threshold) return
    const sameDistance = best && Math.abs(Math.abs(delta) - Math.abs(best.delta)) < 0.001
    if(!best || Math.abs(delta) < Math.abs(best.delta) || sameDistance && target.kind === "object" && best.target.kind !== "object") best = {delta, target}
  }))
  return best
}

export function createStylesheet(content: string) {
  const stylesheet = new CSSStyleSheet()
  stylesheet.replaceSync(content)
  return stylesheet
}

export function adoptStylesheet(root: Document | ShadowRoot, stylesheet: CSSStyleSheet) {
  if(!root.adoptedStyleSheets.includes(stylesheet)) {
    root.adoptedStyleSheets = [...root.adoptedStyleSheets, stylesheet]
  }
}

export function cssZoomFactor(style: CSSStyleDeclaration) {
  const zoom = style.getPropertyValue("zoom").trim()
  return parseFloat(zoom) / (zoom.endsWith("%") ? 100 : 1) || 1
}

function editingLayoutChildren(element: Element, selectionRoot?: Element) {
  return Array.from(element.childNodes).flatMap<{node: Element | Text, rect: DOMRect}>(node => {
    // Closed disclosures can retain measurable boxes for hidden body content.
    if(element.matches("details:not([open])") && node !== element.querySelector(":scope > summary")) return []
    if(node instanceof Element && (!isOutOfFlow(node) || selectionRoot?.contains(node)) && !node.matches(".◆editor-only")) return [{node, rect: renderedClientRect(node)}]
    if(node instanceof Text && node.textContent?.trim() && typeof Range.prototype.getBoundingClientRect === "function") {
      const range = document.createRange()
      range.selectNode(node)
      return [{node, rect: range.getBoundingClientRect()}]
    }
    return []
  }).filter(({rect}) => rect.bottom > rect.top)
}

/** A selection outline needs both the anchor's position and its dimensions. */
export function supportsBoxAnchors() {
  return CSS.supports("position-anchor", "--ww-selection") && CSS.supports("width", "anchor-size(width)")
}

const fixedGutterOffsets = new WeakMap<Document, {key: string, offset: number}>()

/** Keep hit tests in client coordinates. In some engines the root client
 * width includes a leading gutter outside the fixed positioning area.
 * When both gutters are already excluded, fixed left:0 is at client x=0. */
export function fixedClientX(x: number, doc = document) {
  const view = doc.defaultView
  if(!view) return x
  const root = doc.documentElement
  const key = `${view.innerWidth}:${root.style.cssText}:${root.className}:${documentLayoutMode(doc.body)}`
  const cached = fixedGutterOffsets.get(doc)
  if(cached?.key === key) return x - cached.offset
  const width = root.clientWidth
  const offset = width && view.getComputedStyle(root).scrollbarGutter?.includes("both-edges")
    ? Math.max(0, Math.min(view.innerWidth - width, width - root.offsetWidth)) : 0
  const entry = {key, offset}
  fixedGutterOffsets.set(doc, entry)
  // A refresh can position hundreds of affordances. Avoid flushing styles
  // after every UI write, while rereading geometry on the next task.
  queueMicrotask(() => { if(fixedGutterOffsets.get(doc) === entry) fixedGutterOffsets.delete(doc) })
  return x - offset
}

/** Inherited across editor UI shadow roots; authored styles do not use this token. */
export function uiMotionDisabled(element: Element) {
  return element.ownerDocument.defaultView?.getComputedStyle(element)
    .getPropertyValue("--ww-ui-transition").trim() === "none"
}

export function setPart(element: Element, part: string, enabled = true) {
  const current = element.getAttribute("part")
  const parts = new Set((current ?? "").split(/\s+/).filter(Boolean))
  enabled ? parts.add(part) : parts.delete(part)
  const value = parts.size ? Array.from(parts).join(" ") : null
  if(value !== current) {
    if(value === null) element.removeAttribute("part")
    else element.setAttribute("part", value)
  }
}

/** Unit for caret movement and extension (see Selection.modify). */
type Granularity = "character" | "word" | "line" | "lineboundary" | "paragraphboundary"
/** Direction for caret movement and extension (see Selection.modify). */
type Direction = "left" | "right" | "forward" | "backward"

/** Focuses the outer editing surface, releasing focus held inside a widget. */
export function focusEditorWindow() {
  const widget = focusedWidgetHost()
  let focused: Element | null = widget
  while(focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement
  if(focused instanceof HTMLElement) focused.blur()
  widget?.blur()
  if(widget && document.activeElement === widget) document.body.focus({preventScroll: true})
  window.focus()
}

/** A widget's declared content model opens its authored light DOM to editing,
 * even while empty. Unknown widgets retain their atomic editing boundary. */
export function isContentfulWidget(node: Node | null, schema?: Schema) {
  if(!(node instanceof Element) || node.namespaceURI !== "http://www.w3.org/1999/xhtml") return false
  const name = node.getAttribute("is")?.toLowerCase() ?? node.localName
  if(!name.includes("-")) return false
  const content = schema?.get(name)?.content
  return Boolean(content && (!("expression" in content) || content.expression.kind !== "empty"))
}

/** Whether an element is edited as one indivisible node rather than through
 * its DOM contents. */
export function isAtomicEditingElement(node: Node | null, schema?: Schema): node is Element {
  return node instanceof Element
    && (node.matches(mediaElementSelector)
      || node.localName === "hr"
      || node.namespaceURI === SVG_NAMESPACE && node.localName === "svg"
      || node.matches(formControlSelector) && popupElementRole(node) !== "toggle"
      || (node.localName.includes("-") || node.hasAttribute("is")) && !isContentfulWidget(node, schema))
}

/** Outermost authored atomic host, including points reported inside open or
 * closed widget shadow trees. The document template remains an editing root. */
export function atomicEditingContainer(node: Node | null, schema?: Schema) {
  const root = getDocumentRoot()
  let atomic: Element | null = null
  while(node && node !== root && node !== document.body) {
    if(isAtomicEditingElement(node, schema)) atomic = node
    // A contentful host exposes light DOM, never its private shadow tree.
    if(node instanceof ShadowRoot && node.host !== document.body) atomic = node.host
    node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)
  }
  return node ? atomic : null
}

/** Node selection treats figure content as part of the figure; captions remain editable. */
export function figureSelectionTarget(element: Element): Element {
  return element.closest("figcaption") ? element : element.closest("figure") ?? element
}

/** Whether the focus boundary precedes the anchor boundary. Offsets also
 * determine order when one endpoint contains the other. */
export function selectionIsBackward(selection: Selection) {
  const {anchorNode, anchorOffset, focusNode, focusOffset} = selection
  if(!anchorNode || !focusNode) return false
  if(anchorNode === focusNode) return focusOffset < anchorOffset
  if(anchorNode.getRootNode() !== focusNode.getRootNode()) return false
  const owner = isDocument(anchorNode) ? anchorNode : anchorNode.ownerDocument
  if(!owner) return false
  const point = owner.createRange()
  point.setStart(anchorNode, anchorOffset)
  point.collapse(true)
  return point.comparePoint(focusNode, focusOffset) < 0
}

/** Positioned and floated content own an editing flow independent of their DOM siblings.
 * Read computed style each time: authored styles and remote edits are live. */
export function isOutOfFlow(node: Node | null): boolean {
  if(!isElement(node)) return false
  if(popupElementRole(node) === "content") return true
  const style = node.ownerDocument.defaultView?.getComputedStyle(node)
  return style?.position === "absolute" || style?.position === "fixed"
    || Boolean(style?.float && style.float !== "none")
}

export function editingFlowRoot(node: Node | null): Element {
  const root = getDocumentRoot()
  let element = isElement(node) ? node : node?.parentElement
  while(element && element !== root && element !== document.body) {
    if(isOutOfFlow(element)) return element
    element = element.parentElement
  }
  return root
}

/** The next structural sibling in the same flow; DOM indexes remain intact. */
export function flowSibling(node: Node, direction: "previous" | "next"): ChildNode | null {
  let sibling = direction === "previous" ? node.previousSibling : node.nextSibling
  while(sibling && isOutOfFlow(sibling)) sibling = direction === "previous" ? sibling.previousSibling : sibling.nextSibling
  return sibling
}

export function adjacentElement(nodes: NodeListOf<ChildNode>, offset: number, direction: "before" | "after") {
  const step = direction === "before" ? -1 : 1
  for(let index = direction === "before" ? offset - 1 : offset; 0 <= index && index < nodes.length; index += step) {
    const node = nodes.item(index)
    if(isOutOfFlow(node)) continue
    if(node instanceof Element) return node
    if(node instanceof Text && node.textContent?.trim()) return null
  }
  return null
}

/** An editable paragraph with no authored content can hold the caret itself. */
export function isEmptyParagraph(node: Node | null): boolean {
  if(!isElement(node) || node.localName !== "p" || node.hasAttribute("is")
    || node.getAttribute("contenteditable") === "false") return false
  return hasEmptyInlineContent(node)
}

/** Empty inline formatting and a single caret BR do not count as content. */
export function hasEmptyInlineContent(node: Element): boolean {
  let breaks = 0
  const empty = (child: Node): boolean => child instanceof Text ? !child.data.trim()
    : child.nodeType === Node.COMMENT_NODE || child.nodeType === Node.PROCESSING_INSTRUCTION_NODE ? true
      : isElement(child) && !child.hasAttribute("is") && child.getAttribute("contenteditable") !== "false"
        && (child.localName === "br" ? ++breaks <= 1 : isMarkElement(child))
        && Array.from(child.childNodes).every(empty)
  return Array.from(node.childNodes).every(empty)
}

function edgeTextDescendant(node: Node, direction: "start" | "end"): Text | null {
  if(node instanceof Text) return node
  const children = Array.from(node.childNodes)
  if(direction === "end") children.reverse()
  for(const child of children) {
    if(isOutOfFlow(child)) continue
    const text = edgeTextDescendant(child, direction)
    if(text) return text
  }
  return null
}

/** Converts DOM content to the plain-text clipboard flavor while retaining
 * semantic block and line-break boundaries that Node.textContent omits. */
export function plainTextFromDOM(root: Node, isBlock: (element: Element) => boolean) {
  type Part = {value: string, blockBoundary?: boolean}
  const parts: Part[] = []
  const addBlockBoundary = () => {
    if(parts.length && !parts.at(-1)!.value.endsWith("\n")) {
      parts.push({value: "\n", blockBoundary: true})
    }
  }
  const visit = (node: Node) => {
    if(isText(node)) {
      const previous = node.previousSibling
      const next = node.nextSibling
      const separatesBlocks = !node.data.trim() && [previous, next]
        .some(sibling => isElement(sibling) && isBlock(sibling))
      if(!separatesBlocks) parts.push({value: node.data})
      return
    }
    if(isElement(node) && node.matches("br")) {
      parts.push({value: "\n"})
      return
    }
    const block = isElement(node) && isBlock(node)
    if(block) addBlockBoundary()
    Array.from(node.childNodes).forEach(visit)
    if(block) addBlockBoundary()
  }

  visit(root)
  while(parts[0]?.blockBoundary) parts.shift()
  while(parts.at(-1)?.blockBoundary) parts.pop()
  return parts.map(part => part.value).join("")
}

/** Returns the viewport rectangle painted by a caret at a DOM point. Native
 * collapsed ranges have no rectangle at some element boundaries, so adjacent
 * content and the container's line metrics provide the same fallback used by
 * editor-drawn carets. */
export function caretRect(node: Node, offset: number) {
  const maxOffset = node instanceof Text ? node.length : node.childNodes.length
  const clampedOffset = Math.max(0, Math.min(offset, maxOffset))
  const range = document.createRange()
  range.setStart(node, clampedOffset)
  range.collapse(true)
  const rect = range.getBoundingClientRect()
  if(rect.height > 0) return rect

  if(node instanceof Text && node.length) {
    const character = document.createRange()
    const start = clampedOffset === node.length ? Math.max(0, clampedOffset - 1) : clampedOffset
    const end = Math.min(node.length, start + 1)
    character.setStart(node, start)
    character.setEnd(node, end)
    const characterRect = character.getBoundingClientRect()
    if(characterRect.height > 0) {
      const direction = getComputedStyle(node.parentElement ?? document.body).direction
      const left = clampedOffset === node.length
        ? direction === "rtl" ? characterRect.left : characterRect.right
        : direction === "rtl" ? characterRect.right : characterRect.left
      return new DOMRect(left, characterRect.top, 0, characterRect.height)
    }
  }

  if(isElement(node)) return elementBoundaryCaretRect(node, clampedOffset)

  const target = node.parentElement ?? document.body
  const targetRect = target.getBoundingClientRect()
  return new DOMRect(targetRect.left, targetRect.top, 0, caretLineHeight(target))
}

function elementBoundaryCaretRect(container: Element, offset: number) {
  const children = Array.from(container.childNodes)
  const next = children.slice(offset).find(hasLayoutRect)
  const previous = children.slice(0, offset).reverse().find(hasLayoutRect)
  const adjacent = next ?? previous

  if(adjacent) {
    const useNext = Boolean(next)
    const rect = nodeEdgeRect(adjacent, useNext ? "first" : "last")
    const isBlock = adjacent instanceof Element && isBlockLike(adjacent)
    const left = isBlock ? rect.left : useNext ? rect.left : rect.right
    const top = isBlock ? useNext ? rect.top : rect.bottom : rect.top
    const height = caretLineHeight(
      adjacent instanceof Element ? adjacent : container,
      useNext ? "first" : "last",
    )
    return new DOMRect(left, top, 0, height)
  }

  const rect = container.getBoundingClientRect()
  const computed = getComputedStyle(container)
  const left = rect.left + parseFloat(computed.borderLeftWidth || "0") + parseFloat(computed.paddingLeft || "0")
  const right = rect.right - parseFloat(computed.borderRightWidth || "0") - parseFloat(computed.paddingRight || "0")
  const top = rect.top + parseFloat(computed.borderTopWidth || "0") + parseFloat(computed.paddingTop || "0")
  // An empty paragraph has a single line, so last-line alignment applies too.
  const align = computed.textAlignLast && computed.textAlignLast !== "auto" ? computed.textAlignLast : computed.textAlign
  const rightAligned = align === "right" || align !== "left" && (align === "end") !== (computed.direction === "rtl")
  const x = align === "center" ? (left + right) / 2 : rightAligned ? right : left
  return new DOMRect(x, top, 0, caretLineHeight(container))
}

function hasLayoutRect(node: Node) {
  if(isOutOfFlow(node)) return false
  if(node instanceof Text && !node.textContent?.trim()) return false
  const rect = nodeEdgeRect(node)
  return rect.width > 0 || rect.height > 0
}

/** The first or last rendered line box, with a bounding-box fallback. */
export function nodeEdgeRect(node: Node, edge: "first" | "last" = "first") {
  if(isElement(node)) {
    const rects = Array.from(node.getClientRects())
    return edge === "last" ? rects.at(-1) ?? node.getBoundingClientRect() : rects[0] ?? node.getBoundingClientRect()
  }
  const range = document.createRange()
  range.selectNode(node)
  const rects = Array.from(range.getClientRects())
  return edge === "last" ? rects.at(-1) ?? range.getBoundingClientRect() : rects[0] ?? range.getBoundingClientRect()
}

function isBlockLike(element: Element) {
  const display = getComputedStyle(element).display
  return display === "block" || display === "flow-root" || display === "list-item" ||
    display === "table" || display === "table-row" || display === "table-row-group" ||
    display === "flex" || display === "grid"
}

function caretLineHeight(element: Element, direction: "first" | "last" = "first") {
  const text = edgeTextDescendant(element, direction === "first" ? "start" : "end")
  if(text?.length) {
    const range = document.createRange()
    const offset = direction === "first" ? 0 : text.length
    range.setStart(text, offset)
    range.collapse(true)
    const rect = range.getBoundingClientRect()
    if(rect.height > 0) return rect.height
  }

  const rect = element.getBoundingClientRect()
  const computed = getComputedStyle(element)
  const lineHeight = parseFloat(computed.lineHeight)
  if(Number.isFinite(lineHeight) && lineHeight > 0) return lineHeight
  const fontSize = parseFloat(computed.fontSize)
  return Number.isFinite(fontSize) && fontSize > 0 ? fontSize * 1.2 : Math.max(rect.height, 1)
}

/** Static facade over the document's current selection, providing editing-oriented queries (kind of selection, boundaries, covered nodes) and operations (selecting, moving, extending, copying, cutting, deleting, replacing). Usually accessed through the `$` alias. */
export class EditingSelection {

  /** The document's selection. */
  static get #selection() {
    if(!document.getSelection()) {
      throw Error("Document has no browsing context")
    }
    return document.getSelection()!
  }

  /** The selection's first range. */
  static get range() {
    return document.getSelection()!.getRangeAt(0)
  }

  static isSettingRanges = false
  private static layoutRanges: Range[] | null = null
  private static layoutRangeWitness: Range | null = null
  private static exactNodeRanges = new WeakMap<Range, Element>()

  static allowsLayoutRanges(ranges: Range[], root = document.body) {
    if(documentLayoutMode(root) !== "document") return true
    const surface = root === document.body && ranges.length && getWidgetSurface(ranges[0].startContainer)
    return !!surface && ranges.every(range => range.startContainer === surface && range.endContainer === surface)
  }

  /** Live DOM ranges for spatial selection. The native Selection stores them
   * where supported; single-range browsers retain the remaining ranges here. */
  static get ranges(): Range[] {
    const selection = this.#selection
    const native = Array.from({length: selection.rangeCount}, (_, i) => selection.getRangeAt(i))
    const witness = this.layoutRangeWitness, first = native[0]
    if(this.layoutRanges && first && witness
      && first.startContainer === witness.startContainer && first.startOffset === witness.startOffset
      && first.endContainer === witness.endContainer && first.endOffset === witness.endOffset) {
      const root = getDocumentRoot()
      const ranges = this.layoutRanges.filter(range => !range.collapsed && root.contains(range.startContainer)
        && root.contains(range.endContainer))
      if(ranges.length > 1 && this.allowsLayoutRanges(ranges)) return ranges
    }
    this.clearLayoutRanges()
    return native
  }

  static clearLayoutRanges() {
    this.layoutRanges = null
    this.layoutRangeWitness = null
  }

  static selectRanges(ranges: Iterable<Range>) {
    const items = Array.from(ranges)
    this.clearLayoutRanges()
    this.isSettingRanges = true
    try {
      this.#selection.removeAllRanges()
      for(const range of items) this.#selection.addRange(range)
      if(items.length > this.#selection.rangeCount && this.#selection.rangeCount && this.allowsLayoutRanges(items)) {
        this.layoutRanges = items.map(range => range.cloneRange())
        this.layoutRangeWitness = this.#selection.getRangeAt(0).cloneRange()
      }
    }
    finally { this.isSettingRanges = false }
  }

  /** Places the caret in the gap before or after the element, i.e. at the element's position in its parent. */
  static selectGap(element: Element, direction: "before" | "after" = "after") {
    this.clearLayoutRanges()
    if(direction === "before" && element.matches("details > summary")) {
      this.move(element)
      return
    }
    const parent = element.parentElement
    if(!parent) return
    const i = Array.from(parent.childNodes).indexOf(element)
    const offset = direction === "before" ? i : i + 1
    const paragraph = this.emptyParagraphAtBoundary(parent, offset)
    this.#selection.setPosition(paragraph ?? parent, paragraph ? 0 : offset)
    window.focus()
  }

  /** Selects the element itself (the selection is anchored in its parent, spanning exactly the element). */
  static selectElement(element: Element, focus=true) {
    element = figureSelectionTarget(element)
    if(!element.parentNode) return
    if(element.matches("caption, figcaption, details > summary")) {
      this.move(element, 0)
      return
    }
    if(focus) focusEditorWindow()
    if(!element.parentNode) return
    if(this.isMultiElementSelection || this.#selection.rangeCount > 1) this.selectElements([element])
    else if(this.#selection.rangeCount) {
      this.exactNodeRanges.delete(this.range)
      this.range.selectNode(element)
    }
    else {
      const range = document.createRange()
      range.selectNode(element)
      this.#selection.addRange(range)
    }
  }

  /** Explicitly selects the live node, including nodes normally edited as text
   * or selected via their containing figure. */
  static selectExactElement(element: Element) {
    focusEditorWindow()
    if(!element.isConnected || !element.parentNode) return
    const range = document.createRange()
    range.selectNode(element)
    this.exactNodeRanges.set(range, element)
    this.selectRanges([range])
  }

  static get exactSelectedElement() {
    if(this.#selection.rangeCount !== 1) return
    const range = this.range
    const element = this.exactNodeRanges.get(range)
    if(element?.isConnected && range.startContainer === range.endContainer
      && range.endOffset === range.startOffset + 1 && range.startContainer.childNodes[range.startOffset] === element) return element
  }

  /** Select independent layout items using live ranges, in document order. */
  static selectElements(elements: Iterable<Element>) {
    const candidates = Array.from(elements)
    if(candidates.length === 1 && candidates[0].matches("caption, figcaption")) { this.move(candidates[0], 0); return }
    const items = Array.from(new Set(candidates.filter(element => !element.matches("caption, figcaption")).map(figureSelectionTarget))).filter(element => getDocumentRoot().contains(element) && element.parentNode)
      .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1)
    this.selectRanges(items.map(element => {
      const range = document.createRange()
      range.selectNode(element)
      return range
    }))
  }

  /** Whole elements represented by separate ranges in spatial layouts. */
  static get selectedElements(): Element[] {
    const ranges = this.ranges
    if(!this.allowsLayoutRanges(ranges)) return this.selectedElement ? [this.selectedElement] : []
    const elements: Element[] = []
    for(const range of ranges) {
      if(range.startContainer !== range.endContainer || range.endOffset !== range.startOffset + 1) return []
      const element = range.startContainer.childNodes[range.startOffset]
      if(!(element instanceof Element) || !getDocumentRoot().contains(element)) return []
      elements.push(element)
    }
    return elements
  }

  static get isMultiElementSelection() {
    const ranges = this.ranges
    return ranges.length > 1 && this.selectedElements.length === ranges.length
  }

  /** Sets anchor and focus of the selection; collapses to the anchor when the focus is omitted. */
  static selectRange(anchorNode: Node, anchorOffset=0, focusNode: Node=anchorNode, focusOffset=anchorOffset) {
    this.clearLayoutRanges()
    if(anchorNode === focusNode && anchorOffset === focusOffset) {
      const summary = this.summaryAtLeadingBoundary(anchorNode, anchorOffset)
      if(summary) {
        this.move(summary)
        return
      }
    }
    this.#selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset)
    window.focus()
  }

  /** Places a collapsed selection at the start of the body-equivalent root. */
  static selectDocumentStart() {
    const root = getDocumentRoot()
    window.focus()
    document.body.focus({preventScroll: true})
    this.selectRange(root)
  }

  /** Moves (or with `extend`, extends) the selection to the document position at the given viewport coordinates, snapping to element gaps at text boundaries. Requires layout (caretPositionFromPoint). */
  static selectCoords(x: number, y: number, extend=false, pointerTarget?: EventTarget | null, schema?: Schema) {
    focusEditorWindow()
    const point = this.pointFromCoords(x, y, pointerTarget, schema, extend ? this.flowRoot : undefined)
    if(!point) return
    if(extend) this.extend(point.node, point.offset)
    else this.selectRange(point.node, point.offset)
    return point
  }

  /** Finds gaps from authored child boxes. During a drag, also project side
   * margins onto the authored text at the same vertical position. */
  static widgetGapFromCoords(x: number, y: number, pointerTarget: EventTarget | null | undefined, schema?: Schema, fromSlotPadding = false, dragAnchor?: Range): {node: Node, offset: number, overrideNative: boolean} | undefined {
    const point = (node: Node, offset: number) => {
      const summary = this.summaryAtLeadingBoundary(node, offset) ?? this.widgetFieldAtLeadingBoundary(node, offset, schema)
      return {node: summary ?? node, offset: summary ? 0 : offset, overrideNative: true}
    }
    const gap = (element: Element, placement: "before" | "after") => {
      const parent = element.parentNode!
      const offset = Array.from(parent.childNodes).indexOf(element) + (placement === "after" ? 1 : 0)
      const paragraph = this.emptyParagraphAtBoundary(parent, offset)
      return point(paragraph ?? parent, paragraph ? 0 : offset)
    }
    if(pointerTarget instanceof Element && pointerTarget.getRootNode() instanceof ShadowRoot
      && (pointerTarget.getRootNode() as ShadowRoot).host !== document.body) {
      const content = widgetSlotContentFromCoords(x, y, pointerTarget, schema)
      if(!content) return
      const {element, rect} = content
      if(isContentfulWidget(element, schema)) return this.widgetGapFromCoords(x, y, element, schema, true, dragAnchor)
      if(y < rect.top || y > rect.bottom) return gap(element, y < rect.top ? "before" : "after")
      return
    }
    let widget = pointerTarget instanceof Node && pointerTarget.getRootNode() === document
      ? isElement(pointerTarget) ? pointerTarget : pointerTarget.parentElement : null
    while(widget && !isContentfulWidget(widget, schema)) widget = widget.parentElement
    // A positioning surface has no flow gaps between its independent items.
    // Nested contentful widgets still resolve their own authored gaps.
    if(widget && widget === getWidgetSurface(widget)) return
    if(widget && !atomicEditingContainer(pointerTarget as Node, schema)) {
      const widgetRect = renderedClientRect(widget)
      if(!fromSlotPadding && widget.parentElement && widgetRect.height > 0
        && (y < widgetRect.top || y > widgetRect.bottom)) {
        return gap(widget, y < widgetRect.top ? "before" : "after")
      }
      let container = widget
      const distance = (rect: DOMRect) => Math.hypot(
        Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom),
      )
      while(true) {
        const nearest = editingLayoutChildren(container).sort((a, b) => (dragAnchor
          ? Math.max(a.rect.top - y, 0, y - a.rect.bottom) - Math.max(b.rect.top - y, 0, y - b.rect.bottom) : 0)
          || distance(a.rect) - distance(b.rect))[0]
        if(!nearest) break
        const {node, rect} = nearest
        if(y < rect.top || y > rect.bottom) {
          if(node instanceof Text && container === widget) {
            return point(container, Array.from(container.childNodes).indexOf(node) + (y > rect.bottom ? 1 : 0))
          }
          const element = node instanceof Element ? node : node.parentElement!
          return gap(element, y < rect.top ? "before" : "after")
        }
        const atomic = Boolean(isAtomicEditingElement(node, schema))
        if(dragAnchor && (!(node instanceof Element) || node.matches("table") || atomic
          || !isContentfulWidget(node, schema) && Array.from(node.childNodes).every(isParagraphContent))) {
          if(atomic && node instanceof Element) {
            const parent = node.parentNode!, index = Array.from(parent.childNodes).indexOf(node)
            const backwards = dragAnchor.comparePoint(parent, index) < 0
            const widget = node.localName.includes("-") || node.hasAttribute("is")
            const inline = getComputedStyle(node).display.startsWith("inline"), rtl = getComputedStyle(node).direction === "rtl"
            const crossed = backwards
              ? y < rect.top || inline && (rtl ? x > rect.right : x < rect.left)
              : y > rect.bottom || inline && (rtl ? x < rect.left : x > rect.right)
            return point(parent, index + Number(widget && !crossed ? backwards : !backwards))
          }
          const shadowRoots: ShadowRoot[] = []
          for(let element: Element | null = node instanceof Element ? node : node.parentElement; element;) {
            const root = element.assignedSlot?.getRootNode()
            if(root instanceof ShadowRoot && root.host !== document.body) { shadowRoots.push(root); element = root.host }
            else element = element.parentElement
          }
          const cx = Math.max(rect.left + 0.5, Math.min(x, rect.right - 0.5))
          const cy = Math.max(rect.top + 0.5, Math.min(y, rect.bottom - 0.5))
          const native = document.caretPositionFromPoint?.(cx, cy, {shadowRoots})
          if(native && node.contains(native.offsetNode) && !atomicEditingContainer(native.offsetNode, schema)) return point(native.offsetNode, native.offset)
          const fallback = document.caretRangeFromPoint?.(cx, cy)
          if(fallback && node.contains(fallback.startContainer) && !atomicEditingContainer(fallback.startContainer, schema)) return point(fallback.startContainer, fallback.startOffset)
          const element = node instanceof Element ? node : node.parentElement!
          const end = (x > rect.left + rect.width / 2) !== (getComputedStyle(element).direction === "rtl")
          const [text, offset] = node instanceof Text ? [node, end ? node.length : 0]
            : textPointAtOffset(node, end ? node.textContent?.length ?? 0 : 0)
          return point(text, offset)
        }
        if(!(node instanceof Element) || node.matches("table") || isAtomicEditingElement(node, schema)) break
        container = node
      }
    }
  }

  /** Resolves text and structural gaps without installing an intermediate
   * selection inside atomic content. A drag must cross a widget's far edge
   * before including it; clicks still use the nearest half.
   * A selectionRoot confines hit testing to one canvas/slide item's content. */
  static pointFromCoords(x: number, y: number, pointerTarget?: EventTarget | null, schema?: Schema, flowRoot?: Element, selectionRoot?: Element, dragAnchor?: Range): {node: Node, offset: number, overrideNative?: boolean} | undefined {
    const point = this.resolvePointFromCoords(x, y, pointerTarget, schema, flowRoot, selectionRoot, dragAnchor)
    if(!point || !dragAnchor) return point
    const backwards = dragAnchor.comparePoint(point.node, point.offset) < 0
    const range = dragAnchor.cloneRange()
    if(backwards) range.setStart(point.node, point.offset)
    else range.setEnd(point.node, point.offset)
    const project = (element: Element) => {
      if(!isContentfulWidget(element, schema) || isOutOfFlow(element)) return
      const rect = renderedClientRect(element)
      if(y < rect.top || y > rect.bottom || x >= rect.left && x <= rect.right) return
      return this.widgetGapFromCoords(x, y, element, schema, false, dragAnchor)
    }
    // The browser may already have placed its endpoint inside the wrong row.
    // Re-resolve side margins even when the host is only partially included.
    for(let element = isElement(range.commonAncestorContainer) ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
      element; element = element.parentElement) {
      const projected = project(element)
      if(projected) return projected
    }
    // Native margin hit tests can jump straight to an outer root offset.
    // Check the final range, including gap/slot paths, rather than only hits
    // inside atomic shadow content. Walk from the anchor toward the focus.
    const constrain = (parent: Node): typeof point | undefined => {
      const children = childNodesInRange(parent, range)
      if(backwards) children.reverse()
      for(const child of children) {
        if(!isElement(child) || isOutOfFlow(child)) continue
        const projected = project(child)
        if(projected) return projected
        if(child.localName.includes("-") || child.hasAttribute("is")) {
          const index = Array.from(parent.childNodes).indexOf(child)
          if(range.comparePoint(parent, index) === 0 && range.comparePoint(parent, index + 1) === 0) {
            const rect = renderedClientRect(child), style = getComputedStyle(child)
            const inline = style.display.startsWith("inline"), rtl = style.direction === "rtl"
            const crossed = backwards
              ? y < rect.top || inline && y < rect.bottom && (rtl ? x > rect.right : x < rect.left)
              : y > rect.bottom || inline && y > rect.top && (rtl ? x < rect.left : x > rect.right)
            if(rect.width > 0 && rect.height > 0 && !crossed) {
              const content = isContentfulWidget(child, schema) && this.widgetGapFromCoords(x, y, child, schema, false, dragAnchor)
              if(content && child.contains(content.node)) return content
              return {node: parent, offset: index + (backwards ? 1 : 0), overrideNative: true}
            }
            continue
          }
        }
        if(!isAtomicEditingElement(child, schema)) {
          const boundary = constrain(child)
          if(boundary) return boundary
        }
      }
    }
    return constrain(range.commonAncestorContainer) ?? point
  }

  private static resolvePointFromCoords(x: number, y: number, pointerTarget?: EventTarget | null, schema?: Schema, flowRoot?: Element, selectionRoot?: Element, dragAnchor?: Range): {node: Node, offset: number, overrideNative?: boolean} | undefined {
    const widgetGap = this.widgetGapFromCoords(x, y, pointerTarget, schema, false, dragAnchor)
    if(widgetGap && (!selectionRoot || selectionRoot.contains(widgetGap.node))) return widgetGap
    const native = document.caretPositionFromPoint?.(x, y)
    const fallback = native ? null : document.caretRangeFromPoint?.(x, y)
    let offset = native?.offset ?? fallback?.startOffset
    let offsetNode = native?.offsetNode ?? fallback?.startContainer
    const root = selectionRoot ?? getDocumentRoot()
    let overrideNative = false
    const point = (node: Node, offset: number) => {
      const summary = this.summaryAtLeadingBoundary(node, offset) ?? this.widgetFieldAtLeadingBoundary(node, offset, schema)
      return summary ? {node: summary, offset: 0, overrideNative: true}
        : {node, offset, ...(overrideNative ? {overrideNative: true} : {})}
    }
    const gap = (element: Element, placement: "before" | "after") => {
      if(element === selectionRoot) return point(element, placement === "after" ? element.childNodes.length : 0)
      const parent = element.parentNode!
      const offset = Array.from(parent.childNodes).indexOf(element) + (placement === "after" ? 1 : 0)
      const paragraph = this.emptyParagraphAtBoundary(parent, offset)
      if(paragraph) return {node: paragraph, offset: 0, overrideNative: true}
      return point(parent, offset)
    }
    const hit = document.elementsFromPoint?.(x, y).find(element => element !== document.body
      && element !== document.documentElement && root.contains(element))
    const layoutChildren = (element: Element) => editingLayoutChildren(element, selectionRoot)
    // Native hit testing often returns summary text (or hidden body content)
    // for space outside a disclosure. Resolve its outer edge before looking
    // for atomic descendants or gaps around individual text blocks.
    const caretElement = selectionRoot && offsetNode && !selectionRoot.contains(offsetNode) ? null
      : offsetNode instanceof Element ? offsetNode : offsetNode?.parentElement
    const pointerElement = hit ?? (selectionRoot ? selectionRoot : pointerTarget instanceof Element ? pointerTarget
      : pointerTarget instanceof Node ? pointerTarget.parentElement : null)
    // Empty document space can hit BODY even when the browser places its
    // nearest native caret inside a Popup toggle. Use the nearest flow box to
    // keep the paragraph gap distinct from that inline text position.
    if(!selectionRoot && (!flowRoot || flowRoot === root)) {
      const content = [pointerElement, caretElement].map(element => element?.closest("[popover]"))
        .find(element => element && popupElementRole(element) === "content")
      const contentRect = content?.getBoundingClientRect()
      const inContent = contentRect && contentRect.width > 0 && contentRect.height > 0
        && contentRect.left <= x && x <= contentRect.right && contentRect.top <= y && y <= contentRect.bottom
      if(!inContent) {
        const distance = (rect: DOMRect) => Math.hypot(
          Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom),
        )
        const nearest = layoutChildren(root).sort((a, b) => distance(a.rect) - distance(b.rect))[0]
        if(nearest?.node instanceof HTMLParagraphElement && nearest.node.querySelector("span.ww-popup")) {
          const {node: paragraph, rect} = nearest
          if(y < rect.top || y > rect.bottom) {
            return {...gap(paragraph, y < rect.top ? "before" : "after"), overrideNative: true}
          }
        }
      }
    }
    // A Popup's positioned content is a separate editing flow. In the
    // paragraph flow, hit testing the bubble or empty line space must resolve
    // to a text position beside the inline toggle, never inside the wrapper.
    if(!selectionRoot) {
      const linkedContent = [pointerElement, caretElement].map(element => element?.closest("[popover]"))
        .find(element => element && popupElementRole(element) === "content")
      const wrapper = [pointerElement, caretElement].map(element => element?.closest("span.ww-popup"))
        .find(element => element && popupElementRole(element) === "popup")
        ?? (linkedContent && popupDisplayToggle(linkedContent)?.closest("span.ww-popup"))
      const toggle = wrapper && Array.from(wrapper.children).find(element => popupElementRole(element) === "toggle")
      const content = toggle && popupContentForToggle(toggle)
      const rect = toggle?.getBoundingClientRect()
      if(wrapper && toggle && rect && rect.width > 0 && rect.height > 0 && (!flowRoot || flowRoot !== content)) {
        const contentRect = content?.getBoundingClientRect()
        const inContent = contentRect && contentRect.width > 0 && contentRect.height > 0
          && contentRect.left <= x && x <= contentRect.right && contentRect.top <= y && y <= contentRect.bottom
        const inToggle = rect.left <= x && x <= rect.right && rect.top <= y && y <= rect.bottom
        if(!inContent || flowRoot) {
          if(inToggle && offsetNode && toggle.contains(offsetNode)) return point(offsetNode, offset ?? 0)
          if(inToggle && !flowRoot) {
            const edge = x < rect.left + rect.width / 2 ? "start" : "end"
            const text = edgeTextDescendant(toggle, edge)
            return {node: text ?? toggle, offset: text && edge === "end" ? text.length : 0, overrideNative: true}
          }
          const paragraph = wrapper.closest("p")
          const paragraphRect = paragraph?.getBoundingClientRect()
          const inParagraph = paragraphRect && paragraphRect.width > 0 && paragraphRect.height > 0
            && paragraphRect.left <= x && x <= paragraphRect.right && paragraphRect.top <= y && y <= paragraphRect.bottom
          const onlyPopup = (node: Node): boolean => node === wrapper || node.nodeType === Node.COMMENT_NODE
            || node instanceof Text && !node.data.trim()
            || isElement(node) && node.contains(wrapper) && isMarkElement(node)
              && !atomicEditingContainer(node, schema) && Array.from(node.childNodes).every(onlyPopup)
          const after = getComputedStyle(toggle).direction === "rtl"
            ? x < rect.left + rect.width / 2 : x >= rect.left + rect.width / 2
          if(paragraph && paragraphRect && paragraphRect.height > 0 && !inContent
            && (y < paragraphRect.top || y > paragraphRect.bottom)) {
            return {...gap(paragraph, y < paragraphRect.top ? "before" : "after"), overrideNative: true}
          }
          if(inParagraph && paragraph && Array.from(paragraph.childNodes).every(onlyPopup)) {
            return {node: paragraph, offset: after ? paragraph.childNodes.length : 0, overrideNative: true}
          }
          if(flowRoot || offsetNode && (wrapper.contains(offsetNode) || !inParagraph)) {
            return {...gap(wrapper, after ? "after" : "before"), overrideNative: true}
          }
        }
      }
    }
    const flow = flowRoot ?? editingFlowRoot(pointerElement ?? offsetNode ?? null)
    // Native caret hit testing can skip a trailing table and return text in
    // the preceding paragraph. Empty space beyond the flow's last rendered
    // child belongs to the boundary after that child.
    if((!pointerElement || pointerElement === root || pointerElement === document.documentElement) && flow === root) {
      const last = layoutChildren(root).at(-1)
      if(last?.node instanceof Element && y > last.rect.bottom) {
        return {...gap(last.node, "after"), overrideNative: true}
      }
    }
    // Blank document space often targets BODY while native caret hit testing
    // resolves into a widget's slotted text. Use that live host's outer box.
    if(caretElement && (!pointerElement || pointerElement === root || pointerElement === document.documentElement)) {
      const caretWidgetGap = this.widgetGapFromCoords(x, y, caretElement, schema)
      if(caretWidgetGap && (!selectionRoot || selectionRoot.contains(caretWidgetGap.node))) return caretWidgetGap
    }
    // A root containing only floats/positioned elements still has an editable
    // start. Native hit testing may return no caret, or a nearby floated caption.
    if(!selectionRoot && flow === root && (!hit || hit === root)
      && Array.from(root.children).some(isOutOfFlow)
      && Array.from(root.childNodes).every(node => isElement(node) ? isOutOfFlow(node)
        : !(node instanceof Text) || !node.textContent?.trim())) {
      return {node: root, offset: 0, overrideNative: true}
    }
    // Native hits outside a list often land in its first/last item's text.
    // Use the outer list box so that position remains outside every item.
    let list = pointerElement?.closest("ul, ol, dl, menu") ?? caretElement?.closest("ul, ol, dl, menu") ?? null
    let listGap: ReturnType<typeof gap> | null = null
    while(list && root.contains(list) && !atomicEditingContainer(list, schema)) {
      const rect = list.getBoundingClientRect()
      if(!isOutOfFlow(list) && rect.height > 0 && (y < rect.top || y > rect.bottom)) {
        listGap = {...gap(list, y < rect.top ? "before" : "after"), overrideNative: true}
      }
      list = list.parentElement?.closest("ul, ol, dl, menu") ?? null
    }
    if(listGap) return listGap
    let disclosure = pointerElement?.closest("details") ?? caretElement?.closest("details") ?? null
    const insideDisclosure = disclosure?.open && root.contains(disclosure) && editingFlowRoot(disclosure) === flow
      && x >= disclosure.getBoundingClientRect().left && x <= disclosure.getBoundingClientRect().right
      && y >= disclosure.getBoundingClientRect().top && y <= disclosure.getBoundingClientRect().bottom ? disclosure : null
    let disclosureGap: ReturnType<typeof gap> | null = null
    // Positioned popup content has its own flow, even when it overflows a
    // disclosure. Only disclosures in that flow can supply its outer gaps.
    while(disclosure && root.contains(disclosure) && editingFlowRoot(disclosure) === flow) {
      const rect = disclosure.getBoundingClientRect()
      if(rect.height > 0 && (y < rect.top || y > rect.bottom)) {
        disclosureGap = gap(disclosure, y < rect.top ? "before" : "after")
      }
      else if(!disclosureGap && !disclosure.open) {
        const boxes = layoutChildren(disclosure)
        if(boxes.length && y < boxes[0].rect.top) disclosureGap = gap(disclosure, "before")
        else if(boxes.length && y > boxes.at(-1)!.rect.bottom) disclosureGap = gap(disclosure, "after")
      }
      disclosure = disclosure.parentElement?.closest("details") ?? null
    }
    if(disclosureGap) return disclosureGap
    const captioned = pointerElement?.closest("figure, table") ?? caretElement?.closest("figure, table")
    if(captioned && root.contains(captioned) && !isOutOfFlow(captioned) && editingFlowRoot(captioned) === flow) {
      const rect = captioned.getBoundingClientRect()
      if(rect.height > 0 && (y < rect.top || y > rect.bottom)) {
        return {...gap(captioned, y < rect.top ? "before" : "after"), overrideNative: true}
      }
    }
    let formula = mathRoot(pointerElement) ?? mathRoot(caretElement ?? null)
    // Blank space below a trailing formula can hit its parent boundary (or
    // an empty split text node), rather than a MathML token. Native mouse
    // selection still canonicalizes that position back into the formula.
    if(!formula && typeof offset === "number") {
      const emptyText = offsetNode instanceof Text && !offsetNode.length ? offsetNode : null
      const parent = emptyText ? emptyText.parentElement : offsetNode
      const index = emptyText && parent ? Array.from(parent.childNodes).indexOf(emptyText) : offset
      if(parent instanceof Element && !atomicEditingContainer(parent, schema)) {
        formula = [adjacentElement(parent.childNodes, index, "before"), adjacentElement(parent.childNodes, index, "after")]
          .find(element => element && mathRoot(element) === element) ?? null
      }
    }
    if(formula && editingFlowRoot(formula) === flow) {
      let container = formula.parentElement
      while(container && container !== flow && isMarkElement(container)) container = container.parentElement
      if(inlineMathRoot(formula) && container && container !== flow && !isOutOfFlow(container)) {
        const rect = container.getBoundingClientRect()
        if(rect.height > 0 && (y < rect.top || y > rect.bottom)) {
          overrideNative = true
          const details = container.closest("details")
          return gap(details && !details.open && container.closest("summary")?.parentElement === details ? details : container,
            y < rect.top ? "before" : "after")
        }
      }
      const boundary = mathBoundaryPoint(formula, x, y)
      if(boundary) return {...boundary, overrideNative: true}
      // MathML rows and arguments are text editing positions, never gaps.
      if(offsetNode && typeof offset === "number" && formula.contains(offsetNode)) return point(offsetNode, offset)
    }
    // Native hit testing can land on an overlapping positioned subtree while
    // extending the surrounding flow. Resolve against that flow's own boxes.
    if(selectionRoot ? !offsetNode || !selectionRoot.contains(offsetNode) : offsetNode && editingFlowRoot(offsetNode) !== flow) {
      const distance = (rect: DOMRect) => Math.hypot(
        Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom),
      )
      let container = selectionRoot ?? flow
      while(true) {
        const nearest = layoutChildren(container).sort((a, b) => distance(a.rect) - distance(b.rect))[0]
        if(!nearest) return point(container, 0)
        const {node, rect} = nearest
        if(node instanceof Element && !isAtomicEditingElement(node, schema) && layoutChildren(node).length) {
          container = node
          continue
        }
        overrideNative = true
        if(node instanceof Element) return gap(node, y > rect.top + rect.height / 2 ? "after" : "before")
        const native = document.caretPositionFromPoint?.(
          Math.max(rect.left + 1, Math.min(x, rect.right - 1)),
          Math.max(rect.top + 1, Math.min(y, rect.bottom - 1)),
        )
        if(native && (selectionRoot ? selectionRoot.contains(native.offsetNode) : editingFlowRoot(native.offsetNode) === flow)) return point(native.offsetNode, native.offset)
        return point(node, y > rect.bottom || y >= rect.top && x > rect.left + rect.width / 2 ? node.length : 0)
      }
    }
    if(insideDisclosure) {
      // Chromium can report BODY even for a click inside an open DETAILS.
      // Recover from live child geometry rather than treating that parent
      // offset as an instruction to leave the disclosure.
      const distance = (rect: DOMRect) => Math.hypot(
        Math.max(rect.left - x, 0, x - rect.right), Math.max(rect.top - y, 0, y - rect.bottom),
      )
      let container: Element = insideDisclosure
      while(true) {
        const nearest = layoutChildren(container).sort((a, b) => distance(a.rect) - distance(b.rect))[0]
        if(!nearest) break
        const {node, rect} = nearest
        if(y < rect.top || y > rect.bottom) {
          const outer = insideDisclosure.getBoundingClientRect()
          const before = y < rect.top
          if(Math.abs(y - (before ? outer.top : outer.bottom)) < Math.abs(y - (before ? rect.top : rect.bottom))) {
            return gap(insideDisclosure, before ? "before" : "after")
          }
          return node instanceof Element ? gap(node, before ? "before" : "after") : point(node, before ? 0 : node.length)
        }
        if(offsetNode && node.contains(offsetNode) && offsetNode !== container) break
        if(node instanceof Element && !isAtomicEditingElement(node, schema) && layoutChildren(node).length) {
          container = node
          continue
        }
        const native = document.caretPositionFromPoint?.(
          Math.max(rect.left + 1, Math.min(x, rect.right - 1)),
          Math.max(rect.top + 1, Math.min(y, rect.bottom - 1)),
        )
        if(native && node.contains(native.offsetNode)) {
          offsetNode = native.offsetNode
          offset = native.offset
        }
        else {
          offsetNode = node
          offset = node instanceof Text && x > rect.left + rect.width / 2 ? node.length : 0
        }
        overrideNative = true
        break
      }
    }
    const hitElement = offsetNode instanceof Element ? offsetNode : offsetNode?.parentElement
    // A native caret can land inside an inline wrapper even when the pointer
    // is outside its block. Address the block's boundary, not the wrapper's.
    let caretBlock = hitElement
    while(caretBlock && caretBlock !== root && caretBlock !== flow && isMarkElement(caretBlock)) caretBlock = caretBlock.parentElement
    if(caretBlock && caretBlock !== root && root.contains(caretBlock) && isBlockLike(caretBlock)
      && !isOutOfFlow(caretBlock) && (!pointerElement || pointerElement.contains(caretBlock) || caretBlock.contains(pointerElement))) {
      const rect = caretBlock.getBoundingClientRect()
      if(rect.height > 0 && (y < rect.top || y > rect.bottom)) {
        return {...gap(caretBlock, y < rect.top ? "before" : "after"), overrideNative: true}
      }
    }
    const styledParagraph = hitElement?.closest("p")
    if(styledParagraph?.style.length && root.contains(styledParagraph) && !isOutOfFlow(styledParagraph)
      && editingFlowRoot(styledParagraph) === flow) {
      const rect = styledParagraph.getBoundingClientRect()
      if(rect.height > 0 && (y < rect.top || y > rect.bottom)) {
        return gap(styledParagraph, y < rect.top ? "before" : "after")
      }
    }
    // Pointer capture retargets moves to BODY. Hit-test the authored stack
    // beneath appendix shields so iframe/audio positions still resolve even
    // when caretPositionFromPoint sees the overlay instead of the media.
    const atomic = atomicEditingContainer(hit ?? (pointerTarget instanceof Node ? pointerTarget : null), schema)
      ?? atomicEditingContainer(offsetNode ?? null, schema)
    if(atomic && !isOutOfFlow(atomic)) {
      const rect = renderedClientRect(atomic)
      const style = getComputedStyle(atomic)
      const inline = style.display.startsWith("inline")
      let after = y > rect.bottom || y >= rect.top && (inline
        ? x > rect.left + rect.width / 2
        : y > rect.top + rect.height / 2)
      if(dragAnchor && atomic.parentNode) {
        const index = Array.from(atomic.parentNode.childNodes).indexOf(atomic)
        if(dragAnchor.comparePoint(atomic.parentNode, index) >= 0) after = true
        else if(dragAnchor.comparePoint(atomic.parentNode, index + 1) <= 0) after = false
      }
      return gap(atomic, after ? "after" : "before")
    }
    if(offsetNode && offsetNode !== root && !root.contains(offsetNode)) return
    const firstRootElement = Array.from(root.children).find(element => !isOutOfFlow(element)) ?? null
    const firstRootElementIndex = firstRootElement? Array.from(root.childNodes).indexOf(firstRootElement): -1
    if(!offsetNode) {
      if(firstRootElement && y < firstRootElement.getBoundingClientRect().top) {
        return gap(firstRootElement, "before")
      }
      const lastRootElement = Array.from(root.children).reverse().find(element => !isOutOfFlow(element))
      if(lastRootElement && (isBlockLike(lastRootElement) || isContentfulWidget(lastRootElement, schema))
        && y > lastRootElement.getBoundingClientRect().bottom) {
        return gap(lastRootElement, "after")
      }
      return
    }
    if(typeof offset !== "number") return
    const isBeforeFirstRootElement = offsetNode === root && firstRootElement !== null && firstRootElementIndex >= 0 && offset <= firstRootElementIndex &&
      y < firstRootElement.getBoundingClientRect().top
    if(isBeforeFirstRootElement) {
      return gap(firstRootElement, "before")
    }
    const targetElement = pointerTarget instanceof Element
      ? pointerTarget
      : pointerTarget instanceof Node
        ? pointerTarget.parentElement
        : null
    const targetCell = targetElement?.closest("td, th") ?? null
    const targetTable = targetCell?.closest("table") ?? null
    if(targetCell && targetTable && !targetCell.contains(offsetNode)) {
      const tableRect = targetTable.getBoundingClientRect()
      const pointsInsideTable = tableRect.left <= x && x <= tableRect.right
        && tableRect.top <= y && y <= tableRect.bottom
      if(pointsInsideTable) {
        const cellRect = targetCell.getBoundingClientRect()
        const direction = cellRect.width > 0 && x > cellRect.left + cellRect.width / 2 ? "end" : "start"
        const text = edgeTextDescendant(targetCell, direction)
        return point(text ?? targetCell, direction === "end" && text ? text.length : 0)
      }
    }
    let outerTable = hitElement?.closest("table") ?? null
    while(outerTable?.parentElement?.closest("table")) outerTable = outerTable.parentElement.closest("table")
    if(outerTable && popupElementRole(flow) !== "content") {
      const tableRect = outerTable.getBoundingClientRect()
      const hasTableBox = tableRect.right > tableRect.left || tableRect.bottom > tableRect.top
      if(hasTableBox && (y < tableRect.top || y > tableRect.bottom)) {
        return gap(outerTable, y < tableRect.top ? "before" : "after")
      }
    }
    if(offsetNode instanceof Element && typeof offset === "number") {
      const gapAddressableElement = (node: Node | null) => !isOutOfFlow(node) && (isAtomicEditingElement(node, schema)
        || node instanceof Element && (isBlockLike(node) || isContentfulWidget(node, schema))
        || node instanceof HTMLParagraphElement && node.style.length > 0)
      const atomicAtCaret = gapAddressableElement(offsetNode) ? offsetNode : null
      const elementBeforeCaret = adjacentElement(offsetNode.childNodes, offset, "before")
      const elementAfterCaret = adjacentElement(offsetNode.childNodes, offset, "after")
      const atomicBeforeCaret = gapAddressableElement(elementBeforeCaret) ? elementBeforeCaret : null
      const atomicAfterCaret = gapAddressableElement(elementAfterCaret) ? elementAfterCaret : null

      // Chromium may map whitespace around an atomic element either to the
      // element itself or to a parent position separated by formatting text.
      // Geometry resolves both forms to the physically adjacent gap.
      if(atomicAtCaret) {
        const rect = atomicAtCaret.getBoundingClientRect()
        const hasBox = rect.right > rect.left || rect.bottom > rect.top
        if(hasBox && y < rect.top) {
          const previous = atomicAtCaret.previousElementSibling
          return gap(isAtomicEditingElement(previous, schema) && y > previous.getBoundingClientRect().bottom ? previous : atomicAtCaret,
            isAtomicEditingElement(previous, schema) && y > previous.getBoundingClientRect().bottom ? "after" : "before")
        }
        if(hasBox && y > rect.bottom) {
          return gap(atomicAtCaret, "after")
        }
      }
      const beforeRect = atomicBeforeCaret?.getBoundingClientRect()
      if(atomicBeforeCaret && beforeRect && beforeRect.height > 0 && y < beforeRect.top) {
        return gap(atomicBeforeCaret, "before")
      }
      if(atomicBeforeCaret && beforeRect && (beforeRect.right > beforeRect.left || beforeRect.bottom > beforeRect.top)
        && y > beforeRect.bottom) {
        return gap(atomicBeforeCaret, "after")
      }
      const afterRect = atomicAfterCaret?.getBoundingClientRect()
      if(atomicAfterCaret && afterRect && afterRect.height > 0 && y < afterRect.top) {
        return gap(atomicAfterCaret, "before")
      }
      if(atomicAfterCaret && afterRect && (afterRect.right > afterRect.left || afterRect.bottom > afterRect.top)
        && y > afterRect.bottom) {
        return gap(atomicAfterCaret, "after")
      }
    }
    const caretAtEndOrStart = offsetNode instanceof Text && (offset === 0 || offsetNode.length === offset)
    const container: HTMLElement = offsetNode instanceof Text? offsetNode.parentElement!: offsetNode as HTMLElement
    const containerRect = container.getBoundingClientRect()
    let boundaryRect = containerRect
    if(offsetNode instanceof Text && offsetNode.length && typeof document.createRange().getBoundingClientRect === "function") {
      const boundaryRange = document.createRange()
      const boundaryOffset = offset === 0? 0: offset - 1
      boundaryRange.setStart(offsetNode, boundaryOffset)
      boundaryRange.setEnd(offsetNode, offset === 0? 1: offset)
      const rangeRect = boundaryRange.getBoundingClientRect()
      if(rangeRect.top || rangeRect.bottom || rangeRect.left || rangeRect.right) {
        boundaryRect = rangeRect
      }
    }
    const isBefore = y < boundaryRect.top
    const item = offsetNode instanceof Text
      ? offsetNode.parentElement?.closest("li, dt, dd")
      : null
    const parentList = item?.parentElement
    const nestedList = parentList?.matches("ul, ol, dl, menu")
      && parentList.parentElement?.closest("li, dt, dd")
      ? parentList
      : null
    const nestedListRect = nestedList?.getBoundingClientRect()
    const isRtl = nestedList ? getComputedStyle(nestedList).direction === "rtl" : false
    const isBeforeNestedItemContent = offsetNode instanceof Text && offset === 0
      && Boolean(nestedListRect)
      && boundaryRect.top <= y && y <= boundaryRect.bottom
      && nestedListRect!.left <= x && x <= nestedListRect!.right
      && (isRtl ? x > boundaryRect.right : x < boundaryRect.left)
    // In a nested list, the indentation gutter represents the structural gap
    // before that list. Chromium instead maps it to offset 0 of the first LI,
    // which makes the nested list impossible to address with the pointer.
    if(nestedList && isBeforeNestedItemContent) {
      return gap(nestedList, "before")
    }
    // A click just outside the inline text box can still resolve to the
    // text's first/last caret position. It is only a gap click when it is
    // vertically outside the text container; clicks beside the text within
    // the block must keep the boundary caret position.
    const hasBoundaryBox = boundaryRect.right > boundaryRect.left || boundaryRect.bottom > boundaryRect.top
    const isAtGap = caretAtEndOrStart && hasBoundaryBox && (y < boundaryRect.top || y > boundaryRect.bottom)
    if(isAtGap && !isOutOfFlow(offsetNode.parentElement)) {
      const details = container.closest("details")
      if(details && !details.open && container.closest("summary")?.parentElement === details) {
        return gap(details, isBefore ? "before" : "after")
      }
      return gap(offsetNode.parentElement!, isBefore? "before": "after")
    }
    return point(offsetNode, offset)
  }

  /** Whether the selection is collapsed (a caret). */
  static get isEmpty() {
    return this.#selection.isCollapsed
  }

  /** Whether the caret sits in a gap between elements: collapsed, anchored in an element without inline caret content, and not in an empty container. A body boundary before its first element is also a gap when any preceding text is only whitespace. */
  static get isGapSelection() {
    return this.isEmpty && this.#classifyGapAt(this.anchor, this.anchorOffset) !== null
  }

  static #classifyGapAt(anchor: Node | null, offset: number): {structural?: {element: Element, placement: "before" | "after"}} | null {
    if(!isElement(anchor) || this.summaryAtLeadingBoundary(anchor, offset) || isEmptyParagraph(anchor)) return null
    if(anchor.localName === "span" && popupElementRole(anchor) === "popup") return null
    if(anchor.localName === "p" && anchor.parentElement
      && popupElementRole(anchor.parentElement) === "content") {
      const children = Array.from(anchor.childNodes).filter(node => isElement(node) || node instanceof Text && Boolean(node.data.trim()))
      if(!children.length || children.length === 1 && isElement(children[0]) && children[0].localName === "br") return null
    }
    if(mathRoot(anchor)) return null
    const math = this.#mathBoundaryAt(anchor, offset)
    if(math) return math.element.getAttribute("display") === "block" ? {structural: math} : null
    const structural = this.#gapBeside("ul, ol, dl, menu", anchor, offset) ?? this.#gapBeside("details", anchor, offset)
      ?? this.#gapBeside("hr", anchor, offset) ?? this.#styledParagraphGapAt(anchor, offset)
      ?? this.#gapBeside("figure, table", anchor, offset) ?? this.#blockGapAt(anchor, offset)
    if(structural) return {structural}
    if(this.#isEmptySelectionAt(anchor)) return null
    const inSlide = slideLayoutRole(anchor) === "slide"
    const inBoardCard = boardLayoutRole(anchor) === "card"
    const root = inSlide ? anchor : getDocumentRoot()
    let isRootBoundaryBeforeFirstElement = false
    if(anchor === root) {
      let firstRootElementIndex = -1
      let childIndex = 0
      for(const node of root.childNodes) {
        if(isElement(node) && !isOutOfFlow(node)) {
          firstRootElementIndex = childIndex
          break
        }
        childIndex++
      }
      if(firstRootElementIndex >= 0 && offset <= firstRootElementIndex) {
        isRootBoundaryBeforeFirstElement = true
        for(let index = offset; index < firstRootElementIndex; index++) {
          const node = root.childNodes.item(index)
          if(isText(node) && node.textContent?.trim()) {
            isRootBoundaryBeforeFirstElement = false
            break
          }
        }
      }
    }
    const isInsideTable = Boolean(anchor.closest("table"))
    const hasTextCaretChild = Array.from(anchor.childNodes).some(node =>
      !isOutOfFlow(node) && isTextCaretContent(node) && (!(node instanceof Text) || Boolean(node.data.trim())))
    const popupContentGap = popupElementRole(anchor) === "content"
    return (!isSectionElement(anchor) || inSlide || inBoardCard || popupContentGap)
      && (!isInsideTable || popupContentGap) && (!hasTextCaretChild || isRootBoundaryBeforeFirstElement) ? {} : null
  }

  /** Resolves presentation for a collapsed local or remote selection. */
  static gapAnchorAt(anchor: Node | null, offset: number) {
    const gap = this.#classifyGapAt(anchor, offset)
    if(!gap || !isElement(anchor)) return null
    if(gap.structural) return gap.structural
    const children = Array.from(anchor.childNodes)
    const inFlow = (node: Node): node is Element => isElement(node) && !isOutOfFlow(node)
    const before = children.slice(0, offset).reverse().find(inFlow)
    const after = children.slice(offset).find(inFlow)
    const next = children[offset]
    const nestedListAfter = anchor.matches("li, dt, dd") && isElement(next) && next.matches("ul, ol, dl, menu")
    const placement = !before || nestedListAfter ? "before" : "after"
    const element = placement === "after" ? before : after
    return element ? {element, placement} as const : null
  }

  /** A disclosure boundary is a gap even in a section, table cell, or parent
   * containing bare text. Formatting whitespace does not change its anchor. */
  static get detailsGap() {
    return this.isEmpty ? this.#gapBeside("details", this.anchor, this.anchorOffset) : null
  }

  /** List boundaries remain gaps in sections, cells, and text-bearing items. */
  static get listGap() {
    return this.isEmpty ? this.#gapBeside("ul, ol, dl, menu", this.anchor, this.anchorOffset) : null
  }

  /** Figure and table boundaries remain gaps in any text-bearing container. */
  static get captionedGap() {
    return this.isEmpty ? this.#gapBeside("figure, table", this.anchor, this.anchorOffset) : null
  }

  /** Dividers expose gaps even within sections, table cells, or bare text. */
  static get dividerGap() {
    return this.isEmpty ? this.#gapBeside("hr", this.anchor, this.anchorOffset) : null
  }

  static get styledParagraphGap() {
    return this.isEmpty ? this.#styledParagraphGapAt(this.anchor, this.anchorOffset) : null
  }

  static #styledParagraphGapAt(anchor: Node | null, offset: number) {
    const boundary = this.#gapBeside("p[style]", anchor, offset)
    return boundary && (boundary.element as HTMLParagraphElement).style.length > 0 ? boundary : null
  }

  /** Block boundaries are addressable even beside bare text or in a section
   * or table cell. Table structure itself is never an editing gap. */
  static get blockGap() {
    return this.isEmpty ? this.#blockGapAt(this.anchor, this.anchorOffset) : null
  }

  static #blockGapAt(parent: Node | null, offset: number) {
    if(!isElement(parent) || !getDocumentRoot().contains(parent)
      || parent.matches("table, thead, tbody, tfoot, tr, colgroup")) return null
    for(let node: Element | null = parent; node && node !== getDocumentRoot(); node = node.parentElement) {
      if(isAtomicEditingElement(node) && !isEditorOwnedAttribute(node, "contenteditable")) return null
    }
    const before = adjacentElement(parent.childNodes, offset, "before")
    const after = adjacentElement(parent.childNodes, offset, "after")
    const block = (element: Element | null) => element && !isOutOfFlow(element)
      && (isBlockLike(element) || parent.localName !== "p" && (element.localName.includes("-")
        || element.hasAttribute("is") || isAtomicEditingElement(element)))
    if(block(before)) return {element: before!, placement: "after" as const}
    if(block(after)) return {element: after!, placement: "before" as const}
    return null
  }

  /** Inline formulas have text carets at their edges; block formulas have gaps,
   * including in otherwise empty parents, sections, and table cells. */
  static get mathBoundary() {
    return this.isEmpty ? this.#mathBoundaryAt(this.anchor, this.anchorOffset) : null
  }

  static #mathBoundaryAt(anchor: Node | null, offset: number) {
    const boundary = this.#gapBeside("math", anchor, offset)
    return boundary && mathRoot(boundary.element) === boundary.element ? boundary : null
  }

  static #gapBeside(selector: string, parent: Node | null, offset: number) {
    if(!isElement(parent) || !getDocumentRoot().contains(parent) || atomicEditingContainer(parent)) return null
    const before = adjacentElement(parent.childNodes, offset, "before")
    const after = adjacentElement(parent.childNodes, offset, "after")
    if(before?.matches(selector)) return {element: before, placement: "after" as const}
    if(after?.matches(selector)) return {element: after, placement: "before" as const}
    return null
  }

  /** Whether exactly one element is selected (anchored in its parent,
   * spanning one child). */
  static get isElementSelection() {
    if(this.exactSelectedElement) return true
    if(this.ranges.length !== 1 || this.anchor !== this.focus || !isElement(this.anchor) || Math.abs(this.#selection.anchorOffset - this.#selection.focusOffset) !== 1) return false
    const index = Math.min(this.#selection.anchorOffset, this.#selection.focusOffset)
    const selected = this.anchor.childNodes.item(index)
    if(inlineMathRoot(selected) || isElement(selected) && selected.matches("caption, figcaption, details > summary")) return false
    return isElement(selected) && (selected === getDocumentRoot() || slideLayoutRole(selected) === "slide" || Boolean(boardLayoutRole(selected))
      || selected.localName === "figure" || Boolean(popupElementRole(selected)) || !isMarkElement(selected) && !isSectionElement(selected) || isOutOfFlow(selected))
  }

  /** Whether the selection consists only of text, line breaks and mark wrappers within one
   * editing container. Also true for a collapsed caret inside either. */
  static get isTextSelection() {
    const formulaBoundary = this.mathBoundary
    if(this.isEmpty && mathRoot(this.anchor)) return true
    if(formulaBoundary) return formulaBoundary.element.getAttribute("display") !== "block"
    if(this.isMultiElementSelection || this.isEmptySelection || this.isElementSelection) return false
    if(this.isEmpty) {
      if(this.anchor instanceof Text || isMarkElement(this.anchor)) return true
      if(isSectionElement(this.anchor)) return false
      if(isElement(this.anchor)) {
        return [
          this.anchor.childNodes.item(this.anchorOffset - 1),
          this.anchor.childNodes.item(this.anchorOffset),
        ].some(node => !isOutOfFlow(node) && isTextCaretContent(node))
      }
      return false
    }
    const range = this.range
    // Cloning selected content runs custom-element constructors. Selection
    // queries must inspect the live DOM without creating widget instances.
    // Descend only through the included elements the range intersects, found
    // from its boundaries: a range across blocks has BODY as its ancestor,
    // and testing each of BODY's children costs time proportional to the
    // document for every selection change.
    const textual = (parent: Node): boolean => {
      for(const node of childNodesInRange(parent, range)) {
        if(!isElement(node) || !this.includesNode(node)) continue
        if(!isMarkElement(node) && !isSectionElement(node)
          && !inlineMathRoot(node) && !isParagraphContent(node)) return false
        if(!textual(node)) return false
      }
      return true
    }
    if(!textual(range.commonAncestorContainer)) return false
    return Boolean(range.toString())
  }

  /** Whether the caret is at offset 0 of a container that has no content (no children, or a single empty text node). */
  static get isEmptySelection() {
    return this.#isEmptySelectionAt(this.anchor)
  }

  static #isEmptySelectionAt(anchor: Node | null) {
    const container = anchor ? getContainer(anchor) : null
    const children = container ? Array.from(container.childNodes).filter(node => !isOutOfFlow(node)) : []
    return Boolean(container && !children.some(node => !(node instanceof Text) || node.length)
      && (anchor === container || anchor instanceof Text && !anchor.length))
  }

  /** Whether anchor and focus are different nodes. */
  static get isCrossNodeSelection() {
    return this.anchor !== this.focus
  }

  /** Whether the caret belongs to an empty body-equivalent flow. Positioned
   * subtrees own separate editing flows; non-editable root children are ignored. */
  static get isEmptyDocumentSelection() {
    const root = getDocumentRoot()
    const anchor = this.anchor
    const inRoot = anchor === root || Boolean(anchor && root.contains(anchor) && editingFlowRoot(anchor) === root)
    if(!this.isEmpty || !inRoot) return false
    for(const element of root.children) {
      if(!isOutOfFlow(element) && element.getAttribute("contenteditable") !== "false") return false
    }
    return true
  }

  /** The selection's anchor node (where it started). */
  static get anchor() {
    return this.#selection.anchorNode
  }

  /** Offset of the anchor within its node. */
  static get anchorOffset() {
    return this.#selection.anchorOffset
  }

  /** The selection's focus node (its movable end). */
  static get focus() {
    return this.#selection.focusNode
  }

  /** Offset of the focus within its node. */
  static get focusOffset() {
    return this.#selection.focusOffset
  }

  /** The boundary node first in document order (anchor or focus, depending on
   * direction). */
  static get start() {
    return this.isBackwards? this.focus: this.anchor
  }

  /** Offset of the document-order first boundary. */
  static get startOffset() {
    return this.isBackwards? this.focusOffset: this.anchorOffset
  }

  /** The boundary node last in document order. */
  static get end() {
    return this.isBackwards? this.anchor: this.focus
  }

  /** Offset of the document-order last boundary. */
  static get endOffset() {
    return this.isBackwards? this.anchorOffset: this.focusOffset
  }

  /** Whether the focus precedes the anchor in the document. */
  static get isBackwards() {
    return selectionIsBackward(this.#selection)
  }

  /** The deepest node containing the whole selection (the text node itself for selections within one text node). */
  static get commonAncestor() {
    return this.range.commonAncestorContainer
  }

  /** The selected element for element selections, else undefined. */
  static get selectedElement() {
    const i = Math.min(this.#selection.anchorOffset, this.#selection.focusOffset)
    return this.isElementSelection? this.anchor?.childNodes.item(i) as Element: undefined
  }

  /** The anchor as an element (a text anchor's parent element). */
  static get anchorContainer() {
    return this.anchor? getContainer(this.anchor): null
  }

  /** The focus as an element (a text focus' parent element). */
  static get focusContainer() {
    return this.focus? getContainer(this.focus): null
  }

  /** Child nodes of the common ancestor (empty when it is a text node). */
  static get siblings() {
    return Array.from(this.commonAncestor.childNodes) as Node[]
  }

  /** Explicit node selection and carets inside positioned content keep that
   * region editable; ordinary surrounding text ranges stay in their flow. */
  static get flowRoot() {
    return editingFlowRoot(this.selectedElement ?? this.anchor)
  }

  static includesNode(node: Node) {
    if(this.isMultiElementSelection) return this.selectedElements.some(element => element === node || element.contains(node))
    if(this.isDocumentSelection) return getDocumentRoot().contains(node)
    const root = this.flowRoot
    return node === root || root.contains(node) && editingFlowRoot(node) === root
  }

  /** Explicit document selection and a range covering all its children include
   * every editing flow, including floated and positioned descendants. */
  static get isDocumentSelection() {
    const root = getDocumentRoot()
    const exact = this.exactSelectedElement
    if(exact) return exact === root || exact === document.body
    if(this.selectedElement === root || this.selectedElement === document.body) return true
    const range = this.range
    return !range.collapsed && range.startContainer === root && range.startOffset === 0
      && range.endContainer === root && range.endOffset === root.childNodes.length
  }

  /** Foreign positioned subtrees intersected by the native contiguous range. */
  static get excludedFlowElements() {
    if(this.isMultiElementSelection || this.isDocumentSelection) return []
    const range = this.range
    if(range.collapsed || !(range.commonAncestorContainer instanceof Element)) return []
    const excluded: Element[] = []
    const visit = (element: Element) => {
      if(!range.intersectsNode(element)) return
      if(!this.includesNode(element) && !element.contains(this.flowRoot)) {
        excluded.push(element)
        return
      }
      // A wholly selected widget owns all its internal flows. Splitting around
      // those descendants would retain its shell on deletion and omit media
      // from copying, even though the selection encloses the entire host.
      if(element.namespaceURI === "http://www.w3.org/1999/xhtml"
        && (element.localName.includes("-") || element.hasAttribute("is")) && element.parentNode) {
        const index = Array.from(element.parentNode.childNodes).indexOf(element)
        if(range.comparePoint(element.parentNode, index) === 0 && range.comparePoint(element.parentNode, index + 1) === 0) return
      }
      const firstChild = rangeBoundaryChild(element, range.startContainer, range.startOffset, true)
      const lastChild = rangeBoundaryChild(element, range.endContainer, range.endOffset, false)
      if(!firstChild || !lastChild) return
      for(let child: ChildNode | null = firstChild; child; child = child.nextSibling) {
        if(isElement(child)) visit(child)
        if(child === lastChild) break
      }
    }
    visit(range.commonAncestorContainer)
    return excluded
  }

  /** Native ranges cannot contain holes. Split only for editing, retaining
   * live DOM endpoints and the ancestor shells of excluded content. */
  static get flowRanges() {
    if(this.isMultiElementSelection) return this.ranges.map(range => range.cloneRange())
    const range = this.range.cloneRange()
    const root = getDocumentRoot()
    if(this.selectedElement === root || this.selectedElement === document.body) range.selectNodeContents(root)
    if(range.endContainer === root && isDistributionPI(root.lastChild) && range.endOffset === root.childNodes.length) {
      range.setEndBefore(root.lastChild)
    }
    const ranges: Range[] = []
    for(const element of this.excludedFlowElements) {
      const before = range.cloneRange()
      before.setEndBefore(element)
      if(!before.collapsed) ranges.push(before)
      range.setStartAfter(element)
    }
    if(!range.collapsed) ranges.push(range)
    return ranges
  }

  private static cloneFlowContents(range: Range) {
    if(range.collapsed) return getInertDocument(range.startContainer).createDocumentFragment()
    const excluded = new Set(this.excludedFlowElements)
    if(!excluded.size) return cloneRangeContents(range)
    const simulation = cloneRangeIn(range.commonAncestorContainer, range)!
    const prune = (live: Node, clone: Node) => {
      const children = Array.from(clone.childNodes)
      Array.from(live.childNodes).forEach((child, index) => {
        if(isElement(child) && excluded.has(child)) children[index].remove()
        else prune(child, children[index])
      })
    }
    prune(range.commonAncestorContainer, simulation.root)
    return simulation.range.cloneContents()
  }

  /** A clone of the selected content. */
  static get slice() {
    if(this.isMultiElementSelection) return this.copy()
    return this.cloneFlowContents(this.range)
  }

  /** The common ancestor's children covered by the selection (the selected element itself for element selections). Empty for selections within a single text node. Currently excludes children that contain the selection start, e.g. the first block of a cross-block selection. */
  static get nodesBetween() {
  if(this.isMultiElementSelection) return this.selectedElements
  if(!this.start || !this.end) {
    return []
  }
  else if(this.isElementSelection) {
    return [this.selectedElement!]
  }
  else if(this.isTextSelection) {
    return []
  }
  const flattenSections = (node: Node): Node[] => !this.includesNode(node) ? [] : isSectionElement(node)
    ? Array.from(node.childNodes).flatMap(flattenSections)
    : [node]
  return this.siblings
    .filter(node => this.range.intersectsNode(node))
    .flatMap(flattenSections)
  }

  /** The element adjacent to the selection: the selected element's sibling, the element beside a gap, or the text container's sibling. Undefined for other selection kinds. */
  static #getAdjacentElement(direction: "previous" | "next" = "next") {
    const adjacent = (node: Node | null) => {
      let sibling = node ? flowSibling(node, direction) : null
      while(sibling && !isElement(sibling)) sibling = flowSibling(sibling, direction)
      return sibling as Element | null
    }
    if(this.isElementSelection) {
      return isOutOfFlow(this.selectedElement ?? null) ? null : adjacent(this.selectedElement ?? null)
    }
    else if(this.isGapSelection) {
      const [nodesBefore, nodesAfter] = getSidesOfPoint($.range)
      const node = direction === "previous" ? nodesBefore.at(-1) : nodesAfter.at(0)
      return node ? getContainer(node) : null
    }
    else if(this.isTextSelection) {
      return this.anchorContainer === this.flowRoot ? null : adjacent(this.anchorContainer)
    }
    return undefined
  }

  /** The element preceding the selection (see #getAdjacentElement). */
  static get elementBefore() {
    return this.#getAdjacentElement("previous")
  }

  /** The element following the selection (see #getAdjacentElement). */
  static get elementAfter() {
    return this.#getAdjacentElement("next")
  }

  /** Expands a whole-item selection whose endpoints sit at item edges. */
  static get listItemRange(): Range | null {
    const selection = document.getSelection()
    if(!selection?.rangeCount || selection.isCollapsed || this.isMultiElementSelection) return null
    const range = selection.getRangeAt(0)
    const list = range.commonAncestorContainer
    if(!isElement(list) || list.hasAttribute("is") || !list.matches("ul, ol, dl, menu")
      || atomicEditingContainer(range.startContainer) || atomicEditingContainer(range.endContainer)
      || this.excludedFlowElements.length) return null
    const boundary = (node: Node, offset: number): number | null => {
      if(node === list) return offset
      while(node.parentNode && node.parentNode !== list) {
        const length = node.nodeType === Node.TEXT_NODE ? (node as Text).length : node.childNodes.length
        if(offset !== 0 && offset !== length) return null
        const index = Array.prototype.indexOf.call(node.parentNode.childNodes, node) as number
        offset = index + (offset === 0 ? 0 : 1)
        node = node.parentNode
      }
      if(node.parentNode !== list || !isElement(node) || !node.matches("li, dt, dd")) return null
      if(offset !== 0 && offset !== node.childNodes.length) return null
      const index = Array.prototype.indexOf.call(list.childNodes, node) as number
      return index + (offset === 0 ? 0 : 1)
    }
    const start = boundary(range.startContainer, range.startOffset), end = boundary(range.endContainer, range.endOffset)
    if(start === null || end === null || start >= end) return null
    const nodes = Array.from(list.childNodes).slice(start, end)
    if(!nodes.some(node => isElement(node) && node.matches("li, dt, dd"))) return null
    const result = document.createRange()
    result.setStart(list, start); result.setEnd(list, end)
    return result
  }

  /** Returns a clone of the selected content, leaving the document unchanged. */
  static copy() {
    if(this.isMultiElementSelection) {
      const fragment = getInertDocument(this.range.startContainer).createDocumentFragment()
      for(const range of this.flowRanges) fragment.append(this.cloneClipboardContents(range))
      return fragment
    }
    const root = getDocumentRoot()
    const copyingRoot = this.selectedElement === root || this.selectedElement === document.body
    const range = copyingRoot ? document.createRange() : this.listItemRange ?? this.range
    if(copyingRoot) range.selectNodeContents(root)
    let fragment = this.cloneClipboardContents(range)
    const commonAncestor = range.commonAncestorContainer
    let sharedMark = isElement(commonAncestor)? commonAncestor: commonAncestor.parentElement
    while(sharedMark && isMarkElement(sharedMark) && popupElementRole(sharedMark) !== "content") {
      const wrapper = cloneInert(sharedMark)
      wrapper.append(fragment)
      fragment = wrapper.ownerDocument.createDocumentFragment()
      fragment.append(wrapper)
      sharedMark = sharedMark.parentElement
    }
    // A range inside heading text omits the heading itself. Keep its level
    // available for a later paste at a structural gap.
    if(sharedMark && /^h[1-6]$/.test(sharedMark.localName) && !sharedMark.hasAttribute("is")) {
      const wrapper = cloneInert(sharedMark)
      wrapper.append(fragment)
      fragment = wrapper.ownerDocument.createDocumentFragment()
      fragment.append(wrapper)
    }
    return fragment
  }

  /** Range cloning omits its common ancestor. Retain a list's authored shell
   * when copying its items so their marker type survives outside that list. */
  private static cloneClipboardContents(range: Range) {
    const fragment = this.cloneFlowContents(range)
    // A top-level instruction has lost its owning element in the range clone.
    Array.from(fragment.childNodes).filter(isDistributionPI).forEach(node => node.remove())
    const list = range.commonAncestorContainer
    if(isElement(list) && !list.hasAttribute("is") && list.matches("ul, ol, dl, menu")
      && Array.from(fragment.children).some(child => child.matches("li, dt, dd"))) {
      const wrapper = cloneInert(list)
      wrapper.append(fragment)
      fragment.append(wrapper)
    }
    return fragment
  }

  /** A range can include a trailing permission instruction without the
   * element it describes. Only ancestors of its endpoints can survive a
   * partial deletion. A wholly removed subtree keeps its own policy. */
  private static removeFlowRange(range: Range, cut?: DocumentFragment) {
    const common = range.commonAncestorContainer
    // Gecko can leave slotted children in place on deleteContents() and
    // reject extractContents() on their shadow host. These exact child
    // boundaries need no splitting or cloning of partial ancestors.
    if(isElement(common) && common.shadowRoot && range.startContainer === range.endContainer) {
      const children = Array.from({length: range.endOffset - range.startOffset}, (_, i) => common.childNodes[range.startOffset + i])
      range.collapse(true)
      for(const child of children.reverse()) {
        if(isDistributionCarrier(child) || child.parentNode !== common) continue
        if(cut) cut.prepend(child)
        else child.remove()
      }
      return
    }
    const retained = new Map<Element, ProcessingInstruction | Comment>()
    if(isElement(common)) for(const point of [range.startContainer, range.endContainer]) {
      for(let owner = isElement(point) ? point : point.parentElement; owner; owner = owner.parentElement) {
        const instruction = distributionInstructionNode(owner)
        if(instruction && range.intersectsNode(instruction)) retained.set(owner, instruction)
        if(owner === common) break
      }
    }
    if(cut) cut.prepend(range.extractContents())
    else range.deleteContents()
    for(const [owner, instruction] of retained) {
      if(!owner.isConnected || ownsDistributionInstruction(owner)) continue
      // Extraction can move the instruction to the clipboard's cloned
      // shell. Give that shell its own instruction and retain the original.
      if(cut?.contains(instruction)) {
        if(instruction.parentNode === cut) instruction.remove()
        else instruction.replaceWith(cloneDistributionInstruction(instruction))
      }
      if(!instruction.parentNode) owner.append(instruction)
    }
  }

  /** Deletes the selected content (a no-op for collapsed selections). */
  static delete() {
    const range = this.range
    const root = getDocumentRoot()
    const selectsRoot = this.selectedElement === root || this.selectedElement === document.body
    const parts = this.flowRanges.reverse()
    for(const part of parts) this.removeFlowRange(part)
    if(selectsRoot) this.#selection.setPosition(root, 0)
    else {
      // Deleting across blocks collapses the edited Range into their gap.
      // The original selection's live endpoints do not retain that position.
      const caret = parts.at(-1) ?? range
      this.selectRange(caret.startContainer, caret.startOffset)
    }
    window.focus()
  }

  /** Removes selected flow content, retaining the live excluded subtrees. */
  static cut() {
    const multi = this.isMultiElementSelection
    const root = getDocumentRoot()
    const selectsRoot = this.selectedElement === root || this.selectedElement === document.body
    const fragment = document.createDocumentFragment()
    for(const part of this.flowRanges.reverse()) this.removeFlowRange(part, fragment)
    if(selectsRoot) this.#selection.setPosition(root, 0)
    else {
      const range = this.range
      range.collapse(true)
      if(multi) this.selectRange(range.startContainer, range.startOffset)
    }
    window.focus()
    return fragment
  }

  /** Replaces the selected content with the given nodes (inserts at the caret for collapsed selections). */
  static replace(...nodes: Node[]) {
    const fragment = document.createDocumentFragment()
    fragment.append(...nodes)
    $.delete()
    this.range.insertNode(fragment)
    window.focus()
  }

  /** Extends the focus to the given position, keeping the anchor. */
  static extend(node: Node, offset: number = 0) {
    this.clearLayoutRanges()
    if(this.isGapSelection) {
      this.#selection.deleteFromDocument()
    }
    this.#selection.extend(node, offset)
    window.focus()
  }

  private static modify(alter: "move" | "extend", direction: Direction, granularity: Granularity) {
    const flow = this.flowRoot
    this.clearLayoutRanges()
    this.#selection.modify(alter, direction, granularity)
    const focus = this.focus
    if(!focus || editingFlowRoot(focus) === flow) return
    const forward = direction === "forward" || direction === "right"
    let node = editingFlowRoot(focus)
    while(node.parentElement && editingFlowRoot(node.parentElement) !== flow && node !== getDocumentRoot()) {
      node = editingFlowRoot(node.parentElement)
    }
    if(popupElementRole(node) === "content") node = popupDisplayToggle(node)?.closest(".ww-popup") ?? node
    const parent = node.parentNode
    const point = flow.contains(node) && parent
      ? {node: parent, offset: Array.from(parent.childNodes).indexOf(node) + (forward ? 1 : 0)}
      : {node: flow, offset: forward ? flow.childNodes.length : 0}
    if(alter === "extend") this.#selection.extend(point.node, point.offset)
    else this.#selection.setPosition(point.node, point.offset)
  }

  /** Extends the focus by the given granularity. */
  static extendBy(granularity: Granularity, direction: Direction="forward") {
    this.modify("extend", direction, granularity)
    window.focus()
  }

  /** Collapses the selection to the given position. Negative offsets count from the node's end (-1 = at the very end). */
  static move(node: Node, offset: number = 0) {
    this.clearLayoutRanges()
    const length = node instanceof Text? node.length: node.childNodes.length
    offset = offset < 0 ? length + 1 + offset : offset
    const summary = this.summaryAtLeadingBoundary(node, offset)
    this.#selection.setPosition(summary ?? node, summary ? 0 : offset)
    window.focus()
  }

  /** The space before a disclosure's summary is an editing point in the
   * summary, never a structural insertion gap. */
  static summaryAtLeadingBoundary(node: Node, offset: number) {
    if(!isElement(node) || !node.matches("details:not([is])") || atomicEditingContainer(node)) return null
    const summary = node.querySelector(":scope > summary")
    return summary && offset <= Array.from(node.childNodes).indexOf(summary) ? summary : null
  }

  /** A required leading slotted field owns its boundary. Typing there edits
   * the field instead of manufacturing a second heading to satisfy the prefix. */
  static widgetFieldAtLeadingBoundary(node: Node, offset: number, schema?: Schema) {
    if(!isElement(node) || !schema || !isContentfulWidget(node, schema)) return null
    const field = node.firstElementChild
    if(!field?.getAttribute("slot") || !schema.findValidContentTypes(field).includes("#text")) return null
    const children = Array.from(node.childNodes), index = children.indexOf(field)
    if(offset > index || children.slice(0, index).some(child => child instanceof Text && child.data.trim())) return null
    const paragraph = schema.create(undefined, getInertDocument(node))
    return schema.isContentValid(node) && !schema.canInsert(node, paragraph, offset)
      && schema.canInsert(node, paragraph, index + 1) ? field : null
  }

  /** Resolve a structural boundary adjacent to an empty paragraph into it. */
  static emptyParagraphAtBoundary(node: Node, offset: number) {
    if(!isElement(node) || !getDocumentRoot().contains(node)) return null
    const atomic = atomicEditingContainer(node)
    if(atomic && !isEditorOwnedAttribute(atomic, "contenteditable")) return null
    const after = adjacentElement(node.childNodes, offset, "after")
    const before = adjacentElement(node.childNodes, offset, "before")
    return isEmptyParagraph(after) && !isOutOfFlow(after) ? after
      : isEmptyParagraph(before) && !isOutOfFlow(before) ? before : null
  }

  /** Moves the caret by the given granularity (character, word, line) and direction (forward, backward). */
  static moveBy(granularity: Granularity, direction: Direction = "forward") {
    this.modify("move", direction, granularity)
    window.focus()
  }

  /** The children of the range's start container relative to the range. Throws for detached start containers. */
  static getNodesInRange(range: Range): Node[] {
    let parent = range?.startContainer
    parent = parent instanceof Text? parent.parentElement!: parent
    if(!parent || !range) {
      throw TypeError("Invalid pos")
    }
    return Array.from(parent!.childNodes).filter(node => this.includesNode(node) && range.comparePoint(node, 0) === 0)
  }

  /** Formats the selection as "anchor@offset-focus@offset". */
  static toString() {
    return `${this.anchor?.nodeName.toLowerCase()}@${this.anchorOffset}` + (this.focus? `-${this.focus!.nodeName.toLowerCase()}@${this.focusOffset}`: "")
  }
}

/** Shorthand for the EditingSelection facade. */
export const $ = EditingSelection


/** The nearest structural editing element containing the node. Inline marks
 * and semantic section wrappers are transparent to ordinary selection. */
export function getContainer(node: Node) {
  let element = node?.nodeType === Node.TEXT_NODE? node.parentElement: node as Element
  while(element && (isMarkElement(element) || isSectionElement(element))
    && !boardLayoutRole(element) && slideLayoutRole(element) !== "slide" && !isOutOfFlow(element)) element = element.parentElement
  return element!
}

/** The child of `parent` at one boundary of a range that reaches into or
 * across it: the child holding or beside that boundary, else the outermost
 * child on that side. */
function rangeBoundaryChild(parent: Node, container: Node, offset: number, start: boolean): ChildNode | null {
  if(container === parent) return parent.childNodes.item(start ? offset : offset - 1)
  if(parent.contains(container)) {
    let child = container
    while(child.parentNode !== parent) child = child.parentNode!
    return child as ChildNode
  }
  return start ? parent.firstChild : parent.lastChild
}

/** The children of `parent` that `range` intersects, in order. They lie
 * between the range's boundaries, so only those are tested: testing every
 * child takes time proportional to the parent, which is the whole document
 * for a selection among BODY's children. */
export function childNodesInRange(parent: Node, range: Range): ChildNode[] {
  if(!range.intersectsNode(parent)) return []
  const first = rangeBoundaryChild(parent, range.startContainer, range.startOffset, true)
  const last = rangeBoundaryChild(parent, range.endContainer, range.endOffset, false)
  // Both boundaries at one position in `parent` have no child between them.
  if(!first || !last || first.previousSibling === last) return []
  const nodes: ChildNode[] = []
  for(let child: ChildNode | null = first; child; child = child.nextSibling) {
    if(range.intersectsNode(child)) nodes.push(child)
    if(child === last) break
  }
  return nodes
}

/** The nodes of the given types below `root` that `range` intersects, in
 * document order, except the ancestors of the range's start. The walk begins
 * at the range's start and ends at the first node past its end, instead of
 * testing every node of `root`. */
export function* nodesInRange(range: Range, root: Node, whatToShow: number): Generator<Node, void, undefined> {
  const walker = (root.ownerDocument ?? root as Document).createTreeWalker(root, whatToShow)
  const {startContainer, startOffset} = range
  if(startContainer !== root && !root.contains(startContainer)) {
    // A range that starts outside `root` can intersect any of its nodes.
    for(let node = walker.nextNode(); node; node = walker.nextNode()) if(range.intersectsNode(node)) yield node
    return
  }
  const data = startContainer.nodeType !== Node.ELEMENT_NODE && startContainer.nodeType !== Node.DOCUMENT_NODE
    && startContainer.nodeType !== Node.DOCUMENT_FRAGMENT_NODE
  if(data && startContainer === root) return
  const first = data ? startContainer : startContainer.childNodes.item(startOffset)
  if(first) {
    walker.currentNode = first
    if(whatToShow >>> (first.nodeType - 1) & 1) {
      if(!range.intersectsNode(first)) return
      yield first
    }
  }
  else {
    // The range starts behind the last child: continue after that subtree.
    let last: Node = startContainer
    while(last.lastChild) last = last.lastChild
    walker.currentNode = last
  }
  // Every node from here on begins at or after the range's start, so the
  // first one that does not intersect lies past the range's end.
  for(let node = walker.nextNode(); node; node = walker.nextNode()) {
    if(!range.intersectsNode(node)) return
    yield node
  }
}

/** Splits the children of the point's container into those before the point
 * and those at or after it, as `[left, right]`. */
export function getSidesOfPoint(point: Range) {
  const container = getContainer(point!.commonAncestorContainer)
  const nodes = Array.from(container.childNodes)
  const leftNodes = []
  const rightNodes = []
  for(const node of nodes) {
    if(isOutOfFlow(node) || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE) continue
    const isBefore = point?.comparePoint(node, 0) === -1
    if(isBefore) {
      leftNodes.push(node)
    }
    else {
      rightNodes.push(node)
    }
  }
  return [leftNodes, rightNodes]
}


/** The nearest block-level ancestor of the selection anchor, or null. */
export function getSelectionAnchorBlock(schema: Schema) {
  let node = $.anchor
  while(node && (!schema.isBlock(node) || isSectionElement(node))) {
    node = node.parentElement
  }
  return node
}

/** The nearest block-level ancestor of the selection focus, or null. */
export function getSelectionFocusBlock(schema: Schema) {
  let node = $.focus
  while(node && (!schema.isBlock(node) || isSectionElement(node))) {
    node = node.parentElement
  }
  return node
}

/** Index of the child preceding the range within the selection's container (-1 when the range starts at the container start). Note that the container is taken from the current selection's anchor, not from the range. */
export function getIndexBefore(range: Range): number {
  let parent = $.anchorContainer
  parent = parent instanceof Text? parent.parentElement!: parent
  if(range.startContainer === parent) return range.startOffset - 1
  const allChildNodes = Array.from(parent!.childNodes)
  return allChildNodes.findIndex(v => range.comparePoint(v, 0) === 0) - 1
}

/** Type guard for element nodes. */
export function isElement(node: unknown): node is Element {
  return Boolean(node && typeof node === "object" && (node as Node).nodeType === 1)
}


/** Type guard for comment nodes. */
export function isComment(node: unknown): node is Comment {
  return Boolean(node && typeof node === "object" && (node as Node).nodeType === 8)
}

/** Type guard for text nodes. */
export function isText(node: unknown): node is Text {
  return Boolean(node && typeof node === "object" && (node as Node).nodeType === 3)
}

/** Type guard for document nodes. */
export function isDocument(node?: unknown): node is Document {
  return Boolean(node && typeof node === "object" && (node as Node).nodeType === 9)
}

/** Whether the platform is macOS or iOS. */
export function isOnApple() {
  return navigator.platform.startsWith("Mac") || navigator.platform.startsWith("iPhone") || navigator.platform.startsWith("iPad")
}

/** Whether the platform's primary modifier key is pressed (meta on Apple platforms, ctrl elsewhere). */
export function modifierKeyDown(ev: KeyboardEvent | PointerEvent | MouseEvent) {
  return isOnApple()? ev.metaKey: ev.ctrlKey
}

const inertDocuments = new WeakMap<Document, Document>()

/** Scratch DOM has no browsing context or custom-element registry. Keep it
 * in this document until actual insertion, including its wrapper elements. */
export function getInertDocument(node: Node = document) {
  const owner = node.nodeType === Node.DOCUMENT_NODE ? node as Document : node.ownerDocument!
  if(!owner.defaultView) return owner
  let inert = inertDocuments.get(owner)
  if(!inert) {
    inert = owner.implementation.createHTMLDocument("")
    setEditorWidgetLookup(inert, element => editorWidgetLookup(owner)?.(element) ?? false)
    inertDocuments.set(owner, inert)
  }
  return inert
}

/** Creates an HTML or SVG script element that never executes. Native
 * parsers mark scripts as already started, which adoption and
 * cloning retain, so later `src` or text changes cannot run it either. */
export function createInertScript(document: Document, namespace: string | null = "http://www.w3.org/1999/xhtml", qualifiedName = "script") {
  if(qualifiedName.includes(":")) {
    // The HTML parser treats a prefix as part of the local name. The XML
    // parser preserves it and also marks scripts as already started.
    const source = new XMLSerializer().serializeToString(document.createElementNS(namespace, qualifiedName))
    const parsed = new DOMParser().parseFromString(source, "application/xhtml+xml")
    const script = parsed.documentElement
    if(script.localName !== "script" || script.namespaceURI !== namespace) throw new Error("Invalid script name")
    for(const attribute of Array.from(script.attributes)) script.removeAttributeNode(attribute)
    return document.adoptNode(script)
  }
  const template = getInertDocument(document).createElement("template")
  template.innerHTML = namespace === SVG_NAMESPACE ? "<svg><script></script></svg>" : "<script></script>"
  return document.adoptNode(template.content.querySelector("script")!)
}

/** Copies authored DOM without running custom-element constructors. Inserting
 * the result into the live document upgrades its widgets when needed. */
export function cloneInert<T extends Node>(node: T, deep=false): T {
  const clone = node.nodeType === Node.DOCUMENT_NODE
    ? node.cloneNode(deep) as T
    : getInertDocument(node).importNode(node, deep) as T
  copyEditorArtifactState(node, clone, deep)
  return clone
}

/** Compare a new layout with its initial DOM, excluding editor artifacts,
 * native placeholders and previews derived from the authored content. */
export function authoredLayoutSnapshot(source: Document, isWidget: (element: Element) => boolean,
  derivedAttributes: (tag: string) => readonly string[] | undefined) {
  const root = cloneInert(source.documentElement, true)
  clearEditorArtifacts(root, [], isWidget)
  for(const element of [root, ...root.querySelectorAll("*")]) {
    if(element.localName.includes("-")) {
      for(const name of derivedAttributes(element.localName) ?? []) element.removeAttribute(name)
    }
    const classes = authoredClassValue(element.getAttribute("class"))
    if(classes) element.setAttribute("class", classes)
    else element.removeAttribute("class")
    if(element.getAttribute("style") === "") element.removeAttribute("style")
    if(["p", "h1", "h2", "h3", "h4", "h5", "h6"].includes(element.localName)
      && Array.from(element.childNodes).every(node => node.nodeType === Node.TEXT_NODE && !node.textContent
        || node.nodeType === Node.ELEMENT_NODE && (node as Element).localName === "br" && !(node as Element).attributes.length)) element.replaceChildren()
  }
  const body = root.querySelector("body")
  const paragraph = body?.firstElementChild
  if(body && documentLayoutMode(body) === "canvas" && body.childNodes.length === 1
    && paragraph?.localName === "p" && !paragraph.childNodes.length
    && Array.from(paragraph.attributes).every(attribute => attribute.name === "style")) {
    // Canvas drops an empty paragraph when focus leaves it. Its placement
    // alone does not distinguish that placeholder from an empty canvas.
    const placeholder = paragraph.cloneNode(true) as HTMLElement
    clearInlinePlacement(placeholder)
    if(!placeholder.attributes.length) paragraph.remove()
  }
  return root.outerHTML
}

/** Maps a range into an inert copy for structural validation or serialization.
 * The copy is temporary; the live DOM remains the document state. */
export function cloneRangeIn<T extends Node>(root: T, range: Range) {
  const startPath = pathFromNode(root, range.startContainer)
  const endPath = pathFromNode(root, range.endContainer)
  if(!startPath || !endPath) return null
  const clonedRoot = cloneInert(root, true)
  const resolve = (path: number[]) => nodeAtPath(clonedRoot, path)
  const start = resolve(startPath)
  const end = resolve(endPath)
  if(!start || !end) return null
  const clonedRange = getInertDocument(clonedRoot).createRange()
  clonedRange.setStart(start, range.startOffset)
  clonedRange.setEnd(end, range.endOffset)
  return {root: clonedRoot, range: clonedRange}
}

/** Capture selected node identities before an asynchronous editing operation. */
export function captureRangeIdentity(range: Range) {
  const identity = new Set<Node>()
  const visit = (node: Node) => {
    try {
      if(!range.intersectsNode(node)) return
    }
    catch { return }
    identity.add(node)
    node.childNodes.forEach(visit)
  }
  // Each selected canvas item has its own range on the same host. Visit
  // those children directly instead of rescanning every sibling per item.
  const {startContainer, endContainer, startOffset, endOffset} = range
  if(startContainer === endContainer && isElement(startContainer)) {
    identity.add(startContainer)
    for(let i = startOffset; i < endOffset; i++) visit(startContainer.childNodes[i])
  }
  else visit(range.commonAncestorContainer)
  return identity
}

/** Range.cloneContents() in the live document initializes selected widgets.
 * Clone the range in inert DOM instead, preserving native partial-node rules. */
export function cloneRangeContents(range: Range) {
  if(range.collapsed) return getInertDocument(range.startContainer).createDocumentFragment()
  // Operations beside an element select whole children by offset. Copy them
  // directly so reading one paragraph never clones its document-sized parent.
  if(range.startContainer === range.endContainer && range.startContainer instanceof Element) {
    const fragment = getInertDocument(range.startContainer).createDocumentFragment()
    let node: ChildNode | null = range.startContainer.childNodes[range.startOffset]
    for(let i = range.startOffset; node && i < range.endOffset; i++, node = node.nextSibling) fragment.append(cloneInert(node, true))
    return fragment
  }
  return cloneRangeIn(range.commonAncestorContainer, range)!.range.cloneContents()
}

export {nodeAtPath, pathFromNode}

/** Bookmarks a boundary by the neighboring nodes so it can follow them through a DOM edit. */
export function captureNeighborBoundary(node: Node | null, offset: number, {
  contains = (candidate: Node) => candidate.isConnected,
  excluding,
}: {contains?: (node: Node) => boolean, excluding?: ReadonlySet<Node>} = {}) {
  if(!node || !contains(node)) return () => null
  let after: ChildNode | null = node.childNodes.item(offset)
  let before: ChildNode | null = node.childNodes.item(offset - 1)
  while(after && excluding?.has(after)) after = after.nextSibling
  while(before && excluding?.has(before)) before = before.previousSibling
  return (): [Node, number] | null => {
    if(after?.parentNode && contains(after)) return [after.parentNode, Array.from(after.parentNode.childNodes).indexOf(after)]
    if(before?.parentNode && contains(before)) return [before.parentNode, Array.from(before.parentNode.childNodes).indexOf(before) + 1]
    if(!contains(node)) return null
    return [node, Math.min(offset, node instanceof CharacterData ? node.length : node.childNodes.length)]
  }
}

/** Returns the plain-text offset of a DOM point within root, or null if stale. */
export function textOffsetIn(root: Element, node: Node, offset: number): number | null {
  if(!root.contains(node)) return null
  try {
    const range = root.ownerDocument.createRange()
    range.selectNodeContents(root)
    range.setEnd(node, offset)
    return range.toString().length
  }
  catch {
    return null
  }
}

/** Resolves a plain-text offset within root, falling back to its final text point.
 * Forward affinity uses the next text node at a boundary, skipping intervening
 * non-text content such as a line break before a selected line. */
export function textPointAtOffset(root: Element, offset: number, fallback?: [Node, number], affinity: "backward" | "forward" = "backward"): [Node, number] {
  let remaining = offset
  let lastText: Text | null = null
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  while(walker.nextNode()) {
    const text = walker.currentNode as Text
    lastText = text
    if(remaining < text.length || remaining === text.length && affinity === "backward") return [text, remaining]
    remaining -= text.length
  }
  return fallback ?? (lastText ? [lastText, lastText.length] : [root, 0])
}

/** Clones a node without copying transient editor marker classes. */
export function cloneWithoutEditorMarkers<T extends Node>(node: T, deep=false, {inert = false} = {}) {
  const clone = inert ? cloneInert(node, deep) : copyEditorArtifactState(node, node.cloneNode(deep), deep)
  return clearEditorMarkerClasses(clone, editorWidgetLookup(node)) as T
}

/** Removes inline size and placement overrides, letting authored CSS take over. */
export function clearInlinePlacement(element: Element) {
  element.classList.remove("ww-float-left", "ww-float-right", "ww-float-none")
  if(!element.classList.length) element.removeAttribute("class")
  const style = (element as Element & {style?: CSSStyleDeclaration}).style
  if(!style) return
  for(const property of [
    "position", "top", "right", "bottom", "left", "inset",
    "inset-block", "inset-block-start", "inset-block-end",
    "inset-inline", "inset-inline-start", "inset-inline-end",
    "width", "min-width", "max-width", "height", "min-height", "max-height",
    "inline-size", "min-inline-size", "max-inline-size", "block-size", "min-block-size", "max-block-size",
    "aspect-ratio", "float", "--ww-float-size", "--ww-float-outset", "--ww-float-spacing", "z-index", "transform", "translate", "rotate", "scale",
  ]) style.removeProperty(property)
  if(!style.length) element.removeAttribute("style")
}

/** Round a given value to the device pixel ratio. */
export function roundByDPR(value: number) {
  const dpr = window.devicePixelRatio || 1
  return Math.round(value * dpr) / dpr
}

/** Rounds the value to the nearest multiple of `to`. */
export function roundTo(value: number, to: number) {
  return Math.round(value / to) * to
}

/** The point halfway between two points, as [x, y]. */
export function midpoint(x1: number, y1: number, x2: number, y2: number) {
  return [(x1 + x2) / 2, (y1 + y2) / 2]
}

/** The closest ancestor-or-self of `el` matching the filter, or undefined. */
export function findClosest(el: HTMLElement, filter: (node: HTMLElement) => boolean) {
  let n: HTMLElement | null = el; do {
    if(filter(n)) { return n }
  } while (n = n.parentElement)
}


const transformOrFilterKey = ["filter", "backdrop-filter", "transform", "perspective", "rotate", "scale", "translate"] as const

/** Whether the element establishes a containing block for absolutely or fixedly positioned descendants (transform/filter, contain, container-type, will-change or content-visibility, per CSS rules). */
function elEstablishesAbsoluteOrFixedContainingBlock(el: HTMLElement) {
  const style = getComputedStyle(el)
  const hasTransformOrFilter = transformOrFilterKey.some(k => !["none", ""].includes(style.getPropertyValue(k)))
  const hasContain = ["layout", "paint", "strict", "content"].includes(style.contain)
  const hasContainerType = ["size", "inline-size"].includes(style.containerType)
  const hasWillChange = style.willChange.split(",").some(v => transformOrFilterKey.includes(v.trim() as any))
  const hasContentVisibilityAuto = style.contentVisibility === "auto"
  return hasTransformOrFilter || hasContain || hasContainerType || hasWillChange || hasContentVisibilityAuto
}

const formattingContextDisplayValues = ["block", "list-item", "table", "flex", "grid",  "inline-block", "inline-table", "inline-flex", "inline-grid"] as const

/** Whether the element's display value establishes a formatting context (block, flex, grid, table, list-item and their inline variants). */
function elEstablishesFormattingContext(el: HTMLElement) {
  const style = getComputedStyle(el)
  return formattingContextDisplayValues.some(v => style.display.trim().split(/\s+/).includes(v))
}

/** Follow slot projection into the rendered parent chain. A contents slot
 * contributes no box, but its shadow parent still participates in layout. */
export function renderedParentElement(element: Element): Element | null {
  if(element.assignedSlot) return getComputedStyle(element.assignedSlot).display === "contents"
    ? renderedParentElement(element.assignedSlot) : element.assignedSlot
  if(element.parentElement) return element.parentElement
  const root = element.getRootNode()
  return root instanceof ShadowRoot ? root.host : null
}

/** Box-generating nodes in the flattened tree. A contents host has no box of
 * its own; inspect its rendering without changing its authored structure. */
export function renderedBoxNodes(element: Element): Node[] {
  const display = getComputedStyle(element).display
  if(display === "none") return []
  if(display !== "contents") return [element]
  const children = element instanceof HTMLSlotElement ? element.assignedNodes() : []
  return Array.from(children.length ? children : (element.shadowRoot ?? element).childNodes).flatMap(node =>
    node instanceof Element ? renderedBoxNodes(node) : node instanceof Text ? [node] : [])
}

/** Viewport bounds of a contents element, including shadow and slotted boxes. */
export function renderedClientRect(element: Element): DOMRect {
  if(getComputedStyle(element).display !== "contents") return element.getBoundingClientRect()
  const boxes = renderedBoxNodes(element).flatMap(node => {
    if(node instanceof Element) return [node.getBoundingClientRect()]
    const range = element.ownerDocument.createRange()
    range.selectNodeContents(node)
    return Array.from(range.getClientRects())
  }).filter(box => box.width > 0 && box.height > 0)
  if(!boxes.length) return new DOMRect()
  const left = Math.min(...boxes.map(box => box.left)), top = Math.min(...boxes.map(box => box.top))
  return new DOMRect(left, top, Math.max(...boxes.map(box => box.right)) - left, Math.max(...boxes.map(box => box.bottom)) - top)
}

/** The element's containing block for the given position mode, per CSS: the nearest formatting context for static/relative/sticky, the nearest positioned (or transform-like) ancestor for absolute, the nearest transform-like ancestor for fixed — falling back to `window`. Throws for invalid modes. */
export function findContainingBlock(el: HTMLElement, position: "static" | "relative" | "absolute" | "fixed" | "sticky" = "static"): HTMLElement | Window {
  if(!["static", "relative", "sticky", "absolute", "fixed"].includes(position)) throw TypeError(`Invalid mode '${position}'`)
  for(let node = renderedParentElement(el); node; node = renderedParentElement(node)) {
    if(!(node instanceof HTMLElement)) continue
    if(["static", "relative", "sticky"].includes(position)) {
      if(elEstablishesFormattingContext(node)) return node
    }
    else if(elEstablishesAbsoluteOrFixedContainingBlock(node)
      || position === "absolute" && ["relative", "absolute", "fixed", "sticky"].includes(getComputedStyle(node).position)) return node
  }
  return window
}

/** The closest ancestor-or-self with scrollable overflow (hidden, scroll, auto or overlay), or undefined. */
export function findScrollingAncestor(el: HTMLElement) {
  return findClosest(el, node => {
    const style = getComputedStyle(node)
    return ["hidden", "scroll", "auto", "overlay"].some(v => style.overflow.trim().split(/\s+/).includes(v))
  })
}

/** Compares the paint order of two elements (negative when `a` paints below `b`): by the z-index of their nearest stacking contexts, falling back to DOM order. Throws when comparing a node with itself. */
export function compareStackingOrder(a: HTMLElement, b: HTMLElement) {
	if (a === b) throw new Error('Cannot compare node with itself');

	const ancestors = {
		a: getAncestors(a),
		b: getAncestors(b),
	};

	let common_ancestor: HTMLElement;

	while (ancestors.a.at(-1) === ancestors.b.at(-1)) { // @ts-ignore
		a = ancestors.a.pop(); // @ts-ignore
		b = ancestors.b.pop();
		common_ancestor = a;
	}

	const z_indexes = {
		a: getZIndex(findStackingContext(ancestors.a)!),
		b: getZIndex(findStackingContext(ancestors.b)!),
	};

	if (z_indexes.a === z_indexes.b) {
		const children = common_ancestor!.childNodes;

		const furthest_ancestors = {
			a: ancestors.a.at(-1),
			b: ancestors.b.at(-1),
		};

		let i = children.length;
		while (i--) {
			const child = children[i];
			if (child === furthest_ancestors.a) return 1;
			if (child === furthest_ancestors.b) return -1;
		}
	}

	return Math.sign(z_indexes.a - z_indexes.b);
}

/** The outermost node in the (innermost-first) list that creates a stacking context, or null. */
function findStackingContext(nodes: HTMLElement[]) {
	let i = nodes.length;

	while (i--) {
		if (createsStackingContext(nodes[i])) return nodes[i];
	}

	return null;
}

/** The node's numeric z-index (0 when unset, auto or no node is given). */
function getZIndex(node: HTMLElement) {
	return (node && Number(getComputedStyle(node).zIndex)) || 0;
}

/** The node and its ancestors, innermost first, crossing shadow roots. */
function getAncestors(node: HTMLElement) {
	const ancestors = [];

	while (node) {
		ancestors.push(node);
		node = getParent(node);
	}

	return ancestors;
}

/** The parent node, crossing shadow boundaries via the host. */
function getParent(node: HTMLElement) { // @ts-ignore
	return node.parentNode?.host || node.parentNode;
}

/** The node's descendants matching the selector, sorted by paint order (lowest first). */
export function getDescendantsInStackingOrder(node: HTMLElement, selector="*") {
  const root = node !== document.documentElement? node: document.body
  const descendants = Array.from(root.querySelectorAll(selector)) as HTMLElement[]
  return descendants.sort(compareStackingOrder)
}

/** The mounted widget host that currently owns focus in its shadow tree. */
export function focusedWidgetHost() {
  const activeElement = document.activeElement
  return activeElement instanceof HTMLElement
    && activeElement !== document.body
    && document.body.contains(activeElement)
    && activeElement.namespaceURI === "http://www.w3.org/1999/xhtml"
    && (activeElement.localName.includes("-") || activeElement.hasAttribute("is"))
    ? activeElement
    : null
}

/** A private control can retain native input without capture-selecting its widget.
 * Walk composed event or focus ancestry so nested open controls inherit the opt-out. */
export function widgetCaptureSelectionDisabled(widget: Element, event?: Event) {
  const disabled = (node: EventTarget) => node instanceof Element && node.getRootNode() instanceof ShadowRoot
    && node.getAttribute("data-ww-capture-selection") === "false"
  if(event && event.type !== "selectionchange") {
    for(const node of event.composedPath()) {
      if(node === widget) break
      if(disabled(node)) return true
    }
    return false
  }
  let focused = widget.shadowRoot?.activeElement
  while(focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement
  for(let node: Node | null = focused ?? null; node && node !== widget;
    node = node instanceof Element ? node.assignedSlot ?? node.parentNode : node instanceof ShadowRoot ? node.host : node.parentNode) {
    if(disabled(node)) return true
  }
  return false
}

/** The editable widget host whose surface or shadow tree originated an
 * event. Composed events are retargeted to the host by the time they reach
 * document listeners, so inspect the full path instead. Hosts in the body's
 * own shadow tree belong to the editor appendix and are intentionally
 * excluded. */
function widgetHostForEventPath(event: Event) {
  const origin = event.composedPath()[0] as Node | undefined
  if(typeof origin?.getRootNode !== "function") return null
  let root = origin.getRootNode()
  while(root.nodeType === Node.DOCUMENT_FRAGMENT_NODE && "host" in root) {
    const host = (root as ShadowRoot).host
    const body = host.ownerDocument.body
    if(host !== body && body.contains(host)) return host
    root = host.getRootNode()
  }
  // Closed shadow roots expose only their host as the origin.
  if(isElement(origin) && origin !== origin.ownerDocument.body && origin.ownerDocument.body.contains(origin)
    && origin.namespaceURI === "http://www.w3.org/1999/xhtml"
    && (origin.localName.includes("-") || origin.hasAttribute("is"))) return origin
  return null
}

/** Authored content projected into a shadow surface's immediate slots. Only
 * the slot and its container expose padding; nested controls stay private. */
export function widgetSlotContentFromCoords(x: number, y: number, target: EventTarget | null | undefined, schema?: Schema) {
  if(!(target instanceof Element) || !(target.getRootNode() instanceof ShadowRoot)
    || (target.getRootNode() as ShadowRoot).host === document.body) return undefined
  let owner = (target.getRootNode() as ShadowRoot).host
  while(!document.body.contains(owner) && owner.getRootNode() instanceof ShadowRoot) owner = (owner.getRootNode() as ShadowRoot).host
  if(!isContentfulWidget(owner, schema)) return undefined
  const slots = target instanceof HTMLSlotElement ? [target]
    : Array.from(target.children).filter((child): child is HTMLSlotElement => child instanceof HTMLSlotElement)
  return slots.flatMap(slot => slot.assignedElements({flatten: true}))
    .filter(element => document.body.contains(element) && !isOutOfFlow(element) && !isWidgetDataContainer(element))
    .map(element => ({element, rect: renderedClientRect(element)}))
    .filter(({rect}) => rect.height > 0 && x >= rect.left && x <= rect.right)
    .sort((a, b) => Math.max(a.rect.top - y, 0, y - a.rect.bottom) - Math.max(b.rect.top - y, 0, y - b.rect.bottom))[0]
    ?? widgetTextSurface(x, y, target, owner, slots)
}

/** Inline or text-only contentful widgets (such as `content: "text*"`) project bare Text nodes into
 * their slot instead of child elements. The surface around that text belongs to the authored text:
 * the widget is the content, and the pointer is inside the box that holds it. Indentation-only
 * whitespace between blocks does not count as text. */
function widgetTextSurface(x: number, y: number, target: Element, owner: Element, slots: HTMLSlotElement[]) {
  const hasText = slots.some(slot => slot.assignedNodes({flatten: true})
    .some(node => node instanceof Text && document.body.contains(node) && node.data.replace(/[ \t\r\n]+/g, "").length > 0))
  if(!hasText) return undefined
  const rect = target.getBoundingClientRect()
  if(rect.height <= 0 || rect.width <= 0 || x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return undefined
  return {element: owner, rect, textSurface: true as const}
}

/** The editable widget host whose surface or shadow tree originated an interaction. */
export function widgetHostForShadowInteraction(event: Event, schema?: Schema) {
  if(event.type === "scroll") return null
  // Text controls report their internal caret changes as document-level
  // selectionchange events, so the composed path cannot identify the shadow
  // origin. While focus is inside a widget, document.activeElement is its host
  // (also for closed roots), which preserves that boundary information.
  if(event.type === "selectionchange") {
    const widget = focusedWidgetHost()
    const selection = document.getSelection()
    if(widget && isContentfulWidget(widget, schema) && selection?.anchorNode && selection.focusNode
      && widget.contains(selection.anchorNode) && widget.contains(selection.focusNode)) return null
    return widget
  }
  const widget = widgetHostForEventPath(event)
  const origin = event.composedPath()[0]
  // Empty space on the active surface belongs to the editor. Keep drags
  // originating on the widget's private controls inside the widget.
  if(widget && origin === widget && ["dragover", "drop", "wheel", "touchstart", "touchmove", "touchend", "touchcancel"].includes(event.type)
    && (widget === getWidgetSurface(widget) || schema?.get(widget)?.structuralEditing || isBoardRoot(widget))) return null
  if(widget && origin instanceof Node && origin.getRootNode() instanceof ShadowRoot && event instanceof MouseEvent
    && ["pointerdown", "pointermove", "pointerup", "mousedown", "mouseup", "click", "dblclick"].includes(event.type)
    && (EditingSelection.widgetGapFromCoords(event.clientX, event.clientY, origin, schema)
      || widgetSlotContentFromCoords(event.clientX, event.clientY, origin, schema))) return null
  // Background clicks on an embedded structure capture its host. The
  // projected content keeps its authored selection and editing behavior.
  if(widget && origin === widget && (schema?.get(widget)?.structuralEditing || isBoardRoot(widget)) && widget !== getDocumentRoot()
    && ["pointerdown", "pointerup", "mousedown", "mouseup", "click"].includes(event.type)) return widget
  // Open shadow trees expose their private origins in composedPath(). A
  // pointer originating on the contentful host itself is authored padding,
  // including the whitespace used to address gaps around slotted children.
  if(widget?.shadowRoot && event.composedPath()[0] === widget && isContentfulWidget(widget, schema)
    && ["pointerdown", "pointermove", "pointerup", "mousedown", "mouseup", "click", "dblclick"].includes(event.type)) return null
  // Browsers target editing events at the contenteditable host, even when
  // its caret is in slotted light DOM. Private shadow controls still own
  // their events; a host target alone does not imply a shadow interaction.
  if(widget && event.composedPath()[0] === widget && isContentfulWidget(widget, schema)
    && ["keydown", "keyup", "beforeinput", "input", "compositionstart", "compositionend", "paste", "copy", "cut"].includes(event.type)
    && !widget.shadowRoot?.activeElement) {
    const selection = document.getSelection()
    if(selection?.anchorNode && selection.focusNode
      && widget.contains(selection.anchorNode) && widget.contains(selection.focusNode)) return null
  }
  return widget
}

/** The mounted widget whose own surface or shadow tree originated a scroll. */
export function widgetHostForScrollEvent(event: Event, schema?: Schema) {
  return event.type === "scroll" ? widgetHostForEventPath(event) : null
}

/** Whether a non-scroll interaction originated in a mounted widget's shadow
 * tree. Event types listed in the widget's `propagateEvents` editing config
 * are left to the editor. */
export function isWidgetShadowInteraction(event: Event, schema?: Schema) {
  const widget = widgetHostForShadowInteraction(event, schema)
  if(!widget) return false
  return !schema?.get(widget)?.propagateEvents?.includes(event.type)
}

/** Text fields and explicitly editable UI content keep native editing menus. */
export function isTextFieldInteraction(event: Event, editingRoot?: Element) {
  const path = event.composedPath()
  if(path.some(target => isElement(target) && target.matches("input, textarea"))) return true
  const origin = path[0]
  const originNode = origin && typeof origin === "object" && "nodeType" in origin ? origin as Node : null
  let element = isElement(originNode) ? originNode : originNode?.parentElement ?? null
  while(element && element !== editingRoot) {
    const value = element.getAttribute("contenteditable")?.toLowerCase()
    if(value === "false") return false
    if(value === "" || value === "true" || value === "plaintext-only") return true
    element = element.parentElement
  }
  return false
}

/** Whether an interaction originated in the editor-owned shadow appendix.
 * Composed events are retargeted to BODY at document listeners, so inspect
 * their original node. Selectionchange and explicit selection refreshes have
 * no useful path; the appendix's focused element preserves the boundary. */
export function isAppendixInteraction(event?: Event) {
  const appendix = document.body.shadowRoot
  if(!appendix) return false
  let origin: EventTarget | null | undefined
  try {
    origin = !event || event.type === "selectionchange"
      ? appendix.activeElement
      : event.composedPath()[0]
  }
  catch {
    // Synthetic DOMs may not be able to resolve ShadowRoot.activeElement
    // while another shadow tree is being disconnected.
    return false
  }
  if(!(origin instanceof Node)) return false
  let root = origin.getRootNode()
  while(root instanceof ShadowRoot) {
    if(root === appendix) return true
    root = root.host.getRootNode()
  }
  return false
}

/** The authored native form control that owns an event. LABEL events resolve
 * to their associated control so clicking a label enters the same capture as
 * clicking the control itself. Selectionchange has no useful event target,
 * so use the focused control in that case. */
export function formControlForInteraction(event: Event) {
  const origin = event.type === "selectionchange"
    ? document.activeElement
    : event.composedPath()[0]
  if(!(origin instanceof Element)) return null
  const interaction = origin.closest(formInteractionSelector)
  if(!interaction || !document.body.contains(interaction)) return null
  if(interaction instanceof HTMLLabelElement) {
    return interaction.control && document.body.contains(interaction.control)
      ? interaction.control
      : null
  }
  if(popupElementRole(interaction) === "toggle") return null
  return interaction.matches(formControlSelector)
    ? interaction as HTMLButtonElement | HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    : null
}

/** Whether an event belongs to a native authored form-control interaction. */
export function isFormControlInteraction(event: Event) {
  return formControlForInteraction(event) !== null
}

/** Whether the element creates a stacking context, per CSS rules (root element, positioned with z-index, fixed/sticky, transforms/filters, opacity < 1, isolation, top layer, will-change, contain, ...). */
export function createsStackingContext(node: HTMLElement) {
  const style = getComputedStyle(node)
  const display = parseDisplayStyle(style.display)
  const [,inside] = display
  const isDocumentElement = node === document.documentElement
  const isZPositioned = (style.position === "relative" || style.position === "absolute") && !["", "auto"].includes(style.zIndex)
  const isFixedOrSticky = style.position === "fixed" || style.position === "sticky"
  const isContainer = style.containerType === "size" || style.containerType === "inline-size"
  const isFlexWithZ = Array.isArray(display) && inside === "flex" && style.zIndex !== "auto"
  const isGridWithZ = Array.isArray(display) && inside === "grid" && style.zIndex !== "auto"
  const isTransformedOrClipped = ["transform", "scale", "rotate", "translate", "filter", "backdropFilter", "perspective", "clipPath", "mask", "maskImage", "maskBorder"].some(k => (style.getPropertyValue(k) !== "none") && (style.getPropertyValue(k) !== ""))
  const isTransparent = parseInt(style.opacity || "1") < 1
  const isMixBlended = !["normal", ""].includes(style.mixBlendMode)
  const isIsolated = style.isolation === "isolate"
  const isWillChangeStacking = style.willChange.split(",").some(v => ["zIndex", "position", "containerType", "display", "transform", "scale", "rotate", "translate", "filter", "backdropFilter", "perspective", "clipPath", "mask", "maskImage", "maskBorder", "contain", "isolation", "animationFillMode", "opacity"].includes(v.trim()))
  const isContainStacking = style.contain.trim().split(/\s+/).some(v => ["layout", "paint", "strict", "content"].includes(v))
  const isInTopLayer = node.matches(":fullscreen") || node.matches(":popover-open") || node.tagName === "DIALOG" && node.matches(":open")
  const isAnimationStacking = style.animationName !== "none" && style.animationFillMode === "forwards"
  return isDocumentElement || isZPositioned || isFixedOrSticky || isContainer || isFlexWithZ || isGridWithZ || isTransformedOrClipped || isTransparent || isMixBlended || isIsolated || isWillChangeStacking || isContainStacking || isInTopLayer || isAnimationStacking
}


/** The nearest ancestor creating a stacking context (at least <html>). */
export function findStackingContainer(el: HTMLElement) {
  return findClosest(el.parentElement!, createsStackingContext)!
}

type DisplayOutside = "inline" | "block"
type DisplayInside = "flow" | "flow-root" | "table" | "flex" | "grid" | "ruby" | "math"
type DisplayInternal = "table-row-group" | "table-header-group" | "table-footer-group" | "table-row" | "table-cell" | "table-column-group" | "table-column" | "table-caption" | "ruby-base" | "ruby-text" | "ruby-base-container" | "ruby-text-container"
type DisplayBox = "none" | "contents"

const displayOutsideValues = ["inline", "block"]
const displayInsideValues = ["flow", "flow-root", "table", "flex", "grid", "ruby", "math"]
const displayInternalValues = ["table-row-group", "table-header-group", "table-footer-group", "table-row", "table-cell", "table-column-group", "table-column", "table-caption", "ruby-base", "ruby-text", "ruby-base-container", "ruby-text-container"]

type DisplayTuple<
  Outside extends DisplayOutside = DisplayOutside,
  Inside extends DisplayInside = DisplayInside
> = [Outside, Inside] | [Outside, Inside, "list-item"]

/** Parses a CSS display value into an [outside, inside(, "list-item")] tuple, a box keyword ("none"/"contents") or an internal display value. */
function parseDisplayStyle(display: string): DisplayTuple | DisplayBox | DisplayInternal {
  const keywords = display.split(/\s/)
  if(["none", "contents"].includes(display) && keywords.length === 1) {
    return display as "none" | "contents"
  }
  else if(display.startsWith("inline-") && keywords.length === 1) {
    return display.split("-") as ["inline", DisplayInside]
  }
  else if(keywords.length === 1 && displayInternalValues.includes(display)) {
    return display as DisplayInternal
  }
  else if(keywords.includes("list-item")) {
    const outside = keywords.find(kw => displayOutsideValues.includes(kw)) ?? "block"
    const inside = keywords.find(kw => ["flow", "flow-root"].includes(kw)) ?? "flow"
    if(inside !== "flow" && inside !== "flow-root") {
      throw Error(`Invalid display value: Expected 'flow' or 'flow-root' with 'list-item', found ${inside}`)
    }
    return [outside as DisplayOutside, inside, "list-item"]
  }
  else if(keywords.length === 1 || keywords.length === 2) {
    const outside = keywords.find(kw => displayOutsideValues.includes(kw)) ?? "block"
    const inside = keywords.find(kw => displayInsideValues.includes(kw)) ?? "flow"
    return [outside, inside].filter(kw => kw) as DisplayTuple
  }
  else {
    throw Error("Invalid display value")
  }
}

/** Whether a collapsed native caret is at the edge of a flow container. */
export function isCaretAtBoundary(element: Element, boundary: "start" | "end") {
  const selection = document.getSelection()
  return Boolean(selection?.isCollapsed && selection.anchorNode
    && isPointAtBoundary(element, selection.anchorNode, selection.anchorOffset, boundary))
}

/** Whether a DOM point is at a flow edge, including inside nested inline elements. */
export function isPointAtBoundary(element: Element, node: Node, offset: number, boundary: "start" | "end") {
  if(!element.contains(node)) return false
  const atStart = boundary === "start"
  const hasContent = (sibling: Node) => isText(sibling) ? sibling.length > 0 : isElement(sibling) && !isOutOfFlow(sibling)
  while(true) {
    if(isText(node)) {
      if(offset !== (atStart ? 0 : node.length)) return false
    }
    else {
      const children = Array.from(node.childNodes)
      if((atStart ? children.slice(0, offset) : children.slice(offset)).some(hasContent)) return false
    }
    if(node === element) return true
    const parent: Node = node.parentNode!
    const index = Array.from(parent.childNodes).indexOf(node as ChildNode)
    node = parent
    offset = atStart ? index : index + 1
  }
}
