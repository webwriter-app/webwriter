import {localizeControl, supportedLanguage, t} from "../site-language"
import {clearPresentationState, hasPresentationState, setPresentationState, trackPresentationStyles} from "../presentation-state.js"
import {CanvasViewer, canvasControlsStyles, canvasViewportStyles, canvasIcons, canvasStartingView, createCanvasBackground, createCanvasPanSurface, groupCanvasZoomPresets, isCanvasStartingView, updateCanvasZoomControls, type CanvasStartingViewBounds} from "../canvas-viewer.js"
import type {LayoutViewport, LayoutViewportContext} from "../layout-viewport"
import {isAuthoredMutation} from "../editor-artifacts"
import {EditorFeature, type DocumentListenerMap} from "."
import {$, clearInlinePlacement, createStylesheet, isAppendixInteraction, isFormControlInteraction, isWidgetShadowInteraction, removeEditorMarker} from "../utility"
import {getDocumentRoot} from "../document-template"
import {canvasClass, canvasStyles, createLayoutPrimitive, documentLayoutMode, resetEmptyLayoutContent, type DocumentLayoutMode, type DocumentLayoutState} from "../document-layout"

type Point = {x: number, y: number}

/** The DOM owns item placement. This feature owns only a disposable camera
 * and appendix controls; remote changes are never normalized into a schema. */
export class CanvasFeature extends EditorFeature {
  readonly readerPermission = "view" as const
  protected handlesAppendixInteractions = true
  private viewer: CanvasViewer | LayoutViewport | null = null
  private releaseWidgetViewport: (() => void) | null = null
  private get widgetViewport() { return this.viewer instanceof CanvasViewer ? null : this.viewer }
  private slot: HTMLSlotElement | null = null
  private controls: HTMLElement | null = null
  private controlButtons: HTMLElement | null = null
  private background: HTMLCanvasElement | null = null
  private panSurface: HTMLElement | null = null
  private stylesheet: CSSStyleSheet | null = null
  private layoutStylesheet: CSSStyleSheet | null = null
  private observer: MutationObserver | null = null
  private frame: number | null = null
  private cameraZoom = 1
  private signature = ""
  private hand = false
  private spaceHand = false
  private readonly schedule = () => {
    if(this.isEnabled && this.frame === null) this.frame = requestAnimationFrame(() => {
      this.frame = null
      this.refresh()
    })
  }
  private readonly onResize = () => { if(this.cameraActive) this.schedule() }
  private readonly release = () => {
    this.spaceHand = false; this.syncHandMode(); this.viewer?.cancelGestures(); this.schedule()
  }

  get active() { return documentLayoutMode() === "canvas" }
  /** A canvas supplies a permanent grid even when its camera is disabled in flow. */
  isCanvasSurface(element: Element) {
    return Boolean(this.editor.schema.get(element)?.infiniteViewport && this.editor.features.widget.surfaceOf(element) === element)
  }

  /** Only a full-page surface can mount a viewport. */
  get cameraRoot() {
    if(this.active) return document.body
    const host = getDocumentRoot()
    return host instanceof HTMLElement && this.isCanvasSurface(host) ? host : null
  }
  get cameraActive() { return Boolean(this.cameraRoot) }
  get zoom() { return this.cameraActive ? this.viewer?.zoom ?? 1 : 1 }

  /** Resolve the active surface for all free positioning commands. */
  get editingRoot() {
    return this.editor.positioning.root
  }

  canConvertContent(nodes: Iterable<Node>) {
    for(const node of nodes) {
      if(node instanceof Text && Boolean(node.textContent?.trim())
        || node instanceof Element && !(node instanceof HTMLElement || node instanceof SVGSVGElement)
          && !node.matches("style, script, link, meta, template")) return false
    }
    return true
  }

  /** The conversion test reads every child of BODY and is requested with each
   * selection change. Its answer only depends on which nodes BODY contains
   * directly, so it is kept until one of them is added, removed or retyped. */
  private bodyContentConvertible: boolean | null = null
  private noteMutations(records: MutationRecord[]) {
    if(records.some(record => record.target === document.body ? record.type === "childList"
      : record.type === "characterData" && record.target.parentNode === document.body)) this.bodyContentConvertible = null
    return records.length > 0
  }
  private readonly observeMutations = (records: MutationRecord[]) => { if(this.noteMutations(records)) this.schedule() }

  getState(): DocumentLayoutState {
    let canConvert = getDocumentRoot() === document.body
    if(canConvert && !this.active) {
      // Commands ask before their mutation records are delivered. Records
      // taken here still schedule their refresh when they would have arrived.
      if(!this.observer) this.bodyContentConvertible = null
      else if(this.noteMutations(this.observer.takeRecords())) queueMicrotask(this.schedule)
      canConvert = this.bodyContentConvertible ??= this.canConvertContent(document.body.childNodes)
    }
    return {mode: this.active ? "canvas" : "document", zoom: Math.round(this.zoom * 100), canConvert}
  }

  emptyParagraph() {
    if(documentLayoutMode() !== "document") return null
    const items = this.editor.positioning.items(undefined, 2)
    if(items.length !== 1 || !this.getState().canConvert) return null
    const paragraph = items[0]
    return this.editor.positioning.isEmptyParagraph(paragraph) ? paragraph : null
  }

  actions = {
    setDocumentLayout: ({mode, expectedMode}: {type: "setDocumentLayout", mode: DocumentLayoutMode, expectedMode: DocumentLayoutMode}) => {
      if(!this.editor.allows("edit", document.body)) return false
      return this.editor.setDocumentLayout(mode, expectedMode)
    },
    startCanvas: ({}: {type: "startCanvas"}) => Boolean(this.emptyParagraph()) && this.convert("canvas"),
    navigateCanvas: ({operation}: {type: "navigateCanvas", operation: "zoom-in" | "zoom-out" | "actual-size" | "fit-content"}) => {
      if(!this.cameraActive) return
      this.viewer?.cancelGestures("wheel")
      this.viewer?.navigate(operation)
    },
    saveCanvasStartingView: ({}: {type: "saveCanvasStartingView"}) => this.saveStartingView(),
    showCanvasStartingView: ({}: {type: "showCanvasStartingView"}) => this.showStartingView(),
    deleteCanvasStartingView: ({}: {type: "deleteCanvasStartingView"}) => this.deleteStartingView(),
  }

  private saveStartingView() {
    if(this.widgetViewport) return this.widgetViewport.runViewAction?.("save-starting-view") ?? false
    const root = this.cameraRoot
    if(!root || root !== this.viewer?.surface || this.editor.isEditingLocked) return false
    const existing = canvasStartingView(root)
    if(!this.editor.allows(existing ? "style" : "insert", existing ?? root)) return false
    const origin = this.clientPoint(0, 0)
    const frame = existing ?? createLayoutPrimitive(document, "startingView")
    const end = this.editor.doc.beginUndoGroup()
    try {
      if(!frame.hasAttribute("aria-label")) {
        const locale = supportedLanguage(document.documentElement.lang) ?? "en-US"
        frame.setAttribute("aria-label", t("Starting view", {}, locale))
      }
      this.writeStartingView(frame, {...origin, width: window.innerWidth / this.zoom, height: window.innerHeight / this.zoom})
      if(!frame.parentElement) root.append(frame)
    }
    finally { end() }
    this.refresh()
    return true
  }

  private showStartingView() {
    if(!this.viewer || this.viewer.surface !== this.cameraRoot) return false
    if(!(this.viewer instanceof CanvasViewer)) return this.viewer.runViewAction?.("show-starting-view") ?? false
    this.viewer.cancelGestures("wheel")
    return this.viewer.startView()
  }

  private deleteStartingView() {
    if(this.widgetViewport) return this.widgetViewport.runViewAction?.("delete-starting-view") ?? false
    const root = this.cameraRoot
    const frame = root && !this.editor.isEditingLocked ? canvasStartingView(root) : null
    if(!frame || !this.editor.allows("delete", frame)) return false
    const selected = $.selectedElements.includes(frame)
    const end = this.editor.doc.beginUndoGroup()
    try {
      frame.remove()
      if(selected) $.selectDocumentStart()
      this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    }
    finally { end() }
    this.refresh()
    return true
  }

  private writeStartingView(frame: HTMLElement, {x, y, width, height}: CanvasStartingViewBounds) {
    clearInlinePlacement(frame)
    Object.assign(frame.style, {position: "absolute", left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px`,
      right: "auto", bottom: "auto", minWidth: "0", minHeight: "0", maxWidth: "none", maxHeight: "none",
      boxSizing: "border-box", margin: "0", padding: "0", border: "0", transform: "none", rotate: "none", scale: "none", translate: "none"})
  }

  private canSelectStartingView(frame: HTMLDivElement) {
    return frame.parentElement === this.cameraRoot && frame.isConnected && !this.editor.isEditingLocked && this.editor.allows("select", frame)
  }

  private canMoveStartingView(frame: HTMLDivElement) {
    return this.canSelectStartingView(frame) && this.editor.allows("move", frame)
  }

  private canResizeStartingView(frame: HTMLDivElement) {
    return this.canSelectStartingView(frame) && this.editor.allows("style", frame)
  }

  private resizeStartingView(frame: HTMLDivElement, bounds: CanvasStartingViewBounds) {
    if(!this.viewer || frame !== canvasStartingView(this.viewer.surface) || !this.canResizeStartingView(frame)) return
    const end = this.editor.doc.beginUndoGroup()
    try { this.writeStartingView(frame, bounds) }
    finally { end() }
  }

  private moveStartingView(frame: HTMLDivElement, offset: Point) {
    if(!this.viewer || frame !== canvasStartingView(this.viewer.surface) || !this.canMoveStartingView(frame)) return
    const end = this.editor.doc.beginUndoGroup()
    try {
      const style = getComputedStyle(frame)
      const insets = [["left", "right", offset.x], ["top", "bottom", offset.y]] as const
      for(const [near, far, delta] of insets) {
        if(!delta) continue
        const nearValue = parseFloat(style[near]), farValue = parseFloat(style[far])
        if(Number.isFinite(nearValue) || !Number.isFinite(farValue)) {
          frame.style[near] = `${(Number.isFinite(nearValue) ? nearValue : 0) + delta}px`
        }
        if(Number.isFinite(farValue)) frame.style[far] = `${farValue - delta}px`
      }
    }
    finally { end() }
  }

  convert(mode: "canvas" | "document", captureUndo = true) {
    if(this.editor.isEditingLocked || !this.editor.allows("edit", document.body) || !this.getState().canConvert || this.getState().mode === mode) return false
    const items = this.editor.positioning.items().filter(item => !item.hasAttribute("popover"))
    const empty = this.emptyParagraph()
    const bodyRect = document.body.getBoundingClientRect()
    // Read all geometry before writing styles, so conversion cannot reflow
    // later items before their original placement has been measured.
    const geometry = items.map(item => {
      const rect = item.getBoundingClientRect(), style = getComputedStyle(item)
      const width = parseFloat(style.width)
      return {item, rect, width: Number.isFinite(width) ? width : rect.width,
        marginLeft: parseFloat(style.marginLeft) || 0, marginTop: parseFloat(style.marginTop) || 0}
    })
    const end = captureUndo ? this.editor.doc.beginUndoGroup() : () => {}
    try {
      if(mode === "canvas") {
        if(!Array.from(document.head.querySelectorAll("style")).some(style => style.textContent === canvasStyles)) {
          const style = document.createElement("style")
          style.textContent = canvasStyles
          document.head.append(style)
        }
        document.body.classList.add(canvasClass)
        for(const {item, rect, width, marginLeft, marginTop} of geometry) {
          if(item.parentElement !== document.body) continue
          // Keep authored transforms and dimensions; only placement changes.
          for(const name of ["inset", "inset-inline", "inset-block", "inset-inline-start", "inset-inline-end", "inset-block-start", "inset-block-end", "right", "bottom"]) item.style.removeProperty(name)
          item.style.position = "absolute"
          item.style.left = `${rect.left - bodyRect.left - marginLeft}px`
          item.style.top = `${rect.top - bodyRect.top - marginTop}px`
          if(width > 0 && !item.matches("p:not([is])")) item.style.width = `${width}px`
        }
        // Transforms, borders and margin collapse can offset the measured
        // border box from left/top. Correct against the new containing block.
        const origin = document.body.getBoundingClientRect()
        for(const {item, rect} of geometry) {
          if(item.parentElement !== document.body) continue
          const current = item.getBoundingClientRect()
          item.style.left = `${parseFloat(item.style.left) + rect.left - bodyRect.left - (current.left - origin.left)}px`
          item.style.top = `${parseFloat(item.style.top) + rect.top - bodyRect.top - (current.top - origin.top)}px`
          if(item === empty) Object.assign(item.style, {left: "0px", top: "0px"})
        }
      }
      else {
        document.body.classList.remove(canvasClass)
        if(!document.body.classList.length) document.body.removeAttribute("class")
        // Keep the scoped authored stylesheet: it may predate this session
        // and is harmless without the layout class.
        for(const item of items) {
          if(item.parentElement !== document.body) continue
          clearInlinePlacement(item)
          if(["absolute", "fixed"].includes(getComputedStyle(item).position)) item.style.position = "static"
        }
        const paragraph = resetEmptyLayoutContent()
        if(paragraph) {
          $.move(paragraph)
          this.editor.features.selection.selectDropRange($.range, {scrollIntoView: false})
        }
      }
    }
    finally { end() }
    this.refresh()
    if(this.active) this.fit()
    if(this.active && empty?.parentElement === document.body) {
      $.move(empty)
      this.editor.features.selection.selectDropRange($.range, {scrollIntoView: false})
    }
    else this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
    this.editor.postSelectionPath()
    return true
  }

  clientPoint(x: number, y: number): Point {
    return this.viewer?.clientPoint(x, y) ?? {x, y}
  }

  private fit() { this.viewer?.navigate("fit-content") }

  reveal(rect: {left: number, top: number, right: number, bottom: number}) {
    if(this.cameraActive) this.viewer?.reveal(rect)
  }

  panAtEdge(point: Point) {
    return this.isEnabled && this.cameraActive ? this.viewer?.panAtEdge(point) ?? false : false
  }

  setMinimapRefreshPaused(paused: boolean) { this.viewer?.setMinimapRefreshPaused?.(paused) }

  private cameraChanged = () => {
    const zoom = this.viewer?.zoom ?? 1
    const previousZoom = this.cameraZoom
    this.cameraZoom = zoom
    if(zoom !== previousZoom) {
      if(this.widgetViewport) document.dispatchEvent(new CustomEvent("webwriter-canvas-zoom", {detail: {previousZoom, zoom}}))
      this.editor.features.transformation.updateInfo()
      this.editor.features.layout.refresh()
      this.editor.features.graphic.refresh()
      this.editor.postSelectionPath()
    }
    // The overlay features coalesce geometry updates from scroll events.
    document.dispatchEvent(new Event("scroll"))
  }

  private toggleHand = () => {
    this.hand = !this.hand
    this.syncHandMode()
    if(!this.hand && !this.spaceHand) this.viewer?.cancelGestures("pan", "wheel")
    else this.viewer?.cancelGestures("wheel")
    this.schedule()
  }

  private get activePanSurface() { return this.widgetViewport?.panSurface ?? this.panSurface }

  private syncHandMode() {
    const hand = this.cameraActive && (this.hand || this.spaceHand)
    if(hand) {
      if(!hasPresentationState(document.body, "canvas-hand")) setPresentationState(document.body, "canvas-hand")
    }
    else if(hasPresentationState(document.body, "canvas-hand")) clearPresentationState(document.body, "canvas-hand")
    if(this.viewer instanceof CanvasViewer) this.viewer.updatePanSurface()
    else this.viewer?.setHand(hand)
  }

  handleWheel(event: WheelEvent, overInactiveWidget = false) {
    if(!this.isEnabled || !this.cameraActive || !this.viewer?.active) return false
    const path = event.composedPath()
    const overMediaShield = path.some(target => target instanceof Element && target.parentNode === this.slot?.parentNode
      && target.matches('[part~="media-interaction-shield"]'))
    const allowStart = overInactiveWidget || overMediaShield || this.ownEvent(event)
    if(!allowStart && isAppendixInteraction(event)) return false
    return this.viewer.handleEvent(event, {allowStart, respectScrollContainers: !overInactiveWidget})
  }

  private ownEvent(event: Event) {
    const origin = event.composedPath()[0]
    return (!isAppendixInteraction(event) || origin === this.slot || origin === this.activePanSurface)
      && !isFormControlInteraction(event) && !isWidgetShadowInteraction(event, this.editor.schema)
  }

  private backgroundRoot(event: MouseEvent, withinSlide = false) {
    const target = event.composedPath()[0]
    const root = this.cameraRoot ?? (target instanceof Node ? this.editor.positioning.surfaceAt(target) : null)
      ?? this.editingRoot
      ?? this.editor.features.widget.surfaceOf(this.editor.features.selection.captureSelectedElement)
    if(!root) return null
    if(this.cameraActive) {
      if(target !== root && target !== document.body && target !== document.documentElement && target !== this.slot) return null
    }
    else if(target !== root) {
      // BODY pointer capture can retarget the final click/double click. Grey
      // margins also clear selection, but text insertion stays on the slide.
      if(target !== document.body && target !== document.documentElement && target !== root.parentElement) return null
      if(withinSlide || !this.editor.positioning.fullPage) {
        const rect = root.getBoundingClientRect()
        if(event.clientX < rect.left || event.clientX >= rect.right || event.clientY < rect.top || event.clientY >= rect.bottom) return null
      }
    }
    return this.editor.positioning.itemAtPoint(event.clientX, event.clientY, root) ? null : root
  }

  private readonly preventBackgroundSelection = (event: MouseEvent) => {
    if(event.button !== 0 || !this.backgroundRoot(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  // The collapsed range left by a background click is an insertion anchor
  // for commands, not a text field. Double-click creates a real text item.
  private readonly preventBackgroundInput = (event: Event) => {
    const selection = document.getSelection()
    if(!selection?.isCollapsed || !selection.anchorNode) return
    const root = this.editingRoot
    if(selection.anchorNode !== root || !this.ownEvent(event)) return
    // On a blank slide the initial caret is also the insertion point for
    // the first text box. Let the usual input and composition handlers make it.
    if(this.editor.features.slides.carousel && (event.type === "compositionstart"
      || event instanceof InputEvent && ["insertText", "insertReplacementText", "insertCompositionText"].includes(event.inputType))
      && !this.editor.positioning.items(root, 1).length && this.editor.allows("insert", root)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  private readonly routeViewportEvent = (event: Event) => { this.viewer?.handleEvent(event) }

  captureListeners: DocumentListenerMap = {
    pointerdown: event => {
      if(event.pointerType === "touch" && event.isPrimary === false) return
      const origin = event.composedPath()[0]
      const grab = this.cameraActive && event.button === 0 && (this.hand || this.spaceHand)
      if(grab && (origin === this.activePanSurface || origin === this.slot || !isAppendixInteraction(event))) {
        this.routeViewportEvent(event)
        return
      }
      if(!this.ownEvent(event)) return
      if(!this.cameraActive && this.editor.features.slides.active && event.button === 0) this.editor.features.slides.cancelNavigation()
      const root = event.button === 0 && !this.hand && !this.spaceHand && this.backgroundRoot(event)
      if(root) {
        this.editor.features.selection.beginBoxSelection(event, root)
        event.stopImmediatePropagation()
        return
      }
      if(this.cameraActive && event.button === 1) this.routeViewportEvent(event)
    },
    mousedown: this.preventBackgroundSelection,
    click: this.preventBackgroundSelection,
    pointermove: this.routeViewportEvent,
    pointerup: this.routeViewportEvent,
    pointercancel: this.routeViewportEvent,
    lostpointercapture: this.routeViewportEvent,
    touchstart: event => {
      if(this.cameraActive && this.viewer?.handleEvent(event, {allowStart: this.ownEvent(event)})) this.editor.features.selection.cancelTouchDrag()
    },
    touchmove: event => { if(this.cameraActive) this.routeViewportEvent(event) },
    touchend: this.routeViewportEvent,
    touchcancel: this.routeViewportEvent,
    wheel: event => { this.handleWheel(event) },
    beforeinput: event => {
      if(event.inputType.startsWith("insert") || event.inputType.startsWith("delete")) this.preventBackgroundInput(event)
    },
    compositionstart: this.preventBackgroundInput,
    keydown: event => {
      if(!this.cameraActive) return
      if(event.key === "Escape" && (this.hand || this.spaceHand || this.ownEvent(event))) {
        this.hand = this.spaceHand = false; this.syncHandMode(); this.viewer?.cancelGestures("pan", "wheel"); this.schedule()
        return
      }
      if(!this.ownEvent(event)) return
      // Space stays ordinary text input inside an active text selection.
      if(event.code === "Space" && ($.isElementSelection || getSelection()?.anchorNode === this.cameraRoot || getSelection()?.anchorNode === document.body)) {
        event.preventDefault(); event.stopImmediatePropagation()
        this.spaceHand = true; this.syncHandMode()
      }
      else if(["Enter", "Backspace", "Delete"].includes(event.key)
        || event.key.length === 1 && !event.metaKey && (!event.ctrlKey || event.getModifierState("AltGraph"))) this.preventBackgroundInput(event)
    },
    keyup: event => { if(event.code === "Space" && this.spaceHand) { this.spaceHand = false; this.syncHandMode(); this.viewer?.cancelGestures("pan") } },
  }

  activeListeners: DocumentListenerMap = {
    pointerdown: event => {
      const target = event.composedPath()[0]
      if(target instanceof Node && this.controls?.contains(target)) event.preventDefault()
    },
    click: event => {
      const origin = event.composedPath()[0]
      const target = origin instanceof Element ? origin.closest("button") : null
      if(!(target instanceof HTMLButtonElement) || !this.controlButtons?.contains(target)) return
      if(target.name === "hand") this.toggleHand()
      else this.actions.navigateCanvas({type: "navigateCanvas", operation: target.name as "zoom-in" | "zoom-out" | "actual-size" | "fit-content"})
    },
    dblclick: event => this.insertTextAtBackground(event),
  }

  insertTextAtBackground(event: MouseEvent) {
    if(this.hand || this.spaceHand || this.editor.isEditingLocked) return
    const root = this.backgroundRoot(event, true)
    if(!root || !this.editor.allows("insert", root)) return
    event.preventDefault()
    const point = {x: event.clientX, y: event.clientY}
    const world = this.editor.positioning.clientPoint(root, point.x, point.y)
    const end = this.editor.doc.beginUndoGroup()
    try {
      const paragraph = document.createElement("p")
      Object.assign(paragraph.style, {position: "absolute", left: `${world.x}px`, top: `${world.y}px`})
      root.append(paragraph)
      this.editor.features.layout.placeNewElements([paragraph])
      $.move(paragraph)
      this.editor.features.selection.selectDropRange($.range)
    }
    finally { end() }
  }

  private mountWidgetViewport(root: HTMLElement, slot: HTMLSlotElement) {
    if(root === document.body) return null
    let mount
    try {
      const controller = this.editor.features.widget.layoutController(root)
      mount = controller?.mountViewport?.bind(controller)
    }
    catch { return null } // The widget may still be upgrading.
    if(!mount) return null
    const lifetime = new AbortController()
    const {signal} = lifetime
    const slotStyle = slot.getAttribute("style")
    const controls = new Set<Element>()
    const stylesheet = createStylesheet(canvasViewportStyles)
    const untrack = trackPresentationStyles(document, stylesheet)
    const release = () => {
      if(signal.aborted) return
      lifetime.abort()
      for(const control of controls) control.remove()
      if(slotStyle !== null) slot.setAttribute("style", slotStyle)
      // Flush pending CSSOM writes before removing the attribute.
      else if(slot.hasAttribute("style")) slot.removeAttribute("style")
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== stylesheet)
      untrack()
      clearPresentationState(document.documentElement, "canvas-active")
      clearPresentationState(document.body, "canvas-panning")
    }
    const allows: NonNullable<LayoutViewportContext["edit"]>["allows"] = (permission, element) =>
      !signal.aborted && !this.editor.isEditingLocked && this.cameraRoot === root && root.contains(element) && this.editor.allows(permission, element)
    this.releaseWidgetViewport = release
    let accepted = false
    try {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, stylesheet]
      setPresentationState(document.documentElement, "canvas-active")
      const viewport = mount({
        signal, cameraSlot: slot, layer: this.editor.appendix,
        addControl: element => {
          if(signal.aborted) return
          controls.add(element)
          this.editor.addAppendix(element)
        },
        onChange: () => { if(!signal.aborted) this.cameraChanged() },
        toggleHand: () => { if(!signal.aborted) this.toggleHand() },
        setPanning: active => {
          if(!signal.aborted) (active ? setPresentationState : clearPresentationState)(document.body, "canvas-panning")
        },
        translate: t, localize: localizeControl, isAuthoredMutation,
        edit: {
          allows,
          change: apply => {
            signal.throwIfAborted()
            const end = this.editor.doc.beginUndoGroup()
            try { return apply() }
            finally { end() }
          },
          remove: element => {
            if(!allows("delete", element)) return
            const selected = $.selectedElements.includes(element)
            element.remove()
            if(selected) $.selectDocumentStart()
            this.editor.features.selection.processSelection(undefined, {scrollIntoView: false})
          },
        },
      })
      if(!signal.aborted && this.cameraRoot === root && viewport?.surface === root && viewport.active) {
        accepted = true
        return viewport
      }
    }
    catch(error) { console.warn("Could not mount widget viewport", error) }
    finally {
      if(!accepted) {
        if(this.releaseWidgetViewport === release) this.releaseWidgetViewport = null
        release()
      }
    }
    return null
  }

  refresh() {
    if(!this.isEnabled) return
    const root = this.cameraRoot
    if(this.viewer && (this.viewer.surface !== root || !this.viewer.active)) this.restoreSlot()
    if(root && !this.slot) {
      const slot = this.editor.appendix.querySelector<HTMLSlotElement>("slot:not([name])")!
      this.slot = slot
      const viewport = this.mountWidgetViewport(root, slot)
      if(!this.isEnabled || this.slot !== slot) return
      this.viewer = viewport
      if(this.viewer) this.cameraChanged()
      else {
        this.viewer = new CanvasViewer(this.slot, this.background!, this.controls!, this.panSurface,
          this.cameraChanged, this.editor.options.loadCanvasSnapdom, isAuthoredMutation, t, localizeControl)
        if(!this.viewer.startView()) this.viewer.applyCamera()
        this.viewer.revealFragment()
        this.viewer.mountMinimap(this.controlButtons!.parentElement!, {
          add: () => this.saveStartingView(),
          remove: () => this.deleteStartingView(),
          canAdd: () => !this.editor.isEditingLocked && this.editor.allows("insert", root),
          canRemove: frame => !this.editor.isEditingLocked && this.editor.allows("delete", frame),
          canSelect: frame => this.canSelectStartingView(frame),
          canMove: frame => this.canMoveStartingView(frame),
          canResize: frame => this.canResizeStartingView(frame),
          move: (frame, offset) => this.moveStartingView(frame, offset),
          resize: (frame, bounds) => this.resizeStartingView(frame, bounds),
        })
      }
    }
    if(this.background) this.background.hidden = !root || Boolean(this.widgetViewport)
    this.syncHandMode()
    if(this.viewer instanceof CanvasViewer) this.viewer.updateStartingView()
    else this.viewer?.refresh?.(true)
    const signature = JSON.stringify([Boolean(root), Boolean(this.widgetViewport), this.getState(), Boolean(this.emptyParagraph()), this.editor.isEditingLocked, this.hand])
    if(signature === this.signature) return
    this.signature = signature
    // Keep the minimap connected so refreshing the toolbar preserves pointer capture.
    const buttons = this.controlButtons!
    buttons.replaceChildren()
    const button = (name: string, label: string, title = label) => {
      const button = document.createElement("button")
      button.type = "button"; button.name = name
      localizeControl(button, () => {
        if(label) button.textContent = t(label)
        button.title = t(title)
        button.setAttribute("aria-label", button.title)
      })
      buttons.append(button)
      return button
    }
    if(root && !this.widgetViewport) {
      const hand = button("hand", "", "Toggle hand tool (middle-drag also pans)")
      hand.innerHTML = canvasIcons.hand
      hand.setAttribute("aria-pressed", String(this.hand))
      button("zoom-out", "", "Zoom out").innerHTML = canvasIcons.zoomOut
      buttons.append(document.createElement("output"))
      button("zoom-in", "", "Zoom in").innerHTML = canvasIcons.zoomIn
      buttons.append(groupCanvasZoomPresets(button("actual-size", "", "Reset zoom to 100%"), button("fit-content", "", "Fit to view"), t, localizeControl))
      updateCanvasZoomControls(this.controls, this.zoom)
    }
    this.controls!.hidden = !buttons.childElementCount
    this.editor.postSelectionPath()
  }

  private restoreSlot() {
    this.editor.positioning.clearFocus()
    this.hand = this.spaceHand = false
    this.syncHandMode()
    const viewer = this.viewer
    const release = this.releaseWidgetViewport
    this.viewer = null
    this.releaseWidgetViewport = null
    if(viewer instanceof CanvasViewer) viewer.destroy()
    release?.()
    this.slot = null
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    // Keep the layout working when CSP blocks its portable <style> element.
    this.layoutStylesheet = createStylesheet(canvasStyles)
    document.adoptedStyleSheets = [this.layoutStylesheet, ...document.adoptedStyleSheets]
    this.background = createCanvasBackground()
    this.editor.addAppendix(this.background)
    this.panSurface = createCanvasPanSurface()
    this.editor.addAppendix(this.panSurface)
    this.controls = document.createElement("div")
    this.controls.className = "◆canvas-controls ◆canvas-viewer-controls"
    this.controls.setAttribute("part", "canvas-controls")
    this.controls.contentEditable = "false"
    this.controls.setAttribute("role", "toolbar")
    const controls = this.controls
    localizeControl(controls, () => controls.setAttribute("aria-label", t("Document canvas")))
    this.controlButtons = document.createElement("div")
    this.controlButtons.className = "◆canvas-control-buttons"
    const toolbar = document.createElement("div")
    toolbar.className = "◆canvas-toolbar"
    toolbar.append(this.controlButtons)
    this.controls.append(toolbar)
    this.editor.addAppendix(this.controls)
    this.stylesheet = createStylesheet(canvasControlsStyles + `
      .◆canvas-control-buttons { display: contents; }
    `)
    this.editor.appendix.adoptedStyleSheets = [...this.editor.appendix.adoptedStyleSheets, this.stylesheet]
    this.bodyContentConvertible = null
    this.observer = new MutationObserver(this.observeMutations)
    this.observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true, characterData: true})
    window.addEventListener("blur", this.release)
    window.addEventListener("resize", this.onResize)
    this.refresh()
  }

  disable() {
    super.disable()
    if(this.layoutStylesheet) document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== this.layoutStylesheet)
    this.layoutStylesheet = null
    this.observer?.disconnect(); this.observer = null
    if(this.frame !== null) cancelAnimationFrame(this.frame)
    this.frame = null
    this.cameraZoom = 1
    window.removeEventListener("blur", this.release)
    window.removeEventListener("resize", this.onResize)
    this.restoreSlot()
    this.background?.remove(); this.background = null
    this.panSurface?.remove(); this.panSurface = null
    this.controls?.remove(); this.controls = null
    this.controlButtons = null
    if(this.stylesheet && document.body.shadowRoot) document.body.shadowRoot.adoptedStyleSheets = document.body.shadowRoot.adoptedStyleSheets.filter(sheet => sheet !== this.stylesheet)
    this.stylesheet = null
    this.signature = ""
  }
}
