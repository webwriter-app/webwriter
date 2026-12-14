import type {DOMEditor} from "./domeditor-core"
import {centerFreeLayoutItems, freeLayoutItemGap, isFreeLayoutItem, placeFreeLayoutItem, type FreeLayoutItem as Item} from "./free-layout-placement"
import {canvasGridSize, isCanvasStartingView} from "./canvas-viewer.js"
import {getDocumentRoot} from "./document-template"
import {isSlide, slideLayoutRole} from "./document-layout"
import {emptyMath, MATH_NAMESPACE} from "./math"
import {isMarkElement} from "./marks"
import {localizeControl, t} from "./site-language"
import {$, createAnchorPositioner} from "./utility"

const textSelector = "p,h1,h2,h3,h4,h5,h6,ul,ol,menu,dl,math[display=block]"

/** Lists and formula boxes can have several layers of editing placeholders.
 * Preserve comments, embedded content and unfamiliar descendants. */
function emptyText(node: Node): boolean {
  if(node instanceof Text) return !node.data.replace(/\u200b/g, "").trim()
  if(!(node instanceof Element) || node.hasAttribute("is") || node.matches('[contenteditable="false" i]')) return false
  if(node.namespaceURI === MATH_NAMESPACE) return node.localName === "math" && emptyMath(node)
  return node instanceof HTMLElement && (node.matches(`${textSelector},li,dt,dd,br`) || isMarkElement(node))
    && Array.from(node.childNodes).every(emptyText)
}

/** One geometry and selection boundary for positioned content. Resolve the
 * surface from the current DOM on each command, including after a page switch. */
export class FreePositioning {
  constructor(private readonly editor: DOMEditor) {}

  get bounded() { return this.editor.features.slides.carousel || Boolean(this.editor.features.widget.editingSurface) }
  get active() { return this.editor.features.canvas.active || this.bounded }
  get fullPage() { return this.editor.features.slides.carousel || Boolean(this.editor.features.widget.surfaceOf(getDocumentRoot())) }
  get root() {
    const {canvas, slides, widget} = this.editor.features
    return canvas.active ? document.body : slides.carousel ? slides.current() : widget.editingSurface
  }

  surfaceAt(node: Node | null): HTMLElement | null {
    const {slides, widget} = this.editor.features
    return slides.carousel ? slides.containingSlide(node) : widget.surfaceAt(node)
  }

  isSurface(node: Node | null): node is HTMLElement {
    return node instanceof HTMLElement && this.surfaceAt(node) === node
  }

  zoomFor(surface: HTMLElement | null): number {
    const {canvas, slides} = this.editor.features
    if(slides.carousel) return slides.zoom
    if(surface && surface === canvas.cameraRoot) return canvas.zoom
    return surface?.offsetWidth ? surface.getBoundingClientRect().width / surface.offsetWidth || 1 : 1
  }

  clientPoint(surface: HTMLElement, x: number, y: number) {
    const {canvas} = this.editor.features
    if(surface === canvas.cameraRoot) return canvas.clientPoint(x, y)
    const rect = surface.getBoundingClientRect()
    const zoom = this.zoomFor(surface)
    return {x: (x - rect.left) / zoom + surface.scrollLeft - surface.clientLeft, y: (y - rect.top) / zoom + surface.scrollTop - surface.clientTop}
  }

  grid(surface: HTMLElement) {
    const {widget, canvas} = this.editor.features
    return widget.surfaceOptions(surface)?.grid ?? {spacing: canvasGridSize,
      visible: canvas.cameraActive || canvas.isCanvasSurface(surface) ? "always" : "drag"}
  }

  resizeHeight(element: Element) {
    if(!(element instanceof HTMLElement)) return false
    return this.editor.features.widget.surfaceOptions(element)?.resizeHeight ?? this.editor.features.canvas.isCanvasSurface(element)
  }

  items(root: HTMLElement | null = this.root ?? document.body, limit = Infinity): Item[] {
    const items: Item[] = []
    if(limit <= 0) return items
    for(const el of root?.children ?? []) {
      if((el instanceof HTMLElement || el instanceof SVGSVGElement) && !el.matches("style, script, link, meta, template") && !slideLayoutRole(el)) {
        items.push(el)
        if(items.length >= limit) break
      }
    }
    return items
  }

  itemAtPoint(x: number, y: number, root = this.root): Item | null {
    return this.items(root).find(item => {
      if(isCanvasStartingView(item)) return false
      const rect = item.getBoundingClientRect()
      return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom
    }) ?? null
  }

  allowsSelection(range = document.getSelection()?.rangeCount ? $.range : null) {
    if(!this.bounded) return true
    if(!range || !range.startContainer.isConnected || !range.endContainer.isConnected) return false
    const start = this.surfaceAt(range.startContainer), end = this.surfaceAt(range.endContainer)
    return Boolean(start && start === end)
  }

  /** Outer carousel gaps are navigation space, not editable document positions. */
  constrainSelection() {
    if(!this.bounded || this.allowsSelection()) return
    // Breadcrumbs select BODY for document options, or a whole slide in the viewport.
    if($.selectedElement === document.body || isSlide($.selectedElement ?? null)) return
    const selection = document.getSelection()
    if(!selection) return
    const anchorSurface = this.surfaceAt(selection.anchorNode)
    if(anchorSurface?.isConnected) selection.collapse(selection.anchorNode, selection.anchorOffset)
    else {
      const slide = this.root
      if(slide?.isConnected) $.move(slide, 0)
      else if(selection.rangeCount) selection.removeAllRanges()
    }
  }

  isEmptyParagraph(element: Element): element is HTMLParagraphElement {
    return element instanceof HTMLParagraphElement && !element.hasAttribute("is")
      && Array.from(element.childNodes).every(node => node instanceof Text && !node.data.trim()
        || node instanceof HTMLBRElement && !node.hasAttribute("is"))
      && element.children.length <= 1
  }

  private placing = false

  /** Click insertion creates a root item unless the selection is in an editable field. */
  insertCentered<T>(command: () => T): T {
    if(!this.active || this.placing || this.editor.isEditingLocked) return command()
    if(this.editor.features.manipulation.hasNestedInsertionSelection()) {
      return this.editor.allowsSelection("insert") ? command() : undefined as T
    }
    const root = this.editor.features.slides.carousel ? this.editor.features.slides.insertionSlide() : this.root
    if(!root || !this.editor.allows("insert", root)) return undefined as T
    const end = this.editor.doc.beginUndoGroup()
    try {
      return this.editor.features.selection.withoutSelectionScroll(() => {
        const range = document.createRange()
        range.selectNodeContents(root); range.collapse(false)
        this.editor.features.selection.selectDropRange(range, {scrollIntoView: false})
        return this.preservePlacement(command, true)
      })
    }
    finally { end() }
  }

  /** Apply placement only to items created by this local command. Never run
   * this from a MutationObserver: widgets and remote edits own their changes. */
  preservePlacement<T>(command: () => T, centered = false): T {
    if(!this.active || this.placing) return command()
    const selection = document.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null
    const body = this.editor.features.canvas.active ? document.body : this.surfaceAt(range?.startContainer ?? null)
    if(!body) return command()
    const nodes = Array.from(body.childNodes)
    if(!range || !body.contains(range.startContainer) || !body.contains(range.endContainer)) return command()
    const items = () => Array.from(body.children).filter((item): item is Item =>
      isFreeLayoutItem(item) && !item.matches("style,script,link,meta,template") && slideLayoutRole(item) !== "navigation")
    const itemIndex = (node: Node) => {
      while(node.parentNode && node.parentNode !== body) node = node.parentNode
      return nodes.indexOf(node as ChildNode)
    }
    const start = range.startContainer === body ? range.startOffset : itemIndex(range.startContainer)
    const end = range.endContainer === body ? range.endOffset : itemIndex(range.endContainer) + 1
    if(start < 0 || end < start) return command()
    const prefix = nodes.slice(0, start), suffix = nodes.slice(end)
    const before = items()
    const selected = document.getSelection()?.anchorNode
    const anchor = before.find(item => selected && (item === selected || item.contains(selected)))
    const rect = anchor?.getBoundingClientRect()
    const bodyRect = body.getBoundingClientRect()
    const infinite = body === this.editor.features.canvas.cameraRoot
    const zoom = this.zoomFor(body)
    const center = infinite ? {x: window.innerWidth / 2, y: window.innerHeight / 2}
      : {x: bodyRect.left + bodyRect.width / 2, y: bodyRect.top + bodyRect.height / 2}
    const origin = centered ? this.clientPoint(body, center.x, center.y)
      : rect ? this.clientPoint(body, rect.left, rect.top)
      : infinite ? this.clientPoint(body, window.innerWidth / 2 - 160, window.innerHeight / 2) : {x: 20, y: 20}
    const height = rect ? rect.height / zoom : 0
    this.placing = true
    let completed = false
    try { const result = command(); completed = true; return result }
    finally {
      const current = Array.from(body.childNodes)
      const valid = completed && body.isConnected && (this.editor.features.canvas.active && document.body === body || this.isSurface(body)) && current.length >= prefix.length + suffix.length
        && prefix.every((node, i) => current[i] === node)
        && suffix.every((node, i) => current[current.length - suffix.length + i] === node)
      if(valid) {
        let offset = anchor?.parentElement === body ? height + freeLayoutItemGap : 0
        const added = items().filter(item => !before.includes(item))
        // A split text box shares its available space with its
        // continuations, so the new caret stays within the bounded surface.
        const sharedHeight = !infinite && anchor?.style.height && anchor.parentElement === body && added.length && height > 48
          ? Math.max(1, (height - freeLayoutItemGap * added.length) / (added.length + 1)) : null
        if(sharedHeight !== null) { anchor!.style.height = `${sharedHeight}px`; anchor!.style.bottom = "auto"; offset = sharedHeight + freeLayoutItemGap }
        for(const item of added) {
          if(item.parentElement !== body) continue
          placeFreeLayoutItem(item, {x: origin.x, y: origin.y + offset}, anchor?.style.width, !infinite && rect ? rect.width / zoom : undefined)
          if(sharedHeight !== null) item.style.height = `${sharedHeight}px`
          offset += item.getBoundingClientRect().height / zoom + freeLayoutItemGap
        }
        this.editor.features.layout.placeNewElements(added)
        if(centered) centerFreeLayoutItems(added, ({x, y}) => ({x: (center.x - x) / zoom, y: (center.y - y) / zoom}))
      }
      this.placing = false
    }
  }

  private focusedText: {item: Element, root: HTMLElement, host: HTMLElement | null} | null = null
  clearFocus() { this.focusedText = null }

  /** Clean up only the locally focused item. A widget may already have
   * switched pages, but the original page must still belong to that host. */
  syncSelection(item: Element | null) {
    const {canvas, widget} = this.editor.features
    const previous = this.focusedText
    const root = item?.parentElement
    if(previous && previous.item === item && previous.root === root) return
    if(previous?.item.isConnected && $.ranges.some(range => range.intersectsNode(previous.item))) return
    this.focusedText = item && root && !item.hasAttribute("is") && (canvas.active
      ? root === document.body && item instanceof HTMLParagraphElement
      : this.isSurface(root) && item.matches(textSelector) && (widget.surfaceOptions(root)?.removeEmptyText ?? true))
      ? {item, root, host: widget.hostForSurface(root)} : null
    if(!previous || previous.item.parentElement !== previous.root || !previous.item.isConnected
      || this.editor.isEditingLocked || !this.editor.allows("delete", previous.item)) return
    if(canvas.active) {
      if(previous.root === document.body && this.isEmptyParagraph(previous.item)) previous.item.remove()
      return
    }
    const {host} = previous
    const previousPage = host && previous.root.parentElement === host && widget.surfaceOf(host)?.parentElement === host
    if((previousPage || this.isSurface(previous.root) && widget.hostForSurface(previous.root) === host)
      && emptyText(previous.item)) previous.item.remove()
  }

  private anchors = createAnchorPositioner()
  private emptyHint: HTMLElement | null = null
  private hintLabel = ""

  clearHint() {
    if(!this.emptyHint) return
    this.anchors.release(this.emptyHint)
    this.emptyHint.remove()
    this.emptyHint = null
  }

  updateEmptyHint(surface: HTMLElement | null) {
    const {canvas, widget} = this.editor.features
    const camera = canvas.cameraRoot
    const root = camera ?? surface ?? this.root
    const options = root && widget.surfaceOptions(root)
    const label = options ? options.emptyHint : root && (camera || widget.surfaceOf(root) === root || !root.previousElementSibling)
      ? "Double click / long tap to insert text, or drop content anywhere" : null
    if(!root || !label || this.editor.isEditingLocked || !this.editor.allows("insert", root)
      || Array.from(root.childNodes).some(node => node instanceof Text ? Boolean(node.data.trim())
        : node instanceof Element && slideLayoutRole(node) !== "navigation" && !node.matches("style,script,link,meta,template,br,wbr")
          && !(camera && isCanvasStartingView(node)))) return this.clearHint()
    if(this.hintLabel !== label) this.clearHint()
    this.hintLabel = label
    if(!this.emptyHint) {
      const hint = this.emptyHint = document.createElement("div")
      hint.setAttribute("part", "empty-surface-hint")
      hint.contentEditable = "false"
      const text = hint.appendChild(document.createElement("span"))
      localizeControl(hint, () => { text.textContent = t(label) })
      this.editor.addAppendix(hint)
    }
    // The camera moves the slotted canvas. Keep its hint fixed to the viewport.
    if(camera) this.anchors.release(this.emptyHint)
    else this.anchors.bind(this.emptyHint, root)
  }

}
