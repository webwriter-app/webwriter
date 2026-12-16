import copyIcon from "@tabler/icons/outline/copy.svg?raw"
import {remapPastedAuthoredIds} from "../authored-identities"
import {localizeControl, t} from "../site-language"
import {clearPresentationState, hasPresentationState, setPresentationState, setPresentationStates} from "../presentation-state.js"
import {EditorFeature, type DocumentListenerMap} from "."
import {canvasControlsStyles, canvasIcons, edgePanDelta, groupCanvasZoomPresets, updateCanvasZoomControls, type CanvasNavigation} from "../canvas-viewer.js"
import {$, clearInlinePlacement, cloneInert, createAnchorPositioner, createStylesheet, isAppendixInteraction, isFormControlInteraction, isWidgetShadowInteraction, removeEditorMarker, uiMotionDisabled} from "../utility"
import {getDocumentRoot} from "../document-template"
import {createLayoutPrimitive, documentLayoutMode, resetEmptyLayoutContent, isSlide, slideLayoutRole, slidesClass, slidesStyles, slideFragmentStyles, slideWidth, slideHeight} from "../document-layout"
import {flattenDocumentSections} from "../document-sections"
import {repairLayout} from "../layout-schema"
import {clearEditorArtifacts, isAuthoredMutation} from "../editor-artifacts"
import {TouchPinch} from "../touch-pinch.js"

type Point = {x: number, y: number}
type SlideZoomAnchor = {slide: HTMLElement, world: Point}
type SlideTabDrag = {
  slide: HTMLElement, link: HTMLAnchorElement, nav: HTMLElement,
  pointerId: number, startX: number, grabOffset: Point, point: Point, moving: boolean,
}

/** Slide and widget surfaces share positioning and editing boundaries. Only the
 * built-in CSS carousel uses authored fragment links and editor navigation. */
export class SlidesFeature extends EditorFeature {
  readonly readerPermission = "view" as const
  protected handlesAppendixInteractions = true
  private zoomControls: HTMLElement | null = null
  private removeZoomStyle: (() => void) | null = null
  private viewZoom = 1
  private fitting = true
  private viewing = false
  private pinch = new TouchPinch()
  private pinchAnchor: SlideZoomAnchor | null = null
  private currentCache: {viewport: HTMLElement, left: number, width: number, slide: HTMLElement} | null = null
  private anchorsDirty = true
  get zoom() {
    return this.carousel ? this.viewZoom : this.editor.positioning.zoomFor(this.editor.features.widget.editingSurface)
  }

  zoomFor(surface: HTMLElement) {
    return this.editor.positioning.zoomFor(surface)
  }

  insertionSlide() {
    this.ensureContent()
    return this.current()
  }

  clientPoint(slide: HTMLElement, x: number, y: number) {
    return this.editor.positioning.clientPoint(slide, x, y)
  }

  panAtEdge(slide: HTMLElement, point: Point) {
    const viewport = this.viewport()
    if(!this.isEnabled || !this.carousel || !viewport || slide.parentElement !== viewport) return false
    const {clientWidth, clientHeight, scrollLeft, scrollTop} = viewport
    if(!clientWidth || !clientHeight) return false
    const view = viewport.getBoundingClientRect()
    const left = view.left + viewport.clientLeft, top = view.top + viewport.clientTop
    const right = left + clientWidth, bottom = top + clientHeight
    const dx = edgePanDelta(point.x, left, right), dy = edgePanDelta(point.y, top, bottom)
    if(!dx && !dy) return false
    const bounds = slide.getBoundingClientRect()
    const limit = (speed: number, start: number, end: number, slideStart: number, slideEnd: number) => {
      if(slideEnd - slideStart <= end - start) return 0
      // Some browsers round subpixel scroll offsets to the nearest pixel.
      const step = Math.sign(speed) * Math.max(1, Math.abs(speed))
      return step < 0 ? Math.max(step, Math.min(0, slideStart - start)) : Math.min(step, Math.max(0, slideEnd - end))
    }
    const x = limit(dx, left, right, bounds.left, bounds.right)
    const y = limit(dy, top, bottom, bounds.top, bounds.bottom)
    // Use an absolute offset inside this slide so directional snapping cannot
    // advance to the next slide. Scroll each axis independently.
    if(x) viewport.scrollTo({left: scrollLeft + x, behavior: "instant"})
    if(y) viewport.scrollTo({top: scrollTop + y, behavior: "instant"})
    return viewport.scrollLeft !== scrollLeft || viewport.scrollTop !== scrollTop
  }

  private applyZoom(zoom: number, anchor?: SlideZoomAnchor & {viewport: HTMLElement, point: Point}) {
    if(!this.carousel || !Number.isFinite(zoom)) return
    const slide = anchor?.slide ?? this.current()
    const previousZoom = this.viewZoom
    this.viewZoom = Math.max(.1, Math.min(4, zoom))
    const changed = this.viewZoom !== previousZoom || !this.removeZoomStyle
    if(changed) {
      this.removeZoomStyle?.()
      this.removeZoomStyle = this.editor.addMainDOMStyleRule(`@media screen {
        body.ww-slides,
        body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) {
          --ww-slide-scale: ${this.viewZoom};
        }
        body.ww-slides > .ww-slides-viewport > section.ww-slide:not([is]) {
          zoom: var(--ww-slide-scale); margin-inline: max(0px, calc((100vw / var(--ww-slide-scale) - ${slideWidth}px) / 2));
        }
      }`)
    }
    this.currentCache = null
    if(anchor) {
      const {viewport, world, point} = anchor
      const rect = anchor.slide.getBoundingClientRect(), view = viewport.getBoundingClientRect()
      const dx = rect.left + (world.x - anchor.slide.scrollLeft) * this.zoom - point.x
      const dy = rect.top + (world.y - anchor.slide.scrollTop) * this.zoom - point.y
      // Keep the gesture on its starting slide. One-finger swipes still cross
      // slide boundaries using the carousel's native scroll snapping.
      const left = rect.width > view.width ? Math.max(rect.left - view.left, Math.min(rect.right - view.right, dx))
        : (rect.left + rect.right - view.left - view.right) / 2
      // A combined scroll can snap horizontally and discard the vertical delta.
      if(left) viewport.scrollBy({left, behavior: "instant"})
      if(dy) viewport.scrollBy({top: dy, behavior: "instant"})
    }
    else slide?.scrollIntoView?.({block: "nearest", inline: "center", behavior: "instant"})
    if(!changed && anchor) return
    updateCanvasZoomControls(this.zoomControls, this.zoom)
    this.editor.features.transformation.updateInfo()
    this.editor.features.layout.refresh()
    this.editor.features.graphic.refresh()
    this.editor.features.math.refresh()
    this.editor.features.selection.refreshBoxSelection()
    this.schedule()
    this.editor.postSelectionPath()
  }

  private fit = () => {
    this.currentCache = null
    if(this.carousel && this.fitting) this.applyZoom(Math.min(1, window.innerWidth / slideWidth, (this.viewport()?.clientHeight || window.innerHeight) / slideHeight))
    this.schedule()
  }

  private controls: HTMLElement | null = null
  private stylesheet: CSSStyleSheet | null = null
  private layoutStylesheet: CSSStyleSheet | null = null
  private observer: MutationObserver | null = null
  private anchors = createAnchorPositioner()
  private navigationVisibility: IntersectionObserver | null = null
  private navigationResize: ResizeObserver | null = null
  private markedNavigation: HTMLElement | null = null
  private markedSurface: HTMLElement | null = null
  private activeLink: HTMLAnchorElement | null = null
  private frame: number | null = null
  private navigationFrame: number | null = null
  private selectingForNavigation = false
  get isSelectingForNavigation() { return this.selectingForNavigation }
  private signature = ""
  private selected: HTMLElement | null = null
  private hoverDirty = true
  private tabControls: Array<{slide: HTMLElement, link: HTMLAnchorElement, remove: HTMLButtonElement, duplicate: HTMLButtonElement}> = []
  private tabDrag: SlideTabDrag | null = null
  private dragFrame: number | null = null
  private ignoreDragClick = false
  private dropMarker: HTMLElement | null = null
  private dragPreview: HTMLElement | null = null
  private moveStatus: HTMLElement | null = null
  // Only the built-in carousel owns navigation, zoom controls and structure.
  get carousel() { return documentLayoutMode() === "slides" }
  get fullPage() { return this.editor.positioning.fullPage }
  get active() { return this.editor.positioning.bounded }

  isSurface(node: Node | null): node is HTMLElement {
    if(!(node instanceof HTMLElement)) return false
    return this.carousel ? isSlide(node) : node === this.editor.features.widget.surfaceAt(node)
  }

  private viewport() { return document.body.querySelector<HTMLElement>(":scope > div.ww-slides-viewport:not([is])") }
  private navigation() { return document.body.querySelector<HTMLElement>(":scope > nav.ww-slides-navigation:not([is])") }
  private slides() { return Array.from(this.viewport()?.children ?? []).filter(isSlide) }
  private content(slide: HTMLElement) {
    return Array.from(slide.childNodes).filter(node => node instanceof Text ? Boolean(node.data.trim())
      : node instanceof Element && slideLayoutRole(node) !== "navigation" && !node.matches("style,script,link,meta,template,br,wbr"))
  }

  /** Project only the carousel wrappers away, leaving authored nesting intact. */
  documentContent() {
    const viewport = this.viewport(), navigation = this.navigation()
    return Array.from(document.body.childNodes).flatMap(node => node === navigation ? []
      : node === viewport ? Array.from(viewport.childNodes).flatMap(child => isSlide(child)
        ? Array.from(child.childNodes).filter(item => !(item instanceof Element && item.matches("nav.ww-slide-directions:not([is])")))
        : [child]) : [node])
  }

  /** Keep a navigable carousel even when it has no authored slide content. */
  ensureContent() {
    if(!this.carousel) return null
    let updateNavigation = false
    if(!this.viewport() || !this.slides().length) {
      flattenDocumentSections(document.body)
      updateNavigation = repairLayout(document.body)
    }
    const viewport = this.viewport()!
    let nav = this.navigation()
    if(!nav) {
      nav = createLayoutPrimitive(document, "slideNavigation")
      nav.contentEditable = "false"; nav.setAttribute("aria-label", "Slides")
      viewport.after(nav)
      updateNavigation = true
    }
    const selection = document.getSelection()
    const anchor = selection?.anchorNode, focus = selection?.focusNode
    let restored: HTMLElement | null = null
    if((!anchor?.isConnected || !focus?.isConnected || anchor === document.body || focus === document.body
      || anchor === viewport || focus === viewport) && !$.isElementSelection) {
      const slide = this.current()
      if(slide && !this.content(slide).length) { $.move(slide, 0); restored = slide }
    }
    if(updateNavigation) this.updateNavigation()
    return restored
  }

  /** Enter a slide through an editable text block or the gap before its first item. */
  selectStart(slide: HTMLElement) {
    if(!this.carousel || !slide.isConnected || !isSlide(slide) || this.editor.isEditingLocked) return false
    this.ensureContent()
    const first = this.content(slide)[0]
    this.selectingForNavigation = true
    try {
      slide.focus({preventScroll: true})
      this.cancelNavigation()
      if(!first) $.move(slide, 0)
      else if(first instanceof Text || first instanceof Element && this.editor.features.manipulation.isTextBlock(first)
        && !first.closest('[contenteditable="false" i], [inert]')) $.move(first)
      else if(first instanceof Element) $.selectGap(first, "before")
      // The fragment owns scrolling. Revealing this caret separately could
      // replace its destination with a different snap point.
      this.editor.features.selection.selectDropRange($.range, {scrollIntoView: false})
    }
    finally { this.selectingForNavigation = false }
    this.editor.postSelectionPath()
    return true
  }

  cancelNavigation() {
    if(this.navigationFrame !== null) cancelAnimationFrame(this.navigationFrame)
    this.navigationFrame = null
  }

  private scheduleNavigation(slide: HTMLElement) {
    if(this.navigationFrame !== null) cancelAnimationFrame(this.navigationFrame)
    this.navigationFrame = requestAnimationFrame(() => {
      this.navigationFrame = null
      if(this.isEnabled) this.selectStart(slide)
    })
  }

  private scrollTabs(direction: number) {
    const nav = this.navigation()
    if(!nav) return
    const instant = uiMotionDisabled(nav) || window.matchMedia("(prefers-reduced-motion: reduce)").matches
    nav.scrollBy({left: direction * nav.clientWidth, behavior: instant ? "instant" : "smooth"})
  }
  current(): HTMLElement | null {
    if(!this.carousel) return this.editor.features.widget.editingSurface
    const pending = this.observer?.takeRecords() ?? []
    if(pending.some(isAuthoredMutation)) { this.currentCache = null; this.anchorsDirty = true; this.schedule() }
    const viewport = this.viewport()
    if(viewport?.clientWidth) {
      const cached = this.currentCache
      if(cached?.viewport === viewport && cached.left === viewport.scrollLeft && cached.width === viewport.clientWidth
        && cached.slide.parentElement === viewport) return cached.slide
      const center = viewport.getBoundingClientRect().left + viewport.clientWidth / 2
      let nearest: HTMLElement | null = null, distance = Infinity
      for(const slide of this.slides()) {
        const {left, right} = slide.getBoundingClientRect()
        const next = Math.max(left - center, center - right, 0)
        if(next < distance) { nearest = slide; distance = next }
      }
      this.currentCache = nearest ? {viewport, left: viewport.scrollLeft, width: viewport.clientWidth, slide: nearest} : null
      return nearest
    }
    const slides = this.slides()
    return this.containingSlide(document.getSelection()?.anchorNode ?? null) ?? this.containingSlide(document.activeElement) ?? slides.at(-1) ?? null
  }

  conversionReason() {
    if(getDocumentRoot() !== document.body) return "A custom document template owns this document's layout."
    if(document.body.querySelectorAll(":scope > .ww-slides-viewport").length > 1
      || this.viewport() && !this.slides().length
      || !this.viewport() && this.navigation()) return "The existing carousel structure is incomplete."
    return null
  }

  private updateNavigation() {
    const nav = this.navigation()
    if(!nav) return
    const slides = this.slides()
    for(const slide of slides) if(!slide.id) {
      do { slide.id = `slide-${crypto.randomUUID()}` } while(document.getElementById(slide.id) !== slide)
    }
    const hrefs = new Set(slides.map(slide => `#${encodeURIComponent(slide.id)}`))
    for(const link of Array.from(nav.children)) {
      if(link.matches('a[aria-label^="Slide "]') && !hrefs.has(link.getAttribute("href") ?? "")) link.remove()
    }
    slides.forEach((slide, i) => {
      const href = `#${encodeURIComponent(slide.id)}`
      let link = Array.from(nav.children).find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.getAttribute("href") === href)
      if(!link) { link = document.createElement("a"); link.href = href; link.textContent = String(i + 1) }
      else if(/^\d+$/.test(link.textContent ?? "")) link.textContent = String(i + 1)
      link.setAttribute("aria-label", `Slide ${i + 1}`)
      link.setAttribute("draggable", "false")
      nav.append(link)
      let directions = slide.querySelector<HTMLElement>(":scope > nav.ww-slide-directions")
      if(!directions) {
        directions = createLayoutPrimitive(document, "slideDirections")
        directions.contentEditable = "false"; directions.setAttribute("aria-label", "Slide navigation")
        slide.append(directions)
      }
      for(const [name, label, symbol, neighbor] of [["previous", "Previous slide", "‹", slides[i - 1]], ["next", "Next slide", "›", slides[i + 1]]] as const) {
        let arrow = directions.querySelector<HTMLAnchorElement>(`a.ww-slide-${name}`)
        if(!arrow) { arrow = document.createElement("a"); arrow.className = `ww-slide-${name}`; arrow.textContent = symbol; directions.append(arrow) }
        arrow.setAttribute("aria-label", label)
        arrow.setAttribute("draggable", "false")
        if(neighbor) { arrow.href = `#${encodeURIComponent(neighbor.id)}`; arrow.removeAttribute("aria-disabled") }
        else { arrow.removeAttribute("href"); arrow.setAttribute("aria-disabled", "true") }
      }
    })
  }

  private ensureStyles() {
    // Measure older flow-based decks before enabling absolute positioning.
    // This happens only when opening/converting a deck, never during remote edits.
    const geometry = this.slides().flatMap(slide => {
      const origin = slide.getBoundingClientRect()
      return this.content(slide).flatMap(item => (item instanceof HTMLElement || item instanceof SVGSVGElement)
        && !item.hasAttribute("popover") && getComputedStyle(item).position !== "absolute"
        ? [{item, slide, origin, rect: item.getBoundingClientRect()}] : [])
    })
    if(!Array.from(document.head.querySelectorAll("style")).some(style => style.textContent === slidesStyles)) {
      const style = document.createElement("style"); style.textContent = slidesStyles; document.head.append(style)
    }
    for(const {item, slide, origin, rect} of geometry) {
      if(item.parentElement !== slide) continue
      Object.assign(item.style, {position: "absolute", left: `${rect.left - origin.left + slide.scrollLeft}px`, top: `${rect.top - origin.top + slide.scrollTop}px`, right: "auto", bottom: "auto"})
      if(rect.width > 0 && !item.matches("p:not([is])")) item.style.width = `${rect.width}px`
    }
  }

  convert(mode: "slides" | "document", captureUndo = true) {
    if(this.editor.isEditingLocked || !this.editor.allows("edit", document.body)
      || mode === "slides" && (documentLayoutMode() !== "document" || this.conversionReason()) || mode === "document" && !this.carousel) return false
    const end = captureUndo ? this.editor.doc.beginUndoGroup() : () => {}
    try {
      if(mode === "slides") {
        const empty = this.editor.features.canvas.emptyParagraph()
        const bodyRect = document.body.getBoundingClientRect()
        const geometry = !this.viewport() && !empty ? Array.from(document.body.children)
          .filter((item): item is HTMLElement | SVGSVGElement => (item instanceof HTMLElement || item instanceof SVGSVGElement) && !item.matches("style,script,link,meta,template,[popover]"))
          .map(item => ({item, rect: item.getBoundingClientRect()})) : []
        this.ensureStyles()
        if(!this.viewport()) {
          const content = Array.from(document.body.childNodes).filter(node => !(node instanceof Element && node.matches("style,script,link,meta,template")))
          const viewport = createLayoutPrimitive(document, "viewport"), nav = createLayoutPrimitive(document, "slideNavigation")
          nav.setAttribute("aria-label", "Slides"); nav.contentEditable = "false"
          document.body.insertBefore(viewport, content[0] ?? null)
          const slide = createLayoutPrimitive(document, "slide")
          viewport.append(slide)
          for(const node of content) if(node.parentNode === document.body) {
            // Discard only the unadorned initial paragraph, preserving authored attributes.
            const placeholder = node === empty && [empty, ...empty.children].every(element =>
              Array.from(element.attributes).every(attribute => attribute.name === "style" && !(element as HTMLElement).style.length
                || attribute.name === "class" && Array.from(element.classList).every(name => name.startsWith("◆"))))
            if(placeholder) node.remove()
            else slide.append(node)
          }
          viewport.after(nav)
        }
        for(const container of [this.viewport(), this.navigation()]) if(container) clearInlinePlacement(container)
        document.body.classList.add(slidesClass)
        for(const {item, rect} of geometry) {
          if(!isSlide(item.parentNode)) continue
          Object.assign(item.style, {position: "absolute", left: `${rect.left - bodyRect.left}px`, top: `${rect.top - bodyRect.top + 20}px`, right: "auto", bottom: "auto"})
          if(rect.width > 0 && !item.matches("p:not([is])")) item.style.width = `${rect.width}px`
        }
        this.ensureContent()
        this.updateNavigation()
      }
      else {
        document.body.classList.remove(slidesClass)
        if(!document.body.classList.length) document.body.removeAttribute("class")
        this.navigation()?.remove()
        for(const slide of this.slides()) {
          for(const directions of slide.querySelectorAll(":scope > nav.ww-slide-directions:not([is])")) directions.remove()
          for(const item of this.content(slide)) if(item instanceof Element && !item.hasAttribute("popover")) clearInlinePlacement(item)
          slide.replaceWith(...slide.childNodes)
        }
        const viewport = this.viewport()
        if(viewport) viewport.replaceWith(...viewport.childNodes)
        const paragraph = resetEmptyLayoutContent()
        if(paragraph) {
          $.move(paragraph)
          this.editor.features.selection.selectDropRange($.range, {scrollIntoView: false})
        }
      }
    }
    finally { end() }
    if(this.carousel) { const slide = this.slides()[0]; if(slide) this.selectStart(slide) }
    this.refresh()
    this.editor.postSelectionPath()
    return true
  }

  containingSlide(node: Node | null): HTMLElement | null {
    if(!this.carousel) return this.editor.features.widget.surfaceAt(node)
    while(node && node !== document.body) { if(isSlide(node)) return node; node = node.parentNode }
    return null
  }

  allowsSelection(range?: Range | null) { return this.editor.positioning.allowsSelection(range) }

  private canDuplicate(slide: HTMLElement, viewport: HTMLElement) {
    return this.editor.allows("duplicate", viewport) && this.editor.allows("duplicate", slide)
      && (!this.editor.options.reader || Array.from(slide.querySelectorAll("*")).every(child => this.editor.allows("duplicate", child)))
  }

  private edit(operation: "add" | "remove" | "duplicate" | "move", current = this.current(), next: HTMLElement | null = null) {
    const viewport = this.viewport(), nav = this.navigation(), slides = this.slides(), visible = this.current(), index = slides.indexOf(current!)
    if(!this.carousel || this.editor.isEditingLocked || !viewport || !nav || current && index < 0 || operation !== "add" && !current
      || operation === "move" && (next === current || next && !slides.includes(next) || next === (slides[index + 1] ?? null))) return false
    const permission = operation === "add" ? "insert" : operation === "remove" ? "delete" : operation === "move" ? "move" : "duplicate"
    if(operation === "duplicate" ? !this.canDuplicate(current!, viewport) : !this.editor.allows(permission, current ?? viewport)) return false
    let selected = current
    const end = this.editor.doc.beginUndoGroup()
    try {
      if(operation === "add") {
        selected = createLayoutPrimitive(document, "slide")
        if(current) current.after(selected)
        else viewport.append(selected)
      }
      else if(operation === "remove") {
        for(const link of Array.from(nav.children)) if(link.getAttribute("href") === `#${encodeURIComponent(current!.id)}`) link.remove()
        current!.remove(); selected = visible !== current && visible?.isConnected ? visible : slides[index + 1] ?? slides[index - 1] ?? null
      }
      else if(operation === "duplicate") {
        selected = cloneInert(current!, true)
        const isWidget = this.editor.features.widget.isWidget
        clearEditorArtifacts(selected, [], isWidget)
        remapPastedAuthoredIds(selected, document, undefined, isWidget, {allAuthoredIds: true, rootIdPrefix: "slide"})
        current!.after(selected)
      }
      else {
        const reference = next ?? slides.at(-1)?.nextSibling ?? null
        const parent = viewport as HTMLElement & {moveBefore?: (node: Node, child: Node | null) => void}
        if(typeof parent.moveBefore === "function") parent.moveBefore(current!, reference)
        else parent.insertBefore(current!, reference)
      }
      this.ensureContent()
      this.updateNavigation()
    }
    finally { end() }
    selected = selected?.isConnected ? selected : this.slides()[0]
    if(selected) {
      this.selectStart(selected)
      selected.scrollIntoView?.({block: "nearest", inline: "start", behavior: "instant"})
    }
    this.refresh()
    if(selected && (operation === "move" || operation === "duplicate")) {
      this.tabControls.find(control => control.slide === selected)?.link.scrollIntoView?.({block: "nearest", inline: "nearest", behavior: "instant"})
    }
    if(selected && operation === "move" && this.moveStatus) {
      this.moveStatus.textContent = t("Slide moved to position {number}", {number: this.slides().indexOf(selected) + 1})
    }
    this.editor.postSelectionPath()
    return true
  }

  private moveSlide(direction: "earlier" | "later", current = this.current()) {
    const slides = this.slides(), index = slides.indexOf(current!)
    if(index < 0 || (direction === "earlier" ? index === 0 : index === slides.length - 1)) return false
    return this.edit("move", current, slides[index + (direction === "earlier" ? -1 : 2)] ?? null)
  }

  actions = {
    navigateSlides: ({operation}: {type: "navigateSlides", operation: "zoom-in" | "zoom-out" | "actual-size" | "fit-content"}) => {
      if(!this.carousel) return
      this.fitting = operation === "fit-content"
      if(this.fitting) this.fit()
      else this.applyZoom(operation === "actual-size" ? 1 : this.zoom * (operation === "zoom-in" ? 1.2 : 1 / 1.2))
    },
    startSlides: ({}: {type: "startSlides"}) => Boolean(this.editor.features.canvas.emptyParagraph()) && this.convert("slides"),
    addSlide: ({}: {type: "addSlide"}) => this.edit("add"),
    removeSlide: ({}: {type: "removeSlide"}) => this.edit("remove"),
    duplicateSlide: ({}: {type: "duplicateSlide"}) => this.edit("duplicate"),
    moveSlide: ({direction}: {type: "moveSlide", direction: "earlier" | "later"}) => ["earlier", "later"].includes(direction) && this.moveSlide(direction),
  }

  private navigationEvent(event: Event) {
    const origin = event.composedPath()[0]
    const directions = origin instanceof Element ? origin.closest("nav.ww-slide-directions") : null
    return this.carousel && origin instanceof Element && Boolean(this.navigation()?.contains(origin) || directions && isSlide(directions.parentNode))
  }

  private slideForTab(link: HTMLAnchorElement) {
    const href = link.getAttribute("href")
    return this.slides().find(slide => slide.id && href === `#${encodeURIComponent(slide.id)}`) ?? null
  }

  private tabFromEvent(event: Event) {
    const origin = event.composedPath()[0]
    const link = origin instanceof Element ? origin.closest("a") : null
    return link instanceof HTMLAnchorElement && link.parentElement === this.navigation() ? link : null
  }

  private startTabDrag(event: PointerEvent) {
    const link = this.tabFromEvent(event)
    if(!link || this.tabDrag || !event.isPrimary || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || this.editor.isEditingLocked || this.slides().length < 2) return
    const slide = this.slideForTab(link)
    if(!slide || !this.editor.allows("move", slide)) return
    const point = {x: event.clientX, y: event.clientY}
    const {left, top} = link.getBoundingClientRect()
    const grabOffset = {x: point.x - left, y: point.y - top}
    this.tabDrag = {slide, link, nav: link.parentElement!, pointerId: event.pointerId, startX: point.x, grabOffset, point, moving: false}
  }

  private endTabDrag = () => {
    const drag = this.tabDrag
    this.tabDrag = null
    if(this.dragFrame !== null) cancelAnimationFrame(this.dragFrame)
    this.dragFrame = null
    if(this.dropMarker) this.dropMarker.hidden = true
    this.dragPreview?.remove()
    this.dragPreview = null
    if(drag) {
      clearPresentationState(drag.link, "slide-tab-dragging")
      if(drag.link.hasPointerCapture?.(drag.pointerId)) drag.link.releasePointerCapture(drag.pointerId)
    }
  }

  private canContinueTabDrag({slide, link, nav}: SlideTabDrag) {
    return this.carousel && !this.editor.isEditingLocked && nav === this.navigation() && link.parentElement === nav
      && this.slideForTab(link) === slide && this.editor.allows("move", slide)
  }

  private tabDropBounds({nav, point}: SlideTabDrag) {
    const bounds = nav.getBoundingClientRect()
    // Leave room to grab near the corners and scroll just beyond either edge.
    return point.y >= bounds.top - 8 && point.y <= bounds.bottom + 8
      && point.x >= bounds.left - 16 && point.x <= bounds.right + 16 ? bounds : null
  }

  private tabDrop(drag: SlideTabDrag, bounds: DOMRect) {
    const slides = this.slides(), {slide, nav, point} = drag
    const hrefs = new Map(slides.map(peer => [`#${encodeURIComponent(peer.id)}`, peer]))
    const tabs = Array.from(nav.querySelectorAll<HTMLAnchorElement>(":scope > a"), link => ({link, slide: hrefs.get(link.getAttribute("href") ?? "")}))
      .filter(tab => tab.slide)
    // Collaboration can change the slides before the numbered links catch up.
    if(tabs.length !== slides.length || tabs.some((tab, index) => tab.slide !== slides[index])) return null
    const peers = slides.filter(peer => peer !== slide)
    if(!peers.length) return null
    const rects = tabs.filter(tab => tab.slide !== slide).map(tab => tab.link.getBoundingClientRect())
    const rtl = getComputedStyle(nav).direction === "rtl"
    const index = rects.findIndex(rect => rtl ? point.x > rect.left + rect.width / 2 : point.x < rect.left + rect.width / 2)
    const next = peers[index] ?? null
    if(next === (slides[slides.indexOf(slide) + 1] ?? null)) return null
    const atEnd = index < 0
    const edge = atEnd ? rects.at(-1)! : rects[index]
    const x = rtl === atEnd ? edge.left - 2 : edge.right + 2
    return {next, x: Math.max(bounds.left + 2, Math.min(bounds.right - 2, x)), top: edge.top, height: edge.height}
  }

  private previewTabDrop = () => {
    this.dragFrame = null
    const drag = this.tabDrag, marker = this.dropMarker, preview = this.dragPreview
    if(!drag?.moving || !marker || !preview) return
    if(!this.canContinueTabDrag(drag)) { this.endTabDrag(); return }
    const {nav, point, grabOffset} = drag
    preview.style.translate = `${point.x - grabOffset.x}px ${point.y - grabOffset.y}px`
    preview.hidden = false
    const bounds = this.tabDropBounds(drag)
    if(!bounds) { marker.hidden = true; return }
    const left = nav.scrollLeft
    const scroll = edgePanDelta(point.x, bounds.left, bounds.right)
    if(scroll && nav.scrollWidth > nav.clientWidth) nav.scrollBy({left: scroll, behavior: "instant"})
    const drop = this.tabDrop(drag, bounds)
    marker.hidden = !drop
    if(drop) Object.assign(marker.style, {left: `${drop.x}px`, top: `${drop.top}px`, height: `${drop.height}px`})
    if(nav.scrollLeft !== left) this.dragFrame = requestAnimationFrame(this.previewTabDrop)
  }

  private moveTabPointer(event: PointerEvent) {
    const drag = this.tabDrag, controls = this.controls
    if(!drag || !controls || drag.pointerId !== event.pointerId) return
    if(!this.canContinueTabDrag(drag)) { this.endTabDrag(); return }
    drag.point = {x: event.clientX, y: event.clientY}
    if(!drag.moving) {
      if(Math.abs(drag.point.x - drag.startX) < 5) return
      drag.moving = true
      this.ignoreDragClick = true
      if(event.isTrusted) drag.link.setPointerCapture?.(event.pointerId)
      const preview = document.createElement("span")
      preview.setAttribute("part", "slide-drag-preview")
      preview.setAttribute("aria-hidden", "true")
      preview.hidden = true
      const {width, height} = drag.link.getBoundingClientRect()
      const {backgroundColor, border, borderRadius, color, font} = getComputedStyle(drag.link)
      preview.textContent = drag.link.textContent
      Object.assign(preview.style, {width: `${width}px`, height: `${height}px`, backgroundColor, border, borderRadius, color, font})
      controls.append(preview)
      this.dragPreview = preview
      setPresentationState(drag.link, "slide-tab-dragging")
    }
    event.preventDefault()
    event.stopImmediatePropagation()
    if(this.dragFrame === null) this.dragFrame = requestAnimationFrame(this.previewTabDrop)
  }

  private dropTabPointer(event: PointerEvent) {
    const drag = this.tabDrag
    if(!drag || drag.pointerId !== event.pointerId) return
    this.endTabDrag()
    if(!drag.moving) return
    event.stopImmediatePropagation()
    if(!this.canContinueTabDrag(drag)) return
    drag.point = {x: event.clientX, y: event.clientY}
    const bounds = this.tabDropBounds(drag), drop = bounds && this.tabDrop(drag, bounds)
    if(drop) this.edit("move", drag.slide, drop.next)
  }

  private cancelTabPointer = (event: PointerEvent) => {
    if(this.tabDrag?.pointerId === event.pointerId) this.endTabDrag()
  }

  private boundaryInput(event: Event) {
    if(!this.active || this.navigationEvent(event) || isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event)) return
    if(!this.allowsSelection()) { event.preventDefault(); event.stopImmediatePropagation() }
  }
  private controlEvent(event: Event) {
    const origin = event.composedPath()[0]
    return this.navigationEvent(event) || origin instanceof Node && Boolean(this.controls?.contains(origin))
  }
  private preventControlDrag(event: DragEvent) {
    if(!this.controlEvent(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if(event.dataTransfer) event.dataTransfer.dropEffect = "none"
  }

  private endPinch(event?: TouchEvent) {
    this.pinch.end(event)
    if(!this.pinch.active) this.pinchAnchor = null
  }

  private readonly resetPinch = () => this.endPinch()

  captureListeners: DocumentListenerMap = {
    wheel: event => {
      if(!this.carousel || !event.ctrlKey && !event.metaKey || isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event)) return
      event.preventDefault(); event.stopImmediatePropagation()
      this.fitting = false
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1
      this.applyZoom(this.zoom * Math.exp(-event.deltaY * unit * .002))
    },
    touchstart: event => {
      if(!this.carousel) return
      const origin = event.composedPath()[0], viewport = this.viewport()
      const onSlide = origin instanceof Node && viewport?.contains(origin) && !this.navigationEvent(event)
        && !isFormControlInteraction(event) && !isWidgetShadowInteraction(event, this.editor.schema)
      const point = this.pinch.start(event, Boolean(onSlide), this.zoom)
      if(!point) return
      const slide = this.current()
      if(!slide) { this.endPinch(); return }
      this.pinchAnchor = {slide, world: this.clientPoint(slide, point.x, point.y)}
      this.fitting = false
      this.cancelNavigation()
      this.editor.features.selection.cancelTouchDrag()
    },
    touchmove: event => {
      if(!this.carousel || !this.pinch.active) return
      const viewport = this.viewport(), anchor = this.pinchAnchor
      if(!viewport || !anchor || anchor.slide.parentElement !== viewport || !isSlide(anchor.slide)) { this.endPinch(); return }
      const sample = this.pinch.move(event)
      if(sample) this.applyZoom(sample.zoom, {...anchor, viewport, point: sample.point})
    },
    touchend: event => this.endPinch(event),
    touchcancel: event => this.endPinch(event),
    scroll: () => this.schedule(),
    pointerover: event => { if(this.controlEvent(event)) { this.hoverDirty = true; this.schedule() } },
    pointerout: event => { if(this.controlEvent(event)) { this.hoverDirty = true; this.schedule() } },
    dragstart: event => this.preventControlDrag(event),
    dragover: event => this.preventControlDrag(event),
    drop: event => this.preventControlDrag(event),
    scrollend: event => {
      if(event.target !== this.viewport() || !this.carousel || this.pinch.active) return
      const slide = this.current()
      if(slide && !this.editor.features.selection.isBoxSelectingOn(slide)
        && $.selectedElement !== slide && this.containingSlide(document.getSelection()?.anchorNode ?? null) !== slide) this.selectStart(slide)
    },
    // Preserve native link activation; only caret placement belongs to the editor.
    // The same fragment links and CSS work with the editor completely absent.
    pointerdown: event => {
      if(event.isPrimary) this.ignoreDragClick = false
      if(this.navigationEvent(event)) { event.stopImmediatePropagation(); this.startTabDrag(event) }
    },
    pointermove: event => this.moveTabPointer(event),
    pointerup: event => this.dropTabPointer(event),
    pointercancel: this.cancelTabPointer,
    lostpointercapture: this.cancelTabPointer,
    contextmenu: this.endTabDrag,
    click: event => {
      if(this.ignoreDragClick && event.detail > 0) {
        this.ignoreDragClick = false; event.preventDefault(); event.stopImmediatePropagation(); return
      }
      if(!this.navigationEvent(event)) return
      event.stopImmediatePropagation()
      const link = (event.composedPath()[0] as Element).closest("a")
      const href = link?.getAttribute("href")
      // srcdoc inherits the parent's base URL. Keep fragment activation in
      // this iframe; the browser still performs the anchor navigation.
      if(document.URL.startsWith("about:srcdoc") && href?.startsWith("#")) {
        event.preventDefault()
        window.location.assign(`about:srcdoc${href}`)
      }
      if(href?.startsWith("#")) {
        try {
          const slide = document.getElementById(decodeURIComponent(href.slice(1)))
          if(isSlide(slide)) this.scheduleNavigation(slide)
        }
        catch { /* An externally authored malformed fragment has no slide target. */ }
      }
    },
    keydown: event => {
      if(event.key === "Escape" && this.tabDrag) {
        event.preventDefault(); event.stopImmediatePropagation(); this.endTabDrag(); return
      }
      if(this.navigationEvent(event)) {
        event.stopImmediatePropagation()
        const link = this.tabFromEvent(event)
        if(link && event.altKey && !event.ctrlKey && !event.metaKey && ["ArrowLeft", "ArrowRight"].includes(event.key)) {
          const slide = this.slideForTab(link), rtl = getComputedStyle(link.parentElement!).direction === "rtl"
          const direction = (event.key === "ArrowLeft") !== rtl ? "earlier" : "later"
          event.preventDefault()
          if(slide && this.moveSlide(direction, slide)) link.focus({preventScroll: true})
        }
      }
      else if(["Enter", "Backspace", "Delete"].includes(event.key)) this.boundaryInput(event)
    },
    beforeinput: event => {
      this.boundaryInput(event)
      if(!this.active || event.defaultPrevented || this.navigationEvent(event) || isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.editor.schema) || isFormControlInteraction(event)) return
      if(event.inputType.startsWith("delete")) {
        event.preventDefault(); event.stopImmediatePropagation()
        this.editor.features.manipulation.deleteInput(event)
      }
    },
    paste: event => this.boundaryInput(event),
    cut: event => this.boundaryInput(event),
  }
  private hoveredSurface: HTMLElement | null = null
  private hoverSurface(target: EventTarget | null) {
    const surface = target instanceof Node ? this.editor.features.widget.surfaceAt(target) : null
    if(surface === this.hoveredSurface) return
    this.hoveredSurface = surface
    this.schedule()
  }

  passiveListeners: DocumentListenerMap = {
    pointerover: event => this.hoverSurface(event.target),
    pointerout: event => this.hoverSurface(event.relatedTarget),
    selectionchange: () => this.schedule(),
    // Native text selection also focuses the slide. Only navigation may reset
    // its caret; doing so on focus collapses every subsequent text selection.
    focusin: event => { if(this.controlEvent(event)) this.hoverDirty = true; this.schedule() },
    focusout: event => { if(this.controlEvent(event)) this.hoverDirty = true; this.schedule() },
  }
  private schedule = () => {
    if(this.isEnabled && this.frame === null) this.frame = requestAnimationFrame(() => { this.frame = null; this.refresh() })
  }
  private refresh() {
    if(!this.controls) return
    // Widget navigation can change the active surface without a DOM edit.
    const surface = this.editor.features.widget.editingSurface
    if(surface !== this.markedSurface) {
      if(this.markedSurface) clearPresentationState(this.markedSurface, "editing-surface", "empty-surface-selected")
      this.markedSurface = surface
      if(surface) {
        if(hasPresentationState(surface, "empty-selected")) setPresentationStates(surface, "editing-surface", "empty-surface-selected")
        else setPresentationState(surface, "editing-surface")
      }
    }
    // Also cover layout/class changes, which the document content observer does not watch.
    this.ensureContent()
    if(this.tabDrag && !this.canContinueTabDrag(this.tabDrag)) this.endTabDrag()
    if(this.carousel !== this.viewing) {
      this.viewing = this.carousel
      if(this.carousel) { this.fitting = true; this.fit() }
      else { this.endPinch(); this.removeZoomStyle?.(); this.removeZoomStyle = null; this.viewZoom = 1 }
    }
    if(this.zoomControls) this.zoomControls.hidden = !this.carousel
    const nav = this.carousel ? this.navigation() : null
    if(nav !== this.markedNavigation) {
      if(this.markedNavigation) clearPresentationState(this.markedNavigation, "slide-navigation-editing")
      this.navigationVisibility?.disconnect(); this.navigationVisibility = null
      this.navigationResize?.disconnect(); this.navigationResize = null
      this.markedNavigation = nav
      if(nav) {
        setPresentationState(nav, "slide-navigation-editing")
        if(typeof ResizeObserver !== "undefined") { this.navigationResize = new ResizeObserver(this.schedule); this.navigationResize.observe(nav) }
        if(typeof IntersectionObserver !== "undefined") this.navigationVisibility = new IntersectionObserver(entries => {
          for(const entry of entries) {
            const control = this.tabControls.find(({link}) => link === entry.target), viewport = this.viewport()
            if(control && viewport) {
              control.remove.hidden = entry.intersectionRatio < 1 || !this.editor.allows("delete", control.slide)
              control.duplicate.hidden = entry.intersectionRatio < 1 || !this.canDuplicate(control.slide, viewport)
            }
          }
        }, {root: nav, threshold: 1})
      }
    }
    this.controls.hidden = !nav
    const selected = nav ? this.current() : null, slides = this.slides()
    this.editor.positioning.updateEmptyHint(this.editor.features.widget.surfaceAt(this.hoveredSurface) ?? surface
      ?? this.editor.features.widget.surfaceOf(this.editor.features.selection.captureSelectedElement))
    const links = new Map(Array.from(nav?.querySelectorAll<HTMLAnchorElement>(":scope > a") ?? [], link => [link.getAttribute("href"), link]))
    const targets = nav ? slides.flatMap(slide => {
      const link = links.get(`#${encodeURIComponent(slide.id)}`)
      return link ? [{slide, link}] : []
    }) : []
    const activeLink = targets.find(target => target.slide === selected)?.link ?? null
    if(this.activeLink !== activeLink) {
      if(this.activeLink) clearPresentationState(this.activeLink, "slide-current")
      this.activeLink = activeLink
      setPresentationState(activeLink, "slide-current")
    }
    const viewport = this.viewport()
    const canInsert = this.editor.allows("insert", viewport ?? document.body)
    const permissions = targets.map(({slide}) => ({
      remove: this.editor.allows("delete", slide),
      duplicate: Boolean(viewport && this.canDuplicate(slide, viewport)),
      move: !this.editor.isEditingLocked && slides.length > 1 && this.editor.allows("move", slide),
    }))
    const signature = JSON.stringify([this.carousel, this.editor.isEditingLocked, slides.length, canInsert, permissions])
    const previousSelected = this.selected
    this.selected = selected
    const rebuildControls = signature !== this.signature || targets.length !== this.tabControls.length
      || targets.some((target, i) => target.slide !== this.tabControls[i].slide || target.link !== this.tabControls[i].link)
    if(rebuildControls) {
      this.signature = signature
      this.navigationVisibility?.disconnect()
      for(const button of this.controls.querySelectorAll("button")) button.remove()
      for(const {link} of this.tabControls) if(!targets.some(target => target.link === link)) clearPresentationState(link, "slide-reorderable")
      const button = (name: string, label: string, text: string, run: () => void, values = {}) => {
        const button = document.createElement("button")
        button.type = "button"; button.name = name; button.textContent = text; button.setAttribute("draggable", "false")
        localizeControl(button, () => {
          button.title = t(label, values)
          button.setAttribute("aria-label", button.title)
        })
        button.disabled = this.editor.isEditingLocked
        button.addEventListener("pointerdown", event => event.preventDefault())
        button.addEventListener("click", run)
        this.controls!.append(button)
        return button
      }
      button("scroll-back", "Scroll slide tabs backward", "‹", () => this.scrollTabs(-1))
      button("scroll-forward", "Scroll slide tabs forward", "›", () => this.scrollTabs(1))
      button("add", "Add slide", "+", () => this.actions.addSlide({type: "addSlide"})).hidden = !canInsert
      this.tabControls = targets.map(({slide, link}, i) => {
        const values = {number: slides.indexOf(slide) + 1}
        const remove = button("remove", "Remove slide {number}", "×", () => this.edit("remove", slide), values)
        const duplicate = button("duplicate", "Duplicate slide {number}", "", () => this.edit("duplicate", slide), values)
        duplicate.innerHTML = copyIcon
        duplicate.firstElementChild?.setAttribute("aria-hidden", "true")
        remove.hidden = !permissions[i].remove
        duplicate.hidden = !permissions[i].duplicate
        setPresentationState(link, "slide-reorderable", permissions[i].move)
        return {slide, link, remove, duplicate}
      })
    }
    const back = this.controls.querySelector<HTMLButtonElement>('[name="scroll-back"]')
    const forward = this.controls.querySelector<HTMLButtonElement>('[name="scroll-forward"]')
    const overflowing = Boolean(nav && nav.scrollWidth > nav.clientWidth + 1)
    if(back && forward) {
      back.hidden = forward.hidden = !overflowing
      back.disabled = !nav || nav.scrollLeft <= 0
      forward.disabled = !nav || nav.scrollLeft >= nav.scrollWidth - nav.clientWidth - 1
    }
    if(nav && (rebuildControls || this.anchorsDirty || back?.dataset.overflow !== String(overflowing))) {
      if(back) back.dataset.overflow = String(overflowing)
      const add = this.controls.querySelector<HTMLElement>('[name="add"]')!
      if(back && forward) {
        this.anchors.bind(back, nav, "left:calc(anchor(right) + 8px);top:anchor(center);translate:0 -50%;position-visibility:anchors-visible;")
        this.anchors.bind(forward, nav, "left:calc(anchor(right) + 40px);top:anchor(center);translate:0 -50%;position-visibility:anchors-visible;")
      }
      this.anchors.bind(add, nav, `left:calc(anchor(right) + ${overflowing ? 72 : 8}px);top:anchor(center);translate:0 -50%;position-visibility:anchors-visible;`)
      for(const {link, remove, duplicate} of this.tabControls) {
        this.anchors.bind(remove, link, "left:calc(anchor(right) - 4px);top:calc(anchor(top) + 4px);translate:-50% -50%;position-visibility:anchors-visible;")
        this.anchors.bind(duplicate, link, "left:calc(anchor(right) - 4px);top:calc(anchor(bottom) - 4px);translate:-50% -50%;position-visibility:anchors-visible;")
        this.navigationVisibility?.observe(link)
      }
    }
    if(rebuildControls || this.hoverDirty || previousSelected !== selected) for(const {slide, link, remove, duplicate} of this.tabControls) {
      if(rebuildControls || this.hoverDirty || slide === selected || slide === previousSelected) {
        const shown = slide === selected || [link, remove, duplicate].some(control => control.matches(":hover, :focus-visible"))
        remove.classList.toggle("shown", shown)
        duplicate.classList.toggle("shown", shown)
      }
    }
    this.hoverDirty = false
    if(this.anchorsDirty) { this.anchors.refresh(); this.anchorsDirty = false }

  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    if(this.carousel) { this.ensureStyles(); this.updateNavigation() }
    // Measure older flow decks above before applying the bundled layout.
    // Its portable <style> element is blocked by the strict editing CSP.
    // Keep editor rules (including local zoom) later in the cascade.
    this.layoutStylesheet = createStylesheet(slidesStyles + slideFragmentStyles + `
      @media screen { body.ww-slides > .ww-slides-viewport { overscroll-behavior-x: contain; } }
    `)
    document.adoptedStyleSheets = [this.layoutStylesheet, ...document.adoptedStyleSheets]
    this.controls = document.createElement("div"); this.controls.setAttribute("part", "slide-navigation-actions"); this.controls.contentEditable = "false"
    this.controls.setAttribute("role", "toolbar")
    const controls = this.controls
    localizeControl(controls, () => controls.setAttribute("aria-label", t("Slide actions")))
    this.dropMarker = document.createElement("div")
    this.dropMarker.setAttribute("part", "slide-drop-marker")
    this.dropMarker.setAttribute("aria-hidden", "true")
    this.dropMarker.hidden = true
    this.moveStatus = document.createElement("span")
    this.moveStatus.setAttribute("part", "slide-move-status")
    this.moveStatus.setAttribute("role", "status")
    controls.append(this.dropMarker, this.moveStatus)
    this.editor.addAppendix(this.controls)
    this.zoomControls = document.createElement("div")
    this.zoomControls.className = "◆canvas-controls ◆canvas-toolbar"
    this.zoomControls.setAttribute("part", "slide-zoom-controls")
    this.zoomControls.contentEditable = "false"
    this.zoomControls.setAttribute("role", "toolbar")
    const zoomControls = this.zoomControls
    localizeControl(zoomControls, () => zoomControls.setAttribute("aria-label", t("Slide zoom")))
    const zoomButton = (operation: CanvasNavigation, label: string, icon = "") => {
      const button = document.createElement("button")
      button.type = "button"; button.name = operation; button.innerHTML = icon
      localizeControl(button, () => {
        button.title = t(label)
        button.setAttribute("aria-label", button.title)
      })
      button.addEventListener("pointerdown", event => event.preventDefault())
      button.addEventListener("click", () => this.actions.navigateSlides({type: "navigateSlides", operation}))
      return button
    }
    this.zoomControls.append(
      zoomButton("zoom-out", "Zoom out", canvasIcons.zoomOut), document.createElement("output"), zoomButton("zoom-in", "Zoom in", canvasIcons.zoomIn),
      groupCanvasZoomPresets(zoomButton("actual-size", "Reset zoom to 100%"), zoomButton("fit-content", "Fit slide"), t, localizeControl),
    )
    this.editor.addAppendix(this.zoomControls)
    this.stylesheet = createStylesheet(canvasControlsStyles + `
      @media screen {
        [part~=empty-surface-hint] {
          position:fixed;inset:0;display:grid;place-items:center;pointer-events:none;user-select:none;
          box-sizing:border-box;padding:12px;overflow:hidden;text-align:center;text-wrap:balance;
          color:var(--sl-color-neutral-500,#808080);font:1rem/1.5 system-ui;z-index:1;
        }
        [part~=empty-surface-hint] span {max-inline-size:46ch}
      }
      @media print { [part~=empty-surface-hint] {display:none} }
      [part=slide-zoom-controls] { flex-wrap: nowrap; overflow-x: auto; }
      @media screen and (max-width: 600px) { [part=slide-zoom-controls] { top: 52px; } }
      [part=slide-navigation-actions] {position:fixed;inset:0;z-index:2;pointer-events:none}
      [part=slide-navigation-actions]:has(> [part=slide-drag-preview]) {z-index:1001}
      [part=slide-navigation-actions][hidden] {display:none}
      [part=slide-navigation-actions] button {position:fixed;pointer-events:auto;box-sizing:border-box;display:flex;align-items:center;justify-content:center;width:28px;height:28px;margin:0;padding:0;border:0;border-radius:6px;background:#f1f5f9;color:#334155;font:20px/1 system-ui;cursor:pointer;user-select:none;-webkit-user-drag:none}
      [part=slide-navigation-actions] button[name=add] {font-size:0}
      [part=slide-navigation-actions] button[name=add]::before,
      [part=slide-navigation-actions] button[name=add]::after {content:"";position:absolute;left:50%;top:50%;width:12px;height:2px;background:currentColor;transform:translate(-50%,-50%)}
      [part=slide-navigation-actions] button[name=add]::after {width:2px;height:12px}
      [part=slide-navigation-actions] button:is([name=remove],[name=duplicate]) {width:16px;height:16px;font:12px/1 system-ui;visibility:hidden;pointer-events:none}
      [part=slide-navigation-actions] button:is([name=remove],[name=duplicate]).shown {visibility:visible;pointer-events:auto}
      [part=slide-navigation-actions] button[name=duplicate] svg {width:11px;height:11px}
      [part=slide-navigation-actions] button[hidden] {display:none}
      [part=slide-navigation-actions] button:not(:disabled):hover {background:#dbeafe}
      [part=slide-navigation-actions] button:not(:disabled):active {background:#dbeafe}
      [part=slide-navigation-actions] button:focus-visible {outline:2px solid currentColor;outline-offset:2px}
      [part=slide-navigation-actions] button:disabled {opacity:.4;cursor:not-allowed}
      [part=slide-drop-marker] {position:fixed;z-index:1;box-sizing:content-box;width:3px;padding-block:4px;border-radius:2px;background:#2563eb;translate:-50% -4px}
      [part=slide-drag-preview] {position:fixed;inset:0 auto auto 0;z-index:2;box-sizing:border-box;pointer-events:none;box-shadow:0 2px 6px #0f172a40}
      [part=slide-drag-preview]:not([hidden]) {display:grid;place-items:center}
      @media (forced-colors: active) {[part=slide-drop-marker] {background:Highlight}}
      [part=slide-move-status] {position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
      @media print {[part=slide-navigation-actions] {display:none}}
    `)
    this.editor.appendix.adoptedStyleSheets = [...this.editor.appendix.adoptedStyleSheets, this.stylesheet]
    window.addEventListener("resize", this.fit)
    window.addEventListener("blur", this.resetPinch)
    window.addEventListener("blur", this.endTabDrag)
    this.observer = new MutationObserver(records => { if(records.some(isAuthoredMutation)) { this.currentCache = null; this.anchorsDirty = true }; this.schedule() }); this.observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeOldValue: true})
    this.refresh()
  }
  disable() {
    this.currentCache = null
    this.anchorsDirty = true
    this.hoverDirty = true
    super.disable(); this.observer?.disconnect(); this.observer = null
    if(this.layoutStylesheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== this.layoutStylesheet)
    this.layoutStylesheet = null
    this.navigationVisibility?.disconnect(); this.navigationVisibility = null
    this.navigationResize?.disconnect(); this.navigationResize = null
    this.anchors.destroy()
    this.hoveredSurface = null
    this.editor.positioning.clearHint()
    window.removeEventListener("resize", this.fit)
    window.removeEventListener("blur", this.resetPinch)
    window.removeEventListener("blur", this.endTabDrag)
    this.endPinch()
    this.endTabDrag()
    this.ignoreDragClick = false
    this.dropMarker = this.moveStatus = null
    this.removeZoomStyle?.(); this.removeZoomStyle = null
    this.zoomControls?.remove(); this.zoomControls = null
    this.viewing = false; this.viewZoom = 1
    if(this.markedNavigation) clearPresentationState(this.markedNavigation, "slide-navigation-editing")
    if(this.markedSurface) clearPresentationState(this.markedSurface, "editing-surface", "empty-surface-selected")
    this.markedSurface = null
    if(this.activeLink) clearPresentationState(this.activeLink, "slide-current")
    this.activeLink = null
    this.markedNavigation = null
    if(this.frame !== null) cancelAnimationFrame(this.frame)
    this.cancelNavigation()
    this.frame = null; this.controls?.remove(); this.controls = null
    if(this.stylesheet && document.body.shadowRoot) document.body.shadowRoot.adoptedStyleSheets = document.body.shadowRoot.adoptedStyleSheets.filter(sheet => sheet !== this.stylesheet)
    for(const {link} of this.tabControls) clearPresentationState(link, "slide-reorderable")
    this.stylesheet = null; this.signature = ""; this.selected = null; this.tabControls = []
  }
}
