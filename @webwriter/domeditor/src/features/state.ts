import {t} from "../site-language"
import {batchPresentationStates, clearPresentationState, presentationStateElements, setPresentationState, setPresentationStates} from "../presentation-state.js"
import {EditorFeature} from "."
import {aiEditReviewEvent, type AIEditReviewAction, type ElementStyleMutation} from "../editor-bridge"
import type {DOMChangePreview, ValidateDOMPreview} from "../domdoc"
import type {RelativePosition} from "yjs"
import {stripActiveContent} from "../active-content"
import {isMarkElement} from "../marks"
import {captureRangeIdentity, cloneRangeContents, cloneWithoutEditorMarkers, removeEditorMarker, uiMotionDisabled, atomicEditingContainer, cloneInert, getInertDocument, nodeAtPath} from "../utility"
import {aiPage, validateAIChangeOperations, type AIAttachmentFile, type AIReadDocumentOptions, type AIInspectOptions, type AIChangeOperation, type AIInsertPosition} from "../ai-tools"
import {AIValidationDraft, AIValidationError, aiValidationDiagnostic, parseAIFragment, protectedTitleError} from "../ai-document-validation"
import {attachmentDownloadBlob} from "../links"
import {htmlElementCapabilities} from "../html-element-capabilities"
import {elementStyleCategories} from "../element-styles"
import {flattenDocumentSections, isDocumentSectionName} from "../document-sections"
import {aiAuthoringGuide, aiAttributeProblems, aiAuthoringProblems, authoredVocabulary, authorSettableStyleProperty, freeLayoutProblem, generatedLayoutProblem} from "../ai-authoring"
import {boardClass, canvasClass, documentLayoutMode, layoutPrimitive, removePortableLayoutStyles, slidesClass} from "../document-layout"
import {getDocumentRoot, isViewportDocument, type DocumentLayoutMode} from "../document-template"
import {documentLayoutWithPackages, ensureViewportDocumentStyles, legacyLayoutFor, migrateLegacyLayout} from "../legacy-layout-migration"
import {aiChangeFindings, aiDocumentReviewFacts} from "../ai-change-checks"
import {documentThemeProperties} from "../document-theme-options"
import {remapProposedAuthoredIds} from "../authored-identities"
import {readAIAuthoringReference, type AIAuthoringReferenceOptions} from "../ai-authoring-reference"
import {slideDeckFragment} from "../slide-authoring"

const nativeLayoutClasses = {board: boardClass, canvas: canvasClass, slides: slidesClass}

const applyAILayout = (body: HTMLElement, layout: DocumentLayoutMode) => {
  for(const [mode, className] of Object.entries(nativeLayoutClasses)) body.classList.toggle(className, layout === mode)
  if(!body.classList.length) body.removeAttribute("class")
}

const maximumAIHTMLLength = 1_000_000
const aiOnlyAttributes = new Set(["contenteditable", "spellcheck", "data-webwriter-editor-only"])
const aiHTMLInsertion = (tag: string) => {
  const capability = htmlElementCapabilities[tag as keyof typeof htmlElementCapabilities]
  return ["dialog", "hgroup", "iframe"].includes(tag) || Boolean(capability && !capability.intentionallyRestricted
    && capability.insertion !== "none" && !["style", "link", "base", "meta", "title", "object", "embed"].includes(tag))
}

/** A button is insertable only as a popup's toggle, the shape the Popup control makes (see ai-authoring.ts). */
const aiPopupToggle = (element: Element) => element.localName === "button" && !!element.getAttribute("popovertarget")
  && !!element.parentElement?.matches("span.ww-popup, div.ww-popup")

/** Problems an AI can fix itself, sent back so that it queues the change again. */
const authoringError = (problems: string[]) => new Error(`Use only what authors can set with WebWriter's controls, then queue the change again:\n- ${problems.join("\n- ")}`)

const checkedAIHTML = (html: unknown) => {
  if(typeof html !== "string") throw new TypeError("The replacement HTML must be a string")
  if(html.length > maximumAIHTMLLength) throw new RangeError("The proposed HTML is too large to apply safely")
  return html
}

function referencedAttachment(element: Element, attribute: string, value: string | null, files: AIAttachmentFile[]) {
  const name = attribute.toLowerCase()
  if(!/^(?:src|srcset|href|xlink:href|poster|data)$/i.test(name) || !value) return
  const reference = /^attachment:(.*)$/is.exec(value.trim())?.[1]
  if(reference === undefined) return
  let decoded = reference
  try { decoded = decodeURIComponent(reference) } catch { /* A literal percent is valid in a filename. */ }
  const file = (files.find(item => item.id === decoded)
    ?? files.find(item => item.file.name === reference)
    ?? files.find(item => item.file.name.toLowerCase() === decoded.toLowerCase()))?.file
  if(!file) throw new Error(files.length
    ? `No attached file matches ${JSON.stringify(value)}. Copy the reference of an attached file: ${files.map(item => JSON.stringify(item.file.name)).join(", ")}.`
    : `No files are attached in this conversation, so ${JSON.stringify(value)} names nothing.`)

  const html = element.namespaceURI === "http://www.w3.org/1999/xhtml"
  const svgImage = element.namespaceURI === "http://www.w3.org/2000/svg" && element.localName === "image"
  const tag = element.localName
  if(html && tag === "a" && name === "href") return {file, download: true}

  const mime = file.type
  const image = mime.startsWith("image/")
  const media = html && name === "src" && (
    tag === "img" && image || tag === "audio" && mime.startsWith("audio/") || tag === "video" && mime.startsWith("video/")
    || tag === "source" && /^(?:image|audio|video)\//.test(mime) || tag === "track" && mime === "text/vtt"
  )
  if(media || image && (html && tag === "video" && name === "poster" || svgImage && (name === "href" || name === "xlink:href"))) {
    return {file, download: false}
  }
  throw new Error(`The attachment ${JSON.stringify(file.name)} cannot be used for ${name} on <${tag}>. Offer it as a download with <a href="attachment:…" download>.`)
}

const serializeFragment = (fragment: DocumentFragment) => {
  const container = fragment.ownerDocument.createElement("div")
  container.append(fragment)
  return container.innerHTML
}

/** Realm-independent state transfer used when package changes reload the
 * iframe and, with it, the custom-element registry. */
/** Target words models use for the whole document instead of a read target ID. */
/** Operations on an element's own attributes or styles, which leave its content alone. */
const changesOwnProperties = (operation: AIChangeOperation) => operation.type === "set_styles" || operation.type === "set_attributes"
/** Plain declarations that mean a document theme option on BODY, which keeps only its background and the theme. */
const bodyThemeAliases: Partial<Record<string, string>> = {"font-family": "--ww-font-family", "font-size": "--ww-font-size", color: "--ww-text-color"}
/** BODY styles in the theme's terms; a declaration BODY would silently drop is refused, so a summary never claims it. */
const aiBodyStyles = (styles: Record<string, ElementStyleMutation>) => {
  const mapped: Record<string, ElementStyleMutation> = {}
  for(const [name, value] of Object.entries(styles)) {
    const alias = bodyThemeAliases[name.trim().toLowerCase()]
    if(alias && alias in styles) continue
    mapped[alias ?? name] = value
  }
  const refused = Object.keys(mapped).filter(name => name !== "background" && !name.startsWith("background-") && !documentThemeProperties.includes(name))
  if(refused.length) throw authoringError([`BODY styles take only background-color and the document theme (${documentThemeProperties.filter(name => name !== "background-color").join(", ")}), not ${refused.map(name => JSON.stringify(name)).join(", ")}. Style elements inside the body for anything else.`])
  return mapped
}
/** The document theme as set on BODY; theme accents are kept on the root element, where set_styles on BODY puts them. */
const aiDocumentTheme = () => Object.fromEntries(documentThemeProperties.flatMap(name => {
  const value = document.body.style.getPropertyValue(name).trim() || document.documentElement.style.getPropertyValue(name).trim()
  return value ? [[name, value]] : []
}))
const wholeDocumentTarget = /^\s*(?:body|head|html|document)?\s*$/i
const canHighlightAIEditTarget = (target: Element) => target !== target.ownerDocument.body && !isViewportDocument(target)

export class StateFeature extends EditorFeature {
  private readonly aiReadPrefix = crypto.randomUUID()
  private aiReadSequence = 0
  private readonly aiTargets = new Map<string, {node: Node, parent: Node | null, html: string, complete: boolean, layout: DocumentLayoutMode, title?: string, titleOnly?: boolean, bodyBoundary?: boolean, firstChild?: Node | null, lastChild?: Node | null}>()
  private readonly aiRanges = new Map<string, {range: Range, html: string, identity: Set<Node>}>()
  private activeAIEditId: string | null = null
  private aiEditSequence = 0
  private readonly aiEditMarkers = new Map<string, {name: string, locations?: RelativePosition[]}>()
  private readonly aiPulseTimers = new Map<Element, {editId: string, timer: ReturnType<typeof setTimeout>}>()
  private readonly aiEditResults = new Map<string, {scope: "document" | "selection" | "operations", removedUnsafeItems: number}>()
  private reviewToolbar: HTMLElement | null = null
  private aiPreview: DOMChangePreview | null = null
  private validateAIReview?: ValidateDOMPreview
  private readonly aiPreviewAssets = new Map<Blob, string>()
  private htmlEditRange: Range | null = null
  private htmlEditSnapshot: string | null = null
  private htmlEditIdentity = new Set<Node>()
  private htmlEditPending = false
  private readonly htmlEditTargets = new Set<HTMLElement>()
  private readonly htmlEditLock = {}

  private aiHTML(node: Node, contents = false): string {
    const range = document.createRange()
    if(contents || node === document.body) range.selectNodeContents(node)
    else range.selectNode(node)
    return this.serializeHTMLRange(range)
  }

  private aiTarget(node: Node, complete = true, options: {titleOnly?: boolean, bodyBoundary?: boolean, saveHTML?: boolean} = {}) {
    const id = `${this.aiReadPrefix}/${++this.aiReadSequence}`
    this.aiTargets.set(id, {
      node, parent: node.parentNode, html: options.saveHTML === false ? "" : this.aiHTML(node), complete, layout: documentLayoutMode(), titleOnly: options.titleOnly,
      bodyBoundary: options.bodyBoundary,
      ...(options.bodyBoundary ? {firstChild: document.body.firstChild, lastChild: document.body.lastChild} : {}),
      ...(node === document.body ? {title: this.editor.features.head.title} : {}),
    })
    if(this.aiTargets.size > 1000) this.aiTargets.delete(this.aiTargets.keys().next().value!)
    return id
  }

  /**
   * `ownProperties` is for changes to the element's own attributes or styles, which do not depend on its content: any
   * read of the element identifies it, also one whose HTML was cut off or has changed since, and any BODY target.
   */
  private resolveAITarget(id: string, verify = false, allowTitleOnly = false, bodyBoundaryPosition?: "append" | "prepend", ownProperties = false) {
    const target = this.aiTargets.get(id)
    if(!target) throw new Error(`Unknown target ${JSON.stringify(id)}: copy a target ID that a read or inspection returned in this turn, or omit target to read the whole BODY`)
    const ownBody = ownProperties && target.node === document.body
    if(target.titleOnly && !allowTitleOnly && !ownBody) throw new Error("This title-only target can be used only with set_document_title")
    if(target.bodyBoundary && !bodyBoundaryPosition && !ownBody) throw new Error("This BODY boundary target supports only insert_html with append or prepend")
    if(!document.body.contains(target.node) || target.node.parentNode !== target.parent
      || verify && (!target.complete && !ownProperties && !(bodyBoundaryPosition && target.bodyBoundary) || documentLayoutMode() !== target.layout
        || target.bodyBoundary && target.node === document.body && (bodyBoundaryPosition === "append" && target.lastChild !== document.body.lastChild || bodyBoundaryPosition === "prepend" && target.firstChild !== document.body.firstChild)
        || !target.titleOnly && !target.bodyBoundary && !ownProperties && this.aiHTML(target.node) !== target.html)) {
      throw new Error("The target changed or the read was incomplete; read the current target again")
    }
    const atomic = atomicEditingContainer(target.node, this.editor.schema)
    if(atomic && atomic !== target.node) throw new Error("Widget internals are atomic; target the widget host")
    return target.node
  }

  private aiNodeInfo(node: Node, complete = false) {
    const element = node instanceof Element ? node : null
    return {
      target: this.aiTarget(node, complete, {saveHTML: complete}),
      nodeType: node.nodeType,
      tagName: element?.localName ?? null,
      namespaceURI: element?.namespaceURI ?? null,
      text: (node.textContent ?? "").slice(0, 200),
      childCount: node.childNodes.length,
      atomic: Boolean(element && atomicEditingContainer(element, this.editor.schema) === element),
    }
  }

  private aiBoundaryInfo(node: Node | null) {
    if(!node) return null
    const element = node instanceof Element ? node : null
    return {
      nodeType: node.nodeType,
      tagName: element?.localName ?? null,
      text: (node.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 120),
      childCount: node.childNodes.length,
      atomic: Boolean(element && atomicEditingContainer(element, this.editor.schema) === element),
    }
  }

  /** Selected text the author left in the document, so that a request about "this" is read as being about it. */
  private aiSelectionOverview() {
    const selection = document.getSelection()
    const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
    if(!range || range.collapsed || !document.body.contains(range.commonAncestorContainer)) return {}
    const text = range.toString().replace(/\s+/g, " ").trim()
    if(!text) return {}
    return {selectedText: {
      text: text.length > 300 ? `${text.slice(0, 299)}…` : text,
      note: "The author selected this before asking. A request about this, these lines, the selection or the marked text means it: read it with read_current_selection and change only it.",
    }}
  }

  private readAIDocument(options: AIReadDocumentOptions) {
    if(options.mode !== undefined && !["html", "outline", "head", "boundary"].includes(options.mode)) throw new TypeError("Unknown document read mode")
    if(options.includeHead !== undefined && typeof options.includeHead !== "boolean") throw new TypeError("includeHead must be boolean")
    // Models that fill every parameter send an empty target, or a word such as BODY, HEAD or document, for the whole body.
    // Head and boundary reads concern the whole document, so a target sent along with them is ignored.
    const node = options.target === undefined || wholeDocumentTarget.test(options.target) || options.mode === "head" || options.mode === "boundary"
      ? document.body : this.resolveAITarget(options.target)
    const outline = options.mode === "outline"
    const headOnly = options.mode === "head"
    const layout = documentLayoutWithPackages(document.body, this.editor.features.dependency.installedPackages)
    const {offset, limit} = aiPage(options, outline ? 50 : 200000)
    if(headOnly) {
      const target = this.aiTarget(document.body, true, {titleOnly: true, saveHTML: false})
      const head = this.editor.features.head.state()
      const language = document.documentElement.getAttribute("lang")?.trim()
      const theme = aiDocumentTheme()
      return {target, mode: "head", layout, head: {title: head.title, description: head.description, keywords: head.keywords, author: head.author, language: head.language}, headWritable: ["title"], ...(language ? {language} : {}), ...(Object.keys(theme).length ? {theme} : {})}
    }
    if(options.mode === "boundary") {
      return {
        target: this.aiTarget(document.body, false, {bodyBoundary: true, saveHTML: false}),
        mode: "boundary", nodeType: Node.ELEMENT_NODE, tagName: "body", htmlScope: "contents",
        layout, childCount: document.body.childNodes.length,
        firstChild: this.aiBoundaryInfo(document.body.firstChild), lastChild: this.aiBoundaryInfo(document.body.lastChild),
      }
    }
    const html = outline ? "" : this.aiHTML(node)
    const children = outline && !(node instanceof Element && atomicEditingContainer(node, this.editor.schema) === node) ? Array.from(node.childNodes) : []
    const total = outline ? children.length : html.length
    const nextOffset = offset + limit < total ? offset + limit : undefined
    // The language that content in this document is written in, which the authoring guide asks for.
    const language = document.documentElement.getAttribute("lang")?.trim()
    return {
      target: this.aiTarget(node, !outline && offset === 0 && nextOffset === undefined),
      nodeType: node.nodeType, tagName: node instanceof Element ? node.localName : null,
      htmlScope: node === document.body ? "contents" : "node",
      layout,
      ...(language ? {language} : {}),
      ...(outline ? {nodes: children.slice(offset, offset + limit).map(child => this.aiNodeInfo(child))}
        : {html: html.slice(offset, offset + limit)}),
      offset, total, nextOffset, truncated: offset > 0 || nextOffset !== undefined,
      ...(options.includeHead && node === document.body ? {review: aiDocumentReviewFacts(document.body, this.editor.features.dependency.installedPackages)} : {}),
      ...(options.includeHead ? {head: (() => { const {title, description, keywords, author, language} = this.editor.features.head.state(); return {title, description, keywords, author, language} })(), headWritable: ["title"]} : {}),
      ...(options.includeHead && node === document.body && Object.keys(aiDocumentTheme()).length ? {theme: aiDocumentTheme()} : {}),
    }
  }

  private inspectAIElements(options: AIInspectOptions) {
    const {offset, limit} = aiPage(options)
    if(options.selector !== undefined && (typeof options.selector !== "string" || options.selector.length > 1000)) throw new TypeError("Provide a bounded CSS selector")
    if(options.text !== undefined && (typeof options.text !== "string" || options.text.length > 300 || !options.text.trim())) throw new TypeError("Provide a nonblank text search of up to 300 characters")
    if(options.targets !== undefined && (!Array.isArray(options.targets) || options.targets.length > 50 || options.targets.some(id => typeof id !== "string"))) throw new TypeError("Provide up to 50 target IDs")
    const properties = options.properties ?? []
    if(!Array.isArray(properties) || properties.length > 50 || properties.some(name => typeof name !== "string" || name.length > 100)) throw new TypeError("Provide up to 50 CSS property names")
    if(!options.targets && !options.selector && !options.text) throw new TypeError("Provide target IDs, a CSS selector, or text to find")
    const searchable = "h1,h2,h3,h4,h5,h6,p,blockquote,pre,li,dt,dd,summary,th,td,caption,figcaption"
    // A selector can also name the body itself, whose styles set the whole document's look.
    const nodes = options.targets ? options.targets.map(id => this.resolveAITarget(id))
      : [...options.selector && document.body.matches(options.selector) ? [document.body] : [], ...document.body.querySelectorAll(options.selector ?? searchable)]
    const normalizeText = (text: string) => text.replace(/\s+/gu, " ").trim().toLowerCase()
    const text = options.text ? normalizeText(options.text) : ""
    const elements = nodes.filter((node): node is Element => node instanceof Element
      && (!atomicEditingContainer(node, this.editor.schema) || atomicEditingContainer(node, this.editor.schema) === node)
      && (!text || normalizeText(node.textContent ?? "").includes(text)))
    return {
      elements: elements.slice(offset, offset + limit).map(element => {
        const html = this.aiHTML(element)
        const clone = cloneWithoutEditorMarkers(element, false, {inert: true})
        return {
          ...this.aiNodeInfo(element, html.length <= 10000),
          html: html.slice(0, 10000), truncated: html.length > 10000,
          attributes: Object.fromEntries(Array.from(clone.attributes, attr => [attr.name, attr.value])),
          style: this.editor.features.manipulation.getStyleState(properties, element, false),
        }
      }),
      total: elements.length, nextOffset: offset + limit < elements.length ? offset + limit : undefined,
    }
  }

  /** Complete configured widget hosts for package-level preflight. Resolve each
   * ID in the live target map and coalesce different IDs that name one host. */
  private readAIWidgetAttributeEdits(operations: AIChangeOperation[]) {
    const configured = new Map<Element, Element>()
    for(const operation of operations) {
      if(operation.type !== "set_attributes") continue
      const target = this.resolveAITarget(operation.target, true, false, undefined, true)
      if(!(target instanceof Element) || !this.editor.features.widget.isWidget(target)) continue
      let copy = configured.get(target)
      if(!copy) {
        copy = cloneInert(target, true)
        configured.set(target, copy)
      }
      for(const [name, value] of Object.entries(operation.attributes)) {
        this.editor.features.manipulation.setAuthoredElementAttribute(copy, name, value)
      }
    }
    return {widgets: [...configured.values()].map(widget => widget.outerHTML)}
  }

  private aiInsertionRange(target: Node, position: AIInsertPosition) {
    const range = target.ownerDocument!.createRange()
    if(position === "before" || position === "after") {
      if(target === document.body) throw new Error("Cannot insert outside the document body")
      range.selectNode(target)
      range.collapse(position === "before")
    }
    else if(position === "prepend" || position === "append") {
      if(!(target instanceof Element)) throw new Error("Insert beside a text node, not inside it")
      if(atomicEditingContainer(target, this.editor.schema) === target) throw new Error(`<${target.localName}> is edited as one unit: insert before or after it, or, to change what it contains, replace the whole element with replace_html${target.localName.includes("-") ? " using its package's documented markup" : ""}`)
      range.selectNodeContents(target)
      range.collapse(position === "prepend")
    }
    else throw new TypeError("Choose before, after, prepend, or append")
    return range
  }

  private assertLayoutChildren(parent: Element, children: readonly Node[]) {
    if(!this.editor.schema.allowsLayoutChange(parent, children)) {
      throw new Error("The change would break the document layout. Use the layout's container elements and keep their required children.")
    }
  }

  private assertLayoutReplacement(range: Range, nodes: readonly Node[]) {
    const parent = range.startContainer
    if(parent === range.endContainer && parent instanceof Element) {
      const children = Array.from(parent.childNodes)
      this.assertLayoutChildren(parent, [
        ...children.slice(0, range.startOffset),
        ...nodes,
        ...children.slice(range.endOffset),
      ])
    }
    else if(!this.editor.features.board.allowsSelection(range) || !this.editor.positioning.allowsSelection(range)) {
      throw new Error("Select content within one layout item before replacing it.")
    }
  }

  private aiFragment(html: string | DocumentFragment, range: Range, availableWidgets: string[],
    context = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement!, checking = false, preserved = new WeakSet<Element>(), vocabulary = authoredVocabulary(document.body)) {
    const fragment = typeof html === "string" ? parseAIFragment(checkedAIHTML(html), context) : html
    const existing = cloneRangeContents(range)
    this.editor.clearEditingArtifacts(existing)
    const retainedElements = Array.from(existing.querySelectorAll("*"))
    const removedItems: string[] = []
    if(stripActiveContent(fragment, {allowIframes: true, removeClass: name => name.startsWith("◆"), removeAttribute: attr => aiOnlyAttributes.has(attr.name.toLowerCase()), onRemove: item => removedItems.push(item)})) {
      const items = [...new Set(removedItems)]
      throw new Error(`The proposed HTML contains unsupported active content or editor attributes: ${items.slice(0, 6).join(", ")}${items.length > 6 ? ", …" : ""}. Remove them and retry`)
    }
    if(flattenDocumentSections(fragment, context) && checking) {
      throw new Error("Remove generic section, div, article and other wrappers from the proposal. Their styles and layout will be stripped. Use direct content siblings or the native layouts in read_editor_capabilities.")
    }
    // A paragraph, heading or caption holds only text and inline elements; blocks inside it would break apart.
    const phrasingHost = context.closest("p, h1, h2, h3, h4, h5, h6, pre, dt")
    const block = phrasingHost && fragment.querySelector("p, div, section, article, aside, header, footer, nav, main, ul, ol, table, figure, blockquote, details, pre, hr, h1, h2, h3, h4, h5, h6")
    if(phrasingHost && block) throw new Error(`<${block.localName}> cannot go inside <${phrasingHost.localName}>, which holds only text and inline elements. To turn the content into a list, heading or other block, replace the whole <${phrasingHost.localName}> with replace_html`)
    const visit = (root: ParentNode, widgetContract = false) => {
      for(const element of Array.from(root.children)) {
        const existingIndex = retainedElements.findIndex(authored => authored.isEqualNode(element))
        if(existingIndex >= 0) { preserved.add(element); retainedElements.splice(existingIndex, 1) }
        else if(element.namespaceURI === "http://www.w3.org/1999/xhtml") {
          const role = layoutPrimitive(element)
          if(role === "slideNavigation" || role === "slideDirections") {
            const message = "The editor builds Slides navigation. Supply only the authored slide items."
            throw new AIValidationError({code: "invalid_layout", operationIndex: null, element: element.localName, message, suggestion: message})
          }
          if(element.hasAttribute("is")) throw new Error("Customized built-in elements are not available for AI insertion")
          if(element.localName.includes("-")) {
            if(!availableWidgets.includes(element.localName) || !customElements.get(element.localName)) throw new Error(`Widget ${element.localName} is unavailable or undocumented in this turn; read its package with read_widget_reference first (list_widgets finds the package), or use native HTML`)
          }
          // The section tags that survived flattening are layout or popup parts.
          else if(!widgetContract && !aiHTMLInsertion(element.localName) && !aiPopupToggle(element) && !isDocumentSectionName(element.localName)) throw new Error(`AI insertion of <${element.localName}> is unavailable; read editor capabilities and choose a supported element`)
        }
        const publicContent = widgetContract || availableWidgets.includes(element.localName)
        if(element.localName === "template") visit((element as HTMLTemplateElement).content, publicContent)
        else visit(element, publicContent)
      }
    }
    visit(fragment)
    const problems = aiAuthoringProblems(fragment, vocabulary)
    if(problems.length) throw authoringError(problems)
    return fragment
  }

  /** Coordinates and sizes of what a proposal places in the current Canvas or Slides; items it keeps unchanged keep theirs. */
  private aiFreeLayoutProblem(fragment: DocumentFragment, range: Range) {
    const packages = this.editor.features.dependency.installedPackages
    const mode = documentLayoutWithPackages(document.body, packages)
    if(mode !== "slides" && mode !== "canvas") return
    const existing = cloneRangeContents(range)
    this.editor.clearEditingArtifacts(existing)
    const replaced = Array.from(existing.querySelectorAll("*"))
    const parent = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
    const layout = legacyLayoutFor(mode, packages)
    const host = getDocumentRoot()
    const directSurface = layout?.host === host.localName && (mode === "canvas" ? parent === host
      : parent?.parentElement === host && layout.page === parent.localName)
    return freeLayoutProblem(fragment, mode, parent, item => replaced.some(old => old.isEqualNode(item)), directSurface)
  }

  private prepareAIOperations(operations: AIChangeOperation[], availableWidgets: string[], checking = false, attachmentFiles: AIAttachmentFile[] = [], preserveTitle = false) {
    validateAIChangeOperations(operations)
    if(JSON.stringify(operations).length > maximumAIHTMLLength) throw new RangeError("The proposed operation batch is too large")
    if(!Array.isArray(availableWidgets) || availableWidgets.some(tag => typeof tag !== "string")) throw new TypeError("Invalid widget capabilities")
    if(!Array.isArray(attachmentFiles) || attachmentFiles.some(item => typeof item?.id !== "string" || !(item.file instanceof File))) {
      throw new TypeError("Invalid attachment files")
    }
    // Filename references from earlier chat turns resolve to the most recent file.
    const files = attachmentFiles.slice().reverse()
    const downloads = new Map<File, Blob>()
    const attachmentURL = ({file, download}: {file: File, download: boolean}) => {
      if(download && !downloads.has(file)) downloads.set(file, attachmentDownloadBlob(file))
      const blob = download ? downloads.get(file)! : file
      let url = this.aiPreviewAssets.get(blob)
      if(!url) {
        url = URL.createObjectURL(blob)
        this.aiPreviewAssets.set(blob, url)
      }
      return url
    }
    const prepareSources = (fragment: DocumentFragment) => {
      const updates: Array<() => void> = []
      const visit = (root: DocumentFragment) => {
        for(const element of root.querySelectorAll("*")) {
          for(const attribute of element.attributes) {
            const asset = referencedAttachment(element, attribute.name, attribute.value, files)
            if(!asset) continue
            updates.push(() => {
              if(asset.download && !element.getAttribute("download")) element.setAttribute("download", asset.file.name)
              attribute.value = attachmentURL(asset)
            })
          }
          if(element instanceof HTMLTemplateElement) visit(element.content)
        }
      }
      visit(fragment)
      return () => updates.forEach(update => update())
    }
    const invalidated = new Set<Node>()
    const targets = new Set<Node>()
    const resolve = (id: string, boundaryPosition?: "append" | "prepend", ownProperties = false) => {
      const node = this.resolveAITarget(id, true, false, boundaryPosition, ownProperties)
      if([...invalidated].some(previous => previous === node || previous.contains(node))) {
        throw new Error(`Operations overlap: one targets <${node.nodeName.toLowerCase()}>, which an earlier operation of this batch replaces, removes or moves (or it lies inside that element). Make one operation that writes that element's final HTML instead`)
      }
      targets.add(node)
      return node
    }
    const draft = new AIValidationDraft(this.editor.schema)
    const preserved = new WeakSet<Element>()
    let vocabulary: ReturnType<typeof authoredVocabulary> | undefined
    const authoringVocabulary = () => vocabulary ??= authoredVocabulary(document.body)
    const prepare = (operation: AIChangeOperation) => {
      if(!operation || typeof operation !== "object") throw new TypeError("Invalid document operation")
      if(operation.type === "replace_selection") {
        const saved = this.aiRanges.get(operation.selectionId)
        if(!saved || saved.html.length > 100000 || !saved.range.startContainer.isConnected || !saved.range.endContainer.isConnected
          || [...saved.identity].some(node => !node.isConnected) || this.serializeHTMLRange(saved.range) !== saved.html) throw new Error("The saved selection changed; read the current selection again")
        const range = saved.range.cloneRange()
        for(const endpoint of [range.startContainer, range.endContainer]) {
          if(atomicEditingContainer(endpoint, this.editor.schema)) throw new Error("Select the whole atomic element before replacing it")
          if([...invalidated].some(node => node.contains(endpoint))) throw new Error("Operations overlap the saved selection")
        }
        const fragment = this.aiFragment(operation.html, range, availableWidgets, undefined, checking, preserved, authoringVocabulary())
        const applySources = prepareSources(fragment)
        const layoutProblem = this.aiFreeLayoutProblem(fragment, range)
        if(layoutProblem) throw new AIValidationError({code: "invalid_layout", operationIndex: draft.index, element: null, message: layoutProblem, suggestion: layoutProblem})
        if(range.startContainer !== range.endContainer && (!this.editor.features.board.allowsSelection(range) || !this.editor.positioning.allowsSelection(range))) {
          throw new Error("Select content within one layout item before replacing it.")
        }
        saved.identity.forEach(node => invalidated.add(node))
        const fallback = range.commonAncestorContainer
        targets.add(fallback)
        draft.replaceRange(range, fragment, preserved)
        return () => {
          if(!range.startContainer.isConnected || !range.endContainer.isConnected
            || [...saved.identity].some(node => !node.isConnected) || this.serializeHTMLRange(range) !== saved.html) throw new Error("An earlier operation changed the saved selection; combine the overlapping changes")
          const nodes = Array.from(fragment.childNodes)
          applySources()
          range.deleteContents()
          remapProposedAuthoredIds(fragment, document, this.editor.features.widget.isWidget)
          range.insertNode(fragment)
          nodes.forEach(node => targets.add(node))
        }
      }
      if(operation.type === "set_document_title") {
        if(this.resolveAITarget(operation.target, true, true) !== document.body) throw new Error("set_document_title needs a current BODY target from a document or head read")
        const head = this.editor.features.head
        if(this.aiTargets.get(operation.target)?.title !== head.title) throw new Error("The document title changed; read the current document again")
        if(preserveTitle && operation.text.trim() !== head.title) throw protectedTitleError(draft.index, "title")
        return () => head.writeTitle(operation.text.trim())
      }
      const target = resolve(operation.target, operation.type === "insert_html" ? operation.position === "append" || operation.position === "prepend" ? operation.position : undefined : undefined,
        changesOwnProperties(operation))
      if(operation.type === "set_text") {
        if(typeof operation.text !== "string" || operation.text.length > maximumAIHTMLLength) throw new TypeError("Provide bounded replacement text")
        if(target === document.body || target instanceof Element && (target.children.length || atomicEditingContainer(target, this.editor.schema))) throw new Error("set_text needs a text node or a text-only native element")
        draft.edit([target instanceof Element ? target : target.parentElement!], () => {
          const copy = draft.copy(target)
          copy.textContent = operation.text
          draft.touch(copy)
        })
        return () => { target.textContent = operation.text }
      }
      if(operation.type === "set_attributes") {
        if(!(target instanceof Element) || !operation.attributes || typeof operation.attributes !== "object" || Array.isArray(operation.attributes)) throw new TypeError("Provide an element and authored attributes")
        const clone = cloneInert(target)
        const attachments = new Map<string, NonNullable<ReturnType<typeof referencedAttachment>>>()
        if(target.localName.includes("-") && !availableWidgets.includes(target.localName)) throw new Error("Read this widget's package with read_widget_reference before configuring it")
        for(const [name, value] of Object.entries(operation.attributes)) {
          if(value !== null && typeof value !== "string" || name === "style") throw new TypeError("Use strings/null for attributes and set_styles for CSS")
          this.editor.features.manipulation.setAuthoredElementAttribute(clone, name, value)
          const asset = referencedAttachment(target, name, value, files)
          if(asset) attachments.set(name, asset)
        }
        const problems = aiAttributeProblems(clone, authoringVocabulary(), Object.keys(operation.attributes).map(name => name.toLowerCase()))
        if(problems.length) throw authoringError(problems)
        draft.edit([target === document.body ? target : target.parentElement!], () => {
          const copy = draft.copy(target)
          for(const [name, value] of Object.entries(operation.attributes)) this.editor.features.manipulation.setAuthoredElementAttribute(copy, name, value)
          draft.touch(copy)
          if(target !== document.body && (this.editor.schema.isContentValid(target.parentElement!)
            || Object.keys(operation.attributes).some(name => name in (this.editor.schema.get(target).requiredAttributes ?? {})))) draft.touch(copy.parentElement)
        })
        return () => {
          for(const [name, value] of Object.entries(operation.attributes)) {
            const asset = attachments.get(name)
            this.editor.features.manipulation.setAuthoredElementAttribute(target, name, asset ? attachmentURL(asset) : value)
          }
          const download = [...attachments.values()].find(asset => asset.download)
          if(download && !target.getAttribute("download")) target.setAttribute("download", download.file.name)
        }
      }
      if(operation.type === "set_styles") {
        // A widget host's own box can be styled like any element; configuring the widget is what needs its reference.
        if(!(target instanceof Element)) throw new TypeError("Styles need an element target")
        const styles = target === document.body ? aiBodyStyles(operation.styles) : operation.styles
        const entries = this.editor.features.manipulation.validateElementStyles(styles)
        const used = authoringVocabulary().properties
        const unsettable = entries.filter(entry => entry.value !== null && !authorSettableStyleProperty(entry.name) && !used.has(entry.name))
        if(unsettable.length) throw authoringError(unsettable.map(entry => `style "${entry.name}": the Style drawer does not offer this property; use one it offers (read_editor_capabilities topic styles) or leave it out.`))
        const fragment = getInertDocument().createDocumentFragment()
        const probe = getInertDocument().createElement("div")
        for(const {name, value, priority} of entries) if(value !== null) probe.style.setProperty(name, value, priority)
        fragment.append(probe)
        if(stripActiveContent(fragment)) throw new Error("Unsupported active CSS in proposal")
        if(target !== document.body && (preserveTitle && target.closest("h1")
          || documentLayoutMode() === "slides" || documentLayoutMode() === "canvas")) {
          draft.edit([target.parentElement!], () => {
            const copy = draft.copy(target) as HTMLElement
            for(const {name, value, priority} of entries) {
              if(value === null) copy.style.removeProperty(name)
              else copy.style.setProperty(name, value, priority)
            }
            draft.touch(copy)
            draft.touch(copy.parentElement)
          })
        }
        return () => {
          if(!document.body.contains(target)) throw new Error("The style target is unavailable")
          this.editor.features.manipulation.setElementStyles(target, styles)
        }
      }
      if(operation.type === "remove") {
        if(target === document.body) throw new Error("Cannot remove the document body")
        draft.edit([target.parentElement!], () => {
          const copy = draft.copy(target)
          draft.touch(copy.parentElement)
          copy.parentNode!.removeChild(copy)
        })
        invalidated.add(target)
        targets.add(target.parentNode!)
        return () => target.parentNode!.removeChild(target)
      }
      if(operation.type === "move") {
        if(target === document.body) throw new Error("Cannot move the document body")
        const destination = resolve(operation.destination)
        if(target === destination || target.contains(destination)) throw new Error("Cannot move a node into itself")
        const destinationRange = this.aiInsertionRange(destination, operation.position)
        draft.edit([target.parentElement!, destinationRange.startContainer as Element], () => {
          const copy = draft.copy(target)
          draft.touch(copy.parentElement)
          const insertion = this.aiInsertionRange(draft.copy(destination), operation.position)
          draft.touch(insertion.startContainer)
          insertion.insertNode(copy)
          draft.touch(copy)
        })
        invalidated.add(target)
        return () => {
          const current = this.aiInsertionRange(destination, operation.position)
          current.insertNode(target)
        }
      }
      if(operation.type === "insert_widget") throw new Error("Resolve the widget package before previewing")
      if(!["insert_html", "replace_html", "replace_document"].includes(operation.type)) throw new TypeError("Unsupported document operation")
      let range: Range
      let source: string | DocumentFragment
      if(operation.type === "insert_html") {
        range = this.aiInsertionRange(target, operation.position)
        source = operation.html
      }
      else {
        if(operation.type === "replace_document" && target !== document.body) throw new Error("replace_document needs the BODY target returned by read_current_document without a target; to replace one element, use replace_html with that element's target")
        if(operation.type === "replace_html" && target === document.body) throw new Error("replace_html replaces one element, never BODY. To add content, use insert_html with the BODY target and position append, or before/after an element you read, and keep the existing content. To change existing elements, use replace_html on each of them. Use replace_document only when the request asks to rewrite the whole document")
        range = document.createRange()
        if(target === document.body) range.selectNodeContents(target)
        else range.selectNode(target)
        invalidated.add(target)
        source = operation.type === "replace_document" && "slides" in operation && operation.slides
          ? slideDeckFragment(operation.slides) : operation.html
      }
      const layout = operation.type === "replace_document" ? operation.layout : undefined
      const previousLayout = documentLayoutMode()
      const changingLayout = layout !== undefined && layout !== previousLayout
      if(changingLayout && getDocumentRoot() !== document.body) throw new Error("A custom document template owns this document's layout")
      const proposedBody = changingLayout ? document.implementation.createHTMLDocument("").body : undefined
      if(proposedBody) applyAILayout(proposedBody, layout!)
      let fragment = this.aiFragment(source, range, availableWidgets, proposedBody, checking, preserved, authoringVocabulary())
      const layoutProblem = layout ? generatedLayoutProblem(fragment, layout) : this.aiFreeLayoutProblem(fragment, range)
      if(layoutProblem) throw new AIValidationError({code: "invalid_layout", operationIndex: draft.index, element: null, message: layoutProblem, suggestion: layoutProblem})
      const packages = this.editor.features.dependency.installedPackages
      let layoutWidget = false
      if(layout && legacyLayoutFor(layout, packages)) {
        // Validate the request's layout markup first, then project that same
        // fragment into the installed package's authored form for both
        // preview validation and the live undoable mutation.
        const proposed = document.implementation.createHTMLDocument("")
        applyAILayout(proposed.body, layout)
        proposed.body.append(fragment)
        layoutWidget = migrateLegacyLayout(proposed, packages)
        fragment = proposed.createDocumentFragment()
        fragment.append(...Array.from(proposed.body.childNodes))
      }
      const layoutInDOM = layoutWidget ? "document" : layout
      const applySources = prepareSources(fragment)
      draft.edit([range.startContainer as Element], () => {
        const copy = draft.copy(target)
        const dest = operation.type === "insert_html" ? this.aiInsertionRange(copy, operation.position) : draft.document.createRange()
        if(operation.type === "replace_document") {
          if(layoutInDOM) applyAILayout(draft.document.body, layoutInDOM)
          dest.selectNodeContents(copy)
        }
        else if(operation.type === "replace_html") dest.selectNode(copy)
        draft.touch(dest.startContainer)
        dest.deleteContents()
        dest.insertNode(draft.inserted(fragment, preserved))
      })
      return () => {
        const nodes = Array.from(fragment.childNodes)
        const current = operation.type === "insert_html"
          ? this.aiInsertionRange(target, operation.position) : document.createRange()
        if(operation.type === "replace_document") current.selectNodeContents(target)
        else if(operation.type === "replace_html") current.selectNode(target)
        if(proposedBody || layoutWidget) {
          if(documentLayoutMode() !== previousLayout || getDocumentRoot() !== document.body) throw new Error("The document layout changed; read the current document again")
          applyAILayout(document.body, layoutInDOM!)
          if(layoutWidget) {
            if(previousLayout !== "document") removePortableLayoutStyles(document, previousLayout)
            ensureViewportDocumentStyles(document)
          }
        }
        applySources()
        current.deleteContents()
        remapProposedAuthoredIds(fragment, document, this.editor.features.widget.isWidget)
        current.insertNode(fragment)
        if(operation.type === "replace_document" && documentLayoutMode() === "slides") this.editor.features.slides.ensureContent()
        nodes.forEach(node => targets.add(node))
      }
    }
    const prepared = operations.map((operation, index) => {
      draft.index = index
      try { return prepare(operation) }
      catch(error) {
        const node = "target" in operation && this.aiTargets.get(operation.target)?.node
        throw new AIValidationError(aiValidationDiagnostic(error, index, node instanceof Element ? node.localName : null))
      }
    })
    const validate = draft.run(availableWidgets, preserveTitle)
    return () => {
      prepared.forEach(apply => apply())
      validate?.()
      return {scope: "operations" as const, removedUnsafeItems: 0, validate, nodes: [...targets].filter(node => document.body.contains(node))}
    }
  }

  get isHTMLSelectionEditPending() {
    return this.htmlEditPending
  }

  allowsActionDuringHTMLSelectionEdit(type: string) {
    return !this.htmlEditPending || [
      "setHTMLSelectionEditPending",
      "applyHTMLSelectionEdit",
      "discardHTMLSelectionEdit",
    ].includes(type)
  }

  private elementAtPath(path: number[] | undefined) {
    if(!path) return null
    const node = nodeAtPath(document.body, path)
    return node instanceof Element ? node : node?.parentElement ?? null
  }

  /** The nearest authored element which can serve as an HTML-editing root.
   * Mark-drawer wrappers are formatting belonging to their containing root. */
  private htmlSelectionRoot(node: Node | null) {
    let element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node as Element | null
    while(element && isMarkElement(element)) element = element.parentElement
    return element
  }

  private selectedHTMLRange(fallbackPath?: number[]) {
    // Captured widgets and selected sections are owned independently of the
    // native range, which may still hold a caret beside or inside them.
    const {captureSelectedElement, selectedSectionElement} = this.editor.features.selection
    const owned = captureSelectedElement ?? selectedSectionElement
    if(owned) {
      const range = document.createRange()
      range.selectNode(owned)
      return range
    }
    const selection = document.getSelection()
    const hasSelection = Boolean(selection?.rangeCount && selection.anchorNode
      && document.body.contains(selection.anchorNode))
    if(hasSelection) {
      const range = selection!.getRangeAt(0).cloneRange()
      if(!range.collapsed) return range
      const container = this.htmlSelectionRoot(range.startContainer)
      if(container && container !== document.body && document.body.contains(container)) {
        range.selectNode(container)
        return range
      }
    }

    const fallback = this.htmlSelectionRoot(this.elementAtPath(fallbackPath))
    const range = document.createRange()
    if(fallback && fallback !== document.body && document.body.contains(fallback)) range.selectNode(fallback)
    else range.selectNodeContents(document.body)
    return range
  }

  private serializeHTMLRange(range: Range) {
    const fragment = cloneRangeContents(range)
    this.editor.clearEditingArtifacts(fragment)
    return serializeFragment(fragment)
  }

  private isCurrentHTMLSelection(range: Range) {
    if(!range.startContainer.isConnected || !range.endContainer.isConnected) return false
    for(const node of this.htmlEditIdentity) if(!node.isConnected) return false
    return this.htmlEditSnapshot === this.serializeHTMLRange(range)
  }

  private pendingHTMLTargets(range: Range) {
    const exactChild = range.startContainer === range.endContainer
      && range.startContainer instanceof Element
      && range.endOffset === range.startOffset + 1
      ? range.startContainer.childNodes.item(range.startOffset)
      : null
    if(exactChild instanceof HTMLElement) return [exactChild]
    const common = range.commonAncestorContainer instanceof HTMLElement
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement
    if(common && common !== document.body) return [common]
    const children = Array.from(document.body.children).filter(element => {
      try {
        return range.intersectsNode(element)
      }
      catch {
        return false
      }
    }) as HTMLElement[]
    return children.length ? children : [document.body]
  }

  private markHTMLSelectionPending() {
    const range = this.htmlEditRange
    if(!range) throw new Error("HTML selection editing has not started")
    this.pendingHTMLTargets(range).forEach(target => {
      setPresentationState(target, "html-source-pending")
      this.htmlEditTargets.add(target)
    })
    setPresentationState(document.documentElement, "html-source-review-active")
    this.editor.lockEditing(this.htmlEditLock)
    this.htmlEditPending = true
  }

  private clearHTMLSelectionPending() {
    this.htmlEditTargets.forEach(target => {
      clearPresentationState(target, "html-source-pending")
    })
    this.htmlEditTargets.clear()
    clearPresentationState(document.documentElement, "html-source-review-active")
    this.editor.unlockEditing(this.htmlEditLock)
    this.htmlEditPending = false
  }

  private restoreHTMLRange() {
    const range = this.htmlEditRange
    if(!range?.startContainer.isConnected || !range.endContainer.isConnected) return false
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
    return true
  }

  private discardHTMLSelectionEdit() {
    const pending = this.htmlEditPending
    this.clearHTMLSelectionPending()
    if(pending) this.restoreHTMLRange()
    this.htmlEditRange = null
    this.htmlEditSnapshot = null
    this.htmlEditIdentity.clear()
    return {status: "discarded" as const}
  }

  private applyHTMLSelectionEdit(html: string) {
    if(!this.htmlEditPending || !this.htmlEditRange) {
      throw new Error("There is no pending HTML selection change to apply")
    }
    const range = this.htmlEditRange
    if(!this.isCurrentHTMLSelection(range)) {
      throw new Error("The selected content changed before the HTML could be applied")
    }
    // Source edits must not normalize valid authored content into the import
    // schema. Reject unsafe replacements before touching the current range.
    const context = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
    const {fragment, removedUnsafeItems} = this.editor.parseHTMLFragment(checkedAIHTML(html), false, false, context)
    if(removedUnsafeItems) throw new Error("Remove unsafe HTML or unsupported website sources before applying. The document has not been changed.")
    if(!fragment.hasChildNodes()) fragment.append(this.editor.schema.create())
    const nodes = Array.from(fragment.childNodes)
    this.assertLayoutReplacement(range, nodes)
    this.clearHTMLSelectionPending()
    try {
      range.deleteContents()
      range.insertNode(fragment)
      const selection = document.getSelection()
      selection?.removeAllRanges()
      const applied = document.createRange()
      if(nodes.length && nodes[0].parentNode && nodes.at(-1)?.parentNode) {
        applied.setStartBefore(nodes[0])
        applied.setEndAfter(nodes.at(-1)!)
      }
      else {
        applied.setStart(range.startContainer, Math.min(range.startOffset, range.startContainer.childNodes.length))
        applied.collapse(true)
      }
      selection?.addRange(applied)
      this.editor.normalizeSurroundingElements(range.startContainer, ...nodes)
      this.editor.doc.syncFromDOM()
      this.htmlEditRange = null
      this.htmlEditSnapshot = null
      this.htmlEditIdentity.clear()
      return {status: "applied" as const, removedUnsafeItems}
    }
    catch(error) {
      this.htmlEditRange = range
      this.markHTMLSelectionPending()
      throw error
    }
  }

  private replaceDocument(html: string) {
    const parsed = new DOMParser().parseFromString(checkedAIHTML(html), "text/html")
    // Keep the proposal inert until it is sanitized.
    const inert = getInertDocument()
    const incoming = inert.createDocumentFragment()
    incoming.append(...Array.from(parsed.body.childNodes, node => inert.importNode(node, true)))
    const {fragment, removedUnsafeItems} = this.editor.prepareHTMLFragment(incoming, false, true, document.body)
    const nodes = Array.from(fragment.childNodes)
    const replacement = document.createRange()
    replacement.selectNodeContents(document.body)
    const draft = new AIValidationDraft(this.editor.schema)
    draft.replaceRange(replacement, fragment, new WeakSet())
    const validate = draft.run()
    document.body.replaceChildren(...nodes)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    const range = document.createRange()
    range.selectNodeContents(document.body)
    range.collapse(false)
    selection?.addRange(range)
    return {scope: "document" as const, removedUnsafeItems, nodes, validate}
  }

  private replaceSelection(html: string) {
    const selection = document.getSelection()
    if(!selection?.rangeCount || !selection.anchorNode || !document.body.contains(selection.anchorNode)) {
      throw new Error("There is no document selection to replace")
    }
    const template = document.createElement("template")
    template.innerHTML = checkedAIHTML(html)
    const range = selection.getRangeAt(0)
    const fallbackTarget = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement
    const {fragment, removedUnsafeItems} = this.editor.prepareHTMLFragment(template.content, false, true, fallbackTarget)
    const nodes = Array.from(fragment.childNodes)
    this.assertLayoutReplacement(range, nodes)
    const draft = new AIValidationDraft(this.editor.schema)
    draft.replaceRange(range, fragment, new WeakSet())
    const validate = draft.run()
    const last = fragment.lastChild
    range.deleteContents()
    range.insertNode(fragment)
    selection.removeAllRanges()
    const caret = document.createRange()
    if(last?.parentNode) caret.setStartAfter(last)
    else caret.setStart(range.startContainer, Math.min(range.startOffset, range.startContainer.childNodes.length))
    caret.collapse(true)
    selection.addRange(caret)
    return {scope: "selection" as const, removedUnsafeItems, validate, nodes, fallbackTarget}
  }

  private markAIEdit(editId: string, nodes: Node[], fallbackTarget?: Element | null) {
    const marker = `ai-edit-${++this.aiEditSequence}`
    const targets = nodes.flatMap(node => node instanceof Element
      ? [node]
      : node.parentElement ? [node.parentElement] : [])
    if(!targets.length && fallbackTarget) targets.push(fallbackTarget)
    if(!targets.length) targets.push(document.body)
    batchPresentationStates(document, () => new Set(targets).forEach(target => {
      if(canHighlightAIEditTarget(target)) setPresentationStates(target, marker, "ai-preview-change")
      else setPresentationState(target, marker)
    }))
    this.aiEditMarkers.set(editId, {name: marker})
  }

  private targetsForAIEdit(editId: string) {
    const marker = this.aiEditMarkers.get(editId)
    return marker ? presentationStateElements<HTMLElement>(document, marker.name) : []
  }

  private clearAIEditMarkers(editId: string, keepTarget = false) {
    const marker = this.aiEditMarkers.get(editId)
    for(const [target, pulse] of this.aiPulseTimers) {
      if(pulse.editId !== editId) continue
      clearTimeout(pulse.timer)
      clearPresentationState(target, "ai-preview-pulse")
      this.aiPulseTimers.delete(target)
    }
    this.targetsForAIEdit(editId).forEach(target => {
      clearPresentationState(target, "ai-preview-change", "ai-preview-pulse")
      if(!keepTarget && marker) clearPresentationState(target, marker.name)
    })
    if(!keepTarget) this.aiEditMarkers.delete(editId)
  }

  private postReviewChoice(editId: string, action: AIEditReviewAction) {
    const detail = {editId, action}
    const handled = !window.dispatchEvent(new CustomEvent(aiEditReviewEvent, {
      detail,
      bubbles: true,
      composed: true,
      cancelable: true,
    }))
    if(handled) return
    this.editor.postHostMessage({type: aiEditReviewEvent, detail})
  }

  private lockForAIReview(editId: string, summary: string) {
    this.activeAIEditId = editId
    setPresentationState(document.documentElement, "ai-review-active")
    this.editor.lockEditing(this)

    this.reviewToolbar?.remove()
    const toolbar = document.createElement("aside")
    toolbar.className = "◆editor-only ◆ai-review-toolbar"
    toolbar.setAttribute("role", "dialog")
    toolbar.setAttribute("aria-label", t("Review AI document change"))
    toolbar.addEventListener("keydown", event => event.stopPropagation())
    const copy = document.createElement("div")
    copy.className = "◆ai-review-copy"
    const label = document.createElement("strong")
    label.textContent = t("AI change preview")
    const description = document.createElement("span")
    description.textContent = summary
    copy.append(label, description)
    const actions = document.createElement("div")
    actions.className = "◆ai-review-actions"
    for(const [action, text] of [["reject", "Reject"], ["revise", "Revise"], ["accept", "Accept"]] as const) {
      const button = document.createElement("button")
      button.type = "button"
      button.dataset.action = action
      button.textContent = t(text)
      button.addEventListener("click", () => this.postReviewChoice(editId, action))
      actions.append(button)
    }
    toolbar.append(copy, actions)
    this.editor.addAppendix(toolbar)
    this.reviewToolbar = toolbar
  }

  private unlockAfterAIReview(editId: string) {
    if(this.activeAIEditId !== editId) return
    this.activeAIEditId = null
    this.reviewToolbar?.remove()
    this.reviewToolbar = null
    try { clearPresentationState(document.documentElement, "ai-review-active") }
    finally { this.editor.unlockEditing(this) }
  }

  private previewAIEdit(editId: string, summary: string, scope: "document" | "selection", html: string) {
    return this.previewAIChange(editId, summary, () => scope === "document" ? this.replaceDocument(html) : this.replaceSelection(html))
  }

  private finishAIPreviewAssets(accepted = false) {
    this.validateAIReview = undefined
    for(const [blob, url] of this.aiPreviewAssets) {
      if(accepted) this.editor.retainMediaURL(url, blob)
      else URL.revokeObjectURL(url)
    }
    this.aiPreviewAssets.clear()
  }

  private previewAIChange(editId: string, summary: string, apply: () => {scope: "document" | "selection" | "operations", removedUnsafeItems: number, nodes: Node[], validate?: ValidateDOMPreview}) {
    if(this.activeAIEditId) throw new Error("Another AI document change is already awaiting review")
    if(this.editor.isEditingLocked) throw new Error("The editor is currently locked")
    // The title and document-wide styles live outside the body's contents.
    const documentState = () => `${JSON.stringify(this.editor.features.head.title)}\n${document.documentElement.getAttribute("style") ?? ""}\n${document.body.getAttribute("style") ?? ""}\n${document.body.className}\n${this.editor.toHTML(true)}`
    const before = documentState()
    const preview = this.editor.doc.beginDOMPreview()
    try {
      const replacement = apply()
      if(documentState() === before) throw new Error("The proposal does not change the document")
      this.markAIEdit(editId, replacement.nodes, document.body)
      this.aiPreview = preview
      this.validateAIReview = replacement.validate
      this.aiEditResults.set(editId, {scope: replacement.scope, removedUnsafeItems: replacement.removedUnsafeItems})
      this.lockForAIReview(editId, summary)
      this.gotoAIEdit(editId)
      return {status: "previewing", scope: replacement.scope, removedUnsafeItems: replacement.removedUnsafeItems}
    }
    catch(error) {
      try { preview.reject() }
      finally {
        this.aiPreview = null
        this.aiEditResults.delete(editId)
        try {
          this.finishAIPreviewAssets()
          this.clearAIEditMarkers(editId)
        }
        finally { this.unlockAfterAIReview(editId) }
      }
      throw error
    }
  }

  private gotoAIEdit(editId: string) {
    const marked = this.targetsForAIEdit(editId)
    let target: Element | undefined = marked.find(canHighlightAIEditTarget)
    if(!target) {
      const restored = this.aiEditMarkers.get(editId)?.locations
        ?.map(location => this.editor.doc.domPointFromRelativePosition(location)?.node)
        .filter(node => node instanceof Element)
      target = restored?.find(canHighlightAIEditTarget) ?? marked[0] ?? restored?.[0]
    }
    if(!target) return {status: "unavailable", message: "The changed content is no longer in the document"}
    target.scrollIntoView?.({block: "center", behavior: uiMotionDisabled(target) ? "instant" : "smooth"})
    if(!canHighlightAIEditTarget(target)) return {status: "located"}
    setPresentationState(target, "ai-preview-pulse")
    // Restart the existing CSS animation without forcing layout.
    for(const animation of target.getAnimations?.() ?? []) {
      if((animation as CSSAnimation).animationName !== "◆ai-preview-pulse") continue
      animation.currentTime = 0
      animation.play()
    }
    clearTimeout(this.aiPulseTimers.get(target)?.timer)
    const timer = setTimeout(() => {
      clearPresentationState(target, "ai-preview-pulse")
      this.aiPulseTimers.delete(target)
    }, 1200)
    this.aiPulseTimers.set(target, {editId, timer})
    return {status: "located"}
  }
  actions = {
    previewAIOperations: ({editId, summary, operations, availableWidgets = [], rejectGenericSections = false, attachmentFiles, diagnostics, preserveTitle}: {
      type: "previewAIOperations", editId: string, summary: string, operations: AIChangeOperation[], availableWidgets?: string[], rejectGenericSections?: boolean, attachmentFiles?: AIAttachmentFile[], diagnostics?: boolean, preserveTitle?: boolean
    }) => {
      let apply
      try { apply = this.prepareAIOperations(operations, availableWidgets, rejectGenericSections, attachmentFiles, preserveTitle) }
      catch(error) {
        if(diagnostics) return {status: "invalid", diagnostics: [aiValidationDiagnostic(error)]}
        throw error
      }
      return this.previewAIChange(editId, summary, apply)
    },
    /** Validates operations as a preview would, without applying them, and reports what they change besides adding content. */
    checkAIOperations: ({operations, availableWidgets = [], selectionIds = [], attachmentFiles, diagnostics, preserveTitle}: {
      type: "checkAIOperations", operations: AIChangeOperation[], availableWidgets?: string[], selectionIds?: string[], attachmentFiles?: AIAttachmentFile[], diagnostics?: boolean, preserveTitle?: boolean
    }) => {
      try { this.prepareAIOperations(operations, availableWidgets, true, attachmentFiles, preserveTitle) }
      catch(error) {
        if(diagnostics) return {status: "invalid", findings: [], diagnostics: [aiValidationDiagnostic(error)]}
        throw error
      }
      // The latest selected text read in this turn, if it is still in place, is what the request is about.
      const selection = (Array.isArray(selectionIds) ? selectionIds : []).map(id => this.aiRanges.get(id)?.range)
        .filter((range): range is Range => Boolean(range && !range.collapsed && range.startContainer.isConnected && range.endContainer.isConnected)).at(-1)
      const changes = operations.filter(operation => operation.type !== "set_document_title")
        .map(operation => ({...operation, target: "target" in operation
          ? this.resolveAITarget(operation.target, true, false, operation.type === "insert_html" && (operation.position === "append" || operation.position === "prepend") ? operation.position : undefined, changesOwnProperties(operation))
          : undefined}))
      return {status: "checked", findings: aiChangeFindings(document.body, changes, selection)}
    },
    snapshotState: async ({}: {type: "snapshotState"}) => {
      const assets = await this.editor.snapshotMediaAssets(document, true)
      const snapshot = this.editor.doc.snapshot()
      return {...snapshot, ...(assets.length ? {assets} : {}), replicaSequence: this.editor.documentReplicaSequence}
    },
    serializeDocument: ({offline = false}: {type: "serializeDocument", offline?: boolean}) =>
      this.editor.serializeHTML(offline),
    captureDocumentRecovery: ({}: {type: "captureDocumentRecovery"}) =>
      this.aiPreview ? undefined : this.editor.serializeRecoveryHTML(),
    readAIDocument: (options: {type: "readAIDocument"} & AIReadDocumentOptions) => this.readAIDocument(options),
    inspectAIElements: (options: {type: "inspectAIElements"} & AIInspectOptions) => this.inspectAIElements(options),
    readAIWidgetAttributeEdits: ({operations}: {type: "readAIWidgetAttributeEdits", operations: AIChangeOperation[]}) => this.readAIWidgetAttributeEdits(operations),
    readAIEditorCapabilities: ({topic = "overview", ...options}: {type: "readAIEditorCapabilities", topic?: string} & AIAuthoringReferenceOptions) => {
      if(topic === "schema") return readAIAuthoringReference(options)
      if(topic === "context") return {
        layout: documentLayoutWithPackages(document.body, this.editor.features.dependency.installedPackages), topLevelElements: document.body.childElementCount,
        ...this.aiSelectionOverview(),
      }
      if(!["overview", "elements", "styles"].includes(topic)) throw new TypeError("Unknown capability topic")
      return {
        documentModel: "The live authored DOM is authoritative. Preserve unfamiliar valid content and custom elements.",
        ...(topic === "overview" ? {
          topics: ["schema", "elements", "styles"],
          preflightTool: "check_document_change",
          proposalTool: "queue_document_change",
          restrictions: ["Read complete current targets before editing", "Widget internals are atomic; read the package with read_widget_reference before configuring hosts", "Use set_document_title to edit title metadata", "Do not add unsupported active content"],
          authoring: aiAuthoringGuide(),
          ...this.aiSelectionOverview(),
        } : {}),
        ...(topic === "elements" ? {elements: Object.fromEntries(Object.entries(htmlElementCapabilities).map(([tag, capability]) => [tag, {
          ...capability,
          aiInsertion: aiHTMLInsertion(tag),
          ...(["dialog", "hgroup"].includes(tag) ? {aiNote: "The AI proposal path preserves this element without transfer/schema unwrapping"} : {}),
        }]))} : {}),
        ...(topic === "styles" ? {categories: elementStyleCategories, writes: "Use set_styles on an exact target; computed CSS is read-only. Use set_document_title with a head or complete BODY target to edit the title"} : {}),
      }
    },
    readAISelection: ({}: {type: "readAISelection"}) => {
      const selection = document.getSelection()
      if(!selection?.rangeCount || !selection.anchorNode || !document.body.contains(selection.anchorNode)) {
        return {html: "", text: "", collapsed: true, kind: "none"}
      }
      const range = selection.getRangeAt(0)
      const fragment = cloneRangeContents(range)
      this.editor.clearEditingArtifacts(fragment)
      const html = serializeFragment(fragment)
      const selectionId = `${this.aiReadPrefix}/selection/${++this.aiReadSequence}`
      this.aiRanges.set(selectionId, {range: range.cloneRange(), html, identity: captureRangeIdentity(range)})
      if(this.aiRanges.size > 32) this.aiRanges.delete(this.aiRanges.keys().next().value!)
      const container = range.commonAncestorContainer instanceof Element ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement
      return {
        html: html.slice(0, 100_000),
        text: range.toString().slice(0, 100_000),
        collapsed: range.collapsed,
        selectionId,
        kind: this.editor.features.selection.isCaptureSelection ? "capture" : range.collapsed ? "caret"
          : range.startContainer === range.endContainer && range.endOffset === range.startOffset + 1 && range.startContainer.childNodes[range.startOffset] instanceof Element ? "element" : "range",
        context: container ? this.aiNodeInfo(container) : null,
        truncated: html.length > 100_000,
      }
    },
    beginHTMLSelectionEdit: ({path}: {type: "beginHTMLSelectionEdit", path?: number[]}) => {
      if(this.activeAIEditId) throw new Error("Finish reviewing the AI change before editing HTML")
      if(this.htmlEditPending) throw new Error("Apply or discard the pending HTML change first")
      if(path !== undefined && (!Array.isArray(path) || path.some(index => !Number.isInteger(index) || index < 0))) {
        throw new TypeError("The HTML selection path must contain non-negative integer indexes")
      }
      const range = this.selectedHTMLRange(path)
      this.htmlEditRange = range
      this.htmlEditSnapshot = this.serializeHTMLRange(range)
      this.htmlEditIdentity = captureRangeIdentity(range)
      return {html: this.htmlEditSnapshot}
    },
    setHTMLSelectionEditPending: ({pending}: {type: "setHTMLSelectionEditPending", pending: boolean}) => {
      if(typeof pending !== "boolean") throw new TypeError("The pending state must be a boolean")
      if(!this.htmlEditRange) throw new Error("HTML selection editing has not started")
      if(pending === this.htmlEditPending) return {pending}
      if(pending) this.markHTMLSelectionPending()
      else this.clearHTMLSelectionPending()
      return {pending}
    },
    applyHTMLSelectionEdit: ({html}: {type: "applyHTMLSelectionEdit", html: string}) =>
      this.applyHTMLSelectionEdit(html),
    discardHTMLSelectionEdit: ({}: {type: "discardHTMLSelectionEdit"}) =>
      this.discardHTMLSelectionEdit(),
    replaceAIDocument: ({html}: {type: "replaceAIDocument", html: string}) => {
      const result = this.replaceDocument(html)
      this.editor.doc.syncFromDOM()
      return {status: "applied", scope: result.scope, removedUnsafeItems: result.removedUnsafeItems}
    },
    replaceAISelection: ({html}: {type: "replaceAISelection", html: string}) => {
      const result = this.replaceSelection(html)
      this.editor.doc.syncFromDOM()
      return {status: "applied", scope: result.scope, removedUnsafeItems: result.removedUnsafeItems}
    },
    previewAIDocument: ({editId, summary, html}: {type: "previewAIDocument", editId: string, summary: string, html: string}) =>
      this.previewAIEdit(editId, summary, "document", html),
    previewAISelection: ({editId, summary, html}: {type: "previewAISelection", editId: string, summary: string, html: string}) =>
      this.previewAIEdit(editId, summary, "selection", html),
    acceptAIEdit: ({editId}: {type: "acceptAIEdit", editId: string}) => {
      const preview = this.aiPreview
      if(this.activeAIEditId !== editId || !preview?.active) {
        throw new Error("This AI change is no longer awaiting review")
      }
      this.aiPreview = null
      let accepted = false
      try {
        const marker = this.aiEditMarkers.get(editId)
        const previewTargets = this.targetsForAIEdit(editId)
        this.clearAIEditMarkers(editId, true)
        accepted = preview.accept(editId, this.validateAIReview)
        if(accepted && marker) {
          const targets = previewTargets.filter(target => document.body.contains(target))
          if(!targets.length) targets.push(document.body)
          marker.locations = targets.flatMap(target => {
            setPresentationState(target, marker.name)
            const location = this.editor.doc.relativePositionFromDOMPoint(target)
            return location ? [location] : []
          })
        }
        const result = this.aiEditResults.get(editId)
        return {status: accepted ? "applied" : "unavailable", ...result}
      }
      catch(error) {
        try { this.clearAIEditMarkers(editId) }
        finally { if(preview.active) preview.reject() }
        throw error
      }
      finally {
        this.aiEditResults.delete(editId)
        try { this.finishAIPreviewAssets(accepted) }
        finally { this.unlockAfterAIReview(editId) }
      }
    },
    rejectAIEdit: ({editId}: {type: "rejectAIEdit", editId: string}) => {
      const preview = this.aiPreview
      if(this.activeAIEditId !== editId || !preview?.active) throw new Error("This AI change is no longer awaiting review")
      this.aiPreview = null
      try {
        try { this.clearAIEditMarkers(editId) }
        finally { preview.reject() }
        return {status: "rejected"}
      }
      finally {
        this.aiEditResults.delete(editId)
        try { this.finishAIPreviewAssets() }
        finally { this.unlockAfterAIReview(editId) }
      }
    },
    gotoAIEdit: ({editId}: {type: "gotoAIEdit", editId: string}) => this.gotoAIEdit(editId),
    undoAIEdit: ({editId}: {type: "undoAIEdit", editId: string}) => {
      if(this.activeAIEditId) throw new Error("Finish reviewing the pending AI change first")
      this.clearAIEditMarkers(editId, true)
      const undone = this.editor.doc.undoCapturedChange(editId)
      return {status: undone ? "undone" : "unavailable"}
    },
    redoAIEdit: ({editId}: {type: "redoAIEdit", editId: string}) => {
      if(this.activeAIEditId) throw new Error("Finish reviewing the pending AI change first")
      return {status: this.editor.doc.redoCapturedChange(editId) ? "redone" : "unavailable"}
    },
  } as const

  disable() {
    if(!this.isEnabled) return
    try { this.aiPreview?.reject() }
    finally {
      this.aiPreview = null
      this.finishAIPreviewAssets()
    }
    for(const editId of this.aiEditMarkers.keys()) this.clearAIEditMarkers(editId)
    this.aiEditResults.clear()
    this.aiTargets.clear()
    this.aiRanges.clear()
    this.activeAIEditId = null
    this.reviewToolbar?.remove()
    this.reviewToolbar = null
    clearPresentationState(document.documentElement, "ai-review-active")
    this.clearHTMLSelectionPending()
    this.htmlEditRange = null
    this.htmlEditSnapshot = null
    this.htmlEditIdentity.clear()
    this.editor.unlockEditing(this)
    super.disable()
  }
}
