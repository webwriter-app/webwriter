import {closestElement, containsElement, descendantElements, elementById, hasClass, type ReadableElement} from "./dom-readers"
import {boardColumns, boardLayoutRole, documentLayoutMode, isBoardCard, isBoardColumn, isBoardGroup, isSlide, slideLayoutRole} from "./document-layout"
import {packageInsertionLabel, widgetNameLabel, type PackageInsertionItem} from "./packages"
import {language} from "./site-language"
import {imageMapAreas, imageMapFor, imageMapPopupAttributes, imageMapPopupTarget, isNativeImageMapElement} from "./media"

/** Attributes that change outline membership, relationships or presentation. */
export const documentTreeAttributeNames = new Set(["class", "is", "id", "name", "role", "usemap", "popovertarget", "interestfor", "popover", "display", "type", "src"])

export type ElementPresentation = {
  name: string
  icon: string
  iconUrl?: string
  literalName?: boolean
  numberedName?: {source: string, number: number}
}

export const isLineBreakElement = (elementOrTagName: Element | string): boolean => {
  const tagName = typeof elementOrTagName === "string" ? elementOrTagName : elementOrTagName.localName
  return tagName.toLowerCase() === "br" || tagName.toLowerCase() === "wbr"
}

const presentations: Record<string, ElementPresentation> = {
  html: {name: "Document", icon: "Document"},
  body: {name: "Document", icon: "Document"},
  p: {name: "Paragraph", icon: "Paragraph"},
  pre: {name: "Preformatted Text", icon: "Preformatted Text"},
  h1: {name: "Heading 1", icon: "Heading 1"},
  h2: {name: "Heading 2", icon: "Heading 2"},
  h3: {name: "Heading 3", icon: "Heading 3"},
  h4: {name: "Heading 4", icon: "Heading 4"},
  h5: {name: "Heading 5", icon: "Heading 5"},
  h6: {name: "Heading 6", icon: "Heading 6"},
  hgroup: {name: "Heading Group", icon: "Heading"},
  ul: {name: "List", icon: "List"},
  ol: {name: "Enumeration", icon: "Enumeration"},
  dl: {name: "Glossary", icon: "Glossary"},
  menu: {name: "Menu", icon: "List"},
  li: {name: "List Item", icon: "Lists"},
  dt: {name: "Description Term", icon: "Glossary"},
  dd: {name: "Description", icon: "Glossary"},
  details: {name: "Details", icon: "Details"},
  summary: {name: "Summary", icon: "Details"},
  dialog: {name: "Dialog", icon: "Details"},
  table: {name: "Table", icon: "Table"},
  thead: {name: "Table Header", icon: "Table"},
  tbody: {name: "Table Body", icon: "Table"},
  tfoot: {name: "Table Footer", icon: "Table"},
  tr: {name: "Table Row", icon: "Table"},
  td: {name: "Table Cell", icon: "Table"},
  th: {name: "Table Header Cell", icon: "Table"},
  picture: {name: "Image", icon: "Image"},
  img: {name: "Image", icon: "Image"},
  svg: {name: "Graphic", icon: "Graphic"},
  audio: {name: "Audio", icon: "Audio"},
  video: {name: "Video", icon: "Video"},
  iframe: {name: "Website", icon: "Website"},
  math: {name: "Formula", icon: "Formula"},
  span: {name: "Text", icon: "Text"},
  br: {name: "Line Break", icon: "Paragraph"},
  wbr: {name: "Word Break", icon: "Paragraph"},
  hr: {name: "Divider", icon: "Divider"},
  code: {name: "Code", icon: "Preformatted Text"},
  kbd: {name: "Keyboard Input", icon: "Input"},
  samp: {name: "Sample Text", icon: "Preformatted Text"},
  mark: {name: "Highlighted Text", icon: "Highlight"},
  del: {name: "Deleted Text", icon: "Clear"},
  ins: {name: "Inserted Text", icon: "Underline"},
  s: {name: "Strikethrough Text", icon: "Clear"},
  sub: {name: "Subscript", icon: "Superscript"},
  sup: {name: "Superscript", icon: "Superscript"},
  q: {name: "Quote", icon: "Quote"},
  cite: {name: "Citation", icon: "Quote"},
  ruby: {name: "Ruby Annotation", icon: "MarkRuby"},
  rt: {name: "Ruby Text", icon: "MarkRuby"},
  rp: {name: "Ruby Fallback", icon: "MarkRuby"},
  canvas: {name: "Drawing", icon: "Graphic"},
  script: {name: "Script", icon: "Preformatted Text"},
  style: {name: "Style", icon: "Theme"},
  template: {name: "Template", icon: "Section"},
  slot: {name: "Slot", icon: "Section"},
  embed: {name: "Website", icon: "Website"},
  object: {name: "Website", icon: "Website"},
  source: {name: "Media Source", icon: "Video"},
  track: {name: "Captions", icon: "Video"},
  div: {name: "Section", icon: "Section"},
  section: {name: "Section", icon: "Section"},
  article: {name: "Article", icon: "Article"},
  main: {name: "Main Content", icon: "Layout"},
  aside: {name: "Sidebar", icon: "Layout"},
  header: {name: "Header", icon: "Layout"},
  footer: {name: "Footer", icon: "Layout"},
  nav: {name: "Navigation", icon: "Layout"},
  figure: {name: "Figure", icon: "Section"},
  figcaption: {name: "Caption", icon: "Section"},
  blockquote: {name: "Quote", icon: "Quote"},
  strong: {name: "Bold Text", icon: "Bold"},
  b: {name: "Bold Text", icon: "Bold"},
  em: {name: "Emphasized Text", icon: "Italic"},
  i: {name: "Emphasized Text", icon: "Italic"},
  u: {name: "Underlined Text", icon: "Underline"},
  a: {name: "Link", icon: "Link"},
  form: {name: "Form", icon: "Form"},
  label: {name: "Label", icon: "Label"},
  button: {name: "Button", icon: "Button"},
  input: {name: "Text Field", icon: "Input"},
  textarea: {name: "Text Area", icon: "Input"},
  select: {name: "Dropdown", icon: "Input"},
  meter: {name: "Meter", icon: "Input"},
  datalist: {name: "Data List", icon: "Input"},
  fieldset: {name: "Field Set", icon: "Form"},
  legend: {name: "Legend", icon: "Label"},
  optgroup: {name: "Option Group", icon: "Input"},
  option: {name: "Option", icon: "Input"},
  output: {name: "Output", icon: "Input"},
  progress: {name: "Progress", icon: "Input"},
  selectedcontent: {name: "Selected Content", icon: "Input"},
  search: {name: "Search", icon: "Search"},
  address: {name: "Address", icon: "Section"},
}

const fallbackPresentation = {name: "Content", icon: "Section"}

/** Native image-map relationships, projected in the UI without moving authored nodes. */
export function imageMapPopups<T extends ReadableElement>(media: T): T[] {
  if(!["img", "picture"].includes(media.localName) || !isNativeImageMapElement(media)) return []
  const image = media.localName === "img" ? media : [...descendantElements(media)].find(node => node.localName === "img" && isNativeImageMapElement(node))
  const map = image && imageMapFor(image)
  if(!map) return []
  return [...new Set(imageMapAreas(map).flatMap(area => imageMapPopupAttributes.flatMap(attribute => {
    const target = imageMapPopupTarget(media, area, attribute)
    return target ? [target] : []
  })))]
}

export function imageMapPopupImage<T extends ReadableElement>(content: T): T | null {
  if(!content.hasAttribute("popover") || !content.id || !isNativeImageMapElement(content)) return null
  const image = [...descendantElements(content.ownerDocument.documentElement as T)]
    .find(image => image.localName === "img" && image.hasAttribute("usemap") && imageMapPopups(image).includes(content))
  return closestElement(image ?? null, node => node.localName === "picture", "picture") ?? image ?? null
}

/** Identify native Popup parts using current authored relationships. */
export function popupElementRole(element: ReadableElement): "popup" | "toggle" | "content" | null {
  if(element.namespaceURI !== "http://www.w3.org/1999/xhtml" || element.hasAttribute("is") || element.localName.includes("-")) return null
  if((element.localName === "div" || element.localName === "span") && hasClass(element, "ww-popup")) return "popup"
  const wrapper = closestElement(element.parentElement, node => hasClass(node, "ww-popup"), ".ww-popup")
  const inWrapper = wrapper && wrapper.namespaceURI === "http://www.w3.org/1999/xhtml" && !wrapper.hasAttribute("is")
    && ["div", "span"].includes(wrapper.localName)
  for(let parent = element.parentElement; inWrapper && parent && parent !== wrapper; parent = parent.parentElement) {
    if(parent.localName.includes("-") || parent.hasAttribute("is")) return null
  }
  if(element.hasAttribute("popover")) {
    if(inWrapper || imageMapPopupImage(element)) return "content"
    if(!hasClass(element, "ww-popup-content") || !element.id) return null
    const toggles = [...descendantElements(element.ownerDocument.documentElement)]
      .filter(toggle => toggle.localName === "button" && toggle.hasAttribute("popovertarget")
        && closestElement(toggle, node => hasClass(node, "ww-popup"), ".ww-popup") && popupContentForToggle(toggle) === element)
    return toggles.length === 1 ? "content" : null
  }
  if(!inWrapper || element.localName !== "button") return null
  return popupContentForToggle(element) ? "toggle" : null
}

/** Resolve the authored popover linked to a Popup button. */
export function popupContentForToggle<T extends ReadableElement>(toggle: T): T | null {
  if(toggle.localName !== "button" || toggle.namespaceURI !== "http://www.w3.org/1999/xhtml") return null
  const wrapper = closestElement(toggle, node => hasClass(node, "ww-popup"), ".ww-popup")
  if(!wrapper || !["div", "span"].includes(wrapper.localName) || wrapper.hasAttribute("is")) return null
  const target = toggle.getAttribute("popovertarget")
  if(!target) return null
  const nested = [...descendantElements(wrapper)]
    .find(candidate => candidate.hasAttribute("popover") && candidate.id === target && closestElement(candidate, node => hasClass(node, "ww-popup"), ".ww-popup") === wrapper)
  if(nested) return nested
  const connected = containsElement(wrapper.ownerDocument.documentElement, wrapper)
  const external = connected ? elementById(toggle, target) : null
  return external && hasClass(external, "ww-popup-content") && external.hasAttribute("popover") ? external : null
}

/** The authored Popup Content containing a live node, if any. */
export function popupContentAncestor(node: Node | null): Element | null {
  let element = node instanceof Element ? node : node?.parentElement ?? null
  while(element) {
    if(element.hasAttribute("popover") && popupElementRole(element) === "content") return element
    element = element.parentElement
  }
  return null
}

/** The authored button represented as Popup for a wrapper or its linked content. */
export function popupDisplayToggle<T extends ReadableElement>(element: T): T | null {
  const role = popupElementRole(element)
  if(role !== "popup" && role !== "content") return null
  const wrapper = role === "popup" ? element : closestElement(element, node => hasClass(node, "ww-popup"), ".ww-popup")
  const toggles = [...descendantElements(wrapper ?? element.ownerDocument.documentElement as T)]
    .filter(candidate => candidate.localName === "button" && candidate.hasAttribute("popovertarget") && popupElementRole(candidate) === "toggle"
      && (role === "popup" ? closestElement(candidate, node => hasClass(node, "ww-popup"), ".ww-popup") === wrapper : popupContentForToggle(candidate) === element))
  return toggles.length === 1 ? toggles[0] : null
}

let structuralPresentation: ((element: Element) => ElementPresentation | null) | undefined
export function setStructuralPresentationResolver(resolve?: (element: Element) => ElementPresentation | null) {
  structuralPresentation = resolve
}

/** Returns a user-facing name and icon key for an HTML element. */
export function getElementPresentation(elementOrTagName: ReadableElement | string, packageItems: readonly PackageInsertionItem[] | undefined = globalThis.DOMEDITOR_PACKAGE_ITEMS): ElementPresentation {
  if(typeof elementOrTagName !== "string") {
    const packagePart = structuralPresentation && typeof Element !== "undefined" && elementOrTagName instanceof Element
      ? structuralPresentation(elementOrTagName) : null
    if(packagePart) return packagePart
    const popupRole = popupElementRole(elementOrTagName)
    if(popupRole) return {name: popupRole === "content" && !imageMapPopupImage(elementOrTagName) ? "Popup Content" : "Popup", icon: "Popup"}
    if((elementOrTagName.localName === "h2" && !elementOrTagName.hasAttribute("is")) && isBoardGroup(elementOrTagName.parentElement)) return {name: "Group Heading", icon: "Heading"}
    if((elementOrTagName.localName === "h2" && !elementOrTagName.hasAttribute("is")) && isBoardColumn(elementOrTagName.parentElement)) {
      return {name: "Column Heading", icon: "Heading"}
    }
    const boardRole = boardLayoutRole(elementOrTagName)
    if(boardRole === "group") return {name: "Group", icon: "Group"}
    if(boardRole) {
      const peers = boardRole === "column" ? boardColumns(isBoardGroup(elementOrTagName.parentElement) ? elementOrTagName.parentElement.parentElement! : elementOrTagName.parentElement!)
        : Array.from(elementOrTagName.parentElement!.children).filter(isBoardCard)
      const number = peers.indexOf(elementOrTagName) + 1
      return boardRole === "column"
        ? {name: `Column ${number}`, icon: "BoardColumn", numberedName: {source: "Column {number}", number}}
        : {name: `Card ${number}`, icon: "BoardCard", numberedName: {source: "Card {number}", number}}
    }
    if(elementOrTagName === elementOrTagName.ownerDocument.body) {
      const mode = documentLayoutMode(elementOrTagName as HTMLElement)
      if(mode === "canvas") return {name: "Canvas", icon: "Canvas"}
      if(mode === "board") return {name: "Board", icon: "Columns"}
    }
    const role = slideLayoutRole(elementOrTagName)
    if(role === "root") return {name: "Slides", icon: "Presentation"}
    if(role === "slide") {
      const slides = Array.from(elementOrTagName.parentElement!.children).filter(isSlide)
      const number = slides.indexOf(elementOrTagName) + 1
      return {name: `Slide ${number}`, icon: "Rectangle", numberedName: {source: "Slide {number}", number}}
    }
  }
  const tagName = typeof elementOrTagName === "string"
    ? elementOrTagName
    : elementOrTagName.localName
  const normalizedTagName = tagName.toLowerCase()
  const packageItem = packageItems?.find(item => item.kind === "widget" && item.tag?.toLowerCase() === normalizedTagName)
  const parent = typeof elementOrTagName === "string" ? null : elementOrTagName.parentElement
  const overrides = packageItem?.presentationByParent
  if(packageItem && parent && overrides && Object.hasOwn(overrides, parent.localName)) {
    const {label, icon} = overrides[parent.localName]
    return {name: packageInsertionLabel({name: packageItem.name, label}, language()), literalName: true, icon}
  }
  if(packageItem) return {
    name: packageInsertionLabel(packageItem, language()), literalName: true, icon: "Packages",
    ...(packageItem.iconUrl ? {iconUrl: packageItem.iconUrl} : {}),
  }
  const known = presentations[normalizedTagName]
  if(known) return known

  return normalizedTagName.includes("-") ? {name: widgetNameLabel(normalizedTagName), literalName: true, icon: "Packages"} : fallbackPresentation
}
