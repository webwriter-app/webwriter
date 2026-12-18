import {localizeControl, t} from "../site-language"
import {batchPresentationStates, clearPresentationState, hasPresentationState, presentationStateElements, setPresentationState} from "../presentation-state.js"
import {isRelativeURLInput, normalizeURLInput} from "../url-input.js"
import {canEditDistributionAttribute} from "../distribution-validation.js"
import {EditorFeature} from "."
import {SVG_NAMESPACE, graphicShapeGeometry} from "../graphic"
import type {Schema} from "../schema"
import {imageMapPopupImage} from "../element-names"
import {MediaCapture} from "../components/media-capture"
import type {MediaSourceInfo} from "../components/media-source-info"
import {mediaSourceButtonStyles} from "../components/media-source.styles"
import {applyIframeSandboxPolicy, stripActiveContent} from "../active-content"
import {WebsiteSandbox} from "../website-sandbox"
import {isEditorOwnedAttribute} from "../editor-artifacts"
import folderOpen from "@tabler/icons/outline/folder-open.svg?raw"
import screenShare from "@tabler/icons/outline/screen-share.svg?raw"
import playerRecord from "@tabler/icons/outline/player-record.svg?raw"
import arrowRight from "@tabler/icons/outline/arrow-right.svg?raw"
import photo from "@tabler/icons/outline/photo.svg?raw"
import linkIcon from "@tabler/icons/outline/link.svg?raw"
import messageCircle from "@tabler/icons/outline/message-circle.svg?raw"
import worldWww from "@tabler/icons/outline/world-www.svg?raw"
import worldSearch from "@tabler/icons/outline/world-search.svg?raw"
import {mediaSearchRequestEvent} from "../editor-bridge"
import {isMediaSearchResult, mediaSearchAttribution, type MediaSearchKind, type MediaSearchResult} from "../media-search"
import {$, fixedClientX, authoredClassValue, atomicEditingContainer, adoptStylesheet, cloneInert, cloneWithoutEditorMarkers, createAnchorPositioner, createStylesheet, getInertDocument, isAtomicEditingElement, isElement, nodeAtPath, pathFromNode, removeEditorMarker, isWidgetShadowInteraction, setPart} from "../utility"
import {
  isEmptyMedia,
  isMediaCaptureMode,
  mediaCaptureModes,
  mediaCaptureOptions,
  isImageMapHotspotShape,
  createImageMapPopoverController,
  imageMapAreas,
  imageMapFor,
  imageMapForArea,
  imagesForMap,
  imageMapHotspotBounds,
  imageMapHotspotShape,
  imageMapScale,
  isMediaType,
  isTimedMediaResourceType,
  isWebsiteType,
  mediaAttributeOptions,
  mediaContainerForNode,
  mediaCropInsets,
  mediaDefaultHTML,
  mediaElementSelector,
  imageMapAreaAttributeOptions,
  mediaSourceAttribute,
  mediaSourceTarget,
  platformEmbedURL,
  platformMediaURL,
  timedMediaResourceAttributeOptions,
  webVttFileAccept,
  websiteSourceError,
  websiteTypes,
  type MediaSelectionState,
  type MediaType,
  type MediaCaptureMode,
  type ImageMapAreaState,
  type ImageMapHotspotShape,
  type TimedMediaFileTarget,
  type TimedMediaResourceState,
  type TimedMediaResourceType,
  type WebsiteType,
} from "../media"

const mediaSelector = mediaElementSelector
const placeholderMediaType = (target: Element): MediaType => target.namespaceURI === SVG_NAMESPACE && target.localName === "image" ? "img" : target.localName as MediaType
/** The kind of media a search finds for a media type, if it has one. */
const mediaSearchKind = (type: MediaType): MediaSearchKind | null => type === "picture" || type === "img" ? "image" : type === "audio" || type === "video" ? type : null
const isGraphicImage = (target: Element) => target.namespaceURI === SVG_NAMESPACE && target.localName === "image"
const sourceEditingBlocked = (target: Element, schema: Schema) => {
  if(!isGraphicImage(target)) return Boolean(atomicEditingContainer(target.parentElement, schema))
  // SVG is atomic to text editing, but its native images are editable by graphics.
  for(let parent = target.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
    if(isAtomicEditingElement(parent, schema) && !(parent.namespaceURI === SVG_NAMESPACE && parent.localName === "svg")) return true
  }
  return false
}
const htmlNamespace = "http://www.w3.org/1999/xhtml"
const maximumMediaFallbackLength = 1_000_000

const syncMutedProperty = (target: Node) => {
  if(target instanceof HTMLMediaElement) target.muted = target.hasAttribute("muted")
}

const mediaInteractionShieldStylesheet = createStylesheet(`
  :host {
    position: fixed;
    display: block;
    z-index: 2147483642;
    pointer-events: auto;
    background: transparent;
    touch-action: none;
  }
  :host([hidden]) { display: none; }
  svg {
    display: none;
    position: absolute;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 64px;
    height: 64px;
    color: #6b7280;
    pointer-events: none;
  }
  :host([data-empty-website]) svg { display: block; }
`)

const isTimedResourceElement = (node: Node, resource?: TimedMediaResourceType): node is Element => (
  node instanceof Element
  && node.namespaceURI === htmlNamespace
  && (resource ? node.localName === resource : isTimedMediaResourceType(node.localName))
)

const stateAttributes = (element: Element) => Object.fromEntries(Array.from(element.attributes).flatMap(attribute => {
  if(attribute.namespaceURI === null && isEditorOwnedAttribute(element, attribute.name)) return []
  if(attribute.name !== "class") return [[attribute.name, attribute.value]]
  const classes = authoredClassValue(attribute.value)
  return classes ? [["class", classes]] : []
}))

const equalAttributes = (element: Element, expected: Record<string, string>) => {
  const current = stateAttributes(element)
  const names = Object.keys(current)
  return names.length === Object.keys(expected).length
    && names.every(name => current[name] === expected[name])
}

const mediaPlaceholderStylesheet = createStylesheet(`
  :host {
    --control-height: 2rem;
    position: fixed;
    z-index: 2147483646;
    display: none;
    box-sizing: border-box;
    place-items: center;
    overflow: clip;
    padding: .25rem;
    color: #f3f4f6;
    font: 14px/1.35 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    pointer-events: none;
    user-select: none;
    container-name: media-placeholder;
    container-type: size;
  }
  :host([data-open]) { display: grid; }
  .expand {
    display: none;
    place-items: center;
    width: 100%;
    height: 100%;
    padding: 2px;
    border: 0;
    border-radius: .35rem;
    color: #343740;
    background: rgba(255, 255, 255, .75);
    cursor: pointer;
  }
  .content {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    justify-content: center;
    width: min(30rem, 100%);
    min-width: 0;
    gap: .65rem;
  }
  button, input { box-sizing: border-box; font: inherit; pointer-events: auto; }
  [hidden] { display: none !important; }
  ${mediaSourceButtonStyles.cssText}
  .file-options { align-self: center; }
  .label { white-space: nowrap; }
  .icon { display: flex; flex: 0 0 auto; }
  .icon svg { display: block; width: 1.125rem; height: 1.125rem; }
  .url-row { position: relative; min-width: 0; }
  .url {
    caret-color: auto;
    user-select: text;
    -webkit-user-select: text;
    min-width: 0;
    width: 100%;
    height: var(--control-height);
    padding: .35rem .65rem;
    padding-inline-end: 3.25rem;
    border: 1px solid #c7c9ce;
    border-radius: .35rem;
    color: #343740;
    background: white;
  }
  .url:placeholder-shown {
    user-select: none;
    -webkit-user-select: none;
  }
  .url::selection {
    color: white;
    background-color: #0078d7;
  }
  .url[aria-invalid="true"] {
    border-color: #dc2626;
    box-shadow: inset 0 0 0 1px #dc2626;
    background: #fff1f2;
  }
  .apply {
    position: absolute;
    inset-inline-end: 2px;
    top: 50%;
    transform: translateY(-50%);
    display: grid;
    place-items: center;
    width: calc(1.125rem + 4px);
    height: calc(1.125rem + 4px);
    padding: 2px;
    border: 0;
    border-radius: 50%;
    color: #343740;
    background: rgba(255, 255, 255, 0.5);
    cursor: pointer;
  }
  .url-row media-source-info {
    position: absolute;
    inset-inline-end: 1.75rem;
    top: 50%;
    transform: translateY(-50%);
    pointer-events: auto;
  }
  .apply:hover { background: rgba(238, 244, 251, 0.5); }
  .apply:active { color: #1e4f87; background: rgba(196, 220, 244, 0.5); }
  input:focus { outline: none; }
  button:focus-visible { outline: 2px solid #60a5fa; outline-offset: -2px; }
  @container media-placeholder (width < 30rem) or (height < 6rem) {
    .content { flex-direction: row; gap: .35rem; }
    .content:not([popover]) .file-options .label { display: none; }
    .content:not([popover]) .file-options button { width: var(--control-height); padding: 0; }
    .url-row { flex: 1 1 0; }
  }
  :host([data-compact]) .expand { display: grid; }
  :host([data-compact]) .content { display: none; }
  :host([data-compact][data-popup-open]) .content {
    --control-height: 2rem;
    container: media-popup / inline-size;
    position: fixed;
    inset: auto;
    margin: 0;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: .65rem;
    padding: .65rem;
    border: 1px solid #c7c9ce;
    border-radius: .65rem;
    background: white;
    color: #343740;
    box-shadow: 0 3px 12px #0003;
    overflow: visible;
    pointer-events: auto;
  }
  :host([data-compact][data-popup-open]) .content::before {
    content: "";
    position: absolute;
    left: var(--bubble-arrow);
    top: -5px;
    width: 8px;
    height: 8px;
    border-top: 1px solid #c7c9ce;
    border-left: 1px solid #c7c9ce;
    background: white;
    transform: rotate(45deg);
  }
  :host([data-popup-above]) .content::before {
    top: auto;
    bottom: -5px;
    transform: rotate(225deg);
  }
  @container media-popup (inline-size < 30rem) {
    .file-options:has(.search:not([hidden])) .label { display: none; }
    .file-options:has(.search:not([hidden])) button { width: var(--control-height); padding: 0; }
  }
  :host([data-compact]) .url-row { flex: 0 0 auto; }
`)

type MediaBox = {width: number, height: number, matrix: DOMMatrixReadOnly}
const minimumPickerWidth = 240
const minimumPickerHeight = 40

function uprightPickerBounds(rect: DOMRect, box: MediaBox) {
  const inverse = box.matrix.inverse()
  const xPerWidth = Math.abs(inverse.a), xPerHeight = Math.abs(inverse.c)
  const yPerWidth = Math.abs(inverse.b), yPerHeight = Math.abs(inverse.d)
  // Project the upright rectangle into the media's local axes to see how
  // much room its corners need inside the rotated border box.
  const scale = Math.min(1,
    box.width / (xPerWidth * rect.width + xPerHeight * rect.height),
    box.height / (yPerWidth * rect.width + yPerHeight * rect.height))
  if(!Number.isFinite(scale) || scale <= 0) return rect
  let width = rect.width * scale, height = rect.height * scale
  if(width < minimumPickerWidth && rect.width >= minimumPickerWidth && height > minimumPickerHeight) {
    // A shallower row can make room for the controls on a diagonal.
    // Leave one pixel for rounding when the centered bounds are transformed.
    const rowHeight = Math.min(height, minimumPickerHeight + 1)
    const rowWidth = Math.min(rect.width,
      xPerWidth ? (box.width - xPerHeight * rowHeight) / xPerWidth : Infinity,
      yPerWidth ? (box.height - yPerHeight * rowHeight) / yPerWidth : Infinity)
    if(rowWidth >= minimumPickerWidth) {
      width = rowWidth
      height = rowHeight
    }
  }
  return new DOMRect(rect.left + (rect.width - width) / 2, rect.top + (rect.height - height) / 2, width, height)
}

class MediaPlaceholder {
  readonly backdrop = document.createElement("div")
  readonly element = document.createElement("div")
  readonly root: ShadowRoot
  target: Element | null = null
  onSource: ((target: Element, source: string | Blob, fileName?: string) => void) | null = null
  onCapture: ((target: Element, mode: MediaCaptureMode) => void) | null = null
  onSearch: ((target: Element) => void) | null = null
  onFocus: ((target: Element) => void) | null = null
  onInteractionChange: (() => void) | null = null
  private focusWithin = false
  private pickerOpen = false
  private interactionActive = false
  private readonly anchors = createAnchorPositioner()

  get isInteracting() {
    return this.element.isConnected && this.interactionActive
  }

  constructor(private readonly canEdit: (target: Element) => boolean, private readonly mediaBox: (target: Element, rect: DOMRect) => MediaBox | undefined) {
    this.backdrop.setAttribute("part", "media-placeholder-backdrop")
    this.backdrop.setAttribute("aria-hidden", "true")
    this.backdrop.hidden = true
    this.element.classList.add("◆", "◆editor-only", "◆media-placeholder")
    this.element.contentEditable = "false"
    this.element.setAttribute("part", "media-placeholder")
    this.element.setAttribute("aria-hidden", "true")
    const root = this.element.attachShadow({mode: "open"})
    this.root = root
    adoptStylesheet(root, mediaPlaceholderStylesheet)
    root.innerHTML = `
      <button class="expand" type="button" aria-label="Add media" title="Add media" aria-expanded="false" aria-controls="media-inputs">
        <span class="icon" aria-hidden="true">${photo}</span>
      </button>
      <div class="content" id="media-inputs">
        <div class="file-options" role="group" aria-label="Media source">
          <button class="file" type="button" aria-label="Select file" title="Select file">
            <span class="icon" aria-hidden="true">${folderOpen}</span><span class="label">Select file</span>
          </button>
          <button class="screen" type="button" aria-label="Capture screen" title="Capture screen">
            <span class="icon" aria-hidden="true">${screenShare}</span><span class="label">Capture screen</span>
          </button>
          <button class="record" type="button" aria-label="Record" title="Record">
            <span class="icon" aria-hidden="true">${playerRecord}</span><span class="label">Record</span>
          </button>
          <button class="search" type="button" aria-label="Find online" title="Find openly licensed media">
            <span class="icon" aria-hidden="true">${worldSearch}</span><span class="label">Find online</span>
          </button>
        </div>
        <input class="picker" type="file" hidden />
        <div class="url-row">
          <input class="url" inputmode="url" placeholder="URL" required />
          <button class="apply" type="button" aria-label="Apply URL" title="Apply URL">
            <span class="icon" aria-hidden="true">${arrowRight}</span>
          </button>
        </div>
      </div>
    `

    root.querySelector(".url-row")!.insertBefore(document.createElement("media-source-info"), root.querySelector(".apply"))

    const picker = root.querySelector<HTMLInputElement>(".picker")!
    const url = root.querySelector<HTMLInputElement>(".url")!
    const file = root.querySelector<HTMLButtonElement>(".file")!
    root.querySelector<HTMLButtonElement>(".expand")!.addEventListener("click", () => {
      if(!this.target?.isConnected || !this.element.hasAttribute("data-compact")) return
      if(this.element.hasAttribute("data-popup-open")) this.closePopup()
      else this.focusUrl()
    })
    root.querySelector<HTMLElement>(".content")!.addEventListener("toggle", event => {
      if((event as ToggleEvent).newState === "closed") this.closePopup()
    })
    root.addEventListener("keydown", event => {
      if((event as KeyboardEvent).key === "Escape" && this.element.hasAttribute("data-popup-open")) {
        event.preventDefault()
        this.closePopup()
        root.querySelector<HTMLButtonElement>(".expand")!.focus({preventScroll: true})
      }
    })
    root.addEventListener("pointerdown", event => {
      if((event as PointerEvent).button !== 0 || !(event.target instanceof Element) || !event.target.closest("button, input")) return
      this.beginInteraction()
      if(this.target) this.onFocus?.(this.target)
    })
    root.addEventListener("focusin", () => {
      this.focusWithin = true
      this.beginInteraction()
      if(this.target) this.onFocus?.(this.target)
    })
    root.addEventListener("focusout", () => {
      this.focusWithin = false
      queueMicrotask(() => {
        if(this.focusWithin || this.pickerOpen) return
        this.interactionActive = false
        this.onInteractionChange?.()
      })
    })
    file.addEventListener("click", () => this.selectFile())
    root.querySelector<HTMLButtonElement>(".search")!.addEventListener("click", () => {
      if(this.target) this.onSearch?.(this.target)
    })
    for(const source of ["screen", "record"] as const) {
      root.querySelector<HTMLButtonElement>(`.${source}`)!.addEventListener("click", () => {
        if(!this.target) return
        const option = mediaCaptureOptions(placeholderMediaType(this.target))
          .find(option => option.mode.startsWith("screen-") === (source === "screen"))
        if(option) this.onCapture?.(this.target, option.mode)
      })
    }
    root.querySelector<HTMLButtonElement>(".apply")!.addEventListener("click", () => this.applyUrl())
    url.addEventListener("input", () => this.clearUrlError())
    url.addEventListener("keydown", event => {
      if(event.key !== "Enter") return
      event.preventDefault()
      this.applyUrl()
    })
    picker.addEventListener("change", () => {
      this.pickerOpen = false
      const file = picker.files?.[0]
      if(!file || !this.target) return
      const target = this.target
      if(document.body.contains(target) && isEmptyMedia(target) && this.canEdit(target)) {
        this.onSource?.(target, file, file.name)
      }
      picker.value = ""
    })
    picker.addEventListener("cancel", () => {
      this.pickerOpen = false
      file.focus({preventScroll: true})
      this.beginInteraction()
    })
    this.element.addEventListener("pointerdown", event => event.stopPropagation())
  }

  private beginInteraction() {
    this.interactionActive = true
    this.onInteractionChange?.()
  }

  focusUrl() {
    if(!this.target || !document.body.contains(this.target) || !isEmptyMedia(this.target)
      || !this.canEdit(this.target)) return
    if(this.element.hasAttribute("data-compact") && !this.element.hasAttribute("data-popup-open")) {
      this.element.setAttribute("data-popup-open", "")
      this.root.querySelector(".expand")!.setAttribute("aria-expanded", "true")
      this.root.querySelector<HTMLElement>(".content")!.showPopover?.()
      this.positionPopup()
    }
    this.root.querySelector<HTMLInputElement>(".url")!.focus({preventScroll: true})
  }

  private closePopup() {
    if(this.element.hasAttribute("data-popup-open")) this.root.querySelector<MediaSourceInfo>("media-source-info")?.hide?.()
    this.element.removeAttribute("data-popup-open")
    this.root.querySelector(".expand")!.setAttribute("aria-expanded", "false")
    const content = this.root.querySelector<HTMLElement>(".content")!
    if(content.hasAttribute("popover")) content.hidePopover?.()
  }

  private positionPopup() {
    const rect = this.element.getBoundingClientRect()
    const content = this.root.querySelector<HTMLElement>(".content")!
    const viewportWidth = document.documentElement.clientWidth || window.innerWidth
    const width = Math.min(512, viewportWidth - 16)
    const left = Math.max(8, Math.min(rect.left + rect.width / 2 - width / 2, viewportWidth - width - 8))
    content.style.width = `${width}px`
    const height = content.getBoundingClientRect().height
    const above = rect.bottom + height + 16 > window.innerHeight && rect.top > height + 16
    const top = above ? rect.top - height - 8 : Math.min(rect.bottom + 8, window.innerHeight - height - 8)
    this.element.toggleAttribute("data-popup-above", above)
    Object.assign(content.style, {left: `${fixedClientX(left)}px`, top: `${Math.max(8, top)}px`})
    content.style.setProperty("--bubble-arrow", `${Math.max(12, Math.min(width - 20, rect.left + rect.width / 2 - left - 4))}px`)
  }

  dispose() {
    this.closePopup()
    this.anchors.destroy()
    this.target = null
    this.onSource = null
    this.onCapture = null
    this.onSearch = null
    this.onFocus = null
    this.onInteractionChange = null
    this.backdrop.remove()
    this.element.remove()
  }

  private applyUrl() {
    if(!this.target || !document.body.contains(this.target) || !isEmptyMedia(this.target)
      || !this.canEdit(this.target)) return
    const input = this.root.querySelector<HTMLInputElement>(".url")!
    const source = normalizeURLInput(input.value)
    const website = isWebsiteType(placeholderMediaType(this.target))
    const relative = !website && isRelativeURLInput(source)
    let url: URL | undefined
    try { url = new URL(source, relative ? this.target.baseURI : undefined) } catch {}
    this.clearUrlError()
    const message = website ? websiteSourceError(platformEmbedURL(source) ?? source) || (!url ? "Enter a valid https:// website URL." : "")
      : !url || !["http:", "https:"].includes(url.protocol) ? "Enter a valid http:// or https:// URL." : ""
    if(!url || message) {
      input.setCustomValidity(message)
      input.setAttribute("aria-invalid", "true")
      input.title = message
      input.focus({preventScroll: true})
      input.reportValidity()
      return
    }
    this.onSource?.(this.target, relative ? source : url.href)
  }

  private clearUrlError() {
    const input = this.root.querySelector<HTMLInputElement>(".url")!
    input.setCustomValidity("")
    input.removeAttribute("aria-invalid")
    input.removeAttribute("title")
  }

  selectFile() {
    if(!this.target || !document.body.contains(this.target) || !isEmptyMedia(this.target) || !this.canEdit(this.target)) return
    this.beginInteraction()
    this.onFocus?.(this.target)
    this.pickerOpen = true
    this.root.querySelector<HTMLInputElement>(".picker")!.click()
  }

  showFor(target: Element) {
    if(!this.canEdit(target)) {
      this.hide()
      return false
    }
    const urlFocused = this.target === target && this.root.activeElement === this.root.querySelector(".url")
    if(this.target !== target) {
      this.root.querySelector<MediaSourceInfo>("media-source-info")?.hide?.()
      this.closePopup()
      this.root.querySelector<HTMLInputElement>(".url")!.value = ""
      this.clearUrlError()
    }
    this.target = target
    const type = placeholderMediaType(target)
    this.element.setAttribute("data-media", type)
    const noun = type === "picture" || type === "img" ? "image"
      : isWebsiteType(type) ? "website" : type
    const picker = this.root.querySelector<HTMLInputElement>(".picker")!
    const url = this.root.querySelector<HTMLInputElement>(".url")!
    const captureAvailable = mediaCaptureOptions(type).length > 0
    this.root.querySelector<HTMLButtonElement>(".screen")!.hidden = !captureAvailable
    this.root.querySelector<HTMLButtonElement>(".record")!.hidden = !captureAvailable
    this.root.querySelector<HTMLButtonElement>(".search")!.hidden = !this.onSearch || !mediaSearchKind(type)
    picker.accept = type === "picture" || type === "img" ? "image/*"
      : type === "audio" ? "audio/*"
      : type === "video" ? "video/*"
      : ".html,.htm,text/html"
    url.setAttribute("aria-label", `${noun[0].toUpperCase()}${noun.slice(1)} URL`)
    const measured = target.getBoundingClientRect()
    const box = this.mediaBox(target, measured)
    const matrix = box?.matrix
    const rotated = matrix?.is2D && (Math.abs(matrix.b) > 1e-6 || Math.abs(matrix.c) > 1e-6 || matrix.a < 0 || matrix.d < 0)
    const anchored = isWebsiteType(type) && !rotated && measured.width > 0 && measured.height > 0
      && CSS.supports("position-anchor", "--ww-media")
    const rotatedBox = rotated ? box : undefined
    const backdropWidth = rotatedBox?.width ?? measured.width
    const backdropHeight = rotatedBox?.height ?? measured.height
    if(anchored) {
      // The fixed controls and the scrolling website must follow the same
      // scroll offset, even while Safari is bouncing at a document edge.
      this.anchors.bind(this.backdrop, target)
      this.anchors.bind(this.element, target, "left:max(0px,anchor(left)) !important;top:max(0px,anchor(top));right:max(0px,anchor(right));bottom:max(0px,anchor(bottom));position-visibility:anchors-visible;")
      for(const control of [this.backdrop, this.element]) {
        for(const property of ["left", "top", "width", "height", "transform"]) control.style.removeProperty(property)
      }
      this.anchors.refresh()
    }
    else {
      this.anchors.release(this.backdrop)
      this.anchors.release(this.element)
      Object.assign(this.backdrop.style, {
        left: `${fixedClientX(measured.left + (measured.width - backdropWidth) / 2)}px`,
        top: `${measured.top + (measured.height - backdropHeight) / 2}px`,
        width: `${backdropWidth}px`,
        height: `${backdropHeight}px`,
        transform: rotated && matrix ? `matrix(${matrix.a}, ${matrix.b}, ${matrix.c}, ${matrix.d}, 0, 0)` : "",
      })
    }
    this.backdrop.hidden = measured.width <= 0 || measured.height <= 0
    const rect = rotatedBox ? uprightPickerBounds(measured, rotatedBox) : measured
    let left = Math.max(0, rect.left)
    let top = Math.max(0, rect.top)
    const right = Math.min(window.innerWidth, rect.right)
    const bottom = Math.min(window.innerHeight, rect.bottom)
    let width = Math.max(0, right - left)
    let height = Math.max(0, bottom - top)
    const compact = width > 0 && height > 0 && (width < minimumPickerWidth || height < minimumPickerHeight)
    if(rotated && compact) {
      const buttonWidth = Math.min(width, 36), buttonHeight = Math.min(height, 36)
      left += (width - buttonWidth) / 2
      top += (height - buttonHeight) / 2
      width = buttonWidth
      height = buttonHeight
    }
    if(!compact) this.closePopup()
    this.element.toggleAttribute("data-compact", compact)
    const content = this.root.querySelector<HTMLElement>(".content")!
    if(compact) {
      if(content.getAttribute("popover") !== "auto") content.setAttribute("popover", "auto")
    }
    else {
      content.removeAttribute("popover")
      content.removeAttribute("style")
    }
    this.root.querySelector(".expand")!.setAttribute("aria-label", `Add ${noun}`)
    if(!anchored) Object.assign(this.element.style, {
      left: `${fixedClientX(left)}px`,
      top: `${top}px`,
      width: `${width}px`,
      height: `${height}px`,
    })
    this.element.setAttribute("data-open", "")
    this.element.removeAttribute("aria-hidden")
    if(this.element.hasAttribute("data-popup-open")) this.positionPopup()
    if(urlFocused) this.focusUrl()
    return Boolean(rotated && compact)
  }

  hide() {
    this.root.querySelector<MediaSourceInfo>("media-source-info")?.hide?.()
    this.closePopup()
    this.anchors.release(this.backdrop)
    this.anchors.release(this.element)
    this.target = null
    this.backdrop.hidden = true
    this.element.removeAttribute("data-open")
    this.element.setAttribute("aria-hidden", "true")
  }
}

const imageMapOverlayStylesheet = createStylesheet(`
  :host {
    position: fixed;
    z-index: 2147483643;
    display: none;
    box-sizing: border-box;
    pointer-events: none;
  }
  :host([data-open]) { display: block; }
  :host([data-drawing]) { pointer-events: auto; cursor: crosshair; }
  :host([data-editing]) .hotspot { pointer-events: auto; cursor: move; }
  .handle { fill: white; stroke: #2563eb; stroke-width: 1.5; vector-effect: non-scaling-stroke; pointer-events: auto; cursor: crosshair; }
  svg { touch-action: none; }
  svg { display: block; width: 100%; height: 100%; overflow: visible; }
  .hotspot {
    fill: rgb(37 99 235 / 16%);
    stroke: #2563eb;
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .hotspot.ww-hotspot-transparent { fill: transparent; stroke: none; }
  .hotspot.ww-hotspot-no-border { stroke: none; }
  .hotspot.ww-hotspot-no-background { fill: transparent; }
  .preview {
    fill: rgb(245 158 11 / 22%);
    stroke: #f59e0b;
    stroke-width: 2;
    stroke-dasharray: 5 4;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  circle:is(.hotspot, .preview) {
    transform-box: fill-box;
    transform-origin: center;
    transform: scale(var(--circle-scale-x), var(--circle-scale-y));
  }
  .vertex {
    fill: #f59e0b;
    stroke: white;
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .panel {
    position: absolute;
    top: .5rem;
    left: .5rem;
    display: none;
    align-items: center;
    gap: .4rem;
    max-width: calc(100% - 1rem);
    padding: .35rem .45rem;
    border-radius: .3rem;
    color: white;
    background: rgb(31 41 55 / 94%);
    box-shadow: 0 2px 8px rgb(0 0 0 / 28%);
    font: 12px/1.3 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    cursor: default;
    pointer-events: auto;
  }
  :host([data-drawing]) .panel { display: flex; }
  .instruction { min-width: 0; }
  button {
    flex: 0 0 auto;
    min-height: 1.65rem;
    padding: .2rem .45rem;
    border: 1px solid #c7c9ce;
    border-radius: .25rem;
    color: #343740;
    background: white;
    font: inherit;
    cursor: pointer;
  }
  button:hover:not(:disabled) { background: #eef4fb; }
  button:focus-visible { outline: 2px solid #60a5fa; outline-offset: 1px; }
  button:disabled { opacity: .5; cursor: default; }
  .actions { position:absolute; transform:translate(-50%,-50%); pointer-events:auto; display:none; }
  :host([data-editing]:not([data-drawing])) .actions { display:block; }
  .action-buttons { box-sizing:border-box; display:flex; gap:2px; padding:2px; border-radius:5px; background:rgb(255 255 255 / 94%); box-shadow:0 1px 5px rgb(0 0 0 / 20%); }
  .action-buttons button { flex:1; min-width:0; min-height:0; padding:2px; display:grid; place-items:center; color:#526b86; }
  .action-buttons button[aria-pressed="true"] { background:#e4effb; color:#2563eb; }
  .action-buttons svg { display:block; width:100%; height:100%; max-width:20px; max-height:20px; }
  .url-editor { box-sizing:border-box; position:absolute; top:calc(100% + 4px); left:50%; transform:translateX(-50%); width:clamp(120px,28vw,240px); padding:4px; border:1px solid #c8d2df; border-radius:4px; background:white; box-shadow:0 2px 8px rgb(0 0 0 / 18%); }
  .url-editor[hidden] { display:none; }
  .url-editor input { box-sizing:border-box; width:100%; min-width:0; padding:5px; border:1px solid #c8d2df; border-radius:3px; font:12px system-ui; caret-color:auto; user-select:text; -webkit-user-select:text; }
  .url-editor input::selection { color:white; background-color:#0078d7; }
`)

type ImageMapGeometry = {
  left: number
  top: number
  width: number
  height: number
  coordinateWidth: number
  coordinateHeight: number
  scale: ReturnType<typeof imageMapScale>
}

type ImageMapDrawingSession = {
  image: HTMLImageElement
  map: HTMLMapElement
  shape: ImageMapHotspotShape
  geometry: ImageMapGeometry
  newMap?: boolean
  usemap?: string | null
}

const imageMapGeometry = (image: HTMLImageElement): ImageMapGeometry | null => {
  const rect = image.getBoundingClientRect()
  if(!Number.isFinite(rect.left) || !Number.isFinite(rect.top)
    || !Number.isFinite(rect.width) || !Number.isFinite(rect.height)
    || rect.width <= 0 || rect.height <= 0) return null
  const authoredWidth = Number(image.getAttribute("width"))
  const authoredHeight = Number(image.getAttribute("height"))
  const coordinateWidth = image.naturalWidth || (authoredWidth > 0 ? authoredWidth : rect.width)
  const coordinateHeight = image.naturalHeight || (authoredHeight > 0 ? authoredHeight : rect.height)
  if(!Number.isFinite(coordinateWidth) || !Number.isFinite(coordinateHeight)
    || coordinateWidth <= 0 || coordinateHeight <= 0) return null
  return {left: rect.left, top: rect.top, width: rect.width, height: rect.height, coordinateWidth, coordinateHeight,
    scale: imageMapScale(rect.width, rect.height, coordinateWidth, coordinateHeight)}
}

const equalImageMapGeometry = (left: ImageMapGeometry | null, right: ImageMapGeometry) => !!left
  && (["left", "top", "width", "height", "coordinateWidth", "coordinateHeight"] as const)
    .every(name => Math.abs(left[name] - right[name]) < 0.5)

const imageMapCircleRadius = ({scale}: ImageMapGeometry, dx: number, dy: number) =>
  Math.round(Math.hypot(dx * scale.x, dy * scale.y) / scale.circle)

class ImageMapOverlay {
  readonly element = document.createElement("div")
  readonly root: ShadowRoot
  image: HTMLImageElement | null = null
  map: HTMLMapElement | null = null
  onCommit: ((session: ImageMapDrawingSession, coords: string) => boolean) | null = null
  onEdit: ((area: HTMLAreaElement, expected: Record<string, string>, coords: string) => boolean) | null = null
  onRemove: ((area: HTMLAreaElement, expected: Record<string, string>) => boolean) | null = null
  onAction: ((area: HTMLAreaElement, expected: Record<string, string>, kind: "link" | "popover", value?: string) => boolean) | null = null
  private readonly areaControls = new Map<HTMLAreaElement, HTMLDivElement>()
  private selectedArea: HTMLAreaElement | null = null
  private drag: {image: HTMLImageElement, map: HTMLMapElement, area: HTMLAreaElement, expected: Record<string, string>, geometry: ImageMapGeometry,
    start: [number, number], coords: number[], next: number[], vertex: number | null} | null = null
  private readonly shapeAreas = new WeakMap<Element, HTMLAreaElement>()
  private readonly handleVertices = new WeakMap<Element, number>()
  private session: ImageMapDrawingSession | null = null
  private dragPointerId: number | null = null
  private startPoint: [number, number] | null = null
  private currentPoint: [number, number] | null = null
  private polygonPoints: Array<[number, number]> = []

  constructor() {
    this.element.classList.add("◆", "◆editor-only", "◆image-map-overlay")
    this.element.contentEditable = "false"
    this.element.tabIndex = -1
    this.element.setAttribute("part", "image-map-overlay")
    this.element.setAttribute("aria-hidden", "true")
    this.root = this.element.attachShadow({mode: "open"})
    adoptStylesheet(this.root, imageMapOverlayStylesheet)
    this.root.innerHTML = `
      <svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <g class="areas"></g>
        <g class="preview-layer"></g>
      </svg>
      <div class="panel">
        <span class="instruction"></span>
        <button class="finish" type="button">Finish polygon</button>
        <button class="cancel" type="button">Cancel</button>
      </div>
    `
    const svg = this.root.querySelector<SVGSVGElement>("svg")!
    svg.addEventListener("pointerdown", this.handlePointerDown)
    svg.addEventListener("pointermove", this.handlePointerMove)
    svg.addEventListener("pointerup", this.handlePointerUp)
    svg.addEventListener("click", this.handleClick)
    svg.addEventListener("pointercancel", this.handlePointerCancel)
    svg.addEventListener("lostpointercapture", this.handlePointerCancel)
    svg.addEventListener("dblclick", event => {
      if(this.session?.shape !== "poly") return
      event.preventDefault()
      this.finishPolygon()
    })
    this.root.querySelector<HTMLButtonElement>(".finish")!.addEventListener("click", () => this.finishPolygon())
    this.root.querySelector<HTMLButtonElement>(".cancel")!.addEventListener("click", () => this.cancelDrawing())
    this.element.addEventListener("keydown", event => {
      if(event.composedPath().some(node => node instanceof Element && node.matches("input, textarea, select, [contenteditable='true']"))) return
      if((event.key === "Backspace" || event.key === "Delete") && this.selectedArea?.isConnected && this.map?.contains(this.selectedArea)) {
        event.preventDefault()
        event.stopImmediatePropagation()
        this.onRemove?.(this.selectedArea, stateAttributes(this.selectedArea))
        this.selectedArea = null
        if(this.image && this.map) this.showFor(this.image, this.map)
      }
      else if(event.key === "Escape") {
        event.preventDefault()
        this.cancelDrawing()
      }
      else if(event.key === "Enter" && this.session?.shape === "poly") {
        event.preventDefault()
        this.finishPolygon()
      }
    })
  }

  get isDrawing() {
    return this.session !== null
  }

  refreshPosition() {
    if(this.image?.isConnected && this.map?.isConnected) this.showFor(this.image, this.map)
  }

  showFor(image: HTMLImageElement, map: HTMLMapElement, editing = this.element.hasAttribute("data-editing")) {
    this.element.toggleAttribute("data-editing", editing)
    if(this.image !== image || this.map !== map) this.selectedArea = null
    this.image = image
    this.map = map
    const geometry = imageMapGeometry(image)
    if(!geometry) {
      this.element.removeAttribute("data-open")
      this.element.setAttribute("aria-hidden", "true")
      return
    }
    Object.assign(this.element.style, {
      left: `${fixedClientX(geometry.left)}px`,
      top: `${geometry.top}px`,
      width: `${geometry.width}px`,
      height: `${geometry.height}px`,
    })
    const svg = this.root.querySelector<SVGSVGElement>("svg")!
    svg.setAttribute("preserveAspectRatio", "none")
    svg.setAttribute("viewBox", `0 0 ${geometry.coordinateWidth} ${geometry.coordinateHeight}`)
    svg.style.setProperty("--circle-scale-x", String(geometry.scale.circle / geometry.scale.x))
    svg.style.setProperty("--circle-scale-y", String(geometry.scale.circle / geometry.scale.y))
    this.element.setAttribute("data-open", "")
    this.element.removeAttribute("aria-hidden")
    this.renderAreas(geometry)
  }

  hide() {
    this.clearDrawing()
    this.selectedArea = null
    this.areaControls.forEach(control => control.remove())
    this.areaControls.clear()
    this.image = null
    this.map = null
    this.element.removeAttribute("data-open")
    this.element.setAttribute("aria-hidden", "true")
  }

  startDrawing(shape: ImageMapHotspotShape, newMap = false) {
    if(!isImageMapHotspotShape(shape) || !this.image || !this.map) return false
    const geometry = imageMapGeometry(this.image)
    if(!geometry || !this.image.isConnected || !newMap && !this.map.isConnected) return false
    this.session = {image: this.image, map: this.map, shape, geometry, newMap, usemap: this.image.getAttribute("usemap")}
    this.startPoint = null
    this.currentPoint = null
    this.polygonPoints = []
    this.element.setAttribute("data-drawing", shape)
    this.element.removeAttribute("aria-hidden")
    const instruction = shape === "rect" ? "Drag across the rectangular hotspot."
      : shape === "circle" ? "Drag from the hotspot centre to its edge."
      : "Click each polygon corner, then finish or double-click."
    this.root.querySelector<HTMLElement>(".instruction")!.textContent = instruction
    const finish = this.root.querySelector<HTMLButtonElement>(".finish")!
    finish.hidden = shape !== "poly"
    finish.disabled = true
    this.renderPreview()
    this.element.focus({preventScroll: true})
    return true
  }

  private pointForEvent(event: PointerEvent, round = true): [number, number] | null {
    const geometry = this.session?.geometry ?? this.drag?.geometry
    if(!geometry) return null
    const x = Math.max(0, Math.min(geometry.coordinateWidth,
      (event.clientX - geometry.left) / geometry.scale.x))
    const y = Math.max(0, Math.min(geometry.coordinateHeight,
      (event.clientY - geometry.top) / geometry.scale.y))
    return round ? [Math.round(x), Math.round(y)] : [x, y]
  }

  private handlePointerDown = (event: PointerEvent) => {
    if(event.button !== 0 || this.dragPointerId !== null || event.pointerType === "touch" && event.isPrimary === false) return
    if(!this.session && this.element.hasAttribute("data-editing")) {
      const target = event.target instanceof Element ? event.target : null
      const area = target ? this.shapeAreas.get(target) : null
      const geometry = this.image ? imageMapGeometry(this.image) : null
      if(!area || !geometry || !area.isConnected) return
      const coords = (area.getAttribute("coords") ?? "").split(",").map(Number)
      if(!isImageMapHotspotShape(area.getAttribute("shape")?.toLowerCase() || "rect")) return
      event.preventDefault()
      event.stopPropagation()
      this.selectedArea = area
      this.element.focus({preventScroll: true})
      this.drag = {image: this.image!, map: this.map!, area, expected: stateAttributes(area), geometry,
        start: [0, 0], coords, next: coords, vertex: this.handleVertices.get(target!) ?? null}
      this.drag.start = this.pointForEvent(event)!
      this.captureDrag(event)
      this.renderAreas(geometry)
      return
    }
    if(!this.session || this.session.shape === "poly") return
    const point = this.pointForEvent(event, this.session.shape !== "circle")
    if(!point) return
    event.preventDefault()
    this.startPoint = point
    this.currentPoint = point
    this.captureDrag(event)
    this.renderPreview()
  }

  private handlePointerMove = (event: PointerEvent) => {
    if(event.pointerId !== this.dragPointerId) return
    if(!(event.buttons & 1)) { this.cancelDrawing(); return }
    this.updateDrag(event)
  }

  private captureDrag(event: PointerEvent) {
    this.dragPointerId = event.pointerId
    try { (event.currentTarget as SVGSVGElement).setPointerCapture?.(event.pointerId) }
    catch { /* The pointer may have already been released. */ }
  }

  private handlePointerCancel = (event: PointerEvent) => {
    if(event.pointerId === this.dragPointerId) this.cancelDrawing()
  }

  private updateDrag(event: PointerEvent) {
    if(this.drag) {
      const {coords, start, vertex, area} = this.drag
      const circle = area.getAttribute("shape")?.toLowerCase() === "circle"
      const point = this.pointForEvent(event, vertex === null || !circle)
      if(!point) return
      const dx = point[0] - start[0], dy = point[1] - start[1]
      const next = [...coords]
      if(vertex !== null) {
        if(circle) next[2] = Math.max(1, imageMapCircleRadius(this.drag.geometry, point[0] - coords[0], point[1] - coords[1]))
        else if(area.getAttribute("shape")?.toLowerCase() === "rect" || !area.hasAttribute("shape")) {
          next[vertex === 0 || vertex === 6 ? 0 : 2] = point[0]
          next[vertex === 0 || vertex === 4 ? 1 : 3] = point[1]
        }
        else { next[vertex] = point[0]; next[vertex + 1] = point[1] }
      }
      else for(let index = 0; index < (circle ? 2 : next.length); index += 2) {
        next[index] += dx; next[index + 1] += dy
      }
      this.drag.next = next
      this.renderAreas(this.drag.geometry)
      return
    }
    if(!this.session || this.session.shape === "poly" || !this.startPoint) return
    const point = this.pointForEvent(event, this.session.shape !== "circle")
    if(!point) return
    this.currentPoint = point
    this.renderPreview()
  }

  private handlePointerUp = (event: PointerEvent) => {
    if(event.pointerId !== this.dragPointerId) return
    this.dragPointerId = null
    if(this.drag) {
      this.updateDrag(event)
      const drag = this.drag
      this.drag = null
      if(this.image === drag.image && this.map === drag.map && drag.image.isConnected
        && equalImageMapGeometry(imageMapGeometry(drag.image), drag.geometry)
        && drag.area.isConnected && this.map?.contains(drag.area) && equalAttributes(drag.area, drag.expected)) {
        if(drag.next.some((value, index) => value !== drag.coords[index])) {
          const coords = drag.area.getAttribute("shape")?.toLowerCase() === "rect" || !drag.area.hasAttribute("shape")
            ? [Math.min(drag.next[0], drag.next[2]), Math.min(drag.next[1], drag.next[3]),
              Math.max(drag.next[0], drag.next[2]), Math.max(drag.next[1], drag.next[3])]
            : drag.next
          this.onEdit?.(drag.area, drag.expected, coords.join(","))
        }
      }
      if(this.image && this.map) this.showFor(this.image, this.map)
      return
    }
    if(!this.session || this.session.shape === "poly" || !this.startPoint) return
    const point = this.pointForEvent(event, this.session.shape !== "circle")
    if(point) this.currentPoint = point
    const coords = this.currentShapeCoordinates()
    if(coords) this.commit(coords)
    else this.cancelDrawing()
  }

  private handleClick = (event: MouseEvent) => {
    if(!this.session || this.session.shape !== "poly" || event.detail > 1) return
    const point = this.pointForEvent(event as PointerEvent)
    if(!point) return
    event.preventDefault()
    this.polygonPoints.push(point)
    this.root.querySelector<HTMLButtonElement>(".finish")!.disabled = this.polygonPoints.length < 3
    this.renderPreview()
  }

  private finishPolygon() {
    if(this.session?.shape !== "poly" || this.polygonPoints.length < 3) return
    this.commit(this.polygonPoints.flat().join(","))
  }

  private currentShapeCoordinates() {
    if(!this.session || !this.startPoint || !this.currentPoint) return null
    const [startX, startY] = this.startPoint
    const [endX, endY] = this.currentPoint
    if(this.session.shape === "rect") {
      const left = Math.min(startX, endX)
      const top = Math.min(startY, endY)
      const right = Math.max(startX, endX)
      const bottom = Math.max(startY, endY)
      return right > left && bottom > top ? [left, top, right, bottom].join(",") : null
    }
    const radius = imageMapCircleRadius(this.session.geometry, endX - startX, endY - startY)
    return radius > 0 ? [Math.round(startX), Math.round(startY), radius].join(",") : null
  }

  private commit(coords: string) {
    const session = this.session
    const committed = Boolean(session && equalImageMapGeometry(imageMapGeometry(session.image), session.geometry)
      && this.onCommit?.(session, coords))
    this.clearDrawing()
    if(committed && this.image && this.map) this.showFor(this.image, this.map)
    else if(!committed) this.hide()
  }

  private cancelDrawing() {
    const pending = this.session?.newMap
    this.clearDrawing()
    if(pending) this.hide()
    else if(this.image && this.map) this.showFor(this.image, this.map)
  }

  private clearDrawing() {
    const pointerId = this.dragPointerId
    this.dragPointerId = null
    const svg = this.root.querySelector<SVGSVGElement>("svg")!
    if(pointerId !== null && svg.hasPointerCapture?.(pointerId)) svg.releasePointerCapture(pointerId)
    this.session = null
    this.drag = null
    this.startPoint = null
    this.currentPoint = null
    this.polygonPoints = []
    this.element.removeAttribute("data-drawing")
    this.root.querySelector<SVGElement>(".preview-layer")!.replaceChildren()
  }

  private renderAreas(geometry: ImageMapGeometry) {
    const group = this.root.querySelector<SVGElement>(".areas")!
    const shapes = Array.from(this.map?.querySelectorAll("area") ?? []).flatMap(area => {
      const shape = area.getAttribute("shape")?.toLowerCase() || "rect"
      const coords = this.drag?.area === area ? this.drag.next
        : (area.getAttribute("coords") ?? "").split(",").map(value => Number(value.trim()))
      const element = imageMapHotspotShape(area, geometry.coordinateWidth, geometry.coordinateHeight, coords)
      if(!element) return []
      element.classList.add("hotspot")
      this.shapeAreas.set(element, area)
      const handles: SVGElement[] = []
      if(area === this.selectedArea && this.element.hasAttribute("data-editing") && isImageMapHotspotShape(shape)) {
        const points = shape === "circle" ? [[coords[0] + Math.max(0, coords[2]) * geometry.scale.circle / geometry.scale.x, coords[1], 2]]
          : shape === "rect" ? [[coords[0], coords[1], 0], [coords[2], coords[3], 2], [coords[2], coords[1], 4], [coords[0], coords[3], 6]]
          : Array.from({length: coords.length / 2}, (_, index) => [coords[index * 2], coords[index * 2 + 1], index * 2])
        for(const [x, y, vertex] of points) {
          const handle = document.createElementNS("http://www.w3.org/2000/svg", "ellipse")
          handle.setAttribute("cx", String(x)); handle.setAttribute("cy", String(y))
          handle.setAttribute("rx", String(4.5 * geometry.coordinateWidth / geometry.width))
          handle.setAttribute("ry", String(4.5 * geometry.coordinateHeight / geometry.height))
          handle.classList.add("handle")
          this.shapeAreas.set(handle, area); this.handleVertices.set(handle, vertex)
          handles.push(handle)
        }
      }
      return [element, ...handles]
    })
    group.replaceChildren(...shapes)
    this.renderControls(geometry)
  }

  private renderControls(geometry: ImageMapGeometry) {
    const areas = new Set(Array.from(this.map?.querySelectorAll("area") ?? []))
    for(const [area, control] of this.areaControls) {
      if(!areas.has(area)) { control.remove(); this.areaControls.delete(area) }
    }
    for(const [index, area] of Array.from(areas).entries()) {
      const bounds = this.image ? imageMapHotspotBounds(area, this.image) : null
      if(!bounds) continue
      let control = this.areaControls.get(area)
      if(!control) {
        control = document.createElement("div")
        control.className = "actions"
        control.innerHTML = `<div class="action-buttons"><button class="link" type="button" aria-label="Edit hotspot link" title="Link">${linkIcon}</button><button class="popover" type="button" aria-label="Edit hotspot popover" title="Popover">${messageCircle}</button></div><form class="url-editor" novalidate hidden><input inputmode="url" aria-label="Hotspot URL" placeholder="https://…"></form>`
        const input = control.querySelector<HTMLInputElement>("input")!
        const form = control.querySelector<HTMLFormElement>("form")!
        let expected: Record<string, string> | null = null
        const select = () => {
          this.selectedArea = area
          const current = this.image ? imageMapGeometry(this.image) : null
          if(current) this.renderAreas(current)
        }
        control.addEventListener("pointerdown", event => {
          if(event.button !== 0) return
          event.stopPropagation()
          select()
        })
        control.addEventListener("focusin", select)
        control.querySelector<HTMLButtonElement>(".link")!.addEventListener("click", event => {
          event.preventDefault()
          if(!area.isConnected || !this.onAction?.(area, stateAttributes(area), "link")) return
          form.hidden = !form.hidden
          expected = stateAttributes(area)
          input.value = area.getAttribute("href") ?? ""
          if(!form.hidden) input.focus({preventScroll:true})
        })
        control.querySelector<HTMLButtonElement>(".popover")!.addEventListener("click", event => {
          event.preventDefault()
          form.hidden = true
          if(area.isConnected) this.onAction?.(area, stateAttributes(area), "popover")
        })
        const commit = () => {
          if(expected && area.isConnected && this.onAction?.(area, expected, "link", normalizeURLInput(input.value))) expected = stateAttributes(area)
        }
        input.addEventListener("change", commit)
        form.addEventListener("submit", event => { event.preventDefault(); commit(); form.hidden = true; this.element.focus({preventScroll:true}) })
        input.addEventListener("keydown", event => {
          event.stopPropagation()
          if(event.key === "Enter") {
            event.preventDefault()
            commit()
            form.hidden = true
            this.element.focus({preventScroll:true})
          }
          else if(event.key === "Escape") { form.hidden = true; this.element.focus({preventScroll:true}) }
        })
        this.root.append(control)
        this.areaControls.set(area, control)
      }
      control.setAttribute("role", "group")
      control.setAttribute("aria-label", `Hotspot ${index + 1}`)
      const size = Math.max(44, Math.min(64, bounds.width - 8, bounds.height * 2 - 8))
      Object.assign(control.style, {left:`${(bounds.left + bounds.right) / 2 - geometry.left}px`, top:`${(bounds.top + bounds.bottom) / 2 - geometry.top}px`, width:`${size}px`})
      const viewportWidth = document.defaultView!.innerWidth
      const panelWidth = Math.max(0, Math.min(240, Math.max(120, viewportWidth * .28), viewportWidth - 16))
      const center = (bounds.left + bounds.right) / 2
      const panelLeft = Math.max(8, Math.min(center - panelWidth / 2, viewportWidth - panelWidth - 8))
      Object.assign(control.querySelector<HTMLElement>(".url-editor")!.style,
        {width:`${panelWidth}px`, left:`${panelLeft - center + size / 2}px`, transform:"none",
          top:(bounds.top + bounds.bottom) / 2 + 60 > document.defaultView!.innerHeight ? "-44px" : "calc(100% + 4px)"})
      control.querySelector<HTMLElement>(".action-buttons")!.style.height = `${Math.max(24, Math.min(28, bounds.height - 4))}px`
      const popover = Boolean(area.getAttribute("popovertarget") || area.getAttribute("interestfor"))
      control.querySelector(".link")!.setAttribute("aria-pressed", String(!popover))
      const button = control.querySelector<HTMLButtonElement>(".popover")!
      button.setAttribute("aria-pressed", String(popover))
      const id = area.getAttribute("popovertarget") ?? area.getAttribute("interestfor") ?? area.getAttribute("aria-details")?.split(/\s+/).find(id => document.getElementById(id)?.hasAttribute("popover"))
      button.popoverTargetElement = id ? document.getElementById(id) : null
      button.setAttribute("aria-expanded", String(Boolean(button.popoverTargetElement?.matches(":popover-open"))))
    }
  }

  private renderPreview() {
    const group = this.root.querySelector<SVGElement>(".preview-layer")!
    const elements: SVGElement[] = []
    if(this.session?.shape === "poly") {
      if(this.polygonPoints.length) {
        const polygon = document.createElementNS("http://www.w3.org/2000/svg", "polyline")
        polygon.setAttribute("points", this.polygonPoints.map(point => point.join(",")).join(" "))
        polygon.classList.add("preview")
        elements.push(polygon)
        this.polygonPoints.forEach(([x, y]) => {
          const vertex = document.createElementNS("http://www.w3.org/2000/svg", "circle")
          vertex.setAttribute("cx", String(x))
          vertex.setAttribute("cy", String(y))
          vertex.setAttribute("r", "4")
          vertex.classList.add("vertex")
          elements.push(vertex)
        })
      }
    }
    else {
      const coords = this.currentShapeCoordinates()?.split(",").map(Number)
      if(coords && this.session?.shape === "rect") {
        const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect")
        rect.setAttribute("x", String(coords[0]))
        rect.setAttribute("y", String(coords[1]))
        rect.setAttribute("width", String(coords[2] - coords[0]))
        rect.setAttribute("height", String(coords[3] - coords[1]))
        rect.classList.add("preview")
        elements.push(rect)
      }
      else if(coords && this.session?.shape === "circle") {
        const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle")
        circle.setAttribute("cx", String(coords[0]))
        circle.setAttribute("cy", String(coords[1]))
        circle.setAttribute("r", String(coords[2]))
        circle.classList.add("preview")
        elements.push(circle)
      }
    }
    group.replaceChildren(...elements)
  }
}

/** A transparent appendix surface that turns the first interaction with an
 * authored media element into an editor capture. Keeping the surface mounted
 * through click prevents the media's native activation from leaking through;
 * the following click reaches the media after capture has been released. */
class MediaInteractionShield {
  readonly element = document.createElement("div")
  private target: Element | null = null
  private onActivate: ((target: Element, event: PointerEvent) => void) | null = null
  private onFinish: ((target: Element) => void) | null = null
  private pointerUpSeen = false

  constructor(
    onActivate: (target: Element, event: PointerEvent) => void,
    onFinish: (target: Element) => void,
  ) {
    this.onActivate = onActivate
    this.onFinish = onFinish
    this.element.classList.add("◆", "◆editor-only", "◆media-interaction-shield")
    this.element.contentEditable = "false"
    this.element.setAttribute("part", "media-interaction-shield")
    this.element.setAttribute("aria-hidden", "true")
    const root = this.element.attachShadow({mode: "open"})
    root.innerHTML = worldWww
    adoptStylesheet(root, mediaInteractionShieldStylesheet)
    this.element.addEventListener("pointerdown", this.handlePointerDown)
    this.element.addEventListener("pointerup", this.handlePointerUp)
    this.element.addEventListener("pointercancel", this.handlePointerCancel)
    this.element.addEventListener("lostpointercapture", this.handleLostPointerCapture)
    this.element.addEventListener("click", this.handleClick)
  }

  setTarget(target: Element, rect = target.getBoundingClientRect(), anchored = false) {
    this.target = target
    this.element.toggleAttribute("data-empty-website", isWebsiteType(target.localName) && isEmptyMedia(target))
    if(!anchored) Object.assign(this.element.style, {
      left: `${fixedClientX(rect.left)}px`,
      top: `${rect.top}px`,
      width: `${Math.max(0, rect.width)}px`,
      height: `${Math.max(0, rect.height)}px`,
    })
    this.element.hidden = rect.width <= 0 || rect.height <= 0
  }

  get media() {
    return this.target
  }

  remove() {
    this.target = null
    this.element.remove()
  }

  private stop(event: Event) {
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  private handlePointerDown = (event: PointerEvent) => {
    if(event.button !== 0 || !this.target) return
    this.stop(event)
    this.pointerUpSeen = false
    try {
      this.element.setPointerCapture?.(event.pointerId)
    }
    catch {
      // Synthetic events and disconnected overlays cannot acquire capture.
    }
    this.onActivate?.(this.target, event)
  }

  private handlePointerUp = (event: PointerEvent) => {
    if(!this.target) return
    this.stop(event)
    this.pointerUpSeen = true
    // Keep the shield until click so a browser-generated activation cannot
    // retarget the newly captured media during the same pointer sequence.
  }

  private handlePointerCancel = (event: PointerEvent) => {
    if(!this.target) return
    this.stop(event)
    this.onFinish?.(this.target)
  }

  private handleLostPointerCapture = (event: Event) => {
    if(!this.target || this.pointerUpSeen) return
    this.stop(event)
    this.onFinish?.(this.target)
  }

  private handleClick = (event: MouseEvent) => {
    if(!this.target) return
    this.stop(event)
    this.onFinish?.(this.target)
  }
}

/** Media insertion and editing. Empty media are marked only with editor
 * classes; their interactive UI lives in the BODY shadow appendix. */
export class MediaFeature extends EditorFeature {
  protected captureListenerTarget: EventTarget = window
  private pointerDown = false
  private pendingUrlFocus: Element | null = null
  private observer: MutationObserver | null = null
  private websiteSandbox?: WebsiteSandbox
  private resizeObserver: ResizeObserver | null = null
  private refreshQueued = false
  private refreshAfterTransform = false
  private viewportFrame: number | null = null
  private selectedPopup: WeakRef<Element> | null = null
  private mediaPlaceholder: MediaPlaceholder | null = null
  private mediaCapture: {controller: MediaCapture, valid: () => boolean} | null = null
  private pendingImageSources = new WeakMap<HTMLImageElement, object>()
  private readonly sourceLabels = new WeakMap<Element, Map<string, {label: string, kind: "file" | "capture" | "recording"}>>()
  private pendingFile: {picker: HTMLInputElement, pickerId?: string, apply: (file: Blob | null) => boolean} | null = null
  private cancelSourceFile() {
    const pending = this.pendingFile
    this.pendingFile = null
    pending?.picker.remove()
  }

  private rememberSource(element: Element, source: string, label: string, kind: "file" | "capture" | "recording") {
    let labels = this.sourceLabels.get(element)
    if(!labels) this.sourceLabels.set(element, labels = new Map())
    labels.set(source, {label, kind})
  }

  private sourceSnapshot(element: Element) {
    return JSON.stringify([stateAttributes(mediaSourceTarget(element, false)),
      Array.from(element.querySelectorAll("source")).map(source => stateAttributes(source))])
  }

  private imageMapOverlayController: ImageMapOverlay | null = null
  private popoverController: ReturnType<typeof createImageMapPopoverController> | null = null
  private get popovers() {
    return this.popoverController ??= createImageMapPopoverController(document)
  }
  private readonly interactionShields = new Map<Element, MediaInteractionShield>()
  private readonly shieldAnchors = createAnchorPositioner()
  private readonly graphicImagePlaceholders = new Map<SVGGraphicsElement, HTMLDivElement>()
  private readonly observedGraphicImageTargets = new Set<Element>()
  private readonly shieldReleasePending = new Set<Element>()
  private readonly observedShieldTargets = new Set<Element>()
  private bodyResizeObserved = false

  get isPlaceholderInteraction() {
    return this.mediaPlaceholder?.isInteracting ?? false
  }

  private canEdit(target: Element) {
    if(!this.editor.allows("edit", target) || sourceEditingBlocked(target, this.editor.schema)) return false
    // PICTURE's source controls change its IMG. A nested reader policy can
    // protect that child independently of the surrounding picture.
    return !this.editor.options.reader || !target.matches("picture")
      || this.editor.allows("edit", mediaSourceTarget(target, false))
  }

  private canEditSource(element: Element, value: string | null = null, attribute?: "poster") {
    if(!this.canEdit(element)) return false
    if(!this.editor.options.reader) return true
    const source = mediaSourceTarget(element, false)
    return canEditDistributionAttribute(source.localName, attribute ?? mediaSourceAttribute(source), value)
  }

  get placeholder() {
    if(!this.mediaPlaceholder) {
      this.mediaPlaceholder = new MediaPlaceholder(target => this.canEditSource(target), (target, rect) => {
        if(target instanceof HTMLElement) {
          return this.editor.features.transformation.boxGeometry(target, false, undefined, rect)
        }
        if(target instanceof SVGGraphicsElement) {
          const box = target.getBBox?.(), screen = target.getScreenCTM?.()
          // SVG can expose a legacy SVGMatrix with no is2D property.
          if(box && screen) return {width: box.width, height: box.height,
            matrix: new DOMMatrix([screen.a, screen.b, screen.c, screen.d, 0, 0])}
        }
      })
      this.mediaPlaceholder.onSource = (target, source, fileName) => {
        const url = typeof source === "string" ? source : this.editor.createMediaURL(source)
        if(fileName) this.rememberSource(target, url, fileName, "file")
        this.setSource(target, url)
      }
      this.mediaPlaceholder.onCapture = (target, mode) => this.openCapture(target, mode)
      if(!this.editor.options.reader) this.mediaPlaceholder.onSearch = target => this.requestMediaSearch(target)
      this.mediaPlaceholder.onFocus = target => {
        if(!document.body.contains(target) || !isEmptyMedia(target) || !this.canEdit(target)) return
        if(!isGraphicImage(target)) this.editor.features.selection.captureElement(target, {preserveNativeSelection: true})
        this.editor.postSelectionPath()
      }
      this.mediaPlaceholder.onInteractionChange = this.scheduleRefresh
      this.editor.addAppendix(this.mediaPlaceholder.backdrop)
      this.editor.addAppendix(this.mediaPlaceholder.element)
    }
    return this.mediaPlaceholder
  }

  get imageMapOverlay() {
    if(!this.imageMapOverlayController) {
      this.imageMapOverlayController = new ImageMapOverlay()
      this.imageMapOverlayController.onCommit = (session, coords) => this.commitImageMapArea(session, coords)
      this.imageMapOverlayController.onEdit = (area, expected, coords) => {
        if(!this.isEnabled || this.editor.isEditingLocked || !area.isConnected || !equalAttributes(area, expected)) return false
        this.editor.doc.stopCapturing()
        area.setAttribute("coords", coords)
        this.finishImageMapChange()
        return true
      }
      const prepare = (area: HTMLAreaElement, expected: Record<string, string>) => {
        const image = this.imageMapOverlayController?.image
        const map = this.imageMapOverlayController?.map
        if(!this.isEnabled || this.editor.isEditingLocked || !image?.isConnected || !map?.contains(area)
          || imageMapFor(image) !== map || !equalAttributes(area, expected)) return null
        this.editor.features.selection.captureElement(mediaContainerForNode(image) ?? image)
        return pathFromNode(map, area)
      }
      this.imageMapOverlayController.onRemove = (area, expected) => {
        const path = prepare(area, expected)
        return path ? this.actions.removeImageMapArea({type: "removeImageMapArea", path, expected}) : false
      }
      this.imageMapOverlayController.onAction = (area, expected, kind, value) => {
        const path = prepare(area, expected)
        if(!path) return false
        if(kind === "popover") return this.actions.addImageMapPopover({type:"addImageMapPopover", path, expected})
        const id = area.getAttribute("popovertarget") ?? area.getAttribute("interestfor")
        if(id) {
          const content = document.getElementById(id)
          try { content?.hidePopover?.() } catch {}
          const details = area.getAttribute("aria-details")?.split(/\s+/).filter(Boolean) ?? []
          if(!details.includes(id)) area.setAttribute("aria-details", [...details, id].join(" "))
          area.removeAttribute("popovertarget")
          area.removeAttribute("interestfor")
          if(area.getAttribute("href") === `#${id}`) area.removeAttribute("href")
        }
        if(value !== undefined) value ? area.setAttribute("href", value) : area.removeAttribute("href")
        this.finishImageMapChange()
        return true
      }
      this.editor.addAppendix(this.imageMapOverlayController.element)
    }
    return this.imageMapOverlayController
  }

  private isShieldEligible(element: Element) {
    if(!element.matches("iframe, audio, video, embed, object")
      || !element.isConnected
      || !this.canEdit(element)
      // Empty frames and native media controls can consume pointer events
      // before they reach the document's empty-media pointer handler.
      || isEmptyMedia(element) && !element.matches("iframe, embed, object, audio[controls], video[controls]")
      || element.hasAttribute("hidden")
      // Hidden disclosure content can retain a box without being rendered.
      || element.checkVisibility?.() === false
      || element.parentElement?.closest(mediaSelector)) return false
    const style = getComputedStyle(element)
    return style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse"
  }

  private shouldShield(element: Element) {
    if(!this.isShieldEligible(element)) return false
    const selection = this.editor.features.selection
    return isEmptyMedia(element) || selection.captureSelectedElement !== element
  }

  private releaseShield = (target: Element) => {
    this.shieldReleasePending.delete(target)
    this.scheduleRefresh()
  }

  private activateShield = (target: Element) => {
    if(!this.isShieldEligible(target)) {
      this.releaseShield(target)
      return
    }
    this.shieldReleasePending.clear()
    this.shieldReleasePending.add(target)
    this.editor.features.selection.captureElement(target)
    this.editor.postSelectionPath()
    this.refresh()
  }

  private syncInteractionShields() {
    this.shieldReleasePending.forEach(target => {
      if(!this.isShieldEligible(target)) this.shieldReleasePending.delete(target)
    })
    const desired = new Set<Element>()
    document.querySelectorAll<Element>("iframe, audio, video, embed, object").forEach(element => {
      if(this.shouldShield(element) || this.shieldReleasePending.has(element)) desired.add(element)
    })

    this.interactionShields.forEach((shield, target) => {
      if(!desired.has(target)) {
        this.shieldAnchors.release(shield.element)
        shield.remove()
        this.interactionShields.delete(target)
        this.resizeObserver?.unobserve(target)
        this.observedShieldTargets.delete(target)
      }
    })
    const anchored = CSS.supports("position-anchor", "--ww-media")
    const boxes = new Map(Array.from(desired, target => [target, target.getBoundingClientRect()]))
    desired.forEach(target => {
      let shield = this.interactionShields.get(target)
      if(!shield) {
        shield = new MediaInteractionShield(this.activateShield, this.releaseShield)
        this.interactionShields.set(target, shield)
        this.editor.addAppendix(shield.element)
      }
      shield.setTarget(target, boxes.get(target), anchored)
      if(anchored) {
        this.shieldAnchors.bind(shield.element, target)
        for(const property of ["left", "top", "width", "height"]) shield.element.style.removeProperty(property)
      }
    })
    if(anchored) this.shieldAnchors.refresh()

    if(this.resizeObserver) {
      if(!this.bodyResizeObserved) {
        this.resizeObserver.observe(document.body)
        this.bodyResizeObserved = true
      }
      desired.forEach(target => {
        if(this.observedShieldTargets.has(target)) return
        this.resizeObserver!.observe(target)
        this.observedShieldTargets.add(target)
      })
    }
  }

  private syncGraphicImagePlaceholders() {
    const desired = new Set<SVGGraphicsElement>()
    document.querySelectorAll<SVGGraphicsElement>("svg image").forEach(image => {
      if(isGraphicImage(image) && isEmptyMedia(image) && this.canEditSource(image)) desired.add(image)
    })
    this.graphicImagePlaceholders.forEach((placeholder, image) => {
      if(desired.has(image)) return
      placeholder.remove()
      this.graphicImagePlaceholders.delete(image)
    })
    desired.forEach(image => {
      let placeholder = this.graphicImagePlaceholders.get(image)
      if(!placeholder) {
        placeholder = document.createElement("div")
        placeholder.classList.add("◆", "◆editor-only", "◆graphic-image-placeholder")
        placeholder.contentEditable = "false"
        placeholder.setAttribute("part", "graphic-image-placeholder")
        placeholder.setAttribute("aria-hidden", "true")
        this.graphicImagePlaceholders.set(image, placeholder)
        this.editor.addAppendix(placeholder)
      }
      this.positionGraphicImagePlaceholder(image, placeholder)
    })
    if(this.resizeObserver) {
      const observed = new Set<Element>(desired)
      desired.forEach(image => {
        for(let owner = image.ownerSVGElement; owner; owner = owner.ownerSVGElement) observed.add(owner)
      })
      this.observedGraphicImageTargets.forEach(target => {
        if(observed.has(target)) return
        this.resizeObserver!.unobserve(target)
        this.observedGraphicImageTargets.delete(target)
      })
      observed.forEach(target => {
        if(this.observedGraphicImageTargets.has(target)) return
        this.resizeObserver!.observe(target)
        this.observedGraphicImageTargets.add(target)
      })
    }
  }

  private positionGraphicImagePlaceholder(image: SVGGraphicsElement, placeholder: HTMLDivElement) {
    const rect = image.getBoundingClientRect()
    const style = getComputedStyle(image)
    placeholder.hidden = this.mediaPlaceholder?.target === image || rect.width <= 0 || rect.height <= 0
      || style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse"
    setPart(placeholder, "graphic-image-placeholder-hidden", placeholder.hidden)
    if(placeholder.hidden) return
    if(rect.width < 64 || rect.height < 28) {
      placeholder.innerHTML = photo
      const icon = placeholder.querySelector<SVGSVGElement>("svg")!
      icon.style.cssText = "width:18px;height:18px;max-width:100%;max-height:100%;min-width:0;min-height:0"
    }
    else {
      const label = document.createTextNode("")
      placeholder.replaceChildren(label)
      localizeControl(placeholder, () => { label.data = t("Add an image") })
    }
    Object.assign(placeholder.style, {
      left: `${fixedClientX(rect.left)}px`, top: `${rect.top}px`,
      width: `${rect.width}px`, height: `${rect.height}px`, transform: "none",
    })
    // Preserve native SVG transforms, including those on unfamiliar groups.
    // DOM shims without SVG geometry APIs use the bounding rectangle above.
    const box = image.getBBox?.()
    const matrix = image.getScreenCTM?.()
    if(box && matrix && box.width > 0 && box.height > 0) {
      const widthScale = Math.hypot(matrix.a, matrix.b)
      const heightScale = Math.hypot(matrix.c, matrix.d)
      if(!widthScale || !heightScale) return
      const x = matrix.a * box.x + matrix.c * box.y + matrix.e
      const y = matrix.b * box.x + matrix.d * box.y + matrix.f
      // Keep the caption and dashed border the same size as HTML images,
      // while following SVG rotation, skew and editor zoom.
      Object.assign(placeholder.style, {
        left: `${fixedClientX(0)}px`, top: "0", width: `${box.width * widthScale}px`, height: `${box.height * heightScale}px`,
        transform: `matrix(${matrix.a / widthScale}, ${matrix.b / widthScale}, ${matrix.c / heightScale}, ${matrix.d / heightScale}, ${x}, ${y})`,
      })
    }
  }

  private cancelPendingShield = () => {
    this.pointerDown = false
    this.pendingUrlFocus = null
    if(!this.shieldReleasePending.size) return
    this.shieldReleasePending.clear()
    this.scheduleRefresh()
  }

  enable() {
    if(this.isEnabled) return
    super.enable()
    applyIframeSandboxPolicy(document.body, [this.editor.options.bridgeOrigin ?? ""])
    this.websiteSandbox = new WebsiteSandbox(document.body, async source => {
      const known = this.editor.mediaSourceBlob(source)
      if(known) return known
      const response = await fetch(source)
      if(!response.ok) throw new Error("Local website is unavailable")
      return response.blob()
    }, frame => !frame.hasAttribute("is") && !sourceEditingBlocked(frame, this.editor.schema))
    this.websiteSandbox.refresh()
    document.body.querySelectorAll("audio, video").forEach(media => {
      if(media instanceof HTMLMediaElement && (!this.editor.options.reader || this.canEdit(media))) media.pause()
    })
    const FrameMutationObserver = document.defaultView?.MutationObserver
    if(FrameMutationObserver) {
      this.observer = new FrameMutationObserver(records => {
        this.websiteSandbox?.refresh()
        records = records.filter(record => record.type !== "attributes" || record.attributeName !== "class"
          || authoredClassValue(record.oldValue) !== authoredClassValue((record.target as Element).getAttribute("class")))
        if(!records.length) return
        for(const record of records) {
          if(record.type === "attributes" && ["src", "srcdoc", "sandbox"].includes(record.attributeName ?? "")
            && record.target instanceof Element && document.body.contains(record.target) && record.target.localName === "iframe") {
            applyIframeSandboxPolicy(record.target, [this.editor.options.bridgeOrigin ?? ""])
          }
          if(record.type === "attributes" && record.attributeName === "autoplay") this.suppressAutoplay(record.target)
          if(record.type === "childList") record.addedNodes.forEach(node => {
            if(node instanceof Element && document.body.contains(node)) applyIframeSandboxPolicy(node, [this.editor.options.bridgeOrigin ?? ""])
            this.suppressAutoplay(node)
            if(node instanceof Element) node.querySelectorAll("audio, video").forEach(media => this.suppressAutoplay(media))
          })
          if(record.type === "attributes" && record.attributeName === "muted"
            && record.target instanceof Element && this.canEdit(record.target)) syncMutedProperty(record.target)
          if(record.type === "childList") {
            const visit = (node: Node) => {
              if(node instanceof HTMLMediaElement) {
                if(this.canEdit(node)) syncMutedProperty(node)
              }
              else if(node instanceof Element) {
                const descendants = Array.from(node.childNodes)
                if(node.namespaceURI !== htmlNamespace || node.localName.includes("-") || node.hasAttribute("is")
                  || isAtomicEditingElement(node, this.editor.schema)) return
                descendants.forEach(visit)
              }
              else node.childNodes.forEach(visit)
            }
            if(!(record.target instanceof Element) || !sourceEditingBlocked(record.target, this.editor.schema)) {
              record.addedNodes.forEach(visit)
            }
          }
        }
        const moving = this.editor.features.transformation.canvasPlacementTarget
        if(moving && records.every(record => record.target === moving && record.type === "attributes" && record.attributeName === "style")) {
          this.refreshAfterTransform = true
          this.scheduleViewportRefresh()
        }
        else this.scheduleRefresh()
      })
      try {
        this.observer.observe(document.body, {subtree: true, childList: true, attributes: true, attributeOldValue: true})
      }
      catch {
        // Scoped-registry startup can briefly pair the iframe document with a
        // MutationObserver from the document being replaced. Explicit media
        // operations still refresh synchronously, so observation is optional.
        this.observer.disconnect()
        this.observer = null
      }
    }
    const FrameResizeObserver = document.defaultView?.ResizeObserver
    if(FrameResizeObserver) this.resizeObserver = new FrameResizeObserver(this.scheduleRefresh)
    window.addEventListener("resize", this.handleViewportResize)
    window.addEventListener("blur", this.cancelPendingShield)
    document.addEventListener("scroll", this.scheduleViewportRefresh, true)
    this.refresh()
  }

  disable() {
    if(!this.isEnabled) return
    this.websiteSandbox?.dispose()
    this.websiteSandbox = undefined
    if(this.viewportFrame !== null) cancelAnimationFrame(this.viewportFrame)
    this.viewportFrame = null
    this.refreshAfterTransform = false
    this.pointerDown = false
    this.pendingUrlFocus = null
    const capture = this.mediaCapture
    this.mediaCapture = null
    capture?.controller.close()
    this.observer?.disconnect()
    this.observer = null
    this.resizeObserver?.disconnect()
    this.resizeObserver = null
    this.observedShieldTargets.clear()
    this.observedGraphicImageTargets.clear()
    this.bodyResizeObserved = false
    window.removeEventListener("resize", this.handleViewportResize)
    window.removeEventListener("blur", this.cancelPendingShield)
    document.removeEventListener("scroll", this.scheduleViewportRefresh, true)
    this.cancelSourceFile()
    this.pendingImageSources = new WeakMap()
    this.mediaPlaceholder?.dispose()
    this.mediaPlaceholder = null
    this.popoverController?.dispose()
    this.popoverController = null
    this.imageMapOverlayController?.element.remove()
    this.imageMapOverlayController = null
    this.interactionShields.forEach(shield => shield.remove())
    this.interactionShields.clear()
    this.shieldAnchors.destroy()
    this.graphicImagePlaceholders.forEach(placeholder => placeholder.remove())
    this.graphicImagePlaceholders.clear()
    this.selectedPopup = null
    this.shieldReleasePending.clear()
    presentationStateElements(document, "media-empty").forEach(element => this.setEmptyMarker(element, false))
    presentationStateElements(document, "hotspot-placeholder", "hotspot-popup").forEach(element => {
      clearPresentationState(element, "hotspot-placeholder")
      clearPresentationState(element, "hotspot-popup")
    })
    super.disable()
  }

  private handleViewportResize = () => {
    const target = this.mediaPlaceholder?.target
    if(target?.isConnected && isEmptyMedia(target) && this.canEdit(target)) {
      target.scrollIntoView({block: "nearest", inline: "nearest"})
    }
    this.scheduleRefresh()
  }

  private handleMediaPlaybackChange = (event: Event) => {
    // Media events do not bubble. Inspect their authored origin before routing
    // captured events, including loads and failures on direct child resources.
    const target = event.target
    const track = target instanceof HTMLTrackElement
    const media = track || target instanceof HTMLSourceElement ? target.parentElement : target
    if(!(media instanceof HTMLMediaElement) || !track && !(media instanceof HTMLVideoElement) || !document.body.contains(media)
      || isWidgetShadowInteraction(event, this.editor.schema) || sourceEditingBlocked(media, this.editor.schema)) return
    const post = () => {
      if(this.isEnabled && document.body.contains(media) && !sourceEditingBlocked(media, this.editor.schema)
        && this.selectedMedia() === media) this.editor.postSelectionPath()
    }
    // The browser finishes advancing through SOURCE candidates after firing
    // their error event, before NETWORK_NO_SOURCE becomes observable.
    if(target instanceof HTMLSourceElement) queueMicrotask(post)
    else post()
  }

  private suppressAutoplay(target: Node) {
    // pause() clears the native can-autoplay flag without changing authored
    // attributes. Authoring also covers widget light DOM. Leave explicit
    // playback running and let read-only players follow their authored settings.
    if(target instanceof HTMLMediaElement && document.body.contains(target) && target.paused
      && (!this.editor.options.reader || this.canEdit(target))) target.pause()
  }

  passiveListeners = {
    selectionchange: () => this.scheduleRefresh(),
    pointerover: (event: PointerEvent) => this.popovers.handleEvent(event),
  }

  activeListeners = {
    click: (event: MouseEvent) => this.popovers.handleEvent(event),
    pointerdown: (event: PointerEvent) => {
      if(event.button !== 0) return
      const target = event.target instanceof Node ? mediaContainerForNode(event.target) : null
      if(!target || !isEmptyMedia(target) || !this.canEdit(target)) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.editor.features.selection.captureElement(target)
      this.editor.postSelectionPath()
      this.refresh()
    },
  }

  mediaDropTarget(event: DragEvent, authoredHit?: Element | null) {
    if(this.editor.isEditingLocked || isWidgetShadowInteraction(event, this.editor.schema)) return null
    const path = event.composedPath()
    let target = this.mediaPlaceholder && path.includes(this.mediaPlaceholder.element) ? this.mediaPlaceholder.target : null
    for(const [media, shield] of this.interactionShields) {
      if(path.includes(shield.element)) target = media
    }
    for(const [image, placeholder] of this.graphicImagePlaceholders) {
      if(path.includes(placeholder)) target = image
    }
    if(!target) target = mediaContainerForNode(authoredHit ?? (event.target instanceof Node ? event.target : null))
    return target && document.body.contains(target) && this.canEditSource(target) ? target : null
  }

  private setFile(element: Element, file: Blob, attribute?: "poster") {
    if(!this.isEnabled || this.editor.isEditingLocked || !document.body.contains(element)
      || !this.canEditSource(element, null, attribute) || attribute && (attribute !== "poster" || !element.matches("video"))) return false
    const source = this.editor.createMediaURL(file)
    this.rememberSource(element, source, file instanceof File ? file.name : "Media file", "file")
    this.editor.doc.stopCapturing()
    const changed = this.setSource(element, source, true, attribute)
    this.editor.doc.stopCapturing()
    return changed
  }

  private setResourceFile(media: Element, target: Element, file: Blob) {
    if(!this.isEnabled || this.editor.isEditingLocked || !document.body.contains(media)
      || target.parentElement !== media || !isTimedResourceElement(target)
      || !this.canEdit(media)) return false
    // File pickers may leave WebVTT untyped. Preserve its MIME type in portable exports.
    if(target instanceof HTMLTrackElement && file.type !== "text/vtt") {
      file = file instanceof File ? new File([file], file.name, {type: "text/vtt", lastModified: file.lastModified})
        : new Blob([file], {type: "text/vtt"})
    }
    const source = this.editor.createMediaURL(file)
    this.rememberSource(media, source, file instanceof File ? file.name : "Media file", "file")
    this.editor.doc.stopCapturing()
    target.setAttribute("src", source)
    this.finishTimedMediaChange()
    this.editor.doc.stopCapturing()
    return true
  }

  captureListeners = {
    load: (event: Event) => {
      if(event.target instanceof HTMLTrackElement) this.handleMediaPlaybackChange(event)
      if(event.target instanceof HTMLImageElement && document.body.contains(event.target)
        && !isWidgetShadowInteraction(event, this.editor.schema)
        && !sourceEditingBlocked(mediaContainerForNode(event.target) ?? event.target, this.editor.schema)) this.scheduleRefresh()
    },
    loadedmetadata: this.handleMediaPlaybackChange,
    loadeddata: this.handleMediaPlaybackChange,
    resize: this.handleMediaPlaybackChange,
    error: this.handleMediaPlaybackChange,
    emptied: this.handleMediaPlaybackChange,
    loadstart: (event: Event) => {
      // Source changes and load() reset the native can-autoplay flag.
      if(event.target instanceof Node) this.suppressAutoplay(event.target)
      this.handleMediaPlaybackChange(event)
    },
    pointerdown: (event: PointerEvent) => {
      this.pointerDown = event.button === 0
      this.pendingUrlFocus = null
    },
    pointerup: () => { this.pointerDown = false },
    pointercancel: () => {
      this.pointerDown = false
      this.pendingUrlFocus = null
    },
    click: () => {
      const target = this.pendingUrlFocus
      this.pendingUrlFocus = null
      // Open after the selecting click: native popover dismissal and a newly
      // exposed expand button must finish before the URL input takes focus.
      if(target) queueMicrotask(() => {
        if(this.isEnabled && this.mediaPlaceholder?.target === target) this.mediaPlaceholder.focusUrl()
      })
    },
    dragover: (event: DragEvent) => {
      const data = event.dataTransfer
      if(!data || !this.mediaDropTarget(event) || !data.types.includes("Files") && !Array.from(data.items).some(item => item.kind === "file")) return
      event.preventDefault()
      event.stopImmediatePropagation()
      data.dropEffect = "copy"
    },
    drop: (event: DragEvent) => {
      const target = this.mediaDropTarget(event)
      const file = event.dataTransfer?.files[0]
      if(!target || !file) return
      event.preventDefault()
      event.stopImmediatePropagation()
      this.setFile(target, file)
    },
  }

  actions = {
    setMediaFile: ({file, attribute, pickerId, resource}: {type: "setMediaFile", file: Blob | null, attribute?: "poster", pickerId?: string,
      resource?: TimedMediaFileTarget}) => {
      if(pickerId !== undefined) {
        return this.pendingFile?.pickerId === pickerId ? this.pendingFile.apply(file) : false
      }
      const element = this.selectedMedia()
      if(!element || !(file instanceof Blob)) return false
      if(resource) {
        const target = this.timedMediaResource(resource.type ?? "source", resource.index, resource.expected)
        return target ? this.setResourceFile(element, target, file) : false
      }
      return this.setFile(element, file, attribute)
    },
    setMediaCrop: ({crop}: {type: "setMediaCrop", crop: import("../editor-bridge").ElementStyleMutation}) => {
      if(!this.isEnabled) return false
      const media = this.selectedMedia()
      const target = media ? this.cropTargetFor(media) : null
      if(!target || typeof CSS.supports === "function" && !CSS.supports("object-view-box", "inset(0%)")) return false
      const changed = this.editor.features.manipulation.setElementStyles(target, {"object-view-box": crop})
      this.refresh()
      return changed
    },
    selectMediaFile: ({attribute, pickerId, resource}: {type: "selectMediaFile", attribute?: "poster", pickerId?: string,
      resource?: TimedMediaFileTarget}) => {
      const element = this.selectedMedia()
      const resourceType = resource?.type ?? "source"
      const row = resource ? this.timedMediaResource(resourceType, resource.index, resource.expected) : null
      if(!this.isEnabled || !element || attribute && !element.matches("video") || resource && !row
        || !this.canEdit(element)) return false
      this.cancelSourceFile()
      const snapshot = this.sourceSnapshot(element)
      const sourceTarget = mediaSourceTarget(element, false)
      const picker = document.createElement("input")
      picker.type = "file"
      picker.hidden = true
      picker.accept = resourceType === "track" ? webVttFileAccept
        : attribute === "poster" || element.matches("picture, img") ? "image/*" : element.matches("audio") ? "audio/*"
        : element.matches("video") ? "video/*" : ".html,.htm,text/html"
      const pending = {picker, pickerId, apply: (file: Blob | null): boolean => {
        if(!valid() || !(file instanceof Blob)) { if(this.pendingFile === pending) this.cancelSourceFile(); return false }
        try { return row ? this.setResourceFile(element, row, file) : this.setFile(element, file, attribute) }
        finally { this.cancelSourceFile() }
      }}
      this.pendingFile = pending
      const valid = () => this.pendingFile === pending && this.isEnabled && document.body.contains(element)
        && this.canEdit(element) && snapshot === this.sourceSnapshot(element)
        && sourceTarget === mediaSourceTarget(element, false)
        && (!resource || this.resourceIn(element, resourceType, resource.index, resource.expected) === row)
      // The host opens its own picker while its click still has user activation.
      // Retain the same DOM guards used by the in-document picker.
      if(pickerId !== undefined) return true
      picker.addEventListener("cancel", () => { if(this.pendingFile === pending) this.cancelSourceFile() }, {once: true})
      picker.addEventListener("change", () => {
        pending.apply(picker.files?.[0] ?? null)
      }, {once: true})
      this.editor.addAppendix(picker)
      picker.click()
      return true
    },
    captureSelectedMedia: ({mode, attribute}: {type: "captureSelectedMedia", mode: MediaCaptureMode, attribute?: "poster"}) => {
      const element = this.selectedMedia()
      return this.isEnabled && element && isMediaCaptureMode(mode) ? this.openCapture(element, mode, true, attribute) : false
    },
    removeMediaSource: ({}: {type: "removeMediaSource"}) => {
      const element = this.selectedMedia()
      if(!element || !this.canEdit(element)) return false
      const target = mediaSourceTarget(element, false)
      if(target instanceof HTMLImageElement) this.pendingImageSources.delete(target)
      target.removeAttribute(mediaSourceAttribute(target))
      target.removeAttribute("srcset")
      if(element.matches("iframe")) element.removeAttribute("srcdoc")
      if(element.matches("picture, audio, video")) {
        Array.from(element.children).filter(child => child.localName === "source").forEach(source => {
          source.removeAttribute(element.localName === "picture" ? "srcset" : "src")
        })
      }
      this.refresh()
      this.editor.postSelectionPath()
      return true
    },
    captureMedia: ({mode}: {type: "captureMedia", mode: MediaCaptureMode}) => {
      if(!this.isEnabled || !isMediaCaptureMode(mode)) return false
      this.actions.insertMedia({type: "insertMedia", media: mediaCaptureModes[mode].media})
      const target = this.selectedMedia()
      return target ? this.openCapture(target, mode) : false
    },
    cancelMediaCapture: ({}: {type: "cancelMediaCapture"}) => {
      this.mediaCapture?.controller.close()
    },
    /** The result the application window found for the empty media element that asked (see requestMediaSearch). */
    applyMediaSearchResult: ({id, result}: {type: "applyMediaSearchResult", id: string, result: unknown}) => {
      const request = this.mediaSearchRequest
      if(!request || request.id !== id) return false
      this.mediaSearchRequest = null
      const target = request.target
      if(!isMediaSearchResult(result) || this.editor.isEditingLocked || !document.body.contains(target) || !isEmptyMedia(target)
        || !this.canEdit(target)) return false
      const applied = this.applySearchResult(target, result)
      this.refresh()
      return applied
    },
    /** Inserts a search result at the selection, as the Image, Audio and Video controls insert media. */
    insertMediaSearchResult: ({result}: {type: "insertMediaSearchResult", result: unknown}) => {
      if(!isMediaSearchResult(result) || this.editor.isEditingLocked) return false
      const template = document.createElement("template")
      template.innerHTML = mediaDefaultHTML(result.kind === "image" ? "picture" : result.kind)
      const element = template.content.firstElementChild!
      const end = this.editor.doc.beginUndoGroup()
      try {
        this.editor.features.manipulation.insert(template.content, 0, false, (this.editor.positioning.active) || undefined)
        if(!element.isConnected) return false
        this.applySearchResult(element, result)
        this.editor.features.selection.captureElement(element)
      }
      finally { end() }
      this.refresh()
      return true
    },
    insertMedia: ({media, selectFile = false}: {type: "insertMedia", media: MediaType, selectFile?: boolean}) => {
      if(!isMediaType(media)) throw new TypeError(`Unsupported media type '${String(media)}'`)
      media = media === "img" ? "picture" : isWebsiteType(media) ? "iframe" : media
      const template = document.createElement("template")
      template.innerHTML = mediaDefaultHTML(media)
      const element = template.content.firstElementChild!
      this.editor.features.manipulation.insert(template.content, 0, false, (this.editor.positioning.active) || undefined)
      if(element.isConnected) {
        this.editor.features.selection.captureElement(element)
      }
      this.refresh()
      if(selectFile && this.placeholder.target === element) this.placeholder.selectFile()
    },
    setMediaAttribute: ({name, value}: {type: "setMediaAttribute", name: string, value: string | null}) => {
      const element = this.selectedMedia()
      if(this.editor.options.reader && (!element || !canEditDistributionAttribute(mediaSourceTarget(element, false).localName, name, value))) return false
      if(!element || !mediaAttributeOptions[element.localName as MediaType].some(option => option.name === name)) {
        throw new TypeError(`Attribute '${name}' is not editable for the selected media`)
      }
      if(value && name === mediaSourceAttribute(element) && (platformEmbedURL(value) || platformMediaURL(value))) {
        return this.setSource(element, value, true)
      }
      if(value && isWebsiteType(element.localName) && name === mediaSourceAttribute(element.localName as WebsiteType)) {
        const error = websiteSourceError(value)
        if(error) throw new TypeError(error)
      }
      const target = mediaSourceTarget(element)
      const change = (media: Element, target: Element) => {
        if(media.matches("picture, img") && (name === "src" || name === "srcset") && target.getAttribute(name) !== value) {
          this.clearImageHeight(media, target)
        }
        value === null ? target.removeAttribute(name) : target.setAttribute(name, value)
      }
      if(element.matches("picture, img") && (name === "src" || name === "srcset")
        && this.changeImageMapSource(element, target, change)) return true
      if(element.matches("iframe") && name === "src") applyIframeSandboxPolicy(element, [this.editor.options.bridgeOrigin ?? ""], value)
      const crossOriginChanged = name === "crossorigin" && target instanceof HTMLMediaElement
        && target.getAttribute(name) !== value
      change(element, target)
      if(name === "muted") syncMutedProperty(target)
      if(crossOriginChanged) {
        // Browsers can cache a failed text-track load for the same URL. Restart
        // only failed tracks, keeping the media element and its playback intact.
        for(const track of this.directResources(target, "track")) {
          if(!(track instanceof HTMLTrackElement) || track.readyState !== HTMLTrackElement.ERROR || !track.src || track.hasAttribute("is")) continue
          const replacement = track.cloneNode(true) as HTMLTrackElement
          const mode = track.track.mode
          track.replaceWith(replacement)
          replacement.track.mode = mode
        }
        this.finishTimedMediaChange()
        return
      }
      this.refresh()
    },
    addTimedMediaResource: ({resource}: {type: "addTimedMediaResource", resource: TimedMediaResourceType}) => {
      if(!isTimedMediaResourceType(resource)) throw new TypeError(`Unsupported media resource '${String(resource)}'`)
      const media = this.selectedTimedMedia()
      if(!media) return false
      const element = document.createElement(resource)
      if(resource === "track") element.setAttribute("kind", "subtitles")
      const resources = this.directResources(media, resource)
      const reference = resources.at(-1)?.nextSibling
        ?? (resource === "source" ? this.directResources(media, "track")[0] : null)
        ?? Array.from(media.childNodes).find(node => !isTimedResourceElement(node))
        ?? null
      media.insertBefore(element, reference)
      this.finishTimedMediaChange()
      return true
    },
    setTimedMediaResourceAttribute: ({resource, index, expected, name, value}: {
      type: "setTimedMediaResourceAttribute"
      resource: TimedMediaResourceType
      index: number
      expected: Record<string, string>
      name: string
      value: string | null
    }) => {
      const target = this.timedMediaResource(resource, index, expected)
      if(!target || !timedMediaResourceAttributeOptions[resource].some(option => option.name === name)) return false
      value === null ? target.removeAttribute(name) : target.setAttribute(name, value)
      this.finishTimedMediaChange()
      return true
    },
    captureTimedMediaResource: ({index, expected, mode}: {
      type: "captureTimedMediaResource"
      index: number
      expected: Record<string, string>
      mode: MediaCaptureMode
    }) => {
      const media = this.selectedTimedMedia()
      if(!media || !this.timedMediaResource("source", index, expected)
        || !mediaCaptureOptions(media.localName as MediaType).some(option => option.mode === mode)) return false
      return this.openCapture(media, mode, true, undefined, {index, expected})
    },
    moveTimedMediaResource: ({resource, index, expected, direction}: {
      type: "moveTimedMediaResource"
      resource: TimedMediaResourceType
      index: number
      expected: Record<string, string>
      direction: -1 | 1
    }) => {
      if(direction !== -1 && direction !== 1) throw new TypeError("Media resources can only move up or down")
      const target = this.timedMediaResource(resource, index, expected)
      const media = this.selectedTimedMedia()
      if(!target || !media || target.parentElement !== media) return false
      const resources = this.directResources(media, resource)
      const position = resources.indexOf(target)
      const neighbour = resources[position + direction]
      if(!neighbour) return false
      if(direction < 0) media.insertBefore(target, neighbour)
      else media.insertBefore(target, neighbour.nextSibling)
      this.finishTimedMediaChange()
      return true
    },
    removeTimedMediaResource: ({resource, index, expected}: {
      type: "removeTimedMediaResource"
      resource: TimedMediaResourceType
      index: number
      expected: Record<string, string>
    }) => {
      const target = this.timedMediaResource(resource, index, expected)
      if(!target) return false
      target.remove()
      this.finishTimedMediaChange()
      return true
    },
    setTimedMediaFallbackHTML: ({html, expected}: {
      type: "setTimedMediaFallbackHTML"
      html: string
      expected: string
    }) => {
      if(typeof html !== "string" || typeof expected !== "string") throw new TypeError("Media fallback content must be HTML")
      if(html.length > maximumMediaFallbackLength) throw new RangeError("Media fallback content is too large")
      const media = this.selectedTimedMedia()
      if(!media || this.fallbackHTML(media) !== expected) return false
      const template = document.createElement("template")
      template.innerHTML = html
      this.editor.clearEditingArtifacts(template.content)
      const removedUnsafeItems = stripActiveContent(template.content, {unwrapUnsupportedElements: true})
      const fragment = template.content
      if(fragment.querySelector("source, track, audio, video")) {
        throw new TypeError("Media fallback content cannot contain media resources or nested timed media")
      }
      Array.from(media.childNodes)
        .filter(node => !isTimedResourceElement(node))
        .forEach(node => node.remove())
      media.append(fragment)
      this.finishTimedMediaChange()
      return {changed: true, removedUnsafeItems}
    },
    addImageMap: ({shape}: {type: "addImageMap", shape?: ImageMapHotspotShape}) => {
      if(shape && !isImageMapHotspotShape(shape)) return false
      const image = this.selectedImage(true)
      if(!image || imageMapFor(image)) return false
      const authoredName = image.getAttribute("usemap")?.trim()
      const requestedName = authoredName?.startsWith("#") ? authoredName.slice(1).trim() : ""
      const name = requestedName || this.uniqueImageMapName()
      const map = document.createElement("map")
      map.setAttribute("name", name)
      const media = mediaContainerForNode(image) ?? image
      let anchor: Element = media
      if(anchor.parentElement?.matches("a")) anchor = anchor.parentElement
      if(!anchor.parentNode) return false
      anchor.after(map)
      image.setAttribute("usemap", `#${name}`)
      this.finishImageMapChange()
      if(shape) {
        this.imageMapOverlay.showFor(image, map)
        this.imageMapOverlay.startDrawing(shape)
      }
      return true
    },
    removeImageMap: ({}: {type: "removeImageMap"}) => {
      const image = this.selectedImage(false)
      const map = image ? imageMapFor(image) : null
      if(!image || !map) return false
      image.removeAttribute("usemap")
      const shared = imagesForMap(map).length > 0
      if(!shared) map.remove()
      this.finishImageMapChange()
      return {removedMap: !shared}
    },
    startImageMapDrawing: ({shape}: {type: "startImageMapDrawing", shape: ImageMapHotspotShape}) => {
      if(!isImageMapHotspotShape(shape)) throw new TypeError(`Unsupported hotspot shape '${String(shape)}'`)
      const image = this.selectedImage(false)
      const map = image ? imageMapFor(image) : null
      if(!image || isEmptyMedia(mediaContainerForNode(image) ?? image)) return false
      if(!map) {
        const pending = document.createElement("map")
        pending.setAttribute("name", this.uniqueImageMapName())
        this.imageMapOverlay.showFor(image, pending)
        return this.imageMapOverlay.startDrawing(shape, true)
      }
      this.imageMapOverlay.showFor(image, map)
      return this.imageMapOverlay.startDrawing(shape)
    },
    setImageMapAreaAttribute: ({path, expected, name, value}: {
      type: "setImageMapAreaAttribute"
      path: number[]
      expected: Record<string, string>
      name: string
      value: string | null
    }) => {
      const area = this.selectedImageMapArea(path, expected)
      if(!area || !imageMapAreaAttributeOptions.some(option => option.name === name)) return false
      value === null ? area.removeAttribute(name) : area.setAttribute(name, value)
      this.finishImageMapChange()
      return true
    },
    setImageMapOverlay: ({path, expected, part, value}: {
      type: "setImageMapOverlay", path: number[], expected: Record<string, string>, part: "border" | "background", value: boolean
    }) => {
      const area = this.selectedImageMapArea(path, expected)
      if(!area || !["border", "background"].includes(part) || typeof value !== "boolean") return false
      if(area.classList.contains("ww-hotspot-transparent")) {
        area.classList.add("ww-hotspot-no-border", "ww-hotspot-no-background")
        area.classList.remove("ww-hotspot-transparent")
      }
      area.classList.toggle(`ww-hotspot-no-${part}`, !value)
      if(!area.getAttribute("class")) area.removeAttribute("class")
      this.finishImageMapChange()
      return true
    },
    removeImageMapArea: ({path, expected}: {
      type: "removeImageMapArea"
      path: number[]
      expected: Record<string, string>
    }) => {
      const area = this.selectedImageMapArea(path, expected)
      if(!area) return false
      const image = this.selectedImage(false)
      const map = image ? imageMapFor(image) : null
      const id = area.getAttribute("popovertarget") ?? area.getAttribute("interestfor")
      try { if(id) document.getElementById(id)?.hidePopover?.() } catch {}
      area.remove()
      if(map && !map.querySelector("area")) {
        imagesForMap(map).forEach(image => image.removeAttribute("usemap"))
        // Removing the map must not discard unrelated authored children.
        map.replaceWith(...map.childNodes)
      }
      this.finishImageMapChange()
      return true
    },
    addImageMapPopover: ({path, expected}: {type: "addImageMapPopover", path: number[], expected: Record<string, string>}) => {
      const area = this.selectedImageMapArea(path, expected)
      if(!area) return false
      if(area.hasAttribute("popovertarget") || area.hasAttribute("interestfor")) return this.openAreaPopover(area)
      const retained = area.getAttribute("aria-details")?.split(/\s+/).find(id => document.getElementById(id)?.hasAttribute("popover"))
      if(retained) {
        area.setAttribute("popovertarget", retained)
        if(!area.hasAttribute("href")) area.setAttribute("href", `#${retained}`)
        this.finishImageMapChange()
        return this.openAreaPopover(area)
      }
      let id = "hotspot-popover", suffix = 2
      while(document.getElementById(id)) id = `hotspot-popover-${suffix++}`
      const content = document.createElement("div")
      content.id = id
      content.setAttribute("popover", "auto")
      const paragraph = document.createElement("p")
      content.append(paragraph)
      area.closest("map")!.after(content)
      area.setAttribute("popovertarget", id)
      area.setAttribute("aria-details", [area.getAttribute("aria-details"), id].filter(Boolean).join(" "))
      // An AREA without href is inert in native image-map hit testing.
      if(!area.hasAttribute("href")) area.setAttribute("href", `#${id}`)
      this.finishImageMapChange()
      return this.openAreaPopover(area)
    },
    openImageMapPopover: ({path, expected}: {type: "openImageMapPopover", path: number[], expected: Record<string, string>}) => {
      const area = this.selectedImageMapArea(path, expected)
      return area ? this.openAreaPopover(area) : false
    },
    setImageMapPopoverTrigger: ({path, expected, value}: {
      type: "setImageMapPopoverTrigger", path: number[], expected: Record<string, string>, value: "click" | "hover"
    }) => {
      if(value !== "click" && value !== "hover") return false
      const area = this.selectedImageMapArea(path, expected)
      const id = area?.getAttribute("popovertarget") ?? area?.getAttribute("interestfor")
      if(!area || !id) return false
      area.removeAttribute(value === "hover" ? "popovertarget" : "interestfor")
      area.setAttribute(value === "hover" ? "interestfor" : "popovertarget", id)
      this.finishImageMapChange()
      return true
    },
    wrapMediaInFigure: ({}: {type: "wrapMediaInFigure"}) => {
      const selected = this.selectedMedia()
      const parent = selected?.parentElement
      if(!selected?.isConnected || !parent || selected.closest("figure") || !$.includesNode(selected)
        || !this.editor.allows("wrapFigure", selected)) return false
      const children = Array.from(parent.childNodes)
      const candidate = getInertDocument(parent).createElement("figure")
      candidate.append(cloneWithoutEditorMarkers(selected, true, {inert: true}))
      children.splice(children.indexOf(selected), 1, candidate)
      if(!this.editor.schema.isContentValid(candidate) || !this.editor.schema.isContentValid(parent, children)) return false

      const figure = this.editor.features.manipulation.createFigureWrapper()
      selected.before(figure)
      figure.append(selected)
      $.selectElement(selected)
      this.editor.features.selection.processSelection()
      this.refresh()
      return true
    },
    switchImageType: ({image}: {type: "switchImageType", image: "picture" | "img"}) => {
      if(image !== "picture" && image !== "img") throw new TypeError(`Unsupported image type '${String(image)}'`)
      if(image !== "picture") return
      const selected = this.selectedMedia()
      if(!selected || !selected.matches("picture, img") || selected.localName === image) return
      const replacement = document.createElement("picture")
      selected.replaceWith(replacement)
      replacement.append(selected)
      $.selectElement(replacement)
      this.editor.features.selection.processSelection()
      this.refresh()
    },
    switchWebsiteType: ({website}: {type: "switchWebsiteType", website: WebsiteType}) => {
      if(!isWebsiteType(website)) throw new TypeError(`Unsupported website type '${String(website)}'`)
      if(website !== "iframe") return
      const selected = this.selectedMedia()
      if(!selected || !isWebsiteType(selected.localName) || selected.localName === website) return

      const replacement = document.createElement(website)
      const allowed = new Set(mediaAttributeOptions[website].map(option => option.name))
      const websiteAttributes = new Set(websiteTypes.flatMap(type => mediaAttributeOptions[type].map(option => option.name)))
      const source = selected.getAttribute(mediaSourceAttribute(selected))
      Array.from(selected.attributes).forEach(attribute => {
        if(attribute.name === "class") {
          const classes = authoredClassValue(attribute.value)
          if(classes) replacement.setAttribute("class", classes)
          return
        }
        if(attribute.name === "src" || attribute.name === "data") return
        if(websiteAttributes.has(attribute.name) && !allowed.has(attribute.name)) return
        replacement.setAttribute(attribute.name, attribute.value)
      })
      if(source) replacement.setAttribute(mediaSourceAttribute(website), source)
      selected.replaceWith(replacement)
      $.selectElement(replacement)
      this.editor.features.selection.processSelection()
      this.refresh()
    },
  } as const

  getState(): MediaSelectionState | undefined {
    const element = this.selectedMedia()
    if(!element) return
    const target = mediaSourceTarget(element, false)
    const state: MediaSelectionState = {
      type: element.localName as MediaType,
      attributes: stateAttributes(target),
    }
    const source = target.getAttribute(mediaSourceAttribute(target)) || element.querySelector("source[src]")?.getAttribute("src") || ""
    state.sourceSize = this.editor.mediaSourceSize(source)
    const provenance = this.sourceLabels.get(element)?.get(source)
    if(provenance) {
      state.sourceKind = provenance.kind
      const peers = Array.from(document.body.querySelectorAll(element.matches("picture, img") ? "picture, img:not(picture > img)" : element.localName))
      state.sourceLabel = provenance.kind === "file" ? provenance.label
        : `${provenance.kind === "capture" ? "Capture" : "Recording"} ${peers.indexOf(element) + 1}`
    }
    if(element.matches("video")) {
      state.hasSource = !isEmptyMedia(element)
      state.videoPlaybackWarning = this.videoPlaybackWarning(element as HTMLVideoElement)
      const poster = element.getAttribute("poster") ?? ""
      const cover = this.sourceLabels.get(element)?.get(poster)
      state.cover = {size: this.editor.mediaSourceSize(poster), ...cover,
        ...(cover ? {label: cover.label || (cover.kind === "capture" ? "Capture" : "Recording")} : {})}
    }
    if(element.matches("audio, video")) {
      state.sources = this.resourceState(element, "source")
      state.tracks = this.resourceState(element, "track")
      state.fallbackHTML = this.fallbackHTML(element)
    }
    if(element.matches("picture, img")) {
      const image = this.imageForMedia(element, false)
      state.hasSource = Boolean(image && !isEmptyMedia(element))
      const map = image ? imageMapFor(image) : null
      state.imageMap = image && map ? {
        name: map.getAttribute("name") ?? "",
        shared: imagesForMap(map).some(candidate => candidate !== image),
        areas: this.imageMapAreaState(map),
      } : null
    }
    return state
  }

  private videoPlaybackWarning(video: HTMLVideoElement): MediaSelectionState["videoPlaybackWarning"] {
    if(isEmptyMedia(video)) return
    const sources = video.hasAttribute("src") ? [video.src]
      : Array.from(video.children).filter((child): child is HTMLSourceElement => child instanceof HTMLSourceElement && Boolean(child.getAttribute("src")?.trim()))
        .map(source => source.src)
    // A DOM or remote edit can replace a URL before the browser resets its
    // previous metadata/error. Do not attribute that status to the new source.
    // When child candidates are exhausted, currentSrc can still name the
    // previous load even though the browser has finished rejecting the new set.
    const exhaustedSources = !video.hasAttribute("src") && video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE
    if(video.currentSrc && !sources.includes(video.currentSrc) && !exhaustedSources) return
    if(video.error) {
      if(video.error.code === 3 || video.error.code === 4) return "unsupported"
      return // Aborted requests and network errors do not identify a codec issue.
    }
    if(video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      if(video.videoWidth === 0 && video.videoHeight === 0) return "no-video"
    }
    // Exhausting child SOURCE candidates fires errors on the sources, and can
    // leave video.error null even when no format can be played.
    else if(video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) return "unsupported"
  }

  private selectedMedia() {
    const element = this.resolveSelectedMedia()
    return element && this.editor.options.reader && !this.canEdit(element) ? null : element
  }

  private resolveSelectedMedia() {
    const selected = this.editor.features.selection.captureSelectedElement ?? $.selectedElement
    if(selected?.matches(mediaSelector)) return mediaContainerForNode(selected)
    if(selected?.localName === "figure") {
      const media = Array.from(selected.children).filter(child => child.matches(mediaSelector))
      if(media.length === 1) return mediaContainerForNode(media[0])
    }
    const container = $.anchorContainer
    return isElement(container) ? mediaContainerForNode(container) : null
  }

  /** Resolve native media for transforms, including resizable placeholders. */
  transformMediaFor(element: Element): HTMLImageElement | HTMLVideoElement | null {
    if(element.localName === "figure") {
      const media = Array.from(element.children).filter(child => child.matches("picture, img, video"))
      if(media.length !== 1) return null
      element = media[0]
    }
    if(!this.isEnabled || !element.matches("picture, img, video") || !element.isConnected || !document.body.contains(element) || element.hasAttribute("is")) return null
    element = mediaContainerForNode(element) ?? element
    if(sourceEditingBlocked(element, this.editor.schema)) return null
    const target = mediaSourceTarget(element, false)
    return target.matches("img, video") && !target.hasAttribute("is") && target.namespaceURI === htmlNamespace ? target as HTMLImageElement | HTMLVideoElement : null
  }

  cropTargetFor(element: Element): HTMLImageElement | HTMLVideoElement | null {
    const target = this.transformMediaFor(element)
    return target && !isEmptyMedia(mediaContainerForNode(target) ?? target) ? target : null
  }

  cropViewport(target: HTMLImageElement | HTMLVideoElement) {
    const style = getComputedStyle(target)
    const box = this.editor.features.transformation.boxGeometry(target, false)
    const value = style.getPropertyValue("object-view-box") || "none"
    const insets = mediaCropInsets(value)
    const width = (target instanceof HTMLImageElement ? target.naturalWidth : target.videoWidth)
      || box.width / (insets ? 1 - (insets[1] + insets[3]) / 100 : 1)
    const height = (target instanceof HTMLImageElement ? target.naturalHeight : target.videoHeight)
      || box.height / (insets ? 1 - (insets[0] + insets[2]) / 100 : 1)
    const viewport = this.parseCropViewport(value, width, height)
    if(!viewport || width <= 0 || height <= 0 || box.width <= 0 || box.height <= 0) return null
    const [left, top, w, h] = viewport
    let sx = box.width / w, sy = box.height / h
    if(style.objectFit === "cover") sx = sy = Math.max(sx, sy)
    else if(style.objectFit === "contain") sx = sy = Math.min(sx, sy)
    else if(style.objectFit === "none") sx = sy = 1
    else if(style.objectFit === "scale-down") sx = sy = Math.min(1, sx, sy)
    const position = (style.objectPosition || "50% 50%").split(/\s+/)
    const offset = (value: string, space: number) => value.endsWith("%") ? parseFloat(value) / 100 * space : parseFloat(value)
    if(position.length !== 2 || !position.every(value => /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:%|px)$/.test(value))) return null
    return {width, height, left, top, w, h, sx, sy,
      x: offset(position[0], box.width - w * sx), y: offset(position[1], box.height - h * sy), box}
  }

  private parseCropViewport(value: string, width: number, height: number) {
    const insets = mediaCropInsets(value)
    if(insets) return [width * insets[3] / 100, height * insets[0] / 100,
      width * (1 - (insets[1] + insets[3]) / 100), height * (1 - (insets[0] + insets[2]) / 100)]
    const match = value.match(/^xywh\(\s*(-?[\d.]+)px\s+(-?[\d.]+)px\s+([\d.]+)px\s+([\d.]+)px\s*\)$/)
    const rect = match?.slice(1).map(Number)
    if(rect?.every(Number.isFinite) && rect[2] > 0 && rect[3] > 0) return rect
    // Browsers compute xywh() as inset() with pixel and percentage lengths,
    // including calc(100% - …px) for the right and bottom edges.
    const inset = value.match(/^inset\((.*)\)$/)?.[1]
    const parts = inset?.trim().match(/calc\([^()]*\)|[^\s]+/g)
    if(!parts?.length || parts.length > 4) return null
    const edges = [parts[0], parts[1] ?? parts[0], parts[2] ?? parts[0], parts[3] ?? parts[1] ?? parts[0]]
    const lengths = edges.map((edge, index) => {
      const size = index % 2 ? width : height
      const length = edge.match(/^(-?[\d.]+)(px|%)$/)
      if(length) return Number(length[1]) * (length[2] === "%" ? size / 100 : 1)
      if(edge === "0") return 0
      const calc = edge.match(/^calc\(\s*(-?[\d.]+)%\s+([+-])\s+([\d.]+)px\s*\)$/)
      return calc ? Number(calc[1]) * size / 100 + (calc[2] === "+" ? 1 : -1) * Number(calc[3]) : NaN
    })
    const [top, right, bottom, left] = lengths
    const viewport = [left, top, width - left - right, height - top - bottom]
    return viewport.every(Number.isFinite) && viewport[2] > 0 && viewport[3] > 0 ? viewport : null
  }

  /** Map a visual crop through the current fit and position into source pixels. */
  cropValueFor(target: HTMLImageElement | HTMLVideoElement, edges: number[]) {
    const viewport = this.cropViewport(target)
    if(!viewport) return null
    const {width, height, left, top, sx, sy, x, y, box} = viewport
    const l = left + (box.width * edges[3] / 100 - x) / sx
    const t = top + (box.height * edges[0] / 100 - y) / sy
    const w = box.width * (1 - (edges[1] + edges[3]) / 100) / sx
    const h = box.height * (1 - (edges[0] + edges[2]) / 100) / sy
    const percent = [t / height * 100, (width - l - w) / width * 100, (height - t - h) / height * 100, l / width * 100]
    const round = (value: number) => Math.round(value * 1e6) / 1e6
    return percent.every(value => value >= -1e-6)
      ? `inset(${percent.map(value => `${Math.max(0, round(value))}%`).join(" ")})`
      : `xywh(${[l, t, w, h].map(value => `${round(value)}px`).join(" ")})`
  }

  canCrop(target: HTMLImageElement | HTMLVideoElement) {
    if(isEmptyMedia(mediaContainerForNode(target) ?? target)) return false
    return (typeof CSS.supports !== "function" || CSS.supports("object-view-box", "inset(0%)")) && this.cropViewport(target) !== null
  }

  /** Crop the source viewport and its layout box together, preserving scale. */
  cropLayoutStyles(target: HTMLImageElement | HTMLVideoElement, value: string | null) {
    const media = target.parentElement?.localName === "picture" ? target.parentElement as HTMLElement : target
    const layout = media.parentElement?.localName === "figure" ? media.parentElement as HTMLElement : media
    const changes = new Map<HTMLElement, Record<string, import("../editor-bridge").ElementStyleMutation>>()
    const viewport = this.cropViewport(target)
    if(!viewport) return changes
    const next = this.parseCropViewport(value || "none", viewport.width, viewport.height)
    if(!next) return changes
    const box = viewport.box
    const width = Math.round(next[2] * viewport.sx * 1e6) / 1e6
    const height = Math.round(next[3] * viewport.sy * 1e6) / 1e6
    const size = {"max-width": `${width}px`, "max-height": `${height}px`, "min-width": "0px", "min-height": "0px"}
    // Explicit content dimensions avoid the uncropped intrinsic aspect ratio
    // shrinking an auto-sized image inside its new source viewport.
    const styles: Record<string, import("../editor-bridge").ElementStyleMutation> = {...size, width: `${width}px`, height: `${height}px`, "object-fit": "fill", "object-position": "0% 0%"}
    // An explicit source crop replaces the earlier percentage clip crop.
    if(target.style.clipPath && mediaCropInsets(target.style.clipPath)) styles["clip-path"] = null
    changes.set(target, styles)
    // Frame decorations surround the fixed crop dimensions, including styles
    // applied later; border-box limits would subtract them from the image space.
    if(media !== target) {
      const pictureStyles: typeof styles = {...size, "box-sizing": "content-box"}
      const ratio = media.style.aspectRatio
      // The ratio left by a resize controls the picture's auto height.
      // Update it along with the image when applying or clearing a crop.
      if(ratio && ratio !== "auto") pictureStyles["aspect-ratio"] = {
        value: `${width} / ${height}`,
        priority: media.style.getPropertyPriority("aspect-ratio") as "" | "important",
      }
      changes.set(media, pictureStyles)
    }
    if(layout !== media) {
      const frame = this.editor.features.transformation.boxGeometry(layout, false)
      changes.set(layout, {"max-width": `${width}px`, "max-height": `${Math.max(height, frame.height - box.height + height)}px`, "box-sizing": "content-box"})
    }
    return changes
  }

  private imageForMedia(media: Element, create: boolean) {
    const target = mediaSourceTarget(media, create)
    return target.matches("img") && target.namespaceURI === htmlNamespace
      ? target as HTMLImageElement
      : null
  }

  private selectedImage(create: boolean) {
    const media = this.selectedMedia()
    return media?.matches("picture, img") ? this.imageForMedia(media, create) : null
  }

  hasImageMap(element: Element) {
    const media = element.matches("figure") ? Array.from(element.children).find(child => child.matches("img, picture")) : element
    const image = media?.matches("img, picture") ? this.imageForMedia(media, false) : null
    return Boolean(image && imageMapFor(image))
  }

  private uniqueImageMapName() {
    const names = new Set(Array.from(document.querySelectorAll("map[name]"), map => map.getAttribute("name")))
    let name = "image-map"
    let suffix = 2
    while(names.has(name)) name = `image-map-${suffix++}`
    return name
  }

  private imageMapAreaState(map: HTMLMapElement): ImageMapAreaState[] {
    return imageMapAreas(map).flatMap(area => {
      const path = pathFromNode(map, area)
      return path ? [{path, attributes: stateAttributes(area)}] : []
    })
  }

  private selectedImageMapArea(path: number[], expected: Record<string, string>) {
    if(!Array.isArray(path) || path.some(index => !Number.isInteger(index) || index < 0)
      || !expected || typeof expected !== "object" || Array.isArray(expected)
      || Object.entries(expected).some(([name, value]) => !name || typeof value !== "string")) return null
    const image = this.selectedImage(false)
    const map = image ? imageMapFor(image) : null
    const area = map ? nodeAtPath(map, path) : null
    return area instanceof Element
      && imageMapForArea(area) === map
      && equalAttributes(area, expected)
      ? area as HTMLAreaElement
      : null
  }

  private commitImageMapArea(session: ImageMapDrawingSession, coords: string) {
    if(!this.isEnabled || this.editor.isEditingLocked || !session.image.isConnected || (!session.newMap && (!session.map.isConnected
      || imageMapFor(session.image) !== session.map))
      || session.newMap && (session.image.getAttribute("usemap") !== session.usemap || imageMapFor(session.image))
      || !isImageMapHotspotShape(session.shape)) return false
    if(session.newMap) {
      let anchor = mediaContainerForNode(session.image) ?? session.image
      if(anchor.parentElement?.matches("a")) anchor = anchor.parentElement
      if(!anchor.parentNode) return false
      session.map.setAttribute("name", this.uniqueImageMapName())
      anchor.after(session.map)
      session.image.setAttribute("usemap", `#${session.map.getAttribute("name")}`)
    }
    const area = document.createElement("area")
    area.setAttribute("shape", session.shape)
    area.setAttribute("coords", coords)
    area.setAttribute("alt", "")
    session.map.append(area)
    const media = mediaContainerForNode(session.image)
    if(media) {
      $.selectElement(media)
      this.editor.features.selection.processSelection()
    }
    this.finishImageMapChange()
    return true
  }

  private openAreaPopover(area: HTMLAreaElement) {
    const id = area.getAttribute("popovertarget") ?? area.getAttribute("interestfor")
    const content = id ? document.getElementById(id) : null
    if(!(content instanceof HTMLElement) || !content.hasAttribute("popover")) return false
    const image = this.selectedImage(false)
    const wasOpen = content.matches(":popover-open")
    if(!image || !this.popovers.open(area, image, true)) return false
    if(wasOpen) return true
    // Release image capture so normal native content editing applies inside the popover.
    this.editor.features.selection.selectElement(content)
    $.move(content, 0)
    this.editor.features.selection.processSelection()
    this.editor.postSelectionPath()
    return true
  }

  private finishImageMapChange() {
    this.refresh()
    this.editor.postSelectionPath()
  }

  private selectedTimedMedia() {
    const media = this.selectedMedia()
    return media?.matches("audio, video") ? media : null
  }

  private directResources(media: Element, resource: TimedMediaResourceType) {
    return Array.from(media.children).filter(child => isTimedResourceElement(child, resource))
  }

  private resourceState(media: Element, resource: TimedMediaResourceType): TimedMediaResourceState[] {
    return Array.from(media.childNodes).flatMap((node, index) => {
      if(!isTimedResourceElement(node, resource)) return []
      const attributes = stateAttributes(node)
      const source = this.sourceLabels.get(media)?.get(attributes.src ?? "")
      const state: TimedMediaResourceState = {index, attributes, ...(source ? {
        sourceLabel: source.label || (source.kind === "capture" ? "Capture" : source.kind === "recording" ? "Recording" : "Media file"),
        sourceKind: source.kind,
      } : {})}
      if(node instanceof HTMLTrackElement && attributes.src?.trim()) {
        try {
          const url = new URL(attributes.src, node.baseURI)
          if(/^https?:$/.test(url.protocol) && url.origin !== window.origin) state.crossOrigin = true
        }
        catch { /* The native load status covers malformed URLs. */ }
        if(node.readyState === HTMLTrackElement.ERROR) state.loadError = true
      }
      return [state]
    })
  }

  private timedMediaResource(resource: TimedMediaResourceType, index: number, expected: Record<string, string>) {
    if(!isTimedMediaResourceType(resource)
      || !Number.isInteger(index) || index < 0
      || !expected || typeof expected !== "object" || Array.isArray(expected)
      || Object.entries(expected).some(([name, value]) => !name || typeof value !== "string")) return null
    const media = this.selectedTimedMedia()
    return media ? this.resourceIn(media, resource, index, expected) : null
  }

  private resourceIn(media: Element, resource: TimedMediaResourceType, index: number, expected: Record<string, string>) {
    const target = media.childNodes.item(index)
    return target && isTimedResourceElement(target, resource) && equalAttributes(target, expected) ? target : null
  }

  private fallbackHTML(media: Element) {
    const ownerDocument = getInertDocument(media)
    const fragment = ownerDocument.createDocumentFragment()
    Array.from(media.childNodes).forEach(node => {
      if(!isTimedResourceElement(node)) fragment.append(cloneInert(node, true))
    })
    this.editor.clearEditingArtifacts(fragment)
    const container = ownerDocument.createElement("div")
    container.append(fragment)
    return container.innerHTML
  }

  private finishTimedMediaChange() {
    this.refresh()
    this.editor.postSelectionPath()
  }

  private clearImageHeight(element: Element, target: Element) {
    // Changing a reader's source does not authorize resetting authored sizing.
    if(this.editor.options.reader) return
    for(const image of new Set([element, target])) {
      if(!(image instanceof HTMLElement)) continue
      image.removeAttribute("height")
      for(const property of ["height", "max-height", "aspect-ratio"]) image.style.removeProperty(property)
      if(!image.style.length) image.removeAttribute("style")
    }
  }

  /** Decode away from the authored DOM so the source and its pixel coordinates
   * can change in one undo item, without grouping edits made during loading. */
  private changeImageMapSource(element: Element, target: Element, change: (media: Element, image: Element) => void) {
    if(this.editor.options.reader || !(target instanceof HTMLImageElement)) return false
    this.pendingImageSources.delete(target)
    const map = imageMapFor(target)
    const width = target.naturalWidth, height = target.naturalHeight
    if(!map || !width || !height || element.hasAttribute("is") || target.hasAttribute("is")
      || map.hasAttribute("is") || sourceEditingBlocked(map, this.editor.schema)) return false
    const image = target.cloneNode(false) as HTMLImageElement
    const media = element === target ? image : element.cloneNode(false) as Element
    if(media !== image) {
      for(const child of Array.from(element.children)) {
        if(child instanceof HTMLSourceElement) media.append(child.cloneNode(false))
        else if(child === target) media.append(image)
      }
    }
    change(media, image)
    if(this.sourceSnapshot(media) === this.sourceSnapshot(element)) return false
    image.loading = "eager"
    const snapshot = this.sourceSnapshot(element), currentSrc = target.currentSrc
    const pending = {}
    this.pendingImageSources.set(target, pending)
    const apply = (decoded: boolean) => {
      if(this.pendingImageSources.get(target) !== pending) return
      this.pendingImageSources.delete(target)
      if(!this.isEnabled || this.editor.isEditingLocked || !document.body.contains(element)
        || mediaSourceTarget(element, false) !== target || !this.canEdit(element)
        || this.sourceSnapshot(element) !== snapshot || target.currentSrc !== currentSrc
        || imageMapFor(target) !== map || !map.isConnected) return
      const end = this.editor.doc.beginUndoGroup()
      try {
        if(decoded && image.naturalWidth && image.naturalHeight) {
          if(!this.rescaleImageMap(target, map, image.naturalWidth / width, image.naturalHeight / height)) return
        }
        change(element, target)
        this.editor.postSelectionPath()
        this.refresh()
      }
      finally { end() }
    }
    void image.decode().then(() => apply(true), () => apply(false))
    return true
  }

  private rescaleImageMap(image: HTMLImageElement, map: HTMLMapElement, x: number, y: number) {
    if(x === 1 && y === 1 || !map.querySelector("area[coords]")) return true
    if(imagesForMap(map).length > 1) {
      // Copying a widget or active/foreign content requires its own contract.
      if(Array.from(map.querySelectorAll("*")).some(element => element.namespaceURI !== htmlNamespace
        || element.localName.includes("-") || element.hasAttribute("is") || element.matches("script, style"))) return false
      // Give the replacement its own map, retaining the other images' geometry.
      const copy = cloneWithoutEditorMarkers(map, true, {inert: true}) as HTMLMapElement
      copy.setAttribute("name", this.uniqueImageMapName())
      const ids = new Map<string, string>()
      for(const element of [copy, ...copy.querySelectorAll("[id]")]) if(element.id) {
        const id = `hotspot-${crypto.randomUUID()}`
        ids.set(element.id, id)
        element.id = id
      }
      for(const element of [copy, ...copy.querySelectorAll("*")]) {
        for(const name of ["href", "popovertarget", "interestfor", "for", "aria-labelledby", "aria-describedby"]) {
          const value = element.getAttribute(name)
          if(!value) continue
          const next = name === "href" ? value.startsWith("#") && ids.has(value.slice(1)) ? `#${ids.get(value.slice(1))}` : value
            : value.split(/\s+/).map(id => ids.get(id) ?? id).join(" ")
          if(next !== value) element.setAttribute(name, next)
        }
      }
      map.after(copy)
      image.setAttribute("usemap", `#${copy.getAttribute("name")}`)
      map = copy
    }
    for(const area of map.querySelectorAll("area[coords]")) {
      if(sourceEditingBlocked(area, this.editor.schema)) continue
      const shape = area.getAttribute("shape")?.toLowerCase() || "rect"
      const coords = (area.getAttribute("coords") ?? "").trim().split(/[\s,]+/).map(Number)
      if(coords.some(value => !Number.isFinite(value))
        || !(shape === "rect" && coords.length === 4 || shape === "circle" && coords.length === 3
          || shape === "poly" && coords.length >= 6 && coords.length % 2 === 0)) continue
      area.setAttribute("coords", coords.map((value, index) => Math.round(value *
        (shape === "circle" && index === 2 ? Math.min(x, y) : index % 2 === 0 ? x : y))).join(","))
    }
    return true
  }

  private mediaSearchRequest: {id: string, target: Element} | null = null

  /** Asks the application window to search for media for an empty media element. */
  private requestMediaSearch(target: Element) {
    const kind = mediaSearchKind(placeholderMediaType(target))
    if(!kind || !document.body.contains(target) || !isEmptyMedia(target) || !this.canEdit(target)) return
    const id = crypto.randomUUID()
    this.mediaSearchRequest = {id, target}
    this.editor.postHostMessage({type: mediaSearchRequestEvent, id, kind})
  }

  /** Keep placement and identity when the author changes tabs in the search
   * dialog. Only interchangeable HTML placeholders may change their type. */
  private replaceSearchPlaceholder(element: Element, kind: MediaSearchKind) {
    if(element.namespaceURI !== htmlNamespace || element.hasAttribute("is") || element.matches("picture > img")) return null
    const timed = element.matches("audio, video") && kind !== "image"
    if(!timed && Array.from(element.childNodes).some(child =>
      !(child.nodeType === Node.TEXT_NODE && !child.textContent?.trim())
      && !(element.matches("picture") && child instanceof HTMLImageElement && !child.hasAttribute("is")))) return null

    const type = kind === "image" ? "picture" : kind
    const replacement = document.createElement(type)
    const options = mediaAttributeOptions[placeholderMediaType(element)]
    const shared = timed ? mediaAttributeOptions[type] : []
    for(const attr of Array.from(element.attributes)) {
      if(isEditorOwnedAttribute(element, attr.name) || attr.name === "controls") continue
      if(!attr.name.startsWith("aria-") && options.some(option => option.name === attr.name)
        && !shared.some(option => option.name === attr.name)) continue
      const value = attr.name === "class" ? authoredClassValue(attr.value) : attr.value
      if(value || attr.name !== "class") replacement.setAttributeNS(attr.namespaceURI, attr.name, value)
    }
    if(timed) replacement.append(...element.childNodes)
    element.replaceWith(replacement)
    return replacement
  }

  /** Puts a search result into an empty media element: its source, a first alt text or poster, and the credit. */
  private applySearchResult(element: Element, result: MediaSearchResult) {
    const end = this.editor.doc.beginUndoGroup()
    try {
      if(mediaSearchKind(placeholderMediaType(element)) !== result.kind) {
        const replacement = this.replaceSearchPlaceholder(element, result.kind)
        if(!replacement) return false
        element = replacement
      }
      if(!this.setSource(element, result.url)) return false
      const target = mediaSourceTarget(element)
      if(element instanceof HTMLPictureElement && target instanceof HTMLImageElement) {
        // Shrink the empty full-column placeholder to the image's intrinsic
        // width, while allowing it to scale down with the reading column.
        if(!element.style.width && !element.style.inlineSize) element.style.width = "fit-content"
        if(!target.style.width && !target.style.inlineSize && !target.hasAttribute("width")) target.style.width = "100%"
        if(!target.style.display) target.style.display = "block"
      }
      if(result.kind === "image" && target.localName === "img" && !target.hasAttribute("alt")) target.setAttribute("alt", result.title)
      if(result.kind === "video" && result.thumbnail && element.localName === "video" && !element.hasAttribute("poster")) element.setAttribute("poster", result.thumbnail)
      this.editor.features.attribution.credit(element, mediaSearchAttribution(result))
      return true
    }
    finally { end() }
  }

  private setSource(element: Element, source: string, replace = false, attribute?: "poster") {
    if(!element.isConnected || !document.body.contains(element) || !(element.matches(mediaSelector) || isGraphicImage(element))
      || (attribute && !element.matches("video")) || (!replace && !isEmptyMedia(element)) || !this.canEditSource(element, source, attribute)) return false
    const direct = !attribute && !isGraphicImage(element) ? platformMediaURL(source) : null
    const embed = !attribute && !direct && !isGraphicImage(element) ? platformEmbedURL(source) : null
    const populatedIframe = element.matches("iframe") && Boolean(element.hasAttribute("src") || element.hasAttribute("srcdoc"))
    let fullscreenVideoEmbed = false
    if(embed) {
      const input = new URL(source)
      const host = input.hostname.toLowerCase().replace(/^www\./, "")
      fullscreenVideoEmbed = host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be"
        || host === "youtube-nocookie.com" || host === "vimeo.com" || host === "player.vimeo.com"
        || host === "instagram.com" && /^\/(?:reel|tv)\/[\w-]+\/?$/.test(input.pathname)
        || host === "tiktok.com" && /^\/@[^/]+\/video\/\d+\/?$/.test(input.pathname)
    }
    if(embed || direct) {
      const type = direct?.type ?? "iframe"
      if(!(element.localName === type || type === "picture" && element.matches("img"))) {
        if(this.editor.options.reader) return false
        // An iframe serializes its children as raw text. Do not move authored
        // fallback nodes into it, where a save/reopen would change their DOM.
        const children = Array.from(element.childNodes)
        const disposableImage = element.matches("picture") && children.length === 1
          && children[0] instanceof HTMLImageElement
          && Array.from(children[0].attributes).every(attr => attr.name === "src" || attr.name === "class" && !authoredClassValue(attr.value))
        if(children.length && !disposableImage) return false
        const replacement = element.ownerDocument.createElement(type)
        for(const attr of Array.from(element.attributes)) {
          if(["src", "srcset", "data", "srcdoc"].includes(attr.name)) continue
          const value = attr.name === "class" ? authoredClassValue(attr.value) : attr.value
          if(value || attr.name !== "class") replacement.setAttributeNS(attr.namespaceURI, attr.name, value)
        }
        element.replaceWith(replacement)
        element = replacement
      }
      source = direct?.url ?? embed!
    }
    if(fullscreenVideoEmbed && !populatedIframe && element.matches("iframe")) element.setAttribute("allowfullscreen", "")
    const target = mediaSourceTarget(element)
    const change = (element: Element, target: Element) => {
      if(!attribute && element.matches("picture, img") && target.getAttribute("src") !== source) this.clearImageHeight(element, target)
      if(replace && !attribute && !this.editor.options.reader) {
        target.removeAttribute("srcset")
        if(element.matches("iframe")) element.removeAttribute("srcdoc")
        if(element.matches("picture")) {
          for(const child of Array.from(element.children)) {
            if(child.localName === "source") child.removeAttribute("srcset")
          }
        }
      }
      target.setAttribute(attribute ?? mediaSourceAttribute(target), source)
    }
    if(!attribute && this.changeImageMapSource(element, target, change)) return true
    if(isGraphicImage(element)) this.editor.doc.stopCapturing()
    if(element.matches("iframe")) applyIframeSandboxPolicy(element, [this.editor.options.bridgeOrigin ?? ""], source)
    change(element, target)
    if(!attribute && element.matches("audio, video")) element.setAttribute("controls", "")
    if(!isGraphicImage(element)) {
      this.editor.features.selection.captureElement(element)
    }
    this.editor.postSelectionPath()
    this.refresh()
    if(isGraphicImage(element)) this.editor.doc.stopCapturing()
    return true
  }

  private openCapture(target: Element, mode: MediaCaptureMode, replace = false, attribute?: "poster",
    resource?: {index: number, expected: Record<string, string>}) {
    const sourceTarget = mediaSourceTarget(target, false)
    const snapshot = this.sourceSnapshot(target)
    const valid = () => this.isEnabled && document.body.contains(target)
      && this.canEditSource(target, null, attribute)
      && (!attribute || target.matches("video"))
      && mediaCaptureOptions(attribute === "poster" ? "picture" : placeholderMediaType(target)).some(option => option.mode === mode)
      && (resource ? Boolean(this.resourceIn(target, "source", resource.index, resource.expected))
        : (replace || isEmptyMedia(target)) && this.sourceSnapshot(target) === snapshot && mediaSourceTarget(target, false) === sourceTarget)
    if(!valid()) return false
    this.mediaCapture?.controller.close()
    const controller = new MediaCapture(mode, blob => {
      if(!valid()) return false
      const source = this.editor.createMediaURL(blob)
      this.rememberSource(target, source, "", mode.endsWith("image") ? "capture" : "recording")
      if(resource) {
        const row = this.resourceIn(target, "source", resource.index, resource.expected)
        if(!row) return false
        row.setAttribute("src", source)
        this.finishTimedMediaChange()
        return true
      }
      return this.setSource(target, source, replace, attribute)
    }, () => {
      if(this.mediaCapture?.controller !== controller) return
      this.mediaCapture = null
      if(valid() && !isGraphicImage(target)) {
        $.selectElement(target)
        this.editor.features.selection.processSelection()
        this.editor.postSelectionPath()
      }
      this.scheduleRefresh()
    })
    this.mediaCapture = {controller, valid}
    this.editor.addAppendix(controller.element)
    this.mediaPlaceholder?.hide()
    controller.show()
    return true
  }

  private setEmptyMarker(element: Element, empty: boolean) {
    if(empty) setPresentationState(element, "media-empty")
    else clearPresentationState(element, "media-empty")
  }

  // Scroll and camera movement do not change media membership or image-map
  // relationships. Reposition the current controls once per rendered frame.
  private scheduleViewportRefresh = () => {
    if(this.viewportFrame !== null || !this.isEnabled) return
    this.viewportFrame = requestAnimationFrame(() => {
      this.viewportFrame = null
      if(!this.isEnabled) return
      if(!CSS.supports("position-anchor", "--ww-media")) {
        const boxes = Array.from(this.interactionShields, ([target, shield]) => ({target, shield,
          rect: target.isConnected ? target.getBoundingClientRect() : null}))
        for(const {target, shield, rect} of boxes) {
          if(rect) shield.setTarget(target, rect)
          else { shield.remove(); this.scheduleRefresh() }
        }
      }
      for(const [image, placeholder] of this.graphicImagePlaceholders) {
        if(image.isConnected) this.positionGraphicImagePlaceholder(image, placeholder)
      }
      const target = this.mediaPlaceholder?.target
      if(target?.isConnected) this.mediaPlaceholder!.showFor(target)
      this.imageMapOverlayController?.refreshPosition()
      this.popoverController?.refresh()
    })
  }

  private scheduleRefresh = () => {
    if(this.refreshQueued) return
    this.refreshQueued = true
    queueMicrotask(() => {
      this.refreshQueued = false
      if(this.isEnabled) this.refresh()
    })
  }

  flushCanvasTransformRefresh() {
    if(this.refreshAfterTransform) this.scheduleRefresh()
  }

  refreshPlaceholder() {
    if(!this.isEnabled) return null
    if(this.editor.features.selection.isInDragSelection) {
      this.mediaPlaceholder?.hide()
      this.syncGraphicImagePlaceholders()
      return null
    }
    // A control pointerdown can clear the authored Selection before focusin.
    // Keep the affordance bound to its existing media for the full interaction
    // without restoring the Selection, which would steal focus from the input.
    const retained = this.mediaPlaceholder?.isInteracting ? this.mediaPlaceholder.target : null
    const shape = this.editor.features.graphic.selectedShapes.length === 1
      ? graphicShapeGeometry(this.editor.features.graphic.selectedShape) : null
    const target = (shape && isGraphicImage(shape) ? shape : this.selectedMedia())
      ?? (!document.getSelection()?.rangeCount ? retained : null)
    const selected = target && this.canEdit(target) ? target : null
    if(!this.mediaCapture && selected?.isConnected && isEmptyMedia(selected) && this.canEditSource(selected)) {
      const changed = this.placeholder.target !== selected
      const rotatedCompact = this.placeholder.showFor(selected)
      if(changed && !rotatedCompact && (selected === shape || this.editor.features.selection.captureSelectedElement === selected)) {
        if(this.pointerDown && this.placeholder.element.hasAttribute("data-compact")) this.pendingUrlFocus = selected
        else this.placeholder.focusUrl()
      }
    }
    else this.mediaPlaceholder?.hide()
    this.syncGraphicImagePlaceholders()

    return selected
  }

  private refresh() {
    this.websiteSandbox?.refresh()
    this.refreshAfterTransform = false
    if(this.mediaCapture && !this.mediaCapture.valid()) this.mediaCapture.controller.close()
    batchPresentationStates(document, () => {
      document.querySelectorAll(`${mediaSelector}, svg image`).forEach(element => {
        if(!this.canEdit(element)) {
          if(hasPresentationState(element, "media-empty")) this.setEmptyMarker(element, false)
          return
        }
        if(element.matches("audio, video") && !element.hasAttribute("controls")) element.setAttribute("controls", "")
        const empty = isEmptyMedia(element) && !(element.matches("img") && element.closest("picture"))
        if(hasPresentationState(element, "media-empty") !== empty) this.setEmptyMarker(element, empty)
      })
    })
    const selected = this.refreshPlaceholder()

    const popups = new Set<Element>()
    const placeholders = new Set<Element>()
    document.querySelectorAll("map area[popovertarget], map area[interestfor]").forEach(area => {
      if(!this.canEdit(area)) return
      const id = area.getAttribute("popovertarget") ?? area.getAttribute("interestfor")
      const content = id ? document.getElementById(id) : null
      if(content && imageMapPopupImage(content)) popups.add(content)
      const paragraph = content?.firstElementChild
      if(content?.hasAttribute("popover") && this.canEdit(content) && content.children.length === 1
        && paragraph?.matches("p") && !paragraph.textContent
        && (paragraph.children.length === 0 || paragraph.children.length === 1 && paragraph.firstElementChild?.matches("br"))) placeholders.add(paragraph)
    })
    batchPresentationStates(document, () => {
      presentationStateElements(document, "hotspot-popup").forEach(element => {
        if(!popups.has(element)) clearPresentationState(element, "hotspot-popup")
      })
      popups.forEach(element => {
        if(!hasPresentationState(element, "hotspot-popup")) setPresentationState(element, "hotspot-popup")
      })
      presentationStateElements(document, "hotspot-placeholder").forEach(element => {
        if(!placeholders.has(element)) clearPresentationState(element, "hotspot-placeholder")
      })
      placeholders.forEach(element => {
        if(!hasPresentationState(element, "hotspot-placeholder")) setPresentationState(element, "hotspot-placeholder")
      })
    })

    const anchor = $.selectedElement ?? ($.anchor instanceof Element ? $.anchor : $.anchor?.parentElement)
    const selectedPopup = anchor?.closest("[popover]")
    const popupMedia = selectedPopup && imageMapPopupImage(selectedPopup)
    const popupImage = popupMedia ? this.imageForMedia(popupMedia, false) : null
    const popupMap = popupImage && imageMapFor(popupImage)
    const popupArea = popupMap && Array.from(popupMap.querySelectorAll("area")).find(area =>
      (area.getAttribute("popovertarget") ?? area.getAttribute("interestfor")) === selectedPopup?.id
      && this.canEdit(area))
    const popupChanged = selectedPopup !== this.selectedPopup?.deref()
    this.selectedPopup = selectedPopup ? new WeakRef(selectedPopup) : null
    if(popupChanged && popupArea && popupImage && this.canEdit(selectedPopup!) && !selectedPopup!.matches(":popover-open")) this.popovers.open(popupArea, popupImage)
    this.popoverController?.refresh()
    const selectedImage = selected?.matches("picture, img") ? this.imageForMedia(selected, false) : null
    const previous = this.imageMapOverlayController?.image
    const image = selectedImage ?? (previous && this.popoverController?.hasOpenFor(previous) ? previous : null)
    const map = image ? imageMapFor(image) : null
    const pendingDrawing = this.imageMapOverlayController?.isDrawing && image === this.imageMapOverlayController.image && !map
    if(image?.isConnected && map?.isConnected
      && (!this.editor.options.reader || this.canEdit(image) && this.canEdit(map))) this.imageMapOverlay.showFor(image, map,
      Boolean(this.editor.features.selection.captureSelectedElement) || Boolean(this.popoverController?.hasOpenFor(image)))
    else if(!pendingDrawing) this.imageMapOverlayController?.hide()
    this.syncInteractionShields()
  }
}
