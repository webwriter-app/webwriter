import {clearPresentationState, setPresentationState} from "../presentation-state.js"
import type {ElementSelectionType, WidgetConversionState} from "../editor-bridge"
import {readWidgetGrouping, writeWidgetGrouping} from "../widget-grouping-dom"
import type {WidgetGroupingRules, WidgetGroupingContext} from "../widget-grouping.js"
import {effectiveDistribution, readDistributionConfigs, visitSerializableElements, writeDistributionConfig} from "../distribution-dom"
import {scopedWidgetDataBlock, widgetDataScope, type WidgetDataScope} from "../../../widget/widget-data-block.js"
import {EditorFeature} from "."
import {elementAttributeTargetId, isEditorOnlyElementAttribute, isUnsafeElementAttributeName, isUnsafeElementAttributeValue} from "../element-attributes"
import {isEditorOwnedAttribute, isEditorOnlyNode} from "../editor-artifacts"
import {isWidgetDataContainer} from "../active-content"
import {boardClass, getDocumentRoot, getDocumentTemplate, hasViewportDocumentRole, isBoardRoot, isSoleDocumentContent} from "../document-template"
import {boardLayoutRole, isEmptyLayoutContent, slideLayoutRole, type DocumentLayoutState} from "../document-layout"
import {captionedFigureContent} from "../figure-layout.js"
import {getElementPresentation} from "../element-names"
import {language} from "../site-language"
import {$, atomicEditingContainer, clearEditorArtifacts, cloneInert, getInertDocument, isContentfulWidget, pathFromNode, removeEditorMarker} from "../utility"
import type {Schema} from "../schema"
import {inspectWidgetEffects, mountWidgetEffects, parseWidgetEffectReference, validateWidgetEffect, widgetEffectDeclarations, widgetEffectReference} from "../widget-effects"
import {
  defaultMediaAccept,
  acceptsWidgetFile,
  isWidgetLayoutState,
  type LayoutWidget,
  type LayoutController,
  type SurfaceOptions,
  type WidgetLayoutState,
  isRecord as isDeclarationMap,
  readMediaFileAsDataUrl,
  widgetActionState,
  widgetActionAvailable,
  widgetOptionAttributeValue,
  widgetOptionState,
  widgetOptionGroupState,
  widgetControls,
  widgetMethod,
  widgetOptionDeclaration,
  readWidgetOption,
  validWidgetOptionValue,
  widgetReferenceOption,
  type WidgetOptionsState,
  type WidgetPermissionState,
  type WidgetOptionState,
  type WidgetActionState,
  type WidgetOptionValue,
} from "../widget-options"

const htmlNamespace = "http://www.w3.org/1999/xhtml"
const effectOptionPrefix = "effect:"

/** Global attributes whose properties base classes write back themselves. */
const globalAttributeProperties = new Set(["lang", "dir", "title", "hidden", "id", "slot", "contentEditable"])

/** Time limit for asynchronous widget actions. */
const widgetOperationTimeout = 10_000
const conversionFailureMessage = "The selected element could not be converted."

/**
 * A conversion handler reports a bad input by throwing or rejecting. The author
 * sees the message the widget chose, so it keeps its own text. A failure without
 * a message (an empty Error, a thrown undefined) gets a generic one instead.
 */
function widgetFailure(error: unknown, fallback: string): Error {
  const message = error instanceof Error ? error.message
    : typeof error === "string" ? error
    : typeof (error as {message?: unknown} | null)?.message === "string" ? (error as {message: string}).message : ""
  if(error instanceof Error && message.trim()) return error
  return new Error(message.trim() || fallback, {cause: error})
}

/** The runtime contract between the editor and installed widgets. */
export class WidgetFeature extends EditorFeature {
  #observer: MutationObserver | null = null
  readonly #runningActions = new WeakSet<Element>()
  readonly #actionErrors = new WeakMap<Element, Map<string, string>>()
  readonly #initializedContent = new WeakSet<Element>()
  #actionLifetime = new AbortController()
  #refreshQueued = false
  #observingReferences = false
  #effects?: ReturnType<typeof mountWidgetEffects>
  #observingEffects = false
  readonly #rejectedEffects = new WeakMap<Element, Map<string, string>>()
  #pendingFileAction?: {widget: Element, cancel: () => void}
  readonly #pendingMediaCancels = new Set<() => void>()
  readonly #transactions = new Map<Element, () => void>()
  readonly #propertyUpdates = new Set<() => void>()
  #fullscreenWidget: Element | null = null

  #syncFullscreenWidget() {
    if(this.#fullscreenWidget) clearPresentationState(this.#fullscreenWidget, "fullscreen-widget")
    const target = document.fullscreenElement
    this.#fullscreenWidget = !this.editor.options.reader && target && document.body.contains(target) && this.isWidget(target)
      ? target : null
    if(this.#fullscreenWidget) setPresentationState(this.#fullscreenWidget, "fullscreen-widget")
  }

  // Explicit host notifications cross the ordinary widget-interaction boundary.
  captureListeners = {
    // Native fullscreen is deliberate host state, including widget requests.
    fullscreenchange: () => this.#syncFullscreenWidget(),
    "ww-transaction": (event: CustomEvent<{signal: AbortSignal}>) => {
      const signal = event.detail?.signal
      if(!(signal instanceof AbortSignal) || signal.aborted) return
      const widget = this.hostEventTarget(event)
      if(!widget || this.editor.isEditingLocked || this.#transactions.has(widget)) return
      if(!this.editor.allows("edit", widget) && this.editor.schema.get(widget)?.sharedData !== true) return
      const end = this.editor.doc.beginUndoGroup()
      const close = () => {
        if(this.#transactions.get(widget) !== close) return
        this.#transactions.delete(widget)
        signal.removeEventListener("abort", close)
        clearTimeout(timeout)
        end()
      }
      const timeout = setTimeout(close, widgetOperationTimeout)
      this.#transactions.set(widget, close)
      signal.addEventListener("abort", close, {once: true})
    },
    optionschange: (event: Event) => {
      if(this.hostEventTarget(event)) this.#queueOptionsRefresh()
    },
    "ww-request-media": (event: Event) => {
      const detail = (event as CustomEvent<{media?: "image" | "audio" | "video", accept?: string, resolve?: (url: string | null) => void}>).detail
      const host = this.hostEventTarget(event)
      if(!host || event.defaultPrevented || typeof detail?.resolve !== "function") return
      if(!this.isEnabled || this.editor.isEditingLocked || !this.editor.allows("edit", host)) return
      event.preventDefault()
      const resolve = detail.resolve
      void this.pickMediaURL({media: detail.media, accept: detail.accept}, host).then(resolve, () => resolve(null))
    },
  }

  /** Public widget events originate on the mounted host itself. */
  hostEventTarget(event: Event) {
    const origin = event.composedPath()[0]
    return origin instanceof Element && origin === event.target && document.body.contains(origin) && this.isWidget(origin)
      ? origin : null
  }

  #queueOptionsRefresh() {
    if(this.#refreshQueued) return
    this.#refreshQueued = true
    queueMicrotask(() => {
      this.#refreshQueued = false
      if(this.isEnabled) this.editor.postSelectionPath()
    })
  }

  /** Whether an element is an installed widget according to the schema. */
  readonly isWidget = (element: Element, schema = this.editor.schema) => {
    if(element.namespaceURI !== "http://www.w3.org/1999/xhtml" || !element.localName.includes("-")) return false
    const groups = schema.get(element.localName)?.group ?? []
    return groups.includes("widget") || groups.includes("widgetinline")
  }

  /** Read on each operation so a widget can switch surfaces or views. */
  layoutController(host: Element): LayoutController | undefined {
    return (host as LayoutWidget).layoutController
  }

  /** Layout widgets may describe default settings, never waive the content
   * checks. An authored ID, extra child or changed setting prevents replacement. */
  private emptyWidget(host: Element, state: WidgetLayoutState, controller?: LayoutController) {
    const hasSettings = (element: Element, defaults?: readonly string[]) => Array.from(element.attributes).some(({name, value}) =>
      !(element === host && (name === "role" || name === "class" && value === boardClass && isBoardRoot(host))) && !isEditorOwnedAttribute(element, name, this.isWidget)
      && !(name === "id" && /^ww[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value))
      && !(defaults?.includes(name) && !["id", "class", "style", "role", "contenteditable"].includes(name)))
    if(host.getAttribute("role") !== "document" || hasSettings(host, state.defaultAttributes)) return false
    if(!host.hasChildNodes()) return controller?.surface === undefined || this.editingSurface === host
    const surface = this.editingSurface ?? state.defaultChild
    if(!surface || surface.parentElement !== host || !isContentfulWidget(surface, this.editor.schema)
      || surface.hasChildNodes() || hasSettings(surface, state.surfaceDefaultAttributes)) return false
    return Array.from(host.childNodes).every(node => node === surface || node.nodeType === Node.TEXT_NODE && !node.textContent?.trim())
  }

  layoutBodyNodes() {
    return Array.from(document.body.childNodes).filter(node => !isEditorOnlyNode(node))
  }

  widgetLayoutState(): Pick<DocumentLayoutState, "widgetHost" | "widgetVariant" | "widgetCandidate" | "canStartWidgetLayout"> {
    const host = getDocumentTemplate()
    let item = host ?? document.body.firstElementChild
    while(item && isEditorOnlyNode(item)) item = item.nextElementSibling
    if(item && this.isWidget(item) && (host || isSoleDocumentContent(item))) {
      try {
        const controller = this.layoutController(item)
        if(controller !== undefined && !isDeclarationMap(controller)) return {}
        const {state = {}} = controller ?? {}
        if(!isWidgetLayoutState(state)) return {}
        const variant = state.variant ? {widgetVariant: state.variant} : {}
        return host ? {widgetHost: host.localName, ...variant, canStartWidgetLayout: this.emptyWidget(host, state, controller)}
          : {widgetCandidate: item.localName, ...variant}
      }
      catch { return {} }
    }
    for(let other = item?.nextElementSibling; other; other = other.nextElementSibling) {
      if(!isEditorOnlyNode(other)) return {}
    }
    return isEmptyLayoutContent(this.layoutBodyNodes()) ? {canStartWidgetLayout: true} : {}
  }

  /** Resolve the public contract on the live host. A surface is never a
   * private shadow child or an arbitrary descendant of the widget. */
  surfaceOf(host: Element | null): HTMLElement | null {
    if(!(host instanceof HTMLElement) || !isContentfulWidget(host, this.editor.schema)
      || hasViewportDocumentRole(host) && host !== getDocumentTemplate()
      || atomicEditingContainer(host.parentElement, this.editor.schema)) return null
    try {
      const surface = this.layoutController(host)?.surface
      if(!(surface instanceof HTMLElement) || !host.isConnected) return null
      if(surface !== host && (surface.parentElement !== host || !isContentfulWidget(surface, this.editor.schema))) return null
      return surface.closest('[inert], [hidden], [contenteditable="false" i]') ? null : surface
    }
    catch { return null } // A widget can still be upgrading or disconnecting.
  }

  hostForSurface(surface: HTMLElement): LayoutWidget | null {
    if(this.surfaceOf(surface) === surface) return surface
    const host = surface.parentElement
    return this.surfaceOf(host) === surface ? host : null
  }

  blockForSurface(surface: HTMLElement) {
    const host = this.hostForSurface(surface)
    return host !== getDocumentRoot() ? host : null
  }

  /** Read live values once. A failed getter must not opt in to deleting content. */
  surfaceOptions(surface: HTMLElement): SurfaceOptions | undefined {
    try {
      const host = this.hostForSurface(surface)
      if(!host) return
      const options = this.layoutController(host)?.surfaceOptions
      if(options === undefined) return
      const {emptyHint, grid, removeEmptyText, resizeHeight} = options ?? {}
      const spacing = grid?.spacing, visible = grid?.visible
      return {
        emptyHint: typeof emptyHint === "string" ? emptyHint : null,
        grid: typeof spacing === "number" && Number.isFinite(spacing) && spacing > 0
          && (visible === "always" || visible === "drag" || visible === "never") ? {spacing, visible} : undefined,
        removeEmptyText: removeEmptyText === true,
        resizeHeight: resizeHeight === true,
      }
    }
    catch { return {removeEmptyText: false, resizeHeight: false} }
  }

  /** Pointer hits and saved drop positions can belong to a different block
   * from the current caret. Never use a sibling's active page for those hits. */
  surfaceAt(node: Node | null): HTMLElement | null {
    if(!node || !document.body.contains(node)) return null
    for(let host = node instanceof Element ? node : node.parentElement; host && host !== document.body; host = host.parentElement) {
      if(!host.localName.includes("-")) continue
      const surface = this.surfaceOf(host)
      if(surface?.contains(node)) return surface
    }
    return null
  }

  get editingSurface(): HTMLElement | null {
    return this.surfaceAt(document.getSelection()?.anchorNode ?? null) ?? this.surfaceOf(getDocumentTemplate())
  }

  /** Assigns missing widget IDs and marks installed widgets as editable. Call
   * after the schema changes. */
  refresh(previousSchema: Schema = this.editor.schema) {
    if(!this.isEnabled) return
    document.body.querySelectorAll("*").forEach(element => {
      if(this.isWidget(element)) this.#connectWidget(element)
      else this.#clearEditable(element, previousSchema)
    })
    this.editor.doc.widgetData.sync()
    this.#effects?.refresh()
    this.#syncFullscreenWidget()
  }

  /** IDs are authored state and survive removal and reconnection.
   * Widgets observe `contenteditable` (or `isContentEditable`) to switch
   * into their editing presentation. Explicit authored values are left untouched. */
  #connectWidget(element: Element, prefill = true) {
    if(!document.body.contains(element) || !this.isWidget(element)) return
    if(!this.editor.allows("edit", element)) {
      this.#clearEditable(element)
      return
    }
    const id = element.getAttribute("id")
    if((id === null || id === "") && !this.editor.options.reader) element.setAttribute("id", `ww${crypto.randomUUID()}`)
    if(!this.editor.options.reader && !this.#initializedContent.has(element)) {
      this.#initializedContent.add(element)
      try { if(prefill) this.#prefillContent(element) }
      catch { /* An unfillable schema leaves the original widget untouched. */ }
    }
    if(!element.hasAttributeNS(null, "contenteditable")) element.setAttributeNS(null, "contenteditable", "")
  }

  #clearEditable(element: Element, schema = this.editor.schema) {
    if(element.getAttributeNS(null, "contenteditable") === "" && this.isWidget(element, schema)) {
      element.removeAttributeNS(null, "contenteditable")
    }
  }

  #contentNodes(element: Element) {
    return Array.from(element.childNodes).filter(node => node.nodeType !== Node.COMMENT_NODE
      && node.nodeType !== Node.PROCESSING_INSTRUCTION_NODE && !isWidgetDataContainer(node))
  }

  /** Add missing required children, preserving the identity and order of every
   * existing node. This never removes, wraps or normalizes authored content. */
  #prefillContent(element: Element, ancestors = new Set<string>(), initial = true) {
    if(element.getAttributeNS(null, "contenteditable") === "false" || !this.editor.schema.get(element)?.content) return
    const original = this.#contentNodes(element)
    if((initial && original.length) || this.editor.schema.isContentValid(element, original)) return
    const key = `${element.namespaceURI}:${element.localName}`
    if(ancestors.has(key)) throw new Error("Cannot prefill recursive widget content")
    const nextAncestors = new Set([...ancestors, key])
    const content = this.editor.schema.fillByRule(element, undefined, [...original])
    if(!this.editor.schema.isContentValid(element, content)) throw new Error("Cannot prefill widget content")
    const existing = new Set<Node>(original)
    const added = content.filter(child => !existing.has(child))
    const preserved = content.filter(child => existing.has(child))
    if(preserved.length !== original.length || preserved.some((child, index) => child !== original[index])) return
    for(const child of added) if(child instanceof Element) this.#prefillContent(child, nextAncestors)
    // Detached children inherit the enclosing widget's restrictions when attached.
    if(!this.editor.schema.allowsPlacement(element, added)) throw new Error("Cannot prefill widget content")
    // Constructors may deliberately mutate their owner document while filling.
    const current = this.#contentNodes(element)
    if(current.length !== original.length || current.some((child, index) => child !== original[index])) return
    const selection = document.getSelection()
    const moveSelection = selection?.isCollapsed && selection.anchorNode === element
    content.forEach((child, index) => {
      if(!existing.has(child)) element.insertBefore(child, content.slice(index + 1).find(next => existing.has(next)) ?? null)
    })
    if(document.body.contains(element)) for(const child of added) if(child instanceof Element) {
      this.#connectWidget(child, false)
      child.querySelectorAll("*").forEach(descendant => this.#connectWidget(descendant, false))
      if(!initial) this.editor.doc.markMinimumContentRepair(child)
    }
    if(moveSelection && added[0]?.isConnected) $.move(added[0])
  }

  /** Concurrent pristine repairs can be removed only if the declared minimum
   * remains satisfied; authored children and higher minimum counts survive. */
  canRemoveMinimumContentRepair(element: Element, repairs: readonly Element[] = []) {
    const parent = element.parentElement
    if(!parent || !this.isWidget(parent)) return false
    const content = this.#contentNodes(parent)
    if(this.editor.schema.isContentValid(parent, content.filter(child => child !== element))) return true
    // With an upper bound (e.g. p{2}), removing just one of four concurrent
    // repairs is still invalid. Find the minimum subsequence of pristine
    // repairs that completes the authored children without moving any node.
    const candidates = new Set<Node>(repairs)
    const authored = content.filter(child => !candidates.has(child))
    try {
      const required = this.editor.schema.fillByRule(parent, undefined, [...authored])
      const authoredSet = new Set<Node>(authored)
      const retained = new Set<Node>()
      let index = 0
      for(const child of content) {
        const expected = required[index]
        if(!candidates.has(child)) {
          if(child !== expected) return false
          index++
        }
        else if(expected instanceof Element && child instanceof Element && !authoredSet.has(expected)
          && expected.namespaceURI === child.namespaceURI && expected.localName === child.localName) {
          retained.add(child)
          index++
        }
      }
      return index === required.length && this.editor.schema.isContentValid(parent,
        content.filter(child => !candidates.has(child) || retained.has(child))) && !retained.has(element)
    }
    catch { return false }
  }

  actions = {
    convertWidgetElement: ({sourceId, target}: {type: "convertWidgetElement", sourceId: string, target: string}) => this.convertElement(sourceId, target),
    runSelectedWidgetAction: ({selectionType, name, confirmed}: {
      type: "runSelectedWidgetAction", selectionType: ElementSelectionType, name: string, confirmed?: boolean,
    }) => {
      const widgets = this.editor.features.manipulation.selectedElementsOfType(selectionType).filter(element => this.isWidget(element))
      if(widgets.length !== 1) return false
      return this.runAction(widgets[0], name, confirmed)
    },
    setSelectedWidgetOption: ({selectionType, name, value}: {
      type: "setSelectedWidgetOption", selectionType: ElementSelectionType, name: string, value: WidgetOptionValue,
    }) => {
      if(this.editor.isEditingLocked) return false
      const elements = this.editor.features.manipulation.selectedElementsOfType(selectionType).filter(element => this.isWidget(element))
      if(!elements.length) return false
      if(name.startsWith(effectOptionPrefix) && !Object.hasOwn(widgetControls(elements[0]).fields, name)) {
        return elements.length === 1 && this.setOption(elements[0], name, value)
      }
      if(!elements.every(element => {
        const declaration = widgetControls(element).fields[name]
        if(declaration === undefined) return false
        const option = this.#referenceOption(element, widgetOptionState(name, declaration, value, this.#locale()))
        return !option.hidden && !option.disabled && !option.readOnly && validWidgetOptionValue(option, value, element)
      })) return false
      const end = this.editor.doc.beginUndoGroup()
      try {
        for(const element of elements) {
          if(this.editor.features.manipulation.selectedElementsOfType(selectionType).includes(element)) this.setOption(element, name, value, false)
        }
      }
      finally { end() }
      return true
    },
    setWidgetOption: ({path, localName, name, value}: {
      type: "setWidgetOption"
      path: number[]
      localName: string
      name: string
      value: WidgetOptionValue
    }) => {
      const widget = this.#widgetAt(path, localName)
      const end = this.editor.doc.beginUndoGroup()
      try { return this.setOption(widget, name, value) }
      finally { end() }
    },
    runWidgetAction: ({path, localName, name, confirmed}: {
      type: "runWidgetAction"
      path: number[]
      localName: string
      name: string
      confirmed?: boolean
    }) => this.runAction(this.#widgetAt(path, localName), name, confirmed),
    setWidgetSharing: ({path, localName, widgetId, enabled}: {
      type: "setWidgetSharing", path: number[], localName: string, widgetId: string, enabled: boolean,
    }) => this.setSharing(this.#sharingWidget(path, localName, widgetId), enabled),
    setWidgetGrouping: ({path, localName, widgetId, grouping}: {
      type: "setWidgetGrouping", path: number[], localName: string, widgetId: string, grouping: WidgetGroupingRules | null,
    }) => this.setGrouping(this.#sharingWidget(path, localName, widgetId), grouping),
    readWidgetGroupingContext: ({path, localName, widgetId}: {
      type: "readWidgetGroupingContext", path: number[], localName: string, widgetId: string,
    }) => this.readGroupingContext(this.#sharingWidget(path, localName, widgetId)),
    inspectWidgets: ({tagNames}: {type: "inspectWidgets", tagNames: string[]}) => (
      tagNames.filter(tagName => typeof tagName === "string").map(tagName => this.inspect(tagName))
    ),
  }

  /** Reports whether a widget tag is defined and which of its Lit properties
   * read an attribute without reflecting changes back to it; such changes
   * are not saved with the document. */
  inspect(tagName: string) {
    const constructor = customElements.get(tagName)
    if(!constructor) return {tagName, defined: false, unreflected: [] as string[]}
    let properties: unknown
    try { properties = (constructor as unknown as {elementProperties?: unknown}).elementProperties }
    catch { properties = undefined }
    const unreflected = properties instanceof Map
      ? [...properties].flatMap(([name, options]) => {
          const declaration = (options ?? {}) as {attribute?: unknown, reflect?: unknown, state?: unknown}
          return typeof name === "string" && !globalAttributeProperties.has(name)
            && !declaration.state && declaration.attribute !== false && !declaration.reflect ? [name] : []
        })
      : []
    return {tagName, defined: true, unreflected}
  }

  /** Collect assets declared by widgets in the saved DOM and reader templates. */
  offlineAssets(root: Pick<Document, "head" | "documentElement">, tags: ReadonlySet<string>) {
    type OfflineWidget = CustomElementConstructor & {
      offlineAssets?: (element: Element) => readonly {url: string, mimeType?: string}[]
    }
    const widgets = new Map<string, OfflineWidget>()
    for(const tag of tags) {
      const widget = customElements.get(tag) as OfflineWidget | undefined
      if(typeof widget?.offlineAssets === "function") widgets.set(tag, widget)
    }
    const assets = new Map<string, string | undefined>()
    const collectAssets = (element: Element, declarations: ReturnType<NonNullable<OfflineWidget["offlineAssets"]>>) => {
      const invalid = () => new TypeError(`Invalid offlineAssets declaration from ${element.localName}`)
      if(!Array.isArray(declarations)) throw invalid()
      for(const asset of declarations) {
        const url = typeof asset?.url === "string" ? URL.parse(asset.url) : null
        if(!url || !/^https?:$/.test(url.protocol) || url.username || url.password || url.hash) throw invalid()
        const type = asset.mimeType
        if(type !== undefined && (typeof type !== "string" || !/^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+$/.test(type))) throw invalid()
        const mimeType = type?.toLowerCase()
        const previous = assets.get(url.href)
        if(previous && mimeType && previous !== mimeType) throw new TypeError(`Conflicting MIME types for offline asset ${url.href}`)
        assets.set(url.href, previous ?? mimeType)
      }
    }
    if(widgets.size) visitSerializableElements(root.documentElement, readDistributionConfigs(root).values(), element => {
      if(element.namespaceURI !== htmlNamespace) return
      const widget = widgets.get(element.localName)
      if(widget?.offlineAssets) collectAssets(element, widget.offlineAssets(element))
    })
    return assets
  }

  #locale() {
    return language()
  }

  #baseTag(name: string) {
    const entry = this.editor.schema.get(name)
    return /^[a-z][a-z0-9]*$/.test(name) && entry && !entry.headOnly && !entry.contentNamespace
      && name !== "html" && name !== "body"
  }

  // Discover conversions without constructing any of the candidate widgets.
  #conversions(constructor: Function, direction: "from" | "to") {
    const handlers = new Map<string, unknown>()
    try {
      const declaration = (constructor as {conversions?: unknown}).conversions
      if(isDeclarationMap(declaration)) for(const [tag, conversion] of Object.entries(declaration)) {
        if(!isDeclarationMap(conversion)) continue
        const handler = conversion[direction]
        if(typeof handler === "function" || typeof handler === "string" && handler) handlers.set(tag, handler)
      }
    }
    catch { handlers.clear() }
    return handlers
  }

  #canConvert(source: Element, parent: Element) {
    const root = getDocumentRoot()
    return this.isEnabled && !this.editor.isEditingLocked && source.parentElement === parent && source !== root
      && root.contains(source) && !boardLayoutRole(source) && !slideLayoutRole(source)
      && this.editor.allows("edit", source) && this.editor.allows("delete", source) && this.editor.allows("insert", parent)
  }

  #selectedConversion() {
    const selection = this.editor.features.selection
    if(!this.isEnabled || this.editor.isEditingLocked || selection.isInDragSelection
      || $.isMultiElementSelection || this.editor.features.table.hasCellSelection) return null
    const widgetTags = [...new Set([...this.editor.schema.getGroupMembers("widget"), ...this.editor.schema.getGroupMembers("widgetinline")])]
    if(!widgetTags.length) return null
    const root = getDocumentRoot()
    const selected = selection.captureSelectedElement ?? selection.selectedSectionElement ?? $.selectedElement ?? this.editor.features.manipulation.styleTarget
    const atomic = atomicEditingContainer(selected, this.editor.schema)
    const source = atomic ?? selected
    const figureContent = captionedFigureContent(source)
      ?? (source.matches("figure:not([is])") && source.childElementCount === 1 ? source.firstElementChild : null)
    const candidates = figureContent ? [source, figureContent] : [source]
    // The caret inside a list item can address its list, but never cross a
    // widget host to reinterpret content outside that widget.
    for(let ancestor = source; ancestor !== root && !ancestor.localName.includes("-") && !ancestor.hasAttribute("is");) {
      const parent = ancestor.parentElement
      if(!parent || parent === root) break
      candidates.push(parent)
      ancestor = parent
    }
    for(const element of candidates) {
      const parent = element.parentElement
      if(!parent || element.namespaceURI !== htmlNamespace || element.hasAttribute("is")) continue
      const widget = this.isWidget(element)
      const canReplace = this.#canConvert(element, parent)
      let targets: string[] = []
      if(canReplace) {
        if(widget) targets = Array.from(this.#conversions(element.constructor, "to")).flatMap(([tag, handler]) =>
          this.#baseTag(tag) && widgetMethod(element, handler) ? [tag] : [])
        else if(this.#baseTag(element.localName)) targets = widgetTags.filter(tag => {
          const constructor = customElements.get(tag)
          return constructor && this.#conversions(constructor, "from").has(element.localName)
            && this.editor.schema.canReplace(element, this.editor.schema.create(tag, getInertDocument(element)))
        })
      }
      if(targets.length) return {element, parent, widget, targets}
    }
    return null
  }

  getConversionState(): WidgetConversionState | null {
    const selected = this.#selectedConversion()
    if(!selected) return null
    const {element, targets} = selected
    return {sourceId: elementAttributeTargetId(element), targets: targets.map(tag => ({tag, ...getElementPresentation(tag)}))}
  }

  /** Prepare the replacement off document, then commit it as one DOM edit. */
  convertElement(sourceId: string, target: string) {
    const selected = this.#selectedConversion()
    if(!selected || elementAttributeTargetId(selected.element) !== sourceId || !selected.targets.includes(target)) return false
    const {element, parent, widget} = selected
    let detached: Element | DocumentFragment
    if(widget) {
      const method = widgetMethod(element, this.#conversions(element.constructor, "to").get(target))
      let output: unknown
      try { output = method?.call(element) }
      catch(error) { throw widgetFailure(error, conversionFailureMessage) }
      if(!(output instanceof Element || output instanceof DocumentFragment) || output instanceof ShadowRoot
        || output.isConnected || output.parentNode) return false
      detached = output
    }
    else {
      const replacement = document.createElement(target)
      const method = widgetMethod(replacement, this.#conversions(replacement.constructor, "from").get(element.localName))
      if(!method || !this.isWidget(replacement)) return false
      const copy = clearEditorArtifacts(cloneInert(element, true), [], this.isWidget)
      const fragment = copy.ownerDocument!.createDocumentFragment()
      fragment.append(copy)
      let result: unknown
      try { result = method.call(replacement, fragment) }
      catch(error) { throw widgetFailure(error, conversionFailureMessage) }
      if((result !== undefined && result !== true) || replacement.isConnected || replacement.parentNode) return false
      detached = replacement
    }
    const nodes = detached instanceof Element ? [detached] : Array.from(detached.childNodes)
    const elements = nodes.filter((node): node is Element => node instanceof Element)
    if(!elements.length || nodes.some(node => node instanceof Element
      ? node.namespaceURI !== htmlNamespace || node.localName !== target || node.hasAttribute("is")
        || node.matches(".◆editor-only, [data-webwriter-editor-only]")
      : node.nodeType !== Node.COMMENT_NODE && !(node instanceof Text && !node.data.trim()))) return false
    clearEditorArtifacts(detached, [], this.isWidget)
    const fits = () => this.#canConvert(element, parent) && this.editor.schema.isContentValid(parent,
      Array.from(parent.childNodes).flatMap(node => node === element ? nodes : [node]))
    if(!fits()) return false
    const end = this.editor.doc.beginUndoGroup()
    try {
      if(!fits()) return false
      element.replaceWith(...nodes)
      if(widget) this.#clearEditable(element)
      if(elements.length === 1) {
        if(this.isWidget(elements[0])) this.editor.features.selection.captureElement(elements[0])
        else this.editor.features.selection.selectElement(elements[0])
      }
      else if(elements.every(node => node.parentElement === parent)) {
        const selection = this.editor.features.selection
        const range = document.createRange()
        range.setStartBefore(elements[0])
        range.setEndAfter(elements[elements.length - 1])
        selection.selectDropRange(range, {scrollIntoView: false})
        $.selectRange(range.startContainer, range.startOffset, range.endContainer, range.endOffset)
        selection.processSelection()
      }
    }
    finally { end() }
    this.editor.postSelectionPath()
    return true
  }

  #widgetAt(path: number[], localName: string) {
    let node: Node = document.body
    for(const index of path) {
      const child = node.childNodes.item(index)
      if(!child) throw new RangeError(`Cannot find a widget at path [${path.join(", ")}]`)
      node = child
    }
    if(!(node instanceof Element) || node.localName !== localName || !this.isWidget(node)) {
      throw new Error("The selected widget changed before the change could be applied")
    }
    return node
  }

  /** Options and actions of the innermost installed widget in `path`. */
  getOptionsState(path: Element[]): WidgetOptionsState | null {
    const widget = [...path].reverse().find(element => document.body.contains(element) && this.isWidget(element))
    if(!widget) return null
    const locale = this.#locale()
    const {fields, buttons, groups: sections} = widgetControls(widget)
    const options = Object.entries(fields).map(([name, rawDeclaration]) => {
      const option = readWidgetOption(widget, name, rawDeclaration, locale)
      if(option.type === "reference" && !this.#observingReferences) {
        this.#observingReferences = true
        this.#observer?.observe(document.body, {childList: true, subtree: true, attributes: true, attributeOldValue: true, characterData: true})
      }
      return this.#referenceOption(widget, option)
    })
    const effects = widgetEffectDeclarations(widget)
    const effectState = effects.size ? inspectWidgetEffects(document.body, widget, this.isWidget) : undefined
    if(effectState) {
      this.#observingEffects = true
      const {choices, statuses} = effectState
      for(const [attribute, effect] of effects) {
        if(!this.#editableEffectAttribute(attribute)) continue
        const raw = widget.getAttribute(attribute)
        const reference = raw && parseWidgetEffectReference(raw)
        const value = reference ? widgetEffectReference(reference.id, reference.name) : raw
        const status = statuses?.get(attribute)
        const previous = this.#rejectedEffects.get(widget)?.get(attribute)
        const problem = previous && validateWidgetEffect(document.body, widget, attribute, previous, this.isWidget)
        if(previous && !problem) this.#rejectedEffects.get(widget)?.delete(attribute)
        const description = problem || status?.message
        // A saved link that the shape filter hides stays selectable, so the select shows it with its problem.
        const available = choices(effect)
        const listed = value && !available.some(choice => choice.value === value) ? [...available, {value, label: value}] : available
        options.push({
          ...widgetOptionState(attribute, {...effect, type: "select", placeholder: "Disconnected"}, value, locale),
          name: `${effectOptionPrefix}${attribute}`, attribute, choices: listed,
          ...(description ? {description} : {}),
        })
      }
    }
    const actions = Object.entries(buttons)
      .filter(([name]) => widgetMethod(widget, name))
      .map(([name, declaration]) => ({...widgetActionState(name, declaration, locale),
        ...(this.#runningActions.has(widget) ? {busy: true} : {}),
        ...(this.#actionErrors.get(widget)?.has(name) ? {error: this.#actionErrors.get(widget)!.get(name)} : {}),
      }))
    actions.push(...this.editor.features.board.structuralToolboxActions(widget))
    const groups = Object.entries(sections)
      .map(([name, declaration]) => widgetOptionGroupState(name, declaration, locale))
    const supported = this.editor.schema.get(widget)?.sharedData === true
    let grouping: WidgetGroupingRules | null = null, error: string | undefined
    if(supported) {
      try { grouping = readWidgetGrouping(widget) }
      catch(reason) { error = reason instanceof Error ? reason.message : String(reason) }
    }
    let mode: WidgetDataScope = "individual"
    try {
      const policy = effectiveDistribution(widget)
      const scope = widgetDataScope(widget, undefined, policy?.config.scope)
      if(!scope) throw new TypeError("Unknown widget data-scope")
      mode = scope
    }
    catch(reason) { error = reason instanceof Error ? reason.message : String(reason) }
    const data = supported ? scopedWidgetDataBlock(widget) : undefined
    return {path: pathFromNode(document.body, widget) ?? [], localName: widget.localName, options, actions,
      ...(groups.length ? {groups} : {}),
      ...(data ? {data: {type: "application/json", value: data.textContent ?? ""}} : {}),
      ...(supported ? {sharing: {widgetId: widget.id, mode, grouping, ...(error ? {error} : {})}} : {})}
  }

  /** Reference choices are projections of the current authored DOM, never an ID allocator. */
  #referenceOption(widget: Element, option: WidgetOptionState): WidgetOptionState {
    return widgetReferenceOption(widget, option, document.body, this.isWidget, document)
  }

  #permissionOption(widget: Element, name: string, raw: unknown) {
    if(name === "edit" || !isDeclarationMap(raw)) return null
    const declaration = widgetOptionDeclaration(widget, name, raw)
    const option = widgetOptionState(name, declaration, false, this.#locale())
    const attribute = option.attribute
    if(option.hidden || !attribute || !/^[a-z_][a-z0-9_.-]*$/i.test(attribute)
      || isUnsafeElementAttributeName(attribute) || isEditorOnlyElementAttribute(attribute)
      || ["style", "class", "is", "id", "contenteditable"].includes(attribute.toLowerCase())) return null
    return {...option, attribute, value: widget.hasAttribute(attribute)}
  }

  getPermissions(widget: Element): WidgetPermissionState[] {
    if(!this.isWidget(widget) || !document.body.contains(widget)) return []
    return Object.entries(widgetControls(widget).permissions).flatMap(([name, raw]) => {
      const option = this.#permissionOption(widget, name, raw)
      if(!option) return []
      const {label, description, disabled, readOnly, value} = option
      return [{name, label, description, disabled, readOnly, value}]
    })
  }

  setPermission(widget: Element, name: string, value: boolean) {
    if(this.editor.isEditingLocked || this.editor.options.reader || !this.isWidget(widget)
      || !document.body.contains(widget) || typeof value !== "boolean") return false
    const declarations = widgetControls(widget).permissions
    const option = Object.hasOwn(declarations, name) ? this.#permissionOption(widget, name, declarations[name]) : null
    if(!option || option.disabled || option.readOnly) return false
    if(option.value !== value) {
      const end = this.editor.doc.beginUndoGroup()
      try { widget.toggleAttribute(option.attribute, value) }
      finally { end() }
    }
    this.editor.postSelectionPath()
    return true
  }

  #sharingWidget(path: number[], localName: string, widgetId: string) {
    const widget = this.#widgetAt(path, localName)
    if(widget.id !== widgetId || !this.editor.schema.get(widget)?.sharedData) throw new Error("The shared widget changed before the change could be applied")
    return widget
  }

  #setDataScope(widget: Element, scope: WidgetDataScope) {
    const policy = effectiveDistribution(widget)
    if(policy) writeDistributionConfig(widget, {...policy.config, scope})
    else widget.setAttribute("data-scope", scope)
  }

  setSharing(widget: Element, enabled: boolean) {
    if(this.editor.isEditingLocked) return false
    this.#setDataScope(widget, enabled ? (readWidgetGrouping(widget) ? "group" : "all") : "individual")
    this.editor.doc.syncFromDOM()
    this.editor.postSelectionPath()
    return true
  }

  setGrouping(widget: Element, grouping: WidgetGroupingRules | null) {
    if(this.editor.isEditingLocked) return false
    const end = this.editor.doc.beginUndoGroup()
    try {
      const mode = widgetDataScope(widget, undefined, effectiveDistribution(widget)?.config.scope)
      writeWidgetGrouping(widget, grouping)
      if(mode === "group" || mode === "all") this.#setDataScope(widget, grouping ? "group" : "all")
      this.editor.doc.syncFromDOM()
    }
    finally { end() }
    this.editor.postSelectionPath()
    return true
  }

  async readGroupingContext(widget: Element): Promise<WidgetGroupingContext> {
    const data = this.editor.doc.widgetData
    if(!data.serverUrl) throw new Error("Offline: connect the document to load its participant roster")
    const endpoint = new URL("/api/widget-grouping/context", data.serverUrl.replace(/^ws/, "http"))
    endpoint.searchParams.set("document", data.documentId)
    endpoint.searchParams.set("widget", widget.id)
    if(data.sessionId) endpoint.searchParams.set("room", data.sessionId)
    const response = await fetch(endpoint, {credentials: "include"})
    if(response.status === 403) return {canManage: false, participants: [], groups: [], groupings: []}
    if(!response.ok) throw new Error(`Could not load the participant roster (${response.status})`)
    return await response.json() as WidgetGroupingContext
  }

  /** Writes an option to the widget's reflected attribute, so the change is
   * authored DOM. Property-only options are set on the instance. */
  setOption(widget: Element, name: string, value: WidgetOptionValue, notify = true) {
    if(this.editor.isEditingLocked || !document.body.contains(widget) || !this.isWidget(widget)) return false
    const declarations = widgetControls(widget).fields
    if(!Object.hasOwn(declarations, name) && name.startsWith(effectOptionPrefix)) {
      return this.#setEffect(widget, name.slice(effectOptionPrefix.length), value, notify)
    }
    const declaration = widgetOptionDeclaration(widget, name, declarations[name])
    if(!Object.hasOwn(declarations, name)) throw new TypeError(`The widget has no option '${name}'`)
    const option = this.#referenceOption(widget, widgetOptionState(name, declaration, value, this.#locale()))
    if(option.hidden || option.disabled || option.readOnly || !validWidgetOptionValue(option, value, widget)) return false
    if(option.attribute === null) {
      const instance = widget as unknown as Record<string, unknown>
      const end = this.editor.doc.beginUndoGroup()
      try {
        instance[name] = value
        const updated = instance.updateComplete as PromiseLike<unknown> | undefined
        if(updated && typeof updated.then === "function") {
          const close = () => {
            if(!this.#propertyUpdates.delete(close)) return
            clearTimeout(timeout)
            end()
            if(this.isEnabled) this.#queueOptionsRefresh()
          }
          const timeout = setTimeout(close, widgetOperationTimeout)
          this.#propertyUpdates.add(close)
          void Promise.resolve(updated).then(close, close)
        }
        else end()
      }
      catch(error) { end(); throw error }
    }
    else {
      const attribute = option.attribute
      if(isUnsafeElementAttributeName(attribute) || isEditorOnlyElementAttribute(attribute)
        || ["style", "class", "is"].includes(attribute.toLowerCase())) {
        throw new TypeError(`The ${attribute} attribute cannot be set as an option`)
      }
      const attributeValue = widgetOptionAttributeValue(option.type, value, option.multiple, option.inverted)
      if(attributeValue !== null && isUnsafeElementAttributeValue(attribute, attributeValue)) {
        throw new TypeError(`The ${attribute} option contains an unsafe URL`)
      }
      if(attributeValue === null) widget.removeAttribute(attribute)
      else widget.setAttribute(attribute, attributeValue)
    }
    if(notify) this.editor.postSelectionPath()
    return true
  }

  #editableEffectAttribute(attribute: string) {
    return !isUnsafeElementAttributeName(attribute) && !isEditorOnlyElementAttribute(attribute)
      && !["style", "class", "is", "id", "contenteditable"].includes(attribute)
  }

  #setEffect(widget: Element, attribute: string, value: WidgetOptionValue, notify: boolean) {
    if(this.editor.options.reader || !this.editor.allows("edit", widget) || !this.#editableEffectAttribute(attribute)
      || !widgetEffectDeclarations(widget).has(attribute) || value !== null && typeof value !== "string") return false
    if(value) {
      const problem = validateWidgetEffect(document.body, widget, attribute, value, this.isWidget)
      if(problem) {
        let rejected = this.#rejectedEffects.get(widget)
        if(!rejected) this.#rejectedEffects.set(widget, rejected = new Map())
        rejected.set(attribute, value)
        this.editor.postSelectionPath()
        return false
      }
    }
    this.#rejectedEffects.get(widget)?.delete(attribute)
    if((value || null) !== widget.getAttribute(attribute)) {
      const end = this.editor.doc.beginUndoGroup()
      try {
        if(value) widget.setAttribute(attribute, value)
        else widget.removeAttribute(attribute)
      }
      finally { end() }
    }
    if(notify) this.editor.postSelectionPath()
    return true
  }

  /** Runs a declared widget action as one undo step. Asynchronous actions
   * keep the step open until they settle or time out. */
  async runAction(widget: Element, name: string, confirmed = false, files?: File[]) {
    if(this.editor.isEditingLocked || !document.body.contains(widget) || !this.isWidget(widget) || !this.editor.allows("edit", widget)) return false
    if(name.startsWith("structural-action:")) return this.editor.features.board.runStructuralToolboxAction(widget, name)
    const declarations = widgetControls(widget).buttons
    const declaration = declarations[name]
    if(!Object.hasOwn(declarations, name)) throw new TypeError(`The widget has no action '${name}'`)
    const method = widgetMethod(widget, name)
    if(typeof method !== "function") throw new TypeError(`The widget action '${name}' is not a method`)
    const action = widgetActionState(name, declaration, this.#locale())
    if(action.hidden || action.disabled || action.confirm && confirmed !== true || this.#runningActions.has(widget)) return false
    if(files === undefined) this.#pendingFileAction?.cancel()
    if(action.type === "file") {
      if(!this.isEnabled) return false
      if(files === undefined) return this.#pickActionFiles(widget, name, action, method, confirmed)
      if(!files.length || !action.multiple && files.length !== 1 || !files.every(file => file instanceof File)) return false
    }
    else if(files !== undefined) return false
    this.#runningActions.add(widget)
    this.#actionErrors.get(widget)?.delete(name)
    this.editor.postSelectionPath()
    // A prepared import commits synchronously. Do not group unrelated edits
    // made while the widget reads a file into its undo step.
    const snapshot = () => clearEditorArtifacts(cloneInert(widget, true), [], this.isWidget)
    const signal = this.#actionLifetime.signal
    let end: (() => void) | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancel: (() => void) | undefined
    try {
      if(files && files.some(file => !acceptsWidgetFile(file, action.accept))) {
        throw new TypeError("Choose a file matching " + action.accept + ".")
      }
      const before = files && snapshot()
      end = this.editor.doc.beginUndoGroup()
      let result = files ? method.call(widget, files) : method.call(widget)
      if(files) { end(); end = undefined }
      if(result && typeof result.then === "function") {
        result = await Promise.race([result, new Promise<false>((resolve, reject) => {
          cancel = () => resolve(false)
          signal.addEventListener("abort", cancel, {once: true})
          timer = setTimeout(() => reject(new Error("The widget action timed out.")), widgetOperationTimeout)
        })])
      }
      if(signal.aborted) return false
      if(files && (result === null || result === false)) throw new Error("The file could not be imported into the selected widget.")
      if(before && typeof result === "function" || result instanceof File) {
        const current = widgetControls(widget).buttons
        const state = widgetActionState(name, current[name], this.#locale())
        if(!document.body.contains(widget) || this.editor.isEditingLocked || !this.editor.allows("edit", widget)
          || !Object.hasOwn(current, name) || !widgetActionAvailable(action, state)
          || widgetMethod(widget, name) !== method || before && !before.isEqualNode(snapshot())) {
          throw new Error("The widget changed before the file action finished.")
        }
        if(result instanceof File) return result
        end = this.editor.doc.beginUndoGroup()
        result.call(widget)
      }
      return true
    }
    catch(error) {
      const failure = widgetFailure(error, files ? "The file could not be imported into the selected widget." : "The action could not be completed.")
      let errors = this.#actionErrors.get(widget)
      if(!errors) this.#actionErrors.set(widget, errors = new Map())
      errors.set(name, failure.message)
      throw failure
    }
    finally {
      if(cancel) signal.removeEventListener("abort", cancel)
      clearTimeout(timer)
      this.#runningActions.delete(widget)
      end?.()
      if(this.isEnabled) this.editor.postSelectionPath()
    }
  }

  #pickActionFiles(widget: Element, name: string, action: WidgetActionState, method: unknown, confirmed: boolean) {
    const picker = document.createElement("input")
    picker.type = "file"
    picker.hidden = true
    picker.accept = action.accept ?? ""
    picker.multiple = action.multiple === true
    const id = widget.id
    const cancel = () => {
      picker.removeEventListener("change", change)
      picker.removeEventListener("cancel", cancel)
      picker.remove()
      if(this.#pendingFileAction === pending) this.#pendingFileAction = undefined
    }
    const pending = {widget, cancel}
    const change = () => {
      const files = Array.from(picker.files ?? [])
      const current = widgetActionState(name, widgetControls(widget).buttons[name], this.#locale())
      const valid = this.#pendingFileAction === pending && this.isEnabled && document.body.contains(widget)
        && widget.id === id && widgetMethod(widget, name) === method
        && widgetActionAvailable(action, current)
      cancel()
      if(valid && files.length) void this.runAction(widget, name, confirmed, files).catch(() => { /* runAction reports the error in inspector state. */ })
    }
    picker.addEventListener("change", change)
    picker.addEventListener("cancel", cancel)
    this.#pendingFileAction = pending
    this.editor.addAppendix(picker)
    try { picker.click() }
    catch(error) { cancel(); throw error }
    return true
  }

  /** Opens a file picker filtered for `media` / `accept` and returns a data URL, or `null` if cancelled or unreadable. */
  pickMediaURL(options: {media?: "image" | "audio" | "video", accept?: string} = {}, host?: Element): Promise<string | null> {
    if(!this.isEnabled || this.editor.isEditingLocked) return Promise.resolve(null)
    if(host && !this.editor.allows("edit", host)) return Promise.resolve(null)
    const accept = options.accept?.trim() || defaultMediaAccept(options.media)
    return new Promise<string | null>(resolve => {
      const picker = document.createElement("input")
      picker.type = "file"
      picker.hidden = true
      if(accept) picker.accept = accept
      let settled = false
      const finish = (value: string | null) => {
        if(settled) return
        settled = true
        this.#pendingMediaCancels.delete(onCancel)
        picker.removeEventListener("change", onChange)
        picker.removeEventListener("cancel", onCancel)
        picker.remove()
        resolve(value)
      }
      const onCancel = () => finish(null)
      const onChange = () => {
        const file = picker.files?.[0]
        if(!file) {
          finish(null)
          return
        }
        void readMediaFileAsDataUrl(file).then(finish, () => finish(null))
      }
      this.#pendingMediaCancels.add(onCancel)
      picker.addEventListener("change", onChange)
      picker.addEventListener("cancel", onCancel)
      this.editor.addAppendix(picker)
      try { picker.click() }
      catch { finish(null) }
    })
  }

  /** Finish local initialization and minimum-content repairs before sharing
   * the DOM batch. Remote deletions and undo use the same additive repair. */
  flushMutations(prefill = true) {
    this.#connectAddedWidgets(this.#observer?.takeRecords() ?? [], prefill)
  }

  readonly #handleMutations = (records: MutationRecord[]) => this.#connectAddedWidgets(records)

  #connectAddedWidgets(records: MutationRecord[], prefill = true) {
    // This can also run inside SharedDOMDoc's pre-sync hook. Close after the
    // current synchronization so draining the final mutations cannot reenter it.
    for(const [widget, close] of this.#transactions) {
      if(!document.body.contains(widget)) queueMicrotask(() => {
        if(!document.body.contains(widget)) close()
      })
    }
    if(this.#pendingFileAction && !document.body.contains(this.#pendingFileAction.widget)) this.#pendingFileAction.cancel()
    if(this.#observingReferences) this.#queueOptionsRefresh()
    for(const record of records) {
      if(record.attributeName === "contenteditable" && record.attributeNamespace === null && record.target instanceof Element) {
        const widget = record.target
        if(!document.body.contains(widget) || !this.isWidget(widget)) continue
        if(!this.editor.allows("edit", widget)) this.#clearEditable(widget)
        else if(record.oldValue && !widget.hasAttributeNS(null, "contenteditable")) widget.setAttributeNS(null, "contenteditable", "")
        continue
      }
      record.addedNodes.forEach(node => {
        if(!(node instanceof Element) || !document.body.contains(node)) return
        this.#connectWidget(node, prefill)
        node.querySelectorAll("*").forEach(element => this.#connectWidget(element, prefill))
      })
    }
    if(!this.editor.options.reader && !this.editor.isEditingLocked) {
      const changedWidgets = new Set(records.filter(record => record.type === "childList" && record.removedNodes.length
        && record.target instanceof Element && document.body.contains(record.target) && this.isWidget(record.target))
        .map(record => record.target as Element))
      for(const widget of changedWidgets) {
        try { this.#prefillContent(widget, new Set(), false) }
        catch { /* Unfillable or incompatible authored content remains intact. */ }
      }
    }
  }

  enable() {
    if(this.isEnabled) return
    if(this.#actionLifetime.signal.aborted) this.#actionLifetime = new AbortController()
    super.enable()
    const Observer = document.defaultView?.MutationObserver ?? MutationObserver
    this.#observer = new Observer(this.#handleMutations)
    this.#observer.observe(document.body, {childList: true, subtree: true, attributeOldValue: true, attributeFilter: ["contenteditable"]})
    this.refresh()
    this.#effects = mountWidgetEffects(document.body, {
      supports: this.isWidget,
      onChange: () => { if(this.#observingEffects) this.#queueOptionsRefresh() },
    })
  }

  disable() {
    if(!this.isEnabled) return
    if(this.#fullscreenWidget) clearPresentationState(this.#fullscreenWidget, "fullscreen-widget")
    this.#fullscreenWidget = null
    for(const close of this.#transactions.values()) close()
    for(const close of this.#propertyUpdates) close()
    this.#actionLifetime.abort()
    this.#observer?.disconnect()
    this.#observer = null
    this.#observingReferences = false
    this.#observingEffects = false
    this.#effects?.destroy()
    this.#effects = undefined
    this.#pendingFileAction?.cancel()
    for(const cancel of [...this.#pendingMediaCancels]) cancel()
    document.body.querySelectorAll('[contenteditable=""]').forEach(element => this.#clearEditable(element))
    super.disable()
  }
}
