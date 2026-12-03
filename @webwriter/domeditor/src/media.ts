import {clearPresentationState, hasPresentationState, presentationElementSelector, setPresentationState} from "./presentation-state.js"
import {closestElement, containsElement, descendantElements, elementById, type ReadableElement} from "./dom-readers"
export const mediaTypes = ["picture", "img", "audio", "video", "iframe", "embed", "object"] as const

export type MediaType = typeof mediaTypes[number]

/** Types handled by native image and timed-media elements. */
export function isWebMediaType(type: string) {
  if(/^image\/(?:apng|avif|bmp|gif|jpeg|png|svg\+xml|vnd\.microsoft\.icon|webp|x-icon)$/i.test(type)) return true
  const kind = type.split("/")[0]
  return (kind === "audio" || kind === "video") && !!document.createElement(kind).canPlayType(type)
}

/** Percentage insets editable by both crop fields and transform handles. */
export function mediaCropInsets(value: string): number[] | null {
  if(!value || value.trim() === "none") return [0, 0, 0, 0]
  const match = value.trim().match(/^inset\(\s*([^()]+?)\s*\)$/)
  const parts = match?.[1].split(/\s+/)
  if(!parts || parts.length > 4 || !parts.every(part => /^(?:\d+(?:\.\d+)?|\.\d+)%$/.test(part) || part === "0")) return null
  const values = parts.map(part => parseFloat(part))
  const edges = [values[0], values[1] ?? values[0], values[2] ?? values[0], values[3] ?? values[1] ?? values[0]]
  return edges.every(value => value >= 0 && value < 100) && edges[0] + edges[2] < 100 && edges[1] + edges[3] < 100 ? edges : null
}

export const mediaCaptureModes = {
  "screen-image": {media: "picture", label: "Capture screenshot"},
  "camera-image": {media: "picture", label: "Take photo"},
  "screen-audio": {media: "audio", label: "Record screen audio"},
  "microphone-audio": {media: "audio", label: "Record microphone"},
  "screen-video": {media: "video", label: "Record screen"},
  "camera-video": {media: "video", label: "Record camera"},
} as const

export type MediaCaptureMode = keyof typeof mediaCaptureModes

export const isMediaCaptureMode = (value: unknown): value is MediaCaptureMode => (
  typeof value === "string" && Object.hasOwn(mediaCaptureModes, value)
)

export const mediaCaptureOptions = (media: MediaType) => (
  (Object.keys(mediaCaptureModes) as MediaCaptureMode[])
    .filter(mode => mediaCaptureModes[mode].media === (media === "img" ? "picture" : media))
    .map(mode => ({mode, label: mode.startsWith("screen-") ? "Capture screen" : "Record"}))
)

export const websiteTypes = ["iframe", "embed", "object"] as const

export type WebsiteType = typeof websiteTypes[number]

/** Website URL entry must agree with the document frame's HTTPS policy. */
export function websiteSourceError(value: string) {
  if(!value) return ""
  try {
    const url = new URL(value)
    if(url.protocol === "https:" && !url.username && !url.password) return ""
  }
  catch {}
  return "Enter a valid https:// website URL."
}

export const mediaElementSelector = mediaTypes.join(", ")

export const timedMediaResourceTypes = ["source", "track"] as const

export type TimedMediaResourceType = typeof timedMediaResourceTypes[number]

export type TimedMediaFileTarget = {
  type?: TimedMediaResourceType
  index: number
  expected: Record<string, string>
}

export const webVttFileAccept = ".vtt,text/vtt"

export type TimedMediaResourceState = {
  /** Current direct child-node offset. Commands fail safely if it is stale. */
  index: number
  attributes: Record<string, string>
  sourceLabel?: string
  sourceKind?: "file" | "capture" | "recording"
  crossOrigin?: true
  loadError?: true
}

export const imageMapHotspotShapes = ["rect", "circle", "poly"] as const

export type ImageMapHotspotShape = typeof imageMapHotspotShapes[number]

export type ImageMapAreaState = {
  /** Current child-node path from MAP. Commands fail safely if it is stale. */
  path: number[]
  attributes: Record<string, string>
}

export type ImageMapSelectionState = {
  name: string
  /** True when another authored image also refers to this map. */
  shared: boolean
  areas: ImageMapAreaState[]
}

export type MediaSelectionState = {
  type: MediaType
  attributes: Record<string, string>
  /** Whether the selected image has a source, including picture source candidates. */
  hasSource?: boolean
  sourceSize?: number
  sourceLabel?: string
  sourceKind?: "file" | "capture" | "recording"
  cover?: {label?: string, kind?: "file" | "capture" | "recording", size?: number}
  /** Local browser playback status; never part of the authored document. */
  videoPlaybackWarning?: "unsupported" | "no-video"
  /** Direct child resources, present only for AUDIO and VIDEO. */
  sources?: TimedMediaResourceState[]
  tracks?: TimedMediaResourceState[]
  /** Authored non-resource children, serialized without editing artifacts. */
  fallbackHTML?: string
  /** Present for images; null means the image has no associated authored map. */
  imageMap?: ImageMapSelectionState | null
}

export type MediaAttributeOption = {
  name: string
  label: string
  kind?: "text" | "url" | "number" | "boolean" | "select"
  placeholder?: string
  translatePlaceholder?: true
  options?: Array<{label: string, value: string}>
}

export const timedMediaResourceAttributeOptions: Record<TimedMediaResourceType, MediaAttributeOption[]> = {
  source: [
    {name: "src", label: "Source URL", kind: "url", placeholder: "https://…"},
    {name: "type", label: "MIME type", placeholder: "video/mp4"},
    {name: "media", label: "Media query", placeholder: "(min-width: 800px)"},
  ],
  track: [
    {name: "kind", label: "Kind", kind: "select", options: [
      {label: "Subtitles", value: "subtitles"},
      {label: "Captions", value: "captions"},
      {label: "Descriptions", value: "descriptions"},
      {label: "Chapters", value: "chapters"},
      {label: "Metadata", value: "metadata"},
    ]},
    {name: "srclang", label: "Language", placeholder: "en"},
    {name: "label", label: "Label", placeholder: "English", translatePlaceholder: true},
    {name: "src", label: "Track URL", kind: "url", placeholder: "./captions.vtt"},
    {name: "default", label: "Default", kind: "boolean"},
  ],
}

export const imageMapAreaAttributeOptions: MediaAttributeOption[] = [
  {name: "shape", label: "Shape", kind: "select", options: [
    {label: "Rectangle", value: "rect"},
    {label: "Circle", value: "circle"},
    {label: "Polygon", value: "poly"},
    {label: "Whole image", value: "default"},
  ]},
  {name: "coords", label: "Coordinates", placeholder: "0,0,100,100"},
  {name: "href", label: "Link URL", kind: "url", placeholder: "https://…"},
]

const imageAttributes: MediaAttributeOption[] = [
  {name: "src", label: "Source URL", kind: "url", placeholder: "https://…"},
  {name: "alt", label: "Alternative text", placeholder: "Describe the image", translatePlaceholder: true},
  {name: "width", label: "Width", kind: "number", placeholder: "Auto", translatePlaceholder: true},
  {name: "height", label: "Height", kind: "number", placeholder: "Auto", translatePlaceholder: true},
  {name: "loading", label: "Loading", kind: "select", options: [
    {label: "Browser default", value: ""},
    {label: "Lazy", value: "lazy"},
    {label: "Eager", value: "eager"},
  ]},
  {name: "decoding", label: "Decoding", kind: "select", options: [
    {label: "Browser default", value: ""},
    {label: "Auto", value: "auto"},
    {label: "Async", value: "async"},
    {label: "Sync", value: "sync"},
  ]},
  {name: "crossorigin", label: "Cross-origin", kind: "select", options: [
    {label: "Not set", value: ""},
    {label: "Anonymous", value: "anonymous"},
    {label: "Use credentials", value: "use-credentials"},
  ]},
  {name: "referrerpolicy", label: "Referrer policy", placeholder: "Browser default", translatePlaceholder: true},
  {name: "sizes", label: "Sizes", placeholder: "(max-width: 600px) 100vw"},
  {name: "srcset", label: "Source set", placeholder: "image-2x.png 2x"},
]

export const timedMediaCrossOriginOption: MediaAttributeOption = {
  name: "crossorigin", label: "Cross-origin access", kind: "select", options: [
    {label: "Not set", value: ""},
    {label: "Anonymous", value: "anonymous"},
    {label: "Use credentials", value: "use-credentials"},
  ],
}

const timedMediaAttributes: MediaAttributeOption[] = [
  {name: "src", label: "Source URL", kind: "url", placeholder: "https://…"},
  {name: "autoplay", label: "Autoplay", kind: "boolean"},
  {name: "loop", label: "Loop", kind: "boolean"},
  {name: "muted", label: "Muted", kind: "boolean"},
  {name: "preload", label: "Preload", kind: "select", options: [
    {label: "Browser default", value: ""},
    {label: "None", value: "none"},
    {label: "Metadata", value: "metadata"},
    {label: "Auto", value: "auto"},
  ]},
  timedMediaCrossOriginOption,
]

export const mediaAttributeOptions: Record<MediaType, MediaAttributeOption[]> = {
  picture: imageAttributes,
  img: imageAttributes,
  audio: [...timedMediaAttributes, {name: "aria-label", label: "Alternative text", placeholder: "Describe the audio", translatePlaceholder: true}],
  video: [
    ...timedMediaAttributes,
    {name: "aria-label", label: "Alternative text", placeholder: "Describe the video", translatePlaceholder: true},
    {name: "poster", label: "Cover image", kind: "url", placeholder: "https://…"},
    {name: "width", label: "Width", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "height", label: "Height", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "playsinline", label: "Play inline", kind: "boolean"},
  ],
  iframe: [
    {name: "aria-label", label: "Alternative text", placeholder: "Describe the website", translatePlaceholder: true},
    {name: "src", label: "Source URL", kind: "url", placeholder: "https://…"},
    {name: "name", label: "Name", placeholder: "Embedded website", translatePlaceholder: true},
    {name: "width", label: "Width", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "height", label: "Height", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "loading", label: "Loading", kind: "select", options: [
      {label: "Browser default", value: ""},
      {label: "Lazy", value: "lazy"},
      {label: "Eager", value: "eager"},
    ]},
    {name: "sandbox", label: "Sandbox", placeholder: "allow-scripts allow-forms"},
    {name: "allow", label: "Permissions", placeholder: "fullscreen; clipboard-write"},
    {name: "referrerpolicy", label: "Referrer policy", placeholder: "Browser default", translatePlaceholder: true},
    {name: "allowfullscreen", label: "Allow fullscreen", kind: "boolean"},
  ],
  embed: [
    {name: "aria-label", label: "Alternative text", placeholder: "Describe the website", translatePlaceholder: true},
    {name: "allowfullscreen", label: "Allow fullscreen", kind: "boolean"},
    {name: "src", label: "Source URL", kind: "url", placeholder: "https://…"},
    {name: "type", label: "MIME type", placeholder: "text/html"},
    {name: "width", label: "Width", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "height", label: "Height", kind: "number", placeholder: "Auto", translatePlaceholder: true},
  ],
  object: [
    {name: "aria-label", label: "Alternative text", placeholder: "Describe the website", translatePlaceholder: true},
    {name: "allowfullscreen", label: "Allow fullscreen", kind: "boolean"},
    {name: "data", label: "Data URL", kind: "url", placeholder: "https://…"},
    {name: "type", label: "MIME type", placeholder: "text/html"},
    {name: "name", label: "Name", placeholder: "Embedded website", translatePlaceholder: true},
    {name: "form", label: "Form ID", placeholder: "form-id"},
    {name: "width", label: "Width", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "height", label: "Height", kind: "number", placeholder: "Auto", translatePlaceholder: true},
    {name: "usemap", label: "Image map", placeholder: "#map-name"},
  ],
}

export function isMediaType(value: unknown): value is MediaType {
  return typeof value === "string" && (mediaTypes as readonly string[]).includes(value)
}

export function isWebsiteType(value: unknown): value is WebsiteType {
  return typeof value === "string" && (websiteTypes as readonly string[]).includes(value)
}

export function isTimedMediaResourceType(value: unknown): value is TimedMediaResourceType {
  return typeof value === "string" && (timedMediaResourceTypes as readonly string[]).includes(value)
}

export function isImageMapHotspotShape(value: unknown): value is ImageMapHotspotShape {
  return typeof value === "string" && (imageMapHotspotShapes as readonly string[]).includes(value)
}

export function mediaContainerForNode(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement
  const media = element?.closest(mediaElementSelector) ?? null
  return media?.matches("img") && media.parentElement?.matches("picture")
    ? media.parentElement
    : media
}

export function mediaDefaultHTML(type: MediaType) {
  switch(type) {
    case "picture": return "<picture><img></picture>"
    case "img": return "<img>"
    case "audio": return "<audio controls></audio>"
    case "video": return "<video controls></video>"
    case "iframe": return "<iframe></iframe>"
    case "embed": return "<embed>"
    case "object": return "<object></object>"
  }
}

export function mediaSourceAttribute(elementOrType: Element | MediaType) {
  const type = typeof elementOrType === "string" ? elementOrType : elementOrType.localName
  return type === "object" ? "data" : type === "image" && typeof elementOrType !== "string"
    && elementOrType.namespaceURI === "http://www.w3.org/2000/svg" ? "href" : "src"
}

export function mediaSourceTarget(element: Element, create = true) {
  if(element.matches("picture")) {
    let image = element.querySelector(":scope > img")
    if(!image && create) {
      image = document.createElement("img")
      element.append(image)
    }
    return image ?? element
  }
  return element
}

export function isEmptyMedia(element: Element) {
  if(element.namespaceURI === "http://www.w3.org/2000/svg" && element.localName === "image") {
    return !element.getAttribute("href")?.trim() && !element.getAttributeNS("http://www.w3.org/1999/xlink", "href")?.trim()
  }
  if(element.matches("picture")) {
    return !Array.from(element.querySelectorAll("img, source")).some(child => child.localName === "img"
      ? Boolean(child.getAttribute("src")?.trim() || child.getAttribute("srcset")?.trim())
      : Boolean(child.getAttribute("srcset")?.trim()))
  }
  if(element.matches("audio, video")) {
    return !element.getAttribute("src")?.trim()
      && !Array.from(element.querySelectorAll(":scope > source[src]")).some(source => source.getAttribute("src")?.trim())
  }
  if(element.matches("iframe") && element.getAttribute("srcdoc")?.trim()) return false
  return !element.getAttribute(mediaSourceAttribute(element))?.trim() && !element.getAttribute("srcset")?.trim()
}

/** Native SVG geometry shared by editor handles and reading-mode links. */
export function imageMapHotspotShape(area: HTMLAreaElement, width: number, height: number,
  coords = (area.getAttribute("coords") ?? "").split(",").map(value => Number(value.trim()))) {
  const shape = area.getAttribute("shape")?.toLowerCase() || "rect"
  if(coords.some(value => !Number.isFinite(value))) return null
  let element: SVGElement | null = null
  if(shape === "rect" && coords.length === 4) {
    element = area.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect")
    element.setAttribute("x", String(Math.min(coords[0], coords[2])))
    element.setAttribute("y", String(Math.min(coords[1], coords[3])))
    element.setAttribute("width", String(Math.abs(coords[2] - coords[0])))
    element.setAttribute("height", String(Math.abs(coords[3] - coords[1])))
  }
  else if(shape === "circle" && coords.length === 3) {
    element = area.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "circle")
    element.setAttribute("cx", String(coords[0]))
    element.setAttribute("cy", String(coords[1]))
    element.setAttribute("r", String(Math.max(0, coords[2])))
  }
  else if(shape === "poly" && coords.length >= 6 && coords.length % 2 === 0) {
    element = area.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "polygon")
    element.setAttribute("points", Array.from({length: coords.length / 2}, (_, index) => (
      `${coords[index * 2]},${coords[index * 2 + 1]}`
    )).join(" "))
  }
  else if(shape === "default") {
    element = area.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "rect")
    element.setAttribute("x", "0")
    element.setAttribute("y", "0")
    element.setAttribute("width", String(width))
    element.setAttribute("height", String(height))
  }
  for(const name of ["ww-hotspot-transparent", "ww-hotspot-no-border", "ww-hotspot-no-background"]) {
    if(area.classList.contains(name)) element?.classList.add(name)
  }
  return element
}

/** Positions follow both image axes, while circle radii follow the smaller scale. */
export const imageMapPopupAttributes = ["popovertarget", "interestfor"] as const
type ImageMapPopupAttribute = typeof imageMapPopupAttributes[number]

/** Image-map authoring and reader controls both stop at widget boundaries. */
export function isNativeImageMapElement(element: ReadableElement) {
  for(let current: ReadableElement | null = element; current; current = current.parentElement) {
    if(current.namespaceURI !== "http://www.w3.org/1999/xhtml" || current.hasAttribute("is") || current.localName.includes("-")) return false
  }
  return true
}

export function imageMapFor(image: HTMLImageElement): HTMLMapElement | null
export function imageMapFor(image: ReadableElement): ReadableElement | null
export function imageMapFor(image: ReadableElement): ReadableElement | null {
  const reference = image.getAttribute("usemap")?.trim()
  if(image.localName !== "img" || !reference?.startsWith("#") || reference.length < 2 || !isNativeImageMapElement(image)) return null
  const root = image.ownerDocument.documentElement as ReadableElement & Partial<Pick<Element, "querySelectorAll">>
  const maps = root.querySelectorAll ? Array.from(root.querySelectorAll("map[name]")) : [...descendantElements(root)]
  const map = maps.find(map => map.localName === "map" && map.namespaceURI === "http://www.w3.org/1999/xhtml"
    && map.getAttribute("name") === reference.slice(1))
  return map && isNativeImageMapElement(map) ? map : null
}

export function imageMapForArea<T extends ReadableElement>(area: T) {
  if(area.localName !== "area" || !isNativeImageMapElement(area)) return null
  return closestElement(area, node => node.localName === "map", "map")
}

export function imageMapAreas(map: HTMLMapElement): HTMLAreaElement[]
export function imageMapAreas(map: ReadableElement): ReadableElement[]
export function imageMapAreas(map: ReadableElement): ReadableElement[] {
  return [...descendantElements(map)].filter(area => imageMapForArea(area) === map)
}

export function imagesForMap(map: HTMLMapElement) {
  const name = map.getAttribute("name")
  if(!name) return []
  return Array.from(map.ownerDocument.querySelectorAll<HTMLImageElement>("img[usemap]"))
    .filter(image => image.getAttribute("usemap")?.trim() === `#${name}` && imageMapFor(image) === map)
}

export function imageMapPopupTarget<T extends ReadableElement>(element: T, area: ReadableElement, attribute: ImageMapPopupAttribute) {
  const id = area.getAttribute(attribute)
  const target = id ? elementById(element, id) : null
  return target?.hasAttribute("popover") && isNativeImageMapElement(target) && !containsElement(target, element) ? target : null
}

export function imageMapScale(width: number, height: number, coordinateWidth: number, coordinateHeight: number) {
  const x = width / coordinateWidth, y = height / coordinateHeight
  return {x, y, circle: Math.min(x, y)}
}

/** Hotspot bounds in client coordinates, shared by popovers and appendix controls. */
export function imageMapHotspotBounds(area: HTMLAreaElement, image: HTMLImageElement, scaleFor = imageMapScale) {
  const rect = image.getBoundingClientRect()
  const width = image.naturalWidth || Number(image.getAttribute("width")) || rect.width
  const height = image.naturalHeight || Number(image.getAttribute("height")) || rect.height
  if(!width || !height || !rect.width || !rect.height) return null
  const coords = (area.getAttribute("coords") ?? "").split(",").map(value => Number(value.trim()))
  if(coords.some(value => !Number.isFinite(value))) return null
  const shape = area.getAttribute("shape")?.toLowerCase() || "rect"
  let xs: number[], ys: number[]
  const scale = scaleFor(rect.width, rect.height, width, height)
  if(shape === "circle" && coords.length === 3) {
    const radius = Math.max(0, coords[2]) * scale.circle
    const x = rect.left + coords[0] * scale.x, y = rect.top + coords[1] * scale.y
    return {left: x - radius, right: x + radius, top: y - radius, bottom: y + radius, width: 2 * radius, height: 2 * radius}
  }
  else if(shape === "rect" && coords.length === 4 || shape === "poly" && coords.length >= 6 && coords.length % 2 === 0) {
    xs = coords.filter((_, index) => index % 2 === 0)
    ys = coords.filter((_, index) => index % 2 === 1)
  }
  else if(shape === "default") { xs = [0, width]; ys = [0, height] }
  else return null
  const left = rect.left + Math.min(...xs) * scale.x
  const right = rect.left + Math.max(...xs) * scale.x
  const top = rect.top + Math.min(...ys) * scale.y
  const bottom = rect.top + Math.max(...ys) * scale.y
  return {left, right, top, bottom, width: right - left, height: bottom - top}
}

/** Shared appearance for hotspot popovers; legacy theme selectors remain for older exports. */
export const imageMapPopoverAppearance = {
  popup: "anchor-name:--ww-popup-bubble;box-sizing:border-box;inline-size:max-content;max-inline-size:calc(100vw - 1rem);max-block-size:calc(100% - 0.5rem);padding:0.75rem 1rem;border:1px solid #94a3b8;border-radius:0.6rem;background:white;color:#1f2937;box-shadow:0 0.2rem 0.75rem rgb(0 0 0 / 15%);overflow:auto;overflow-wrap:anywhere;",
  open: "display:flex;flex-direction:column;align-items:flex-start;",
  arrow: "content:'';position:fixed;position-anchor:--ww-popup-bubble;width:0.7rem;height:0.7rem;background:inherit;border-top:inherit;border-left:inherit;transform:rotate(45deg);",
}

/** Positioning is presentation state in an adopted sheet, never authored inline styles. */
export function createImageMapPopoverController(doc: Document, boundsFor = imageMapHotspotBounds, appearance = imageMapPopoverAppearance,
  presentation = {elementSelector: presentationElementSelector, has: hasPresentationState, set: setPresentationState, clear: clearPresentationState}) {
  const view = doc.defaultView!
  let sheet: CSSStyleSheet | null = null
  let observer: ResizeObserver | null = null
  const opened = new Map<HTMLElement, {area: HTMLAreaElement, image: HTMLImageElement, rule: string}>()
  const styled = new Set<HTMLElement>()
  const clearStyle = (target: HTMLElement) => {
    if(styled.delete(target)) {
      presentation.clear(target, "hotspot-popup")
    }
  }
  const apply = () => {
    if(!sheet) {
      sheet = new view.CSSStyleSheet()
      doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]
    }
    sheet.replaceSync(Array.from(opened.values(), entry => entry.rule).join("\n"))
  }
  const isOpen = (target: HTMLElement) => {
    try { return target.matches(":popover-open") } catch { return false }
  }
  const position = (target: HTMLElement, area: HTMLAreaElement, image: HTMLImageElement) => {
    const bounds = boundsFor(area, image)
    if(!bounds || !target.isConnected || !area.isConnected || !image.isConnected) return false
    const viewport = view.visualViewport
    const vx = viewport?.offsetLeft ?? 0, vy = viewport?.offsetTop ?? 0
    const vw = viewport?.width ?? view.innerWidth, vh = viewport?.height ?? view.innerHeight
    const padding = 8, gap = 8
    const rootStyle = view.getComputedStyle(doc.documentElement)
    const selector = `:where(${presentation.elementSelector(target, true) ?? ":not(*)"}):nth-child(n)[popover]`
    const base = `position:fixed!important;position-area:none!important;inset:auto!important;margin:0!important;`
    const appearanceRules = `${selector}{${appearance.popup}}${selector}:popover-open{${appearance.open}}${selector} > p:first-child{margin-block-start:0}${selector} > p:last-child{margin-block-end:0}`
    opened.set(target, {area, image, rule: `@layer webwriter-theme {${appearanceRules}}${selector}{${base}left:0!important;top:0!important}`})
    apply()
    const box = target.getBoundingClientRect()
    // Viewport bounds are in screen pixels. Fixed insets use the popup's CSS zoom.
    let zoom = target.currentCSSZoom
    if(!zoom) {
      zoom = 1
      for(let element: HTMLElement | null = target; element; element = element.parentElement) {
        zoom *= Number(view.getComputedStyle(element).zoom) || 1
      }
    }
    let left = bounds.left, top = bounds.bottom + gap
    const above = top + box.height > vy + vh - padding && bounds.top - gap - box.height >= vy + padding
    if(above) top = bounds.top - gap - box.height
    left = Math.max(vx + padding, Math.min(left, vx + vw - padding - box.width))
    top = Math.max(vy + padding, Math.min(top, vy + vh - padding - box.height))
    // Fixed insets start inside the root's leading scrollbar gutter.
    const gutter = doc.documentElement.clientWidth && rootStyle.scrollbarGutter?.includes("both-edges")
      ? Math.max(0, view.innerWidth - doc.documentElement.clientWidth) : 0
    const arrowRight = bounds.left > left + box.width / 2
    const arrow = `${selector}::before{${appearance.arrow}${arrowRight ? "left:auto;right:calc(anchor(right) + 1.25rem);" : "left:calc(anchor(left) + 1.25rem);"}top:${above ? "calc(anchor(bottom) - 0.35rem - 1.5px)" : "calc(anchor(top) - 0.35rem + 0.5px)"};${above ? "transform:rotate(225deg);" : ""}}`
    opened.get(target)!.rule = `@layer webwriter-theme {${appearanceRules}${arrow}}${selector}{${base}left:${(left - gutter) / zoom}px!important;top:${top / zoom}px!important}`
    apply()
    return true
  }
  const open = (area: HTMLAreaElement, image: HTMLImageElement, toggle = false,
    attribute: ImageMapPopupAttribute = area.hasAttribute("popovertarget") ? "popovertarget" : "interestfor") => {
    const target = imageMapPopupTarget<ReadableElement>(image, area, attribute)
    if(!(target instanceof view.HTMLElement)) return false
    if(!presentation.has(target, "hotspot-popup")) {
      presentation.set(target, "hotspot-popup")
      styled.add(target)
    }
    try {
      if(toggle && isOpen(target)) {
        target.hidePopover()
        opened.delete(target)
        clearStyle(target)
        observer?.unobserve(target)
        if(sheet) apply()
        return true
      }
      target.showPopover?.()
      position(target, area, image)
      if(view.ResizeObserver) {
        observer ??= new view.ResizeObserver(() => refresh())
        observer.observe(target)
      }
      return true
    } catch { clearStyle(target); return false }
  }
  const handleEvent = (event: Event) => {
    const area = event.target instanceof view.Element ? event.target.closest("area") : null
    if(!area || area.namespaceURI !== "http://www.w3.org/1999/xhtml") return
    const attribute = event.type === "click" ? "popovertarget" : "interestfor"
    if(!area.hasAttribute(attribute)) return
    const map = imageMapForArea(area) as HTMLMapElement | null
    const images = map ? imagesForMap(map) : []
    const pointer = event as MouseEvent
    const image = images.find(image => {
      const rect = image.getBoundingClientRect()
      return pointer.clientX >= rect.left && pointer.clientX <= rect.right && pointer.clientY >= rect.top && pointer.clientY <= rect.bottom
    }) ?? images[0]
    if(!image) return
    if(event.type === "click") event.preventDefault()
    open(area as HTMLAreaElement, image, false, attribute)
  }
  const refresh = () => {
    for(const [target, {area, image}] of opened) {
      if(!isOpen(target)) { opened.delete(target); clearStyle(target); observer?.unobserve(target) }
      else if(!position(target, area, image)) {
        try { target.hidePopover() } catch {}
        opened.delete(target)
        clearStyle(target)
        observer?.unobserve(target)
      }
    }
    if(sheet) apply()
  }
  const dispose = () => {
    opened.forEach((_, target) => { try { if(isOpen(target)) target.hidePopover() } catch {} })
    opened.clear()
    styled.forEach(clearStyle)
    observer?.disconnect()
    observer = null
    if(sheet) doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter(item => item !== sheet)
    sheet = null
  }
  const hasOpenFor = (image: HTMLImageElement) => Array.from(opened.entries())
    .some(([target, entry]) => entry.image === image && isOpen(target))
  return {open, handleEvent, refresh, dispose, hasOpenFor}
}

/** Render intrinsic image-map coordinates without changing authored AREA nodes. */
export function mountImageMapReader(doc: Document, controller: ReturnType<typeof createImageMapPopoverController>, shapeFor = imageMapHotspotShape,
  anchorFactory?: typeof import("./anchor-positioning.js").createAnchorPositioner, scaleFor = imageMapScale) {
  const view = doc.defaultView!
  const appendix = doc.body.shadowRoot ?? doc.body.attachShadow({mode: "open"})
  let slot = Array.from(appendix.children).find(element => element.matches("slot:not([name])"))
  if(!slot) { slot = doc.createElement("slot"); appendix.append(slot) }
  const host = doc.createElement("div")
  host.className = "◆image-map-reader"
  const root = host.attachShadow({mode: "open"})
  const style = doc.createElement("style")
  style.textContent = `
    :host { pointer-events:none; }
    svg { position:fixed; z-index:1; overflow:hidden; pointer-events:auto; }
    a { fill:rgb(37 99 235 / 12%); stroke:#2563eb; stroke-width:1.5; cursor:pointer; }
    a:hover, a:focus-visible { fill:rgb(37 99 235 / 24%); stroke-width:2.5; outline:none; }
    a > * { vector-effect:non-scaling-stroke; }
    a > circle { transform-box:fill-box; transform-origin:center; transform:scale(var(--circle-scale-x), var(--circle-scale-y)); }
    .ww-hotspot-transparent { fill:transparent; stroke:none; }
    .ww-hotspot-no-border { stroke:none; }
    .ww-hotspot-no-background { fill:transparent; }
    @media print { svg { display:none; } }
  `
  root.append(style)
  appendix.append(host)
  const anchors = anchorFactory?.(doc)
  const overlays = new Map<HTMLImageElement, {svg: SVGSVGElement, areas: HTMLAreaElement[], signature: string}>()
  let pending = 0
  let measuredFallback = false
  const schedule = () => { if(!pending) pending = view.requestAnimationFrame(refresh) }
  const scroll = () => {
    if(measuredFallback || Array.from(overlays.keys()).some(image => controller.hasOpenFor(image))) schedule()
  }
  const isTransformed = (image: Element) => {
    const identity = (value: string) => {
      if(!value || value === "none") return true
      try {
        const matrix = new view.DOMMatrix(value)
        return matrix.is2D && matrix.a === 1 && matrix.b === 0 && matrix.c === 0 && matrix.d === 1
          && matrix.e === 0 && matrix.f === 0
      }
      catch { return false }
    }
    const transformedStyle = (element: Element) => {
      const style = view.getComputedStyle(element)
      const rotate = style.rotate || "none", scale = style.scale || "none", zoom = style.zoom || "1"
      return !identity(style.transform) || rotate !== "none" && rotate !== "0deg"
        || scale !== "none" && scale !== "1" || (parseFloat(zoom) || 1) !== 1
    }
    for(let element: Element | null = image; element; element = element.parentElement) {
      if(transformedStyle(element)) return true
      if(element === doc.body) {
        const slot = element.shadowRoot?.querySelector("slot:not([name])")
        if(slot && transformedStyle(slot)) return true
      }
    }
    return false
  }
  const resize = view.ResizeObserver ? new view.ResizeObserver(schedule) : null
  const refresh = () => {
    view.cancelAnimationFrame(pending)
    pending = 0
    const images = new Set(doc.querySelectorAll<HTMLImageElement>("img[usemap]"))
    measuredFallback = false
    for(const [image, overlay] of overlays) {
      if(!images.has(image)) { anchors?.release(overlay.svg); overlay.svg.remove(); resize?.unobserve(image); overlays.delete(image) }
    }
    for(const image of images) {
      const map = imageMapFor(image)
      const areas = map ? imageMapAreas(map) : []
      const rect = image.getBoundingClientRect()
      const fallback = !anchors || isTransformed(image)
      const width = image.naturalWidth || Number(image.getAttribute("width")) || rect.width
      const height = image.naturalHeight || Number(image.getAttribute("height")) || rect.height
      let overlay = overlays.get(image)
      if(!areas.length || !width || !height || !rect.width || !rect.height || view.getComputedStyle(image).visibility === "hidden") {
        if(overlay) { anchors?.release(overlay.svg); overlay.svg.remove(); resize?.unobserve(image); overlays.delete(image) }
        continue
      }
      if(!overlay) {
        const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
        svg.setAttribute("preserveAspectRatio", "none")
        overlay = {svg, areas: [], signature: ""}
        overlays.set(image, overlay)
        root.append(svg)
        resize?.observe(image)
      }
      const {svg} = overlay
      if(fallback) {
        anchors?.release(svg)
        svg.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px`
        measuredFallback = true
      }
      else {
        for(const property of ["left", "top", "width", "height"]) svg.style.removeProperty(property)
        anchors!.bind(svg, image)
      }
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`)
      const scale = scaleFor(rect.width, rect.height, width, height)
      svg.style.setProperty("--circle-scale-x", String(scale.circle / scale.x))
      svg.style.setProperty("--circle-scale-y", String(scale.circle / scale.y))
      const signature = areas.map(area => area.outerHTML).join("") + `/${width}/${height}`
      if(signature === overlay.signature && areas.every((area, index) => area === overlay!.areas[index])) continue
      overlay.signature = signature
      overlay.areas = areas
      svg.replaceChildren()
      // Native image maps give the first matching AREA priority.
      for(const area of areas.slice().reverse()) {
        if(!area.hasAttribute("href") && !area.hasAttribute("popovertarget") && !area.hasAttribute("interestfor")) continue
        const shape = shapeFor(area, width, height)
        if(!shape) continue
        const link = doc.createElementNS("http://www.w3.org/2000/svg", "a")
        const expected = area.outerHTML
        const current = () => area.isConnected && image.isConnected && imageMapForArea(area) === map
          && imageMapFor(image) === map && area.outerHTML === expected
        for(const name of ["href", "target", "rel", "download", "referrerpolicy"]) {
          if(area.hasAttribute(name)) link.setAttribute(name, area.getAttribute(name)!)
        }
        link.setAttribute("tabindex", "0")
        link.setAttribute("aria-label", area.getAttribute("alt") || area.getAttribute("title") || `Hotspot ${areas.indexOf(area) + 1}`)
        link.addEventListener("click", event => {
          if(!current()) { event.preventDefault(); schedule(); return }
          if(area.hasAttribute("popovertarget") || area.hasAttribute("interestfor")) {
            event.preventDefault()
            controller.open(area, image)
          }
        })
        link.addEventListener("pointerover", () => {
          if(current() && area.hasAttribute("interestfor")) controller.open(area, image, false, "interestfor")
        })
        link.append(shape)
        svg.append(link)
      }
    }
    anchors?.refresh()
    controller.refresh()
  }
  const observer = new view.MutationObserver(schedule)
  observer.observe(doc.body, {subtree:true, childList:true, attributes:true})
  observer.observe(slot, {attributes:true})
  doc.addEventListener("load", schedule, true)
  doc.addEventListener("scroll", scroll, true)
  view.addEventListener("resize", schedule)
  refresh()
  return {
    refresh,
    dispose: () => {
      view.cancelAnimationFrame(pending)
      observer.disconnect()
      resize?.disconnect()
      doc.removeEventListener("load", schedule, true)
      doc.removeEventListener("scroll", scroll, true)
      view.removeEventListener("resize", schedule)
      for(const overlay of overlays.values()) anchors?.release(overlay.svg)
      anchors?.destroy()
      host.remove()
      controller.dispose()
    },
  }
}

export const embeddablePlatformNames = ["YouTube", "Vimeo", "Instagram", "TikTok", "Internet Archive", "Flickr albums", "Miro", "Mentimeter", "Figma", "Pinterest", "Twitter/X", "Facebook"] as const

/** Direct files from these providers can use native media elements. */
export function platformMediaURL(source: string): {type: "picture" | "audio" | "video", url: string} | null {
  let url: URL
  try { url = new URL(source) } catch { return null }
  if(url.protocol !== "https:" || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase()
  if(!(host === "archive.org" && url.pathname.startsWith("/download/")
    || host === "live.staticflickr.com" || /^farm\d+\.staticflickr\.com$/.test(host))) return null
  const extension = url.pathname.match(/\.([a-z\d]+)$/i)?.[1].toLowerCase()
  const type = extension && (["jpg", "jpeg", "png", "gif", "webp", "avif"].includes(extension) ? "picture"
    : ["mp3", "oga", "opus", "wav", "m4a", "flac"].includes(extension) ? "audio"
    : ["mp4", "webm", "ogv", "m4v"].includes(extension) ? "video" : null)
  return type ? {type, url: url.href} : null
}

/** Resolve share URLs whose providers expose a stable iframe endpoint. Leave
 * unknown URLs alone: a page URL is not necessarily an embeddable resource. */
export function platformEmbedURL(source: string): string | null {
  let url: URL
  try { url = new URL(source) } catch { return null }
  if(!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null
  const host = url.hostname.toLowerCase().replace(/^www\./, "")
  const path = url.pathname
  let match: RegExpMatchArray | null
  if(host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be" || host === "youtube-nocookie.com") {
    const id = host === "youtu.be" ? path.match(/^\/([\w-]{11})\/?$/)?.[1]
      : path === "/watch" ? url.searchParams.get("v") : path.match(/^\/(?:embed|shorts|live)\/([\w-]{11})\/?$/)?.[1]
    if(id && /^[\w-]{11}$/.test(id)) {
      const embed = new URL(`https://www.youtube.com/embed/${id}`)
      const start = url.searchParams.get("start") ?? url.searchParams.get("t")
      if(start && /^\d+s?$/.test(start)) embed.searchParams.set("start", start.replace(/s$/, ""))
      const list = url.searchParams.get("list")
      if(list && /^[\w-]+$/.test(list)) embed.searchParams.set("list", list)
      return embed.href
    }
    const list = url.searchParams.get("list")
    if(host !== "youtu.be" && path === "/playlist" && list && /^[\w-]+$/.test(list)) {
      const embed = new URL("https://www.youtube.com/embed")
      embed.searchParams.set("listType", "playlist")
      embed.searchParams.set("list", list)
      return embed.href
    }
  }
  if(host === "vimeo.com" && (match = path.match(/^\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d+)(?:\/([\da-f]+))?\/?$/i))) {
    const embed = new URL(`https://player.vimeo.com/video/${match[1]}`)
    const hash = match[2] ?? url.searchParams.get("h")
    if(hash && /^[\da-f]+$/i.test(hash)) embed.searchParams.set("h", hash)
    return embed.href
  }
  if(host === "player.vimeo.com" && /^\/video\/\d+\/?$/.test(path)) {
    url.protocol = "https:"
    return url.href
  }
  if(host === "tiktok.com" && /^\/player\/v1\/\d+\/?$/.test(path)
    || host === "archive.org" && /^\/embed\/[\w.-]+\/?$/.test(path)
    || host === "miro.com" && /^\/app\/live-embed\/[\w=-]+\/?$/.test(path)
    || host === "embed.figma.com" && /^\/(?:design|board|proto|slides|deck)\/[\w-]+(?:\/|$)/.test(path)
    || host === "assets.pinterest.com" && path === "/ext/embed.html" && /^\d+$/.test(url.searchParams.get("id") ?? "")
    || host === "platform.twitter.com" && path === "/embed/Tweet.html" && /^\d+$/.test(url.searchParams.get("id") ?? "")
    || host === "embedr.flickr.com" && /^\/photosets\/\d+\/?$/.test(path)) {
    url.protocol = "https:"
    return url.href
  }
  if(host === "tiktok.com" && (match = path.match(/^\/@[^/]+\/(?:video|photo)\/(\d+)\/?$/))) return `https://www.tiktok.com/player/v1/${match[1]}`
  if(host === "instagram.com" && (match = path.match(/^\/(p|reel|tv)\/([\w-]+)(?:\/embed)?\/?$/))) return `https://www.instagram.com/${match[1]}/${match[2]}/embed/`
  if(host === "archive.org" && (match = path.match(/^\/details\/([\w.-]+)\/?$/))) return `https://archive.org/embed/${match[1]}`
  if(host === "miro.com" && (match = path.match(/^\/app\/board\/([\w=-]+)\/?$/))) {
    url.hostname = "miro.com"
    url.protocol = "https:"
    url.pathname = `/app/live-embed/${match[1]}/`
    return url.href
  }
  if(host === "mentimeter.com" && (match = path.match(/^\/app\/presentation\/([\w-]+)(?:\/(?:edit|embed))?\/?$/))) return `https://www.mentimeter.com/app/presentation/${match[1]}/embed`
  if(host === "figma.com" && /^\/(?:design|board|proto|slides|deck)\/[\w-]+(?:\/|$)/.test(path)) {
    url.hostname = "embed.figma.com"
    url.protocol = "https:"
    url.searchParams.set("embed-host", "webwriter")
    return url.href
  }
  if((host === "x.com" || host === "twitter.com" || host === "mobile.twitter.com") && (match = path.match(/^\/(?:\w+|i\/web)\/status\/(\d+)(?:\/.*)?$/))) return `https://platform.twitter.com/embed/Tweet.html?id=${match[1]}`
  if((host === "pinterest.com" || /^pinterest\.(?:de|fr|es|it|ca|co\.uk|com\.au)$/.test(host)) && (match = path.match(/^\/pin\/(\d+)\/?$/))) return `https://assets.pinterest.com/ext/embed.html?id=${match[1]}`
  if((host === "facebook.com" || host === "m.facebook.com" || host === "fb.watch") && (path.match(/^\/[^/]+\/(?:posts|videos|reel)\/[^/]+/) || host === "fb.watch" && /^\/[^/]+\/?$/.test(path))) {
    const embed = new URL(`https://www.facebook.com/plugins/${path.includes("/videos/") || path.includes("/reel/") || host === "fb.watch" ? "video" : "post"}.php`)
    embed.searchParams.set("href", url.href)
    return embed.href
  }
  if(host === "flickr.com" && (match = path.match(/^\/photos\/[^/]+\/albums\/(\d+)\/?$/))) return `https://embedr.flickr.com/photosets/${match[1]}`
  return null
}
