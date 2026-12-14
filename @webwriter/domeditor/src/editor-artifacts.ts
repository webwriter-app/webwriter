import type {ReadableElement} from "./dom-readers"
import {printingClass} from "./print-class.js"

export type WidgetLookup = (element: Element) => boolean

const widgetLookups = new WeakMap<Document, WidgetLookup>()
const editorOnlyKey = Symbol.for("webwriter.editor-only-nodes")
type ArtifactDocument = Document & {[editorOnlyKey]?: WeakSet<Element>}
const keyboardModeKey = Symbol.for("webwriter.touch-keyboard-inputmode")
type KeyboardDocument = Document & {[keyboardModeKey]?: Map<Element, Attr>}

// designMode can focus HTML or BODY. Mark only the attribute nodes we
// installed so authored hints and independently focused form fields survive.
function ownsKeyboardInputMode(element: Element) {
  const attr = (element.ownerDocument as KeyboardDocument)[keyboardModeKey]?.get(element)
  return !!attr && attr.ownerElement === element && attr.value === "none"
}

/** Hand a live runtime hint back to an author writing an explicit value. */
export function releaseKeyboardInputMode(element: Element) {
  const owned = (element.ownerDocument as KeyboardDocument)[keyboardModeKey]
  if(!owned?.has(element)) return
  if(ownsKeyboardInputMode(element)) element.removeAttribute("inputmode")
  owned.delete(element)
}

export function setDocumentKeyboardInputMode(doc: KeyboardDocument, enabled: boolean) {
  const hosts = [doc.documentElement, doc.body]
  const suppress = enabled && hosts.every(element => !element.hasAttribute("inputmode") || element.getAttribute("inputmode")?.toLowerCase() === "none")
  const owned = doc[keyboardModeKey] ??= new Map<Element, Attr>()
  for(const [element, attr] of owned) {
    if(!ownsKeyboardInputMode(element)) {
      if(attr.ownerElement) owned.delete(element)
      continue
    }
    if(suppress && hosts.includes(element as HTMLElement)) continue
    element.removeAttribute("inputmode")
    // Retain removal provenance until both the frame and host observers have run.
    setTimeout(() => {
      if(owned.get(element) === attr) owned.delete(element)
      if(!owned.size && doc[keyboardModeKey] === owned) delete doc[keyboardModeKey]
    }, 0)
  }
  if(suppress) for(const element of hosts) {
    if(element.hasAttribute("inputmode")) continue
    element.setAttribute("inputmode", "none")
    owned.set(element, element.getAttributeNode("inputmode")!)
  }
  if(!owned.size) delete doc[keyboardModeKey]
}

const detailsStateDocuments = new WeakSet<Document>()
const websiteStateDocuments = new WeakSet<Document>()
const websiteDocuments = new WeakMap<Element, {attribute: Attr, value: string}>()
export const websiteDocumentMarker = "data-webwriter-original-srcdoc"

/** A derived execution resource. The authored iframe source stays in src. */
export function setWebsiteDocument(frame: HTMLIFrameElement, html: string) {
  if(ownsWebsiteDocument(frame) && frame.getAttributeNS(null, "srcdoc") === html) return
  frame.setAttributeNS(null, "srcdoc", html)
  websiteDocuments.set(frame, {attribute: frame.getAttributeNodeNS(null, "srcdoc")!, value: html})
  websiteStateDocuments.add(frame.ownerDocument)
}

export function ownsWebsiteDocument(frame: Element) {
  const state = websiteDocuments.get(frame)
  return !!state && frame.getAttributeNodeNS(null, "srcdoc") === state.attribute && state.attribute.value === state.value
}

export function clearWebsiteDocument(frame: Element) {
  if(ownsWebsiteDocument(frame)) frame.removeAttributeNS(null, "srcdoc")
  // Keep removal provenance until document/history observers have run.
}

/** Exported execution documents are native resource overrides, not authored
 * srcdoc. Register their provenance before collaboration starts. */
function registerWebsiteDocuments(root: ParentNode) {
  for(const frame of root.querySelectorAll<HTMLIFrameElement>(`iframe[${websiteDocumentMarker}=""]`)) {
    const html = frame.getAttributeNS(null, "srcdoc")
    if(html !== null) {
      websiteDocuments.set(frame, {attribute: frame.getAttributeNodeNS(null, "srcdoc")!, value: html})
      websiteStateDocuments.add(frame.ownerDocument)
    }
    frame.removeAttribute(websiteDocumentMarker)
  }
  root.querySelectorAll<HTMLTemplateElement>("template").forEach(template => registerWebsiteDocuments(template.content))
}

export function markEditorOnlyNode<T extends Element>(element: T): T {
  const doc = element.ownerDocument as ArtifactDocument
  ;(doc[editorOnlyKey] ??= new WeakSet()).add(element)
  return element
}

/** SnapDOM's hidden sandbox and image decoder can outlive a capture. */
export function isSnapshotMeasurement(element: ReadableElement) {
  return element.getAttribute("data-snapdom-internal") === "" && element.getAttribute("aria-hidden") === "true"
    && (element.localName === "iframe" && !element.hasAttribute("src") && !element.hasAttribute("srcdoc")
      || element.localName === "div" && element.getAttribute("data-snapdom-sandbox") === "true")
}

export function isEditorOnlyNode(node: Node): boolean {
  if(node.nodeType !== 1) return false
  const element = node as Element
  return (element.ownerDocument as ArtifactDocument)[editorOnlyKey]?.has(element) === true || element.classList.contains("◆editor-only")
    || element.hasAttribute("data-webwriter-editor-only") || isSnapshotMeasurement(element)
}

export function isInsideEditorOnlyNode(element: Element | null | undefined): boolean {
  for(let node = element; node; node = node.parentElement) if(isEditorOnlyNode(node)) return true
  return false
}

/** Frame resources already have a browser CSP nonce. Use it to recover their
 * provenance after HTML parsing, without an extra class or attribute. */
export function registerFrameArtifacts(doc: Document, expectedNonce?: string) {
  registerWebsiteDocuments(doc)
  const head = doc.head
  if(!head) return
  // The widget loader can prepend an import map after the policy takes effect.
  for(const policy of head.children) {
    if(policy.localName !== "meta" || policy.getAttribute("http-equiv")?.toLowerCase() !== "content-security-policy") continue
    const nonce = policy.getAttribute("content")?.match(/^default-src 'none'; script-src 'nonce-([^']+)' 'strict-dynamic'/)?.[1]
    if(!nonce || expectedNonce && nonce !== expectedNonce) continue
    markEditorOnlyNode(policy)
    for(const element of head.children) {
      if(element.matches('meta[name="webwriter-editor-bridge"], meta[name="webwriter-preview-bridge"]')
        || element.matches("script, link") && ((element as HTMLElement).nonce || element.getAttribute("nonce")) === nonce) markEditorOnlyNode(element)
    }
    return
  }
}

export function setEditorWidgetLookup(document: Document, lookup?: WidgetLookup) {
  if(lookup) widgetLookups.set(document, lookup)
  else widgetLookups.delete(document)
}

export function editorWidgetLookup(node: Node) {
  const owner = node.nodeType === 9 ? node as Document : node.ownerDocument
  return owner ? widgetLookups.get(owner) : undefined
}

export function widgetLookupForTags(tags: Iterable<string>): WidgetLookup {
  const names = new Set(Array.from(tags, tag => tag.toLowerCase()))
  return element => element.namespaceURI === "http://www.w3.org/1999/xhtml" && names.has(element.localName)
}
export const temporaryDetailsOpenMarker = "◆details-temporary-open"
export const temporaryDetailsClosedMarker = "◆details-temporary-closed"
const temporaryDetailsStates = new WeakMap<Element, boolean>()
export const isHTMLDetailsElement = (element: Element): boolean =>
  element.localName === "details" && element.namespaceURI === "http://www.w3.org/1999/xhtml"

/** The authored default, which may differ from a temporarily toggled live disclosure. */
export function authoredDetailsOpen(element: Element) {
  const temporary = temporaryDetailsStates.get(element)
  if(temporary !== undefined) return temporary
  if(element.classList.contains(temporaryDetailsOpenMarker)) return false
  if(element.classList.contains(temporaryDetailsClosedMarker)) return true
  return element.hasAttribute("open")
}

export function markTemporaryDetailsState(element: Element, authoredOpen: boolean) {
  clearLegacyTemporaryDetailsMarkers(element)
  if(element.hasAttribute("open") !== authoredOpen) {
    temporaryDetailsStates.set(element, authoredOpen)
    detailsStateDocuments.add(element.ownerDocument)
  }
  else temporaryDetailsStates.delete(element)
}

export function clearTemporaryDetailsState(element: Element) {
  temporaryDetailsStates.delete(element)
  clearLegacyTemporaryDetailsMarkers(element)
}

export function hasTemporaryDetailsState(element: Element) {
  return temporaryDetailsStates.has(element) || element.classList.contains(temporaryDetailsOpenMarker)
    || element.classList.contains(temporaryDetailsClosedMarker)
}

function clearLegacyTemporaryDetailsMarkers(element: Element) {
  if(element.classList.contains(temporaryDetailsOpenMarker) || element.classList.contains(temporaryDetailsClosedMarker)) {
    removeEditorMarker(element, temporaryDetailsOpenMarker, temporaryDetailsClosedMarker)
  }
}

/** Copies runtime node and disclosure provenance alongside a structural DOM clone. */
export function copyEditorArtifactState(source: Node, clone: Node, deep = true) {
  const doc = (source.nodeType === 9 ? source : source.ownerDocument) as ArtifactDocument | null
  // Drop the runtime hints even for frame snapshots that serialize the clone directly.
  const keyboardModes = (doc as KeyboardDocument | null)?.[keyboardModeKey]
  if(keyboardModes?.size) {
    const from = source.nodeType === 9 ? (source as Document).documentElement : source
    const to = clone.nodeType === 9 ? (clone as Document).documentElement : clone
    if(from?.nodeType === 1 && to?.nodeType === 1) {
      if(ownsKeyboardInputMode(from as Element)) (to as Element).removeAttribute("inputmode")
      if(deep && from === doc?.documentElement && ownsKeyboardInputMode(doc.body)) {
        (to as Element).querySelector(":scope > body")?.removeAttribute("inputmode")
      }
    }
  }
  if(!doc || !doc[editorOnlyKey] && !detailsStateDocuments.has(doc) && !websiteStateDocuments.has(doc)) return clone
  const copy = (from: Node, to: Node): void => {
    if(from.nodeType === 1 && to.nodeType === 1 && ownsWebsiteDocument(from as Element)) (to as Element).removeAttributeNS(null, "srcdoc")
    if(from.nodeType === 1 && to.nodeType === 1 && (from.ownerDocument as ArtifactDocument)[editorOnlyKey]?.has(from as Element)) markEditorOnlyNode(to as Element)
    if(isHTMLDetailsElement(from as Element) && isHTMLDetailsElement(to as Element)) {
      const baseline = temporaryDetailsStates.get(from as Element)
      if(baseline !== undefined) {
        temporaryDetailsStates.set(to as Element, baseline)
        detailsStateDocuments.add((to as Element).ownerDocument)
      }
    }
    if(!deep) return
    if(from.nodeType === Node.ELEMENT_NODE && (from as Element).localName === "template" && "content" in from) {
      const fromChildren = Array.from((from as HTMLTemplateElement).content.childNodes)
      const toChildren = Array.from((to as HTMLTemplateElement).content.childNodes)
      fromChildren.forEach((child, index) => { if(toChildren[index]) copy(child, toChildren[index]!) })
      return
    }
    const fromChildren = Array.from(from.childNodes), toChildren = Array.from(to.childNodes)
    fromChildren.forEach((child, index) => { if(toChildren[index]) copy(child, toChildren[index]!) })
  }
  copy(source, clone)
  return clone
}

export function restoreAuthoredDetailsState(element: Element) {
  if(!hasTemporaryDetailsState(element)) return
  const authoredOpen = authoredDetailsOpen(element)
  if(authoredOpen) element.setAttribute("open", "")
  else element.removeAttribute("open")
  clearTemporaryDetailsState(element)
}

/** Whether a DOM mutation changes authored document content. */
export function isAuthoredMutation(mutation: MutationRecord) {
  const element = mutation.target.nodeType === Node.ELEMENT_NODE
    ? mutation.target as Element : mutation.target.parentElement
  // Editor UI can live in the observed document in older integrations. Its
  // subtree is presentation state rather than authored content.
  if(isInsideEditorOnlyNode(element)) return false
  if(mutation.type === "characterData") return mutation.oldValue !== mutation.target.nodeValue
  if(mutation.type === "attributes") {
    const name = mutation.attributeName!
    if(name === "srcdoc" && element && !mutation.attributeNamespace) {
      const state = websiteDocuments.get(element)
      if(ownsWebsiteDocument(element) || state && !element.hasAttributeNS(null, "srcdoc")
        && !state.attribute.ownerElement && mutation.oldValue === state.value) return false
    }
    if(name === "open" && element && isHTMLDetailsElement(element) && hasTemporaryDetailsState(element)) return false
    const current = mutation.attributeNamespace
      ? element?.getAttributeNS(mutation.attributeNamespace, name) ?? null
      : element?.getAttribute(name) ?? null
    if(name === "inputmode" && element && !mutation.attributeNamespace) {
      const owned = (element.ownerDocument as KeyboardDocument)[keyboardModeKey]?.get(element)
      if(owned && (current === null && owned.ownerElement === null && mutation.oldValue === "none"
        || ownsKeyboardInputMode(element) && mutation.oldValue === null)) return false
    }
    const contentEditableChanged = isAuthoredContentEditableMutation(mutation)
    if(contentEditableChanged !== undefined) return contentEditableChanged
    if(name === "class") return authoredClassValue(mutation.oldValue) !== authoredClassValue(current)
    return mutation.oldValue !== current
  }
  const nodes = [...Array.from(mutation.addedNodes), ...Array.from(mutation.removedNodes)]
  return nodes.some(node => !isEditorOnlyNode(node))
}

/** Compare the authored values on either side of a widget runtime change. */
export function isAuthoredContentEditableMutation(mutation: MutationRecord, isWidget?: WidgetLookup) {
  if(mutation.attributeName !== "contenteditable" || mutation.attributeNamespace !== null) return
  const element = mutation.target as Element
  const current = element.getAttributeNS(null, "contenteditable")
  if((current === "" || mutation.oldValue === "") && (isWidget ?? editorWidgetLookup(element))?.(element)) {
    return (mutation.oldValue || null) !== (current || null)
  }
  return mutation.oldValue !== current
}

/** Class names that the editor owns: legacy `◆` markers and the runtime
 * print class on widgets. They never enter saved HTML, collaboration or history. */
export function isEditorOwnedClass(name: string) {
  return name.startsWith("◆") || name === printingClass
}

/** Returns authored class names, omitting transient editor markers.
 * Set `canonical` when comparing class values independent of authored order. */
export function authoredClassValue(value: string | null, canonical = false) {
  const names = (value ?? "").split(/\s+/).filter(name => name && !isEditorOwnedClass(name))
  if(canonical) names.sort()
  return names.join(" ")
}

/** The empty value on an installed widget is runtime state. Collaboration,
 * history and serialization preserve explicit authored values. */
export function isEditorOwnedAttribute(element: Element, name: string, isWidget?: WidgetLookup) {
  if(name === "srcdoc") return ownsWebsiteDocument(element)
  if(name === "inputmode") return ownsKeyboardInputMode(element)
  return name === "contenteditable" && element.getAttributeNS(null, name) === ""
    && ((isWidget ?? editorWidgetLookup(element))?.(element) ?? false)
}

/** Visit authored elements, including inert template contents but never
 * widget shadow DOM. Returning false skips a removed element's subtree. */
function visitAuthoredElements(root: Node, visitElement: (element: Element) => void | false) {
  const visit = (node: Node) => {
    if(node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element
      if(visitElement(element) === false) return
      if(element.localName === "template" && "content" in element) {
        Array.from((element as HTMLTemplateElement).content.childNodes).forEach(visit)
      }
    }
    Array.from(node.childNodes).forEach(visit)
  }
  visit(root)
  return root
}

/** Removes editor-owned attributes from a node and all descendants,
 * including inert template contents. */
export function clearEditorOwnedAttributes(root: Node, isWidget = editorWidgetLookup(root)) {
  return visitAuthoredElements(root, element => {
    if(isEditorOwnedAttribute(element, "contenteditable", isWidget)) element.removeAttributeNS(null, "contenteditable")
  })
}

function clearElementEditorMarkers(element: Element, isWidget?: WidgetLookup) {
  if(ownsWebsiteDocument(element)) element.removeAttributeNS(null, "srcdoc")
  if(isHTMLDetailsElement(element)) restoreAuthoredDetailsState(element)
  if(isEditorOwnedAttribute(element, "contenteditable", isWidget)) element.removeAttributeNS(null, "contenteditable")
  const markers = Array.from(element.classList).filter(isEditorOwnedClass)
  if(markers.length) element.classList.remove(...markers)
  if(!element.classList.length) element.removeAttribute("class")
}

/** Removes transient editor marker classes from a node and all descendants,
 * including inert template contents, while preserving authored classes. */
export function clearEditorMarkerClasses(root: Node, isWidget = editorWidgetLookup(root)) {
  return visitAuthoredElements(root, element => clearElementEditorMarkers(element, isWidget))
}

/** Clean a detached snapshot for serialization or preview. */
export function clearEditorArtifacts(root: Node, ignoredAttributes: Iterable<string> = [], isWidget = editorWidgetLookup(root)) {
  const attributes = Array.from(ignoredAttributes)
  return visitAuthoredElements(root, element => {
    if(element !== root && isEditorOnlyNode(element)) {
      element.remove()
      return false
    }
    attributes.forEach(attribute => element.removeAttribute(attribute))
    clearElementEditorMarkers(element, isWidget)
  })
}

/** Removes selected transient marker classes while retaining authored classes.
 * The umbrella marker is removed when no other editor marker remains. */
export function removeEditorMarker(element: Element, ...markers: string[]) {
  const removed = new Set(markers.filter(marker => element.classList.contains(marker)))
  if(element.classList.contains("◆") && !Array.from(element.classList)
    .some(name => name !== "◆" && name.startsWith("◆") && !removed.has(name))) removed.add("◆")
  if(removed.size) element.classList.remove(...removed)
  if(!element.classList.length && element.hasAttribute("class")) element.removeAttribute("class")
  return element
}
