import {hydrateWidgetGroupings, prepareWidgetGroupingsForSerialization, restoreWidgetGroupingClones} from "./widget-grouping-dom"
import {SharedDOMDoc, type EditingMutation} from "./domdoc"
import {isAuthoredMutation, isHTMLDetailsElement, restoreAuthoredDetailsState, setDocumentKeyboardInputMode, setEditorWidgetLookup} from "./editor-artifacts"
import {collectFeatureActions} from "./features"
import {editorFeatureNames, type EditorFeatures, type EditorExtensionFactory} from "./editor-features"
import { HistoryFeature } from "./features/history"
import { ManipulationFeature } from "./features/manipulation"
import { MarkFeature } from "./features/mark"
import { SelectionFeature } from "./features/selection"
import { ListFeature } from "./features/list"
import { TransformationFeature } from "./features/transformation"
import {CanvasFeature} from "./features/canvas"
import {isCanvasStartingView, type LoadSnapdom} from "./canvas-viewer.js"
import {SlidesFeature} from "./features/slides"
import {BoardFeature} from "./features/board"
import {boardLayoutRole, documentLayoutMode, layoutContainerOf, normalizePristineDocumentLayout, slideLayoutRole, type DocumentLayoutMode, type DocumentLayoutState} from "./document-layout"
import {flattenDocumentSections} from "./document-sections"
import {repairLayout} from "./layout-schema"
import { MediaFeature } from "./features/media"
import { WidgetFeature } from "./features/widget"
import { MigrationFeature } from "./features/migration"
import { TableFeature } from "./features/table"
import {stripOfficeTablePlaceholders} from "./table"
import { LayoutFeature } from "./features/layout"
import { GraphicFeature } from "./features/graphic"
import { MathFeature } from "./features/math"
import {mathRoot} from "./math"
import { HeadFeature } from "./features/head"
import {isFormElementType} from "./form"
import { DialogFeature } from "./features/dialog"
import {floatSideFromStyles} from "./element-styles"
import {batchPresentationStates, clearEditorPresentation, clearPresentationState, hasPresentationState, setPresentationState, trackPresentationStyles} from "./presentation-state.js"
import { Schema } from "./schema"
import { $, adoptStylesheet, atomicEditingContainer, clearEditorArtifacts, cloneInert, createStylesheet, findContainingBlock, focusedWidgetHost, getContainer, isAppendixInteraction, isContentfulWidget, isElement, isFormControlInteraction, isWidgetShadowInteraction, nodeAtPath, pathFromNode, plainTextFromDOM, removeEditorMarker, textOffsetIn, textPointAtOffset } from "./utility"
import {canonicalMarkName, isMarkElement, normalizeEditingContent, stripExcludedMarks} from "./marks"
import {
  editorFrameControlMessage,
  executeCompleteEvent,
  executeFailureEvent,
  markStateChangeEvent,
  commentStateChangeEvent,
  commentReviewRequestEvent,
  proofreadingStateChangeEvent,
  proofreadingDictionaryAddEvent,
  type ProofreadingState,
  selectionChangeEvent,
  attachmentConfirmationEvent,
  mediaSearchRequestEvent,
  shapeKeyboardInputEvent,
  textKeyboardRequestEvent,
  presenceChangeEvent,
  documentHeadStateChangeEvent,
  historyStateChangeEvent,
  undoStateChangeEvent,
  type UndoState,
  type PresenceUser,
  type SelectionChangeDetail,
  type SelectionGap,
  type SelectionPathItem,
  type SelectionPathSection,
  type SerializedError,
  type VersionHistoryState,
} from "./editor-bridge"
import { getElementPresentation, isLineBreakElement, imageMapPopupImage, popupDisplayToggle, popupElementRole } from "./element-names"
import type {DocumentBlobAsset, EditorStateSnapshot} from "./editor-state"
import editorStyleString from "./editor.css?raw"
import listMarkerStyleString from "./document-list-markers.css?raw"
import * as Y from "yjs"
import {offlineAssetsId, offlinePackageStyleAttribute, originalPackageEntriesAttribute, originalURLAttribute, serializeDoctype, type HTMLDocumentParts} from "./serialization-primitives"
import type {DocumentHeadState} from "./document-head"
import {upgradeBundledDocumentThemes} from "./document-themes"
import {getSectionOption, isSectionElement} from "./sections"
import {getDocumentRoot, isSoleDocumentContent, isViewportDocument} from "./document-template"
import {applyIframeSandboxPolicy, stripActiveContent} from "./active-content"
import {elementAttributeState, elementAttributeTargetId} from "./element-attributes"
import {tokenize as tokenizeCSS, TokenType} from "@csstools/css-tokenizer"
import {runtimeDocumentBaseURL} from "./document-base-url"
import {dataURLText, localWebsiteHTML, prepareWebsiteFrames} from "./website-sandbox"

async function hasOfflineModuleImports(source: string) {
  // The standalone reader cannot export offline packages.
  if(import.meta.env.MODE !== "reader") {
    const {parse} = await import("es-module-lexer/js")
    return parse(source)[0].length > 0
  }
  throw new Error("Offline export is unavailable in this editing session")
}

const editorStylesheet = createStylesheet(editorStyleString + "\n" + listMarkerStyleString)
trackPresentationStyles(document, editorStylesheet)
const appendixStylesheet = createStylesheet(`
  :where(:host > :not(slot):not(.◆fullscreen-appendix), .◆fullscreen-appendix > :not(slot)) {
    user-select: none;
    -webkit-user-select: none;
  }

  .◆fullscreen-appendix:modal {
    position: fixed;
    inset: 0;
    width: 100vw;
    height: 100dvh;
    max-width: none;
    max-height: none;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    border: 0;
    overflow: visible;
    background: transparent;
    color: inherit;
    font: inherit;
    pointer-events: none;
  }

  .◆fullscreen-appendix::backdrop { background: transparent; pointer-events: none; }
  :where(.◆fullscreen-appendix > *) { pointer-events: auto; }

  /* Keep authored content in the modal's flat tree, without painting the rest
     of the document above fullscreen. Native top-layer elements escape this
     clip, including fullscreen targets inside widget shadow roots. */
  .◆fullscreen-appendix:not(.◆fullscreen-document) > slot {
    display: block;
    position: fixed;
    inset: 0;
    clip-path: inset(50%);
    visibility: hidden;
  }

  input, textarea, select,
  [contenteditable=""], [contenteditable="true" i], [contenteditable="plaintext-only" i] {
    user-select: text;
    -webkit-user-select: text;
  }

  @keyframes blink {
    50% { opacity: 0; }
  }

  .◆ai-review-toolbar {
    box-sizing: border-box;
    display: flex;
    position: fixed;
    z-index: 2147483647;
    pointer-events: auto;
    right: 1rem;
    bottom: 1rem;
    left: 1rem;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    max-width: 46rem;
    margin-inline: auto;
    padding: 0.75rem;
    border: 1px solid #c4b5fd;
    border-radius: 0.75rem;
    color: #2e1065;
    background: rgb(250 245 255 / 97%);
    box-shadow: 0 1rem 2.5rem rgb(46 16 101 / 24%);
    font: 14px/1.35 system-ui, sans-serif;
  }

  .◆ai-review-copy {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .◆ai-review-copy span {
    overflow: hidden;
    color: #6b21a8;
    font-size: 0.82em;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .◆ai-review-actions {
    display: flex;
    flex: 0 0 auto;
    gap: 0.5rem;
  }

  .◆ai-review-actions button {
    min-height: 2.25rem;
    padding: 0.35rem 0.8rem;
    border: 1px solid #7c3aed;
    border-radius: 0.45rem;
    color: #5b21b6;
    background: #fff;
    font: inherit;
    font-weight: 650;
    cursor: pointer;
  }

  .◆ai-review-actions button[data-action="accept"] {
    color: #fff;
    background: #7c3aed;
  }

  .◆ai-review-actions button:focus-visible {
    outline: 3px solid #a78bfa;
    outline-offset: 2px;
  }

`)
const lockedAppendixStylesheet = createStylesheet(`
  :is(:host, .◆fullscreen-appendix) > :not(slot):not(.◆fullscreen-appendix):not(.◆ai-review-toolbar) { display: none !important; }
`)

/** DOMEditor
 * Core (transactions, schema, communication)
 * Basic manipulation (insert, replace, delete, split, join, lift)
 * Text-specific functions (add mark, update mark, remove mark)
 * Selection (set selection, move selection, extend selection)
 * Transformation (scale, rotate, translate)
 * History and state (undo, redo, restore, save, load, reload)
 * Versioned elements with dependencies, including editor (add script/style/template, update script/style/template, remove script/style/template)
 * Live sessions including collaboration and analytics (start session, stop session)
 */

export type DOMEditorOptions = {
  widgets?: import("./schema").WidgetSchemaDefinition[]
  /** Reader sessions use the same features, with author-controlled capabilities. */
  reader?: {
    allows: (permission: import("./distribution.js").DistributionPermission | "select", element: Element) => boolean
  }
  bundleOfflineModules?: typeof import("./offline-module-bundler").bundleOfflineModules
  loadCanvasSnapdom?: LoadSnapdom
  appendSerializedAssets?: (root: HTMLDocumentParts, packages: import("./packages").WebWriterPackage[], importMap?: import("@jspm/import-map").IImportMap | null) => void
  widgetData?: import("./widget-data").WidgetDataOptions
  syncUrl?: string
  initialState?: EditorStateSnapshot
  bridgeNonce?: string
  documentReplicaId?: string
  bridgeOrigin?: string
  accessibilityReviewEnabled?: boolean
  touchKeyboard?: boolean
}

type HostDocumentState = {
  designMode: string
  inert: boolean
}

type DocumentEditorSession = {
  state: HostDocumentState
  hadEditorStylesheet: boolean
  initialAppendix: ShadowRoot | null
  hadAppendixStylesheet: boolean
  hadDefaultSlot: boolean
  createdDefaultSlot: HTMLSlotElement | null
}

const documentEditorSessions = new WeakMap<Document, DocumentEditorSession>()


type FeatureActions<F extends keyof DOMEditor["features"]> = NonNullable<DOMEditor["features"][F]["actions"]>
type FeatureAction<F extends keyof DOMEditor["features"]> = {
  [K in keyof FeatureActions<F>]: FeatureActions<F>[K] extends (...args: infer Parameters) => unknown
    ? Parameters[0]
    : never
}[keyof FeatureActions<F>]
export type EditingAction = {
  [F in keyof DOMEditor["features"]]: FeatureAction<F>
}[keyof DOMEditor["features"]]
type EditingActionHandler<T extends EditingAction["type"]> = {
  [F in keyof DOMEditor["features"]]: string extends keyof FeatureActions<F>
    ? never
    : T extends keyof FeatureActions<F> ? FeatureActions<F>[T] : never
}[keyof DOMEditor["features"]]
type DynamicActionHandler = (action: EditingAction) => unknown

/** Orchestrates the one live editor for the current browser document. Feature
 * listeners, authored selection, and the BODY shadow appendix are document-
 * global, so a second active instance is rejected until the first is destroyed. */
export class DOMEditor {

  doc: SharedDOMDoc
  parser = new DOMParser()
  schema = new Schema()
  readonly #originalDocumentState = {
    designMode: document.designMode,
    inert: document.body.inert,
  }
  readonly #initialAppendix = document.body.shadowRoot
  readonly #hadEditorStylesheet = document.adoptedStyleSheets.includes(editorStylesheet)
  readonly #hadAppendixStylesheet = this.#initialAppendix?.adoptedStyleSheets.includes(appendixStylesheet) ?? false
  readonly #hadDefaultSlot = Boolean(this.#initialAppendix && Array.from(this.#initialAppendix.children).some(element => (
    element.localName === "slot" && !element.hasAttribute("name")
  )))
  readonly #appendixElements = new Set<WeakRef<Element>>()
  #createdDefaultSlot: HTMLSlotElement | null = null
  #defaultAppendixSlotNode: HTMLSlotElement | null = null
  #fullscreenAppendix: HTMLDialogElement | null = null
  #fullscreenAppendixTarget: Element | null = null
  #fullscreenAppendixObserver: MutationObserver | null = null
  #documentSession: DocumentEditorSession | null = null
  #bodySchemaObserver: MutationObserver | null = null
  #destroyed = false

  features: EditorFeatures

  readonly #actionHandlers: ReturnType<typeof collectFeatureActions>

  ignoreAttrs: string[] = []
  ignoreClasses = ["◆"]

  readonly #editingLocks = new Set<unknown>()
  readonly #blockedEditingEventTypes = [
    "beforeinput", "input", "keydown", "paste", "cut", "drop", "compositionstart",
  ] as const
  #editingState: {
    designMode: string
    bodyInert: boolean
    slotInert: boolean
  } | null = null
  readonly #bridgeNonce: string
  readonly #bridgeOrigin: string
  readonly #coarsePointer = window.matchMedia("(pointer: coarse)")

  readonly #blockEditingInteraction = (event: Event) => {
    const path = event.composedPath()
    if(!this.#editingLocks.size || !path.includes(document.body) || isAppendixInteraction(event)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  get isEditingLocked() {
    return this.#editingLocks.size > 0
  }

  hasEditingLock(owner: unknown) {
    return this.#editingLocks.has(owner)
  }

  /** Disables local authored-DOM interaction while keeping editor-owned UI
   * in BODY's shadow appendix available. Multiple features may hold locks. */
  lockEditing(owner: unknown, {keepEditingMode = false} = {}) {
    if(this.#editingLocks.has(owner)) return
    if(this.#editingLocks.size === 0) {
      const slot = this.defaultAppendixSlot
      this.#editingState = {
        designMode: document.designMode,
        bodyInert: document.body.inert,
        slotInert: slot.inert,
      }
      this.#blockedEditingEventTypes.forEach(type => {
        document.addEventListener(type, this.#blockEditingInteraction, true)
      })
      if(!keepEditingMode) document.designMode = "off"
      document.body.inert = false
      slot.inert = !keepEditingMode
      setPresentationState(document.body, "editing-locked")
      adoptStylesheet(this.appendix, lockedAppendixStylesheet)
      if(document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
        document.activeElement.blur()
      }
    }
    this.#editingLocks.add(owner)
  }

  unlockEditing(owner: unknown) {
    if(!this.#editingLocks.delete(owner) || this.#editingLocks.size > 0) return
    this.#blockedEditingEventTypes.forEach(type => {
      document.removeEventListener(type, this.#blockEditingInteraction, true)
    })
    const state = this.#editingState
    this.#editingState = null
    if(!state) return
    this.defaultAppendixSlot.inert = state.slotInert
    document.body.inert = state.bodyInert
    document.designMode = state.designMode
    clearPresentationState(document.body, "editing-locked")
    const appendix = this.appendix
    appendix.adoptedStyleSheets = appendix.adoptedStyleSheets.filter(sheet => sheet !== lockedAppendixStylesheet)
  }


  getActionHandler<T extends EditingAction["type"]>(key: T): EditingActionHandler<T>
  getActionHandler(key: string): DynamicActionHandler | undefined
  getActionHandler(key: string): DynamicActionHandler | undefined {
    // Each stored function accepts the action matching its registered key.
    return this.#actionHandlers.get(key) as DynamicActionHandler | undefined
  }

  /** Nonce for package assets explicitly trusted by the host editor. */
  get trustedScriptNonce() {
    return this.#bridgeNonce
  }

  /** Merges adjacent text nodes in the elements surrounding the given nodes
   * and the current selection. The explicit nodes cover command operations
   * whose original selection may have been replaced or moved. */
  normalizeSurroundingElements(...nodes: (Node | null | undefined)[]) {
    const selection = document.getSelection()
    const savedSelection = selection?.anchorNode instanceof Text && selection.focusNode instanceof Text
      ? {
          anchor: this.saveTextPoint(selection.anchorNode, selection.anchorOffset),
          focus: this.saveTextPoint(selection.focusNode, selection.focusOffset),
        }
      : null
    const elements = new Set<Element>()
    const captionRoots = new Set<Element>()
    for(const node of [
      ...nodes,
      selection?.anchorNode,
      selection?.focusNode,
    ]) {
      if(!node) continue
      const rawElement = node instanceof Element ? node : node.parentElement
      const captionRoot = rawElement?.closest("figure:not([is])") ?? rawElement?.closest("caption:not([is]), figcaption:not([is])")
      if(captionRoot?.isConnected && !atomicEditingContainer(captionRoot, this.schema)) captionRoots.add(captionRoot)
      const element = getContainer(node)
      if(isElement(element) && element !== document.body && element !== document.documentElement
        && element !== getDocumentRoot() && element.isConnected) elements.add(element)
    }
    const captionReplacements = new Map<Element, Element>()
    for(const root of captionRoots) {
      for(const [node, replacement] of this.schema.enforceCaptions(root)) captionReplacements.set(node, replacement)
    }
    elements.forEach(element => {
      for(const [node, replacement] of this.schema.enforceCaptions(element)) captionReplacements.set(node, replacement)
      normalizeEditingContent(captionReplacements.get(element) ?? element)
    })
    this.features.list.ensureDetailsSummaries(elements)
    if(this.#ensureDocumentContent()) return
    if(selection && savedSelection) {
      for(const point of [savedSelection.anchor, savedSelection.focus]) {
        if(point.element) point.element = captionReplacements.get(point.element) ?? point.element
      }
      const anchor = this.restoreTextPoint(savedSelection.anchor)
      const focus = this.restoreTextPoint(savedSelection.focus)
      if(anchor && focus && (selection.anchorNode !== anchor[0] || selection.anchorOffset !== anchor[1]
        || selection.focusNode !== focus[0] || selection.focusOffset !== focus[1])) {
        selection.setBaseAndExtent(anchor[0], anchor[1], focus[0], focus[1])
      }
    }
  }

  private saveTextPoint(node: Node, offset: number) {
    if(!(node instanceof Text) || !node.parentElement) {
      return {node, offset}
    }
    const element = getContainer(node)
    return {element, textOffset: textOffsetIn(element, node, offset)!}
  }

  private restoreTextPoint(point: {node: Node, offset: number} | {element: Element, textOffset: number}): [Node, number] | null {
    if("element" in point) {
      if(!point.element.isConnected) return null
      return textPointAtOffset(point.element, point.textOffset)
    }
    if(!point.node.isConnected) return null
    const maxOffset = point.node instanceof Text? point.node.length: point.node.childNodes.length
    return [point.node, Math.min(point.offset, maxOffset)]
  }

  private cleanupUnregisteredAppendix() {
    this.#appendixElements.forEach(reference => reference.deref()?.remove())
    this.#appendixElements.clear()
    const appendix = document.body.shadowRoot
    if(appendix && !this.#hadAppendixStylesheet) {
      appendix.adoptedStyleSheets = appendix.adoptedStyleSheets.filter(sheet => sheet !== appendixStylesheet)
    }
    if(this.#initialAppendix && !this.#hadDefaultSlot && this.#createdDefaultSlot?.parentNode === this.#initialAppendix) {
      this.#createdDefaultSlot.remove()
    }
  }

  private registerDocumentSession() {
    if(documentEditorSessions.has(document)) {
      throw new Error("Only one DOMEditor can be active in a document")
    }
    const session = {
      state: {...this.#originalDocumentState},
      hadEditorStylesheet: this.#hadEditorStylesheet,
      initialAppendix: this.#initialAppendix,
      hadAppendixStylesheet: this.#hadAppendixStylesheet,
      hadDefaultSlot: this.#hadDefaultSlot,
      createdDefaultSlot: this.#createdDefaultSlot,
    }
    documentEditorSessions.set(document, session)
    this.#documentSession = session
  }

  private releaseDocumentSession() {
    const session = this.#documentSession
    this.#documentSession = null
    if(!session || documentEditorSessions.get(document) !== session) return
    documentEditorSessions.delete(document)
    setEditorWidgetLookup(document)
    document.body.inert = session.state.inert
    document.designMode = session.state.designMode
    if(!session.hadEditorStylesheet) {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter(sheet => sheet !== editorStylesheet)
    }
    const appendix = document.body.shadowRoot
    if(appendix && !session.hadAppendixStylesheet) {
      appendix.adoptedStyleSheets = appendix.adoptedStyleSheets.filter(sheet => sheet !== appendixStylesheet)
    }
    // A ShadowRoot cannot be detached. Keep its default slot when the editor
    // created the root, otherwise authored light-DOM children would disappear.
    // For a pre-existing appendix, remove only the slot this editor added.
    if(session.initialAppendix && !session.hadDefaultSlot
      && session.createdDefaultSlot?.parentNode === session.initialAppendix) {
      session.createdDefaultSlot.remove()
    }
  }

  #touchKeyboardEnabled = false
  get touchKeyboardActive() {
    return this.#touchKeyboardEnabled && [document.documentElement, document.body]
      .every(host => host.getAttribute("inputmode")?.toLowerCase() === "none")
  }

  setTouchKeyboardPreference(enabled: boolean) {
    if(this.options.reader || this.#destroyed) return
    this.options.touchKeyboard = enabled
    this.#touchKeyboardEnabled = enabled
    if(enabled) document.addEventListener("pointerdown", this.#refreshKeyboardInputMode, true)
    else document.removeEventListener("pointerdown", this.#refreshKeyboardInputMode, true)
    this.#refreshKeyboardInputMode()
  }

  setTouchKeyboardEnabled(enabled: boolean) {
    if(!this.options.touchKeyboard || this.options.reader || this.#destroyed) return
    this.#touchKeyboardEnabled = enabled
    this.#refreshKeyboardInputMode()
  }

  // Recheck authored or remotely replaced attributes before native tap focus.
  #refreshKeyboardInputMode = (event?: PointerEvent) => {
    const origin = event?.composedPath()[0]
    const authoredMode = origin instanceof Element && origin.closest(':is(input, textarea, [contenteditable]):not([contenteditable="false" i])[inputmode]:not([inputmode="none" i])')
    setDocumentKeyboardInputMode(document, this.#touchKeyboardEnabled && !authoredMode)
  }

  readonly options: Omit<DOMEditorOptions, "initialState">
  documentReplicaSequence?: number

  constructor({initialState, ...options}: DOMEditorOptions = {}, extensions?: EditorExtensionFactory) {
    this.options = options
    const registry = {
      "head": new HeadFeature(this),
      "math": new MathFeature(this),
      "history": new HistoryFeature(this),
      "list": new ListFeature(this),
      "table": new TableFeature(this),
      "layout": new LayoutFeature(this),
      "canvas": new CanvasFeature(this),
      "slides": new SlidesFeature(this),
      "board": new BoardFeature(this),
      "manipulation": new ManipulationFeature(this),
      "transformation": new TransformationFeature(this),
      "graphic": new GraphicFeature(this),
      "dialog": new DialogFeature(this),
      "selection": new SelectionFeature(this),
      "mark": new MarkFeature(this),
      "media": new MediaFeature(this),
      "widget": new WidgetFeature(this),
      "migration": new MigrationFeature(this),
      ...extensions?.(this),
    }
    const features = Object.fromEntries(editorFeatureNames.flatMap(name => name in registry
      ? [[name, registry[name as keyof typeof registry]]] : []))
    // Unsupported authoring extensions are absent from the reader's module graph.
    // Fail explicitly if a caller tries to use an author-only command in that mode.
    for(const name of ["dependency", "state", "template", "distribution", "insertion", "placeholder", "comment", "attribution", "proofreading", "collaboration"]) if(!(name in features)) {
      Object.defineProperty(features, name, {get: () => { throw new Error(`${name} is unavailable in this editing session`) }})
    }
    this.features = features as EditorFeatures
    this.schema.extendWidgets(options.widgets ?? [])
    this.#actionHandlers = collectFeatureActions(Object.values(this.features))
    hydrateWidgetGroupings(document)
    this.#bridgeNonce = options.bridgeNonce ?? globalThis.crypto?.randomUUID?.() ?? `bridge-${Date.now()}-${Math.random()}`
    this.#bridgeOrigin = options.bridgeOrigin && options.bridgeOrigin !== "null"
      ? options.bridgeOrigin
      : window.location.origin
    let syncUrl: URL | undefined
    if(options.syncUrl) {
      try {
        syncUrl = new URL(options.syncUrl)
        if(syncUrl.protocol !== "ws:" && syncUrl.protocol !== "wss:") {
          throw new TypeError("The collaboration URL must use ws: or wss:")
        }
      }
      catch(error) {
        this.cleanupUnregisteredAppendix()
        throw error
      }
    }
    const initialYDoc = initialState?.update?.length ? new Y.Doc() : undefined
    if(initialYDoc && initialState) {
      try {
        const {update} = initialState
        Y.applyUpdate(initialYDoc, update instanceof Uint8Array ? update : Uint8Array.from(update))
      }
      catch(error) {
        initialYDoc.destroy()
        this.cleanupUnregisteredAppendix()
        throw new TypeError("The initial editor state contains an invalid Yjs update", {cause: error})
      }
    }
    try {
      this.registerDocumentSession()
      setEditorWidgetLookup(document, this.features.widget.isWidget)
    }
    catch(error) {
      initialYDoc?.destroy()
      this.cleanupUnregisteredAppendix()
      throw error
    }
    try {
      flattenDocumentSections(document.body)
      repairLayout(document.body)
      this.restoreMediaAssets(initialState?.assets ?? [])
      if(!initialYDoc) this.restoreMediaURLs(document)
      if(!options.reader) this.features.proofreading.setAccessibilityReviewEnabled(options.accessibilityReviewEnabled === true)
      adoptStylesheet(document, editorStylesheet)
      if(options.reader) document.designMode = "off"
      const DocumentMutationObserver = document.defaultView?.MutationObserver ?? MutationObserver
      this.#bodySchemaObserver = new DocumentMutationObserver(this.#handleBodySchemaChanges)
      this.#bodySchemaObserver.observe(document.body, {
        childList: true, subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ["contenteditable", "is", "style", "class"],
      })
      this.#bodySchemaObserver.observe(document.head, {
        childList: true, subtree: true, characterData: true, attributes: true,
      })
      if(!initialYDoc && !options.reader) this.#ensureDocumentContent()
      const beforeSyncFromDOM = (local: boolean, records?: readonly MutationRecord[]) => {
        const structureChanged = !records?.length || records.some(record => record.type === "childList" || record.type === "attributes"
          && ["class", "is", "popover", "popovertarget", "role"].includes(record.attributeName ?? ""))
        const layoutTextChanged = records?.some(record => {
          if(record.type !== "characterData") return false
          const container = layoutContainerOf(record.target.parentElement)
          return container !== null && container !== "card"
        })
        if(structureChanged || layoutTextChanged) {
          const selection = document.getSelection()
          const anchor = selection?.anchorNode, focus = selection?.focusNode
          const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
          const flattened = structureChanged && flattenDocumentSections(document.body)
          const repaired = repairLayout(document.body)
          if((flattened || repaired) && selection && anchor?.isConnected && focus?.isConnected
            && (selection.anchorNode !== anchor || selection.focusNode !== focus)) {
            selection.setBaseAndExtent(anchor, Math.min(anchorOffset, anchor instanceof CharacterData ? anchor.length : anchor.childNodes.length),
              focus, Math.min(focusOffset, focus instanceof CharacterData ? focus.length : focus.childNodes.length))
          }
        }
        if(options.reader) return
        this.features.widget.flushMutations(local)
        // The repairs below each query the whole document. Typed text can only
        // empty or fill a disclosure or popup that contains it; it cannot move
        // attribution, add frames or change any other structure they read.
        if(records?.length && records.every(record => record.type === "characterData"
          && !record.target.parentElement?.closest("details, [popover], .ww-popup"))) return
        this.features.attribution.normalize()
        this.features.list.ensureDetailsBodyContent()
        this.features.dialog.ensurePopupContent()
        applyIframeSandboxPolicy(document.body, [this.#bridgeOrigin])
      }
      if(syncUrl) {
        const sessionId = syncUrl.searchParams.get("session") ?? syncUrl.pathname.split("/").filter(Boolean).at(-1)
        this.doc = new SharedDOMDoc(syncUrl.origin, sessionId, this.ignoreAttrs, this.ignoreClasses, {
          connectionParams: Object.fromEntries([...syncUrl.searchParams].filter(([key]) => key !== "session")),
          documentPermalinks: !options.reader,
          ensureAuthoredIds: !options.reader,
          beforeSyncFromDOM,
          canRemoveMinimumContentRepair: (element, repairs) => this.features.widget.canRemoveMinimumContentRepair(element, repairs),
          widgetData: {...options.widgetData, documentId: options.widgetData?.documentId ?? initialState?.widgetDataDocumentId},
          supportsWidgetData: widget => this.schema.get(widget)?.sharedData === true,
          ...(initialYDoc ? {ydoc: initialYDoc} : {}),
        })
      }
      else {
        this.doc = new SharedDOMDoc(undefined, undefined, this.ignoreAttrs, this.ignoreClasses, {
          documentPermalinks: !options.reader,
          ensureAuthoredIds: !options.reader,
          beforeSyncFromDOM,
          canRemoveMinimumContentRepair: (element, repairs) => this.features.widget.canRemoveMinimumContentRepair(element, repairs),
          widgetData: {...options.widgetData, documentId: options.widgetData?.documentId ?? initialState?.widgetDataDocumentId},
          supportsWidgetData: widget => this.schema.get(widget)?.sharedData === true,
          ...(initialYDoc ? {ydoc: initialYDoc} : {}),
        })
      }
      if(initialYDoc && this.restoreMediaURLs(document)) this.doc.syncFromDOM(this)
      if(!options.reader) this.#ensureDocumentContent()
      // Gecko inserts a bare <br> when designMode starts on an empty body.
      // Establish the default paragraph before enabling native editing.
      if(options.touchKeyboard) this.setTouchKeyboardPreference(true)
      if(!options.reader) document.designMode = "on"
      // Run before feature listeners, including events retargeted from widgets.
      window.addEventListener("fullscreenchange", this.#syncFullscreenAppendix, true)
      Object.entries(this.features)
        .filter(([name]) => !options.reader || !["dependency", "state", "head", "template", "distribution", "history", "placeholder", "comment", "attribution", "proofreading", "collaboration", "migration"].includes(name))
        .forEach(([, feat]) => feat.enable())
      this.#syncFullscreenAppendix()
      document.addEventListener("input", this.#handleInput)
      document.addEventListener("selectionchange", this.handleSelectionChange)
      if(initialState?.selection) this.doc.restoreSelection(initialState.selection)
      else this.doc.updateLocalSelection()
      this.postMarkState()
      this.postCommentState()
      this.postSelectionPath()
      document.addEventListener("copy", this.#onCopy)
      if(!options.reader) window.addEventListener("message", this.handleMessage)
      window.addEventListener("resize", this.handleLayoutResize)
    }
    catch(error) {
      try {
        this.destroy()
      }
      catch {
        // Preserve the initialization failure after best-effort teardown.
      }
      throw error
    }
  }

  /** Assets are supplied by the authoring host; saved readers do not import it. */
  appendSerializedAssets(root: HTMLDocumentParts, packages: import("./packages").WebWriterPackage[], importMap?: import("@jspm/import-map").IImportMap | null) {
    this.options.appendSerializedAssets?.(root, packages, importMap)
  }

  allows(permission: import("./distribution.js").DistributionPermission | "select", element: Element | null | undefined) {
    if(permission === "move" && element && this.schema.get(element).movable === false) return false
    if(!this.options.reader) return true
    if(!element?.isConnected || !this.options.reader.allows(permission, element)) return false
    return !["move", "delete"].includes(permission) || Array.from(element.querySelectorAll("*")).every(child => this.options.reader!.allows(permission, child))
  }

  /** Resolve capabilities against the live selection, including capture and ranges. */
  allowsSelection(permission: import("./distribution.js").DistributionPermission | "select") {
    if(!this.options.reader && permission !== "move") return true
    if($.isMultiElementSelection) return $.selectedElements.every(element => this.allows(permission, element))
    const selected = this.features.selection.captureSelectedElement ?? this.features.selection.selectedSectionElement ?? $.selectedElement
    if(selected) return this.allows(permission, selected)
    const selection = document.getSelection()
    if(!selection?.rangeCount) return false
    const range = selection.getRangeAt(0)
    const start = getContainer(range.startContainer), end = getContainer(range.endContainer)
    if(!this.allows(permission, start) || !this.allows(permission, end)) return false
    // A range can cross a denying descendant while both endpoints are allowed.
    return Array.from(getContainer(range.commonAncestorContainer).querySelectorAll("*")).every(element =>
      !range.intersectsNode(element) || this.allows(permission, element))
  }

  allowsFeatureEvent(feature: import("./features").EditorFeature, event: Event) {
    if(!this.options.reader || feature.readerPermission === "view") return true
    if(feature === this.features.widget && ["ww-transactionstart", "ww-transactionend"].includes(event.type)) return true
    const target = event.target instanceof Element ? event.target : event.target instanceof Node ? event.target.parentElement : null
    if(feature.readerPermission === "select") {
      // Release/cleanup events must still finish a gesture outside its region.
      if(["pointerup", "pointermove", "mousemove", "pointercancel", "mouseup", "dragend", "dragleave", "lostpointercapture"].includes(event.type)) return true
      if(isAppendixInteraction(event)) return this.allowsSelection("select")
      return target && document.body.contains(target) ? this.allows("select", target) : this.allowsSelection("select")
    }
    if(isWidgetShadowInteraction(event, this.schema) || isFormControlInteraction(event)) return false
    if(["dragstart", "dragover", "drop", "dragend", "dragleave"].includes(event.type)) {
      // Drop previews replace the native selection with the destination gap.
      // Authorization continues to belong to the connected source of the drag.
      const source = this.features.manipulation.draggedElement
      return source ? this.allows("move", source) : this.allowsSelection("move")
    }
    const key = event instanceof KeyboardEvent ? event.key : ""
    const inputType = event instanceof InputEvent ? event.inputType : ""
    const removing = ["Backspace", "Delete"].includes(key) || inputType.startsWith("delete") || event.type === "cut"
    const whole = this.features.selection.captureSelectedElement ?? this.features.selection.selectedSectionElement ?? $.selectedElement
    return this.allowsSelection(removing && whole ? "delete" : "edit")
  }

  #handleInput = (ev: Event) => {
    if(isAppendixInteraction(ev) || isWidgetShadowInteraction(ev, this.schema) || isFormControlInteraction(ev)) return
    this.#wrapBodyInputText()
    this.normalizeSurroundingElements(ev.target instanceof Node ? ev.target : undefined)
  }

  /** Native editing can leave text beside the restored initial paragraph.
   * Repair only these text runs, retaining their nodes and selection points. */
  #wrapBodyInputText() {
    if(documentLayoutMode() !== "document") return
    const selection = document.getSelection()
    const anchor = selection?.anchorNode, focus = selection?.focusNode
    const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
    const moved = new Set<Node>()
    let run: Text[] = []
    const wrap = () => {
      if(run.some(node => node.data.trim())) {
        const paragraph = document.createElement("p")
        run[0].before(paragraph)
        paragraph.append(...run)
        run.forEach(node => moved.add(node))
      }
      run = []
    }
    for(const node of Array.from(document.body.childNodes)) {
      if(node instanceof Text) run.push(node)
      else wrap()
    }
    wrap()
    if(selection && anchor?.isConnected && focus?.isConnected && (moved.has(anchor) || moved.has(focus))) {
      const currentAnchor = moved.has(anchor) ? anchor : selection.anchorNode
      const currentFocus = moved.has(focus) ? focus : selection.focusNode
      if(currentAnchor?.isConnected && currentFocus?.isConnected) selection.setBaseAndExtent(
        currentAnchor, moved.has(anchor) ? anchorOffset : selection.anchorOffset,
        currentFocus, moved.has(focus) ? focusOffset : selection.focusOffset,
      )
    }
  }

  #handleBodySchemaChanges = (mutations: MutationRecord[]) => {
    // Selection markers do not change authored flow. Head resources still
    // require a check because their CSS can reposition every body child.
    if(mutations.some(mutation => document.head.contains(mutation.target) || isAuthoredMutation(mutation))
      && !this.features.table.deferResizeMutationWork(mutations, "checkContent", this.#checkContentAfterResize)) this.#ensureDocumentContent()
  }

  #checkContentAfterResize = () => { if(!this.#destroyed) this.#ensureDocumentContent() }

  /** Restores a static default flow child when none remains in the body.
   * A selection left at BODY or in removed content
   * becomes a normal collapsed selection in the new paragraph. */
  #ensureDocumentContent() {
    if(this.options.reader) return null
    this.features.list.ensureDetailsBodyContent()
    this.features.dialog.ensurePopupContent()
    if(documentLayoutMode() === "slides") return this.features.slides.ensureContent()
    if(documentLayoutMode() === "board") return this.features.board.ensureContent()
    if(documentLayoutMode() === "canvas") return null
    // A viewport document supplies its own editing space, even though its
    // authored layout takes it out of ordinary body flow.
    if(Array.from(document.body.children).some(element => isViewportDocument(element) && isSoleDocumentContent(element))) return null
    const selection = document.getSelection()
    const moveSelection = !selection?.anchorNode || !selection.focusNode
      || selection.anchorNode === document.body || selection.focusNode === document.body
      || !selection.anchorNode.isConnected || !selection.focusNode.isConnected
    const defaultBlock = this.schema.ensureStaticContent(document.body)
    if(defaultBlock) this.doc?.markMinimumContentRepair(defaultBlock)
    if(moveSelection && defaultBlock) $.move(defaultBlock)
    return defaultBlock
  }

  private handleLayoutResize = () => this.postSelectionPath()

  // Object URLs are scoped to this realm. Aliases retain the original references
  // used by history and by the outgoing document when this frame was replaced.
  private readonly mediaBlobs = new Map<string, Blob>()
  private readonly ownedMediaURLs = new Set<string>()
  private readonly pendingMediaBlobs = new Map<string, Promise<Blob>>()
  private readonly mediaURLs = new WeakMap<Blob, string>()
  private readonly mediaAliases = new Map<string, string>()
  private readonly canonicalMediaURLs = new Map<string, string>()

  createMediaURL(blob: Blob, previousURL?: string) {
    const existing = this.mediaURLs.get(blob)
    if(existing) return existing
    const url = URL.createObjectURL(blob)
    this.mediaBlobs.set(url, blob)
    this.ownedMediaURLs.add(url)
    this.mediaURLs.set(blob, url)
    if(this.options.documentReplicaId) this.postHostMessage({type: "editor-media-asset", asset: {url, blob}, previousURL})
    return url
  }

  mediaSourceBlob(url: string) {
    return this.mediaBlobs.get(this.mediaAliases.get(url) ?? url)
  }

  private readMediaBlob(url: string) {
    const known = this.mediaSourceBlob(url)
    if(known) return Promise.resolve(known)
    let pending = this.pendingMediaBlobs.get(url)
    if(!pending) {
      pending = this.fetchResource(url).then(response => response.blob()).then(blob => {
        if(!this.#destroyed) this.mediaBlobs.set(url, blob)
        return blob
      }).finally(() => this.pendingMediaBlobs.delete(url))
      this.pendingMediaBlobs.set(url, pending)
    }
    return pending
  }

  mediaSourceFilename(source: string) {
    const blob = this.mediaSourceBlob(source)
    return blob instanceof File ? blob.name : undefined
  }

  mediaSourceSize(source: string) {
    const blob = this.mediaSourceBlob(source)
    if(blob) return blob.size
    if(source.startsWith("data:")) {
      const comma = source.indexOf(",")
      if(comma < 0) return
      const data = source.slice(comma + 1)
      if(source.slice(0, comma).endsWith(";base64")) return Math.floor(data.length * 3 / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0)
      try { return new TextEncoder().encode(decodeURIComponent(data)).length } catch { return }
    }
  }

  private restoreMediaAssets(assets: readonly DocumentBlobAsset[]) {
    for(const {url, blob} of assets) {
      const liveURL = this.createMediaURL(blob, url)
      this.mediaAliases.set(url, liveURL)
      if(!this.canonicalMediaURLs.has(liveURL)) this.canonicalMediaURLs.set(liveURL, url)
    }
  }

  restoreMediaURLs(root: Document) {
    let changed = false
    if(this.mediaAliases.size) for(const attribute of this.blobSourceAttributes(root)) {
      const next = attribute.value.replace(this.blobURLPattern(), url => this.mediaAliases.get(url) ?? url)
      if(next === attribute.value) continue
      attribute.value = next
      changed = true
    }
    return changed
  }

  historyMediaHTML(html: string) {
    return this.canonicalMediaURLs.size
      ? html.replace(this.blobURLPattern(), url => this.canonicalMediaURLs.get(url) ?? url) : html
  }

  async snapshotMediaAssets(root: Document | Element, includeHistory = false) {
    const assets = new Map<string, Blob>()
    if(includeHistory) {
      for(const [liveURL, alias] of this.canonicalMediaURLs) assets.set(alias, this.mediaBlobs.get(liveURL)!)
      for(const [url, blob] of this.mediaBlobs) assets.set(url, blob)
    }
    // An authored or widget-owned source can change while a Blob is read.
    // Recheck the live DOM before taking the Yjs snapshot.
    let pending: string[]
    do {
      const urls = new Set(Array.from(this.blobSourceAttributes(root)).flatMap(attribute =>
        attribute.value.match(this.blobURLPattern()) ?? []))
      pending = [...urls].filter(url => !assets.has(url))
      for(const url of pending) {
        assets.set(url, await this.readMediaBlob(url))
      }
    } while(pending.length)
    return [...assets].map(([url, blob]) => ({url, blob}))
  }

  destroy() {
    if(this.#destroyed) return
    this.#destroyed = true
    let teardownError: unknown
    const attempt = (callback: () => void) => {
      try {
        callback()
      }
      catch(error) {
        teardownError ??= error
      }
    }
    for(const owner of Array.from(this.#editingLocks)) attempt(() => this.unlockEditing(owner))
    Object.values(this.features).forEach(feature => attempt(() => feature.disable()))
    if(this.#documentSession) attempt(() => clearEditorPresentation(document))
    if(this.doc) attempt(() => {
      this.doc.syncFromDOM()
      this.doc.root.querySelectorAll("details").forEach(element => {
        if(isHTMLDetailsElement(element)) restoreAuthoredDetailsState(element)
      })
    })
    this.ownedMediaURLs.forEach(url => attempt(() => URL.revokeObjectURL(url)))
    this.ownedMediaURLs.clear()
    this.mediaBlobs.clear()
    this.pendingMediaBlobs.clear()
    this.mediaAliases.clear()
    this.canonicalMediaURLs.clear()
    document.removeEventListener("input", this.#handleInput)
    document.removeEventListener("selectionchange", this.handleSelectionChange)
    document.removeEventListener("copy", this.#onCopy)
    window.removeEventListener("message", this.handleMessage)
    window.removeEventListener("resize", this.handleLayoutResize)
    window.removeEventListener("fullscreenchange", this.#syncFullscreenAppendix, true)
    attempt(() => this.#clearFullscreenAppendix())
    this.#bodySchemaObserver?.disconnect()
    this.#bodySchemaObserver = null
    if(this.doc) attempt(() => this.doc.destroy())
    this.#appendixElements.forEach(reference => reference.deref()?.remove())
    this.#appendixElements.clear()
    document.removeEventListener("pointerdown", this.#refreshKeyboardInputMode, true)
    if(this.#documentSession && this.#touchKeyboardEnabled) setDocumentKeyboardInputMode(document, false)
    this.#touchKeyboardEnabled = false
    this.releaseDocumentSession()
    if(teardownError) throw teardownError
  }

  private handleSelectionChange = (event: Event) => {
    if(isAppendixInteraction(event) || isWidgetShadowInteraction(event, this.schema) || isFormControlInteraction(event)
      || this.features.media.isPlaceholderInteraction) return
    const selection = document.getSelection()
    if(!selection?.anchorNode) return

    this.doc.updateLocalSelection(selection)
    this.queueSelectionState({mark: true, comment: true, path: true})
  }

  readonly #queuedSelectionState = {mark: false, comment: false, path: false}
  #selectionStateQueued = false
  readonly #lastReactivePosts = new Map<string, string>()
  #reactivePosting = false
  #postedSpatialSelection?: string

  /** Publishes selection-derived state once after everything that reacted to
   * an edit or selection change has run. One keystroke reaches the mark,
   * selection and comment features and the selection listener separately;
   * each used to compute and post the same state itself. Commands that must
   * answer the host synchronously keep calling the post methods directly. */
  queueSelectionState(parts: {mark?: boolean, comment?: boolean, path?: boolean}) {
    const queued = this.#queuedSelectionState
    queued.mark ||= Boolean(parts.mark)
    queued.comment ||= Boolean(parts.comment)
    queued.path ||= Boolean(parts.path)
    if(this.#selectionStateQueued) return
    this.#selectionStateQueued = true
    queueMicrotask(() => {
      this.#selectionStateQueued = false
      const {mark, comment, path} = queued
      queued.mark = queued.comment = queued.path = false
      if(this.#destroyed) return
      // Mark state precedes the selection path, the established final bridge
      // update for a change. A reaction that repeats what the host was last
      // sent is not posted again.
      this.#reactivePosting = true
      try {
        if(mark) this.postMarkState()
        if(comment) this.postCommentState()
        if(path) this.postSelectionPath()
      }
      finally { this.#reactivePosting = false }
    })
  }

  private handleMessage = (ev: MessageEvent) => {
    if(!ev.data || typeof ev.data !== "object" || typeof ev.data.type !== "string") {
      return
    }
    if(window.parent !== window && ev.source !== window.parent) return
    if(window.parent !== window && ev.origin !== this.#bridgeOrigin
      && !(globalThis.navigator?.userAgent.includes("HappyDOM") && !ev.origin)) return
    if(ev.data.bridgeNonce !== this.#bridgeNonce) return

    // Responses are posted to the parent window. In a non-iframe environment
    // (for example, a unit test), they can arrive back at this listener too.
    if(ev.data.type === executeCompleteEvent || ev.data.type === executeFailureEvent || ev.data.type === presenceChangeEvent || ev.data.type === markStateChangeEvent || ev.data.type === commentStateChangeEvent || ev.data.type === proofreadingStateChangeEvent || ev.data.type === documentHeadStateChangeEvent || ev.data.type === historyStateChangeEvent || ev.data.type === undoStateChangeEvent) {
      return
    }
    // The frame host handles controls on the same window message target.
    if(ev.data.type === selectionChangeEvent || ev.data.type === textKeyboardRequestEvent || ev.data.type === shapeKeyboardInputEvent || ev.data.type === editorFrameControlMessage
      || ev.data.type === proofreadingDictionaryAddEvent || ev.data.type === commentReviewRequestEvent || ev.data.type === attachmentConfirmationEvent
      || ev.data.type === mediaSearchRequestEvent) {
      return
    }

    const requestId = typeof ev.data.requestId === "string"? ev.data.requestId: undefined
    if(!this.features.state.allowsActionDuringHTMLSelectionEdit(ev.data.type)) {
      const error = new Error("Apply or discard the pending HTML change before editing the document")
      if(requestId) {
        this.postExecutionEvent(executeFailureEvent, {
          requestId,
          error: this.serializeError(error),
        })
        return
      }
      throw error
    }
    if(!this.features.history.allowsActionDuringPreview(ev.data.type)) {
      const error = new Error("Close the version preview before editing the document")
      if(requestId) {
        this.postExecutionEvent(executeFailureEvent, {
          requestId,
          error: this.serializeError(error),
        })
        return
      }
      throw error
    }
    const handle = this.getActionHandler(ev.data.type)
    if(!handle) {
      const error = TypeError(`No handler registered for message '${ev.data.type}'`)
      if(requestId) {
        this.postExecutionEvent(executeFailureEvent, {
          requestId,
          error: this.serializeError(error),
        })
        return
      }
      throw error
    }

    let result: unknown
    try {
      this.doc.updateLocalSelection()
      result = handle(ev.data)
    }
    catch(error) {
      if(requestId) {
        this.postExecutionEvent(executeFailureEvent, {
          requestId,
          error: this.serializeError(error),
        })
      }
      else {
        throw error
      }
      return
    }

    Promise.resolve(result).then(
      value => {
        // Selection projections do not change the selection. Reposting it
        // starts another host read before this response arrives, creating a
        // feedback loop that also makes valid style/HTML responses stale.
        // Attribution keeps its selection while focus moves to the appendix.
        // Shape insertion already publishes its final selection synchronously.
        if(ev.data.type !== "beginHTMLSelectionEdit" && ev.data.type !== "getStyleState" && ev.data.type !== "openAttribution"
          && ev.data.type !== "addGraphicShape" && ev.data.type !== "previewAttachmentMedia") this.postSelectionPath()
        if(requestId) {
          this.postExecutionEvent(executeCompleteEvent, {requestId, result: value})
        }
      },
      error => {
        if(requestId) {
          this.postExecutionEvent(executeFailureEvent, {
            requestId,
            error: this.serializeError(error),
          })
        }
      },
    )
  }

  private serializeError(error: unknown): SerializedError {
    if(error instanceof Error) {
      return {
        name: error.name,
        message: error.message,
        ...(error.stack? {stack: error.stack}: {}),
      }
    }
    return {name: "Error", message: String(error)}
  }

  private postBridgeEvent<T extends object>(type: string, detail: T) {
    if(type === selectionChangeEvent || type === markStateChangeEvent || type === commentStateChangeEvent) {
      let serialized: string | undefined
      try { serialized = JSON.stringify(detail) }
      catch { serialized = undefined }
      if(serialized !== undefined && this.#reactivePosting && this.#lastReactivePosts.get(type) === serialized) return
      if(serialized === undefined) this.#lastReactivePosts.delete(type)
      else this.#lastReactivePosts.set(type, serialized)
    }
    const event = new CustomEvent(type, {detail})
    window.dispatchEvent(event)
    this.postHostMessage({type: event.type, detail: event.detail})
  }

  /** Sends an authenticated message to the configured host window. */
  postHostMessage(message: object) {
    if(this.options.reader) return
    const send = () => {
      if(this.#destroyed) return
      if(this.options.documentReplicaId) this.doc?.flushDOMChanges()
      const target = window.parent === window? window: window.parent
      target.postMessage({...message, documentReplicaId: this.options.documentReplicaId, bridgeNonce: this.#bridgeNonce}, this.#bridgeOrigin)
    }
    // A projection can be published midway through a synchronous command.
    // Flush at its completed DOM checkpoint, before the host receives paths
    // or a command response, without reconciling temporary command structure.
    if(this.options.documentReplicaId) queueMicrotask(send)
    else send()
  }

  private postExecutionEvent<T extends object>(type: string, detail: T) {
    this.postBridgeEvent(type, detail)
  }

  postPresence(users: PresenceUser[], connectionStatus?: "connected" | "connecting" | "disconnected") {
    this.postBridgeEvent(presenceChangeEvent, {users, connectionStatus})
  }

  postDocumentHeadState(state: DocumentHeadState) {
    this.postBridgeEvent(documentHeadStateChangeEvent, state)
  }

  postHistoryState(state: VersionHistoryState) {
    this.postBridgeEvent(historyStateChangeEvent, state)
  }

  postUndoState(state: UndoState) {
    this.postBridgeEvent(undoStateChangeEvent, state)
  }

  postProofreadingState(state: ProofreadingState) {
    this.postBridgeEvent(proofreadingStateChangeEvent, state)
  }

  private selectedElementForPath() {
    const root = getDocumentRoot()
    if(this.features.selection.isInDragSelection) {
      const anchor = document.getSelection()?.anchorNode
      const container = anchor instanceof Element ? anchor : anchor?.parentElement
      return container && root.contains(container) ? container : root
    }
    const dragged = this.features.manipulation.draggedElement
    if(dragged) return dragged
    const anchorNode = document.getSelection()?.anchorNode
    const anchorElement = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement
    const popupContent = anchorElement?.closest("[popover]")
    if(!this.features.selection.selectedSectionElement && anchorElement && popupElementRole(anchorElement) === "popup"
      && root.contains(anchorElement) && !$.isElementSelection && !this.features.selection.captureSelectedElement) return anchorElement
    if(!this.features.selection.selectedSectionElement && popupContent && popupElementRole(popupContent) === "content"
      && root.contains(popupContent) && !$.isElementSelection && !this.features.selection.captureSelectedElement) return anchorElement!
    const target = this.features.manipulation.styleTarget
    const selectedSection = this.features.selection.selectedSectionElement
    if(target !== document.body && target !== root && target !== selectedSection) return target
    const selectedElement = $.selectedElement
    if(selectedElement && selectedElement !== selectedSection) return selectedElement
    const anchor = document.getSelection()?.anchorNode
    const rawContainer = anchor instanceof Element ? anchor : anchor?.parentElement
    return rawContainer && root.contains(rawContainer) ? rawContainer : root
  }

  private pathToElement(element: Element) {
    return pathFromNode(document.body, element) ?? []
  }

  /** Returns an exact, explicitly selected authored element. Text selections
   * deliberately have no generic attribute target. */
  private selectedAttributeElement() {
    if(this.features.selection.isInDragSelection) return null
    const selectedSection = this.features.selection.selectedSectionElement
    if(selectedSection) return selectedSection
    if(this.features.table.hasCellSelection) return this.features.table.selectionFocusCell
    const selected = this.features.selection.captureSelectedElement ?? ($.isElementSelection ? $.selectedElement : null)
    if(!selected) return null
    const root = getDocumentRoot()
    if(selected === document.body || selected === root && root === document.body) return document.documentElement
    const attributeElement = selected === root || root.contains(selected) ? selected : null
    return attributeElement && $.exactSelectedElement !== attributeElement && popupElementRole(attributeElement) === "popup"
      ? popupDisplayToggle(attributeElement) ?? attributeElement : attributeElement
  }

  /** Sends the current element path to the host application through the bridge. */
  postSelectionPath(inserted = false) {
    if(this.features.selection.isInDragSelection) return
    if(this.options.reader) { window.dispatchEvent(new Event("webwriter-distribution-selection")); return }
    if(!inserted && this.features.transformation.deferTransformSelectionState("selectionPathPending")) return
    const body = document.body
    const root = getDocumentRoot(body)
    const inDragSelection = this.features.selection.isInDragSelection
    const focusedHost = focusedWidgetHost()
    const focusedWidget = isContentfulWidget(focusedHost, this.schema) ? null : focusedHost
    const selected = this.selectedElementForPath()
    const rawElement = selected === body
      ? root
      : selected && (selected === root || root.contains(selected)) ? selected : root
    const exact = $.exactSelectedElement
    const element = rawElement !== exact && popupElementRole(rawElement) === "popup" ? popupDisplayToggle(rawElement) ?? rawElement : rawElement
    const elements: Element[] = []
    let current: Element | null = element
    while(current && current !== root) {
      const role = slideLayoutRole(current)
      if(current === exact) elements.unshift(current)
      else if(role === "navigation") elements.length = 0
      else if(role !== "viewport" && !isCanvasStartingView(current)) elements.unshift(current)
      current = current.parentElement
    }
    elements.unshift(root)
    const content = element.closest("[popover]")
    if(content && popupElementRole(content) === "content" && !content.closest(".ww-popup")) {
      const invoker = imageMapPopupImage(content) ?? popupDisplayToggle(content)
      const index = elements.indexOf(content)
      if(invoker && index > 0) {
        const prefix: Element[] = []
        for(let ancestor: Element | null = invoker; ancestor && ancestor !== root; ancestor = ancestor.parentElement) prefix.unshift(ancestor)
        elements.splice(1, index - 1, ...prefix)
      }
    }

    const positions = new Map<Element, NonNullable<SelectionPathItem["position"]>>()
    const anchors = new Set<Element>()
    for(const currentElement of elements) {
      if(isViewportDocument(currentElement)) continue
      if(slideLayoutRole(currentElement)) continue
      const popupRole = popupElementRole(currentElement)
      if(popupRole === "content" && hasPresentationState(currentElement, "popup-visible")
        || popupRole === "popup" && Array.from(currentElement.children).some(child => hasPresentationState(child, "popup-visible"))) continue
      const style = getComputedStyle(currentElement)
      const position = style.position
      if(position !== "absolute" && position !== "fixed" && position !== "relative" && position !== "sticky") continue
      if(position === "relative" && ![style.top, style.right, style.bottom, style.left].some(offset => parseFloat(offset))) continue
      positions.set(currentElement, position)
      if(position === "relative" || position === "sticky") {
        anchors.add(currentElement)
      }
      else {
        const block = findContainingBlock(currentElement as HTMLElement, position)
        anchors.add(block instanceof Element && elements.includes(block) ? block : root)
      }
    }
    const positioning = (element: Element) => ({
      ...(this.features.media.hasImageMap(element) ? {imageMap: true} : {}),
      ...(isViewportDocument(element) ? {fillViewport: true} : {
        ...(positions.has(element) ? {position: positions.get(element)!} : {}),
        ...(anchors.has(element) ? {positionAnchor: true} : {}),
        ...(() => {
          const inline = (element as Element & {style?: CSSStyleDeclaration}).style
          const computed = getComputedStyle(element)
          const side = floatSideFromStyles(computed.float, {
            getPropertyValue: name => inline?.getPropertyValue(name) ?? "",
          }, element.classList)
          return side === "none" ? {} : {float: side,
            ...(side === "far-left" && computed.float === "right"
              && computed.getPropertyValue("--ww-responsive-float").trim() === "right"
              ? {floatForcedRight: true} : {}),
            ...(side === "far-right" && computed.float === "none"
              && computed.getPropertyValue("--ww-responsive-float").trim() === "none"
              ? {floatRightInFlow: true} : {})}
        })(),
      }),
    })
    const sectionPathItem = (section: Element): SelectionPathSection => ({
      path: this.pathToElement(section),
      type: section.localName as SelectionPathSection["type"],
      name: getSectionOption(section.localName as SelectionPathSection["type"]).label,
      icon: getSectionOption(section.localName as SelectionPathSection["type"]).icon,
      ...positioning(section),
    })
    const path: SelectionPathItem[] = []
    let pendingSections: SelectionPathSection[] = []
    elements.forEach(currentElement => {
      const exactTarget = currentElement === exact
      if(!exactTarget && currentElement.parentElement?.closest("svg")) return
      const formula = mathRoot(currentElement)
      if(!exactTarget && (formula && (formula !== currentElement || formula.getAttribute("display") !== "block")
        || currentElement.matches("caption, figcaption, details > summary"))) return
      if(currentElement.localName === "figure") {
        if(currentElement !== element && !isViewportDocument(currentElement)) return
        const content = Array.from(currentElement.children).find(child => child.localName !== "figcaption")
        if(!content && !isViewportDocument(currentElement)) return
        path.push({path: this.pathToElement(currentElement), ...getElementPresentation(content ?? currentElement),
          ...(pendingSections.length ? {sections: pendingSections} : {}), ...positioning(currentElement)})
        pendingSections = []
        return
      }
      const isTableInternal = currentElement.matches("caption, colgroup, col, thead, tbody, tfoot, tr, td, th")
      const popupRole = popupElementRole(currentElement)
      if(!exactTarget && popupRole === "popup" && popupDisplayToggle(currentElement)) return
      if(popupRole === "content") {
        const toggle = popupDisplayToggle(currentElement)
        if(toggle && !path.some(item => item.path.join(".") === this.pathToElement(toggle).join("."))) {
          path.push({path: this.pathToElement(toggle), ...getElementPresentation(toggle),
            ...(pendingSections.length ? {sections: pendingSections} : {}), ...positioning(toggle)})
          pendingSections = []
        }
      }
      if(!exactTarget && currentElement !== root && !isViewportDocument(currentElement) && slideLayoutRole(currentElement) !== "slide" && !boardLayoutRole(currentElement) && !popupElementRole(currentElement) && isSectionElement(currentElement)) {
        pendingSections.push(sectionPathItem(currentElement))
        return
      }
      if(!exactTarget && currentElement !== root && !popupElementRole(currentElement) && (isMarkElement(currentElement) || isLineBreakElement(currentElement) || isTableInternal)
        && !positions.has(currentElement) && !anchors.has(currentElement)) return
      path.push({
        path: this.pathToElement(currentElement),
        ...getElementPresentation(currentElement),
        ...(pendingSections.length ? {sections: pendingSections} : {}),
        ...positioning(currentElement),
      })
      pendingSections = []
    })
    if(pendingSections.length) {
      const owner = path.at(-1)
      if(owner) owner.sections = [...(owner.sections ?? []), ...pendingSections]
    }
    const activeItem = this.#coarsePointer.matches && path.length > 1 ? path.at(-1) : undefined
    if(activeItem) {
      const target = nodeAtPath(body, activeItem.path)
      if(isElement(target)) {
        activeItem.targetId = elementAttributeTargetId(target)
        activeItem.targetSelected = $.selectedElements.includes(target)
      }
    }
    const gap: SelectionGap | undefined = !this.features.manipulation.draggedElement && !this.features.selection.isCaptureSelection
      && !focusedWidget && $.isGapSelection && isElement($.anchor)
      ? {parentPath: this.pathToElement($.anchor), offset: $.anchorOffset}
      : undefined
    const list = this.features.list.getState()
    const headingGroup = this.features.manipulation.getHeadingGroupState()
    const figure = inDragSelection ? null : this.features.manipulation.getFigureState()
    const captionPosition = inDragSelection ? null : this.features.manipulation.getCaptionPosition()
    const captionAlignment = inDragSelection ? null : this.features.manipulation.getCaptionAlignment()
    const media = inDragSelection ? null : this.features.media.getState()
    const dialog = inDragSelection ? null : this.features.dialog.getState()
    const table = inDragSelection ? null : this.features.table.getState()
    const graphic = inDragSelection ? null : this.features.graphic.getState()
    const math = inDragSelection ? null : this.features.math.getState()
    const layout = inDragSelection ? null : this.features.layout.getState()
    const selectedSection = inDragSelection ? null : this.features.selection.selectedSectionElement
    const attributeElement = this.selectedAttributeElement()
    const elementState = attributeElement
      ? elementAttributeState(
        attributeElement,
        attributeElement === document.documentElement ? null : this.pathToElement(attributeElement),
      )
      : null
    const widgetOptions = inDragSelection ? null : this.features.widget.getOptionsState(focusedWidget ? [...elements, focusedWidget] : elements)
    const widgetConversion = inDragSelection ? null : this.features.widget.getConversionState()
    const selectedElementTypes = inDragSelection ? [] : this.features.manipulation.getSelectedElementTypes()
    const spatialSelection = this.features.mark.spatialSelectionKey
    const spatialSelectionChanged = spatialSelection !== this.#postedSpatialSelection
    this.#postedSpatialSelection = spatialSelection
    const detail: SelectionChangeDetail = {
      path,
      unavailableInsertions: this.features.manipulation.unavailableInsertions(),
      ...(this.options.touchKeyboard && this.features.manipulation.canTypeWithTextKeyboard ? {textKeyboard: true} : {}),
      distribution: this.features.distribution.getState(attributeElement),
      distributionGeneral: this.features.distribution.getState(document.documentElement),
      ...(selectedElementTypes.length ? {selectedElementTypes} : {}),
      ...(spatialSelection ? {spatialSelection} : {}),
      ...($.isMultiElementSelection && !inDragSelection ? {nodeSelected: true} : {}),
      documentLayout: this.getDocumentLayoutState(),
      ...(inserted ? {inserted: true} : {}),
      ...($.isElementSelection && !selectedSection && !inDragSelection ? {nodeSelected: true} : {}),
      ...(this.features.selection.isCaptureSelection && !inDragSelection ? {capture: true} : {}),
      ...(selectedSection ? {section: {
        path: this.pathToElement(selectedSection),
        type: selectedSection.localName as SelectionPathSection["type"],
      }} : {}),
      ...(gap ? {gap} : {}),
      ...(list.type ? {list} : {}),
      ...(headingGroup ? {headingGroup} : {}),
      ...(figure ? {figure} : {}),
      ...(captionPosition ? {captionPosition} : {}),
      ...(captionAlignment ? {captionAlignment} : {}),
      ...(media ? {media} : {}),
      ...(dialog ? {dialog} : {}),
      ...(table ? {table} : {}),
      ...(graphic ? {graphic} : {}),
      ...(math ? {math} : {}),
      ...(layout ? {layout} : {}),
      ...(elementState ? {element: elementState} : {}),
      ...(widgetOptions ? {widget: widgetOptions} : {}),
      ...(widgetConversion ? {widgetConversion} : {}),
    }
    this.postBridgeEvent(selectionChangeEvent, detail)
    // Appendix controls can change element selection without a native
    // selectionchange reaching the editor's mark state listener.
    if(spatialSelectionChanged) this.postMarkState()
  }

  /** Sends mark availability and active marks as a DOM-derived bridge event. */
  postMarkState() {
    if(this.options.reader || this.features.selection.isInDragSelection) return
    if(this.features.transformation.deferTransformSelectionState("markStatePending")) return
    this.features.graphic.rememberTextSelection()
    if(this.features.selection.selectedSectionElement && !this.features.mark.hasSpatialElementSelection || this.features.table.hasCellSelection) {
      this.postBridgeEvent(markStateChangeEvent, {
        canMark: false,
        canRemoveMarks: this.features.mark.canRemoveMarks,
        marks: [],
        styles: {},
        attributes: {},
        ruby: {active: false, canCreate: false, base: "", annotations: [], fallbacks: []},
      })
      return
    }
    this.postBridgeEvent(markStateChangeEvent, this.features.mark.readSelectionOnce(() => {
      const attributes = this.features.mark.getAttributeState()
      if(attributes.a?.download !== undefined && /^data:/i.test(attributes.a.href ?? "")) delete attributes.a.href
      const attachment = this.features.mark.getAttachmentState()
      return {
        ...this.features.mark.getState(),
        canRemoveMarks: this.features.mark.canRemoveMarks,
        styles: this.features.mark.getStyleState(),
        attributes,
        link: attachment ? undefined : this.features.mark.getLinkState() ?? undefined,
        attachment: attachment ?? undefined,
        ruby: this.features.mark.getRubyState(),
      }
    }))
  }

  /** Sends in-document comment availability and active comment state. */
  postCommentState() {
    if(this.options.reader || this.features.selection.isInDragSelection) return
    this.postBridgeEvent(commentStateChangeEvent, this.features.comment.getState())
  }

  startTransform(el: HTMLElement) {
    this.features.transformation.startTransform(el)
  }

  handleMutations(mutations: EditingMutation[]) {
    this.doc.readDomMutation(mutations)
  }

  postAction(action: EditingAction) {
    this.postHostMessage(action)
  }

  get appendix() {
    const shadowRoot = document.body.shadowRoot ?? document.body.attachShadow({mode: "open"})
    if(!this.#destroyed) {
      adoptStylesheet(shadowRoot, appendixStylesheet)
      this.ensureDefaultAppendixSlot(shadowRoot)
    }
    return shadowRoot
  }

  private ensureDefaultAppendixSlot(shadowRoot: ShadowRoot) {
    // The same slot may be moving into or out of the fullscreen scope while
    // focus callbacks revisit the appendix. Never create a competing slot.
    if(this.#defaultAppendixSlotNode?.getRootNode() === shadowRoot) return this.#defaultAppendixSlotNode
    const parent = this.#fullscreenAppendix ?? shadowRoot
    const slot = Array.from(parent.children).find(element => (
      element.localName === "slot" && !element.hasAttribute("name")
    )) as HTMLSlotElement | undefined
    if(slot) return this.#defaultAppendixSlotNode = slot
    const created = document.createElement("slot")
    this.#defaultAppendixSlotNode = created
    this.#createdDefaultSlot = created
    if(this.#documentSession && !this.#documentSession.createdDefaultSlot) {
      this.#documentSession.createdDefaultSlot = created
    }
    parent.append(created)
    return created
  }

  private get defaultAppendixSlot() {
    return this.ensureDefaultAppendixSlot(this.appendix)
  }

  /** Preserve open native UI when an appendix subtree changes parents. */
  #appendixLayers(root: ShadowRoot | Element): {element: HTMLElement, modal: boolean}[] {
    const elements = [...(root instanceof HTMLElement ? [root] : []), ...root.querySelectorAll<HTMLElement>("*")]
    return elements.flatMap(element => [
      ...(element !== this.#fullscreenAppendix && element.matches(":modal, :popover-open")
        ? [{element, modal: element.matches(":modal")}] : []),
      ...(element.shadowRoot ? this.#appendixLayers(element.shadowRoot) : []),
    ])
  }

  #restoreAppendixLayers(layers: {element: HTMLElement, modal: boolean}[]) {
    for(const {element, modal} of layers) {
      if(!element.isConnected) continue
      if(modal && element instanceof HTMLDialogElement) {
        // Reordering is not a user dismissal. Do not let a close callback tear
        // down e.g. an active capture session when its dialog is re-promoted.
        if(element.open) {
          element.addEventListener("close", event => event.stopImmediatePropagation(), {capture: true, once: true})
          element.close()
        }
        element.showModal()
      }
      else {
        if(element.matches(":popover-open")) element.hidePopover()
        element.showPopover()
      }
    }
  }

  #moveAppendixNode(parent: Element | ShadowRoot, node: Node, before: Node | null = null) {
    const destination = parent as typeof parent & {moveBefore?: (node: Node, before: Node | null) => void}
    // Chromium can stall when atomically reparenting UI around a fullscreen
    // target in a widget shadow tree. Its retargeted host does not match
    // :fullscreen. Use ordinary moves there and on exit, then restore native
    // layers explicitly. Moving a slot never reparents authored BODY nodes.
    const nativeFullscreen = this.#fullscreenAppendixTarget?.matches(":fullscreen") ?? true
    if(destination.moveBefore && node.isConnected && nativeFullscreen && !(node instanceof HTMLSlotElement)) destination.moveBefore(node, before)
    else parent.insertBefore(node, before)
  }

  #preserveAppendixFocus(operation: () => void) {
    const focused = () => {
      let element = document.activeElement
      while(element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
      return element instanceof HTMLElement ? element : null
    }
    const active = focused()
    const selection = document.getSelection()
    const anchor = selection?.anchorNode, focus = selection?.focusNode
    const anchorOffset = selection?.anchorOffset ?? 0, focusOffset = selection?.focusOffset ?? 0
    try { operation() }
    finally {
      if(active?.isConnected && focused() !== active) active.focus({preventScroll: true})
      if(anchor?.isConnected && focus?.isConnected && selection
        && (selection.anchorNode !== anchor || selection.focusNode !== focus
          || selection.anchorOffset !== anchorOffset || selection.focusOffset !== focusOffset)) {
        selection.setBaseAndExtent(anchor, Math.min(anchorOffset, anchor instanceof Text ? anchor.length : anchor.childNodes.length),
          focus, Math.min(focusOffset, focus instanceof Text ? focus.length : focus.childNodes.length))
      }
    }
  }

  #syncFullscreenAppendix = () => this.#preserveAppendixFocus(() => {
    const fullscreen = document.fullscreenElement
    if(this.#destroyed || !fullscreen?.isConnected) { this.#clearFullscreenAppendix(); return }
    const appendix = this.appendix
    const layers = this.#appendixLayers(appendix)
    batchPresentationStates(document, () => {
      if(this.#fullscreenAppendixTarget !== fullscreen) {
        if(this.#fullscreenAppendixTarget) clearPresentationState(this.#fullscreenAppendixTarget, "appendix-fullscreen-target")
        this.#fullscreenAppendixTarget = fullscreen
        setPresentationState(fullscreen, "appendix-fullscreen-target")
      }
      setPresentationState(document.body, "appendix-fullscreen-active")
    })
    let scope = this.#fullscreenAppendix
    if(!scope) {
      scope = document.createElement("dialog")
      scope.className = "◆fullscreen-appendix"
      scope.setAttribute("aria-label", "Fullscreen editor")
      // Escape belongs to native fullscreen; never leave an inert modal behind.
      scope.addEventListener("cancel", event => event.preventDefault())
      appendix.prepend(scope)
      this.#fullscreenAppendix = scope
      this.#fullscreenAppendixObserver = new MutationObserver(() => {
        if(this.#fullscreenAppendix !== scope) return
        const layers: {element: HTMLElement, modal: boolean}[] = []
        for(const node of Array.from(appendix.childNodes)) {
          if(node === scope) continue
          if(node instanceof Element) layers.push(...this.#appendixLayers(node))
          this.#moveAppendixNode(scope!, node)
        }
        this.#restoreAppendixLayers(layers)
      })
      this.#fullscreenAppendixObserver.observe(appendix, {childList: true})
    }
    for(const node of Array.from(appendix.childNodes)) {
      if(node !== scope) this.#moveAppendixNode(scope, node)
    }
    scope.classList.toggle("◆fullscreen-document", fullscreen === document.body || fullscreen === document.documentElement)
    if(scope.open) scope.close()
    try { scope.showModal() }
    catch(error) { this.#clearFullscreenAppendix(); throw error }
    this.#restoreAppendixLayers(layers)
  })

  #clearFullscreenAppendix() {
    const scope = this.#fullscreenAppendix
    if(!scope) return
    this.#fullscreenAppendixObserver?.disconnect()
    this.#fullscreenAppendixObserver = null
    const appendix = scope.parentNode
    const layers = this.#destroyed ? [] : this.#appendixLayers(scope)
    // New controls created by focus/disconnection callbacks belong in the
    // restored appendix, rather than in a scope about to be removed.
    this.#fullscreenAppendix = null
    if(appendix instanceof ShadowRoot) {
      for(const node of Array.from(scope.childNodes)) this.#moveAppendixNode(appendix, node, scope)
    }
    if(scope.open) scope.close()
    scope.remove()
    batchPresentationStates(document, () => {
      clearPresentationState(document.body, "appendix-fullscreen-active")
      if(this.#fullscreenAppendixTarget) clearPresentationState(this.#fullscreenAppendixTarget, "appendix-fullscreen-target")
      this.#fullscreenAppendixTarget = null
    })
    this.#restoreAppendixLayers(layers)
  }

  /** Runs `hitTest` with editor UI transparent to hit testing, so caret and
   * element lookups resolve the authored content an overlay covers. */
  hitTestBeneathAppendix<T>(hitTest: () => T): T {
    const index = appendixStylesheet.insertRule(":not(slot) { pointer-events: none !important; }", appendixStylesheet.cssRules.length)
    try { return hitTest() }
    finally { appendixStylesheet.deleteRule(index) }
  }

  addAppendix(el: Element) {
    if(this.#destroyed) return
    this.#appendixElements.forEach(reference => {
      const element = reference.deref()
      if(!element || element === el) this.#appendixElements.delete(reference)
    })
    this.#appendixElements.add(new WeakRef(el))
    const appendix = this.appendix
    const parent = this.#fullscreenAppendix ?? appendix
    parent.append(el)
  }

  /** Adds a rule to the document's constructed editor stylesheet. */
  addMainDOMStyleRule(cssText: string) {
    const index = editorStylesheet.insertRule(cssText)
    const rule = editorStylesheet.cssRules[index]
    return () => {
      const currentIndex = Array.from(editorStylesheet.cssRules).indexOf(rule)
      if(currentIndex >= 0) editorStylesheet.deleteRule(currentIndex)
    }
  }

  getDocumentLayoutState(): DocumentLayoutState {
    const mode = documentLayoutMode()
    const canvas = this.features.canvas.getState()
    const rootReason = getDocumentRoot() !== document.body ? "A custom document template owns this document's layout." : null
    const exitReason = mode === "board" ? this.features.board.exitConversionReason() : null
    const conversions = {
      document: rootReason ?? exitReason,
      canvas: rootReason ?? exitReason ?? ((mode === "board" ? this.features.board.canConvertToCanvas()
        : mode === "slides" ? this.features.canvas.canConvertContent(this.features.slides.documentContent()) : canvas.canConvert)
        ? null : "This document's structure cannot be converted to Canvas automatically."),
      slides: rootReason ?? exitReason ?? (mode === "slides" ? null : this.features.slides.conversionReason()),
      board: rootReason ?? this.features.board.conversionReason(),
    }
    return {mode, zoom: mode === "slides" ? Math.round(this.features.slides.zoom * 100) : canvas.zoom, conversions,
      canConvert: Object.entries(conversions).some(([target, reason]) => target !== mode && reason === null)}
  }

  setDocumentLayout(mode: DocumentLayoutMode, expectedMode: DocumentLayoutMode) {
    if(!["document", "canvas", "slides", "board"].includes(mode)) throw new TypeError("Unknown document layout")
    const state = this.getDocumentLayoutState()
    if(this.isEditingLocked || state.mode !== expectedMode || mode === state.mode || state.conversions?.[mode]) return false
    // DOM moves retarget live Ranges to the old parent. Keep the actual
    // endpoints and their neighboring nodes so text, node and gap selections
    // follow authored content when slide wrappers are added or removed.
    const selection = document.getSelection()
    const bookmark = (node: Node | null, offset: number) => {
      if(!node || !document.body.contains(node)) return () => null
      const next = node.childNodes[offset], previous = node.childNodes[offset - 1]
      return (): [Node, number] | null => {
        if(next?.parentNode && document.body.contains(next)) return [next.parentNode, Array.from(next.parentNode.childNodes).indexOf(next)]
        if(previous?.parentNode && document.body.contains(previous)) return [previous.parentNode, Array.from(previous.parentNode.childNodes).indexOf(previous) + 1]
        if(!document.body.contains(node)) return null
        return [node, Math.min(offset, node instanceof CharacterData ? node.length : node.childNodes.length)]
      }
    }
    const anchor = bookmark(selection?.anchorNode ?? null, selection?.anchorOffset ?? 0)
    const focus = bookmark(selection?.focusNode ?? null, selection?.focusOffset ?? 0)
    const documentSelected = $.selectedElement === document.body
    const selectedSection = this.features.selection.selectedSectionElement
    const capturedElement = this.features.selection.captureSelectedElement
    const end = this.doc.beginUndoGroup()
    try {
      if(mode !== "document" && state.mode !== "document") {
        const source = this.features[state.mode]
        if(!source.convert("document", false)) return false
      }
      const changed = mode === "document"
        ? this.features[state.mode as "canvas" | "slides" | "board"].convert("document", false)
        : mode === "board" ? this.features.board.convert("board", false)
          : mode === "slides" ? this.features.slides.convert("slides", false)
            : this.features.canvas.convert("canvas", false)
      if(!changed) return false
      const restoredAnchor = anchor(), restoredFocus = focus()
      // Keep the new paragraph's caret after resetting empty Canvas content,
      // unless the user explicitly selected the document for its toolbox.
      const emptyDocumentStart = !documentSelected && state.mode === "canvas" && mode === "document" && $.isEmptySelection
        && $.anchor instanceof HTMLParagraphElement && $.anchor.parentElement === document.body
        && document.body.childNodes.length === 1
      if(!emptyDocumentStart && (documentSelected || restoredAnchor && restoredFocus)) {
        if(documentSelected) $.selectElement(document.body)
        else $.selectRange(...restoredAnchor!, ...restoredFocus!)
        if(capturedElement?.isConnected) this.features.selection.captureElement(capturedElement)
        else if(selectedSection?.isConnected) this.features.selection.selectSectionElement(selectedSection)
        else this.features.selection.processSelection()
        this.postSelectionPath()
      }
      return true
    }
    finally { end() }
  }

  private cleanDocumentClone(data: "defaults" | "current" = "defaults") {
    // A save immediately after a direct/native edit must include its derived
    // fragment IDs, even before the MutationObserver delivers that batch.
    this.doc.flushDOMChanges()
    if(data === "current") this.doc.widgetData.sync()
    // Keep the imported tree disconnected. Chromium checks styles against the
    // frame's CSP if the copy is attached, even to a document without a window.
    const source = document.documentElement
    const copy = cloneInert(source, true)
    const children = Array.from(source.children)
    const head = copy.children[children.indexOf(document.head)] as HTMLHeadElement
    const body = copy.children[children.indexOf(document.body)] as HTMLElement
    const {baseURI} = document
    restoreWidgetGroupingClones(source, copy)
    this.doc.widgetData.writeDefaults(copy, data === "current")
    this.normalizeSerializedPopups(copy)
    this.clearEditingArtifacts(copy)
    applyIframeSandboxPolicy(copy, [this.#bridgeOrigin], undefined, baseURI)
    return {documentElement: copy, head, body, baseURI, doctype: serializeDoctype(document.doctype)}
  }

  /** Older built-in Popups kept a flow dialog inside an inline span. Move only
   * those generated pairs in the detached clone so HTML parsing preserves them. */
  private normalizeSerializedPopups(root: ParentNode) {
    for(const wrapper of root.querySelectorAll("span.ww-popup")) {
      const toggles = Array.from(wrapper.children).filter(child => child.localName === "button" && child.hasAttribute("popovertarget"))
      if(toggles.length !== 1) continue
      const toggle = toggles[0] as HTMLElement
      const id = toggle.getAttribute("popovertarget")
      if(!id || !/^popup-[0-9a-f-]{36}$/i.test(id)) continue
      const contents = Array.from(wrapper.children).filter(child => child.id === id && child.hasAttribute("popover"))
      if(contents.length !== 1 || Array.from(root.querySelectorAll("[id]")).filter(child => child.id === id).length !== 1) continue
      const content = contents[0]
      const dialog = content.ownerDocument.createElement("div")
      for(const attribute of Array.from(content.attributes)) dialog.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value)
      dialog.classList.add("ww-popup-content")
      if(!dialog.hasAttribute("role")) dialog.setAttribute("role", "dialog")
      const anchor = `--${id}`
      if(!toggle.style.getPropertyValue("anchor-name")) toggle.style.setProperty("anchor-name", anchor)
      if(!dialog.style.getPropertyValue("position-anchor")) dialog.style.setProperty("position-anchor", anchor)
      dialog.append(...Array.from(content.childNodes))
      content.remove()
      const block = wrapper.closest("p, h1, h2, h3, h4, h5, h6, pre")
      const placement = block ?? wrapper
      placement.after(dialog)
    }
  }

  /** `runtimeAssets` adds the widget runtime a detached document needs; the
   * live editor loads its own. */
  toHTML(innerBody=false, runtimeAssets=true, data: "defaults" | "current" = "defaults") {
    const root = this.cleanDocumentClone(data)
    if(!innerBody) {
      upgradeBundledDocumentThemes(root)
      if(runtimeAssets) this.features.dependency.appendSerializedAssets(root)
    }
    const serialize = prepareWidgetGroupingsForSerialization(root.documentElement)
    if(innerBody) return serialize(root.body.innerHTML)
    return serialize(`${root.doctype}${root.documentElement.outerHTML}`)
  }

  /** Serializes the authored document. Offline mode embeds declared resources
   * and fails explicitly when dependencies cannot be made self-contained. */
  async serializeHTML(offline=false, data: "defaults" | "current" = "defaults") {
    const root = this.cleanDocumentClone(data)
    upgradeBundledDocumentThemes(root)
    this.features.dependency.appendSerializedAssets(root)
    const {documentElement} = root
    await this.inlineBlobSources(documentElement)
    if(offline) {
      await this.bundleOfflinePackageModules(root)
      await this.inlineExternalResources(documentElement)
    }
    prepareWebsiteFrames(documentElement)
    const serialize = prepareWidgetGroupingsForSerialization(documentElement)
    return serialize(`${root.doctype}${documentElement.outerHTML}`)
  }

  async serializeRecoveryHTML() {
    const root = this.cleanDocumentClone()
    // Document metadata and body attributes alone do not warrant a checkpoint.
    if((!root.body.textContent?.trim() || documentLayoutMode(root.body) === "slides")
      && normalizePristineDocumentLayout({head: root.head.cloneNode(true) as HTMLHeadElement,
        body: root.body.cloneNode(true) as HTMLElement})) return null
    const assets = await this.snapshotMediaAssets(root.documentElement)
    const html = prepareWidgetGroupingsForSerialization(root.documentElement)(`${root.doctype}${root.documentElement.outerHTML}`)
    return {html, assets}
  }

  private blobURLPattern() { return /blob:(?:https?:\/\/|file:\/\/|null\/|nodedata:)[^\s,"'<>\)#]+/g }

  private *blobSourceAttributes(root: Document | DocumentFragment | Element) {
    const elements = root.nodeType === Node.ELEMENT_NODE
      ? [root as Element, ...Array.from(root.querySelectorAll("*"))]
      : Array.from(root.querySelectorAll("*"))
    for(const element of elements) {
      if(element instanceof HTMLTemplateElement) elements.push(...element.content.querySelectorAll("*"))
      for(const attribute of element.attributes) {
        if(attribute.value.includes("blob:")
          && ["src", "srcset", "href", "xlink:href", "data", "poster", "background", "style"].includes(attribute.name)) yield attribute
      }
    }
  }

  /** Embed transient media into a portable HTML or graphic export. */
  async inlineBlobSources(root: Document | DocumentFragment | Element) {
    const sources = new Map<string, Promise<string>>()
    let pending = true
    while(pending) {
      pending = false
      for(const attribute of this.blobSourceAttributes(root)) {
        const element = attribute.ownerElement
        if(!element) continue
        const original = attribute.value
        const urls = original.match(this.blobURLPattern())
        if(!urls) continue
        pending = true
        let value = original
        for(const url of urls) {
          let source = sources.get(url)
          if(!source) {
            source = this.readMediaBlob(url).then(blob => this.blobDataURL(blob))
            sources.set(url, source)
          }
          value = value.replaceAll(url, await source)
        }
        if(element.getAttributeNS(attribute.namespaceURI, attribute.localName) === original) {
          element.setAttributeNS(attribute.namespaceURI, attribute.name, value)
        }
      }
    }
  }

  private async bundleOfflinePackageModules(root: HTMLDocumentParts) {
    const {documentElement} = root
    const dependency = this.features.dependency
    const plan = dependency.packageDependencyPlan
    if(!plan?.map || !plan.entries.length) return
    const base = runtimeDocumentBaseURL()
    const entries = new Set(plan.entries.map(url => new URL(url, base).href))
    const scripts = Array.from(documentElement.querySelectorAll<HTMLScriptElement>('script[type="module"][src]'),
      script => ({script, url: new URL(script.getAttribute("src")!, base).href})).filter(({url}) => entries.has(url))
    if(!scripts.length) return
    const bundleOfflineModules = this.options.bundleOfflineModules
    if(!bundleOfflineModules) throw new Error("Offline export is unavailable in this editing session")
    const urls = scripts.map(({url}) => url)
    const bundled = new Set(urls)
    const widgetEntries = new Map<string, string>()
    for(const pkg of dependency.installedPackages) for(const member of pkg.members) {
      if(member.kind !== "widget" || !member.tagName || !member.scriptUrl) continue
      const url = new URL(member.scriptUrl, base).href
      if(bundled.has(url)) widgetEntries.set(member.tagName, url)
    }
    const {imports, assets} = this.features.widget.offlineRequirements(root, widgetEntries)
    const {js, css} = await bundleOfflineModules(urls, plan.map, base, imports)
    if(await hasOfflineModuleImports(js)) throw new Error("Offline package bundle contains unresolved module imports")
    const first = scripts[0].script
    const embeddedAssets = await Promise.all([...assets].map(async ([url, mimeType]) => {
      try {
        const resource = await (await this.fetchResource(url)).blob()
        // The declared MIME type takes priority over the response headers.
        const blob = mimeType ? new Blob([resource], {type: mimeType}) : resource
        return [url, await this.blobDataURL(blob)] as const
      }
      catch(error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`Could not embed offline asset ${url}: ${reason}`, {cause: error})
      }
    }))
    const manifest = first.ownerDocument.createElement("script")
    manifest.id = offlineAssetsId
    manifest.type = "application/json"
    // A URL can contain an HTML raw-text terminator.
    manifest.textContent = JSON.stringify(Object.fromEntries(embeddedAssets)).replaceAll("<", "\\u003c")
    root.head.insertBefore(manifest, root.head.querySelector(":scope > script"))
    const bundle = documentElement.ownerDocument.createElement("script")
    bundle.type = "module"
    bundle.src = await this.blobDataURL(new Blob([js], {type: "text/javascript"}))
    bundle.setAttribute(originalPackageEntriesAttribute, JSON.stringify(urls))
    first.replaceWith(bundle)
    scripts.slice(1).forEach(({script}) => script.remove())
    if(css) {
      const style = documentElement.ownerDocument.createElement("style")
      style.setAttribute(offlinePackageStyleAttribute, "")
      style.textContent = css
      bundle.before(style)
    }
  }

  private async inlineExternalResources(root: HTMLElement | DocumentFragment) {
    const jobs: Promise<void>[] = []
    const resources: Array<[string, string]> = [
      ["img[src], audio[src], video[src], source[src], track[src], input[type='image'][src]", "src"],
      ["video[poster]", "poster"],
      ["object[data]", "data"],
      ["a[download][href^='http:' i], a[download][href^='https:' i]", "href"],
    ]
    for(const frame of root.querySelectorAll<HTMLIFrameElement>("iframe[src], iframe[srcdoc]")) {
      const source = frame.getAttribute("src") ?? ""
      const html = !frame.hasAttribute("srcdoc") ? localWebsiteHTML(source) : null
      if(html === null) throw new Error("Offline export cannot embed an iframe's resource dependencies. Use HTML format for this document.")
      jobs.push((async () => {
        const page = new DOMParser().parseFromString(html, "text/html")
        await this.inlineBlobSources(page)
        await this.inlineExternalResources(page.documentElement)
        prepareWebsiteFrames(page)
        const bundled = `${serializeDoctype(page.doctype)}${page.documentElement.outerHTML}`
        // Keep exact input bytes in src when no resources needed rewriting.
        // Reopening restores the exact original even after dependency bundling.
        const parsedOriginal = new DOMParser().parseFromString(html, "text/html")
        if(page.documentElement.outerHTML === parsedOriginal.documentElement.outerHTML) return
        frame.setAttribute(originalURLAttribute("src"), source)
        frame.src = await this.blobDataURL(new Blob([bundled], {type: "text/html"}))
      })())
    }
    const svgResources: Array<[Element, string]> = []
    for(const element of root.querySelectorAll("image, use, feImage")) {
      if(element.namespaceURI !== "http://www.w3.org/2000/svg") continue
      for(const attribute of ["href", "xlink:href"]) {
        const value = element.getAttribute(attribute)?.trim()
        if(!value || value.startsWith("#") || /^data:/i.test(value)) continue
        if(element.localName !== "image") {
          throw new Error(`Offline export cannot embed external SVG ${element.localName} references. Use HTML format for this document.`)
        }
        svgResources.push([element, attribute])
      }
    }
    for(const [selector, attribute] of resources) {
      root.querySelectorAll<HTMLElement>(selector).forEach(element => {
        jobs.push(this.inlineResourceAttribute(element, attribute))
      })
    }
    for(const [element, attribute] of svgResources) {
      jobs.push(this.inlineResourceAttribute(element, attribute))
    }
    root.querySelectorAll<HTMLElement>("img[srcset], source[srcset]").forEach(element => {
      jobs.push(this.inlineSrcset(element))
    })
    root.querySelectorAll<HTMLScriptElement>("script").forEach(script => {
      jobs.push(this.inlineScript(script))
    })
    root.querySelectorAll<HTMLLinkElement>("link[rel~='stylesheet'][href]").forEach(link => {
      jobs.push(this.inlineStylesheet(link))
    })
    if(root.nodeType === Node.ELEMENT_NODE) jobs.push(this.inlineStyleAttribute(root as HTMLElement))
    root.querySelectorAll<HTMLElement>("[style]").forEach(element => {
      jobs.push(this.inlineStyleAttribute(element))
    })
    root.querySelectorAll<HTMLStyleElement>("style").forEach(style => {
      jobs.push(this.inlineStyleElement(style))
    })
    root.querySelectorAll<HTMLTemplateElement>("template").forEach(template => {
      jobs.push(this.inlineExternalResources(template.content))
    })
    await Promise.all(jobs)
  }

  private resolvedResourceURL(value: string, base = runtimeDocumentBaseURL()) {
    return new URL(value, base).href
  }

  private async fetchResource(value: string, base = runtimeDocumentBaseURL()) {
    const response = await fetch(this.resolvedResourceURL(value, base))
    if(!response.ok) throw new Error(`Could not fetch ${value}: ${response.status} ${response.statusText}`)
    return response
  }

  async blobDataURL(blob: Blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let binary = ""
    const chunkSize = 0x8000
    for(let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize))
    }
    return `data:${blob.type || "application/octet-stream"};base64,${btoa(binary)}`
  }

  private async resourceDataURL(value: string, base = runtimeDocumentBaseURL()) {
    if(value.startsWith("#") || /^data:/i.test(value)) return value
    const url = new URL(value, base)
    const fragment = url.hash
    url.hash = ""
    return await this.blobDataURL(await (await this.fetchResource(url.href)).blob()) + fragment
  }

  private async inlineResourceAttribute(element: Element, attribute: string) {
    const original = element.getAttribute(attribute)
    if(!original || /^data:/i.test(original)) return
    try {
      let data: string
      if(element.namespaceURI === "http://www.w3.org/2000/svg") {
        const response = await this.fetchResource(original)
        const blob = await response.blob()
        // A nested SVG may itself fetch external resources. Keep that case
        // explicit until its dependency graph can be bundled recursively.
        if(!/^image\/(?:png|jpeg|gif|webp|avif|bmp|x-icon|vnd.microsoft.icon)$/i.test(blob.type)) {
          throw new Error("Offline export only embeds raster SVG image references. Use HTML format for nested SVG resources.")
        }
        data = await this.blobDataURL(blob) + new URL(original, runtimeDocumentBaseURL()).hash
      }
      else data = await this.resourceDataURL(original)
      element.setAttribute(originalURLAttribute(attribute), original)
      if(attribute === "xlink:href") element.setAttributeNS("http://www.w3.org/1999/xlink", attribute, data)
      else element.setAttribute(attribute, data)
    }
    catch(error) {
      throw new Error(`Could not inline ${original} for offline export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async inlineSrcset(element: HTMLElement) {
    const original = element.getAttribute("srcset")
    if(!original) return
    // URLs may contain commas (notably data URLs). A candidate URL ends at
    // whitespace; only trailing commas or commas after descriptors separate it.
    const inlined: string[] = []
    let offset = 0
    while(offset < original.length) {
      while(/[\t\n\f\r ,]/.test(original[offset] ?? "") && offset < original.length) offset++
      const start = offset
      while(offset < original.length && !/[\t\n\f\r ]/.test(original[offset])) offset++
      let url = original.slice(start, offset)
      if(!url) break
      let descriptors = ""
      if(url.endsWith(",")) url = url.replace(/,+$/, "")
      else {
        const descriptorStart = offset
        let parentheses = 0
        while(offset < original.length) {
          const character = original[offset]
          if(character === "," && !parentheses) break
          if(character === "(") parentheses++
          if(character === ")") parentheses = Math.max(0, parentheses - 1)
          offset++
        }
        descriptors = original.slice(descriptorStart, offset).trim()
        offset++
      }
      inlined.push(`${await this.resourceDataURL(url)}${descriptors ? ` ${descriptors}` : ""}`)
    }
    element.setAttribute(originalURLAttribute("srcset"), original)
    element.setAttribute("srcset", inlined.join(", "))
  }

  private async inlineScript(script: HTMLScriptElement) {
    const original = script.getAttribute("src")
    const embedded = !!original && /^data:/i.test(original)
    try {
      const source = embedded ? dataURLText(original!) : original ? await (await this.fetchResource(original)).text() : script.textContent ?? ""
      if(source === null) throw new Error("Invalid embedded script")
      const type = script.type.trim().toLowerCase()
      if(!type || type === "module" || /^(?:text|application)\/(?:java|ecma)script$/.test(type)) {
        if(await hasOfflineModuleImports(source)) throw new Error("Offline export cannot bundle this module dependency graph. Use HTML format for this document.")
      }
      if(!original || embedded) return
      script.setAttribute(originalURLAttribute("src"), original)
      // Keep external script semantics and avoid HTML raw-text terminators in
      // JavaScript strings being interpreted as markup on reopening.
      script.src = await this.blobDataURL(new Blob([source], {type: "text/javascript"}))
      script.textContent = ""
    }
    catch(error) {
      throw new Error(`Could not inline ${original || "inline script"} for offline export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async inlineStylesheet(link: HTMLLinkElement) {
    const original = link.getAttribute("href")
    if(!original) return
    try {
      const response = await this.fetchResource(original)
      const base = response.url || this.resolvedResourceURL(original)
      const css = await this.inlineCSS(await response.text(), base, new Set([base]))
      link.setAttribute(originalURLAttribute("href"), original)
      link.href = await this.blobDataURL(new Blob([css], {type: "text/css"}))
      // The embedded stylesheet has different bytes after its URLs are changed.
      if(link.hasAttribute("integrity")) {
        link.setAttribute(originalURLAttribute("integrity"), link.getAttribute("integrity")!)
        link.removeAttribute("integrity")
      }
    }
    catch(error) {
      throw new Error(`Could not inline stylesheet ${original} for offline export: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async inlineStyleAttribute(element: HTMLElement) {
    const original = element.getAttribute("style")
    if(!original) return
    const rewritten = await this.inlineCSS(original, runtimeDocumentBaseURL())
    if(rewritten === original) return
    element.setAttribute(originalURLAttribute("style"), original)
    element.setAttribute("style", rewritten)
  }

  private async inlineStyleElement(style: HTMLStyleElement) {
    const original = style.textContent ?? ""
    const rewritten = await this.inlineCSS(original, runtimeDocumentBaseURL())
    if(rewritten === original) return
    style.setAttribute(originalURLAttribute("text"), original)
    style.textContent = rewritten
  }

  private async inlineCSS(css: string, base: string, ancestors = new Set<string>()): Promise<string> {
    // Tokenization handles escapes, comments, quoted parentheses and modern
    // @import qualifiers without normalizing any unrelated authored CSS.
    const tokens = tokenizeCSS({css}).filter(token => ![TokenType.Whitespace, TokenType.Comment, TokenType.EOF].includes(token[0]))
    const replacements: Array<Promise<{start: number, end: number, value: string} | null>> = []
    // Token values are unescaped; quote them again for a CSS string.
    const cssURL = (value: string) => `url("${value.replace(/[\\"\n\r\f]/g, character => `\\${character.charCodeAt(0).toString(16)} `)}")`
    const functions: string[] = []
    for(let index = 0; index < tokens.length; index++) {
      let token = tokens[index]
      let end = token[3] + 1
      const previous = tokens[index - 1]
      const isImport = previous?.[0] === TokenType.AtKeyword && previous[4].value.toLowerCase() === "import"
      let value: string | undefined
      if(token[0] === TokenType.URL) value = token[4].value
      else if(token[0] === TokenType.Function && token[4].value.toLowerCase() === "url") {
        const argument = tokens[index + 1]
        const close = tokens[index + 2]
        if(argument?.[0] === TokenType.String && close?.[0] === TokenType.CloseParen) {
          value = argument[4].value
          end = close[3] + 1
          index += 2
        }
      }
      else if(token[0] === TokenType.String && (isImport || /^(?:-webkit-)?image-set$/.test(functions.at(-1) ?? ""))) {
        value = token[4].value
      }
      if(value !== undefined) {
        const start = token[2]
        const url = value
        replacements.push((async () => {
          if(!isImport) {
            const data = await this.resourceDataURL(url, base)
            // Data and fragment URLs stay as authored.
            return data === url ? null : {start, end, value: cssURL(data)}
          }
          const href = this.resolvedResourceURL(url, base)
          let imported = ""
          if(!ancestors.has(href)) {
            const response = await this.fetchResource(href)
            const redirected = response.url || href
            if(!ancestors.has(redirected)) {
              imported = await this.inlineCSS(await response.text(), redirected, new Set([...ancestors, href, redirected]))
            }
          }
          const data = await this.blobDataURL(new Blob([imported], {type: "text/css"}))
          return {start, end, value: cssURL(data)}
        })())
      }
      else if(token[0] === TokenType.Function) functions.push(token[4].value.toLowerCase())
      else if(token[0] === TokenType.OpenParen) functions.push("")
      else if(token[0] === TokenType.CloseParen) functions.pop()
    }
    const resolved = await Promise.all(replacements)
    let result = css
    resolved.reverse().forEach(replacement => {
      if(replacement) result = result.slice(0, replacement.start) + replacement.value + result.slice(replacement.end)
    })
    return result
  }

  /** Produces the two clipboard flavors from one cleaned selection clone so
   * native and programmatic copy cannot diverge or leak editing markers. */
  serializeClipboardFragment(fragment: DocumentFragment, innerText?: string) {
    for(const toggle of fragment.querySelectorAll(".ww-popup button[popovertarget]")) {
      const id = toggle.getAttribute("popovertarget")
      const content = id && document.getElementById(id)
      if(!content || popupElementRole(content) !== "content"
        || Array.from(fragment.querySelectorAll("[id]")).some(element => element.id === id)) continue
      let top: Node = toggle
      while(top.parentNode && top.parentNode !== fragment) top = top.parentNode
      if(top.parentNode === fragment) top.parentNode.insertBefore(content.cloneNode(true), top.nextSibling)
    }
    this.normalizeSerializedPopups(fragment)
    this.doc.widgetData.writeDefaults(fragment)
    this.schema.enforceMedia(fragment)
    this.clearEditingArtifacts(fragment)
    const text = innerText ?? plainTextFromDOM(fragment, element => this.schema.isBlock(element))
    const container = fragment.ownerDocument.createElement("div")
    container.append(fragment)
    const serialize = prepareWidgetGroupingsForSerialization(container)
    const html = serialize(container.innerHTML)
    // A clipboard-only format hint preserves authored structure and styling
    // when reused in WebWriter. It is removed before insertion and never
    // bypasses active-content sanitization.
    const layout = this.features.manipulation.clipboardLayoutHint()
    const clipboardHTML = `<meta name="webwriter-clipboard" content="1"${layout ? ` data-layout="${layout}"` : ""}>${html}`
    return {html, text, clipboardHTML}
  }

  #onCopy = (ev: ClipboardEvent) => {
    if(isAppendixInteraction(ev) || isWidgetShadowInteraction(ev, this.schema) || isFormControlInteraction(ev) || !ev.clipboardData || $.isEmpty) return
    ev.preventDefault()
    const {clipboardHTML: html, text} = this.serializeClipboardFragment($.copy(), $.selectedElement instanceof HTMLElement ? $.selectedElement.innerText : undefined)
    ev.clipboardData.setData("text/html", html)
    ev.clipboardData.setData("text/plain", text)
  }

  clearEditingArtifacts(node: Node = document) {
    clearEditorArtifacts(node, this.ignoreAttrs, this.features.widget.isWidget)
  }

  /** Sanitizes and flattens detached HTML before running structural import
   * repair. Transfers additionally strip styling and excluded marks. */
  prepareHTMLFragment(fragment: DocumentFragment, transfer=false, repair=true, context: Element | null = null) {
    hydrateWidgetGroupings(fragment)
    if(transfer) stripOfficeTablePlaceholders(fragment)
    // Convert PRE after transfer sanitization so its whitespace styles survive.
    if(repair) this.schema.enforceMedia(fragment, false)
    this.clearEditingArtifacts(fragment)
    const removedUnsafeItems = stripActiveContent(fragment, {
      allowIframes: true,
      protectedIframeOrigins: [this.#bridgeOrigin],
      unwrapUnsupportedElements: repair,
      ...(transfer ? {removeAttribute: (attribute: Attr) => ["style", "class"].includes(attribute.name.toLowerCase())} : {}),
    })
    flattenDocumentSections(fragment, context)
    if(transfer) {
      stripExcludedMarks(fragment)
      this.canonizeTransferredContent(fragment)
    }
    // Keep template contents inert until insertion, after sanitization and
    // structural repair have finished.
    const stagingBody = fragment.ownerDocument.createElement("body")
    stagingBody.append(fragment)
    if(repair) this.schema.checkAndCorrect(stagingBody, true)
    const prepared = stagingBody.ownerDocument.createDocumentFragment()
    prepared.append(...Array.from(stagingBody.childNodes))
    return {fragment: prepared, removedUnsafeItems}
  }

  /** Canonical aliases apply only to incoming content, never to live DOM.
   * Widget contents remain atomic; sanitization still visits their children. */
  private canonizeTransferredContent(root: ParentNode) {
    Array.from(root.children).forEach(element => {
      if(element.namespaceURI !== "http://www.w3.org/1999/xhtml"
        || element.localName.includes("-") || element.hasAttribute("is")) return
      const name = canonicalMarkName(element.localName)
        ?? (element.localName === "strike" ? "s" : element.localName)
      if(name !== element.localName) {
        const replacement = document.createElement(name)
        Array.from(element.attributes).forEach(attribute => replacement.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value))
        replacement.append(...Array.from(element.childNodes))
        element.replaceWith(replacement)
        element = replacement
      }
      if(element.localName === "img" && element.parentElement?.localName !== "picture") {
        const picture = document.createElement("picture")
        element.replaceWith(picture)
        picture.append(element)
      }
      // Read live control properties before changing detached content.
      const value = element.localName === "input"
        ? (element as HTMLInputElement).value
        : element.localName === "textarea" ? (element as HTMLTextAreaElement).value
        : null
      if(element instanceof HTMLTemplateElement) this.canonizeTransferredContent(element.content)
      this.canonizeTransferredContent(element)
      if(isFormElementType(element.localName)) {
        if(value !== null) element.replaceWith(element.ownerDocument.createTextNode(value))
        else {
          // Preserve labels and rich fallback content; value-only controls
          // still contribute their authored value as text.
          if(!element.textContent && element.hasAttribute("value")) {
            element.append(element.ownerDocument.createTextNode(element.getAttribute("value")!))
          }
          element.replaceWith(...Array.from(element.childNodes))
        }
      }
      // Captions lose their figure context when transferred figures are unwrapped.
      // Unwrap them too so schema repair does not recreate a figure around them.
      else if(isSectionElement(element) || element.localName === "figcaption") {
        element.replaceWith(...Array.from(element.childNodes))
      }
    })
  }

  parseHTMLFragment(html: string, transfer=false, repair=true, context: Element | null = null) {
    const template = document.createElement("template")
    template.innerHTML = html
    // Browsers can prepend encoding metadata to clipboard HTML. Remove it
    // before the internal clipboard hint disables transfer normalization.
    if(transfer) Array.from(template.content.children).forEach(element => {
      if(element.matches("meta[charset]")) element.remove()
    })
    const clipboardHint = Array.from(template.content.children).find(element => element.matches('meta[name="webwriter-clipboard"][content="1"]'))
    if(clipboardHint) {
      clipboardHint.remove()
      if(transfer) {
        transfer = false
        repair = false
      }
    }
    return {...this.prepareHTMLFragment(template.content, transfer, repair, context), clipboardLayout: clipboardHint?.getAttribute("data-layout") ?? null}
  }


}
