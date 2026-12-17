import {clipboardTransferContent, createClipboardItem, plainTextClipboardFragment, readClipboardContent, writeClipboardTransfer} from "../clipboard"
import {constrainEditableSlotSelection, editableSlotAt, editableSlotRun, inheritEditableSlot, type EditableSlot} from "../editable-slots"
import {remapPastedAuthoredIds} from "../authored-identities"
import {hasDistributionInstructions, isDistributionPI, ownsDistributionInstruction} from "../distribution-dom"
import {batchPresentationStates, clearPresentationState, hasPresentationState, setPresentationState} from "../presentation-state.js"
import {createRelativePositionFromJSON, relativePositionToJSON} from "yjs"
import {documentThemeProperties, documentTypographyCSS, documentTypographyProperties, originalTypographyCSS} from "../document-theme-options"
import {boxStylePresetPadding, themeAccentProperties} from "../css-color"
import {isTokenDimension, tokenize} from "@csstools/css-tokenizer"
import {applyInlineStyleEntries, applyRawStyleEntries, authoredStyleDeclarations, type ValidatedStyleEntry} from "../inline-style-declarations"
import {centerFreeLayoutItems, freeLayoutItemGap, isFreeLayoutItem, placeFreeLayoutItem} from "../free-layout-placement"
import {mediaElementSelector, isMediaType, isWebMediaType, isWebsiteType, mediaDefaultHTML} from "../media"
import {MATH_NAMESPACE} from "../math"
import {attributionAttributes, attributionSelector} from "../attribution.js"
import {captionedFigureContent} from "../figure-layout.js"
import {SVG_NAMESPACE, graphicShapeDragType, readGraphicShapeDrag, isGraphicShapeType, graphicContainerForNode} from "../graphic"
import {boardLayoutRole, documentLayoutMode, isBoardCard, isDocumentFlowChild, layoutContainerOf, preservesLayoutClasses, slideLayoutRole} from "../document-layout"
import { DocumentListenerMap, EditorFeature } from "."
import { $, caretRect, fixedClientX, renderedClientRect, widgetHostForShadowInteraction, authoredClassValue, figureSelectionTarget, isCaretAtBoundary, isAppendixInteraction, isWidgetShadowInteraction, isFormControlInteraction, isAtomicEditingElement, atomicEditingContainer, isOutOfFlow, flowSibling, clearEditorMarkerClasses, pathFromNode, nodeAtPath, cloneRangeContents, cloneRangeIn, cloneWithoutEditorMarkers, captureRangeIdentity, getInertDocument, focusedWidgetHost, modifierKeyDown, getContainer, getIndexBefore, getSelectionAnchorBlock, getSelectionFocusBlock, getSidesOfPoint, isContentfulWidget, isElement, isOnApple, textOffsetIn, textPointAtOffset } from "../utility"
import {areEquivalentMarkElements, isMarkElement, isStyleMarkSpan} from "../marks"
import {editingFlowRoot, isEmptyParagraph, isParagraphContent, isPointAtBoundary, plainTextFromDOM} from "../utility"
import {childNodesInRange, createAnchorPositioner, cssZoomFactor} from "../utility"
import {
  isBlockFormatTag,
  type BlockFormatTag,
  type ElementStyleDeclaration,
  type ElementStyleMutation,
  type ElementStyleState,
  type SelectedElementTypeState,
  type ElementSelectionType,
  type FigureSelectionState,
  type HeadingGroupSelectionState,
  type PackageInsertionSelection,
  type RibbonDropPosition,
} from "../editor-bridge"
import {alignmentFromStyles, authoredFloatSelector, floatSideFromStyles, type FloatSide, paragraphStylePropertyNameSet, specializedElementStyle} from "../element-styles"
import {isSectionElement, isSectionName} from "../sections"
import {getDocumentRoot, isDocumentRoot, isViewportDocument, viewportStyleDisabled} from "../document-template"
import {authoredDetailsOpen, isAuthoredMutation, isHTMLDetailsElement} from "../editor-artifacts"
import {imageMapPopupImage, imageMapPopups, popupContentAncestor, popupContentForToggle, popupDisplayToggle, popupElementRole} from "../element-names"
import {elementDragType, nodeDragType, insertionMenuItems, ribbonInsertionDragType, ribbonInsertionAction, ribbonElementInsertionAction, emptyElementHTML} from "../insertion"
import {buildTableMap, cellForNode, createTable, tableForNode} from "../table"
import type {Schema} from "../schema"
import {
  elementAttributeState,
  elementAttributeTargetId,
  elementAttributeEditability,
  isUnsafeElementAttributeValue,
  sanitizeAuthoredClass,
  setElementAttributeValue,
} from "../element-attributes"

/** Unit by which a collapsed selection is extended before deleting. */
type Granularity = "character" | "word" | "line" | "lineboundary" | "paragraphboundary" | "block"
type DropPoint = ReturnType<typeof $.pointFromCoords>
type BoardDropTarget = {hit: Element, card: HTMLElement}

type FloatDropZone = {container: Element, parent: Element, side: "left" | "right", center: number, rect: DOMRect, column?: {left: number, right: number}, allowed?: boolean, order: number}
type FloatDropTargets = {source: Element, key: Element | string, zones: FloatDropZone[], scrollX: number, scrollY: number, currentScrollX: number, currentScrollY: number,
  flowColumn?: {left: number, right: number},
  emptyFlow?: {parent: Element, reference: Element, sourceRect: DOMRect, rect: DOMRect, scrollRange: readonly [number, number]},
  flowEdges: {element: Element, parent: Element, rect: DOMRect, before: boolean, y: number}[],
  /** The zones ordered by top, and their greatest height; absent when a rectangle is not finite. */
  byTop?: FloatDropZone[], reach: number}

type FloatPreviewMeasurements = {
  geometry: Map<Element, Partial<Record<"left" | "right", {rect: DOMRect, clears: boolean, physicalSide: "left" | "right", column?: {left: number, right: number}}>>>
  clearance: Map<Element, Map<Element, {left: number, right: number}>>
  sourceFlow?: {bottom: number, height: number} | null
  sourceFollowing?: {parent: Element, following: Set<Element>}
  /** Set (initially to null) by a caller that measures many parents with one
   * overlay: lengths that do not depend on the parent are resolved once, and
   * one probe is restyled for each parent. Every element inserted into the
   * appendix makes the style engine repeat BODY's :has() tests over the whole
   * document, so a probe per parent costs time proportional to both. */
  probe?: HTMLElement | null
  lengths?: Map<string, number>
  widths?: Map<string, number>
  floats?: {elements: HTMLElement[], sides: FloatSide[]}
}

const borderSides = ["top", "right", "bottom", "left"] as const
const borderParts = ["width", "style", "color"] as const
const cellBorderProperty = /^border(?:-(top|right|bottom|left))?(?:-(width|style|color))?$/

function isBoardHeadingContent(node: Node): boolean {
  if(node.nodeType === Node.TEXT_NODE || node.nodeType === Node.COMMENT_NODE) return true
  if(node.nodeType === Node.DOCUMENT_FRAGMENT_NODE) return Array.from(node.childNodes).every(isBoardHeadingContent)
  return isElement(node) && node.namespaceURI === "http://www.w3.org/1999/xhtml"
    && !node.matches("[is], [popover], .ww-popup")
    && (isMarkElement(node) || node.matches("br, wbr, rt, rp"))
    && Array.from(node.childNodes).every(isBoardHeadingContent)
}

const websiteDimensions = [
  {size: "width", sides: ["left", "right"]},
  {size: "height", sides: ["top", "bottom"]},
] as const

const websiteBorderBox = (style: CSSStyleDeclaration, {size, sides}: typeof websiteDimensions[number]) => {
  const extra = style.boxSizing === "border-box" ? 0 : sides.reduce((total, side) =>
    total + (parseFloat(style.getPropertyValue(`padding-${side}`)) || 0)
    + (parseFloat(style.getPropertyValue(`border-${side}-width`)) || 0), 0)
  const value = style.getPropertyValue(size)
  return {extra, size: value.endsWith("px") ? parseFloat(value) + extra : NaN}
}

const figureDecorationProperty = /^(?:(?:background|border(?!-(?:collapse|spacing)$)|outline|padding)(?:-|$)|(?:box-shadow|color|opacity|filter|backdrop-filter)$)/

/** Only display a value shared by every selected element. */
const commonValues = <T>(records: Record<string, T>[]) => Object.fromEntries(
  Object.entries(records[0]).filter(([name, value]) => records.every(record =>
    Object.hasOwn(record, name) && JSON.stringify(record[name]) === JSON.stringify(value))),
) as Record<string, T>

/** Editing feature implementing content manipulation: inserting, deleting,
 * wrapping and lifting nodes, clipboard interaction (copy/cut/paste), and
 * setting attributes or styles on the selected elements. All operations work
 * on the current selection (see `EditingSelection`/`$`). */
export class ManipulationFeature extends EditorFeature {

  private dragTarget: Element | null = null
  private dragSurface: HTMLDivElement | null = null
  private dragFrame: number | null = null
  private anchors = createAnchorPositioner()
  private dragResizeObserver: ResizeObserver | null = null
  private dragMutationObserver: MutationObserver | null = null
  private readonly dragGeometryCleanup: (() => void)[] = []
  private nodeDrag: {element: Element, token: string} | null = null
  // Keep the source through dragend: a host drop command crosses the frame asynchronously.
  private snippetDrag: {element: Element, token: string} | null = null

  /** The live authored source remains the breadcrumb target during drop previews. */
  get draggedElement() {
    const element = this.nodeDrag?.element
    return element && getDocumentRoot().contains(element) ? element : null
  }
  /** Whether a native block drag has started and not yet been dropped or ended. */
  get hasNodeDrag() { return this.nodeDrag !== null }
  private dropRangeCaret: HTMLElement | null = null
  private dropCaretHosts: Element[] = []
  private dropCaretSelection: readonly [Node | null, number, Node | null, number] | null = null
  private floatDropPreviewOwner: "transfer" | "transformation" | "insertion" | null = null
  private floatDropPreview: {container: Element, side: "left" | "right", rect: DOMRect} | null = null
  private floatDropHit: {container: Element, side: "left" | "right", rect: DOMRect} | null = null
  private floatDropTargets: FloatDropTargets | null = null
  private floatDropTargetsObserver: MutationObserver | null = null
  private floatDropTargetsResizeObserver: ResizeObserver | null = null
  private floatDropTargetsFrame: number | null = null
  private readonly floatDropTargetsCleanup: (() => void)[] = []
  private insertionHovered = false
  private insertionPreviewSource: Element | undefined
  private commandPlacement = false
  private inheritingInsertionLayout = false
  private ribbonDropInsertion = false
  private insertionPreviewObserver: MutationObserver | null = null
  private insertionPreviewResizeObserver: ResizeObserver | null = null
  private insertionPreviewTarget: Element | null = null
  private readonly dragType = nodeDragType

  /** A native draggable surface lives in the appendix, leaving authored
   * attributes (including an author's own draggable value) untouched. */
  refreshNodeDragTarget(element: Element | null) {
    if(element && !this.editor.allows("move", element)) element = null
    if(this.nodeDrag) return
    if(!this.isEnabled || element === document.body || element === getDocumentRoot()
      || this.editor.positioning.active
      || isContentfulWidget(element, this.editor.schema)
      || !element?.isConnected || !getDocumentRoot().contains(element)) element = null
    if(element === this.dragTarget) {
      this.scheduleNodeDragPosition()
      return
    }
    this.clearNodeDragSurface()
    if(!element) return
    this.dragTarget = element
    const surface = document.createElement("div")
    surface.classList.add("◆", "◆editor-only")
    surface.setAttribute("part", "node-drag-surface")
    // Keep text, cells and native playback controls reachable inside the border.
    if(!isAtomicEditingElement(element, this.editor.schema)
      || this.editor.options.reader && !this.editor.allows("edit", element) && element.matches("audio, video, iframe, embed, object")) {
      surface.style.clipPath = "polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, 4px 4px, 4px calc(100% - 4px), calc(100% - 4px) calc(100% - 4px), calc(100% - 4px) 4px, 4px 4px)"
    }
    surface.setAttribute("aria-hidden", "true")
    surface.contentEditable = "false"
    surface.draggable = true
    let captureOnClick = false
    surface.addEventListener("pointerdown", event => {
      captureOnClick = event.button === 0 && element === $.selectedElement
        && (Boolean(this.insertedWidget(element)) || element.namespaceURI === SVG_NAMESPACE && element.localName === "svg")
    })
    surface.addEventListener("click", event => {
      // The native mouse default can collapse the outer range before click.
      // Keep native dragging available and promote only a press on this live
      // widget or graphic surface that ended as a click rather than a drag.
      if(!captureOnClick || event.button !== 0 || this.nodeDrag || this.dragSurface !== surface
        || !getDocumentRoot().contains(element)) return
      captureOnClick = false
      this.editor.features.selection.captureElement(element)
      this.editor.postSelectionPath()
    })
    surface.addEventListener("pointercancel", () => { captureOnClick = false })
    surface.addEventListener("dragstart", event => { captureOnClick = false; this.startNodeDrag(event, element) })
    surface.addEventListener("dragend", () => { if(this.nodeDrag) this.endNodeDrag() })
    surface.addEventListener("dragover", event => this.dragOver(event))
    surface.addEventListener("dragleave", event => this.dragLeave(event))
    surface.addEventListener("drop", event => this.drop(event))
    this.editor.addAppendix(surface)
    this.dragSurface = surface
    this.observeNodeDragGeometry(element)
    this.scheduleNodeDragPosition()
  }

  private observeNodeDragGeometry(element: Element) {
    const invalidate = () => this.scheduleNodeDragPosition()
    const view = document.defaultView
    const FrameMutationObserver = view?.MutationObserver
    if(FrameMutationObserver) {
      this.dragMutationObserver = new FrameMutationObserver(records => {
        if(records.some(isAuthoredMutation)) invalidate()
      })
      this.dragMutationObserver.observe(document.body, {
        attributes: true, attributeOldValue: true, characterData: true, characterDataOldValue: true, childList: true, subtree: true,
      })
    }
    const FrameResizeObserver = view?.ResizeObserver
    if(FrameResizeObserver) {
      this.dragResizeObserver = new FrameResizeObserver(invalidate)
      this.dragResizeObserver.observe(element)
      this.dragResizeObserver.observe(document.body)
      this.dragResizeObserver.observe(document.documentElement)
    }
    const add = (target: EventTarget | null | undefined, type: string, options?: AddEventListenerOptions | boolean) => {
      if(!target) return
      target.addEventListener(type, invalidate, options)
      this.dragGeometryCleanup.push(() => target.removeEventListener(type, invalidate, options))
    }
    add(view, "resize")
    add(document, "scroll", true)
    add(view?.visualViewport, "resize")
    add(view?.visualViewport, "scroll")
    add(document, "load", true)
    add(document, "transitionrun", true)
    add(document, "animationstart", true)
    add(document.fonts, "loadingdone")
  }

  private scheduleNodeDragPosition() {
    const element = this.dragTarget
    const surface = this.dragSurface
    if(!element || !surface || this.dragFrame !== null) return
    if(!element.isConnected || !getDocumentRoot().contains(element)) {
      if(this.nodeDrag) surface.style.display = "none"
      else this.endNodeDrag()
      return
    }
    if(!this.editor.features.transformation.boxTransformed(element) && !this.hasActiveNodeDragAnimation(element)) {
      for(const property of ["left", "top", "width", "height", "transform", "transform-origin"]) surface.style.removeProperty(property)
      this.anchors.bind(surface, element)
      return
    }
    this.anchors.release(surface)
    this.dragFrame = requestAnimationFrame(() => {
      this.dragFrame = null
      if(element !== this.dragTarget || surface !== this.dragSurface) return
      if(!this.editor.features.transformation.boxTransformed(element) && !this.hasActiveNodeDragAnimation(element)) {
        this.scheduleNodeDragPosition()
        return
      }
      if(!element.isConnected || !getDocumentRoot().contains(element)) {
        if(this.nodeDrag) surface.style.display = "none"
        else this.endNodeDrag()
        return
      }
      this.positionBoxOverlay(surface, element)
      if(this.hasActiveNodeDragAnimation(element)) this.scheduleNodeDragPosition()
    })
  }

  private hasActiveNodeDragAnimation(element: Element) {
    for(let current: Element | null = element; current; current = current.parentElement) {
      if(current.getAnimations?.().some(animation => animation.playState === "running" || animation.pending)) return true
    }
    return false
  }

  private clearNodeDragSurface() {
    if(this.dragFrame !== null) cancelAnimationFrame(this.dragFrame)
    this.dragFrame = null
    this.dragResizeObserver?.disconnect()
    this.dragResizeObserver = null
    this.dragMutationObserver?.disconnect()
    this.dragMutationObserver = null
    this.dragGeometryCleanup.splice(0).forEach(cleanup => cleanup())
    if(this.dragSurface) this.anchors.release(this.dragSurface)
    this.dragSurface?.remove()
    this.dragSurface = null
    this.dragTarget = null
  }

  endNodeDrag(refresh=true, publishSelection=true) {
    const hadDrag = Boolean(this.nodeDrag)
    this.clearDropSelection()
    this.nodeDrag = null
    this.clearFloatDropTargets()
    this.clearNodeDragSurface()
    if(refresh && this.isEnabled && !this.editor.features.selection.isCaptureSelection) this.refreshNodeDragTarget($.selectedElement ?? null)
    if(hadDrag && publishSelection) this.editor.postSelectionPath()
  }

  private insertionGeneration = 0
  private readonly clipboardRoots = new WeakMap<HTMLElement, string>()
  private readonly clipboardLayouts = new WeakMap<DocumentFragment, string>()
  private layoutPastes = new WeakMap<HTMLElement, {key: string, elements: (HTMLElement | SVGSVGElement)[]}>()

  /** Clipboard-only identity distinguishes a duplicate from a transfer to a
   * different slide. It never becomes part of the authored document. */
  clipboardLayoutHint() {
    const root = this.editor.positioning.root
    if(!root) return null
    const captured = this.editor.features.selection.captureSelectedElement
    const elements = captured ? [captured] : $.ranges.flatMap(range =>
      range.startContainer === root && range.endContainer === root && !range.collapsed
        ? Array.from(root.childNodes).slice(range.startOffset, range.endOffset).filter(node => node instanceof Element)
        : [])
    if(!elements.length || elements.some(element => element.parentElement !== root
      || !(element instanceof HTMLElement || element instanceof SVGSVGElement) || slideLayoutRole(element)
      || !["absolute", "fixed"].includes(getComputedStyle(element).position))) return null
    let id = this.clipboardRoots.get(root)
    if(!id) { id = crypto.randomUUID(); this.clipboardRoots.set(root, id) }
    return `${id}/${crypto.randomUUID()}`
  }

  disable() {
    this.snippetDrag = null
    this.layoutPastes = new WeakMap()
    this.insertionGeneration++
    this.hoverInsertion(false)
    this.endNodeDrag(false)
    this.anchors.destroy()
    super.disable()
  }

  startNodeDrag(event: DragEvent, element: Element) {
    const board = this.editor.features.board
    if(!this.editor.allows("move", element) || board.active && !board.containingCard(element)) { event.preventDefault(); return }
    const origin = event.composedPath()[0]
    const nativeHandle = widgetHostForShadowInteraction(event, this.editor.schema) === element
      && origin instanceof HTMLElement && origin.draggable && !isWidgetShadowInteraction(event, this.editor.schema)
    if(!this.isEnabled || event.defaultPrevented || !event.dataTransfer || !nativeHandle && element !== (this.editor.features.selection.captureSelectedElement ?? $.selectedElement ?? this.editor.features.math.selectedMath)
      || !getDocumentRoot().contains(element) || element === getDocumentRoot()) {
      event.preventDefault()
      return
    }
    // A paragraph directly inside a list item is the item's text block, not
    // an independent reorderable block. Drag the authored li so its marker,
    // attributes, and descendants travel together.
    const dragElement = element.localName === "p" && !isOutOfFlow(element) && !atomicEditingContainer(element, this.editor.schema)
      && element.parentElement?.localName === "li" && element.parentElement.parentElement?.matches("ul, ol, menu")
      ? element.parentElement : element
    const fragment = getInertDocument(dragElement).createDocumentFragment()
    fragment.append(cloneWithoutEditorMarkers(dragElement, true, {inert: true}))
    const {clipboardHTML: html, text} = this.editor.serializeClipboardFragment(fragment, dragElement instanceof HTMLElement ? dragElement.innerText : undefined)
    const token = crypto.randomUUID()
    writeClipboardTransfer(event.dataTransfer, html, text)
    event.dataTransfer.setData(this.dragType, token)
    event.dataTransfer.effectAllowed = "copyMove"
    event.dataTransfer.setDragImage?.(dragElement, 0, 0)
    // Keep the source hit-testable: Chromium cancels native dragging if its
    // pointer-events becomes none during dragstart. Its own drop listeners
    // already handle hovering back over the source surface.
    this.nodeDrag = {element: dragElement, token}
    this.snippetDrag = this.nodeDrag
    if(!board.active) this.prepareFloatDropTargets(dragElement)
  }

  private acceptsDrop(event: DragEvent) {
    const data = event.dataTransfer
    if(this.editor.isEditingLocked || event.defaultPrevented || !data) return false
    return Array.from(data.types).some(type => ["text/html", "text/plain", this.dragType, elementDragType, ribbonInsertionDragType, graphicShapeDragType].includes(type))
      || Array.from(data.items ?? []).some(item => item.kind === "file" && !isWebMediaType(item.type))
      || this.attachmentFiles(data).length > 0
  }

  private insertDroppedGraphic(graphic: SVGSVGElement) {
    this.insert(graphic)
    this.editor.features.graphic.captureInsertedGraphic(graphic)
  }

  private ribbonDragTag(data: DataTransfer) {
    const action = data.getData(ribbonInsertionDragType)
    const tag = (action.startsWith("element:") ? action.slice("element:".length) : "")
      || data.getData(elementDragType) || Array.from(data.types).find(type => type.startsWith(`${elementDragType}-`))?.slice(elementDragType.length + 1)
    return insertionMenuItems.some(item => item.tag === tag) ? tag : null
  }

  private ribbonDragShape(data: DataTransfer) {
    const action = data.getData(ribbonInsertionDragType)
    const shape = action.startsWith("insert-graphic-shape:") ? action.slice("insert-graphic-shape:".length) : null
    return isGraphicShapeType(shape) ? shape : null
  }

  private ribbonDropTarget(event: MouseEvent) {
    const cameraRoot = this.editor.features.canvas.cameraRoot
    if(cameraRoot) return cameraRoot
    const slides = this.editor.features.slides
    const direct = event.target instanceof Node ? slides.containingSlide(event.target) : null
    if(direct || !slides.fullPage && event.target !== document.body && !isAppendixInteraction(event)) return direct
    return (document.elementsFromPoint?.(event.clientX, event.clientY) ?? [])
      .map(element => slides.containingSlide(element)).find(Boolean) ?? null
  }

  private ribbonSurfaceDrag(event: DragEvent) {
    return event.dataTransfer && Array.from(event.dataTransfer.types)
      .some(type => type === elementDragType || type === ribbonInsertionDragType)
  }

  ribbonElement(tag: string): Element {
    if(tag === "hr") {
      const template = document.createElement("template")
      template.innerHTML = emptyElementHTML(tag)
      return template.content.firstElementChild!
    }
    if(tag === "table") return createTable(2, 2)
    if(tag === "ul" || tag === "ol") {
      const list = document.createElement(tag)
      const item = document.createElement("li")
      item.append(document.createElement("p"))
      list.append(item)
      return list
    }
    if(tag === "details") {
      const details = document.createElement("details")
      details.append(document.createElement("summary"), document.createElement("p"))
      return details
    }
    if(isMediaType(tag)) {
      const template = document.createElement("template")
      template.innerHTML = mediaDefaultHTML(tag)
      return template.content.firstElementChild!
    }
    const element = this.editor.schema.create(tag) as Element
    if(tag === "math") element.append(this.editor.schema.create("math|mrow"))
    if(element instanceof SVGSVGElement) {
      element.setAttribute("viewBox", "0 0 1600 900")
      element.setAttribute("width", "100%")
    }
    return element
  }

  private dragOver(event: DragEvent) {
    if(!this.acceptsDrop(event)) return
    const ribbonTag = event.dataTransfer && this.ribbonDragTag(event.dataTransfer)
    const ribbonInsertion = event.dataTransfer && Array.from(event.dataTransfer.types).includes(ribbonInsertionDragType)
    const graphicShape = event.dataTransfer?.types.includes(graphicShapeDragType)
    const ribbonShape = this.ribbonDragShape(event.dataTransfer!)
    const target = ribbonTag || ribbonInsertion || graphicShape ? this.ribbonDropTarget(event) : null
    if(target || (ribbonTag || ribbonInsertion || graphicShape) && this.editor.positioning.fullPage) {
      event.preventDefault()
      const media = target && ribbonTag && isMediaType(ribbonTag) && this.mediaReplacementTarget(event, this.ribbonElement(ribbonTag))
      if(media) {
        this.showMediaDropPreview(media)
        event.dataTransfer!.dropEffect = "copy"
        return
      }
      const range = target && this.nestedRibbonDropRange(event, target)
      const allowed = range ? this.editor.allows("insert", getContainer(range.startContainer)) : Boolean(target)
      event.dataTransfer!.dropEffect = allowed ? "copy" : "none"
      if(range && allowed) {
        this.clearFloatDropPreview("transfer")
        this.showDropRangePreview(range, event)
        if(!hasPresentationState(document.body, "drop-selection-active")) setPresentationState(document.body, "drop-selection-active")
        this.markDropCaretHosts()
      }
      else this.clearDropSelection()
      return
    }
    event.preventDefault()
    const shapeDetail = graphicShape ? readGraphicShapeDrag(event.dataTransfer!) : null
    const source = this.nodeDrag?.element ?? (graphicShape || ribbonShape ? this.editor.features.graphic.createGraphic(shapeDetail?.shape ?? ribbonShape ?? "rectangle", shapeDetail?.paint) : ribbonTag ? this.ribbonElement(ribbonTag) : ribbonInsertion ? this.insertionPreviewSource ?? document.createElement("div") : null)
    const boardTarget = this.boardDropTarget(event, source)
    if(boardTarget === null) {
      event.dataTransfer!.dropEffect = "none"
      this.clearDropSelection()
      return
    }
    const media = source && this.mediaReplacementTarget(event, source, boardTarget)
    if(media) {
      this.showMediaDropPreview(media)
      event.dataTransfer!.dropEffect = this.nodeDrag && !event.ctrlKey && !event.altKey ? "move" : "copy"
      return
    }
    const point = this.dropPointResolver(event, boardTarget)
    const floatContainer = source && this.floatDropTarget(event, source, point)
    if(floatContainer) {
      this.dropRangeCaret?.remove()
      this.dropRangeCaret = null
      this.showFloatDropPreview(floatContainer, this.floatSide(floatContainer, event.clientX), "transfer",
        this.nodeDrag?.element ?? (ribbonTag || graphicShape || ribbonShape ? source! : this.insertionPreviewSource))
    }
    else {
      const range = this.contentDropRange(event, ribbonTag || ribbonInsertion || graphicShape ? null : this.nodeDrag?.element ?? null, point, boardTarget)
      if(!range) {
        event.dataTransfer!.dropEffect = "none"
        this.clearDropSelection()
        return
      }
      this.showDropRangePreview(range, event)
      this.clearFloatDropPreview("transfer")
    }
    if(!hasPresentationState(document.body, "drop-selection-active")) setPresentationState(document.body, "drop-selection-active")
    this.markDropCaretHosts()
    event.dataTransfer!.dropEffect = this.nodeDrag && !event.ctrlKey && !event.altKey ? "move" : "copy"
  }

  private positionBoxOverlay(overlay: HTMLElement, target: Element) {
    const box = this.editor.features.transformation.orientedBox(target)
    if(box) {
      Object.assign(overlay.style, {...box.styles, left: `${fixedClientX(parseFloat(box.styles.left))}px`, transformOrigin: "center"})
      return
    }
    const {left, top, width, height} = target.getBoundingClientRect()
    Object.assign(overlay.style, {left: `${fixedClientX(left)}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`,
      transform: "", transformOrigin: ""})
  }

  private showMediaDropPreview(media: Element) {
    this.clearFloatDropPreview("transfer")
    const overlay = this.dropRangeCaret ?? document.createElement("div")
    overlay.setAttribute("part", "float-drop-preview media-drop-preview")
    overlay.setAttribute("aria-hidden", "true")
    overlay.style.removeProperty("--drop-range-transform")
    this.positionBoxOverlay(overlay, media)
    if(!this.dropRangeCaret) this.editor.addAppendix(overlay)
    this.dropRangeCaret = overlay
    setPresentationState(document.body, "drop-selection-active")
    this.markDropCaretHosts()
  }

  private dragLeave(event: DragEvent) {
    if(event.relatedTarget instanceof Node && (getDocumentRoot().contains(event.relatedTarget)
      || this.editor.appendix.contains(event.relatedTarget))) return
    if(event.target === document || event.target === document.body || event.target === document.documentElement
      || event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight) {
      this.clearDropSelection()
    }
  }

  showDropRangePreview(range: Range, event?: MouseEvent) {
    const {startContainer: node, startOffset: offset} = range
    let before: ChildNode | null = node.childNodes[offset - 1] ?? null
    let after: ChildNode | null = node.childNodes[offset] ?? null
    const ignorable = (child: Node) => child.nodeType === Node.COMMENT_NODE || child instanceof Text && !child.data.trim() || isOutOfFlow(child)
    while(before && ignorable(before)) before = before.previousSibling
    while(after && ignorable(after)) after = after.nextSibling
    const block = (child: Node | null) => isElement(child) && !isOutOfFlow(child)
      && (!this.editor.schema.isPhrasing(child) || child.matches(mediaElementSelector) && getComputedStyle(child).display === "block")
    const adjacent = (block(before) || !before) && (block(after) || !after) ? before ?? after : null
    const gap = isElement(adjacent) ? adjacent : null
    const emptyFlow = !before && !after && isElement(node) && !this.editor.schema.isPhrasing(node)
    const column = this.floatDropTargets?.flowColumn
    const targets = this.floatDropTargets, empty = targets?.emptyFlow
    const copy = event && "dataTransfer" in event && (event.ctrlKey || event.altKey)
    const projected = !copy && empty && node === empty.parent && node.childNodes[offset] === empty.reference
      && this.emptyFlowReference(targets.source) === empty.reference ? empty : null
    const isGap = Boolean(projected || gap || emptyFlow)
    const oriented = !projected ? this.orientedDropRange(range, isGap, before, after, gap) : null
    const rect = oriented?.rect ?? (projected ? this.emptyFlowPreviewRect(targets!)! : gap ? renderedClientRect(gap) : emptyFlow
      ? new DOMRect(column?.left ?? node.getBoundingClientRect().left,
        node.getBoundingClientRect().top + (parseFloat(getComputedStyle(node).paddingTop) || 0),
        column ? column.right - column.left : node.getBoundingClientRect().width, 0) : caretRect(node, offset))
    const top = oriented || projected ? rect.top : before instanceof Element && after instanceof Element && gap
      ? (renderedClientRect(before).bottom + renderedClientRect(after).top) / 2
      : gap && gap === before ? rect.bottom + (parseFloat(getComputedStyle(gap).marginBottom) || 0) : rect.top
    const left = `${fixedClientX(rect.left)}px`
    if(!this.dropRangeCaret) {
      this.dropRangeCaret = document.createElement("div")
      this.dropRangeCaret.setAttribute("aria-hidden", "true")
      this.editor.addAppendix(this.dropRangeCaret)
    }
    const part = isGap ? "selection-caret drop-range-gap" : "selection-caret drop-range-caret"
    if(this.dropRangeCaret.getAttribute("part") !== part) this.dropRangeCaret.setAttribute("part", part)
    Object.assign(this.dropRangeCaret.style, {left, top: `${top}px`, width: isGap ? `${rect.width}px` : "", height: `${isGap ? 24 : rect.height}px`,
      transform: "", transformOrigin: ""})
    this.dropRangeCaret.style.setProperty("--drop-range-transform",
      oriented ? `${oriented.transform}${isGap ? " translateY(-50%)" : ""}` : "")
  }

  private orientedDropRange(range: Range, isGap: boolean, before: ChildNode | null, after: ChildNode | null, gap: Element | null) {
    const node = range.startContainer, owner = isElement(node) ? node : node.parentElement
    if(!owner) return null
    const transformation = this.editor.features.transformation
    const matrices = new WeakMap<Element, DOMMatrix>()
    const box = transformation.orientedBox(owner, matrices)
    if(!box) return null
    const style = getComputedStyle(owner)
    const pixels = (value: string) => parseFloat(value) || 0
    const contentLeft = pixels(style.borderLeftWidth) + pixels(style.paddingLeft)
    const contentTop = pixels(style.borderTopWidth) + pixels(style.paddingTop)
    let left = contentLeft, top = contentTop
    let width = box.width - contentLeft - pixels(style.borderRightWidth) - pixels(style.paddingRight)
    let height = 0
    if(isGap && gap) {
      const bounds = this.localDropBounds(gap, box.toLocal, matrices)
      left = bounds.left
      width = bounds.width
      const next = gap === before && isElement(after) ? this.localDropBounds(after, box.toLocal, matrices) : null
      top = next ? (bounds.bottom + next.top) / 2 : gap === before ? bounds.bottom + pixels(getComputedStyle(gap).marginBottom) : bounds.top
    }
    else if(!isGap) {
      const rect = range.getBoundingClientRect()
      const {c, d} = box.matrix
      height = Math.abs(c) > Math.abs(d) ? rect.width / Math.abs(c) : rect.height / Math.abs(d)
      if(height > 0) {
        const center = box.toLocal.transformPoint({x: rect.left + rect.width / 2, y: rect.top + rect.height / 2})
        left = center.x
        top = center.y - height / 2
      }
      else height = pixels(style.lineHeight) || pixels(style.fontSize)
    }
    const point = box.toClient.transformPoint({x: left, y: top})
    return {rect: new DOMRect(point.x, point.y, Math.max(0, width), height), transform: box.styles.transform}
  }

  private localDropBounds(element: Element, toLocal: DOMMatrix, matrices?: WeakMap<Element, DOMMatrix>) {
    const {corners} = this.editor.features.transformation.boxGeometry(element, false, matrices)
    const points = corners.map(point => toLocal.transformPoint(point))
    const x = points.map(point => point.x), y = points.map(point => point.y)
    const left = Math.min(...x), top = Math.min(...y)
    return new DOMRect(left, top, Math.max(...x) - left, Math.max(...y) - top)
  }

  clearDropRangePreview() {
    this.dropRangeCaret?.remove()
    this.dropRangeCaret = null
  }

  /** While a drop position is shown, the selection keeps its place and its
   * native caret. Hide that caret where the browser can paint it: a rule for
   * every element would restyle the whole document when a drag enters and
   * again when it ends. The selection is compared on each dragover because
   * another editing source can move it during the drag. */
  private markDropCaretHosts() {
    const selection = document.getSelection()
    const current = [selection?.anchorNode ?? null, selection?.anchorOffset ?? 0, selection?.focusNode ?? null, selection?.focusOffset ?? 0] as const
    if(this.dropCaretSelection?.every((value, index) => value === current[index])) return
    this.dropCaretSelection = current
    const hosts = this.editor.features.selection.nativeCaretHosts
    batchPresentationStates(document, () => {
      for(const host of this.dropCaretHosts) if(!hosts.includes(host)) clearPresentationState(host, "drop-caret-host")
      for(const host of hosts) setPresentationState(host, "drop-caret-host")
    })
    this.dropCaretHosts = hosts
  }

  private clearDropSelection() {
    batchPresentationStates(document, () => {
      for(const host of this.dropCaretHosts) clearPresentationState(host, "drop-caret-host")
    })
    this.dropCaretHosts = []
    this.dropCaretSelection = null
    clearPresentationState(document.body, "drop-selection-active")
    this.dropRangeCaret?.remove()
    this.dropRangeCaret = null
    this.clearFloatDropPreview("transfer")
  }

  /** Float placement is authored through the document theme's classes. */
  setFloat(element: Element, side: FloatSide, alignment?: "left" | "center" | "right") {
    if(isViewportDocument(element)) return false
    if(this.editor.isEditingLocked || this.editor.positioning.active
      || !["left", "right", "none", "far-left", "far-right"].includes(side) || element === getDocumentRoot()
      || !getDocumentRoot().contains(element) || atomicEditingContainer(element.parentElement, this.editor.schema)
      || alignment !== undefined && (side !== "none" || !["left", "center", "right"].includes(alignment))) return false
    if(!this.applyFloatStyles(element, side, alignment)) return false
    const root = getDocumentRoot()
    if(side !== "none" && element.parentElement === root && root.children.length === 1) {
      const paragraph = document.createElement("p")
      root.append(paragraph)
      this.setFloat(paragraph, "none")
    }
    return true
  }

  private applyFloatStyles(element: Element, side: FloatSide, alignment?: "left" | "center" | "right") {
    const style = this.inlineStyleOf(element)
    if(!style) return false
    const desired = side === "far-left" ? "left" : side === "far-right" ? "right" : side
    if(desired !== "none" || alignment) {
      element.classList.remove("ww-full-width")
      style.removeProperty("--ww-full-width-size")
    }
    // Remove only declarations generated by earlier float commands. Explicit
    // authored sizes and unrelated presentation remain on the live element.
    const legacy = ["margin-left", "margin-right"].some(name => style.getPropertyValue(name).includes("var(--ww-float-outset"))
    if(style.width === "var(--ww-float-width)") style.removeProperty("width")
    const maximum = style.maxWidth
    const capped = /^min\((?:50%|var\(--ww-float-width\)), ([\s\S]+)\)$/.exec(maximum)
    if(capped) style.setProperty("max-width", capped[1], style.getPropertyPriority("max-width"))
    else if(maximum === "var(--ww-float-width)" || legacy && maximum === "50%") style.removeProperty("max-width")
    if(legacy) {
      for(const property of ["margin-top", "margin-bottom"]) if(style.getPropertyValue(property) === "5px") style.removeProperty(property)
      for(const property of ["margin-left", "margin-right"]) {
        if(/var\(--ww-float-(?:outset|spacing)/.test(style.getPropertyValue(property))) style.removeProperty(property)
      }
    }
    for(const property of ["float", "--ww-float-outset", "--ww-float-spacing"]) style.removeProperty(property)
    const width = style.getPropertyValue("inline-size") || style.width
    const size = style.getPropertyValue("--ww-float-size")
    if(desired === "none" || size === "min(100%, var(--ww-float-width), var(--ww-float-width))") style.removeProperty("--ww-float-size")
    if(desired !== "none" && !style.getPropertyValue("--ww-float-size") && width && width !== "auto") {
      style.setProperty("--ww-float-size", width)
    }
    element.classList.remove("ww-float-left", "ww-float-right", "ww-float-none")
    if(desired !== "none") element.classList.add(`ww-float-${desired}`)
    else {
      const computed = getComputedStyle(element).float
      if(computed && computed !== "none") element.classList.add("ww-float-none")
    }
    if(desired === "none") element.classList.remove("ww-float-sticky")
    else if(element.classList.contains("ww-float-sticky")) {
      for(const other of document.body.querySelectorAll(".ww-float-sticky")) {
        if(other !== element) other.classList.remove("ww-float-sticky")
      }
    }
    if(alignment) {
      for(const property of ["margin-inline", "margin-inline-start", "margin-inline-end"]) style.removeProperty(property)
      // The containing block can span the page. Keep unfloated content on the
      // prose column's edges, including when its width or float lanes change.
      const inset = "max(0px, calc((100% - var(--ww-prose-max, 45rem)) / 2))"
      style.setProperty("margin-left", alignment === "left" ? `var(--ww-alignment-left, ${inset})` : "auto")
      style.setProperty("margin-right", alignment === "right" ? `var(--ww-alignment-right, ${inset})` : "auto")
    }
    if(!element.classList.length) element.removeAttribute("class")
    if(!style.length) element.removeAttribute("style")
    return true
  }

  /** A gap drop returns to ordinary flow without float spacing. */
  clearDropFloat(element: Element) {
    const classPlacement = element.matches(".ww-float-left, .ww-float-right")
    if(!this.setFloat(element, "none")) return
    const style = this.inlineStyleOf(element)!
    if(!classPlacement) {
      for(const property of Array.from(style)) if(property === "margin" || property.startsWith("margin-")) style.removeProperty(property)
    }
    if(!style.length) element.removeAttribute("style")
  }

  floatContainer(node: Node, element?: Element): Element | null {
    if(this.editor.positioning.active) return null
    let container = atomicEditingContainer(node, this.editor.schema) ?? (node instanceof Element ? node : node.parentElement)
    while(container && isMarkElement(container)) container = container.parentElement
    const root = getDocumentRoot()
    return container && container !== root && root.contains(container) && !element?.contains(container)
      && container.parentElement && !atomicEditingContainer(container.parentElement, this.editor.schema) ? container : null
  }

  floatSide(container: Element, x: number): "left" | "right" {
    if(this.floatDropHit?.container === container) return this.floatDropHit.side
    const rect = container.getBoundingClientRect()
    return x < rect.left + rect.width / 2 ? "left" : "right"
  }

  /** Whether the document has a side column (used by resize controls). */
  floatColumnSide(): "left" | "right" | null {
    let right = false
    for(const element of getDocumentRoot().querySelectorAll<HTMLElement | SVGElement>(authoredFloatSelector)) {
      if(!isDocumentFlowChild(element) || this.floatContainer(element) !== element) continue
      const side = floatSideFromStyles(getComputedStyle(element).float, element.style, element.classList)
      if(side === "far-left") return "left"
      if(side === "far-right") right = true
    }
    return right ? "right" : null
  }

  floatDropTarget(event: MouseEvent, source: Element, pointAtDrop = this.dropPointResolver(event)) {
    this.floatDropHit = null
    if(this.editor.features.board.active || this.editor.positioning.active || source.namespaceURI === MATH_NAMESPACE) return null
    if(source.localName.includes("-") && !this.editor.schema.get(source).group?.includes("flow") && !this.editor.schema.isPhrasing(source)) return null
    if(event.target instanceof Node && source.contains(event.target)) return null
    // A widget's authored children reorder in its slots. Floating a child
    // beside a sibling would hide the structural gap destination.
    const parent = source.parentElement
    if(parent && isContentfulWidget(parent, this.editor.schema)) {
      const point = pointAtDrop()
      if(point && parent.contains(point.node)) return null
    }
    // Ribbon snippets should use a live text caret when the pointer is over
    // authored text. Projected float lanes cover the whole page column, so
    // their rectangles can otherwise steal a drop directly on visible text.
    // Requiring an actual text range hit keeps native caret snapping from
    // claiming blank gutters, where floating remains the intended behavior.
    if((event as MouseEvent & {dataTransfer?: DataTransfer | null}).dataTransfer?.types.includes(ribbonInsertionDragType)) {
      const root = getDocumentRoot(), point = pointAtDrop()
      if(point?.node instanceof Text && point.node.data && root.contains(point.node)) {
        const text = document.createRange()
        text.selectNodeContents(point.node)
        if(Array.from(text.getClientRects()).some(rect => event.clientX >= rect.left && event.clientX <= rect.right
          && event.clientY >= rect.top && event.clientY <= rect.bottom)) return null
      }
    }
    if(source === this.nodeDrag?.element && source.matches("p, h1, h2, h3, h4, h5, h6")) {
      const point = pointAtDrop()
      // Caret hit testing can snap from an empty outer margin to nearby text.
      // Join text only when the pointer is actually inside that text block.
      const textTarget = point && getContainer(point.node).closest("p, h1, h2, h3, h4, h5, h6")
      const box = textTarget?.getBoundingClientRect()
      if(point && box && event.clientX >= box.left && event.clientX < box.right
        && event.clientY >= box.top && event.clientY < box.bottom
        && this.joinsTextOnDrop(source, point.node)) return null
    }
    const root = getDocumentRoot()
    const key = source.isConnected ? source : source.outerHTML
    const valid = (container: Element) => root.contains(container) && container.parentElement
      && (container === source && source.parentElement === root && root.children.length === 1
        || this.floatContainer(container, source) === container)
      && (source.parentElement === container.parentElement
        || this.editor.schema.canInsert(container.parentElement, source, Array.from(container.parentElement.childNodes).indexOf(container)))
    const preview = this.floatDropPreview
    if(this.floatDropTargets?.key !== key) this.prepareFloatDropTargets(source)
    const targets = this.floatDropTargets
    if(!targets) return null
    const dx = targets.scrollX - targets.currentScrollX, dy = targets.scrollY - targets.currentScrollY
    // Keep the empty flow slot and block edges available for ordinary insertion.
    if(this.emptyFlowDropRange(event, source) || this.flowEdgeDropPoint(event, source)) return null
    // Hover only checks stored rectangles. It never measures a template or
    // changes a measurement element's styles.
    const sideMatches = (zone: FloatDropZone) => zone.column
      && (zone.side === "left" ? event.clientX < zone.column.left + dx : event.clientX >= zone.column.right + dx)
    const hit = (zone: FloatDropZone) => sideMatches(zone) && zone.container !== source && event.clientX >= zone.rect.left + dx && event.clientX < zone.rect.right + dx
      && event.clientY >= zone.rect.top + dy && event.clientY < zone.rect.bottom + dy
    const preferred = (zone: FloatDropZone) => preview?.container === zone.container ? preview.side
      : event.clientX < zone.center + dx ? "left" : "right"
    // Empty space in a document gutter still expresses float placement. Use
    // the nearest existing anchor, even below the last preview footprint.
    const gutter = (zone: FloatDropZone) => {
      const column = zone.column
      return column && event.clientX >= 0 && event.clientY >= 0
        && (zone.side === "left" ? event.clientX < column.left + dx : event.clientX >= column.right + dx)
    }
    const distance = (zone: FloatDropZone) => Math.abs(zone.rect.top + dy - event.clientY)
    // Ties keep the zones' measured order, as a stable sort of all zones would.
    const byHit = (a: FloatDropZone, b: FloatDropZone) => b.rect.top - a.rect.top
      || Number(b.side === preferred(b)) - Number(a.side === preferred(a)) || a.order - b.order
    const byDistance = (a: FloatDropZone, b: FloatDropZone) => distance(a) - distance(b) || b.rect.top - a.rect.top || a.order - b.order
    const {byTop, reach} = targets
    let hits: FloatDropZone[], gutters: Iterable<FloatDropZone>
    if(byTop && Number.isFinite(event.clientY - dy)) {
      // Zones sorted by top: only those whose top lies within the tallest
      // zone's height above the pointer can contain it, and gutter anchors are
      // taken in widening bands around the pointer. Each candidate is tested
      // and ordered exactly as a scan of every zone would; the 1px margins
      // absorb rounding between the two coordinate spaces.
      const y = event.clientY - dy
      const first = (top: number) => {
        let low = 0, high = byTop.length
        while(low < high) {
          const middle = (low + high) >> 1
          if(byTop[middle].rect.top < top) low = middle + 1
          else high = middle
        }
        return low
      }
      hits = []
      for(let index = first(y - reach - 1); index < byTop.length && byTop[index].rect.top <= y + 1; index++) {
        if(hit(byTop[index])) hits.push(byTop[index])
      }
      gutters = (function*() {
        let low = first(y), high = low, previous = -Infinity
        for(let radius = 256; ; radius *= 2) {
          while(low > 0 && byTop[low - 1].rect.top >= y - radius - 1) low--
          while(high < byTop.length && byTop[high].rect.top <= y + radius + 1) high++
          const complete = low === 0 && high === byTop.length
          const band = byTop.slice(low, high).filter(zone => gutter(zone) && distance(zone) > previous && (complete || distance(zone) <= radius))
          yield* band.sort(byDistance)
          if(complete) return
          previous = radius
        }
      })()
    }
    else {
      hits = targets.zones.filter(hit)
      gutters = targets.zones.filter(gutter).sort(byDistance)
    }
    hits.sort(byHit)
    for(const zone of (function*() { yield* hits; yield* gutters })()) {
      if(zone.container.parentElement !== zone.parent || !root.contains(zone.container)) continue
      zone.allowed ??= valid(zone.container) ? true : false
      if(!zone.allowed || event.type === "drop" && !valid(zone.container)) continue
      const rect = new DOMRect(zone.rect.left + dx, zone.rect.top + dy, zone.rect.width, zone.rect.height)
      this.floatDropHit = {container: zone.container, side: zone.side, rect}
      return zone.container
    }
    return null
  }

  /** Capture projected geometry once at gesture start (or the first editor
   * entry of a ribbon drag). Rebuilds are scheduled outside pointer handlers. */
  prepareFloatDropTargets(source: Element) {
    this.clearFloatDropTargets()
    if(this.editor.positioning.active || source.namespaceURI === MATH_NAMESPACE) return
    const root = getDocumentRoot(), candidates: Element[] = []
    // The source's subtree is never entered, so only the source itself (or a
    // source containing the whole root) is a node within it.
    const pending = source.contains(root) ? [] : Array.from(root.children).reverse()
    while(pending.length) {
      const element = pending.pop()!
      if(element === source) continue
      // The walk never enters an atomic element, so no visited element has an
      // atomic ancestor below the root. For such an element floatContainer(element,
      // source) is the element itself exactly when it is not a mark; testing that
      // directly avoids an ancestor walk per element of the document.
      if((!isSectionElement(element) || Array.from(element.childNodes).some(child => child instanceof Text && child.textContent?.trim()))
        && !isMarkElement(element)) candidates.push(element)
      const atomic = Boolean(isAtomicEditingElement(element, this.editor.schema))
      if(!atomic) for(let index = element.children.length - 1; index >= 0; index--) pending.push(element.children[index])
    }
    // A lone authored element can change its float without a sibling anchor.
    if(!candidates.length && source.parentElement === root && root.children.length === 1) candidates.push(source)
    // Read every anchor's box before the measurement element enters the
    // appendix: that insertion invalidates style, and the boxes of authored
    // content do not depend on a hidden fixed element in the shadow tree.
    const boxes = candidates.map(container => container.getBoundingClientRect())
    const tableBounds = new Map(candidates.flatMap((container, index) => container.matches("table:not([is])") ? [[container, boxes[index]] as const] : []))
    const body = document.body.getBoundingClientRect(), bodyStyle = getComputedStyle(document.body)
    const flowColumn = body.width && bodyStyle.getPropertyValue("--ww-float-width")
      && ((parseFloat(bodyStyle.paddingLeft) || 0) + (parseFloat(bodyStyle.paddingRight) || 0) > 0)
      ? {left: body.left + (parseFloat(bodyStyle.paddingLeft) || 0), right: body.right - (parseFloat(bodyStyle.paddingRight) || 0)} : undefined
    const flowEdges: FloatDropTargets["flowEdges"] = []
    for(const [index, element] of candidates.entries()) {
      const rect = boxes[index], parent = element.parentElement
      if(!parent || !rect.width || !rect.height || this.editor.schema.isPhrasing(element)) continue
      let inFlow = true
      for(let ancestor: Element | null = element; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
        if(isOutOfFlow(ancestor)) { inFlow = false; break }
      }
      if(inFlow) for(const before of [true, false]) flowEdges.push({element, parent, rect, before, y:before ? rect.top : rect.bottom})
    }
    flowEdges.sort((a, b) => a.y - b.y)
    const measurement = document.createElement("div")
    measurement.style.cssText = "position:fixed;visibility:hidden;pointer-events:none"
    this.editor.addAppendix(measurement)
    const measurements: FloatPreviewMeasurements = {geometry: new Map(), clearance: new Map(), probe: null}
    const zones: FloatDropZone[] = []
    let emptyFlow: FloatDropTargets["emptyFlow"]
    let scroll = {x: 0, y: 0}
    try {
      for(const [index, container] of candidates.entries()) {
        const bounds = boxes[index]
        if(!container.parentElement || !bounds.width || !bounds.height) continue
        const parent = container.parentElement
        // Internal cell edges are not document margins.
        const table = container.closest("table:not([is])")
        const margin = table && tableBounds.get(table)?.width ? tableBounds.get(table)! : bounds
        // Schema permission is resolved on first hover (floatDropTarget's
        // valid()), so only anchors the pointer actually reaches pay for it.
        const allowed = source.parentElement === parent ? true : undefined
        for(const side of ["left", "right"] as const) {
          const rect = this.floatPreviewRect(container, side, measurement, source, measurements, bounds)
          zones.push({container, parent, side, center: bounds.left + bounds.width / 2, allowed, rect,
            // The full visible margin remains a target, independently of the
            // projected float's width. Leave a small gap beside authored content.
            column: {left: margin.left - 8, right: margin.right + 8}, order: zones.length})
        }
      }
      emptyFlow = this.measureEmptyFlowDrop(source, measurement)
    }
    finally {
      // Removing the measurement element invalidates layout: read the scroll
      // offsets, which the measurements cannot change, before that.
      scroll = {x: window.scrollX, y: window.scrollY}
      measurement.remove()
    }
    const scrollX = scroll.x, scrollY = scroll.y
    let reach = 0
    const finite = zones.every(zone => {
      reach = Math.max(reach, zone.rect.bottom - zone.rect.top)
      return Number.isFinite(zone.rect.top) && Number.isFinite(zone.rect.bottom)
    })
    const byTop = finite ? zones.slice().sort((a, b) => a.rect.top - b.rect.top || a.order - b.order) : undefined
    const hasFloats = source.isConnected && isOutOfFlow(source) || measurements.floats?.sides.some(side => side !== "none")
    this.floatDropTargets = {source, key: source.isConnected ? source : source.outerHTML, zones, flowColumn: hasFloats ? flowColumn : undefined,
      emptyFlow, flowEdges, scrollX, scrollY, currentScrollX:scrollX, currentScrollY:scrollY, byTop, reach}
    const schedule = () => {
      if(this.floatDropTargetsFrame !== null) return
      this.floatDropTargetsFrame = requestAnimationFrame(() => {
        this.floatDropTargetsFrame = null
        const current = this.floatDropTargets
        if(current) {
          this.floatDropPreview = null
          this.floatDropHit = null
          this.prepareFloatDropTargets(current.source)
        }
      })
    }
    this.floatDropTargetsObserver = new MutationObserver(records => {
      if(records.some(record => {
        if(record.type !== "attributes") return true
        const value = (record.target as Element).getAttribute(record.attributeName!)
        return record.attributeName === "class" ? authoredClassValue(record.oldValue) !== authoredClassValue(value) : record.oldValue !== value
      })) schedule()
    })
    this.floatDropTargetsObserver.observe(document.documentElement, {subtree:true, childList:true, characterData:true, attributes:true, attributeOldValue:true})
    let initialResize = true
    this.floatDropTargetsResizeObserver = new ResizeObserver(() => {
      if(initialResize) initialResize = false
      else schedule()
    })
    this.floatDropTargetsResizeObserver.observe(root)
    const add = (target: EventTarget | null | undefined, type: string, listener: EventListener, capture = false) => {
      if(!target) return
      target.addEventListener(type, listener, capture)
      this.floatDropTargetsCleanup.push(() => target.removeEventListener(type, listener, capture))
    }
    add(window, "resize", schedule)
    add(document, "load", schedule, true)
    add(document, "scroll", event => {
      const current = this.floatDropTargets
      if(event.target !== document) schedule()
      else if(current) { current.currentScrollX = window.scrollX; current.currentScrollY = window.scrollY }
    }, true)
    add(document.fonts, "loadingdone", schedule)
  }

  clearFloatDropTargets() {
    if(this.floatDropTargetsFrame !== null) cancelAnimationFrame(this.floatDropTargetsFrame)
    this.floatDropTargetsFrame = null
    this.floatDropTargetsObserver?.disconnect()
    this.floatDropTargetsObserver = null
    this.floatDropTargetsResizeObserver?.disconnect()
    this.floatDropTargetsResizeObserver = null
    for(const cleanup of this.floatDropTargetsCleanup.splice(0)) cleanup()
    this.floatDropTargets = null
    this.floatDropHit = null
  }

  placeFloat(element: Element, container: Element, side: "left" | "right" | "none", placement: "before" | "after" = "before") {
    if(this.editor.isEditingLocked || !container.isConnected || element !== container && this.floatContainer(container, element) !== container) return false
    if(element.parentElement !== container.parentElement && !this.editor.schema.allowsPlacement(container.parentElement, [element])) return false
    if(element !== container) container[placement](element)
    return this.setFloat(element, side)
  }

  /** A fixed appendix overlay shared by native transfer and transformation
   * drags. Ownership prevents selection cleanup in one path from flickering a
   * preview currently maintained by the other. */
  showFloatDropPreview(container: Element, side: "left" | "right", owner: "transfer" | "transformation" | "insertion", source?: Element) {
    if(!container.isConnected || !container.parentElement || !getDocumentRoot().contains(container)
      || this.editor.positioning.active) {
      this.clearFloatDropPreview(owner)
      return
    }
    const existing = this.editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")
    const overlay = existing ?? document.createElement("div")
    if(!existing) {
      overlay.id = "◆float-drop-preview"
      overlay.setAttribute("aria-hidden", "true")
      overlay.contentEditable = "false"
      this.editor.addAppendix(overlay)
    }
    this.floatDropPreviewOwner = owner
    overlay.setAttribute("part", `float-drop-preview float-drop-preview-${side}${owner === "insertion" ? " insertion-preview" : ""}`)
    overlay.hidden = false
    const rect = this.floatDropHit?.container === container && this.floatDropHit.side === side
      ? this.floatDropHit.rect : this.floatPreviewRect(container, side, overlay, source)
    this.floatDropPreview = {container, side, rect}
    Object.assign(overlay.style, {left: `${fixedClientX(rect.left)}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`})
  }

  private floatPreviewRect(container: Element, side: "left" | "right", overlay: HTMLElement, source?: Element,
    measurements: FloatPreviewMeasurements = {geometry: new Map(), clearance: new Map()}, rect = container.getBoundingClientRect()) {
    const parent = container.parentElement!
    const cached = measurements.geometry.get(parent)?.[side]
    if(cached) return new DOMRect(cached.rect.left, this.floatPreviewTop(container, rect, cached.physicalSide, source, cached.clears, measurements), cached.rect.width, cached.rect.height)
    const viewportWidth = document.documentElement.clientWidth
    let physicalSide = side
    const body = document.body.getBoundingClientRect(), bodyStyle = getComputedStyle(document.body)
    const parentRect = parent.getBoundingClientRect(), parentStyle = getComputedStyle(parent)
    const number = (value: string) => parseFloat(value) || 0
    const inline = (source as HTMLElement | undefined)?.style
    const authoredWidth = inline?.getPropertyValue("inline-size") || inline?.width
    const sourceMaximum = inline?.getPropertyValue("max-inline-size") || inline?.maxWidth
    const sourceSize = inline?.getPropertyValue("--ww-float-size") || authoredWidth || sourceMaximum
    const hasSourceSize = sourceSize && sourceSize !== "auto" && sourceSize !== "none"
      && (!sourceSize.includes("%") || sourceMaximum && !sourceMaximum.includes("%") && sourceMaximum !== "none")
    const defaultWidth = "min(var(--ww-prose-max, 45rem), max(0px, calc((var(--ww-page-width) - var(--ww-leading-gutter-balance, 0px) - var(--ww-float-gap)) / 2)))"
    const threeColumnWidth = "min(var(--ww-prose-max, 45rem), max(0px, calc((var(--ww-page-width) - var(--ww-leading-gutter-balance, 0px) - 2 * var(--ww-float-gap)) / 3)))"
    const probeStyle = "visibility:hidden;position:fixed;height:0;box-sizing:border-box;pointer-events:none"
    const values = new Set(["var(--ww-float-gap)", "var(--ww-left-lane, 0px)", "var(--ww-right-lane, var(--ww-lane, 0px))",
      defaultWidth, threeColumnWidth, "var(--ww-leading-gutter-balance, 0px)", "var(--ww-prose-max, 45rem)",
      "var(--ww-float-width)", "var(--ww-left-column-explicit-width, 0px)", "var(--ww-right-column-explicit-width, 0px)"])
    if(hasSourceSize) {
      values.add(sourceSize)
      if(sourceMaximum && sourceMaximum !== "none") values.add(sourceMaximum)
    }
    // Independent CSS lengths can all be resolved in the same layout pass.
    // The probes are fixed, so none of these lengths depends on the parent.
    const shared = measurements.probe !== undefined
    const lengths = shared && measurements.lengths || new Map<string, number>()
    if(shared) measurements.lengths = lengths
    const probes = Array.from(values).filter(value => !lengths.has(value)).map(value => {
      const probe = document.createElement("div")
      probe.style.cssText = probeStyle
      probe.style.width = value
      return {value, probe}
    })
    if(probes.length) {
      overlay.append(...probes.map(({probe}) => probe))
      try {
        for(const {value, probe} of probes) lengths.set(value, probe.getBoundingClientRect().width || number(getComputedStyle(probe).width))
      }
      finally { probes.forEach(({probe}) => probe.remove()) }
    }
    const length = (value: string, fallback: number) => lengths.get(value) || fallback
    // A disconnected insertion template is measured in the probe's own shadow tree.
    const reuse = shared && (!source || source.isConnected)
    const probe = reuse && measurements.probe?.parentNode === overlay ? measurements.probe : overlay.appendChild(document.createElement("div"))
    if(reuse) measurements.probe = probe
    if(!reuse || probe.style.cssText === "") probe.style.cssText = probeStyle
    try {
      const themed = Boolean(bodyStyle.getPropertyValue("--ww-float-width"))
      const lanes = themed && viewportWidth >= 720
      const gap = length("var(--ww-float-gap)", 16)
      const currentLeft = length("var(--ww-left-lane, 0px)", 0)
      const currentRight = length("var(--ww-right-lane, var(--ww-lane, 0px))", 0)
      let pageLeft = body.left + number(bodyStyle.paddingLeft) - currentLeft
      let pageRight = body.right - number(bodyStyle.paddingRight) + currentRight
      let defaultLaneWidth = length(defaultWidth, 320)
      const sourceWidth = hasSourceSize
        ? Math.min(length(sourceSize, source?.getBoundingClientRect().width || 0), sourceMaximum && sourceMaximum !== "none" ? length(sourceMaximum, Infinity) : Infinity) : 0
      // One pass over many parents measures only in the appendix, so the
      // document's floats stay the same: find them once, not once per parent.
      let floats = shared ? measurements.floats : undefined
      if(!floats) {
        const elements = Array.from(document.body.querySelectorAll<HTMLElement>(authoredFloatSelector))
          .filter(element => element !== source && isDocumentFlowChild(element))
        floats = {elements, sides: elements.map(element => floatSideFromStyles(getComputedStyle(element).float, element.style, element.classList))}
        if(shared) measurements.floats = floats
      }
      const otherFloats = floats.elements, sides = floats.sides
      let hasLeft = lanes && (side === "left" || sides.includes("far-left"))
      let hasRight = lanes && (side === "right" || sides.includes("far-right"))
      if(hasLeft && hasRight && viewportWidth >= 1400) {
        defaultLaneWidth = length(threeColumnWidth, 320)
      }
      const widthFor = (columnSide: "left" | "right") => {
        const items = otherFloats.filter((_, index) => sides[index] === `far-${columnSide}`)
        const implicit = items.some(element => !["--ww-float-size", "inline-size", "width", "max-inline-size", "max-width"]
          .some(name => {
            const value = element.style.getPropertyValue(name)
            return value && !value.includes("%") && value !== "auto" && value !== "none" && value !== "var(--ww-float-width)"
          })) || side === columnSide && !sourceWidth
        return Math.max(implicit ? defaultLaneWidth : 0,
          items.length ? length(`var(--ww-${columnSide}-column-explicit-width, 0px)`, 0) : 0,
          side === columnSide ? sourceWidth : 0)
      }
      let leftWidth = hasLeft ? widthFor("left") : 0, rightWidth = hasRight ? widthFor("right") : 0
      if(hasLeft && hasRight && viewportWidth < 1400) {
        physicalSide = "right"
        rightWidth = Math.max(leftWidth, rightWidth)
        leftWidth = 0
        hasLeft = false
        hasRight = true
      }
      if(lanes) {
        const gutter = number(bodyStyle.paddingRight) - currentRight
        const balance = length("var(--ww-leading-gutter-balance, 0px)", 0)
        const prose = length("var(--ww-prose-max, 45rem)", 720)
        const root = document.documentElement.getBoundingClientRect()
        if(hasLeft && hasRight) {
          const budget = Math.max(0, root.width - 2 * gutter - balance - 300 - 2 * gap)
          const leftIdeal = leftWidth, rightIdeal = rightWidth
          leftWidth = Math.min(leftIdeal, budget - Math.min(rightIdeal, budget / 2))
          rightWidth = Math.min(rightIdeal, budget - Math.min(leftIdeal, budget / 2))
        }
        else {
          const limit = Math.max(0, root.width - 2 * gutter - balance - 300 - gap)
          leftWidth = Math.min(leftWidth, limit)
          rightWidth = Math.min(rightWidth, limit)
        }
        const centerWidth = hasLeft && hasRight
          ? Math.min(prose, Math.max(defaultLaneWidth, 3 * defaultLaneWidth - leftWidth - rightWidth)) : prose
        const projectedWidth = Math.min(root.width, centerWidth + leftWidth + rightWidth + gap * (Number(hasLeft) + Number(hasRight)) + balance + 2 * gutter)
        const projectedLeft = root.left + (root.width - projectedWidth) / 2
        pageLeft = projectedLeft + gutter + balance
        pageRight = projectedLeft + projectedWidth - gutter
      }
      let left = parentRect.left + number(parentStyle.borderLeftWidth) + number(parentStyle.paddingLeft)
      let right = parentRect.right - number(parentStyle.borderRightWidth) - number(parentStyle.paddingRight)
      let column: {left: number, right: number} | undefined
      if(themed && body.width > 0) {
        const columnLeft = pageLeft + (hasLeft ? leftWidth + gap : 0), columnRight = pageRight - (hasRight ? rightWidth + gap : 0)
        column = {left: columnLeft, right: columnRight}
        if(parent === document.body || parent.parentElement === document.body && parent.matches("main, article, section")) {
          left = columnLeft + number(parentStyle.paddingLeft) * Number(parent !== document.body)
          right = columnRight - number(parentStyle.paddingRight) * Number(parent !== document.body)
        }
        else if(right - left > columnRight - columnLeft) {
          const center = (left + right) / 2
          left = center - (columnRight - columnLeft) / 2
          right = center + (columnRight - columnLeft) / 2
        }
      }
      if(right <= left) { left = rect.left; right = rect.right }
      const available = Math.max(1, right - left)
      const laneWidth = lanes ? physicalSide === "left" ? leftWidth : rightWidth : length("var(--ww-float-width)", 256)
      const lane = laneWidth + gap
      const preferred = inline?.getPropertyValue("--ww-float-size") || `min(100%, var(--ww-float-width, 256px), ${authoredWidth && authoredWidth !== "auto" ? authoredWidth : "var(--ww-float-width, 256px)"})`
      const minimum = source?.isConnected ? getComputedStyle(source).minWidth : inline?.minWidth || "0px"
      const maximum = inline?.getPropertyValue("max-inline-size") || inline?.maxWidth || "none"
      const fallbackWidth = Math.min(available, number(inline?.width ?? "") || source?.getBoundingClientRect().width || laneWidth)
      // Parents of equal width resolve the same size. Writing the probe's
      // style again would make the style engine repeat the theme's
      // BODY:has([style*=float]) tests over the whole document for each one.
      const widthKey = `${available}|${themed ? laneWidth : ""}|${preferred}|${minimum}|${maximum}|${fallbackWidth}`
      let width = reuse ? measurements.widths?.get(widthKey) : undefined
      if(width === undefined) {
        overlay.style.width = `${available}px`
        probe.style.cssText = probeStyle
        probe.style.position = "static"
        if(themed) probe.style.setProperty("--ww-float-width", `${laneWidth}px`)
        // Native minimums win over the lane's preferred width on the source too.
        probe.style.width = lanes ? `min(${preferred}, ${laneWidth}px)` : preferred
        probe.style.minWidth = minimum
        probe.style.maxWidth = maximum
        const style = getComputedStyle(probe)
        width = probe.getBoundingClientRect().width || Math.max(number(style.minWidth), Math.min(number(style.width) || fallbackWidth, number(maximum) || Infinity))
        if(reuse) (measurements.widths ??= new Map()).set(widthKey, width)
      }
      let height = 0
      if(source?.isConnected) {
        const initial = source.getBoundingClientRect()
        height = initial.height
        if(initial.width && !inline?.height && !inline?.getPropertyValue("block-size") && source.matches("picture, img, video, svg")) {
          const style = getComputedStyle(source), ratio = style.aspectRatio.split("/").map(number)
          const image = source instanceof HTMLImageElement && source.naturalWidth && source.naturalHeight ? source : null
          height = width * (ratio[0] && ratio[1] ? ratio[1] / ratio[0] : image ? image.naturalHeight / image.naturalWidth : initial.height / initial.width)
          height = Math.max(number(style.minHeight), Math.min(height, number(style.maxHeight) || Infinity))
        }
      }
      else if(source && insertionMenuItems.some(item => item.tag === source.localName)) {
        // Only built-in, resource-free insertion templates are measured here.
        // The shadow context shares the document's CSS without touching its DOM.
        const shadow = probe.attachShadow({mode:"open"})
        shadow.adoptedStyleSheets = document.adoptedStyleSheets
        const context = document.createElement("body")
        context.style.cssText = `display:flow-root!important;inline-size:${available}px!important;max-inline-size:none!important;min-block-size:0!important;margin:0!important;padding:0!important;border:0!important`
        const measured = source.cloneNode(true) as HTMLElement
        measured.style.cssText += `;float:${side};--ww-float-size:${width}px;inline-size:${width}px!important;margin:0!important`
        if(measured.matches("picture, img, video, iframe, embed, object")) {
          measured.style.boxSizing = "border-box"
          measured.style.border = "1px solid transparent"
          measured.style.display = "block"
          if(measured.matches("picture, img, video")) measured.style.aspectRatio = "16 / 9"
          measured.querySelectorAll("img:not([src]):not([srcset])").forEach(image => {
            if(image instanceof HTMLElement) image.style.display = "none"
          })
        }
        context.append(measured)
        shadow.append(context)
        height = measured.getBoundingClientRect().height
      }
      if(!height) height = width * 9 / 16
      const result = new DOMRect(lanes ? physicalSide === "left" ? left - lane : right + lane - width
        : themed ? (left + right - width) / 2 : side === "left" ? left : right - width,
        this.floatPreviewTop(container, rect, physicalSide, source, lanes || !themed, measurements), width, height)
      // Siblings share the parent's width and the source's initial dimensions.
      // Resolve CSS lengths once per side/parent, rather than forcing layout for
      // every possible anchor in a long document.
      if(parentRect.width) {
        const geometry = measurements.geometry.get(parent) ?? {}
        geometry[side] = {rect: result, clears: lanes || !themed, physicalSide, column}
        measurements.geometry.set(parent, geometry)
      }
      return result
    }
    finally { if(!reuse) probe.remove() }
  }

  private floatPreviewTop(container: Element, rect: DOMRect, side: "left" | "right", source: Element | undefined, clears: boolean, measurements: FloatPreviewMeasurements) {
    const parent = container.parentElement!
    const number = (value: string) => parseFloat(value) || 0
    let top = rect.top
    // compareDocumentPosition walks the siblings to order two of them, so one
    // call per anchor costs time quadratic in the parent's children. Collect the
    // source's following siblings once per measurement instead.
    if(source?.parentElement === parent && measurements.sourceFollowing?.parent !== parent) {
      const following = new Set<Element>()
      for(let sibling = source.nextElementSibling; sibling; sibling = sibling.nextElementSibling) following.add(sibling)
      measurements.sourceFollowing = {parent, following}
    }
    if(source?.parentElement === parent && measurements.sourceFollowing!.following.has(container)) {
      if(measurements.sourceFlow === undefined) {
        const style = getComputedStyle(source)
        measurements.sourceFlow = null
        if(style.float === "none" && !isOutOfFlow(source)) {
          const sourceRect = source.getBoundingClientRect()
          measurements.sourceFlow = {bottom: sourceRect.bottom, height: sourceRect.height + number(style.marginTop) + number(style.marginBottom)}
        }
      }
      if(measurements.sourceFlow && measurements.sourceFlow.bottom <= rect.top) top -= measurements.sourceFlow.height
    }
    if(clears) {
      let clearance = measurements.clearance.get(parent)
      if(!clearance) {
        clearance = new Map()
        const bottom = {left: -Infinity, right: -Infinity}
        for(const sibling of Array.from(parent.children)) {
          clearance.set(sibling, {...bottom})
          if(sibling === source) continue
          const style = getComputedStyle(sibling), float = style.float
          if(float === "left" || float === "right") bottom[float] = Math.max(bottom[float], sibling.getBoundingClientRect().bottom + number(style.marginBottom))
        }
        measurements.clearance.set(parent, clearance)
      }
      top = Math.max(top, clearance.get(container)?.[side] ?? -Infinity)
    }
    return top
  }

  clearFloatDropPreview(owner: "transfer" | "transformation" | "insertion", keep = false) {
    if(this.floatDropPreviewOwner !== owner) return
    if(!keep) { this.floatDropPreview = null; this.floatDropHit = null }
    const preview = this.editor.appendix.querySelector<HTMLElement>("#◆float-drop-preview")
    if(keep && preview) preview.hidden = true
    else {
      preview?.remove()
      this.floatDropPreviewOwner = null
    }
  }

  private hoverInsertion(hovered: boolean, tag?: string) {
    this.insertionPreviewSource = hovered && tag && insertionMenuItems.some(item => item.tag === tag) ? this.ribbonElement(tag) : undefined
    this.insertionHovered = hovered && this.isEnabled && !this.editor.isEditingLocked
    if(this.insertionHovered && !this.insertionPreviewObserver) {
      this.insertionPreviewObserver = new MutationObserver(() => this.refreshInsertionPreview())
      this.insertionPreviewObserver.observe(document.body, {subtree: true, childList: true, attributes: true})
      this.insertionPreviewResizeObserver = new ResizeObserver(() => this.refreshInsertionPreview())
      this.insertionPreviewResizeObserver.observe(document.body)
    }
    if(!this.insertionHovered) {
      this.insertionPreviewObserver?.disconnect()
      this.insertionPreviewObserver = null
      this.insertionPreviewResizeObserver?.disconnect()
      this.insertionPreviewResizeObserver = null
      this.insertionPreviewTarget = null
    }
    this.refreshInsertionPreview()
  }

  private insertionReplacement() {
    let target = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    if(target) target = figureSelectionTarget(target)
    if(!target && document.getSelection()?.isCollapsed) {
      const paragraph = $.anchorContainer
      const empty = (node: Node): boolean => node instanceof Text ? !node.data.trim()
        : isElement(node) && !node.hasAttribute("is") && (node.localName === "br"
          || isMarkElement(node) && Array.from(node.childNodes).every(empty))
      if(paragraph?.localName === "p" && !paragraph.hasAttribute("is")
        && Array.from(paragraph.childNodes).every(empty)) target = paragraph
    }
    return target?.isConnected && getDocumentRoot().contains(target) && target !== getDocumentRoot() && target !== document.body ? target : null
  }

  private refreshInsertionPreview() {
    const active = this.insertionHovered && !this.editor.isEditingLocked && document.getSelection()?.rangeCount
    const target = active ? this.insertionReplacement() ?? ($.isDocumentSelection ? getDocumentRoot() : null) : null
    const gap = Boolean(active && !target)
    const measured = target
    if(measured !== this.insertionPreviewTarget) {
      if(this.insertionPreviewTarget) this.insertionPreviewResizeObserver?.unobserve(this.insertionPreviewTarget)
      if(measured) this.insertionPreviewResizeObserver?.observe(measured)
      this.insertionPreviewTarget = measured
    }
    if(hasPresentationState(document.body, "insertion-gap-preview") !== gap) setPresentationState(document.body, "insertion-gap-preview", gap)
    let overlay = this.editor.appendix.querySelector<HTMLElement>("#◆insertion-preview")
    if(target) {
      this.clearFloatDropPreview("insertion")
      if(!overlay) {
        overlay = document.createElement("div")
        overlay.id = "◆insertion-preview"
        overlay.setAttribute("part", "insertion-preview")
        overlay.setAttribute("aria-hidden", "true")
        this.editor.addAppendix(overlay)
      }
      if(this.editor.features.transformation.boxTransformed(target)) {
        this.anchors.release(overlay)
        this.positionBoxOverlay(overlay, target)
      }
      else {
        for(const property of ["left", "top", "width", "height", "transform", "transform-origin"]) overlay.style.removeProperty(property)
        this.anchors.bind(overlay, target)
      }
    }
    else {
      if(overlay) this.anchors.release(overlay)
      overlay?.remove()
      this.clearFloatDropPreview("insertion")
    }
  }

  /** Place a command's element inside the active cell. */
  private insertIntoCell(node: Node) {
    const selected = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    const selection = document.getSelection()
    if(!selection?.rangeCount) return false
    const range = selection.getRangeAt(0)
    const cell = cellForNode(selected ?? range.startContainer)
    if(!cell || !cell.isConnected || !getDocumentRoot().contains(cell)
      || atomicEditingContainer(cell, this.editor.schema)) return false
    const scope = this.nestedInsertionSelectionScope()
    if(scope && scope !== cell) return false
    if(!selected && (cellForNode(range.endContainer) !== cell
      || atomicEditingContainer(range.startContainer, this.editor.schema)
      || atomicEditingContainer(range.endContainer, this.editor.schema))) return false
    const nodes = node instanceof DocumentFragment ? Array.from(node.childNodes) : [node]
    const elements = nodes.filter(isElement)
    if(!elements.length) return false
    const table = this.editor.features.table
    const cellSelection = table.hasCellSelection
    const selectedWholeCell = selected === cell || cellSelection && table.selectedCells.length === 1 && table.selectionFocusCell === cell
    const wholeCell = selectedWholeCell || !range.collapsed && range.startContainer === cell && range.startOffset === 0
      && range.endContainer === cell && range.endOffset === cell.childNodes.length
    if(cellSelection && !selectedWholeCell || elements.length !== 1
      || nodes.some(child => child instanceof Text && child.data.trim())
      || nodes.some(child => cell.contains(child) || child.contains(cell))) return true
    if(selected && !wholeCell) {
      this.replaceInsertionElement(node)
      return true
    }
    if(!wholeCell && this.replaceInsertionElement(node)) return true

    const element = elements[0]
    const children = Array.from(cell.childNodes)
    const retained = (child: Node) => child.nodeType === Node.COMMENT_NODE || child.nodeType === Node.PROCESSING_INSTRUCTION_NODE
    const content = children.filter(child => !retained(child))
    const remove = wholeCell || content.every(child => child instanceof Text && !child.data.trim()
      || child instanceof Element && child.matches("br:not([is])")) ? content : []
    // Validate the new element independently of unfamiliar siblings already in the cell.
    if(!this.editor.schema.isContentValid(cell, nodes)) return true
    this.withNormalization(() => {
      if(remove.length) {
        for(const child of nodes) cell.insertBefore(child, remove[0])
        remove.forEach(child => child.remove())
      }
      else if(wholeCell) cell.append(...nodes)
      else {
        const point = range.cloneRange()
        point.collapse(false)
        let child = point.startContainer
        if(child !== cell && !(child instanceof Text && child.parentNode === cell)) {
          // Keep the containing block intact and insert beside it.
          while(child.parentNode && child.parentNode !== cell) child = child.parentNode
          if(child.parentNode === cell) point.setStartAfter(child)
        }
        point.insertNode(node)
      }
      if(cellSelection) table.clearCellSelection(false)
      if(this.insertedWidget(element)) this.editor.features.selection.captureElement(element)
      else $.selectElement(element)
    })
    this.editor.postSelectionPath(true)
    return true
  }

  /** Element insertion replaces a selected host or an empty paragraph. */
  private replaceInsertionElement(node: Node) {
    const target = this.insertionReplacement()
    const nodes = node instanceof DocumentFragment ? Array.from(node.childNodes) : [node]
    const selected = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    if(target !== (selected ? figureSelectionTarget(selected) : null)
      && (!nodes.some(isElement) || nodes.every(isParagraphContent))) return false
    if(!target || !nodes.length || !target.parentElement
      || nodes.some(child => target.contains(child) || child.contains(target))) return false
    if(target.matches("figure:has(> figcaption), table:has(> caption)")) {
      this.replaceCaptionedInsertion(target, nodes)
      return true
    }
    const slot = editableSlotAt(this.editor.schema, target)
    if(slot?.host === target.parentElement && nodes.some(child => child instanceof Text && child.data.trim())) return false
    const children = Array.from(target.parentElement.childNodes)
    children.splice(children.indexOf(target), 1, ...nodes as ChildNode[])
    if(!this.editor.schema.isContentValid(target.parentElement, children)) return false
    const elements = nodes.filter(isElement)
    const replacement = elements.length === 1 && nodes.every(child => isElement(child)
      || child.nodeType === Node.COMMENT_NODE || child instanceof Text && !child.data.trim()) ? elements[0] : null
    const style = this.inlineStyleOf(target)
    const float = floatSideFromStyles(getComputedStyle(target).float, style ?? {getPropertyValue: () => ""}, target.classList)
    const floatSize = style?.getPropertyValue("--ww-float-size")
    const maximum = style?.getPropertyValue("max-width")
    const maximumPriority = style?.getPropertyPriority("max-width")
    this.withNormalization(() => {
      inheritEditableSlot(slot, target.parentElement, nodes)
      target.replaceWith(...nodes)
      if(replacement && float !== "none" && this.setFloat(replacement, float) && (floatSize || maximum)) {
        this.setElementStyles(replacement, {
          ...(floatSize ? {"--ww-float-size": floatSize} : {}),
          ...(maximum ? {"max-width": {value: maximum, priority: maximumPriority === "important" ? "important" as const : "" as const}} : {}),
        })
      }
      const last = nodes.at(-1)!
      const widget = nodes.length === 1 ? this.insertedWidget(last) : null
      if(widget) this.editor.features.selection.captureElement(widget)
      else if(nodes.length === 1 && isElement(last)) $.selectElement(last)
      else this.moveAfterInsertedNode(last)
    })
    this.editor.postSelectionPath(true)
    return true
  }

  /** Replace the content of a captioned host, retaining its authored caption. */
  private replaceCaptionedInsertion(target: Element, nodes: Node[]) {
    const caption = target.localName === "figure" ? this.directFigureCaption(target as HTMLElement)
      : target.localName === "table" ? (target as HTMLTableElement).caption : null
    if(!caption) return false
    const elements = nodes.filter(isElement)
    const single = elements.length === 1 && nodes.every(node => isElement(node)
      || node.nodeType === Node.COMMENT_NODE || node instanceof Text && !node.data.trim()) ? elements[0] : null
    const above = target.localName === "table" ? getComputedStyle(caption).captionSide !== "bottom"
      : caption === target.firstElementChild
    const table = single?.localName === "table" ? single as HTMLTableElement : null
    if(!table && target.localName !== "figure" && !this.editor.allows("wrapFigure", target)) return false
    const figure = target.localName === "figure" && !table ? target
      : table ?? this.createFigureWrapper()
    const parent = target.parentElement!
    const proposed = Array.from(parent.childNodes)
    proposed.splice(proposed.indexOf(target), 1, figure as ChildNode)
    if(figure !== target && !this.editor.schema.isContentValid(parent, proposed)) return false
    this.withNormalization(() => {
      let retained = caption
      const tag = table ? "caption" : "figcaption"
      if(caption.localName !== tag) {
        retained = document.createElement(tag)
        this.copyAuthoredAttributes(caption, retained)
        retained.append(...Array.from(caption.childNodes))
      }
      if(table) {
        // Keep any caption supplied by the replacement too, as caption content.
        if(table.caption && table.caption !== retained) retained.append(...Array.from(table.caption.childNodes))
        table.caption?.remove()
        table.prepend(retained)
        retained.style.setProperty("caption-side", above ? "top" : "bottom")
      }
      else {
        if(target.localName === "table") retained.style.removeProperty("caption-side")
        figure.replaceChildren(...(above ? [retained, ...nodes] : [...nodes, retained]))
      }
      if(figure !== target) {
        this.transferFigurePlacement(target, figure)
        inheritEditableSlot(editableSlotAt(this.editor.schema, target), parent, table ? nodes : [figure])
        if(table) target.replaceWith(...nodes)
        else target.replaceWith(figure)
      }
      this.editor.features.selection.clearSelectedSection()
      $.selectElement(figure)
    })
    this.editor.postSelectionPath(true)
    return true
  }

  private moveCommandInsertionOutsideFloat() {
    const root = getDocumentRoot()
    let target: Element | null = null
    for(let element = $.anchorContainer; element && element !== root; element = element.parentElement) {
      if(floatSideFromStyles(getComputedStyle(element).float, this.inlineStyleOf(element) ?? {getPropertyValue: () => ""}, element.classList) !== "none") target = element
    }
    if(target?.parentElement && root.contains(target)) $.move(target.parentElement, Array.from(target.parentElement.childNodes).indexOf(target) + 1)
  }

  private joinsTextOnDrop(source: Element, node: Node) {
    const target = getContainer(node)
    return source.namespaceURI === "http://www.w3.org/1999/xhtml"
      && source.matches("p, h1, h2, h3, h4, h5, h6") && !source.hasAttribute("is")
      && target?.namespaceURI === source.namespaceURI
      && target.matches("p, h1, h2, h3, h4, h5, h6") && !target.hasAttribute("is")
      && !source.contains(node) && !target.contains(source)
      && !atomicEditingContainer(source, this.editor.schema) && !atomicEditingContainer(node, this.editor.schema)
  }

  private boardDropTarget(event: MouseEvent, source: Element | null): BoardDropTarget | null | undefined {
    const board = this.editor.features.board
    if(!board.boardAt(event.target instanceof Node ? event.target : null) && !board.boardAt(getDocumentRoot())) return undefined
    if(source && (source.isConnected || source === this.nodeDrag?.element)
      && (!board.containingCard(source) || !this.editor.allows("move", source))) return null
    const hit = this.editor.hitTestBeneathAppendix(() => document.elementFromPoint(event.clientX, event.clientY))
    const card = board.containingCard(hit)
    return hit && card && this.editor.allows("insert", card) ? {hit, card} : null
  }

  private dropPoint(event: MouseEvent, boardTarget?: BoardDropTarget) {
    const root = boardTarget?.card ?? getDocumentRoot()
    const hitTest = () => $.pointFromCoords(
      event.clientX, event.clientY, boardTarget?.hit ?? event.target, this.editor.schema, root, root,
    )
    // Host-relayed events can target BODY because elementFromPoint retargets
    // an appendix hit. Trusted events carry the original composed path.
    return !event.isTrusted || isAppendixInteraction(event) ? this.editor.hitTestBeneathAppendix(hitTest) : hitTest()
  }

  // Reuse one live hit test for float and flow placement within this event.
  private dropPointResolver(event: MouseEvent, boardTarget?: BoardDropTarget): () => DropPoint {
    let hit: {point: DropPoint} | undefined
    return () => (hit ??= {point: this.dropPoint(event, boardTarget)}).point
  }

  /** An otherwise empty page has one flow slot, including the caret paragraph
   * retained beside its sole float. Keep that paragraph and authored comments. */
  private emptyFlowReference(source: Element) {
    const root = getDocumentRoot(), parent = source.parentElement
    if(!parent || root !== document.body || !isDocumentFlowChild(source) || this.editor.schema.isPhrasing(source)) return null
    const incidental = (node: Node) => node instanceof Text ? !node.data.trim()
      : node.nodeType === Node.COMMENT_NODE || node.nodeType === Node.PROCESSING_INSTRUCTION_NODE
        || isElement(node) && node.matches("script, style, link, template")
    if(parent !== root && Array.from(root.childNodes).some(node => node !== parent && !incidental(node))) return null
    const peers = Array.from(parent.childNodes).filter(node => node !== source && !incidental(node))
    if(peers.length > 1 || peers.length && (!isEmptyParagraph(peers[0]) || isOutOfFlow(peers[0]))) return null
    return peers[0] && source.compareDocumentPosition(peers[0]) & Node.DOCUMENT_POSITION_PRECEDING ? peers[0] as Element : source
  }

  /** Measure the empty flow with the source absent. The shadow copy contains
   * only native layout shells, never authored content, widgets or resources. */
  private measureEmptyFlowDrop(source: Element, measurement: HTMLElement): FloatDropTargets["emptyFlow"] {
    const reference = this.emptyFlowReference(source)
    if(!reference) return
    const parent = source.parentElement!, root = document.documentElement
    const rootRect = root.getBoundingClientRect(), bodyStyle = getComputedStyle(document.body)
    const host = document.createElement("div")
    host.style.cssText = `all:initial;position:fixed;left:${rootRect.left}px;top:${rootRect.top}px;width:${rootRect.width}px;visibility:hidden;pointer-events:none`
    // Custom properties survive 'all: initial'. Do not inherit the live body's
    // float lanes or conditional body maximum into this independent layout.
    for(const name of Array.from(bodyStyle)) if(name.startsWith("--")) host.style.setProperty(name, "initial")
    const shadow = host.attachShadow({mode:"open"})
    const sheets: CSSStyleSheet[] = []
    for(const sheet of Array.from(document.styleSheets)) {
      if(sheet.disabled) continue
      try {
        const copy = new CSSStyleSheet({media:sheet.media.mediaText})
        copy.replaceSync(Array.from(sheet.cssRules, rule => rule.cssText).join("\n"))
        sheets.push(copy)
      }
      catch { return }
    }
    shadow.adoptedStyleSheets = [...sheets, ...document.adoptedStyleSheets]
    const html = root.cloneNode(false) as HTMLElement
    const rootStyle = getComputedStyle(root)
    for(const name of Array.from(rootStyle)) if(name.startsWith("--")) html.style.setProperty(name, rootStyle.getPropertyValue(name))
    html.style.font = rootStyle.font
    html.style.width = `${rootRect.width}px`
    html.style.margin = "0"
    // The root's measured width already excludes the viewport scrollbar.
    // A nested HTML box must not reserve that gutter a second time.
    html.style.scrollbarGutter = "auto"
    html.style.overflow = "visible"
    const body = document.body.cloneNode(false) as HTMLElement
    const container = parent === document.body ? body : parent.cloneNode(false) as HTMLElement
    const tag = source.localName.includes("-") || source.hasAttribute("is") || source.matches("iframe, object, embed") ? "div" : source.localName
    const slot = document.createElementNS(source.namespaceURI, tag) as HTMLElement
    for(const attribute of Array.from(source.attributes)) {
      if(["id", "class", "style", "width", "height", "viewBox", "preserveAspectRatio"].includes(attribute.name)
        || attribute.name.startsWith("data-")) slot.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    }
    const classPlacement = source.matches(".ww-float-left, .ww-float-right")
    slot.style.setProperty("block-size", "0", "important")
    slot.style.setProperty("min-block-size", "0", "important")
    container.append(slot)
    if(container !== body) body.append(container)
    html.append(body)
    shadow.append(html)
    measurement.append(host)
    try {
      this.applyFloatStyles(slot, "none")
      if(!classPlacement) for(const name of Array.from(slot.style)) if(name === "margin" || name.startsWith("margin-")) slot.style.removeProperty(name)
      const rect = slot.getBoundingClientRect()
      if(!rect.width) return
      const overflow = Math.max(0, html.scrollWidth - html.clientWidth)
      const scrollRange = rootStyle.direction === "rtl" ? [-overflow, 0] as const : [0, overflow] as const
      return {parent, reference, sourceRect:source.getBoundingClientRect(), rect, scrollRange}
    }
    finally { host.remove() }
  }

  private emptyFlowPreviewRect(targets: FloatDropTargets) {
    const empty = targets.emptyFlow
    if(!empty) return null
    // Returning the last float can remove horizontal overflow as well as its
    // lane. Preview the scroll position the resulting document can retain.
    const scrollX = Math.max(empty.scrollRange[0], Math.min(targets.currentScrollX, empty.scrollRange[1]))
    return new DOMRect(empty.rect.left + targets.scrollX - scrollX,
      empty.rect.top + targets.scrollY - targets.currentScrollY, empty.rect.width, 0)
  }

  /** All pointer positions in the empty prose column resolve to the same
   * live boundary. Geometry was captured outside the pointer handler. */
  emptyFlowDropRange(event: MouseEvent, source: Element) {
    const targets = this.floatDropTargets, empty = targets?.emptyFlow
    if(!targets || targets.source !== source || !empty || source.parentElement !== empty.parent
      || this.emptyFlowReference(source) !== empty.reference
      || event.target instanceof Node && source.contains(event.target)) return null
    const x = event.clientX - targets.scrollX + targets.currentScrollX
    const y = event.clientY - targets.scrollY + targets.currentScrollY
    if(x >= empty.sourceRect.left && x < empty.sourceRect.right && y >= empty.sourceRect.top && y < empty.sourceRect.bottom) return null
    const column = targets.flowColumn
    const preview = this.emptyFlowPreviewRect(targets)!
    if(!(event.clientX >= preview.left && event.clientX < preview.right) && !(column && x >= column.left && x < column.right)) return null
    if(!this.allowsInsertionAt([source], empty.parent)) return null
    const range = document.createRange()
    range.setStartBefore(empty.reference)
    range.collapse(true)
    return range
  }

  /** Keep a reachable sibling gap even when adjacent blocks have no margin.
   * Only the edge of a flow box claims this band; gutters remain float targets. */
  private flowEdgeDropPoint(event: MouseEvent, source: Element): DropPoint {
    const targets = this.floatDropTargets
    if(!targets || this.editor.schema.isPhrasing(source)) return
    const x = event.clientX - targets.scrollX + targets.currentScrollX
    const y = event.clientY - targets.scrollY + targets.currentScrollY
    const edges = targets.flowEdges
    let low = 0, high = edges.length
    while(low < high) {
      const middle = (low + high) >> 1
      if(edges[middle].y < y - 12) low = middle + 1
      else high = middle
    }
    for(let index = low; index < edges.length && edges[index].y <= y + 12; index++) {
      const {element, parent, rect, before, y: boundary} = edges[index]
      const inset = Math.min(12, rect.width / 4)
      if(element.parentElement !== parent || !getDocumentRoot().contains(element) || source.contains(element)
        || x < rect.left + inset || x > rect.right - inset || y < rect.top || y > rect.bottom
        || Math.abs(y - boundary) > Math.min(12, rect.height / 4)) continue
      return {node: parent, offset: Array.from(parent.childNodes).indexOf(element) + Number(!before)}
    }
  }

  dropRange(event: MouseEvent, source: Element | null, boardTarget = this.boardDropTarget(event, source)) {
    if(boardTarget === null || source && !getDocumentRoot().contains(source)) return null
    const pointAtDrop = this.dropPointResolver(event, boardTarget)
    const float = source && this.floatDropTarget(event, source, pointAtDrop)
    if(float) {
      const range = document.createRange()
      range.selectNodeContents(float)
      range.collapse(true)
      return range
    }
    return this.contentDropRange(event, source, pointAtDrop, boardTarget)
  }

  private contentDropRange(event: MouseEvent, source: Element | null, pointAtDrop: () => DropPoint, boardTarget?: BoardDropTarget) {
    const range = this.flowDropRange(event, source, pointAtDrop)
    if(range && boardTarget && (!boardTarget.card.contains(range.startContainer)
      || !this.editor.allows("insert", getContainer(range.startContainer)))) return null
    return range
  }

  /** Promote a hit on a slotted descendant to a sibling gap in its widget.
   * Validate the final order, including removal of the moving source, so
   * required fields and named-slot cardinalities remain intact. */
  private widgetSiblingDropRange(event: MouseEvent, source: Element, point: NonNullable<DropPoint>, parent: Element | null = source.parentElement): Range | null | undefined {
    if(!parent || !isContentfulWidget(parent, this.editor.schema) || !parent.contains(point.node)) return undefined
    let offset = point.offset
    if(point.node !== parent) {
      let child: Node = point.node
      while(child.parentNode && child.parentNode !== parent) child = child.parentNode
      if(child.parentNode !== parent || !(child instanceof Element)) return null
      const rect = renderedClientRect(child)
      offset = Array.from(parent.childNodes).indexOf(child) + (event.clientY >= rect.top + rect.height / 2 ? 1 : 0)
    }
    const reference = parent.childNodes[offset] ?? null
    const copy = event.ctrlKey || event.altKey
    if(!copy && (reference === source || reference === source.nextSibling)) return null
    const children = Array.from(parent.childNodes).filter(node => copy || node !== source)
    children.splice(reference ? children.indexOf(reference) : children.length, 0, source)
    if(!this.editor.schema.isContentValid(parent, children) || !this.allowsInsertionAt([source], parent)) return null
    const range = document.createRange()
    range.setStart(parent, offset)
    range.collapse(true)
    return range
  }

  private flowDropRange(event: MouseEvent, source: Element | null, pointAtDrop: () => DropPoint) {
    if(source && (!getDocumentRoot().contains(source) || event.target instanceof Node && source.contains(event.target))) return null
    const empty = source && this.emptyFlowDropRange(event, source)
    if(empty) return empty
    // Overlays such as the selected element's drag surface cover authored
    // content, which native hit testing would otherwise resolve to the appendix.
    // Bound the hit test to the editing root so its geometry fallback also
    // resolves blank space when media leaves no native text caret to hit.
    const root = getDocumentRoot()
    const hit = pointAtDrop()
    const sourceRect = source?.contains(hit?.node ?? null) ? source.getBoundingClientRect() : null
    const overSource = sourceRect && event.clientX >= sourceRect.left && event.clientX < sourceRect.right
      && event.clientY >= sourceRect.top && event.clientY < sourceRect.bottom
    let point = source && !overSource && this.flowEdgeDropPoint(event, source) || hit
    const targets = this.floatDropTargets, column = targets?.flowColumn
    if(source?.contains(point?.node ?? null) && !overSource && source.parentElement && column && targets
      && event.clientX >= column.left + targets.scrollX - targets.currentScrollX
      && event.clientX < column.right + targets.scrollX - targets.currentScrollX) {
      point = {node: source.parentElement, offset: Array.from(source.parentElement.childNodes).indexOf(source)}
    }
    if(!point || !getDocumentRoot().contains(point.node)) return null
    if(source) {
      const widgetGap = this.widgetSiblingDropRange(event, source, point)
      if(widgetGap !== undefined) return widgetGap
      const parent = source.parentElement
      if(parent && isContentfulWidget(parent, this.editor.schema) && !event.ctrlKey && !event.altKey
        && !this.editor.schema.isContentValid(parent, Array.from(parent.childNodes).filter(node => node !== source))) return null
      // Structural widgets excluded from flow can only land in a widget
      // whose explicit content expression accepts them, never in prose.
      if(source.localName.includes("-") && !this.editor.schema.get(source).group?.includes("flow") && !this.editor.schema.isPhrasing(source)) {
        for(let container = point.node instanceof Element ? point.node : point.node.parentElement;
          container && root.contains(container); container = container.parentElement) {
          const gap = this.widgetSiblingDropRange(event, source, point, container)
          if(gap) return gap
        }
        return null
      }
    }
    if(source && !this.allowsInsertionAt([source], point.node)) return null
    const range = document.createRange()
    if(source?.contains(point.node)) return null
    if(source?.localName === "li") {
      const targetItem = getContainer(point.node).closest("li")
      if(targetItem && targetItem !== source && root.contains(targetItem)
        && targetItem.parentElement?.matches("ul, ol, menu") && !atomicEditingContainer(targetItem, this.editor.schema)) {
        const rect = targetItem.getBoundingClientRect()
        if(event.clientY < rect.top + rect.height / 2) range.setStartBefore(targetItem)
        else range.setStartAfter(targetItem)
        range.collapse(true)
        return range
      }
    }
    range.setStart(point.node, point.offset)
    range.collapse(true)
    if(source && !this.joinsTextOnDrop(source, point.node) && !getContainer(point.node).closest("p:not([is])")
      && source.namespaceURI !== MATH_NAMESPACE && !this.editor.schema.isPhrasing(source)) {
      let block = getContainer(point.node)
      while(block !== getDocumentRoot() && this.editor.schema.isPhrasing(block) && block.parentElement) block = block.parentElement
      if(this.isTextBlock(block) && !this.editor.schema.canInsert(block, source, block.childNodes.length)) {
        const rect = block.getBoundingClientRect()
        if(event.clientY < rect.top + rect.height / 2) range.setStartBefore(block)
        else range.setStartAfter(block)
        range.collapse(true)
      }
    }
    return source?.contains(range.startContainer) ? null : range
  }

  private ribbonDropPosition(event: DragEvent, source?: Element): RibbonDropPosition | null {
    if(this.editor.features.graphic.dropPosition(event)) return null
    const target = this.ribbonDropTarget(event)
    if(this.editor.positioning.fullPage && !target) return null
    const nested = target && this.nestedRibbonDropRange(event, target)
    const tag = event.dataTransfer && this.ribbonDragTag(event.dataTransfer)
    const shape = event.dataTransfer && this.ribbonDragShape(event.dataTransfer)
    source ??= shape ? this.editor.features.graphic.createGraphic(shape) : tag ? this.ribbonElement(tag) : this.insertionPreviewSource ?? document.createElement("div")
    const float = !target && this.floatDropTarget(event, source)
    const range = nested ?? (target ? null : float ? document.createRange() : this.dropRange(event, null))
    if(float && range) { range.setStartBefore(float); range.collapse(true) }
    if(!target && !range) return null
    this.editor.doc.syncFromDOM()
    const anchor = this.editor.doc.relativePositionFromDOMPoint(range?.startContainer ?? target!, range?.startOffset ?? 0)
    if(!anchor) return null
    if(!target) return {anchor: relativePositionToJSON(anchor), layout: "document", ...(float ? {float: this.floatSide(float, event.clientX)} : {})}
    const layout = target === document.body ? "canvas" : "slides"
    if(nested) return {anchor: relativePositionToJSON(anchor), layout, nested: true}
    const point = target === document.body ? this.editor.features.canvas.clientPoint(event.clientX, event.clientY)
      : this.editor.positioning.clientPoint(target, event.clientX, event.clientY)
    return {anchor: relativePositionToJSON(anchor), layout, ...point}
  }

  private nestedRibbonDropRange(event: DragEvent, root: HTMLElement) {
    const point = this.editor.hitTestBeneathAppendix(() => {
      const {clientX: x, clientY: y} = event
      const hit = this.ribbonHit(x, y)
      const atomic = atomicEditingContainer(hit ?? null, this.editor.schema)
      const scope = this.nestedInsertionScope(atomic ? atomic.parentElement : hit ?? null)
      if(hit && scope && root.contains(scope)) {
        const matrices = new WeakMap<Element, DOMMatrix>()
        const box = this.editor.features.transformation.orientedBox(scope, matrices)
        if(box) return this.orientedRibbonDropPoint(scope, hit, atomic, box.toLocal, {x, y}, matrices)
      }
      const editRoot = getDocumentRoot()
      const point = $.pointFromCoords(x, y, event.target, this.editor.schema, editRoot, editRoot)
      if(!point || !root.contains(point.node)) return null
      const destination = this.nestedInsertionScope(point.node)
      if(!destination) return null
      // The browser tests the painted shape, including rotation and clipping.
      // A nearest text caret in a different box is not a nested drop target.
      if(this.editor.features.transformation.orientedBox(destination)) return null
      if(event.target instanceof Node && destination.contains(event.target)) return point
      const {left, right, top, bottom} = renderedClientRect(destination)
      return x >= left && x < right && y >= top && y < bottom ? point : null
    })
    if(!point || !root.contains(point.node) || !this.nestedInsertionScope(point.node)) return null
    const range = document.createRange()
    range.setStart(point.node, point.offset)
    range.collapse(true)
    return range
  }

  private ribbonHit(x: number, y: number) {
    const hit = document.elementFromPoint?.(x, y)
    if(hit !== document.body && hit !== document.documentElement) return hit
    // A hit on an appendix control can be retargeted to BODY even when
    // the authored box underneath is still present in the hit stack.
    return document.elementsFromPoint?.(x, y).find(element => element !== document.body
      && document.body.contains(element)) ?? hit
  }

  private orientedRibbonDropPoint(scope: Element, hit: Element, atomic: Element | null, toLocal: DOMMatrix,
    client: {x: number, y: number}, matrices: WeakMap<Element, DOMMatrix>) {
    const point = toLocal.transformPoint(client)
    const boundary = (element: Element, after: boolean) => {
      const parent = element.parentNode!
      return {node: parent, offset: Array.from(parent.childNodes).indexOf(element) + Number(after)}
    }
    if(atomic && scope.contains(atomic) && atomic !== scope) {
      const bounds = this.localDropBounds(atomic, toLocal, matrices)
      const style = getComputedStyle(atomic)
      const after = style.display.startsWith("inline")
        ? (point.x >= bounds.left + bounds.width / 2) !== (style.direction === "rtl")
        : point.y >= bounds.top + bounds.height / 2
      return boundary(atomic, after)
    }

    // Inside authored text, let the browser resolve glyph and line positions.
    // Between rendered blocks, compare their edges in the container's axes.
    const native = document.caretPositionFromPoint?.(client.x, client.y)
    const fallback = !native ? document.caretRangeFromPoint?.(client.x, client.y) : null
    const node = native?.offsetNode ?? fallback?.startContainer
    const offset = native?.offset ?? fallback?.startOffset
    const hasTextPoint = node && offset !== undefined && hit.contains(node)
      && !atomicEditingContainer(node, this.editor.schema)
    if(hasTextPoint && hit !== scope && (this.isTextBlock(hit) || this.editor.schema.isPhrasing(hit))) return {node, offset}
    const summary = hit instanceof HTMLDetailsElement ? hit.querySelector(":scope > summary") : null
    const blocks = Array.from(hit.children)
      .filter(child => !isOutOfFlow(child) && (!this.editor.schema.isPhrasing(child) || child.matches(mediaElementSelector))
        && (!(hit instanceof HTMLDetailsElement) || hit.open || child === summary))
      .map(child => ({child, bounds: this.localDropBounds(child, toLocal, matrices)}))
      .filter(({bounds}) => bounds.width > 0 && bounds.height > 0)
    if(summary && !hit.matches("[open]")) return boundary(summary, true)
    if(hasTextPoint && (node!.parentNode === hit && node instanceof Text
      || blocks.some(({child, bounds}) => child.contains(node!) && point.y >= bounds.top && point.y <= bounds.bottom))) {
      return {node, offset}
    }
    const next = blocks.find(({child, bounds}) => child !== summary && point.y < bounds.top + bounds.height / 2)
    return next ? boundary(next.child, false) : {node: hit, offset: hit.childNodes.length}
  }

  private placeRibbonElements(elements: Element[], target: HTMLElement, point: {x: number, y: number}) {
    const placed = elements.map(element => {
      if(element.namespaceURI !== MATH_NAMESPACE) return element
      const paragraph = document.createElement("p")
      paragraph.append(element)
      return paragraph
    })
    let offset = 0
    for(const element of placed) {
      if(isFreeLayoutItem(element)) {
        const left = placed.length > 1 && element.style.position === "absolute" ? parseFloat(element.style.left) || 0 : 0
        const top = placed.length > 1 && element.style.position === "absolute" ? parseFloat(element.style.top) || 0 : offset
        placeFreeLayoutItem(element, {x: point.x + left, y: point.y + top})
      }
      if(element.parentElement !== target) target.append(element)
      offset += element.getBoundingClientRect().height / (target === document.body ? this.editor.features.canvas.zoom : this.editor.positioning.zoomFor(target)) + freeLayoutItemGap
    }
    centerFreeLayoutItems(placed, ({x, y}) => {
      const local = target === document.body ? this.editor.features.canvas.clientPoint(x, y)
        : this.editor.positioning.clientPoint(target, x, y)
      return {x: point.x - local.x, y: point.y - local.y}
    })
    return placed
  }

  /** Drop placement changes the insertion point and geometry; the existing
   * commands retain ownership of their element-specific editing selection. */
  private insertAtRibbonDrop(position: RibbonDropPosition, insert: (nested: boolean) => void | boolean) {
    if(!this.isEnabled || this.editor.isEditingLocked) return false
    let point: ReturnType<typeof this.editor.doc.domPointFromRelativePosition>
    try { point = this.editor.doc.domPointFromRelativePosition(createRelativePositionFromJSON(position.anchor as Parameters<typeof createRelativePositionFromJSON>[0])) }
    catch { return false }
    const layout = this.editor.features.canvas.active ? "canvas"
      : this.editor.positioning.fullPage || point && this.editor.positioning.surfaceAt(point.node) ? "slides" : "document"
    if(!point || position.layout !== layout || graphicContainerForNode(point.node)) return false
    const nested = position.nested === true
    if(nested && (!this.nestedInsertionScope(point.node) || !this.editor.allows("insert", getContainer(point.node)))) return false
    const target = layout === "document" || nested ? null : point.node
    if(target && (!(target instanceof HTMLElement) || !(layout === "canvas" ? target === document.body : this.editor.positioning.isSurface(target))
      || !Number.isFinite(position.x) || !Number.isFinite(position.y))) return false
    const end = this.editor.doc.beginUndoGroup()
    return this.editor.features.selection.withoutSelectionScroll(() => {
      try {
        const floatTarget = position.float && point.node.childNodes[point.offset]
        const floatParent = floatTarget instanceof Element && this.floatContainer(floatTarget) === floatTarget ? floatTarget.parentElement : null
        const before = target ? Array.from(target.childNodes) : floatParent ? Array.from(floatParent.childNodes) : []
        const range = document.createRange()
        range.setStart(point.node, target ? target.childNodes.length : point.offset)
        range.collapse(true)
        this.editor.features.selection.selectDropRange(range, {scrollIntoView: false})
        const previousPlacement = this.commandPlacement
        this.commandPlacement = Boolean(position.float || nested)
        this.ribbonDropInsertion = true
        try { if(insert(nested) === false) return false }
        finally { this.ribbonDropInsertion = false; this.commandPlacement = previousPlacement }
        if(floatParent && floatTarget instanceof Element && floatTarget.parentElement === floatParent) {
          const added = Array.from(floatParent.children).filter(element => !before.includes(element))
          if(added.length === 1) this.setFloat(added[0], position.float!)
        }
        this.editor.features.selection.processSelection()
        this.editor.features.math.refresh()
        if(target instanceof HTMLElement) {
          const added = Array.from(target.children).filter(element => !before.includes(element))
          if(!added.length) return false
          const placed = this.placeRibbonElements(added, target, {x: position.x!, y: position.y!})
          this.editor.features.layout.placeNewElements(placed)
          this.editor.features.selection.processSelection()
        }
        return true
      }
      finally { end() }
    })
  }

  private async insertRibbonDrop(html: string, position: RibbonDropPosition) {
    if(this.editor.isEditingLocked || position.layout === "graphic") return false
    const generation = this.insertionGeneration
    const migrated = this.editor.features.migration.needsMigration(html) ? await this.editor.features.migration.migrate(html) : html
    if(migrated === null || generation !== this.insertionGeneration || this.editor.isEditingLocked) return false
    return this.insertAtRibbonDrop(position, nested => {
      const flow = position.layout === "document" || nested
      // Freeform roots have no flow content model to repair. Keep saved
      // valid nesting and comments intact while applying import sanitization.
      const {fragment} = this.editor.parseHTMLFragment(migrated, false, flow)
      remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
      return this.insertClipboardFragment(fragment, nested)
    })
  }

  capturePackageInsertion(commandRange?: Range): PackageInsertionSelection | null {
    const selection = document.getSelection()
    const range = commandRange ?? (selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null)
    if(!range || !this.isEnabled || this.editor.isEditingLocked) return null
    const owned = this.editor.features.selection.captureSelectedElement ?? this.editor.features.selection.selectedSectionElement
    if(!commandRange && owned?.isConnected) range.selectNode(owned)
    this.editor.doc.syncFromDOM()
    const start = this.editor.doc.relativePositionFromDOMPoint(range.startContainer, range.startOffset)
    const end = this.editor.doc.relativePositionFromDOMPoint(range.endContainer, range.endOffset)
    if(!start || !end) return null
    const html = range.collapsed ? null : this.editor.serializeClipboardFragment(cloneRangeContents(range)).html
    return {start: relativePositionToJSON(start), end: relativePositionToJSON(end), html, ...(commandRange ? {command: true} : {})}
  }

  private async insertPackageSnippet(html: string, selection: PackageInsertionSelection) {
    if(!this.isEnabled || this.editor.isEditingLocked) return false
    const generation = this.insertionGeneration
    const migrated = this.editor.features.migration.needsMigration(html) ? await this.editor.features.migration.migrate(html) : html
    if(migrated === null || generation !== this.insertionGeneration || this.editor.isEditingLocked) return false
    const resolve = (point: unknown) => this.editor.doc.domPointFromRelativePosition(
      createRelativePositionFromJSON(point as Parameters<typeof createRelativePositionFromJSON>[0]),
    )
    const range = document.createRange()
    try {
      const start = resolve(selection.start), end = resolve(selection.end)
      if(!start || !end) return false
      range.setStart(start.node, start.offset)
      range.setEnd(end.node, end.offset)
    }
    catch { return false }
    if(range.collapsed ? selection.html !== null
      : this.editor.serializeClipboardFragment(cloneRangeContents(range)).html !== selection.html) return false

    const {fragment} = this.editor.parseHTMLFragment(migrated)
    if(!fragment.childNodes.length || !this.allowsInsertionAt(Array.from(fragment.childNodes), range.startContainer)) return false
    if(!selection.command) remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
    const finish = this.editor.doc.beginUndoGroup()
    try {
      this.editor.features.selection.selectDropRange(range, {scrollIntoView: false})
      $.selectRange(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
      if(selection.command) return this.editor.features.insertion.insertCommandFragment(fragment, range)
      return this.editor.positioning.insertCentered(() => this.insertClipboardFragment(fragment, true)) !== false
    }
    finally { finish() }
  }

  /** Create an independent text root before applying text formatting,
   * so a drop does not reformat the existing paragraph under its caret. */
  private insertRibbonTextRoot() {
    const paragraph = document.createElement("p")
    this.insert(paragraph)
    if(paragraph.isConnected) $.move(paragraph)
    return paragraph.isConnected
  }

  /** Replace a selected disclosure with its summary and body in document order. */
  private unwrapDetailsForParagraphInsertion(range: Range, selected: Element | null) {
    if(selected?.matches("ul, ol, dl, menu, li, dt, dd")) return false
    const origin = selected ?? getContainer(range.startContainer)
    const owner = origin.closest("details, ul, ol, dl, menu")
    if(!(owner instanceof HTMLDetailsElement) || owner.hasAttribute("is")
      || !owner.isConnected || atomicEditingContainer(owner, this.editor.schema)) return false
    if(selected !== owner && (!owner.contains(range.startContainer) || !owner.contains(range.endContainer))) return false
    const selection = document.getSelection()
    const anchor = selection?.anchorNode, focus = selection?.focusNode
    const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
    const summary = Array.from(owner.children).find(child => child.localName === "summary" && child.namespaceURI === owner.namespaceURI)
    const result: Node[] = []
    let paragraph: HTMLParagraphElement | null = null
    for(const child of Array.from(owner.childNodes)) {
      if(child === summary) {
        const start = result.length
        for(const node of Array.from(summary.childNodes)) {
          if(isElement(node) && !this.isInlineClipboardNode(node) && !isAtomicEditingElement(node, this.editor.schema)) {
            result.push(node)
            paragraph = null
          }
          else {
            if(!paragraph) {
              paragraph = document.createElement("p")
              result.push(paragraph)
            }
            paragraph.append(node)
          }
        }
        if(result.length === start) result.push(document.createElement("p"))
        const firstSummaryBlock = result.slice(start).find(isElement)!
        for(const attribute of Array.from((cloneWithoutEditorMarkers(summary, false) as Element).attributes)) {
          if(!firstSummaryBlock.hasAttributeNS(attribute.namespaceURI, attribute.localName)) firstSummaryBlock.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
        }
        paragraph = null
      }
      else if(child.nodeType === Node.COMMENT_NODE || isElement(child) && !this.isInlineClipboardNode(child)) {
        result.push(child)
        paragraph = null
      }
      else {
        if(!paragraph) {
          paragraph = document.createElement("p")
          result.push(paragraph)
        }
        paragraph.append(child)
      }
    }
    if(!result.some(isElement)) result.push(document.createElement("p"))
    const first = result.find(isElement)!
    const authored = cloneWithoutEditorMarkers(owner, false) as Element
    for(const attribute of Array.from(authored.attributes)) {
      if(attribute.namespaceURI === null && attribute.name === "open") continue
      if(!first.hasAttributeNS(attribute.namespaceURI, attribute.localName)) first.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
    }
    owner.replaceWith(...result)
    if(selection && anchor?.isConnected && focus?.isConnected && owner !== anchor && owner !== focus
      && selected !== owner) {
      const clamp = (node: Node, offset: number) => Math.min(offset, node instanceof Text ? node.length : node.childNodes.length)
      selection.setBaseAndExtent(anchor, clamp(anchor, anchorOffset), focus, clamp(focus, focusOffset))
    }
    else $.move(first)
    return true
  }

  /** Converts the live selection before falling back to ordinary insertion.
   * Validate the exact split on an inert DOM first, so unsupported shapes
   * leave authored content untouched. A claimed but invalid conversion is
   * handled as a no-op rather than replacing the selection. */
  convertInsertion(tag: string) {
    const wrapping = tag === "details" || isSectionName(tag)
    if((!wrapping && !/^(p|h[1-6]|ul|ol|table)$/.test(tag))
      || this.ribbonDropInsertion || this.editor.positioning.active) return false
    const selection = document.getSelection()
    if(!selection?.rangeCount || this.editor.isEditingLocked) return false
    if(tag === "figure" && !this.editor.allows("wrapFigure", this.editor.features.selection.selectedOrCapturedElement)) return true
    const range = selection.getRangeAt(0).cloneRange()
    const root = getDocumentRoot()
    if(!this.insertionPlacementCheck(range.startContainer, true, this.boardHeadingSelection(range))([document.createElement(tag)])) return true
    if($.excludedFlowElements.length && !$.selectedElement && !this.editor.features.selection.captureSelectedElement) return true
    if(!root.contains(range.startContainer) || !root.contains(range.endContainer)
      || atomicEditingContainer(range.startContainer, this.editor.schema)
      || atomicEditingContainer(range.endContainer, this.editor.schema)) return true

    if(tag === "p" && (this.unwrapDetailsForParagraphInsertion(range, this.editor.features.selection.captureSelectedElement ?? $.selectedElement ?? null)
      || this.editor.features.list.unwrapSelectionToParagraphs())) return true

    if((tag === "ul" || tag === "ol") && !this.editor.features.selection.captureSelectedElement
      && this.editor.features.list.convertActiveList(tag)) return true

    if(/^h[1-6]$/.test(tag) && (getContainer(range.startContainer).closest("li, dt, dd")
      || getContainer(range.endContainer).closest("li, dt, dd"))) return true
    const captured = this.editor.features.selection.captureSelectedElement
    if(range.collapsed && !captured && this.insertionReplacement()) return false
    if(captured) range.selectNode(captured)
    else if(range.collapsed) {
      let container = getContainer(range.startContainer)
      if(!wrapping && (!/^(p|h[1-6])$/.test(tag) || !container.matches("p, h1, h2, h3, h4, h5, h6"))) {
        container = container.closest("ul, ol, table") ?? container
      }
      if(container === root || container === document.body || !container.parentElement) return false
      range.selectNode(container)
    }
    else if(tag === "ul" || tag === "ol") {
      // List insertion formats the text blocks touched by the selection. A
      // text range ending inside a block must not leave a split paragraph on
      // either side of the list. Restrict expansion to sibling text blocks;
      // other structures retain the general conversion behavior below.
      const blockAt = (node: Node) => getContainer(node).closest("p, h1, h2, h3, h4, h5, h6")
      const first = blockAt(range.startContainer), last = blockAt(range.endContainer)
      const parent = first?.parentNode ?? last?.parentNode
      const validBlock = (block: Element | null) => !block || block.parentNode === parent
        && this.isTextBlock(block) && !atomicEditingContainer(block, this.editor.schema)
      if(parent && validBlock(first) && validBlock(last)
        && (first || range.startContainer === parent) && (last || range.endContainer === parent)) {
        const atEdge = (node: Node, offset: number, block: Element, end: boolean) => {
          while(node !== block) {
            const length = node instanceof Text ? node.length : node.childNodes.length
            if(offset !== (end ? length : 0)) return false
            const parent = node.parentNode
            if(!parent) return false
            const index = Array.from(parent.childNodes).indexOf(node as ChildNode)
            node = parent
            offset = index + (end ? 1 : 0)
          }
          return offset === (end ? block.childNodes.length : 0)
        }
        const startsAfterFirst = first && first !== last && atEdge(range.startContainer, range.startOffset, first, true)
        const endsBeforeLast = last && first !== last && atEdge(range.endContainer, range.endOffset, last, false)
        if(first) {
          if(startsAfterFirst) range.setStartAfter(first)
          else range.setStartBefore(first)
        }
        if(last) {
          if(endsBeforeLast) range.setEndBefore(last)
          else range.setEndAfter(last)
        }
        if(range.collapsed) return true
      }
    }
    // Never split a widget host through a text range. Whole hosts can be
    // wrapped in disclosures without touching their internals.
    for(const element of root.querySelectorAll("*")) {
      if(!isAtomicEditingElement(element, this.editor.schema) || !range.intersectsNode(element)) continue
      const nodeRange = document.createRange()
      nodeRange.selectNode(element)
      if(range.compareBoundaryPoints(Range.START_TO_START, nodeRange) > 0
        || range.compareBoundaryPoints(Range.END_TO_END, nodeRange) < 0) return true
    }
    const preview = cloneRangeContents(range)
    if(preview.childNodes.length === 1 && preview.firstElementChild?.localName === tag) return true
    if(!wrapping && Array.from(preview.childNodes).some(node => isElement(node)
      && !node.matches("p, h1, h2, h3, h4, h5, h6, ul, ol, table")
      && !this.isInlineClipboardNode(node))) return false

    const convert = (fragment: DocumentFragment) => {
      const owner = fragment.ownerDocument
      const output = owner.createDocumentFragment()
      const make = (name: string, source?: Element) => {
        const element = owner.createElement(name)
        if(source) this.copyAuthoredAttributes(source, element)
        return element
      }
      if(wrapping) {
        const wrapper = tag === "figure" ? this.createFigureWrapper(owner) : make(tag)
        if(tag === "details") {
          wrapper.append(make("summary"))
          wrapper.setAttribute("open", "")
        }
        wrapper.append(fragment)
        output.append(wrapper)
        return output
      }
      const convertedHeadings = new WeakSet<Element>()
      if(tag === "ul" || tag === "ol") {
        for(const child of Array.from(fragment.children)) {
          const heading = child.matches("h1, h2, h3, h4, h5, h6")
          const prepared = this.editor.features.list.prepareItemContent(child)
          if(heading && prepared !== child) convertedHeadings.add(prepared)
        }
      }
      // List items and table cells become text units. Keep their contents,
      // including nested lists, comments, and unfamiliar flow elements.
      const source = fragment.childNodes.length === 1 && isElement(fragment.firstChild) ? fragment.firstChild : undefined
      const units: Node[] = []
      for(const node of Array.from(fragment.childNodes)) {
        if(isElement(node) && node.matches("ul, ol")) {
          for(const child of Array.from(node.childNodes)) {
            if(isElement(child) && child.matches("li")) {
              const unit = make("div", child)
              unit.append(...Array.from(child.childNodes))
              units.push(unit)
            }
            else units.push(child)
          }
        }
        else if(isElement(node) && node.matches("table")) {
          const collect = (parent: Element) => {
            for(const child of Array.from(parent.childNodes)) {
              if(isElement(child) && child.matches("thead, tbody, tfoot, tr")) collect(child)
              else if(isElement(child) && child.matches("td, th, caption")) {
                const unit = make("div", child)
                unit.append(...Array.from(child.childNodes))
                units.push(unit)
              }
              else units.push(child)
            }
          }
          collect(node)
        }
        else units.push(node)
      }
      const wrapper = tag === "ul" || tag === "ol" || tag === "table" ? make(tag, source?.matches("ul, ol, table") ? source : undefined) : null
      const body = tag === "table" ? make("tbody") : wrapper
      if(wrapper && body !== wrapper) wrapper.append(body!)
      if(wrapper) output.append(wrapper)
      let inline: Element | null = null
      const hasBlocks = units.some(unit => isElement(unit) && !this.isInlineClipboardNode(unit))
      for(const unit of units) {
        if(!wrapper && isElement(unit) && unit.localName === "div") {
          let run: Element | null = null
          const children = Array.from(unit.childNodes)
          let first = true
          for(const child of children) {
            if(isElement(child) && child.matches("p, h1, h2, h3, h4, h5, h6")) {
              const text = make(tag, unit)
              if(!first) text.removeAttribute("id")
              first = false
              this.copyAuthoredAttributes(child, text)
              text.append(...Array.from(child.childNodes))
              output.append(text)
              run = null
            }
            else if((isElement(child) && !this.isInlineClipboardNode(child)) || child.nodeType === Node.COMMENT_NODE) {
              output.append(child)
              run = null
            }
            else {
              if(!run) {
                run = make(tag, unit)
                if(!first) run.removeAttribute("id")
                first = false
                output.append(run)
              }
              run.append(child)
            }
          }
          if(!children.length) output.append(make(tag, unit))
          continue
        }
        if(unit.nodeType === Node.COMMENT_NODE || hasBlocks && unit instanceof Text && !unit.data.trim()) {
          (body ?? output).append(unit)
          continue
        }
        const block = isElement(unit) && !this.isInlineClipboardNode(unit)
        let target: Element
        if(block || !inline) {
          target = make(wrapper ? tag === "table" ? "td" : "li" : tag, block && (!wrapper || unit.localName === "div") ? unit : undefined)
          if(tag === "table") {
            const row = make("tr")
            row.append(target)
            body!.append(row)
          }
          else (body ?? output).append(target)
          inline = block ? null : target
        }
        else target = inline
        if(block && unit.matches("p, h1, h2, h3, h4, h5, h6")) {
          if(wrapper && tag !== "table" && unit.matches("p") && !convertedHeadings.has(unit)) {
            this.editor.features.list.appendItemContent(target, unit)
          }
          else if(wrapper) target.append(unit)
          else target.append(...Array.from(unit.childNodes))
        }
        else if(block && unit.localName === "div") {
          target.append(...Array.from(unit.childNodes))
        }
        else target.append(unit)
      }
      if(!wrapper && source?.matches("ul, ol, table") && output.firstElementChild) {
        const attributes = make(tag, source).attributes
        const target = output.firstElementChild
        for(const attribute of Array.from(attributes)) {
          if(!target.hasAttributeNS(attribute.namespaceURI, attribute.localName)) {
            target.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
          }
        }
      }
      return output
    }
    const apply = (point: Range, editingRoot: Element) => {
      let context = point.commonAncestorContainer instanceof Element
        ? point.commonAncestorContainer : point.commonAncestorContainer.parentElement
      const marks: Element[] = []
      while(context && isMarkElement(context)) { marks.push(context); context = context.parentElement }
      const contents = point.extractContents()
      for(const mark of marks) {
        const wrapper = cloneWithoutEditorMarkers(mark, false) as Element
        wrapper.removeAttribute("id")
        wrapper.append(...Array.from(contents.childNodes))
        contents.append(wrapper)
      }
      const fragment = convert(contents)
      const nodes = Array.from(fragment.childNodes)
      if(!nodes.length) return null
      const block = getContainer(point.startContainer)
      const affected = new Set<Element>()
      if(block === editingRoot || isDocumentRoot(block)
        || point.startContainer === block && (!this.isTextBlock(block) || block.matches("li, td, th, dt, dd"))) {
        point.insertNode(fragment)
        affected.add(block)
      }
      else {
        const parent = block.parentElement
        if(!parent) return null
        const offset = this.splitTextLikePoint(block, point)
        const right = this.cloneSplitContinuation(block)
        right.removeAttribute("id")
        this.appendSplitContent(block, right, Array.from(block.childNodes).slice(offset), false)
        if(Array.from(block.childNodes).some(node => !isDistributionPI(node))) block.after(...nodes)
        else block.replaceWith(...nodes)
        if(right.childNodes.length) nodes.at(-1)!.after(right)
        affected.add(parent)
      }
      for(const node of nodes) if(isElement(node)) {
        affected.add(node)
        if(node.parentElement) affected.add(node.parentElement)
        node.querySelectorAll("*").forEach(element => {
          if(!atomicEditingContainer(element, this.editor.schema)) affected.add(element)
        })
      }
      return {nodes, affected}
    }
    const simulation = this.cloneRangeIn(root, range)
    if(!simulation) return false
    try {
      const result = apply(simulation.range, simulation.root)
      if(!result || [...result.affected].some(element => {
        const unknown = this.editor.schema.get("#unknownelement")
        if(this.editor.schema.get(element) === unknown || Boolean(isAtomicEditingElement(element, this.editor.schema))) return false
        const children = Array.from(element.childNodes).filter(child => child.nodeType !== Node.COMMENT_NODE && !(child instanceof Text && !child.data.trim())).map(child => isElement(child)
          && this.editor.schema.get(child) === unknown ? document.createElement("span") : child)
        return !this.editor.schema.isContentValid(element, children)
      })) return true
    }
    catch { return true }
    this.hoverInsertion(false)
    this.withNormalization(() => {
      const result = apply(range, root)
      const first = result?.nodes.find(isElement)
      if(first) {
        if(captured) this.editor.features.selection.selectElement(first)
        if(tag === "details") $.move(first.firstElementChild!)
        else this.moveToStart(first)
        if(captured) this.editor.features.selection.processSelection()
      }
    })
    return true
  }

  private createRibbonElement(tag: string) {
    const element = this.ribbonElement(tag)
    if(!this.allowsInsertionAt([element])) return
    if(this.commandPlacement && this.insertIntoCell(element)) return
    if(this.convertInsertion(tag)) return
    if(tag === "table") this.editor.features.table.actions.insertTable({type: "insertTable", rows: 2, columns: 2})
    else if(tag === "details" && this.commandPlacement) {
      this.insert(element)
      if(element.isConnected) $.move(element.firstElementChild!)
    }
    else if(tag === "details") this.editor.features.list.actions.insertDetails({type: "insertDetails"})
    else if(tag === "svg") this.editor.features.graphic.actions.insertGraphic({type: "insertGraphic"})
    else if(isMediaType(tag)) this.editor.features.media.actions.insertMedia({type: "insertMedia", media: tag})
    else if(tag === "math") {
      if(this.editor.positioning.active && !this.insertRibbonTextRoot()) return
      this.editor.features.math.actions.insertMath({type: "insertMath"})
    }
    else if(tag === "ul" || tag === "ol") {
      this.editor.features.list.insertList(tag)
    }
    else if(isBlockFormatTag(tag)) {
      if(this.insertRibbonTextRoot()) this.actions.setBlockType({type: "setBlockType", tag})
    }
    else this.insertHTML(element.outerHTML)
  }

  private insertRibbonCommand(action: string, position: RibbonDropPosition) {
    if(!ribbonElementInsertionAction(action)) return false
    return this.insertAtRibbonDrop(position, nested => {
      if(action.startsWith("element:")) this.createRibbonElement(action.slice("element:".length))
      else if(action.startsWith("insert-graphic-shape:")) {
        const shape = action.slice("insert-graphic-shape:".length)
        if(isGraphicShapeType(shape)) this.insertDroppedGraphic(this.editor.features.graphic.createGraphic(shape))
      }
      else if(action.startsWith("insert-math:")) {
        if(position.layout !== "document" && !nested && !this.insertRibbonTextRoot()) return
        this.editor.features.math.actions.insertMath({type: "insertMath", structure: action.slice("insert-math:".length)})
      }
      else {
        const [, tag, style] = action.split(":")
        if(tag === "ul" || tag === "ol") {
          this.editor.features.list.insertList(tag)
          this.editor.features.list.actions.setListStyle({type: "setListStyle", listType: tag, style})
        }
      }
    })
  }

  private drop(event: DragEvent) {
    if(!this.acceptsDrop(event)) return
    event.preventDefault()
    let dropped = false
    let floated = false
    try {
      const data = event.dataTransfer!
      if(data.types.includes(graphicShapeDragType)) {
        const detail = readGraphicShapeDrag(data)
        if(!detail) return
        const graphic = this.editor.features.graphic.createGraphic(detail.shape, detail.paint)
        const position = this.ribbonDropPosition(event, graphic)
        if(position) dropped = this.insertAtRibbonDrop(position, () => this.insertDroppedGraphic(graphic))
        return
      }
      if(Array.from(data.types).includes(ribbonInsertionDragType)) {
        const action = data.getData(ribbonInsertionDragType)
        const tag = this.ribbonDragTag(data)
        if(tag && this.replaceDroppedMedia(this.ribbonElement(tag), event)) {
          dropped = true
          return
        }
        const position = (ribbonInsertionAction(action) || ribbonElementInsertionAction(action))
          && this.ribbonDropPosition(event)
        if(!position) return
        if(ribbonElementInsertionAction(action)) dropped = this.insertRibbonCommand(action, position)
        else if(data.getData("text/html")) {
          // Already available content follows the same native transfer path as
          // elements. Only installation and remote snippet fetching need the host.
          void this.insertRibbonDrop(data.getData("text/html"), position).catch(error => console.error(error))
          dropped = true
        }
        else {
          this.editor.postHostMessage({type: "editor-ribbon-drop", action, position})
          dropped = true
        }
        return
      }
      const ribbonTag = this.ribbonDragTag(data)
      if(ribbonTag) {
        if(this.replaceDroppedMedia(this.ribbonElement(ribbonTag), event)) {
          dropped = true
          return
        }
        const position = this.ribbonDropPosition(event)
        if(position) dropped = this.insertAtRibbonDrop(position, () => this.createRibbonElement(ribbonTag))
        return
      }
      // Only this live drag session can bypass import processing. An external
      // application cannot grant trust merely by supplying our MIME type.
      const source = this.nodeDrag?.token === data.getData(this.dragType) ? this.nodeDrag.element : null
      const boardTarget = this.boardDropTarget(event, source)
      if(boardTarget === null) return
      if(source && this.replaceDroppedMedia(source, event, event.ctrlKey || event.altKey, boardTarget)) {
        dropped = true
        return
      }
      const range = this.dropRange(event, source, boardTarget)
      if(!range) return
      if(source) {
        const sourceParent = source.parentElement
        const inserted = event.ctrlKey || event.altKey ? cloneWithoutEditorMarkers(source, true, {inert: true}) : source
        if(inserted !== source) remapPastedAuthoredIds(inserted, document, undefined, this.editor.features.widget.isWidget)
        if(inserted.namespaceURI === MATH_NAMESPACE && inserted.localName === "math" && inserted.getAttribute("display") !== "block") this.editor.features.math.adaptToPlacement(inserted, range.startContainer)
        const slide = this.editor.positioning.surfaceAt(range.startContainer)
        const container = this.floatDropHit?.container
        if(slide) {
          const placed = this.placeRibbonElements([inserted], slide, this.editor.positioning.clientPoint(slide, event.clientX, event.clientY))
          if(inserted !== source) this.editor.features.layout.placeNewElements(placed)
        }
        else if(container) {
          const side = this.floatSide(container, event.clientX)
          this.clearDropSelection()
          floated = this.placeFloat(inserted, container, side)
        }
        else {
          if(sourceParent && range.startContainer === sourceParent && isContentfulWidget(sourceParent, this.editor.schema)) {
            const reference = sourceParent.childNodes[range.startOffset] ?? null
            const parent = sourceParent as HTMLElement & {moveBefore?: (node: Node, before: Node | null) => void}
            if(inserted === source && typeof parent.moveBefore === "function") parent.moveBefore(inserted, reference)
            else sourceParent.insertBefore(inserted, reference)
          }
          else if(this.joinsTextOnDrop(source, range.startContainer)) {
            // Move the live children so inline formatting, comments and widgets
            // survive without nesting or splitting either text block.
            const fragment = document.createDocumentFragment()
            fragment.append(...Array.from(inserted.childNodes))
            if(fragment.childNodes.length) range.insertNode(fragment)
            if(inserted === source) source.remove()
            range.collapse(false)
            $.move(range.startContainer, range.startOffset)
          }
          else if(getContainer(range.startContainer).closest("p:not([is])") && !isParagraphContent(inserted)) {
            $.move(range.startContainer, range.startOffset)
            this.insertBlocks([inserted])
          }
          else range.insertNode(inserted)
          if(range.startContainer !== sourceParent || !isContentfulWidget(sourceParent, this.editor.schema)) this.clearDropFloat(inserted)
        }
        if(inserted !== source && !slide) this.editor.features.layout.placeNewElements([inserted])
        if(getDocumentRoot().contains(inserted)) $.selectElement(inserted)
        if(inserted === source && sourceParent?.matches("figure:not([is])") && source.parentElement !== sourceParent) this.editor.normalizeSurroundingElements(sourceParent)
      }
      else {
        const files = this.attachmentFiles(data)
        if(files.length) {
          event.stopImmediatePropagation()
          this.insertTransferredAttachments(files, false, range, event)
          dropped = true
          return
        }
        const {html, text} = clipboardTransferContent(data)
        if(html && this.editor.features.migration.needsMigration(html)) {
          $.move(range.startContainer, range.startOffset)
          void this.#insertMigratedClipboardContent(html, event)
          dropped = true
          return
        }
        if(!html && !text) return
        const fragment = this.#clipboardContentToFragment(html, text)
        if(!fragment.childNodes.length) return
        $.move(range.startContainer, range.startOffset)
        this.insertDroppedFragment(fragment, event, range)
      }
      dropped = true
    }
    finally {
      this.endNodeDrag(!dropped, !floated)
      if(floated) {
        // BODY's column width tokens follow the new float. Written with the
        // drop, they are synchronized together with it. Left to the queued
        // refresh, they are a second shared change, which asks for a second
        // refresh of the same selection.
        this.editor.features.layout.refresh()
        this.editor.features.selection.queueSelectionRefresh()
      }
      else this.editor.features.selection.withoutSelectionScroll(() => this.editor.features.selection.processSelection())
    }
  }

  private insertDroppedFragment(fragment: DocumentFragment, event: MouseEvent, range: Range) {
    const media = fragment.childNodes.length === 1 ? fragment.firstElementChild : null
    if(media && this.replaceDroppedMedia(media, event)) return
    remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
    const slide = this.editor.positioning.surfaceAt(range.startContainer)
    if(slide) {
      // Reuse freeform import and placement, preserving each imported subtree.
      const point = this.editor.positioning.clientPoint(slide, event.clientX, event.clientY)
      range.selectNodeContents(slide); range.collapse(false)
      this.editor.features.selection.selectDropRange(range, {scrollIntoView: false})
      const before = Array.from(slide.children)
      this.insertClipboardFragment(fragment)
      const added = Array.from(slide.children).filter(element => !before.includes(element))
      const placed = this.placeRibbonElements(added, slide, point)
      this.editor.features.layout.placeNewElements(placed)
      return
    }
    const element = fragment.childNodes.length === 1 ? fragment.firstChild : null
    const container = isElement(element) && element.namespaceURI !== MATH_NAMESPACE ? this.floatDropTarget(event, element) : null
    if(container && isElement(element) && this.placeFloat(element, container, this.floatSide(container, event.clientX))) $.selectElement(element)
    else {
      const elements = Array.from(fragment.children)
      this.insertClipboardFragment(fragment)
      for(const element of elements) if(element.isConnected) this.clearDropFloat(element)
    }
  }

  private mediaReplacementTarget(event: MouseEvent, source: Element, boardTarget = this.boardDropTarget(event, source)) {
    if(boardTarget === null) return null
    const content = source.matches(mediaElementSelector) ? source : captionedFigureContent(source)
    if(!content?.matches(mediaElementSelector) || source.hasAttribute("is")
      || source.isConnected && (!getDocumentRoot().contains(source) || atomicEditingContainer(source.parentElement, this.editor.schema))) return null
    const media = this.editor.features.media
    let target = media.mediaDropTarget(event as DragEvent)
    if(!target && this.ribbonSurfaceDrag(event as DragEvent)) {
      const hit = this.editor.hitTestBeneathAppendix(() => this.ribbonHit(event.clientX, event.clientY))
      target = media.mediaDropTarget(event as DragEvent, hit)
    }
    if(!target?.matches(mediaElementSelector) || !getDocumentRoot().contains(target) || target.hasAttribute("is")) return null
    const box = this.editor.features.transformation.orientedBox(target)
    const rect = target.getBoundingClientRect()
    const {width, height} = box ?? rect
    const point = box ? box.toLocal.transformPoint({x: event.clientX, y: event.clientY})
      : {x: event.clientX - rect.left, y: event.clientY - rect.top}
    const edge = Math.min(12, height / 4)
    // Keep the existing before/after gap targets at the media's block edges.
    if(width > 0 && height > 0 && (point.x < 0 || point.x >= width || point.y < edge || point.y >= height - edge)) return null
    if(source !== content) {
      const figure = target.closest("figure")
      if(figure && captionedFigureContent(figure) === target) target = figure
    }
    const parent = target.parentElement
    if(!parent || source.contains(target) || target.contains(source)) return null
    if(boardTarget && (!boardTarget.card.contains(parent) || !this.editor.allows("insert", parent))) return null
    const copy = event.ctrlKey || event.altKey || !source.isConnected
    const children = Array.from(parent.childNodes).filter(node => copy || node !== source)
    children.splice(children.indexOf(target), 1, source)
    // Native media share HTML's phrasing/flow placement. Keep authored IMG,
    // EMBED and OBJECT nodes intact instead of requiring schema conversion.
    if(!this.editor.schema.allowsPlacement(parent, [source])
      || (source !== content || isContentfulWidget(parent, this.editor.schema)) && !this.editor.schema.isContentValid(parent, children)) return null
    const sourceParent = source.parentElement
    if(!copy && sourceParent && sourceParent !== parent && isContentfulWidget(sourceParent, this.editor.schema)
      && !this.editor.schema.isContentValid(sourceParent, Array.from(sourceParent.childNodes).filter(node => node !== source))) return null
    return target
  }

  private replaceDroppedMedia(source: Element, event: MouseEvent, copy = false, boardTarget?: BoardDropTarget) {
    const target = this.mediaReplacementTarget(event, source, boardTarget)
    if(!target) return false
    const sourceParent = source.parentElement
    const inserted = copy ? cloneWithoutEditorMarkers(source, true) : source
    if(!inserted.isConnected) remapPastedAuthoredIds(inserted, document, target, this.editor.features.widget.isWidget)
    const parent = target.parentElement! as Element & {moveBefore?: (node: Node, before: Node | null) => void}
    if(inserted.isConnected && typeof parent.moveBefore === "function") parent.moveBefore(inserted, target)
    else parent.insertBefore(inserted, target)
    this.clearDropFloat(inserted)
    this.transferFigurePlacement(target, inserted)
    target.remove()
    $.selectElement(inserted)
    if(!copy && sourceParent?.matches("figure:not([is])") && source.parentElement !== sourceParent) this.editor.normalizeSurroundingElements(sourceParent)
    return true
  }

  createFigureWrapper(owner = document) {
    const figure = owner.createElement("figure")
    // Authoring assigns stable IDs during synchronization. The reader needs
    // an identity at creation time so Undo can recognize its own wrapper.
    if(this.editor.options.reader) figure.id = `ww${crypto.randomUUID()}`
    return figure
  }

  private activeFigure() {
    const target = this.captionTarget()
    return target?.localName === "figure" ? target as HTMLElement : null
  }

  private directFigureCaption(figure: HTMLElement) {
    return Array.from(figure.children).find(child => child.localName === "figcaption") as HTMLElement | undefined
  }

  getFigureState(): FigureSelectionState | null {
    const figure = this.activeFigure()
    return figure ? {hasCaption: Boolean(this.directFigureCaption(figure))} : null
  }

  private captionTarget() {
    let target = this.editor.features.selection.selectedSectionElement ?? this.styleTarget
    if(isViewportDocument(target)) return null
    const {board, slides} = this.editor.features
    const root = board.active ? board.containingCard(target)
      : slides.active ? slides.containingSlide(target) : getDocumentRoot()
    if(!root || target === root || !root.contains(target)) return null
    let captioned = target.closest("figure:not([is]), table:not([is])")
    while(captioned && captioned.parentElement !== root) captioned = captioned.parentElement?.closest("figure:not([is]), table:not([is])") ?? null
    if(captioned?.parentElement === root) target = captioned
    if(target.matches("caption, figcaption, hr, h1, h2, h3, h4, h5, h6")) return null
    if(target.parentElement !== root || slideLayoutRole(target)) return null
    return target.matches("figure, table") || this.editor.allows("wrapFigure", target) ? target : null
  }

  getCaptionPosition(): "none" | "above" | "below" | null {
    const target = this.captionTarget()
    if(!target) return null
    if(target.localName === "table") {
      const caption = (target as HTMLTableElement).caption
      return !caption ? "none" : getComputedStyle(caption).captionSide === "bottom" ? "below" : "above"
    }
    if(target.localName !== "figure") return "none"
    const caption = this.directFigureCaption(target as HTMLElement)
    return !caption ? "none" : caption === target.firstElementChild ? "above" : "below"
  }

  getCaptionAlignment(): "left" | "center" | "right" | null {
    const target = this.captionTarget()
    const caption = target?.localName === "table" ? (target as HTMLTableElement).caption
      : target?.localName === "figure" ? this.directFigureCaption(target as HTMLElement) : null
    if(!caption) return null
    const style = getComputedStyle(caption)
    if(style.textAlign === "center" || style.textAlign === "right" || style.textAlign === "left") return style.textAlign
    return (style.textAlign === "end") !== (style.direction === "rtl") ? "right" : "left"
  }

  cycleCaption() {
    const position = this.getCaptionPosition()
    if(position === null || this.editor.isEditingLocked) return false
    if(position === "none") return this.setCaption("below", "left", {preserveSelection: true})
    const alignments = ["left", "center", "right"] as const
    const next = (alignments.indexOf(this.getCaptionAlignment() ?? "left") + 1) % 3
    return this.setCaption("below", alignments[next], {preserveSelection: true})
  }

  setCaption(position: "none" | "above" | "below", alignment?: "left" | "center" | "right", {preserveSelection = false} = {}) {
    if(this.editor.isEditingLocked) return false
    let target = this.captionTarget()
    if(!target || !target.parentNode || !this.editor.allows("style", target)) return false
    if(position !== "none" && target.matches("figure") && !this.editor.schema.hasFigureContent(Array.from(target.childNodes))) return false
    const captured = this.editor.features.selection.captureSelectedElement
    const selected = captured ?? $.selectedElement ?? target
    const end = this.editor.doc.beginUndoGroup()
    let focusCaption: HTMLElement | null = null
    try {
      if(target.localName === "table") {
        const table = target as HTMLTableElement
        if(position === "none") table.caption?.remove()
        else {
          const caption = table.caption ?? table.createCaption()
          caption.style.setProperty("caption-side", position === "above" ? "top" : "bottom")
          focusCaption = caption
        }
        this.editor.features.table.clearCellSelection(false)
      }
      else if(position === "none") {
        if(target.localName !== "figure") return false
        const figure = target
        const singleContent = captionedFigureContent(figure)
        const content = Array.from(figure.children).find(child => child.localName !== "figcaption")
        for(const caption of Array.from(figure.children).filter(child => child.localName === "figcaption")) {
          if(!caption.hasChildNodes()) caption.remove()
          else {
            const paragraph = document.createElement("p")
            for(const [name, value] of Object.entries(elementAttributeState(caption, null).attributes)) paragraph.setAttribute(name, value)
            paragraph.append(...Array.from(caption.childNodes))
            caption.replaceWith(paragraph)
          }
        }
        if(content) this.transferFigurePlacement(figure, content)
        if(singleContent) this.transferFigureDecoration(figure, singleContent)
        const nodes = Array.from(figure.childNodes)
        figure.replaceWith(...nodes)
        target = content ?? (nodes.find(node => node instanceof Element) as Element | undefined) ?? null
      }
      else {
        if(target.localName !== "figure") {
          const content = target
          const figure = this.createFigureWrapper()
          content.before(figure)
          figure.append(content)
          this.transferFigurePlacement(content, figure)
          target = figure
        }
        const existingCaption = this.directFigureCaption(target as HTMLElement)
        const caption = existingCaption ?? document.createElement("figcaption")
        position === "above" ? target.prepend(caption) : target.append(caption)
        const content = !existingCaption && captionedFigureContent(target)
        if(content) this.transferFigureDecoration(content, target)
        focusCaption = caption
      }
      if(focusCaption) {
        if(alignment) focusCaption.style.setProperty("text-align", alignment)
        if(!this.editor.options.reader) this.editor.features.head.ensureCaptionEnumeration()
      }
      this.editor.features.selection.clearSelectedSection()
      if(preserveSelection && selected.isConnected) {
        if(captured) this.editor.features.selection.captureElement(selected)
        else this.editor.features.selection.selectElement(selected)
      }
      else if(focusCaption?.isConnected) this.editor.features.selection.selectElement(focusCaption)
      else if(target?.isConnected) this.editor.features.selection.selectElement(target)
      else this.editor.features.selection.processSelection()
      this.editor.postSelectionPath()
      return true
    }
    finally { end() }
  }

  private transferFigurePlacement(from: Element, to: Element) {
    const source = this.inlineStyleOf(from), destination = this.inlineStyleOf(to)
    if(source && destination) {
      // A captioned text block has one width: the figure owns its resize
      // constraints until it is unwrapped. Keep widget/media sizing on the host.
      const text = "p:not([is]), h1:not([is]), h2:not([is]), h3:not([is]), h4:not([is]), h5:not([is]), h6:not([is])"
      const size = from.matches(text) || to.matches(text) ? ["width", "min-width", "max-width", "inline-size", "min-inline-size", "max-inline-size"] : []
      const margins = Array.from(source).filter(property => ["margin-left", "margin-right", "margin-inline", "margin-inline-start", "margin-inline-end"].includes(property))
      for(const property of ["float", "clear", "position", "top", "right", "bottom", "left", "inset", "z-index", "--ww-float-size", "--ww-full-width-size", ...size, ...margins]) {
        const value = source.getPropertyValue(property)
        if(!value) continue
        destination.setProperty(property, value, source.getPropertyPriority(property))
        source.removeProperty(property)
      }
      if(!source.length) from.removeAttribute("style")
    }
    for(const name of ["ww-float-left", "ww-float-right", "ww-float-none", "ww-float-sticky", "ww-full-width"]) {
      if(!from.classList.contains(name)) continue
      from.classList.remove(name)
      to.classList.add(name)
    }
    if(!from.classList.length) from.removeAttribute("class")
  }

  /** A box preset decorates the figure. Intrinsic sizing and crop belong to
   * the content. */
  private transferFigureDecoration(from: Element, to: Element) {
    if(!this.editor.allows("style", from) || !this.editor.allows("style", to)) return false
    const source = this.inlineStyleOf(from), destination = this.inlineStyleOf(to)
    if(!source || !destination) return false
    const properties = Array.from(source).filter(property => figureDecorationProperty.test(property))
    for(const property of properties) {
      if(!destination.getPropertyValue(property)) {
        destination.setProperty(property, source.getPropertyValue(property), source.getPropertyPriority(property))
      }
      source.removeProperty(property)
    }
    if(properties.length && !source.length) from.removeAttribute("style")
    return properties.length > 0
  }

  addFigureCaption(position: "before" | "after") {
    const figure = this.activeFigure()
    if(this.editor.isEditingLocked || !figure || !this.editor.allows("style", figure) || this.directFigureCaption(figure)) return false
    const caption = document.createElement("figcaption")
    if(!this.editor.schema.hasFigureContent(Array.from(figure.childNodes))) return false
    position === "before" ? figure.prepend(caption) : figure.append(caption)
    const content = captionedFigureContent(figure)
    if(content) this.transferFigureDecoration(content, figure)
    this.editor.features.head.ensureCaptionEnumeration()
    this.editor.features.selection.clearSelectedSection(figure)
    $.move(caption)
    this.editor.features.selection.processSelection()
    return true
  }

  editFigureCaption() {
    const figure = this.activeFigure()
    if(!figure) return false
    const caption = this.directFigureCaption(figure)
    if(!caption) return false
    this.editor.features.selection.clearSelectedSection(figure)
    $.move(caption)
    this.editor.features.selection.processSelection()
    return true
  }

  private activeHeadingGroup() {
    const selected = $.selectedElement
    const anchor = $.anchor
    const element = selected ?? (anchor ? getContainer(anchor) : null)
    if(!isElement(element) || isDocumentRoot(element)) return null
    return (element.matches("hgroup") ? element : element.closest("hgroup")) as HTMLElement | null
  }

  getHeadingGroupState(): HeadingGroupSelectionState | null {
    const group = this.activeHeadingGroup()
    if(!group) return null
    const heading = Array.from(group.children).find(child => /^h[1-6]$/.test(child.localName)) ?? null
    const children = Array.from(group.children)
    const headingIndex = heading ? children.indexOf(heading) : -1
    return {
      heading: heading?.localName as HeadingGroupSelectionState["heading"] ?? null,
      beforeCount: children.filter((child, index) => child.localName === "p" && headingIndex >= 0 && index < headingIndex).length,
      afterCount: children.filter((child, index) => child.localName === "p" && (headingIndex < 0 || index > headingIndex)).length,
    }
  }

  private directHeading(group: HTMLElement) {
    return Array.from(group.children).find(child => /^h[1-6]$/.test(child.localName)) as HTMLElement | undefined
  }

  setHeadingGroupLevel(level: HeadingGroupSelectionState["heading"]) {
    if(!level) throw new TypeError("A heading group requires a heading level")
    if(this.editor.features.board.active) return
    const group = this.activeHeadingGroup()
    if(!group) return
    const heading = this.directHeading(group)
    if(!heading) {
      const created = document.createElement(level)
      group.prepend(created)
      $.move(created)
      return
    }
    if(heading.localName === level) return
    // Read the selection first: moving the children collapses live ranges
    // inside them to the old heading.
    const selection = document.getSelection()
    const saved = selection?.anchorNode && selection.focusNode
      && (heading.contains(selection.anchorNode) || heading.contains(selection.focusNode))
      ? {anchorNode: selection.anchorNode, anchorOffset: selection.anchorOffset, focusNode: selection.focusNode, focusOffset: selection.focusOffset}
      : null
    const replacement = document.createElement(level)
    this.copyAuthoredAttributes(heading, replacement)
    replacement.append(...Array.from(heading.childNodes))
    heading.replaceWith(replacement)
    if(selection && saved) {
      const anchorNode = saved.anchorNode === heading ? replacement : saved.anchorNode
      const focusNode = saved.focusNode === heading ? replacement : saved.focusNode
      const length = (node: Node) => node instanceof CharacterData ? node.length : node.childNodes.length
      if(anchorNode.isConnected && focusNode.isConnected) selection.setBaseAndExtent(
        anchorNode, Math.min(saved.anchorOffset, length(anchorNode)),
        focusNode, Math.min(saved.focusOffset, length(focusNode)),
      )
    }
  }

  addHeadingGroupText(position: "before" | "after") {
    const group = this.activeHeadingGroup()
    if(!group) return
    let heading = this.directHeading(group)
    if(!heading) {
      heading = document.createElement("h1")
      group.prepend(heading)
    }
    const paragraph = document.createElement("p")
    if(position === "before") heading.before(paragraph)
    else {
      const following = Array.from(group.children).filter(child => child.localName === "p" && child.compareDocumentPosition(heading!) & Node.DOCUMENT_POSITION_PRECEDING)
      const lastFollowing = following.at(-1)
      if(lastFollowing) lastFollowing.after(paragraph)
      else heading.after(paragraph)
    }
    $.move(paragraph)
  }

  /** Copies all authored attributes, excluding transient editor marker
   * classes, to a newly created replacement element. */
  private copyAuthoredAttributes(source: Element, target: Element) {
    Array.from(source.attributes).forEach(attribute => {
      if(attribute.name !== "class") {
        if(attribute.namespaceURI) target.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
        else target.setAttribute(attribute.name, attribute.value)
        return
      }
      const classes = authoredClassValue(attribute.value)
      if(classes) target.setAttribute("class", classes)
    })
  }

  /** The single connected authored element targeted by element-style commands.
   * Resolve this immediately before every read or mutation: retained selection
   * endpoints may have been replaced by native, widget, or remote DOM edits.
   * With no authored selection, BODY is the editing target; document styles
   * are redirected to HTML when they are read or written. */
  get styleTarget(): Element {
    const body = document.body
    const root = getDocumentRoot(body)
    const inAuthoredBody = (element: Element | null | undefined): element is Element => Boolean(
      element?.isConnected && (element === body || body.contains(element)),
    )

    const selectedCell = this.editor.features.table.selectionFocusCell
    if(inAuthoredBody(selectedCell)) return selectedCell

    const captured = this.editor.features.selection.captureSelectedElement
    if(inAuthoredBody(captured)) return figureSelectionTarget(captured)

    const selectedSection = this.editor.features.selection.selectedSectionElement
    if(inAuthoredBody(selectedSection)) return selectedSection

    const focusedWidget = focusedWidgetHost()
    if(inAuthoredBody(focusedWidget) && !isContentfulWidget(focusedWidget, this.editor.schema)) return focusedWidget

    const selection = document.getSelection()
    if(!selection?.anchorNode || !selection.focusNode || selection.rangeCount === 0) return root
    const selectedElement = $.selectedElement
    if(inAuthoredBody(selectedElement)) {
      if($.exactSelectedElement === selectedElement) return selectedElement
      const summary = selectedElement.closest("details:not([is]) > summary")
      if(summary && !atomicEditingContainer(selectedElement, this.editor.schema)) return summary.parentElement!
      return figureSelectionTarget(selectedElement)
    }
    const inBody = (node: Node) => node === body || body.contains(node)
    const range = selection.getRangeAt(0)
    if(!inBody(selection.anchorNode) || !inBody(selection.focusNode)) {
      // A live selection outside authored content is equivalent to having no
      // document selection for element styling.
      return root
    }

    const common = range.commonAncestorContainer
    if(common === document || common === document.documentElement || common === body) return root
    const container = getContainer(common)
    const summary = container.closest("details:not([is]) > summary")
    if(summary && !atomicEditingContainer(container, this.editor.schema)) return summary.parentElement!
    const popupPart = container.closest("button[popovertarget], [popover]")
    if(inAuthoredBody(popupPart) && ["toggle", "content"].includes(popupElementRole(popupPart) ?? "")) return popupPart
    return inAuthoredBody(container) ? container.matches("caption, figcaption") ? container.parentElement ?? container : container : body
  }

  /** Edit toolbox styles use the selected table/cell, board content, or the
   * direct container below the nearest contentful widget or Document. */
  get topLevelStyleTarget(): Element | null {
    const root = this.widgetEditingScope(this.styleTarget) ?? (this.editor.positioning.bounded
      ? this.editor.positioning.surfaceAt(this.styleTarget) ?? getDocumentRoot() : getDocumentRoot())
    if(!this.editor.features.selection.isCaptureSelection && $.isGapSelection && $.anchor === root) return null
    let target = this.styleTarget
    const figure = target.closest("figure:not([is])")
    if(figure && root.contains(figure)) return figure
    if(["toggle", "content"].includes(popupElementRole(target) ?? "")) return target
    if(target.matches("details:not([is])")) return target
    // A selected image inside a disclosure or table cell has its own effects.
    // Styling its container would also filter or decorate the surrounding content.
    const selected = this.editor.features.selection.captureSelectedElement ?? $.selectedElement ?? null
    const image = selected?.closest("details:not([is]), td, th") && atomicEditingContainer(selected, this.editor.schema)
    if(image?.matches(":is(img, picture):not([is])") && root.contains(image)) return image
    // Table and cell selections keep their scope inside sections and templates.
    const cell = cellForNode(target)
    if(cell && !atomicEditingContainer(cell, this.editor.schema)) return cell
    if(target instanceof HTMLTableElement) return target
    const column = this.editor.features.board.active ? this.editor.features.board.containingColumn(target) : null
    if(column) {
      // Keep column controls available while editing its heading, but honor
      // explicit selections and the live editing target inside a card.
      return this.editor.features.board.containingCard(target)
        || this.editor.features.selection.captureSelectedElement
        || this.editor.features.selection.selectedSectionElement || $.selectedElement ? target : column
    }
    if(target === document.body || target === root) {
      const selection = document.getSelection()
      if(!selection?.rangeCount) return root
      const common = selection.getRangeAt(0).commonAncestorContainer
      target = common instanceof Element ? common : common.parentElement ?? root
    }
    if(!target.isConnected || !root.contains(target)) return root
    while(target !== root && target.parentElement !== root) {
      if(!target.parentElement) return root
      target = target.parentElement
    }
    return target
  }

  get topLevelStyleTargets(): Element[] {
    const target = this.topLevelStyleTarget
    if(!target) return []
    const root = this.widgetEditingScope(this.styleTarget) ?? (this.editor.positioning.bounded
      ? this.editor.positioning.surfaceAt(this.styleTarget) ?? getDocumentRoot() : getDocumentRoot())
    if(target !== root || $.selectedElement === root || $.selectedElement === document.body || !$.ranges.length || $.range.collapsed) return [target]
    const ranges = $.flowRanges.filter(range => root.contains(range.startContainer) && root.contains(range.endContainer))
    if(!ranges.length) return [target]
    // A range across siblings has the root as its common ancestor, but its
    // styles belong to the selected children rather than the whole document.
    return Array.from(root.children).filter(element => $.includesNode(element)
      && ranges.some(range => this.rangeOverlapsContent(range, element)))
  }

  private rangeOverlapsContent(range: Range, element: Element) {
    // Native selections can include a paragraph separator and stop at the
    // start of the next block. Intersecting that block's shell selects no content.
    return range.intersectsNode(element)
      && !isPointAtBoundary(element, range.endContainer, range.endOffset, "start")
      && !isPointAtBoundary(element, range.startContainer, range.startOffset, "end")
  }

  private inlineStyleOf(element: Element | null): CSSStyleDeclaration | null {
    const style = (element as (Element & {style?: CSSStyleDeclaration}) | null)?.style
    return style && typeof style.setProperty === "function"? style: null
  }

  private documentStyleTarget(target: Element): Element {
    return documentLayoutMode() === "document" && (target === document.body || isDocumentRoot(target))
      ? document.documentElement : target
  }

  /** Whether an element is an authored, text-bearing editing block. Contentful
   * widget ancestors expose their light DOM to ordinary paragraph formatting. */
  isTextBlock(element: Element): element is HTMLElement {
    const root = getDocumentRoot()
    if(element === root || element === document.body || isSectionElement(element)) return false
    for(let ancestor: Element | null = element; ancestor && ancestor !== root; ancestor = ancestor.parentElement) {
      if((ancestor.localName.includes("-") || ancestor.hasAttribute("is")
        || this.editor.schema.get(ancestor).group?.includes("widget"))
        && (ancestor === element || !isContentfulWidget(ancestor, this.editor.schema))) return false
    }
    return this.editor.schema.isBlock(element)
  }

  /** Resolves the deepest text blocks covered by the live selection. A
   * collapsed caret uses its nearest block; a structural range returns every
   * leaf block it intersects, never their common section/list container. */
  private selectedTextBlocks() {
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode || !selection.focusNode) return []

    const selected = $.selectedElement
    if(selected) return this.isTextBlock(selected) ? [selected] : []

    if(selection.isCollapsed) {
      const root = getDocumentRoot()
      let element: Element | null = getContainer(selection.anchorNode)
      while(element && element !== root) {
        if(this.isTextBlock(element)) return [element]
        element = element.parentElement
      }
      return []
    }

    const range = selection.getRangeAt(0)
    const candidates = Array.from(document.body.querySelectorAll("*"))
      .filter((element): element is HTMLElement => {
        if(!$.includesNode(element) || !this.isTextBlock(element)) return false
        try {
          return this.rangeOverlapsContent(range, element)
        }
        catch {
          return false
        }
      })
    return candidates.filter(candidate => !candidates.some(
      other => other !== candidate && candidate.contains(other),
    ))
  }

  /** Changes only the selected text blocks' element type, moving their live
   * children and retaining all authored attributes. Invalid replacements are
   * skipped independently so irregular surrounding DOM is never rebuilt. */
  private canReplaceTextBlock(block: Element, candidate: Element) {
    if(this.editor.schema.canReplace(block, candidate)) return true
    const parent = block.parentElement
    if(!parent) return false
    // An unfamiliar but valid sibling can make the whole parent unverifiable
    // to the installed schema. Neutralize only those unknown sibling types,
    // then require both the existing and proposed local content shapes to be
    // valid. This retains ordered/selector constraints such as UL and ADDRESS.
    const unknown = this.editor.schema.get("#unknownelement")
    const children = Array.from(parent.childNodes).map(node => (
      isElement(node) && this.editor.schema.get(node) === unknown
        ? document.createElement("span")
        : node
    ))
    const index = Array.from(parent.childNodes).indexOf(block)
    if(index < 0 || !this.editor.schema.isContentValid(parent, children)) return false
    const proposed = [...children]
    proposed[index] = candidate
    return this.editor.schema.isContentValid(parent, proposed)
  }

  setBlockType(tag: BlockFormatTag, selectionType?: ElementSelectionType) {
    if(!isBlockFormatTag(tag)) throw new TypeError(`Unsupported block format '${tag}'`)
    if(!selectionType) this.ensureTextBlock()
    const blocks = selectionType ? this.selectedElementsOfType(selectionType).filter(block => this.isTextBlock(block)) : this.selectedTextBlocks()
    const selection = document.getSelection()
    const saved = selection?.anchorNode && selection.focusNode ? {
      anchorNode: selection.anchorNode,
      anchorOffset: selection.anchorOffset,
      focusNode: selection.focusNode,
      focusOffset: selection.focusOffset,
    } : null
    const replacements = new Map<Node, Element>()

    const count = this.withNormalization(() => blocks.reduce((converted, block) => {
      if(block.localName === tag || !block.isConnected
        || this.editor.features.board.active && /^h[1-6]$/.test(block.localName) && /^h[1-6]$/.test(tag)
        || /^h[1-6]$/.test(tag) && block.closest("li, dt, dd")) return converted
      const candidate = document.createElement(tag)
      this.copyAuthoredAttributes(block, candidate)
      if(!this.editor.schema.isContentValid(candidate, Array.from(block.childNodes).filter(node => node.nodeType !== Node.COMMENT_NODE))
        || !this.canReplaceTextBlock(block, candidate)) {
        return converted
      }

      const replacement = document.createElement(tag)
      this.copyAuthoredAttributes(block, replacement)
      replacement.append(...Array.from(block.childNodes))
      block.replaceWith(replacement)
      replacements.set(block, replacement)
      return converted + 1
    }, 0))

    if(saved && selection) {
      const anchorNode = replacements.get(saved.anchorNode) ?? saved.anchorNode
      const focusNode = replacements.get(saved.focusNode) ?? saved.focusNode
      if(anchorNode.isConnected && focusNode.isConnected) {
        const maximumOffset = (node: Node) => node.nodeType === Node.TEXT_NODE
          ? (node as Text).length
          : node.childNodes.length
        selection.setBaseAndExtent(
          anchorNode, Math.min(saved.anchorOffset, maximumOffset(anchorNode)),
          focusNode, Math.min(saved.focusOffset, maximumOffset(focusNode)),
        )
      }
    }
    return count
  }

  private boardStyleHeading(target: Element) {
    const heading = this.boardHeadingSelection()
    return heading && (heading.parentElement === target || heading.contains(target)) ? heading : null
  }

  /** Resolve declarations shared by the style controls and their commands. */
  private stylePropertyTarget(target: Element, name: string, wholeFigure = false) {
    if(wholeFigure && paragraphStylePropertyNameSet.has(name)) {
      const heading = this.boardStyleHeading(target)
      if(heading) return heading
    }
    if(themeAccentProperties.includes(name) && (target === document.documentElement || target === document.body || isDocumentRoot(target))) return document.documentElement
    if(wholeFigure && target.matches("figure:not([is])")) return target
    if(target.matches("figure:not([is])") && target.querySelector(":scope > figcaption")
      && ["rotate", "scale", "translate", "transform", "transform-origin"].includes(name)) {
      return captionedFigureContent(target)
    }
    if(target.matches("td, th") && ["table-layout", "border-collapse", "border-spacing", "caption-side"].includes(name)) {
      return tableForNode(target)
    }
    if(!["object-fit", "object-position", "image-rendering", "clip-path", "object-view-box"].includes(name)) return target
    if(target.localName === "figure") {
      const media = Array.from(target.children).filter(child => child.matches("picture, img, video"))
      if(media.length === 1) target = media[0]
    }
    return target.localName === "picture" ? target.querySelector(":scope > img") : target
  }

  getStyleState(properties: string[] = [], target: Element | null = this.styleTarget, includeSelection = true, wholeFigure = false): ElementStyleState {
    const cells = includeSelection && this.editor.features.table.hasCellSelection ? this.editor.features.table.selectedCells : []
    if(includeSelection && (cells.length || $.isMultiElementSelection)) {
      return this.getElementsStyleState(properties, cells.length ? cells : $.selectedElements)
    }
    const viewportTarget = target
    if(target) target = this.documentStyleTarget(target)
    const style = this.inlineStyleOf(target)
    if(!target || !style) {
      return {
        target: null,
        inline: {},
        hasInlineStyles: false,
        authoredProperties: [],
        computed: {},
        context: {display: "", parentDisplay: ""},
      }
    }

    const inline: Record<string, ElementStyleDeclaration> = {}
    const content = wholeFigure ? captionedFigureContent(target) : null
    const legacy = this.inlineStyleOf(content)
    const legacyProperties = legacy ? Array.from(legacy).filter(name => figureDecorationProperty.test(name)) : []
    const readInline = (name: string, source: CSSStyleDeclaration) => ({
      value: source.getPropertyValue(name),
      priority: source.getPropertyPriority(name) === "important" ? "important" as const : "" as const,
    })
    const boardHeading = wholeFigure ? this.boardStyleHeading(target) : null
    const scopedHeading = boardHeading !== target ? boardHeading : null
    const belongsToTarget = (name: string) => !scopedHeading || !paragraphStylePropertyNameSet.has(name)
    if(legacy) for(const name of legacyProperties) inline[name] = readInline(name, legacy)
    for(const name of Array.from(style).filter(belongsToTarget)) {
      inline[name] = readInline(name, style)
    }
    const declarationsByTarget = new Map<Element, Map<string, {value: string, priority: "" | "important"}>>()
    const declarationsFor = (element: Element) => {
      let declarations = declarationsByTarget.get(element)
      if(!declarations) {
        declarations = authoredStyleDeclarations(element.getAttribute("style") ?? "")
        declarationsByTarget.set(element, declarations)
      }
      return declarations
    }
    const scopedProperties = scopedHeading ? [...declarationsFor(scopedHeading).keys()].filter(name => !belongsToTarget(name)) : []
    const targetProperties = [...declarationsFor(target).keys()].filter(belongsToTarget)
    const authoredProperties = [...new Set([...legacyProperties, ...targetProperties, ...scopedProperties])]
    const requested = [...new Set([...properties.filter(name => typeof name === "string" && name.trim()), ...scopedProperties])]
    // CSSOM may enumerate border sides rather than the aggregate control's
    // property. Read requested shorthand values from the same inline style.
    for(const name of requested) {
      const propertyTarget = this.stylePropertyTarget(target, name, wholeFigure)
      const propertyStyle = propertyTarget ? this.inlineStyleOf(propertyTarget) : null
      const value = propertyStyle?.getPropertyValue(name) ?? ""
      const authoredValue = propertyTarget
        ? declarationsFor(propertyTarget).get(name)
        : undefined
      if(propertyTarget !== target) delete inline[name]
      if(authoredValue !== undefined) inline[name] = {
        value: authoredValue.value,
        priority: authoredValue.priority,
      }
      else if(value) inline[name] = {value, priority: propertyStyle?.getPropertyPriority(name) === "important" ? "important" : ""}
      else if(legacy && figureDecorationProperty.test(name) && legacy.getPropertyValue(name)) inline[name] = readInline(name, legacy)
    }
    const computedStyle = getComputedStyle(target)
    const computed = Object.fromEntries(requested.map(name => {
      const propertyTarget = this.stylePropertyTarget(target, name, wholeFigure)
      return [name, propertyTarget === target ? computedStyle.getPropertyValue(name)
        : propertyTarget ? getComputedStyle(propertyTarget).getPropertyValue(name) : ""]
    }))
    const paragraphProperties = requested.filter(name => paragraphStylePropertyNameSet.has(name))
    const blocks = includeSelection && paragraphProperties.length ? this.selectedTextBlocks() : []
    paragraphProperties.forEach(name => {
      if(!blocks.length) return
      delete inline[name]
      const declarations = blocks.map(block => {
        const blockStyle = this.inlineStyleOf(block)
        return {
          value: blockStyle?.getPropertyValue(name) ?? "",
          priority: blockStyle?.getPropertyPriority(name) === "important" ? "important" as const : "" as const,
        }
      })
      const firstDeclaration = declarations[0]
      if(firstDeclaration.value && declarations.every(declaration => (
        declaration.value === firstDeclaration.value && declaration.priority === firstDeclaration.priority
      ))) inline[name] = firstDeclaration

      const values = blocks.map(block => getComputedStyle(block).getPropertyValue(name))
      computed[name] = values.every(value => value === values[0]) ? values[0] : ""
    })
    const parentDisplay = target.parentElement? getComputedStyle(target.parentElement).display: ""
    const boardRole = boardLayoutRole(target)
    const movable = this.floatContainer(target) === target
    const margins = target.computedStyleMap?.()
    const alignment = alignmentFromStyles({
      marginLeft: style.marginLeft || margins?.get("margin-left")?.toString() || "",
      marginRight: style.marginRight || margins?.get("margin-right")?.toString() || "",
    })
    return {
      target: {localName: target.localName, namespaceURI: target.namespaceURI,
        fillViewport: Boolean(viewportTarget && isViewportDocument(viewportTarget)),
        canFillViewport: Boolean(!this.editor.options.reader && viewportTarget && this.editor.features.template.canFillViewport(viewportTarget)),
        ...(boardRole ? {boardRole} : {}),
        ...(["toggle", "content"].includes(popupElementRole(target) ?? "") ? {popupRole: popupElementRole(target) as "toggle" | "content"} : {}),
        placement: this.editor.features.layout.getPlacementState(target),
        grouping: this.editor.features.board.groupingState(target),
        spatialGrouping: includeSelection ? this.editor.features.transformation.groupingState([target]) : undefined,
        canMoveUp: movable && target.previousElementSibling !== null,
        canMoveDown: movable && target.nextElementSibling !== null,
        alignment,
        fullWidth: target.classList.contains("ww-full-width"),
        canFullWidth: this.editor.features.layout.canSetFullWidth(target),
        floatSticky: target.classList.contains("ww-float-sticky"),
        ...(target.matches(".ww-float-left, .ww-float-right, .ww-float-none")
          ? {float: floatSideFromStyles(computedStyle.float, style, target.classList)} : {}),
        ...(isDocumentRoot(target) || target === document.body || target === document.documentElement && documentLayoutMode() === "document"
          ? {documentRoot: true as const} : {})},
      inline,
      hasInlineStyles: target.hasAttribute("style") || legacyProperties.length > 0 || scopedProperties.length > 0,
      authoredProperties,
      computed,
      context: {display: computedStyle.display, parentDisplay, positioning: this.editor.positioning.active,
        floatLeftForcedRight: computedStyle.getPropertyValue("--ww-responsive-float").trim() === "right",
        floatRightInFlow: computedStyle.getPropertyValue("--ww-responsive-float").trim() === "none"},
    }
  }

  getElementsStyleState(properties: string[] = [], elements: Element[], wholeFigure = false) {
    if(!elements.length) return this.getStyleState(properties, null, false)
    const styles = elements.map(element => this.getStyleState(properties, element, false, wholeFigure))
    const target = styles[0].target
    const grouping = $.isMultiElementSelection ? $.selectedElements : elements.length === 1 ? elements : []
    return {...styles[0], target: target && {...target, spatialGrouping: this.editor.features.transformation.groupingState(grouping)},
      inline: commonValues(styles.map(state => state.inline)),
      hasInlineStyles: styles.some(state => state.hasInlineStyles),
      authoredProperties: [...(styles[0].authoredProperties ?? [])].filter(name => styles.every(state => state.authoredProperties?.includes(name))),
      computed: commonValues(styles.map(state => state.computed))}
  }

  /** Live authored elements and containers addressed by the current selection. */
  selectedEditingElements(): Element[] {
    const root = getDocumentRoot()
    const elements = new Set<Element>()
    const addContainer = (element: Element | null, explicit = false) => {
      const atomic = atomicEditingContainer(element, this.editor.schema)
      // Explicit SVG shape selections use the graphic editor's public contract.
      if(!(explicit && atomic?.namespaceURI === SVG_NAMESPACE && element?.namespaceURI === SVG_NAMESPACE)) element = atomic ?? element
      while(element && element !== root && element !== document.body && root.contains(element)) {
        if(element.isConnected && !slideLayoutRole(element) && !boardLayoutRole(element)) {
          elements.add(element)
          if(explicit && element.localName === "figure") {
            for(const child of Array.from(element.children)) if(child.localName !== "figcaption") elements.add(child)
          }
        }
        element = element.parentElement
      }
    }
    const captured = this.editor.features.selection.captureSelectedElement
      ?? this.editor.features.selection.selectedSectionElement
    const cells = this.editor.features.table.hasCellSelection ? this.editor.features.table.selectedCells : []
    if(cells.length) cells.forEach(cell => addContainer(cell, true))
    else if(captured) addContainer(captured, true)
    else if($.isMultiElementSelection) $.selectedElements.forEach(element => addContainer(element, true))
    else if($.isElementSelection && $.selectedElement) addContainer($.selectedElement, true)
    else if($.ranges.length) {
      for(const range of $.range.collapsed ? $.ranges : $.flowRanges) {
        if(!root.contains(range.startContainer) || !root.contains(range.endContainer)) continue
        if(range.collapsed) {
          addContainer(range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement)
          continue
        }
        // Descend from the root through the elements whose content the
        // range overlaps. Those lie between its boundaries; the root's other
        // children need no test.
        const visit = (parent: Node) => {
          for(const node of childNodesInRange(parent, range)) {
            if(!isElement(node) || !this.rangeOverlapsContent(range, node)) continue
            const atomic = atomicEditingContainer(node, this.editor.schema)
            if(atomic && atomic !== node) continue
            addContainer(node)
            visit(node)
          }
        }
        visit(root)
      }
    }
    // Associated popup content remains outside the void IMG in the authored DOM.
    for(const element of [...elements]) {
      const image = imageMapPopupImage(element)
      if(image) addContainer(image)
    }
    for(const element of [...elements]) imageMapPopups(element).forEach(popup => elements.add(popup))
    if(cells.length) {
      const selectedCells = new Set(cells)
      // A rectangle in a nested table excludes cells in the enclosing table.
      for(const element of elements) {
        if(element instanceof HTMLTableCellElement && !selectedCells.has(element)) elements.delete(element)
      }
    }
    return [...elements].sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING ? 1 : -1)
  }

  /** Re-read containers and widget identities at command time. */
  selectedElementsOfType(type: ElementSelectionType) {
    const selected = this.selectedEditingElements()
    const elements = [...new Set([...selected, ...selected.map(element => popupDisplayToggle(element)).filter((element): element is Element => Boolean(element))])]
      .filter(element => element.localName === type.localName && element.namespaceURI === type.namespaceURI
      && (type.id === undefined || element.id === type.id)
      && (type.path === undefined || JSON.stringify(pathFromNode(document.body, element)) === JSON.stringify(type.path)))
    // Ambiguous authored IDs must not turn an individual widget edit into a batch edit.
    return type.id !== undefined && elements.length !== 1 ? [] : elements
  }

  getSelectedElementTypes(properties: string[] = []): SelectedElementTypeState[] {
    const groups = new Map<string, Element[]>()
    const presented = new Set<Element>()
    for(const selected of this.selectedEditingElements()) {
      const role = popupElementRole(selected)
      const element = role === "popup" ? popupDisplayToggle(selected) ?? selected : selected
      if(role === "content") {
        const toggle = popupDisplayToggle(selected)
        if(toggle) presented.add(toggle)
      }
      presented.add(element)
    }
    for(const element of presented) {
      const key = JSON.stringify([element.namespaceURI, element.localName,
        ...(element.localName.includes("-") || popupElementRole(element) ? [pathFromNode(document.body, element)] : [])])
      groups.set(key, [...(groups.get(key) ?? []), element])
    }
    return [...groups.values()].map(elements => {
      const states = elements.map(element => elementAttributeState(element, pathFromNode(document.body, element) ?? []))
      const profile = specializedElementStyle(elements[0].localName)
      const requested = properties.length ? properties : [...(profile?.primary ?? []), ...(profile?.advanced ?? []),
        ...(["td", "th"].includes(elements[0].localName) ? ["direction"] : [])]
      const styles = elements.map(element => this.getStyleState(requested, element, false))
      const widgets = elements.map(element => this.editor.features.widget.getOptionsState([element]))
      const widget = widgets[0]
      // Each visible drawer can represent a container, a text selection or several siblings.
      const distributions = elements.map(element => this.editor.features.distribution.getState(element)
        ?? (element.parentElement?.localName === "figure" ? this.editor.features.distribution.getState(element.parentElement, element) : null))
      return {
        distributions: distributions.every(state => state !== null) ? distributions : [],
        element: {...states[0], attributes: commonValues(states.map(state => state.attributes))},
        style: {...styles[0], inline: commonValues(styles.map(state => state.inline)),
          authoredProperties: [...(styles[0].authoredProperties ?? [])].filter(name => styles.every(state => state.authoredProperties?.includes(name))),
          computed: commonValues(styles.map(state => state.computed))},
        count: elements.length,
        styleProperties: [...new Set(styles.flatMap(state => Object.keys(state.inline)))],
        configuredWidgetOptions: [...new Set(widgets.flatMap(state => state?.options.filter(option => option.value !== null && option.value !== "").map(option => option.name) ?? []))],
        ...(widget && widgets.every(state => state?.localName === widget.localName) ? {widget: {
          ...widget,
          options: widget.options.filter(option => widgets.every(state => state?.options.some(other =>
            JSON.stringify({...other, value: null}) === JSON.stringify({...option, value: null}))))
            .map(option => ({...option, value: widgets.every(state => JSON.stringify(state?.options.find(other => other.name === option.name)?.value)
              === JSON.stringify(option.value)) ? option.value : null})),
        }} : {}),
      }
    })
  }

  private setSelectedElementAttribute(type: ElementSelectionType, name: string, value: string | null, previousName?: string) {
    if(this.editor.isEditingLocked) return false
    const elements = this.selectedElementsOfType(type)
    if(!elements.length) return false
    const end = this.editor.doc.beginUndoGroup()
    try {
      for(const element of elements) {
        if(this.selectedElementsOfType(type).includes(element)) this.setAuthoredElementAttribute(element, name, value, previousName)
      }
    }
    finally { end() }
    return true
  }

  private setSelectedElementStyles(type: ElementSelectionType, styles: Record<string, ElementStyleMutation>) {
    return this.setStylesForElements(this.selectedElementsOfType(type), styles)
  }

  setStylesForElements(elements: Element[], styles: Record<string, ElementStyleMutation>, options?: {boxPreset?: boolean, wholeFigure?: boolean}) {
    if(this.editor.isEditingLocked || !elements.length || elements.some(element =>
      !getDocumentRoot().contains(element) || !this.editor.allows("style", element))) return false
    return this.applyStyleToElements(elements, this.validateElementStyles(styles), options)
  }

  private resetStyleAttributes(elements: Element[], wholeFigure = false) {
    if(this.editor.isEditingLocked) return false
    const root = getDocumentRoot()
    const end = this.editor.doc.beginUndoGroup()
    try {
      let changed = false
      for(const element of elements) {
        const target = this.documentStyleTarget(element)
        if(!target.isConnected || !(root.contains(target) || target === document.documentElement && documentLayoutMode() === "document")) continue
        const heading = wholeFigure ? this.boardStyleHeading(target) : null
        if(heading && heading !== target) {
          for(const [owner, paragraph] of [[heading, true], [target, false]] as const) {
            const declarations = authoredStyleDeclarations(owner.getAttribute("style") ?? "")
            const entries = [...declarations.keys()].filter(name => paragraphStylePropertyNameSet.has(name) === paragraph)
              .map(name => ({name, value: null, priority: "" as const}))
            if(entries.length) changed = this.applyElementStyleEntries(owner, entries) || changed
          }
          continue
        }
        const content = wholeFigure ? captionedFigureContent(target) : null
        if(content) changed = this.transferFigureDecoration(content, target) || changed
        if(target.hasAttribute("style")) {
          target.removeAttribute("style")
          changed = true
        }
      }
      return changed
    }
    finally { end() }
  }

  /** Start empty document flow after its lone float so the float can wrap
   * newly authored content. Re-read the DOM and styles at insertion time. */
  private moveInsertionAfterLoneFloat(nodes?: Node[]) {
    if(this.editor.positioning.active || !$.isEmptyDocumentSelection) return
    if(nodes?.some(node => isElement(node) && isOutOfFlow(node))) return
    const root = getDocumentRoot()
    if(Array.from(root.childNodes).some(node => !isOutOfFlow(node)
      && (isElement(node) || node instanceof Text && node.data.trim()))) return
    const floats = Array.from(root.children).filter(element => ["left", "right"].includes(getComputedStyle(element).float))
    if(floats.length !== 1) return
    $.move(root, Array.from(root.childNodes).indexOf(floats[0]) + 1)
  }

  /** Materializes the virtual insertion point used for an empty document,
   * slide, widget or element gap as a real text block. Returns the block
   * when one was created and null for an ordinary editing selection. */
  ensureTextBlock() {
    return $.isGapSelection || $.isEmptyDocumentSelection || $.isEmptySelection
      && (isContentfulWidget($.anchor, this.editor.schema) || this.editor.positioning.isSurface($.anchor))
      ? this.insertTextBlockAtSelection() ?? null
      : null
  }

  private widgetEditingScope(node: Node | null) {
    let element = isElement(node) ? node : node?.parentElement
    while(element && !isContentfulWidget(element, this.editor.schema)) element = element.parentElement
    return element ?? null
  }

  private nestedInsertionScope(node: Node | null) {
    const {canvas, slides} = this.editor.features
    if(!node?.isConnected || atomicEditingContainer(node, this.editor.schema)) return null
    const root = canvas.active ? document.body : slides.containingSlide(node)
    if(!root || !root.contains(node)) return null
    const cell = cellForNode(node)
    for(let element = isElement(node) ? node : node.parentElement; element && element !== root; element = element.parentElement) {
      if(element === cell || element.matches("details:not([is])") || isContentfulWidget(element, this.editor.schema)) return element
    }
    return null
  }

  private nestedInsertionSelectionScope() {
    const selected = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    if(selected?.isConnected) return this.nestedInsertionScope(cellForNode(selected) === selected ? selected : selected.parentElement)
    const [range, other] = $.ranges
    if(!range || other) return null
    const scope = this.nestedInsertionScope(range.startContainer)
    return scope && scope === this.nestedInsertionScope(range.endContainer) ? scope : null
  }

  hasNestedInsertionSelection() { return Boolean(this.nestedInsertionSelectionScope()) }

  private widgetSplitMode(node: Node | null): "self" | "line" | null {
    const scope = this.widgetEditingScope(node)
    if(!scope) return null
    const split = this.editor.schema.get(scope).split
    if(split === "line") return "line"
    if(split === "self" && !editableSlotAt(this.editor.schema, node) && this.canSplitWidget(scope)) return "self"
    return null
  }

  /** Runs a command and normalizes both the command's original surroundings
   * and the surroundings of the resulting selection. */
  private withNormalization<T>(command: () => T) {
    const selection = document.getSelection()
    if(selection?.isCollapsed && selection.anchorNode) {
      const summary = $.summaryAtLeadingBoundary(selection.anchorNode, selection.anchorOffset)
      if(summary) $.move(summary)
    }
    const originalNodes = [selection?.anchorNode, selection?.focusNode]
    return this.editor.positioning.preservePlacement(() => {
      try {
        return command()
      }
      finally {
        this.editor.normalizeSurroundingElements(...originalNodes)
      }
    })
  }

  /** Inserts a new element at an empty-document or gap selection, choosing
   * the default node when allowed and otherwise a schema-conformant text block. */
  private insertTextBlockAtSelection() {
    this.moveInsertionAfterLoneFloat()
    const field = $.widgetFieldAtLeadingBoundary($.range.startContainer, $.range.startOffset, this.editor.schema)
    if(field) { $.move(field); return field }
    const container = getContainer($.range.startContainer)
    const index = Math.max(0, getIndexBefore($.range) + 1)
    const validTypes = this.editor.schema.findValidTypesToInsert()
    const candidateTypes = [
      this.editor.schema.defaultNodeKey,
      ...validTypes.filter(type => type !== this.editor.schema.defaultNodeKey),
    ].filter(type => !type.startsWith("#") && validTypes.includes(type))
    const type = candidateTypes.find(type => {
      if(!this.editor.schema.isBlock(type)) return false
      const element = this.editor.schema.create(type)
      return this.editor.schema.canInsert(container, element, index)
    })
    if(!type) {
      return
    }
    const element = this.editor.schema.create(type)
    return this.withNormalization(() => {
      this.replaceAtSelection([element])
      $.move(element)
      return element
    })
  }

  /** Replaces the current selection with nodes and leaves the caret at the
   * end of the inserted content without splitting its containing block. */
  private nestedPopupAtSelection(nodes: readonly Node[]) {
    const selection = document.getSelection()
    if(!popupContentAncestor($.selectedElement ?? null)
      && !popupContentAncestor(selection?.anchorNode ?? null)
      && !popupContentAncestor(selection?.focusNode ?? null)) return false
    return nodes.some(node => (node instanceof Element || node instanceof DocumentFragment)
      && (node instanceof Element && node.matches(".ww-popup, .ww-popup-content[popover]")
        || !!node.querySelector(".ww-popup, .ww-popup-content[popover]")))
  }

  private insertAtSelection(...nodes: Node[]) {
    if(!this.editor.features.selection.normalizePopupSelection()) return
    if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return
    if(!nodes.length || this.nestedPopupAtSelection(nodes)) return
    const heading = this.boardHeadingSelection()
    if(heading && (!heading.contains($.range.startContainer) || !nodes.every(isBoardHeadingContent))) return
    const selection = document.getSelection()
    const popupToggleAt = (node: Node | null) => {
      const element = node instanceof Element ? node : node?.parentElement
      const toggle = element?.closest(".ww-popup button[popovertarget]")
      return toggle && popupElementRole(toggle) === "toggle" ? toggle : null
    }
    const toggle = popupToggleAt(selection?.anchorNode ?? null)
    if(toggle && toggle === popupToggleAt(selection?.focusNode ?? null)) {
      const fragment = document.createDocumentFragment()
      fragment.append(...nodes)
      for(const link of Array.from(fragment.querySelectorAll("a"))) link.replaceWith(...Array.from(link.childNodes))
      nodes = Array.from(fragment.childNodes)
    }
    return this.withNormalization(() => {
      const inserted = this.replaceAtSelection(nodes)
      if(inserted.length) this.moveAfterInsertedNode(inserted.at(-1)!)
    })
  }

  private editableSlotForInsertion() {
    const range = $.range
    return editableSlotAt(this.editor.schema, range.startContainer, range.startOffset, range.collapsed ? "before" : "after")
  }

  /** Read the destination before replacing a range that can consume its entire slot. */
  private replaceAtSelection(nodes: Node[], slot: EditableSlot | null = this.editableSlotForInsertion()) {
    if(!slot) {
      $.replace(...nodes)
      return nodes
    }
    if($.range.startContainer === slot.host && nodes.every(node => !node.isConnected)) {
      const blocks = this.normalizeClipboardTopLevel(nodes as ChildNode[], true)
      inheritEditableSlot(slot, slot.host, blocks)
      if(!blocks.length || !this.canInsertAtSelection(...blocks)) return []
      $.replace(...blocks)
      return blocks
    }
    const fragment = document.createDocumentFragment()
    fragment.append(...nodes)
    $.delete()
    nodes = Array.from(fragment.childNodes)
    const {startContainer} = $.range
    if(startContainer === slot.host) {
      nodes = this.normalizeClipboardTopLevel(nodes as ChildNode[], true)
      inheritEditableSlot(slot, startContainer, nodes)
    }
    $.replace(...nodes)
    return nodes
  }

  private moveAfterInsertedNode(node: Node) {
    if(node.nodeType === Node.TEXT_NODE
      || isElement(node) && this.editor.schema.findValidContentTypes(node).includes("#text")) {
      $.move(node, -1)
    }
    else if(node.parentNode) {
      $.move(node.parentNode, Array.from(node.parentNode.childNodes).indexOf(node as ChildNode) + 1)
    }
  }

  private isInlineClipboardNode(node: Node) {
    return isParagraphContent(node)
  }

  /** Reuse inherited marks on paste without normalizing authored nesting.
   * Each destination wrapper replaces at most one source wrapper per run. */
  private mergePastedMarks(fragment: DocumentFragment) {
    const selection = document.getSelection()
    if(!selection?.rangeCount || $.isElementSelection || $.isGapSelection || $.isEmptyDocumentSelection
      || !Array.from(fragment.childNodes).every(node => this.isInlineClipboardNode(node))) return
    const common = selection.getRangeAt(0).commonAncestorContainer
    if(!common.isConnected || !document.body.contains(common)) return
    const inherited: Element[] = []
    let element = isElement(common) ? common : common.parentElement
    while(element && isMarkElement(element) && !element.hasAttribute("is")) {
      inherited.push(element)
      element = element.parentElement
    }
    const merge = (parent: DocumentFragment | Element, available: Element[]) => {
      for(const child of Array.from(parent.children)) {
        if(!isMarkElement(child) || child.hasAttribute("is")) continue
        const index = available.findIndex(mark => areEquivalentMarkElements(mark, child))
        merge(child, index < 0 ? available : available.filter((_, position) => position !== index))
        if(index >= 0) child.replaceWith(...child.childNodes)
      }
    }
    if(inherited.length) merge(fragment, inherited)
  }

  /** Groups top-level inline runs beside block clipboard content into normal
   * text blocks. Formatting whitespace between source blocks is discarded. */
  private normalizeClipboardTopLevel(nodes: ChildNode[], wrapInline = false): ChildNode[] {
    if(!wrapInline && nodes.every(node => this.isInlineClipboardNode(node))) return nodes
    const normalized: ChildNode[] = []
    let textBlock: Element | null = null
    nodes.forEach(node => {
      if(this.isInlineClipboardNode(node)) {
        if(!wrapInline && node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) return
        if(!textBlock) textBlock = this.editor.schema.create(undefined, node.ownerDocument ?? document) as Element
        const activeTextBlock = textBlock
        activeTextBlock.append(node)
        if(!normalized.includes(activeTextBlock)) normalized.push(activeTextBlock)
      }
      else {
        textBlock = null
        normalized.push(node)
      }
    })
    return normalized
  }

  /** Inserts block nodes beside the current text block, retaining non-empty
   * left and right halves. A paste can fall back to text only if it carries
   * no element permissions. */
  private insertBlocks(nodes: ChildNode[], paste = false) {
    if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return
    const schema = this.editor.schema
    const container = getContainer($.range.startContainer)
    if(this.nestedInsertionScope(container) === container && !this.canInsertAtSelection(...nodes)) return false
    const keepsPermissions = paste && nodes.some(hasDistributionInstructions)
    const replacesAtPoint = (block: Element) => isDocumentRoot(block) || isContentfulWidget(block, schema)
      || isBoardCard(block) || this.editor.positioning.isSurface(block) || this.nestedInsertionScope(block) === block
    const canInsertBeside = (block: Element, parent: Element) => {
      const rule = schema.get(parent).content
      // Unrestricted flow containers accept each incoming block independently.
      if(rule && "group" in rule && rule.group === "flow" && rule.max === Infinity) return schema.isContentValid(parent, nodes)
      const proposed = Array.from(parent.childNodes)
      proposed.splice(proposed.indexOf(block) + 1, 0, ...nodes, this.cloneSplitContinuation(block) as ChildNode)
      return schema.isContentValid(parent, proposed)
    }
    const containsWidget = nodes.some(node => Boolean(this.insertedWidget(node)))
    if(keepsPermissions && !containsWidget) {
      const ranges = $.flowRanges
      const range = ranges[0] ?? $.range
      const block = getContainer(range.commonAncestorContainer)
      if(!replacesAtPoint(block) && (!block.parentElement || !canInsertBeside(block, block.parentElement))) {
        // A flow container such as a list item can accept a block at the
        // caret even when its parent only allows siblings of the same type.
        const simulation = ranges.length <= 1 ? this.cloneRangeIn(block, range) : null
        if(!simulation) return false
        try {
          simulation.range.deleteContents()
          const offset = this.splitTextLikePoint(simulation.root, simulation.range)
          const proposed = Array.from(simulation.root.childNodes)
          proposed.splice(offset, 0, ...nodes)
          if(!schema.isContentValid(block, proposed)) return false
        }
        catch { return false }
        return this.withNormalization(() => {
          $.delete()
          const offset = this.splitTextLikePoint(block)
          const content = document.createDocumentFragment()
          content.append(...nodes)
          block.insertBefore(content, block.childNodes[offset] ?? null)
          this.moveAfterInsertedNode(nodes.at(-1)!)
        })
      }
    }
    const slot = this.editableSlotForInsertion()
    return this.withNormalization(() => {
      $.delete()
      const block = getContainer($.range.startContainer)
      if(replacesAtPoint(block)) {
        const inserted = this.replaceAtSelection(nodes, slot)
        if(inserted.length) this.moveAfterInsertedNode(inserted.at(-1)!)
        return
      }
      const parent = block.parentElement
      if(!parent) return
      if(!containsWidget && !canInsertBeside(block, parent)) {
        if(keepsPermissions) return false
        const fallback = plainTextClipboardFragment(document, nodes.map(node => node.textContent ?? "").join("\n"))
        this.insertAtSelection(...Array.from(fallback.childNodes))
        return
      }

      const offset = this.splitTextLikePoint(block, $.range)
      const right = this.cloneSplitContinuation(block)
      this.appendSplitContent(block, right, Array.from(block.childNodes).slice(offset).filter(node => !isOutOfFlow(node)), false)
      block.normalize()
      right.normalize()

      inheritEditableSlot(slot, parent, nodes)
      if(Array.from(block.childNodes).some(node => !isDistributionPI(node))) block.after(...nodes)
      else block.replaceWith(...nodes)
      const last = nodes.at(-1)!
      if(right.childNodes.length) {
        last.after(right)
        this.moveToStart(right)
      }
      else {
        this.moveAfterInsertedNode(last)
      }
    })
  }

  /** A single heading without local permissions can join an existing text container.
   * Gaps and whole-element replacements retain its authored heading level. */
  private insertPastedFragment(fragment: DocumentFragment) {
    const end = this.editor.doc.beginUndoGroup()
    try {
      const selection = document.getSelection()
      if(selection) constrainEditableSlotSelection(this.editor.schema, selection)
      this.editor.features.mark.allowAutomaticLinksAfterPaste()
      const heading = this.boardHeadingSelection()
      if(heading) {
        if(!isBoardHeadingContent(fragment)) {
          if(Array.from(fragment.childNodes).some(hasDistributionInstructions)) return false
          const text = plainTextFromDOM(fragment, element => this.editor.schema.isBlock(element))
          if(!text.trim()) return false
          fragment = plainTextClipboardFragment(document, text)
        }
        remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
        if(!heading.contains($.range.startContainer)) $.selectRange(heading, 0, heading, heading.childNodes.length)
        return this.insertClipboardFragment(fragment, false, true)
      }
      for(const math of Array.from(fragment.querySelectorAll("math"))) {
        if(math.namespaceURI !== MATH_NAMESPACE) continue
        let ancestor = math.parentElement
        while(ancestor && !ancestor.localName.includes("-") && !ancestor.hasAttribute("is")) ancestor = ancestor.parentElement
        if(!ancestor) math.setAttribute("display", "inline")
      }
      remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
      this.selectCapturedElementForInsertion()
      if(this.insertLayoutPaste(fragment)) return
      if(!this.editor.schema.allowsPlacement($.ranges[0]?.startContainer ?? null, Array.from(fragment.childNodes))) return false
      if(this.insertListPaste(fragment)) return true
      const container = $.anchorContainer
      if(!$.isElementSelection && !$.isGapSelection && !$.isEmptyDocumentSelection
        && container && container === $.focusContainer && !isDocumentRoot(container)
        && !isAtomicEditingElement(container, this.editor.schema)) {
        const nodes = Array.from(fragment.childNodes).filter(node => node.nodeType !== Node.TEXT_NODE || node.textContent?.trim())
        const heading = nodes.length === 1 ? nodes[0] : null
        if(isElement(heading) && /^h[1-6]$/.test(heading.localName) && !heading.hasAttribute("is")
          && !Array.from(heading.childNodes).some(isDistributionPI)) {
          heading.replaceWith(...heading.childNodes)
        }
      }
      // A copied inline Popup carries its out-of-flow content as a sibling in
      // clipboard HTML. Insert the inline run first, then restore each linked
      // content element beside its live text block (or inside its table cell).
      const popupContents = Array.from(fragment.children).filter(element => element.matches(".ww-popup-content[popover][id]"))
        .flatMap(content => {
          const toggle = Array.from(fragment.querySelectorAll<HTMLButtonElement>(".ww-popup button[popovertarget]"))
            .find(candidate => candidate.getAttribute("popovertarget") === content.id)
          return toggle ? [{toggle, content}] : []
        })
      popupContents.forEach(({content}) => content.remove())
      const result = this.insertClipboardFragment(fragment, false, true)
      if(result !== false) for(const {toggle, content} of popupContents) {
        if(!toggle.isConnected || document.getElementById(content.id)) continue
        const wrapper = toggle.closest(".ww-popup")
        if(!wrapper) continue
        const block = getContainer(wrapper)
        if(block.matches("td, th, caption")) block.append(content)
        else {
          inheritEditableSlot(editableSlotAt(this.editor.schema, block), block.parentElement, [content])
          block.after(content)
        }
      }
      return result
    }
    finally { end() }
  }

  /** Insert copied list items into the live list at an item boundary. */
  private insertListPaste(fragment: DocumentFragment) {
    const selection = document.getSelection()
    if(!selection?.rangeCount || $.isMultiElementSelection || $.excludedFlowElements.length) return false
    const children = Array.from(fragment.childNodes).filter(node => !(node instanceof Text) || node.data.trim())
    if(children.length !== 1 || !isElement(children[0])) return false
    const source = children[0]
    if(source.hasAttribute("is") || !source.matches("ul, ol, dl, menu")) return false
    const items = Array.from(source.childNodes)
    if(!items.some(node => isElement(node) && node.matches("li, dt, dd"))
      || items.some(node => isElement(node) ? !node.matches(source.localName === "dl" ? "dt, dd" : "li")
        : node.nodeType !== Node.COMMENT_NODE && !(node instanceof Text && !node.data.trim()))) return false
    let range = $.listItemRange
    if(!range && selection.isCollapsed) {
      const node = selection.anchorNode
      const element = node instanceof Element ? node : node?.parentElement
      const item = element?.closest("li, dt, dd")
      const list = item?.parentElement
      if(item && list?.matches("ul, ol, dl, menu") && !atomicEditingContainer(item, this.editor.schema)) {
        const atStart = isCaretAtBoundary(item, "start"), atEnd = isCaretAtBoundary(item, "end")
        if(!atStart && !atEnd) return false
        range = document.createRange()
        range.setStart(list, Array.from(list.childNodes).indexOf(item) + (atEnd ? 1 : 0))
        range.collapse(true)
      }
      else if(isElement(node) && node.matches("ul, ol, dl, menu")) range = selection.getRangeAt(0).cloneRange()
    }
    const target = range?.startContainer
    if(!range || !isElement(target) || !target.isConnected || target.localName !== source.localName
      || target.hasAttribute("is") || atomicEditingContainer(target, this.editor.schema)) return false
    const attributes = (element: Element) => Array.from(element.attributes)
      .filter(attribute => attribute.name !== "class" || authoredClassValue(attribute.value))
      .map(attribute => [attribute.name, attribute.name === "class" ? authoredClassValue(attribute.value) : attribute.value] as const)
    const sourceAttributes = attributes(source), targetAttributes = attributes(target)
    if(sourceAttributes.length !== targetAttributes.length || sourceAttributes.some(([name, value]) => !targetAttributes.some(([other, otherValue]) => name === other && value === otherValue))) return false
    return this.withNormalization(() => {
      range.deleteContents()
      const inserted = document.createDocumentFragment()
      inserted.append(...items)
      range.insertNode(inserted)
      const last = items.at(-1)!
      $.move(target, Array.from(target.childNodes).indexOf(last) + 1)
      return true
    })
  }

  /** Duplicate whole layout items without replacing the selected original or
   * invoking the general insertion placement. Re-read the last live copy's
   * geometry so moves, undo and remote replacements cannot leave stale offsets. */
  private insertLayoutPaste(fragment: DocumentFragment) {
    const key = this.clipboardLayouts.get(fragment)
    if(!key) return false
    const canvas = this.editor.features.canvas, slides = this.editor.features.slides
    const root = canvas.active ? document.body : slides.active ? slides.insertionSlide() : null
    if(!root || !root.isConnected || this.editor.isEditingLocked || !this.editor.allows("insert", root)) return false
    const elements = Array.from(fragment.children)
    if(!elements.length || !this.editor.schema.allowsPlacement(root, elements)
      || elements.some(element => !(element instanceof HTMLElement || element instanceof SVGSVGElement)
      || element.matches("style,script,link,meta,template") || slideLayoutRole(element))
      || Array.from(fragment.childNodes).some(node => node instanceof Text && node.data.trim())) return false
    const items = elements as (HTMLElement | SVGSVGElement)[]
    this.editor.features.transformation.preparePastedGroups(items)
    const previous = this.layoutPastes.get(root)
    const last = previous?.key === key && previous.elements.length === items.length
      && previous.elements.every(element => element.parentElement === root) ? previous.elements : null
    const step = last || canvas.active || key.split("/")[0] === this.clipboardRoots.get(root) ? 24 : 0
    const zoom = canvas.active ? canvas.zoom : slides.zoom
    const previousRect = last?.[0].getBoundingClientRect()
    const end = this.editor.doc.beginUndoGroup()
    try {
      root.append(fragment)
      this.editor.features.layout.placeNewElements(items)
      const rect = items[0].getBoundingClientRect()
      const dx = step + (previousRect ? (previousRect.left - rect.left) / zoom : 0)
      const dy = step + (previousRect ? (previousRect.top - rect.top) / zoom : 0)
      for(const item of items) {
        const style = getComputedStyle(item)
        for(const [start, finish, delta] of [["left", "right", dx], ["top", "bottom", dy]] as const) {
          if(!delta) continue
          const shift = (property: string, value: string, amount: number) => {
            item.style.setProperty(property, /^-?[\d.]+px$/.test(value)
              ? `${parseFloat(value) + amount}px` : `calc(${value} + ${amount}px)`, item.style.getPropertyPriority(property))
          }
          const from = item.style.getPropertyValue(start) || style.getPropertyValue(start)
          const to = item.style.getPropertyValue(finish) || style.getPropertyValue(finish)
          if(from && from !== "auto") shift(start, from, delta)
          if(to && to !== "auto") shift(finish, to, -delta)
          if((!from || from === "auto") && (!to || to === "auto")) item.style.setProperty(start, `${delta}px`)
        }
      }
      this.editor.features.selection.withoutSelectionScroll(() => {
        this.editor.features.selection.selectElement(items[0])
        if(items.length > 1) { $.selectElements(items); this.editor.features.selection.processSelection() }
      })
      this.layoutPastes.set(root, {key, elements: items})
    }
    finally { end() }
    return true
  }

  private inheritInsertionLayout<T>(nodes: Node[], insert: () => T): T {
    if(this.inheritingInsertionLayout) return insert()
    if(this.editor.positioning.active) {
      this.inheritingInsertionLayout = true
      try { return insert() }
      finally { this.inheritingInsertionLayout = false }
    }
    const elements = nodes.filter(isElement)
    const end = this.editor.doc.beginUndoGroup()
    this.inheritingInsertionLayout = true
    try {
      const result = insert()
      for(const element of elements) {
        if(!element.isConnected || !this.editor.features.layout.canSetFullWidth(element)
          || element.classList.contains("ww-full-width") || this.inlineStyleOf(element)?.getPropertyValue("--ww-full-width-size")) continue
        let previous = element.previousElementSibling
        while(previous && floatSideFromStyles(getComputedStyle(previous).float,
          this.inlineStyleOf(previous) ?? {getPropertyValue: () => ""}, previous.classList) !== "none") previous = previous.previousElementSibling
        if(!previous?.classList.contains("ww-full-width")) continue
        element.classList.add("ww-full-width")
        const source = this.inlineStyleOf(previous), target = this.inlineStyleOf(element)
        const size = source?.getPropertyValue("--ww-full-width-size")
        if(size && target) target.setProperty("--ww-full-width-size", size, source!.getPropertyPriority("--ww-full-width-size"))
      }
      return result
    }
    finally { this.inheritingInsertionLayout = false; end() }
  }

  /** Inserts clipboard content at a virtual body/gap position. Inline-only
   * content is placed in a text block; block content remains at the gap. */
  private insertClipboardFragment(fragment: DocumentFragment, commandInsertion = false, paste = false): void | boolean {
    if(this.nestedPopupAtSelection(Array.from(fragment.childNodes))) return false
    if(commandInsertion && !this.inheritingInsertionLayout) {
      return this.inheritInsertionLayout(Array.from(fragment.childNodes), () => this.insertClipboardFragment(fragment, commandInsertion, paste))
    }
    if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return
    if(!this.allowsInsertionAt(Array.from(fragment.childNodes))) return false
    if(commandInsertion) {
      this.hoverInsertion(false)
      if(this.insertIntoCell(fragment)) return
      if(this.replaceInsertionElement(fragment)) return
      this.moveCommandInsertionOutsideFloat()
    }
    this.selectCapturedElementForInsertion()
    this.moveInsertionAfterLoneFloat(Array.from(fragment.childNodes))
    for(const math of paste ? [] : Array.from(fragment.querySelectorAll("math"))) {
      if(math.namespaceURI !== MATH_NAMESPACE) continue
      let ancestor = math.parentElement
      while(ancestor && !ancestor.localName.includes("-") && !ancestor.hasAttribute("is")) ancestor = ancestor.parentElement
      if(ancestor) continue
      let top: Element = math
      while(top.parentElement) top = top.parentElement
      if(math.getAttribute("display") === "block") continue
      if(top !== math && this.isInlineClipboardNode(top)) {
        // An inline clipboard run will be inserted into a text block below.
        math.setAttribute("display", "inline")
      }
      else this.editor.features.math.adaptToPlacement(math, math.parentNode === fragment ? $.range.startContainer : math.parentNode!)
    }
    if(paste) this.mergePastedMarks(fragment)
    const nodes = this.normalizeClipboardTopLevel(Array.from(fragment.childNodes))
    if(!nodes.length) return
    const isVirtualSelection = $.isGapSelection || $.isEmptyDocumentSelection
    const isInlineContent = nodes.every(node => this.isInlineClipboardNode(node))
    if(this.editor.positioning.bounded && (!isInlineContent || nodes.some(node => node instanceof Element && !isMarkElement(node) && !node.matches("br,wbr"))) && !this.editor.positioning.isSurface($.range.startContainer) && !this.hasNestedInsertionSelection()) {
      fragment.replaceChildren(...nodes)
      this.editor.positioning.insertCentered(() => this.insertClipboardFragment(fragment, commandInsertion, paste))
      return
    }
    const widget = nodes.length === 1 ? this.insertedWidget(nodes[0]) : null
    if(widget && !this.isInlineClipboardNode(widget)) {
      return this.withNormalization(() => this.insertBlockWidget(widget))
    }
    if(isVirtualSelection && isInlineContent && !this.ensureTextBlock()) return
    if(isVirtualSelection || isInlineContent) {
      const anchor = $.anchor
      const placeholder = paste && isInlineContent && $.isEmpty && anchor instanceof HTMLParagraphElement
        && anchor.childNodes.length === 1 && anchor.firstChild instanceof HTMLBRElement
        && Array.from(anchor.firstChild.attributes).every(attribute => attribute.name === "class" && !authoredClassValue(attribute.value))
        ? anchor.firstChild : null
      const end = placeholder ? this.editor.doc.beginUndoGroup() : null
      try {
        this.insertAtSelection(...nodes)
        if(anchor && placeholder?.parentNode === anchor && nodes.some(node => anchor.contains(node))) placeholder.remove()
      }
      finally { end?.() }
    }
    else if(this.insertBlocks(nodes, paste) === false) return false
    if(widget) {
      this.editor.features.selection.captureElement(widget)
      this.editor.postSelectionPath(true)
    }
  }

  private firstTextDescendant(node: Node): Text | null {
    if(node instanceof Text) return node
    for(const child of Array.from(node.childNodes)) {
      if(isOutOfFlow(child)) continue
      const text = this.firstTextDescendant(child)
      if(text) return text
    }
    return null
  }

  /** Places the caret at a node's logical text start, descending through mark
   * wrappers so typing retains the formatting at a split or join boundary. */
  private moveToStart(node: Node) {
    const text = this.firstTextDescendant(node)
    $.move(text ?? node, 0)
  }

  /** A new continuation keeps formatting, but the original retains attribution. */
  cloneSplitContinuation<T extends Element>(element: T): T {
    const continuation = cloneWithoutEditorMarkers(element, false)
    continuation.removeAttribute("id")
    for(const name of Object.values(attributionAttributes)) continuation.removeAttribute(name)
    return continuation
  }

  private appendSplitContent(element: Element, continuation: Element, children: Node[], keepEmpty = true) {
    const content = children.filter(node => !isDistributionPI(node))
    continuation.append(...content)
    if(this.editor.options.reader || !keepEmpty && !content.length) return
    // Both authoring continuations retain the policy of the original content.
    const instruction = Array.from(element.childNodes).find(isDistributionPI)
    if(instruction) continuation.append(continuation.ownerDocument.createProcessingInstruction(instruction.target, instruction.data))
  }

  private canJoinDistributionRegions(first: Element, second: Element) {
    return Array.from(first.childNodes).find(isDistributionPI)?.data === Array.from(second.childNodes).find(isDistributionPI)?.data
  }

  private canJoinDeletionBlocks(first: Element, second: Element, direction: "forward" | "backward") {
    if(!this.canJoinDistributionRegions(first, second)
      || isContentfulWidget(first, this.editor.schema) || isContentfulWidget(second, this.editor.schema)) return false
    const firstSlot = editableSlotAt(this.editor.schema, first), secondSlot = editableSlotAt(this.editor.schema, second)
    if(firstSlot?.host !== secondSlot?.host || firstSlot?.name !== secondSlot?.name) return false
    const parent = first.parentElement
    if(!parent || parent !== second.parentElement || !isContentfulWidget(parent, this.editor.schema)) return true
    const target = direction === "backward" ? first : second
    const removed = direction === "backward" ? second : first
    // Joining ordinary text must not remove a widget's required title/body.
    return this.editor.schema.isContentValid(parent, Array.from(parent.childNodes).filter(node => node !== removed))
      && this.editor.schema.isContentValid(target, [...first.childNodes, ...second.childNodes].filter(node => !isDistributionPI(node)))
  }

  /** Merges two adjacent same-type `split: "self"` widgets when deleting across their boundary. */
  private joinSplitWidget(scope: Element, direction: "forward" | "backward"): boolean {
    if(this.editor.schema.get(scope).split !== "self" || !this.canSplitWidget(scope)) return false
    const parent = scope.parentElement
    const sibling = flowSibling(scope, direction === "backward" ? "previous" : "next")
    if(!parent || !isElement(sibling) || sibling.localName !== scope.localName || sibling.namespaceURI !== scope.namespaceURI) return false
    const left = direction === "backward" ? sibling : scope
    const right = direction === "backward" ? scope : sibling
    if(!this.canJoinDistributionRegions(left, right)
      || !this.editor.schema.isContentValid(parent, Array.from(parent.childNodes).filter(node => node !== right))) return false

    const authoredChildren = (el: Element) => Array.from(el.childNodes)
      .filter(node => !isOutOfFlow(node) && !isDistributionPI(node) && !(isElement(node) && node.hasAttribute("slot")))
    const moveToJoinBoundary = (target: Element, leftTailText: Text | null, leftTailLen: number, joinOffset: number) => {
      if(leftTailText?.isConnected) $.move(leftTailText, leftTailLen)
      else if(joinOffset < target.childNodes.length) this.moveToStart(target.childNodes[joinOffset])
      else $.move(target, target.childNodes.length)
    }

    this.withNormalization(() => {
      const leftChildren = authoredChildren(left)
      const rightChildren = authoredChildren(right)
      const leftLast = leftChildren.at(-1)
      const rightFirst = rightChildren[0]
      const isPlainBlock = (node: Node | undefined): node is Element =>
        isElement(node) && this.editor.schema.isBlock(node) && !isContentfulWidget(node, this.editor.schema)

      if(isPlainBlock(leftLast) && (!rightChildren.length || isPlainBlock(rightFirst))) {
        if(!rightChildren.length || isEmptyParagraph(rightFirst!) && rightChildren.length === 1) {
          right.remove()
          const tail = !isEmptyParagraph(leftLast) && leftLast.lastChild instanceof Text ? leftLast.lastChild : null
          $.move(tail ?? leftLast, tail ? tail.data.length : isEmptyParagraph(leftLast) ? 0 : leftLast.childNodes.length)
          return
        }
        if(isEmptyParagraph(leftLast)) leftLast.replaceChildren()
        const leftTailText = leftLast.lastChild instanceof Text ? leftLast.lastChild : null
        const leftTailLen = leftTailText?.data.length ?? 0
        const joinOffset = leftLast.childNodes.length
        if(!isEmptyParagraph(rightFirst!)) {
          leftLast.append(...Array.from(rightFirst!.childNodes).filter(node => !isOutOfFlow(node) && !isDistributionPI(node)))
        }
        rightFirst!.remove()
        if(rightChildren.length > 1) left.append(...rightChildren.slice(1))
        leftLast.normalize()
        right.remove()
        moveToJoinBoundary(leftLast, leftTailText, leftTailLen, joinOffset)
        return
      }

      const leftTailText = left.lastChild instanceof Text ? left.lastChild : null
      const leftTailLen = leftTailText?.data.length ?? 0
      const joinOffset = left.childNodes.length
      left.append(...rightChildren)
      left.normalize()
      right.remove()
      moveToJoinBoundary(left, leftTailText, leftTailLen, joinOffset)
    })
    return true
  }

  /** Promotes a DOM point through nested mark wrappers to an offset in the
   * containing non-mark element, splitting text and marks only when the point
   * is actually inside them. */
  private splitTextLikePoint(container: Element, range = $.range) {
    let pointNode: Node = range.startContainer
    let pointOffset = range.startOffset

    if(pointNode instanceof Text) {
      const parent = pointNode.parentElement
      if(!parent) throw new TypeError("Cannot split a detached text selection")
      const index = Array.from(parent.childNodes).indexOf(pointNode)
      if(pointOffset === 0) {
        pointOffset = index
      }
      else if(pointOffset === pointNode.length) {
        pointOffset = index + 1
      }
      else {
        const right = pointNode.splitText(pointOffset)
        pointOffset = Array.from(parent.childNodes).indexOf(right)
      }
      pointNode = parent
    }

    while(pointNode !== container) {
      if(!isElement(pointNode) || !isMarkElement(pointNode)) {
        throw new TypeError("A text-like split may only cross mark elements")
      }
      const parent = pointNode.parentElement
      if(!parent) throw new TypeError("Cannot split a detached mark selection")
      const index = Array.from(parent.childNodes).indexOf(pointNode)
      if(pointOffset === 0) {
        pointOffset = index
      }
      else if(pointOffset >= pointNode.childNodes.length - Number(isDistributionPI(pointNode.lastChild))) {
        pointOffset = index + 1
      }
      else {
        const right = this.cloneSplitContinuation(pointNode)
        this.appendSplitContent(pointNode, right, Array.from(pointNode.childNodes).slice(pointOffset).filter(node => !isOutOfFlow(node)))
        pointNode.after(right)
        pointOffset = Array.from(parent.childNodes).indexOf(right)
      }
      pointNode = parent
    }
    return pointOffset
  }

  /** Copies a validation range without initializing widgets in the scratch DOM. */
  private cloneRangeIn(root: Element, range: Range) {
    const simulation = cloneRangeIn(root, range)
    if(simulation) clearEditorMarkerClasses(simulation.root)
    return simulation
  }

  /** Applies the structural part of a split to any range, returning every
   * element whose content model may have changed. */
  private splitRange(range: Range, splitDepth: number, strict: boolean,
    slot = editableSlotAt(this.editor.schema, range.startContainer, range.startOffset)) {
    const emptySlotBlock = slot && this.createEmptyEditableSlotBlock(slot, range)
    if(slot && emptySlotBlock) {
      range.insertNode(emptySlotBlock)
      return {affected: new Set([slot.host, emptySlotBlock]), target: emptySlotBlock}
    }
    const start = this.splitContainer(range)
    const insertAbove = splitDepth === 0 && !strict && this.startsStyledParagraph(range, start)
    let offset = insertAbove ? 0 : this.splitTextLikePoint(start, range)
    let target: Element | null = null
    const affected = new Set<Element>()
    // Native or widget-authored text can live directly in a contentful host.
    // Split just that inline run into paragraphs, retaining the host and its
    // other children instead of duplicating page IDs or widget state.
    if(isContentfulWidget(start, this.editor.schema) && !(splitDepth > 0 && this.canSplitWidget(start))) {
      const container = start
      const children = Array.from(container.childNodes)
      let first = offset, last = offset
      const accepts = (child: ChildNode) => isParagraphContent(child)
        && (!slot || slot.host !== container || child instanceof Element && child.getAttribute("slot") === slot.name)
      while(first > 0 && accepts(children[first - 1])) first--
      while(last < children.length && accepts(children[last])) last++
      const left = this.editor.schema.create(undefined, container.ownerDocument) as Element
      const right = this.editor.schema.create(undefined, container.ownerDocument) as Element
      inheritEditableSlot(slot, container, [left, right])
      container.insertBefore(left, children[first] ?? null)
      left.append(...children.slice(first, offset))
      container.insertBefore(right, children[offset] ?? null)
      right.append(...children.slice(offset, last))
      return {affected: new Set([container, left, right]), target: right}
    }
    const splittingSummary = start.matches("summary")
    for(const {container, parent, depth} of this.splitAncestors(start, splitDepth)) {
      if(insertAbove) {
        const paragraph = this.editor.schema.create("p", container.ownerDocument) as Element
        inheritEditableSlot(slot, parent, [paragraph])
        container.before(paragraph)
        return {affected: new Set([container, paragraph, parent]), target: container}
      }
      const schema = this.editor.schema.get(container)
      const next = (splittingSummary || container.matches("h1, h2, h3, h4, h5, h6") || strict && schema.inseperable
        ? this.editor.schema.create(undefined, container.ownerDocument)
        : this.cloneSplitContinuation(container)) as Element
      inheritEditableSlot(slot, parent, [next])
      container.after(next)
      const moving = Array.from(container.childNodes).slice(offset).filter(node => !isOutOfFlow(node) && !isDistributionPI(node))
      this.editor.features.list.prepareSplitContinuation(container, next, moving)
      this.appendSplitContent(container, next, moving)
      if(depth === 0 && isContentfulWidget(container, this.editor.schema)) {
        // Older authored options can contain bare text even when their current
        // contract requires paragraphs. Wrap only the split inline run.
        for(const [half, atStart] of [[container, false], [next, true]] as const) {
          if(this.editor.schema.isContentValid(half)) continue
          const children = Array.from(half.childNodes)
          let boundary = atStart ? 0 : children.length
          while(atStart ? boundary < children.length && isParagraphContent(children[boundary])
            : boundary > 0 && isParagraphContent(children[boundary - 1])) boundary += atStart ? 1 : -1
          const run = atStart ? children.slice(0, boundary) : children.slice(boundary)
          if(!run.length && children.length) continue
          const paragraph = this.editor.schema.create(undefined, half.ownerDocument) as Element
          half.insertBefore(paragraph, atStart ? children[0] ?? null : run[0] ?? null)
          paragraph.append(...run)
        }
      }
      affected.add(container)
      affected.add(next)
      affected.add(parent)
      target ??= next

      offset = Array.from(parent.childNodes).indexOf(next)
    }

    return {affected, target}
  }

  private splitContainer(range: Range) {
    const container = getContainer(range.startContainer)
    if(!isContentfulWidget(container, this.editor.schema)) return container
    let element = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement
    while(element && isMarkElement(element)) element = element.parentElement
    return element && isSectionElement(element) ? element : container
  }

  private startsStyledParagraph(range: Range, container: Element) {
    return range.collapsed && container instanceof HTMLParagraphElement && container.matches('p:not([is], [contenteditable="false"])')
      && Boolean(container.getAttribute("style")?.trim() || authoredClassValue(container.getAttribute("class")))
      && isPointAtBoundary(container, range.startContainer, range.startOffset, "start") && !isEmptyParagraph(container)
  }

  /** Only widgets that explicitly permit structural splitting may be continued
   * within another editable widget. Schema validation checks both halves. */
  private canSplitWidget(element: Element) {
    return isContentfulWidget(element, this.editor.schema)
      && !this.editor.schema.get(element).inseperable
      && isContentfulWidget(element.parentElement, this.editor.schema)
  }

  /** Yields each splittable container and its enclosing element. */
  private *splitAncestors(container: Element, splitDepth: number) {
    if(container.matches("summary")) splitDepth = 0
    const maxDepth = isContentfulWidget(container, this.editor.schema) ? 0 : splitDepth

    for(let depth = 0; depth <= maxDepth; depth++) {
      if(isDocumentRoot(container) || this.editor.positioning.active && container.matches("ul, ol, dl, menu")
        || isContentfulWidget(container, this.editor.schema) && !(splitDepth > 0 && this.canSplitWidget(container)) || boardLayoutRole(container) || this.editor.positioning.isSurface(container)
        || isOutOfFlow(container) && !(this.editor.features.canvas.active && container.parentElement?.matches("body.ww-canvas")
          || this.editor.positioning.isSurface(container.parentElement)) || container.nodeName === "HTML") break
      const parent = container.parentElement
      if(!parent) return
      yield {container, parent, depth}
      container = parent
    }
  }

  /** Finds the smallest subtree that contains every node whose content model
   * a split can change. Transparent content models need their parent context,
   * so include that chain as well. */
  private splitValidationRoot(range: Range, splitDepth: number) {
    const documentRoot = getDocumentRoot()
    let root: Element | null = null
    for(const {parent} of this.splitAncestors(this.splitContainer(range), splitDepth)) root = parent

    if(!root || !root.contains(range.endContainer)) return documentRoot
    while(root !== documentRoot && root.parentElement
      && this.editor.schema.get(root).content && "transparent" in this.editor.schema.get(root).content!) {
      root = root.parentElement
    }
    return root
  }

  /** Selector rules can depend on a node's real parent or siblings. Keep the
   * full validation context whenever one occurs on the split path. */
  private hasSelectorContentRule(rule: unknown): boolean {
    if(!rule || typeof rule !== "object") return false
    if("selector" in rule && typeof rule.selector === "string") return true
    return Object.values(rule).some(value => Array.isArray(value)
      ? value.some(child => this.hasSelectorContentRule(child))
      : this.hasSelectorContentRule(value))
  }

  /** Selectors with relationships or context-sensitive pseudo classes cannot
   * be evaluated faithfully in a partial detached tree. */
  private hasContextualSelectorContentRule(rule: unknown): boolean {
    if(!rule || typeof rule !== "object") return false
    if("selector" in rule && typeof rule.selector === "string") {
      const tokens = tokenize({css: rule.selector}).filter(token => token[0] !== "EOF-token")
      let attributeDepth = 0
      for(const [index, [type, _text, _start, _end, value]] of tokens.entries()) {
        if(type === "[-token") attributeDepth++
        else if(type === "]-token") attributeDepth = Math.max(0, attributeDepth - 1)
        else if(attributeDepth === 0 && type === "whitespace-token") return true
        else if(type === "delim-token" && (attributeDepth > 0
          ? !["^", "$", "*", "=", "|", "!", "~"].includes(_text)
          : ![".", "#", "*", "|"].includes(_text))) return true
        else if(type === "colon-token") {
          const next = tokens.slice(index + 1).find(token => token[0] !== "whitespace-token")
          const name = next?.[0] === "function-token" ? (next[4] as {value: string} | undefined)?.value.toLowerCase() : ""
          if(!["is", "not", "where"].includes(name ?? "")) return true
        }
        else if(type === "function-token" && !["is", "not", "where"].includes((value as {value: string} | undefined)?.value.toLowerCase() ?? "")) return true
        else if(!["[-token", "]-token", ")-token", "ident-token", "hash-token", "string-token", "number-token", "comma-token", "colon-token", "function-token", "delim-token"].includes(type)) return true
      }
    }
    return Object.values(rule).some(value => Array.isArray(value)
      ? value.some(child => this.hasContextualSelectorContentRule(child))
      : this.hasContextualSelectorContentRule(value))
  }

  /** For schema-safe roots, clone only the direct children spanning the
   * selection. Untouched siblings stay live and are supplied to root schema
   * validation as read-only content. */
  private cloneSplitValidationRange(root: Element, range: Range) {
    const fullRoot = () => ({simulation: this.cloneRangeIn(getDocumentRoot(), range), partial: null})
    if(!range.collapsed) return fullRoot()

    let hasContextSensitiveRule = false
    let reachedRoot = false
    for(let element: Element | null = getContainer(range.startContainer); element; element = element.parentElement) {
      const content = this.editor.schema.get(element).content
      if(content && ("transparent" in content
        || element === root && this.hasSelectorContentRule(content)
        || element !== root && this.hasContextualSelectorContentRule(content))) hasContextSensitiveRule = true
      if(element === root) {
        reachedRoot = true
        break
      }
    }
    if(!reachedRoot || hasContextSensitiveRule || this.editor.schema.getNamespaceOfElement(root)) {
      return fullRoot()
    }

    const startPath = pathFromNode(root, range.startContainer)
    const endPath = pathFromNode(root, range.endContainer)
    if(!startPath?.length || !endPath?.length) return fullRoot()
    const first = Math.min(startPath[0], endPath[0]), last = Math.max(startPath[0], endPath[0])
    const simulationRoot = cloneWithoutEditorMarkers(root, false, {inert: true}) as Element
    for(let index = first; index <= last; index++) {
      const child = root.childNodes.item(index)
      if(!child) return fullRoot()
      simulationRoot.append(cloneWithoutEditorMarkers(child, true, {inert: true}))
    }
    const point = (path: number[]) => nodeAtPath(simulationRoot, [path[0] - first, ...path.slice(1)])
    const start = point(startPath), end = point(endPath)
    if(!start || !end) return fullRoot()
    const simulatedRange = getInertDocument(simulationRoot).createRange()
    simulatedRange.setStart(start, range.startOffset)
    simulatedRange.setEnd(end, range.endOffset)
    return {
      simulation: {root: simulationRoot, range: simulatedRange},
      partial: {
        root,
        content: () => [
          ...Array.from(root.childNodes).slice(0, first),
          ...Array.from(simulationRoot.childNodes),
          ...Array.from(root.childNodes).slice(last + 1),
        ],
      },
    }
  }

  /** Checks both split halves and their changed parents against the schema by
   * executing the exact operation on a detached clone. */
  private canSplitAtSelection(splitDepth: number, strict: boolean) {
    const root = this.splitValidationRoot($.range, splitDepth)
    const {simulation, partial} = this.cloneSplitValidationRange(root, $.range)
    if(!simulation) return false
    try {
      const {startContainer, startOffset, collapsed} = simulation.range
      const slot = editableSlotAt(this.editor.schema, startContainer, startOffset, collapsed ? "before" : "after")
      simulation.range.deleteContents()
      const {affected, target} = this.splitRange(simulation.range, splitDepth, strict, slot)
      return Boolean(target)
        && Array.from(affected).every(element => element === simulation.root && partial
          ? this.editor.schema.isContentValid(partial.root, partial.content())
          : this.editor.schema.isContentValid(element))
    }
    catch {
      return false
    }
  }

  /** Returns the requested schema-valid split depth. A parent split falls
   * back to splitting only the current element. */
  private allowedSplitDepth(splitDepth: number, strict: boolean) {
    if(this.canSplitAtSelection(splitDepth, strict)) return splitDepth
    if(splitDepth > 0 && this.canSplitAtSelection(0, strict)) return 0
    return null
  }

  /** Whether replacing the current selection with content leaves its immediate
   * content model valid. Transparent mark content resolves through its parent. */
  private canInsertAtSelection(...nodes: Node[]) {
    const container = getContainer($.range.startContainer)
    const simulation = this.cloneRangeIn(container, $.range)
    if(!simulation) return false
    try {
      simulation.range.deleteContents()
      const fragment = simulation.root.ownerDocument.createDocumentFragment()
      const copies = nodes.map(node => cloneWithoutEditorMarkers(node, true, {inert: true}))
      fragment.append(...copies)
      simulation.range.insertNode(fragment)
      const inserted = copies[0]
      const paragraph = inserted.parentElement?.closest("p:not([is])")
      return Boolean(inserted.parentElement)
        && this.editor.schema.isContentValid(inserted.parentElement!)
        && (!paragraph || Array.from(paragraph.childNodes).every(isParagraphContent))
    }
    catch {
      return false
    }
  }

  private boardHeadingAt(node: Node | null) {
    const board = this.editor.features.board
    const scope = board.active ? board.editingScope(node) : null
    return scope?.matches("h2") ? scope : null
  }

  private boardHeadingSelection(range?: Range | null) {
    if(!this.editor.features.board.active) return null
    if(range === undefined) range = $.ranges[0]
    if(!range) return null
    const {startContainer, endContainer, startOffset, endOffset} = range
    if(startContainer === endContainer && endOffset === startOffset + 1) {
      const selected = startContainer.childNodes[startOffset]
      const heading = this.boardHeadingAt(selected ?? null)
      if(heading && selected === heading) return heading
    }
    const heading = this.boardHeadingAt(startContainer)
    return heading && heading.contains(endContainer) ? heading : null
  }

  /** Check contextual schema and caption rules before mutating the document. */
  allowsInsertionAt(nodes: Node[], container?: Node | null) {
    const range = container === undefined ? $.ranges[0] : undefined
    const destination = container === undefined ? range?.startContainer ?? null : container
    const heading = range ? this.boardHeadingSelection(range) : this.boardHeadingAt(destination)
    return this.insertionPlacementCheck(destination, true, heading)(nodes)
  }

  private insertionPlacementCheck(container: Node | null, checkNewSubtree = true, heading: HTMLElement | null = null) {
    const schema = this.editor.schema
    const allowsPlacement = schema.placementCheck(container, checkNewSubtree)
    const parent = container instanceof Element ? container : container?.parentElement
    const caption = parent?.closest("caption:not([is]), figcaption:not([is])")
    return (nodes: Node[]) => {
      if(heading && !nodes.every(isBoardHeadingContent)) return false
      if(!allowsPlacement(nodes)) return false
      if(nodes.some(node => node instanceof Element && node.localName === "figure" && node.namespaceURI === "http://www.w3.org/1999/xhtml" && node.matches("figure:not([is]):has(> figcaption)") && !schema.hasFigureContent(Array.from(node.childNodes)))) return false
      const captions = nodes.filter((node): node is Element => node instanceof Element && (node.localName === "caption" || node.localName === "figcaption")
        && node.namespaceURI === "http://www.w3.org/1999/xhtml" && !node.hasAttribute("is"))
      if(captions.length && (captions.some(node => parent?.localName !== (node.localName === "caption" ? "table" : "figure"))
        || !schema.isContentValid(parent!, [...Array.from(parent!.childNodes).filter(node => !nodes.includes(node)), ...nodes]))) return false
      return !caption || schema.isContentValid(caption, nodes)
    }
  }

  private readonly insertionElements = new Map<string, Node[]>()
  private insertionSnippets = new Map<string, {html: string, nodes: Node[], hasPopup: boolean}>()
  private insertionSchema?: Schema

  private prepareInsertionSnippets(snippets: {id: string, html: string}[]) {
    const schema = this.editor.schema
    const previous = this.insertionSchema === schema ? this.insertionSnippets : null
    if(!previous) this.insertionElements.clear()
    this.insertionSchema = schema
    this.insertionSnippets = new Map(snippets.map(({id, html}) => {
      const cached = previous?.get(id)
      if(cached?.html === html) return [id, cached]
      const fragment = html.trim() ? this.editor.parseHTMLFragment(html).fragment : document.createDocumentFragment()
      const nodes = Array.from(fragment.childNodes).filter(node => !(node instanceof Text) || Boolean(node.data.trim()))
      return [id, {html, nodes: schema.allowsPlacement(null, nodes) ? nodes : [],
        hasPopup: !!fragment.querySelector(".ww-popup, .ww-popup-content[popover]")}]
    }))
  }

  /** Project toolbar availability from the live selection without running insertion commands. */
  unavailableInsertions() {
    const {features, schema} = this.editor
    if(this.insertionSchema !== schema) this.prepareInsertionSnippets(Array.from(this.insertionSnippets, ([id, {html}]) => ({id, html})))
    const selection = document.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    const root = getDocumentRoot()
    // Outside a nested field, the ribbon inserts into the visible slide or canvas body.
    const editingRoot = features.canvas.editingRoot
    const spatial = editingRoot && !this.hasNestedInsertionSelection() ? editingRoot : null
    const selected = features.selection.captureSelectedElement ?? $.selectedElement
    const point = spatial ?? selected?.parentElement ?? range?.startContainer ?? root
    const placement = this.insertionPlacementCheck(point, false, this.boardHeadingSelection(range))
    const locked = this.editor.isEditingLocked || !root.contains(point) && !spatial || !features.board.allowsSelection(range)
      || !spatial && Boolean(atomicEditingContainer(point, schema))
    const inList = !spatial && [range?.startContainer, range?.endContainer].some(node => node && getContainer(node)?.closest?.("li, dt, dd"))
    const inPopup = !spatial && Boolean(popupContentAncestor(selected ?? point) || popupContentAncestor(range?.endContainer ?? null))
    const parent = getContainer(point) ?? root
    const scope = this.widgetEditingScope(parent)
    const direct = parent === scope
    const textBlock = scope && parent.parentElement === scope && this.isTextBlock(parent) ? parent : null
    const rule = scope && (direct || textBlock) ? schema.get(scope).content : undefined
    const flow = rule && "expression" in rule && /^flow[*+]$/.test(rule.source.trim())
    const children = scope && rule && !flow ? Array.from(scope.childNodes) : []
    const selectedIndex = selected && selected.parentElement === scope ? children.indexOf(selected) : -1
    const at = selectedIndex >= 0 ? selectedIndex : range?.startContainer === scope ? range.startOffset
      : textBlock ? children.indexOf(textBlock) + 1 : children.length
    const remove = selectedIndex >= 0 ? 1 : range?.startContainer === scope && range.endContainer === scope ? range.endOffset - at : 0
    const replaceBlock = textBlock && this.insertionReplacement() === textBlock
    const significant = (node: Node) => node.nodeType !== Node.COMMENT_NODE && !(node instanceof Text && !node.data.trim())
    const allowedTypes = new Map<number, Set<string>>()
    const allows = (nodes: Node[], tag?: string, widget = false) => {
      if(locked || !nodes.length || !placement(nodes) || !widget && tag && /^h[1-6]$/.test(tag) && inList) return false
      if(!scope || !rule || textBlock && nodes.every(isParagraphContent)) return true
      if(flow) return nodes.every(node => schema.get(node).group?.includes("flow") || isParagraphContent(node))
      const replacesBlock = textBlock && (replaceBlock || !widget && tag && /^(p|h[1-6])$/.test(tag))
      const index = replacesBlock ? at - 1 : at
      if(tag) {
        let types = allowedTypes.get(index)
        if(!types) {
          types = new Set(schema.findValidContentTypes(scope, undefined, children.slice(0, index).filter(significant)))
          allowedTypes.set(index, types)
        }
        if(!types.has(tag)) return false
      }
      const proposed = [...children.slice(0, index), ...nodes, ...children.slice(index + (replacesBlock ? 1 : remove))]
      return schema.isContentValid(scope, proposed.filter(significant))
    }
    const unavailable: string[] = []
    const checkElement = (tag: string, widget: boolean) => {
      let nodes = this.insertionElements.get(tag)
      if(!nodes) {
        nodes = [widget ? schema.create(tag, getInertDocument()) : this.ribbonElement(tag)]
        this.insertionElements.set(tag, nodes)
      }
      if(!allows(nodes, tag, widget)
        || widget && !scope && !schema.get(tag).group?.includes("flow") && !schema.isPhrasing(tag)) {
        unavailable.push(`${widget ? "widget" : "element"}:${tag}`)
      }
    }
    for(const {tag} of insertionMenuItems) if(tag) checkElement(tag, false)
    for(const tag of new Set([...schema.getGroupMembers("widget"), ...schema.getGroupMembers("widgetinline")])) checkElement(tag, true)
    for(const [id, {nodes, hasPopup}] of this.insertionSnippets) {
      if(inPopup && hasPopup || !allows(nodes)) unavailable.push(id)
    }
    return unavailable
  }

  /** Inserts a break only when it is valid at the current selection. */
  private insertBreak(type: "br" | "wbr", preserveContainer = false) {
    if(!this.editor.features.selection.normalizePopupSelection()) return
    // Freeform carets between breaks stay in their existing text container.
    // An empty list still needs its first real item before it can hold a break.
    if(preserveContainer) this.editor.features.list.materializeVirtualItem()
    else this.ensureTextBlock()
    const element = document.createElement(type)
    if(!this.canInsertAtSelection(element)) return
    this.editor.features.mark.finishAutomaticLinkBeforeBreak()
    this.insertAtSelection(element)
    if(type !== "br" || !element.isConnected) return

    // Like native editing, represent a final empty line with two breaks.
    // A lone trailing BR is collapsed by the browser, including for typing.
    // Inspect the live inline run, including siblings outside nested marks,
    // so an existing following break or other content can supply the line.
    const hasContent = (node: Node): boolean => {
      if(node instanceof Text) {
        if(!node.data) return false
        if(node.data.trim()) return true
        const whitespace = getComputedStyle(node.parentElement!).whiteSpace
        return ["pre", "pre-wrap", "break-spaces"].includes(whitespace) ? Boolean(node.data)
          : whitespace === "pre-line" && /[\r\n]/.test(node.data)
      }
      return node instanceof Element && (!isMarkElement(node) || Array.from(node.childNodes).some(hasContent))
    }
    let end: Node = element
    while(end.parentElement) {
      const parent = end.parentElement
      const siblings = Array.from(parent.childNodes)
      if(siblings.slice(siblings.indexOf(end as ChildNode) + 1).some(hasContent)) return
      if(parent === document.body || this.editor.schema.isBlock(parent)) break
      end = parent
    }
    const terminal = document.createElement("br")
    if(!this.canInsertAtSelection(terminal)) return
    element.after(terminal)
    this.moveAfterInsertedNode(element)
  }

  private keepBreakInsideContainer(event: Event) {
    if(event.defaultPrevented || this.editor.isEditingLocked || this.editor.features.selection.isCaptureSelection
      || this.editor.features.mark.isSVGTextSelection || isAppendixInteraction(event)
      || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event)
      || !($.isTextSelection || $.isEmpty)) return false
    const range = $.range
    if(!document.body.contains(range.startContainer) || !document.body.contains(range.endContainer)
      || atomicEditingContainer(range.startContainer, this.editor.schema)
      || atomicEditingContainer(range.endContainer, this.editor.schema)) return false
    // A standalone editing region cannot split into a new sibling in its
    // parent's scope. Keep Enter useful without moving or copying its policy.
    if(this.editor.options.reader) {
      const block = getContainer(range.startContainer)?.closest("p, h1, h2, h3, h4, h5, h6, pre, li, td, th")
      if(block?.contains(range.endContainer) && ownsDistributionInstruction(block)) return true
    }
    for(let element: Element | null = getContainer(range.startContainer); element && element !== document.body; element = element.parentElement) {
      if(["left", "right"].includes(getComputedStyle(element).float)) return element.contains(range.endContainer)
    }
    const container = this.editor.features.canvas.active ? document.body
      : this.editor.positioning.bounded ? this.editor.positioning.surfaceAt(range.startContainer) : null
    if(!container || !container.contains(range.startContainer) || !container.contains(range.endContainer)) return false
    // Ordinary Enter belongs to semantic list editing, including virtual first
    // items. Modified Enter and insertLineBreak retain freeform soft breaks.
    const paragraph = event instanceof KeyboardEvent
      ? !event.altKey && !event.shiftKey && !modifierKeyDown(event)
      : event instanceof InputEvent && event.inputType === "insertParagraph"
    const list = getContainer(range.startContainer)?.closest("ul, ol, menu, dl")
    if(paragraph && list?.contains(range.endContainer)) return false
    let root: Element | null = getContainer(range.startContainer)
    while(root && root.parentElement !== container) root = root.parentElement
    return Boolean(root && !slideLayoutRole(root) && root.contains(range.endContainer))
  }

  /** Splits the logical block at the current caret and, for a deeper split,
   * promotes the split through its ancestors. The first right-hand block is
   * retained as the editing target. */
  private splitAtSelection(splitDepth: number, strict: boolean, slot?: EditableSlot | null) {
    const {target} = this.splitRange($.range, splitDepth, strict, slot)

    if(target) {
      this.moveToStart(target)
      const details = target.closest("details") as HTMLDetailsElement | null
      if(details && !target.matches("summary")) details.open = true
    }
  }

  /** Split a list item using the current live range while keeping the split
   * within the authored item's current DOM shape. */
  splitListItem(item: HTMLElement) {
    const root = getDocumentRoot()
    const selection = document.getSelection()
    if(item.localName !== "li" || !item.isConnected || !root.contains(item)
      || !item.parentElement?.matches("ul, ol, menu") || !selection?.rangeCount) return
    const range = $.range
    if(!item.contains(range.startContainer) || !item.contains(range.endContainer)
      || atomicEditingContainer(range.startContainer, this.editor.schema)
      || atomicEditingContainer(range.endContainer, this.editor.schema)) return

    let container: Element | null = this.splitContainer(range)
    let depth = 0
    while(container && container !== item) {
      if(!item.contains(container)) return
      container = container.parentElement
      depth++
    }
    if(container !== item) return
    this.withNormalization(() => {
      $.delete()
      this.splitAtSelection(depth, false)
    })
  }

  private get snippetTarget() {
    if(!document.getSelection()?.rangeCount) return null
    const root = getDocumentRoot()
    const selected = this.editor.features.selection.captureSelectedElement
      ?? this.editor.features.selection.selectedSectionElement ?? $.selectedElement
    const topLevel = (element: Element) => element === root || element === document.body || this.editor.positioning.isSurface(element) || Boolean(boardLayoutRole(element))
    const block = getSelectionAnchorBlock(this.editor.schema)
    const anchor = $.anchor instanceof Element ? $.anchor : $.anchor?.parentElement
    let container = selected ?? ($.isEmpty && $.anchor instanceof Element ? anchor
      : block instanceof Element && !topLevel(block) ? block : anchor)
    while(!selected && container && isMarkElement(container)) container = container.parentElement
    return container instanceof Element && container.isConnected && root.contains(container)
      && !topLevel(container) && !slideLayoutRole(container) && !$.isMultiElementSelection ? container : null
  }

  private elementSnippet(container: Element | null) {
    if(!container) return null
    const fragment = getInertDocument(container).createDocumentFragment()
    fragment.append(cloneWithoutEditorMarkers(container, true, {inert: true}))
    return this.serializeSnippet(fragment, container.localName)
  }

  private serializeSnippet(fragment: DocumentFragment, fallbackLabel: string) {
    const {html, text} = this.editor.serializeClipboardFragment(fragment)
    return {html, label: text.trim().replace(/\s+/g, " ").slice(0, 80) || fallbackLabel}
  }

  /** Recheck the live range for each virtual key. A pending host command can
   * arrive after a widget, remote change, or object selection has moved it. */
  get canTypeWithTextKeyboard(): boolean {
    const selection = document.getSelection()
    const features = this.editor.features
    if(selection?.rangeCount !== 1 || this.editor.isEditingLocked || this.editor.options.reader
      || features.selection.isInDragSelection || features.selection.selectedSectionElement || features.selection.isCaptureSelection
      || features.table.hasCellSelection || features.math.activeMath || features.list.isVirtualSelection
      || features.mark.isSVGTextSelection || $.isMultiElementSelection || $.isElementSelection
      || !features.slides.allowsSelection() || !features.board.allowsSelection()
      || isAppendixInteraction() || document.activeElement?.matches("input, textarea, select")
      || focusedWidgetHost()?.shadowRoot?.activeElement) return false
    // In designMode WebKit reads inputmode from the focused editing host.
    // An advisory attribute on an unfocused inline child does not open its
    // own keyboard, so the document must still provide text entry there.
    const focused = document.activeElement
    if(focused && focused !== document.body && focused !== document.documentElement
      && focused.matches('[contenteditable]:not([contenteditable="false" i]):not([inputmode="none" i])')) return false
    const nativeMode = '[inputmode]:not([inputmode="none" i])'
    if([document.documentElement, document.body, document.activeElement].some(element => element?.matches(nativeMode))) return false

    const root = getDocumentRoot()
    const editable = (node: Node | null) => {
      const element = isElement(node) ? node : node?.parentElement
      return element instanceof HTMLElement && root.contains(element)
        && !element.closest('[contenteditable="false" i], [inert], [hidden], input, textarea, select')
        && !atomicEditingContainer(element, this.editor.schema)
    }
    if(!editable(selection.anchorNode) || selection.anchorNode !== selection.focusNode && !editable(selection.focusNode)) return false
    const anchor = selection.anchorNode
    if(selection.isCollapsed && isElement(anchor) && this.isTextBlock(anchor)
      && (isEmptyParagraph(anchor) || !anchor.childNodes.length || anchor.childNodes.length === 1 && anchor.firstElementChild?.matches("br"))) return true
    return !$.isGapSelection && $.isTextSelection
  }

  private textKeyboardInput(command: "insert" | "backspace" | "enter", text?: string) {
    if(!this.editor.touchKeyboardActive || !this.canTypeWithTextKeyboard
      || !["insert", "backspace", "enter"].includes(command)
      || command === "insert" && (typeof text !== "string" || !text.length)) return false
    const inputType = command === "insert" ? "insertText" : command === "backspace" ? "deleteContentBackward" : "insertParagraph"
    const init = {inputType, data: command === "insert" ? text : null, bubbles: true, composed: true}
    const target = this.widgetEditingScope($.anchor) ?? document.body
    const {startContainer, startOffset, endContainer, endOffset} = $.range
    // Let marks, lists, captions and other editing features handle input just
    // as they do for the native keyboard before applying the ordinary edit.
    if(!target.dispatchEvent(new InputEvent("beforeinput", {...init, cancelable: true}))) return true
    if(!this.editor.touchKeyboardActive || !this.canTypeWithTextKeyboard) return false
    const range = $.range
    if(range.startContainer !== startContainer || range.startOffset !== startOffset
      || range.endContainer !== endContainer || range.endOffset !== endOffset
      || target !== (this.widgetEditingScope($.anchor) ?? document.body)) return false
    if(command === "enter") this.insert()
    else if(command === "backspace") this.delete("backward")
    // Browser insertion preserves rendered spaces and the native input event.
    else if(document.execCommand?.("insertText", false, text)) return true
    else if(range.startContainer === range.endContainer && range.startContainer instanceof Text) {
      const node = range.startContainer, offset = range.startOffset
      node.replaceData(offset, range.endOffset - offset, text!)
      $.move(node, offset + text!.length)
    }
    else this.insertAtSelection(document.createTextNode(text!))
    target.dispatchEvent(new InputEvent("input", init))
    return true
  }

  actions = {
    setInsertionSnippets: ({snippets}: {type: "setInsertionSnippets", snippets: {id: string, html: string}[]}) => {
      this.prepareInsertionSnippets(snippets)
    },
    textKeyboardInput: ({command, text}: {type: "textKeyboardInput", command: "insert" | "backspace" | "enter", text?: string}) => this.textKeyboardInput(command, text),
    hoverInsertion: ({hovered, tag}: {type: "hoverInsertion", hovered: boolean, tag?: string}) => this.hoverInsertion(hovered, tag),
    insertElement: ({tag}: {type: "insertElement", tag: string}) => {
      if(this.editor.isEditingLocked || !insertionMenuItems.some(item => item.tag === tag)) return
      this.hoverInsertion(false)
      const previous = this.commandPlacement
      this.commandPlacement = true
      try { this.editor.positioning.insertCentered(() => this.createRibbonElement(tag)) }
      finally { this.commandPlacement = previous }
    },
    insertRibbonDrop: ({html, position}: {type: "insertRibbonDrop", html: string, position: RibbonDropPosition, packageSnippet?: boolean}) =>
      this.insertRibbonDrop(html, position),
    capturePackageInsertion: ({}: {type: "capturePackageInsertion"}) => this.capturePackageInsertion(),
    insertPackageSnippet: ({html, selection}: {type: "insertPackageSnippet", html: string, selection: PackageInsertionSelection}) =>
      this.insertPackageSnippet(html, selection),
    insert: ({html, strict}: {type: "insert", html: string, strict?: boolean}) => (
      this.editor.features.migration.needsMigration(html)
        ? this.#insertMigratedHTML(html, strict)
        : this.insertHTML(html, strict)
    ),
    delete: ({direction}: {type: "delete", direction?: "forward" | "backward"}) => {
      this.delete(direction)
    },
    wrap: ({wrapper}: {type: "wrap", wrapper: string}) => {
      this.wrap(this.editor.parseHTMLFragment(wrapper).fragment)
    },
    lift: ({}: {type: "lift"}) => {
      this.lift()
    },
    copy: ({}: {type: "copy"}) => {
      return this.copy()
    },
    getDraggedSnippet: ({token}: {type: "getDraggedSnippet", token: string}) => {
      const source = this.snippetDrag
      if(!source || source.token !== token) return null
      this.snippetDrag = null
      if(!getDocumentRoot().contains(source.element)) return null
      return this.elementSnippet(source.element)
    },
    getSnippet: ({}: {type: "getSnippet"}) => $.isMultiElementSelection
      ? this.serializeSnippet($.copy(), $.selectedElements[0].localName)
      : this.elementSnippet(this.snippetTarget),
    hoverSnippet: ({hovered}: {type: "hoverSnippet", hovered: boolean}) => {
      this.editor.features.selection.showSnippetHover(hovered ? this.snippetTarget : null)
    },
    cut: ({}: {type: "cut"}) => {
      return this.cut()
    },
    paste: ({}: {type: "paste"}) => {
      return this.paste()
    },
    setAttributes: ({attrs}: {type: "setAttributes", attrs: Record<string, string | null>}) => {
      this.setAttributes(attrs)
    },
    setSelectedElementAttribute: ({selectionType, name, value, previousName}: {
      type: "setSelectedElementAttribute", selectionType: ElementSelectionType, name: string, value: string | null, previousName?: string,
    }) => this.setSelectedElementAttribute(selectionType, name, value, previousName),
    setSelectedElementStyles: ({selectionType, styles}: {
      type: "setSelectedElementStyles", selectionType: ElementSelectionType, styles: Record<string, ElementStyleMutation>,
    }) => this.setSelectedElementStyles(selectionType, styles),
    deletePopupPart: ({path}: {type: "deletePopupPart", path: number[]}) => {
      const part = nodeAtPath(document.body, path)
      if(!isElement(part) || !["toggle", "content"].includes(popupElementRole(part) ?? "")) return false
      this.editor.features.selection.selectElement(part)
      if($.selectedElement !== part) return false
      this.delete()
      return true
    },
    setElementAttribute: ({
      path,
      targetId,
      localName,
      namespaceURI,
      name,
      previousName,
      value,
    }: {
      type: "setElementAttribute"
      path: number[] | null
      targetId?: string
      localName: string
      namespaceURI: string | null
      name: string
      previousName?: string
      value: string | null
    }) => this.setElementAttribute(path, targetId, localName, namespaceURI, name, value, previousName),
    getStyleState: ({properties, topLevel}: {type: "getStyleState", properties?: string[], topLevel?: boolean}) => {
      if(properties !== undefined && (!Array.isArray(properties) || properties.some(name => typeof name !== "string"))) {
        throw new TypeError("Style-state property names must be strings")
      }
      return topLevel && !this.editor.features.table.hasCellSelection
        ? this.getElementsStyleState(properties, this.topLevelStyleTargets, true) : this.getStyleState(properties)
    },
    setStyle: ({styles, topLevel, boxPreset}: {type: "setStyle", styles: Record<string, ElementStyleMutation>, topLevel?: boolean, boxPreset?: boolean}) => {
      if(topLevel && !this.editor.features.table.hasCellSelection) {
        const targets = this.topLevelStyleTargets
        if(!targets.length) return
        const entries = this.validateElementStyles(styles)
        this.applyStyleToElements(targets.map(target => this.documentStyleTarget(target)), entries, {wholeFigure: true, boxPreset})
      }
      else this.setStyle(styles, boxPreset)
    },
    setDocumentThemeStyles: ({styles}: {type: "setDocumentThemeStyles", styles: Record<string, ElementStyleMutation>}) => {
      const entries = this.validateElementStyles(styles).filter(entry => documentThemeProperties.includes(entry.name))
      if(!entries.length || this.editor.isEditingLocked) return false
      const target = this.documentStyleTarget(getDocumentRoot())
      const end = this.editor.doc.beginUndoGroup()
      try {
        // Theme overrides can have been set on either root across layout
        // changes. Clear the other declaration so it cannot mask this preset.
        let changed = false
        for(const entry of entries) {
          const destination = this.stylePropertyTarget(target, entry.name)
          const other = destination === document.documentElement ? document.body : document.documentElement
          changed = this.applyStyleEntries(other, [{...entry, value: null}]) || changed
          if(!this.inlineStyleOf(other)?.length) other.removeAttribute("style")
        }
        return this.applyElementStyleEntries(target, entries) || changed
      }
      finally { end() }
    },
    resetStyle: ({topLevel}: {type: "resetStyle", topLevel?: boolean}) => {
      const cells = this.editor.features.table.hasCellSelection ? this.editor.features.table.selectedCells : []
      const targets = topLevel && !cells.length ? this.topLevelStyleTargets
        : cells.length ? cells : $.isMultiElementSelection ? $.selectedElements : [this.styleTarget]
      return this.resetStyleAttributes(targets, topLevel && !cells.length)
    },
    setBlockStyle: ({styles}: {type: "setBlockStyle", styles: Record<string, ElementStyleMutation>}) => {
      this.setBlockStyle(styles)
    },
    setBlockType: ({tag, selectionType}: {type: "setBlockType", tag: BlockFormatTag, selectionType?: ElementSelectionType}) => {
      this.setBlockType(tag, selectionType)
    },
    setHeadingGroupLevel: ({level}: {type: "setHeadingGroupLevel", level: HeadingGroupSelectionState["heading"]}) => {
      this.setHeadingGroupLevel(level)
    },
    addHeadingGroupText: ({position}: {type: "addHeadingGroupText", position: "before" | "after"}) => {
      if(position !== "before" && position !== "after") throw new TypeError("Unsupported heading-group text position")
      this.addHeadingGroupText(position)
    },
    cycleCaption: ({}: {type: "cycleCaption"}) => this.cycleCaption(),
    setCaption: ({position, alignment}: {type: "setCaption", position: "none" | "above" | "below", alignment?: "left" | "center" | "right"}) => {
      if(!["none", "above", "below"].includes(position)) throw new TypeError("Unsupported caption position")
      if(alignment !== undefined && !["left", "center", "right"].includes(alignment)) throw new TypeError("Unsupported caption alignment")
      return this.setCaption(position, alignment)
    },
    addFigureCaption: ({position}: {type: "addFigureCaption", position: "before" | "after"}) => {
      if(position !== "before" && position !== "after") throw new TypeError("Unsupported figure-caption position")
      return this.addFigureCaption(position)
    },
    editFigureCaption: ({}: {type: "editFigureCaption"}) => this.editFigureCaption(),
  } as const

  /** Browser text replacement may otherwise insert a bare text node between
   * BODY children. Handle selections that cross editing blocks ourselves so
   * a root-level insertion point is materialized as a text block. */
  private replacesStructureWithText() {
    if($.isEmpty) return false
    const selected = $.selectedElement
    if(selected === getDocumentRoot() || selected === document.body) return true
    const common = getContainer($.range.commonAncestorContainer)
    return isDocumentRoot(common)
      || getSelectionAnchorBlock(this.editor.schema) !== getSelectionFocusBlock(this.editor.schema)
  }

  private selectedParagraphs({startContainer, endContainer}: Range) {
    if(!(startContainer instanceof Text) || !(endContainer instanceof Text)) return
    const left = startContainer.parentElement?.closest("p:not([is])")
    const right = endContainer.parentElement?.closest("p:not([is])")
    if(!left || !right || left === right || left.parentElement !== right.parentElement
      || isOutOfFlow(left) || isOutOfFlow(right) || $.excludedFlowElements.length
      || atomicEditingContainer(startContainer, this.editor.schema) || atomicEditingContainer(endContainer, this.editor.schema)) return
    return {left, right, startContainer}
  }

  /** Replacing a selection removes the paragraph breaks just as Backspace
   * does. Keep both shells if a merge would erase metadata or change policy. */
  private deleteBetweenParagraphs(range: Range, direction: "backward" | "forward" = "backward", typing = false) {
    const paragraphs = this.selectedParagraphs(range)
    if(!paragraphs) return false
    const {left, right, startContainer} = paragraphs
    const {startOffset} = range
    const [target, removed] = direction === "forward" ? [right, left] : [left, right]
    const join = !ownsDistributionInstruction(left) && !ownsDistributionInstruction(right)
      && !removed.id && Array.from(removed.attributes).every(attr => target.getAttributeNS(attr.namespaceURI, attr.localName) === attr.value)
      && this.canJoinDeletionBlocks(left, right, direction)
    this.deleteSelectedContent(typing)
    // Inside a quote or table cell this boundary need not be a gap caret.
    if(join && left.isConnected && left.nextSibling === right) this.joinDeletionBlocks(left, right, direction)
    // Typing belongs to the original run. A new paragraph in the gap could
    // fall outside its permission scope or inherit the suffix's formatting.
    if(startContainer.isConnected && (left.contains(startContainer) || right.contains(startContainer))) {
      $.move(startContainer, Math.min(startOffset, startContainer.length))
    }
    else if(left.isConnected && right.isConnected) $.move(left, left.childNodes.length - Number(isDistributionPI(left.lastChild)))
    if(!typing) this.preserveTrailingDeletionSpace()
    return true
  }

  /** Gecko can consume a preceding BR when replacing text across two
   * inline marks. Keep the break and type into the first selected run. */
  private replaceAfterLineBreak(text: string) {
    const {startContainer, startOffset, endContainer} = $.range
    if(startOffset || !(startContainer instanceof Text) || !(endContainer instanceof Text)
      || startContainer === endContainer) return false
    let first: Node = startContainer
    while(!first.previousSibling && first.parentElement && isMarkElement(first.parentElement)) first = first.parentElement
    if(!(first.previousSibling instanceof HTMLBRElement) || getContainer(startContainer) !== getContainer(endContainer)) return false
    this.withNormalization(() => {
      this.deleteSelectedContent(true)
      if(startContainer.isConnected) $.move(startContainer, 0)
      this.insertAtSelection(document.createTextNode(text))
    })
    return true
  }

  private replaceStructuredSelectionWithText(text: string) {
    const range = $.range
    const start = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement
    const heading = start?.closest(":is(h1, h2, h3, h4, h5, h6):not([is])")
    if(heading && isPointAtBoundary(heading, range.startContainer, range.startOffset, "start")) {
      // A native triple-click can include the line break after a heading and
      // end at the start of the next block without selecting any of its content.
      const next = heading.nextElementSibling
      const endsAtHeadingGap = range.endContainer === heading.parentNode
        && range.endContainer.childNodes[range.endOffset - 1] === heading
      if(endsAtHeadingGap || next && this.editor.schema.isBlock(next)
        && isPointAtBoundary(next, range.endContainer, range.endOffset, "start")) {
        const tail = range.cloneRange()
        tail.setStartAfter(heading)
        if(!tail.toString().trim()) {
          $.selectRange(range.startContainer, range.startOffset, heading, heading.childNodes.length)
          return this.insertAtSelection(document.createTextNode(text))
        }
      }
    }
    return this.withNormalization(() => {
      if(!this.deleteBetweenParagraphs(range, "backward", Boolean(text))) $.delete()
      this.ensureTextBlock()
      if(text) this.insertAtSelection(document.createTextNode(text))
    })
  }

  /** Word/platform deletion conventions: Option deletes a word and Command
   * deletes to the line boundary on Apple platforms; Ctrl deletes a word on
   * other platforms. Block deletion remains available as an explicit action. */
  private deletionGranularity(event: KeyboardEvent): Granularity {
    if(isOnApple()) {
      if(event.metaKey) return "lineboundary"
      if(event.altKey) return "word"
    }
    else if(event.ctrlKey) return "word"
    return "character"
  }

  /** Native target ranges preserve the distinction between visual wraps and
   * hard breaks, including on browsers without paragraphboundary movement. */
  deleteInput(event: InputEvent) {
    const direction = event.inputType.toLowerCase().includes("backward") ? "backward" : "forward"
    const granularity = event.inputType.includes("Word") ? "word"
      : event.inputType.includes("SoftLine") ? "lineboundary"
      : event.inputType.includes("HardLine") ? "paragraphboundary" : "character"
    if($.isEmpty && event.inputType.includes("Line")) {
      const {board, slides} = this.editor.features
      const layout = board.active ? board.editingScope($.anchor) : slides.active ? slides.containingSlide($.anchor) : null
      const flow = $.flowRoot
      const scope = this.widgetEditingScope($.anchor) ?? (layout?.contains(flow) ? flow : layout)
      const slot = this.editableSlotForInsertion()
      const bounds = slot ? editableSlotRun(slot).range : null
      const [target] = event.getTargetRanges?.() ?? []
      if(target) {
        const root = scope ?? flow
        if(!root.contains(target.startContainer) || !root.contains(target.endContainer)) return
        const range = document.createRange()
        try {
          range.setStart(target.startContainer, target.startOffset)
          range.setEnd(target.endContainer, target.endOffset)
        }
        catch { return }
        // An earlier listener may have replaced the caret or target content.
        if(range.collapsed || range.comparePoint($.anchor!, $.anchorOffset) !== 0) return
        if(bounds && bounds.comparePoint(range.startContainer, range.startOffset) < 0) {
          range.setStart(bounds.startContainer, bounds.startOffset)
        }
        if(bounds && bounds.comparePoint(range.endContainer, range.endOffset) > 0) {
          range.setEnd(bounds.endContainer, bounds.endOffset)
        }
        $.selectRange(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
      }
      else if(event.inputType === "deleteEntireSoftLine") {
        $.moveBy("lineboundary", "backward")
        if(bounds && $.anchor && !bounds.isPointInRange($.anchor, $.anchorOffset)) $.move(bounds.startContainer, bounds.startOffset)
        else if(scope && !scope.contains($.anchor)) $.move(scope)
        $.extendBy("lineboundary", "forward")
        if(bounds && $.focus && !bounds.isPointInRange($.focus, $.focusOffset)) $.extend(bounds.endContainer, bounds.endOffset)
        else if(scope && !scope.contains($.focus)) $.extend(scope, scope.childNodes.length)
      }
    }
    this.delete(direction, granularity)
  }

  /** Applies a conservative two-em paragraph indent at a block boundary or
   * across a block selection. Padding preserves the auto margins that center
   * prose in its column. Existing non-em author values are left alone. */
  private adjustSelectedBlockIndent(direction: -1 | 1) {
    const selection = document.getSelection()
    const blocks = this.selectedTextBlocks()
    if(!selection || !blocks.length) return false
    if(selection.isCollapsed && direction > 0 && !isCaretAtBoundary(blocks[0], "start")) return false

    let changed = false
    this.withNormalization(() => blocks.forEach(block => {
      const style = this.inlineStyleOf(block)
      if(!style) return
      const authored = style.getPropertyValue("padding-inline-start").trim()
      const zero = !authored || /^[-+]?0(?:[a-z%]+)?$/i.test(authored)
      const match = authored.match(/^([-+]?(?:\d+(?:\.\d+)?|\.\d+))em$/i)
      if(!zero && !match) return
      const current = zero ? 0 : Number.parseFloat(match![1])
      const next = Math.max(0, current + direction * 2)
      if(next === current) return
      if(next === 0) style.removeProperty("padding-inline-start")
      else style.setProperty("padding-inline-start", `${next}em`)
      changed = true
    }))
    return changed
  }

  // Floated and freeform text roots retain their structure on Enter. Deliberate drags
  // can also target widget/control surfaces and the canvas's shadow slot.
  captureListeners: DocumentListenerMap = {
    "scroll": () => { if(this.insertionHovered) this.refreshInsertionPreview() },
    "keydown": event => {
      if(event.key !== "Enter" || event.isComposing || !this.keepBreakInsideContainer(event)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.insertBreak(event.altKey && event.shiftKey ? "wbr" : "br", true)
    },
    "beforeinput": event => {
      if(!["insertParagraph", "insertLineBreak"].includes(event.inputType) || !this.keepBreakInsideContainer(event)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.insertBreak("br", true)
    },
    "dragstart": event => {
      const origin = event.composedPath()[0]
      const widget = widgetHostForShadowInteraction(event, this.editor.schema)
      // Only explicitly forwarded native handles enter the editor pipeline;
      // private widget drags and ordinary text controls remain widget-owned.
      if(widget && origin instanceof HTMLElement && origin.draggable && !isWidgetShadowInteraction(event, this.editor.schema)) {
        this.startNodeDrag(event, widget)
      }
    },
    "dragover": event => {
      // Ribbon content can land on appendix chrome. Give the graphic beneath
      // it first refusal before resolving a document insertion point.
      if(event.dataTransfer?.types.includes(graphicShapeDragType) || this.ribbonSurfaceDrag(event)) {
        this.editor.features.graphic.captureListeners.dragover?.(event)
        if(!isWidgetShadowInteraction(event, this.editor.schema)) this.dragOver(event)
        return
      }
      if(this.ribbonSurfaceDrag(event) || this.nodeDrag && (isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event))) this.dragOver(event)
    },
    "drop": event => {
      if(event.dataTransfer?.types.includes(graphicShapeDragType) || this.ribbonSurfaceDrag(event)) {
        this.editor.features.graphic.captureListeners.drop?.(event)
        if(!isWidgetShadowInteraction(event, this.editor.schema)) this.drop(event)
        return
      }
      if(this.ribbonSurfaceDrag(event) || this.nodeDrag && (isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event))) this.drop(event)
    },
    "dragend": () => {
      if(this.nodeDrag || this.floatDropTargets || this.floatDropPreviewOwner === "transfer"
        || hasPresentationState(document.body, "drop-selection-active")) this.endNodeDrag()
    },
  }

  passiveListeners: DocumentListenerMap = {
    "selectionchange": () => { if(this.insertionHovered) this.refreshInsertionPreview() },
  }

  /** Keyboard and input behavior: Enter splits the containing block
   * (Shift/Alt: <br>, Alt+Shift: <wbr>, modifier: split the parent), deletion
   * follows platform word/line modifiers, and Tab adjusts paragraph indent
   * only where list/table handlers have not already supplied semantics. */
  activeListeners: DocumentListenerMap = {
    "dragstart": event => {
      const selected = $.selectedElement
      if(selected && event.target instanceof Node && selected.contains(event.target)) this.startNodeDrag(event, selected)
    },
    "dragover": event => this.dragOver(event),
    "dragleave": event => this.dragLeave(event),
    "drop": event => this.drop(event),
    "beforeinput": ev => {
      if(ev.defaultPrevented || this.editor.features.mark.isSVGTextSelection) return
      const selection = document.getSelection()
      if(selection) constrainEditableSlotSelection(this.editor.schema, selection)
      if(["insertFromPaste", "insertFromDrop"].includes(ev.inputType)) {
        const paste = ev.inputType === "insertFromPaste"
        if(paste && !ev.cancelable) return
        if(!this.insertTransferredData(ev, ev.dataTransfer, paste)) ev.preventDefault()
        return
      }
      if(ev.cancelable && !ev.isComposing && ev.data !== null && selection?.rangeCount
        && (ev.inputType === "insertText" || ev.inputType === "insertReplacementText")
        && this.editableSlotForInsertion()?.host === $.range.startContainer) {
        ev.preventDefault()
        this.insertAtSelection(document.createTextNode(ev.data))
        return
      }
      if($.isMultiElementSelection || $.excludedFlowElements.length) {
        if(ev.inputType.startsWith("delete")) {
          ev.preventDefault()
          this.delete()
          return
        }
        if(["insertText", "insertReplacementText", "insertCompositionText"].includes(ev.inputType) && ev.data !== null) {
          ev.preventDefault()
          this.insertAtSelection(document.createTextNode(ev.data))
          return
        }
      }
      // Use the same outer boundary as caret painting and arrow navigation.
      // Chromium may otherwise route an insertion into the adjacent button.
      if($.isEmpty && !ev.isComposing && ["insertText", "insertReplacementText"].includes(ev.inputType)
        && ev.data && this.editor.features.selection.isOutsidePopupBoundary()) {
        ev.preventDefault()
        this.insertAtSelection(document.createTextNode(ev.data))
        return
      }
      const selected = $.selectedElement
      if(ev.inputType.startsWith("delete") && (selected === getDocumentRoot() || selected === document.body)) {
        ev.preventDefault()
        this.delete(ev.inputType.toLowerCase().includes("backward") ? "backward" : "forward")
        return
      }
      const container = $.anchorContainer
      const summary = container?.closest("summary")
      // Touch keyboards and the browser's Edit menu can skip keydown.
      if(ev.cancelable && !ev.isComposing
        && (ev.inputType === "deleteContentBackward" || ev.inputType === "deleteContentForward")
        && (ev.inputType === "deleteContentBackward" && this.adjacentParagraphsAtCaret()
          || !$.isEmpty && this.selectedParagraphs($.range))) {
        ev.preventDefault()
        this.deleteInput(ev)
        return
      }
      const anchor = $.anchor
      // Keep the separator on its original side of the split. Native
      // paragraph insertion can rewrite whitespace at the new block edges.
      const paragraphSplit = ev.inputType === "insertParagraph" && ev.cancelable && !ev.isComposing
        && container?.matches("p:not([is])") && $.isEmpty && anchor instanceof Text
        && /[ \u00a0]/.test(anchor.data.slice(Math.max(0, $.anchorOffset - 1), $.anchorOffset + 1))
        && !atomicEditingContainer(anchor, this.editor.schema)
      if(ev.inputType.startsWith("delete") && ($.anchorContainer?.closest("details") || this.widgetEditingScope($.anchor))) {
        ev.preventDefault()
        this.deleteInput(ev)
        return
      }
      if(ev.inputType === "insertParagraph" && (summary?.parentElement?.matches("details")
        || paragraphSplit
        || !ev.isComposing && container && this.startsStyledParagraph($.range, container)
        || $.anchorContainer?.closest("caption, figcaption")
        || this.widgetEditingScope($.anchor)
        || $.anchorContainer?.matches("h1, h2, h3, h4, h5, h6")
        || $.anchorContainer?.closest(attributionSelector))) {
        ev.preventDefault()
        const split = this.widgetSplitMode($.anchor)
        if(split === "line") this.insertBreak("br")
        else this.insert(undefined, split === "self" ? 1 : 0)
        return
      }
      if(ev.inputType === "insertLineBreak") {
        ev.preventDefault()
        this.insertBreak("br")
        return
      }

      if(["insertText", "insertReplacementText"].includes(ev.inputType)
        && ev.data !== null && this.replacesStructureWithText()) {
        ev.preventDefault()
        this.replaceStructuredSelectionWithText(ev.data)
        return
      }
      if(ev.cancelable && !ev.isComposing && ev.data && !$.isEmpty
        && (ev.inputType === "insertText" || ev.inputType === "insertReplacementText")
        && this.replaceAfterLineBreak(ev.data)) {
        ev.preventDefault()
        return
      }

      const isVirtualSelection = $.isGapSelection || $.isEmptyDocumentSelection
        || $.isEmptySelection && (isContentfulWidget($.anchor, this.editor.schema) || this.editor.positioning.isSurface($.anchor))
      if(!isVirtualSelection) return

      if(ev.inputType === "insertParagraph") {
        ev.preventDefault()
        this.insert()
      }
      else if(["insertText", "insertReplacementText"].includes(ev.inputType) && ev.data !== null) {
        const target = this.ensureTextBlock()
        if(target) {
          ev.preventDefault()
          this.insertAtSelection(document.createTextNode(ev.data))
        }
      }
      else if(ev.inputType.startsWith("insert")) {
        this.ensureTextBlock()
      }
    },
    "compositionstart": () => {
      this.ensureTextBlock()
    },
    "paste": ev => {
      if(ev.defaultPrevented || !ev.cancelable) return
      if(!this.insertTransferredData(ev, ev.clipboardData, true) && ($.isGapSelection || $.isEmptyDocumentSelection)) {
        this.ensureTextBlock()
      }
    },
    "copy": ev => {
      if(ev.defaultPrevented || !ev.clipboardData || !$.excludedFlowElements.length && !$.listItemRange) return
      ev.preventDefault()
      const {clipboardHTML: html, text} = this.editor.serializeClipboardFragment($.copy())
      writeClipboardTransfer(ev.clipboardData, html, text)
    },
    "cut": ev => {
      if(ev.defaultPrevented || !ev.clipboardData) return
      if(this.editor.features.selection.captureSelectedElement && (this.editor.features.graphic.selectedShapes.length
        || this.editor.features.graphic.textEditingRange)) return
      if(this.editor.features.selection.captureSelectedElement) this.selectCapturedElementForInsertion()
      if($.isEmpty) return
      const selected = $.selectedElement
      const fragment = $.copy()
      const paragraphs = this.selectedParagraphs($.range)
      if(!selected && !paragraphs && !$.isMultiElementSelection && !$.excludedFlowElements.length && !$.listItemRange
        && !Array.from(fragment.children).some(element => element.matches("ul, ol, dl, menu, h1, h2, h3, h4, h5, h6, .ww-popup"))) return
      ev.preventDefault()
      const {clipboardHTML: html, text} = this.editor.serializeClipboardFragment(fragment)
      writeClipboardTransfer(ev.clipboardData, html, text)
      const listRange = $.listItemRange
      if(listRange) $.selectRange(listRange.startContainer, listRange.startOffset, listRange.endContainer, listRange.endOffset)
      if(paragraphs) this.delete("backward")
      else this.deleteSelectedContent()
      this.editor.features.dialog.ensurePopupContent()
    },
    "keydown": ev => {
      const isAltGraph = ev.getModifierState("AltGraph")
      const isPrintable = ev.key.length === 1 && !ev.metaKey && (!ev.ctrlKey || isAltGraph)
      if(!ev.defaultPrevented && isPrintable) {
        this.ensureTextBlock()
      }
      if(ev.key === "Enter") {
        ev.preventDefault()
        if(ev.altKey && ev.shiftKey) {
          this.insertBreak("wbr")
        }
        else if(ev.altKey) {
          this.insertBreak("br")
        }
        else if(ev.shiftKey && !modifierKeyDown(ev)) {
          this.insertBreak("br")
        }
        else if(modifierKeyDown(ev)) {
          this.insert(undefined, 1)
        }
        else {
          const split = this.widgetSplitMode($.anchor)
          if(split === "line") this.insertBreak("br")
          else this.insert(undefined, split === "self" ? 1 : 0)
        }
      }

      else if(ev.key === "Backspace") {
        ev.preventDefault()
        this.delete("backward", this.deletionGranularity(ev))
      }

      else if(ev.key === "Delete") {
        ev.preventDefault()
        this.delete("forward", this.deletionGranularity(ev))
      }

      else if(ev.key === "Tab") {
        if(this.adjustSelectedBlockIndent(ev.shiftKey ? -1 : 1)) ev.preventDefault()
      }
    }
  }

  /** Inserts `node` at the selection, replacing the selected content. Without
   * `node`, splits the containing block at the caret (Enter behavior).
   * `splitDepth` is the number of additional ancestor levels to split (0 means
   * one split); <body> and <html> are never split. Splitting continues the
   * container as a clone. Headings continue as a new default node (<p>),
   * as do other inseperable containers when `strict` is set. */
  insert(node?: Node, splitDepth=0, strict=false, commandInsertion = this.commandPlacement): void | boolean {
    if(!this.editor.features.selection.normalizePopupSelection()) return false
    const selection = document.getSelection()
    if(selection) constrainEditableSlotSelection(this.editor.schema, selection)
    if(node && this.nestedPopupAtSelection(node instanceof DocumentFragment ? Array.from(node.childNodes) : [node])) return false
    if(node && !node.isConnected && !this.inheritingInsertionLayout
      && !this.editor.positioning.active) {
      const nodes = node instanceof DocumentFragment ? Array.from(node.childNodes) : [node]
      return this.inheritInsertionLayout(nodes, () => this.insert(node, splitDepth, strict, commandInsertion))
    }
    if(node && !this.allowsInsertionAt(node instanceof DocumentFragment ? Array.from(node.childNodes) : [node])) return false
    if(isElement(node) && !node.parentNode) {
      const entry = this.editor.schema.get(node)
      if(entry.wrapper || entry.replacement || entry.requiredAttributes) {
        const fragment = document.createDocumentFragment()
        fragment.append(node)
        this.editor.schema.enforceMedia(fragment)
        node = fragment.childNodes.length === 1 ? fragment.firstChild! : fragment
      }
    }
    if(node && commandInsertion && !this.ribbonDropInsertion && (this.editor.positioning.active)) {
      if(!this.hasNestedInsertionSelection()) return this.editor.positioning.insertCentered(() => this.insert(node, splitDepth, strict, false))
      if(!this.editor.allowsSelection("insert")) return false
    }
    if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return
    if(!node && this.editor.features.board.active && this.editor.features.board.editingScope($.anchor)?.matches("h2")) return this.editor.features.board.addCard()
    if(node) {
      this.hoverInsertion(false)
      if(commandInsertion && this.insertIntoCell(node)) return
      if(this.replaceInsertionElement(node)) return
      if(commandInsertion) this.moveCommandInsertionOutsideFloat()
      this.selectCapturedElementForInsertion()
    }
    if(node) this.moveInsertionAfterLoneFloat(node instanceof DocumentFragment ? Array.from(node.childNodes) : [node])
    if(!node && this.ensureTextBlock()) {
      return
    }
    if(!node) {
      const slot = this.editableSlotForInsertion()
      const allowedDepth = this.allowedSplitDepth(splitDepth, strict)
      if(allowedDepth === null) return
      return this.withNormalization(() => {
        this.editor.features.mark.finishAutomaticLinkBeforeBreak()
        $.delete()
        this.splitAtSelection(allowedDepth, strict, slot)
      })
    }
    if(node instanceof DocumentFragment) return this.insertClipboardFragment(node)
    if(node instanceof Element && node.namespaceURI === MATH_NAMESPACE && node.localName === "math") {
      const fragment = document.createDocumentFragment()
      fragment.append(node)
      return this.insertClipboardFragment(fragment)
    }
    const insertedWidget = this.insertedWidget(node)
    const insertedElement = isElement(node)
      ? node
      : node instanceof DocumentFragment && node.childNodes.length === 1 && isElement(node.firstChild)
        ? node.firstChild
        : null
    const emptyDefaultBlock = $.anchorContainer
    if(insertedElement && document.getSelection()?.isCollapsed
      && !isParagraphContent(insertedElement)
      && emptyDefaultBlock?.localName === this.editor.schema.defaultNodeKey
      && !emptyDefaultBlock.childNodes.length
      && this.editor.schema.get(insertedElement).group?.includes("flow")) {
      return this.withNormalization(() => {
        inheritEditableSlot(editableSlotAt(this.editor.schema, emptyDefaultBlock), emptyDefaultBlock.parentElement, [insertedElement])
        emptyDefaultBlock.replaceWith(insertedElement)
        if(insertedWidget) {
          this.editor.features.selection.captureElement(insertedWidget)
          this.editor.postSelectionPath(true)
        }
        else this.moveAfterInsertedNode(insertedElement)
      })
    }
    if(insertedWidget && !this.isInlineClipboardNode(insertedWidget)
      && !this.canInsertAtSelection(insertedWidget)) {
      return this.withNormalization(() => this.insertBlockWidget(insertedWidget))
    }
    if(insertedElement && !this.isInlineClipboardNode(insertedElement)
      && !this.canInsertAtSelection(insertedElement)) {
      return this.insertBlocks([insertedElement])
    }
    if(this.isInlineClipboardNode(node)) return this.insertAtSelection(node)
    return this.withNormalization(() => {
      this.replaceAtSelection([node])
      let locus = $.commonAncestor
      for(let i = 0; i <= splitDepth; i++) {
        $.start instanceof Text && $.start.splitText($.startOffset)
        let container = getContainer(locus)
        if(isDocumentRoot(container) || isContentfulWidget(container, this.editor.schema) || boardLayoutRole(container) || this.editor.positioning.isSurface(container) || isOutOfFlow(container) || container.nodeName === "HTML") {continue}
        const [,right] = getSidesOfPoint($.range)
        const schema = this.editor.schema.get(container)
        const next = (strict && schema.inseperable
          ? this.editor.schema.create()
          : this.cloneSplitContinuation(container)) as Element
        container.after(next)
        this.appendSplitContent(container, next, right)
        node? $.move(node, -1): $.move(next, 0)
      }
      if(insertedWidget?.isConnected) {
        this.editor.features.selection.captureElement(insertedWidget)
        this.editor.postSelectionPath(true)
      }
    })
  }

  /** Capture is an editor selection while the native range stays collapsed
   * outside the widget. Promote it to a node range when insertion executes so
   * the existing placement paths replace the captured host. */
  private selectCapturedElementForInsertion() {
    const captured = this.editor.features.selection.captureSelectedElement
    if(captured) this.editor.features.selection.selectElement(captured)
  }

  /** Deletes content at the selection. A selection in an empty container
   * removes that container (the caret moves to the previous node). A collapsed
   * selection is first extended by `granularity` in `direction` ("block"
   * extends to the container start; the others use `Selection.modify`). A
   * caret in the gap between two elements merges them: backward moves the
   * following element's content into the preceding element, forward the
   * reverse. At the document boundaries, Backspace/Delete move the caret to
   * the end/start of the adjacent block. */
  delete(direction?: "forward" | "backward", granularity:Granularity="character") {
    if(!this.editor.features.selection.normalizePopupSelection()) return
    const selection = document.getSelection()
    if(selection) constrainEditableSlotSelection(this.editor.schema, selection)
    const whole = this.editor.features.selection.captureSelectedElement ?? this.editor.features.selection.selectedSectionElement ?? $.selectedElement
    if(!this.editor.allowsSelection(whole ? "delete" : "edit")) return
    if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return
    const selectionRange = $.range
    const parent = selectionRange.startContainer
    if(!selectionRange.collapsed && parent instanceof Element && parent === selectionRange.endContainer && layoutContainerOf(parent)) {
      const children = Array.from(parent.childNodes)
      const remaining = [...children.slice(0, selectionRange.startOffset), ...children.slice(selectionRange.endOffset)]
      if(!this.editor.schema.allowsLayoutChange(parent, remaining)) return
    }
    if($.isMultiElementSelection) return this.withNormalization(() => $.delete())
    const selected = $.selectedElement
    const popupRole = selected && popupElementRole(selected)
    if(selected && (popupRole === "toggle" || popupRole === "content")) {
      const wrapper = selected.closest(".ww-popup") ?? popupDisplayToggle(selected)?.closest(".ww-popup")
      const toggle = popupRole === "toggle" ? selected : popupDisplayToggle(selected)
      const content = toggle && popupContentForToggle(toggle)
      if(wrapper && toggle && content) return this.withNormalization(() => {
        const parent = wrapper.parentNode!
        const index = Array.from(parent.childNodes).indexOf(wrapper)
        if(popupRole === "content") {
          toggle.replaceWith(...Array.from(toggle.childNodes))
          content.remove()
          wrapper.replaceWith(...Array.from(wrapper.childNodes))
        }
        else if(wrapper.childNodes.length === 1 && wrapper.contains(toggle) && !wrapper.contains(content)
          || wrapper.childNodes.length === 2 && wrapper.contains(toggle) && wrapper.contains(content)) {
          wrapper.remove()
          content.remove()
        }
        else {toggle.remove(); content.remove()}
        $.move(parent, Math.min(index, parent.childNodes.length))
      })
    }
    if(selected && !slideLayoutRole(selected) && (this.editor.features.canvas.active && selected.parentElement === document.body
      || this.editor.positioning.isSurface(selected.parentElement))) {
      return this.withNormalization(() => {
        const parent = selected.parentNode!
        const index = Array.from(parent.childNodes).indexOf(selected)
        selected.remove()
        $.move(parent, Math.min(index, parent.childNodes.length))
      })
    }
    const slide = this.editor.positioning.bounded ? this.editor.positioning.surfaceAt($.range.startContainer) : null
    if(slide && direction && isCaretAtBoundary(slide, direction === "backward" ? "start" : "end")
      || direction && this.editor.features.board.atBoundary(direction)) return
    if(this.editor.features.table.hasCellSelection) return this.editor.features.table.deleteSelection()
    if(direction === "backward" && $.isEmpty) {
      const paragraph = this.insertionReplacement()
      const content = paragraph?.parentElement
      if(paragraph?.localName === "p" && paragraph.querySelectorAll("br").length <= 1
        && content && popupElementRole(content) === "content"
        && Array.from(content.childNodes).every(node => node === paragraph || node.nodeType === Node.COMMENT_NODE
          || node instanceof Text && !node.data.trim())) return
    }
    if(direction === "backward" && this.joinFirstDetailsParagraphIntoSummary()) return
    const range = $.range
    const rangeWasCollapsed = range.collapsed
    const rangeStart = range.startContainer, rangeEnd = range.endContainer
    const slot = this.editableSlotForInsertion()
    if(rangeWasCollapsed && direction && slot) {
      const {first, last, range: bounds} = editableSlotRun(slot)
      const backward = direction === "backward"
      const atGap = rangeStart === slot.host && range.startOffset === (backward ? bounds.startOffset : bounds.endOffset)
      if(atGap || isCaretAtBoundary(backward ? first : last, backward ? "start" : "end")) return
    }
    if(direction && this.editor.features.selection.selectAdjacentContentlessWidget(direction)) return
    // A widget exposes its content, not its own identity or its sibling pages,
    // to text deletion. Resolve the nearest declared host from the live caret.
    const scope = this.widgetEditingScope(range.startContainer)
    if(range.collapsed && scope && (!scope.childNodes.length
      || direction && isCaretAtBoundary(scope, direction === "backward" ? "start" : "end"))) {
      if(direction && this.joinSplitWidget(scope, direction)) return
      return
    }
    const selectedSummary = range.startContainer === range.endContainer && range.endOffset === range.startOffset + 1
      ? range.startContainer.childNodes.item(range.startOffset) : null
    if(isElement(selectedSummary) && selectedSummary.matches("details > summary")) {
      return this.withNormalization(() => {
        selectedSummary.replaceChildren()
        $.move(selectedSummary)
      })
    }
    const summary = $.anchorContainer?.closest("details > summary")
    if($.range.collapsed && direction) {
      if(summary && isCaretAtBoundary(summary, direction === "backward" ? "start" : "end")) return
      const block = $.anchorContainer
      if(!summary && direction === "backward" && block?.previousElementSibling?.matches("details > summary")
        && isCaretAtBoundary(block, "start")) return
      const gapNeighbor = $.isGapSelection ? (direction === "backward" ? $.elementBefore : $.elementAfter) : null
      if(isElement(gapNeighbor) && gapNeighbor.matches("details > summary")) return
    }
    const anchor = $.anchor
    const deletesNeighborText = anchor instanceof Text && direction
      && (direction === "backward" ? $.anchorOffset > 0 : $.anchorOffset < anchor.length)
    const outsidePopup = deletesNeighborText && granularity === "character" && $.isEmpty
      ? this.editor.features.selection.outsidePopupBoundary(direction) : null
    const result = this.withNormalization(() => {
      const caret = $.isEmpty ? $.anchorContainer : null
      const caretItem = isElement(caret) ? caret.matches("br") ? caret.parentElement : caret : null
      const removedItem = selected ?? caretItem
      if(removedItem && this.editor.features.list.deleteEmptyItem(removedItem, direction, !selected)) return
      if(summary && !summary.textContent && summary.contains($.range.endContainer)) {
        $.delete()
        $.move(summary)
        return
      }
      if($.isGapSelection && direction === "backward" && !$.elementAfter && $.elementBefore) {
        $.move($.elementBefore, -1)
        return
      }
      if($.isGapSelection && direction === "forward" && !$.elementBefore && $.elementAfter) {
        $.move($.elementAfter)
        return
      }
      const container = $.anchorContainer
      const previousElement = $.elementBefore
      const nextElement = $.elementAfter
      const paragraphs = direction === "backward" && granularity === "character" ? this.adjacentParagraphsAtCaret() : null
      if(paragraphs) {
        this.joinDeletionBlocks(...paragraphs, "backward")
        return
      }
      if(direction === "backward" && granularity === "character" && $.isEmpty && previousElement && container
        && ($.isGapSelection || isCaretAtBoundary(container, "start"))
        && this.joinParagraphAfterList(previousElement, $.isGapSelection ? nextElement : container)) return
      if(direction === "backward" && container?.textContent && isCaretAtBoundary(container, "start") && previousElement && !previousElement.textContent) {
        previousElement.remove()
        return
      }
      if(direction === "forward" && container?.textContent && isCaretAtBoundary(container, "end") && nextElement && !nextElement.textContent) {
        nextElement.remove()
        return
      }
      const commonContainer = getContainer($.commonAncestor)
      if(!commonContainer.textContent && commonContainer !== document.body
        && (!commonContainer.matches("li, dt, dd") || this.editor.features.list.isEmptyItem(commonContainer))
        && !isContentfulWidget(commonContainer, this.editor.schema)
        && !commonContainer.matches("details, details > summary")
        && !isDocumentRoot(commonContainer) && !boardLayoutRole(commonContainer) && !isOutOfFlow(commonContainer) && commonContainer.nodeName !== "HTML") {
        const emptyContainer = commonContainer
        const parent = emptyContainer.parentNode
        if(!parent) return
        const offset = Array.from(parent.childNodes).indexOf(emptyContainer)
        const previous = isOutOfFlow(emptyContainer) ? null : flowSibling(emptyContainer, "previous")
        const next = isOutOfFlow(emptyContainer) ? null : flowSibling(emptyContainer, "next")
        $.delete()
        emptyContainer.remove()
        if(direction === "forward" && next) {
          $.move(next)
        }
        else if(previous) {
          $.move(previous, -1)
        }
        else if(next) {
          $.move(next)
        }
        else {
          // A sole empty paragraph may still be inside an authored list item
          // or another container. Keep editing at its former position.
          $.move(parent, Math.min(offset, parent.childNodes.length))
        }
        return
      }
      else {
        if($.isEmpty && !$.isGapSelection) {
          const before = $.range.cloneRange()
          granularity === "block"? $.extend($.anchorContainer!, 0): $.extendBy(granularity, direction)
          if(selection && slot) constrainEditableSlotSelection(this.editor.schema, selection, slot)
          if(scope && $.focus && !scope.contains($.focus)) {
            document.getSelection()?.extend(scope, direction === "backward" ? 0 : scope.childNodes.length)
          }
          if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) {
            document.getSelection()?.setBaseAndExtent(before.startContainer, before.startOffset, before.endContainer, before.endOffset)
            return
          }
        }
        if(!rangeWasCollapsed && direction && this.deleteBetweenParagraphs(range, direction)) return
        const deletedContent = !$.isEmpty
        this.deleteSelectedContent()
        if(deletedContent && slot && this.restoreEmptyEditableSlot(slot)) return
        if(deletedContent) this.preserveTrailingDeletionSpace()
      }
      // A range around a whole child does not select either surviving
      // neighbor. Only join blocks that held the range's partial endpoints.
      if(!rangeWasCollapsed && $.isGapSelection
        && (!$.elementBefore?.contains(rangeStart) || !$.elementAfter?.contains(rangeEnd))) return
      if($.isGapSelection && $.elementBefore && $.elementAfter && direction === "backward") {
        const {elementBefore, elementAfter} = $
        if(this.joinParagraphAfterList(elementBefore, elementAfter)) return
        if(elementBefore.matches("summary") || elementAfter.matches("summary") || !this.canJoinDeletionBlocks(elementBefore, elementAfter, "backward")) return
        if(!elementBefore.textContent) {
          elementBefore.remove()
          $.selectGap(elementAfter, "before")
        }
        else {
          this.joinDeletionBlocks(elementBefore, elementAfter, "backward")
        }
      }
      else if($.isGapSelection && $.elementBefore && $.elementAfter && direction === "forward") {
        const {elementBefore, elementAfter} = $
        if(elementBefore.matches("summary") || elementAfter.matches("summary") || !this.canJoinDeletionBlocks(elementBefore, elementAfter, "forward")) return
        if(!elementAfter.textContent) {
          elementAfter.remove()
          $.selectGap(elementBefore)
        }
        else {
          this.joinDeletionBlocks(elementBefore, elementAfter, "forward")
        }
      }
    })
    if(outsidePopup) this.editor.features.selection.selectOutsidePopupBoundary(outsidePopup.wrapper, outsidePopup.start)
    return result
  }

  /** Create a caret target when a text command empties an entire editable slot. */
  private createEmptyEditableSlotBlock(slot: EditableSlot, {startContainer, startOffset}: Range) {
    const {host, name} = slot
    if(startContainer !== host || Array.from(host.children).some(child => child.getAttribute("slot") === name)) return null
    const paragraph = this.editor.schema.create(undefined, host.ownerDocument)
    if(!isElement(paragraph) || !this.editor.schema.canInsert(host, paragraph, startOffset)) return null
    inheritEditableSlot(slot, host, [paragraph])
    return paragraph
  }

  private restoreEmptyEditableSlot(slot: EditableSlot) {
    const paragraph = this.createEmptyEditableSlotBlock(slot, $.range)
    if(!paragraph) return false
    $.replace(paragraph)
    $.move(paragraph)
    return true
  }

  private adjacentParagraphsAtCaret(): [Element, Element] | null {
    if(!$.isEmpty || $.isGapSelection) return null
    const right = $.anchorContainer
    let left = right && flowSibling(right, "previous")
    while(left?.nodeType === Node.COMMENT_NODE || left instanceof Text && !left.data.trim()) left = flowSibling(left, "previous")
    if(!right?.matches("p:not([is])") || !isElement(left) || !left.matches("p:not([is])")
      || !left.textContent || !right.textContent || isOutOfFlow(left) || isOutOfFlow(right)
      || right.closest('[contenteditable="false"]') || left.closest('[contenteditable="false"]')
      || atomicEditingContainer($.anchor, this.editor.schema) || atomicEditingContainer(left, this.editor.schema)
      || !isCaretAtBoundary(right, "start") || !this.canJoinDeletionBlocks(left, right, "backward")) return null
    return [left, right]
  }

  private joinDeletionBlocks(left: Element, right: Element, direction: "backward" | "forward") {
    const [target, removed] = direction === "forward" ? [right, left] : [left, right]
    const moved = Array.from(removed.childNodes).filter(node => !isOutOfFlow(node) && !isDistributionPI(node))
    const seam = direction === "forward" ? moved.length : left.childNodes.length
    const joinTarget = direction === "forward" ? right.firstChild : moved.find(node => node instanceof Text && node.length || isElement(node))
    if(direction === "forward") right.prepend(...moved)
    else left.append(...moved)
    // Let withNormalization save the text point before combining adjacent text.
    if(joinTarget && !atomicEditingContainer(joinTarget, this.editor.schema)) this.moveToStart(joinTarget)
    else $.move(target, seam)
    if(Array.from(removed.childNodes).every(isDistributionPI)) removed.remove()
  }

  /** A paragraph after a list joins the final item's text, never the list shell. */
  private joinParagraphAfterList(list: Element, paragraph: Element | null | undefined) {
    const target = this.editor.features.list.trailingParagraphJoinTarget(list)
    if(target === undefined) return false
    if(!target || !(paragraph instanceof HTMLParagraphElement) || paragraph.attributes.length
      || target.closest('[contenteditable="false" i], [inert], [hidden]')
      || editingFlowRoot(target) !== editingFlowRoot(paragraph)
      || !this.editor.allows("delete", paragraph) || !this.editor.allows("edit", target)
      || !this.canJoinDeletionBlocks(target, paragraph, "backward")) return true
    let previous = paragraph.previousSibling
    while(previous?.nodeType === Node.COMMENT_NODE || previous instanceof Text && !previous.data.trim()) previous = previous.previousSibling
    if(previous !== list) return true
    const children = Array.from(paragraph.childNodes).filter(node => !isDistributionPI(node))
    if(!this.editor.schema.isContentValid(target, [...target.childNodes, ...children])) return true
    const joinTarget = children.find(node => node instanceof Text && node.length || isElement(node))
    const seam = target.childNodes.length
    target.append(...children)
    paragraph.remove()
    if(joinTarget && !atomicEditingContainer(joinTarget, this.editor.schema)) this.moveToStart(joinTarget)
    else $.move(target, seam)
    return true
  }

  /** Backspace at the first Details paragraph joins its children into Summary,
   * retaining the paragraph as the required editable body. */
  private joinFirstDetailsParagraphIntoSummary() {
    const selection = document.getSelection()
    if(!selection?.isCollapsed || !selection.anchorNode) return false
    const paragraph = getContainer(selection.anchorNode).closest("p")
    const details = paragraph?.parentElement
    if(!paragraph || details?.localName !== "details" || details.namespaceURI !== "http://www.w3.org/1999/xhtml"
      || details.hasAttribute("is") || atomicEditingContainer(paragraph, this.editor.schema)
      || !isCaretAtBoundary(paragraph, "start")) return false
    const summary = details.querySelector(":scope > summary")
    const content = Array.from(details.childNodes).filter(node => node.nodeType !== Node.COMMENT_NODE
      && !(node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()))
    if(!summary || content[0] !== summary || content[1] !== paragraph || !this.canJoinDistributionRegions(summary, paragraph)) return false
    this.withNormalization(() => {
      const seam = summary.childNodes.length
      summary.append(...Array.from(paragraph.childNodes).filter(node => !isDistributionPI(node)))
      $.move(summary, seam)
    })
    return true
  }

  /** Remove style-only wrappers that lost their last text to this deletion. */
  private deleteSelectedContent(keepStartMark = false) {
    const range = $.range
    const marksAtBoundary = (node: Node) => {
      const marks: Element[] = []
      if(atomicEditingContainer(node, this.editor.schema)) return marks
      for(let element = isElement(node) ? node : node.parentElement; element && isMarkElement(element); element = element.parentElement) {
        if(isStyleMarkSpan(element) && element.textContent) marks.push(element)
      }
      return marks
    }
    const boundaries = range.collapsed ? [] : [keepStartMark ? [] : marksAtBoundary(range.startContainer), marksAtBoundary(range.endContainer)]
    $.delete()
    for(const marks of boundaries) {
      // Work from the innermost wrapper up so nesting can empty its parent.
      for(const mark of marks) {
        if(!mark.isConnected || Array.from(mark.childNodes).some(node => !(node instanceof Text) || node.length)
          || !isStyleMarkSpan(mark)) continue
        const parent = mark.parentNode!
        const offset = mark.contains($.anchor) ? Array.from(parent.childNodes).indexOf(mark) : -1
        mark.remove()
        if(offset >= 0) $.move(parent, offset)
      }
    }
  }

  /** Range deletion leaves trailing ASCII spaces collapsed by native editing.
   * Keep the space before the caret visible and available for the next input,
   * as native deletion does, without changing whitespace-preserving content. */
  private preserveTrailingDeletionSpace() {
    const range = $.range
    if(!range.collapsed) return
    const container = getContainer(range.startContainer)
    if(!container.isConnected || atomicEditingContainer(range.startContainer)) return
    const offset = textOffsetIn(container, range.startContainer, range.startOffset)
    if(offset === null || offset === 0) return
    const [node, index] = textPointAtOffset(container, offset - 1)
    if(!(node instanceof Text) || node.data[index] !== " " || atomicEditingContainer(node)) return
    if(!["normal", "nowrap", "pre-line", ""].includes(getComputedStyle(node.parentElement!).whiteSpace)) return
    const after = range.cloneRange()
    after.selectNodeContents(container)
    after.setStart(range.startContainer, range.startOffset)
    if(after.toString().trim() || Array.from(container.querySelectorAll("*")).some(element =>
      after.intersectsNode(element) && (!isMarkElement(element) || isAtomicEditingElement(element)))) return
    const {startContainer, startOffset} = range
    node.replaceData(index, 1, "\u00a0")
    $.move(startContainer, startOffset)
  }

  /** Wraps the selection. Given a `wrapping` element (or a fragment, whose
   * first element is used), it wraps a copy of the selected content, replaces
   * the selection and is returned. Without an argument (Tab behavior), the
   * anchor's container element is moved into the adjacent element (preferring
   * the previous one), which is returned — or undefined if there is none.
   * Caption destinations accept only inline content. */
  wrap(wrapping?: DocumentFragment | Element) {
    const candidate = wrapping instanceof DocumentFragment ? wrapping.firstElementChild : wrapping
    if(candidate && !this.allowsInsertionAt([candidate])) return
    return this.withNormalization(() => {
      if(wrapping) {
        const wrapper = wrapping instanceof DocumentFragment? wrapping.firstElementChild: wrapping
        if(!wrapper) return
        const slice = $.slice
        const content = Array.from(slice.childNodes)
        if(!this.editor.schema.allowsPlacement(wrapper, content)
          || !this.editor.schema.allowsPlacement($.range.startContainer, content)) return
        wrapper.append(slice)
        $.replace(wrapper)
        return wrapper
      }
      else {
        const wrapper = $.elementBefore ?? $.elementAfter
        if(!wrapper) {
          return
        }
        if($.anchorContainer && !this.allowsInsertionAt([$.anchorContainer], wrapper)) return
        if($.anchorContainer) wrapper.append($.anchorContainer)
        return wrapper
      }
    })
  }

  /** Lifts the selected element (or the element containing the caret) out of
   * its container, `depth` levels up, splitting the container around it when
   * it has siblings. Schema-validated: does nothing when no valid lift target
   * exists (see Schema.getLiftTarget). */
  lift(depth=1) {
    return this.withNormalization(() => {
      const node = $.selectedElement ?? $.anchorContainer
      if(!node) {
        return
      }
      for(let i = 0; i < depth; i++) {
        const target = this.editor.schema.getLiftTarget(node)
        if(!target) {
          return
        }
        const [liftDepth, replacement] = target
        let toReplace = node.parentElement!
        for(let j = 1; j < liftDepth && toReplace.parentElement; j++) {
          toReplace = toReplace.parentElement
        }
        if(toReplace === $.flowRoot || Array.from(toReplace.querySelectorAll("*")).some(element => !node.contains(element) && isOutOfFlow(element))) return
        toReplace.replaceWith(...replacement)
      }
      $.selectElement(node)
    })
  }

  /** Writes the complete selected fragment as text/html and text/plain.
   * Missing capabilities return false; permission and runtime failures reject
   * so the action bridge can report them to its caller. */
  async copy() {
    if(this.editor.features.table.hasCellSelection) return this.editor.features.table.copy()
    if(this.editor.features.selection.captureSelectedElement && this.editor.features.graphic.selectedShapes.length
      && !this.editor.features.graphic.textEditingRange) return this.editor.features.graphic.copy()
    if(typeof ClipboardItem !== "function" || !navigator.clipboard?.write) return false
    const item = createClipboardItem(this.#clipboardData($.copy()))
    await navigator.clipboard.write([item])
    return true
  }

  /** A clipboard command must still address the same selection when the
   * platform finishes. Single-range browsers expose only the first canvas
   * item, and two different items can serialize to identical HTML. */
  #clipboardTarget(command: "cut" | "paste") {
    const native = document.getSelection()
    const allowed = () => this.isEnabled && !this.editor.isEditingLocked
      && this.editor.allowsSelection(this.editor.readerInputPermission(command === "cut"))
    if(!native?.rangeCount || !allowed()) return
    const generation = this.insertionGeneration
    const {rangeCount, anchorNode, anchorOffset, focusNode, focusOffset} = native
    const {selection, table} = this.editor.features
    const {captureSelectedElement, selectedSectionElement} = selection
    const multi = $.isMultiElementSelection
    const owner = command === "paste" ? captureSelectedElement ?? selectedSectionElement : null
    const ranges = () => {
      if(!owner) return $.ranges
      const range = document.createRange()
      range.selectNode(owner)
      return [range]
    }
    const identities = ranges().map(range => Array.from(captureRangeIdentity(range)))
    const content = () => owner ? this.#clipboardData(cloneRangeContents(ranges()[0]))
      : native.isCollapsed ? null : this.#clipboardData($.copy())
    const data = content()
    const current = () => {
      // WebKit can project an exact node range onto equivalent text points
      // after a sibling changes. For a group, compare the live item ranges.
      if(this.insertionGeneration !== generation || !allowed()
        || document.getSelection() !== native || native.rangeCount !== rangeCount
        || multi !== $.isMultiElementSelection
        || !multi && (native.anchorNode !== anchorNode || native.anchorOffset !== anchorOffset
          || native.focusNode !== focusNode || native.focusOffset !== focusOffset)
        || selection.captureSelectedElement !== captureSelectedElement || selection.selectedSectionElement !== selectedSectionElement
        || table.hasCellSelection) return false
      const root = getDocumentRoot()
      const live = ranges()
      if(live.length !== identities.length || live.some((range, i) => {
        if(!root.contains(range.startContainer) || !root.contains(range.endContainer)) return true
        const nodes = Array.from(captureRangeIdentity(range))
        return nodes.length !== identities[i].length || nodes.some((node, j) => node !== identities[i][j])
      })) return false
      const now = content()
      return now?.content === data?.content && now?.text === data?.text
    }
    return {data, current}
  }

  /** Writes a stable clone first. A failed write never destroys content. */
  async cut() {
    if(!this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return false
    if(this.editor.features.table.hasCellSelection) return this.editor.features.table.cut()
    if(this.editor.features.selection.captureSelectedElement && this.editor.features.graphic.selectedShapes.length
      && !this.editor.features.graphic.textEditingRange) return this.editor.features.graphic.cut()
    if(this.editor.features.selection.captureSelectedElement && this.editor.features.graphic.textEditingRange) return false
    if(typeof ClipboardItem !== "function" || !navigator.clipboard?.write) return false
    if(this.editor.features.selection.captureSelectedElement) this.selectCapturedElementForInsertion()
    const target = this.#clipboardTarget("cut")
    if(!target?.data) return false
    await navigator.clipboard.write([createClipboardItem(target.data)])
    if(!target.current() || !this.editor.positioning.allowsSelection() || !this.editor.features.board.allowsSelection()) return false
    return this.withNormalization(() => {
      const listRange = $.listItemRange
      if(listRange) $.selectRange(listRange.startContainer, listRange.startOffset, listRange.endContainer, listRange.endOffset)
      if(!this.deleteBetweenParagraphs($.range)) this.deleteSelectedContent()
      this.editor.features.dialog.ensurePopupContent()
      return true
    })
  }

  /** Inserts the clipboard's HTML or plain-text content at the selection.
   * Inline content at an empty document or gap is wrapped in a text block.
   * Missing capabilities return false; supported API failures reject. */
  async paste() {
    if(this.editor.features.table.pasteTargetCell) return this.editor.features.table.paste(async (html, plain, stillCurrent) => {
      const migrated = html ? await this.editor.features.migration.migrate(html) : ""
      if(!stillCurrent()) return false
      return this.insertPastedFragment(this.#clipboardContentToFragment(migrated, plain)) !== false
    })
    if(this.editor.features.graphic.textInsertionGraphic) return this.editor.features.graphic.paste()
    if(!navigator.clipboard?.read) return false
    const target = this.#clipboardTarget("paste")
    if(!target) return false
    const {html, text} = await readClipboardContent(navigator.clipboard, html => this.editor.features.migration.migrate(html))
    const fragment = this.#clipboardContentToFragment(html, text)
    return target.current() && this.insertPastedFragment(fragment) !== false
  }

  /** Sets the given attributes on every element in the selection (see
   * `EditingSelection.nodesBetween`); a null value removes the attribute. */
  setAttributes(attrs: Record<string, string | null>) {
    return this.withNormalization(() => {
      const elements = $.nodesBetween.filter(isElement)
      const entries = Object.entries(attrs)
      for(const element of elements) {
        for(const [name, value] of entries) {
          if(!elementAttributeEditability(name, element.localName, element.namespaceURI).editable) {
            throw new TypeError(`The ${name} attribute is not editable here`)
          }
          if(value !== null && isUnsafeElementAttributeValue(name, value)) {
            throw new TypeError(`The ${name} attribute contains an unsafe URL`)
          }
        }
      }
      elements.forEach(element => entries.forEach(([name, value]) => (
        value === null ? element.removeAttribute(name) : element.setAttribute(name, value)
      )))
    })
  }

  /** Sets one attribute on the live element addressed by the selection bridge.
   * The expected identity prevents a delayed UI event from mutating a node
   * that concurrently replaced the selected element. */
  private setElementAttribute(
    path: number[] | null,
    targetId: string | undefined,
    localName: string,
    namespaceURI: string | null,
    name: string,
    value: string | null,
    previousName?: string,
  ) {
    let node: Node = path === null ? document.documentElement : document.body
    for(const index of path ?? []) {
      const child = node.childNodes.item(index)
      if(!child) throw new RangeError(`Cannot edit a missing element at path [${path?.join(", ")}]`)
      node = child
    }
    if(!(node instanceof Element) || node.localName !== localName || node.namespaceURI !== namespaceURI
      || !targetId || elementAttributeTargetId(node) !== targetId) {
      throw new Error("The selected element changed before its attribute could be edited")
    }
    this.setAuthoredElementAttribute(node, name, value, previousName)
  }

  /** Also supports inert validation before a targeted proposal is previewed. */
  setAuthoredElementAttribute(node: Element, name: string, value: string | null, previousName?: string) {
    if(!name || name !== name.trim()) throw new TypeError("An attribute name cannot be empty or padded")
    if(!elementAttributeEditability(name, node.localName, node.namespaceURI).editable) {
      throw new TypeError(`The ${name} attribute is not editable here`)
    }
    if(previousName && !elementAttributeEditability(previousName, node.localName, node.namespaceURI).editable) {
      throw new TypeError(`The ${previousName} attribute is not editable here`)
    }
    if(value !== null && isUnsafeElementAttributeValue(name, value)) {
      throw new TypeError(`The ${name} attribute contains an unsafe URL`)
    }
    const setsClass = name.toLowerCase() === "class"
    if((setsClass || previousName?.toLowerCase() === "class") && !preservesLayoutClasses(node, setsClass ? value : null)) {
      throw new TypeError("Use the layout controls to change an element's layout role")
    }

    const setClass = (nextValue: string | null) => {
      const markers = Array.from(node.classList).filter(className => className.startsWith("◆"))
      const authored = nextValue === null ? [] : sanitizeAuthoredClass(nextValue).split(/\s+/).filter(Boolean)
      const classes = [...new Set([...authored, ...markers])]
      if(classes.length) node.setAttribute("class", classes.join(" "))
      else node.removeAttribute("class")
    }
    const set = (attributeName: string, nextValue: string | null) => {
      if(attributeName.toLowerCase() === "class") setClass(nextValue)
      else setElementAttributeValue(node, attributeName, nextValue, previousName)
    }
    const attribute = (name: string) => Array.from(node.attributes).find(attribute => attribute.name === name)
      ?? (name.includes(":") ? null : node.getAttributeNode(name))
    const previousAttribute = previousName ? attribute(previousName) : null

    const apply = () => {
      // Set the new name before removing the old one so an invalid XML name
      // cannot turn a failed rename into data loss.
      set(name, value)
      if(previousAttribute && node.getAttributeNodeNS(previousAttribute.namespaceURI, previousAttribute.localName) === previousAttribute
        && previousAttribute !== attribute(name)) {
        if(previousAttribute.name === "class" && !previousAttribute.namespaceURI) setClass(null)
        else node.removeAttributeNode(previousAttribute)
      }
    }
    if(isHTMLDetailsElement(node)
      && (name.toLowerCase() === "open" || previousName?.toLowerCase() === "open") && this.editor.doc.root.contains(node)) {
      this.editor.doc.commitAuthoredDetailsOpen(node, () => {
        const nextOpen = name.toLowerCase() === "open" && value !== null
        // A disclosure may already have the desired live state through a native
        // toggle. Produce an attribute mutation for authored-change observers.
        if(authoredDetailsOpen(node) !== nextOpen && node.hasAttribute("open") === nextOpen) {
          if(nextOpen) node.removeAttribute("open")
          else node.setAttribute("open", "")
        }
        apply()
      })
    }
    else apply()
  }

  private validatedStyleEntries(styles: Record<string, ElementStyleMutation>) {
    return Object.entries(styles).map(([name, mutation]) => {
      if(!name || name !== name.trim() || name.includes(";")) {
        throw new TypeError(`Invalid CSS property name '${name}'`)
      }
      if(mutation === null || mutation === "") {
        return {name, value: null, priority: "" as const}
      }
      const declaration = typeof mutation === "string"
        ? {value: mutation, priority: "" as const}
        : mutation
      if(!declaration || typeof declaration.value !== "string"
        || declaration.priority !== "" && declaration.priority !== "important") {
        throw new TypeError(`Invalid CSS declaration for '${name}'`)
      }
      return {name, value: declaration.value, priority: declaration.priority}
    })
  }

  private applyStyleEntries(
    target: Element,
    entries: ValidatedStyleEntry[],
  ) {
    const style = this.inlineStyleOf(target)
    if(!style) return false
    const supported = entries.filter(({name, value}) => value === null
      || typeof CSS?.supports !== "function" || CSS.supports(name, value))
    applyInlineStyleEntries(target, style, supported)
    const additional: ValidatedStyleEntry[] = []
    // Keep the authored float size in sync with width edits through the CSS controls.
    if(floatSideFromStyles(getComputedStyle(target).float, style, target.classList) !== "none"
      && entries.some(({name}) => name === "width" || name === "inline-size")
      && !entries.some(({name}) => name === "--ww-float-size")) {
      const mutation = entries.find(({name}) => name === "inline-size") ?? entries.find(({name}) => name === "width")
      const width = typeof mutation?.value === "string" ? mutation.value
        : style.getPropertyValue("inline-size") || style.getPropertyValue("width")
      additional.push({name: "--ww-float-size", value: width && width !== "auto" ? width : null, priority: ""})
    }
    const borderPrefixes = new Set(supported.flatMap(({name, value}) => {
      const match = value && name.match(/^border(-(?:top|right|bottom|left|block(?:-start|-end)?|inline(?:-start|-end)?))?-(?:width|style|color)$/)
      return match ? [`border${match[1] ?? ""}`] : []
    }))
    for(const prefix of borderPrefixes) {
      for(const [part, fallback] of [["width", "1px"], ["style", "solid"], ["color", "black"]]) {
        const property = `${prefix}-${part}`
        if(!style.getPropertyValue(property)) additional.push({name: property, value: fallback, priority: ""})
      }
    }
    if(additional.length) applyRawStyleEntries(target, additional)
    return true
  }

  private applyWebsiteZoom(target: HTMLElement, zoom: ValidatedStyleEntry) {
    const before = getComputedStyle(target)
    const previousZoom = cssZoomFactor(before)
    const sizes = websiteDimensions.map(dimension => websiteBorderBox(before, dimension).size)
    const typed = target.computedStyleMap?.()
    const priority = (name: string): ValidatedStyleEntry["priority"] =>
      target.style.getPropertyPriority(name) === "important" ? "important" : ""
    const properties = websiteDimensions.flatMap(({size}) => [size, `min-${size}`, `max-${size}`])
    const dimensions = properties.map(name => ({
      name,
      value: target.style.getPropertyValue(name) || typed?.get(name)?.toString()
        || (name.startsWith("min-") || name.startsWith("max-") ? before.getPropertyValue(name) : ""),
      priority: priority(name),
    }))

    this.applyStyleEntries(target, [zoom])
    const nextZoom = cssZoomFactor(getComputedStyle(target))
    if(previousZoom === nextZoom) return
    const ratio = previousZoom / nextZoom
    // Percentages already resolve against the containing block's size. Only
    // compensate lengths so percentage sizing and responsive limits still work.
    const compensated = dimensions.flatMap(({name, value, priority}) => {
      const scaled = tokenize({css: value}).map(token => isTokenDimension(token)
        ? `${Number((token[4].value * ratio).toPrecision(12))}${token[4].unit}` : token[1]).join("")
      return scaled === value ? [] : [{name, value: scaled, priority}]
    })
    if(compensated.length) this.applyStyleEntries(target, compensated)

    // Intrinsic sizes and content-box decorations can still change the used
    // border box. Correct that difference without using transformed client rects.
    const after = getComputedStyle(target)
    const corrections = websiteDimensions.flatMap((dimension, index) => {
      const current = websiteBorderBox(after, dimension)
      const expected = sizes[index] * ratio
      if(!Number.isFinite(expected) || !Number.isFinite(current.size) || Math.abs(current.size - expected) * nextZoom < .5) return []
      const name = dimension.size
      return [{
        name,
        value: `${Math.max(0, expected - current.extra)}px`,
        priority: priority(name),
      }]
    })
    if(corrections.length) this.applyStyleEntries(target, corrections)
  }

  /** Assigns inline styles to the live target or every explicitly selected
   * element. Null or an empty string clears a property. */
  setStyle(styles: Record<string, ElementStyleMutation>, boxPreset = false) {
    const entries = this.validatedStyleEntries(styles)
    const cells = this.editor.features.table.hasCellSelection ? this.editor.features.table.selectedCells : []
    const target = this.documentStyleTarget(this.styleTarget)
    if(boxPreset || cells.length || $.isMultiElementSelection || target.matches("table, td, th")) {
      const elements = cells.length ? cells : $.isMultiElementSelection ? $.selectedElements : [target]
      return this.applyStyleToElements(elements, entries, {boxPreset})
    }
    if(!this.allowedElementStyles(target, entries).length) return false
    return this.withNormalization(() => this.applyElementStyleEntries(target, entries))
  }

  private applyStyleToElements(elements: Element[], entries: ValidatedStyleEntry[],
    {wholeFigure = false, boxPreset = false}: {wholeFigure?: boolean, boxPreset?: boolean} = {}) {
    const end = this.editor.doc.beginUndoGroup()
    try {
      const styled = elements.filter(element => {
        const padding = boxPreset ? boxStylePresetPadding(element) : undefined
        if(!padding) return this.applyElementStyleEntries(element, entries, wholeFigure)
        const style = this.inlineStyleOf(element)
        const priority = (name: string) => style?.getPropertyPriority(name) === "important" ? "important" : ""
        const declarations: ValidatedStyleEntry[] = [...entries, {name: "padding", value: padding, priority: priority("padding")}]
        if(element.matches("ul, ol, menu")) {
          declarations.push({name: "list-style-position", value: "inside", priority: priority("list-style-position")})
        }
        return this.applyElementStyleEntries(element, declarations, wholeFigure)
      })
      this.mirrorCellBorders(styled, entries)
      return styled.length > 0
    }
    finally { end() }
  }

  private mirrorCellBorders(elements: Element[], entries: ValidatedStyleEntry[]) {
    const edits = [...entries].reverse().flatMap(entry => {
      const match = entry.name.match(cellBorderProperty)
      if(!match || entry.value !== null && !CSS.supports(entry.name, entry.value)) return []
      const [, side, part] = match
      return [{side, part, clear: entry.value === null}]
    })
    if(!edits.length) return
    const tables = new Map<HTMLTableElement, HTMLTableCellElement[]>()
    for(const cell of elements) {
      if(!(cell instanceof HTMLTableCellElement) || atomicEditingContainer(cell, this.editor.schema)) continue
      const table = tableForNode(cell)
      if(!table) continue
      if(!tables.has(table)) tables.set(table, [])
      tables.get(table)!.push(cell)
    }
    for(const [table, cells] of tables) {
      const {borderCollapse, direction, writingMode} = getComputedStyle(table)
      if(borderCollapse !== "collapse") continue
      const {matrix, placements} = buildTableMap(table, Array.from(table.rows))
      const selected = new Set(cells)
      // Rows and columns follow the table's block and inline axes.
      const rtl = direction === "rtl"
      const vertical = /^(vertical|sideways)-/.test(writingMode)
      const reverseInline = rtl !== (writingMode === "sideways-lr")
      const before = vertical ? (writingMode.endsWith("-rl") ? "right" : "left") : "top"
      const after = vertical ? (before === "right" ? "left" : "right") : "bottom"
      const start = vertical ? (reverseInline ? "bottom" : "top") : (rtl ? "right" : "left")
      const end = vertical ? (reverseInline ? "top" : "bottom") : (rtl ? "left" : "right")
      const pending = new Map<HTMLTableCellElement, Map<string, ValidatedStyleEntry>>()
      for(const {cell, row, column, rowSpan, columnSpan} of placements) {
        if(!selected.has(cell)) continue
        const rows = matrix.slice(row, row + rowSpan)
        const neighbors = {
          [before]: matrix[row - 1]?.slice(column, column + columnSpan) ?? [],
          [after]: matrix[row + rowSpan]?.slice(column, column + columnSpan) ?? [],
          [start]: rows.map(row => row[column - 1]),
          [end]: rows.map(row => row[column + columnSpan]),
        }
        for(const [index, side] of borderSides.entries()) {
          const sideEdits = edits.filter(edit => !edit.side || edit.side === side)
          if(!sideEdits.length) continue
          const opposite = borderSides[(index + 2) % borderSides.length]
          for(const neighbor of new Set(neighbors[side])) {
            if(!neighbor || atomicEditingContainer(neighbor.cell, this.editor.schema)
              || !this.editor.allows("style", neighbor.cell)) continue
            if(!pending.has(neighbor.cell)) pending.set(neighbor.cell, new Map())
            const changes = pending.get(neighbor.cell)!
            for(const part of borderParts) {
              // An explicit edit of both sides takes precedence over mirroring.
              if(selected.has(neighbor.cell) && edits.some(edit => (!edit.side || edit.side === opposite)
                && (!edit.part || edit.part === part))) continue
              const source = `border-${side}-${part}`
              const name = `border-${opposite}-${part}`
              const edit = sideEdits.find(edit => !edit.part || edit.part === part)
              const value = edit?.clear ? null : cell.style.getPropertyValue(source)
              if(value === "" || !edit && sideEdits.every(edit => edit.clear)) continue
              const priority = cell.style.getPropertyPriority(source) || neighbor.cell.style.getPropertyPriority(name)
              changes.set(name, {name, value, priority: priority === "important" ? "important" : ""})
            }
          }
        }
      }
      for(const [cell, changes] of pending) {
        if(!cell.isConnected || tableForNode(cell) !== table || !changes.size) continue
        applyRawStyleEntries(cell, [...changes.values()], true)
        if(!cell.style.length) cell.removeAttribute("style")
      }
    }
  }

  private applyElementStyleEntries(element: Element, entries: ValidatedStyleEntry[], wholeFigure = false) {
    if(!element.isConnected || !(getDocumentRoot().contains(element)
      || element === document.documentElement && documentLayoutMode() === "document") || this.editor.isEditingLocked) return false
    if((element === document.documentElement || element === document.body || isDocumentRoot(element))
      && entries.some(entry => entry.value !== null && documentTypographyProperties.includes(entry.name))
      && !Array.from(document.head.querySelectorAll("style"))
        .some(style => style.textContent?.includes(documentTypographyCSS) || style.textContent?.includes(originalTypographyCSS))) {
      // Older documents embed an earlier bundled theme. Keep their stylesheet
      // intact and make the new options work in standalone HTML as well.
      const style = document.createElement("style")
      style.setAttribute("data-ww-theme-options", "")
      style.textContent = documentTypographyCSS
      document.head.append(style)
    }
    const targets = new Map<Element, ValidatedStyleEntry[]>()
    const add = (target: Element, entry: ValidatedStyleEntry) => {
      // Some table and picture declarations are applied to descendants.
      if(this.editor.allows("style", target)) targets.set(target, [...(targets.get(target) ?? []), entry])
    }
    for(const entry of this.allowedElementStyles(element, entries)) {
      const target = this.stylePropertyTarget(element, entry.name, wholeFigure)
      if(target) add(target, entry)
      // Whole-table paint and cell spacing must reach cells, whose theme or
      // authored declarations otherwise hide the table's background and text.
      // Dimensions, margins, transforms and effects belong only to the table.
      if(element instanceof HTMLTableElement
        && /^(background-color|color|border(?:-(?:width|style|color|(?:top|right|bottom|left|block|inline)(?:-.*)?))?|padding(?:-.*)?|text-align|vertical-align)$/.test(entry.name)) {
        for(const cell of element.querySelectorAll("td, th")) {
          if(tableForNode(cell) === element && !atomicEditingContainer(cell, this.editor.schema)) add(cell, entry)
        }
      }
    }
    const content = wholeFigure && targets.has(element) ? captionedFigureContent(element) : null
    let changed = content ? this.transferFigureDecoration(content, element) : false
    for(const [target, declarations] of targets) {
      const crop = declarations.find(entry => entry.name === "object-view-box")
      const layout = crop && (target instanceof HTMLImageElement || target instanceof HTMLVideoElement)
        && this.inlineStyleOf(target)?.getPropertyValue("object-view-box") !== (crop.value ?? "")
        ? this.editor.features.media.cropLayoutStyles(target, crop.value) : null
      const zoom = declarations.find(entry => entry.name === "zoom")
      if(zoom && target instanceof HTMLElement && !target.hasAttribute("is") && isWebsiteType(target.localName)) {
        const other = declarations.filter(entry => entry !== zoom)
        if(other.length) changed = this.applyStyleEntries(target, other) || changed
        this.applyWebsiteZoom(target, zoom)
        changed = true
      }
      else changed = this.applyStyleEntries(target, declarations) || changed
      for(const [element, styles] of layout ?? []) {
        if(!this.editor.allows("style", element)) continue
        const entries = this.validateElementStyles(styles)
        if(entries.length) changed = this.applyStyleEntries(element, entries) || changed
        if(!element.style.length) element.removeAttribute("style")
      }
      if(!this.inlineStyleOf(target)?.length) target.removeAttribute("style")
    }
    return changed
  }

  /** Targeted CSS commands never normalize surrounding authored structure or
   * substitute BODY for a disconnected selection. */
  validateElementStyles(styles: Record<string, ElementStyleMutation>) {
    if(!styles || typeof styles !== "object" || Array.isArray(styles)) throw new TypeError("Provide CSS declarations by property name")
    const entries = this.validatedStyleEntries(styles)
    for(const {name, value} of entries) {
      if(value !== null && typeof CSS?.supports === "function" && !CSS.supports(name, value)) {
        throw new TypeError(`Invalid value for ${name}`)
      }
    }
    return entries
  }

  private allowedElementStyles(target: Element, entries: ValidatedStyleEntry[]) {
    if(isViewportDocument(target)) entries = entries.filter(({name}) => !viewportStyleDisabled(name))
    if(!this.editor.positioning.active) {
      entries = entries.filter(({name, value}) => name !== "position" || !value
        || !["relative", "absolute", "sticky"].includes(value.trim().toLowerCase()))
    }
    return isDocumentRoot(target) || target === document.body || target === document.documentElement && documentLayoutMode() === "document"
      ? entries.filter(({name}) => name === "background" || name.startsWith("background-") || documentThemeProperties.includes(name))
      : entries
  }

  setElementStyles(target: Element, styles: Record<string, ElementStyleMutation>) {
    if(!target.isConnected || !getDocumentRoot().contains(target) || this.editor.isEditingLocked) return false
    const entries = this.validateElementStyles(styles)
    if(target instanceof HTMLTableCellElement && entries.some(({name}) => cellBorderProperty.test(name))) {
      return this.applyStyleToElements([target], entries)
    }
    return this.applyElementStyleEntries(target, entries)
  }

  setTableCellStyles(cells: HTMLTableCellElement[], styles: Record<string, ElementStyleMutation>) {
    return this.applyStyleToElements(cells, this.validatedStyleEntries(styles))
  }

  /** Applies paragraph declarations independently to every selected text
   * block instead of styling their structural common ancestor. */
  setBlockStyle(styles: Record<string, ElementStyleMutation>) {
    const entries = this.validatedStyleEntries(styles)
    this.ensureTextBlock()
    const blocks = this.selectedTextBlocks()
    return this.withNormalization(() => blocks.reduce(
      (count, block) => count + (this.applyStyleEntries(block, entries) ? 1 : 0),
      0,
    ))
  }

  /** Converts every selected sibling into one shared pair of clipboard
   * flavors after removing transient editing artifacts. */
  #clipboardData(fragment: DocumentFragment) {
    const {clipboardHTML: html, html: content, text} = this.editor.serializeClipboardFragment(fragment, $.selectedElement instanceof HTMLElement ? $.selectedElement.innerText : undefined)
    return {html, text, content}
  }

  /** Parses HTML preferentially and otherwise preserves clipboard text as a
   * text node, so text containing markup characters is never interpreted as
   * HTML. */
  #clipboardContentToFragment(html: string, text: string) {
    if(!html) return plainTextClipboardFragment(document, text)
    const {fragment, clipboardLayout} = this.editor.parseHTMLFragment(html, true)
    if(clipboardLayout) this.clipboardLayouts.set(fragment, clipboardLayout)
    return fragment
  }

  /** Sanitizes, schema-corrects, and inserts arbitrary HTML through the same
   * structural placement path as HTML clipboard content. */
  insertHTML(html: string, strict=false, commandInsertion = true) {
    const {fragment} = this.editor.parseHTMLFragment(html)
    const insert = () => {
      if(strict) this.insert(fragment, 0, true, commandInsertion)
      else this.insertClipboardFragment(fragment, commandInsertion)
    }
    if(commandInsertion && !this.ribbonDropInsertion) this.editor.positioning.insertCentered(insert)
    else insert()
  }

  private attachmentFiles(data: DataTransfer | null) {
    return Array.from(data?.files ?? []).filter(file => !isWebMediaType(file.type))
  }

  private insertTransferredData(event: ClipboardEvent | InputEvent, data: DataTransfer | null, paste: boolean) {
    const files = this.attachmentFiles(data)
    if(files.length) {
      event.preventDefault()
      this.insertTransferredAttachments(files, paste)
      return true
    }
    if(paste) this.editor.features.table.handlePaste(event, data)
    if(event.defaultPrevented) return true
    const {html, text} = clipboardTransferContent(data)
    if(html && this.editor.features.migration.needsMigration(html)) {
      event.preventDefault()
      void this.#insertMigratedClipboardContent(html, undefined, paste)
      return true
    }
    if(!html && !text) return false
    event.preventDefault()
    const fragment = this.#clipboardContentToFragment(html, text)
    if(paste) this.insertPastedFragment(fragment)
    else {
      remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
      this.insertClipboardFragment(fragment)
    }
    return true
  }

  private insertTransferredAttachments(files: File[], paste: boolean, range?: Range, drop?: DragEvent) {
    void this.#prepareAtInsertionSelection(() => this.editor.features.mark.createAttachmentFragment(files), {dropRange: range})
      .then(fragment => {
        if(!fragment) return
        if(drop) this.insertDroppedFragment(fragment, drop, $.range)
        else if(paste) this.insertPastedFragment(fragment)
        else this.insertClipboardFragment(fragment)
      })
      .catch(error => console.error(error))
  }

  /** Native transfers own the range they captured, then restore it before inserting. */
  async #prepareAtInsertionSelection<T>(prepare: () => Promise<T | null>, {dropRange}: {dropRange?: Range} = {}) {
    if(!this.isEnabled || this.editor.isEditingLocked) return null
    const generation = this.insertionGeneration
    const selection = document.getSelection()
    const range = dropRange?.cloneRange() ?? (selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null)
    const owned = this.editor.features.selection.captureSelectedElement ?? this.editor.features.selection.selectedSectionElement
    if(owned?.isConnected && range && !dropRange) range.selectNode(owned)
    if(!range) return null
    const identity = captureRangeIdentity(range)
    const snapshot = !range.collapsed ? this.editor.serializeClipboardFragment(cloneRangeContents(range)).html : null
    const result = await prepare()
    const root = getDocumentRoot()
    if(result === null || !this.isEnabled || generation !== this.insertionGeneration || !range.startContainer.isConnected || !range.endContainer.isConnected || this.editor.isEditingLocked
      || !root.contains(range.startContainer) || !root.contains(range.endContainer)
      || [...identity].some(node => !node.isConnected || !root.contains(node))) return null
    if(snapshot !== null && this.editor.serializeClipboardFragment(cloneRangeContents(range)).html !== snapshot) return null
    // Restore all editor selection ownership as well as the native Range.
    // A widget captured while the migration ran must not become its replacement target.
    this.editor.features.selection.selectDropRange(range, {scrollIntoView: false})
    $.selectRange(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
    return result
  }

  #migrateAtSelection(html: string) {
    return this.#prepareAtInsertionSelection(() => this.editor.features.migration.migrate(html))
  }

  /** Lets package migrations update pasted or dropped widgets before insertion. */
  async #insertMigratedClipboardContent(html: string, dropEvent?: MouseEvent, paste = true) {
    const migrated = await this.#migrateAtSelection(html)
    if(migrated === null) return false
    const fragment = this.#clipboardContentToFragment(migrated, "")
    if(dropEvent) this.insertDroppedFragment(fragment, dropEvent, $.range)
    else if(paste) this.insertPastedFragment(fragment)
    else {
      remapPastedAuthoredIds(fragment, document, undefined, this.editor.features.widget.isWidget)
      this.insertClipboardFragment(fragment)
    }
    return true
  }

  async #insertMigratedHTML(html: string, strict?: boolean) {
    const migrated = await this.#migrateAtSelection(html)
    if(migrated !== null) this.insertHTML(migrated, strict)
  }

  private insertedWidget(node: Node) {
    const element = node instanceof DocumentFragment && node.childNodes.length === 1
      ? node.firstChild
      : node
    if(!isElement(element)) return null
    const schemaGroups = this.editor.schema.get(element).group ?? []
    return element.localName.includes("-") || element.hasAttribute("is") || schemaGroups.includes("widget")
      ? element
      : null
  }

  /** Inserts a block widget beside the surrounding text block. A native range
   * insertion would otherwise put it inside e.g. a paragraph, whose content
   * model only permits phrasing content. */
  private insertBlockWidget(widget: Element) {
    const container = getContainer($.range.startContainer)
    if(this.nestedInsertionScope(container) === container && !this.canInsertAtSelection(widget)) return false
    const slot = this.editableSlotForInsertion()
    $.delete()
    const block = getContainer($.range.startContainer)
    if(isDocumentRoot(block) || isBoardCard(block) || this.editor.positioning.isSurface(block)
      || this.canInsertAtSelection(widget)) {
      this.replaceAtSelection([widget], slot)
    }
    else {
      const parent = block.parentElement
      if(!parent) return
      const offset = this.splitTextLikePoint(block, $.range)
      const right = this.cloneSplitContinuation(block)
      this.appendSplitContent(block, right, Array.from(block.childNodes).slice(offset).filter(node => !isOutOfFlow(node)), false)
      block.normalize()
      right.normalize()

      inheritEditableSlot(slot, parent, [widget])
      if(Array.from(block.childNodes).some(node => !isDistributionPI(node))) block.after(widget)
      else block.replaceWith(widget)
      if(right.childNodes.length) widget.after(right)
    }
    this.editor.features.selection.captureElement(widget)
    this.editor.postSelectionPath(true)
  }
}
