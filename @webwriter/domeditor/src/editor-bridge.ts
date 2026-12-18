import {validateDistributionConfig} from "./distribution.js"
import type {DistributionSelection} from "./features/distribution"
import {isCaptionEnumeration} from "./caption-enumeration"
import {isAttachmentSelectionState, isLinkSelectionState, type AttachmentSelectionState, type LinkSelectionState} from "./links"
import {
  canonicalMarkName,
  isMarkAttributeName,
  isRubyState,
  isStyleMarkName,
  isWidgetMarkName,
  type MarkAttributeValues,
  type MarkName,
  type RubyState,
  type StyleMarkValues,
  type WidgetMarkName,
} from "./marks"
import {isDocumentBlobAsset, isEditorStateUpdate, type EditorStateSnapshot} from "./editor-state"
import {isMediaType, type MediaSelectionState} from "./media"
import type {WebWriterPackage} from "./packages"
import {type TableSelectionState} from "./table"
import {isGraphicShapeType, type GraphicSelectionState} from "./graphic"
import type {MathSelectionState} from "./math"
import type {DocumentHeadElementState, DocumentHeadState} from "./document-head"
import {isDialogClosedBy, type DialogSelectionState} from "./dialog"
import {isSectionName, type SectionName} from "./sections"
import type {ElementAttributeState} from "./element-attributes"
import {isRecord, isWidgetFileFormat, isWidgetOptionsState, type UnknownRecord, type WidgetOptionsState} from "./widget-options"
import type {LayoutSelectionState} from "./layouts"
import type {DocumentLayoutState} from "./document-layout"
import {isDocumentLayoutMode} from "./document-template"
import {nodeAtPath} from "./dom-readers"
import type {DOMEditor} from "./domeditor"

export const executeCompleteEvent = "dom-editor-execute-complete"
export const executeFailureEvent = "dom-editor-execute-failure"
export const selectionChangeEvent = "dom-editor-selection-change"
export const markStateChangeEvent = "dom-editor-mark-state-change"
export const commentStateChangeEvent = "dom-editor-comment-state-change"
export const commentReviewRequestEvent = "dom-editor-comment-review-request"
export const proofreadingStateChangeEvent = "dom-editor-proofreading-state-change"
export const proofreadingDictionaryAddEvent = "dom-editor-proofreading-dictionary-add"
export const presenceChangeEvent = "dom-editor-presence-change"
export const documentHeadStateChangeEvent = "dom-editor-document-head-state-change"
export const historyStateChangeEvent = "dom-editor-history-state-change"
export const undoStateChangeEvent = "dom-editor-undo-state-change"
export function supportsTouchKeyboard(view: Window) {
  return view.navigator.maxTouchPoints > 0 || view.matchMedia?.("(any-pointer: coarse)").matches === true
}

export const initializeEditorMessage = "initialize-editor"
export const loadWidgetsMessage = "load-widgets"
export const editorFrameControlMessage = "editor-frame-control"
export const aiEditReviewEvent = "dom-editor-ai-edit-review"
export const textKeyboardRequestEvent = "editor-text-entry"
export const shapeKeyboardInputEvent = "dom-editor-shape-keyboard-input"
export const mathKeyboardTabEvent = "dom-editor-math-keyboard-tab"
export const attachmentConfirmationEvent = "editor-attachment-confirmation"
/** An empty media element asks the application window to search for media (media-search.ts). */
export const mediaSearchRequestEvent = "editor-media-search-request"

export type SelectionBookmark = {
  anchorNode: Node
  anchorOffset: number
  focusNode: Node
  focusOffset: number
}

export function captureEditorSelection(document: Document | null): SelectionBookmark | null {
  const selection = document?.getSelection()
  const body = document?.body
  if(!selection?.anchorNode || !selection.focusNode || !body?.contains(selection.anchorNode)
    || !body.contains(selection.focusNode)) return null
  return {
    anchorNode: selection.anchorNode, anchorOffset: selection.anchorOffset,
    focusNode: selection.focusNode, focusOffset: selection.focusOffset,
  }
}

export function restoreEditorSelectionBookmark(document: Document | null, bookmark: SelectionBookmark | null) {
  const body = document?.body
  if(!bookmark || !body?.contains(bookmark.anchorNode) || !body.contains(bookmark.focusNode)) return
  const clampOffset = (node: Node, offset: number) => Math.min(offset,
    node.nodeType === Node.TEXT_NODE ? node.textContent?.length ?? 0 : node.childNodes.length)
  try {
    document?.getSelection()?.setBaseAndExtent(bookmark.anchorNode, clampOffset(bookmark.anchorNode, bookmark.anchorOffset),
      bookmark.focusNode, clampOffset(bookmark.focusNode, bookmark.focusOffset))
  }
  catch { /* Concurrent edits may have replaced the saved endpoints. */ }
}

/** Preserve an active control or proxy before returning focus to the body. */
export function focusActiveEditorInteraction(view: Window | null, features?: Pick<DOMEditor["features"], "media" | "graphic" | "mark" | "selection">) {
  if(features?.media?.isPlaceholderInteraction) {
    view?.focus()
    return true
  }
  if(features?.graphic?.textEditingRange) {
    view?.focus()
    features.graphic.focusTextInput()
    return true
  }
  return features?.mark?.focusWidgetText() || features?.selection?.focusCapturedWidget?.() || false
}

/** Text-node boundaries lost when a DOM snapshot is serialized as HTML. */
export type SnapshotTextNodeRun = {
  /** Child-node path from the snapshot root to the first text node in the run. */
  path: number[]
  /** UTF-16 lengths of each consecutive text node in the run. */
  lengths: number[]
}

/** Captures adjacent and empty text nodes without changing the live DOM. */
export function captureSnapshotTextNodeRuns(root: Node): SnapshotTextNodeRun[] {
  const runs: SnapshotTextNodeRun[] = []
  const visit = (parent: Node, parentPath: number[]) => {
    const children = parent.childNodes
    for(let index = 0; index < children.length;) {
      const child = children[index]
      if(child.nodeType === 3) {
        const path = [...parentPath, index]
        const lengths: number[] = []
        while(index < children.length && children[index].nodeType === 3) {
          lengths.push((children[index] as Text).data.length)
          index++
        }
        if(lengths.length > 1 || lengths[0] === 0) runs.push({path, lengths})
      }
      else {
        visit(child, [...parentPath, index])
        index++
      }
    }
  }
  visit(root, [])
  return runs
}

/** Restores captured text-node boundaries in a parsed snapshot. Invalid or
 * stale paths are ignored so malformed metadata cannot disturb the snapshot. */
export function restoreSnapshotTextNodeRuns(root: Node, runs: unknown): void {
  if(!Array.isArray(runs)) return
  for(const value of runs) {
    if(!value || typeof value !== "object" || Array.isArray(value)) continue
    const run = value as Partial<SnapshotTextNodeRun>
    if(!Array.isArray(run.path) || run.path.length === 0 || !Array.isArray(run.lengths) || run.lengths.length === 0) continue
    let valid = true
    for(const index of run.path) if(!Number.isSafeInteger(index) || index < 0) valid = false
    let total = 0
    for(const length of run.lengths) {
      if(!Number.isSafeInteger(length) || length < 0 || length > Number.MAX_SAFE_INTEGER - total) {
        valid = false
        break
      }
      total += length
    }
    if(!valid) continue

    const path = run.path as number[]
    const lengths = run.lengths as number[]
    const index = path[path.length - 1]
    const parent = nodeAtPath(root, path.slice(0, -1))
    if(!parent || index > parent.childNodes.length) continue

    if(total === 0) {
      if(parent.nodeType !== 1 && parent.nodeType !== 11) continue
      const reference = parent.childNodes[index] ?? null
      const doc = parent.ownerDocument
      if(!doc) continue
      for(let part = 0; part < lengths.length; part++) parent.insertBefore(doc.createTextNode(""), reference)
      continue
    }

    const first = parent.childNodes[index]
    if(!first || first.nodeType !== 3 || (first as Text).data.length !== total) continue
    let text = first as Text
    for(let part = 0; part < lengths.length - 1; part++) text = text.splitText(lengths[part])
  }
}

export type ShapeKeyboardInput = {
  type: "keydown" | "keyup"
  key: string
  code: string
  altKey: boolean
  shiftKey: boolean
  capsLock: boolean
  repeat: boolean
}

/** Relative DOM positions survive package installation replacing the iframe. */
export type RibbonDropPosition = {
  anchor: unknown
  layout: "document" | "canvas" | "slides" | "board" | "graphic"
  nested?: true
  x?: number
  y?: number
  float?: "left" | "right"
}

/** Authored selection captured before preparing a package insertion. */
export type PackageInsertionSelection = {
  start: unknown
  end: unknown
  html: string | null
  command?: true
}

export function isPackageInsertionSelection(value: unknown): value is PackageInsertionSelection {
  return isRecord(value) && isRecord(value.start) && isRecord(value.end)
    && (value.html === null || typeof value.html === "string")
    && (value.command === undefined || value.command === true)
}

/** Chromium withholds drag events from a frame of another site than the one
 * that started the drag, so the host relays its ribbon drags over the editor
 * frame. Coordinates are relative to the frame's viewport. */
export type HostDragDetail = {
  event: "dragover" | "drop" | "dragleave"
  x: number
  y: number
  data: Record<string, string>
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}

/** Replays a relayed host drag where the native one would have been delivered. */
export function replayHostDrag(detail: Partial<HostDragDetail>, doc: Document = document) {
  const {event, x, y, data} = detail
  if(event !== "dragover" && event !== "drop" && event !== "dragleave" || !Number.isFinite(x) || !Number.isFinite(y)
    || !data || typeof data !== "object") return false
  const transfer = new DataTransfer()
  for(const [type, value] of Object.entries(data)) if(typeof value === "string") transfer.setData(type, value)
  const target = event === "dragleave" ? doc.body : doc.elementFromPoint(x!, y!) ?? doc.body
  const drag = new DragEvent(event, {
    bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: transfer,
    ctrlKey: detail.ctrlKey === true, altKey: detail.altKey === true,
    shiftKey: detail.shiftKey === true, metaKey: detail.metaKey === true,
  })
  return !target.dispatchEvent(drag)
}

export type HostPointerDetail = {
  event: "pointerdown" | "pointermove" | "pointerup" | "pointercancel"
  x: number
  y: number
  pointerId: number
  buttons: number
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
}

/** Chrome device emulation can deliver touch to the cross-site iframe element
 * itself. Replay that input through the document's ordinary pointer handlers. */
export function replayHostPointer(detail: Partial<HostPointerDetail>, doc: Document = document) {
  if(!["pointerdown", "pointermove", "pointerup", "pointercancel"].includes(detail.event ?? "")
    || !Number.isFinite(detail.x) || !Number.isFinite(detail.y) || !Number.isInteger(detail.pointerId)) return false
  let target = doc.elementFromPoint(detail.x!, detail.y!) ?? doc.body
  // Preserve composed origins for widget controls and appendix UI.
  for(let inner = target.shadowRoot?.elementFromPoint?.(detail.x!, detail.y!);
    inner && inner !== target; inner = target.shadowRoot?.elementFromPoint?.(detail.x!, detail.y!)) {
    if(target === doc.body && inner.localName === "slot" && !inner.getAttribute("name")) break
    target = inner
  }
  const event = new PointerEvent(detail.event!, {
    bubbles: true, composed: true, cancelable: true, pointerType: "touch", isPrimary: true,
    pointerId: detail.pointerId, button: detail.event === "pointermove" ? -1 : 0,
    buttons: detail.buttons ?? 0, clientX: detail.x, clientY: detail.y,
    ctrlKey: detail.ctrlKey === true, altKey: detail.altKey === true,
    shiftKey: detail.shiftKey === true, metaKey: detail.metaKey === true,
  })
  return !target.dispatchEvent(event)
}

export type AIEditReviewAction = "accept" | "reject" | "revise"

export type AIEditReviewMessage = {
  type: typeof aiEditReviewEvent
  detail: {
    editId: string
    action: AIEditReviewAction
  }
}

export function isAIEditReviewMessage(value: unknown): value is AIEditReviewMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<AIEditReviewMessage>
  return message.type === aiEditReviewEvent
    && !!message.detail
    && typeof message.detail === "object"
    && typeof message.detail.editId === "string"
    && (message.detail.action === "accept" || message.detail.action === "reject" || message.detail.action === "revise")
}

export type WidgetReference = {
  name: string
  version: string
}

export type InitializeEditorMessage = {
  type: typeof initializeEditorMessage
  syncUrl: string
  /** Per-iframe capability used to bind postMessage traffic to this frame. */
  bridgeNonce?: string
  /** Distinguishes document updates from replaced iframe realms. */
  documentReplicaId?: string
  initialState?: EditorStateSnapshot
  language?: string
  interfaceLanguage?: string
  username?: string
  disableAnimations?: boolean
  touchKeyboard?: boolean
  shortcuts?: Record<string, string>
  proofreadingDictionary?: string[]
  proofreadingAllowed?: boolean
  proofreadingEnabled?: boolean
  accessibilityReviewEnabled?: boolean
  commentHighlighting?: boolean
}

export type LoadWidgetsMessage = {
  type: typeof loadWidgetsMessage
  bridgeNonce?: string
  widgets: WidgetReference[]
  /** Already-resolved package metadata. Local development packages use this
   * path because their assets cannot be resolved through the npm registry. */
  packages?: WebWriterPackage[]
  /** Exact resolutions from a saved document or the current installed set. */
  importMap?: import("@jspm/import-map").IImportMap
}

const isOptionalString = (value: unknown) => value === undefined || typeof value === "string"

const isPackageMember = (value: unknown) => {
  if(!value || typeof value !== "object" || Array.isArray(value)) return false
  const member = value as Record<string, unknown>
  return typeof member.id === "string"
    && typeof member.packageName === "string"
    && typeof member.packageVersion === "string"
    && typeof member.exportName === "string"
    && (member.kind === "widget" || member.kind === "snippet")
    && typeof member.label === "string"
    && typeof member.insertable === "boolean"
    && isOptionalString(member.description)
    && isOptionalString(member.iconUrl)
    && isOptionalString(member.tagName)
    && isOptionalString(member.htmlUrl)
    && isOptionalString(member.scriptUrl)
    && isOptionalString(member.styleUrl)
}

export function isInitializeEditorMessage(value: unknown): value is InitializeEditorMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<InitializeEditorMessage>
  let validSyncUrl = false
  if(typeof message.syncUrl === "string" && message.syncUrl.length > 0) {
    try {
      const url = new URL(message.syncUrl)
      validSyncUrl = ["ws:", "wss:"].includes(url.protocol)
    }
    catch {
      validSyncUrl = false
    }
  }
  return message.type === initializeEditorMessage
    && validSyncUrl
    && (message.bridgeNonce === undefined || typeof message.bridgeNonce === "string" && message.bridgeNonce.length >= 16)
    && isOptionalString(message.documentReplicaId)
    && isOptionalString(message.language)
    && isOptionalString(message.interfaceLanguage)
    && (message.username === undefined || typeof message.username === "string")
    && (message.touchKeyboard === undefined || typeof message.touchKeyboard === "boolean")
    && (message.disableAnimations === undefined || typeof message.disableAnimations === "boolean")
    && (message.proofreadingEnabled === undefined || typeof message.proofreadingEnabled === "boolean")
    && (message.proofreadingAllowed === undefined || typeof message.proofreadingAllowed === "boolean")
    && (message.accessibilityReviewEnabled === undefined || typeof message.accessibilityReviewEnabled === "boolean")
    && (message.commentHighlighting === undefined || typeof message.commentHighlighting === "boolean")
    && (message.proofreadingDictionary === undefined || Array.isArray(message.proofreadingDictionary)
      && message.proofreadingDictionary.every(word => typeof word === "string" && Boolean(word.trim()) && !/\s/u.test(word)))
    && (message.shortcuts === undefined || !!message.shortcuts && typeof message.shortcuts === "object"
      && !Array.isArray(message.shortcuts) && Object.values(message.shortcuts).every(value => typeof value === "string"))
    && (message.initialState === undefined || (
      !!message.initialState
      && typeof message.initialState === "object"
      && isEditorStateUpdate(message.initialState.update)
      && (message.initialState.assets === undefined
        || Array.isArray(message.initialState.assets) && message.initialState.assets.every(isDocumentBlobAsset))
    ))
}

export function isLoadWidgetsMessage(value: unknown): value is LoadWidgetsMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<LoadWidgetsMessage>
  const packages = message.packages
  const importMap = message.importMap
  return message.type === loadWidgetsMessage
    && (message.bridgeNonce === undefined || typeof message.bridgeNonce === "string" && message.bridgeNonce.length >= 16)
    && Array.isArray(message.widgets)
    && (importMap === undefined || !!importMap && typeof importMap === "object" && !Array.isArray(importMap)
      && (importMap.imports === undefined || !!importMap.imports && typeof importMap.imports === "object" && !Array.isArray(importMap.imports))
      && (importMap.scopes === undefined || !!importMap.scopes && typeof importMap.scopes === "object" && !Array.isArray(importMap.scopes)))
    && message.widgets.every(widget => !!widget
      && typeof widget === "object"
      && typeof widget.name === "string"
      && typeof widget.version === "string",
    )
    && (packages === undefined || Array.isArray(packages) && packages.every(pkg => !!pkg
      && typeof pkg === "object"
      && typeof pkg.name === "string"
      && typeof pkg.version === "string"
      && Array.isArray(pkg.members)
      && Array.isArray(pkg.scripts)
      && Array.isArray(pkg.styles)
      && pkg.members.every(isPackageMember)
      && pkg.scripts.every(script => typeof script === "string")
      && pkg.styles.every(style => typeof style === "string")
      && isOptionalString(pkg.migrationUrl)
      && (pkg.tests === undefined || Array.isArray(pkg.tests) && pkg.tests.every(test => !!test && typeof test === "object"
        && typeof test.name === "string" && typeof test.scriptUrl === "string" && isOptionalString(test.styleUrl))),
    ))
}

export type SelectionPathItem = {
  /** The child-node path from BODY to this element. */
  path: number[]
  /** Runtime identity of the active authored element, for targeted actions. */
  targetId?: string
  targetSelected?: boolean
  /** The human-readable name shown in the breadcrumb. */
  name: string
  /** A package-defined name that already reflects its own localization. */
  literalName?: boolean
  /** Translation source and ordinal for numbered layout items. */
  numberedName?: {source: string, number: number}
  /** The key used by the shared icon renderer. */
  icon?: string
  /** An optional package-provided icon displayed instead of the shared icon. */
  iconUrl?: string
  /** Whether this image currently resolves to an authored image map. */
  imageMap?: boolean
  /** This top-level element occupies the document viewport. */
  fillViewport?: boolean
  /** The element's computed non-static positioning mode, omitting relative positioning without an offset. */
  position?: "absolute" | "fixed" | "relative" | "sticky"
  /** The element's authored left or right float, including floats hidden by responsive styles. */
  float?: "far-left" | "far-right"
  /** Responsive single-lane layout currently places this left float on the right. */
  floatForcedRight?: boolean
  /** Responsive layout has no side lanes and keeps this right float in normal flow. */
  floatRightInFlow?: boolean
  /** Whether this element anchors positioning in the current selection path. */
  positionAnchor?: boolean
  /** Transparent section wrappers applying to this structural element. */
  sections?: SelectionPathSection[]
}

export type SelectionPathSection = Pick<SelectionPathItem, "fillViewport" | "position" | "positionAnchor" | "float" | "floatForcedRight" | "floatRightInFlow"> & {
  /** The child-node path from BODY to the section wrapper. */
  path: number[]
  /** The wrapper's semantic HTML element type. */
  type: SectionName
  /** The human-readable type shown beside the element name. */
  name: string
  /** The key used by the shared icon renderer. */
  icon?: string
}

export type SectionSelectionState = {
  path: number[]
  type: SectionName
}

export type SelectionGap = {
  /** The child-node path of the element containing the gap. */
  parentPath: number[]
  /** The child-node offset where the gap sits. */
  offset: number
}

export type ElementStyleDeclaration = {
  value: string
  priority: "" | "important"
}

export type ElementStyleMutation = string | null | ElementStyleDeclaration

/** Text-bearing HTML block types exposed as paragraph-format choices. */
export const blockFormatTags = [
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
] as const

export type BlockFormatTag = typeof blockFormatTags[number]

export function isBlockFormatTag(value: string): value is BlockFormatTag {
  return blockFormatTags.includes(value as BlockFormatTag)
}

/** A serializable, DOM-derived projection of the element currently targeted
 * by element-style commands. Computed values are limited to the property names
 * requested by the host so ordinary selection changes stay inexpensive. */
export type ElementStyleState = {
  target: {
    documentRoot?: true
    fillViewport?: boolean
    canFillViewport?: boolean
    boardRole?: "group" | "column" | "card"
    popupRole?: "toggle" | "content"
    float?: "none" | "far-left" | "far-right"
    floatSticky?: boolean
    fullWidth?: boolean
    canFullWidth?: boolean
    alignment?: "left" | "center" | "right"
    canMoveUp?: boolean
    canMoveDown?: boolean
    placement?: {canMoveUp: boolean, canMoveDown: boolean}
    grouping?: {grouped: boolean, canCreate: boolean, canUngroup: boolean, canJoinLeft: boolean, canJoinRight: boolean}
    spatialGrouping?: {canGroup: boolean, canUngroup: boolean}
    localName: string
    namespaceURI: string | null
  } | null
  inline: Record<string, ElementStyleDeclaration>
  /** At least one targeted element has a style attribute, including differing group styles. */
  hasInlineStyles?: boolean
  /** CSS declarations explicitly present in the authored style attribute. */
  authoredProperties?: string[]
  computed: Record<string, string>
  context: {
    display: string
    parentDisplay: string
    positioning?: boolean
    floatLeftForcedRight?: boolean
    floatRightInFlow?: boolean
  }
}

/** A type-specific projection of selected authored elements and their containers. */
export type SelectedElementTypeState = {
  element: ElementAttributeState
  style: ElementStyleState
  count: number
  /** Authored properties/options also include differing values, for resetting the group. */
  styleProperties: string[]
  configuredWidgetOptions: string[]
  widget?: WidgetOptionsState
  distributions?: DistributionSelection[]
}

export type ElementSelectionType = Pick<ElementAttributeState, "localName" | "namespaceURI"> & {
  /** Widget instance scope; IDs survive reordering, paths cover uninstalled custom elements. */
  id?: string
  path?: number[]
}

export type WidgetConversionState = {
  /** The same frame-local identity used by element attributes. */
  sourceId: string
  targets: {tag: string, name: string, icon: string, iconUrl?: string}[]
  imports?: string[]
  exports?: string[]
}

export function isElementSelectionType(value: unknown): value is ElementSelectionType {
  return !!value && typeof value === "object"
    && typeof (value as ElementSelectionType).localName === "string"
    && ((value as ElementSelectionType).namespaceURI === null || typeof (value as ElementSelectionType).namespaceURI === "string")
    && ((value as ElementSelectionType).id === undefined || typeof (value as ElementSelectionType).id === "string")
    && ((value as ElementSelectionType).path === undefined || isPath((value as ElementSelectionType).path))
}

export type ListType = "ul" | "ol" | "dl" | "menu"

export type ListSelectionState = {
  /** The nearest active semantic list, or null when the selection is outside a list. */
  type: ListType | null
  /** The list's authored inline list-style-type value. */
  style: string
  /** Native numbering controls for the active ordered list. */
  ordered?: {
    start: string
    reversed: boolean
    numbering: string
    /** Missing outside a direct LI; empty when the active LI has no override. */
    itemValue?: string
  }
}

export type HeadingGroupSelectionState = {
  /** The direct heading child, or null for an irregular group without one. */
  heading: "h1" | "h2" | "h3" | "h4" | "h5" | "h6" | null
  beforeCount: number
  afterCount: number
}

export type FigureSelectionState = {
  /** Whether the figure already has a direct FIGCAPTION child. */
  hasCaption: boolean
}

export type SelectionChangeDetail = {
  distribution?: DistributionSelection | null
  distributionGeneral?: DistributionSelection | null
  path: SelectionPathItem[]
  /** Insertion actions and widget types unavailable at the live selection. */
  unavailableInsertions?: string[]
  /** The live document selection accepts ordinary text keyboard input. */
  textKeyboard?: boolean
  /** True when a structural selection can be wrapped even if its common path is BODY. */
  /** True only for the selection update emitted by a local insertion command. */
  inserted?: boolean
  /** True when the current selection is an element/node selection. */
  nodeSelected?: boolean
  /** The selected element paths in a canvas or slide, serialized for matching mark state. */
  spatialSelection?: string
  /** True when the selected widget has captured interaction in its shadow tree. */
  capture?: boolean
  gap?: SelectionGap
  list?: ListSelectionState
  headingGroup?: HeadingGroupSelectionState
  captionPosition?: "none" | "above" | "below"
  captionAlignment?: "left" | "center" | "right"
  figure?: FigureSelectionState
  media?: MediaSelectionState
  dialog?: DialogSelectionState
  table?: TableSelectionState
  graphic?: GraphicSelectionState
  math?: MathSelectionState
  layout?: LayoutSelectionState
  documentLayout?: DocumentLayoutState
  /** Authored attributes for the exact element-like selection, when any. */
  element?: ElementAttributeState
  /** One drawer projection per selected element or container type. */
  selectedElementTypes?: SelectedElementTypeState[]
  /** Options and actions of the innermost selected widget, when any. */
  widget?: WidgetOptionsState
  widgetConversion?: WidgetConversionState
  /** Present only when a section was explicitly selected from the breadcrumb. */
  section?: SectionSelectionState
}

export type SelectionChangeMessage = {
  type: typeof selectionChangeEvent
  detail: SelectionChangeDetail
}

export type MarkStateChangeDetail = {
  /** True when a nonempty selection can have formatting removed. */
  canRemoveMarks?: boolean
  link?: LinkSelectionState
  attachment?: AttachmentSelectionState
  popupActive?: boolean
  svgText?: boolean
  /** The spatial element selection that owns this formatting state. */
  spatialSelection?: string
  /** True while the live DOM selection contains editable text or an editable caret. */
  canMark: boolean
  /** Canonical marks found in the range or effective for the caret. */
  marks: MarkName[]
  /** Marks a containing widget allows; absent when all marks are allowed. */
  allowedMarks?: MarkName[]
  /** Present for widget-owned text, with the element and style marks it accepts. */
  widgetMarks?: WidgetMarkName[]
  /** Inline style marks shared by the selection or effective at the caret. */
  styles?: StyleMarkValues
  /** Element-specific attributes shared by the selected mark wrappers. */
  attributes?: MarkAttributeValues
  /** Structured ruby base, rt annotation, and rp fallback state. */
  ruby?: RubyState
}

export type MarkStateChangeMessage = {
  type: typeof markStateChangeEvent
  detail: MarkStateChangeDetail
}

export type CommentStateChangeMessage = {
  type: typeof commentStateChangeEvent
  detail: CommentState
}

export type ProofreadingState = {
  allowed: boolean
  enabled: boolean
  documentEnabled: boolean
  loading: boolean
  ready: boolean
  checking: boolean
  error: string | null
  hoveredIssueId: string | null
  issues: {
    id: string
    start: number
    end: number
    kind: "spelling" | "grammar" | "style" | "accessibility"
    message: string
    text: string
    helpUrl?: string
    suggestions: {kind: "replace" | "remove" | "insertAfter", text: string}[]
  }[]
}

export function emptyProofreadingState(): ProofreadingState {
  return {allowed: true, enabled: true, documentEnabled: true, loading: false, ready: false, checking: false, error: null, hoveredIssueId: null, issues: []}
}

export type ProofreadingAction =
  | {type: "checkProofreading"}
  | {type: "retryProofreading"}
  | {type: "setDocumentProofreadingEnabled", enabled: boolean}
  | {type: "selectProofreadingIssue", id: string}
  | {type: "applyProofreadingSuggestion", id: string, index: number}
  | {type: "ignoreProofreadingIssue", id: string}
  | {type: "addProofreadingWord", id: string}

export type ProofreadingStateChangeMessage = {
  type: typeof proofreadingStateChangeEvent
  detail: ProofreadingState
}

export type CommentThreadState = {
  id: string
  target: "element" | "text"
  active: boolean
  comments: {id: string, text: string, author: {id: string, name: string}, createdAt: number, editedAt: number}[]
}

export type CommentState = {
  threads?: CommentThreadState[]
  activeThreadId?: string | null
  /** Whether the current DOM selection can be annotated. */
  canComment: boolean
  /** Whether one or more comments apply to the current selection. */
  active: boolean
  /** Plain text shared by the active comments, or an empty string when mixed. */
  text: string
  /** Number of comments applying to the current selection. */
  activeCount: number
  /** Total number of complete comments in the document. */
  count: number
  /** Whether authored comment ranges are visibly highlighted. */
  highlighting: boolean
}

export type PresenceUser = {
  clientId: number
  name: string
  initials: string
  color: string
  lastChange?: number
  connectionStatus?: "connected" | "disconnected"
}

export type PresenceChangeDetail = {
  users: PresenceUser[]
  connectionStatus?: "connected" | "connecting" | "disconnected"
}

export type PresenceChangeMessage = {
  type: typeof presenceChangeEvent
  detail: PresenceChangeDetail
}

export type VersionHistoryUser = {
  clientId: number
  name: string
  initials: string
  color: string
}

export type VersionHistoryChanges = {
  added: number
  removed: number
  modified: number
}

export type VersionHistoryCheckpoint = {
  id: string
  timestamp: number
  label: string
  user: VersionHistoryUser
  changes: VersionHistoryChanges
  commentCount: number
}

export type VersionHistoryComment = {
  id: string
  checkpointId: string
  timestamp: number
  text: string
  user: VersionHistoryUser
}

export type VersionHistoryVersion = VersionHistoryCheckpoint & {
  checkpointIds: string[]
  isUnsaved: boolean
  isCurrent: boolean
}

export type VersionHistoryPreview = VersionHistoryChanges & {
  checkpointId: string
  isCurrent: boolean
}

export type VersionHistoryState = {
  checkpoints: VersionHistoryCheckpoint[]
  versions: VersionHistoryVersion[]
  comments: VersionHistoryComment[]
  preview: VersionHistoryPreview | null
  currentCheckpointId: string | null
  currentUserId: number | null
}

export const emptyVersionHistoryState = (): VersionHistoryState => ({
  checkpoints: [],
  versions: [],
  comments: [],
  preview: null,
  currentCheckpointId: null,
  currentUserId: null,
})

export type HistoryStateChangeMessage = {
  type: typeof historyStateChangeEvent
  detail: VersionHistoryState
}

export type UndoState = {canUndo: boolean, canRedo: boolean}

export function isUndoStateChangeMessage(value: unknown): value is {type: typeof undoStateChangeEvent, detail: UndoState} {
  if(!value || typeof value !== "object") return false
  const message = value as {type?: unknown, detail?: Partial<UndoState>}
  return message.type === undoStateChangeEvent && !!message.detail && typeof message.detail === "object"
    && typeof message.detail.canUndo === "boolean" && typeof message.detail.canRedo === "boolean"
}

export type DocumentHeadStateChangeMessage = {
  type: typeof documentHeadStateChangeEvent
  detail: DocumentHeadState
}

const isVersionHistoryUser = (value: unknown): value is VersionHistoryUser => {
  if(!value || typeof value !== "object") return false
  const user = value as Partial<VersionHistoryUser>
  return typeof user.clientId === "number"
    && Number.isInteger(user.clientId)
    && typeof user.name === "string"
    && typeof user.initials === "string"
    && typeof user.color === "string"
}

const isVersionHistoryChanges = (value: unknown): value is VersionHistoryChanges => {
  if(!value || typeof value !== "object") return false
  const changes = value as Partial<VersionHistoryChanges>
  return [changes.added, changes.removed, changes.modified]
    .every(count => typeof count === "number" && Number.isInteger(count) && count >= 0)
}

export function isHistoryStateChangeMessage(value: unknown): value is HistoryStateChangeMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<HistoryStateChangeMessage>
  if(message.type !== historyStateChangeEvent || !message.detail || typeof message.detail !== "object") return false
  const {checkpoints, versions, comments, preview, currentCheckpointId, currentUserId} = message.detail as Partial<VersionHistoryState>
  if(!Array.isArray(checkpoints) || !Array.isArray(versions) || !Array.isArray(comments)) return false
  if(currentCheckpointId !== null && typeof currentCheckpointId !== "string") return false
  if(currentUserId !== null && (typeof currentUserId !== "number" || !Number.isInteger(currentUserId))) return false
  if(!checkpoints.every(checkpoint => !!checkpoint
    && typeof checkpoint === "object"
    && typeof checkpoint.id === "string"
    && typeof checkpoint.timestamp === "number"
    && typeof checkpoint.label === "string"
    && isVersionHistoryUser(checkpoint.user)
    && isVersionHistoryChanges(checkpoint.changes)
    && typeof checkpoint.commentCount === "number"
    && Number.isInteger(checkpoint.commentCount)
    && checkpoint.commentCount >= 0)) return false
  if(!comments.every(comment => !!comment
    && typeof comment === "object"
    && typeof comment.id === "string"
    && typeof comment.checkpointId === "string"
    && typeof comment.timestamp === "number"
    && typeof comment.text === "string"
    && isVersionHistoryUser(comment.user))) return false
  if(!versions.every(version => !!version
    && typeof version === "object"
    && typeof version.id === "string"
    && typeof version.timestamp === "number"
    && typeof version.label === "string"
    && isVersionHistoryUser(version.user)
    && isVersionHistoryChanges(version.changes)
    && Number.isInteger(version.commentCount) && version.commentCount >= 0
    && typeof version.isUnsaved === "boolean"
    && typeof version.isCurrent === "boolean"
    && Array.isArray(version.checkpointIds)
    && version.checkpointIds.every((id: unknown) => typeof id === "string"))) return false
  return preview === null || !!preview
    && typeof preview === "object"
    && typeof preview.checkpointId === "string"
    && typeof preview.isCurrent === "boolean"
    && isVersionHistoryChanges(preview)
}

export type SerializedError = {
  name: string
  message: string
  stack?: string
}

export type ExecuteCompleteDetail = {
  requestId: string
  result: unknown
}

export type ExecuteFailureDetail = {
  requestId: string
  error: SerializedError
}

export type ExecuteResponse = {
  type: typeof executeCompleteEvent | typeof executeFailureEvent
  detail: ExecuteCompleteDetail | ExecuteFailureDetail
}

export function isExecuteResponse(value: unknown): value is ExecuteResponse {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<ExecuteResponse>
  if(message.type !== executeCompleteEvent && message.type !== executeFailureEvent) return false
  if(!message.detail || typeof message.detail !== "object") return false
  if(typeof (message.detail as ExecuteCompleteDetail).requestId !== "string") return false
  if(message.type === executeFailureEvent) {
    const error = (message.detail as Partial<ExecuteFailureDetail>).error
    if(!error || typeof error !== "object" || typeof error.name !== "string" || typeof error.message !== "string") return false
  }
  return true
}

const isString = (value: unknown): value is string => typeof value === "string"
const isBoolean = (value: unknown): value is boolean => typeof value === "boolean"
const isNonnegativeInteger = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0
const isPath = (value: unknown): value is number[] => Array.isArray(value) && value.every(isNonnegativeInteger)
const isStringRecord = (value: unknown): value is Record<string, string> => isRecord(value) && Object.values(value).every(isString)
const isOptional = (value: unknown, predicate: (value: unknown) => boolean) => value === undefined || predicate(value)
const isOptionalBoolean = (value: unknown) => value === undefined || isBoolean(value)
const isSelectionPosition = (value: UnknownRecord) => isOptional(value.position, position => ["absolute", "fixed", "relative", "sticky"].includes(position as string))
  && isOptional(value.fillViewport, isBoolean)
  && isOptional(value.positionAnchor, isBoolean)
  && isOptional(value.float, float => float === "far-left" || float === "far-right")
  && isOptional(value.floatForcedRight, isBoolean)
  && isOptional(value.floatRightInFlow, isBoolean)

const isSelectionPathItem = (value: unknown) => {
  if(!isRecord(value)) return false
  const isSection = (section: unknown) => isRecord(section)
    && isPath(section.path)
    && isSectionName(section.type)
    && isString(section.name)
    && isSelectionPosition(section)
    && isOptional(section.icon, isString)
  return isPath(value.path)
    && isString(value.name)
    && isOptional(value.targetId, isString)
    && isOptional(value.targetSelected, isBoolean)
    && isOptional(value.icon, isString)
    && isOptional(value.iconUrl, isString)
    && isOptional(value.imageMap, isBoolean)
    && isSelectionPosition(value)
    && isOptional(value.sections, sections => Array.isArray(sections) && sections.every(isSection))
}

const isOptionalFeature = (value: unknown, predicate: (value: UnknownRecord) => boolean) => value === undefined || isRecord(value) && predicate(value)
const isSelectionGap = (value: UnknownRecord) => isPath(value.parentPath) && isNonnegativeInteger(value.offset)
const isSectionSelection = (value: UnknownRecord) => isPath(value.path) && isSectionName(value.type)

const isListSelection = (list: UnknownRecord) => {
  const isOrdered = (ordered: unknown) => isRecord(ordered)
    && isString(ordered.start)
    && (ordered.start === "" || /^-?\d+$/.test(ordered.start))
    && isBoolean(ordered.reversed)
    && ["", "1", "a", "A", "i", "I"].includes(ordered.numbering as string)
    && isOptional(ordered.itemValue, value => isString(value) && (value === "" || /^-?\d+$/.test(value)))
  return (list.type === null || ["ul", "ol", "dl", "menu"].includes(list.type as string))
    && isString(list.style)
    && isOptional(list.ordered, isOrdered)
}

const isHeadingGroup = (value: UnknownRecord) => (value.heading === null || ["h1", "h2", "h3", "h4", "h5", "h6"].includes(value.heading as string))
  && isNonnegativeInteger(value.beforeCount)
  && isNonnegativeInteger(value.afterCount)

const isFigure = (value: UnknownRecord) => isBoolean(value.hasCaption)

const isElementSelection = (value: UnknownRecord) => (value.path === null || isPath(value.path))
  && isOptional(value.iconUrl, isString)
  && isString(value.localName)
  && (value.namespaceURI === null || isString(value.namespaceURI))
  && isString(value.name)
  && isOptional(value.icon, isString)
  && isStringRecord(value.attributes)

const isMediaResource = (value: unknown) => isRecord(value)
  && isNonnegativeInteger(value.index)
  && isStringRecord(value.attributes)
  && isOptional(value.sourceLabel, isString)
  && isOptional(value.sourceKind, value => value === "file" || value === "capture" || value === "recording")

const isMediaSelection = (media: UnknownRecord) => {
  const isImageMap = (value: unknown) => value === null || isRecord(value)
    && isString(value.name)
    && value.name.length > 0
    && isBoolean(value.shared)
    && Array.isArray(value.areas)
    && value.areas.every(area => isRecord(area) && isPath(area.path) && isStringRecord(area.attributes))
  return isMediaType(media.type)
    && isStringRecord(media.attributes)
    && isOptional(media.hasSource, value => (media.type === "picture" || media.type === "img" || media.type === "video") && isBoolean(value))
    && isOptional(media.sources, value => Array.isArray(value) && value.every(isMediaResource))
    && isOptional(media.tracks, value => Array.isArray(value) && value.every(isMediaResource))
    && isOptional(media.fallbackHTML, isString)
    && isOptional(media.videoPlaybackWarning, value => media.type === "video" && (value === "unsupported" || value === "no-video"))
    && isOptional(media.imageMap, isImageMap)
    && (media.type === "audio" || media.type === "video" || (media.sources === undefined && media.tracks === undefined && media.fallbackHTML === undefined))
    && (media.type === "picture" || media.type === "img" || media.imageMap === undefined)
}

const isDialogSelection = (dialog: UnknownRecord) => isStringRecord(dialog.attributes)
  && isBoolean(dialog.initiallyOpen)
  && (dialog.closedBy === "" || isDialogClosedBy(dialog.closedBy))
  && isNonnegativeInteger(dialog.openerCount)
  && isNonnegativeInteger(dialog.closeControlCount)
  && isBoolean(dialog.hasDialogForm)

const isTableSelection = (table: UnknownRecord) => isBoolean(table.active)
  && isBoolean(table.cellSelection)
  && isNonnegativeInteger(table.rows)
  && isNonnegativeInteger(table.columns)
  && isNonnegativeInteger(table.selectedCells)
  && isBoolean(table.canMerge)
  && isBoolean(table.canSplit)
  && isOptional(table.canSplitTable, isBoolean)
  && isBoolean(table.hasCaption)
  && isBoolean(table.hasHeader)
  && isOptional(table.headerActive, isBoolean)
  && isBoolean(table.hasFooter)

const isGraphicSelection = (graphic: UnknownRecord) => graphic.active === true
  && isBoolean(graphic.capture)
  && isOptional(graphic.alternativeText, isString)
  && isOptional(graphic.mode, value => value === "select" || value === "draw" || value === "lines" || value === "curves")
  && isOptional(graphic.selectionCount, isNonnegativeInteger)
  && isOptional(graphic.canDeleteSelection, isBoolean)
  && isOptional(graphic.shape, isGraphicShapeType)
  && isOptional(graphic.canConvertToConnector, isBoolean)
  && isOptional(graphic.parameters, isStringRecord)
  && isOptional(graphic.options, value => isRecord(value)
    && isBoolean(value.grid)
    && isBoolean(value.snap)
    && isBoolean(value.guides))
  && isOptional(graphic.layers, value => Array.isArray(value) && value.every(layer => isRecord(layer)
    && isNonnegativeInteger(layer.index)
    && isString(layer.label)
    && isGraphicShapeType(layer.type)
    && isBoolean(layer.selected)
    && isBoolean(layer.primary)
    && isBoolean(layer.visible)
    && isBoolean(layer.locked)))
  && isOptional(graphic.viewport, value => isRecord(value)
    && typeof value.zoom === "number"
    && Number.isFinite(value.zoom)
    && value.zoom >= 25
    && value.zoom <= 400)

const isLayoutStyle = (value: unknown): boolean => isRecord(value)
  && (value.target === null || isRecord(value.target) && isString(value.target.localName) && (value.target.namespaceURI === null || isString(value.target.namespaceURI)))
  && isStringRecord(value.computed)
  && isRecord(value.context) && isString(value.context.display) && isString(value.context.parentDisplay)
  && isRecord(value.inline) && Object.values(value.inline).every(item => isRecord(item) && isString(item.value) && (item.priority === "" || item.priority === "important"))

const isLayoutSelection = (value: UnknownRecord) => (value.kind === "grid" || value.kind === "flex")
  && isBoolean(value.item) && isLayoutStyle(value.style)
  && isOptional(value.itemStyle, isLayoutStyle)
  && [value.columns, value.rows].every(axis => isRecord(axis)
    && (axis.tracks === null || Array.isArray(axis.tracks) && axis.tracks.length <= 100 && axis.tracks.every(isString))
    && isNonnegativeInteger(axis.automatic) && (axis.reason === null || isString(axis.reason)))

export function isSelectionChangeMessage(value: unknown): value is SelectionChangeMessage {
  if(!isRecord(value) || value.type !== selectionChangeEvent || !isRecord(value.detail)) return false
  const detail = value.detail
  return Array.isArray(detail.path) && detail.path.every(isSelectionPathItem)
    && isOptional(detail.unavailableInsertions, items => Array.isArray(items) && items.every(isString))
    && [detail.nodeSelected, detail.capture, detail.inserted, detail.textKeyboard].every(isOptionalBoolean)
    && isOptional(detail.spatialSelection, isString)
    && (detail.distribution === undefined || detail.distribution === null || isDistributionSelection(detail.distribution))
    && (detail.distributionGeneral === undefined || detail.distributionGeneral === null || isDistributionSelection(detail.distributionGeneral))
    && isOptionalFeature(detail.section, isSectionSelection)
    && isOptionalFeature(detail.gap, isSelectionGap)
    && isOptionalFeature(detail.list, isListSelection)
    && isOptionalFeature(detail.headingGroup, isHeadingGroup)
    && isOptional(detail.captionPosition, position => position === "none" || position === "above" || position === "below")
    && isOptional(detail.captionAlignment, alignment => alignment === "left" || alignment === "center" || alignment === "right")
    && isOptionalFeature(detail.figure, isFigure)
    && isOptionalFeature(detail.element, isElementSelection)
    && (detail.selectedElementTypes === undefined || Array.isArray(detail.selectedElementTypes)
      && detail.selectedElementTypes.every(group => isRecord(group) && isRecord(group.element) && isElementSelection(group.element)
        && typeof group.count === "number" && Number.isInteger(group.count) && group.count > 0
        && Array.isArray(group.styleProperties) && group.styleProperties.every(isString)
        && Array.isArray(group.configuredWidgetOptions) && group.configuredWidgetOptions.every(isString)
        && isRecord(group.style) && (group.style.target === null || isElementSelectionType(group.style.target))
        && isRecord(group.style.inline) && Object.values(group.style.inline).every(value => isRecord(value)
          && isString(value.value) && (value.priority === "" || value.priority === "important"))
        && isStringRecord(group.style.computed) && isRecord(group.style.context)
        && isString(group.style.context.display) && isString(group.style.context.parentDisplay)
        && (group.distributions === undefined || Array.isArray(group.distributions) && group.distributions.every(isDistributionSelection))
        && (group.widget === undefined || isWidgetOptionsState(group.widget))))
    && (detail.widget === undefined || isWidgetOptionsState(detail.widget))
    && isOptionalFeature(detail.widgetConversion, conversion => isString(conversion.sourceId)
      && Array.isArray(conversion.targets) && conversion.targets.every(target => isRecord(target)
        && isString(target.tag) && isString(target.name) && isString(target.icon) && isOptional(target.iconUrl, isString))
      && [conversion.imports, conversion.exports].every(formats => formats === undefined
        || Array.isArray(formats) && formats.every(isWidgetFileFormat)))
    && isOptionalFeature(detail.media, isMediaSelection)
    && isOptionalFeature(detail.dialog, isDialogSelection)
    && isOptionalFeature(detail.table, isTableSelection)
    && isOptionalFeature(detail.graphic, isGraphicSelection)
    && isOptionalFeature(detail.math, math => math.active === true && (math.display === "inline" || math.display === "block"))
    && isOptionalFeature(detail.layout, isLayoutSelection)
    && isOptionalFeature(detail.documentLayout, state => isDocumentLayoutMode(state.mode)
      && isBoolean(state.canConvert) && typeof state.zoom === "number" && Number.isFinite(state.zoom) && state.zoom > 0
      && (state.widgetHost === undefined || typeof state.widgetHost === "string")
      && (state.widgetVariant === undefined || typeof state.widgetVariant === "string")
      && (state.boardWidget === undefined || isBoolean(state.boardWidget))
      && (state.widgetCandidate === undefined || typeof state.widgetCandidate === "string")
      && (state.canStartWidgetLayout === undefined || isBoolean(state.canStartWidgetLayout))
      && (state.conversions === undefined || isRecord(state.conversions) && Object.entries(state.conversions)
        .every(([mode, reason]) => isDocumentLayoutMode(mode) && (reason === null || typeof reason === "string"))))
}

export function isMarkStateChangeMessage(value: unknown): value is MarkStateChangeMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<MarkStateChangeMessage>
  const validBase = message.type === markStateChangeEvent
    && !!message.detail
    && typeof message.detail === "object"
    && typeof message.detail.canMark === "boolean"
    && Array.isArray(message.detail.marks)
    && message.detail.marks.every(mark => typeof mark === "string" && canonicalMarkName(mark) === mark)
  if(!validBase || message.detail!.svgText !== undefined && typeof message.detail!.svgText !== "boolean"
    || !isOptional(message.detail!.spatialSelection, isString)
    || message.detail!.popupActive !== undefined && typeof message.detail!.popupActive !== "boolean"
    || message.detail!.canRemoveMarks !== undefined && typeof message.detail!.canRemoveMarks !== "boolean") return false
  const allowedMarks = message.detail!.allowedMarks
  const widgetMarks = message.detail!.widgetMarks
  if(widgetMarks !== undefined && !(Array.isArray(widgetMarks) && widgetMarks.every(isWidgetMarkName))) return false
  if(allowedMarks !== undefined && !(Array.isArray(allowedMarks)
    && allowedMarks.every(mark => typeof mark === "string" && canonicalMarkName(mark) === mark))) return false
  const styles = message.detail!.styles
  if(styles !== undefined && (!styles || typeof styles !== "object" || Array.isArray(styles) || !Object.entries(styles).every(([property, styleValue]) =>
    isStyleMarkName(property) && typeof styleValue === "string",
  ))) return false
  const attributes = message.detail!.attributes
  if(attributes !== undefined && (!attributes || typeof attributes !== "object" || Array.isArray(attributes))) return false
  if(attributes !== undefined && !Object.entries(attributes).every(([mark, values]) => {
    const exactMark = canonicalMarkName(mark)
    return exactMark === mark
      && !!values
      && typeof values === "object"
      && !Array.isArray(values)
      && Object.entries(values).every(([attribute, attributeValue]) =>
        isMarkAttributeName(exactMark, attribute) && typeof attributeValue === "string",
      )
  })) return false
  return (message.detail!.ruby === undefined || isRubyState(message.detail!.ruby))
    && (message.detail!.link === undefined || isLinkSelectionState(message.detail!.link))
    && (message.detail!.attachment === undefined || isAttachmentSelectionState(message.detail!.attachment))
}

export function isCommentStateChangeMessage(value: unknown): value is CommentStateChangeMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<CommentStateChangeMessage>
  if(message.type !== commentStateChangeEvent || !message.detail || typeof message.detail !== "object") return false
  const detail = message.detail as Partial<CommentState>
  return typeof detail.canComment === "boolean"
    && typeof detail.active === "boolean"
    && typeof detail.text === "string"
    && typeof detail.activeCount === "number"
    && Number.isInteger(detail.activeCount)
    && detail.activeCount >= 0
    && typeof detail.count === "number"
    && Number.isInteger(detail.count)
    && detail.count >= detail.activeCount
    && typeof detail.highlighting === "boolean"
    && (detail.activeThreadId === undefined || detail.activeThreadId === null || typeof detail.activeThreadId === "string")
    && (detail.threads === undefined || Array.isArray(detail.threads) && detail.threads.every(thread =>
      !!thread && typeof thread.id === "string" && ["element", "text"].includes(thread.target)
      && typeof thread.active === "boolean" && Array.isArray(thread.comments) && thread.comments.length > 0
      && thread.comments.every(comment => !!comment && typeof comment.id === "string" && typeof comment.text === "string"
        && !!comment.author && typeof comment.author.id === "string" && typeof comment.author.name === "string"
        && Number.isSafeInteger(comment.createdAt) && comment.createdAt >= 0
        && Number.isSafeInteger(comment.editedAt) && comment.editedAt >= comment.createdAt)))
}

export function isProofreadingStateChangeMessage(value: unknown): value is ProofreadingStateChangeMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<ProofreadingStateChangeMessage>
  if(message.type !== proofreadingStateChangeEvent || !message.detail || typeof message.detail !== "object") return false
  const detail = message.detail as Partial<ProofreadingState>
  return typeof detail.allowed === "boolean" && typeof detail.enabled === "boolean" && typeof detail.loading === "boolean" && typeof detail.ready === "boolean"
    && typeof detail.documentEnabled === "boolean"
    && typeof detail.checking === "boolean"
    && (detail.error === null || typeof detail.error === "string")
    && (detail.hoveredIssueId === null || typeof detail.hoveredIssueId === "string")
    && Array.isArray(detail.issues) && detail.issues.every(issue => {
      if(!isRecord(issue)) return false
      return typeof issue.id === "string" && typeof issue.message === "string" && typeof issue.text === "string"
        && isNonnegativeInteger(issue.start) && isNonnegativeInteger(issue.end) && issue.end > issue.start
        && (issue.kind === "spelling" || issue.kind === "grammar" || issue.kind === "style" || issue.kind === "accessibility")
        && (issue.helpUrl === undefined || typeof issue.helpUrl === "string" && /^https:\/\//.test(issue.helpUrl))
        && Array.isArray(issue.suggestions) && issue.suggestions.every(suggestion => isRecord(suggestion)
          && ["replace", "remove", "insertAfter"].includes(suggestion.kind as string) && typeof suggestion.text === "string")
    })
}

export function isPresenceChangeMessage(value: unknown): value is PresenceChangeMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<PresenceChangeMessage>
  if(message.type !== presenceChangeEvent || !message.detail || typeof message.detail !== "object") return false
  if(!Array.isArray(message.detail.users)) return false
  if(message.detail.connectionStatus !== undefined && !["connected", "connecting", "disconnected"].includes(message.detail.connectionStatus)) return false
  return message.detail.users.every(user => {
    if(!user || typeof user !== "object") return false
    const presenceUser = user as Partial<PresenceUser>
    return Number.isInteger(presenceUser.clientId)
      && typeof presenceUser.name === "string"
      && typeof presenceUser.initials === "string"
      && typeof presenceUser.color === "string"
      && (presenceUser.lastChange === undefined || Number.isFinite(presenceUser.lastChange))
      && (presenceUser.connectionStatus === undefined || presenceUser.connectionStatus === "connected" || presenceUser.connectionStatus === "disconnected")
  })
}

export function isDocumentHeadStateChangeMessage(value: unknown): value is DocumentHeadStateChangeMessage {
  if(!value || typeof value !== "object") return false
  const message = value as Partial<DocumentHeadStateChangeMessage>
  if(message.type !== documentHeadStateChangeEvent || !message.detail || typeof message.detail !== "object") return false
  const detail = message.detail as Partial<DocumentHeadState>
  if(![detail.title, detail.description, detail.keywords, detail.author, detail.license,
    detail.language, detail.theme, detail.generator].every(field => typeof field === "string")) return false
  if(detail.captionEnumeration !== undefined && !isCaptionEnumeration(detail.captionEnumeration)) return false
  if(!Array.isArray(detail.elements)) return false
  return detail.elements.every(value => {
    if(!value || typeof value !== "object") return false
    const element = value as Partial<DocumentHeadElementState>
    return typeof element.id === "string"
      && typeof element.tagName === "string"
      && typeof element.label === "string"
      && typeof element.canMoveUp === "boolean"
      && typeof element.canMoveDown === "boolean"
      && (element.content === undefined || typeof element.content === "string")
      && (element.contentLabel === undefined || typeof element.contentLabel === "string")
      && (element.preset === undefined || typeof element.preset === "string")
      && Array.isArray(element.attributes)
      && element.attributes.every(attribute => !!attribute
        && typeof attribute === "object"
        && typeof attribute.name === "string"
        && typeof attribute.value === "string")
  })
}

function isDistributionSelection(value: unknown): boolean {
  if(!isRecord(value) || typeof value.identity !== "string"
    || !(value.path === null || Array.isArray(value.path) && value.path.every(isNonnegativeInteger))
    || !(value.hiddenByAncestor === undefined || typeof value.hiddenByAncestor === "boolean")
    || !(value.canHaveContent === undefined || typeof value.canHaveContent === "boolean")
    || !(value.canHaveMarks === undefined || typeof value.canHaveMarks === "boolean")
    || !(value.error === undefined || typeof value.error === "string")
    || !(value.widgetPermissions === undefined || Array.isArray(value.widgetPermissions) && value.widgetPermissions.every(permission =>
      isRecord(permission) && typeof permission.name === "string" && typeof permission.label === "string"
      && typeof permission.value === "boolean"
      && [permission.description, permission.disabledReason].every(text => text === undefined || typeof text === "string")
      && [permission.disabled, permission.readOnly].every(flag => flag === undefined || typeof flag === "boolean")))) return false
  try {
    for(const config of [value.local, value.effective]) if(config !== null) validateDistributionConfig(config)
    return true
  } catch { return false }
}
